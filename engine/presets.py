"""Auto-preset engine — patch fixtures, read their channel roles, and generate
tailored presets, fixture groups, and group effects (chase / wave / rainbow / fan /
build / strobe) that materialize into per-member keyframes.

Pure functions (fixtures in → structured data out) so the whole thing is unit-testable
without the browser. A fixture dict looks like:
  {"id","name","cat", "caps":{...}, "channels":[{"role","default"}...], "x","y"}
"""
import colorsys
import math

# canonical colours (name, r,g,b)
COLORS = [("Red", 255, 0, 0), ("Green", 0, 255, 0), ("Blue", 0, 0, 255),
          ("Cyan", 0, 255, 255), ("Magenta", 255, 0, 255), ("Yellow", 255, 255, 0),
          ("Orange", 255, 110, 0), ("White", 255, 255, 255)]
POSITIONS = [("Centre", .5, .5), ("Up", .5, .15), ("Down", .5, .85),
             ("Left", .15, .5), ("Right", .85, .5)]
MOTIONS = ["Circle", "Figure 8", "Sweep", "Fan Out"]      # names the stage and output understand


def _roles(fx):
    return {c.get("role") for c in fx.get("channels", [])}


def fixture_caps(fx):
    """Refine a single fixture's capabilities from its channel roles (+ any caps flags)."""
    r = _roles(fx)
    caps = dict(fx.get("caps", {}))
    has = lambda *names: all(n in r for n in names)
    caps["rgb"] = caps.get("rgb") or has("red", "green", "blue")
    caps["white"] = "white" in r
    caps["dimmer"] = "dimmer" in r
    caps["strobe"] = "shutter" in r or "strobe" in r
    caps["color_wheel"] = "color_wheel" in r
    caps["gobo"] = "gobo" in r
    caps["moves"] = caps.get("moves") or has("pan", "tilt")
    caps["laser"] = caps.get("laser") or any(x.startswith("laser_") for x in r)
    return caps


def _category(fx):
    caps = fixture_caps(fx)
    if caps["laser"]:
        return "laser"
    if caps["moves"]:
        return "head"
    if caps["rgb"] or caps["white"] or caps["dimmer"]:
        return "par"
    return "other"


def analyze(fixtures):
    """Union of refined caps across the fixtures + per-fixture category."""
    union = {}
    cats = {}
    for fx in fixtures:
        caps = fixture_caps(fx)
        for k, v in caps.items():
            union[k] = union.get(k) or bool(v)
        cats[fx.get("id")] = _category(fx)
    return {"caps": union, "categories": cats}


def auto_groups(fixtures):
    """Groups by category (All <cat>) + one All group. Only non-empty groups."""
    buckets = {}
    for fx in fixtures:
        buckets.setdefault(_category(fx), []).append(fx["id"])
    label = {"par": "All Pars", "head": "All Heads", "laser": "All Lasers", "other": "All Other"}
    groups = []
    for cat, ids in buckets.items():
        if ids:
            groups.append({"id": "grp_" + cat, "name": label.get(cat, "All " + cat.title()),
                           "cat": cat, "propIds": list(ids)})
    if len(fixtures) > 1:
        groups.insert(0, {"id": "grp_all", "name": "All Fixtures", "cat": "all",
                          "propIds": [fx["id"] for fx in fixtures]})
    return groups


def auto_presets(fixtures):
    """Tailored single-look presets — only for capabilities the fixtures actually have."""
    caps = analyze(fixtures)["caps"]
    out = []
    add = lambda name, kind, patch: out.append({"name": name, "kind": kind, "patch": patch})
    add("Blackout", "color", {"r": 0, "g": 0, "b": 0, "w": 0, "dim": 0})
    if caps.get("rgb") or caps.get("laser"):
        for (nm, r, g, b) in COLORS:
            add(nm, "color", {"r": r, "g": g, "b": b, "w": 255 if nm == "White" else 0, "dim": 1})
    if caps.get("white"):
        add("Warm White", "color", {"r": 255, "g": 170, "b": 90, "w": 255, "dim": 1})
    if caps.get("strobe"):
        add("Strobe Slow", "fx", {"shutter": 1, "strobe": 0.3, "dim": 1})
        add("Strobe Fast", "fx", {"shutter": 1, "strobe": 0.9, "dim": 1})
        add("Strobe Off", "fx", {"shutter": 1, "strobe": 0})
    if caps.get("color_wheel"):
        for i, nm in enumerate(["Wheel 1", "Wheel 2", "Wheel 3", "Wheel 4"]):
            add(nm, "wheel", {"wheel": int(16 + i * 24)})
    if caps.get("gobo"):
        for i, nm in enumerate(["Gobo 1", "Gobo 2", "Gobo 3"]):
            add(nm, "gobo", {"gobo": int(8 + i * 24)})
    if caps.get("moves"):
        for (nm, pan, tilt) in POSITIONS:
            add(nm, "pos", {"pan": pan, "tilt": tilt})
        add("Static", "motion", {"motion": None})
        for m in MOTIONS:
            add(m, "motion", {"motion": {"type": m, "size": .4, "speed": .6}})
    if caps.get("laser"):
        for i, (nm, pat, col) in enumerate([("Tunnel", 10, 120), ("Fan", 20, 40),
                                            ("Grid", 30, 200), ("Wave", 40, 90), ("Spiral", 50, 160)]):
            add(nm + " (laser)", "laser", {"laser": {"pattern": pat, "color": col}})
    for i, p in enumerate(out):
        p["id"] = "pr_%d" % i
    return out


