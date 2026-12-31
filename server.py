#!/usr/bin/env python3
"""WLI Studio — local server.

Serves the web UI and provides output endpoints:
  GET  /api/profiles          fixture library + presets
  GET  /api/health            ping + which outputs are available
  POST /api/dmx               live output: {proto, ip, universes:[{u, d:[...]}]}
  POST /api/export/fseq       {channel_count, step_ms, frames:[[...]]}  -> writes .fseq
  GET  /api/projects          list saved projects
  GET  /api/project?name=     load a project
  POST /api/project           save {name, data}

Binds to 127.0.0.1 only, and refuses requests from other websites. Run:  python3 server.py  [port]
"""
import json
import math
import os
import signal
import sys
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# bundle-aware: PyInstaller unpacks data to sys._MEIPASS; else the script's dir.
HERE = getattr(sys, "_MEIPASS", None) or os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
# user-writable data root (never inside a read-only app bundle)
DATA = os.path.join(os.path.expanduser("~"), "Documents", "WLI Studio")
_OLD_DATA = os.path.join(os.path.expanduser("~"), "Documents", "LaserDMX Studio")
if os.path.isdir(_OLD_DATA) and not os.path.exists(DATA):
    try:
        os.rename(_OLD_DATA, DATA)        # carry saved shows/sequences across the rename
    except OSError:
        pass
PROJECTS = os.path.join(DATA, "projects")      # exports (.fseq/.ild) + legacy
SHOWS = os.path.join(DATA, "shows")            # show directories (patch + groups + controllers)
SEQS = os.path.join(DATA, "sequences")         # reusable sequences, shared across shows
FIXLIB = os.path.join(DATA, "fixtures")        # imported fixture profiles (.xmodel/.qxf)
DRAWINGS = os.path.join(DATA, "drawings")      # laser drawing files for the Bluetooth projector
for _d in (PROJECTS, SHOWS, SEQS, FIXLIB, DRAWINGS):
    os.makedirs(_d, exist_ok=True)

sys.path.insert(0, HERE)
from engine.sacn import SACNSender          # noqa: E402
from engine.artnet import ArtNetSender      # noqa: E402
from engine.fseqwriter import write_fseq    # noqa: E402
from engine.ildawriter import write_ild     # noqa: E402
from engine.importers import parse_xmodel, parse_qxf  # noqa: E402
from engine import xlights as xlx                       # noqa: E402

_sacn = SACNSender()
_artnet = ArtNetSender()


class DacManager:
    """Holds a single background Ether Dream streaming session (start/stop/status)."""
    def __init__(self):
        self.thread = None
        self.stop_evt = None
        self.status = {}
        self.ip = None
        self.lock = threading.RLock()

    def start(self, ip, frames, fps, pps, port=7765):
        with self.lock:
            return self._start(ip, frames, fps, pps, port)

    def _start(self, ip, frames, fps, pps, port):
        from engine.etherdream import stream_frames
        self.stop()                                   # end any prior session
        self.stop_evt = threading.Event()
        self.status = {"playing": False, "ip": ip, "fps": fps, "frames": len(frames)}
        self.ip = ip
        self.thread = threading.Thread(
            target=stream_frames,
            kwargs=dict(ip=ip, frames=frames, fps=fps, pps=pps,
                        stop=self.stop_evt, status=self.status, port=port),
            daemon=True)
        self.thread.start()
        import time as _t; _t.sleep(0.25)             # let it connect / surface an error
        return dict(self.status, running=self.thread.is_alive())

    def stop(self):
        if self.stop_evt:
            self.stop_evt.set()
        if self.thread:
            self.thread.join(timeout=2)
        running = bool(self.thread and self.thread.is_alive())
        self.thread = None; self.stop_evt = None
        return dict(self.status, running=running, stopped=True)

    def state(self):
        with self.lock:                               # not halfway through a restart
            return dict(self.status, running=bool(self.thread and self.thread.is_alive()))


_dac = DacManager()

from engine.showplayer import ShowPlayer  # noqa: E402
_show = ShowPlayer()                       # unified DMX+laser time-locked playback

MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml", ".ico": "image/x-icon"}
# any language and punctuation is fine in a show name; only path/reserved characters are not
SAFE = re.compile(r'^(?![. ])[^/\\:*?"<>|\x00-\x1f]{1,100}$')
MAX_BODY = 1024 * 1024 * 1024      # a long multi-universe show is a few hundred MB of JSON


def is_blank_fseq(path):
    """True for the all-dark uncompressed sequences _blank_fseq writes."""
    with open(path, "rb") as f:
        head = f.read(32)
        if len(head) < 32 or head[:4] != b"PSEQ" or head[20] & 15:
            return False
        f.seek(head[4] | head[5] << 8)
        while True:
            block = f.read(1 << 20)
            if not block:
                return True
            if block.count(0) != len(block):
                return False


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, data):
    """Write then rename, so a crash mid-save never leaves a truncated show."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(tmp, path)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length", 0))
        if not 0 <= n <= MAX_BODY:
            raise ValueError("request too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def _local(self):
        """Only this computer's own pages may talk to us. Without this, any website open in
        the browser could drive the lights or read saved shows (CSRF / DNS rebinding)."""
        port = self.server.server_address[1]
        hosts = {f"{h}:{port}" for h in ("127.0.0.1", "localhost", "[::1]")}
        origin = self.headers.get("Origin")
        return (self.headers.get("Host", "") in hosts
                and (origin is None or origin in {"http://" + h for h in hosts}))

    # ---- routing ----
    def do_GET(self):
        if not self._local():
            return self._send(403, {"error": "forbidden"})
        try:
            return self._get()
        except Exception as e:  # noqa: BLE001
            return self._send(500, {"error": str(e)})

    def _get(self):
        p = self.path.split("?", 1)[0]
        if p == "/" or p == "":
            return self._file("index.html")
        if p == "/api/health":
            return self._send(200, {"ok": True, "outputs": ["sacn", "artnet", "fseq"]})
        if p == "/api/profiles":
            return self._profiles()
        if p == "/api/projects":
            return self._send(200, {"projects": self._names(PROJECTS)})
        if p == "/api/shows":
            return self._send(200, {"shows": self._names(SHOWS)})
        if p == "/api/sequences":
            return self._send(200, {"sequences": self._names(SEQS)})
        if p == "/api/drawings":
            return self._send(200, {"drawings": self._names(DRAWINGS)})
        if p == "/api/drawing":
            return self._load_json(DRAWINGS, self._q("name"))
        if p == "/api/show":
            return self._load_json(SHOWS, self._q("name"))
        if p == "/api/sequence":
            return self._load_json(SEQS, self._q("name"))
        if p == "/api/project":
            return self._load_json(PROJECTS, self._q("name"))
        # static
        return self._file(p.lstrip("/"))

    def do_POST(self):
        if not self._local():
            return self._send(403, {"error": "forbidden"})
        p = self.path.split("?", 1)[0]
        try:
            if p == "/api/dmx":
                return self._dmx(self._body())
            if p == "/api/export/fseq":
                return self._fseq(self._body())
            if p == "/api/export/ild":
                return self._ild(self._body())
            if p == "/api/export/ild-anim":
                return self._ild_anim(self._body())
            if p == "/api/import/ild":
                return self._import_ild(self._body())
            if p == "/api/project":
                return self._save(self._body())
            if p == "/api/show":
                return self._store(SHOWS, self._body())
            if p == "/api/sequence":
                return self._store(SEQS, self._body())
            if p == "/api/drawing":
                return self._store(DRAWINGS, self._body())
            if p == "/api/drawing/delete":
                return self._delete(DRAWINGS, self._body())
            if p == "/api/import":
                return self._import(self._body())
            if p == "/api/import/xlights-bulk":
                return self._import_bulk(self._body())
            if p == "/api/export/xlights":
                return self._export_xlights(self._body())
            if p == "/api/import/xlights/layout":
                return self._import_xlights_layout(self._body())
            if p == "/api/import/xlights/sequence":
                return self._import_xlights_sequence(self._body())
            if p == "/api/ai":
                return self._ai(self._body())
            if p == "/api/laser/stream":
                return self._laser_stream(self._body())
            if p == "/api/laser/dac/discover":
                return self._dac_discover()
            if p == "/api/laser/blank-fseq":
                return self._blank_fseq(self._body())
            if p == "/api/fpp/send":
                return self._fpp_send(self._body())
            if p == "/api/laser/dac/start":
                return self._dac_start(self._body())
            if p == "/api/laser/dac/stop":
                return self._send(200, {"ok": True, **_dac.stop()})
            if p == "/api/laser/dac/status":
                return self._send(200, {"ok": True, **_dac.state()})
            if p == "/api/presets/auto":
                return self._presets_auto(self._body())
            if p == "/api/presets/effect":
                return self._presets_effect(self._body())
            if p == "/api/timecode/decode-ltc":
                return self._tc_decode(self._body())
            if p == "/api/timecode/generate-ltc":
                return self._tc_generate(self._body())
            if p == "/api/show/play":
                return self._show_play(self._body())
            if p == "/api/show/stop":
                return self._send(200, _show.stop())
            if p == "/api/show/status":
                return self._send(200, _show.state())
            if p == "/api/show/sync":
                return self._send(200, _show.sync(float(self._body().get("t", 0))))
        except Exception as e:  # noqa: BLE001
            return self._send(500, {"error": str(e)})
        self._send(404, {"error": "no route"})

    # ---- handlers ----
    def _dmx(self, b):
        proto = b.get("proto", "sacn")
        ip = b.get("ip") or None
        sent = 0
        for u in b.get("universes", []):
            data = bytes(max(0, min(255, int(x))) for x in u.get("d", []))
            if proto == "artnet":
                sent += _artnet.send(int(u["u"]), data, ip or "255.255.255.255")
            else:
                sent += _sacn.send(int(u["u"]), data, ip)
        return self._send(200, {"ok": True, "bytes": sent, "proto": proto})

    def _fseq(self, b):
        cc = int(b["channel_count"])
        step = int(b.get("step_ms", 50))
        if not (0 < cc <= 2_000_000 and 0 < step <= 255 and b.get("frames")):
            return self._send(400, {"error": "need frames, 1+ channels and a 1-255 ms step"})
        frames = [bytes(max(0, min(255, int(x))) for x in fr) for fr in b["frames"]]
        name = b.get("name", "laserdmx")
        name = name if SAFE.match(str(name)) else "laserdmx"
        path = os.path.join(PROJECTS, name + ".fseq")
        info = write_fseq(path, frames, cc, step)
        return self._send(200, {"ok": True, **info})

    def _ild(self, b):
        name = b.get("name", "laserart")
        name = name if SAFE.match(str(name)) else "laserart"
        pts = b.get("points", [])
        path = os.path.join(PROJECTS, name + ".ild")
        info = write_ild(path, pts, name=name[:8].upper())
        return self._send(200, {"ok": True, **info})

    def _ild_anim(self, b):
        from engine.ildawriter import write_ild_anim
        name = b.get("name", "lasertl")
        name = name if SAFE.match(str(name)) else "lasertl"
        frames = b.get("frames", [])
        path = os.path.join(PROJECTS, name + ".ild")
        fps = int(b.get("fps") or 0)
        # the .ild format has no timing: note the frame rate in the company field for players (LaserDAC on FPP)
        extra = {"company": "WLI@%d" % fps} if 0 < fps < 1000 else {}
        info = write_ild_anim(path, frames, name=name[:8].upper(), **extra)
        return self._send(200, {"ok": True, **info})

    def _dac_discover(self):
        from engine.etherdream import discover
        try:
            return self._send(200, {"ok": True, "dacs": discover()})
        except OSError as e:
            return self._send(200, {"ok": False, "error": "Cannot listen for DACs (%s). "
                                    "Close other laser software, or type the address." % e})

    def _blank_fseq(self, b):
        """A dark sequence to start a laser-only show on FPP. Never replaces a sequence with real data in it."""
        name, seconds = str(b.get("name", "")), float(b.get("seconds", 0))
        if not SAFE.match(name) or not 0 < seconds <= 3600:
            return self._send(400, {"error": "need a name and a length of up to an hour"})
        path = os.path.join(PROJECTS, name + ".fseq")
        if os.path.exists(path) and not is_blank_fseq(path):
            return self._send(200, {"ok": True, "kept": True, "path": path})
        step = 50
        write_fseq(path, [bytes(512)] * math.ceil(seconds * 1000 / step), 512, step)
        return self._send(200, {"ok": True, "kept": False, "path": path})

    def _fpp_send(self, b):
        """Upload the exported laser files (and, if the controller lacks it, the sequence) to FPP."""
        from engine.fpp import send_show
        name, lasers = str(b.get("name", "")), int(b.get("lasers", 0))
        if not SAFE.match(name) or not 1 <= lasers <= 16:
            return self._send(400, {"error": "need a show name and 1 to 16 lasers"})
        files = []
        for i in range(1, lasers + 1):
            path = os.path.join(PROJECTS, "%s_Laser%d.ild" % (name, i))
            if not os.path.exists(path):
                return self._send(400, {"error": "Export the laser files first (%s is missing)." % os.path.basename(path)})
            with open(path, "rb") as f:                  # LaserDAC plays <sequence>.ild on its first laser
                files.append(("%s.ild" % name if i == 1 else "%s_Laser%d.ild" % (name, i), f.read()))
        fseq = None
        path = os.path.join(PROJECTS, name + ".fseq")
        if os.path.exists(path):
            with open(path, "rb") as f:
                fseq = f.read()
        try:
            r = send_show(str(b.get("host", "")), name, files, fseq=fseq, seconds=float(b.get("seconds", 0)))
        except ValueError as e:
            return self._send(400, {"error": str(e)})
        return self._send(200, {"ok": True, **r})

    def _import_ild(self, b):
        """Parse an uploaded .ild (base64 in b['b64']) into frames of coloured paths."""
        import base64
        from engine.ildareader import read_ild
        try:
            r = read_ild(base64.b64decode(b.get("b64", "")))
        except ValueError as e:
            return self._send(400, {"error": str(e)})
        return self._send(200, {"ok": True, **r})

    # ---- xLights interop ----
    def _export_xlights(self, b):
        show = b.get("show") or {}
        name = b.get("name", "show")
        name = name if SAFE.match(str(name)) else "show"
        outdir = os.path.join(PROJECTS, name + "-xlights")
        os.makedirs(outdir, exist_ok=True)
        rgb = xlx.export_rgbeffects(show)
        with open(os.path.join(outdir, "xlights_rgbeffects.xml"), "w", encoding="utf-8") as f:
            f.write(rgb)
        models = os.path.join(outdir, "models")
        os.makedirs(models, exist_ok=True)
        xmodels = []
        used = set()
        for p in show.get("props", []):
            stem = re.sub(r"[^\w-]+", "_", p.get("name", "fixture")) or "fixture"
            fn, n = stem + ".xmodel", 2
            while fn.lower() in used:
                fn, n = f"{stem}_{n}.xmodel", n + 1
            used.add(fn.lower())
            with open(os.path.join(models, fn), "w", encoding="utf-8") as f:
                f.write(xlx.export_xmodel(p))
            xmodels.append("models/" + fn)
        return self._send(200, {"ok": True, "dir": outdir, "rgbeffects": "xlights_rgbeffects.xml",
                                "xmodels": xmodels, "models": len(show.get("props", [])),
                                "groups": len(show.get("groups", [])),
                                "note": "Open xlights_rgbeffects.xml as an xLights show folder. Play the WLI .fseq export in xLights/FPP for the sequence."})

    def _import_xlights_layout(self, b):
        content = b.get("content", "")
        if not content.strip():
            return self._send(400, {"error": "empty layout file"})
        res = xlx.parse_rgbeffects(content)
        return self._send(200, {"ok": True, **res,
                                "counts": {"props": len(res["props"]), "groups": len(res["groups"])}})

    def _import_xlights_sequence(self, b):
        import base64
        props = b.get("props") or []
        if b.get("b64"):
            data = base64.b64decode(b["b64"])
        else:
            return self._send(400, {"error": "no fseq data"})
        rd = xlx.read_fseq(data)
        seq = xlx.fseq_to_sequence(rd["frames"], rd["step_ms"], props)
        total_keys = sum(len(l["keys"]) for t in seq["tracks"] for l in t["layers"])
        return self._send(200, {"ok": True, "sequence": seq,
                                "meta": {"frames": rd["num_frames"], "channels": rd["channel_count"],
                                         "step_ms": rd["step_ms"], "seconds": seq["dur"],
                                         "tracks": len(seq["tracks"]), "keys": total_keys}})

    def _save(self, b):
        name = b.get("name", "")
        if not SAFE.match(name):
            return self._send(400, {"error": 'name cannot start with a dot or contain / \\ : * ? " < > |'})
        write_json(os.path.join(PROJECTS, name + ".json"), b.get("data", {}))
        return self._send(200, {"ok": True, "name": name})

    # ---- fixture library (base + imported) ----
    def _profiles(self):
        base = read_json(os.path.join(HERE, "profiles.json"))
        keys = {fx["key"] for fx in base["fixtures"]}
        for f in sorted(os.listdir(FIXLIB)):
            if not f.endswith(".json"):
                continue
            try:
                fx = read_json(os.path.join(FIXLIB, f))
            except (ValueError, OSError):
                continue
            if fx.get("key") and fx["key"] not in keys:
                base["fixtures"].append(fx); keys.add(fx["key"])
        return self._send(200, base)

    def _import(self, b):
        kind, content = b.get("kind"), b.get("content", "")
        try:
            prof = parse_xmodel(content) if kind == "xmodel" else parse_qxf(content, b.get("mode")) if kind == "qxf" else None
        except Exception as e:  # noqa: BLE001
            return self._send(400, {"error": "parse failed: " + str(e)})
        if not prof:
            return self._send(400, {"error": "unknown kind"})
        write_json(os.path.join(FIXLIB, prof["key"] + ".json"), prof)
        return self._send(200, {"ok": True, "profile": prof})

    def _laser_stream(self, b):
        from engine.etherdream import stream
        ip = b.get("ip", "").strip()
        if not ip:
            return self._send(400, {"error": "Enter the Ether Dream DAC IP"})
        return self._send(200, stream(ip, b.get("points", []), int(b.get("pps", 30000)), float(b.get("seconds", 4))))

    def _dac_start(self, b):
        ip = b.get("ip", "").strip()
        if not ip:
            return self._send(400, {"error": "Enter the Ether Dream DAC IP"})
        frames = b.get("frames", [])
        if not frames:
            return self._send(400, {"error": "No frames to stream"})
        info = _dac.start(ip, frames, int(b.get("fps", 30)), int(b.get("pps", 30000)),
                          port=int(b.get("port", 7765)))
        return self._send(200, {"ok": not info.get("error"), **info})

    def _presets_auto(self, b):
        from engine.presets import auto_all
        return self._send(200, {"ok": True, **auto_all(b.get("fixtures", []))})

    def _presets_effect(self, b):
        from engine.presets import materialize_group_effect
        keys = materialize_group_effect(b.get("type", "Chase"), b.get("members", []),
                                        float(b.get("dur", 20)), float(b.get("bpm", 120)),
                                        b.get("pos") or None)
        return self._send(200, {"ok": True, "keys": keys})

    def _show_play(self, b):
        """Unified playback: DMX frames + laser frames (one or many DACs) from ONE clock (time-locked)."""
        dmx_frames = b.get("dmx_frames") or None
        laser = b.get("laser") or None
        lasers = b.get("lasers") or None
        if not dmx_frames and not laser and not lasers:
            return self._send(400, {"error": "nothing to play — provide dmx_frames and/or laser(s)"})
        _dac.stop()                                   # a DAC accepts one connection at a time
        st = _show.start(dur=float(b.get("dur", 30)), fps=float(b.get("fps", 30)),
                         dmx_frames=dmx_frames, dmx_out=b.get("dmx_out") or {"proto": "sacn"},
                         laser=laser, lasers=lasers, start_at=float(b.get("start_at", 0)))
        return self._send(200, {"ok": not st.get("error"), **st})

    def _tc_decode(self, b):
        import base64
        from engine.timecode import decode_ltc_wav
        data = base64.b64decode(b.get("b64", ""))
        return self._send(200, {"ok": True, **decode_ltc_wav(data)})

    def _tc_generate(self, b):
        import base64
        from engine.timecode import generate_ltc_wav
        wav = generate_ltc_wav(int(b.get("h", 0)), int(b.get("m", 0)), int(b.get("s", 0)), int(b.get("f", 0)),
                               float(b.get("fps", 25)), int(b.get("sample_rate", 48000)), float(b.get("seconds", 1)))
        name = b.get("name", "ltc"); name = name if SAFE.match(str(name)) else "ltc"
        if b.get("save"):
            with open(os.path.join(PROJECTS, name + ".wav"), "wb") as f:
                f.write(wav)
        return self._send(200, {"ok": True, "b64": base64.b64encode(wav).decode(), "bytes": len(wav)})

    def _ai(self, b):
        if b.get("engine") == "claude":
            from engine.ai import generate
            r = generate(b.get("prompt", ""), b.get("bpm", 120), b.get("dur", 30), b.get("fixtures", []), b.get("key", ""))
        else:
            from engine.ai_offline import generate_offline
            r = generate_offline(b.get("prompt", ""), b.get("bpm", 120), b.get("dur", 30),
                                 b.get("fixtures", []), b.get("energy"), b.get("hop_dt"))
        return self._send(200, r)

    def _import_bulk(self, b):
        d = b.get("dir", ""); limit = int(b.get("limit", 3000))
        if not os.path.isdir(d):
            return self._send(400, {"error": "not a directory: " + d})
        cnt = 0; names = []
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(".xmodel") or cnt >= limit:
                continue
            try:
                prof = parse_xmodel(open(os.path.join(d, fn), encoding="utf-8", errors="ignore").read())
                write_json(os.path.join(FIXLIB, prof["key"] + ".json"), prof)
                cnt += 1
                if len(names) < 8:
                    names.append(prof["name"])
            except Exception:  # noqa: BLE001
                continue
        return self._send(200, {"ok": True, "imported": cnt, "sample": names})

    # ---- generic named-JSON store (shows, sequences) ----
    def _q(self, key):
        from urllib.parse import parse_qs, urlparse
        return (parse_qs(urlparse(self.path).query).get(key) or [""])[0]

    @staticmethod
    def _names(d):
        return sorted(f[:-5] for f in os.listdir(d) if f.endswith(".json"))

    def _load_json(self, d, name):
        if not SAFE.match(name):
            return self._send(400, {"error": "bad name"})
        fp = os.path.join(d, name + ".json")
        if not os.path.exists(fp):
            return self._send(404, {"error": "not found"})
        return self._send(200, {"name": name, "data": read_json(fp)})

    def _store(self, d, b):
        name = b.get("name", "")
        if not SAFE.match(name):
            return self._send(400, {"error": 'name cannot start with a dot or contain / \\ : * ? " < > |'})
        write_json(os.path.join(d, name + ".json"), b.get("data", {}))
        return self._send(200, {"ok": True, "name": name})

    def _delete(self, d, b):
        name = b.get("name", "")
        if not SAFE.match(name):
            return self._send(400, {"error": "bad name"})
        fp = os.path.join(d, name + ".json")
        if not os.path.exists(fp):
            return self._send(404, {"error": "not found"})
        os.remove(fp)
        return self._send(200, {"ok": True, "name": name})

    def _file(self, rel):
        full = os.path.normpath(os.path.join(WEB, rel))
        if not full.startswith(os.path.normpath(WEB) + os.sep) or not os.path.isfile(full):
            return self._send(404, {"error": "not found", "path": rel})
        ext = os.path.splitext(full)[1]
        with open(full, "rb") as f:
            data = f.read()
        self._send(200, data, MIME.get(ext, "application/octet-stream"))


def _free_port(start):
    import socket as sk
    for p in range(start, start + 50):
        s = sk.socket(sk.AF_INET, sk.SOCK_STREAM)
        if os.name != "nt":      # match the server, so a just-closed port is not skipped
            s.setsockopt(sk.SOL_SOCKET, sk.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", p)); s.close(); return p
        except OSError:
            s.close()
    return start


def main():
    args = sys.argv[1:]
    do_open = "--open" in args
    nums = [a for a in args if a.isdigit()]
    want = int(nums[0]) if nums else 8787
    port = _free_port(want)
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    url = f"http://127.0.0.1:{port}"
    print(f"WLI Studio -> {url}  (Ctrl-C to stop)", flush=True)
    if do_open:
        import webbrowser
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    def on_term(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, on_term)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:                     # never leave lasers streaming or fixtures lit behind us
        _dac.stop()
        _show.stop()
        srv.server_close()


if __name__ == "__main__":
    main()
