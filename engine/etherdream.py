"""Ether Dream DAC client — stream ILDA points over the network (TCP 7765).

Framing (point layout + commands) is unit-tested here. The live stream needs a real
Ether Dream DAC on the LAN to confirm end to end; without one, connect() fails cleanly.
Helios DACs are USB-HID and need their native SDK + the device, so they're a separate
add-on handled when the hardware is present.
"""
import socket
import struct
import threading
import time

PORT = 7765


def pack_point(x, y, r, g, b, control=0):
    """x,y in [-1,1]; r,g,b in 0..255 → Ether Dream dac_point (18 bytes, little-endian)."""
    xi = max(-32768, min(32767, int(round(x * 32767))))
    yi = max(-32768, min(32767, int(round(y * 32767))))
    r16, g16, b16 = (max(0, min(255, int(v))) << 8 for v in (r, g, b))
    return struct.pack("<HhhHHHHHH", control & 0xFFFF, xi, yi, r16, g16, b16, 0xFFFF, 0, 0)


def write_command(points):
    """'d' write: byte 'd' + uint16 count + packed points."""
    body = b"".join(pack_point(p["x"], p["y"], 0 if p.get("blank") else p.get("r", 255),
                                0 if p.get("blank") else p.get("g", 255),
                                0 if p.get("blank") else p.get("b", 255)) for p in points)
    return b"d" + struct.pack("<H", len(points)) + body


def begin_command(point_rate, low_water=0):
    return b"b" + struct.pack("<HI", low_water & 0xFFFF, int(point_rate))


PREPARE = b"p"
STOP = b"s"
PING = b"?"

STATUS_LEN = 20          # dac_status struct
RESP_LEN = 22            # response(1) + command(1) + dac_status(20)
BUFFER_CAP = 1799        # Ether Dream point buffer capacity


def parse_status(resp):
    """Parse a 22-byte DAC response → dict (or None if short)."""
    if not resp or len(resp) < RESP_LEN:
        return None
    st = resp[2:2 + STATUS_LEN]
    (proto, le_state, pb_state, source, le_flags, pb_flags, src_flags,
     buf_full, point_rate, point_count) = struct.unpack("<BBBBHHHHII", st)
    return {"resp": resp[0:1], "cmd": resp[1:2], "playback_state": pb_state,
            "buffer_fullness": buf_full, "point_rate": point_rate, "point_count": point_count}


def _read_resp(s):
    """Read one whole 22-byte response (TCP may deliver it in pieces)."""
    buf = b""
    while len(buf) < RESP_LEN:
        chunk = s.recv(RESP_LEN - len(buf))
        if not chunk:
            raise OSError("DAC closed the connection")
        buf += chunk
    return parse_status(buf)


CHUNK = 600              # points per write; a frame larger than the DAC buffer goes out in pieces
# an empty frame is a real, dark moment in the show — send blanked points so timing holds
DARK_FRAME = [{"x": 0.0, "y": 0.0, "blank": True}] * 100


def stream_frames(ip, frames, fps=30, pps=30000, stop=None, status=None,
                  port=PORT, connect_timeout=3.0, t0=None, clock=None):
    """Stream a LOOPING sequence of frames to an Ether Dream, advancing the displayed
    frame by wall-clock time and pacing writes against the DAC's buffer fullness.

    frames : list of point-lists ({x,y,r,g,b,blank}); an empty list is a dark frame.
    stop   : threading.Event — set it to end the stream.
    status : dict, updated in place (frames_streamed, points_streamed, buffer_fullness,
             frame_index, playing, error, stopped).
    t0     : shared wall-clock origin so DMX + laser stay locked.
    clock  : optional callable → current show time in seconds; overrides t0 and lets the
             stream CHASE an external clock (timecode) that moves t0 under it.
    """
    status = status if status is not None else {}
    if not any(frames):
        status.update(error="no frames"); return status
    frames = [f or DARK_FRAME for f in frames]
    fps = float(fps) if fps and float(fps) > 0 else 30.0
    pps = max(1000, min(100000, int(pps)))
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM); s.settimeout(connect_timeout)

    def exchange(cmd):
        s.sendall(cmd)
        return _read_resp(s)

    try:
        s.connect((ip, port))
        _read_resp(s)                                    # initial status broadcast
        st = exchange(PREPARE)
        if st["resp"] != b"a":
            status.update(playing=False, error="DAC refused to start (emergency stop active?)")
            return status
        status.update(playing=True, error=None)
        t0 = t0 if t0 is not None else time.time(); fs = 0; ps = 0      # shared clock for DMX+laser lock
        now_fn = clock if clock is not None else (lambda: time.time() - t0)
        pts, pos, idx, begun, rearms = [], 0, 0, False, 0
        while not (stop and stop.is_set()):
            if pos >= len(pts):                          # frame finished → pick the one for "now"
                idx = int(now_fn() * fps) % len(frames)
                pts, pos = frames[idx], 0
                fs += 1
            chunk = pts[pos:pos + CHUNK]
            if BUFFER_CAP - st["buffer_fullness"] >= len(chunk):
                st = exchange(write_command(chunk))
                if st["resp"] == b"a":
                    pos += len(chunk); ps += len(chunk)
                    if not begun:                        # begin only once the buffer holds data
                        st = exchange(begin_command(pps)); begun = True
                status.update(frames_streamed=fs, points_streamed=ps, frame_index=idx,
                              buffer_fullness=st["buffer_fullness"], ok=True)
            else:                                        # buffer full — let it drain
                st = exchange(PING)
                time.sleep(0.003)
            if begun and st["playback_state"] == 0:      # underrun dropped the DAC to idle → re-arm
                rearms += 1
                if rearms > 50:
                    status.update(playing=False, error="DAC keeps dropping to idle (network too slow?)")
                    return status
                st = exchange(PREPARE); begun = False
                status["underruns"] = rearms
        exchange(STOP)
        status.update(playing=False, stopped=True)
        return status
    except OSError as e:
        status.update(playing=False, error=f"Ether Dream at {ip}:{port} not reachable ({e})")
        return status
    finally:
        s.close()