def group_effects(fixtures):
    """Named group effects applicable to the auto-groups present."""
    groups = auto_groups(fixtures)
    gcaps = {}
    for g in groups:
        members = [fx for fx in fixtures if fx["id"] in g["propIds"]]
        gcaps[g["id"]] = analyze(members)["caps"]
    out = []
    for g in groups:
        caps = gcaps[g["id"]]
        eff = []
        if caps.get("rgb") or caps.get("dimmer"):
            eff += ["Chase", "Wave", "Build"]
        if caps.get("rgb"):
            eff += ["Rainbow"]
        if caps.get("moves"):
            eff += ["Fan Out", "Symmetry"]
        if caps.get("strobe"):
            eff += ["Strobe All"]
        for e in eff:
            out.append({"id": "ge_%s_%s" % (g["id"], e.replace(" ", "")), "group": g["id"],
                        "groupName": g["name"], "name": e, "type": e})
    return out


def materialize_group_effect(effect_type, member_ids, dur, bpm=120, member_pos=None):
    """Return per-member keyframes {propId: [{t, patch}]} realizing a group effect.

    Uses staggered keyframes on each member so it rides the existing per-prop track
    system (no change to the eval engine). member_pos: optional {id:(x,y)} for spatial order.
    """
    n = len(member_ids)
    if n == 0:
        return {}
    ids = list(member_ids)
    if member_pos:                                  # order left→right for spatial effects
        ids.sort(key=lambda i: member_pos.get(i, (0, 0))[0])
    beat = 60.0 / max(1.0, bpm)
    out = {i: [] for i in ids}
    if effect_type in ("Chase", "Build"):
        step = max(beat, dur / max(1, n * 2))
        t = 0.0
        k = 0
        while t < dur:
            lead = ids[k % n]
            for idx, mid in enumerate(ids):
                on = (mid == lead) or (effect_type == "Build" and _rank(ids, mid, lead) <= 0)
                level = 1.0 if on else 0.0
                last = out[mid][-1]["patch"]["dim"] if out[mid] else level
                if last != level:          # hold the old level right up to the step: a snap, not a fade
                    out[mid].append({"t": round(t - 0.01, 3), "patch": {"dim": last}})
                out[mid].append({"t": round(t, 3), "patch": {"dim": level}})
            t += step
            k += 1
    elif effect_type == "Wave":
        steps = max(2, int(dur / (beat / 2)))
        for s in range(steps + 1):
            t = s * dur / steps
            for idx, mid in enumerate(ids):
                phase = idx / max(1, n)
                dim = 0.5 + 0.5 * math.sin(2 * math.pi * (t / (beat * 2) - phase))
                out[mid].append({"t": round(t, 3), "patch": {"dim": round(dim, 3)}})
    elif effect_type == "Rainbow":
        steps = max(2, int(dur / (beat / 2)))
        for s in range(steps + 1):
            t = s * dur / steps
            for idx, mid in enumerate(ids):
                hue = ((t / (dur or 1)) + idx / max(1, n)) % 1.0
                r, g, b = (int(c * 255) for c in colorsys.hsv_to_rgb(hue, 1, 1))
                out[mid].append({"t": round(t, 3), "patch": {"r": r, "g": g, "b": b, "dim": 1}})
    elif effect_type in ("Fan Out", "Symmetry"):
        for idx, mid in enumerate(ids):
            if n == 1:
                pan = 0.5
            elif effect_type == "Fan Out":
                pan = 0.1 + 0.8 * idx / (n - 1)
            else:                                   # Symmetry: mirror around centre
                half = (idx if idx < n / 2 else n - 1 - idx) / max(1, (n - 1) / 2)
                pan = 0.5 - 0.4 * (1 - half) if idx < n / 2 else 0.5 + 0.4 * (1 - half)
            out[mid].append({"t": 0.0, "patch": {"pan": round(pan, 3), "tilt": 0.5, "dim": 1}})
    elif effect_type == "Strobe All":
        for mid in ids:
            out[mid].append({"t": 0.0, "patch": {"shutter": 1, "strobe": 0.8, "dim": 1}})
    return out


