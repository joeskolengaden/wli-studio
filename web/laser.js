"use strict";
// Laser Art — import SVG/image, turn it into a laser point path, preview, export .ild.
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const PPS = 30000;                         // assumed galvo point rate for flicker estimate

const O = { rawPaths: [], laser: [], source: null };   // rawPaths pts normalized 0..1 (y-down)

// ---------- geometry helpers ----------
function bbox(paths) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of paths) for (const q of p.pts) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
function normalize(paths) {                 // fit longest dim to 1, center in unit square
  if (!paths.length) return paths;
  const b = bbox(paths), m = Math.max(b.w, b.h) || 1;
  for (const p of paths) p.pts = p.pts.map(([x, y]) => [(x - b.x0 - b.w / 2) / m + 0.5, (y - b.y0 - b.h / 2) / m + 0.5]);
  return paths;
}
function rdp(pts, tol) {
  if (pts.length < 3 || tol <= 0) return pts;
  const d2 = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = clamp(t, 0, 1);
    const ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1]; return ex * ex + ey * ey; };
  const keep = new Array(pts.length).fill(false); keep[0] = keep[pts.length - 1] = true;
  const st = [[0, pts.length - 1]]; const t2 = tol * tol;
  while (st.length) { const [i, j] = st.pop(); let md = 0, mi = -1;
    for (let k = i + 1; k < j; k++) { const d = d2(pts[k], pts[i], pts[j]); if (d > md) { md = d; mi = k; } }
    if (md > t2 && mi > 0) { keep[mi] = true; st.push([i, mi], [mi, j]); } }
  return pts.filter((_, i) => keep[i]);
}
function resample(pts, step) {
  if (pts.length < 2 || step <= 0) return pts;
  const out = [pts[0]]; let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = out[out.length - 1], b = pts[i];
    let dx = b[0] - a[0], dy = b[1] - a[1], seg = Math.hypot(dx, dy);
    while (acc + seg >= step && seg > 1e-9) {
      const t = (step - acc) / seg, nx = a[0] + dx * t, ny = a[1] + dy * t;
      out.push([nx, ny]); a = [nx, ny]; dx = b[0] - a[0]; dy = b[1] - a[1]; seg = Math.hypot(dx, dy); acc = 0;
    }
    acc += seg;
  }
  out.push(pts[pts.length - 1]); return out;
}
function orderPaths(paths) {
  if (paths.length < 2) return paths;
  const used = new Array(paths.length).fill(false), out = []; let cur = 0, pos = paths[0].pts[0];
  for (let n = 0; n < paths.length; n++) {
    let bi = -1, bd = 1e9;
    for (let i = 0; i < paths.length; i++) { if (used[i]) continue;
      const s = paths[i].pts[0], e = paths[i].pts[paths[i].pts.length - 1];
      const ds = Math.hypot(s[0] - pos[0], s[1] - pos[1]), de = Math.hypot(e[0] - pos[0], e[1] - pos[1]);
      const d = Math.min(ds, de); if (d < bd) { bd = d; bi = i; } }
    used[bi] = true; let p = paths[bi];
    const e = p.pts[p.pts.length - 1], s = p.pts[0];
    if (Math.hypot(e[0] - pos[0], e[1] - pos[1]) < Math.hypot(s[0] - pos[0], s[1] - pos[1])) p = { ...p, pts: p.pts.slice().reverse() };
    out.push(p); pos = p.pts[p.pts.length - 1];
  }
  return out;
}

