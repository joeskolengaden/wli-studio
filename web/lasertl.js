"use strict";
/* Laser Timeline — animatable laser clips (text or art) on a timeline, mapped to
 * laser zones, with keyframed transform + 2D/3D + effects. Preview + ILDA-anim
 * export + DAC stream. Uses LaserFont + LaserEngine. */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = (p) => p + Math.random().toString(36).slice(2, 8);
const E = window.LaserEngine, FT = window.LaserFont;
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const SW = [["#00ff66", "Green"], ["#00ccff", "Cyan"], ["#ff2a2a", "Red"], ["#ffffff", "White"], ["#ff00d4", "Magenta"], ["#ffcc00", "Amber"]];
const hex2rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgb2hex = (c) => "#" + c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");

let LZ = {
  zones: [{ id: "z1", name: "Laser 1", ip: "", color: [0, 255, 100] }],
  entries: [], dur: 20, fps: 30,
};
const UI = { sel: null, selKey: null, t: 0, playing: false, edit: null, _last: 0 };

// ---------- embed mode: run inside the Sequencer as a live laser panel ----------
const EMBED = new URLSearchParams(location.search).has("embed");
let _postPending = 0, _applyingParent = false, _lastSent = "";
function serializeLZ() { return JSON.parse(JSON.stringify({ zones: LZ.zones, entries: LZ.entries, dur: LZ.dur, fps: LZ.fps })); }
function postLaserData() {               // tell the host Sequencer about edits so they land in SEQ.laser
  if (!EMBED || _applyingParent) return; clearTimeout(_postPending);
  _postPending = setTimeout(() => { const lz = serializeLZ(), now = JSON.stringify(lz); if (now === _lastSent) return; _lastSent = now;
    try { parent.postMessage({ type: "wli_laser_data", lz }, location.origin); } catch (e) {} }, 120);
}
function applyLaserData(L) {              // the host sent the show's stored laser timeline
  _applyingParent = true;                // don't echo the host's own data straight back while applying it
  clearTimeout(_postPending);
  if (!L) LZ.entries = [];                // a new or laser-less sequence must not inherit the last one's clips
  else { LZ.zones = (L.zones && L.zones.length) ? L.zones : LZ.zones; LZ.entries = L.entries || [];
    if (L.dur) { LZ.dur = L.dur; $("dur").value = LZ.dur; } if (L.fps) { LZ.fps = L.fps; $("fps").value = LZ.fps; } }
  UI.sel = LZ.entries[0] ? LZ.entries[0].id : null; UI.selKey = null; refreshEdit(); renderAll(); _lastSent = JSON.stringify(serializeLZ()); _applyingParent = false;
}
if (EMBED) addEventListener("message", (ev) => { const m = ev.data; if (!m || !m.type || ev.origin !== location.origin || ev.source !== parent) return;
  if (m.type === "wli_load_laser") applyLaserData(m.lz);
  else if (m.type === "wli_set_dur") { if (m.dur) { LZ.dur = clamp(+m.dur, 2, 600); $("dur").value = LZ.dur; }
    if (m.fps) { LZ.fps = clamp(+m.fps, 5, 60); $("fps").value = LZ.fps; } _lastSent = JSON.stringify(serializeLZ()); }
});
// every kind of edit (sliders, typing, checkboxes, buttons) has to reach the host's copy
if (EMBED) ["input", "change", "click"].forEach((type) => addEventListener(type, postLaserData, true));

// ---------- content builders ----------
function textRawPaths(en) {
  return FT.textToPaths(en.text || "", { font: en.font, size: en.size, tracking: en.tracking })
    .map((p) => ({ color: null, pts: p.pts }));
}
function addText() {
  const en = {
    id: uid("e"), name: "Text", type: "text", zone: curZone(), enabled: true,
    tStart: 0, tEnd: LZ.dur, text: "WLI", font: "simplex", size: 0.7, tracking: 0.8,
    mode3d: "2d", depth: 0.25, tilt: 25, spin: false, spinSpeed: 0.4,
    effect: "none", effAmp: 0.15, effFreq: 2, effSpeed: 1,
    base: { x: 0, y: 0, scale: 1, rot: 0, dim: 1 }, color: [0, 255, 100], keys: [],
  };
  en.rawPaths = textRawPaths(en);
  LZ.entries.push(en); select(en.id); renderAll();
}
function addArt(paths, label) {
  const en = {
    id: uid("e"), name: label || "Art", type: "art", zone: curZone(), enabled: true,
    tStart: 0, tEnd: LZ.dur, mode3d: "2d", depth: 0.25, tilt: 25, spin: false, spinSpeed: 0.4,
    effect: "none", effAmp: 0.15, effFreq: 2, effSpeed: 1,
    base: { x: 0, y: 0, scale: 1.3, rot: 0, dim: 1 }, color: [0, 204, 255], keys: [],
    rawPaths: E.normalizeCentered(paths),
  };
  LZ.entries.push(en); select(en.id); renderAll();
}
function curZone() { const e = sel(); return e ? e.zone : (LZ.zones[0] && LZ.zones[0].id) || "z1"; }
function sel() { return LZ.entries.find((e) => e.id === UI.sel); }
function zoneById(id) { return LZ.zones.find((z) => z.id === id) || LZ.zones[0]; }