def _rank(ids, mid, lead):
    return ids.index(mid) - ids.index(lead)


def auto_all(fixtures):
    """One call → everything the UI needs."""
    return {"caps": analyze(fixtures)["caps"], "groups": auto_groups(fixtures),
            "presets": auto_presets(fixtures), "effects": group_effects(fixtures)}


if __name__ == "__main__":
    par = lambda i: {"id": "p%d" % i, "name": "Par %d" % i, "cat": "par",
                     "caps": {"rgb": True}, "x": 0.2 * i, "y": 0.5,
                     "channels": [{"role": "red"}, {"role": "green"}, {"role": "blue"}, {"role": "dimmer"}]}
    head = lambda i: {"id": "h%d" % i, "name": "Head %d" % i, "cat": "head", "caps": {},
                      "x": 0.3 * i, "y": 0.2,
                      "channels": [{"role": "pan"}, {"role": "tilt"}, {"role": "red"}, {"role": "green"},
                                   {"role": "blue"}, {"role": "dimmer"}, {"role": "shutter"},
                                   {"role": "color_wheel"}, {"role": "gobo"}]}
    laser = {"id": "l1", "name": "Laser", "cat": "laser", "caps": {"laser": True},
             "channels": [{"role": "laser_mode"}, {"role": "laser_pattern"}, {"role": "laser_color"}]}

    # pars only: no moves/gobo/wheel presets, but chase/wave/rainbow effects
    fx = [par(0), par(1), par(2), par(3)]
    a = auto_all(fx)
    pk = [p["kind"] for p in a["presets"]]
    assert "pos" not in pk and "motion" not in pk and "wheel" not in pk, pk
    assert any(p["name"] == "Red" for p in a["presets"])
    assert {g["name"] for g in a["groups"]} == {"All Fixtures", "All Pars"}, a["groups"]
    effnames = {e["name"] for e in a["effects"]}
    assert {"Chase", "Wave", "Build", "Rainbow"} <= effnames and "Fan Out" not in effnames, effnames

    # mixed rig: heads bring moves/wheel/gobo/strobe, laser brings laser presets
    fx2 = [par(0), par(1), head(0), head(1), laser]
    a2 = auto_all(fx2)
    k2 = {p["kind"] for p in a2["presets"]}
    assert {"color", "pos", "motion", "wheel", "gobo", "fx", "laser"} <= k2, k2
    gnames = {g["name"] for g in a2["groups"]}
    assert {"All Fixtures", "All Pars", "All Heads", "All Lasers"} <= gnames, gnames
    head_effs = {e["name"] for e in a2["effects"] if e["group"] == "grp_head"}
    assert {"Fan Out", "Symmetry", "Strobe All"} <= head_effs, head_effs

    # materialize a chase across 4 pars → every member gets staggered dim keys
    mk = materialize_group_effect("Chase", ["p0", "p1", "p2", "p3"], dur=8, bpm=120,
                                  member_pos={"p0": (0, 0), "p1": (.3, 0), "p2": (.6, 0), "p3": (.9, 0)})
    assert set(mk.keys()) == {"p0", "p1", "p2", "p3"}
    assert all(len(v) > 0 for v in mk.values())
    # at some keyframe exactly one member is lit (chase)
    times = sorted({kf["t"] for v in mk.values() for kf in v})
    lit0 = sum(1 for mid in mk for kf in mk[mid] if kf["t"] == times[0] and kf["patch"]["dim"] == 1.0)
    assert lit0 == 1, lit0
    # the chase snaps: just before the second step the first member is still fully on
    second = sorted({kf["t"] for kf in mk["p0"]})[1:3]
    assert [kf["patch"]["dim"] for kf in mk["p0"] if kf["t"] in second] == [1.0, 0.0] and second[1] - second[0] < 0.02, mk["p0"][:4]

    rb = materialize_group_effect("Rainbow", ["p0", "p1", "p2"], dur=6, bpm=120)
    assert all("r" in rb["p0"][0]["patch"] for _ in [0])
    hues = {(kf["patch"]["r"], kf["patch"]["g"], kf["patch"]["b"]) for kf in rb["p0"]}
    assert len(hues) > 3, "rainbow should sweep hues"

    fan = materialize_group_effect("Fan Out", ["h0", "h1", "h2", "h3"], dur=4)
    pans = [fan[m][0]["patch"]["pan"] for m in ["h0", "h1", "h2", "h3"]]
    assert pans == sorted(pans) and pans[0] < 0.2 and pans[-1] > 0.8, pans

    print("presets.py OK — pars:", len(a["presets"]), "presets,", len(a["effects"]), "effects |",
          "mixed:", len(a2["presets"]), "presets,", len(a2["groups"]), "groups,", len(a2["effects"]), "effects")
