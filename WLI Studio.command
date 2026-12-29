#!/bin/bash
# Double-click launcher for macOS. Starts WLI Studio and opens the browser.
cd "$(dirname "$0")"
PY=""
for P in /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
  [ -x "$P" ] && PY="$P" && break
done
[ -z "$PY" ] && PY="$(command -v python3)"
[ -z "$PY" ] && PY="/usr/bin/python3"
exec "$PY" server.py 8787 --open
