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

## Tutorial — build your first show (≈10 minutes)

A complete walkthrough: lay out a rig, program DMX, add a graphics laser, then play it all together. You don't need any hardware to follow along — everything previews on screen; the output steps are only needed when you have a rig to drive.

### Part A · Lay out your rig — *Patch & Layout*

1. **Launch WLI Studio.** It opens on the **Patch & Layout** tab.
2. **Add fixtures.** In **Add Prop** (left), click **RGBW Par**, then **Moving Head**, then **DMX Laser (8ch)**. Each drops onto the stage — **drag** them where you want.
3. **Add an output.** Under **Controllers** (left), choose **sACN** (or **Art-Net**), type your node / FPP **IP** (leave blank for sACN multicast), and set the **universe**. Fixtures auto-patch to sequential DMX addresses (shown under each prop on the right).
4. *(Optional)* **Make a group.** Select a few fixtures on the stage, then **+ Group from selected** (right). Auto-groups — *All*, *All Pars*, *All Heads*, *All Lasers* — are created for you.

### Part B · Program the DMX — *Sequencer*

5. Click the **Sequencer** tab. Set **Len** (show length in seconds) and **BPM** in the transport bar.
6. **Add a track.** Under **Add track** (left), click a group (e.g. *All Pars*) or a single prop (e.g. *RGBW Par 1*). It appears as a row on the timeline.
7. **Key a look.** With the track selected, click a spot on the **time ruler** to move the playhead, click a **Colour** swatch (or a **Position / Motion / Laser** preset), then press **◆ Key**. Move the playhead forward, pick a different look, press **◆ Key** again — the timeline **tweens between keys**. Repeat to build the show.
8. **Or use one-click effects.** With a **group** track, click a **Group FX** button — *Chase, Wave, Build, Rainbow* (heads also get *Fan Out / Symmetry*) — to write keyframes across the whole group at once. Or press **✨ Auto-Seq** to generate tracks from a text prompt + the loaded song.
9. **Preview.** Press **Space** (or **▶ Play**) and watch the **Preview** panel above the timeline: your fixtures light and move as the playhead runs.

### Part C · Add a graphics laser — *◇ Laser*

10. In the transport bar, click **◇ Laser**. The full graphics-laser timeline opens **below your DMX tracks**.
11. A **Laser 1** zone is already there. Open the **Mapping** tab; if you have an **Ether Dream** DAC, enter its **IP** (a zone needs an IP to play on real hardware).
12. Back on the **Clips** tab, pick **+ Add a ready-made look**, or click **+ Text** / **+ Shape**, or import artwork with **+ SVG / + Image / + ILDA**. Add **effects** to make it move.
13. Drag the clip's **ends** to time it, or drag its middle to move it. The preview shows the vector output with a live **point count** and **flicker Hz**.

### Part D · Save, play and output

14. **Save.** Name the show (top **Save show**, or the sequence name on the left) and save — your DMX tracks **and** the laser timeline are stored together in one file.
15. **Go Live (DMX).** Set **Out** (sACN / Art-Net) and **IP** in the top bar, then click **● Go Live** to stream DMX to your rig while you play. **Blackout** zeroes everything.
16. **▶ Play Show.** Plays every DMX universe **and** every laser DAC from one clock — DMX and lasers stay perfectly in sync. (Lasers stream only to zones that have a DAC IP.)
17. **Export.** **Export .fseq** writes the whole show for **FPP** to play standalone; **Export .ild** (in the laser panel) writes ILDA frames for LaserBoy / Pangolin.
18. *(Advanced)* **Chase timecode.** Enable **⧗ MTC** or **⧗ LTC** to slave the whole show to incoming SMPTE / MIDI timecode from a larger production.

That's a full DMX-plus-laser show, programmed, saved and ready to play. The reference below explains every control in each workspace.

---

## The interface

### Patch & Layout — build your rig

![Patch & Layout](docs/screenshots/01-patch-layout.png)

- **Add Prop** (left): pick from the fixture library — RGB Par, RGBW Par, 7-ch Par, Moving Heads, **DMX Laser (8ch)**, Generic (16ch). Click to drop it on the stage; drag to position.
- **Import** your own fixtures from xLights `.xmodel` / `.qxf`, an xLights fixture library, or a whole xLights layout.
- **Controllers** (left): add an sACN or Art-Net output with its IP and universe. Each new fixture takes the first free DMX address (spilling into the next universe when one is full); fixtures already patched are never renumbered, and overlaps are flagged.
- **Selected Prop** (right): change its controller, DMX address, base colour and dimmer.
- **Groups** (right): select several fixtures → **Group from selected**, so you can sequence them together. "All", "All Pars", "All Heads", "All Lasers" groups are made for you automatically.

