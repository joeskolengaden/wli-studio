"use strict";
/* Laser output mapping (pure, no DOM): what one projector (zone) does to the
 * picture before it leaves for the DAC.
 *
 *   orientation -> bow/shear/keystone -> size/rotate/position -> warp mesh
 *   -> blocking masks -> brightness + colour calibration -> colour delay
 *   -> blank anything outside the field
 *
 * All coordinates are field space, x,y in [-1,1], y up.
 * Masks are a convenience, NOT a safety system: audience protection needs
 * physical masking and the projector's own safety hardware. */

(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d, a, b) => { const n = Number(v); return Number.isFinite(n) && v !== null && v !== "" ? clamp(n, a, b) : d; };
  const GRIDS = [2, 3, 5, 9];
  const CAL_IN = [0, 0.25, 0.5, 0.75, 1];

  function identityGrid(n) {
    const g = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) g.push([-1 + 2 * i / (n - 1), 1 - 2 * j / (n - 1)]);
    return g;
  }
  const DEFAULTS = () => ({
    mute: false, solo: false, bright: 1,
    sizeX: 1, sizeY: 1, posX: 0, posY: 0, rot: 0, flipX: false, flipY: false, swap: false,
    keyX: 0, keyY: 0, bowX: 0, bowY: 0, shearX: 0, shearY: 0,
    gridN: 2, grid: identityGrid(2), persp: false, masks: [],
    calR: CAL_IN.slice(), calG: CAL_IN.slice(), calB: CAL_IN.slice(), colorShift: 0,
    pps: 30000, maxPoints: 3000, spacing: 0.014, blank: 4, dwell: 2, corner: 2,
  });

  // fill in anything a show file does not have, and keep every number in range
  function norm(out) {
    const d = DEFAULTS(), o = out && typeof out === "object" ? out : {};
    const r = {
      mute: !!o.mute, solo: !!o.solo, bright: num(o.bright, 1, 0, 1),
      sizeX: num(o.sizeX, 1, 0.05, 2), sizeY: num(o.sizeY, 1, 0.05, 2), posX: num(o.posX, 0, -1, 1), posY: num(o.posY, 0, -1, 1), rot: num(o.rot, 0, -180, 180),
      flipX: !!o.flipX, flipY: !!o.flipY, swap: !!o.swap, persp: !!o.persp,
    };
    for (const k of ["keyX", "keyY", "bowX", "bowY", "shearX", "shearY"]) r[k] = num(o[k], 0, -1, 1);
    r.gridN = GRIDS.includes(o.gridN) ? o.gridN : 2;
    const g = o.grid;
    r.grid = Array.isArray(g) && g.length === r.gridN * r.gridN && g.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      ? g.map((p) => [clamp(p[0], -1.5, 1.5), clamp(p[1], -1.5, 1.5)]) : identityGrid(r.gridN);
    r.masks = (Array.isArray(o.masks) ? o.masks : []).filter((m) => m && ["rect", "ellipse", "quad"].includes(m.type)).map((m) => {
      const q = { id: String(m.id || ""), type: m.type, on: m.on !== false, reduce: num(m.reduce, 1, 0, 1), invert: !!m.invert };
      if (m.type === "quad") q.pts = Array.isArray(m.pts) && m.pts.length === 4 ? m.pts.map((p) => [num(p && p[0], 0, -1.5, 1.5), num(p && p[1], 0, -1.5, 1.5)]) : [[-.5, .5], [.5, .5], [.5, -.5], [-.5, -.5]];
      else { q.x = num(m.x, 0, -1.5, 1.5); q.y = num(m.y, 0, -1.5, 1.5); q.w = num(m.w, 0.5, 0.01, 4); q.h = num(m.h, 0.5, 0.01, 4); }
      return q;
    });
    for (const k of ["calR", "calG", "calB"]) r[k] = d[k].map((v, i) => num(Array.isArray(o[k]) ? o[k][i] : v, v, 0, 1));
    r.colorShift = Math.round(num(o.colorShift, 0, -12, 12));
    r.pps = Math.round(num(o.pps, d.pps, 1000, 100000)); r.maxPoints = Math.round(num(o.maxPoints, d.maxPoints, 100, 16000));
    r.spacing = num(o.spacing, d.spacing, 0.004, 0.08); r.blank = Math.round(num(o.blank, d.blank, 0, 16));
    r.dwell = Math.round(num(o.dwell, d.dwell, 0, 12)); r.corner = Math.round(num(o.corner, d.corner, 0, 12));
    return r;
  }
  // the settings buildPoints needs
  const scanOpts = (o) => ({ spacing: o.spacing, anchorBlank: o.blank, anchorLit: o.dwell, cornerDwell: o.corner, maxPoints: o.maxPoints });

  // ---------- warp mesh ----------
  function bilinear(grid, n, x, y) {
    const u = (x + 1) / 2 * (n - 1), v = (1 - y) / 2 * (n - 1);
    const i = clamp(Math.floor(u), 0, n - 2), j = clamp(Math.floor(v), 0, n - 2), fu = u - i, fv = v - j;   // outside: extrapolate the edge cell
    const a = grid[j * n + i], b = grid[j * n + i + 1], c = grid[(j + 1) * n + i], d = grid[(j + 1) * n + i + 1];
    return [(a[0] * (1 - fu) + b[0] * fu) * (1 - fv) + (c[0] * (1 - fu) + d[0] * fu) * fv,
            (a[1] * (1 - fu) + b[1] * fu) * (1 - fv) + (c[1] * (1 - fu) + d[1] * fu) * fv];
  }
  // true perspective: map the unit square onto a convex quad (for flat surfaces seen at an angle)
  function homography(grid) {
    const [p0, p1, p3, p2] = grid;                       // grid order is TL TR BL BR
    const x0 = p0[0], y0 = p0[1], x1 = p1[0], y1 = p1[1], x2 = p2[0], y2 = p2[1], x3 = p3[0], y3 = p3[1];
    const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1; if (Math.abs(den) < 1e-9) return null;
    const g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dx3 * dy1) / den;
    const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
    return (x, y) => { const u = (x + 1) / 2, v = (1 - y) / 2, w = g * u + h * v + 1; if (w < 0.05) return null; return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w]; };
  }
  function isConvex(grid) {
    const q = [grid[0], grid[1], grid[3], grid[2]]; let sign = 0;
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const s = Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])); if (!s) return false; if (sign && s !== sign) return false; sign = s; }
    return true;
  }
  // keep the current shape when the number of mesh points changes
  function resizeGrid(o, n) {
    const old = o.grid, m = o.gridN, H = o.persp && m === 2 && isConvex(old) ? homography(old) : null;
    return identityGrid(n).map(([x, y]) => (H && H(x, y)) || bilinear(old, m, x, y));
  }

  // returns field -> field function for one zone's geometry
  function geometry(o) {
    const cs = Math.cos(o.rot * Math.PI / 180), sn = Math.sin(o.rot * Math.PI / 180);
    const isId = o.grid.every((p, i) => { const q = identityGrid(o.gridN)[i]; return Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9; });
    const H = !isId && o.persp && o.gridN === 2 && isConvex(o.grid) ? homography(o.grid) : null;
    return (x, y) => {
      if (o.swap) { const t = x; x = y; y = t; }
      if (o.flipX) x = -x; if (o.flipY) y = -y;
      const bx = x * (1 + o.bowX * 0.5 * (1 - y * y)), by = y * (1 + o.bowY * 0.5 * (1 - x * x));
      const sx = bx + o.shearX * by, sy = by + o.shearY * bx;
      let px = sx * (1 + o.keyX * 0.5 * sy), py = sy * (1 + o.keyY * 0.5 * sx);
      px *= o.sizeX; py *= o.sizeY;
      let rx = px * cs - py * sn + o.posX, ry = px * sn + py * cs + o.posY;
      if (isId) return [rx, ry];
      const h = H && H(rx, ry); return h || bilinear(o.grid, o.gridN, rx, ry);
    };
  }

  // ---------- masks ----------
  function inPoly(pts, x, y) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function inMask(m, x, y) {
    if (m.type === "quad") return inPoly(m.pts, x, y);
    const dx = (x - m.x) / (m.w / 2), dy = (y - m.y) / (m.h / 2);
    return m.type === "ellipse" ? dx * dx + dy * dy <= 1 : Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
  }
  // how much of the light is left at a position (1 = untouched, 0 = blocked)
  function passAt(masks, x, y) {
    let k = 1;
    for (const m of masks) { if (!m.on) continue; if (inMask(m, x, y) !== m.invert) k = Math.min(k, 1 - m.reduce); }
    return k;
  }
  // the darkest spot along the move from the previous point, so a beam never crosses a mask lit
  function passAlong(masks, a, b) {
    let k = passAt(masks, b.x, b.y);
    if (!a) return k;
    const n = Math.min(256, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.004));
    for (let i = 0; i < n && k > 0; i++) k = Math.min(k, passAt(masks, a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n));
    return k;
  }

  // ---------- colour ----------
  function calibrate(v, curve) {
    if (v <= 0) return 0;                                 // off stays off
    const u = Math.min(1, v / 255); let i = 0; while (i < 3 && u > CAL_IN[i + 1]) i++;
    return Math.round(255 * (curve[i] + (curve[i + 1] - curve[i]) * (u - CAL_IN[i]) / 0.25));
  }

  /* points: [{x,y,r,g,b,blank}] in content space -> what the DAC should receive. */
  function apply(points, o) {
    if (o.mute || !points.length) return [];
    const geo = geometry(o), masks = o.masks.filter((m) => m.on);
    const out = points.map((p) => { const [x, y] = geo(p.x, p.y); return p.blank ? { x, y, blank: true } : { x, y, r: p.r, g: p.g, b: p.b }; });
    const n = out.length, block = (p) => { p.blank = true; delete p.r; delete p.g; delete p.b; };
    const dimTo = (p, k) => { if (k <= 0.001) block(p); else if (k < 1) { p.r = Math.round(p.r * k); p.g = Math.round(p.g * k); p.b = Math.round(p.b * k); } };
    if (masks.length) for (let i = 0; i < n; i++) if (!out[i].blank) dimTo(out[i], passAlong(masks, out[i - 1], out[i]));
    for (const p of out) if (!p.blank) {
      p.r = Math.round(calibrate(p.r, o.calR) * o.bright); p.g = Math.round(calibrate(p.g, o.calG) * o.bright); p.b = Math.round(calibrate(p.b, o.calB) * o.bright);
      if (p.r + p.g + p.b === 0) block(p);
    }
    if (o.colorShift) {                                   // lasers switch faster than mirrors move: slide colour against position
      const col = out.map((p) => [p.blank, p.r, p.g, p.b]);
      for (let i = 0; i < n; i++) { const [blank, r, g, b] = col[((i - o.colorShift) % n + n) % n], p = out[i];
        if (blank) block(p); else { delete p.blank; p.r = r; p.g = g; p.b = b; }
        if (!p.blank && masks.length && passAt(masks, p.x, p.y) <= 0.001) block(p); }
    }
    for (const p of out) if (Math.abs(p.x) > 1.0001 || Math.abs(p.y) > 1.0001) {   // blank, don't pile light on the edge
      block(p); p.x = clamp(p.x, -1, 1); p.y = clamp(p.y, -1, 1); }
    return out;
  }

  // ---------- test patterns (drawn in content space, then mapped like a show) ----------
  const G = [0, 255, 0], W = [255, 255, 255], R = [255, 0, 0], B = [0, 0, 255];
  const e = 0.98;                                          // a hair inside the edge
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const circle = (r, cx, cy) => Array.from({ length: 73 }, (_, i) => { const a = i / 72 * 2 * Math.PI; return [(cx || 0) + Math.cos(a) * r, (cy || 0) + Math.sin(a) * r]; });
  const marker = [[[-.75, .5], [-.75, .8], [-.55, .8]], [[-.75, .66], [-.62, .66]]];   // an "F": shows flips and swaps
  const TESTS = {
    "Outline + cross": () => [[rect(-e, -e, e, e), G], [[[-e, -e], [e, e]], G], [[[-e, e], [e, -e]], G], ...marker.map((p) => [p, W])],
    "Grid": () => { const out = []; for (let i = 0; i <= 4; i++) { const v = -e + i * e / 2; out.push([[[v, -e], [v, e]], G], [[[-e, v], [e, v]], G]); } return out.concat(marker.map((p) => [p, W])); },
    "Registration": () => [[circle(.9), B], [circle(.45), G], [[[-e, 0], [e, 0]], R], [[[0, -e], [0, e]], R], [rect(-e, -e, e, e), W], ...marker.map((p) => [p, W])],
    "Calibration red": () => calLines(0), "Calibration green": () => calLines(1), "Calibration blue": () => calLines(2), "Calibration white": () => calLines(3),
  };
  function calLines(ch) {                                  // four lines at 100/75/50/25 %
    return [1, .75, .5, .25].map((k, i) => { const v = Math.round(255 * k), c = ch === 3 ? [v, v, v] : [0, 0, 0].map((_, j) => (j === ch ? v : 0));
      return [[[-.7, .45 - i * .3], [.7, .45 - i * .3]], c]; });
  }
  const testPaths = (name) => (TESTS[name] ? TESTS[name]().map(([pts, color]) => ({ color, pts: pts.map((p) => p.slice()) })) : []);

  const API = { DEFAULTS, norm, scanOpts, identityGrid, resizeGrid, geometry, bilinear, isConvex, inMask, passAt, calibrate, apply,
    TESTS: Object.keys(TESTS), testPaths, GRIDS };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LaserMap = API;
})(this);
