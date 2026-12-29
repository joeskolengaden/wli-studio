"""Minimal Ether Dream DAC simulator — for testing the streaming loop without hardware.

Speaks enough of the Ether Dream protocol (TCP) to exercise etherdream.stream_frames:
initial status broadcast, prepare/begin/data/ping/stop commands, a point buffer that
drains over time at the begin rate, and a 22-byte response (code + command + dac_status)
to every command. Not a feature — a test aid.
"""
import socket
import struct
import threading
import time

RESP_LEN = 22
BUFFER_CAP = 1799


def _status(pb_state, fullness, rate, count):
    return struct.pack("<BBBBHHHHII", 2, 1, pb_state, 0, 0, 0, 0,
                       int(max(0, min(0xFFFF, fullness))), int(rate), int(count) & 0xFFFFFFFF)


def _resp(code, cmd, pb_state, fullness, rate, count):
    return code + cmd + _status(pb_state, fullness, rate, count)


class SimDAC:
    def __init__(self, host="127.0.0.1", port=0):
        self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.srv.bind((host, port))
        self.srv.listen(1)
        self.port = self.srv.getsockname()[1]
        # observability for tests
        self.writes = 0
        self.points = 0
        self.lit = 0
        self.max_fullness = 0.0
        self.began = False
        self.stopped = False
        self.prepared = False
        self.overflow = False
        self._t = threading.Thread(target=self._run, daemon=True)
        self._t.start()

    def _run(self):
        try:
            conn, _ = self.srv.accept()
        except OSError:
            return
        conn.settimeout(5.0)
        fullness = 0.0
        rate = 0
        pb = 1
        last = time.time()
        conn.sendall(_resp(b"a", b"?", pb, 0, 0, 0))   # initial broadcast
        buf = b""
        try:
            while True:
                now = time.time()
                if pb == 2 and rate > 0:               # drain the buffer at the point rate
                    fullness = max(0.0, fullness - (now - last) * rate)
                    if fullness <= 0:                  # underrun drops a real DAC back to idle
                        pb = 0
                last = now
                try:
                    chunk = conn.recv(65536)
                except socket.timeout:
                    if self.stopped:
                        break
                    continue
                if not chunk:
                    break
                buf += chunk
                while buf:
                    c = buf[0:1]
                    if c == b"p":
                        buf = buf[1:]; fullness = 0.0; pb = 1; self.prepared = True
                        conn.sendall(_resp(b"a", b"p", pb, fullness, rate, self.points))
                    elif c == b"b":
                        if len(buf) < 7:
                            break
                        _lw, rate = struct.unpack("<HI", buf[1:7]); buf = buf[7:]
                        code = b"I"
                        if pb == 1 and fullness > 0:   # needs prepare + data first
                            code = b"a"; self.began = True; pb = 2; last = time.time()
                        conn.sendall(_resp(code, b"b", pb, fullness, rate, self.points))
                    elif c == b"d":
                        if len(buf) < 3:
                            break
                        n = struct.unpack("<H", buf[1:3])[0]
                        need = 3 + n * 18
                        if len(buf) < need:
                            break
                        body, buf = buf[3:need], buf[need:]
                        if pb == 0:                    # data is refused while idle
                            conn.sendall(_resp(b"I", b"d", pb, fullness, rate, self.points))
                            continue
                        self.lit += sum(1 for k in range(n) if any(body[k * 18 + 6:k * 18 + 12]))
                        if fullness + n > BUFFER_CAP:
                            self.overflow = True
                        fullness = min(BUFFER_CAP, fullness + n)
                        self.writes += 1; self.points += n
                        self.max_fullness = max(self.max_fullness, fullness)
                        conn.sendall(_resp(b"a", b"d", pb, fullness, rate, self.points))
                    elif c == b"?":
                        buf = buf[1:]
                        conn.sendall(_resp(b"a", b"?", pb, fullness, rate, self.points))
                    elif c == b"s":
                        buf = buf[1:]; self.stopped = True; pb = 1
                        conn.sendall(_resp(b"a", b"s", pb, fullness, rate, self.points))
                    else:
                        buf = buf[1:]                  # unknown byte, skip
        except OSError:
            pass
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def close(self):
        try:
            self.srv.close()
        except OSError:
            pass


if __name__ == "__main__":
    sim = SimDAC()
    print("SimDAC listening on 127.0.0.1:%d" % sim.port)
    time.sleep(30)
