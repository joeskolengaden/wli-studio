"""Unified show player — ONE clock drives DMX and laser in lock-step.

A WLI show holds both a DMX sequence (fixtures/pars/moving-heads on sACN or Art-Net)
and a laser timeline (ILDA frames on an Ether Dream DAC). This player renders both to
per-show-frame data up front, then streams them from a single wall-clock origin (t0) at
one frame rate, so the laser and every DMX interface stay time-locked:

    frame index i = int((now - t0) * fps)

DMX frames are sent to the configured interface(s) each time i advances; the laser frames
are streamed continuously at the DAC's point rate but indexed off the SAME t0/fps. Because
both sides read one clock, they cannot drift apart.
"""
import threading
import time

from engine.sacn import SACNSender
from engine.artnet import ArtNetSender
from engine.etherdream import stream_frames


class ShowPlayer:
    def __init__(self):
        self._stop = None
        self._threads = []
        self._status = {"playing": False}
        self._t0 = 0.0
        self._lock = threading.RLock()                      # HTTP requests arrive on many threads

    def state(self):
        return dict(self._status)

    def sync(self, t):
        """Chase an external clock (SMPTE/MIDI timecode): move the show's origin so the current
        frame index matches show-time `t` seconds. DMX and laser both read t0 live, so both jump."""
        if not self._status.get("playing"):
            return {"ok": False, "error": "no show playing"}
        t = max(0.0, float(t))
        self._t0 = time.time() - t
        self._status["t0"] = self._t0
        self._status["chasing"] = True
        self._status["last_sync_t"] = round(t, 3)
        return {"ok": True, "t": round(t, 3)}

    def stop(self):
        with self._lock:
            if self._stop:
                self._stop.set()
            for t in self._threads:
                t.join(timeout=2.0)
            self._threads = []
            self._status["playing"] = False
            return {"ok": True, "stopped": True}

    def start(self, dur, fps, dmx_frames=None, dmx_out=None, laser=None, lasers=None, start_at=0.0):
        """dmx_frames: list (len=nframes) of {key: [0..255,...]}.
           dmx_out   : {"outputs": {key: {proto, ip?, universe}}} — one entry per controller —
                       or the short form {proto, ip?} where each key is the universe number.
           lasers    : list of {ip, frames, pps?, port?} (one per DAC/projector); `laser` is the
                       single-DAC shorthand. Each laser DAC streams on its own thread off the SHARED t0."""
        with self._lock:
            self.stop()
            stop = self._stop = threading.Event()
            fps = float(fps) if float(fps) > 0 else 30.0
            self._t0 = time.time() - max(0.0, float(start_at))  # shared clock origin (sync() moves it)
            self._status = {"playing": True, "t0": self._t0, "fps": fps, "dur": dur,
                            "dmx_frames_sent": 0, "dmx_universes": 0, "laser": None, "lasers": [],
                            "chasing": False, "error": None}
            clock = lambda: time.time() - self._t0          # read live each frame → chases sync()

            if dmx_frames and dmx_out:
                self._threads.append(self._spawn(self._run_dmx, (stop, clock, fps, dmx_frames, dmx_out)))

            laser_list = list(lasers or [])
            if laser:                                       # single-DAC shorthand
                laser_list.append(laser)
            lstats = []
            for ls in laser_list:
                if not (ls and ls.get("ip") and ls.get("frames")):
                    continue
                lstat = {"ip": ls["ip"]}
                lstats.append(lstat)
                self._threads.append(self._spawn(
                    stream_frames,
                    (ls["ip"], ls["frames"]),
                    {"fps": fps, "pps": int(ls.get("pps", 30000)), "stop": stop,
                     "status": lstat, "port": int(ls.get("port", 7765)), "clock": clock}))
            self._status["lasers"] = lstats
            self._status["laser"] = lstats[0] if lstats else None   # back-compat: first DAC's status

            # end the show when show-time passes dur unless the caller stops sooner
            self._threads.append(self._spawn(self._run_timer, (stop, clock, float(dur))))
        time.sleep(0.2)                                     # surface immediate connect errors
        return self.state()

    def _spawn(self, fn, args=(), kw=None):
        t = threading.Thread(target=self._guard, args=(fn, args, kw or {}), daemon=True)
        t.start()
        return t

    def _guard(self, fn, args, kw):
        try:
            fn(*args, **kw)
        except Exception as e:  # noqa: BLE001
            self._status["error"] = str(e)

    def _run_timer(self, stop, clock, dur):
        while not stop.is_set() and clock() < dur:
            time.sleep(0.02)
        stop.set()
        self._status["playing"] = False

    def _run_dmx(self, stop, clock, fps, frames, out):
        outputs = out.get("outputs")
        if not outputs:                                     # short form: key = universe number
            keys = {k for f in frames for k in f}
            outputs = {k: {"proto": out.get("proto"), "ip": out.get("ip"), "universe": k} for k in keys}
        senders = {"artnet": ArtNetSender(), "sacn": SACNSender()}

        def send(key, data):
            o = outputs.get(key)
            if not o:
                return
            proto = "artnet" if str(o.get("proto") or "").lower() == "artnet" else "sacn"
            ip = o.get("ip") or ("255.255.255.255" if proto == "artnet" else None)
            try:
                senders[proto].send(int(o.get("universe", 1)), data, ip)
            except (OSError, ValueError) as e:              # one bad interface must not stop the rest
                self._status["error"] = f"DMX output to {ip or 'multicast'}: {e}"

        nf = len(frames)
        last = -1
        try:
            while not stop.is_set():
                i = int(clock() * fps) % nf          # clock() reads the live (chaseable) origin
                if i != last:
                    frame = frames[i]
                    for key, data in frame.items():
                        send(key, bytes(data))
                    last = i
                    self._status["dmx_frames_sent"] += 1
                    self._status["dmx_universes"] = len(frame)
                    self._status["dmx_frame_index"] = i
                time.sleep(min(0.004, 1.0 / (fps * 4)))
        finally:
            for _ in range(3):                              # leave no fixture lit when the show ends
                for key in outputs:
                    send(key, bytes(512))
            for sender in senders.values():
                sender.close()


