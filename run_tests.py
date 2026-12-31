#!/usr/bin/env python3
"""WLI Studio regression runner — one command for the whole suite.

  python3 run_tests.py

Runs every engine module's self-test, then boots the real server on a free port
and smoke-tests the key HTTP endpoints (presets, AI offline, timecode LTC round-trip,
fixture import). Exit code 0 only if everything passes.
"""
import http.client
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.error, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.join(ROOT, "engine")

# modules with a self-test __main__ (exclude: __init__, ai=needs API key, etherdream_sim=long-running server)
ENGINE_TESTS = ["timecode", "ai_offline", "presets", "etherdream", "ildareader",
                "ildawriter", "importers", "xlights", "fseqwriter", "sacn", "artnet", "fpp"]

GREEN, RED, DIM, RST = "\033[32m", "\033[31m", "\033[2m", "\033[0m"
passed = failed = 0


def ok(name):
    global passed; passed += 1; print(f"  {GREEN}PASS{RST} {name}")


def bad(name, detail=""):
    global failed; failed += 1; print(f"  {RED}FAIL{RST} {name}{(' — ' + detail) if detail else ''}")


def run_engine_tests():
    print("engine self-tests")
    for m in ENGINE_TESTS:
        try:
            r = subprocess.run([sys.executable, m + ".py"], cwd=ENGINE,
                               capture_output=True, text=True, timeout=60)
            ok(m) if r.returncode == 0 else bad(m, (r.stderr.strip().splitlines() or [""])[-1][:120])
        except Exception as e:  # noqa: BLE001
            bad(m, str(e)[:120])
    # showplayer imports the engine package, so run it as a module from the project root
    try:
        r = subprocess.run([sys.executable, "-m", "engine.showplayer"], cwd=ROOT,
                           capture_output=True, text=True, timeout=30)
        ok("showplayer (DMX+laser lock-step)") if r.returncode == 0 else bad("showplayer", (r.stderr.strip().splitlines() or [""])[-1][:120])
    except Exception as e:  # noqa: BLE001
        bad("showplayer", str(e)[:120])


def run_web_tests():
    print("laser engine tests (web)")
    node = shutil.which("node")
    if not node:                       # the app itself needs no Node; only these tests do
        print(f"  {DIM}skipped: Node.js not installed{RST}"); return
    for script, what in (("laser_test.js", "laser effects, mapping, routing"), ("lightelf_test.js", "Bluetooth laser protocol and link")):
        r = subprocess.run([node, os.path.join("tests", script)], cwd=ROOT, capture_output=True, text=True, timeout=120)
        ok(what) if r.returncode == 0 else bad(what, " | ".join(r.stdout.strip().splitlines()[:6])[:400])


def free_port(start=8900):
    for p in range(start, start + 60):
        s = socket.socket()
        try: s.bind(("127.0.0.1", p)); s.close(); return p
        except OSError: s.close()
    return start