// ---------- pipeline ----------
function opt(id) { return +$(id).value; }
function singleColor() { const h = $("color").value; return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function transformPaths() {
  const sc = opt("scale") / 50, rot = opt("rot") * Math.PI / 180, cs = Math.cos(rot), sn = Math.sin(rot);
  const ox = opt("ox") / 100, oy = opt("oy") / 100, fh = O.flipH ? -1 : 1, fv = O.flipV ? -1 : 1;
  return O.rawPaths.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => {
    let dx = (x - 0.5) * fh, dy = -(y - 0.5) * fv;          // center + y-up
    let rx = dx * cs - dy * sn, ry = dx * sn + dy * cs;     // rotate
    return [clamp(rx * sc + ox, -1, 1), clamp(ry * sc + oy, -1, 1)];
  }) }));
}
function build() {
  if (!O.rawPaths.length) { O.laser = []; drawStats(); return; }
  const single = $("cmSingle").checked, col = singleColor();
  const simp = opt("simp") * 0.0008, blankN = opt("blank"), dwellN = opt("dwell"), maxP = opt("maxpts");
  let spacing = opt("space") * 0.0016;
  for (let pass = 0; pass < 2; pass++) {
    let paths = transformPaths().map((p) => ({ color: p.color, pts: resample(rdp(p.pts, simp), spacing) }))
      .filter((p) => p.pts.length > 1);
    if ($("order").checked) paths = orderPaths(paths);
    const out = [];
    for (const p of paths) {
      const c = single ? col : (p.color || col), s = p.pts[0], e = p.pts[p.pts.length - 1];
      for (let i = 0; i < blankN; i++) out.push({ x: s[0], y: s[1], blank: true });
      for (let i = 0; i < dwellN; i++) out.push({ x: s[0], y: s[1], r: c[0], g: c[1], b: c[2] });
      for (const q of p.pts) out.push({ x: q[0], y: q[1], r: c[0], g: c[1], b: c[2] });
      for (let i = 0; i < dwellN; i++) out.push({ x: e[0], y: e[1], r: c[0], g: c[1], b: c[2] });
    }
    if (out.length <= maxP || pass === 1) { O.laser = out; break; }
    spacing *= out.length / maxP * 1.05;                   // too many points → coarsen once
  }
  drawStats();
}
function drawStats() {
  const n = O.laser.length, lit = O.laser.filter((p) => !p.blank).length;
  const paths = O.rawPaths.length, fl = n ? PPS / n : 0;
  const flc = fl < 15 ? "bad" : fl < 24 ? "warn" : "";
  $("stats").innerHTML = n ?
    `<span>paths <b>${paths}</b></span><span>lit pts <b>${lit}</b></span><span>blank <b>${n - lit}</b></span>` +
    `<span>total <b>${n}</b></span><span class="${flc}">~flicker <b>${fl.toFixed(0)} Hz</b> @30k pps</span>` +
    (n > opt("maxpts") ? `<span class="warn">over max — coarsened</span>` : "")
    : "No artwork loaded.";
}

// ---------- preview ----------
const view = $("view"), vx = view.getContext("2d");
function fieldToScreen(W, H) { const m = 24, s = Math.min(W, H) - m * 2, cx = W / 2, cy = H / 2;
  return (p) => [cx + p.x * s / 2, cy - p.y * s / 2]; }
let t0 = performance.now();
function render() {
  const r = view.getBoundingClientRect(), d = devicePixelRatio || 1;
  view.width = r.width * d; view.height = r.height * d; vx.setTransform(d, 0, 0, d, 0, 0);
  vx.fillStyle = "#000"; vx.fillRect(0, 0, r.width, r.height);
  // field frame
  const f2s = fieldToScreen(r.width, r.height);
  vx.strokeStyle = "#161c26"; vx.lineWidth = 1;
  const tl = f2s({ x: -1, y: 1 }), br = f2s({ x: 1, y: -1 }); vx.strokeRect(tl[0], tl[1], br[0] - tl[0], br[1] - tl[1]);
  const L = O.laser; const showB = $("showBlank").checked, showP = $("showPts").checked;
  vx.lineWidth = 1.6; vx.lineCap = "round";
  for (let i = 1; i < L.length; i++) {
    const a = L[i - 1], b = L[i], pa = f2s(a), pb = f2s(b);
    if (b.blank || a.blank) { if (showB) { vx.strokeStyle = "rgba(120,130,150,.33)"; vx.setLineDash([3, 4]);
      vx.beginPath(); vx.moveTo(pa[0], pa[1]); vx.lineTo(pb[0], pb[1]); vx.stroke(); vx.setLineDash([]); } continue; }
    vx.strokeStyle = `rgb(${b.r},${b.g},${b.b})`; vx.shadowColor = vx.strokeStyle; vx.shadowBlur = 6;
    vx.beginPath(); vx.moveTo(pa[0], pa[1]); vx.lineTo(pb[0], pb[1]); vx.stroke();
  }
  vx.shadowBlur = 0;
  if (showP) { vx.fillStyle = "rgba(255,255,255,.5)"; for (const p of L) if (!p.blank) { const s = f2s(p); vx.fillRect(s[0] - 1, s[1] - 1, 2, 2); } }
  if ($("animate").checked && L.length) {
    const lit = L.filter((p) => !p.blank); if (lit.length) {
      const idx = Math.floor((performance.now() - t0) / 1000 * PPS / 6) % lit.length; const p = f2s(lit[idx]);
      vx.fillStyle = "#fff"; vx.shadowColor = "#fff"; vx.shadowBlur = 12; vx.beginPath(); vx.arc(p[0], p[1], 3, 0, 7); vx.fill(); vx.shadowBlur = 0; }
  }
  requestAnimationFrame(render);
}

