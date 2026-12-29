"use strict";
/* Laser timeline engine (pure, no DOM — unit-testable).
 * An "entry" is one animatable laser clip (text or imported art) assigned to a
 * zone. This module turns entries + a time t into coloured laser point streams
 * per zone. Pipeline per entry at time t:
 *   base content paths  ->  effect (wave/wiggle/glitch/scroll/typewriter)
 *                       ->  2D/3D projection  ->  keyframed transform
 *                       ->  points (resample + blanking + corner dwell + order)
 * Coordinates: content space is centred on 0 (~unit); output is field space
 * x,y in [-1,1], y up. */

(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TAU = Math.PI * 2;

  // ---- geometry ----
  function rdp(pts, tol) {
    if (pts.length < 3 || tol <= 0) return pts;
    const d2 = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = clamp(t, 0, 1);
      const ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1]; return ex * ex + ey * ey; };
    const keep = new Array(pts.length).fill(false); keep[0] = keep[pts.length - 1] = true;
    const st = [[0, pts.length - 1]], t2 = tol * tol;
    while (st.length) { const [i, j] = st.pop(); let md = 0, mi = -1;
      for (let k = i + 1; k < j; k++) { const d = d2(pts[k], pts[i], pts[j]); if (d > md) { md = d; mi = k; } }
      if (md > t2 && mi > 0) { keep[mi] = true; st.push([i, mi], [mi, j]); } }
    return pts.filter((_, i) => keep[i]);
  }
  function resample(pts, step) {
    if (pts.length < 2 || step <= 0) return pts;
    const out = [pts[0]]; let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      let a = out[out.length - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], seg = Math.hypot(dx, dy);
      while (acc + seg >= step && seg > 1e-9) {
        const t = (step - acc) / seg, nx = a[0] + dx * t, ny = a[1] + dy * t;
        out.push([nx, ny]); a = [nx, ny]; dx = b[0] - a[0]; dy = b[1] - a[1]; seg = Math.hypot(dx, dy); acc = 0;
      }
      acc += seg;
    }
    out.push(pts[pts.length - 1]); return out;
  }
  function bbox(paths) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of paths) for (const q of p.pts) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }
  function normalizeCentered(paths) {            // fit longest dim to 1, centre on origin, y up
    if (!paths.length) return paths;
    const b = bbox(paths), m = Math.max(b.w, b.h) || 1;
    return paths.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => [(x - b.x0 - b.w / 2) / m, -((y - b.y0 - b.h / 2) / m)]) }));
  }
  function orderPaths(paths) {
    if (paths.length < 2) return paths;
    const used = new Array(paths.length).fill(false), out = []; let pos = paths[0].pts[0];
    for (let n = 0; n < paths.length; n++) {
      let bi = -1, bd = 1e9;
      for (let i = 0; i < paths.length; i++) { if (used[i]) continue;
        const s = paths[i].pts[0], e = paths[i].pts[paths[i].pts.length - 1];
        const d = Math.min(Math.hypot(s[0] - pos[0], s[1] - pos[1]), Math.hypot(e[0] - pos[0], e[1] - pos[1]));
        if (d < bd) { bd = d; bi = i; } }
      used[bi] = true; let p = paths[bi];
      const e = p.pts[p.pts.length - 1], s = p.pts[0];
      if (Math.hypot(e[0] - pos[0], e[1] - pos[1]) < Math.hypot(s[0] - pos[0], s[1] - pos[1])) p = { ...p, pts: p.pts.slice().reverse() };
      out.push(p); pos = p.pts[p.pts.length - 1];
    }
    return out;
  }

  // ---- deterministic pseudo-noise (for wiggle/glitch) ----
  function hash(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }       // 0..1
  function snoise(n) { return hash(n) * 2 - 1; }                                                           // -1..1

  // ---- effects (content space, time-parametric) ----
  function applyEffect(paths, entry, lt) {        // lt = local time within entry (seconds)
    const e = entry.effect || "none";
    if (e === "none") return paths;
    const amp = entry.effAmp != null ? entry.effAmp : 0.15;
    const freq = entry.effFreq != null ? entry.effFreq : 2;
    const spd = entry.effSpeed != null ? entry.effSpeed : 1;
    const b = bbox(paths), w = b.w || 1;
    if (e === "wave")
      return paths.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => [x, y + amp * Math.sin(freq * (x / w) * TAU + spd * lt * TAU)]) }));
    if (e === "wiggle")
      return paths.map((p, pi) => ({ color: p.color, pts: p.pts.map(([x, y], qi) => {
        const seed = pi * 7.3 + qi * 1.1, ph = spd * lt * 3;
        return [x + amp * 0.5 * snoise(seed + ph), y + amp * 0.5 * snoise(seed + 50 + ph)]; }) }));
    if (e === "glitch") {
      const step = Math.max(1, Math.floor(spd * lt * 8));                // changes a few times/sec
      return paths.map((p, pi) => {
        const band = Math.floor((p.pts[0][1] - b.y0) / (b.h || 1) * 6);
        const k = hash(band * 13 + step * 2.7);
        if (k > 0.82) return { color: p.color, pts: [], blankWhole: true };   // drop band
        const dx = (hash(band * 5 + step) * 2 - 1) * amp;
        return { color: p.color, pts: p.pts.map(([x, y]) => [x + dx, y]) };
      }).filter((p) => p.pts.length);
    }
    if (e === "scroll") {
      const span = (b.w || 1) + 2;                 // marquee across field, wraps
      let dx = -((spd * lt) % span);
      return paths.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => [x + dx + span / 2, y]) }));
    }
    if (e === "typewriter") {
      const dur = Math.max(0.1, (entry.tEnd - entry.tStart) * 0.6);
      const show = clamp(lt / dur, 0, 1), n = Math.max(1, Math.round(show * paths.length));
      return paths.slice(0, n);
    }
    return paths;
  }

  // ---- 2D / 3D projection ----
  function apply3D(paths, entry, lt) {
    if ((entry.mode3d || "2d") !== "3d") return paths;
    const depth = entry.depth != null ? entry.depth : 0.25;
    const tilt = (entry.tilt != null ? entry.tilt : 25) * Math.PI / 180;
    const spin = entry.spin ? (entry.spinSpeed != null ? entry.spinSpeed : 0.4) * lt * TAU : 0;
    const a = tilt + spin, ca = Math.cos(a), sa = Math.sin(a), focal = 3;
    const proj = (x, y, z) => { const xr = x * ca + z * sa, zr = -x * sa + z * ca, p = focal / (focal - zr); return [xr * p, y * p]; };
    const out = [];
    const back = paths.map((p) => ({ color: scaleColor(p.color, 0.5), pts: p.pts.map(([x, y]) => proj(x, y, -depth)) }));
    const front = paths.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => proj(x, y, 0)) }));
    for (const p of back) out.push(p);
    // extrude connectors at stroke endpoints
    for (const p of paths) {
      for (const [x, y] of [p.pts[0], p.pts[p.pts.length - 1]])
        out.push({ color: scaleColor(p.color, 0.7), pts: [proj(x, y, 0), proj(x, y, -depth)] });
    }
    for (const p of front) out.push(p);
    return out;
  }
  function scaleColor(c, k) { return c ? [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k)] : c; }

  // ---- keyframed transform ----
  function interpKeys(entry, t) {
    const base = entry.base || {};
    const d = { x: base.x || 0, y: base.y || 0, scale: base.scale != null ? base.scale : 0.6,
      rot: base.rot || 0, dim: base.dim != null ? base.dim : 1, color: entry.color || [0, 255, 100] };
    const ks = entry.keys || [];
    if (!ks.length) return d;
    const s = ks.slice().sort((a, b) => a.t - b.t);
    if (t <= s[0].t) return mergeKey(d, s[0].v);
    if (t >= s[s.length - 1].t) return mergeKey(d, s[s.length - 1].v);
    let i = 0; while (i < s.length - 1 && s[i + 1].t < t) i++;
    const a = s[i], b = s[i + 1], k = (t - a.t) / Math.max(1e-6, b.t - a.t);
    const va = mergeKey(d, a.v), vb = mergeKey(d, b.v), lerp = (p, q) => p + (q - p) * k;
    return { x: lerp(va.x, vb.x), y: lerp(va.y, vb.y), scale: lerp(va.scale, vb.scale),
      rot: lerp(va.rot, vb.rot), dim: lerp(va.dim, vb.dim),
      color: [Math.round(lerp(va.color[0], vb.color[0])), Math.round(lerp(va.color[1], vb.color[1])), Math.round(lerp(va.color[2], vb.color[2]))] };
  }
  function mergeKey(d, v) { v = v || {}; return { x: v.x != null ? v.x : d.x, y: v.y != null ? v.y : d.y,
    scale: v.scale != null ? v.scale : d.scale, rot: v.rot != null ? v.rot : d.rot,
    dim: v.dim != null ? v.dim : d.dim, color: v.color || d.color }; }

  // cut a polyline at the edge of the field (clamping would pile the beam into a bright line there)
  function clipPath(pts) {
    const out = []; let cur = [];
    for (let i = 1; i < pts.length; i++) {
      const x0 = pts[i - 1][0], y0 = pts[i - 1][1], dx = pts[i][0] - x0, dy = pts[i][1] - y0;
      let a = 0, b = 1;
      for (const [p, q] of [[-dx, x0 + 1], [dx, 1 - x0], [-dy, y0 + 1], [dy, 1 - y0]]) {
        if (p === 0) { if (q < 0) b = -1; }
        else if (p < 0) a = Math.max(a, q / p); else b = Math.min(b, q / p);
      }
      if (a > b) continue;                                  // segment entirely outside
      if (!cur.length || a > 0) { if (cur.length > 1) out.push(cur); cur = [[x0 + dx * a, y0 + dy * a]]; }
      cur.push([x0 + dx * b, y0 + dy * b]);
      if (b < 1) { out.push(cur); cur = []; }
    }
    if (cur.length > 1) out.push(cur);
    return out;
  }

  // ---- entry -> coloured field paths at absolute time t ----
  function entryPaths(entry, t) {
    if (t < entry.tStart || t >= entry.tEnd) return [];
    const lt = t - entry.tStart;
    // imported ILDA animation: pick the source frame for this local time
    let src = entry.rawPaths || [];
    if (entry.frames && entry.frames.length) {
      const nf = entry.frames.length;
      let idx;
      if (entry.animFps && entry.animFps > 0) idx = Math.floor(lt * entry.animFps) % nf;     // loop at source fps
      else { const dur = Math.max(0.001, entry.tEnd - entry.tStart); idx = Math.min(nf - 1, Math.floor(lt / dur * nf)); }
      src = entry.frames[idx] || [];
    }
    let paths = src.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => [x, y]) }));
    if (!paths.length) return [];
    paths = applyEffect(paths, entry, lt);
    paths = apply3D(paths, entry, lt);
    const tr = interpKeys(entry, t), cs = Math.cos(tr.rot * Math.PI / 180), sn = Math.sin(tr.rot * Math.PI / 180);
    const dim = tr.dim, baseCol = tr.color;
    return paths.flatMap((p) => {
      const color = p.color ? scaleColor(p.color, dim) : scaleColor(baseCol, dim);
      const moved = p.pts.map(([x, y]) => [(x * cs - y * sn) * tr.scale + tr.x, (x * sn + y * cs) * tr.scale + tr.y]);
      return clipPath(moved).map((pts) => ({ color, pts }));
    });
  }

  // angle (radians) of the turn at interior point i of a polyline (0 = straight)
  function turnAngle(pts, i) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy); if (lu < 1e-9 || lv < 1e-9) return 0;
    let d = (ux * vx + uy * vy) / (lu * lv); d = clamp(d, -1, 1); return Math.acos(d);
  }

  // ---- coloured paths -> laser point stream (galvo-aware optimizer) ----
  // Technique (re-implemented, not copied) after brendan-w/lzr's optimizer:
  // anchor points at path ends, corner dwell on sharp interior angles, and
  // INTERPOLATED blanking travel (coarser spacing) between separate paths.
  function buildPoints(paths, opts) {
    opts = opts || {};
    const spacing = opts.spacing != null ? opts.spacing : 0.012;
    const simp = opts.simplify != null ? opts.simplify : 0.004;
    // accept old names (blank/dwell) + new ones
    const anchorBlank = opts.anchorBlank != null ? opts.anchorBlank : (opts.blank != null ? opts.blank : 2);
    const anchorLit = opts.anchorLit != null ? opts.anchorLit : (opts.dwell != null ? opts.dwell : 1);
    const cornerDwell = opts.cornerDwell != null ? opts.cornerDwell : 2;
    const cornerAngle = (opts.cornerAngle != null ? opts.cornerAngle : 40) * Math.PI / 180;
    const blankSpacing = opts.blankSpacing != null ? opts.blankSpacing : 0.08;   // coarser than lit
    const maxP = opts.maxPoints || 3000;
    let ps = paths.map((p) => ({ color: p.color, pts: resample(rdp(p.pts, simp), spacing) })).filter((p) => p.pts.length > 1);
    if (opts.order !== false) ps = orderPaths(ps);
    for (let pass = 0; pass < 2; pass++) {
      const out = []; let prev = null;
      for (const p of ps) {
        const c = p.color || [0, 255, 100], s = p.pts[0], e = p.pts[p.pts.length - 1];
        // blanking travel: interpolate from previous path's end to this start
        if (prev) { const dist = Math.hypot(s[0] - prev[0], s[1] - prev[1]), steps = Math.max(1, Math.round(dist / blankSpacing));
          for (let i = 1; i <= steps; i++) { const t = i / steps; out.push({ x: prev[0] + (s[0] - prev[0]) * t, y: prev[1] + (s[1] - prev[1]) * t, blank: true }); }
        }
        for (let i = 0; i < anchorBlank; i++) out.push({ x: s[0], y: s[1], blank: true });     // settle blanked
        for (let i = 0; i < anchorLit; i++) out.push({ x: s[0], y: s[1], r: c[0], g: c[1], b: c[2] });  // lit anchor
        for (let j = 0; j < p.pts.length; j++) { const q = p.pts[j];
          out.push({ x: q[0], y: q[1], r: c[0], g: c[1], b: c[2] });
          if (j > 0 && j < p.pts.length - 1 && turnAngle(p.pts, j) > cornerAngle)   // dwell on sharp corners
            for (let k = 0; k < cornerDwell; k++) out.push({ x: q[0], y: q[1], r: c[0], g: c[1], b: c[2] });
        }
        for (let i = 0; i < anchorLit; i++) out.push({ x: e[0], y: e[1], r: c[0], g: c[1], b: c[2] });  // lit anchor
        prev = e;
      }
      if (out.length <= maxP || pass === 1) return out;
      ps = ps.map((p) => ({ color: p.color, pts: resample(p.pts, spacing * out.length / maxP * 1.05) })).filter((p) => p.pts.length > 1);
    }
    return [];
  }

  // ---- composite all entries at time t, grouped by zone -> {zoneId: points} ----
  function compositeAt(entries, t, opts) {
    const byZone = {};
    for (const en of entries) {
      if (en.enabled === false) continue;
      const fps = entryPaths(en, t);
      if (!fps.length) continue;
      (byZone[en.zone || "z1"] = byZone[en.zone || "z1"] || []).push(...fps);
    }
    const out = {};
    for (const z in byZone) out[z] = buildPoints(byZone[z], opts);
    return out;
  }

  // ---- render an entry/zone across the whole timeline into ILDA frames ----
  function renderZoneFrames(entries, zoneId, dur, fps, opts) {
    const n = Math.max(1, Math.round(dur * fps)), frames = [];
    for (let i = 0; i < n; i++) {
      const t = i / fps;
      const zpaths = [];
      for (const en of entries) { if (en.enabled === false || (en.zone || "z1") !== zoneId) continue;
        zpaths.push(...entryPaths(en, t)); }
      frames.push(buildPoints(zpaths, opts));
    }
    return frames;
  }

  const API = { rdp, resample, bbox, normalizeCentered, orderPaths, applyEffect, apply3D, clipPath,
    interpKeys, entryPaths, buildPoints, compositeAt, renderZoneFrames,
    EFFECTS: ["none", "wave", "wiggle", "glitch", "scroll", "typewriter"] };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LaserEngine = API;
})(this);
