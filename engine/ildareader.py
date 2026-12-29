"""ILDA image file reader. Pure stdlib. Companion to ildawriter.py.

Parses every common ILDA section format into frames of coloured paths in our
normalized [-1, 1] space (y up), ready to drop into the laser timeline:

  frame  = {"paths": [ {"color": [r,g,b], "pts": [[x,y], ...]}, ... ]}

Formats handled:
  0 = 3D indexed      (x,y,z int16 + status + colour index)      8 bytes/record
  1 = 2D indexed      (x,y   int16 + status + colour index)      6 bytes/record
  2 = colour palette  (r,g,b)                                    3 bytes/record
  4 = 3D true colour  (x,y,z int16 + status + b,g,r)            10 bytes/record
  5 = 2D true colour  (x,y   int16 + status + b,g,r)             8 bytes/record

z is dropped (we project in the engine). Points are split into lit paths on the
blanking bit (0x40); the last-point bit (0x80) is informational.
"""
import struct

HEADER = 32

# Standard ILDA default colour palette (indices 0..63). Indices beyond fall back to white.
DEFAULT_PALETTE = [
    (255, 0, 0), (255, 16, 0), (255, 32, 0), (255, 48, 0), (255, 64, 0), (255, 80, 0),
    (255, 96, 0), (255, 112, 0), (255, 128, 0), (255, 144, 0), (255, 160, 0), (255, 176, 0),
    (255, 192, 0), (255, 208, 0), (255, 224, 0), (255, 240, 0), (255, 255, 0), (224, 255, 0),
    (192, 255, 0), (160, 255, 0), (128, 255, 0), (96, 255, 0), (64, 255, 0), (32, 255, 0),
    (0, 255, 0), (0, 255, 36), (0, 255, 73), (0, 255, 109), (0, 255, 146), (0, 255, 182),
    (0, 255, 219), (0, 255, 255), (0, 227, 255), (0, 198, 255), (0, 170, 255), (0, 142, 255),
    (0, 113, 255), (0, 85, 255), (0, 56, 255), (0, 28, 255), (0, 0, 255), (32, 0, 255),
    (64, 0, 255), (96, 0, 255), (128, 0, 255), (160, 0, 255), (192, 0, 255), (224, 0, 255),
    (255, 0, 255), (255, 32, 255), (255, 64, 255), (255, 96, 255), (255, 128, 255),
    (255, 160, 255), (255, 192, 255), (255, 224, 255), (255, 255, 255), (255, 224, 224),
    (255, 192, 192), (255, 160, 160), (255, 128, 128), (255, 96, 96), (255, 64, 64),
    (255, 32, 32),
]

_RECSIZE = {0: 8, 1: 6, 2: 3, 4: 10, 5: 8}


def _palette_color(pal, idx):
    if 0 <= idx < len(pal):
        return list(pal[idx])
    if 0 <= idx < len(DEFAULT_PALETTE):
        return list(DEFAULT_PALETTE[idx])
    return [255, 255, 255]


def _points_to_paths(points):
    """points: [(x,y,status,(r,g,b)), ...] -> list of lit paths.
    Blanking applies to the move TO a point, so the last blanked position is where the
    next lit stroke starts. A colour change also starts a new path."""
    paths = []
    cur = None
    prev = None                                  # position of the previous point

    def flush():
        if cur and len(cur["pts"]) > 1:
            paths.append(cur)

    for (x, y, status, col) in points:
        if status & 0x40:
            flush()
            cur = None
        elif cur is None or cur["color"] != list(col):
            flush()
            start = [prev] if prev and prev != [x, y] else []
            cur = {"color": list(col), "pts": start + [[x, y]]}
        else:
            cur["pts"].append([x, y])
        prev = [x, y]
    flush()
    return paths


def read_ild(data, norm=32768.0):
    """Parse ILDA bytes -> {"frames": [...], "count": n, "formats": [..]}.
    Coordinates normalized to [-1,1] (x/norm, y/norm), y kept up."""
    frames = []
    formats = set()
    palette = list(DEFAULT_PALETTE)
    off = 0
    n = len(data)
    while off + HEADER <= n:
        if data[off:off + 4] != b"ILDA":
            break
        fmt = data[off + 7]
        records = struct.unpack(">H", data[off + 24:off + 26])[0]
        off += HEADER
        if records == 0:                       # 0-record header = end of file/animation
            break
        rs = _RECSIZE.get(fmt)
        if rs is None:                         # unknown format: cannot know stride, stop safely
            break
        body = data[off:off + records * rs]
        off += records * rs
        formats.add(fmt)
        if fmt == 2:                           # palette definition
            pal = []
            for i in range(records):
                r, g, b = body[i * 3], body[i * 3 + 1], body[i * 3 + 2]
                pal.append((r, g, b))
            if pal:
                palette = pal
            continue
        pts = []
        for i in range(records):
            rec = body[i * rs:(i + 1) * rs]
            xi, yi = struct.unpack(">hh", rec[0:4])
            if fmt in (0, 4):                  # 3D: skip z (bytes 4-5)
                status = rec[6]
                if fmt == 4:
                    col = (rec[9], rec[8], rec[7])        # r,g,b (stored b,g,r)
                else:
                    col = tuple(_palette_color(palette, rec[7]))
            else:                              # 2D
                status = rec[4]
                if fmt == 5:
                    col = (rec[7], rec[6], rec[5])        # r,g,b (stored b,g,r)
                else:
                    col = tuple(_palette_color(palette, rec[5]))
            x = max(-1.0, min(1.0, xi / norm))
            y = max(-1.0, min(1.0, yi / norm))
            pts.append((x, y, status, col))
        frames.append({"paths": _points_to_paths(pts)})
    return {"frames": frames, "count": len(frames), "formats": sorted(formats)}