// ---------- vectorizers ----------
function sampleEl(el) {
  const tag = el.tagName.toLowerCase(), out = [];
  const num = (s) => (s || "").trim().split(/[\s,]+/).map(Number).filter((n) => !isNaN(n));
  if (tag === "path") {
    if (typeof el.getTotalLength !== "function") return [];
    const len = el.getTotalLength(); if (len <= 0) return [];
    const steps = clamp(Math.round(len / 1.5), 2, 2000), med = len / steps;
    let cur = [], prev = null;
    for (let i = 0; i <= steps; i++) { const pt = el.getPointAtLength(i / steps * len);
      if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) > med * 6) { if (cur.length > 1) out.push(cur); cur = []; }
      cur.push([pt.x, pt.y]); prev = pt; }
    if (cur.length > 1) out.push(cur); return out;
  }
  if (tag === "polyline" || tag === "polygon") { const v = num(el.getAttribute("points")), p = [];
    for (let i = 0; i + 1 < v.length; i += 2) p.push([v[i], v[i + 1]]); if (tag === "polygon" && p.length) p.push(p[0]); return [p]; }
  if (tag === "line") return [[[+el.getAttribute("x1"), +el.getAttribute("y1")], [+el.getAttribute("x2"), +el.getAttribute("y2")]]];
  if (tag === "rect") { const x = +el.getAttribute("x") || 0, y = +el.getAttribute("y") || 0, w = +el.getAttribute("width"), h = +el.getAttribute("height");
    return [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]]; }
  if (tag === "circle" || tag === "ellipse") { const cx = +el.getAttribute("cx") || 0, cy = +el.getAttribute("cy") || 0,
    rx = +(el.getAttribute("r") || el.getAttribute("rx")), ry = +(el.getAttribute("r") || el.getAttribute("ry")), p = [];
    for (let i = 0; i <= 64; i++) { const a = i / 64 * 2 * Math.PI; p.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return [p]; }
  return [];
}
// Parse an untrusted SVG inertly (nothing in it runs or loads), then strip anything active
// before it joins the page so path geometry can be measured.
function safeSVG(text) {
  const svg = new DOMParser().parseFromString(text, "text/html").querySelector("svg");
  if (!svg) return null;
  svg.querySelectorAll("script,style,foreignObject,image,animate,set,iframe").forEach((el) => el.remove());
  [svg, ...svg.querySelectorAll("*")].forEach((el) => [...el.attributes].forEach((a) => { if (/^on|href$/i.test(a.name)) el.removeAttribute(a.name); }));
  return document.importNode(svg, true);
}
function loadSVG(text, label) {
  const host = document.createElement("div"); host.style.cssText = "position:absolute;left:-9999px;width:0;height:0;overflow:hidden";
  const svg = safeSVG(text); if (!svg) return toast("Not a valid SVG.");
  host.appendChild(svg); document.body.appendChild(host);
  const paths = [];
  svg.querySelectorAll("path,polyline,polygon,line,rect,circle,ellipse").forEach((el) => {
    let ctm = null; try { ctm = el.getCTM(); } catch (e) {}
    for (const poly of sampleEl(el)) { const pts = poly.map(([x, y]) => { if (ctm) { const pt = new DOMPoint(x, y).matrixTransform(ctm); return [pt.x, pt.y]; } return [x, y]; });
      if (pts.length > 1) paths.push({ pts, color: null }); } });
  document.body.removeChild(host);
  if (!paths.length) return toast("No drawable shapes in that SVG.");
  addArt(paths, label || "SVG");
}
function fileToB64(file) {
  return new Promise((res, rej) => { const r = new FileReader();
    r.onload = () => { const s = r.result; res(s.slice(s.indexOf(",") + 1)); };
    r.onerror = rej; r.readAsDataURL(file); });
}
async function loadILDA(file) {
  try {
    const b64 = await fileToB64(file);
    const j = await (await fetch("/api/import/ild", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ b64 }) })).json();
    if (!j.ok || !j.count) return toast("No frames found in that .ild.");
    const frames = j.frames.map((f) => f.paths);          // dark frames stay: they are part of the timing
    if (!frames.some((pp) => pp.length)) return toast("That .ild had no drawable points.");
    const label = file.name.replace(/\.(ild|ilda)$/i, "");
    // ILDA points are already a consistent [-1,1] field: keep as-is (no per-frame renormalize = no jitter)
    const en = {
      id: uid("e"), name: label || "ILDA", type: "art", zone: curZone(), enabled: true,
      tStart: 0, tEnd: LZ.dur, mode3d: "2d", depth: 0.25, tilt: 25, spin: false, spinSpeed: 0.4,
      effect: "none", effAmp: 0.15, effFreq: 2, effSpeed: 1,
      base: { x: 0, y: 0, scale: 1, rot: 0, dim: 1 }, color: [0, 204, 255], keys: [],
      rawPaths: frames.find((pp) => pp.length),
    };
    if (frames.length > 1) { en.frames = frames; en.animFps = 0; en.name = (label || "ILDA") + " (" + frames.length + "f)"; }  // animFps 0 = stretch across the clip
    LZ.entries.push(en); select(en.id); renderAll();
    toast("Imported " + j.count + " frame" + (j.count > 1 ? "s" : "") + " · ILDA fmt " + j.formats.join("/") + ".");
  } catch (e) { toast("ILDA import failed: " + e.message); }
}
function loadImage(img, label) {
  if (!window.d3) return toast("Image tracing needs d3 (offline?). SVG import still works.");
  const W = 240, H = Math.max(20, Math.round(W * img.height / img.width));
  const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  g.filter = "blur(1px)"; g.drawImage(img, 0, 0, W, H);
  const data = g.getImageData(0, 0, W, H).data, vals = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) vals[i] = 1 - (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
  const contours = d3.contours().size([W, H]).thresholds([0.5])(vals), paths = [];
  (contours[0] ? contours[0].coordinates : []).forEach((poly) => poly.forEach((ring) => { if (ring.length > 2) paths.push({ pts: ring.map(([x, y]) => [x, y]), color: null }); }));
  if (!paths.length) return toast("Nothing traced from that image.");
  addArt(paths, label || "Image");
}

