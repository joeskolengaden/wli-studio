"use strict";
/* Bluetooth control of LightElf (灯控精灵) laser projectors, older firmware
 * (device_type below 3 and version below 48, advertised as TD5322A_* or ELF_*).
 *
 * The message layouts are those used by the LightElf Android app 2.0.4. Earlier
 * public work on the same protocol: github.com/aderusha/lightelf_laser and
 * github.com/amirldn/lightelf-td5322a-ble-laser-projector (both MIT).
 *
 * The first part is pure (bytes in, bytes out) and runs under Node for tests.
 * Link, at the end, is the Web Bluetooth transport. */

(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const byte = (v) => (Math.round(v) & 255).toString(16).padStart(2, "0").toUpperCase();
  const word = (v) => { let r = Math.round(v); if (r < 0) r = 0x8000 | -r; return (r & 0xffff).toString(16).padStart(4, "0").toUpperCase(); };
  const toBytes = (hex) => (hex.match(/../g) || []).map((x) => parseInt(x, 16));
  const fromBytes = (bytes) => Array.from(bytes, byte).join("");
  const percent = (byteValue) => Math.round(byteValue / 255 * 100);

  const MODES = { DMX: 0, RANDOM: 1, LINE: 2, ANIMATION: 3, TEXT: 4, CHRISTMAS: 5, OUTDOOR: 6, PROGRAM: 7, DRAW: 8 };
  const COLOURS = ["Off", "Red", "Green", "Blue", "Yellow", "Cyan", "Purple", "White"];
  const COLOUR_CSS = ["#000000", "#ff3030", "#30ff60", "#3060ff", "#ffe030", "#30f0ff", "#d040ff", "#ffffff"];
  const LIMITS = { drawPoints: 660, textPoints: 2048, textChars: 100, textGroups: 4, scenes: 20 };

  // ---------- connect ----------
  const queryMessage = (rnd) => "E0E1E2E3" + fromBytes(rnd) + "E4E5E6E7";
  function replyToken(rnd) {                    // what a genuine projector answers to these four bytes
    const [a, b, c, d] = rnd;
    return byte((((a + 55) >> 1) - 10) & 255) + byte((7 + ((b - 68) << 1)) & 255)
      + byte((15 + ((c + 97) >> 1)) & 255) + byte((87 + ((d - 127) >> 1)) & 255);
  }
  const between = (s, open, close, greedy) => { const m = s.match(new RegExp(open + "([0-9A-F]+" + (greedy ? "" : "?") + ")" + close)); return m ? m[1] : null; };

  function parseReply(hex, rnd) {
    const s = String(hex).toUpperCase();
    if (!s.startsWith("E0E1E2E3") || !s.endsWith("E4E5E6E7")) return null;
    const token = s.slice(-24, -16), at = (from, to) => parseInt(s.slice(from, to), 16);
    const info = { deviceOn: at(-16, -14) !== 0, deviceType: at(-14, -12), version: at(-12, -10), userNo: at(-10, -8),
      tokenOk: !rnd || token === replyToken(rnd) || token === "8AC5624F" };
    info.older = info.deviceType < 3 && info.version < 48;
    const mode = between(s, "C0C1C2C3", "C4C5C6C7");
    info.mode = mode && mode.length === 192 ? mode : null;
    const settings = between(s, "00010203", "04050607");
    info.settings = settings && settings.length === 32 ? settings : null;
    info.scenes = between(s, "D0D1D2D3", "D4D5D6D7", true);
    info.draw = between(s, "F0F1F2F3", "F4F5F6F7");
    return info;
  }

  const powerMessage = (on) => "B0B1B2B3" + (on ? "FF" : "00") + "B4B5B6B7";

  // ---------- picture / text modes (96 bytes) ----------
  // The projector's own reply is kept and only the changed fields are rewritten.
  const GROUP_MODES = [2, 3, 5, 6];              // Line, Animation, Christmas, Outdoor: 64 pictures each
  const DEFAULT_MODE = (() => {
    const b = new Array(96).fill(0);
    b[0] = 1; b[2] = 9; b[3] = b[4] = 128; b[5] = 128; b[7] = 128; b[9] = 51;
    b[10] = b[11] = b[12] = b[13] = 255; b[14] = 50;
    GROUP_MODES.forEach((m, i) => { for (let k = 0; k < 8; k++) b[16 + i * 9 + 1 + k] = 255; });
    return fromBytes(b);
  })();

  function modeState(body) {
    const b = toBytes(body || DEFAULT_MODE), groups = {};
    GROUP_MODES.forEach((m, i) => {
      const at = 16 + i * 9, selected = [];
      for (let n = 0; n < 4; n++) {              // words are sent highest first
        const w = (b[at + 7 - 2 * n] << 8) | b[at + 8 - 2 * n];
        for (let e = 0; e < 16; e++) selected.push(!!((w >> e) & 1));
      }
      groups[m] = { selectedOnly: b[at] !== 0, selected };
    });
    return { mode: b[0], color: b[2], textSize: percent(b[3]), speed: percent(b[5]), textDist: percent(b[7]),
      sound: b[8] !== 0, sensitivity: percent(b[9]), groups };
  }

  function patchMode(body, ch) {
    const b = toBytes(body || DEFAULT_MODE);
    const pc = (v) => clamp(Math.round(v / 100 * 255), 0, 255);
    if (ch.mode != null) b[0] = ch.mode;
    b[1] = 0; b[6] = 0;                          // the app always sends zero here
    if (ch.color != null) b[2] = ch.color;
    if (ch.textSize != null) b[3] = b[4] = pc(ch.textSize);
    if (ch.speed != null) b[5] = pc(ch.speed);
    if (ch.textDist != null) b[7] = pc(ch.textDist);
    if (ch.sound != null) b[8] = ch.sound ? 255 : 0;
    if (ch.sensitivity != null) b[9] = pc(ch.sensitivity);
    if (ch.groupColors) {                        // one colour per text line; the app zeroes byte 15 with them
      for (let i = 0; i < 4; i++) b[10 + i] = ch.groupColors[i] != null ? ch.groupColors[i] : 255;
      b[15] = 0;
    }
    if (ch.pointTime != null) b[14] = clamp(ch.pointTime, 0, 100);
    GROUP_MODES.forEach((m, i) => {
      const g = ch.groups && ch.groups[m]; if (!g) return;
      const at = 16 + i * 9;
      // bit 7: play only the ticked pictures; low bits: the picture to jump to (1-64)
      b[at] = g.selectedOnly ? 0x80 | (g.show || 0) : 0;
      for (let n = 0; n < 4; n++) {
        let w = 0; for (let e = 0; e < 16; e++) if (g.selected[n * 16 + e]) w |= 1 << e;
        b[at + 7 - 2 * n] = w >> 8; b[at + 8 - 2 * n] = w & 255;
      }
    });
    return fromBytes(b);
  }
  const modeMessage = (body) => "C0C1C2C3" + body + "C4C5C6C7";

  // ---------- device settings (16 bytes) ----------
  // 4 and 6 are the two settings the app does not name
  // measured on a TD5322A with an asymmetric test letter: 4 shows a picture as drawn
  const ORIENTATIONS = [[4, "Normal"], [5, "Mirrored left/right"], [7, "Flipped up/down"], [6, "Turned 180°"], [3, "Turned 90° right"], [1, "Turned 90° left"], [0, "Turned 90° left, mirrored"], [2, "Turned 90° right, mirrored"]];
  const DEFAULT_SETTINGS = "00010032006464640300000000000000";
  function settingsState(body) {
    const b = toBytes(body || DEFAULT_SETTINGS);
    return { address: (b[0] << 8) | b[1], size: b[3], orientation: b[4], r: b[5], g: b[6], b: b[7], whiteBalance: b[9] !== 0 };
  }
  function patchSettings(body, ch) {
    const b = toBytes(body || DEFAULT_SETTINGS);
    if (ch.address != null) { const a = clamp(Math.round(ch.address), 1, 512); b[0] = a >> 8; b[1] = a & 255; }
    if (ch.size != null) b[3] = clamp(Math.round(ch.size), 10, 100);
    if (ch.orientation != null) b[4] = ch.orientation;
    if (ch.whiteBalance != null) b[9] = ch.whiteBalance ? 255 : 0;
    ["r", "g", "b"].forEach((k, i) => { if (ch[k] != null) b[5 + i] = clamp(Math.round(ch[k]), 0, 100); });
    if (b[9] === 0) b[5] = b[6] = b[7] = 255;    // with white balance off the app sends FF
    return fromBytes(b);
  }
  const settingsMessage = (body) => "00010203" + body + "04050607";

  // ---------- the projector's own effects, shared by drawings and program scenes ----------
  // Each is one byte: a list of [how many values, what they do], starting at 0.
  const R = (list) => { let at = 0; return list.map(([count, label]) => { const r = { from: at, count, label }; at += count; return r; }); };
  const COLOUR_FX = [[10, "White"], [10, "Red"], [10, "Blue"], [10, "Pink"], [10, "Cyan"], [10, "Yellow"], [10, "Green"], [10, "Changing colour"],
    [13, "Rainbow"], [18, "2 colour bands"], [21, "3 colour bands"], [18, "4 colour bands"], [33, "8 colour bands"], [36, "16 colour bands"], [35, "32 colour bands"], [2, "Colour draw-on"]];
  const WAVE = [[2, "None"], [31, "Size 1"], [32, "Size 2"], [32, "Size 3"], [32, "Size 4"], [32, "Size 5"], [32, "Size 6"], [32, "Size 7"], [31, "Size 8"]];
  const COMMON = [
    { key: "flow", at: 3, name: "Colour flow", ranges: R([[10, "Off"], [118, "Forward"], [128, "Backward"]]) },
    { key: "size", at: 4, name: "Size", ranges: R([[256, "Size"]]) },
    { key: "zoom", at: 5, name: "Zoom" },
    { key: "rotation", at: 6, name: "Rotation", ranges: R([[128, "Fixed angle (32 = 90° left)"], [64, "Spin"], [64, "Spin the other way"]]) },
    { key: "hflip", at: 7, name: "3D tilt, top over bottom", ranges: R([[128, "Angle (32 = edge-on)"], [128, "Moving"]]) },
    { key: "vflip", at: 8, name: "3D turn, left to right", ranges: R([[128, "Angle (32 = edge-on)"], [128, "Moving"]]) },
    { key: "hmove", at: 9, name: "Horizontal move", ranges: R([[128, "Position"], [128, "Moving"]]) },
    { key: "vmove", at: 10, name: "Vertical move", ranges: R([[128, "Position"], [128, "Moving"]]) },
    { key: "wave", at: 11, name: "Wave", ranges: R(WAVE) },
    { key: "gradual", at: 12, name: "Draw-on" },
  ];
  const fxList = (colourRanges, zoom, gradual) => [{ key: "color", at: 2, name: "Colour", ranges: colourRanges }]
    .concat(COMMON.map((f) => (f.key === "zoom" ? { ...f, ranges: R(zoom) } : f.key === "gradual" ? { ...f, ranges: R(gradual) } : f)));
  // drawings keep their own colours at 0, so the first colour band there means "as drawn"
  const DRAW_FX = fxList(R([[10, "As drawn"]].concat(COLOUR_FX.slice(1))),
    [[16, "Fixed"], [40, "Grow"], [40, "Shrink"], [40, "Grow and shrink"], [120, "Unused"]],
    [[128, "Manual"], [128, "Automatic"]]);
  const SCENE_FX = fxList(R(COLOUR_FX),
    [[16, "Fixed"], [40, "Grow"], [40, "Shrink"], [40, "Grow and shrink"], [40, "Irregular 1"], [40, "Irregular 2"], [40, "Irregular 3"]],
    [[2, "None"], [62, "Manual 1"], [64, "Manual 2"], [26, "Automatic 1"], [26, "Automatic 2"], [26, "Automatic 3"], [50, "Automatic 4"]]);

  // ---------- program: a list of scenes using pictures stored in the projector ----------
  // count = how many pictures the group holds
  const SCENE_GROUPS = [["Lines", 52], ["Arcs", 52], ["Bright dots", 26], ["Dot patterns", 26], ["Christmas", 78], ["Animation A", 51], ["Animation B", 14]];
  function sceneBytes(sc) {
    const b = new Array(15).fill(0);
    b[0] = clamp(sc.picture | 0, 0, 255);
    b[1] = clamp(sc.group | 0, 0, 9) * 25;
    SCENE_FX.forEach((f) => { b[f.at] = clamp((sc.fx && sc.fx[f.key]) | 0, 0, 255); });
    b[13] = clamp(Math.round((sc.seconds || 1) * 10), 1, 255);
    return fromBytes(b);
  }
  function parseScenes(body) {                   // what the projector reports it has stored
    const b = toBytes(body || ""), out = [], count = b.length ? b[0] & 127 : 0;
    for (let t = 0; t < count; t++) {
      const s = b.slice(2 + t * 16, 2 + t * 16 + 15); if (s.length < 14) break;
      const fx = {}; SCENE_FX.forEach((f) => { fx[f.key] = s[f.at]; });
      out.push({ picture: s[0], group: Math.min(9, Math.floor(s[1] / 25)), fx, seconds: s[13] / 10 });
    }
    return out;
  }
  const scenePreviewMessage = (scene, index) => "D0D1D2D301" + byte(index) + sceneBytes(scene) + "00D4D5D6D7";
  const scenesMessage = (list) => { const l = list.slice(0, LIMITS.scenes); return "D0D1D2D3" + byte(128 | l.length) + "00" + l.map((s) => sceneBytes(s) + "FF").join("") + "D4D5D6D7"; };

  // ---------- drawings ----------
  // A stroke is [[x, y, colour], ...] in the projector's -400..400 space, y up. The
  // colour is that of the line arriving at the point; the first point is a dark move.
  const sharp = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const l = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    return l > 0 && Math.acos(clamp((ux * vx + uy * vy) / l, -1, 1)) > Math.PI / 6;
  };
  const pointCount = (strokes) => strokes.reduce((n, s) => n + s.length, 0);
  function drawingMessage(strokes, opts) {
    opts = opts || {};
    const head = new Array(15).fill(0);
    DRAW_FX.forEach((f) => { head[f.at] = clamp((opts.fx && opts.fx[f.key]) | 0, 0, 255); });
    head[14] = clamp(opts.pointTime != null ? opts.pointTime : 50, 0, 100);
    let points = "", count = 0;
    for (const s of strokes) s.forEach((p, i) => {
      // 2: dark move, 3: end of stroke, 1: corner, 0: on a curve
      const colour = i === 0 ? 0 : p[2], flag = i === 0 ? 2 : i === s.length - 1 ? 3 : sharp(s[i - 1], p, s[i + 1]) ? 1 : 0;
      points += word(clamp(p[0], -400, 400)) + word(clamp(p[1], -400, 400)) + byte((colour << 4) | flag);
      count++;
    });
    if (count > LIMITS.drawPoints) throw new Error("Drawing has " + count + " points; the projector takes " + LIMITS.drawPoints + ".");
    return "F0F1F2F3" + fromBytes(head) + "00" + word(count) + points + "F4F5F6F7";
  }

  const colourCode = (r, g, b) => {
    const max = Math.max(r, g, b); if (max < 26) return 0;
    const R_ = r > max * 0.5, G = g > max * 0.5, B = b > max * 0.5;
    return R_ && G && B ? 7 : R_ && G ? 4 : G && B ? 5 : R_ && B ? 6 : R_ ? 1 : G ? 2 : 3;
  };
  function simplify(pts, eps) {                  // Ramer-Douglas-Peucker on [x, y] pairs
    if (pts.length < 3) return pts.slice();
    const keep = new Array(pts.length).fill(false), stack = [[0, pts.length - 1]];
    keep[0] = keep[pts.length - 1] = true;
    while (stack.length) {
      const [a, z] = stack.pop(), [ax, ay] = pts[a], dx = pts[z][0] - ax, dy = pts[z][1] - ay, len = Math.hypot(dx, dy);
      let far = -1, best = eps;
      for (let i = a + 1; i < z; i++) {
        const d = len ? Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
        if (d > best) { best = d; far = i; }
      }
      if (far >= 0) { keep[far] = true; stack.push([a, far], [far, z]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  // runs: [{ pts: [[x, y]], colour }] spans; a span with joined=true carries on from the one before
  function fitSpans(spans, limit) {
    let eps = 1.5, strokes = [], dropped = 0;
    const build = () => {
      strokes = [];
      for (const sp of spans) {
        let pts = simplify(sp.pts, eps);
        if (pts.length === 1) pts = [pts[0], pts[0]];        // a parked beam: a dot
        if (sp.joined && strokes.length) strokes[strokes.length - 1].push(...pts.slice(1).map((p) => [p[0], p[1], sp.colour]));
        else strokes.push(pts.map((p, i) => [p[0], p[1], i ? sp.colour : 0]));
      }
    };
    build();
    while (pointCount(strokes) > limit && eps < 40) { eps *= 1.5; build(); }
    while (pointCount(strokes) > limit) {        // still too much: give up the shortest strokes
      let k = 0; for (let i = 1; i < strokes.length; i++) if (strokes[i].length < strokes[k].length) k = i;
      strokes.splice(k, 1); dropped++;
    }
    return { strokes, count: pointCount(strokes), simplified: eps > 1.5, dropped };
  }
  // a WLI Studio point stream (field -1..1, r g b, blank) -> strokes
  function strokesFromPoints(points, limit) {
    const spans = []; let prev = null;           // prev: last lit [x, y] of the current run
    for (const p of points) {
      const colour = p.blank ? 0 : colourCode(p.r, p.g, p.b);
      if (!colour) { prev = null; continue; }
      const q = [Math.round(clamp(p.x, -1, 1) * 400), Math.round(clamp(p.y, -1, 1) * 400)];
      const last = spans[spans.length - 1];
      if (!prev) spans.push({ pts: [q], colour, joined: false });
      else if (colour !== last.colour) spans.push({ pts: q[0] === prev[0] && q[1] === prev[1] ? [prev] : [prev, q], colour, joined: true });
      else if (q[0] !== prev[0] || q[1] !== prev[1]) last.pts.push(q);
      prev = q;
    }
    // a colour change that never moved adds nothing
    return fitSpans(spans.filter((s) => !(s.joined && s.pts.length < 2)), limit || LIMITS.drawPoints);
  }

  // ---------- flip and mirror ----------
  // shapes: [{ pts: [[x, y]], ... }] in the -400..400 drawing space. axis "x" swaps left and right, "y" top and bottom.
  function boundsOf(shapes) {
    const xs = shapes.flatMap((s) => s.pts.map((p) => p[0])), ys = shapes.flatMap((s) => s.pts.map((p) => p[1]));
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }
  function flipShapes(shapes, axis) {           // turns the whole picture over where it stands
    if (!shapes.length) return [];
    const b = boundsOf(shapes), i = axis === "x" ? 0 : 1, sum = i ? b.y0 + b.y1 : b.x0 + b.x1;
    return shapes.map((s) => ({ ...s, pts: s.pts.map((p) => { const q = [p[0], p[1]]; q[i] = sum - q[i]; return q; }) }));
  }
  function mirrorShapes(shapes, axis, gap) {    // keeps the picture and adds its reflection beside or below it
    if (!shapes.length) return [];
    const g = gap == null ? 80 : gap, b = boundsOf(shapes), i = axis === "x" ? 0 : 1;
    const line = i ? b.y0 - g / 2 : b.x1 + g / 2;
    const copy = shapes.map((s) => ({ ...s, group: s.group != null ? s.group + "m" : s.group,
      pts: s.pts.map((p) => { const q = [p[0], p[1]]; q[i] = 2 * line - q[i]; return q; }) }));
    const both = shapes.concat(copy), all = boundsOf(both);
    // centre the pair, and shrink it if the two no longer fit side by side
    const k = Math.min(1, 760 / Math.max(1, all.x1 - all.x0), 760 / Math.max(1, all.y1 - all.y0));
    const cx = (all.x0 + all.x1) / 2, cy = (all.y0 + all.y1) / 2;
    return both.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [Math.round((x - cx) * k), Math.round((y - cy) * k)]) }));
  }

  // ---------- scrolling text ----------
  // groups: [{ text, seconds }]. glyphs: { char: { w, s: [[[x, y], ...]] } } on a grid with cap height 7.
  const UNIT = 40;                               // font grid -> the app's text units (400 wide at most)
  function textGroup(text, glyphs) {             // letters laid out side by side, centred on the whole string
    const chars = [];
    for (const ch of String(text)) {
      const g = glyphs[ch] || glyphs[ch.toUpperCase()] || glyphs["?"];
      if (g) chars.push(g);
    }
    const widths = chars.map((g) => Math.min(400, Math.round((g.w + 1.2) * UNIT)));
    const total = widths.reduce((a, w) => a + w, 0);
    let left = -total / 2;
    return chars.map((g, i) => {
      const centre = left + widths[i] / 2; left += widths[i];
      const strokes = g.s.map((st) => st.map(([x, y], k) => ({ x: centre + (x - g.w / 2) * UNIT, y: (y - 3.5) * UNIT,
        z: k && k < st.length - 1 && sharp(st[k - 1], st[k], st[k + 1]) ? 1 : 0 })));
      return { width: widths[i], strokes: strokes.length ? strokes : [[{ x: centre, y: 0, z: 0 }]] };
    });
  }
  function windows(widths, size) {               // which letters are on screen as the text scrolls by
    const out = []; let sum = 0, from = 0, n = 0;
    for (let i = 0; i < widths.length; i++) {
      if (sum + widths[i] <= size) { n++; out.push([from, n]); sum += widths[i]; continue; }
      let c = sum;
      for (;;) {
        if (c <= size) { n++; out.push([from, n]); sum = c + widths[i]; break; }
        if (c > size && c - widths[from] < size) { n++; out.push([from, n]); sum += widths[i]; break; }
        c -= widths[from]; sum -= widths[from]; from++; n--;
      }
    }
    return out;
  }
  function textMessage(groups, glyphs) {
    const built = [];
    for (const group of groups.slice(0, LIMITS.textGroups)) {
      const chars = textGroup(group.text, glyphs); if (!chars.length) continue;
      const total = chars.reduce((a, c) => a + c.width, 0);
      // nine blank characters after the words give the gap before they come round again.
      // The whole strip, blanks included, is centred: half the blanks' width (9 × 200) at half scale.
      const shift = -450;
      for (let i = 0; i < 9; i++) chars.push({ width: 200, pad: true, strokes: [[{ x: total / 2 + 100 + 200 * i, y: 0, z: 0 }]] });
      const widths = chars.map((c) => Math.round(c.width * 0.5)), win = windows(widths, 800);
      let cmd = "", pointBytes = "", colour = 6, points = 0;
      for (const ch of chars) {
        let inChar = 0;
        if (ch.strokes[0].length > 1) colour++;            // one colour step per letter, as the app does
        if (colour >= 8) colour = 1;
        for (const st of ch.strokes) {
          st.forEach((p, t) => {
            const h = t === 0 ? 0 : colour;
            const flag = st.length === 1 ? p.z : t === 0 ? 2 : t === st.length - 1 ? 3 : p.z;
            cmd += word(Math.round(0.5 * p.x) + shift) + word(Math.round(0.5 * p.y)) + byte((h << 4) | flag);
            inChar++; points++;
          });
        }
        pointBytes += byte(inChar);
      }
      built.push({ points, chars: chars.length, letters: chars.length - 9, cmd, widths: widths.map(byte).join(""), pointBytes,
        from: win.map((w) => byte(w[0])).join(""), shown: win.map((w) => byte(w[1])).join(""),
        time: byte(Math.floor(10 * clamp(group.seconds || 5, 1, 25.5))) });
    }
    if (!built.length) throw new Error("Type some text first.");
    const letters = built.reduce((a, g) => a + g.letters, 0), points = built.reduce((a, g) => a + g.points, 0);
    if (letters > LIMITS.textChars) throw new Error("Text is over " + LIMITS.textChars + " characters.");
    if (points > LIMITS.textPoints) throw new Error("Text needs " + points + " points; the projector takes " + LIMITS.textPoints + ".");
    const all = (k) => built.map((g) => g[k]).join("");
    return "A0A1A2A3" + word(points) + byte(built.reduce((a, g) => a + g.chars, 0)) + all("cmd") + byte(built.length)
      + built.map((g) => byte(g.chars)).join("") + all("widths") + all("pointBytes") + all("from") + all("shown")
      + built.map(() => "00").join("") + all("time") + "A4A5A6A7";
  }

  // ---------- Web Bluetooth ----------
  const uuid = (n) => "0000" + n + "-0000-1000-8000-00805f9b34fb";
  const LAYOUTS = [{ service: "ff00", write: "ff02", notify: "ff01" }, { service: "ffe0", write: "ffe1", notify: "ffe1" }];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  class Link {
    constructor(bluetooth, opts) {
      opts = opts || {};
      this.bt = bluetooth; this.delay = opts.delay != null ? opts.delay : 30; this.gap = opts.gap != null ? opts.gap : 300;
      this.queue = []; this.busy = false; this.connected = false; this.info = null; this.device = null; this.writer = null;
      this.onchange = () => {}; this.onprogress = () => {};
    }
    get idle() { return !this.busy && !this.queue.length; }
    async connect() {
      if (!this.bt) throw new Error("This browser has no Bluetooth. Open WLI Studio in Google Chrome or Microsoft Edge.");
      const device = await this.bt.requestDevice({ filters: ["TD5322A", "ELF", "Laser"].map((p) => ({ namePrefix: p })),
        optionalServices: LAYOUTS.map((l) => uuid(l.service)) });
      device.addEventListener("gattserverdisconnected", () => this._lost());
      const gatt = await device.gatt.connect();
      try {
        let service = null, layout = null;
        for (const l of LAYOUTS) { try { service = await gatt.getPrimaryService(uuid(l.service)); layout = l; break; } catch (e) {} }
        if (!service) throw new Error("This is not a LightElf projector.");
        this.writer = await service.getCharacteristic(uuid(layout.write));
        const notify = await service.getCharacteristic(uuid(layout.notify));
        let reply = "";
        notify.addEventListener("characteristicvaluechanged", (e) => { const v = e.target.value; reply += fromBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); });
        await notify.startNotifications();
        await sleep(this.gap);
        const rnd = (typeof crypto !== "undefined" ? Array.from(crypto.getRandomValues(new Uint8Array(4))) : [1, 2, 3, 4]);
        let info = null;
        for (let attempt = 0; attempt < 3 && !info; attempt++) {
          reply = "";
          await this.writer.writeValueWithoutResponse(Uint8Array.from(toBytes(queryMessage(rnd))));
          for (let i = 0; i < 25 && !reply.endsWith("E4E5E6E7"); i++) await sleep(100);
          info = parseReply(reply, rnd);
        }
        if (!info) throw new Error("No answer. Close the LightElf app on your phone, switch the projector off and on, and try again.");
        if (!info.tokenOk) throw new Error("The projector's check code did not match.");
        if (!info.older) throw new Error("This projector has newer firmware, which WLI Studio does not support yet.");
        this.info = info; this.device = device; this.connected = true;
      } catch (e) { try { gatt.disconnect(); } catch (_) {} this.writer = null; throw e; }
      this.onchange();
      return this.info;
    }
    disconnect() { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); else this._lost(); }
    _lost() {
      this.connected = false; this.writer = null;
      this.queue.splice(0).forEach((j) => j.reject(new Error("The projector disconnected.")));
      this.onchange();
    }
    // key: a newer message with the same key replaces one still waiting. urgent: go first and drop the rest.
    send(message, opts) {
      opts = opts || {};
      if (!this.connected) return Promise.reject(new Error("Connect to the projector first."));
      return new Promise((resolve, reject) => {
        const job = { message, key: opts.key || null, resolve, reject };
        if (opts.urgent) this.queue.splice(0).forEach((j) => j.resolve(false));
        else if (job.key) this.queue = this.queue.filter((j) => (j.key === job.key ? (j.resolve(false), false) : true));
        this.queue.push(job);
        this._pump();
      });
    }
    seconds(message) { return Math.ceil(message.length / 40) * (this.delay + 3) / 1000 + this.gap / 1000; }
    async _pump() {
      if (this.busy) return;
      this.busy = true;
      while (this.queue.length) {
        const job = this.queue.shift();
        try {
          const data = Uint8Array.from(toBytes(job.message));
          for (let i = 0; i < data.length; i += 20) {
            if (!this.writer) throw new Error("The projector disconnected.");
            await this.writer.writeValueWithoutResponse(data.subarray(i, i + 20));
            this.onprogress(Math.min(1, (i + 20) / data.length));
            await sleep(this.delay);
          }
          await sleep(this.gap);
          job.resolve(true);
        } catch (e) { job.reject(e); }
      }
      this.busy = false;
      this.onprogress(0);
    }
  }

  const API = { flipShapes, mirrorShapes, MODES, COLOURS, COLOUR_CSS, LIMITS, GROUP_MODES, ORIENTATIONS, DRAW_FX, SCENE_FX, SCENE_GROUPS, DEFAULT_MODE, DEFAULT_SETTINGS,
    word, byte, toBytes, fromBytes, queryMessage, replyToken, parseReply, powerMessage, modeState, patchMode, modeMessage,
    settingsState, patchSettings, settingsMessage, sceneBytes, parseScenes, scenePreviewMessage, scenesMessage,
    drawingMessage, pointCount, colourCode, strokesFromPoints, textMessage, textGroup, windows, Link };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LightElf = API;
})(this);
