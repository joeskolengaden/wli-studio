# WLI Studio

**A desktop app to lay out, sequence and play back shows for DMX par lights, moving heads and lasers** — with live output to your rig (sACN / Art-Net), `.fseq` export for FPP, ILDA graphics-laser output, and a unified timeline that plays DMX and lasers **locked to the same clock**.

Runs entirely on your own computer. The interface opens in your browser but nothing is uploaded anywhere — output goes out over your local network to your lighting hardware.

![WLI Studio — laser timeline playing vector text](docs/wli-studio-laser-walkthrough.gif)

---

## Download & install

Grab the package for your system from the **[latest release](https://github.com/joeskolengaden/wli-studio/releases/latest)**, then follow the steps below.

| System | Download | Needs |
|---|---|---|
| **macOS** | [WLI-Studio-macOS.zip](https://github.com/joeskolengaden/wli-studio/releases/latest/download/WLI-Studio-macOS.zip) | Python 3 (built into most Macs; otherwise [python.org](https://www.python.org/downloads/)) |
| **Windows** | [WLI-Studio-Windows.zip](https://github.com/joeskolengaden/wli-studio/releases/latest/download/WLI-Studio-Windows.zip) | Python 3 from [python.org](https://www.python.org/downloads/) (tick *Add to PATH*) |

> **Why Python?** WLI Studio is a small, fast, pure-Python app with no heavy runtime bundled. macOS already ships Python 3; on Windows it's a one-time 2-minute install. No other dependencies, no account, no internet needed to run.

### macOS

1. Download and unzip **WLI-Studio-macOS.zip** — you get **WLI Studio.app**.
2. Drag it into your **Applications** folder.
3. **First launch:** right-click the app → **Open** → **Open** (this clears macOS Gatekeeper for an unsigned app; you only do it once). After that, open it normally.
4. It starts the engine and opens the app in your browser automatically. To quit, right-click the Dock icon → **Quit**.

### Windows

1. Install **Python 3** from [python.org](https://www.python.org/downloads/) — on the first installer screen, tick **"Add Python to PATH"**.
2. Download and unzip **WLI-Studio-Windows.zip**.
3. Double-click **WLI Studio.bat** inside the folder. A small console window opens, starts the engine and launches the app in your browser.
4. To quit, close that console window.

*(Advanced, optional: on a Windows PC you can build a single no-Python `WLI Studio.exe` — run `pip install pyinstaller` then `package\build_windows.bat`. PyInstaller can't cross-build, so that `.exe` must be made on Windows.)*

---

## What it does

WLI Studio has **four workspaces**, reachable from the top bar:

| Workspace | For |
|---|---|
| **Patch & Layout** | Add fixtures, place them on a stage, assign DMX addresses, make groups |
| **Sequencer** | Keyframe a show on a timeline, with one-click preset effects and group FX |
| **Laser Timeline** | Build a vector (ILDA) laser show across one or more laser projectors |
| **Laser Art** | Turn an SVG / image into laser-ready vector artwork and export `.ild` |

A show can mix **all of it at once** — DMX fixtures on any number of interfaces *and* vector lasers — and play back time-locked (see [Unified show](#unified-show--timecode)).

---

## The interface

### Patch & Layout — build your rig

![Patch & Layout](docs/screenshots/01-patch-layout.png)

- **Add Prop** (left): pick from the fixture library — RGB Par, RGBW Par, 7-ch Par, Moving Heads, **DMX Laser (8ch)**, Generic (16ch). Click to drop it on the stage; drag to position.
- **Import** your own fixtures from xLights `.xmodel` / `.qxf`, an xLights fixture library, or a whole xLights layout.
- **Controllers** (left): add an sACN or Art-Net output with its IP and universe. Fixtures auto-patch to sequential DMX addresses.
- **Selected Prop** (right): change its controller, DMX address, base colour and dimmer.
- **Groups** (right): select several fixtures → **Group from selected**, so you can sequence them together. "All", "All Pars", "All Heads", "All Lasers" groups are made for you automatically.

> **Adding a laser here** adds a **DMX laser** — a laser controlled over 8 DMX channels (pattern / colour / zoom / scan / X-Y / rotation), sequenced right alongside your pars and heads. For graphics/ILDA lasers that *draw* shapes and text, use the Laser Timeline instead — see [Two kinds of laser](#two-kinds-of-laser).

### Sequencer — program the show

![Sequencer](docs/screenshots/02-sequencer.png)

Each fixture or group becomes a **track**. Each track holds **layers** (which blend), and each layer holds **keyframes** — a saved fixture state (colour, dimmer, pan/tilt, motion, laser pattern) that interpolates over time.

**Workflow:** pick a track → set a look → **Key** the playhead → move forward → change the look → Key again. The timeline tweens between keys. `Space` plays/stops.

Preset effects come in **two tiers** (both built automatically from each fixture's capabilities):

**1. Per-fixture quick presets** — applied to the selected fixture:

| Fixture type | Preset looks |
|---|---|
| **Pars / RGB** | Red · Green · Blue · Cyan · Magenta · Yellow · White · Amber · Off |
| **Moving heads** | Positions (Center / Left / Right / Up / Down / Audience) + Static + motion (Circle · Figure 8 · Sweep · Fan Out) + combos (★ Beam Centre, ★ Cyan Sweep, ★ Magenta Circle) |
| **DMX lasers** | Patterns (Tunnel · Fan Lines · Grid · Wave · Spiral · Dots) + colour + ★ Tunnel Spin |

**2. Group FX** — write staggered keyframes across a whole group at once, tailored to the group's capabilities:

| Group capability | Effects |
|---|---|
| any dimmer / RGB | **Chase · Wave · Build** |
| RGB | + **Rainbow** |
| moving heads | + **Fan Out · Symmetry** |
| strobe / flasher | + **Strobe All** |

**3. ✨ Auto-Seq** — generate full per-fixture tracks from a text prompt and the loaded song, picking colours, motion and laser patterns appropriate to each fixture.

Other controls: **BPM** beat grid · **Song** (load audio to scrub against) · **MTC / LTC** timecode chase · **Export .fseq** for FPP · **Import xLights/FPP .fseq** · **↑ xLights** round-trip.

#### ◇ Laser — the full graphics-laser timeline, in the Sequencer

The **◇ Laser** button in the transport bar opens the **complete vector/ILDA laser editor right inside the Sequencer**, below your DMX tracks — the same tool as the standalone Laser Timeline page, so you design DMX fixtures and graphics lasers in one place.

![The graphics laser timeline embedded in the Sequencer](docs/screenshots/05-sequencer-laser.png)

- Add **laser zones** (one per projector / DAC) and **Text / SVG / Image / ILDA** entries, with the live galvo preview, point count and flicker readout.
- Everything you do here is part of the **same show** — it's stored in the sequence file on **Save** and plays from **▶ Play Show** time-locked with the DMX tracks above. The playhead is shared, so scrubbing or playing the DMX timeline moves the laser preview too.
- The standalone **◇ Laser Timeline** and **◇ Laser Art** pages are still there (top-right) for full-screen work; they read and write the same show.

### Laser Timeline — vector laser shows

![Laser Timeline](docs/screenshots/03-laser-timeline.png)

Build a show for **graphics (ILDA) lasers** that draw real vector shapes, text and imported art. *(This same editor is also embedded in the Sequencer — see [◇ Laser](#-laser--the-full-graphics-laser-timeline-in-the-sequencer) — so you can keep it inline with your DMX tracks; the standalone page is for full-screen work.)*

- **Zones / Outputs** — each zone is one laser projector / ILDA output, with its own Ether Dream DAC IP and colour. Add as many as you have lasers.
- **Entries** — add **Text**, **SVG**, **Image** or raw **ILDA** frames; set each entry's zone and its start/end time on the timeline.
- **Text** entries have a vector font, size, tracking, and **2D / 3D** mode with depth, tilt and spin.
- Live preview shows the galvo field with the current **point count** and estimated **flicker rate** — the real metrics that decide whether a frame will look solid on a laser.
- **Export .ild** (ILDA Format 5) or stream live to a DAC. **⇧ Into show / ⇩ From show** bridge the laser timeline into a unified show file.

### Laser Art — drawing → laser

![Laser Art](docs/screenshots/04-laser-art.png)

Turn a single graphic into a clean, laser-safe frame and export `.ild`.

- **Load SVG** (sampled natively) or **Load Image** (raster traced to contours), or use the built-in sample.
- **Transform** — scale, move, rotate, flip, fit, centre.
- **Path & beam** — Simplify, Point spacing (even galvo speed), Max points, Blanking points, Corner dwell, and automatic path-order optimisation to minimise blanking jumps.
- **Colour** — a single colour or keep the source's own stroke colours.
- Preview shows blanking moves, an animated beam, point count and estimated flicker; **Export .ild** or **Stream to DAC**.

---

## Two kinds of laser

WLI Studio supports **both** kinds of laser, in different places — this trips people up, so it's worth being explicit:

| | **DMX laser** | **Graphics / ILDA laser** |
|---|---|---|
| What it is | A laser controlled over DMX channels (pattern, colour, zoom, scan) | A laser that draws XY vector frames (text, shapes, logos) via a galvo DAC |
| Add it in | **Patch & Layout** → "DMX Laser (8ch)" | **Laser Timeline** → add a zone |
| Sequence it in | The main **Sequencer**, like any fixture | The Sequencer's **◇ Laser** panel (or the standalone **Laser Timeline**) |
| Output | sACN / Art-Net / `.fseq` (DMX) | `.ild` file or live to an Ether Dream DAC |

Both play together in a unified show.

---

## Outputs & protocols

| Route | How | Set in the top bar |
|---|---|---|
| **sACN / E1.31** | multicast, or unicast to an IP, to any sACN node **or FPP in Bridge mode** | Out = sACN, IP optional |
| **Art-Net** | broadcast / unicast UDP 6454 to an Art-Net node or laser software | Out = Art-Net, IP |
| **FPP `.fseq`** | **Export .fseq** renders the whole show to a file for FPP to play | Export .fseq |
| **ILDA `.ild`** | vector laser frames for LaserBoy / ofxLaser / Pangolin, or live to a DAC | Laser Timeline / Laser Art |

**Go Live** streams frames at ~30 fps while playing and on edits. **Blackout** zeroes every universe.

### Connect to real fixtures

1. Address each fixture to match its patch in the app (Universe + Address shown per fixture).
2. Point the output at your interface — an sACN/Art-Net node (DMXKing, Enttec ODE) at its IP and matching universe, or an FPP in Bridge mode with a DMX channel output.
3. Hit **Go Live** and play. (Or **Export .fseq** and play it standalone on the FPP.)

---

## Unified show & timecode

**▶ Play Show** plays the whole thing — every DMX universe *and* every laser DAC — from **one wall-clock origin**, so DMX and lasers stay in lock-step. Add multiple laser zones with different DAC IPs and they all stream together.

The show can also be **chased by external timecode**: feed **MTC** (MIDI Timecode) or **LTC** (SMPTE audio) and the show clock follows it, so WLI Studio can run as a slave to a larger timecoded production.

---

## Where your work is saved

Shows, sequences, fixture profiles and exported `.fseq` / `.ild` files live in **`~/Documents/WLI Studio/`** (macOS) or **`Documents\WLI Studio\`** (Windows) — **outside** the app, so updating or reinstalling never touches your work.

## Network note

The interface is served on `127.0.0.1` only (never exposed to the network). Live DMX and laser data go out over your LAN — keep the computer on the same network as your FPP / DMX node / laser DAC, and allow the app through the firewall when first prompted.

---

## Build / run from source

The app is pure Python standard library + vanilla JS — no build step, no dependencies.

```bash
python3 server.py 8787
# then open http://127.0.0.1:8787
```

Re-build the distributable packages:

```bash
bash package/build_mac.sh        # → package/dist/WLI Studio.app (macOS)
package\build_windows.bat        # → package\dist\WLI Studio.exe (run on Windows)
```

Run the test suite (engine self-tests + API smoke tests):

```bash
make test
```

### Project layout

| Path | What |
|---|---|
| `server.py` | Local HTTP server + API (DMX output, exports, show player, save/load) |
| `engine/sacn.py`, `engine/artnet.py` | sACN/E1.31 and Art-Net senders |
| `engine/etherdream.py` | Ether Dream DAC streaming |
| `engine/showplayer.py` | Unified, time-locked DMX + multi-laser playback |
| `engine/timecode.py` | LTC / MTC timecode decode |
| `engine/fseqwriter.py`, `engine/ildawriter.py` | FSEQ v2 and ILDA writers |
| `engine/importers.py`, `engine/xlights.py` | xLights `.xmodel` / `.qxf` / layout import |
| `profiles.json` | Fixture library + preset definitions (edit to add fixtures) |
| `web/` | UI — `index.html` + `app.js` (layout/sequencer), `lasertl.*`, `laser.*` |

## Requirements

- **macOS** 10.13+ with Python 3 (built in), **or Windows** with Python 3 from python.org.
- A network path to your lighting hardware (sACN/Art-Net node, FPP, or an Ether Dream laser DAC) for live output. No hardware is needed to design, preview and export.

---

*WLI Studio is companion software to the "DMX & Laser Playbook". Techniques for ILDA path optimisation were re-implemented independently inspired by open-source laser tooling.*
