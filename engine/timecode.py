"""SMPTE/MIDI timecode engine — LTC (linear/SMPTE audio timecode) encode+decode and
MTC (MIDI timecode) quarter-frame assembly. Pure stdlib, unit-tested.

LTC carries an 80-bit frame per video frame, biphase-mark-coded (BMC) as audio:
a transition at every bit boundary, plus a mid-bit transition for a '1'. The browser
feeds live audio samples to a JS port of this decoder; this module is the tested
reference (and powers the /api/timecode/decode-ltc endpoint for LTC audio files).
"""
import struct

FPS_TABLE = [24, 25, 29.97, 30]
# SMPTE LTC sync word, bits 64..79 as transmitted (bit 64 first)
SYNC = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1]


def _bcd_bits(value, nbits):
    return [(value >> i) & 1 for i in range(nbits)]            # LSB first


def ltc_frame_bits(h, m, s, f):
    """Build the 80 LTC bits (transmitted order) for a timecode (user bits 0)."""
    bits = [0] * 80
    def put(start, val, n): bits[start:start + n] = _bcd_bits(val, n)
    put(0, f % 10, 4)                    # frame units
    put(8, f // 10, 2)                   # frame tens
    put(16, s % 10, 4)                   # second units
    put(24, s // 10, 3)                  # second tens
    put(32, m % 10, 4)                   # minute units
    put(40, m // 10, 3)                  # minute tens
    put(48, h % 10, 4)                   # hour units
    put(56, h // 10, 2)                  # hour tens
    bits[64:80] = SYNC[:]
    return bits


def parse_ltc_bits(bits):
    """80 transmitted bits → (h,m,s,f) or None if the sync word is wrong."""
    if len(bits) < 80 or bits[64:80] != SYNC:
        return None
    val = lambda start, n: sum((bits[start + i] & 1) << i for i in range(n))
    f = val(8, 2) * 10 + val(0, 4)
    s = val(24, 3) * 10 + val(16, 4)
    m = val(40, 3) * 10 + val(32, 4)
    h = val(56, 2) * 10 + val(48, 4)
    return (h, m, s, f)


def _emit_bits(bits, cell, out, state):
    """Append BMC samples for `bits` with continuous level/position carried in state."""
    amp = state["amp"]
    for bit in bits:
        state["level"] = -state["level"]             # transition at every bit boundary
        state["pos"] += cell / 2.0
        while len(out) < round(state["pos"]):
            out.append(state["level"])
        if bit:                                      # '1' → extra mid-bit transition
            state["level"] = -state["level"]
        state["pos"] += cell / 2.0
        while len(out) < round(state["pos"]):
            out.append(state["level"])


def ltc_encode(h, m, s, f, fps=25, sample_rate=48000, amp=0.5):
    """One LTC frame as a list of float samples (biphase-mark-coded)."""
    out = []
    _emit_bits(ltc_frame_bits(h, m, s, f), sample_rate / (fps * 80.0), out,
               {"level": amp, "pos": 0.0, "amp": amp})
    return out


def ltc_encode_stream(tc_list, fps=25, sample_rate=48000, amp=0.5):
    """Several frames as one CONTINUOUS LTC stream (no per-frame rounding drift)."""
    out = []
    cell = sample_rate / (fps * 80.0)
    state = {"level": amp, "pos": 0.0, "amp": amp}
    for (h, m, s, f) in tc_list:
        _emit_bits(ltc_frame_bits(h, m, s, f), cell, out, state)
    return out


def ltc_decode(samples, sample_rate):
    """Decode LTC audio → list of (h,m,s,f) frames found. Robust on clean signal."""
    # transition (zero-crossing) sample indices
    trans = []
    prev = samples[0] if samples else 0.0
    for i in range(1, len(samples)):
        if (samples[i] >= 0) != (prev >= 0):
            trans.append(i)
        prev = samples[i]
    if len(trans) < 4:
        return []
    gaps = [trans[i + 1] - trans[i] for i in range(len(trans) - 1)]
    # half-cells are at least a quarter of all gaps, so the 10th percentile is one of them
    # (the single shortest gap would let one click of noise wreck the threshold)
    thr = sorted(gaps)[len(gaps) // 10] * 1.5        # > thr ≈ full cell ('0'); else half of a '1'
    # reconstruct bitstream
    bits = []
    i = 0
    while i < len(gaps):
        if gaps[i] > thr:
            bits.append(0); i += 1
        else:                                        # two consecutive short gaps = one '1'
            bits.append(1); i += 2
    # find sync words and parse the preceding 64 data bits
    frames = []
    j = 0
    while j + 16 <= len(bits):
        if bits[j:j + 16] == SYNC:
            start = j - 64
            if start >= 0:
                tc = parse_ltc_bits(bits[start:start + 80])
                if tc:
                    frames.append(tc)
            j += 16
        else:
            j += 1
    return frames


# ---- MIDI timecode (MTC) quarter-frame assembly ----
class MTCAssembler:
    """Feed 0xF1 quarter-frame data bytes; completes every 8 → (h,m,s,f,fps,seconds)."""
    def __init__(self):
        self.qf = [0] * 8
        self.last = None

    def quarter(self, data_byte):
        piece = (data_byte >> 4) & 7
        val = data_byte & 0x0F
        self.qf[piece] = val
        if piece == 7:
            rate = FPS_TABLE[(val >> 1) & 3]
            h = self.qf[6] | ((val & 1) << 4)
            m = self.qf[4] | (self.qf[5] << 4)
            s = self.qf[2] | (self.qf[3] << 4)
            f = self.qf[0] | (self.qf[1] << 4)
            seconds = h * 3600 + m * 60 + s + f / (rate or 30)
            self.last = {"h": h, "m": m, "s": s, "f": f, "fps": rate, "seconds": round(seconds, 4)}
            return self.last
        return None


def mtc_quarter_bytes(h, m, s, f, fps_code=3):
    """Encode a timecode as the 8 MTC quarter-frame data bytes (for testing)."""
    rate = fps_code & 3
    return [
        0x00 | (f & 0x0F), 0x10 | ((f >> 4) & 0x0F),
        0x20 | (s & 0x0F), 0x30 | ((s >> 4) & 0x0F),
        0x40 | (m & 0x0F), 0x50 | ((m >> 4) & 0x0F),
        0x60 | (h & 0x0F), 0x70 | (((rate << 1) | ((h >> 4) & 1)) & 0x0F),
    ]


# ---- tiny WAV reader for the LTC-file decode endpoint ----
def read_wav_mono(data):
    """Minimal PCM WAV → (float samples, sample_rate). 8/16/24/32-bit int, takes channel 0."""
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("not a WAV file")
    pos = 12
    fmt = None
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        sz = struct.unpack("<I", data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + sz]
        if cid == b"fmt ":
            _, ch, sr, _, _, bits = struct.unpack("<HHIIHH", body[:16])
            fmt = (ch, sr, bits)
        elif cid == b"data" and fmt:
            ch, sr, bits = fmt
            out = []
            if bits == 16:
                step = 2 * ch
                for i in range(0, len(body) - step + 1, step):
                    out.append(struct.unpack("<h", body[i:i + 2])[0] / 32768.0)
            elif bits == 8:
                step = ch
                for i in range(0, len(body) - step + 1, step):
                    out.append((body[i] - 128) / 128.0)
            elif bits == 24:
                step = 3 * ch
                for i in range(0, len(body) - step + 1, step):
                    out.append(int.from_bytes(body[i:i + 3], "little", signed=True) / 8388608.0)
            elif bits == 32:
                step = 4 * ch
                for i in range(0, len(body) - step + 1, step):
                    out.append(struct.unpack("<i", body[i:i + 4])[0] / 2147483648.0)
            return out, sr
        pos += 8 + sz + (sz & 1)
    raise ValueError("no data chunk")


def write_wav_mono(samples, sample_rate):
    """float samples → 16-bit mono WAV bytes."""
    pcm = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, v)) * 32767)) for v in samples)
    return (b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt "
            + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, sample_rate * 2, 2, 16)
            + b"data" + struct.pack("<I", len(pcm)) + pcm)


