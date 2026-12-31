// Turns a picture or logo into a drawing for the projector: shapes of [x, y] in the
// -400..400 drawing space (y up), each in one of the seven laser colours.
// Pure functions on RGBA pixels, so they run in the browser and in the tests.
(function () {
  "use strict";

  // 1 red, 2 green, 3 blue, 4 yellow, 5 cyan, 6 purple, 7 white
  function laserColour(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 70 || (max - min) / max < 0.3) return 7;       // ink, grey and white: black cannot be projected
    const d = max - min;
    let h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
    h = (h * 60 + 360) % 360;
    return h < 25 || h >= 330 ? 1 : h < 75 ? 4 : h < 160 ? 2 : h < 200 ? 5 : h < 255 ? 3 : 6;
  }

  // Which pixels are part of the picture: not see-through, and unlike the background
  // (taken from the edge of the image).
  function foreground(data, w, h, threshold) {
    const edge = [];
    for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y++) edge.push(y * w, y * w + w - 1);
    const solid = edge.filter((i) => data[i * 4 + 3] > 127);
    const median = (c) => { const v = solid.map((i) => data[i * 4 + c]).sort((a, b) => a - b); return v[v.length >> 1]; };
    const bg = solid.length > edge.length / 2 ? [median(0), median(1), median(2)] : null;   // else: a cut-out logo
    // how far each pixel is from the background
    const far = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] <= 127) continue;
      far[i] = bg ? Math.hypot(data[i * 4] - bg[0], data[i * 4 + 1] - bg[1], data[i * 4 + 2] - bg[2]) : 442;
    }
    const mask = new Uint8Array(w * h), limit = Math.max(8, threshold * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (far[i] <= limit) continue;
      // a soft edge pixel, less than half as strong as its neighbour, is not part of the shape
      let top = 0;
      for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) top = Math.max(top, far[b * w + a]);
      if (far[i] >= top / 2) mask[i] = 1;
    }
    return mask;
  }

  // Closed loops around the filled areas and their holes (marching squares).
  function outlines(mask, w, h) {
    const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
    const next = new Map(), key = (p) => p[0] * 2 + "," + p[1] * 2;
    const add = (a, b) => { const k = key(a); if (!next.has(k)) next.set(k, []); next.get(k).push({ a, b }); };
    for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
      const tl = at(x, y), tr = at(x + 1, y), br = at(x + 1, y + 1), bl = at(x, y + 1);
      const c = tl * 8 + tr * 4 + br * 2 + bl;
      if (c === 0 || c === 15) continue;
      const T = [x + 0.5, y], R = [x + 1, y + 0.5], B = [x + 0.5, y + 1], Lf = [x, y + 0.5];
      // each segment keeps the filled side on the same hand, so segments chain head to tail
      const seg = { 1: [[B, Lf]], 2: [[R, B]], 3: [[R, Lf]], 4: [[T, R]], 5: [[T, R], [B, Lf]], 6: [[T, B]], 7: [[T, Lf]],
        8: [[Lf, T]], 9: [[B, T]], 10: [[Lf, T], [R, B]], 11: [[R, T]], 12: [[Lf, R]], 13: [[B, R]], 14: [[Lf, B]] }[c];
      for (const [a, b] of seg) add(a, b);
    }
    const loops = [];
    for (const list of next.values()) while (list.length) {
      const first = list.pop(), loop = [first.a, first.b];
      for (;;) {
        const l = next.get(key(loop[loop.length - 1]));
        if (!l || !l.length) break;
        loop.push(l.pop().b);
      }
      loops.push(loop);
    }
    return loops;
  }

  // One-pixel-wide centre lines (Zhang-Suen thinning), for drawings made of strokes.
  function thin(mask, w, h) {
    const m = mask.slice(), at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? m[y * w + x] : 0);
    for (let changed = true; changed; ) {
      changed = false;
      for (let pass = 0; pass < 2; pass++) {
        const drop = [];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          if (!m[y * w + x]) continue;
          const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
          const n = p.reduce((a, v) => a + v, 0);
          let turns = 0; for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) turns++;
          if (n < 2 || n > 6 || turns !== 1) continue;
          if (pass === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
          drop.push(y * w + x);
        }
        for (const i of drop) m[i] = 0;
        if (drop.length) changed = true;
      }
    }
    return m;
  }

  function centrelines(mask, w, h) {
    const m = thin(mask, w, h);
    const near = (i) => {
      const x = i % w, y = (i / w) | 0, out = [];
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]]) {
        const a = x + dx, b = y + dy;
        if (a < 0 || b < 0 || a >= w || b >= h || !m[b * w + a]) continue;
        if (dx && dy && (m[y * w + a] || m[b * w + x])) continue;   // a corner step that two straight steps already cover
        out.push(b * w + a);
      }
      return out;
    };
    const used = new Set(), edge = (a, b) => (a < b ? a + ":" + b : b + ":" + a), paths = [];
    const walk = (start) => {
      for (;;) {
        let i = start; const path = [[i % w, (i / w) | 0]];
        for (;;) {
          const j = near(i).find((n) => !used.has(edge(i, n)));
          if (j === undefined) break;
          used.add(edge(i, j)); i = j; path.push([i % w, (i / w) | 0]);
        }
        if (path.length < 2) return;
        paths.push(path);
      }
    };
    const on = []; for (let i = 0; i < w * h; i++) if (m[i]) on.push(i);
    for (const i of on) if (near(i).length === 1) walk(i);      // from the loose ends first
    for (const i of on) if (near(i).length > 2) walk(i);
    for (const i of on) walk(i);                                // what is left is rings
    return paths;
  }

  // Ramer-Douglas-Peucker; a closed loop is cut at its far side first.
  function reduce(pts, eps) {
    if (pts.length < 3) return pts.slice();
    const a = pts[0], z = pts[pts.length - 1];
    if (a[0] === z[0] && a[1] === z[1]) {
      let far = 1, best = -1;
      for (let i = 1; i < pts.length - 1; i++) { const d = Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]); if (d > best) { best = d; far = i; } }
      return reduce(pts.slice(0, far + 1), eps).concat(reduce(pts.slice(far), eps).slice(1));
    }
    let far = 0, best = eps;
    const dx = z[0] - a[0], dy = z[1] - a[1], len = Math.hypot(dx, dy) || 1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs(dy * (pts[i][0] - a[0]) - dx * (pts[i][1] - a[1])) / len;
      if (d > best) { best = d; far = i; }
    }
    return far ? reduce(pts.slice(0, far + 1), eps).concat(reduce(pts.slice(far), eps).slice(1)) : [a, z];
  }
  const length = (p) => p.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

  // Draw each piece after the one that ends nearest, so the beam travels less in the dark.
  function nearestFirst(shapes) {
    const left = shapes.slice(), out = [];
    let at = [-400, 400];
    while (left.length) {
      let best = 0, back = false, d = Infinity;
      left.forEach((s, i) => {
        const a = s.pts[0], z = s.pts[s.pts.length - 1];
        const da = Math.hypot(a[0] - at[0], a[1] - at[1]), dz = Math.hypot(z[0] - at[0], z[1] - at[1]);
        if (da < d) { d = da; best = i; back = false; }
        if (dz < d) { d = dz; best = i; back = true; }
      });
      const s = left.splice(best, 1)[0];
      if (back) s.pts.reverse();
      out.push(s); at = s.pts[s.pts.length - 1];
    }
    return out;
  }

  // opts: { mode: "outline" | "line", colour: 0 keeps the picture's colours or 1-7,
  //         threshold: 0-100, points: the most points to use }
  function traceImage(data, w, h, opts) {
    const o = Object.assign({ mode: "outline", colour: 0, threshold: 25, points: 400 }, opts || {});
    const mask = foreground(data, w, h, o.threshold), masks = new Map();
    for (let i = 0; i < w * h; i++) {
      if (!mask[i]) continue;
      const c = o.colour || laserColour(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      if (!masks.has(c)) masks.set(c, new Uint8Array(w * h));
      masks.get(c)[i] = 1;
    }
    let paths = [];
    for (const [colour, m] of masks) {
      // a few stray pixels of a colour are the soft edge between two others, not part of the picture
      let n = 0; for (let i = 0; i < m.length; i++) n += m[i];
      if (n < w * h * 0.001) continue;
      const found = o.mode === "line" ? centrelines(m, w, h) : outlines(m, w, h);
      for (const p of found) paths.push({ colour, pts: p, len: length(p) });
    }
    const speck = Math.hypot(w, h) * 0.02;
    paths = paths.filter((p) => p.len >= speck);
    if (!paths.length) return { shapes: [], points: 0, dropped: 0 };

    const xs = [], ys = [];
    for (const p of paths) for (const [x, y] of p.pts) { xs.push(x); ys.push(y); }
    const x0 = xs.reduce((a, v) => Math.min(a, v)), x1 = xs.reduce((a, v) => Math.max(a, v));
    const y0 = ys.reduce((a, v) => Math.min(a, v)), y1 = ys.reduce((a, v) => Math.max(a, v));
    const k = 720 / Math.max(1, x1 - x0, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    for (const p of paths) { p.pts = p.pts.map(([x, y]) => [(x - cx) * k, (cy - y) * k]); p.len *= k; }

    // coarsen until it fits, then leave out the shortest pieces
    let eps = 3, made = [];
    const count = () => made.reduce((a, p) => a + p.pts.length, 0);
    for (;;) {
      made = paths.map((p) => ({ colour: p.colour, len: p.len, pts: reduce(p.pts, eps) }));
      if (count() <= o.points || eps > 14) break;
      eps *= 1.3;
    }
    let dropped = 0;
    made.sort((a, b) => b.len - a.len);
    while (made.length > 1 && count() > o.points) { made.pop(); dropped++; }
    const shapes = nearestFirst(made.map((p) => ({ colour: p.colour, pts: p.pts.map(([x, y]) => [Math.round(x), Math.round(y)]) }))
      .filter((s) => s.pts.length > 1));
    return { shapes, points: shapes.reduce((a, s) => a + s.pts.length, 0), dropped };
  }

  // A saved drawing is read back from a file anyone could have edited.
  function readDrawing(text) {
    let d; try { d = JSON.parse(text); } catch (e) { throw new Error("That file is not a drawing."); }
    if (!d || d.kind !== "wli-drawing" || !Array.isArray(d.shapes)) throw new Error("That file is not a drawing.");
    const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || 0));
    const shapes = d.shapes.slice(0, 660).map((s) => ({
      colour: num(s && s.colour, 1, 7),
      group: s && typeof s.group === "string" ? s.group.slice(0, 40) : undefined,
      pts: (s && Array.isArray(s.pts) ? s.pts.slice(0, 2000) : []).filter(Array.isArray).map((p) => [num(p[0], -400, 400), num(p[1], -400, 400)]),
    })).filter((s) => s.pts.length);
    const fx = {};
    if (d.fx && typeof d.fx === "object") for (const k of Object.keys(d.fx).slice(0, 20)) if (/^[a-z]+$/i.test(k)) fx[k] = num(d.fx[k], 0, 255);
    return { name: String(d.name || "Drawing").slice(0, 40), shapes, fx, pointTime: d.pointTime != null ? num(d.pointTime, 0, 100) : 50 };
  }
  const writeDrawing = (d) => JSON.stringify({ kind: "wli-drawing", version: 1, name: d.name, shapes: d.shapes, fx: d.fx || {}, pointTime: d.pointTime });

  const API = { laserColour, foreground, outlines, centrelines, reduce, traceImage, readDrawing, writeDrawing };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LightElfTrace = API;
})();