// ---------- selection + render ----------
function select(id) { UI.sel = id; UI.selKey = null; refreshEdit(); }
function refreshEdit() { const e = sel(); UI.edit = e ? Object.assign({}, E.interpKeys(e, UI.t)) : null; }
function renderAll() { renderZones(); renderEntries(); renderInsp(); fillExpZones(); if (EMBED) postLaserData(); }

function renderZones() {
  const box = $("zoneList"); box.innerHTML = "";
  LZ.zones.forEach((z) => {
    const d = document.createElement("div"); d.className = "item";
    d.innerHTML = `<span class="dot" style="background:${rgb2hex(z.color)}"></span><b>${esc(z.name)}</b><small>${esc(z.ip || "no DAC")}</small>`;
    const del = document.createElement("button"); del.className = "sm"; del.textContent = "✕";
    del.onclick = (ev) => { ev.stopPropagation(); if (LZ.zones.length <= 1) return toast("Keep at least one zone"); LZ.zones = LZ.zones.filter((x) => x !== z);
      LZ.entries.forEach((e) => { if (e.zone === z.id) e.zone = LZ.zones[0].id; }); renderAll(); };
    d.appendChild(del);
    d.onclick = () => editZone(z);
    box.appendChild(d);
  });
}
function editZone(z) {
  const name = prompt("Zone name:", z.name); if (name === null) return;
  const ip = prompt("Ether Dream DAC IP (blank = none):", z.ip || ""); if (ip === null) return;
  z.name = name || z.name; z.ip = ip.trim(); renderAll();
}
function renderEntries() {
  const box = $("entryList"); box.innerHTML = "";
  if (!LZ.entries.length) { box.innerHTML = '<div class="hint">No entries yet.</div>'; return; }
  LZ.entries.forEach((e) => {
    const d = document.createElement("div"); d.className = "item" + (e.id === UI.sel ? " sel" : "");
    const z = zoneById(e.zone);
    d.innerHTML = `<span class="dot" style="background:${rgb2hex(e.color)}"></span><b>${esc(e.name)}</b><small>${esc(z.name)} · ${e.tStart}-${e.tEnd}s</small>`;
    const en = document.createElement("input"); en.type = "checkbox"; en.checked = e.enabled !== false; en.title = "enabled";
    en.onclick = (ev) => { ev.stopPropagation(); e.enabled = en.checked; };
    const del = document.createElement("button"); del.className = "sm"; del.textContent = "✕";
    del.onclick = (ev) => { ev.stopPropagation(); LZ.entries = LZ.entries.filter((x) => x !== e); if (UI.sel === e.id) UI.sel = null; renderAll(); };
    d.appendChild(en); d.appendChild(del);
    d.onclick = () => { select(e.id); renderAll(); };
    box.appendChild(d);
  });
}