// ---------- importers ----------
function sampleEl(el) {
  const tag = el.tagName.toLowerCase(); const out = [];
  const num = (s) => (s || "").trim().split(/[\s,]+/).map(Number).filter((n) => !isNaN(n));
  if (tag === "path") {
    if (typeof el.getTotalLength !== "function") return [];
    const len = el.getTotalLength(); if (len <= 0) return [];
    const steps = clamp(Math.round(len / 1.5), 2, 2000); let cur = [];
    let prev = null, med = len / steps;
    for (let i = 0; i <= steps; i++) { const pt = el.getPointAtLength(i / steps * len);
      if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) > med * 6) { if (cur.length > 1) out.push(cur); cur = []; }
      cur.push([pt.x, pt.y]); prev = pt; }
    if (cur.length > 1) out.push(cur); return out;
  }
  if (tag === "polyline" || tag === "polygon") {
    const v = num(el.getAttribute("points")); const p = []; for (let i = 0; i + 1 < v.length; i += 2) p.push([v[i], v[i + 1]]);
    if (tag === "polygon" && p.length) p.push(p[0]); return [p];
  }
  if (tag === "line") return [[[+el.getAttribute("x1"), +el.getAttribute("y1")], [+el.getAttribute("x2"), +el.getAttribute("y2")]]];
  if (tag === "rect") { const x = +el.getAttribute("x") || 0, y = +el.getAttribute("y") || 0, w = +el.getAttribute("width"), h = +el.getAttribute("height");
    return [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]]; }
  if (tag === "circle" || tag === "ellipse") { const cx = +el.getAttribute("cx") || 0, cy = +el.getAttribute("cy") || 0;
    const rx = +(el.getAttribute("r") || el.getAttribute("rx")), ry = +(el.getAttribute("r") || el.getAttribute("ry")); const p = [];
    for (let i = 0; i <= 64; i++) { const a = i / 64 * 2 * Math.PI; p.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return [p]; }
  return [];
}
// Parse an untrusted SVG inertly (nothing in it runs or loads), then strip anything active
// before it joins the page so path geometry can be measured.
function safeSVG(text) {
  const svg = new DOMParser().parseFromString(text, "text/html").querySelector("svg");
  if (!svg) return null;
  svg.querySelectorAll("script,foreignObject,image,animate,set,iframe").forEach((el) => el.remove());
  [svg, ...svg.querySelectorAll("*")].forEach((el) => [...el.attributes].forEach((a) => { if (/^on|href$/i.test(a.name)) el.removeAttribute(a.name); }));
  return document.importNode(svg, true);
}
function loadSVG(text) {
  const host = document.createElement("div"); host.style.cssText = "position:absolute;left:-9999px;width:0;height:0;overflow:hidden";
  const svg = safeSVG(text);
  if (!svg) return alert("Not a valid SVG.");
  host.appendChild(svg); document.body.appendChild(host);
  const paths = [];
  svg.querySelectorAll("path,polyline,polygon,line,rect,circle,ellipse").forEach((el) => {
    let ctm = null; try { ctm = el.getCTM(); } catch (e) {}
    const stroke = getComputedStyle(el).stroke, fill = getComputedStyle(el).fill;
    const cs = parseColor(stroke !== "none" ? stroke : fill);
    for (const poly of sampleEl(el)) {
      const pts = poly.map(([x, y]) => { if (ctm) { const pt = new DOMPoint(x, y).matrixTransform(ctm); return [pt.x, pt.y]; } return [x, y]; });
      if (pts.length > 1) paths.push({ pts, color: cs });
    }
  });
  document.body.removeChild(host);
  if (!paths.length) return alert("No drawable shapes found in that SVG.");
  O.rawPaths = normalize(paths); O.source = "svg"; $("imgopts").style.display = "none";
  $("srcinfo").textContent = `SVG · ${paths.length} path(s)`; build();
}
function parseColor(c) { const m = (c || "").match(/rgb[a]?\((\d+),\s*(\d+),\s*(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; }

function loadImage(img) {
  if (!window.d3) return alert("Image tracing needs the d3 library (no internet?). SVG import still works offline.");
  const W = opt("detail"), H = Math.max(20, Math.round(W * img.height / img.width));
  const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  const bl = opt("blur"); g.filter = bl ? `blur(${bl}px)` : "none"; g.drawImage(img, 0, 0, W, H);
  const data = g.getImageData(0, 0, W, H).data, vals = new Float64Array(W * H), inv = $("invert").checked;
  for (let i = 0; i < W * H; i++) { let lum = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
    vals[i] = inv ? lum : 1 - lum; }
  const t = opt("thresh") / 100;
  const contours = d3.contours().size([W, H]).thresholds([t])(vals);
  const paths = [];
  (contours[0] ? contours[0].coordinates : []).forEach((poly) => poly.forEach((ring) => {
    if (ring.length > 2) paths.push({ pts: ring.map(([x, y]) => [x, y]), color: null }); }));
  if (!paths.length) return alert("Nothing traced — try the Threshold / Invert controls.");
  O.rawPaths = normalize(paths); O.source = "image"; O._img = img; $("imgopts").style.display = "block";
  $("srcinfo").textContent = `Image · ${img.width}×${img.height} → ${paths.length} contour(s)`; build();
}
function retraceImage() { if (O.source === "image" && O._img) loadImage(O._img); }

function sampleStar() {                     // built-in 5-point star for instant testing
  const pts = []; for (let i = 0; i <= 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? 0.2 : 0.5;
    pts.push([0.5 + Math.cos(a) * rr, 0.5 + Math.sin(a) * rr]); }
  O.rawPaths = normalize([{ pts, color: null }]); O.source = "svg"; $("imgopts").style.display = "none";
  $("srcinfo").textContent = "Sample · 5-point star"; build();
}

// ---------- export ----------
async function exportIld() {
  if (!O.laser.length) return toast("Load artwork first.");
  const name = ($("name").value || "laserart").replace(/[\/\\:*?"<>|]/g, "").replace(/^[. ]+/, "") || "laserart";
  const res = await fetch("/api/export/ild", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, points: O.laser }) });
  const j = await res.json();
  toast(j.ok ? `Exported ${j.points} pts (${j.lit} lit) → ${j.path}\nOpen it in LaserBoy / ofxLaser / Pangolin.` : "Export failed: " + (j.error || ""), 6000);
}
function toast(m, ms = 2800) { let t = $("_t"); if (!t) { t = document.createElement("div"); t.id = "_t";
  t.style.cssText = "position:fixed;left:50%;bottom:52px;transform:translateX(-50%);z-index:9;background:#1c212c;color:#e7eaf0;border:1px solid #f0a84a;border-radius:9px;padding:10px 16px;font:12px/1.4 'IBM Plex Mono',monospace;white-space:pre-line;max-width:72vw";
  document.body.appendChild(t); } t.textContent = m; t.style.opacity = "1"; clearTimeout(t._h);
  t._h = setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; }, ms); }