> **Adding a laser here** adds a **DMX laser** — a laser controlled over 8 DMX channels (pattern / colour / zoom / scan / X-Y / rotation), sequenced right alongside your pars and heads. For graphics/ILDA lasers that *draw* shapes and text, use the Laser Timeline instead — see [Two kinds of laser](#two-kinds-of-laser).

### Sequencer — program the show

![Sequencer](docs/screenshots/02-sequencer.png)

Each fixture or group becomes a **track**. Each track holds **layers** (which blend), and each layer holds **keyframes** — a saved fixture state (colour, dimmer, pan/tilt, motion, laser pattern) that interpolates over time.

**Workflow:** pick a track → set a look → **Key** the playhead → move forward → change the look → Key again. The timeline tweens between keys. `Space` plays/stops.

| Shortcut | Does |
|---|---|
| `Space` | play / stop |
| `K` | key the selected layer at the playhead |
| `P` | show / hide the sequence preview |
| `⌘Z` / `Ctrl+Z` · `⇧⌘Z` / `Ctrl+Y` | undo · redo |
| `⌘S` / `Ctrl+S` | save the sequence (or the show, on Patch & Layout) |

**Preview panel:** the strip above the timeline shows the sequence at the playhead, without any hardware: fixtures where you placed them in *Patch & Layout*, and one square for each graphics-laser zone in use. Drag its lower edge to resize it, or press **⧉ Float** for a small window you can move and resize (handy while the ◇ Laser panel is open). **▣ Preview** (or `P`) hides and shows it. It shows what has been keyed, so a new colour appears once you press **◆ Key**.

**Layer blend modes:** *top* and *add* set the whole look of the fixture; *colour*, *move* and *fx* (dimmer + strobe) change only that one thing over the layers below — so a Chase can run on top of a colour.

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

Strobe uses the fixture's strobe channel; fixtures without one are flashed by the dimmer.

**3. ✨ Auto-Seq** — generate full per-fixture tracks from a text prompt and the loaded song, picking colours, motion and laser patterns appropriate to each fixture.

Other controls: **BPM** beat grid · **Song** (load audio to scrub against) · **MTC / LTC** timecode chase · **Export .fseq** for FPP · **Import xLights/FPP .fseq** · **↑ xLights** round-trip.

#### ◇ Laser — the full graphics-laser timeline, in the Sequencer

The **◇ Laser** button in the transport bar opens the **complete vector/ILDA laser editor right inside the Sequencer**, below your DMX tracks — the same tool as the standalone Laser Timeline page, so you design DMX fixtures and graphics lasers in one place.

![The graphics laser timeline embedded in the Sequencer](docs/screenshots/05-sequencer-laser.png)

- Clips, effects and projector mapping work exactly as on the [Laser Timeline](#laser-timeline--vector-laser-shows) page.
- Everything you do here is part of the **same show** — it's stored in the sequence file on **Save** and plays from **▶ Play Show** time-locked with the DMX tracks above. The playhead is shared, so scrubbing or playing the DMX timeline moves the laser preview too.
- The standalone **◇ Laser Timeline** and **◇ Laser Art** pages are still there (top-right) for full-screen work; they read and write the same show.

### Laser Timeline — vector laser shows

![Laser Timeline](docs/screenshots/03-laser-timeline.png)

Build a show for **graphics (ILDA) lasers** that draw real vector shapes, text and imported art. *(This same editor is also embedded in the Sequencer — see [◇ Laser](#-laser--the-full-graphics-laser-timeline-in-the-sequencer) — so you can keep it inline with your DMX tracks; the standalone page is for full-screen work.)*

The panel has two tabs: **Clips** (what is drawn and how it moves) and **Mapping** (how each projector sends it).

#### Clips

- **Content:** text in six vector fonts, 17 generated shapes (lines, polygons, stars, spirals, waves, tunnels, beam fans and grids), SVG (keeps its colours), traced images, and ILDA frames.
- **Ready-made looks:** 12 starting points such as *Beam fan sweep*, *Cone / tunnel*, *Liquid sky* and *Kaleidoscope*. Each is an ordinary clip you can change.
- **Effects stack:** as many as you like per clip, applied from top to bottom.

  | Group | Effects |
  |---|---|
  | Motion | rotate, flip, tumble, pulse, squash, sway, bounce, orbit, figure-8, scroll, shake |
  | Distort | wave, wiggle, glitch, twist, explode |
  | Copies | mirror, kaleidoscope, clone grid, echo trail |
  | Draw | typewriter, trace, grow, dashes, dots |
  | Colour | rainbow, hue shift, gradient, colour cycle, strobe, flash on beat, breathe, sparkle |

- **Oscillators:** swing position, scale, rotation, brightness, hue or any effect setting with a sine, triangle, saw, square, stepped or random wave.
- **Beat sync:** set the **BPM**, then tick *Sync to BPM* on an effect or oscillator so its speed counts per beat.
- **Keyframes:** move the playhead, set position / scale / rotation / brightness / colour, press **◆ Key here**. Each key can ease in, out, both or hold.
- **Fades**, **2D / 3D** extrusion with depth, tilt and spin.
- **Several lasers:** tick the zones a clip plays on, then play them together, delayed one after another, chasing or bouncing, with optional mirroring.
- **Timeline:** drag a clip to move it, drag its ends to resize it (hold **Shift** to snap to the beat), drag keyframe marks, drag the ruler to scrub.
- **Keys:** Space plays, Ctrl/⌘+Z undoes, Ctrl/⌘+D duplicates, Delete removes.

#### Mapping (per projector)

Mapping corrects what one projector sends. It never changes your clips.

![The Mapping tab: a warped test grid with a blocking area](docs/screenshots/06-laser-mapping.png)

- **Test patterns:** outline and cross, grid, registration, and colour calibration lines. **▶ Project on this laser** sends the pattern to the DAC and follows your changes, so you can align it on the wall.
- **Size and position:** width, height, move, rotate, flip, swap X/Y.
- **Geometry:** keystone, bow (pincushion / barrel) and shear.
- **Warp:** drag 4 corners (with optional true perspective) or a 3×3, 5×5 or 9×9 mesh. Arrow keys nudge the selected point.
- **Blocking areas:** boxes, ovals or four-corner shapes where the output is blanked or dimmed, or inverted to allow light only inside.
- **Colour:** brightness, a five-step curve for each of red, green and blue, and a colour-delay offset.
- **Scanner:** points per second, point limit, point spacing, blanking and dwell.
- **Mute / solo** each laser, and copy one projector's mapping to another.

> **Blocking areas are a software aid, not a safety system.** Never rely on them to protect people. Use physical masking and the projector's own safety hardware, and follow your local laser regulations.

Mapping is saved with the **show** file, so it applies to every sequence you play on that rig (each sequence also keeps a copy). The show's settings take precedence over mapping stored in a sequence by the standalone page.

**Export .ild** writes ILDA Format 5 (tick **mapped** to include the projector correction), and **▶ DAC** streams live. **⇧ Into show / ⇩ From show** move the laser timeline into and out of a sequence file.

#### Play it from FPP

With the [LaserDAC](https://github.com/joeskolengaden/LaserDAC) plugin, a Falcon Player controller can run the laser show by itself. Press **⇪ FPP…**, enter the sequence name and the controller's address, then **Export and send**. Each laser becomes an `.ild` file, and a laser-only show also gets a blank `.fseq` to start it. A sequence already on the controller is never replaced. Use letters, numbers, spaces, `-` and `_` in the name, because FPP removes other characters.

**Find**, next to the DAC address, lists the Ether Dreams on your network.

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

## Bluetooth laser (LightElf)

Small "灯控精灵 / LightElf" projectors (advertised as `TD5322A_…` or `ELF_…`) can be driven straight from
WLI Studio over Bluetooth, with no DAC or ILDA cable. Open **◇ Bluetooth Laser** in **Google Chrome or
Microsoft Edge** (Safari and Firefox have no Web Bluetooth), close the phone app, and press **Connect**.

| Tab | What it does |
|---|---|
| Built-in pictures | Random, Line, Animation, Christmas and Outdoor modes: tick pictures 1–64, colour, speed, sound reaction |
| Draw | Freehand, shapes and words in 7 colours; turn a **picture or logo** into a drawing; save and open drawing files; **flip** and **mirror**; plus the projector's own zoom, rotate, 3D tilt and turn, move, wave and draw-on effects |
| Text | Up to 4 scrolling lines, each with its own time |
| Timeline | Drawings and built-in pictures one after another, with music from your computer; up to 20 built-in pictures can be saved into the projector |
| My laser shows | Sends a moment of a saved laser timeline, or follows it while it plays |
| Settings | Picture size, orientation, white balance, DMX address, DMX mode |

The **▶ BT** button in the Laser Timeline shows what is at the playhead on the projector.

**Picture or logo to drawing.** In **Draw**, choose an image (PNG, JPG, GIF, WebP or SVG). It is traced as
outlines or centre lines, in the picture's colours or one colour, within the point budget you set. Flat,
simple artwork on a plain background traces well; photographs do not. **Drawing files** keep your drawings
in `WLI Studio/drawings`.

**Timeline with music.** **✦ New Year example** loads a countdown and greeting to Auld Lang Syne (the tune is
made by the app, so there is no file to download). **Open music…** uses your own file. The computer plays the
music and sends each block just before its beat, so it has to stay connected. The projector has no way to
receive the music.

**What the projector keeps** (measured on a `TD5322A`):

| Stored | How | Plays without the computer |
|---|---|---|
| One drawing | Draw → **Send to projector**. It stays through laser off, disconnecting and unplugging; any later drawing replaces it | Yes |
| Up to 20 built-in pictures with times and effects | Timeline → **Save into the projector** | Yes |
| Up to 4 lines of scrolling text | Text → **Send**, or **Store New Year words in the projector** | Yes |

It cannot store a sequence of your own drawings. Showing one built-in picture from the computer overwrites
the stored program, so the page sends your program back when you press **Laser off** or **Disconnect**.

Limits:

- **Older firmware only** (model below 3, version below 48). Newer units are refused.
- The older firmware takes **whole pictures, up to 660 points**, so a show updates about once every one to
  five seconds. It cannot follow fast animation; use the projector's effects for motion, or an Ether Dream.
- Drawings keep their own colours: the projector's colour and colour-flow effects do nothing to them.
- Bluetooth carries no DMX channel values, only the switch to DMX mode and the address.
- The app's password, firmware update and factory reset are deliberately not included.
- The unit tested shows nothing of its own for the app's "Christmas" scene pictures, so the Timeline does not
  offer that group.
- Checked on a real `TD5322A` (model 1, version 2), watching the wall with a camera: connect, drawings,
  traced logos, words, colours, white balance, size, orientation, rotation, 3D, flip and mirror, scrolling
  text (one and four lines), built-in pictures, a saved program, the New Year show from the Timeline, following
  a laser show, and what stays after disconnecting. The link used a test relay, so Chrome's own device chooser
  has not been exercised.
- Checked only with a pretend projector in the page: **Send after every change**, **▶ BT**, the
  **Store New Year words** button and putting a saved program back after a preview.
- Not tried: the DMX address and DMX mode, the "Faster" speed, sound reaction and a full 20-picture program.
  Draw-on and point time made no difference the camera could see.

**Turning everything over.** The Flip and Mirror buttons change the picture you are drawing. Scrolling text
and built-in pictures are made inside the projector, so turn those with **Settings → Orientation**, which
applies to everything: Normal, Mirrored left/right, Flipped up/down, Turned 180°, and the quarter turns.

**Angles.** Rotation, 3D tilt and 3D turn all use 128 steps to a full circle: 32 is 90°, 64 is 180°.

**Safety:** "Laser off" is a Bluetooth message, not an emergency stop. Keep the power plug within reach and
the beam away from people, mirrors and windows.

Protocol groundwork: [aderusha/lightelf_laser](https://github.com/aderusha/lightelf_laser) and
[amirldn/lightelf-td5322a-ble-laser-projector](https://github.com/amirldn/lightelf-td5322a-ble-laser-projector).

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

The interface is served on `127.0.0.1` only (never exposed to the network), and requests coming from other websites are refused. Live DMX and laser data go out over your LAN — keep the computer on the same network as your FPP / DMX node / laser DAC, and allow the app through the firewall when first prompted.

---

## Troubleshooting

**The app won't open / "Python 3 not found."**
WLI Studio needs Python 3. On **macOS** it's usually built in; if you see the alert, install it from [python.org](https://www.python.org/downloads/) and reopen. On **Windows**, install Python 3 and make sure you ticked **"Add Python to PATH"** during setup (re-run the installer and choose *Modify* if you missed it), then double-click **WLI Studio.bat** again.

**macOS says the app "can't be opened" / is from an unidentified developer.**
It's unsigned. **Right-click the app → Open → Open** (once). If macOS calls it "damaged", clear the quarantine flag in Terminal: `xattr -dr com.apple.quarantine "/Applications/WLI Studio.app"`, then open it.

**The browser didn't open, or the page won't load.**
The engine serves the UI locally — open **http://127.0.0.1:8787** yourself. If something else is using that port, the app picks the next free one; check the console window (Windows) or the Dock app's log for the actual address. Make sure the engine is still running (the Mac Dock icon / the Windows console window must stay open).

**Nothing lights up on my rig when I press Go Live / Play Show.**
Work down this list:
- The computer and your DMX node / FPP are on the **same network**.
- **Out** is set correctly (sACN or Art-Net) and, for unicast, the **IP** points at your node; for **sACN** you can leave IP blank to use multicast.
- Each fixture's **universe and address** in Patch & Layout match how the fixture is actually addressed.
- **● Go Live** is on (and you pressed **▶ Play**), or you pressed **▶ Play Show**.
- Your **firewall** allows WLI Studio to send on the network (macOS/Windows prompt on first output — click *Allow*).
- For **FPP**: put it in **Bridge mode** with a DMX channel output, and send sACN to the FPP's IP — or just **Export .fseq** and play it on the FPP standalone.

**The graphics laser doesn't play on Play Show.**
A laser **zone only streams if it has an Ether Dream DAC IP** — click the zone in the ◇ Laser panel and enter the DAC's IP, and make sure the DAC is reachable on the network. Without an IP the laser still previews on screen but sends nothing. To play on other laser software instead, **Export .ild** and open it there.

**Import xLights/FPP .fseq says the file is zstd-compressed.**
xLights compresses `.fseq` files by default. WLI Studio can open them when it runs on **Python 3.14 or newer**, or when the `zstd` command or the `zstandard` package is installed. Otherwise, set xLights **Preferences → Sequences → FSEQ version** to **V2 Uncompressed** and render again.

**"+ Image" (laser art tracing) does nothing.**
Image tracing uses the d3 library loaded from the internet; if you're **offline** it's unavailable. **Text, SVG and ILDA import still work fully offline** — use those, or connect to the internet once to trace a raster image.

**Loading a sequence warns about "unmatched targets."**
A sequence's tracks point at props/groups **by name**. Create props or groups in Patch & Layout with the names listed in the warning (or load the matching show), then the tracks will drive them.

**Did I lose my work after reinstalling?**
No — shows, sequences and exports live in **`~/Documents/WLI Studio/`** (macOS) or **`Documents\WLI Studio\`** (Windows), outside the app. Reinstalling or updating never touches that folder. If a show seems missing, check there and re-open it.

**How do I stop the app?**
macOS: right-click the Dock icon → **Quit**. Windows: **close the console window**. That stops the engine and all output.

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
| `engine/etherdream.py` | Ether Dream DAC streaming and discovery |
| `engine/fpp.py` | Sending a laser show to an FPP controller |
| `engine/showplayer.py` | Unified, time-locked DMX + multi-laser playback |
| `engine/timecode.py` | LTC / MTC timecode decode |
| `engine/fseqwriter.py`, `engine/ildawriter.py` | FSEQ v2 and ILDA writers |
| `engine/importers.py`, `engine/xlights.py` | xLights `.xmodel` / `.qxf` / layout import |
| `profiles.json` | Fixture library + preset definitions (edit to add fixtures) |
| `web/` | UI — `index.html` + `app.js` (layout/sequencer), `lasertl.*`, `laser.*` |
| `web/laserfx.js`, `web/lasermap.js`, `web/laserengine.js` | Laser effects and shapes, projector mapping, and point generation |
| `web/lightelf*.js`, `lightelf.html` | Bluetooth projector: protocol, page, picture tracing and the New Year example |
| `tests/`, `run_tests.py` | `python3 run_tests.py` runs everything (the laser engine tests also need Node.js) |

## Requirements

- **macOS** 10.13+ with Python 3 (built in), **or Windows** with Python 3 from python.org.
- A network path to your lighting hardware (sACN/Art-Net node, FPP, or an Ether Dream laser DAC) for live output. No hardware is needed to design, preview and export.

---

*WLI Studio is companion software to the "DMX & Laser Playbook". Techniques for ILDA path optimisation were re-implemented independently inspired by open-source laser tooling.*