function field(id, label, min, max, step, val) {
  return `<div class="row">${label} <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><span id="${id}v" class="mono">${val}</span></div>`;
}
function renderInsp() {
  const e = sel(), host = $("insp");
  if (!e) { host.innerHTML = '<h3>Entry</h3><div class="hint">Select an entry to edit its content, animation and effects.</div>'; return; }
  const zoneOpts = LZ.zones.map((z) => `<option value="${z.id}" ${z.id === e.zone ? "selected" : ""}>${esc(z.name)}</option>`).join("");
  const fontOpts = FT.FONTS.map((f) => `<option ${f === e.font ? "selected" : ""}>${f}</option>`).join("");
  const effOpts = E.EFFECTS.map((f) => `<option ${f === e.effect ? "selected" : ""}>${f}</option>`).join("");
  let h = `<h3>Entry · ${e.type}</h3>`;
  h += `<div class="row">Name <input type="text" id="iName" value="${esc(e.name)}"></div>`;
  h += `<div class="row">Zone <select id="iZone">${zoneOpts}</select></div>`;
  h += `<div class="row">Start <input type="number" id="iStart" value="${e.tStart}" min="0" max="600" step="0.1"> End <input type="number" id="iEnd" value="${e.tEnd}" min="0" max="600" step="0.1"></div>`;
  if (e.type === "text") {
    h += `<h3>Text</h3>`;
    h += `<div class="row">Text <input type="text" id="iText" value="${esc(e.text || "")}"></div>`;
    h += `<div class="row">Font <select id="iFont">${fontOpts}</select></div>`;
    h += field("iSize", "Size", 0.1, 2, 0.05, e.size);
    h += field("iTrack", "Tracking", 0, 3, 0.1, e.tracking);
  }
  h += `<h3>2D / 3D</h3>`;
  h += `<div class="row">Mode <span class="seg"><button id="i2d" class="${e.mode3d !== "3d" ? "on" : ""}">2D</button><button id="i3d" class="${e.mode3d === "3d" ? "on" : ""}">3D</button></span></div>`;
  h += field("iDepth", "Depth", 0, 0.8, 0.02, e.depth);
  h += field("iTilt", "Tilt°", -60, 60, 1, e.tilt);
  h += `<label class="row chk"><input type="checkbox" id="iSpin" ${e.spin ? "checked" : ""}> Spin</label>`;
  h += field("iSpinSp", "Spin speed", 0, 2, 0.05, e.spinSpeed);
  h += `<h3>Effect</h3>`;
  h += `<div class="row">Type <select id="iEff">${effOpts}</select></div>`;
  h += field("iAmp", "Amount", 0, 0.5, 0.01, e.effAmp);
  h += field("iFreq", "Frequency", 0.2, 8, 0.2, e.effFreq);
  h += field("iSpeed", "Speed", 0, 4, 0.1, e.effSpeed);
  h += `<h3>Transform @ playhead</h3>`;
  const ed = UI.edit || { x: 0, y: 0, scale: 1, rot: 0, dim: 1, color: e.color };
  h += field("iX", "X", -1, 1, 0.02, +ed.x.toFixed(2));
  h += field("iY", "Y", -1, 1, 0.02, +ed.y.toFixed(2));
  h += field("iScale", "Scale", 0.1, 3, 0.05, +ed.scale.toFixed(2));
  h += field("iRot", "Rotate°", -180, 180, 1, Math.round(ed.rot));
  h += field("iDim", "Brightness", 0, 1, 0.02, +ed.dim.toFixed(2));
  h += `<div class="row">Colour <input type="color" id="iCol" value="${rgb2hex(ed.color || e.color)}"></div>`;
  h += `<div class="swatches" id="iSw"></div>`;
  h += `<div class="row btns"><button id="iKey" class="sm pri">◆ Key here</button><button id="iClearKeys" class="sm">Clear keys</button></div>`;
  h += `<div id="iKeys"></div>`;
  host.innerHTML = h;
  wireInsp(e);
}
function renderKeys(e) {
  const box = $("iKeys"); if (!box) return;
  if (!e.keys.length) { box.innerHTML = '<div class="hint">No keyframes — the transform above is static. Scrub the playhead, set values, then “Key here” to animate.</div>'; return; }
  box.innerHTML = "";
  e.keys.slice().sort((a, b) => a.t - b.t).forEach((k) => {
    const d = document.createElement("div"); d.className = "kf" + (k === UI.selKey ? " sel" : "");
    d.innerHTML = `<span>t=${k.t.toFixed(2)}s</span><span style="flex:1"></span>`;
    const go = document.createElement("button"); go.className = "sm"; go.textContent = "→"; go.title = "go to";
    go.onclick = () => { UI.t = k.t; UI.selKey = k; refreshEdit(); renderInsp(); };
    const del = document.createElement("button"); del.className = "sm"; del.textContent = "✕";
    del.onclick = () => { e.keys = e.keys.filter((x) => x !== k); if (UI.selKey === k) UI.selKey = null; renderInsp(); };
    d.appendChild(go); d.appendChild(del); box.appendChild(d);
  });
}

