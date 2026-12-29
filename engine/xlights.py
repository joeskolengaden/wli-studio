"""xLights interoperability for WLI Studio — both directions, layout + sequence.

LAYOUT
  export_rgbeffects(show)  -> xlights_rgbeffects.xml  (DMX models + model groups)
  export_xmodel(prop)      -> single <dmxmodel> .xmodel string
  parse_rgbeffects(xml)    -> {props, groups}         (open an xLights layout here)

SEQUENCE
  read_fseq(data)                       -> {frames, channel_count, step_ms}
  fseq_to_sequence(frames, step_ms, props) -> WLI SEQ dict (open any xLights/FPP
                                               rendered sequence here as keyframes)
  (export of a WLI sequence to xLights/FPP is the .fseq written by engine.fseqwriter;
   both xLights and FPP play that .fseq directly once channels line up via the layout.)

Pure stdlib (xml.etree). Channel layout follows xLights' absolute convention:
absolute channel = (universe-1)*512 + address, so an exported layout and an
exported .fseq address the same channels.
"""
import re
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape, quoteattr

# ---- role <-> xLights DMX attribute ----------------------------------------
ROLE_TO_ATTR = {
    "red": "DmxRedChannel", "green": "DmxGreenChannel", "blue": "DmxBlueChannel",
    "white": "DmxWhiteChannel", "pan": "DmxPanChannel", "tilt": "DmxTiltChannel",
    "shutter": "DmxShutterChannel", "color_wheel": "DmxColorWheelChannel",
    "dimmer": "DmxDimmerChannel",
}
ATTR_TO_ROLE = {v: k for k, v in ROLE_TO_ATTR.items()}
ROLE_DEFAULT = {"pan": 128, "tilt": 128, "shutter": 255, "dimmer": 255}


def _abs_channel(universe, address):
    return (max(1, int(universe or 1)) - 1) * 512 + max(1, int(address or 1))


def _display_as(caps):
    if caps.get("moves"):
        return "DmxMovingHead"
    if caps.get("rgb"):
        return "DmxFloodlight"
    return "DmxGeneral"


# ---------- WLI -> xLights layout -------------------------------------------
def _model_attrs(prop):
    """Return the ordered (name, value) attribute pairs for one xLights DMX model."""
    chans = prop.get("channels") or []
    caps = prop.get("caps") or {}
    nch = max(1, len(chans))
    a = [
        ("name", prop["name"]),
        ("DisplayAs", _display_as(caps)),
        ("StringType", "Single Color White"),
        ("parm1", str(nch)), ("parm2", "1"), ("parm3", "1"),
        ("Dir", "L"), ("StartSide", "B"), ("Antialias", "1"),
        ("PixelSize", "2"), ("Transparency", "0"),
        ("DmxChannelCount", str(nch)),
    ]
    # channel-role attributes (1-based positions within the fixture)
    seen = {}
    for i, c in enumerate(chans):
        attr = ROLE_TO_ATTR.get(c.get("role"))
        if attr and attr not in seen:
            seen[attr] = str(i + 1)
    for attr, pos in seen.items():
        a.append((attr, pos))
    # node names so the channel layout survives a round-trip
    a.append(("NodeNames", ",".join((c.get("name") or "Ch %d" % (i + 1)) for i, c in enumerate(chans))))
    # placement + addressing
    a.append(("LayoutGroup", "Default"))
    a.append(("WorldPosX", str(int(prop.get("x", 100)))))
    a.append(("WorldPosY", str(int(prop.get("y", 100)))))
    a.append(("WorldPosZ", "0"))
    a.append(("StartChannel", str(_abs_channel(prop.get("universe", 1), prop.get("address", 1)))))
    return a


def export_xmodel(prop):
    """A single fixture as a .xmodel (round-trips through importers.parse_xmodel)."""
    attrs = _model_attrs(prop)
    body = " ".join('%s=%s' % (k, quoteattr(v)) for k, v in attrs)
    return '<?xml version="1.0" encoding="UTF-8"?>\n<dmxmodel %s >\n</dmxmodel>\n' % body