if __name__ == "__main__":
    import os, sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import ildawriter
    import tempfile

    # round-trip our own format-5 animation
    src = [[{"x": -0.5, "y": -0.5, "r": 255, "g": 0, "b": 0, "blank": True},
            {"x": 0.5 - i * 0.1, "y": -0.5, "r": 255, "g": 0, "b": 0},
            {"x": 0.5, "y": 0.5, "r": 0, "g": 255, "b": 0}] for i in range(4)]
    p = os.path.join(tempfile.gettempdir(), "_ildrt.ild")
    ildawriter.write_ild_anim(p, src)
    out = read_ild(open(p, "rb").read())
    os.remove(p)
    assert out["count"] == 4, out["count"]
    assert out["formats"] == [5], out["formats"]
    f0 = out["frames"][0]
    assert [q["color"] for q in f0["paths"]] == [[255, 0, 0], [0, 255, 0]], f0   # one stroke per colour
    assert abs(f0["paths"][0]["pts"][0][0] + 0.5) < 0.01 and abs(f0["paths"][0]["pts"][1][0] - 0.5) < 0.01

    # synthesize a format-1 (2D indexed) single frame, colour index 24 = pure green
    def rec1(x, y, status, idx):
        return struct.pack(">hhBB", x, y, status, idx)
    hdr = (b"ILDA\x00\x00\x00\x01" + b"TEST".ljust(8, b"\x00") + b"CO".ljust(8, b"\x00")
           + struct.pack(">HHH", 3, 0, 1) + b"\x00\x00")
    body = rec1(-16000, -16000, 0x40, 24) + rec1(16000, -16000, 0, 24) + rec1(0, 16000, 0x80, 24)
    eof = (b"ILDA\x00\x00\x00\x01" + b"TEST".ljust(8, b"\x00") + b"CO".ljust(8, b"\x00")
           + struct.pack(">HHH", 0, 1, 1) + b"\x00\x00")
    out2 = read_ild(hdr + body + eof)
    assert out2["count"] == 1 and out2["formats"] == [1], out2
    g = out2["frames"][0]["paths"][0]
    assert g["color"] == [0, 255, 0], g["color"]         # index 24 -> green from default palette
    assert len(g["pts"]) == 3, g                         # the stroke starts at the blanked position

    # synthesize a format-4 (3D true colour) frame -> z dropped, colour read
    def rec4(x, y, z, status, r, g, b):
        return struct.pack(">hhhBBBB", x, y, z, status, b, g, r)
    hdr4 = (b"ILDA\x00\x00\x00\x04" + b"T".ljust(8, b"\x00") + b"C".ljust(8, b"\x00")
            + struct.pack(">HHH", 2, 0, 1) + b"\x00\x00")
    body4 = rec4(-10000, 0, 5000, 0, 10, 20, 30) + rec4(10000, 0, -5000, 0x80, 10, 20, 30)
    eof4 = (b"ILDA\x00\x00\x00\x04" + b"T".ljust(8, b"\x00") + b"C".ljust(8, b"\x00")
            + struct.pack(">HHH", 0, 1, 1) + b"\x00\x00")
    out3 = read_ild(hdr4 + body4 + eof4)
    assert out3["count"] == 1 and out3["formats"] == [4], out3
    p4 = out3["frames"][0]["paths"][0]
    assert p4["color"] == [10, 20, 30], p4["color"]
    assert len(p4["pts"]) == 2
    # a colour change without blanking splits the path, keeping both colours
    two = _points_to_paths([(0, 0, 0x40, (255, 0, 0)), (1, 0, 0, (255, 0, 0)), (1, 1, 0, (0, 0, 255))])
    assert [q["color"] for q in two] == [[255, 0, 0], [0, 0, 255]] and two[1]["pts"] == [[1, 0], [1, 1]], two
    print("ildareader.py OK — rt:", out["count"], "frames | fmt1 green:", g["color"],
          "| fmt4 colour:", p4["color"])