function wireInsp(e) {
  const regen = () => { if (e.type === "text") e.rawPaths = textRawPaths(e); };
  const sv = (id) => { const s = $(id + "v"); if (s) s.textContent = $(id).value; };
  $("iName").oninput = () => { e.name = $("iName").value; renderEntries(); };
  $("iZone").onchange = () => { e.zone = $("iZone").value; renderEntries(); };
  $("iStart").oninput = () => { e.tStart = clamp(+$("iStart").value, 0, LZ.dur); renderEntries(); };
  $("iEnd").oninput = () => { e.tEnd = clamp(+$("iEnd").value, 0, LZ.dur); renderEntries(); };
  if (e.type === "text") {
    $("iText").oninput = () => { e.text = $("iText").value; regen(); renderEntries(); };
    $("iFont").onchange = () => { e.font = $("iFont").value; regen(); };
    $("iSize").oninput = () => { e.size = +$("iSize").value; sv("iSize"); regen(); };
    $("iTrack").oninput = () => { e.tracking = +$("iTrack").value; sv("iTrack"); regen(); };
  }
  $("i2d").onclick = () => { e.mode3d = "2d"; renderInsp(); };
  $("i3d").onclick = () => { e.mode3d = "3d"; renderInsp(); };
  $("iDepth").oninput = () => { e.depth = +$("iDepth").value; sv("iDepth"); };
  $("iTilt").oninput = () => { e.tilt = +$("iTilt").value; sv("iTilt"); };
  $("iSpin").onchange = () => { e.spin = $("iSpin").checked; };
  $("iSpinSp").oninput = () => { e.spinSpeed = +$("iSpinSp").value; sv("iSpinSp"); };
  $("iEff").onchange = () => { e.effect = $("iEff").value; };
  $("iAmp").oninput = () => { e.effAmp = +$("iAmp").value; sv("iAmp"); };
  $("iFreq").oninput = () => { e.effFreq = +$("iFreq").value; sv("iFreq"); };
  $("iSpeed").oninput = () => { e.effSpeed = +$("iSpeed").value; sv("iSpeed"); };
  // transform editors: static clips edit the base; animated clips edit (or add) the key at the playhead
  const IDS = { x: "iX", y: "iY", scale: "iScale", rot: "iRot", dim: "iDim", color: "iCol" };
  const applyEdit = (prop) => {
    const val = prop === "color" ? hex2rgb($("iCol").value) : +$(IDS[prop]).value;
    if (UI.selKey && Math.abs(UI.selKey.t - UI.t) > 0.05) UI.selKey = null;      // playhead moved away
    if (!UI.selKey && e.keys.length) { UI.selKey = keyAt(e, UI.t); renderKeys(e); }
    if (UI.selKey) UI.selKey.v[prop] = val;
    else if (prop === "color") e.color = val; else e.base[prop] = val;
    refreshEdit();
  };
  ["x", "y", "scale", "rot", "dim"].forEach((k) => $(IDS[k]).oninput = () => { sv(IDS[k]); applyEdit(k); });
  $("iCol").oninput = () => applyEdit("color");
  const swb = $("iSw"); SW.forEach(([c]) => { const d = document.createElement("div"); d.className = "sw"; d.style.background = c;
    d.onclick = () => { $("iCol").value = c; applyEdit("color"); }; swb.appendChild(d); });
  $("iKey").onclick = () => { refreshEdit(); UI.selKey = keyAt(e, UI.t); renderInsp(); };
  $("iClearKeys").onclick = () => { e.keys = []; UI.selKey = null; refreshEdit(); renderInsp(); };
  renderKeys(e);
}
// the key at time t, made from the current look if there is none (never two at one instant)
function keyAt(e, t) {
  let k = e.keys.find((x) => Math.abs(x.t - t) <= 0.05);
  if (!k) { k = { t: +t.toFixed(3), v: Object.assign({}, E.interpKeys(e, t)) }; e.keys.push(k); }
  return k;
}
function syncSliders() {                    // follow the playhead without rebuilding the inspector
  const ed = UI.edit; if (!ed || !$("iX")) return;
  [["iX", ed.x, 2], ["iY", ed.y, 2], ["iScale", ed.scale, 2], ["iRot", ed.rot, 0], ["iDim", ed.dim, 2]].forEach(([id, v, n]) => {
    if (document.activeElement === $(id)) return; $(id).value = +v.toFixed(n); $(id + "v").textContent = +v.toFixed(n); });
}

