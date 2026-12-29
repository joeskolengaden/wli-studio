# WLI Studio

A local, preset-driven tool to lay out and sequence **DMX par lights, moving heads and lasers**, with live output to your rig and `.fseq` export for FPP. Companion to the "DMX & Laser Playbook".

## Run

```bash
python3 "xlights_designer/laserdmx-studio/server.py" 8787
# then open http://127.0.0.1:8787
```

No dependencies — pure Python standard library + vanilla JS. Binds to localhost only.

## What it does

- **Layout** — add fixtures from the library (RGB/RGBW par, 7ch par, RGBW wash head, spot head, DMX laser, generic 16ch), drag them on the stage, auto-patched to sequential DMX addresses.
- **Presets** — colour swatches (your pure RGB/CMY palette), moving-head positions + motion patterns (Circle / Figure-8 / Sweep / Fan), laser pattern looks (Tunnel / Fan / Grid / Wave / Spiral / Dots).
- **Sequencer** — keyframe timeline with a BPM beat grid. Set a look, hit **Key playhead** (or double-click a row), move on, change the look, key again — it interpolates between keys. Space = play/stop.
- **Live preview** — the stage renders real output: par glows, head beams aim by pan/tilt, lasers draw their pattern/colour/zoom.
- **Output** — see below.

## Laser Art (graphics lasers)

Open **◇ Laser Art** (top bar) to turn a drawing into laser-ready vector artwork and export an **`.ild` (ILDA)** file that LaserBoy, ofxLaser or Pangolin can play on an ILDA laser via a DAC (Helios / Ether Dream).

- **Import** — Load SVG (clean vectors, sampled natively) or Load Image (raster traced to outline contours via d3-contours), or the built-in Sample star.
- **Trace (image)** — Threshold, Detail, Blur, Invert.
- **Transform** — Scale, X/Y, Rotate, Flip H/V, Fit, Center.
- **Path & beam** — Simplify (RDP), Point spacing (even galvo speed), Max points (auto-coarsens), Blanking points (laser off between shapes), Corner dwell (galvo settle), Optimize path order.
- **Colour** — single colour or keep the SVG's own stroke colours.
- **Preview** — black galvo field with blanking moves shown, animated beam, point count and estimated flicker rate (@30k pps).
- **Export .ild** — writes `projects/<name>.ild` (ILDA Format 5, 2D true colour).

To run it on the laser: export the `.ild`, open it in your laser software with the DAC connected. (Live ILDA streaming to a Helios/Ether Dream DAC is a later module; sync to a DMX show via an Art-Net cue universe.)

## Output routes (every protocol)

| Route | How | Set in the top bar |
|---|---|---|
| **sACN / E1.31** | multicast (or unicast to an IP) to any sACN node **or an FPP in Bridge mode** | Proto = sACN, Univ = universe, Target IP optional |
| **Art-Net** | broadcast or unicast UDP 6454 to an Art-Net node / laser software | Proto = Art-Net, Target IP |
| **FPP `.fseq`** | **Export .fseq** renders the whole sequence to a file in `projects/`; play it on the FPP with a DMX channel output | Export .fseq button |

Live frames stream at ~30 fps while playing (and on edits) when **Go Live** is on. **Blackout** zeroes every universe.

## Connect to real fixtures

1. Address each fixture to match its patch in the app (Universe + Address shown per fixture).
2. Point the output at your DMX interface:
   - **sACN/Art-Net node** (DMXKing eDMX, Enttec ODE) → its IP, matching universe.
   - **FPP + USB-DMX dongle** → FPP in Bridge mode with a DMX channel output; send sACN to the FPP's IP. Or export `.fseq` and play it standalone.
3. Hit **Go Live** and play.

## Files

- `server.py` — static server + `/api/dmx`, `/api/export/fseq`, project save/load.
- `engine/sacn.py` — E1.31 packet builder/sender (self-tests with `python3 -I engine/sacn.py`).
- `engine/artnet.py` — ArtDMX sender.
- `engine/fseqwriter.py` — FSEQ v2 (uncompressed) writer.
- `profiles.json` — fixture library + presets (edit to add fixtures).
- `web/` — UI (`index.html`, `app.js`).
- `projects/` — saved projects (`.json`) and exports (`.fseq`).

## Roadmap (not in v1)

- **USB-DMX serial output** (drive an Enttec/FTDI dongle straight from the Mac via a `pyserial` module).
- **ILDA graphics lasers** — a Helios/Ether Dream DAC module + a vector/text editor, triggered by an Art-Net cue universe from the same timeline.
- Multi-universe `.fseq` export; fixture-profile import from xLights `.xmodel`.
