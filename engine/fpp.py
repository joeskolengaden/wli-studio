"""Send a laser show to a Falcon Player (FPP) controller over its web API. Pure stdlib.

The laser files go to FPP's Uploads folder, where the LaserDAC plugin reads them. A sequence that
is already on the controller is never replaced: it may be the real lights show.
"""
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
import uuid

HOST = re.compile(r"^[A-Za-z0-9.-]{1,100}(:\d{1,5})?$")


def fpp_name(name):
    """What FPP 5.4+ renames an uploaded file to (sanitizeFilename in its web code)."""
    return re.sub(r"\.{2,}", ".", re.sub(r"[^A-Za-z0-9_\s\-~,;\[\]().]", "", name))


class FPP:
    def __init__(self, host, timeout=60):
        host = str(host or "").strip()
        if not HOST.match(host):
            raise ValueError("Enter the controller's address, such as fpp.local or 192.168.1.20.")
        name, _, port = host.partition(":")
        try:
            ip = socket.gethostbyname(name)          # IPv4: a .local name can otherwise stall on IPv6
        except OSError:
            raise ValueError("Could not find a controller called %s." % name) from None
        if port and not 0 < int(port) < 65536:
            raise ValueError("That port number is out of range.")
        self.base = "http://%s:%s" % (ip, port or 80)
        self.host = host
        self.timeout = timeout

    def _open(self, req, timeout=None):
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as r:
                return r.read()
        except (urllib.error.URLError, OSError) as e:
            raise ValueError("The controller at %s did not answer (%s)." % (self.host, getattr(e, "reason", e))) from None

    def _json(self, path):
        try:
            return json.loads(self._open(self.base + path, timeout=10))  # short: a wrong address should fail soon
        except json.JSONDecodeError:
            raise ValueError("%s does not answer like an FPP controller." % self.host) from None

    def sequences(self):
        """Names (without .fseq) of the sequences on the controller."""
        got = self._json("/api/sequence")
        if not isinstance(got, list):
            raise ValueError("%s does not answer like an FPP controller." % self.host)
        return [str(n) for n in got]

    def sequence_seconds(self, name):
        try:
            m = self._json("/api/sequence/%s/meta" % urllib.parse.quote(name, safe=""))
            return int(m["NumFrames"]) * int(m["StepTime"]) / 1000.0
        except (ValueError, KeyError, TypeError):
            return None                              # older or unusual FPP: just do not warn

    def upload(self, data, name):
        """Put a file in the controller's upload folder (FPP 5.4 onwards)."""
        boundary = "wli" + uuid.uuid4().hex
        head = ('--%s\r\nContent-Disposition: form-data; name="myfile"; filename="%s"\r\n'
                'Content-Type: application/octet-stream\r\n\r\n' % (boundary, name.replace('"', ""))).encode("utf-8")
        body = head + data + ("\r\n--%s--\r\n" % boundary).encode("ascii")
        req = urllib.request.Request(self.base + "/jqupload.php", data=body,
                                     headers={"Content-Type": "multipart/form-data; boundary=" + boundary})
        answer = self._open(req)
        try:
            saved = json.loads(answer)
        except ValueError:
            saved = None
        if not isinstance(saved, list) or name not in saved:
            raise ValueError("The controller did not accept %s: %s" % (name, answer[:120].decode("utf-8", "replace")))

    def move_to_sequences(self, name):
        got = self._json("/api/file/move/" + urllib.parse.quote(name, safe=""))
        if not isinstance(got, dict) or got.get("status") != "OK":
            raise ValueError("The controller could not move %s into its sequences." % name)