// ---------- wire up ----------
function wire() {
  const live = ["scale", "ox", "oy", "rot", "simp", "space", "maxpts", "blank", "dwell"];
  live.forEach((id) => $(id).addEventListener("input", () => { const s = $(id + "v"); if (s) s.textContent = $(id).value + (id === "scale" ? "%" : id === "rot" ? "°" : ""); build(); }));
  ["thresh", "detail", "blur"].forEach((id) => $(id).addEventListener("input", () => { const s = $(id + "v"); if (s) s.textContent = $(id).value; retraceImage(); }));
  $("invert").addEventListener("change", retraceImage);
  ["order", "cmSingle", "cmOrig", "color"].forEach((id) => $(id).addEventListener("input", build));
  $("fliph").onclick = () => { O.flipH = !O.flipH; build(); };
  $("flipv").onclick = () => { O.flipV = !O.flipV; build(); };
  $("fit").onclick = () => { $("scale").value = 85; $("scalev").textContent = "85%"; $("ox").value = $("oy").value = $("rot").value = 0; $("oxv").textContent = $("oyv").textContent = "0"; $("rotv").textContent = "0°"; build(); };
  $("recenter").onclick = () => { $("ox").value = $("oy").value = 0; $("oxv").textContent = $("oyv").textContent = "0"; build(); };
  $("svgfile").onchange = (e) => { const f = e.target.files[0]; if (f) f.text().then(loadSVG); e.target.value = ""; };
  $("imgfile").onchange = (e) => { const f = e.target.files[0]; if (!f) return; const u = URL.createObjectURL(f); const im = new Image();
    im.onload = () => { loadImage(im); URL.revokeObjectURL(u); }; im.src = u; e.target.value = ""; };
  $("sample").onclick = sampleStar;
  $("export").onclick = exportIld;
  $("stream").onclick = async () => {
    if (!O.laser.length) return toast("Load artwork first.");
    const ip = $("dacip").value.trim(); if (!ip) return toast("Enter your Ether Dream DAC IP.");
    toast("Connecting to " + ip + "…");
    const j = await (await fetch("/api/laser/stream", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip, points: O.laser, pps: 30000, seconds: 4 }) })).json();
    toast(j.ok ? `Streamed ${j.frames_sent} frames (${j.points} pts) to ${ip}` : (j.error || "Stream failed"), 6000);
  };
  const sw = $("swatches"); [["#00ff66", "Laser green"], ["#00ccff", "Cyan"], ["#ff2a2a", "Red"], ["#ffffff", "White"], ["#ff00d4", "Magenta"], ["#ffcc00", "Amber"]].forEach(([c]) => {
    const d = document.createElement("div"); d.className = "sw"; d.style.background = c; d.onclick = () => { $("color").value = c; build(); }; sw.appendChild(d); });
  sampleStar(); render();
}
wire();
