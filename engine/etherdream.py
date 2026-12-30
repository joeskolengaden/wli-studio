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

try:
    from engine.laserpoint import clean_point
except ImportError:                                   # run directly from inside engine/
    from laserpoint import clean_point

PORT = 7765
ESTOP = 3                                             # light_engine_state: emergency stop


def pack_point(x, y, r, g, b, control=0):
    """x,y in [-1,1]; r,g,b in 0..255 → Ether Dream dac_point (18 bytes, little-endian).
    Colours use the DAC's full 16-bit scale; intensity follows the brightest colour, so a
    blanked point is dark on projectors that read the intensity line too."""
    x, y, r, g, b, _ = clean_point({"x": x, "y": y, "r": r, "g": g, "b": b})
    return struct.pack("<HhhHHHHHH", control & 0xFFFF, int(round(x * 32767)), int(round(y * 32767)),
                       r * 257, g * 257, b * 257, max(r, g, b) * 257, 0, 0)


def write_command(points):
    """'d' write: byte 'd' + uint16 count + packed points."""
    body = []
    for p in points:
        x, y, r, g, b, _ = clean_point(p)
        body.append(pack_point(x, y, r, g, b))
    return b"d" + struct.pack("<H", len(points)) + b"".join(body)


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
    return {"resp": resp[0:1], "cmd": resp[1:2], "light_engine_state": le_state, "playback_state": pb_state,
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
MIN_WRITE = 200          # a tiny frame is repeated up to this: one write per few points cannot keep up
# an empty frame is a real, dark moment in the show — send blanked points so timing holds
DARK_FRAME = [{"x": 0.0, "y": 0.0, "blank": True}] * 100


def _refusal(st, what):
    if st["light_engine_state"] == ESTOP or st["resp"] == b"!":
        return "The DAC is in emergency stop. Clear the stop on the DAC or its interlock, then try again."
    return "The DAC refused to %s (reply %r)." % (what, st["resp"].decode("ascii", "replace"))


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

    def fail(message):
        try:
            exchange(STOP)                               # never leave a refused stream running
        except OSError:
            pass
        status.update(playing=False, error=message)
        return status

    try:
        s.connect((ip, port))
        hello = _read_resp(s)                            # initial status broadcast
        if hello["light_engine_state"] == ESTOP:         # the operator clears this, never the software
            status.update(playing=False, error=_refusal(hello, "start"))
            return status
        if hello["playback_state"] != 0:                 # left prepared/playing by an earlier session
            exchange(STOP)
        st = exchange(PREPARE)
        if st["resp"] != b"a":
            return fail(_refusal(st, "start"))
        status.update(playing=True, error=None)
        t0 = t0 if t0 is not None else time.time(); fs = 0; ps = 0      # shared clock for DMX+laser lock
        now_fn = clock if clock is not None else (lambda: time.time() - t0)
        pts, pos, idx, begun = [], 0, 0, False
        rearms, underruns, last_rearm = 0, 0, 0.0
        while not (stop and stop.is_set()):
            if pos >= len(pts):                          # frame finished → pick the one for "now"
                idx = int(now_fn() * fps) % len(frames)
                pts, pos = frames[idx], 0
                if len(pts) < MIN_WRITE:
                    pts = pts * -(-MIN_WRITE // len(pts))
                fs += 1
            chunk = pts[pos:pos + CHUNK]
            if BUFFER_CAP - st["buffer_fullness"] >= len(chunk):
                st = exchange(write_command(chunk))
                if st["resp"] == b"a":
                    pos += len(chunk); ps += len(chunk)
                    if not begun:                        # begin only once the buffer holds data
                        st = exchange(begin_command(pps))
                        if st["resp"] != b"a":
                            return fail(_refusal(st, "play at %d points per second" % pps))
                        begun = True
                elif st["resp"] == b"F":                 # buffer fuller than it reported
                    time.sleep(0.003)
                elif st["playback_state"] != 0:
                    return fail(_refusal(st, "accept points"))
                status.update(frames_streamed=fs, points_streamed=ps, frame_index=idx,
                              buffer_fullness=st["buffer_fullness"], ok=True)
            else:                                        # buffer full — let it drain
                st = exchange(PING)
                time.sleep(0.003)
            if st["playback_state"] == 0:                # underrun or stop dropped the DAC to idle → re-arm
                now = time.time()
                rearms = rearms + 1 if now - last_rearm < 5 else 1     # only a run of them is fatal
                underruns, last_rearm = underruns + 1, now
                if rearms > 50:
                    return fail("DAC keeps dropping to idle (network too slow?)")
                st = exchange(PREPARE); begun = False
                if st["resp"] != b"a":
                    return fail(_refusal(st, "restart"))
                status["underruns"] = underruns
        exchange(STOP)
        status.update(playing=False, stopped=True)
        return status
    except OSError as e:
        status.update(playing=False,
                      error=f"Ether Dream at {ip}:{port} not reachable ({e}). Check the DAC is on the LAN.")
        return status
    except Exception as e:  # noqa: BLE001  — a dead stream must never keep reporting "playing"
        return fail(f"Laser stream stopped: {e}")
    finally:
        s.close()


DISCOVERY_PORT = 7654


def parse_broadcast(data, ip):
    """One of the once-a-second announcements an Ether Dream sends, or None if it is not one."""
    if len(data) < 16 + STATUS_LEN:
        return None
    hw, sw, buffer_capacity, max_pps = struct.unpack("<HHHI", data[6:16])
    st = data[16:16 + STATUS_LEN]
    return {"ip": ip, "mac": data[:6].hex(":"), "max_pps": max_pps, "buffer": buffer_capacity,
            "light_engine_state": st[1], "playback_state": st[2]}


def discover(timeout=1.6, port=DISCOVERY_PORT, bind=""):
    """Listen for Ether Dreams on the local network. Returns one entry per DAC."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if hasattr(socket, "SO_REUSEPORT"):              # share the port with other laser software
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
        s.bind((bind, port))
        found, end = {}, time.time() + timeout
        while time.time() < end:
            s.settimeout(max(0.01, end - time.time()))
            try:
                data, addr = s.recvfrom(128)
            except socket.timeout:
                break
            dac = parse_broadcast(data, addr[0])
            if dac:
                found[dac["mac"]] = dac
        return sorted(found.values(), key=lambda d: d["mac"])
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
        return {"error": status["error"]}
    return {"ok": True, "frames_sent": status.get("frames_streamed", 0), "points": len(points), "pps": pps}


if __name__ == "__main__":
    pt = pack_point(-1.0, 1.0, 255, 128, 0)
    assert len(pt) == 18, len(pt)
    x, y = struct.unpack("<hh", pt[2:6])
    assert x == -32767 and y == 32767, (x, y)
    r16, g16, b16 = struct.unpack("<HHH", pt[6:12])
    assert (r16, g16, b16) == (65535, 128 * 257, 0), (r16, g16, b16)
    wc = write_command([{"x": 0, "y": 0, "r": 0, "g": 255, "b": 0}, {"x": .5, "y": -.5, "blank": True}])
    assert wc[0:1] == b"d" and struct.unpack("<H", wc[1:3])[0] == 2 and len(wc) == 3 + 2 * 18
    bc = begin_command(30000, 100)
    assert bc[0:1] == b"b" and struct.unpack("<HI", bc[1:7]) == (100, 30000)
    # blanked point must be black, with no intensity; unreadable points are dark, not a crash
    assert struct.unpack("<HHHH", wc[3 + 18 + 6: 3 + 18 + 14]) == (0, 0, 0, 0)
    assert pack_point(float("nan"), 0, 255, 0, 0) == pack_point(0, 0, 0, 0, 0)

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
    # ---- a DAC that says no: every case ends with a message, none spins or claims to be playing ----
    def attempt(seconds=0.4, **how):
        sim = SimDAC(**how); st = {}; ev = threading.Event()
        th = threading.Thread(target=stream_frames,
                              kwargs=dict(ip="127.0.0.1", frames=[[dot] * 200], fps=10, stop=ev, status=st, port=sim.port))
        th.start(); th.join(seconds); alive = th.is_alive(); ev.set(); th.join(timeout=3); sim.close()
        return sim, st, alive
    for how, words in (({"le_state": ESTOP}, "emergency stop"), ({"refuse_begin": True}, "points per second"),
                       ({"refuse_data": True}, "accept points"), ({"estop_after": 1000}, "emergency stop")):
        sim, st, alive = attempt(1.0, **how)
        assert not alive and not st.get("playing") and words in (st.get("error") or ""), (how, alive, st)
        assert sim.commands < 200, (how, sim.commands)
    left, st_left, alive = attempt(initial_pb=2)         # still "playing" from an earlier session
    assert alive and not st_left.get("error") and left.began, st_left

    for n in (1, 2):                                     # tiny frames must not starve the DAC
        sim = SimDAC(); st = {}; ev = threading.Event()
        th = threading.Thread(target=stream_frames, kwargs=dict(ip="127.0.0.1", frames=[[dot] * n], fps=30, stop=ev,
                                                                  status=st, port=sim.port))
        th.start(); time.sleep(0.6); ev.set(); th.join(timeout=3); sim.close()
        assert not st.get("underruns") and not st.get("error") and sim.commands < 500, (n, st, sim.commands)

    # ---- discovery ----
    beacon = bytes.fromhex("0050c2aabbcc") + struct.pack("<HHHI", 2, 2, 1799, 100000) + bytes([0, 0, 2]) + bytes(17)
    assert len(beacon) == 36
    got = parse_broadcast(beacon, "10.0.0.5")
    assert got == {"ip": "10.0.0.5", "mac": "00:50:c2:aa:bb:cc", "max_pps": 100000, "buffer": 1799,
                   "light_engine_state": 0, "playback_state": 2}, got
    assert parse_broadcast(beacon[:30], "x") is None
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); probe.bind(("127.0.0.1", 0))
    free = probe.getsockname()[1]; probe.close()
    def announce():
        u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        for _ in range(6):
            time.sleep(0.05)
            u.sendto(b"junk", ("127.0.0.1", free)); u.sendto(beacon, ("127.0.0.1", free))
        u.close()
    threading.Thread(target=announce, daemon=True).start()
    seen = discover(0.6, port=free, bind="127.0.0.1")
    assert [d["mac"] for d in seen] == ["00:50:c2:aa:bb:cc"], seen

    once = SimDAC(); r = stream("127.0.0.1", [dot] * 10, seconds=0.2, port=once.port); once.close()
    assert r.get("ok") and once.lit > 0, r
    print("etherdream.py OK — framing verified; live stream:",
          {"frames_streamed": status.get("frames_streamed"), "points_streamed": status.get("points_streamed"),
           "max_buffer": int(sim.max_fullness), "overflow": sim.overflow, "stopped": sim.stopped})