def export_rgbeffects(show):
    """A minimal, valid xlights_rgbeffects.xml with every prop as a DMX model and
    every WLI group as a modelGroup. xLights fills the rest with defaults on open."""
    props = show.get("props") or []
    groups = show.get("groups") or []
    out = ['<?xml version="1.0" encoding="UTF-8"?>', "<xrgb>", "  <models>"]
    for p in props:
        attrs = _model_attrs(p)
        out.append("    <model " + " ".join('%s=%s' % (k, quoteattr(v)) for k, v in attrs) + " />")
    out.append("  </models>")
    out.append("  <modelGroups>")
    name_by_id = {p.get("id"): p["name"] for p in props}
    for g in groups:
        members = g.get("props") or g.get("members") or g.get("propIds") or []
        names = [name_by_id.get(m, m) for m in members]       # accept ids or names
        out.append('    <modelGroup name=%s models=%s layout="grid" GridSize="400" '
                   'selected="0" LayoutGroup="Default" />'
                   % (quoteattr(g.get("name", "Group")), quoteattr(",".join(n for n in names if n))))
    out.append("  </modelGroups>")
    for section in ("effects", "palettes", "views", "layoutGroups", "settings", "perspectives"):
        out.append("  <%s/>" % section)
    out.append("</xrgb>")
    return "\n".join(out) + "\n"


# ---------- xLights -> WLI layout -------------------------------------------
def _caps_from_roles(roles):
    caps = {}
    if {"red", "green", "blue"} <= roles:
        caps["rgb"] = True
    if roles & {"pan", "tilt"}:
        caps["moves"] = True
        caps["beam"] = True
    if "dimmer" in roles:
        caps["dimmer"] = True
    if "color_wheel" in roles:
        caps["wheel"] = True
    return caps


def _model_to_prop(a):
    """a: dict of a model's attributes. Returns a WLI prop+profile, or None if not DMX."""
    disp = a.get("DisplayAs", "")
    is_dmx = disp.startswith("Dmx") or disp == "DMX" or any(k in a for k in ROLE_TO_ATTR.values())
    if not is_dmx:
        return None
    name = a.get("name", "Fixture")
    try:
        nch = int(a.get("parm1") or a.get("DmxChannelCount") or 1)
    except ValueError:
        nch = 1
    nch = max(1, nch)
    names = [s.strip() for s in (a.get("NodeNames", "") or "").split(",")]
    channels = [{"name": (names[i] if i < len(names) and names[i] else "Ch %d" % (i + 1)),
                 "role": "custom", "default": 0} for i in range(nch)]
    for attr, role in ATTR_TO_ROLE.items():
        try:
            ch = int(a.get(attr, 0))
        except ValueError:
            ch = 0
        if 1 <= ch <= nch:
            channels[ch - 1]["role"] = role
            channels[ch - 1]["default"] = ROLE_DEFAULT.get(role, 0)
            if channels[ch - 1]["name"].startswith("Ch "):
                channels[ch - 1]["name"] = role.replace("_", " ").title()
    roles = {c["role"] for c in channels}
    caps = _caps_from_roles(roles)
    cat = "head" if caps.get("moves") else "par" if caps.get("rgb") else "other"
    # decode StartChannel -> universe/address
    universe, address = 1, 1
    sc = (a.get("StartChannel") or "").strip()
    m = re.match(r"#(\d+):(\d+)", sc)        # #universe:channel
    if m:
        universe, address = int(m.group(1)), int(m.group(2))
    elif sc.isdigit():
        n = int(sc)
        universe = (n - 1) // 512 + 1
        address = (n - 1) % 512 + 1
    key = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:60] + "_%dc" % nch
    return {
        "key": key, "name": name, "cat": cat, "caps": caps, "channels": channels,
        "universe": universe, "address": address,
        "x": int(float(a.get("WorldPosX", 100) or 100)),
        "y": int(float(a.get("WorldPosY", 100) or 100)),
        "source": "xlights",
    }


def parse_rgbeffects(xml):
    """Import an xLights layout. Returns {props:[...], groups:[{name,props:[names]}]}."""
    root = ET.fromstring(xml)
    props, groups = [], []
    for model in root.iter("model"):
        p = _model_to_prop(model.attrib)
        if p:
            props.append(p)
    for mg in root.iter("modelGroup"):
        members = [s for s in (mg.attrib.get("models", "") or "").split(",") if s]
        groups.append({"name": mg.attrib.get("name", "Group"), "props": members})
    return {"props": props, "groups": groups}


