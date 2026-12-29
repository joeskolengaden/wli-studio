#!/usr/bin/env python3
"""WLI Studio regression runner — one command for the whole suite.

  python3 run_tests.py

Runs every engine module's self-test, then boots the real server on a free port
and smoke-tests the key HTTP endpoints (presets, AI offline, timecode LTC round-trip,
fixture import). Exit code 0 only if everything passes.
"""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.join(ROOT, "engine")

# modules with a self-test __main__ (exclude: __init__, ai=needs API key, etherdream_sim=long-running server)
ENGINE_TESTS = ["timecode", "ai_offline", "presets", "etherdream", "ildareader",
                "ildawriter", "importers", "xlights", "fseqwriter", "sacn", "artnet"]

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
    proc = subprocess.Popen([sys.executable, "server.py", str(port)], cwd=ROOT,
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
            # clean up the test fixture so it doesn't clutter the real Add-prop palette
            try:
                key = (j.get("profile") or {}).get("key")
                home = os.path.expanduser("~/Documents/WLI Studio/fixtures")
                if key and os.path.exists(os.path.join(home, key + ".json")):
                    os.remove(os.path.join(home, key + ".json"))
            except Exception: pass
        except Exception as e: bad(".qxf import", str(e)[:80])
    finally:
        proc.terminate()
        try: proc.wait(timeout=5)
        except Exception: proc.kill()


if __name__ == "__main__":
    t0 = time.time()
    run_engine_tests()
    run_api_tests()
    dur = time.time() - t0
    print(f"\n{GREEN if not failed else RED}{passed} passed, {failed} failed{RST}  {DIM}({dur:.1f}s){RST}")
    sys.exit(1 if failed else 0)