if __name__ == "__main__":
    # --- end-to-end lock-step test: DMX → a local sACN receiver, laser → the Ether Dream sim ---
    import socket
    import sys
    import os
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from engine.etherdream_sim import SimDAC
    from engine.sacn import E131_PORT

    # sACN receiver on 127.0.0.1 (unicast); parse universe + first 4 channel slots
    rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    rx.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    rx.bind(("127.0.0.1", E131_PORT))
    rx.settimeout(0.5)
    seen = []

    def recv_loop(stop_at):
        while time.time() < stop_at:
            try:
                pkt, _ = rx.recvfrom(2048)
            except socket.timeout:
                continue
            if len(pkt) >= 130 and pkt[:4] == b"\x00\x10\x00\x00":          # E1.31 root preamble
                uni = (pkt[113] << 8) | pkt[114]                           # universe field
                vals = list(pkt[126:130])                                  # DMX channels 1-4 (after 0x00 start code)
                seen.append((round(time.time(), 3), uni, vals))

    sim1 = SimDAC("127.0.0.1")                              # DAC #1 — binds + starts accept thread in __init__
    sim2 = SimDAC("127.0.0.1")                              # DAC #2 (second projector)
    rx_stop = time.time() + 1.6
    rxt = threading.Thread(target=recv_loop, args=(rx_stop,), daemon=True); rxt.start()

    # two show frames: frame0 red par @ full, frame1 green par — on universe 1, channels 1-3
    dmx_frames = [
        {"1": [255, 0, 0] + [0] * 509},
        {"1": [0, 255, 0] + [0] * 509},
    ]
    # flat point-lists (the shape renderZoneFrames feeds the DAC): a short line per frame
    laser_a = [
        [{"x": -0.5, "y": -0.5, "r": 255, "g": 0, "b": 0}, {"x": 0.5, "y": 0.5, "r": 255, "g": 0, "b": 0}],
        [{"x": -0.5, "y": 0.5, "r": 0, "g": 255, "b": 0}, {"x": 0.5, "y": -0.5, "r": 0, "g": 255, "b": 0}],
    ]
    laser_b = [[{"x": 0, "y": -0.6, "r": 0, "g": 0, "b": 255}, {"x": 0, "y": 0.6, "r": 0, "g": 0, "b": 255}]]
    p = ShowPlayer()
    st = p.start(dur=1.2, fps=4, dmx_frames=dmx_frames, dmx_out={"proto": "sacn", "ip": "127.0.0.1"},
                 lasers=[{"ip": "127.0.0.1", "frames": laser_a, "pps": 20000, "port": sim1.port},
                         {"ip": "127.0.0.1", "frames": laser_b, "pps": 20000, "port": sim2.port}])
    time.sleep(1.3)
    p.stop()
    rxt.join(timeout=1.0)
    sim1.close(); sim2.close()

    universes_seen = {u for _, u, _ in seen}
    reds = [v for _, u, v in seen if v and v[0] > 200 and v[1] < 50]       # frame0-ish
    greens = [v for _, u, v in seen if v and len(v) > 1 and v[1] > 200 and v[0] < 50]  # frame1-ish
    assert seen, "no sACN packets received"
    assert 1 in universes_seen, universes_seen
    assert reds and greens, f"DMX frames did not advance: reds={len(reds)} greens={len(greens)}"
    assert len(st.get("lasers") or []) == 2, st.get("lasers")
    assert sim1.points > 0 and sim1.began, f"DAC1 got no points: {sim1.points} began={sim1.began}"
    assert sim2.points > 0 and sim2.began, f"DAC2 got no points: {sim2.points} began={sim2.began}"
    assert not p.state().get("error"), p.state().get("error")
    # --- timecode chase: sync() jumps the show's clock; DMX frame index follows ---
    sim3 = SimDAC("127.0.0.1")
    chase_frames = [{"1": [i, 0, 0] + [0] * 509} for i in range(10)]     # 10 frames, ch1 = index
    p2 = ShowPlayer()
    p2.start(dur=6, fps=10, dmx_frames=chase_frames, dmx_out={"proto": "sacn", "ip": "127.0.0.1"},
             lasers=[{"ip": "127.0.0.1", "frames": laser_a, "pps": 20000, "port": sim3.port}])
    time.sleep(0.45)                                   # (+0.2s inside start) free-run to ~frame 6
    idx_free = p2.state().get("dmx_frame_index")
    p2.sync(5.0)                                       # jump FORWARD to show-time 5.0s → frame 50%10=0..
    time.sleep(0.05); idx_fwd = p2.state().get("dmx_frame_index")
    r = p2.sync(0.1)                                   # jump BACKWARD to 0.1s → frame ~1 (free-run can't)
    time.sleep(0.05); idx_back = p2.state().get("dmx_frame_index")
    p2.stop(); sim3.close()
    assert r.get("ok") and p2.state().get("chasing"), r
    assert idx_free >= 5, f"free-run should have reached a high frame, got {idx_free}"
    # forward jump to 5.0s: int(5.0*10)%10 = 0, plus ~0.05s read delay → 0 or 1
    assert idx_fwd in (0, 1), f"chase to 5.0s expected frame 0-1, got {idx_fwd}"
    # backward jump to 0.1s: int(~0.15*10) → 1 or 2 — and strictly less than the free-run frame
    assert idx_back in (1, 2) and idx_back < idx_free, f"backward chase failed: free={idx_free} back={idx_back}"

    # --- two controllers sharing a universe number stay separate; fixtures go dark at the end ---
    del seen[:]
    rxt = threading.Thread(target=recv_loop, args=(time.time() + 1.0,), daemon=True); rxt.start()
    p3 = ShowPlayer()
    outs = {"a": {"proto": "sacn", "ip": "127.0.0.1", "universe": 7},
            "b": {"proto": "sacn", "ip": "127.0.0.1", "universe": 7}}
    p3.start(dur=0.3, fps=10, dmx_out={"outputs": outs},
             dmx_frames=[{"a": [11] + [0] * 511, "b": [22] + [0] * 511}])
    time.sleep(0.5); rxt.join(timeout=1.0)
    firsts = [v[0] for _, u, v in seen if u == 7]
    assert 11 in firsts and 22 in firsts, firsts
    assert firsts[-1] == 0 and not p3.state()["playing"], (firsts[-4:], p3.state())
    p3.stop()

    print(f"showplayer.py OK — {len(seen)} sACN pkts (uni {universes_seen}, "
          f"red={len(reds)} green={len(greens)} frames advanced), 2 laser DACs "
          f"(DAC1 pts={sim1.points}, DAC2 pts={sim2.points}); timecode chase: free-ran to frame {idx_free}, "
          f"synced fwd 5.0s→{idx_fwd}, back 0.1s→{idx_back} — DMX + multi-DAC laser locked & chaseable")
    rx.close()
