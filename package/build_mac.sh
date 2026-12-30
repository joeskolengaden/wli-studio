#!/bin/bash
# Build "WLI Studio.app" — a double-clickable macOS app that launches the
# local server and opens the browser. Uses the system python3 (no bundled runtime).
# Output: package/dist/WLI Studio.app
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
APP="$HERE/dist/WLI Studio.app"
NAME="WLI Studio"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app"

# bundle the application files
cp "$ROOT/server.py" "$ROOT/profiles.json" "$APP/Contents/Resources/app/"
cp -R "$ROOT/engine" "$ROOT/web" "$APP/Contents/Resources/app/"
# don't ship saved projects/exports or caches
rm -rf "$APP/Contents/Resources/app/engine/__pycache__"
# app icon (DMX + laser + moving head emblem)
[ -f "$HERE/icon.icns" ] && cp "$HERE/icon.icns" "$APP/Contents/Resources/icon.icns"

# launcher executable
cat > "$APP/Contents/MacOS/$NAME" <<'LAUNCH'
#!/bin/bash
# Finder launches with a minimal PATH, so search known python3 locations.
cd "$(dirname "$0")/../Resources/app" || exit 1
PY=""
for P in /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
  [ -x "$P" ] && PY="$P" && break
done
[ -z "$PY" ] && PY="$(command -v python3)"
if [ -z "$PY" ]; then
  osascript -e 'display alert "Python 3 not found" message "Install Python 3 from python.org, then reopen WLI Studio."'
  exit 1
fi
exec "$PY" server.py 8787 --open
LAUNCH
chmod +x "$APP/Contents/MacOS/$NAME"

# Info.plist
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleExecutable</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>com.wli.studio</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundleVersion</key><string>1.3.0</string>
  <key>CFBundleShortVersionString</key><string>1.3.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>10.13</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST

echo "Built: $APP"
echo "Install: drag it to /Applications (or run:  cp -R \"$APP\" ~/Applications/ )"
