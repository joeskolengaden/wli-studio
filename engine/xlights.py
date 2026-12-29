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
import shutil
import struct
import subprocess
import zlib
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
    nch = max(1, min(nch, 512))                 # a fixture cannot exceed one universe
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
def _unzstd(blob):
    try:
        from compression import zstd                 # Python 3.14+
        return zstd.decompress(blob)
    except ImportError:
        pass
    try:
        import zstandard
        return zstandard.ZstdDecompressor().decompressobj().decompress(blob)
    except ImportError:
        pass
    exe = shutil.which("zstd")
    if exe:
        return subprocess.run([exe, "-dcq"], input=blob, capture_output=True, check=True).stdout
    raise ValueError("this .fseq is zstd-compressed. In xLights set Preferences > Sequences > FSEQ version "
                     "to 'V2 Uncompressed' and render again")


def read_fseq(data):
    """Parse a .fseq (bytes): uncompressed, zstd or zlib; block tables and sparse ranges.
    Sparse files are expanded so frame[i] is always absolute channel i."""
    if data[:4] != b"PSEQ" or len(data) < 28:
        raise ValueError("not an FSEQ (bad magic)")
    data_offset = struct.unpack_from("<H", data, 4)[0]
    major = data[7]
    stored = struct.unpack_from("<I", data, 10)[0]
    num_frames = struct.unpack_from("<I", data, 14)[0]
    step_ms = data[18] or 50
    if not stored or stored * num_frames > 1 << 29:
        raise ValueError("fseq has no channels, or is too large to import")
    comp = data[20] & 0x0F if major >= 2 else 0
    nblocks = ((data[20] >> 4) << 8 | data[21]) if major >= 2 else 0
    if comp == 0:
        raw = data[data_offset:data_offset + stored * num_frames]
    elif comp in (1, 2):
        unpack = _unzstd if comp == 1 else zlib.decompress
        # each block in the table is its own compressed stream
        sizes = [struct.unpack_from("<I", data, 36 + i * 8)[0] for i in range(nblocks)]
        parts, off = [], data_offset
        for size in [n for n in sizes if n] or [len(data) - data_offset]:
            parts.append(unpack(data[off:off + size]))
            off += size
        raw = b"".join(parts)
    else:
        raise ValueError("unsupported fseq compression type %d" % comp)
    if len(raw) < stored * num_frames:
        raise ValueError("fseq is truncated (%d of %d frames)" % (len(raw) // stored, num_frames))
    frames = [raw[i * stored:(i + 1) * stored] for i in range(num_frames)]

    ranges, at = [], 32 + nblocks * 8
    for i in range(data[22] if major >= 2 else 0):
        r = data[at + i * 6:at + i * 6 + 6]
        ranges.append((int.from_bytes(r[:3], "little"), int.from_bytes(r[3:], "little")))
    channel_count = stored
    if ranges:
        channel_count = max(start + n for start, n in ranges)
        if channel_count * num_frames > 1 << 29:
            raise ValueError("fseq is too large to import")

        def expand(fr):
            full, pos = bytearray(channel_count), 0
            for start, n in ranges:
                full[start:start + n] = fr[pos:pos + n]
                pos += n
            return bytes(full)
        frames = [expand(fr) for fr in frames]
    return {"frames": frames, "channel_count": channel_count, "step_ms": step_ms, "num_frames": num_frames}


def _state_from_channels(prop, vals):
    """Invert propEval: a prop's raw channel bytes -> a WLI state dict."""
    s = {"dim": 1.0, "r": 0, "g": 0, "b": 0, "w": 0, "pan": 0.5, "tilt": 0.5,
         "motion": None, "shutter": 1, "strobe": 0, "gobo": 0, "wheel": 0,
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
        elif r == "strobe": s["strobe"] = round(v / 255.0, 3)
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


def _simplify(rows, tol):
    """Indexes of the frames to keep so that straight lines between them stay within `tol`
    of the original (swinging-door). Holds stay flat, steps stay sharp, fades cost two keys."""
    keep, anchor, i, n = [0], 0, 1, len(rows)
    width = len(rows[0])
    lo, hi = [-1e9] * width, [1e9] * width
    while i < n:
        base, row, dt = rows[anchor], rows[i], i - anchor
        if any(not lo[k] <= (row[k] - base[k]) / dt <= hi[k] for k in range(width)):
            anchor = i - 1                       # the previous frame ends this straight run
            keep.append(anchor)
            lo, hi = [-1e9] * width, [1e9] * width
            continue
        for k in range(width):
            lo[k] = max(lo[k], (row[k] - tol - base[k]) / dt)
            hi[k] = min(hi[k], (row[k] + tol - base[k]) / dt)
        i += 1
    if keep[-1] != n - 1:
        keep.append(n - 1)
    return keep


def fseq_to_sequence(frames, step_ms, props, max_keys=3000):
    """Turn rendered channel data into an editable WLI sequence (one track per prop, one
    'Imported' layer). props need name/universe/address/channels. Channel index uses the
    xLights absolute convention. Busy channels are simplified more, never cut short."""
    tracks = []
    nframes = len(frames)
    dur = round(nframes * step_ms / 1000.0, 3)
    for p in props:
        start = _abs_channel(p.get("universe", 1), p.get("address", 1)) - 1
        n = len(p["channels"])
        rows = [[fr[start + k] if start + k < len(fr) else 0 for k in range(n)] for fr in frames]
        if not rows or not n:
            rows = [[0] * n]
        tol = 3
        keep = _simplify(rows, tol) if n else [0]
        while len(keep) > max_keys and tol < 96:
            tol *= 2
            keep = _simplify(rows, tol)
        if len(keep) > max_keys:
            keep = keep[::len(keep) // max_keys + 1] + keep[-1:]
        keys = [{"t": round(i * step_ms / 1000.0, 3), "state": _state_from_channels(p, rows[i])} for i in keep]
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

    # --- compressed multi-block + sparse files (what xLights actually writes) ---
    def build(comp, blocks, ranges=()):
        head = 32 + 8 * len(blocks) + 6 * len(ranges)
        h = bytearray(head)
        h[0:4] = b"PSEQ"; h[7] = 2
        struct.pack_into("<H", h, 4, head)
        stored = sum(n for _, n in ranges) or 4
        struct.pack_into("<I", h, 10, stored)
        struct.pack_into("<I", h, 14, sum(n for n, _ in blocks))
        h[18] = 50; h[20] = comp; h[21] = len(blocks); h[22] = len(ranges)
        first = 0
        for i, (n, blob) in enumerate(blocks):
            struct.pack_into("<II", h, 32 + 8 * i, first, len(blob)); first += n
        for i, (start, n) in enumerate(ranges):
            h[32 + 8 * len(blocks) + 6 * i:32 + 8 * len(blocks) + 6 * i + 6] = start.to_bytes(3, "little") + n.to_bytes(3, "little")
        return bytes(h) + b"".join(b for _, b in blocks)

    two = read_fseq(build(2, [(1, zlib.compress(b"\x01" * 4)), (2, zlib.compress(b"\x02" * 8))]))
    assert [f[0] for f in two["frames"]] == [1, 2, 2], two
    sp = read_fseq(build(2, [(1, zlib.compress(bytes([9, 8])))], ranges=[(2, 1), (6, 1)]))
    assert sp["channel_count"] == 7 and list(sp["frames"][0]) == [0, 0, 9, 0, 0, 0, 8], sp
    try:
        from compression import zstd as _z
        z = read_fseq(build(1, [(1, _z.compress(b"\x05" * 4)), (1, _z.compress(b"\x06" * 4))]))
        assert [f[0] for f in z["frames"]] == [5, 6], z
    except ImportError:
        pass

    # --- keyframes: holds stay flat, steps stay sharp, fades are compact, nothing is cut ---
    rows = [[0]] * 50 + [[255]] * 50 + [[255 - 5 * i] for i in range(51)]
    keep = _simplify(rows, 3)
    assert keep[:3] == [0, 49, 50] and len(keep) <= 6 and keep[-1] == 150, keep
    par = [{"name": "p", "channels": [{"role": "red"}]}]
    busy = [bytes([(i * 97) % 256]) for i in range(9000)]
    ks = fseq_to_sequence(busy, 25, par)["tracks"][0]["layers"][0]["keys"]
    assert len(ks) <= 3001 and ks[-1]["t"] == round(8999 * 25 / 1000.0, 3), (len(ks), ks[-1]["t"])
    print("xlights.py OK")