def send_show(host, name, laser_files, fseq=None, seconds=0.0):
    """laser_files: [(remote_name, bytes)]. fseq: bytes of a blank sequence, uploaded only if the
    controller has none called <name>. Returns what was done, in words."""
    for wanted in [name + ".fseq"] + [remote for remote, _ in laser_files]:
        if fpp_name(wanted) != wanted:
            raise ValueError("FPP would rename \"%s\" to \"%s\", so the laser file would not match its sequence. "
                             "Use only English letters, numbers, spaces, - and _ in the name." % (wanted, fpp_name(wanted)))
    f = FPP(host)
    have = f.sequences()                             # also proves this is an FPP before writing anything
    done, warnings = [], []
    for remote, data in laser_files:
        f.upload(data, remote)
        done.append("sent " + remote)
    if name in have:
        done.append("kept the controller's own %s.fseq" % name)
        length = f.sequence_seconds(name)
        if length is not None and seconds and length < seconds - 1:
            warnings.append("%s.fseq on the controller lasts %d s but the laser show lasts %d s, "
                            "so the laser will be cut off." % (name, length, seconds))
    elif fseq is not None:
        f.upload(fseq, name + ".fseq")
        f.move_to_sequences(name + ".fseq")
        done.append("sent a blank %s.fseq to play it with" % name)
    else:
        warnings.append("The controller has no %s.fseq, so nothing will start the laser show." % name)
    return {"done": done, "warnings": warnings}


if __name__ == "__main__":
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    class Fake(BaseHTTPRequestHandler):              # the few FPP calls used here
        uploads, sequences, meta = {}, {"Show": b"real lights"}, {"NumFrames": "100", "StepTime": "50"}

        def log_message(self, *a):
            pass

        def reply(self, obj):
            body = json.dumps(obj).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            p = urllib.parse.unquote(self.path)
            if p == "/api/sequence":
                return self.reply(sorted(Fake.sequences))
            if p.endswith("/meta"):
                return self.reply(Fake.meta)
            if p.startswith("/api/file/move/"):
                n = p.rsplit("/", 1)[1]
                Fake.sequences[n[:-5]] = Fake.uploads.pop(n)
                return self.reply({"status": "OK"})

        def do_POST(self):
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            name = raw.split(b'filename="')[1].split(b'"')[0].decode("utf-8")
            data = raw.split(b"\r\n\r\n", 1)[1].rsplit(b"\r\n--", 1)[0]
            Fake.uploads[name] = data
            self.reply([name])

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    host = "127.0.0.1:%d" % srv.server_address[1]
    blob = bytes(range(256)) * 40 + b"\r\n--end"      # binary, with things that look like separators
    r = send_show(host, "New Show", [("New Show.ild", blob), ("New Show_Laser2.ild", b"ILDA2")], fseq=b"PSEQblank")
    assert Fake.uploads == {"New Show.ild": blob, "New Show_Laser2.ild": b"ILDA2"}, list(Fake.uploads)
    assert Fake.sequences["New Show"] == b"PSEQblank" and not r["warnings"], r
    r = send_show(host, "Show", [("Show.ild", b"ILDA")], fseq=b"PSEQblank", seconds=60)
    assert Fake.sequences["Show"] == b"real lights", "an existing sequence was replaced"
    assert "cut off" in r["warnings"][0], r
    for bad in ("", "http://x", "a/b", "x y", "127.0.0.1:99999999", "no-such-host.invalid"):
        try:
            FPP(bad)
        except ValueError:
            continue
        raise AssertionError("accepted " + repr(bad))
    for odd in ("Santa's Show", "Kaali \u0d15", "a..b"):
        try:
            send_show(host, odd, [(odd + ".ild", b"x")])
        except ValueError as e:
            assert "rename" in str(e), e
            continue
        raise AssertionError("accepted a name FPP would change: " + repr(odd))
    assert not any("Santa" in k or "Kaali" in k for k in Fake.uploads), list(Fake.uploads)
    srv.shutdown()
    srv.server_close()
    try:
        send_show(host, "Show", [("Show.ild", b"x")])
        raise AssertionError("no error from a dead controller")
    except ValueError as e:
        assert "did not answer" in str(e), e
    print("fpp.py OK")