// ---------- preview ----------
const view = $("view"), vx = view.getContext("2d");
const tl = $("timeline"), tc = tl.getContext("2d");
function f2s(W, H) { const m = 20, s = Math.min(W, H) - m * 2, cx = W / 2, cy = H / 2; return (x, y) => [cx + x * s / 2, cy - y * s / 2]; }
function drawField() {
  const r = view.getBoundingClientRect(), d = devicePixelRatio || 1;
  view.width = r.width * d; view.height = r.height * d; vx.setTransform(d, 0, 0, d, 0, 0);
  vx.fillStyle = "#000"; vx.fillRect(0, 0, r.width, r.height);
  const map = f2s(r.width, r.height);
  vx.strokeStyle = "#161c26"; vx.lineWidth = 1;
  const a = map(-1, 1), b = map(1, -1); vx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
  const comp = E.compositeAt(LZ.entries, UI.t, { spacing: 0.012, blank: 4, dwell: 2, maxPoints: 4000 });
  let total = 0, lit = 0;
  vx.lineWidth = 1.6; vx.lineCap = "round";
  for (const zid in comp) {
    const pts = comp[zid]; total += pts.length;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i]; if (p1.blank || p0.blank) continue;
      const s0 = map(p0.x, p0.y), s1 = map(p1.x, p1.y);
      vx.strokeStyle = `rgb(${p1.r},${p1.g},${p1.b})`; vx.shadowColor = vx.strokeStyle; vx.shadowBlur = 6;
      vx.beginPath(); vx.moveTo(s0[0], s0[1]); vx.lineTo(s1[0], s1[1]); vx.stroke(); lit++;
    }
  }
  vx.shadowBlur = 0;
  const fl = total ? 30000 / total : 0;
  $("stats").innerHTML = `<span>t <b>${UI.t.toFixed(2)}s</b> / ${LZ.dur}s</span><span>entries <b>${LZ.entries.filter((e) => e.enabled !== false).length}</b></span>` +
    `<span>zones lit <b>${Object.keys(comp).length}</b></span><span>points <b>${total}</b></span>` +
    `<span class="${fl < 15 ? "bad" : fl < 24 ? "warn" : ""}">~flicker <b>${fl.toFixed(0)} Hz</b></span>`;
}
function drawTimeline() {
  const r = tl.getBoundingClientRect(), d = devicePixelRatio || 1;
  tl.width = r.width * d; tl.height = r.height * d; tc.setTransform(d, 0, 0, d, 0, 0);
  const W = r.width, H = r.height; tc.clearRect(0, 0, W, H);
  const padL = 4, padT = 4, n = LZ.entries.length, laneH = clamp((H - 18) / Math.max(1, n), 8, 20);
  const x4t = (t) => padL + t / LZ.dur * (W - padL * 2);
  // grid seconds
  tc.font = "10px IBM Plex Mono"; tc.textBaseline = "top";
  for (let s = 0; s <= LZ.dur; s += Math.max(1, Math.round(LZ.dur / 10))) {
    const x = x4t(s); tc.strokeStyle = "#1b2130"; tc.beginPath(); tc.moveTo(x, 0); tc.lineTo(x, H); tc.stroke();
    tc.fillStyle = "#4a5365"; tc.fillText(s + "s", x + 2, 1);
  }
  LZ.entries.forEach((e, i) => {
    const y = padT + 12 + i * laneH;
    const z = zoneById(e.zone), col = rgb2hex(z.color);
    const x0 = x4t(e.tStart), x1 = x4t(e.tEnd);
    tc.fillStyle = e.id === UI.sel ? col : col + "aa"; tc.globalAlpha = e.enabled !== false ? 1 : 0.35;
    tc.fillRect(x0, y, Math.max(3, x1 - x0), laneH - 4);
    tc.globalAlpha = 1; tc.fillStyle = "#0b0d12"; tc.font = "10px IBM Plex Sans";
    tc.fillText((e.name || "").slice(0, 18), x0 + 4, y + 3);
    // keyframe ticks
    (e.keys || []).forEach((k) => { const kx = x4t(k.t); tc.fillStyle = "#fff"; tc.fillRect(kx - 1, y, 2, laneH - 4); });
  });
  // playhead
  const px = x4t(UI.t); tc.strokeStyle = "#f0a84a"; tc.lineWidth = 1.5; tc.beginPath(); tc.moveTo(px, 0); tc.lineTo(px, H); tc.stroke();
}
let raf0 = performance.now();
// cross-page transport sync (Laser Timeline ↔ Sequencer preview): playing page leads, paused follows
const XPORT = ("BroadcastChannel" in window) ? new BroadcastChannel("wli_xport") : null;
let _xportLast = 0, _xportPrevT = -1;
function xbroadcast() { if (!XPORT) return; const now = performance.now(); if (now - _xportLast < 45) return; _xportLast = now;
  XPORT.postMessage({ src: "laser", t: UI.t, playing: UI.playing }); }
