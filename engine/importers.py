"""Import fixture definitions from xLights (.xmodel) and QLC+ (.qxf) into our
profile schema: {key, name, cat, caps, channels:[{name, role, default}]}.
Pure stdlib (xml.etree)."""
import re
import xml.etree.ElementTree as ET

ROLE_DEFAULT = {"pan": 128, "tilt": 128, "shutter": 255, "dimmer": 255}


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "_", (s or "fixture").lower()).strip("_")[:60] or "fixture"


def _caps(channels):
    roles = {c["role"] for c in channels}
    caps = {}
    if {"red", "green", "blue"} <= roles: caps["rgb"] = True
    if roles & {"pan", "tilt"}: caps["moves"] = True; caps["beam"] = True
    if "dimmer" in roles: caps["dimmer"] = True
    if "color_wheel" in roles: caps["wheel"] = True
    if roles & {"laser_pattern", "laser_mode"}: caps["laser"] = True
    return caps


# ---------- xLights .xmodel ----------
_XM_ROLE = {"DmxRedChannel": "red", "DmxGreenChannel": "green", "DmxBlueChannel": "blue",
            "DmxWhiteChannel": "white", "DmxPanChannel": "pan", "DmxTiltChannel": "tilt",
            "DmxShutterChannel": "shutter", "DmxColorWheelChannel": "color_wheel",
            "DmxDimmerChannel": "dimmer"}


def _sanitize_xml(s):
    """Some xLights .xmodel files have literal '<', '>' or '&' inside attribute values
    (e.g. DmxChannelNames="Red (ch 6 < 11)", "Ch 1-24 & 26-27"), which is malformed XML.
    Escape a stray '&' (one not starting a valid entity) and any '<'/'>' sitting inside a
    double-quoted attribute value, so expat can parse the file."""
    s = re.sub(r'&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);)', '&amp;', s)
    out, inq = [], False
    for ch in s:
        if ch == '"':
            inq = not inq; out.append(ch)
        elif inq and ch == '<':
            out.append('&lt;')
        elif inq and ch == '>':
            out.append('&gt;')
        else:
            out.append(ch)
    return ''.join(out)


def parse_xmodel(text):
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        root = ET.fromstring(_sanitize_xml(text))      # tolerate malformed attribute values
    a = root.attrib
    name = a.get("name", "Fixture")
    n = int(a.get("parm1") or a.get("DmxChannelCount") or 1)
    n = max(1, min(n, 512))                      # a fixture cannot exceed one universe
    names = [s.strip() for s in (a.get("NodeNames", "") or "").split(",")]
    channels = [{"name": (names[i] if i < len(names) and names[i] else "Ch %d" % (i + 1)), "role": "custom", "default": 0}
                for i in range(max(1, n))]
    for attr, role in _XM_ROLE.items():
        try:
            ch = int(a.get(attr, 0))
        except ValueError:
            ch = 0
        if 1 <= ch <= len(channels):
            channels[ch - 1]["role"] = role
            channels[ch - 1]["default"] = ROLE_DEFAULT.get(role, 0)
            if channels[ch - 1]["name"].startswith("Ch "):
                channels[ch - 1]["name"] = role.replace("_", " ").title()
    style = a.get("DmxStyle", "")
    cat = "par" if "Flood" in style else "head" if "Moving" in style else "head" if (a.get("DmxPanChannel", "0") != "0") else "other"
    caps = _caps(channels)
    return {"key": _slug(name) + "_" + str(len(channels)) + "c", "name": name, "cat": cat, "caps": caps, "channels": channels, "source": "xlights"}


# ---------- QLC+ .qxf ----------
_QXF_PRESET = {"IntensityRed": "red", "IntensityGreen": "green", "IntensityBlue": "blue",
               "IntensityWhite": "white", "IntensityDimmer": "dimmer", "IntensityMasterDimmer": "dimmer",
               "PositionPan": "pan", "PositionPanFine": "pan_fine", "PositionTilt": "tilt",
               "PositionTiltFine": "tilt_fine", "ShutterStrobeSlowFast": "shutter", "ShutterStrobe": "shutter",
               "ColorMacro": "color_wheel", "ColorWheel": "color_wheel", "GoboWheel": "gobo", "GoboMacro": "gobo"}
_QXF_GROUP = {"Red": "red", "Green": "green", "Blue": "blue", "White": "white"}


def _qxf_local(tag):   # strip namespace
    return tag.rsplit("}", 1)[-1]


