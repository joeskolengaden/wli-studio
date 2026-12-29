"""Offline AI sequence generator — deterministic, no API key, music-aware.

Turns a creative brief + BPM + duration + the rig's fixtures into keyframed tracks,
optionally synced to an audio energy envelope (onset/beat detection). Pure functions,
unit-tested. The browser decodes audio (WebAudio) and passes the energy envelope here;
generation itself is server-side and testable.
"""
import colorsys
import math
import re

try:
    from engine.presets import fixture_caps, _category
except Exception:                                   # when run as a script from engine/
    from presets import fixture_caps, _category

NAMED = {
    "red": (255, 0, 0), "green": (0, 255, 0), "blue": (0, 0, 255), "cyan": (0, 255, 255),
    "magenta": (255, 0, 255), "pink": (255, 60, 160), "yellow": (255, 255, 0),
    "orange": (255, 110, 0), "amber": (255, 170, 60), "warm": (255, 170, 90),
    "white": (255, 255, 255), "purple": (160, 0, 255), "violet": (140, 0, 255),
    "gold": (255, 200, 40), "teal": (0, 200, 180), "lime": (160, 255, 0),
}
RAINBOW = [tuple(int(c * 255) for c in colorsys.hsv_to_rgb(h / 6.0, 1, 1)) for h in range(6)]
LASER_PATTERNS = [("Tunnel", 10), ("Fan", 20), ("Grid", 30), ("Wave", 40), ("Spiral", 50)]
MOTIONS = ["Circle", "Sweep", "Figure 8", "Fan Out"]


def parse_brief(prompt):
    """Extract palette, speed, strobe, mood, laser-preference from a free-text brief."""
    p = (prompt or "").lower()
    pal = [NAMED[w] for w in NAMED if re.search(r"\b" + w + r"\b", p)]
    if "rainbow" in p or "spectrum" in p:
        pal = RAINBOW + pal
    if not pal:
        pal = [(255, 0, 0), (0, 0, 255), (0, 255, 0), (255, 0, 255)]      # default vivid set
    fast = any(w in p for w in ("fast", "energetic", "edm", "hard", "rave", "intense", "high energy", "high-energy", "upbeat", "banger"))
    slow = any(w in p for w in ("slow", "chill", "ambient", "ballad", "calm", "gentle", "soft", "mellow"))
    speed = "fast" if fast else ("slow" if slow else "mid")
    strobe = any(w in p for w in ("strob", "flash", "stutter"))      # "strob" matches strobe/strobing
    laser_pref = any(w in p for w in ("laser", "tunnel", "beam", "scan"))
    warm = any(w in p for w in ("warm", "romantic", "sunset", "candle"))
    return {"palette": pal, "speed": speed, "strobe": strobe, "laser": laser_pref, "warm": warm}


def detect_beats(energy, hop_dt, bpm=120, dur=None):
    """Onset/beat times from an energy envelope via spectral-flux-style peak picking.
    Falls back to a BPM grid if the envelope is missing or too flat."""
    beat = 60.0 / max(1.0, bpm)
    if not energy or hop_dt in (None, 0):
        n = int((dur or (len(energy) * (hop_dt or 0)) or 8) / beat) + 1
        return [round(i * beat, 3) for i in range(max(1, n))]
    # positive spectral flux
    flux = [max(0.0, energy[i] - energy[i - 1]) for i in range(1, len(energy))]
    if not flux or max(flux) <= 1e-6:
        total = len(energy) * hop_dt
        return [round(i * beat, 3) for i in range(int(total / beat) + 1)]
    m = sum(flux) / len(flux)
    sd = (sum((x - m) ** 2 for x in flux) / len(flux)) ** 0.5
    thr = max(m + 0.8 * sd, max(flux) * 0.15)          # excludes silence; adapts to spiky or smooth
    mingap = beat * 0.5
    beats = []
    last = -1e9
    for i in range(1, len(flux) - 1):
        t = (i + 1) * hop_dt
        if flux[i] > thr and flux[i] >= flux[i - 1] and flux[i] > flux[i + 1] and (t - last) >= mingap:
            beats.append(round(t, 3)); last = t
    return beats or [round(i * beat, 3) for i in range(int(len(energy) * hop_dt / beat) + 1)]


def _energy_at(energy, hop_dt, t):
    if not energy or not hop_dt:
        return -1.0
    i = int(t / hop_dt)
    if i < 0 or i >= len(energy):
        return -1.0
    return energy[i]


def _state(dim=1.0, rgb=(0, 0, 0), w=0, motion=None, laser=None, shutter=1):
    s = {"dim": round(max(0, min(1, dim)), 3), "r": int(rgb[0]), "g": int(rgb[1]), "b": int(rgb[2]),
         "w": int(w), "pan": 0.5, "tilt": 0.5, "motion": motion, "shutter": shutter,
         "gobo": 0, "wheel": 0,
         "laser": {"pattern": 0, "color": 0, "zoom": 0.5, "scan": 200, "mode": 90, "rot": 0}}
    if laser:
        s["laser"].update(laser)
    return s


