"use strict";
/* Laser animation library (pure, no DOM): beam shapes, stackable effects,
 * oscillators ("modulators") and ready-made looks.
 *
 * A path is { color, pts:[[x,y],...], k }  — content space centred on 0, ~1 wide.
 *   k = brightness multiplier (used for the far side of 3D shapes).
 * Geometry effects rewrite the paths. Colour effects do not: each returns a
 * "painter" (rgb, point) -> rgb that the engine runs on every output point, so a
 * gradient can change along one stroke without cutting it into pieces. */

(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TAU = Math.PI * 2;
  const MAX_PATHS = 800;                     // stacked copy effects must not run away
  const fract = (v) => v - Math.floor(v);
  const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453);    // 0..1, repeatable
  const snoise = (n) => hash(n) * 2 - 1;

  function bbox(paths) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of paths) for (const q of p.pts) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  const withPts = (p, pts) => ({ color: p.color, k: p.k, pts });
  const map = (paths, fn) => paths.map((p, pi) => withPts(p, p.pts.map((q, qi) => fn(q[0], q[1], pi, qi))));
  const lengthOf = (pts) => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };
  // add points along long straight runs so that bending effects can actually bend them
  function densify(paths, step) {
    return paths.map((p) => { const out = [p.pts[0]];
      for (let i = 1; i < p.pts.length; i++) { const a = p.pts[i - 1], b = p.pts[i], n = Math.min(200, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (let j = 1; j <= n; j++) out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]); if (!n) out.push(b); }
      return withPts(p, out); });
  }
  // the part of a polyline between arc lengths a and b
  function slice(pts, a, b) {
    const out = []; let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], seg = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (seg > 0 && acc + seg > a && acc < b) {
        const u = clamp((a - acc) / seg, 0, 1), v = clamp((b - acc) / seg, 0, 1);
        if (!out.length) out.push([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]);
        out.push([p[0] + (q[0] - p[0]) * v, p[1] + (q[1] - p[1]) * v]);
      }
      acc += seg;
    }
    return out;
  }
  const rot2 = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  // turn about the vertical (ay) and horizontal (ax) axes with a little perspective
  function turn3d(x, y, ax, ay) {
    let z = 0;
    const x1 = x * Math.cos(ay) + z * Math.sin(ay); z = -x * Math.sin(ay) + z * Math.cos(ay);
    const y1 = y * Math.cos(ax) - z * Math.sin(ax); z = y * Math.sin(ax) + z * Math.cos(ax);
    const s = 3 / (3 - z); return [x1 * s, y1 * s];
  }

  function hsv(h, s, v) {
    h = fract(h) * 6; const i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    const c = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
    return [Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255)];
  }
  function toHsv(c) {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    let h = 0; if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, mx ? d / mx : 0, mx];
  }
  const shiftHue = (c, deg) => { const h = toHsv(c); return hsv(h[0] + deg / 360, h[1], h[2]); };
  const scaleRgb = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // where a point sits for a colour mapping, roughly -0.5..0.5
  const coord = (map, u) => map === "y" ? u.y : map === "radius" ? Math.hypot(u.x, u.y) : map === "angle" ? Math.atan2(u.y, u.x) / TAU
    : map === "path" ? u.s - 0.5 : map === "stroke" ? u.pi * 0.137 : u.x;
  const MAPS = ["x", "y", "radius", "angle", "path", "stroke"];
  const AXES = ["y", "x", "radial"];

  // ---------- beam shapes ----------
  const closed = (pts) => pts.concat([pts[0].slice()]);
  const ring = (r, n, a0) => closed(Array.from({ length: n }, (_, i) => { const a = (a0 || 0) + i / n * TAU; return [Math.cos(a) * r, Math.sin(a) * r]; }));
  const dot = (x, y) => [[x, y], [x, y]];
  const SHAPES = {
    line:        { label: "Line / sheet", make: () => [[[-.5, 0], [.5, 0]]] },
    cross:       { label: "Cross", make: () => [[[-.5, 0], [.5, 0]], [[0, -.5], [0, .5]]] },
    square:      { label: "Square", make: () => [closed([[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]])] },
    circle:      { label: "Circle / cone", make: () => [ring(.5, 72)] },
    polygon:     { label: "Polygon", count: "Sides", def: 6, min: 3, max: 16, make: (n) => [ring(.5, n, Math.PI / 2)] },
    star:        { label: "Star", count: "Points", def: 5, min: 3, max: 16, make: (n) => [closed(Array.from({ length: n * 2 }, (_, i) => { const a = Math.PI / 2 + i / (n * 2) * TAU, r = i % 2 ? .22 : .5; return [Math.cos(a) * r, Math.sin(a) * r]; }))] },
    heart:       { label: "Heart", make: () => [closed(Array.from({ length: 64 }, (_, i) => { const a = i / 64 * TAU; return [16 * Math.pow(Math.sin(a), 3) / 34, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2) / 34]; }))] },
    spiral:      { label: "Spiral", count: "Turns", def: 3, min: 1, max: 8, make: (n) => [Array.from({ length: n * 48 + 1 }, (_, i) => { const u = i / (n * 48), a = u * n * TAU; return [Math.cos(a) * u * .5, Math.sin(a) * u * .5]; })] },
    sine:        { label: "Sine wave", count: "Waves", def: 2, min: 1, max: 10, make: (n) => [Array.from({ length: n * 32 + 1 }, (_, i) => { const u = i / (n * 32); return [u - .5, Math.sin(u * n * TAU) * .18]; })] },
    zigzag:      { label: "Zig-zag", count: "Teeth", def: 4, min: 1, max: 16, make: (n) => [Array.from({ length: n * 2 + 1 }, (_, i) => [i / (n * 2) - .5, i % 2 ? .18 : -.18])] },
    lissajous:   { label: "Lissajous", count: "Lobes", def: 3, min: 1, max: 7, make: (n) => [Array.from({ length: 161 }, (_, i) => { const a = i / 160 * TAU; return [Math.sin(n * a + Math.PI / 2) * .5, Math.sin((n + 1) * a) * .5]; })] },
    rays:        { label: "Rays / burst", count: "Rays", def: 8, min: 2, max: 32, make: (n) => Array.from({ length: n }, (_, i) => { const a = i / n * TAU; return [[Math.cos(a) * .12, Math.sin(a) * .12], [Math.cos(a) * .5, Math.sin(a) * .5]]; }) },
    tunnel:      { label: "Tunnel rings", count: "Rings", def: 3, min: 2, max: 8, make: (n) => Array.from({ length: n }, (_, i) => ring(.5 * (i + 1) / n, 48)) },
    grid:        { label: "Grid", count: "Lines", def: 3, min: 2, max: 9, make: (n) => Array.from({ length: n }, (_, i) => [[-.5, i / (n - 1) - .5], [.5, i / (n - 1) - .5]]).concat(Array.from({ length: n }, (_, i) => [[i / (n - 1) - .5, -.5], [i / (n - 1) - .5, .5]])) },
    beamfan:     { label: "Beam fan (dots)", count: "Beams", def: 8, min: 1, max: 32, make: (n) => Array.from({ length: n }, (_, i) => dot(n > 1 ? i / (n - 1) - .5 : 0, 0)) },
    beamring:    { label: "Beam ring (dots)", count: "Beams", def: 8, min: 1, max: 32, make: (n) => Array.from({ length: n }, (_, i) => { const a = i / n * TAU + Math.PI / 2; return dot(Math.cos(a) * .5, Math.sin(a) * .5); }) },
    beamgrid:    { label: "Beam grid (dots)", count: "Per side", def: 4, min: 2, max: 7, make: (n) => Array.from({ length: n * n }, (_, i) => dot((i % n) / (n - 1) - .5, Math.floor(i / n) / (n - 1) - .5)) },
  };
  function makeShape(kind, count) {
    const s = SHAPES[kind] || SHAPES.circle;
    const n = s.count ? Math.round(clamp(Number(count) || s.def, s.min, s.max)) : 0;
    return s.make(n).map((pts) => ({ color: null, pts }));
  }

  // ---------- effects ----------
  // param: [key, label, min, max, step, default]   rate: cycles per second (per beat when synced)
  const P = (key, label, min, max, step, def) => ({ key, label, min, max, step, def });
  const RATE = (def) => P("rate", "Speed", -8, 8, 0.05, def);
  const FX = {
    // ---- motion ----
    rotate:  { label: "Rotate", group: "Motion", params: [RATE(0.25)], run: (ps, f, c) => map(ps, (x, y) => rot2(x, y, c.ph * TAU)) },
    flip:    { label: "3D flip", group: "Motion", params: [RATE(0.3)], opts: { axis: ["y", "x"] }, run: (ps, f, c) => map(ps, (x, y) => turn3d(x, y, f.axis === "x" ? c.ph * TAU : 0, f.axis === "x" ? 0 : c.ph * TAU)) },
    tumble:  { label: "3D tumble", group: "Motion", params: [RATE(0.2)], run: (ps, f, c) => map(ps, (x, y) => turn3d(x, y, c.ph * TAU * 0.7, c.ph * TAU)) },
    pulse:   { label: "Zoom pulse", group: "Motion", params: [P("amp", "Amount", 0, 1, 0.01, 0.3), RATE(1)], run: (ps, f, c) => { const s = 1 + f.amp * Math.sin(c.ph * TAU); return map(ps, (x, y) => [x * s, y * s]); } },
    squash:  { label: "Squash & stretch", group: "Motion", params: [P("amp", "Amount", 0, 1, 0.01, 0.35), RATE(1)], run: (ps, f, c) => { const s = f.amp * Math.sin(c.ph * TAU); return map(ps, (x, y) => [x * (1 + s), y * (1 - s)]); } },
    sway:    { label: "Sway left-right", group: "Motion", params: [P("amp", "Amount", 0, 1, 0.01, 0.35), RATE(0.5)], run: (ps, f, c) => { const d = f.amp * Math.sin(c.ph * TAU); return map(ps, (x, y) => [x + d, y]); } },
    bounce:  { label: "Bounce", group: "Motion", params: [P("amp", "Height", 0, 1, 0.01, 0.35), RATE(1)], run: (ps, f, c) => { const d = f.amp * (Math.abs(Math.sin(c.ph * Math.PI)) - 0.5); return map(ps, (x, y) => [x, y + d]); } },
    orbit:   { label: "Orbit (circle path)", group: "Motion", params: [P("amp", "Radius", 0, 1, 0.01, 0.3), RATE(0.5)], run: (ps, f, c) => { const dx = f.amp * Math.cos(c.ph * TAU), dy = f.amp * Math.sin(c.ph * TAU); return map(ps, (x, y) => [x + dx, y + dy]); } },
    figure8: { label: "Figure-8 path", group: "Motion", params: [P("amp", "Size", 0, 1, 0.01, 0.35), RATE(0.4)], run: (ps, f, c) => { const dx = f.amp * Math.sin(c.ph * TAU), dy = f.amp * 0.5 * Math.sin(c.ph * TAU * 2); return map(ps, (x, y) => [x + dx, y + dy]); } },
    scroll:  { label: "Scroll / marquee", group: "Motion", params: [P("rate", "Speed", 0, 4, 0.05, 1)], opts: { dir: ["left", "right", "up", "down"] },
      run: (ps, f, c) => { const b = bbox(ps), v = f.dir === "up" || f.dir === "down", span = ((v ? b.h : b.w) || 1) + 2;
        const sign = f.dir === "right" || f.dir === "up" ? 1 : -1, d = (((c.ph % span) + span) % span) * sign, o = -sign * span / 2;
        return map(ps, (x, y) => v ? [x, y + d + o] : [x + d + o, y]); } },
    shake:   { label: "Shake", group: "Motion", params: [P("amp", "Amount", 0, 0.5, 0.01, 0.08), P("rate", "Speed", 0, 30, 0.5, 12)], run: (ps, f, c) => { const s = Math.floor(c.ph), dx = f.amp * snoise(s * 1.7), dy = f.amp * snoise(s * 2.9 + 9); return map(ps, (x, y) => [x + dx, y + dy]); } },
    // ---- distortion ----
    wave:    { label: "Wave", group: "Distort", params: [P("amp", "Amount", 0, 0.5, 0.01, 0.15), P("freq", "Waves", 0.2, 8, 0.2, 2), RATE(1)], opts: { axis: AXES },
      run: (ps, f, c) => { const b = bbox(ps), w = b.w || 1, h = b.h || 1; if (f.id !== "legacy") ps = densify(ps, 0.04);
        if (f.axis === "radial") return map(ps, (x, y) => { const r = Math.hypot(x, y) || 1e-6, d = f.amp * Math.sin(f.freq * r * TAU + c.ph * TAU); return [x + x / r * d, y + y / r * d]; });
        if (f.axis === "x") return map(ps, (x, y) => [x + f.amp * Math.sin(f.freq * (y / h) * TAU + c.ph * TAU), y]);
        return map(ps, (x, y) => [x, y + f.amp * Math.sin(f.freq * (x / w) * TAU + c.ph * TAU)]); } },
    wiggle:  { label: "Wiggle", group: "Distort", params: [P("amp", "Amount", 0, 0.5, 0.01, 0.15), P("rate", "Speed", 0, 4, 0.1, 1)],
      run: (ps, f, c) => map(ps, (x, y, pi, qi) => { const seed = pi * 7.3 + qi * 1.1, ph = c.ph * 3; return [x + f.amp * 0.5 * snoise(seed + ph), y + f.amp * 0.5 * snoise(seed + 50 + ph)]; }) },
    glitch:  { label: "Glitch bands", group: "Distort", params: [P("amp", "Amount", 0, 0.5, 0.01, 0.15), P("rate", "Speed", 0, 4, 0.1, 1)],
      run: (ps, f, c) => { const b = bbox(ps), step = Math.max(1, Math.floor(c.ph * 8));
        return ps.map((p) => { const band = Math.floor((p.pts[0][1] - b.y0) / (b.h || 1) * 6);
          if (hash(band * 13 + step * 2.7) > 0.82) return null;                    // this band drops out
          const dx = (hash(band * 5 + step) * 2 - 1) * f.amp; return withPts(p, p.pts.map(([x, y]) => [x + dx, y])); }).filter(Boolean); } },
    twist:   { label: "Twist / swirl", group: "Distort", params: [P("amp", "Twist", -2, 2, 0.05, 0.6), RATE(0.3)], run: (ps, f, c) => { const k = f.amp * (c.rate ? Math.sin(c.ph * TAU) : 1) * TAU; return map(densify(ps, 0.03), (x, y) => rot2(x, y, Math.hypot(x, y) * k)); } },
    explode: { label: "Explode", group: "Distort", params: [P("amp", "Distance", 0, 2, 0.05, 0.6), P("rate", "Speed", 0, 4, 0.05, 0.5)],
      run: (ps, f, c) => { const u = fract(c.ph); return ps.map((p, i) => { const b = bbox([p]), a = Math.hypot(b.cx, b.cy) > 1e-3 ? Math.atan2(b.cy, b.cx) : hash(i) * TAU;
        const dx = Math.cos(a) * f.amp * u, dy = Math.sin(a) * f.amp * u; return { color: p.color, k: (p.k == null ? 1 : p.k) * (1 - u * u), pts: p.pts.map(([x, y]) => [x + dx, y + dy]) }; }); } },
    // ---- copies ----
    mirror:  { label: "Mirror", group: "Copies", params: [], opts: { axis: ["x", "y", "both"] },
      run: (ps, f) => { let out = ps; if (f.axis !== "y") out = out.concat(map(out, (x, y) => [-x, y])); if (f.axis !== "x") out = out.concat(map(out, (x, y) => [x, -y])); return out; } },
    radial:  { label: "Kaleidoscope", group: "Copies", params: [P("count", "Copies", 2, 16, 1, 6), P("off", "Offset", 0, 1, 0.01, 0.3), RATE(0.1)],
      run: (ps, f, c) => { const out = [], n = Math.round(f.count), small = map(ps, (x, y) => [x * (f.off ? 0.6 : 1), y * (f.off ? 0.6 : 1) + f.off]);
        for (let i = 0; i < n && out.length < MAX_PATHS; i++) out.push(...map(small, (x, y) => rot2(x, y, i / n * TAU + c.ph * TAU))); return out; } },
    clone:   { label: "Clone grid", group: "Copies", params: [P("cols", "Columns", 1, 6, 1, 3), P("rows", "Rows", 1, 6, 1, 1), P("gap", "Spacing", 0.1, 1.5, 0.05, 0.6)],
      run: (ps, f) => { const out = [], nx = Math.round(f.cols), ny = Math.round(f.rows), s = 1 / Math.max(nx, ny);
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx && out.length < MAX_PATHS; i++) { const ox = (i - (nx - 1) / 2) * f.gap, oy = (j - (ny - 1) / 2) * f.gap;
          out.push(...map(ps, (x, y) => [x * s + ox, y * s + oy])); } return out; } },
    echo:    { label: "Zoom tunnel", group: "Copies", params: [P("count", "Layers", 2, 8, 1, 4), RATE(0.5)],
      run: (ps, f, c) => { const out = [], n = Math.round(f.count);
        for (let i = 0; i < n && out.length < MAX_PATHS; i++) { const u = fract(i / n + c.ph), s = 0.1 + u * 1.2;
          out.push(...ps.map((p) => ({ color: p.color, k: (p.k == null ? 1 : p.k) * Math.min(1, (1 - u) * 2.5), pts: p.pts.map(([x, y]) => [x * s, y * s]) }))); } return out; } },
    // ---- drawing ----
    typewriter: { label: "Typewriter (stroke by stroke)", group: "Draw", params: [P("frac", "Reveal time", 0.05, 1, 0.05, 0.6)],
      run: (ps, f, c) => { const show = clamp(c.lt / Math.max(0.1, c.dur * f.frac), 0, 1); return ps.slice(0, Math.max(1, Math.round(show * ps.length))); } },
    trace:   { label: "Trace (draw with a tail)", group: "Draw", params: [P("len", "Tail length", 0.05, 1, 0.01, 0.35), RATE(0.5)],
      run: (ps, f, c) => { const L = ps.map((p) => lengthOf(p.pts)), total = L.reduce((a, b) => a + b, 0); if (!total) return ps;
        const head = fract(c.ph) * total, tail = head - f.len * total, out = []; let acc = 0;
        ps.forEach((p, i) => { const spans = tail >= 0 ? [[tail, head]] : [[0, head], [total + tail, total]];
          for (const [a, b] of spans) { const pts = slice(p.pts, a - acc, b - acc); if (pts.length > 1) out.push(withPts(p, pts)); } acc += L[i]; }); return out; } },
    grow:    { label: "Draw on / off", group: "Draw", params: [P("frac", "Draw time", 0.05, 1, 0.05, 0.4)],
      run: (ps, f, c) => { const d = Math.max(0.05, c.dur * f.frac), inU = clamp(c.lt / d, 0, 1), outU = clamp((c.dur - c.lt) / d, 0, 1), u = Math.min(inU, outU);
        return u >= 1 ? ps : ps.map((p) => withPts(p, slice(p.pts, 0, lengthOf(p.pts) * u))).filter((p) => p.pts.length > 1); } },
    dashes:  { label: "Marching dashes", group: "Draw", params: [P("count", "Dashes", 2, 40, 1, 10), P("duty", "Dash length", 0.1, 0.9, 0.05, 0.5), RATE(0.5)],
      run: (ps, f, c) => { const total = ps.reduce((a, p) => a + lengthOf(p.pts), 0), per = total / Math.round(f.count); if (!per) return ps; const out = [];
        for (const p of ps) { const L = lengthOf(p.pts); for (let a = (fract(c.ph) - 1) * per; a < L && out.length < MAX_PATHS; a += per) { const pts = slice(p.pts, a, a + per * f.duty); if (pts.length > 1) out.push(withPts(p, pts)); } } return out; } },
    dots:    { label: "Beam dots along path", group: "Draw", params: [P("count", "Dots", 2, 64, 1, 16), RATE(0.25)],
      run: (ps, f, c) => { const total = ps.reduce((a, p) => a + lengthOf(p.pts), 0), per = total / Math.round(f.count); if (!per) return ps; const out = [];
        for (const p of ps) { const L = lengthOf(p.pts); for (let a = fract(c.ph) * per; a < L && out.length < MAX_PATHS; a += per) { const s = slice(p.pts, a, a + 1e-4); if (s.length) out.push(withPts(p, dot(s[0][0], s[0][1]))); } } return out; } },
    // ---- colour ----
    rainbow: { label: "Rainbow", group: "Colour", colour: true, params: [P("spread", "Spread", 0, 4, 0.05, 1), RATE(0.25)], opts: { map: MAPS },
      run: (f, c) => (rgb, u) => hsv(coord(f.map, u) * f.spread + c.ph, 1, Math.max(...rgb) / 255) },
    hue:     { label: "Hue shift", group: "Colour", colour: true, params: [P("deg", "Degrees", -180, 180, 1, 0), RATE(0.2)], run: (f, c) => (rgb) => shiftHue(rgb, f.deg + c.ph * 360) },
    gradient:{ label: "Gradient", group: "Colour", colour: true, params: [P("spread", "Repeats", 0.2, 6, 0.1, 1), RATE(0.2)], colors: ["#ff0044", "#0088ff"], opts: { map: MAPS, blend: ["smooth", "steps"] },
      run: (f, c) => { const cols = f.colors; return (rgb, u) => { const t = fract((coord(f.map, u) + 0.5) * f.spread + c.ph) * cols.length, i = Math.floor(t) % cols.length;
        return f.blend === "steps" ? cols[i] : mixRgb(cols[i], cols[(i + 1) % cols.length], t - Math.floor(t)); }; } },
    cycle:   { label: "Colour cycle (step)", group: "Colour", colour: true, params: [RATE(1)], colors: ["#ff0000", "#00ff00", "#0000ff", "#ffff00"],
      run: (f, c) => { const col = f.colors[((Math.floor(c.ph) % f.colors.length) + f.colors.length) % f.colors.length]; return () => col; } },
    strobe:  { label: "Strobe", group: "Colour", colour: true, params: [P("rate", "Speed", 0.5, 25, 0.5, 8), P("duty", "On time", 0.05, 0.95, 0.05, 0.5)],
      run: (f, c) => { const k = fract(c.ph) < f.duty ? 1 : 0; return (rgb) => scaleRgb(rgb, k); } },
    flash:   { label: "Flash on beat", group: "Colour", colour: true, params: [P("rate", "Speed", 0.25, 8, 0.25, 1), P("decay", "Fade", 0.2, 6, 0.1, 2)],
      run: (f, c) => { const k = Math.pow(1 - fract(c.ph), f.decay); return (rgb) => scaleRgb(rgb, k); } },
    breathe: { label: "Brightness wave", group: "Colour", colour: true, params: [P("min", "Low level", 0, 1, 0.05, 0.1), P("spread", "Spread", 0, 4, 0.1, 0), RATE(0.5)], opts: { map: MAPS },
      run: (f, c) => (rgb, u) => scaleRgb(rgb, f.min + (1 - f.min) * (0.5 + 0.5 * Math.sin((coord(f.map, u) * f.spread - c.ph) * TAU))) },
    sparkle: { label: "Sparkle", group: "Colour", colour: true, params: [P("density", "Amount lit", 0.05, 1, 0.05, 0.4), P("rate", "Speed", 1, 30, 0.5, 10)],
      run: (f, c) => { const s = Math.floor(c.ph); return (rgb, u) => hash(Math.floor(u.x * 17) * 3.1 + Math.floor(u.y * 17) * 7.7 + u.pi * 1.3 + s * 11.9) < f.density ? rgb : [0, 0, 0]; } },
  };
  const hex2rgb = (h) => Array.isArray(h) ? h : /^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : [255, 255, 255];

  let _n = 0;
  const newId = () => "f" + Date.now().toString(36).slice(-4) + (_n++).toString(36) + Math.floor(Math.random() * 1296).toString(36);
  function newFx(type, over) {
    const d = FX[type]; if (!d) return null;
    const f = { id: newId(), type, on: true, sync: false };
    for (const p of d.params) f[p.key] = p.def;
    for (const k in d.opts || {}) f[k] = d.opts[k][0];
    if (d.colors) f.colors = d.colors.slice();
    return Object.assign(f, over || {});
  }
  // parameters as numbers within range, whatever a show file holds
  function params(f, over) {
    const d = FX[f.type], out = Object.assign({}, f, over || {});
    for (const p of d.params) { const v = Number(out[p.key]); out[p.key] = Number.isFinite(v) ? v : p.def; }
    for (const k in d.opts || {}) if (!d.opts[k].includes(out[k])) out[k] = d.opts[k][0];
    if (d.colors) out.colors = (Array.isArray(out.colors) && out.colors.length ? out.colors : d.colors).map(hex2rgb);
    return out;
  }
  // entries saved before effects could be stacked carry one effect in effect/effAmp/effFreq/effSpeed
  function fxList(entry) {
    if (Array.isArray(entry.fx)) return entry.fx;
    const e = entry.effect; if (!e || e === "none" || !FX[e]) return [];
    const num = (v, d) => (v != null && Number.isFinite(Number(v)) ? Number(v) : d);
    const f = { id: "legacy", type: e, on: true, sync: false, amp: num(entry.effAmp, 0.15), freq: num(entry.effFreq, 2), rate: num(entry.effSpeed, 1) };
    if (e === "wave") f.axis = "y"; if (e === "scroll") f.dir = "left"; if (e === "typewriter") f.frac = 0.6;
    return [f];
  }

  function cycles(f, ctx) { const rate = Number(f.rate) || 0; return (f.sync ? ctx.beat : ctx.lt) * rate; }
  /* Run the stack. over[fxId] = {param: value} comes from modulators. Returns {paths, painters}. */
  function runStack(paths, list, ctx, over) {
    const painters = [];
    for (const raw of list) {
      if (!raw || raw.on === false || !FX[raw.type]) continue;
      const d = FX[raw.type], f = params(raw, over && over[raw.id]);
      const c = { lt: ctx.lt, dur: ctx.dur, beat: ctx.beat, rate: f.rate, ph: cycles(f, ctx) };
      if (d.colour) painters.push(d.run(f, c));
      else if (paths.length) { paths = d.run(paths, f, c).filter((p) => p.pts.length > 1); if (paths.length > MAX_PATHS) paths.length = MAX_PATHS; }
    }
    return { paths, painters };
  }

  // ---------- modulators (oscillators on any setting) ----------
  const WAVES = ["sine", "triangle", "saw up", "saw down", "square", "steps", "random"];
  function waveAt(w, ph) {                    // -1..1
    const u = fract(ph);
    if (w === "triangle") return 1 - 4 * Math.abs(u - 0.5);
    if (w === "saw up") return u * 2 - 1;
    if (w === "saw down") return 1 - u * 2;
    if (w === "square") return u < 0.5 ? 1 : -1;
    if (w === "steps") return Math.floor(u * 4) / 1.5 - 1;
    if (w === "random") return snoise(Math.floor(ph) * 4.7 + 1.3);
    return Math.sin(ph * TAU);
  }
  const BASE_TARGETS = [["x", "Position X", 1], ["y", "Position Y", 1], ["scale", "Size", 1], ["rot", "Rotation °", 180], ["dim", "Brightness", 1], ["hue", "Colour (hue °)", 180]];
  const newMod = (target, over) => Object.assign({ id: newId(), target: target || "x", wave: "sine", rate: 0.5, sync: false, amount: 0.3, phase: 0, on: true }, over || {});
  // everything a modulator can drive for this entry: the transform plus each effect's numbers
  function targets(entry) {
    const out = BASE_TARGETS.map(([v, label, max]) => ({ value: v, label, max }));
    for (const f of fxList(entry)) { const d = FX[f.type]; if (!d) continue;
      for (const p of d.params) if (p.key !== "rate") out.push({ value: "fx:" + f.id + ":" + p.key, label: d.label + " · " + p.label, max: Math.max(Math.abs(p.min), Math.abs(p.max)) }); }
    return out;
  }
  // apply the modulators to a transform (x,y,scale,rot,dim,hue) and collect effect overrides
  function runMods(entry, tr, ctx) {
    const over = {};
    for (const m of Array.isArray(entry.mods) ? entry.mods : []) {
      if (!m || m.on === false) continue;
      const v = (Number(m.amount) || 0) * waveAt(m.wave, (m.sync ? ctx.beat : ctx.lt) * (Number(m.rate) || 0) + (Number(m.phase) || 0));
      const t = String(m.target || "");
      if (t.startsWith("fx:")) {
        const [, id, key] = t.split(":"), f = fxList(entry).find((q) => q.id === id), d = f && FX[f.type], p = d && d.params.find((q) => q.key === key);
        if (p) { over[id] = over[id] || {}; const cur = over[id][key] != null ? over[id][key] : Number(f[key] != null ? f[key] : p.def); over[id][key] = clamp(cur + v, p.min, p.max); }
      } else if (t === "scale") tr.scale = Math.max(0, tr.scale + v);
      else if (t === "dim") tr.dim = clamp(tr.dim + v, 0, 1);
      else if (t === "hue") tr.hue = (tr.hue || 0) + v;
      else if (t === "x" || t === "y" || t === "rot") tr[t] += v;
    }
    return over;
  }

  // ---------- looks: ready-made starting points ----------
  const L = (name, shape, count, o) => Object.assign({ name, shape, count }, o);
  const LOOKS = [
    L("Beam fan sweep", "beamfan", 8, { fx: [["sway", { amp: 0.25, rate: 0.5 }], ["pulse", { amp: 0.4, rate: 0.25 }]], color: [0, 204, 255] }),
    L("Beam ring spin", "beamring", 10, { fx: [["rotate", { rate: 0.2 }], ["rainbow", { map: "angle" }]] }),
    L("Cone / tunnel", "circle", 0, { fx: [["echo", { count: 3, rate: 0.4 }]], color: [0, 255, 100] }),
    L("Liquid sky", "line", 0, { fx: [["wave", { amp: 0.06, freq: 2, rate: 0.35 }], ["breathe", { min: 0.3, spread: 2, rate: 0.3 }]], color: [0, 120, 255], scale: 1.8 }),
    L("Scanning sheet", "line", 0, { mods: [["y", { wave: "triangle", rate: 0.25, amount: 0.5 }]], color: [255, 40, 40], scale: 1.8 }),
    L("Star burst", "rays", 12, { fx: [["explode", { amp: 0.5, rate: 1 }], ["cycle", { rate: 1 }]], sync: true }),
    L("Kaleidoscope", "star", 5, { fx: [["radial", { count: 6, off: 0.35, rate: 0.08 }], ["rainbow", { map: "radius", spread: 2 }]] }),
    L("Chasing dashes", "circle", 0, { fx: [["dashes", { count: 8, rate: 1 }], ["gradient", { map: "angle", colors: ["#ff00d4", "#00ccff"] }]] }),
    L("Comet trace", "lissajous", 3, { fx: [["trace", { len: 0.3, rate: 0.4 }], ["rainbow", { map: "path", spread: 0.5 }]] }),
    L("Spinning grid", "grid", 3, { fx: [["tumble", { rate: 0.12 }]], color: [255, 0, 212] }),
    L("Beat flash square", "square", 0, { fx: [["flash", { rate: 1, decay: 2 }], ["pulse", { amp: 0.15, rate: 1 }], ["cycle", { rate: 0.25 }]], sync: true }),
    L("Twisting tunnel", "tunnel", 4, { fx: [["twist", { amp: 0.5, rate: 0.15 }], ["rainbow", { map: "radius", spread: 1.5 }]] }),
  ];
  // the fx/mods of a look, ready to put on an entry
  function lookParts(look) {
    const fx = (look.fx || []).map(([type, o]) => newFx(type, Object.assign({ sync: !!look.sync }, o)));
    const mods = (look.mods || []).map(([t, o]) => newMod(t, Object.assign({ sync: !!look.sync }, o)));
    return { fx, mods };
  }

  const API = { SHAPES, makeShape, FX, newFx, fxList, params, runStack, WAVES, waveAt, newMod, targets, runMods,
    LOOKS, lookParts, hsv, toHsv, shiftHue, hex2rgb, densify, slice, lengthOf, bbox };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LaserFX = API;
})(this);
