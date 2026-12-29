"""Minimal FSEQ v2.0 (uncompressed) writer — plays on FPP and xLights.

Render a sequence of DMX frames to an .fseq so FPP can play the DMX show
standalone (give those channels a DMX channel-output on the device). Uncompressed
is simplest and fully valid; FPP/xLights read it directly.
"""
import struct
import time


def write_fseq(path, frames, channel_count, step_ms=50):
    """frames: list of bytes/bytearray, each exactly channel_count long (0-255).
    Writes a V2 uncompressed .fseq at `path`."""
    num_frames = len(frames)
    header_len = 32                      # fixed header, no compression blocks, no sparse ranges
    data_offset = header_len             # channel data starts right after the fixed header

    hdr = bytearray(header_len)
    hdr[0:4] = b"PSEQ"
    struct.pack_into("<H", hdr, 4, data_offset)       # channel data offset
    hdr[6] = 0                                         # minor version
    hdr[7] = 2                                         # major version
    struct.pack_into("<H", hdr, 8, header_len)         # variable-header offset (= end of fixed header)
    struct.pack_into("<I", hdr, 10, channel_count)
    struct.pack_into("<I", hdr, 14, num_frames)
    hdr[18] = step_ms & 0xFF
    hdr[19] = 0                                         # flags
    hdr[20] = 0                                         # compression type 0 = none (low nibble), 0 blocks (high nibble)
    hdr[21] = 0                                         # compression blocks low byte
    hdr[22] = 0                                         # sparse ranges
    hdr[23] = 0                                         # flags2
    struct.pack_into("<Q", hdr, 24, int(time.time()))  # unique id

    with open(path, "wb") as f:
        f.write(hdr)
        for fr in frames:
            b = bytes(fr[:channel_count])
            if len(b) < channel_count:
                b += bytes(channel_count - len(b))
            f.write(b)
    return {"path": path, "frames": num_frames, "channels": channel_count,
            "seconds": round(num_frames * step_ms / 1000.0, 2),
            "bytes": header_len + num_frames * channel_count}


if __name__ == "__main__":
    import tempfile, os
    frames = [bytes([i % 256] * 16) for i in range(10)]
    p = os.path.join(tempfile.gettempdir(), "_fseqtest.fseq")
    info = write_fseq(p, frames, 16, 50)
    raw = open(p, "rb").read()
    assert raw[:4] == b"PSEQ"
    assert struct.unpack("<I", raw[10:14])[0] == 16
    assert struct.unpack("<I", raw[14:18])[0] == 10
    assert len(raw) == 32 + 10 * 16
    os.remove(p)
    print("fseqwriter.py OK —", info)