def post(url, obj):
    req = urllib.request.Request(url, data=json.dumps(obj).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


def run_api_tests():
    print("server API smoke test")
    port = free_port()
    home = tempfile.TemporaryDirectory()                  # never touch the user's saved shows
    env = dict(os.environ, HOME=home.name, USERPROFILE=home.name)
    proc = subprocess.Popen([sys.executable, "server.py", str(port)], cwd=ROOT, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(50):                                        # wait until it serves
            try:
                if urllib.request.urlopen(base + "/", timeout=1).status == 200: break
            except Exception: time.sleep(0.1)
        else: return bad("server did not start")

        # index page
        try:
            html = urllib.request.urlopen(base + "/", timeout=5).read().decode(errors="ignore")
            ok("GET / serves UI") if "WLI" in html or "Studio" in html else bad("GET /", "no title")
        except Exception as e: bad("GET /", str(e)[:80])

        fixtures = [{"id": "p1", "name": "Par 1", "caps": {"rgb": True},
                     "channels": [{"role": "red"}, {"role": "green"}, {"role": "blue"}]},
                    {"id": "h1", "name": "Head 1", "caps": {"moves": True},
                     "channels": [{"role": "pan"}, {"role": "tilt"}, {"role": "dimmer"}]}]

        # laser-only helpers: blank sequence never replaces real data; bad input is refused
        try:
            made = post(base + "/api/laser/blank-fseq", {"name": "Laser Show", "seconds": 2.5})
            again = post(base + "/api/laser/blank-fseq", {"name": "Laser Show", "seconds": 4})
            post(base + "/api/export/fseq", {"name": "Real", "channel_count": 3, "step_ms": 50, "frames": [[9, 9, 9]]})
            real = post(base + "/api/laser/blank-fseq", {"name": "Real", "seconds": 4})
            size = os.path.getsize(made["path"])
            good = not made["kept"] and not again["kept"] and real["kept"] and size == 32 + 80 * 512
            ok("blank sequence for laser-only shows") if good else bad("blank-fseq", "%s %s %s" % (made, real, size))
        except Exception as e: bad("blank-fseq", str(e)[:80])
        for route, body in (("/api/laser/blank-fseq", {"name": "../x", "seconds": 1}),
                            ("/api/fpp/send", {"name": "NotExported", "lasers": 1, "host": "127.0.0.1:9"}),
                            ("/api/fpp/send", {"name": "x", "lasers": 99, "host": "a"})):
            try:
                post(base + route, body); bad("refuse " + route, "accepted " + str(body))
            except urllib.error.HTTPError as e:
                ok("refuses bad " + route) if e.code == 400 else bad("refuse " + route, str(e.code))
            except Exception as e: bad("refuse " + route, str(e)[:80])

        # auto-presets
        try:
            j = post(base + "/api/presets/auto", {"fixtures": fixtures})
            ok("POST /api/presets/auto") if j.get("presets") and j.get("groups") else bad("presets/auto", str(j)[:80])
        except Exception as e: bad("presets/auto", str(e)[:80])

        # AI offline → tracks drive both DMX fixture types
        try:
            j = post(base + "/api/ai", {"engine": "offline", "prompt": "fast cyan strobe laser",
                                        "bpm": 128, "dur": 8, "fixtures": fixtures})
            ok("POST /api/ai (offline)") if j.get("ok") and j.get("tracks") else bad("ai offline", str(j)[:80])
        except Exception as e: bad("ai offline", str(e)[:80])

        # timecode LTC generate → decode round-trip
        try:
            g = post(base + "/api/timecode/generate-ltc", {"h": 1, "m": 2, "s": 3, "f": 0, "fps": 25, "seconds": 0.4})
            d = post(base + "/api/timecode/decode-ltc", {"b64": g["b64"]})
            good = d.get("first") and d["first"]["h"] == 1 and d["first"]["m"] == 2
            ok("timecode LTC round-trip") if good else bad("timecode LTC", str(d)[:80])
        except Exception as e: bad("timecode LTC", str(e)[:80])

        # QLC+ .qxf import
        try:
            qxf = ("<FixtureDefinition><Manufacturer>Acme</Manufacturer><Model>Spot</Model>"
                   "<Mode Name='6ch'><Channel Name='Pan'/><Channel Name='Tilt'/><Channel Name='Dimmer'/>"
                   "<Channel Name='Red'/><Channel Name='Green'/><Channel Name='Blue'/></Mode>"
                   "<Channel Name='Pan'><Group>Pan</Group></Channel><Channel Name='Tilt'><Group>Tilt</Group></Channel>"
                   "<Channel Name='Dimmer'><Group>Intensity</Group></Channel>"
                   "<Channel Name='Red'><Colour>Red</Colour></Channel><Channel Name='Green'><Colour>Green</Colour></Channel>"
                   "<Channel Name='Blue'><Colour>Blue</Colour></Channel></FixtureDefinition>")
            j = post(base + "/api/import", {"kind": "qxf", "content": qxf})
            ok("POST /api/import (.qxf)") if (j.get("ok") or j.get("profile") or j.get("name")) else bad(".qxf import", str(j)[:80])
        except Exception as e: bad(".qxf import", str(e)[:80])

        # names in any language save and load back
        try:
            nm = "Joe's Xmas! \u0d15\u0d4d\u0d30\u0d3f\u0d38\u0d4d (v2)"
            post(base + "/api/sequence", {"name": nm, "data": {"bpm": 99}})
            got = json.loads(urllib.request.urlopen(base + "/api/sequence?name=" + urllib.parse.quote(nm), timeout=5).read())
            ok("save/load any show name") if got["data"]["bpm"] == 99 else bad("save/load name", str(got)[:80])
        except Exception as e: bad("save/load name", str(e)[:80])

        # laser drawing files: save, list, open, delete
        try:
            names = lambda: json.loads(urllib.request.urlopen(base + "/api/drawings", timeout=5).read())["drawings"]
            post(base + "/api/drawing", {"name": "Star logo", "data": {"kind": "wli-drawing", "shapes": []}})
            saved = json.loads(urllib.request.urlopen(base + "/api/drawing?name=Star%20logo", timeout=5).read())["data"]
            before = names(); post(base + "/api/drawing/delete", {"name": "Star logo"})
            good = saved["kind"] == "wli-drawing" and before == ["Star logo"] and names() == []
            try: post(base + "/api/drawing/delete", {"name": "../server"}); good = False
            except urllib.error.HTTPError as e: good = good and e.code == 400
            ok("drawing files save, open and delete") if good else bad("drawing files", str(before))
        except Exception as e: bad("drawing files", str(e)[:80])

        # other websites and path tricks are refused
        def status(path, headers=None, body=None):
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            c.request("POST" if body is not None else "GET", path, body=body, headers=headers or {})
            code = c.getresponse().status; c.close()
            return code
        try:
            got = [status("/api/sequences", {"Origin": "https://evil.example"}),
                   status("/api/dmx", {"Origin": "https://evil.example"}, "{}"),
                   status("/api/sequences", {"Host": "evil.example"}),
                   status("/../server.py"), status("/api/sequence?name=..%2F..%2Fx")]
            ok("cross-site and traversal requests refused") if got == [403, 403, 403, 404, 400] else bad("security", str(got))
        except Exception as e: bad("security", str(e)[:80])
    finally:
        proc.terminate()
        try: proc.wait(timeout=5)
        except Exception: proc.kill()
        home.cleanup()


if __name__ == "__main__":
    t0 = time.time()
    run_engine_tests()
    run_web_tests()
    run_api_tests()
    dur = time.time() - t0
    print(f"\n{GREEN if not failed else RED}{passed} passed, {failed} failed{RST}  {DIM}({dur:.1f}s){RST}")
    sys.exit(1 if failed else 0)