def parse_qxf(text, mode_name=None):
    root = ET.fromstring(text)
    man = mod = ""
    chan_role = {}      # channel name -> role
    modes = []
    for el in root:
        t = _qxf_local(el.tag)
        if t == "Manufacturer": man = (el.text or "").strip()
        elif t == "Model": mod = (el.text or "").strip()
        elif t == "Channel":
            cn = el.attrib.get("Name", "")
            role = _QXF_PRESET.get(el.attrib.get("Preset", ""), None)
            if not role:
                grp = None; colour = None
                for sub in el:
                    st = _qxf_local(sub.tag)
                    if st == "Group": grp = (sub.text or "").strip()
                    if st == "Colour": colour = (sub.text or "").strip()
                if colour in _QXF_GROUP: role = _QXF_GROUP[colour]
                elif grp == "Pan": role = "pan"
                elif grp == "Tilt": role = "tilt"
                elif grp == "Intensity": role = "dimmer"
                elif grp == "Shutter": role = "shutter"
            chan_role[cn] = role or "custom"
        elif t == "Mode":
            order = []
            for sub in el:
                if _qxf_local(sub.tag) == "Channel":
                    order.append((int(sub.attrib.get("Number", len(order))), (sub.text or "").strip()))
            order.sort(key=lambda x: x[0])
            modes.append({"name": el.attrib.get("Name", "Mode"), "order": [o[1] for o in order]})
    if not modes:
        modes = [{"name": "All", "order": list(chan_role.keys())}]
    m = next((x for x in modes if x["name"] == mode_name), modes[0])
    channels = [{"name": cn, "role": chan_role.get(cn, "custom"), "default": ROLE_DEFAULT.get(chan_role.get(cn, "custom"), 0)} for cn in m["order"]]
    name = (man + " " + mod).strip() or "Fixture"
    caps = _caps(channels)
    cat = "head" if caps.get("moves") else "par" if caps.get("rgb") else "other"
    return {"key": _slug(name + "_" + m["name"]), "name": name + " · " + m["name"], "cat": cat, "caps": caps, "channels": channels,
            "modes": [x["name"] for x in modes], "source": "qlcplus"}


if __name__ == "__main__":
    import sys, glob, os
    # test against real local xLights fixtures
    d = sys.argv[1] if len(sys.argv) > 1 else "/Users/joeskolengaden/Documents/xlights claude/xLights/download/dmx_fixtures"
    tested = 0; pars = heads = 0; errs = 0
    for fp in sorted(glob.glob(os.path.join(d, "*.xmodel")))[:400]:
        try:
            p = parse_xmodel(open(fp, encoding="utf-8", errors="ignore").read())
            tested += 1
            if p["cat"] == "par": pars += 1
            if p["cat"] == "head": heads += 1
        except Exception:
            errs += 1
    print(f".xmodel: parsed {tested} ok ({pars} par, {heads} head), {errs} errors")
    # show one par + one head
    for fn in ["Eurolite_LED_PAR_56_RGB_DMX_3_Channels.xmodel", "Futurelight_Genesis_575_8_Channel_DMX.xmodel"]:
        fp = os.path.join(d, fn)
        if os.path.exists(fp):
            p = parse_xmodel(open(fp, encoding="utf-8", errors="ignore").read())
            print(f"  {p['name'][:40]:40s} cat={p['cat']:5s} caps={list(p['caps'])} roles={[c['role'] for c in p['channels']]}")
    # synthetic QLC+ test
    qxf = """<FixtureDefinition><Manufacturer>Acme</Manufacturer><Model>Spot 120</Model>
      <Channel Name="Pan" Preset="PositionPan"/><Channel Name="Tilt" Preset="PositionTilt"/>
      <Channel Name="Dim" Preset="IntensityDimmer"/><Channel Name="R" Preset="IntensityRed"/>
      <Channel Name="G" Preset="IntensityGreen"/><Channel Name="B" Preset="IntensityBlue"/>
      <Mode Name="6ch"><Channel Number="0">Pan</Channel><Channel Number="1">Tilt</Channel>
      <Channel Number="2">Dim</Channel><Channel Number="3">R</Channel><Channel Number="4">G</Channel><Channel Number="5">B</Channel></Mode>
      </FixtureDefinition>"""
    q = parse_qxf(qxf)
    print(f".qxf   : {q['name']} cat={q['cat']} caps={list(q['caps'])} roles={[c['role'] for c in q['channels']]}")
    assert q["caps"].get("moves") and q["caps"].get("rgb"), "qxf caps"
    print("importers.py OK")
