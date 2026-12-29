"""Minimal pure-stdlib sACN / E1.31 (ANSI E1.31) DMX-over-Ethernet sender.

Drives any sACN node or an FPP in Bridge mode. One socket, many universes.
Multicast by default (239.255.<hi>.<lo>:5568); unicast if a target IP is given.
"""
import socket
import struct
import uuid

E131_PORT = 5568
_ACN_PID = b"ASC-E1.17\x00\x00\x00"
_CID = uuid.uuid4().bytes                  # one source identity per process


_SEQ = {}                                   # shared: every sender is one source


class SACNSender:
    def __init__(self, source_name="WLI Studio", cid=None, fps_cap=44):
        self.cid = cid or _CID
        self.source_name = source_name.encode("utf-8")[:63]
        self._seq = _SEQ                    # per-universe sequence counter
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        self.sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 16)
        # let multicast loop back on this host too (local monitoring / same-box FPP)
        try:
            self.sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
        except OSError:
            pass

    @staticmethod
    def multicast_ip(universe):
        return f"239.255.{(universe >> 8) & 0xFF}.{universe & 0xFF}"

    def build_packet(self, universe, data, priority=100):
        """data: iterable of 0..512 channel bytes (0-255). Returns the 638-byte E1.31 frame."""
        dmx = bytes(data[:512]) + bytes(512 - len(data))      # pad to 512
        seq = self._seq.get(universe, 0)
        self._seq[universe] = (seq + 1) & 0xFF

        # DMP layer
        dmp = struct.pack(">BBHHH", 0x02, 0xA1, 0x0000, 0x0001, 0x0201) + b"\x00" + dmx
        dmp = struct.pack(">H", 0x7000 | (len(dmp) + 2)) + dmp
        # Framing layer
        framing = struct.pack(">I", 0x00000002) + self.source_name.ljust(64, b"\x00")
        framing += struct.pack(">BHBB", priority, 0, seq, 0) + struct.pack(">H", universe)
        framing = struct.pack(">H", 0x7000 | (len(framing) + 2 + len(dmp))) + framing + dmp
        # Root layer
        root = struct.pack(">HH", 0x0010, 0x0000) + _ACN_PID
        pdu = struct.pack(">I", 0x00000004) + self.cid + framing
        root += struct.pack(">H", 0x7000 | (len(pdu) + 2)) + pdu
        return root

    def send(self, universe, data, dest_ip=None, priority=100):
        pkt = self.build_packet(universe, data, priority)
        ip = dest_ip or self.multicast_ip(universe)
        self.sock.sendto(pkt, (ip, E131_PORT))
        return len(pkt)

    def blackout(self, universe, dest_ip=None):
        self.send(universe, bytes(512), dest_ip)

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


if __name__ == "__main__":
    # self-test: verify packet structure/length
    s = SACNSender()
    p = s.build_packet(1, [255, 128, 0])
    assert len(p) == 638, len(p)
    assert p[0:2] == b"\x00\x10"
    assert p[4:16] == _ACN_PID
    assert struct.unpack(">I", p[18:22])[0] == 4           # root vector
    assert struct.unpack(">I", p[40:44])[0] == 2           # framing vector
    assert struct.unpack(">H", p[113:115])[0] == 1         # universe
    assert p[125] == 0                                     # DMX start code
    assert p[126:129] == b"\xff\x80\x00"                   # first 3 channels
    print("sacn.py OK — 638-byte E1.31 packet, universe/vector/data verified")
