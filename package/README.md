# Installing WLI Studio

Two ways per platform: a **simple launcher** (needs Python 3, which Macs have and Windows gets from python.org) and a **standalone app/exe** (no Python needed to run).

## macOS

**Simple:** double-click **`WLI Studio.command`** in the app folder. It starts the server and opens your browser.

**App (recommended):** build a real `.app` you can keep in Applications:
```bash
bash "package/build_mac.sh"
cp -R "package/dist/WLI Studio.app" ~/Applications/
```
Then launch it from Launchpad / Applications. Quit it from the Dock (right-click → Quit) to stop the server.
Uses the system `python3`. First launch: if Gatekeeper blocks it, right-click → Open once.

## Windows

**Simple:** copy the whole app folder to the PC, install Python 3 from python.org (tick *Add to PATH*), then double-click **`WLI Studio.bat`**. Close the console window to stop.

**Standalone .exe (no Python needed):** on a Windows PC with Python 3:
```bat
pip install pyinstaller
package\build_windows.bat
```
Produces `package\dist\WLI Studio.exe` — a single file you can copy anywhere and double-click.
(PyInstaller can't cross-build, so the Windows .exe must be built on Windows; the Mac `.app` must be built on a Mac.)

## Where your work is saved

Projects and exported `.fseq` / `.ild` files go to **`~/Documents/WLI Studio/projects/`** (macOS) or **`Documents\WLI Studio\projects\`** (Windows) — outside the app, so updates never wipe them.

## Network note

The app serves the UI on `127.0.0.1` only. Live DMX goes out over your LAN as sACN/Art-Net; make sure the Mac/PC is on the same network as your FPP / DMX node, and allow the app through the firewall when first prompted.
