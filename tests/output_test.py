#!/usr/bin/env python3
"""End-to-end output reliability test.

Stands up real UDP receivers on loopback for sACN (5568) and Art-Net (6454),
streams frames through the actual senders, and verifies every packet arrives and
decodes to exactly what was sent — plus a sustained burst to check for drops.
No hardware needed. Run:  python3 tests/output_test.py
"""
import os
import socket
import struct
import sys
import threading
import time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from engine.sacn import SACNSender          # noqa: E402
from engine.artnet import ArtNetSender      # noqa: E402

HOST = "127.0.0.1"


class Receiver(threading.Thread):
    def __init__(self, port, decode):
        super().__init__(daemon=True)
        self.decode = decode
        self.packets = []
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind((HOST, port))
        self.sock.settimeout(0.4)
        self.run_flag = True

    def run(self):
        while self.run_flag:
            try:
                data, _ = self.sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                break
            d = self.decode(data)
            if d is not None:
                self.packets.append(d)

    def stop(self):
        self.run_flag = False
        self.sock.close()


def decode_sacn(p):
    if len(p) < 126 or p[4:16] != b"ASC-E1.17\x00\x00\x00":
        return None
    universe = struct.unpack(">H", p[113:115])[0]
    seq = p[111]
    dmx = p[126:638]
    return (universe, seq, dmx)


def decode_artnet(p):
    if p[:8] != b"Art-Net\x00":
        return None
    universe = p[14] | (p[15] << 8)
    seq = p[12]
    length = struct.unpack(">H", p[16:18])[0]
    return (universe, seq, p[18:18 + length])


def run():
    ok = True
    # ---- sACN correctness + burst ----
    rx = Receiver(5568, decode_sacn); rx.start(); time.sleep(0.2)
    s = SACNSender()
    N = 200
    for i in range(N):
        data = bytes([(i + j) & 255 for j in range(16)])
        s.send(7, data, dest_ip=HOST)
        time.sleep(0.003)
    time.sleep(0.4); rx.stop(); rx.join(timeout=1)
    got = rx.packets
    recv = len(got)
    content_ok = all(u == 7 and bytes(d[:16]) == bytes([(k + j) & 255 for j in range(16)])
                     for k, (u, sq, d) in enumerate(got[:recv]))
    seqs = [sq for _, sq, _ in got]
    seq_ok = all((seqs[i] - seqs[i - 1]) & 255 == 1 for i in range(1, len(seqs)))
    print(f"sACN   : sent {N}  received {recv}  content {'OK' if content_ok else 'FAIL'}  "
          f"sequence {'monotonic' if seq_ok else 'BROKEN'}")
    ok = ok and recv >= N and content_ok and seq_ok

    # ---- Art-Net correctness + burst ----
    rx = Receiver(6454, decode_artnet); rx.start(); time.sleep(0.2)
    a = ArtNetSender()
    for i in range(N):
        data = bytes([(255 - ((i + j) & 255)) for j in range(16)])
        a.send(3, data, dest_ip=HOST)
        time.sleep(0.003)
    time.sleep(0.4); rx.stop(); rx.join(timeout=1)
    got = rx.packets; recv = len(got)
    content_ok = all(u == 3 and bytes(d[:16]) == bytes([(255 - ((k + j) & 255)) for j in range(16)])
                     for k, (u, sq, d) in enumerate(got[:recv]))
    print(f"Art-Net: sent {N}  received {recv}  content {'OK' if content_ok else 'FAIL'}")
    ok = ok and recv >= N and content_ok

    # ---- file writers ----
    from engine.fseqwriter import write_fseq
    from engine.ildawriter import write_ild
    import tempfile
    fp = os.path.join(tempfile.gettempdir(), "_rel.fseq")
    fi = write_fseq(fp, [bytes([i] * 24) for i in range(30)], 24, 33)
    fseq_ok = fi["frames"] == 30 and open(fp, "rb").read(4) == b"PSEQ"
    ip = os.path.join(tempfile.gettempdir(), "_rel.ild")
    ii = write_ild(ip, [{"x": 0.1 * k - 0.5, "y": 0.2, "r": 0, "g": 255, "b": 0} for k in range(10)])
    ild_ok = ii["points"] == 10 and open(ip, "rb").read(4) == b"ILDA"
    for f in (fp, ip):
        try: os.remove(f)
        except OSError: pass
    print(f"FSEQ   : {'OK' if fseq_ok else 'FAIL'}   ILDA: {'OK' if ild_ok else 'FAIL'}")
    ok = ok and fseq_ok and ild_ok

    print("\n" + ("ALL OUTPUTS RELIABLE ✓" if ok else "RELIABILITY TEST FAILED ✗"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(run())
