"""ILDA image file writer (Format 5 — 2D true colour). Pure stdlib.

Produces a .ild that LaserBoy, ofxLaser, Pangolin and most DACs can load.
Points come in normalized [-1, 1] space (y up); blanking + last-point flags handled.
"""
import struct

try:
    from engine.laserpoint import clean_point
except ImportError:                                   # run directly from inside engine/
    from laserpoint import clean_point

MAX_FRAMES = 0xFFFF                                   # the header's frame count is 16 bits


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
        x, y, r, g, b, blank = clean_point(p)
        status = 0
        if i == n - 1:
            status |= 0x80                      # last point of frame
        if blank:
            status |= 0x40                      # blanked (laser off)
        out += struct.pack(">hhBBBB", int(round(x * 32767)), int(round(y * 32767)), status, b, g, r)
    return bytes(out)


def _lit(points):
    return sum(0 if clean_point(p)[5] else 1 for p in points)


def write_ild(path, points, name="LASERART", company="LDSTUDIO"):
    data = frame_bytes(points, name, company, 0, 1)
    data += _header(5, name, company, 0, 1, 1)      # 0-record header = end of file
    with open(path, "wb") as f:
        f.write(data)
    lit = _lit(points)
    return {"path": path, "points": len(points), "lit": lit, "blank": len(points) - lit,
            "bytes": len(data), "format": 5}


def write_ild_anim(path, frames, name="LASERTL", company="WLISTUDIO"):
    """frames: list of point-lists. Writes a multi-frame ILDA animation (each frame
    a format-5 section with frame/total set), then a 0-record EOF header."""
    frames = list(frames) or [[]]               # a file needs at least one frame
    total = len(frames)
    if total > MAX_FRAMES:
        raise ValueError("An .ild file holds at most %d frames (about 36 minutes at 30 fps); "
                         "this timeline has %d. Export a shorter one." % (MAX_FRAMES, total))
    data = bytearray()
    lit = 0
    for i, pts in enumerate(frames):
        data += frame_bytes(pts, name, company, i, total)
        lit += _lit(pts)
    data += _header(5, name, company, 0, 0, total)       # 0-record header = end of animation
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
    # out-of-range colours clamp (never wrap), unreadable points are switched off
    def rec(pt):
        return struct.unpack(">hhBBBB", frame_bytes([pt])[32:40])
    assert rec({"x": 0, "y": 0, "r": 256, "g": -1, "b": 0})[3:] == (0, 0, 255)     # b, g, r
    for bad in ({"x": float("nan"), "y": 0}, {"x": None, "y": 0}, {"y": 0}, {"x": 0, "y": 0, "r": "x"}):
        assert rec(bad) == (0, 0, 0xC0, 0, 0, 0), (bad, rec(bad))
    p4 = os.path.join(tempfile.gettempdir(), "_ildedge.ild")
    assert write_ild_anim(p4, [])["frames"] == 1
    try:
        write_ild_anim(p4, [[]] * (MAX_FRAMES + 1))
        raise AssertionError("over-long animation accepted")
    except ValueError as e:
        assert "65535" in str(e)
    os.remove(p4)
    print("ildawriter.py OK —", info, "| anim:", ainfo)