# ---------- FSEQ reader + sequence import -----------------------------------
def read_fseq(data):
    """Parse a V2 .fseq (bytes). Handles uncompressed; zstd if `zstandard` present."""
    if data[:4] != b"PSEQ":
        raise ValueError("not an FSEQ (bad magic)")
    import struct
    data_offset = struct.unpack_from("<H", data, 4)[0]
    channel_count = struct.unpack_from("<I", data, 10)[0]
    num_frames = struct.unpack_from("<I", data, 14)[0]
    step_ms = data[18]
    comp = data[20] & 0x0F
    frames = []
    if comp == 0:
        for i in range(num_frames):
            off = data_offset + i * channel_count
            frames.append(data[off:off + channel_count])
    else:
        # compressed (1=zstd, 2=zlib): decode the whole payload then slice
        blob = data[data_offset:]
        raw = None
        if comp == 1:
            try:
                import zstandard
                raw = zstandard.ZstdDecompressor().decompressobj().decompress(blob)
            except Exception as e:
                raise ValueError("fseq is zstd-compressed; install `zstandard` to import it (%s)" % e)
        elif comp == 2:
            import zlib
            raw = zlib.decompress(blob)
        if raw is None:
            raise ValueError("unsupported fseq compression type %d" % comp)
        for i in range(num_frames):
            off = i * channel_count
            frames.append(raw[off:off + channel_count])
    return {"frames": frames, "channel_count": channel_count, "step_ms": step_ms or 50,
            "num_frames": num_frames}


def _state_from_channels(prop, vals):
    """Invert propEval: a prop's raw channel bytes -> a WLI state dict."""
    s = {"dim": 1.0, "r": 0, "g": 0, "b": 0, "w": 0, "pan": 0.5, "tilt": 0.5,
         "motion": None, "shutter": 1, "gobo": 0, "wheel": 0,
         "laser": {"pattern": 0, "color": 0, "zoom": 0.5, "scan": 200, "mode": 90, "rot": 0}}
    has_dim = any(c.get("role") == "dimmer" for c in prop["channels"])
    pan_c = tilt_c = None
    for i, c in enumerate(prop["channels"]):
        v = vals[i] if i < len(vals) else 0
        r = c.get("role")
        if r == "red": s["r"] = v
        elif r == "green": s["g"] = v
        elif r == "blue": s["b"] = v
        elif r == "white": s["w"] = v
        elif r == "dimmer": s["dim"] = v / 255.0
        elif r == "shutter": s["shutter"] = 1 if v > 0 else 0
        elif r == "pan": pan_c = v
        elif r == "tilt": tilt_c = v
        elif r == "color_wheel": s["wheel"] = v
        elif r == "gobo": s["gobo"] = v
        elif r == "laser_pattern": s["laser"]["pattern"] = v
        elif r == "laser_color": s["laser"]["color"] = v
        elif r == "laser_mode": s["laser"]["mode"] = v
        elif r == "laser_scan": s["laser"]["scan"] = v
        elif r == "laser_zoom": s["laser"]["zoom"] = v / 255.0
        elif r == "laser_rot": s["laser"]["rot"] = v / 255.0
    if pan_c is not None: s["pan"] = round(pan_c / 255.0, 4)
    if tilt_c is not None: s["tilt"] = round(tilt_c / 255.0, 4)
    if not has_dim: s["dim"] = 1.0
    return s


def _state_changed(a, b):
    if a is None:
        return True
    if abs(a["r"] - b["r"]) > 6 or abs(a["g"] - b["g"]) > 6 or abs(a["b"] - b["b"]) > 6 or abs(a["w"] - b["w"]) > 6:
        return True
    if abs(a["dim"] - b["dim"]) > 0.03 or abs(a["pan"] - b["pan"]) > 0.01 or abs(a["tilt"] - b["tilt"]) > 0.01:
        return True
    if a["shutter"] != b["shutter"]:
        return True
    la, lb = a["laser"], b["laser"]
    if la["pattern"] != lb["pattern"] or abs(la["color"] - lb["color"]) > 6 or abs(la["zoom"] - lb["zoom"]) > 0.03 or abs(la["rot"] - lb["rot"]) > 0.03:
        return True
    return False


def fseq_to_sequence(frames, step_ms, props, max_keys=1500):
    """Turn rendered channel data into an editable WLI sequence (one track per prop,
    one 'Imported' layer, keyframes sampled on change). props need name/universe/
    address/channels. Channel index uses the xLights absolute convention."""
    tracks = []
    nframes = len(frames)
    dur = round(nframes * step_ms / 1000.0, 3)
    for p in props:
        start = _abs_channel(p.get("universe", 1), p.get("address", 1)) - 1
        n = len(p["channels"])
        keys, last = [], None
        for fi in range(nframes):
            fr = frames[fi]
            vals = [fr[start + k] if start + k < len(fr) else 0 for k in range(n)]
            st = _state_from_channels(p, vals)
            if _state_changed(last, st) or fi == nframes - 1:
                keys.append({"t": round(fi * step_ms / 1000.0, 3), "state": st})
                last = st
                if len(keys) >= max_keys:
                    break
        if not keys:
            keys = [{"t": 0.0, "state": _state_from_channels(p, [0] * n)}]
        tracks.append({"target": {"type": "prop", "ref": p["name"]},
                       "layers": [{"name": "Imported", "on": True, "blend": "normal", "keys": keys}]})
    return {"name": "imported", "bpm": 120, "dur": max(1, dur),
            "fps": round(1000.0 / (step_ms or 50)), "tracks": tracks}