if (XPORT) XPORT.onmessage = (e) => { const m = e.data; if (!m || m.src === "laser" || UI.playing) return;
  UI.t = clamp(m.t, 0, LZ.dur); _xportPrevT = UI.t; refreshEdit(); syncSliders(); };

function loop(now) {
  if (UI.playing) { UI.t += (now - UI._last) / 1000; if (UI.t >= LZ.dur) UI.t = 0; refreshEdit(); syncSliders(); }
  UI._last = now;
  drawField(); drawTimeline();
  if (XPORT && (UI.playing || UI.t !== _xportPrevT)) { _xportPrevT = UI.t; xbroadcast(); }   // publish playhead
  requestAnimationFrame(loop);
}

// ---------- export / stream ----------
async function exportIld() {
  const zid = $("expZone").value, frames = E.renderZoneFrames(LZ.entries, zid, LZ.dur, LZ.fps, { spacing: 0.014, blank: 4, dwell: 2, maxPoints: 3000 });
  const name = ($("name").value || "lasershow").replace(/[\/\\:*?"<>|]/g, "").replace(/^[. ]+/, "") + "_" + zoneById(zid).name.replace(/[\s\/\\:*?"<>|]+/g, "");
  const pts = frames.map((f) => f.map((p) => ({ x: p.x, y: p.y, r: p.r | 0, g: p.g | 0, b: p.b | 0, blank: !!p.blank })));
  const j = await (await fetch("/api/export/ild-anim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, frames: pts }) })).json();
  toast(j.ok ? `Exported ${j.frames} frames (${j.points} pts) → ${j.path}` : "Export failed: " + (j.error || ""), 6000);
}
async function streamDac() {
  const btn = $("stream");
  if (UI.dacPlaying) {                                   // stop the live session
    const j = await (await fetch("/api/laser/dac/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
    UI.dacPlaying = false; btn.textContent = "▶ DAC"; btn.classList.remove("live");
    toast("DAC stopped.", 3000); return;
  }
  const zid = $("expZone").value, z = zoneById(zid), ip = ($("dacip").value || z.ip).trim();
  if (!ip) return toast("Enter an Ether Dream DAC IP (or set it on the zone).");
  // render the whole zone as an animation (same pipeline as export) and stream it live, looping
  const framePts = E.renderZoneFrames(LZ.entries, zid, LZ.dur, LZ.fps, { spacing: 0.014, blank: 4, dwell: 2, maxPoints: 3000 });
  const frames = framePts.map((f) => f.map((p) => ({ x: p.x, y: p.y, r: p.r | 0, g: p.g | 0, b: p.b | 0, blank: !!p.blank })));
  if (!frames.some((f) => f.length)) return toast("Nothing on this zone to stream.");
  toast("Connecting to Ether Dream at " + ip + "…");
  const j = await (await fetch("/api/laser/dac/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ip, frames, fps: LZ.fps, pps: 30000 }) })).json();
  if (j.error) return toast(j.error, 6000);
  UI.dacPlaying = true; btn.textContent = "■ DAC"; btn.classList.add("live");
  toast(`Streaming ${frames.length} frames live to ${ip} (looping).`, 5000);
}
function fillExpZones() { $("expZone").innerHTML = LZ.zones.map((z) => `<option value="${z.id}">${z.name}</option>`).join(""); }

// ---------- misc ----------
function toast(m, ms = 2800) { let t = $("_t"); if (!t) { t = document.createElement("div"); t.id = "_t";
  t.style.cssText = "position:fixed;left:50%;bottom:52px;transform:translateX(-50%);z-index:9;background:#1c212c;color:#e7eaf0;border:1px solid #f0a84a;border-radius:9px;padding:10px 16px;font:12px/1.4 'IBM Plex Mono',monospace;white-space:pre-line;max-width:72vw";
  document.body.appendChild(t); } t.textContent = m; t.style.opacity = "1"; clearTimeout(t._h);
  t._h = setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; }, ms); }

// ---------- unified show bridge: store the laser timeline inside the sequence file ----------
async function saveToShow() {
  const name = ($("name").value || "").trim();
  if (!name) return toast("Name the show (field by Export) first");
  let data = {};
  try { const j = await (await fetch("/api/sequence?name=" + encodeURIComponent(name))).json(); if (j && j.data) data = j.data; } catch (e) {}
  data.name = name;
  data.laser = { zones: LZ.zones, entries: LZ.entries, dur: LZ.dur, fps: LZ.fps };
  if (!data.dur || data.dur < LZ.dur) data.dur = LZ.dur;        // show runs at least as long as the laser timeline
  if (!data.fps) data.fps = LZ.fps;
  const r = await (await fetch("/api/sequence", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, data }) })).json();
  toast(r.ok ? `Laser timeline saved into show “${name}”.\nOpen the Sequencer and press ▶ Play Show to run DMX + laser together.` : "Save failed: " + (r.error || ""), 6000);
}
async function loadFromShow() {
  const name = ($("name").value || "").trim();
  if (!name) return toast("Type the show name first");
  const j = await (await fetch("/api/sequence?name=" + encodeURIComponent(name))).json();
  if (!j || !j.data) return toast("No show “" + name + "” found");
  if (!j.data.laser) return toast("That show has no laser timeline yet");
  const L = j.data.laser;
  LZ.zones = (L.zones && L.zones.length) ? L.zones : LZ.zones;
  LZ.entries = L.entries || [];
  LZ.dur = L.dur || LZ.dur; LZ.fps = L.fps || LZ.fps;
  $("dur").value = LZ.dur; $("fps").value = LZ.fps;
  UI.sel = LZ.entries[0] ? LZ.entries[0].id : null;
  renderAll(); toast(`Loaded laser timeline from “${name}” (${LZ.entries.length} clips)`);
}

function wire() {
  $("addZone").onclick = () => { const c = SW[LZ.zones.length % SW.length][0]; LZ.zones.push({ id: uid("z"), name: "Laser " + (LZ.zones.length + 1), ip: "", color: hex2rgb(c) }); renderAll(); };
  $("addText").onclick = addText;
  $("svgfile").onchange = (e) => { const f = e.target.files[0]; if (f) f.text().then((t) => loadSVG(t, f.name.replace(/\.svg$/i, ""))); e.target.value = ""; };
  $("ildfile").onchange = (e) => { const f = e.target.files[0]; if (f) loadILDA(f); e.target.value = ""; };
  $("imgfile").onchange = (e) => { const f = e.target.files[0]; if (!f) return; const u = URL.createObjectURL(f), im = new Image();
    im.onload = () => { loadImage(im, f.name.replace(/\.[^.]+$/, "")); URL.revokeObjectURL(u); }; im.src = u; e.target.value = ""; };
  $("dur").oninput = () => { LZ.dur = clamp(+$("dur").value, 2, 600); };
  $("fps").oninput = () => { LZ.fps = clamp(+$("fps").value, 5, 60); };
  $("play").onclick = () => { UI.playing = !UI.playing; $("play").textContent = UI.playing ? "⏸ Pause" : "▶ Play"; };
  $("stopb").onclick = () => { UI.playing = false; UI.t = 0; $("play").textContent = "▶ Play"; refreshEdit(); };
  $("export").onclick = exportIld;
  $("savetoshow").onclick = saveToShow;
  $("loadfromshow").onclick = loadFromShow;
  $("stream").onclick = streamDac;
  tl.addEventListener("click", (ev) => { const r = tl.getBoundingClientRect(); UI.t = clamp((ev.clientX - r.left - 4) / (r.width - 8) * LZ.dur, 0, LZ.dur); UI.selKey = null; refreshEdit(); if (sel()) renderInsp(); });
  addEventListener("keydown", (ev) => { if (EMBED) return; if (/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return; if (ev.code === "Space") { ev.preventDefault(); $("play").click(); } });
  renderAll();
  if (EMBED) {                              // embedded in the Sequencer: host drives transport/length + supplies the data
    document.body.classList.add("embed");
    ["dur", "fps", "play", "stopb"].forEach((id) => { const el = $(id); if (el) { const lab = el.closest("label"); (lab || el).style.display = "none"; } });
    document.querySelectorAll(".top a.btn").forEach((a) => (a.style.display = "none"));
    ["savetoshow", "loadfromshow"].forEach((id) => { const el = $(id); if (el) el.style.display = "none"; });
    const logo = document.querySelector(".logo"); if (logo) logo.textContent = "◇ Laser";
    try { parent.postMessage({ type: "wli_laser_ready" }, location.origin); } catch (e) {}   // ask host for the show's laser data
  } else { addText(); }                       // standalone page: seed a starter clip
  requestAnimationFrame((n) => { UI._last = n; loop(n); });
}
wire();
