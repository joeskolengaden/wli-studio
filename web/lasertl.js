"use strict";
/* Laser Timeline — animatable laser clips (text, shapes or art) on a timeline,
 * routed to laser zones, with keyframes, stackable effects and oscillators, plus
 * per-projector mapping. Uses LaserFont, LaserFX, LaserMap and LaserEngine. */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = (p) => p + Math.random().toString(36).slice(2, 8);
const E = window.LaserEngine, FX = window.LaserFX, M = window.LaserMap, FT = window.LaserFont;
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const SW = [["#00ff66", "Green"], ["#00ccff", "Cyan"], ["#ff2a2a", "Red"], ["#ffffff", "White"], ["#ff00d4", "Magenta"], ["#ffcc00", "Amber"]];
const hex2rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgb2hex = (c) => "#" + (Array.isArray(c) ? c : [0, 255, 100]).map((v) => clamp(Math.round(v) || 0, 0, 255).toString(16).padStart(2, "0")).join("");

let LZ = {
  zones: [{ id: "z1", name: "Laser 1", ip: "", color: [0, 255, 100] }],
  entries: [], dur: 20, fps: 30, bpm: 120,
};
const UI = { sel: null, selKey: null, t: 0, playing: false, edit: null, _last: 0,
  tab: "clips", zone: "z1", output: false, test: "", testOnDac: false, dacPlaying: false, hot: null,
  open: { clip: true, content: true, transform: true, fx: true, test: true, size: true } };

// ---------- data shape ----------
function normalize() {                       // anything a show file leaves out
  if (!Array.isArray(LZ.zones) || !LZ.zones.length) LZ.zones = [{ id: "z1", name: "Laser 1", ip: "", color: [0, 255, 100] }];
  LZ.zones.forEach((z, i) => { z.id = z.id || "z" + (i + 1); z.name = z.name || "Laser " + (i + 1); z.ip = z.ip || ""; if (!Array.isArray(z.color)) z.color = hex2rgb(SW[i % SW.length][0]); });
  LZ.entries = Array.isArray(LZ.entries) ? LZ.entries.filter(Boolean) : [];
  LZ.entries.forEach((e) => { e.id = e.id || uid("e"); e.base = e.base || {}; e.keys = Array.isArray(e.keys) ? e.keys : []; e.color = Array.isArray(e.color) ? e.color : [0, 255, 100];
    if (!Array.isArray(e.fx)) e.fx = FX.fxList(e); e.mods = Array.isArray(e.mods) ? e.mods : []; });
  LZ.bpm = clamp(Number(LZ.bpm) || 120, 20, 300);
  if (!LZ.zones.some((z) => z.id === UI.zone)) UI.zone = LZ.zones[0].id;
}
function serializeLZ() { return JSON.parse(JSON.stringify({ zones: LZ.zones, entries: LZ.entries, dur: LZ.dur, fps: LZ.fps, bpm: LZ.bpm })); }

// ---------- embed mode: run inside the Sequencer as a live laser panel ----------
const EMBED = new URLSearchParams(location.search).has("embed");
let _postPending = 0, _applyingParent = false, _lastSent = "";
function tellParent(msg) { try { parent.postMessage(msg, location.origin); } catch (e) {} }
function sendLaserData() { clearTimeout(_postPending); const lz = serializeLZ(), now = JSON.stringify(lz); if (now === _lastSent) return; _lastSent = now; tellParent({ type: "wli_laser_data", lz }); }
function postLaserData() {               // tell the host Sequencer about edits so they land in SEQ.laser
  if (!EMBED || _applyingParent) return; clearTimeout(_postPending); _postPending = setTimeout(sendLaserData, 120);
}
function applyLaserData(L) {              // the host sent the show's stored laser timeline
  _applyingParent = true;                // don't echo the host's own data straight back while applying it
  clearTimeout(_postPending);
  if (!L) LZ.entries = [];                // a new or laser-less sequence must not inherit the last one's clips
  else { LZ.zones = (L.zones && L.zones.length) ? L.zones : LZ.zones; LZ.entries = L.entries || [];
    if (L.dur) { LZ.dur = L.dur; $("dur").value = LZ.dur; } if (L.fps) { LZ.fps = L.fps; $("fps").value = LZ.fps; } if (L.bpm) LZ.bpm = L.bpm; }
  normalize();
  if (!sel()) UI.sel = LZ.entries[0] ? LZ.entries[0].id : null;
  UI.selKey = null; refreshEdit(); renderAll(); _lastSent = JSON.stringify(serializeLZ()); _applyingParent = false;
}
if (EMBED) addEventListener("message", (ev) => { const m = ev.data; if (!m || !m.type || ev.origin !== location.origin || ev.source !== parent) return;
  if (m.type === "wli_load_laser") applyLaserData(m.lz);
  else if (m.type === "wli_set_dur") { if (m.dur) { LZ.dur = clamp(+m.dur, 2, 600); $("dur").value = LZ.dur; }
    if (m.fps) { LZ.fps = clamp(+m.fps, 5, 60); $("fps").value = LZ.fps; } if (m.bpm) LZ.bpm = clamp(+m.bpm, 20, 300); _lastSent = JSON.stringify(serializeLZ()); }
});

// ---------- undo / redo (the Sequencer keeps the history when embedded) ----------
const HIST = { undo: [], redo: [], last: "" };
let _commitTimer = 0;
function commit() {
  clearTimeout(_commitTimer); if (EMBED) return;
  const now = JSON.stringify(serializeLZ()); if (now === HIST.last) return;
  if (HIST.last) HIST.undo.push(HIST.last); HIST.redo = []; HIST.last = now;
  let size = HIST.undo.reduce((n, s) => n + s.length, 0);
  while (HIST.undo.length > 1 && (HIST.undo.length > 60 || size > 3e7)) size -= HIST.undo.shift().length;
}
function step(dir) {
  if (EMBED) { sendLaserData(); return tellParent({ type: dir < 0 ? "wli_undo" : "wli_redo" }); }
  commit();
  const from = dir < 0 ? HIST.undo : HIST.redo, to = dir < 0 ? HIST.redo : HIST.undo;
  if (!from.length) return toast(dir < 0 ? "Nothing to undo" : "Nothing to redo");
  to.push(HIST.last); HIST.last = from.pop();
  const keep = UI.sel; Object.assign(LZ, JSON.parse(HIST.last)); normalize(); UI.sel = LZ.entries.some((e) => e.id === keep) ? keep : (LZ.entries[0] || {}).id;
  UI.selKey = null; $("dur").value = LZ.dur; $("fps").value = LZ.fps; $("bpm").value = LZ.bpm; refreshEdit(); renderAll(); testChanged();
}
// every kind of edit (sliders, typing, checkboxes, buttons, dragging) ends up here
function changed() { if (_applyingParent) return; postLaserData(); if (!EMBED) { clearTimeout(_commitTimer); _commitTimer = setTimeout(commit, 350); } }
["input", "change", "click", "pointerup", "keyup"].forEach((type) => addEventListener(type, (ev) => {
  if (ev.target && ev.target.closest && ev.target.closest("#undo,#redo")) return;
  if (type === "keyup" && /^(Shift|Control|Meta|Alt|KeyZ|KeyY)/.test(ev.code)) return;
  changed(); }, true));