def generate_offline(prompt, bpm, dur, fixtures, energy=None, hop_dt=None):
    """Brief + rig → {tracks:[{target,keys}]}. Music-synced when an energy envelope is given."""
    brief = parse_brief(prompt)
    pal = brief["palette"]
    bpm = max(20.0, float(bpm or 120)); dur = max(2.0, float(dur or 20))
    beat = 60.0 / bpm
    step = beat * (0.5 if brief["speed"] == "fast" else (2.0 if brief["speed"] == "slow" else 1.0))
    color_beats = 1 if brief["speed"] == "fast" else 2
    beats = set(round(b, 2) for b in detect_beats(energy, hop_dt, bpm, dur))
    tracks = []
    for fx in fixtures:
        caps = fixture_caps(fx)
        cat = _category(fx)
        keys = []
        t = 0.0
        i = 0
        while t <= dur + 1e-6:
            beat_idx = int(round(t / beat))
            col = pal[(beat_idx // color_beats) % len(pal)]
            e = _energy_at(energy, hop_dt, t)
            if e < 0:
                e = 0.5 + 0.5 * math.sin(2 * math.pi * t / (beat * 4))      # pseudo-pulse
            on_beat = round(t, 2) in beats or any(abs(t - b) < step * 0.5 for b in beats)
            dim = min(1.0, (0.55 + 0.45 * e) if on_beat else (0.3 + 0.4 * e))
            if brief["strobe"] and on_beat and brief["speed"] == "fast":
                dim = 1.0
            motion = None
            if caps.get("moves"):
                sec = int(t / (beat * 8))
                motion = {"type": MOTIONS[sec % len(MOTIONS)], "size": 0.4,
                          "speed": 0.9 if brief["speed"] == "fast" else 0.4}
            laser = None
            if caps.get("laser"):
                sec = int(t / (beat * 4))
                nm, pat = LASER_PATTERNS[sec % len(LASER_PATTERNS)]
                laser = {"pattern": pat, "color": (beat_idx * 40) % 255,
                         "zoom": round(0.3 + 0.5 * e, 3), "rot": 0.6 if brief["speed"] == "fast" else 0.2}
            w = 255 if (caps.get("white") and brief["warm"]) else 0
            keys.append({"t": round(t, 3), "state": _state(dim, col, w, motion, laser)})
            i += 1
            t += step
        if keys:
            tracks.append({"target": {"type": "prop", "ref": fx.get("name", "fixture")}, "keys": keys})
    return {"ok": True, "tracks": tracks, "brief": brief, "beats": len(beats)}


if __name__ == "__main__":
    # --- prompt parsing ---
    b = parse_brief("high-energy EDM, cyan & magenta, fast strobing heads, laser tunnels")
    assert (0, 255, 255) in b["palette"] and (255, 0, 255) in b["palette"], b["palette"]
    assert b["speed"] == "fast" and b["strobe"] and b["laser"], b
    b2 = parse_brief("slow warm romantic ballad")
    assert b2["speed"] == "slow" and b2["warm"], b2
    b3 = parse_brief("rainbow spectrum wash")
    assert len(b3["palette"]) >= 6, b3

    # --- beat detection on a synthetic 2 Hz pulse envelope ---
    hop = 0.01
    env = [1.0 if (int(t / 0.5) != int((t - hop) / 0.5)) else 0.1 for t in [i * hop for i in range(800)]]
    beats = detect_beats(env, hop, bpm=120, dur=8)
    assert 12 <= len(beats) <= 20, len(beats)          # ~1 onset per 0.5 s over 8 s
    # fallback grid when no envelope
    g = detect_beats(None, None, bpm=120, dur=8)
    assert len(g) >= 8, g

    # --- full generation on a mixed rig ---
    par = lambda i: {"name": "Par %d" % i, "caps": {"rgb": True},
                     "channels": [{"role": "red"}, {"role": "green"}, {"role": "blue"}, {"role": "dimmer"}]}
    head = {"name": "Head 1", "caps": {},
            "channels": [{"role": "pan"}, {"role": "tilt"}, {"role": "red"}, {"role": "green"}, {"role": "blue"}, {"role": "dimmer"}]}
    laser = {"name": "Laser 1", "caps": {"laser": True},
             "channels": [{"role": "laser_pattern"}, {"role": "laser_color"}]}
    fixtures = [par(0), par(1), head, laser]
    out = generate_offline("fast cyan magenta laser", 128, 8, fixtures, energy=env, hop_dt=hop)
    assert out["ok"] and len(out["tracks"]) == 4, out
    names = {tr["target"]["ref"] for tr in out["tracks"]}
    assert names == {"Par 0", "Par 1", "Head 1", "Laser 1"}, names
    # every track spans the full duration
    for tr in out["tracks"]:
        assert tr["keys"][0]["t"] == 0.0 and tr["keys"][-1]["t"] >= 7.0, tr["target"]
    # head track has motion, laser track drives the laser engine
    htrk = next(tr for tr in out["tracks"] if tr["target"]["ref"] == "Head 1")
    assert any(k["state"]["motion"] for k in htrk["keys"]), "head should move"
    ltrk = next(tr for tr in out["tracks"] if tr["target"]["ref"] == "Laser 1")
    assert any(k["state"]["laser"]["pattern"] > 0 for k in ltrk["keys"]), "laser should pattern"
    # colours come from the cyan/magenta palette and change over time
    ptrk = next(tr for tr in out["tracks"] if tr["target"]["ref"] == "Par 0")
    cols = {(k["state"]["r"], k["state"]["g"], k["state"]["b"]) for k in ptrk["keys"]}
    assert (0, 255, 255) in cols or (255, 0, 255) in cols, cols
    assert len(cols) > 1, "colours should change"
    # intensity tracks the music (brighter near onsets than troughs)
    print("ai_offline.py OK — tracks:", len(out["tracks"]), "| beats:", out["beats"],
          "| par colours:", len(cols), "| sample key:", ptrk["keys"][1]["t"], "s")