def stream(ip, points, pps=30000, seconds=5.0, port=PORT):
    """Best-effort live stream of one frame, repeated, for `seconds`. Needs a real DAC."""
    if not points:
        return {"error": "no points"}
    stop = threading.Event()
    timer = threading.Timer(max(0.1, min(60.0, float(seconds))), stop.set)
    timer.daemon = True
    timer.start()
    status = stream_frames(ip, [points], fps=30, pps=pps, stop=stop, status={}, port=port)
    timer.cancel()
    if status.get("error"):
        return {"error": status["error"] + " Check the DAC is on the LAN."}
    return {"ok": True, "frames_sent": status.get("frames_streamed", 0), "points": len(points), "pps": pps}


if __name__ == "__main__":
    pt = pack_point(-1.0, 1.0, 255, 128, 0)
    assert len(pt) == 18, len(pt)
    x, y = struct.unpack("<hh", pt[2:6])
    assert x == -32767 and y == 32767, (x, y)
    r16, g16, b16 = struct.unpack("<HHH", pt[6:12])
    assert (r16, g16, b16) == (255 << 8, 128 << 8, 0), (r16, g16, b16)
    wc = write_command([{"x": 0, "y": 0, "r": 0, "g": 255, "b": 0}, {"x": .5, "y": -.5, "blank": True}])
    assert wc[0:1] == b"d" and struct.unpack("<H", wc[1:3])[0] == 2 and len(wc) == 3 + 2 * 18
    bc = begin_command(30000, 100)
    assert bc[0:1] == b"b" and struct.unpack("<HI", bc[1:7]) == (100, 30000)
    # blanked point must be black
    assert struct.unpack("<HHH", wc[3 + 18 + 6: 3 + 18 + 12]) == (0, 0, 0)

    # ---- live streaming loop against the simulator (no hardware) ----
    import os, sys, threading, time
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from etherdream_sim import SimDAC
    sim = SimDAC()
    # 5 distinct frames (a dot sweeping across) at 30 fps, ~120 pts each
    frames = [[{"x": -1 + k / 60, "y": -0.5 + i * 0.2, "r": 255, "g": 0, "b": 0} for k in range(120)]
              for i in range(5)]
    stop = threading.Event(); status = {}
    th = threading.Thread(target=stream_frames,
                          kwargs=dict(ip="127.0.0.1", frames=frames, fps=30, pps=30000,
                                      stop=stop, status=status, port=sim.port))
    th.start()
    time.sleep(0.4)                              # stream for 0.4 s
    stop.set(); th.join(timeout=3)
    assert sim.prepared and sim.began, (sim.prepared, sim.began)
    assert sim.stopped, "DAC never got stop"
    assert status.get("error") is None, status.get("error")
    assert status.get("frames_streamed", 0) > 3, status
    assert not sim.overflow, "buffer overflowed — pacing broken"
    assert sim.max_fullness <= BUFFER_CAP, sim.max_fullness
    assert status.get("frame_index") is not None
    sim.close()

    # ---- frames bigger than the DAC buffer, and dark frames that must hold their time ----
    def run(frames, seconds, fps=10):
        sim = SimDAC(); st = {}; ev = threading.Event()
        th = threading.Thread(target=stream_frames,
                              kwargs=dict(ip="127.0.0.1", frames=frames, fps=fps, stop=ev, status=st, port=sim.port))
        th.start(); time.sleep(seconds); ev.set(); th.join(timeout=3); sim.close()
        return sim, st
    dot = {"x": 0, "y": 0, "r": 255, "g": 0, "b": 0}
    big, st_big = run([[dot] * 4000], 0.4)
    assert big.lit >= 4000 and not big.overflow and not st_big.get("error"), (big.lit, big.overflow, st_big)
    late, st_late = run([[]] * 5 + [[dot] * 50], 0.3)     # lit only from 0.5 s
    assert late.lit == 0 and late.points > 0, ("dark lead-in was skipped", late.lit, late.points)
    assert not st_big.get("underruns"), st_big
    once = SimDAC(); r = stream("127.0.0.1", [dot] * 10, seconds=0.2, port=once.port); once.close()
    assert r.get("ok") and once.lit > 0, r
    print("etherdream.py OK — framing verified; live stream:",
          {"frames_streamed": status.get("frames_streamed"), "points_streamed": status.get("points_streamed"),
           "max_buffer": int(sim.max_fullness), "overflow": sim.overflow, "stopped": sim.stopped})
