"""Minimal Art-Net (ArtDMX) sender — pure stdlib. Broadcast or unicast on UDP 6454."""
import socket
import struct

ARTNET_PORT = 6454


_SEQ = {}                                   # shared: every sender is one source


class ArtNetSender:
    def __init__(self):
        self._seq = _SEQ
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)

    def build_packet(self, universe, data):
        dmx = bytes(data[:512])
        if len(dmx) % 2:                       # Art-Net data length must be even
            dmx += b"\x00"
        if not dmx:
            dmx = b"\x00\x00"
        seq = (self._seq.get(universe, 0) + 1) & 0xFF
        self._seq[universe] = seq
        pkt = b"Art-Net\x00"
        pkt += struct.pack("<H", 0x5000)       # OpOutput / ArtDmx (little-endian opcode)
        pkt += struct.pack(">H", 14)           # protocol version
        pkt += struct.pack("BB", seq, 0)       # sequence, physical
        pkt += struct.pack("BB", universe & 0xFF, (universe >> 8) & 0xFF)  # SubUni, Net
        pkt += struct.pack(">H", len(dmx))     # length (big-endian)
        pkt += dmx
        return pkt

    def send(self, universe, data, dest_ip="255.255.255.255"):
        pkt = self.build_packet(universe, data)
        self.sock.sendto(pkt, (dest_ip, ARTNET_PORT))
        return len(pkt)

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


if __name__ == "__main__":
    a = ArtNetSender()
    p = a.build_packet(1, [255, 128, 0])
    assert p[:8] == b"Art-Net\x00"
    assert struct.unpack("<H", p[8:10])[0] == 0x5000
    assert struct.unpack(">H", p[10:12])[0] == 14
    assert p[18:21] == b"\xff\x80\x00"
    print("artnet.py OK — ArtDmx header + data verified")
