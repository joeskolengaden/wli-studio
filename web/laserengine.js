"use strict";
/* Laser timeline engine (pure, no DOM — unit-testable).
 * An "entry" is one animatable laser clip (text or imported art) assigned to a
 * one or more zones. This module turns entries + a time t into coloured laser
 * point streams per zone. Pipeline:
 *   clip content  ->  effect stack (laserfx.js)  ->  2D/3D projection
 *                 ->  keyframed transform + modulators + fades
 *                 ->  routing (which zones, delay/chase/mirror)
 *                 ->  points (resample + blanking + corner dwell + order)
 *                 ->  projector mapping (lasermap.js)
 * Coordinates: content space is centred on 0 (~unit); output is field space
 * x,y in [-1,1], y up. */

(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TAU = Math.PI * 2;
  const FX = typeof module !== "undefined" && module.exports ? require("./laserfx.js") : root.LaserFX;
  const MAP = typeof module !== "undefined" && module.exports ? require("./lasermap.js") : root.LaserMap;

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
  // Nearest-first drawing order. A closed outline can be entered at any of its points, so it starts
  // at the one nearest the beam; an open stroke is drawn from whichever end is nearer.
  function orderPaths(paths) {
    if (paths.length < 2) return paths;
    const used = new Array(paths.length).fill(false), out = []; let pos = paths[0].pts[0];
    const gap = (q) => Math.hypot(q[0] - pos[0], q[1] - pos[1]);
    const closed = paths.map((p) => { const a = p.pts[0], b = p.pts[p.pts.length - 1]; return p.pts.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.002; });
    for (let n = 0; n < paths.length; n++) {
      let bi = -1, bd = 1e9, bk = 0;
      for (let i = 0; i < paths.length; i++) { if (used[i]) continue;
        const pts = paths[i].pts, last = pts.length - 1;
        if (closed[i]) { const hop = Math.max(1, Math.floor(last / 64));          // ~64 candidates is close enough
          for (let k = 0; k < last; k += hop) { const d = gap(pts[k]); if (d < bd) { bd = d; bi = i; bk = k; } } }
        else { const s = gap(pts[0]), e = gap(pts[last]), d = Math.min(s, e); if (d < bd) { bd = d; bi = i; bk = e < s ? -1 : 0; } } }
      used[bi] = true; let p = paths[bi];
      if (bk < 0) p = { ...p, pts: p.pts.slice().reverse() };
      else if (bk > 0) p = { ...p, pts: p.pts.slice(bk, -1).concat(p.pts.slice(0, bk + 1)) };
      out.push(p); pos = p.pts[p.pts.length - 1];
    }
    return out;
  }

  // ---- 2D / 3D projection ----
  function apply3D(paths, entry, lt) {
    if ((entry.mode3d || "2d") !== "3d") return paths;
    const depth = entry.depth != null ? entry.depth : 0.25;
    const tilt = (entry.tilt != null ? entry.tilt : 25) * Math.PI / 180;
    const spin = entry.spin ? (entry.spinSpeed != null ? entry.spinSpeed : 0.4) * lt * TAU : 0;
    const a = tilt + spin, ca = Math.cos(a), sa = Math.sin(a), focal = 3;
    const proj = (x, y, z) => { const xr = x * ca + z * sa, zr = -x * sa + z * ca, p = focal / (focal - zr); return [xr * p, y * p]; };
    const at = (p, k, pts) => ({ color: p.color, k: (p.k == null ? 1 : p.k) * k, pts });
    const out = [];
    for (const p of paths) out.push(at(p, 0.5, p.pts.map(([x, y]) => proj(x, y, -depth))));
    // extrude connectors at stroke endpoints
    for (const p of paths)
      for (const [x, y] of [p.pts[0], p.pts[p.pts.length - 1]]) out.push(at(p, 0.7, [proj(x, y, 0), proj(x, y, -depth)]));
    for (const p of paths) out.push(at(p, 1, p.pts.map(([x, y]) => proj(x, y, 0))));
    return out;
  }
  function scaleColor(c, k) { return c ? [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k)] : c; }

  // ---- keyframed transform ----
  // how a key moves on to the next one
  const EASE = { linear: (k) => k, "in": (k) => k * k, out: (k) => 1 - (1 - k) * (1 - k), inout: (k) => k * k * (3 - 2 * k), hold: () => 0 };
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
    const a = s[i], b = s[i + 1], k = (EASE[a.ease] || EASE.linear)((t - a.t) / Math.max(1e-6, b.t - a.t));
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
  // path: { color, pts, paint? }  — paint(x, y, s) gives the colour at one output point when colour effects are on
  function entryPaths(entry, t, env) {
    if (t < entry.tStart || t >= entry.tEnd) return [];
    const lt = t - entry.tStart, dur = Math.max(0.001, entry.tEnd - entry.tStart);
    const bpm = (env && Number(env.bpm)) || 120, ctx = { lt, dur, t, beat: t * bpm / 60 };
    // imported ILDA animation: pick the source frame for this local time
    let src = entry.rawPaths || [];
    if (entry.frames && entry.frames.length) {
      const nf = entry.frames.length;
      let idx;
      if (entry.animFps && entry.animFps > 0) idx = Math.floor(lt * entry.animFps + 1e-6) % nf;     // loop at source fps
      else idx = Math.min(nf - 1, Math.floor(lt / dur * nf));
      src = entry.frames[idx] || [];
    }
    if (!src.length) return [];
    const tr = interpKeys(entry, t); tr.hue = 0;
    const over = FX.runMods(entry, tr, ctx);
    // every path gets a concrete colour before effects run, so copies and 3D faces can dim it
    let paths = src.map((p) => ({ color: (!entry.recolor && p.color) || tr.color, pts: p.pts.map(([x, y]) => [x, y]) }));
    const run = FX.runStack(paths, FX.fxList(entry), ctx, over);
    paths = apply3D(run.paths, entry, lt);

    const fadeIn = Number(entry.fadeIn) || 0, fadeOut = Number(entry.fadeOut) || 0;
    let level = tr.dim;
    if (fadeIn > 0) level *= clamp(lt / fadeIn, 0, 1);
    if (fadeOut > 0) level *= clamp((dur - lt) / fadeOut, 0, 1);
    const painters = run.painters.slice();
    if (tr.hue) painters.push((rgb) => FX.shiftHue(rgb, tr.hue));

    const cs = Math.cos(tr.rot * Math.PI / 180), sn = Math.sin(tr.rot * Math.PI / 180), inv = tr.scale ? 1 / tr.scale : 0;
    return paths.flatMap((p, pi) => {
      const k = level * (p.k == null ? 1 : p.k), base = p.color;
      const moved = p.pts.map(([x, y]) => [(x * cs - y * sn) * tr.scale + tr.x, (x * sn + y * cs) * tr.scale + tr.y]);
      // colour effects see the shape itself (not where it has been moved to), so a gradient travels with it
      const paint = painters.length ? (x, y, s) => {
        const dx = (x - tr.x) * inv, dy = (y - tr.y) * inv, u = { x: dx * cs + dy * sn, y: -dx * sn + dy * cs, s, pi };
        let rgb = base; for (const f of painters) rgb = f(rgb, u);
        return [Math.round(rgb[0] * k), Math.round(rgb[1] * k), Math.round(rgb[2] * k)]; } : null;
      return clipPath(moved).map((pts) => paint ? { color: paint(pts[0][0], pts[0][1], 0), pts, paint } : { color: scaleColor(base, k), pts });
    });
  }

  // ---- routing: which lasers a clip plays on, and how it spreads across them ----
  function targetsOf(entry, zones) {
    const want = Array.isArray(entry.zones) && entry.zones.length ? entry.zones : [entry.zone || "z1"];
    const got = zones.filter((z) => want.includes(z.id));
    return got.length ? got : zones.slice(0, 1);
  }
  // time offset / visibility / mirroring of one clip on one of its zones
  function routeOn(entry, zones, zoneId, t, bpm) {
    const list = targetsOf(entry, zones), i = list.findIndex((z) => z.id === zoneId);
    if (i < 0) return null;
    const r = entry.route || {}, n = list.length, half = (n - 1) / 2, centre = Math.floor(Math.abs(i - half));
    const rank = r.order === "rtl" ? n - 1 - i : r.order === "inout" ? centre : r.order === "outin" ? Math.floor(half) - centre : i;
    const ranks = r.order === "inout" || r.order === "outin" ? Math.floor(half) + 1 : n;
    const out = { off: 0, lit: true, mirror: false };
    if (r.mirror === "alternate") out.mirror = i % 2 === 1;
    else if (r.mirror === "half") out.mirror = i > half;
    if (r.mode === "chase" || r.mode === "bounce") {
      const rate = Number(r.rate) || 1, step = Math.floor((r.sync ? t * bpm / 60 : t - entry.tStart) * rate + 1e-9);
      const period = r.mode === "bounce" && ranks > 1 ? 2 * ranks - 2 : ranks;
      let at = ((step % period) + period) % period; if (at >= ranks) at = period - at;
      out.lit = at === rank;
    } else if (n > 1) out.off = rank * (Number(r.delay) || 0) * (r.sync ? 60 / bpm : 1);
    return out;
  }
  // everything one zone should show at time t (before that projector's mapping)
  function zoneContentPaths(data, zoneId, t) {
    const zones = data.zones && data.zones.length ? data.zones : [{ id: "z1" }], bpm = Number(data.bpm) || 120, out = [];
    for (const en of data.entries || []) {
      if (en.enabled === false) continue;
      const r = routeOn(en, zones, zoneId, t, bpm);
      if (!r || !r.lit) continue;
      let ps = entryPaths(en, t - r.off, { bpm });
      if (r.mirror) ps = ps.map((p) => { const m = { color: p.color, pts: p.pts.map(([x, y]) => [-x, y]) };
        if (p.paint) m.paint = (x, y, s) => p.paint(-x, y, s); return m; });
      out.push(...ps);
    }
    return out;
  }
  // the point stream for one zone at time t. opts.mapped=false skips the projector correction,
  // opts.test draws a test pattern instead of the show.
  function zonePoints(data, zoneId, t, opts) {
    opts = opts || {};
    const zones = data.zones && data.zones.length ? data.zones : [{ id: "z1" }];
    const zone = zones.find((z) => z.id === zoneId) || zones[0], o = MAP.norm(zone.out);
    if (opts.test || opts.ignoreMute) o.mute = false;                    // test patterns and file export
    else if (o.mute || (!o.solo && zones.some((z) => z.out && z.out.solo))) return [];
    const paths = opts.test ? MAP.testPaths(opts.test) : zoneContentPaths(data, zone.id, t);
    const pts = buildPoints(paths, Object.assign(MAP.scanOpts(o), opts.points));
    return opts.mapped === false ? pts : MAP.apply(pts, o);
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
    const base = paths.map((p) => ({ color: p.color, paint: p.paint, pts: rdp(p.pts, simp) }));
    let step = spacing;
    for (let pass = 0; pass < 2; pass++) {
      let ps = base.map((p) => {
        const pts = resample(p.pts, step);
        if (!p.paint) return { color: p.color, pts };
        let acc = 0; const len = [0];                          // remember how far along the stroke each point is
        for (let j = 1; j < pts.length; j++) len.push(acc += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
        return { color: p.color, paint: p.paint, pts: pts.map(([x, y], j) => [x, y, acc ? len[j] / acc : 0]) };
      }).filter((p) => p.pts.length > 1);
      if (opts.order !== false) ps = orderPaths(ps);
      const out = []; let prev = null;
      // a stroke that starts where the last one ended (a colour change, a split outline) is drawn
      // straight through: no blanking and no anchors there
      const joined = (i) => i > 0 && i < ps.length && Math.hypot(ps[i].pts[0][0] - ps[i - 1].pts[ps[i - 1].pts.length - 1][0], ps[i].pts[0][1] - ps[i - 1].pts[ps[i - 1].pts.length - 1][1]) < 0.002;
      for (let n = 0; n < ps.length; n++) {
        const p = ps[n];
        const flat = p.color || [0, 255, 100], colorAt = (q) => (p.paint ? p.paint(q[0], q[1], q[2]) : flat);
        const lit = (q, c) => ({ x: q[0], y: q[1], r: c[0], g: c[1], b: c[2] });
        const s = p.pts[0], e = p.pts[p.pts.length - 1], cs = colorAt(s), ce = colorAt(e);
        if (joined(n)) {                                        // still dwell if the line turns sharply here
          const before = ps[n - 1].pts[ps[n - 1].pts.length - 2];
          if (turnAngle([before, s, p.pts[1]], 1) > cornerAngle) for (let k = 0; k < cornerDwell; k++) out.push(lit(s, cs));
        } else {
          // blanking travel: interpolate from previous path's end to this start
          if (prev) { const dist = Math.hypot(s[0] - prev[0], s[1] - prev[1]), steps = Math.max(1, Math.round(dist / blankSpacing));
            for (let i = 1; i <= steps; i++) { const t = i / steps; out.push({ x: prev[0] + (s[0] - prev[0]) * t, y: prev[1] + (s[1] - prev[1]) * t, blank: true }); }
          }
          for (let i = 0; i < anchorBlank; i++) out.push({ x: s[0], y: s[1], blank: true });     // settle blanked
          for (let i = 0; i < anchorLit; i++) out.push(lit(s, cs));                              // lit anchor
        }
        for (let j = joined(n) ? 1 : 0; j < p.pts.length; j++) { const q = p.pts[j], c = colorAt(q);
          out.push(lit(q, c));
          if (j > 0 && j < p.pts.length - 1 && turnAngle(p.pts, j) > cornerAngle)   // dwell on sharp corners
            for (let k = 0; k < cornerDwell; k++) out.push(lit(q, c));
        }
        if (!joined(n + 1)) for (let i = 0; i < anchorLit; i++) out.push(lit(e, ce));            // lit anchor
        prev = e;
      }
      // a frame repeats until the next one: walk back to its start with the beam off, instead of jumping
      if (out.length > 1 && opts.closeLoop !== false) {
        const a = out[out.length - 1], b = out[0], dist = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.ceil(dist / blankSpacing);
        if (steps > 1) for (let i = 1; i < steps; i++) out.push({ x: a.x + (b.x - a.x) * i / steps, y: a.y + (b.y - a.y) * i / steps, blank: true });
      }
      if (out.length <= maxP || pass === 1) return out;
      step = spacing * out.length / maxP * 1.05;
    }
    return [];
  }

  // ---- render one zone across the whole timeline into point frames ----
  function renderZoneFrames(data, zoneId, dur, fps, opts) {
    const n = Math.max(1, Math.round(dur * fps)), frames = [];
    const r4 = (v) => Math.round(v * 1e4) / 1e4;                 // finer than the DAC needs, much smaller to send
    for (let i = 0; i < n; i++) frames.push(zonePoints(data, zoneId, i / fps, opts).map((p) => (p.blank ? { x: r4(p.x), y: r4(p.y), blank: true } : { x: r4(p.x), y: r4(p.y), r: p.r, g: p.g, b: p.b })));
    return frames;
  }
  // two zones feeding one DAC: draw one after the other, moving between them with the beam off
  function joinFrames(a, b) {
    if (!a.length) return b; if (!b.length) return a;
    const p = a[a.length - 1], q = b[0], steps = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y) / 0.08)), travel = [];
    for (let i = 1; i <= steps; i++) travel.push({ x: p.x + (q.x - p.x) * i / steps, y: p.y + (q.y - p.y) * i / steps, blank: true });
    return a.concat(travel, b);
  }

  // draw a point stream on a canvas the way the projector would show it (X, Y map field -> pixels)
  function drawPoints(ctx, pts, X, Y, width, glow) {
    ctx.lineWidth = width || 1.6; ctx.lineCap = "round"; ctx.lineJoin = "round";
    let changes = 0;                                  // the glow is costly per colour change: skip it on busy pictures
    for (let i = 1; glow && i < pts.length && changes <= 150; i++) if (pts[i].r !== pts[i - 1].r || pts[i].g !== pts[i - 1].g || pts[i].b !== pts[i - 1].b) changes++;
    ctx.shadowBlur = glow && pts.length < 2500 && changes <= 150 ? glow : 0;
    let col = null;
    const flush = () => { if (col) { ctx.stroke(); col = null; } };
    const style = (p) => { const c = "rgb(" + p.r + "," + p.g + "," + p.b + ")"; if (c !== col) { flush(); col = c; ctx.strokeStyle = ctx.fillStyle = ctx.shadowColor = c; ctx.beginPath(); return true; } return false; };
    // work run by run (beam on .. beam off): a run that never moves is a parked beam, shown as a dot;
    // in any other run the repeated points are only the scanner waiting at a corner
    for (let i = 0; i < pts.length;) {
      if (pts[i].blank) { i++; continue; }
      let j = i + 1; while (j < pts.length && !pts[j].blank) j++;
      let moves = false; for (let k = i + 1; k < j && !moves; k++) moves = pts[k].x !== pts[i].x || pts[k].y !== pts[i].y;
      flush();
      if (!moves) { const p = pts[i]; ctx.fillStyle = ctx.shadowColor = "rgb(" + p.r + "," + p.g + "," + p.b + ")";
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), (width || 1.6) * 1.4, 0, TAU); ctx.fill(); }
      else { let pen = null;
        for (let k = i + 1; k < j; k++) { const a = pts[k - 1], b = pts[k]; if (a.x === b.x && a.y === b.y) continue;
          if (style(b) || pen !== a) ctx.moveTo(X(a.x), Y(a.y));
          ctx.lineTo(X(b.x), Y(b.y)); pen = b; } }
      i = j;
    }
    flush(); ctx.shadowBlur = 0;
  }

  const API = { drawPoints, rdp, resample, bbox, normalizeCentered, orderPaths, apply3D, clipPath,
    interpKeys, entryPaths, targetsOf, routeOn, zoneContentPaths, buildPoints, zonePoints, renderZoneFrames, joinFrames,
    EASES: Object.keys(EASE) };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LaserEngine = API;
})(this);