// ---------- content builders ----------
function textRawPaths(en) {
  return FT.textToPaths(en.text || "", { font: en.font, size: en.size, tracking: en.tracking })
    .map((p) => ({ color: null, pts: p.pts }));
}
function newEntry(over) {
  return Object.assign({
    id: uid("e"), name: "Clip", type: "shape", zone: curZone(), enabled: true, tStart: 0, tEnd: LZ.dur,
    mode3d: "2d", depth: 0.25, tilt: 25, spin: false, spinSpeed: 0.4, fx: [], mods: [], fadeIn: 0, fadeOut: 0,
    route: { mode: "all", delay: 0, order: "ltr", mirror: "none", rate: 1, sync: false },
    base: { x: 0, y: 0, scale: 1, rot: 0, dim: 1 }, color: [0, 255, 100], keys: [],
  }, over);
}
function insert(en) { LZ.entries.push(en); select(en.id); renderAll(); changed(); }
function addText() {
  const en = newEntry({ name: "Text", type: "text", text: "WLI", font: "simplex", size: 0.7, tracking: 0.8 });
  en.rawPaths = textRawPaths(en); insert(en);
}
function addShape() {
  insert(newEntry({ name: "Shape", shape: "circle", count: 0, rawPaths: FX.makeShape("circle") }));
}
function addLook(look) {
  const parts = FX.lookParts(look);
  insert(newEntry({ name: look.name, shape: look.shape, count: look.count, rawPaths: FX.makeShape(look.shape, look.count), fx: parts.fx, mods: parts.mods,
    color: look.color || [0, 255, 100], base: { x: 0, y: 0, scale: look.scale || 1.3, rot: 0, dim: 1 } }));
}
function addArt(paths, label) {
  insert(newEntry({ name: label || "Art", type: "art", base: { x: 0, y: 0, scale: 1.3, rot: 0, dim: 1 }, color: [0, 204, 255], rawPaths: E.normalizeCentered(paths) }));
}
function curZone() { const e = sel(); return e ? e.zone : (LZ.zones[0] && LZ.zones[0].id) || "z1"; }
function sel() { return LZ.entries.find((e) => e.id === UI.sel); }
function mapZone() { return LZ.zones.find((z) => z.id === UI.zone) || LZ.zones[0]; }
function zoneNames(e) { return E.targetsOf(e, LZ.zones).map((z) => z.name).join(", "); }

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
  [svg, ...svg.querySelectorAll("*")].forEach((el) => [...el.attributes].forEach((a) => { if (/^on|href$/i.test(a.name) || /url\s*\(/i.test(a.value)) el.removeAttribute(a.name); }));
  return document.importNode(svg, true);
}
// the colour an SVG element is drawn in (null = plain black art, which takes the clip colour)
function artColor(el) {
  const cs = getComputedStyle(el), m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(cs.stroke !== "none" ? cs.stroke : cs.fill);
  if (!m) return null; const c = [+m[1], +m[2], +m[3]]; return Math.max(...c) < 40 ? null : c;
}
function loadSVG(text, label) {
  const host = document.createElement("div"); host.style.cssText = "position:absolute;left:-9999px;width:0;height:0;overflow:hidden";
  const svg = safeSVG(text); if (!svg) return toast("Not a valid SVG.");
  host.appendChild(svg); document.body.appendChild(host);
  const paths = [];
  svg.querySelectorAll("path,polyline,polygon,line,rect,circle,ellipse").forEach((el) => {
    let ctm = null; try { ctm = el.getCTM(); } catch (e) {}
    const color = artColor(el);
    for (const poly of sampleEl(el)) { const pts = poly.map(([x, y]) => { if (ctm) { const pt = new DOMPoint(x, y).matrixTransform(ctm); return [pt.x, pt.y]; } return [x, y]; });
      if (pts.length > 1) paths.push({ pts, color }); } });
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
    if (!j.ok || !j.count) return toast(j.error || j.warning || "No frames found in that .ild.", 6000);
    const r4 = (v) => Math.round(v * 1e4) / 1e4;          // finer than a DAC can use, and a much smaller show file
    const frames = j.frames.map((f) => f.paths.map((p) => ({ color: p.color, pts: p.pts.map(([x, y]) => [r4(x), r4(y)]) })));   // dark frames stay: they are part of the timing
    if (!frames.some((pp) => pp.length)) return toast("That .ild had no drawable points.");
    const label = file.name.replace(/\.(ild|ilda)$/i, "");
    // ILDA points are already a consistent [-1,1] field: keep as-is (no per-frame renormalize = no jitter)
    const en = newEntry({ name: label || "ILDA", type: "art", color: [0, 204, 255], rawPaths: frames.find((pp) => pp.length) });
    if (frames.length > 1) { en.frames = frames; en.animFps = 0; en.name = (label || "ILDA") + " (" + frames.length + "f)"; }  // animFps 0 = stretch across the clip
    if (frames.length > 1 && j.fps) {                      // the file says how fast it was: keep that timing
      en.animFps = clamp(j.fps, 1, 60); en.tEnd = en.tStart + frames.length / j.fps;
      if (en.tEnd > LZ.dur) { LZ.dur = Math.min(600, Math.ceil(en.tEnd)); $("dur").value = LZ.dur; }
    }
    insert(en);
    toast("Imported " + j.count + " frame" + (j.count > 1 ? "s" : "") + " · ILDA fmt " + j.formats.join("/") + "." + (j.warning ? "\n⚠ " + j.warning : ""), j.warning ? 8000 : 2800);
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

// ---------- selection + panels ----------
function select(id) { UI.sel = id; UI.selKey = null; refreshEdit(); }
function refreshEdit() { const e = sel(); UI.edit = e ? Object.assign({}, E.interpKeys(e, UI.t)) : null; }
function renderAll() { renderZones(); renderEntries(); renderInsp(); renderMap(); fillExpZones(); if (EMBED) postLaserData(); }

function el(tag, cls, html) { const d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
function button(text, title, fn, cls) { const b = el("button", cls || "sm"); b.textContent = text; b.title = title || ""; b.onclick = (ev) => { ev.stopPropagation(); fn(ev); }; return b; }
function field(id, label, min, max, stepv, val) {
  return `<div class="row">${label} <input type="range" id="${id}" min="${min}" max="${max}" step="${stepv}" value="${val}"><span id="${id}v" class="mono">${val}</span></div>`;
}
const num = (id, label, val, min, max, stepv) => `<div class="row">${label} <input type="number" id="${id}" value="${val}" min="${min}" max="${max}" step="${stepv}"></div>`;
const check = (id, label, on, title) => `<label class="row chk" title="${esc(title || "")}" style="justify-content:flex-start"><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${label}</label>`;
const options = (list, cur) => list.map((v) => { const [val, label] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${String(val) === String(cur) ? "selected" : ""}>${esc(label)}</option>`; }).join("");
const pick = (id, label, list, cur) => `<div class="row">${label} <select id="${id}">${options(list, cur)}</select></div>`;
const section = (key, title, body, count) => `<details data-sec="${key}" ${UI.open[key] ? "open" : ""}><summary>${title}${count ? `<span class="n">${count}</span>` : ""}</summary>${body}</details>`;
function keepSections(host) { host.querySelectorAll("details[data-sec]").forEach((d) => d.addEventListener("toggle", () => { UI.open[d.dataset.sec] = d.open; })); }
const on = (id, type, fn) => { const x = $(id); if (x) x.addEventListener(type, fn); };
const shown = (id) => { const s = $(id + "v"); if (s) s.textContent = $(id).value; };
const numberFrom = (id, d, a, b) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? clamp(v, a, b) : d; };

function renderEntries() {
  const box = $("entryList"); box.innerHTML = "";
  if (!LZ.entries.length) { box.innerHTML = '<div class="hint">No clips yet. Add text, a shape, artwork, or pick a ready-made look.</div>'; return; }
  LZ.entries.forEach((e, i) => {
    const d = el("div", "item" + (e.id === UI.sel ? " sel" : ""));
    d.innerHTML = `<span class="dot" style="background:${rgb2hex(e.color)}"></span><b>${esc(e.name)}</b><small title="${esc(zoneNames(e))}">${esc(zoneNames(e))}</small>`;
    const chk = el("input"); chk.type = "checkbox"; chk.checked = e.enabled !== false; chk.title = "enabled";
    chk.onclick = (ev) => { ev.stopPropagation(); e.enabled = chk.checked; };
    d.appendChild(chk);
    if (e.id === UI.sel) {
      d.appendChild(button("⧉", "Duplicate (Ctrl/Cmd+D)", duplicate));
      if (i > 0) d.appendChild(button("↑", "Move up", () => moveEntry(e, -1)));
      if (i < LZ.entries.length - 1) d.appendChild(button("↓", "Move down", () => moveEntry(e, 1)));
    }
    d.appendChild(button("✕", "Delete clip", () => removeEntry(e)));
    d.onclick = () => { select(e.id); renderAll(); };
    box.appendChild(d);
  });
}
function duplicate() { const e = sel(); if (!e) return; const c = JSON.parse(JSON.stringify(e)); c.id = uid("e"); c.name = e.name + " copy"; LZ.entries.splice(LZ.entries.indexOf(e) + 1, 0, c); select(c.id); renderAll(); changed(); }
function moveEntry(e, d) { const i = LZ.entries.indexOf(e); LZ.entries.splice(i, 1); LZ.entries.splice(i + d, 0, e); renderAll(); changed(); }
function removeEntry(e) { LZ.entries = LZ.entries.filter((x) => x !== e); if (UI.sel === e.id) UI.sel = null; refreshEdit(); renderAll(); changed(); }

function renderInsp() {
  const e = sel(), host = $("insp");
  if (!e) { host.innerHTML = '<div class="hint">Select a clip to edit its content, lasers, movement and effects.</div>'; return; }
  let h = "";
  h += section("clip", "Clip", `<div class="row">Name <input type="text" id="iName" value="${esc(e.name)}"></div>`
    + `<div class="row">Start <input type="number" id="iStart" value="${e.tStart}" min="0" max="600" step="0.1"> End <input type="number" id="iEnd" value="${e.tEnd}" min="0" max="600" step="0.1"></div>`
    + `<div class="row">Fade in <input type="number" id="iFadeIn" value="${e.fadeIn || 0}" min="0" max="60" step="0.1"> out <input type="number" id="iFadeOut" value="${e.fadeOut || 0}" min="0" max="60" step="0.1"></div>`);
  h += section("lasers", "Lasers", routingHtml(e), LZ.zones.length > 1 ? E.targetsOf(e, LZ.zones).length : "");
  h += section("content", "Content", contentHtml(e));
  h += section("transform", "Position & colour", transformHtml(e), e.keys.length ? e.keys.length + " keys" : "");
  const groups = {};
  for (const k in FX.FX) (groups[FX.FX[k].group] = groups[FX.FX[k].group] || []).push(`<option value="${k}">${FX.FX[k].label}</option>`);
  h += section("fx", "Effects", `<div class="row"><select id="iAddFx" style="width:100%"><option value="">+ Add effect…</option>${Object.keys(groups).map((g) => `<optgroup label="${g}">${groups[g].join("")}</optgroup>`).join("")}</select></div><div id="iFx"></div>`, e.fx.length || "");
  h += section("mods", "Oscillators", `<div class="hint">An oscillator swings one setting back and forth, on its own clock or on the beat.</div><div class="row btns"><button id="iAddMod" class="sm">+ Oscillator</button></div><div id="iMods"></div>`, e.mods.length || "");
  h += section("three", "3D", `<div class="row">Mode <span class="seg"><button id="i2d" class="${e.mode3d !== "3d" ? "on" : ""}">2D</button><button id="i3d" class="${e.mode3d === "3d" ? "on" : ""}">3D extrude</button></span></div>`
    + field("iDepth", "Depth", 0, 0.8, 0.02, e.depth != null ? e.depth : 0.25) + field("iTilt", "Tilt°", -60, 60, 1, e.tilt != null ? e.tilt : 25)
    + check("iSpin", "Spin", e.spin) + field("iSpinSp", "Spin speed", 0, 2, 0.05, e.spinSpeed != null ? e.spinSpeed : 0.4));
  host.innerHTML = h; keepSections(host); wireInsp(e);
}
function routingHtml(e) {
  if (LZ.zones.length < 2) return '<div class="hint">Plays on the one laser. Add more zones on the Mapping tab to spread clips across projectors.</div>';
  const targets = E.targetsOf(e, LZ.zones).map((z) => z.id), r = e.route || {};
  let h = `<div class="zonechecks">${LZ.zones.map((z) => `<label class="chk"><input type="checkbox" data-zone="${esc(z.id)}" ${targets.includes(z.id) ? "checked" : ""}> ${esc(z.name)}</label>`).join("")}</div>`;
  if (targets.length < 2) return h;
  const chasing = r.mode === "chase" || r.mode === "bounce";
  h += pick("iRMode", "Spread", [["all", "All together / delayed"], ["chase", "Chase (one at a time)"], ["bounce", "Bounce back and forth"]], r.mode || "all");
  h += pick("iROrder", "Order", [["ltr", "First → last"], ["rtl", "Last → first"], ["inout", "Centre → outside"], ["outin", "Outside → centre"]], r.order || "ltr");
  h += chasing ? num("iRRate", r.sync ? "Steps per beat" : "Steps per second", r.rate != null ? r.rate : 1, 0.05, 20, 0.05)
    : num("iRDelay", r.sync ? "Delay (beats)" : "Delay (seconds)", r.delay || 0, 0, 30, 0.05);
  h += check("iRSync", "Sync to BPM", r.sync);
  h += pick("iRMirror", "Mirror", [["none", "No"], ["alternate", "Every other laser"], ["half", "Second half (symmetry)"]], r.mirror || "none");
  return h;
}
function contentHtml(e) {
  let h = "";
  if (e.type === "text") h += `<div class="row">Text <input type="text" id="iText" value="${esc(e.text || "")}"></div>` + pick("iFont", "Font", FT.FONTS, e.font)
    + field("iSize", "Letter size", 0.1, 2, 0.05, e.size) + field("iTrack", "Tracking", 0, 3, 0.1, e.tracking);
  else if (e.type === "shape") { const s = FX.SHAPES[e.shape] || FX.SHAPES.circle;
    h += pick("iShape", "Shape", Object.keys(FX.SHAPES).map((k) => [k, FX.SHAPES[k].label]), e.shape);
    if (s.count) h += field("iCount", s.count, s.min, s.max, 1, clamp(e.count || s.def, s.min, s.max)); }
  else h += `<div class="hint">Imported artwork (${(e.rawPaths || []).length} strokes${e.frames ? ", " + e.frames.length + " frames" : ""}).</div>`;
  if (e.frames) h += num("iAnimFps", "Playback fps (0 = fit clip)", e.animFps || 0, 0, 60, 1);
  if ((e.rawPaths || []).some((p) => p.color)) h += check("iRecolor", "Replace artwork colours with the clip colour", e.recolor);
  return h;
}
function transformHtml(e) {
  const ed = UI.edit || E.interpKeys(e, UI.t);
  return field("iX", "X", -1, 1, 0.02, +ed.x.toFixed(2)) + field("iY", "Y", -1, 1, 0.02, +ed.y.toFixed(2)) + field("iScale", "Scale", 0.05, 3, 0.05, +ed.scale.toFixed(2))
    + field("iRot", "Rotate°", -360, 360, 1, Math.round(ed.rot)) + field("iDim", "Brightness", 0, 1, 0.02, +ed.dim.toFixed(2))
    + `<div class="row">Colour <input type="color" id="iCol" value="${rgb2hex(ed.color || e.color)}"></div><div class="swatches" id="iSw"></div>`
    + `<div class="row btns"><button id="iKey" class="sm pri">◆ Key here</button><button id="iClearKeys" class="sm">Clear keys</button></div><div id="iKeys"></div>`;
}

function renderKeys(e) {
  const box = $("iKeys"); if (!box) return;
  if (!e.keys.length) { box.innerHTML = '<div class="hint">No keyframes, so the values above are fixed. Move the playhead, set values, then “Key here” to animate.</div>'; return; }
  box.innerHTML = "";
  e.keys.slice().sort((a, b) => a.t - b.t).forEach((k) => {
    const d = el("div", "kf" + (k === UI.selKey ? " sel" : ""), `<span>t=${k.t.toFixed(2)}s</span><span style="flex:1"></span>`);
    const ease = el("select"); ease.title = "How it moves on to the next key"; ease.style.cssText = "padding:1px 3px;font-size:11px";
    ease.innerHTML = options([["linear", "even"], ["in", "ease in"], ["out", "ease out"], ["inout", "ease both"], ["hold", "hold, then jump"]], k.ease || "linear");
    ease.onchange = () => { k.ease = ease.value; };
    d.appendChild(ease);
    d.appendChild(button("→", "Go to this key", () => { UI.t = k.t; UI.selKey = k; refreshEdit(); renderInsp(); }));
    d.appendChild(button("✕", "Delete key", () => { e.keys = e.keys.filter((x) => x !== k); if (UI.selKey === k) UI.selKey = null; refreshEdit(); renderInsp(); changed(); }));
    box.appendChild(d);
  });
}

function renderFx(e) {
  const box = $("iFx"); if (!box) return; box.innerHTML = "";
  if (!e.fx.length) box.innerHTML = '<div class="hint">Effects stack from top to bottom.</div>';
  e.fx.forEach((f, i) => {
    const d = FX.FX[f.type]; if (!d) return;
    const p = FX.params(f), card = el("div", "card" + (f.on === false ? " off" : "")), head = el("div", "head", `<input type="checkbox" title="on / off" ${f.on === false ? "" : "checked"}><b>${d.label}</b>`);
    head.querySelector("input").onchange = (ev) => { f.on = ev.target.checked; card.classList.toggle("off", !f.on); };
    if (i > 0) head.appendChild(button("↑", "Apply earlier", () => { e.fx.splice(i - 1, 0, e.fx.splice(i, 1)[0]); renderInsp(); changed(); }));
    if (i < e.fx.length - 1) head.appendChild(button("↓", "Apply later", () => { e.fx.splice(i + 1, 0, e.fx.splice(i, 1)[0]); renderInsp(); changed(); }));
    head.appendChild(button("✕", "Remove effect", () => { e.fx.splice(i, 1); e.mods = e.mods.filter((m) => !String(m.target).startsWith("fx:" + f.id + ":")); renderInsp(); changed(); }));
    card.appendChild(head);
    const row = (label) => { const r = el("div", "row"); r.appendChild(document.createTextNode(label)); card.appendChild(r); return r; };
    for (const k in d.opts || {}) { const r = row({ map: "Across", axis: "Axis", dir: "Direction", blend: "Blend" }[k] || k), s = el("select");
      s.innerHTML = options(d.opts[k], p[k]); s.onchange = () => { f[k] = s.value; }; r.appendChild(s); }
    for (const q of d.params) {
      const r = row(q.key === "rate" ? `${q.label} (${f.sync ? "per beat" : "per sec"})` : q.label), s = el("input"), v = el("span", "mono");
      s.type = "range"; s.min = q.min; s.max = q.max; s.step = q.step; s.value = p[q.key]; v.textContent = +(+p[q.key]).toFixed(2);
      s.oninput = () => { f[q.key] = +s.value; v.textContent = s.value; }; r.appendChild(s); r.appendChild(v);
    }
    if (d.colors) {
      const r = row("Colours"), wrap = el("span", "swatches"), list = () => (Array.isArray(f.colors) && f.colors.length ? f.colors : d.colors.slice());
      list().forEach((c, ci) => { const inp = el("input"); inp.type = "color"; inp.value = rgb2hex(FX.hex2rgb(c)); inp.oninput = () => { f.colors = list(); f.colors[ci] = inp.value; }; wrap.appendChild(inp); });
      if (list().length < 6) wrap.appendChild(button("+", "Add a colour", () => { f.colors = list().concat("#ffffff"); renderInsp(); changed(); }));
      if (list().length > 2) wrap.appendChild(button("−", "Remove the last colour", () => { f.colors = list().slice(0, -1); renderInsp(); changed(); }));
      r.appendChild(wrap);
    }
    if (d.params.some((q) => q.key === "rate")) { const l = el("label", "row chk", `<input type="checkbox" ${f.sync ? "checked" : ""}> Sync to BPM`); l.style.justifyContent = "flex-start";
      l.querySelector("input").onchange = (ev) => { f.sync = ev.target.checked; renderInsp(); }; card.appendChild(l); }
    box.appendChild(card);
  });
}

function renderMods(e) {
  const box = $("iMods"); if (!box) return; box.innerHTML = "";
  const targets = FX.targets(e);
  e.mods.forEach((m, i) => {
    const tg = targets.find((t) => t.value === m.target) || targets[0], card = el("div", "card" + (m.on === false ? " off" : ""));
    const head = el("div", "head", `<input type="checkbox" title="on / off" ${m.on === false ? "" : "checked"}><b>Oscillator ${i + 1}</b>`);
    head.querySelector("input").onchange = (ev) => { m.on = ev.target.checked; card.classList.toggle("off", !m.on); };
    head.appendChild(button("✕", "Remove", () => { e.mods.splice(i, 1); renderInsp(); changed(); }));
    card.appendChild(head);
    const row = (label, node, value) => { const r = el("div", "row"); r.appendChild(document.createTextNode(label)); r.appendChild(node); if (value) r.appendChild(value); card.appendChild(r); };
    const sel1 = el("select"); sel1.innerHTML = options(targets.map((t) => [t.value, t.label]), m.target); sel1.onchange = () => { m.target = sel1.value; const t = targets.find((x) => x.value === m.target); m.amount = +(t.max * 0.3).toFixed(2); renderInsp(); }; row("Moves", sel1);
    const sel2 = el("select"); sel2.innerHTML = options(FX.WAVES, m.wave); sel2.onchange = () => { m.wave = sel2.value; }; row("Wave", sel2);
    const slider = (label, key, min, max, stepv) => { const s = el("input"), v = el("span", "mono"); s.type = "range"; s.min = min; s.max = max; s.step = stepv; s.value = m[key] || 0; v.textContent = +(+(m[key] || 0)).toFixed(2);
      s.oninput = () => { m[key] = +s.value; v.textContent = s.value; }; row(label, s, v); };
    slider("Amount", "amount", -tg.max, tg.max, tg.max / 100);
    slider(m.sync ? "Speed (per beat)" : "Speed (per sec)", "rate", 0, 8, 0.05);
    slider("Start point", "phase", 0, 1, 0.01);
    const l = el("label", "row chk", `<input type="checkbox" ${m.sync ? "checked" : ""}> Sync to BPM`); l.style.justifyContent = "flex-start";
    l.querySelector("input").onchange = (ev) => { m.sync = ev.target.checked; renderInsp(); }; card.appendChild(l);
    box.appendChild(card);
  });
}

function wireInsp(e) {
  const regen = () => { if (e.type === "text") e.rawPaths = textRawPaths(e); if (e.type === "shape") e.rawPaths = FX.makeShape(e.shape, e.count); };
  on("iName", "input", () => { e.name = $("iName").value; renderEntries(); });
  // while a number is being typed it may be out of range for a moment; keep end after start
  on("iStart", "change", () => { e.tStart = numberFrom("iStart", e.tStart, 0, LZ.dur); if (e.tEnd <= e.tStart) e.tEnd = +(e.tStart + 0.1).toFixed(2); renderInsp(); });
  on("iEnd", "change", () => { e.tEnd = numberFrom("iEnd", e.tEnd, 0, 600); if (e.tEnd <= e.tStart) e.tEnd = +(e.tStart + 0.1).toFixed(2); renderInsp(); });
  on("iFadeIn", "input", () => { e.fadeIn = numberFrom("iFadeIn", 0, 0, 60); });
  on("iFadeOut", "input", () => { e.fadeOut = numberFrom("iFadeOut", 0, 0, 60); });
  // lasers
  $("insp").querySelectorAll("input[data-zone]").forEach((box) => box.addEventListener("change", () => {
    const ids = [...$("insp").querySelectorAll("input[data-zone]")].filter((b) => b.checked).map((b) => b.dataset.zone);
    if (!ids.length) { box.checked = true; return toast("A clip needs at least one laser (use its tick box to switch it off)."); }
    e.zones = ids; e.zone = ids[0]; renderEntries(); renderInsp(); }));
  const route = () => (e.route = e.route || { mode: "all", delay: 0, order: "ltr", mirror: "none", rate: 1, sync: false });
  on("iRMode", "change", () => { route().mode = $("iRMode").value; renderInsp(); });
  on("iROrder", "change", () => { route().order = $("iROrder").value; });
  on("iRRate", "input", () => { route().rate = numberFrom("iRRate", 1, 0.05, 20); });
  on("iRDelay", "input", () => { route().delay = numberFrom("iRDelay", 0, 0, 30); });
  on("iRSync", "change", () => { route().sync = $("iRSync").checked; renderInsp(); });
  on("iRMirror", "change", () => { route().mirror = $("iRMirror").value; });
  // content
  on("iText", "input", () => { e.text = $("iText").value; regen(); });
  on("iFont", "change", () => { e.font = $("iFont").value; regen(); });
  on("iSize", "input", () => { e.size = +$("iSize").value; shown("iSize"); regen(); });
  on("iTrack", "input", () => { e.tracking = +$("iTrack").value; shown("iTrack"); regen(); });
  on("iShape", "change", () => { e.shape = $("iShape").value; const s = FX.SHAPES[e.shape]; e.count = s.def || 0; if (/^Shape/.test(e.name)) e.name = "Shape"; regen(); renderInsp(); });
  on("iCount", "input", () => { e.count = +$("iCount").value; shown("iCount"); regen(); });
  on("iAnimFps", "input", () => { e.animFps = numberFrom("iAnimFps", 0, 0, 60); });
  on("iRecolor", "change", () => { e.recolor = $("iRecolor").checked; });
  // 3D
  on("i2d", "click", () => { e.mode3d = "2d"; renderInsp(); });
  on("i3d", "click", () => { e.mode3d = "3d"; renderInsp(); });
  on("iDepth", "input", () => { e.depth = +$("iDepth").value; shown("iDepth"); });
  on("iTilt", "input", () => { e.tilt = +$("iTilt").value; shown("iTilt"); });
  on("iSpin", "change", () => { e.spin = $("iSpin").checked; });
  on("iSpinSp", "input", () => { e.spinSpeed = +$("iSpinSp").value; shown("iSpinSp"); });
  // effects + oscillators
  on("iAddFx", "change", () => { const f = FX.newFx($("iAddFx").value); if (f) { e.fx.push(f); renderInsp(); } });
  on("iAddMod", "click", () => { e.mods.push(FX.newMod("x")); renderInsp(); });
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
  ["x", "y", "scale", "rot", "dim"].forEach((k) => on(IDS[k], "input", () => { shown(IDS[k]); applyEdit(k); }));
  on("iCol", "input", () => applyEdit("color"));
  const swb = $("iSw"); SW.forEach(([c, name]) => { const d = el("div", "sw"); d.style.background = c; d.title = name;
    d.onclick = () => { $("iCol").value = c; applyEdit("color"); }; swb.appendChild(d); });
  on("iKey", "click", () => { refreshEdit(); UI.selKey = keyAt(e, UI.t); renderInsp(); });
  on("iClearKeys", "click", () => { e.keys = []; UI.selKey = null; refreshEdit(); renderInsp(); });
  renderKeys(e); renderFx(e); renderMods(e);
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

// ---------- mapping panel ----------
function renderZones() {
  const box = $("zoneList"); box.innerHTML = "";
  LZ.zones.forEach((z) => {
    const o = M.norm(z.out), d = el("div", "item" + (z.id === UI.zone ? " sel" : ""));
    d.innerHTML = `<span class="dot" style="background:${rgb2hex(z.color)}"></span><b>${esc(z.name)}</b><small>${esc(z.ip || "no DAC")}</small>`;
    const flag = (key, label, title) => { const b = button(label, title, () => { z.out = M.norm(z.out); z.out[key] = !z.out[key]; renderZones(); changed(); }); if (o[key]) b.classList.add("on"); d.appendChild(b); };
    flag("mute", "M", "Mute: send nothing to this laser"); flag("solo", "S", "Solo: only soloed lasers play");
    d.appendChild(button("✕", "Remove zone", () => removeZone(z)));
    d.onclick = () => { if (UI.zone !== z.id) { UI.zone = z.id; UI.hot = null; renderZones(); renderMap(); testChanged(); } };
    box.appendChild(d);
  });
}
function addZone() {
  const id = uid("z"); LZ.zones.push({ id, name: "Laser " + (LZ.zones.length + 1), ip: "", color: hex2rgb(SW[LZ.zones.length % SW.length][0]) });
  UI.zone = id; renderAll(); testChanged(); changed();
}
function removeZone(z) {
  if (LZ.zones.length <= 1) return toast("Keep at least one zone");
  if (z.id === UI.zone) stopTest();
  LZ.zones = LZ.zones.filter((x) => x !== z);
  LZ.entries.forEach((e) => {
    if (Array.isArray(e.zones)) e.zones = e.zones.filter((id) => id !== z.id);
    if (e.zone === z.id) e.zone = (e.zones && e.zones[0]) || LZ.zones[0].id;
  });
  normalize(); renderAll(); changed();
}

const MASK_NAMES = { rect: "Box", ellipse: "Oval", quad: "Four corners" };
function renderMap() {
  const host = $("mapInsp"), z = mapZone(), o = (z.out = M.norm(z.out));
  let h = section("projector", "Projector", `<div class="row">Name <input type="text" id="mName" value="${esc(z.name)}"></div>`
    + `<div class="row">DAC IP <input type="text" id="mIp" value="${esc(z.ip)}" placeholder="Ether Dream IP"></div>`);
  h += section("test", "Test pattern", pick("mTest", "Pattern", [["", "Off (show the clips)"]].concat(M.TESTS), UI.test)
    + `<div class="row btns"><button id="mProject" class="sm ${UI.testOnDac ? "live" : ""}">${UI.testOnDac ? "■ Stop projecting" : "▶ Project on this laser"}</button></div>`
    + `<div class="hint">Projects the pattern from this zone's DAC and follows your changes, so you can align it on the wall.</div>`);
  h += section("size", "Size & position", field("m_sizeX", "Width", 0.05, 2, 0.01, o.sizeX) + field("m_sizeY", "Height", 0.05, 2, 0.01, o.sizeY)
    + field("m_posX", "Move X", -1, 1, 0.01, o.posX) + field("m_posY", "Move Y", -1, 1, 0.01, o.posY) + field("m_rot", "Rotate°", -180, 180, 1, o.rot)
    + check("m_flipX", "Flip left-right", o.flipX) + check("m_flipY", "Flip upside down", o.flipY) + check("m_swap", "Swap X and Y", o.swap));
  h += section("geo", "Geometry", field("m_keyX", "Keystone X", -1, 1, 0.01, o.keyX) + field("m_keyY", "Keystone Y", -1, 1, 0.01, o.keyY)
    + field("m_bowX", "Bow X", -1, 1, 0.01, o.bowX) + field("m_bowY", "Bow Y", -1, 1, 0.01, o.bowY)
    + field("m_shearX", "Shear X", -1, 1, 0.01, o.shearX) + field("m_shearY", "Shear Y", -1, 1, 0.01, o.shearY));
  h += section("warp", "Corner & mesh warp", pick("mGrid", "Points", [[2, "4 corners"], [3, "3 × 3 mesh"], [5, "5 × 5 mesh"], [9, "9 × 9 mesh"]], o.gridN)
    + (o.gridN === 2 ? check("m_persp", "Perspective (flat wall seen at an angle)", o.persp) : "")
    + `<div class="row btns"><button id="mResetWarp" class="sm">Reset warp</button></div><div class="hint">Drag the blue points in the view. Arrow keys nudge the last one (Shift for bigger steps).</div>`);
  h += section("masks", "Blocking areas", `<div class="row btns"><button id="mAddRect" class="sm">+ Box</button><button id="mAddOval" class="sm">+ Oval</button><button id="mAddQuad" class="sm">+ Corners</button><button id="mHorizon" class="sm" title="Block everything below the middle of the field">+ Below horizon</button></div>`
    + `<div id="mMasks"></div><div class="hint">No light is sent inside a blocking area. This is a software aid, <b>not a safety system</b>: protect people with physical masking and the projector's own safety hardware.</div>`, o.masks.length || "");
  const calRow = (ch, label) => `<tr><th>${label}</th>${o["cal" + ch].map((v, i) => `<td><input type="number" data-cal="${ch}" data-i="${i}" min="0" max="100" step="1" value="${Math.round(v * 100)}"></td>`).join("")}</tr>`;
  h += section("colour", "Brightness & colour", field("m_bright", "Brightness", 0, 1, 0.01, o.bright)
    + `<div class="hint">Output % for each input level. Use the calibration test patterns: adjust until the four lines step down evenly.</div>`
    + `<table class="cal"><tr><th></th><th>0</th><th>25</th><th>50</th><th>75</th><th>100</th></tr>${calRow("R", "R")}${calRow("G", "G")}${calRow("B", "B")}</table>`
    + field("m_colorShift", "Colour delay", -12, 12, 1, o.colorShift) + `<div class="hint">Raise or lower until line ends are clean, with no tails or gaps.</div>`);
  h += section("scan", "Scanner", num("m_pps", "Points per second", o.pps, 1000, 100000, 1000) + num("m_maxPoints", "Max points per frame", o.maxPoints, 100, 16000, 100)
    + field("m_spacing", "Point spacing", 0.004, 0.08, 0.001, o.spacing) + field("m_blank", "Blanking points", 0, 16, 1, o.blank)
    + field("m_dwell", "Line end dwell", 0, 12, 1, o.dwell) + field("m_corner", "Corner dwell", 0, 12, 1, o.corner));
  h += `<div class="row btns"><select id="mCopy"><option value="">Copy mapping from…</option>${options(LZ.zones.filter((x) => x !== z).map((x) => [x.id, x.name]), "")}</select><button id="mReset" class="sm">Reset all</button></div>`;
  host.innerHTML = h; keepSections(host); wireMap(z, o); renderMasks(z, o);
}
function renderMasks(z, o) {
  const box = $("mMasks"); box.innerHTML = "";
  o.masks.forEach((m, i) => {
    const card = el("div", "card" + (m.on ? "" : " off")), head = el("div", "head", `<input type="checkbox" title="on / off" ${m.on ? "checked" : ""}><b>${MASK_NAMES[m.type]} ${i + 1}</b>`);
    head.querySelector("input").onchange = (ev) => { m.on = ev.target.checked; card.classList.toggle("off", !m.on); testChanged(); };
    head.appendChild(button("✕", "Remove", () => { o.masks.splice(i, 1); UI.hot = null; renderMap(); testChanged(); changed(); }));
    card.appendChild(head);
    const r = el("div", "row"), s = el("input"), v = el("span", "mono"); r.appendChild(document.createTextNode("Block"));
    s.type = "range"; s.min = 0; s.max = 100; s.step = 1; s.value = Math.round(m.reduce * 100); v.textContent = s.value + "%";
    s.oninput = () => { m.reduce = s.value / 100; v.textContent = s.value + "%"; testChanged(); }; r.appendChild(s); r.appendChild(v); card.appendChild(r);
    const l = el("label", "row chk", `<input type="checkbox" ${m.invert ? "checked" : ""}> Invert (allow only inside)`); l.style.justifyContent = "flex-start";
    l.querySelector("input").onchange = (ev) => { m.invert = ev.target.checked; testChanged(); }; card.appendChild(l);
    box.appendChild(card);
  });
}
function addMask(z, o, m) { m.id = uid("m"); m.on = true; m.reduce = 1; m.invert = false; o.masks.push(m); UI.hot = { kind: "mask", i: o.masks.length - 1 }; UI.open.masks = true; renderMap(); testChanged(); changed(); }
function wireMap(z, o) {
  on("mName", "input", () => { z.name = $("mName").value || z.name; renderZones(); renderEntries(); fillExpZones(); });
  on("mIp", "change", () => { z.ip = $("mIp").value.trim(); renderZones(); testChanged(); });
  on("mTest", "change", () => { UI.test = $("mTest").value; if (!UI.test) stopTest(); else testChanged(); });
  on("mProject", "click", () => (UI.testOnDac ? stopTest() : startTest()));
  for (const k of ["sizeX", "sizeY", "posX", "posY", "rot", "keyX", "keyY", "bowX", "bowY", "shearX", "shearY", "bright", "colorShift", "spacing", "blank", "dwell", "corner"])
    on("m_" + k, "input", () => { o[k] = +$("m_" + k).value; shown("m_" + k); testChanged(); });
  for (const k of ["pps", "maxPoints"]) on("m_" + k, "change", () => { o[k] = M.norm({ [k]: $("m_" + k).value })[k]; $("m_" + k).value = o[k]; testChanged(); });
  for (const k of ["flipX", "flipY", "swap", "persp"]) on("m_" + k, "change", () => { o[k] = $("m_" + k).checked; testChanged(); });
  $("mapInsp").querySelectorAll("input[data-cal]").forEach((inp) => inp.addEventListener("input", () => {
    const v = parseFloat(inp.value); if (Number.isFinite(v)) { o["cal" + inp.dataset.cal][+inp.dataset.i] = clamp(v / 100, 0, 1); testChanged(); } }));
  on("mGrid", "change", () => { const n = +$("mGrid").value; o.grid = M.resizeGrid(o, n); o.gridN = n; UI.hot = null; renderMap(); testChanged(); });
  on("mResetWarp", "click", () => { o.grid = M.identityGrid(o.gridN); renderMap(); testChanged(); });
  on("mAddRect", "click", () => addMask(z, o, { type: "rect", x: 0, y: 0, w: 0.6, h: 0.4 }));
  on("mAddOval", "click", () => addMask(z, o, { type: "ellipse", x: 0, y: 0, w: 0.6, h: 0.4 }));
  on("mAddQuad", "click", () => addMask(z, o, { type: "quad", pts: [[-0.4, 0.3], [0.4, 0.3], [0.4, -0.3], [-0.4, -0.3]] }));
  on("mHorizon", "click", () => addMask(z, o, { type: "rect", x: 0, y: -0.5, w: 2, h: 1 }));
  on("mCopy", "change", () => { const src = LZ.zones.find((x) => x.id === $("mCopy").value); if (!src) return;
    const c = JSON.parse(JSON.stringify(M.norm(src.out))); c.mute = o.mute; c.solo = o.solo; z.out = c; UI.hot = null; renderMap(); testChanged(); toast("Copied mapping from " + src.name); });
  on("mReset", "click", () => { z.out = M.norm(); UI.hot = null; renderMap(); renderZones(); testChanged(); });
}

// ---------- test pattern on the real projector ----------
const post = async (url, body) => (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
let _testTimer = 0, _testChain = Promise.resolve();
function sendTest() {                                   // one DAC request at a time, always the newest settings
  _testChain = _testChain.then(async () => {
    if (!UI.testOnDac) return;
    const z = mapZone(), o = M.norm(z.out), ip = (z.ip || "").trim();
    const frame = E.zonePoints(LZ, z.id, 0, { test: UI.test });
    try { const j = await post("/api/laser/dac/start", { ip, frames: [frame], fps: 30, pps: o.pps });
      if (j.error) { toast(j.error, 6000); UI.testOnDac = false; renderMap(); }
      else watchDac();
    } catch (e) { toast("Lost contact with the WLI Studio server"); UI.testOnDac = false; renderMap(); }
  });
}
function testChanged() { if (!UI.testOnDac) return; if (!(mapZone().ip || "").trim()) return stopTest(); clearTimeout(_testTimer); _testTimer = setTimeout(sendTest, 250); }
function startTest() {
  if (!(mapZone().ip || "").trim()) return toast("Enter this zone's DAC IP first.");
  if (!UI.test) UI.test = M.TESTS[0];
  if (UI.dacPlaying) dacButtonIdle();
  UI.testOnDac = true; renderMap(); sendTest();
}
function stopTest() {
  clearTimeout(_testTimer); const was = UI.testOnDac; UI.testOnDac = false;
  if (was) _testChain = _testChain.then(() => post("/api/laser/dac/stop", {}).catch(() => {}));
  renderMap();
}
addEventListener("pagehide", () => { if (UI.testOnDac) navigator.sendBeacon("/api/laser/dac/stop", new Blob(["{}"], { type: "application/json" })); });

// ---------- views ----------
const view = $("view"), vx = view.getContext("2d");
const tl = $("timeline"), tc = tl.getContext("2d");
const DRAWN = { field: null };                    // what was last drawn, for pointer hits
function sizeCanvas(c, g) { const r = c.getBoundingClientRect(), d = devicePixelRatio || 1, w = Math.round(r.width * d), h = Math.round(r.height * d);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } g.setTransform(d, 0, 0, d, 0, 0); return [r.width, r.height]; }
function square(x, y, side, span) {             // field coords -> pixels for a square view showing -span..span
  const k = side / (2 * span), cx = x + side / 2, cy = y + side / 2;
  return { X: (v) => cx + v * k, Y: (v) => cy - v * k, fx: (px) => (px - cx) / k, fy: (py) => (cy - py) / k, k };
}
function fieldFrame(s, color, label) {
  vx.strokeStyle = color; vx.lineWidth = 1; vx.strokeRect(s.X(-1), s.Y(1), s.X(1) - s.X(-1), s.Y(-1) - s.Y(1));
  if (label) { vx.fillStyle = "#9aa3b2"; vx.font = "11px 'IBM Plex Mono',monospace"; vx.textAlign = "center"; vx.fillText(label, s.X(0), s.Y(-1) + 14); }
}
let _barState = "";
function renderBar() {
  const want = UI.tab === "map" ? "map" : "clips";
  if (_barState === want) return; _barState = want;
  const bar = $("cvbar");
  if (want === "map") bar.innerHTML = "Projector output";
  else { bar.innerHTML = `<label class="chk" title="Show the clips after each projector's size, warp, masks and colour settings"><input type="checkbox" id="vOutput" ${UI.output ? "checked" : ""}> Projector output</label>`;
    $("vOutput").onchange = (ev) => { UI.output = ev.target.checked; }; }
}
function drawField() {
  const [W, H] = sizeCanvas(view, vx); if (!W || !H) return;
  renderBar();
  vx.fillStyle = "#000"; vx.fillRect(0, 0, W, H);
  const stats = [];
  DRAWN.field = null;
  if (UI.tab === "map") {
    const z = mapZone(), o = M.norm(z.out), side = Math.max(40, Math.min(W, H) - 16), s = square((W - side) / 2, (H - side) / 2, side, 1.2);
    DRAWN.field = s;
    fieldFrame(s, "#2a3344");
    const pts = E.zonePoints(LZ, z.id, UI.t, UI.test ? { test: UI.test } : {});
    E.drawPoints(vx, pts, s.X, s.Y, 1.6, 6); stats.push([z, pts, o]);
    drawMasks(s, o); drawMesh(s, o);
  } else {
    const n = LZ.zones.length;
    let cols = 1; const size = (c) => Math.min(W / c, H / Math.ceil(n / c));      // the split giving the biggest views
    for (let c = 2; c <= n; c++) if (size(c) > size(cols)) cols = c;
    const rows = Math.ceil(n / cols);
    const cell = Math.min(W / cols, H / rows), side = Math.max(30, cell - 24), x0 = (W - cols * cell) / 2, y0 = (H - rows * cell) / 2;
    LZ.zones.forEach((z, i) => {
      const s = square(x0 + (i % cols) * cell + (cell - side) / 2, y0 + Math.floor(i / cols) * cell + (cell - side) / 2 - 4, side, 1.02);
      const pts = E.zonePoints(LZ, z.id, UI.t, { mapped: UI.output });
      fieldFrame(s, "#161c26", n > 1 ? z.name : "");
      vx.save(); vx.beginPath(); vx.rect(s.X(-1.02), s.Y(1.02), side, side); vx.clip(); E.drawPoints(vx, pts, s.X, s.Y, 1.6, 6); vx.restore();
      stats.push([z, pts, M.norm(z.out)]);
    });
  }
  const parts = [`<span>t <b>${UI.t.toFixed(2)}s</b> / ${LZ.dur}s</span>`, `<span>${LZ.bpm} BPM</span>`];
  for (const [z, pts, o] of stats) { const hz = pts.length ? o.pps / pts.length : 0;
    parts.push(`<span class="${pts.length && hz < 15 ? "bad" : pts.length && hz < 24 ? "warn" : ""}" title="Below about 24 Hz the picture visibly flickers: raise point spacing or draw less">${esc(z.name)} <b>${pts.length}</b> pts${pts.length ? ` · ${hz.toFixed(0)} Hz` : ""}</span>`); }
  const html = parts.join("");
  if (html !== drawField.last) { drawField.last = html; $("stats").innerHTML = html; }
}
function drawMasks(s, o) {
  o.masks.forEach((m, i) => {
    const hot = UI.hot && UI.hot.kind === "mask" && UI.hot.i === i;
    vx.strokeStyle = m.on ? (hot ? "#ff9a9c" : "#ff6b6e") : "#555"; vx.fillStyle = `rgba(255,107,110,${m.on ? 0.06 + 0.12 * m.reduce : 0.03})`; vx.lineWidth = hot ? 2 : 1.2;
    vx.setLineDash(m.invert ? [6, 4] : []); vx.beginPath();
    if (m.type === "quad") m.pts.forEach(([x, y], j) => vx[j ? "lineTo" : "moveTo"](s.X(x), s.Y(y)));
    else if (m.type === "ellipse") vx.ellipse(s.X(m.x), s.Y(m.y), m.w / 2 * s.k, m.h / 2 * s.k, 0, 0, Math.PI * 2);
    else vx.rect(s.X(m.x - m.w / 2), s.Y(m.y + m.h / 2), m.w * s.k, m.h * s.k);
    vx.closePath(); vx.fill(); vx.stroke(); vx.setLineDash([]);
    vx.fillStyle = "#ff6b6e";
    for (const [x, y] of maskHandles(m)) vx.fillRect(s.X(x) - 4, s.Y(y) - 4, 8, 8);
  });
}
const maskHandles = (m) => (m.type === "quad" ? m.pts : [[m.x + m.w / 2, m.y - m.h / 2]]);
function drawMesh(s, o) {
  const n = o.gridN, p = (i, j) => o.grid[j * n + i];
  vx.strokeStyle = "rgba(79,208,224,.45)"; vx.lineWidth = 1; vx.beginPath();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (i + 1 < n) { vx.moveTo(s.X(p(i, j)[0]), s.Y(p(i, j)[1])); vx.lineTo(s.X(p(i + 1, j)[0]), s.Y(p(i + 1, j)[1])); }
    if (j + 1 < n) { vx.moveTo(s.X(p(i, j)[0]), s.Y(p(i, j)[1])); vx.lineTo(s.X(p(i, j + 1)[0]), s.Y(p(i, j + 1)[1])); }
  }
  vx.stroke();
  o.grid.forEach(([x, y], i) => { const hot = UI.hot && UI.hot.kind === "grid" && UI.hot.i === i;
    vx.fillStyle = hot ? "#f0a84a" : "#4fd0e0"; vx.beginPath(); vx.arc(s.X(x), s.Y(y), hot ? 6 : n > 5 ? 3.5 : 5, 0, Math.PI * 2); vx.fill(); });
}

// pointer editing of warp points and blocking areas
function hitMap(o, x, y, reach) {
  const close = (q) => Math.hypot(q[0] - x, q[1] - y) <= reach;
  for (let i = o.masks.length - 1; i >= 0; i--) { const h = maskHandles(o.masks[i]).findIndex(close); if (h >= 0) return { kind: "mask", i, corner: h }; }
  const g = o.grid.findIndex(close); if (g >= 0) return { kind: "grid", i: g };
  for (let i = o.masks.length - 1; i >= 0; i--) if (M.inMask(o.masks[i], x, y)) return { kind: "mask", i };
  return null;
}
function movePoint(o, hit, dx, dy) {
  const mv = (q) => { q[0] = clamp(+(q[0] + dx).toFixed(4), -1.5, 1.5); q[1] = clamp(+(q[1] + dy).toFixed(4), -1.5, 1.5); };
  if (hit.kind === "grid") return mv(o.grid[hit.i]);
  const m = o.masks[hit.i]; if (!m) return;
  if (m.type === "quad") { if (hit.corner != null) mv(m.pts[hit.corner]); else m.pts.forEach(mv); return; }
  if (hit.corner != null) {                             // drag the lower-right corner, keep the upper-left one
    const nw = clamp(m.w + dx, 0.02, 4), nh = clamp(m.h - dy, 0.02, 4); m.x += (nw - m.w) / 2; m.y -= (nh - m.h) / 2; m.w = nw; m.h = nh;
  } else { m.x = clamp(m.x + dx, -1.5, 1.5); m.y = clamp(m.y + dy, -1.5, 1.5); }
}
view.addEventListener("pointerdown", (ev) => {
  if (UI.tab !== "map" || !DRAWN.field) return;
  const s = DRAWN.field, r = view.getBoundingClientRect(), z = mapZone(), o = (z.out = M.norm(z.out));
  let x = s.fx(ev.clientX - r.left), y = s.fy(ev.clientY - r.top);
  const hit = hitMap(o, x, y, 10 / s.k); UI.hot = hit; view.focus();
  if (!hit) return;
  ev.preventDefault(); view.setPointerCapture(ev.pointerId);
  const move = (m) => { const nx = s.fx(m.clientX - r.left), ny = s.fy(m.clientY - r.top); movePoint(o, hit, nx - x, ny - y); x = nx; y = ny; testChanged(); changed(); };
  const end = () => { view.removeEventListener("pointermove", move); renderMap(); };
  view.addEventListener("pointermove", move); view.addEventListener("lostpointercapture", end, { once: true });
});
view.addEventListener("keydown", (ev) => {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[ev.key];
  if (UI.tab !== "map" || !UI.hot) return;
  const z = mapZone(), o = (z.out = M.norm(z.out));
  if (d) { ev.preventDefault(); const k = ev.shiftKey ? 0.05 : 0.005; movePoint(o, UI.hot, d[0] * k, d[1] * k); testChanged(); changed(); }
  else if ((ev.key === "Delete" || ev.key === "Backspace") && UI.hot.kind === "mask") { ev.preventDefault(); ev.stopPropagation(); o.masks.splice(UI.hot.i, 1); UI.hot = null; renderMap(); testChanged(); changed(); }
});

// ---------- timeline ----------
const PAD = 4, TOP = 16;
const laneH = (H) => clamp((H - TOP - 2) / Math.max(1, LZ.entries.length), 8, 20);
const x4t = (t, W) => PAD + t / LZ.dur * (W - PAD * 2);
const t4x = (x, W) => clamp((x - PAD) / (W - PAD * 2) * LZ.dur, 0, LZ.dur);
function drawTimeline() {
  const [W, H] = sizeCanvas(tl, tc); if (!W || !H) return; tc.clearRect(0, 0, W, H);
  const lh = laneH(H), beat = 60 / LZ.bpm;
  if (beat / LZ.dur * W > 7) { tc.strokeStyle = "#131824"; for (let b = 0; b <= LZ.dur; b += beat) { const x = x4t(b, W); tc.beginPath(); tc.moveTo(x, TOP - 3); tc.lineTo(x, H); tc.stroke(); } }
  tc.font = "10px 'IBM Plex Mono',monospace"; tc.textBaseline = "top"; tc.textAlign = "left";
  for (let s = 0; s <= LZ.dur; s += Math.max(1, Math.round(LZ.dur / 10))) {
    const x = x4t(s, W); tc.strokeStyle = "#1b2130"; tc.beginPath(); tc.moveTo(x, 0); tc.lineTo(x, H); tc.stroke();
    tc.fillStyle = "#4a5365"; tc.fillText(s + "s", x + 2, 1);
  }
  LZ.entries.forEach((e, i) => {
    const y = TOP + i * lh, z = E.targetsOf(e, LZ.zones)[0], col = rgb2hex(z.color);
    const x0 = x4t(clamp(e.tStart, 0, LZ.dur), W), x1 = x4t(clamp(e.tEnd, 0, LZ.dur), W), w = Math.max(3, x1 - x0);
    tc.globalAlpha = e.enabled !== false ? 1 : 0.35; tc.fillStyle = e.id === UI.sel ? col : col + "99"; tc.fillRect(x0, y, w, lh - 3); tc.globalAlpha = 1;
    tc.fillStyle = "#0b0d12"; tc.font = "10px 'IBM Plex Sans',sans-serif"; tc.fillText((e.name || "").slice(0, Math.max(0, Math.floor(w / 6))), x0 + 5, y + Math.max(0, (lh - 14) / 2));
    for (const k of e.keys || []) { const kx = x4t(k.t, W); tc.fillStyle = "#fff"; tc.fillRect(kx - 1, y, 2, lh - 3); }
  });
  const px = x4t(UI.t, W); tc.strokeStyle = "#f0a84a"; tc.lineWidth = 1.5; tc.beginPath(); tc.moveTo(px, 0); tc.lineTo(px, H); tc.stroke(); tc.lineWidth = 1;
}
function scrub(t) { UI.t = t; UI.selKey = null; refreshEdit(); syncSliders(); }
tl.addEventListener("pointerdown", (ev) => {
  const r = tl.getBoundingClientRect(), W = r.width, x = ev.clientX - r.left, y = ev.clientY - r.top;
  const i = Math.floor((y - TOP) / laneH(r.height)), e = y >= TOP ? LZ.entries[i] : null;
  let mode = "head", key = null;
  if (e) {
    const x0 = x4t(e.tStart, W), x1 = x4t(Math.min(e.tEnd, LZ.dur), W);
    key = (e.keys || []).find((k) => Math.abs(x4t(k.t, W) - x) <= 4);
    if (key) mode = "key"; else if (Math.abs(x - x0) <= 6) mode = "start"; else if (Math.abs(x - x1) <= 6) mode = "end"; else if (x > x0 && x < x1) mode = "move";
    if (mode !== "head" && UI.sel !== e.id) { select(e.id); renderEntries(); renderInsp(); }
  }
  ev.preventDefault(); tl.setPointerCapture(ev.pointerId);
  const t0 = t4x(x, W), from = e && { start: e.tStart, end: e.tEnd, keys: (e.keys || []).map((k) => k.t) };
  let moved = false;
  const snap = (t, m) => { const u = m.shiftKey ? 60 / LZ.bpm : 0.05; return +(Math.round(t / u) * u).toFixed(3); };
  const move = (m) => {
    const t = t4x(m.clientX - r.left, W);
    if (mode === "head") return scrub(t);
    if (!moved && Math.abs(m.clientX - r.left - x) < 3) return; moved = true;
    if (mode === "key") key.t = clamp(snap(t, m), 0, LZ.dur);
    else if (mode === "start") e.tStart = clamp(snap(t, m), 0, e.tEnd - 0.1);
    else if (mode === "end") e.tEnd = clamp(snap(t, m), e.tStart + 0.1, LZ.dur);
    else { const d = clamp(snap(from.start + t - t0, m), 0, Math.max(0, LZ.dur - (from.end - from.start))) - from.start;
      e.tStart = +(from.start + d).toFixed(3); e.tEnd = +(from.end + d).toFixed(3); e.keys.forEach((k, j) => { k.t = +(from.keys[j] + d).toFixed(3); }); }
    refreshEdit(); changed();
  };
  const end = () => { tl.removeEventListener("pointermove", move); if (moved) { renderEntries(); renderInsp(); } else if (mode !== "head") scrub(t0); };
  if (mode === "head") scrub(t0);
  tl.addEventListener("pointermove", move); tl.addEventListener("lostpointercapture", end, { once: true });
});
tl.addEventListener("pointermove", (ev) => {
  if (ev.buttons) return;
  const r = tl.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top, e = y >= TOP ? LZ.entries[Math.floor((y - TOP) / laneH(r.height))] : null;
  tl.style.cursor = !e ? "pointer" : Math.abs(x - x4t(e.tStart, r.width)) <= 6 || Math.abs(x - x4t(Math.min(e.tEnd, LZ.dur), r.width)) <= 6 ? "ew-resize" : x > x4t(e.tStart, r.width) && x < x4t(e.tEnd, r.width) ? "grab" : "pointer";
});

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
  if (UI.t > LZ.dur) { UI.t = 0; refreshEdit(); syncSliders(); }   // the timeline got shorter
  drawField(); drawTimeline();
  if (XPORT && (UI.playing || UI.t !== _xportPrevT)) { _xportPrevT = UI.t; xbroadcast(); }   // publish playhead
  requestAnimationFrame(loop);
}

// ---------- export / stream ----------
const fileSafe = (s) => String(s).replace(/[\/\\:*?"<>|]/g, "").replace(/^[. ]+/, "");
async function exportIld() {
  const zid = $("expZone").value, z = LZ.zones.find((x) => x.id === zid) || LZ.zones[0];
  const frames = E.renderZoneFrames(LZ, z.id, LZ.dur, LZ.fps, { mapped: $("expMapped").checked, ignoreMute: true });
  const name = fileSafe($("name").value || "lasershow") + "_" + fileSafe(z.name).replace(/\s+/g, "");
  const pts = frames.map((f) => f.map((p) => ({ x: p.x, y: p.y, r: p.r | 0, g: p.g | 0, b: p.b | 0, blank: !!p.blank })));
  const j = await post("/api/export/ild-anim", { name, frames: pts, fps: LZ.fps });
  toast(j.ok ? `Exported ${j.frames} frames (${j.points} pts) → ${j.path}` : "Export failed: " + (j.error || ""), 6000);
}
// ---------- play it on FPP (LaserDAC plugin) ----------
function sequenceName() {                                   // inside the Sequencer, the show's own name is the .fseq's name
  if (EMBED) try { return parent.document.getElementById("showName").value; } catch (e) {}
  return $("name").value;
}
function openFpp() {
  $("fppName").value = fileSafe(sequenceName()).trim() || "lasershow";
  $("fppHost").value = localStorage.getItem("wli_fpp_host") || "fpp.local";
  $("fppOut").textContent = "";
  $("fppDlg").showModal();
}
async function exportForFpp(send) {
  const name = fileSafe($("fppName").value).trim() || "lasershow", host = $("fppHost").value.trim(), lines = [];
  const say = (extra) => { $("fppOut").textContent = lines.concat(extra || []).join("\n"); };
  if (send && /[^A-Za-z0-9_\s\-~,;\[\]().]|\.\./.test(name)) return say("⚠ FPP removes some characters from file names. Use only English letters, numbers, spaces, - and _ in the sequence name.");
  const buttons = [$("fppSend"), $("fppExport")];
  buttons.forEach((b) => (b.disabled = true));
  try {
    for (let i = 0; i < LZ.zones.length; i++) {
      const z = LZ.zones[i], pps = M.norm(z.out).pps;
      say("Rendering " + z.name + "…"); await new Promise((r) => setTimeout(r, 30));
      let most = 0, lit = 0;
      const frames = E.renderZoneFrames(LZ, z.id, LZ.dur, LZ.fps, { mapped: $("expMapped").checked, ignoreMute: true })
        .map((f) => f.map((p) => ({ x: p.x, y: p.y, r: p.r | 0, g: p.g | 0, b: p.b | 0, blank: !!p.blank })));
      for (const f of frames) { most = Math.max(most, f.length); lit += f.some((p) => !p.blank) ? 1 : 0; }
      const j = await post("/api/export/ild-anim", { name: name + "_Laser" + (i + 1), frames, fps: LZ.fps });
      if (!j.ok) throw new Error(j.error || "export failed");
      const hz = most ? pps / most : 0;
      lines.push(`${z.name}: ${name}_Laser${i + 1}.ild, ${(j.bytes / 1048576).toFixed(1)} MB` +
        (!lit ? "  ⚠ nothing is drawn on this laser" : hz < 24 ? `  ⚠ busiest frame is ${most} points, ${hz.toFixed(0)} a second: it will flicker` : ""));
    }
    const seconds = Math.round(LZ.dur * LZ.fps) / LZ.fps;
    const blank = await post("/api/laser/blank-fseq", { name, seconds });
    if (!blank.ok) throw new Error(blank.error || "could not make the sequence");
    lines.push(blank.kept ? `${name}.fseq: using the one already exported` : `${name}.fseq: blank, to start the laser show`);
    if (send) {
      say("Sending to " + host + "…");
      const r = await post("/api/fpp/send", { host, name, lasers: LZ.zones.length, seconds });
      if (!r.ok) throw new Error(r.error || "send failed");
      localStorage.setItem("wli_fpp_host", host);
      lines.push("", ...r.done, ...r.warnings.map((w) => "⚠ " + w), "", `Now play "${name}" on the controller.`);
    } else lines.push("", "The files are in your WLI Studio projects folder.");
    say();
  } catch (e) { say("⚠ " + e.message); }
  finally { buttons.forEach((b) => (b.disabled = false)); }
}
async function findDacs() {
  const btn = $("findDac"); btn.disabled = true;
  toast("Looking for Ether Dream DACs…", 2000);
  try {
    const j = await post("/api/laser/dac/discover", {});
    if (!j.ok) return toast(j.error, 6000);
    if (!j.dacs.length) return toast("No Ether Dream found. Check it is powered and on the same network, or type its address.", 6000);
    $("dacs").textContent = "";
    j.dacs.forEach((d) => { const o = document.createElement("option"); o.value = d.ip; o.label = d.mac; $("dacs").appendChild(o); });
    if (!j.dacs.some((d) => d.ip === $("dacip").value.trim())) $("dacip").value = j.dacs[0].ip;
    toast(`Found ${j.dacs.length}: ` + j.dacs.map((d) => d.ip + (d.light_engine_state === 3 ? " (emergency stop)" : "")).join(", "), 6000);
  } catch (e) { toast("Could not search: " + e.message); }
  finally { btn.disabled = false; }
}
async function streamDac() {
  const btn = $("stream");
  if (UI.dacPlaying) {                                   // stop the live session
    await post("/api/laser/dac/stop", {});
    dacButtonIdle();
    toast("DAC stopped.", 3000); return;
  }
  const zid = $("expZone").value, z = LZ.zones.find((x) => x.id === zid) || LZ.zones[0], ip = ($("dacip").value || z.ip).trim();
  if (!ip) return toast("Enter an Ether Dream DAC IP (or set it on the zone).");
  if (UI.testOnDac) stopTest();
  await _testChain;
  // render the whole zone as an animation (same pipeline as export) and stream it live, looping
  const frames = E.renderZoneFrames(LZ, z.id, LZ.dur, LZ.fps).map((f) => f.map((p) => ({ x: p.x, y: p.y, r: p.r | 0, g: p.g | 0, b: p.b | 0, blank: !!p.blank })));
  if (!frames.some((f) => f.some((p) => !p.blank))) return toast("Nothing to send: this zone is empty or muted.");
  toast("Connecting to Ether Dream at " + ip + "…");
  const j = await post("/api/laser/dac/start", { ip, frames, fps: LZ.fps, pps: M.norm(z.out).pps });
  if (j.error) return toast(j.error, 6000);
  UI.dacPlaying = true; btn.textContent = "■ DAC"; btn.classList.add("live");
  watchDac();
  toast(`Streaming ${frames.length} frames live to ${ip} (looping).`, 5000);
}
function dacButtonIdle() { UI.dacPlaying = false; $("stream").textContent = "▶ DAC"; $("stream").classList.remove("live"); }
let _dacWatch = 0;
function watchDac() {                     // a stream can fail long after it started: say so, don't keep showing "live"
  clearInterval(_dacWatch);
  _dacWatch = setInterval(async () => {
    if (!UI.dacPlaying && !UI.testOnDac) return clearInterval(_dacWatch);
    let st; try { st = await post("/api/laser/dac/status", {}); } catch (e) { st = { error: "Lost contact with the WLI Studio server" }; }
    if ((!UI.dacPlaying && !UI.testOnDac) || (!st.error && st.running !== false)) return;
    clearInterval(_dacWatch); dacButtonIdle();
    if (UI.testOnDac) { UI.testOnDac = false; renderMap(); }
    toast(st.error || "The DAC stream ended.", 8000);
  }, 1000);
}
function fillExpZones() { const s = $("expZone"), cur = s.value; s.innerHTML = options(LZ.zones.map((z) => [z.id, z.name]), cur); }

// ---------- follow the playhead on a LightElf Bluetooth projector ----------
// It takes whole pictures only (about one a second), so the newest frame is sent
// each time the last one has gone; anything faster is skipped.
let btLink = null, btRun = null;
function btIdle() { btRun = null; $("bt").textContent = "▶ BT"; $("bt").classList.remove("live"); }
async function btFollow(run) {
  const L = window.LightElf, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const send = (message) => (btRun === run ? btLink.send(message) : Promise.resolve(false));
  let last = "", lit = true;
  try {
    const info = btLink.info, body = L.patchMode(info.mode, { mode: L.MODES.DRAW });
    await send(L.powerMessage(true));
    await send(L.modeMessage(body));
    while (btRun === run) {
      const zone = LZ.zones.find((z) => z.id === $("expZone").value) || LZ.zones[0];
      const res = L.strokesFromPoints(E.zonePoints(LZ, zone.id, UI.t, { points: { spacing: 0.03 } }), 300);
      if (!res.count) { if (lit) { lit = false; last = ""; await send(L.powerMessage(false)); } else await wait(150); continue; }
      const message = L.drawingMessage(res.strokes);
      if (lit && message === last) { await wait(150); continue; }
      if (!lit) { lit = true; await send(L.powerMessage(true)); }
      if (await send(message)) last = message;
    }
  } catch (e) { if (btRun === run) { btIdle(); toast(e.message, 6000); } }
}
async function btToggle() {
  const L = window.LightElf;
  if (btRun) {                                           // stop: switch the laser off
    btIdle();
    try { await Promise.all([btLink.send(L.powerMessage(false), { urgent: true }), btLink.send(L.powerMessage(false))]); toast("Laser off sent."); }
    catch (e) { toast(e.message, 6000); }
    return;
  }
  let delay = 30;
  try { delay = +(JSON.parse(localStorage.getItem("wli_lightelf")) || {}).speed || 30; } catch (e) {}
  if (!btLink) { btLink = new L.Link(navigator.bluetooth, { delay }); btLink.onchange = () => { if (!btLink.connected) btIdle(); }; }
  btLink.delay = delay;
  $("bt").disabled = true;
  try {
    if (!btLink.connected) await btLink.connect();
    btRun = {}; $("bt").textContent = "■ BT"; $("bt").classList.add("live");
    toast("Following the playhead on " + (btLink.device.name || "the projector") + ". Keep the beam clear of people.", 5000);
    btFollow(btRun);
  } catch (e) { toast(e.name === "NotFoundError" ? "No projector picked." : e.message, 8000); }
  finally { $("bt").disabled = false; }
}
addEventListener("pagehide", () => { if (btLink && btLink.connected) btLink.disconnect(); });

// ---------- misc ----------
function toast(m, ms = 2800) { let t = $("_t"); if (!t) { t = document.createElement("div"); t.id = "_t";
  t.style.cssText = "position:fixed;left:50%;bottom:52px;transform:translateX(-50%);z-index:9;background:#1c212c;color:#e7eaf0;border:1px solid #f0a84a;border-radius:9px;padding:10px 16px;font:12px/1.4 'IBM Plex Mono',monospace;white-space:pre-line;max-width:72vw;pointer-events:none";
  document.body.appendChild(t); } t.textContent = m; t.style.opacity = "1"; clearTimeout(t._h);
  t._h = setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; }, ms); }

function setTab(tab) {
  UI.tab = tab; $("tabClips").classList.toggle("on", tab === "clips"); $("tabMap").classList.toggle("on", tab === "map");
  $("paneClips").hidden = tab !== "clips"; $("paneMap").hidden = tab !== "map"; UI.hot = null;
  if (tab === "map") { const e = sel(); if (e && !E.targetsOf(e, LZ.zones).some((z) => z.id === UI.zone)) UI.zone = E.targetsOf(e, LZ.zones)[0].id; renderZones(); renderMap(); }
  else if (UI.testOnDac) stopTest();
}

// ---------- unified show bridge: store the laser timeline inside the sequence file ----------
async function saveToShow() {
  const name = ($("name").value || "").trim();
  if (!name) return toast("Name the show (field by Export) first");
  let data = {};
  try { const j = await (await fetch("/api/sequence?name=" + encodeURIComponent(name))).json(); if (j && j.data) data = j.data; } catch (e) {}
  data.name = name;
  data.laser = serializeLZ();
  if (!data.dur || data.dur < LZ.dur) data.dur = LZ.dur;        // show runs at least as long as the laser timeline
  if (!data.fps) data.fps = LZ.fps;
  if (!data.bpm) data.bpm = LZ.bpm;
  const r = await post("/api/sequence", { name, data });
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
  LZ.dur = L.dur || LZ.dur; LZ.fps = L.fps || LZ.fps; LZ.bpm = L.bpm || j.data.bpm || LZ.bpm;
  normalize(); $("dur").value = LZ.dur; $("fps").value = LZ.fps; $("bpm").value = LZ.bpm;
  UI.sel = LZ.entries[0] ? LZ.entries[0].id : null; UI.selKey = null; refreshEdit();
  renderAll(); changed(); toast(`Loaded laser timeline from “${name}” (${LZ.entries.length} clips)`);
}

function wire() {
  $("addZone").onclick = addZone;
  $("addText").onclick = addText;
  $("addShape").onclick = addShape;
  $("addLook").innerHTML = '<option value="">+ Add a ready-made look…</option>' + FX.LOOKS.map((l, i) => `<option value="${i}">${esc(l.name)}</option>`).join("");
  $("addLook").onchange = () => { const l = FX.LOOKS[$("addLook").value]; $("addLook").value = ""; if (l) addLook(l); };
  $("svgfile").onchange = (e) => { const f = e.target.files[0]; if (f) f.text().then((t) => loadSVG(t, f.name.replace(/\.svg$/i, ""))); e.target.value = ""; };
  $("ildfile").onchange = (e) => { const f = e.target.files[0]; if (f) loadILDA(f); e.target.value = ""; };
  $("imgfile").onchange = (e) => { const f = e.target.files[0]; if (!f) return; const u = URL.createObjectURL(f), im = new Image();
    im.onload = () => { loadImage(im, f.name.replace(/\.[^.]+$/, "")); URL.revokeObjectURL(u); }; im.src = u; e.target.value = ""; };
  $("tabClips").onclick = () => setTab("clips"); $("tabMap").onclick = () => setTab("map");
  $("dur").oninput = () => { LZ.dur = clamp(+$("dur").value || 20, 2, 600); };
  $("fps").oninput = () => { LZ.fps = clamp(+$("fps").value || 30, 5, 60); };
  $("bpm").onchange = () => { LZ.bpm = clamp(+$("bpm").value || 120, 20, 300); $("bpm").value = LZ.bpm; };
  $("undo").onclick = () => step(-1); $("redo").onclick = () => step(1);
  $("play").onclick = () => { UI.playing = !UI.playing; $("play").textContent = UI.playing ? "⏸ Pause" : "▶ Play"; };
  $("stopb").onclick = () => { UI.playing = false; UI.t = 0; $("play").textContent = "▶ Play"; refreshEdit(); syncSliders(); };
  $("export").onclick = exportIld;
  $("savetoshow").onclick = saveToShow;
  $("loadfromshow").onclick = loadFromShow;
  $("stream").onclick = streamDac;
  $("bt").onclick = btToggle;
  $("findDac").onclick = findDacs;
  $("fpp").onclick = openFpp;
  $("fppSend").onclick = () => exportForFpp(true);
  $("fppExport").onclick = () => exportForFpp(false);
  $("fppClose").onclick = () => $("fppDlg").close();
  addEventListener("keydown", (ev) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && !/^(range|checkbox|radio|color)$/.test(ev.target.type);
    if (typing) return;
    const mod = ev.metaKey || ev.ctrlKey, k = ev.key.toLowerCase();
    if (mod && k === "z") { ev.preventDefault(); return step(ev.shiftKey ? 1 : -1); }
    if (mod && k === "y") { ev.preventDefault(); return step(1); }
    if (mod && k === "d") { ev.preventDefault(); return duplicate(); }
    if (mod || ev.altKey || ev.target.tagName === "BUTTON") return;
    if (ev.code === "Space" && !EMBED && ev.target.type !== "checkbox") { ev.preventDefault(); $("play").click(); }
    else if ((ev.key === "Delete" || ev.key === "Backspace") && UI.tab === "clips" && sel()) { ev.preventDefault(); removeEntry(sel()); }
  });
  normalize(); renderAll();
  if (EMBED) {                              // embedded in the Sequencer: host drives transport/length + supplies the data
    document.body.classList.add("embed");
    ["dur", "fps", "bpm", "play", "stopb"].forEach((id) => { const x = $(id); if (x) { const lab = x.closest("label"); (lab || x).style.display = "none"; } });
    document.querySelectorAll(".top a.btn").forEach((a) => (a.style.display = "none"));
    ["savetoshow", "loadfromshow"].forEach((id) => { const x = $(id); if (x) x.style.display = "none"; });
    const logo = document.querySelector(".logo"); if (logo) logo.textContent = "◇ Laser";
    tellParent({ type: "wli_laser_ready" });   // ask host for the show's laser data
  } else { addText(); commit(); }                       // standalone page: seed a starter clip
  requestAnimationFrame((n) => { UI._last = n; loop(n); });
}
wire();