def decode_ltc_wav(wav_bytes):
    """WAV bytes → {frames:[{h,m,s,f}], first, last, fps_guess}."""
    samples, sr = read_wav_mono(wav_bytes)
    frames = ltc_decode(samples, sr)
    uniq = [{"h": h, "m": m, "s": s, "f": f} for (h, m, s, f) in frames]
    return {"count": len(frames), "frames": uniq[:200],
            "first": uniq[0] if uniq else None, "last": uniq[-1] if uniq else None}


def generate_ltc_wav(h, m, s, f, fps=25, sample_rate=48000, seconds=1.0):
    """Generate an LTC audio track (incrementing frames) → WAV bytes."""
    total = max(1, int(round(fps * seconds)))
    tcs = []
    hh, mm, ss, ff = h, m, s, f
    for _ in range(total):
        tcs.append((hh, mm, ss, ff)); ff += 1
        if ff >= int(round(fps)): ff = 0; ss += 1
        if ss >= 60: ss = 0; mm += 1
        if mm >= 60: mm = 0; hh += 1
    return write_wav_mono(ltc_encode_stream(tcs, fps, sample_rate), sample_rate)


if __name__ == "__main__":
    # --- LTC round-trip at several frame rates / sample rates ---
    for (tc, fps, sr) in [((1, 2, 3, 4), 25, 48000), ((10, 20, 30, 12), 30, 44100),
                          ((23, 59, 58, 23), 24, 48000), ((0, 0, 0, 0), 25, 32000)]:
        # three frames back to back (continuous stream) so the decoder sees full cells
        samples = ltc_encode_stream([tc, tc, tc], fps=fps, sample_rate=sr)
        got = ltc_decode(samples, sr)
        assert tc in got, (tc, fps, sr, got[:3])
    # bits round-trip
    assert parse_ltc_bits(ltc_frame_bits(12, 34, 56, 7)) == (12, 34, 56, 7)

    # --- MTC quarter-frame assembly ---
    asm = MTCAssembler()
    out = None
    for byte in mtc_quarter_bytes(1, 2, 3, 4, fps_code=3):      # 30 fps
        out = asm.quarter(byte) or out
    assert out and (out["h"], out["m"], out["s"], out["f"]) == (1, 2, 3, 4), out
    assert out["fps"] == 30, out
    assert abs(out["seconds"] - (1 * 3600 + 2 * 60 + 3 + 4 / 30)) < 1e-3, out

    # --- WAV encode→read→decode (what the endpoint does) ---
    frames_samples = ltc_encode_stream([(2, 4, 6, 8)] * 3, fps=25, sample_rate=48000)
    pcm = b"".join(struct.pack("<h", int(max(-1, min(1, v)) * 32767)) for v in frames_samples)
    wav = (b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 48000, 96000, 2, 16)
           + b"data" + struct.pack("<I", len(pcm)) + pcm)
    sm, sr = read_wav_mono(wav)
    assert (2, 4, 6, 8) in ltc_decode(sm, sr), "WAV path failed"

    # --- a noise click must not break decoding; 24-bit files read ---
    noisy = ltc_encode_stream([(3, 2, 1, 9)] * 4, fps=25, sample_rate=48000)
    noisy[2000] = -noisy[2000]
    assert (3, 2, 1, 9) in ltc_decode(noisy, 48000), "one click broke LTC decoding"
    w24 = b"".join(int(v * 8388607).to_bytes(3, "little", signed=True) for v in frames_samples)
    hdr = b"RIFF" + struct.pack("<I", 36 + len(w24)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 48000, 144000, 3, 24)
    s24, _ = read_wav_mono(hdr + b"data" + struct.pack("<I", len(w24)) + w24)
    assert (2, 4, 6, 8) in ltc_decode(s24, 48000), "24-bit WAV failed"

    # --- generate→decode an LTC track (incrementing frames) ---
    w = generate_ltc_wav(1, 0, 0, 0, fps=25, sample_rate=48000, seconds=0.5)
    dec = decode_ltc_wav(w)
    assert dec["count"] >= 10, dec["count"]                          # ~12 of 12 frames (first may need preroll)
    assert dec["first"]["h"] == 1 and dec["first"]["m"] == 0 and dec["first"]["f"] <= 1, dec["first"]
    assert dec["last"]["f"] > dec["first"]["f"], dec                 # frames advance
    print("timecode.py OK — LTC round-trip @24/25/30fps, MTC assembly (30fps), WAV decode, generate→decode")
