"""ILDA image file writer (Format 5 — 2D true colour). Pure stdlib.

Produces a .ild that LaserBoy, ofxLaser, Pangolin and most DACs can load.
Points come in normalized [-1, 1] space (y up); blanking + last-point flags handled.
"""
import struct


def _ascii8(s):
    return s.encode("ascii", "replace")[:8].ljust(8, b"\x00")


def _header(fmt, name, company, records, frame, total, proj=0):
    return (b"ILDA" + b"\x00\x00\x00" + struct.pack("B", fmt)
            + _ascii8(name) + _ascii8(company)
            + struct.pack(">HHH", records, frame, total)
            + struct.pack("BB", proj, 0))


def frame_bytes(points, name="LASERART", company="LDSTUDIO", frame=0, total=1):
    """points: list of dicts {x,y in [-1,1], r,g,b 0-255, blank:bool}. Returns one
    ILDA format-5 data frame (header + records). y is flipped to ILDA (y-up)."""
    # a 0-record section means "end of file", so a dark frame still needs one blanked point
    points = (points or [{"x": 0, "y": 0, "blank": True}])[:0xFFFF]
    n = len(points)
    out = bytearray(_header(5, name, company, n, frame, total))
    for i, p in enumerate(points):
        x = max(-1.0, min(1.0, float(p["x"])))
        y = max(-1.0, min(1.0, float(p["y"])))
        xi = int(round(x * 32767))
        yi = int(round(y * 32767))
        status = 0
        if i == n - 1:
            status |= 0x80                      # last point of frame
        if p.get("blank"):
            status |= 0x40                      # blanked (laser off)
        r = 0 if p.get("blank") else int(p.get("r", 255))
        g = 0 if p.get("blank") else int(p.get("g", 255))
        b = 0 if p.get("blank") else int(p.get("b", 255))
        out += struct.pack(">hhBBBB", xi, yi, status, b & 255, g & 255, r & 255)
    return bytes(out)


def write_ild(path, points, name="LASERART", company="LDSTUDIO"):
    data = frame_bytes(points, name, company, 0, 1)
    data += _header(5, name, company, 0, 1, 1)      # 0-record header = end of file
    with open(path, "wb") as f:
        f.write(data)
    lit = sum(0 if p.get("blank") else 1 for p in points)
    return {"path": path, "points": len(points), "lit": lit, "blank": len(points) - lit,
            "bytes": len(data), "format": 5}


def write_ild_anim(path, frames, name="LASERTL", company="WLISTUDIO"):
    """frames: list of point-lists. Writes a multi-frame ILDA animation (each frame
    a format-5 section with frame/total set), then a 0-record EOF header."""
    frames = [f for f in frames]
    total = len(frames)
    data = bytearray()
    lit = 0
    for i, pts in enumerate(frames):
        data += frame_bytes(pts, name, company, i, total)
        lit += sum(0 if p.get("blank") else 1 for p in pts)
    data += _header(5, name, company, 0, total, total)   # 0-record header = end of animation
    with open(path, "wb") as f:
        f.write(data)
    pts_total = sum(len(f) for f in frames)
    return {"path": path, "frames": total, "points": pts_total, "lit": lit,
            "bytes": len(data), "format": 5}


if __name__ == "__main__":
    import tempfile, os
    pts = [{"x": -0.5, "y": -0.5, "r": 255, "g": 0, "b": 0, "blank": True},
           {"x": 0.5, "y": -0.5, "r": 255, "g": 0, "b": 0},
           {"x": 0.5, "y": 0.5, "r": 0, "g": 255, "b": 0},
           {"x": -0.5, "y": 0.5, "r": 0, "g": 0, "b": 255}]
    p = os.path.join(tempfile.gettempdir(), "_ildtest.ild")
    info = write_ild(p, pts)
    raw = open(p, "rb").read()
    assert raw[:4] == b"ILDA"
    assert raw[7] == 5                                   # format 5
    assert struct.unpack(">H", raw[24:26])[0] == 4       # record count
    # first record x = -0.5*32767
    x0 = struct.unpack(">h", raw[32:34])[0]
    assert abs(x0 - round(-0.5 * 32767)) <= 1, x0
    assert raw[32 + 4] & 0x40                            # first point blanked
    # EOF header with 0 records present
    assert struct.unpack(">H", raw[-8:-6])[0] == 0
    os.remove(p)
    # multi-frame animation
    frames = [[{"x": -0.5, "y": -0.5, "r": 255, "g": 0, "b": 0},
               {"x": 0.5 - i * 0.1, "y": 0.5, "r": 0, "g": 255, "b": 0}] for i in range(5)]
    p2 = os.path.join(tempfile.gettempdir(), "_ildanim.ild")
    ainfo = write_ild_anim(p2, frames)
    raw2 = open(p2, "rb").read()
    assert raw2[:4] == b"ILDA"
    assert struct.unpack(">H", raw2[26:28])[0] == 0          # first frame number
    assert struct.unpack(">H", raw2[28:30])[0] == 5          # total frames
    assert struct.unpack(">H", raw2[-8:-6])[0] == 0          # EOF 0-record
    assert struct.unpack(">H", raw2[-4:-2])[0] == 5          # EOF total = 5
    os.remove(p2)
    # a dark frame in the middle must not end the animation early
    p3 = os.path.join(tempfile.gettempdir(), "_ilddark.ild")
    write_ild_anim(p3, [frames[0], [], frames[1]])
    from ildareader import read_ild
    got = read_ild(open(p3, "rb").read())
    os.remove(p3)
    assert got["count"] == 3 and not got["frames"][1]["paths"] and got["frames"][2]["paths"], got
    print("ildawriter.py OK —", info, "| anim:", ainfo)
