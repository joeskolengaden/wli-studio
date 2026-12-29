"""Optional Claude-API sequence generation. Offline engine lives in the browser;
this only runs when the user picks the Claude engine and provides a key."""
import json
import os
import urllib.error
import urllib.request

SCHEMA = ('Return ONLY JSON, no prose: {"tracks":[{"target":{"type":"group"|"prop","ref":"<fixture or group name>"},'
          '"keys":[{"t":<seconds>,"state":{"dim":0..1,"r":0..255,"g":0..255,"b":0..255,"w":0..255,'
          '"pan":0..1,"tilt":0..1,"motion":null|{"type":"Circle"|"Sweep"|"Figure 8"|"Fan Out","size":0..1,"speed":0..3},'
          '"laser":{"pattern":0..255,"color":0..255,"zoom":0..1,"rot":0..1,"mode":90,"scan":200},'
          '"shutter":1,"gobo":0,"wheel":0}}]}]}')


def _clampstate(s):
    d = {"dim": 1, "r": 0, "g": 0, "b": 0, "w": 0, "pan": 0.5, "tilt": 0.5, "motion": None,
         "shutter": 1, "strobe": 0, "gobo": 0, "wheel": 0, "laser": {"pattern": 0, "color": 0, "zoom": 0.5, "scan": 200, "mode": 90, "rot": 0}}
    if isinstance(s, dict):
        for k in ("dim", "pan", "tilt", "strobe"):
            if k in s: d[k] = max(0.0, min(1.0, float(s[k])))
        for k in ("r", "g", "b", "w", "gobo", "wheel", "shutter"):
            if k in s: d[k] = max(0, min(255, int(s[k])))
        if isinstance(s.get("motion"), dict):
            d["motion"] = {"type": str(s["motion"].get("type", "Circle")),
                           "size": max(0.0, min(1.0, float(s["motion"].get("size", .4)))),
                           "speed": max(0.0, min(3.0, float(s["motion"].get("speed", .5))))}
        if isinstance(s.get("laser"), dict):
            for k in ("pattern", "color", "scan", "mode"):
                if k in s["laser"]: d["laser"][k] = max(0, min(255, int(s["laser"][k])))
            for k in ("zoom", "rot"):
                if k in s["laser"]: d["laser"][k] = max(0.0, min(1.0, float(s["laser"][k])))
    return d


def generate(prompt, bpm, dur, fixtures, key=""):
    key = key or os.environ.get("ANTHROPIC_API_KEY", "")
    if not key:
        return {"error": "No API key — add one in the panel or set ANTHROPIC_API_KEY"}
    user = (f"BPM {bpm}, duration {dur}s. Fixtures (name + capabilities): {json.dumps(fixtures)}. "
            f"Creative brief: {prompt or 'an energetic musical look'}. Design a sequence that uses each fixture's "
            f"capabilities, with keyframes about every 1-2 beats across the full duration. " + SCHEMA)
    body = json.dumps({"model": os.environ.get("LDS_MODEL", "claude-sonnet-5"), "max_tokens": 16000,
                       "messages": [{"role": "user", "content": user}]}).encode()
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body,
                                 headers={"content-type": "application/json", "x-api-key": key,
                                          "anthropic-version": "2023-06-01"})
    try:
        r = json.load(urllib.request.urlopen(req, timeout=300))
        if r.get("stop_reason") == "refusal":
            return {"error": "Claude declined this request — try rewording the brief"}
        if r.get("stop_reason") == "max_tokens":
            return {"error": "Claude's answer was cut off — use a shorter sequence or fewer fixtures"}
        txt = "".join(b.get("text", "") for b in r.get("content", []) if b.get("type") == "text")
        data = json.loads(txt[txt.find("{"): txt.rfind("}") + 1])
        out = []
        for tr in data.get("tracks", []):
            keys = [{"t": max(0.0, float(k.get("t", 0))), "state": _clampstate(k.get("state"))}
                    for k in tr.get("keys", []) if isinstance(k, dict)]
            keys.sort(key=lambda k: k["t"])
            if tr.get("target") and keys:
                out.append({"target": tr["target"], "keys": keys})
        return {"ok": True, "tracks": out} if out else {"error": "Claude returned no usable tracks"}
    except urllib.error.HTTPError as e:              # the API explains itself in the body
        try:
            msg = json.load(e)["error"]["message"]
        except Exception:  # noqa: BLE001
            msg = str(e)
        return {"error": "Claude error: " + msg}
    except Exception as e:  # noqa: BLE001
        return {"error": "Claude error: " + str(e)}