# ---------------------------------------------------------------------------
if __name__ == "__main__":
    import struct
    from fseqwriter import write_fseq
    import tempfile, os

    # a tiny show: RGBW par @U1 addr1, moving head @U1 addr5
    show = {
        "props": [
            {"id": "p1", "name": "Par L", "x": 60, "y": 120, "universe": 1, "address": 1,
             "caps": {"rgb": True}, "channels": [
                 {"name": "Red", "role": "red"}, {"name": "Green", "role": "green"},
                 {"name": "Blue", "role": "blue"}, {"name": "White", "role": "white"}]},
            {"id": "p2", "name": "Head R", "x": 300, "y": 120, "universe": 1, "address": 5,
             "caps": {"rgb": True, "moves": True}, "channels": [
                 {"name": "Pan", "role": "pan"}, {"name": "Tilt", "role": "tilt"},
                 {"name": "Dimmer", "role": "dimmer"}, {"name": "Red", "role": "red"},
                 {"name": "Green", "role": "green"}, {"name": "Blue", "role": "blue"},
                 {"name": "Shutter", "role": "shutter"}]},
        ],
        "groups": [{"name": "All Movers", "props": ["p2"]}],
    }

    # --- layout round-trip ---
    xml = export_rgbeffects(show)
    back = parse_rgbeffects(xml)
    assert [p["name"] for p in back["props"]] == ["Par L", "Head R"], back
    par, head = back["props"]
    assert par["caps"].get("rgb") and len(par["channels"]) == 4, par
    assert head["caps"].get("moves") and head["universe"] == 1 and head["address"] == 5, head
    assert [c["role"] for c in head["channels"]] == ["pan", "tilt", "dimmer", "red", "green", "blue", "shutter"], head
    assert back["groups"][0]["name"] == "All Movers" and back["groups"][0]["props"] == ["Head R"], back["groups"]
    # .xmodel single export parses via the existing importer
    from importers import parse_xmodel
    xm = parse_xmodel(export_xmodel(show["props"][1]))
    assert xm["cat"] == "head" and len(xm["channels"]) == 7, xm
    print("layout round-trip OK  (rgbeffects export->import, xmodel export->importer)")

    # --- sequence round-trip: build frames, write fseq, read, invert ---
    # channel layout (absolute): par at ch0..3, head at ch4..10
    CH = 11
    f0 = bytearray(CH); f1 = bytearray(CH)
    # frame0: par = red full; head = pan .5, tilt .25, dim full, blue full, shutter open
    f0[0] = 255                                   # par red
    f1[0:4] = bytes([0, 255, 0, 0])               # par green full (change)
    for f, (pan, tilt, dim, rgb) in ((f0, (128, 64, 255, (0, 0, 255))), (f1, (200, 200, 128, (255, 0, 0)))):
        f[4] = pan; f[5] = tilt; f[6] = dim
        f[7], f[8], f[9] = rgb; f[10] = 255       # shutter open
    frames = [bytes(f0), bytes(f0), bytes(f1), bytes(f1)]
    p = os.path.join(tempfile.gettempdir(), "_interop.fseq")
    write_fseq(p, frames, CH, 50)
    rd = read_fseq(open(p, "rb").read())
    assert rd["channel_count"] == CH and rd["num_frames"] == 4, rd
    seq = fseq_to_sequence(rd["frames"], rd["step_ms"], show["props"])
    os.remove(p)
    # par: first key red=255; a later key green=255
    par_keys = seq["tracks"][0]["layers"][0]["keys"]
    assert par_keys[0]["state"]["r"] == 255 and par_keys[0]["state"]["dim"] == 1.0, par_keys[0]
    assert any(k["state"]["g"] == 255 for k in par_keys), par_keys
    # head: dim inverted, pan ~0.5, shutter open, blue then red
    hk = seq["tracks"][1]["layers"][0]["keys"]
    assert abs(hk[0]["state"]["dim"] - 1.0) < 0.01 and abs(hk[0]["state"]["pan"] - 0.502) < 0.02, hk[0]
    assert hk[0]["state"]["b"] == 255 and hk[0]["state"]["shutter"] == 1, hk[0]
    assert any(k["state"]["r"] == 255 for k in hk), hk
    print("sequence round-trip OK  (frames->fseq->read->keyframes, values inverted)")
    print("xlights.py OK")
