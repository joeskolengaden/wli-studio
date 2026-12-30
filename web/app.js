"use strict";
/* WLI Studio — Patch & Layout + Sequencer (groups, layers, reusable sequences). */
const byId = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const uid = (p) => (p || "x") + Math.random().toString(36).slice(2, 8);
// every name typed by the user or read from a file goes through this before it reaches innerHTML
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const postJSON = (url, body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
function uniqueName(base, list) { let n = base, i = 2; while (list.some((x) => x.name === n)) n = base + " " + i++; return n; }

let LIB = null;
let SHOW = { name: "untitled", controllers: [], props: [], groups: [], presets: [] };
let SEQ = { name: "seq1", bpm: 120, dur: 30, fps: 30, tracks: [] };
const UI = { tab: "patch", selProp: null, selTrack: null, selLayer: null,
  layerEdit: null, t: 0, playing: false, live: false, lastSend: 0, audio: null };

function defaultState() {
  return { dim: 1, r: 255, g: 255, b: 255, w: 0, pan: 0.5, tilt: 0.5, motion: null,
    shutter: 1, strobe: 0, gobo: 0, wheel: 0, laser: { pattern: 0, color: 0, zoom: 0.5, scan: 200, mode: 90, rot: 0 } };
}
const clone = (s) => JSON.parse(JSON.stringify(s));
const profile = (k) => LIB.fixtures.find((f) => f.key === k);
const propByName = (n) => SHOW.props.find((p) => p.name === n);
const groupByName = (n) => SHOW.groups.find((g) => g.name === n);
const ctrlById = (id) => SHOW.controllers.find((c) => c.id === id);

/* ---------------- controllers ---------------- */
function addController() {
  const c = { id: uid("c"), name: "Controller " + (SHOW.controllers.length + 1),
    proto: byId("proto").value, ip: byId("ip").value.trim(), universe: 1 };
  SHOW.controllers.push(c); renderControllers();
}
function renderControllers() {
  const box = byId("controllers"); box.innerHTML = "";
  if (!SHOW.controllers.length) { box.className = "empty"; box.textContent = "No controllers."; return; }
  box.className = "";
  SHOW.controllers.forEach((c) => {
    const d = document.createElement("div"); d.className = "item"; d.style.flexWrap = "wrap";
    d.innerHTML = `<input type="text" value="${esc(c.name)}" style="width:96px" data-k="name">
      <select data-k="proto"><option value="sacn"${c.proto === "sacn" ? " selected" : ""}>sACN</option><option value="artnet"${c.proto === "artnet" ? " selected" : ""}>Art-Net</option></select>
      <input type="text" value="${esc(c.ip)}" placeholder="IP" style="width:92px" data-k="ip">
      <span class="tag">U</span><input type="number" value="${c.universe}" min="1" max="63999" style="width:58px" data-k="universe">
      <button class="sm" data-del="1">✕</button>`;
    d.querySelectorAll("[data-k]").forEach((el) => el.onchange = () => {
      const k = el.dataset.k;
      if (k === "universe") { const u = clamp(Math.round(+el.value) || 1, 1, 63999), delta = u - c.universe; c.universe = u;
        SHOW.props.forEach((p) => { if (p.controllerId === c.id) p.universe = clamp(p.universe + delta, 1, 63999); }); }
      else c[k] = el.value.trim();
      renderPatch(); renderPropInsp(); });
    d.querySelector("[data-del]").onclick = () => {
      if (SHOW.controllers.length < 2) return toast("Keep at least one controller");
      SHOW.controllers = SHOW.controllers.filter((x) => x !== c);
      SHOW.props.forEach((p) => { if (p.controllerId === c.id) { p.controllerId = SHOW.controllers[0].id; placeProp(p); } });
      renderControllers(); renderPatch(); renderPropInsp(); };
    box.appendChild(d);
  });
}

/* ---------------- props ---------------- */
function addProp(key) {
  const p = profile(key);
  const ctrl = SHOW.controllers[0] || (addController(), SHOW.controllers[0]);
  const base = p.name.split(" · ")[0];
  let n = SHOW.props.length + 1; while (propByName(base + " " + n)) n++;
  const prop = { id: uid("p"), key, name: base + " " + n,
    x: 0.15 + (SHOW.props.length % 6) * 0.13, y: 0.4 + ((SHOW.props.length / 6 | 0) * 0.16),
    controllerId: ctrl.id, universe: ctrl.universe, address: 1, caps: p.caps || {}, channels: p.channels,
    base: defaultState() };
  placeProp(prop); SHOW.props.push(prop); selectProp(prop.id); renderPatch(); refreshTrackSidebar();
}
// First free gap on the prop's controller, spilling into the next universe when one is full.
// Fixtures already patched are never renumbered (their address is set on the physical unit).
function placeProp(prop) {
  const c = ctrlById(prop.controllerId), len = prop.channels.length;
  for (let u = c ? c.universe : 1; ; u++) {
    const used = SHOW.props.filter((o) => o !== prop && o.controllerId === prop.controllerId && o.universe === u)
      .sort((a, b) => a.address - b.address);
    let a = 1;
    for (const o of used) { if (a + len - 1 < o.address) break; a = Math.max(a, o.address + o.channels.length); }
    if (a + len - 1 <= 512 || (!used.length && a === 1)) { prop.universe = u; prop.address = a; return; }
  }
}
function patchProblem(p) {
  const end = p.address + p.channels.length - 1;
  if (end > 512) return "runs past channel 512";
  const hit = SHOW.props.find((o) => o !== p && o.controllerId === p.controllerId && o.universe === p.universe
    && o.address <= end && p.address <= o.address + o.channels.length - 1);
  return hit ? "overlaps " + hit.name : "";
}
function renameProp(p, name) {
  name = name.trim(); if (!name || name === p.name) return;
  name = uniqueName(name, SHOW.props.filter((x) => x !== p));
  SEQ.tracks.forEach((t) => { if (t.target.type === "prop" && t.target.ref === p.name) t.target = { type: "prop", ref: name }; });
  p.name = name;
}
function selectProp(id) { UI.selProp = id; renderPatch(); renderPropInsp(); }
function propById(id) { return SHOW.props.find((p) => p.id === id); }

function renderPatch() {
  const box = byId("patch");
  if (!SHOW.props.length) { box.className = "empty"; box.textContent = "No props yet."; return; }
  box.className = ""; box.innerHTML = "";
  SHOW.props.forEach((pr) => { const b = document.createElement("button"); b.className = "addbtn" + (pr.id === UI.selProp ? " sel" : "");
    const c = ctrlById(pr.controllerId), bad = patchProblem(pr);
    b.innerHTML = `${esc(pr.name)}<small>${esc(c ? c.name : "?")} · U${pr.universe} @${pr.address} · ${pr.channels.length}ch</small>`
      + (bad ? `<small style="color:var(--bad)">⚠ ${esc(bad)}</small>` : "");
    b.onclick = () => selectProp(pr.id); box.appendChild(b); });
}
function renderPropInsp() {
  const p = propById(UI.selProp), box = byId("propInsp");
  if (!p) { box.className = "empty"; box.textContent = "Select a prop."; return; }
  box.className = "";
  const opts = SHOW.controllers.map((c) => `<option value="${c.id}"${c.id === p.controllerId ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  let h = `<div class="field"><input type="text" id="piName" value="${esc(p.name)}" style="width:100%"></div>`;
  h += `<div class="field">Controller <select id="piCtrl">${opts}</select></div>`;
  h += `<div class="field">Universe <input type="number" id="piUni" value="${p.universe}" min="1" max="63999"></div>`;
  h += `<div class="field">Address <input type="number" id="piAddr" value="${p.address}" min="1" max="512"></div>`;
  h += `<div class="field">Base dim <input type="range" id="piDim" min="0" max="100" value="${Math.round(p.base.dim * 100)}"></div>`;
  if (p.caps.rgb || p.caps.laser) h += `<div class="field">Base colour <span id="piCols"></span></div>`;
  h += `<div class="field"><button id="piDel" class="sm">Remove prop</button></div>`;
  h += `<div class="chanbars" id="piChans"></div>`;
  box.innerHTML = h;
  byId("piName").onchange = (e) => { renameProp(p, e.target.value); e.target.value = p.name; renderPatch(); renderGroups(); refreshTrackSidebar(); renderTrackInsp(); };
  byId("piCtrl").onchange = (e) => { p.controllerId = e.target.value; placeProp(p); renderPatch(); renderPropInsp(); };
  byId("piUni").onchange = (e) => { p.universe = clamp(Math.round(+e.target.value) || 1, 1, 63999); renderPatch(); };
  byId("piAddr").onchange = (e) => { p.address = clamp(Math.round(+e.target.value) || 1, 1, 512); renderPatch(); };
  byId("piDim").oninput = (e) => { p.base.dim = e.target.value / 100; };
  byId("piDel").onclick = () => { SHOW.props = SHOW.props.filter((x) => x !== p); SHOW.groups.forEach((g) => g.propIds = g.propIds.filter((i) => i !== p.id));
    UI.selProp = null; renderPatch(); renderPropInsp(); renderGroups(); refreshTrackSidebar(); };
  if (byId("piCols")) { const sp = byId("piCols"); LIB.colorPresets.forEach((c) => { const d = document.createElement("span");
    d.className = "sw"; d.style.cssText = "display:inline-block;width:16px;height:16px;margin-left:3px;background:rgb(" + c.rgb.join(",") + ")";
    d.onclick = () => { [p.base.r, p.base.g, p.base.b] = c.rgb; p.base.w = c.name === "White" ? 255 : 0; p.base.dim = c.name === "Off" ? 0 : (p.base.dim || 1); }; sp.appendChild(d); }); }
}

/* ---------------- groups ---------------- */
function newGroup() {
  const sel = propById(UI.selProp);
  const name = prompt("Group name:", "Group " + (SHOW.groups.length + 1)); if (!name) return;
  SHOW.groups.push({ id: uid("g"), name: uniqueName(name.trim(), SHOW.groups), propIds: sel ? [sel.id] : [] }); renderGroups(); refreshTrackSidebar();
}
function renderGroups() {
  const box = byId("groupList");
  if (!SHOW.groups.length) { box.className = "empty"; box.textContent = "No groups."; return; }
  box.className = ""; box.innerHTML = "";
  SHOW.groups.forEach((g) => {
    const d = document.createElement("div"); d.style.margin = "6px 0";
    d.innerHTML = `<div class="item"><b style="flex:1">${esc(g.name)}</b><button class="sm" data-add>+ sel</button><button class="sm" data-del>✕</button></div>`;
    const chips = document.createElement("div");
    SHOW.props.forEach((p) => { const c = document.createElement("span"); c.className = "chip" + (g.propIds.includes(p.id) ? " on" : "");
      c.textContent = p.name; c.onclick = () => { g.propIds = g.propIds.includes(p.id) ? g.propIds.filter((i) => i !== p.id) : [...g.propIds, p.id]; renderGroups(); }; chips.appendChild(c); });
    d.appendChild(chips);
    d.querySelector("[data-add]").onclick = () => { if (UI.selProp && !g.propIds.includes(UI.selProp)) g.propIds.push(UI.selProp); renderGroups(); };
    d.querySelector("[data-del]").onclick = () => { SHOW.groups = SHOW.groups.filter((x) => x !== g); renderGroups(); refreshTrackSidebar(); };
    box.appendChild(d);
  });
}

/* ---------------- state eval / compositing ---------------- */
function evalLayerState(layer, t) {
  const ks = layer.keys; if (!ks.length) return null;
  if (t <= ks[0].t) return ks[0].state;
  if (t >= ks[ks.length - 1].t) return ks[ks.length - 1].state;
  let i = 0, hi = ks.length - 1;                       // binary search: imported tracks hold thousands of keys
  while (hi - i > 1) { const mid = (i + hi) >> 1; if (ks[mid].t <= t) i = mid; else hi = mid; }
  const a = ks[i], b = ks[i + 1], k = (t - a.t) / Math.max(1e-4, b.t - a.t), o = clone(a.state);
  for (const key of ["dim", "r", "g", "b", "w", "pan", "tilt", "gobo", "wheel"]) o[key] = lerp(a.state[key], b.state[key], k);
  for (const key of ["color", "zoom", "scan", "rot"]) o.laser[key] = lerp(a.state.laser[key], b.state.laser[key], k);
  o.laser.pattern = k < 0.5 ? a.state.laser.pattern : b.state.laser.pattern;
  o.motion = a.state.motion; o.shutter = a.state.shutter; o.laser.mode = a.state.laser.mode;
  return o;
}
// "top"/"add" layers set the whole look; the others only change one aspect of whatever is below.
const ASPECT = {
  color: (d, s) => { d.r = s.r; d.g = s.g; d.b = s.b; d.w = s.w; },
  move: (d, s) => { d.pan = s.pan; d.tilt = s.tilt; if (s.motion) d.motion = s.motion; },
  fx: (d, s) => { d.dim *= s.dim; d.strobe = Math.max(d.strobe || 0, s.strobe || 0); },
};
const BLENDS = [["normal", "top"], ["add", "add"], ["color", "colour"], ["move", "move"], ["fx", "fx"]];
function composite(dst, src, blend) {
  if (blend === "add") { dst.r = Math.min(255, dst.r + src.r); dst.g = Math.min(255, dst.g + src.g);
    dst.b = Math.min(255, dst.b + src.b); dst.w = Math.min(255, dst.w + src.w); dst.dim = Math.max(dst.dim, src.dim);
    if (src.motion) dst.motion = src.motion; return dst; }
  if (ASPECT[blend]) { ASPECT[blend](dst, src); return dst; }
  return clone(src);                              // normal = top layer wins (LTP)
}
function resolveTarget(target) {
  if (target.type === "group") { const g = groupByName(target.ref); return g ? g.propIds.slice() : []; }
  const p = propByName(target.ref); return p ? [p.id] : [];
}
function evalPropState(prop, t) {
  let st = clone(prop.base); const aspects = [];
  for (const track of SEQ.tracks) {
    if (!resolveTarget(track.target).includes(prop.id)) continue;
    for (const layer of track.layers) { if (!layer.on) continue; const ls = evalLayerState(layer, t); if (!ls) continue;
      if (ASPECT[layer.blend]) aspects.push([ls, layer.blend]); else st = composite(st, ls, layer.blend); }
  }
  for (const [ls, blend] of aspects) composite(st, ls, blend);      // effects apply over every base look
  return st;
}
function motionOffset(m, t, idx) {
  if (!m) return [0, 0]; const ph = t * (m.speed || 0.5) * 2 * Math.PI + idx * 0.7, sz = m.size || 0.3;
  if (m.type === "Circle") return [Math.cos(ph) * sz * 0.5, Math.sin(ph) * sz * 0.5];
  if (m.type === "Figure 8") return [Math.cos(ph) * sz * 0.5, Math.sin(2 * ph) * sz * 0.3];
  if (m.type === "Sweep") return [Math.sin(ph) * sz * 0.5, 0];
  if (m.type === "Fan Out") return [Math.sin(ph * 0.5) * sz * 0.5, Math.cos(ph * 0.5) * sz * 0.3];
  return [0, 0];
}
function propEval(prop, t, idx) {
  const s = evalPropState(prop, t); const [mx, my] = motionOffset(s.motion, t, idx);
  const pan = clamp(s.pan + mx, 0, 1), tilt = clamp(s.tilt + my, 0, 1);
  // fixtures without their own strobe channel flash in software
  let dim = s.dim;
  if (s.strobe > 0 && !prop.channels.some((c) => c.role === "strobe") && (t * (2 + s.strobe * 8)) % 1 >= .5) dim = 0;
  const buf = new Array(prop.channels.length).fill(0), col = [s.r * dim, s.g * dim, s.b * dim];
  prop.channels.forEach((c, i) => { let v = 0; switch (c.role) {
    case "red": v = col[0]; break; case "green": v = col[1]; break; case "blue": v = col[2]; break;
    case "white": v = s.w * dim; break; case "dimmer": v = dim * 255; break;
    case "strobe": v = (s.strobe || 0) * 255; break;
    case "shutter": v = s.shutter ? (c.default || 255) : 0; break;
    case "pan": v = (pan * 65535) >> 8; break; case "pan_fine": v = (pan * 65535) & 255; break;
    case "tilt": v = (tilt * 65535) >> 8; break; case "tilt_fine": v = (tilt * 65535) & 255; break;
    case "color_wheel": v = s.wheel; break; case "gobo": v = s.gobo; break;
    case "laser_mode": v = s.laser.mode; break; case "laser_pattern": v = s.laser.pattern; break;
    case "laser_rot": v = s.laser.rot * 255; break; case "laser_x": v = clamp(0.5 + mx, 0, 1) * 255; break;
    case "laser_y": v = clamp(0.5 + my, 0, 1) * 255; break; case "laser_zoom": v = s.laser.zoom * 255; break;
    case "laser_color": v = s.laser.color; break; case "laser_scan": v = s.laser.scan; break;
    default: v = c.default || 0; } buf[i] = clamp(Math.round(v), 0, 255); });
  return { s, buf, col: col.map((v) => clamp(Math.round(v), 0, 255)), pan, tilt, on: (col[0] + col[1] + col[2]) > 8 || prop.caps.laser };
}
function buildControllerBuffers(t) {
  const map = {};
  const buffer = (c, universe) => (map[c.id + ":" + universe] = map[c.id + ":" + universe] || { c, universe, d: new Array(512).fill(0) });
  SHOW.props.forEach((prop, idx) => { const c = ctrlById(prop.controllerId); if (!c) return;
    const d = buffer(c, prop.universe).d;
    propEval(prop, t, idx).buf.forEach((v, i) => { const ch = prop.address - 1 + i; if (ch < 512) d[ch] = v; }); });
  return map;
}

/* ---------------- live output ---------------- */
// all DMX posts run one after another, so a late frame can never relight a rig after blackout
let _dmxChain = Promise.resolve(), _dmxQueued = false;
function sendUniverses(map) {
  const groups = {};
  for (const id in map) { const { c, universe, d } = map[id]; const key = c.proto + "|" + (c.ip || "");
    (groups[key] = groups[key] || { proto: c.proto, ip: c.ip || null, universes: [] }).universes.push({ u: universe, d }); }
  return Promise.all(Object.values(groups).map((g) => postJSON("/api/dmx", g).then((r) => r.json())
    .then((j) => { if (j.error) liveError((g.ip || "multicast") + ": " + j.error); })
    .catch(() => liveError("no answer from the WLI Studio server"))));
}
let _liveErrAt = 0;
function liveError(msg) { if (performance.now() - _liveErrAt < 8000) return; _liveErrAt = performance.now(); toast("Output is not getting out — " + msg, 6000); }
function sendLive(t) {
  UI.lastSend = performance.now();
  if (UI.showLive || _dmxQueued) return _dmxChain;       // the server drives DMX during Play Show
  _dmxQueued = true;
  return (_dmxChain = _dmxChain.then(() => { _dmxQueued = false; if (UI.live && !UI.showLive) return sendUniverses(buildControllerBuffers(UI.t)); }));
}
function setLive(on) { UI.live = on; const b = byId("live"); b.classList.toggle("on", on); b.textContent = on ? "■ Live" : "● Go Live";
  const s = byId("status"); s.textContent = on ? "LIVE" : "idle"; s.classList.toggle("live", on);
  if (on) sendLive(UI.t); else blackout(); }
function blackout() {
  const map = buildControllerBuffers(UI.t);
  SHOW.controllers.forEach((c) => { map[c.id + ":" + c.universe] = map[c.id + ":" + c.universe] || { c, universe: c.universe }; });
  for (const id in map) map[id].d = new Array(512).fill(0);
  return (_dmxChain = _dmxChain.then(() => sendUniverses(map)));
}

/* ---------------- unified show: DMX + laser, one clock, time-locked ---------------- */
// Render the DMX sequence to per-frame {output: [512 bytes]} for the server show player.
function renderShowDmx() {
  const n = Math.round(SEQ.dur * SEQ.fps), frames = [], outputs = {};
  for (let i = 0; i < n; i++) {
    const map = buildControllerBuffers(i / SEQ.fps), frame = {};
    for (const id in map) { const { c, universe, d } = map[id]; frame[id] = d;
      outputs[id] = { proto: c.proto, ip: c.ip || null, universe }; }
    frames.push(frame);
  }
  return { dmx_frames: Object.keys(outputs).length ? frames : [], dmx_out: { outputs } };
}
// Projector settings (size, warp, masks, colour, DAC address) belong to the rig, not to one song:
// the show file keeps them and they apply to every sequence.
function laserData() {
  const L = SEQ.laser, rig = SHOW.laserZones || [];
  if (!L && !rig.length) return null;
  const zones = rig.concat(((L && L.zones) || []).filter((z) => !rig.some((r) => r.id === z.id)));
  return Object.assign({ entries: [] }, L, { zones, bpm: SEQ.bpm });
}
// Render the laser timeline to per-frame point-lists, one entry per DAC. Every zone with an IP
// becomes its own Ether Dream output; zones sharing an IP are drawn one after the other.
function renderShowLasers() {
  const E = window.LaserEngine, data = laserData();
  if (!E || !data || !data.entries.length) return [];
  const byIp = {};
  for (const z of data.zones.filter((z) => z.ip && String(z.ip).trim())) {
    const ip = String(z.ip).trim();
    const frames = E.renderZoneFrames(data, z.id, SEQ.dur, SEQ.fps);
    if (!byIp[ip]) byIp[ip] = { ip, frames, pps: window.LaserMap.norm(z.out).pps };
    else byIp[ip].frames = byIp[ip].frames.map((f, i) => E.joinFrames(f, frames[i] || []));
  }
  return Object.values(byIp).filter((d) => d.frames.some((f) => f.length));
}
// Back-compat single-DAC helper (first lit zone) — kept for any caller expecting one.
function renderShowLaser() { return renderShowLasers()[0] || null; }
let _showPoll = null;
function showEnded(msg) {
  if (!UI.showLive) return;
  UI.showLive = false; clearInterval(_showPoll);
  const b = byId("showplay"); b.classList.remove("on"); b.textContent = "▶ Play Show";
  byId("status").textContent = UI.live ? "LIVE" : "idle"; byId("status").classList.toggle("live", UI.live);
  setPlaying(false); if (UI.live) sendLive(UI.t);
  if (msg) toast(msg, 6000);
}
async function playShow() {
  if (UI.showLive) { showEnded(); await postJSON("/api/show/stop", {}).catch(() => {}); return; }
  const dmx = renderShowDmx(), lasers = renderShowLasers();
  if (!dmx.dmx_frames.length && !lasers.length) return toast("Nothing to play — add fixtures or a laser timeline");
  setPlaying(false);
  const body = { dur: SEQ.dur, fps: SEQ.fps, dmx_frames: dmx.dmx_frames, dmx_out: dmx.dmx_out, lasers };
  try {
    await _dmxChain;
    const j = await (await postJSON("/api/show/play", body)).json();
    if (!j.playing) return toast("Show error: " + (j.error || "could not start"), 5000);
    UI.showLive = true; const b = byId("showplay"); b.classList.add("on"); b.textContent = "■ Stop Show";
    byId("status").textContent = "SHOW"; byId("status").classList.add("live");
    // song + playhead join at the hardware's current position
    UI.t = clamp(Date.now() / 1000 - j.t0, 0, SEQ.dur); setPlaying(true);
    let warned = "";
    _showPoll = setInterval(async () => {
      try { const st = await (await postJSON("/api/show/status", {})).json();
        const err = st.error || (st.lasers || []).map((l) => l.error).filter(Boolean)[0];
        if (!st.playing) showEnded(err ? "Show stopped: " + err : "Show finished");
        else if (err && err !== warned) { warned = err; toast("Show problem: " + err, 6000); }
      } catch (e) { showEnded("Lost contact with the WLI Studio server"); }
    }, 1000);
    const parts = [`${dmx.dmx_frames.length} DMX frames`];
    if (lasers.length) parts.push(`${lasers.length} laser DAC${lasers.length > 1 ? "s" : ""} (${lasers.map((l) => l.ip).join(", ")})`);
    toast("Playing show (time-locked): " + parts.join(" + "), 5000);
  } catch (e) { toast("Could not start show"); }
}

// Chase: while a hardware show plays, nudge the server show clock to incoming timecode.
// Throttled (~4.5x/s) — the server clock runs smoothly between corrections.
let _lastShowSync = 0;
function syncShow(t) {
  if (!UI.showLive) return;
  const now = (window.performance ? performance.now() : Date.now());
  if (now - _lastShowSync < 220) return;
  _lastShowSync = now;
  postJSON("/api/show/sync", { t }).catch(() => {});
}

/* ---------------- stage (patch preview) ---------------- */
const stage = byId("stage"), sx = stage.getContext("2d"); let drag = null;
function sizeCanvas(cv) { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; cv.width = r.width * d; cv.height = r.height * d; return [r.width, r.height, d]; }
function drawStage(t) {
  const [W, H, d] = sizeCanvas(stage); sx.setTransform(d, 0, 0, d, 0, 0); sx.clearRect(0, 0, W, H);
  renderStage(sx, W, H, t, 1);
}
// Draws the fixtures as they would look at time t. Used by the Patch stage and, scaled, by the sequence preview.
function renderStage(c, W, H, t, scale) {
  const vw = W / scale, vh = H / scale;
  c.save(); c.scale(scale, scale);
  SHOW.props.forEach((p, idx) => { const x = p.x * vw, y = p.y * vh, ev = propEval(p, t, idx);
    // what the channels do on the real fixture: a closed shutter is dark, a strobe channel flashes it
    const has = (role) => p.channels.some((ch) => ch.role === role);
    const dark = (has("shutter") && !ev.s.shutter) || (UI.playing && ev.s.strobe > 0 && has("strobe") && (t * (2 + ev.s.strobe * 8)) % 1 >= .5);
    const [r, g, b] = dark ? [0, 0, 0] : ev.col, lit = `rgb(${r},${g},${b})`;
    if (p.caps.beam) { const ang = (ev.pan - .5) * Math.PI * 1.1 - Math.PI / 2, len = 55 + (1 - ev.tilt) * 70, ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len * .5 + (ev.tilt - .5) * 36;
      const gr = c.createLinearGradient(x, y, ex, ey); gr.addColorStop(0, `rgba(${r},${g},${b},.9)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
      c.strokeStyle = gr; c.lineWidth = 15; c.lineCap = "round"; c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke();
      c.fillStyle = "#222836"; c.strokeStyle = "#3a4152"; c.lineWidth = 2; rr(c, x - 12, y - 9, 24, 18, 5); c.fill(); c.stroke();
      c.fillStyle = lit; c.beginPath(); c.arc(x, y, 5, 0, 7); c.fill(); }
    else if (p.caps.laser) { drawLaser(c, x, y, ev, t); }
    else { const gl = c.createRadialGradient(x, y, 2, x, y, 32); gl.addColorStop(0, `rgba(${r},${g},${b},.95)`); gl.addColorStop(1, `rgba(${r},${g},${b},0)`);
      c.fillStyle = gl; c.beginPath(); c.arc(x, y, 32, 0, 7); c.fill(); c.fillStyle = "#1b2130"; c.strokeStyle = "#3a4152"; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 11, 0, 7); c.fill(); c.stroke(); c.fillStyle = lit; c.beginPath(); c.arc(x, y, 6, 0, 7); c.fill(); }
    if (p.id === UI.selProp && c === sx) { c.strokeStyle = "#f0a84a"; c.lineWidth = 2; c.setLineDash([4, 3]); c.strokeRect(x - 25, y - 25, 50, 50); c.setLineDash([]); }
    if (scale >= .45) { c.fillStyle = "#9aa3b2"; c.font = `${10 / Math.min(1, scale)}px 'IBM Plex Mono',monospace`; c.textAlign = "center"; c.fillText(c === sx ? p.name : fitLabel(c, p, vw, vh), x, y + 22 + 10 / Math.min(1, scale)); } });
  c.restore();
}
// shorten a preview name so it cannot run into its neighbour's
function fitLabel(c, p, vw, vh) {
  const room = SHOW.props.reduce((n, o) => (o !== p && Math.abs(o.y - p.y) * vh < 16 ? Math.min(n, Math.abs(o.x - p.x) * vw) : n), Infinity) - 6;
  if (c.measureText(p.name).width <= room) return p.name;
  let k = p.name.length; while (k > 2 && c.measureText(p.name.slice(0, k) + "…").width > room) k--;
  return k > 2 ? p.name.slice(0, k).trimEnd() + "…" : "";
}
function drawLaser(c, x, y, ev, t) { const hue = ev.s.laser.color / 255 * 360, col = `hsl(${hue},100%,60%)`, z = 16 + ev.s.laser.zoom * 30, pat = ev.s.laser.pattern;
  c.save(); c.translate(x, y); c.rotate(t * ev.s.laser.rot * 2 + t * .3); c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.3; c.shadowColor = col; c.shadowBlur = 7;
  if (pat < 32) { for (let i = 1; i <= 6; i++) { c.beginPath(); c.arc(0, 0, z * i / 6, 0, 7); c.stroke(); } }
  else if (pat < 80) { for (let i = -5; i <= 5; i++) { c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(i * .28) * z, Math.sin(i * .28) * z); c.stroke(); } }
  else if (pat < 128) { c.strokeRect(-z, -z, z * 2, z * 2); }
  else if (pat < 176) { c.beginPath(); for (let a = 0; a < 12.6; a += .1) { const rr2 = z * a / 12.6; sx[a ? "lineTo" : "moveTo"](Math.cos(a * 3) * rr2, Math.sin(a * 3) * rr2); } c.stroke(); }
  else { for (let i = 0; i < 20; i++) { const a = i / 20 * 7; c.beginPath(); c.arc(Math.cos(a) * z, Math.sin(a) * z, 1.5, 0, 7); c.fill(); } }
  c.restore(); c.shadowBlur = 0; c.fillStyle = "#1b2130"; c.strokeStyle = "#3a4152"; c.lineWidth = 2; rr(c, x - 10, y - 7, 20, 14, 4); c.fill(); c.stroke(); }
function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
stage.addEventListener("pointerdown", (e) => { const r = stage.getBoundingClientRect(), mx = (e.clientX - r.left) / r.width, my = (e.clientY - r.top) / r.height;
  let hit = null, best = .06; for (const p of SHOW.props) { const dd = Math.hypot(p.x - mx, p.y - my); if (dd < best) { best = dd; hit = p; } }
  if (hit) { selectProp(hit.id); drag = { p: hit, dx: hit.x - mx, dy: hit.y - my }; stage.setPointerCapture(e.pointerId); } });
stage.addEventListener("pointermove", (e) => { if (!drag) return; const r = stage.getBoundingClientRect();
  drag.p.x = clamp((e.clientX - r.left) / r.width + drag.dx, .03, .97); drag.p.y = clamp((e.clientY - r.top) / r.height + drag.dy, .05, .92); });
stage.addEventListener("pointerup", () => drag = null);

/* ---------------- sequencer: tracks + layers ---------------- */
function refreshTrackSidebar() {
  const gb = byId("trkGroups"); gb.innerHTML = ""; gb.className = SHOW.groups.length ? "" : "empty";
  if (!SHOW.groups.length) gb.textContent = "— (make groups in Patch)";
  SHOW.groups.forEach((g) => { const b = document.createElement("button"); b.className = "addbtn"; b.textContent = g.name + " (" + g.propIds.length + ")";
    b.onclick = () => addTrack("group", g.name); gb.appendChild(b); });
  const pb = byId("trkProps"); pb.innerHTML = ""; pb.className = SHOW.props.length ? "" : "empty";
  if (!SHOW.props.length) pb.textContent = "—";
  SHOW.props.forEach((p) => { const b = document.createElement("button"); b.className = "addbtn"; b.textContent = p.name;
    b.onclick = () => addTrack("prop", p.name); pb.appendChild(b); });
}
const newLayer = (name, blend = "normal") => ({ id: uid("l"), name, on: true, blend, keys: [] });
function addTrack(type, ref) {
  const tr = getTrack(type, ref);
  if (!tr.layers.length) tr.layers.push(newLayer("Base"));
  UI.selTrack = tr.id; UI.selLayer = tr.layers[0].id; UI.layerEdit = defaultState();
  renderTrackInsp(); drawTimeline();
}
function selTrack() { return SEQ.tracks.find((t) => t.id === UI.selTrack); }
function selLayer() { const t = selTrack(); return t ? t.layers.find((l) => l.id === UI.selLayer) : null; }
function renderTrackInsp() {
  const t = selTrack(), box = byId("trackInsp");
  if (!t) { box.className = "empty"; box.textContent = "Add or pick a track."; byId("selinfo").textContent = "no track"; return; }
  box.className = "";
  byId("selinfo").textContent = `${t.target.type}: ${t.target.ref}`;
  let h = `<div class="field"><b>${t.target.type === "group" ? "▣ " : ""}${esc(t.target.ref)}</b><button class="sm" id="tDel">remove</button></div>`;
  h += `<div class="kbd" style="margin:4px 0">Layers (top = wins)</div><div id="layers"></div>`;
  h += `<button class="sm" id="addLayer" style="width:100%;margin-top:5px">+ Layer</button>`;
  box.innerHTML = h;
  byId("tDel").onclick = () => { SEQ.tracks = SEQ.tracks.filter((x) => x !== t); UI.selTrack = UI.selLayer = null; renderTrackInsp(); drawTimeline(); };
  byId("addLayer").onclick = () => { const l = { id: uid("l"), name: "Layer " + (t.layers.length + 1), on: true, blend: "normal", keys: [] };
    t.layers.push(l); UI.selLayer = l.id; UI.layerEdit = defaultState(); renderTrackInsp(); drawTimeline(); };
  const lb = byId("layers");
  t.layers.slice().reverse().forEach((l) => { const d = document.createElement("div"); d.className = "layer" + (l.id === UI.selLayer ? " sel" : "");
    d.innerHTML = `<input type="checkbox" ${l.on ? "checked" : ""} title="enable"><span class="nm">${esc(l.name)}</span>
      <select title="blend: top/add set the whole look; colour, move and fx (dimmer + strobe) change only that over the layers below">${BLENDS.map(([v, n]) => `<option value="${v}"${l.blend === v ? " selected" : ""}>${n}</option>`).join("")}</select>
      <span class="tag">${l.keys.length}k</span><button data-up title="raise">▲</button><button data-dn title="lower">▼</button><button data-x>✕</button>`;
    d.querySelector("input").onchange = (e) => { l.on = e.target.checked; };
    d.querySelector(".nm").onclick = () => { UI.selLayer = l.id; UI.layerEdit = defaultState(); renderTrackInsp(); drawTimeline(); };
    d.querySelector("select").onchange = (e) => l.blend = e.target.value;
    d.querySelector("[data-up]").onclick = () => { const i = t.layers.indexOf(l); if (i < t.layers.length - 1) { t.layers.splice(i, 1); t.layers.splice(i + 1, 0, l); renderTrackInsp(); drawTimeline(); } };
    d.querySelector("[data-dn]").onclick = () => { const i = t.layers.indexOf(l); if (i > 0) { t.layers.splice(i, 1); t.layers.splice(i - 1, 0, l); renderTrackInsp(); drawTimeline(); } };
    d.querySelector("[data-x]").onclick = () => { t.layers = t.layers.filter((x) => x !== l); if (UI.selLayer === l.id) UI.selLayer = (t.layers[0] || {}).id; renderTrackInsp(); drawTimeline(); };
    lb.appendChild(d); });
  renderPresets();
}
function trackCaps() { const t = selTrack(); if (!t) return {}; const ids = resolveTarget(t.target);
  const caps = {}; ids.forEach((id) => { const p = propById(id); if (p) Object.assign(caps, p.caps); }); return caps; }
function applyEdit(mut) { if (!UI.layerEdit) UI.layerEdit = defaultState(); mut(UI.layerEdit); if (UI.live && !UI.playing) sendLive(UI.t); }
function keyLayer() { const l = selLayer(); if (!l) return; l.keys = l.keys.filter((k) => Math.abs(k.t - UI.t) > .02);
  l.keys.push({ t: +UI.t.toFixed(3), state: clone(UI.layerEdit || defaultState()) }); l.keys.sort((a, b) => a.t - b.t); renderTrackInsp(); drawTimeline(); }
function delKey() { const l = selLayer(); if (!l || !l.keys.length) return; let bi = -1, bd = .3;
  l.keys.forEach((k, i) => { const dd = Math.abs(k.t - UI.t); if (dd < bd) { bd = dd; bi = i; } }); if (bi >= 0) { l.keys.splice(bi, 1); renderTrackInsp(); drawTimeline(); } }

/* ---------------- auto-preset engine (capability-driven) ---------------- */
function unionCaps(propIds) { const caps = {}; (propIds || SHOW.props.map((p) => p.id)).forEach((id) => { const p = propById(id); if (p) Object.assign(caps, p.caps); }); return caps; }
const AUTO = { effects: [], groupMembers: {} };
async function autoGeneratePresets() {
  if (!SHOW.props.length) { SHOW.presets = []; return []; }
  const fixtures = SHOW.props.map((p) => ({ id: p.id, name: p.name, caps: p.caps || {}, channels: p.channels || [], x: p.x, y: p.y }));
  try {
    const j = await (await fetch("/api/presets/auto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fixtures }) })).json();
    if (j.ok) {
      SHOW.presets = j.presets;
      // merge auto-groups into SHOW.groups (by name) + remember members for effects
      AUTO.groupMembers = {};
      (j.groups || []).forEach((g) => {
        AUTO.groupMembers[g.id] = g.propIds.slice();
        const ex = SHOW.groups.find((x) => x.name === g.name);
        if (ex) ex.propIds = g.propIds; else SHOW.groups.push({ id: uid("g"), name: g.name, propIds: g.propIds.slice() });
      });
      AUTO.effects = j.effects || [];
      renderGroups(); refreshTrackSidebar();
      return SHOW.presets;
    }
  } catch (e) { /* fall back to local generation below */ }
  return autoGeneratePresetsLocal();
}
function getTrack(type, ref) {
  let tr = SEQ.tracks.find((t) => t.target.type === type && t.target.ref === ref);
  if (!tr) { tr = { id: uid("t"), target: { type, ref }, layers: [] }; SEQ.tracks.push(tr); }
  return tr;
}
async function applyGroupEffect(effect) {
  const members = (AUTO.groupMembers[effect.group] || []).filter((id) => propById(id));
  if (!members.length) return toast("No fixtures in " + effect.groupName);
  const pos = {}; members.forEach((id) => { const p = propById(id); if (p) pos[id] = [p.x, p.y]; });
  const j = await (await postJSON("/api/presets/effect", { type: effect.type, members, dur: SEQ.dur, bpm: SEQ.bpm, pos })).json();
  if (!j.ok) return toast("Effect failed");
  const layerName = effect.groupName + " · " + effect.name;
  let nTracks = 0, nKeys = 0;
  for (const pid in j.keys) {
    const p = propById(pid); if (!p) continue;
    const tr = getTrack("prop", p.name);
    tr.layers = tr.layers.filter((l) => l.name !== layerName);        // idempotent re-apply
    const blend = { Rainbow: "color", "Fan Out": "move", Symmetry: "move" }[effect.type] || "fx";
    const layer = newLayer(layerName, blend);
    j.keys[pid].forEach((kf) => { const st = Object.assign(defaultState(), kf.patch);
      if (kf.patch.laser) st.laser = Object.assign(defaultState().laser, kf.patch.laser);
      layer.keys.push({ t: +kf.t, state: st }); });
    layer.keys.sort((a, b) => a.t - b.t);
    tr.layers.push(layer); nTracks++; nKeys += layer.keys.length;
  }
  refreshTrackSidebar(); renderTrackInsp(); drawTimeline(); commit();
  toast(`Applied "${effect.name}" to ${nTracks} fixtures · ${nKeys} keyframes`, 5000);
}
function renderGroupFx() {
  const box = byId("groupfx"); if (!box) return;
  if (!AUTO.effects.length) { box.innerHTML = '<span class="kbd" style="color:var(--soft)">generate first</span>'; return; }
  box.innerHTML = "";
  AUTO.effects.forEach((e) => { const b = document.createElement("button"); b.className = "sm";
    b.textContent = e.name + (AUTO.effects.filter((x) => x.name === e.name).length > 1 ? " · " + e.groupName.replace(/^All /, "") : ""); b.title = e.groupName + " → " + e.name + " (writes keyframes)";
    b.onclick = () => applyGroupEffect(e); box.appendChild(b); });
}
function autoGeneratePresetsLocal() {
  const caps = unionCaps(null), L = [];
  if (caps.rgb || caps.laser) LIB.colorPresets.forEach((c) => L.push({ id: uid("pr"), name: c.name, kind: "color",
    patch: { r: c.rgb[0], g: c.rgb[1], b: c.rgb[2], w: c.name === "White" ? 255 : 0, dim: c.name === "Off" ? 0 : 1 } }));
  if (caps.moves) { LIB.positionPresets.forEach((p) => L.push({ id: uid("pr"), name: p.name, kind: "pos", patch: { pan: p.pan, tilt: p.tilt } }));
    L.push({ id: uid("pr"), name: "Static", kind: "motion", patch: { motion: null } });
    LIB.movePatterns.forEach((m) => L.push({ id: uid("pr"), name: m, kind: "motion", patch: { motion: { type: m, size: .4, speed: .6 } } })); }
  if (caps.laser) LIB.laserPatterns.forEach((l) => L.push({ id: uid("pr"), name: l.name, kind: "laser", patch: { laser: { pattern: l.pattern, color: l.color } } }));
  if (caps.rgb && caps.moves) { L.push({ id: uid("pr"), name: "★ Beam Centre", kind: "combo", patch: { r: 255, g: 255, b: 255, dim: 1, pan: .5, tilt: .5, shutter: 1, motion: null } });
    L.push({ id: uid("pr"), name: "★ Cyan Sweep", kind: "combo", patch: { r: 0, g: 255, b: 255, dim: 1, motion: { type: "Sweep", size: .5, speed: .5 } } });
    L.push({ id: uid("pr"), name: "★ Magenta Circle", kind: "combo", patch: { r: 255, g: 0, b: 255, dim: 1, motion: { type: "Circle", size: .4, speed: .7 } } }); }
  if (caps.laser) L.push({ id: uid("pr"), name: "★ Tunnel Spin", kind: "combo", patch: { laser: { pattern: 10, color: 120, rot: .6, zoom: .6 } } });
  SHOW.presets = L; return L;
}
function applyPreset(p) { applyEdit((s) => { for (const k in p.patch) { if (k === "laser") Object.assign(s.laser, p.patch.laser); else s[k] = p.patch[k]; } }); }
function renderLooks() {
  const box = byId("looks"); if (!box) return;
  if (!SHOW.presets.length) { box.innerHTML = '<span class="kbd" style="color:var(--soft)">click ⚡ generate</span>'; return; }
  const caps = trackCaps(), any = Object.keys(caps).length; box.innerHTML = "";
  SHOW.presets.forEach((p) => {
    if (any) { if ((p.kind === "pos" || p.kind === "motion") && !caps.moves) return; if (p.kind === "laser" && !caps.laser) return;
      if (p.kind === "color" && !(caps.rgb || caps.laser)) return; }
    const b = document.createElement("button"); b.className = "sm"; b.textContent = p.name; b.title = p.kind; b.onclick = () => applyPreset(p); box.appendChild(b);
  });
}

function renderPresets() {
  const caps = trackCaps();
  const C = byId("colors"); C.innerHTML = "";
  LIB.colorPresets.forEach((c) => { const d = document.createElement("div"); d.className = "sw"; d.style.background = `rgb(${c.rgb.join(",")})`; d.title = c.name;
    d.onclick = () => applyEdit((s) => { [s.r, s.g, s.b] = c.rgb; s.w = c.name === "White" ? 255 : 0; s.dim = c.name === "Off" ? 0 : (s.dim || 1); }); C.appendChild(d); });
  byId("posWrap").style.display = caps.moves ? "" : "none"; byId("motWrap").style.display = caps.moves ? "" : "none"; byId("laserWrap").style.display = caps.laser ? "" : "none";
  if (caps.moves) { const P = byId("positions"); P.innerHTML = ""; LIB.positionPresets.forEach((p) => { const b = document.createElement("button"); b.className = "sm"; b.textContent = p.name;
    b.onclick = () => applyEdit((s) => { s.pan = p.pan; s.tilt = p.tilt; }); P.appendChild(b); });
    const M = byId("motions"); M.innerHTML = ""; const n = document.createElement("button"); n.className = "sm"; n.textContent = "Static"; n.onclick = () => applyEdit((s) => s.motion = null); M.appendChild(n);
    LIB.movePatterns.forEach((m) => { const b = document.createElement("button"); b.className = "sm"; b.textContent = m; b.onclick = () => applyEdit((s) => s.motion = { type: m, size: .4, speed: .5 }); M.appendChild(b); }); }
  if (caps.laser) { const L = byId("laserlooks"); L.innerHTML = ""; LIB.laserPatterns.forEach((lk) => { const b = document.createElement("button"); b.className = "sm"; b.textContent = lk.name;
    b.onclick = () => applyEdit((s) => { s.laser.pattern = lk.pattern; s.laser.color = lk.color; }); L.appendChild(b); }); }
  renderLooks();
}

/* ---------------- timeline ---------------- */
const tl = byId("timeline"), tx = tl.getContext("2d"); const AX = 120;
let tlScroll = 0;
function tlGeo() { const [W, H, d] = sizeCanvas(tl); const rows = Math.max(1, SEQ.tracks.length); const rh = clamp((H - 24) / rows, 20, 40);
  tlScroll = clamp(tlScroll, 0, Math.max(0, rows * rh - (H - 24))); return { W, H, d, rows, rh, top: 24 }; }
const rowAt = (y, g) => (y < g.top ? -1 : Math.floor((y - g.top + tlScroll) / g.rh));
tl.addEventListener("wheel", (e) => { const g = tlGeo(); if (g.rows * g.rh <= g.H - g.top) return; e.preventDefault(); tlScroll += e.deltaY; drawTimeline(); }, { passive: false });
const t2x = (t, W) => AX + (t / SEQ.dur) * (W - AX - 10);
const x2t = (x, W) => clamp((x - AX) / (W - AX - 10) * SEQ.dur, 0, SEQ.dur);
function drawTimeline() {
  const g = tlGeo(); tx.setTransform(g.d, 0, 0, g.d, 0, 0); tx.clearRect(0, 0, g.W, g.H);
  if (UI.audio && UI.audio.wave) { tx.fillStyle = "rgba(79,208,224,.14)"; const wv = UI.audio.wave, n = wv.length, len = UI.audio.buf.duration;
    for (let i = 0; i < n && i / n * len <= SEQ.dur; i++) { const x = t2x(i / n * len, g.W), h = wv[i] * (g.H - g.top); tx.fillRect(x, g.top + (g.H - g.top - h) / 2, Math.max(1, t2x(len / n, g.W) - AX), h); } }
  const beat = 60 / SEQ.bpm; tx.strokeStyle = "#232a36"; tx.fillStyle = "#6b7280"; tx.font = "9px 'IBM Plex Mono',monospace"; tx.textAlign = "center";
  const perBar = Math.max(1, (t2x(beat * 4, g.W) - AX));             // px between bar lines
  const every = Math.max(1, Math.ceil(72 / perBar));                  // label every Nth bar so text never collides
  for (let i = 0; i * beat <= SEQ.dur + 1e-3; i++) { const t = i * beat, x = t2x(t, g.W), bar = i % 4 === 0;
    if (!bar && perBar < 24) continue;
    tx.globalAlpha = bar ? .85 : .35; tx.beginPath(); tx.moveTo(x, g.top - 4); tx.lineTo(x, g.H); tx.stroke();
    if (bar && (i / 4) % every === 0 && x < g.W - 30) { tx.textAlign = i ? "center" : "left"; tx.fillText(fmtTC(t), i ? x : x + 3, 11); } } tx.globalAlpha = 1;
  tx.save(); tx.beginPath(); tx.rect(0, g.top, g.W, g.H - g.top); tx.clip();
  SEQ.tracks.forEach((tr, idx) => { const y = g.top + idx * g.rh - tlScroll; if (y > g.H || y + g.rh < g.top) return;
    tx.fillStyle = idx % 2 ? "rgba(20,24,33,.85)" : "rgba(23,27,37,.85)"; tx.fillRect(0, y, g.W, g.rh);
    tx.fillStyle = tr.id === UI.selTrack ? "#f0a84a" : "#cfd6e2"; tx.textAlign = "left"; tx.font = "10px 'IBM Plex Mono',monospace";
    tx.fillText((tr.target.type === "group" ? "▣ " : "") + tr.target.ref.slice(0, 16), 7, y + g.rh / 2 + 3);
    tr.layers.forEach((l) => { const sel = l.id === UI.selLayer; l.keys.forEach((kf) => { const x = t2x(kf.t, g.W), cy = y + g.rh / 2, [r, gg, b] = stCol(kf.state);
      tx.globalAlpha = sel ? 1 : .4; tx.fillStyle = `rgb(${r},${gg},${b})`; tx.strokeStyle = sel ? "#fff" : "#555"; tx.lineWidth = 1;
      tx.beginPath(); tx.moveTo(x, cy - 5); tx.lineTo(x + 5, cy); tx.lineTo(x, cy + 5); tx.lineTo(x - 5, cy); tx.closePath(); tx.fill(); tx.stroke(); }); }); tx.globalAlpha = 1;
    tx.strokeStyle = "#232a36"; tx.beginPath(); tx.moveTo(0, y + g.rh); tx.lineTo(g.W, y + g.rh); tx.stroke(); });
  tx.restore();
  tx.strokeStyle = "#2a303c"; tx.beginPath(); tx.moveTo(AX, 0); tx.lineTo(AX, g.H); tx.stroke();
  const px = t2x(UI.t, g.W); tx.strokeStyle = "#f0a84a"; tx.lineWidth = 1.5; tx.beginPath(); tx.moveTo(px, 0); tx.lineTo(px, g.H); tx.stroke();
  tx.fillStyle = "#f0a84a"; tx.beginPath(); tx.moveTo(px - 4, 0); tx.lineTo(px + 4, 0); tx.lineTo(px, 6); tx.closePath(); tx.fill();
}
function stCol(s) { return [s.r * s.dim, s.g * s.dim, s.b * s.dim].map((v) => clamp(Math.round(v), 0, 255)); }
function pickTrack(tr) { UI.selTrack = tr.id; if (!tr.layers.find((l) => l.id === UI.selLayer)) UI.selLayer = (tr.layers[0] || {}).id; renderTrackInsp(); }
tl.addEventListener("pointerdown", (e) => { const r = tl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, g = tlGeo();
  const tr = SEQ.tracks[rowAt(y, g)];
  if (x < AX) { if (tr) { UI.layerEdit = defaultState(); pickTrack(tr); } return; }
  if (tr) pickTrack(tr);
  const l = tr && selLayer(); if (l) for (const kf of l.keys) if (Math.abs(t2x(kf.t, g.W) - x) < 7) { UI.layerEdit = clone(kf.state); seek(kf.t); return; }
  seek(x2t(x, g.W)); });
tl.addEventListener("dblclick", (e) => { const r = tl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, g = tlGeo(), tr = SEQ.tracks[rowAt(y, g)];
  if (!tr || x < AX) return; pickTrack(tr); seek(x2t(x, g.W)); keyLayer(); });

/* ---------------- sequence preview (docked panel or floating mini window) ---------------- */
const PV = { on: true, float: false, h: 230, x: null, y: null, w: 460, fh: 270 };
try { Object.assign(PV, JSON.parse(localStorage.getItem("wli_preview") || "{}")); } catch (e) {}
const pvBox = byId("preview"), pv = byId("previewCanvas"), pc = pv.getContext("2d");
const savePreview = () => { try { localStorage.setItem("wli_preview", JSON.stringify(PV)); } catch (e) {} };
function layoutPreview() {
  pvBox.hidden = !PV.on; byId("previewGrip").hidden = !PV.on || PV.float; pvBox.classList.toggle("float", PV.float);
  byId("previewBtn").classList.toggle("pri", PV.on);
  byId("previewFloat").textContent = PV.float ? "⇱ Dock" : "⧉ Float";
  byId("previewFloat").title = PV.float ? "Put the preview back above the timeline" : "Turn the preview into a small window you can move and resize";
  const st = pvBox.style;
  if (!PV.float) { st.left = st.top = st.width = ""; st.height = clamp(PV.h, 130, Math.max(130, innerHeight - 300)) + "px"; return; }
  const w = clamp(PV.w, 220, innerWidth), h = clamp(PV.fh, 130, innerHeight);
  if (PV.x == null) { PV.x = innerWidth - w - 266; PV.y = innerHeight - h - 16; }     // bottom right, clear of the Track panel
  st.width = w + "px"; st.height = h + "px";
  st.left = clamp(PV.x, 0, Math.max(0, innerWidth - w)) + "px"; st.top = clamp(PV.y, 0, Math.max(0, innerHeight - h)) + "px";
}
function togglePreview(on) { PV.on = on == null ? !PV.on : on; layoutPreview(); savePreview(); drawTimeline(); }
function drawPreview(t) {
  if (!PV.on) return;
  const [W, H, d] = sizeCanvas(pv); if (!W || !H) return;
  pc.setTransform(d, 0, 0, d, 0, 0); pc.clearRect(0, 0, W, H);
  byId("previewClock").textContent = fmtTC(t);
  // one square per graphics-laser zone that has something on it, to the right of the fixtures
  const E = window.LaserEngine, lz = (E && laserData()) || { zones: [], entries: [] };
  const used = new Set(lz.entries.filter((e) => e.enabled !== false).flatMap((e) => E.targetsOf(e, lz.zones).map((z) => z.id)));
  const zones = lz.zones.filter((z) => used.has(z.id));
  const side = zones.length ? Math.max(40, Math.min(H - 24, (W * .4) / zones.length - 8)) : 0;
  const sw = Math.max(0, W - (zones.length ? zones.length * (side + 8) + 4 : 0));
  renderStage(pc, sw, H, t, clamp(Math.min(sw / 520, H / 330), .4, 1.3));
  if (!SHOW.props.length) { pc.fillStyle = "#6b7280"; pc.font = "11px 'IBM Plex Mono',monospace"; pc.textAlign = "center"; pc.fillText("No fixtures yet: add them in Patch & Layout", sw / 2, H / 2); }
  zones.forEach((z, i) => {
    const bx = sw + 4 + i * (side + 8), by = Math.max(4, (H - side - 16) / 2), X = (x) => bx + (x + 1) / 2 * side, Y = (y) => by + (1 - y) / 2 * side;
    pc.fillStyle = "#000"; pc.fillRect(bx, by, side, side);
    pc.save(); pc.beginPath(); pc.rect(bx, by, side, side); pc.clip();
    E.drawPoints(pc, E.zonePoints(lz, z.id, t, { mapped: false }), X, Y, 1.5, 6);      // the picture as designed
    pc.restore();
    pc.strokeStyle = Array.isArray(z.color) ? `rgb(${z.color.map(Number).join(",")})` : "#2a303c"; pc.lineWidth = 1; pc.strokeRect(bx + .5, by + .5, side - 1, side - 1);
    pc.fillStyle = "#9aa3b2"; pc.font = "10px 'IBM Plex Mono',monospace"; pc.textAlign = "center"; pc.fillText(String(z.name || "Laser").slice(0, 18), bx + side / 2, by + side + 12);
  });
}
function initPreview() {
  byId("previewBtn").onclick = () => togglePreview(); byId("previewClose").onclick = () => togglePreview(false);
  byId("previewFloat").onclick = () => { PV.float = !PV.float; layoutPreview(); savePreview(); drawTimeline(); };
  const dragging = (el, start) => el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const move = start(e); if (!move) return; e.preventDefault(); el.setPointerCapture(e.pointerId);
    const end = () => { el.removeEventListener("pointermove", move); savePreview(); };
    el.addEventListener("pointermove", move); el.addEventListener("lostpointercapture", end, { once: true });
  });
  dragging(byId("previewGrip"), (e) => { const y0 = e.clientY, h0 = pvBox.offsetHeight;
    return (m) => { PV.h = clamp(h0 + m.clientY - y0, 130, Math.max(130, innerHeight - 300)); layoutPreview(); }; });
  dragging(byId("previewBar"), (e) => { if (!PV.float) return null; const r = pvBox.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    return (m) => { PV.x = clamp(m.clientX - dx, 0, innerWidth - r.width); PV.y = clamp(m.clientY - dy, 0, innerHeight - r.height); layoutPreview(); }; });
  new ResizeObserver(() => { if (!PV.float || !pvBox.offsetWidth) return;          // remember a size set with the corner handle
    if (pvBox.offsetWidth !== PV.w || pvBox.offsetHeight !== PV.fh) { PV.w = pvBox.offsetWidth; PV.fh = pvBox.offsetHeight; savePreview(); } }).observe(pvBox);
  addEventListener("resize", layoutPreview);
  layoutPreview();
}

/* ---------------- transport + timecode + audio ---------------- */
function fmtTC(t) { const f = SEQ.fps || 30, tot = Math.max(0, t); const hh = Math.floor(tot / 3600), mm = Math.floor(tot % 3600 / 60), ss = Math.floor(tot % 60), ff = Math.floor((tot - Math.floor(tot)) * f);
  return [hh, mm, ss, ff].map((n) => String(n).padStart(2, "0")).join(":"); }
function updateClock() { byId("clock").textContent = fmtTC(UI.t); }
function stopSong() { const A = UI.audio; if (A && A.src) { try { A.src.stop(); } catch (e) {} A.src = null; } }
function startSong() { stopSong(); const A = UI.audio; if (!A || !A.buf || UI.t >= A.buf.duration) return;
  A.ctx.resume(); A.src = A.ctx.createBufferSource(); A.src.buffer = A.buf; A.src.connect(A.ctx.destination); A.startCtx = A.ctx.currentTime; A.startOff = UI.t; A.src.start(0, UI.t); }
function setPlaying(on) { UI.playing = on; byId("play").textContent = on ? "■ Stop" : "▶ Play"; byId("play").classList.toggle("on", on);
  if (on) startSong(); else stopSong(); }
// every jump of the playhead goes through here so the song and the hardware follow it
function seek(t) { UI.t = clamp(t, 0, SEQ.dur); if (UI.playing) startSong(); updateClock(); syncShow(UI.t); if (UI.live) sendLive(UI.t); }
// external timecode arrives many times a second: only restart the song when it has really drifted
function chase(t) { t = clamp(t, 0, SEQ.dur); const drift = Math.abs(t - UI.t); UI.t = t; if (UI.playing && drift > .2) startSong(); updateClock(); syncShow(t); if (UI.live) sendLive(t); }

/* ---- cross-page transport sync (Sequencer ↔ Laser Timeline preview) ----
   A page that is playing leads; paused pages follow its playhead. Position-only, throttled. */
// ---- embedded laser-timeline bridge: the Sequencer's ◇ Laser panel edits SEQ.laser live ----
function laserFrameWin() { const f = byId("laserFrame"); return f && f.contentWindow; }
function pushLaserToFrame() { const w = laserFrameWin(); if (w) { w.postMessage({ type: "wli_load_laser", lz: laserData() }, location.origin);
  pushTiming(); } }
function pushTiming() { const w = laserFrameWin(); if (w) w.postMessage({ type: "wli_set_dur", dur: SEQ.dur, fps: SEQ.fps, bpm: SEQ.bpm }, location.origin); }
window.addEventListener("message", (ev) => { const m = ev.data; if (!m || !m.type || ev.origin !== location.origin || ev.source !== laserFrameWin()) return;
  if (m.type === "wli_laser_ready") pushLaserToFrame();            // panel booted → hand it the show's laser data
  else if (m.type === "wli_laser_data") { SEQ.laser = m.lz;                   // panel edited → unify into the show (Save + Play Show use it)
    if (m.lz && m.lz.zones) SHOW.laserZones = JSON.parse(JSON.stringify(m.lz.zones));
    commitSoon(); }
  else if (m.type === "wli_undo") undo(); else if (m.type === "wli_redo") redo();   // Ctrl/Cmd+Z pressed inside the panel
});

const XPORT = ("BroadcastChannel" in window) ? new BroadcastChannel("wli_xport") : null;
let _xportLast = 0, _xportPrevT = -1;
function xbroadcast() { if (!XPORT) return; const now = performance.now(); if (now - _xportLast < 45) return; _xportLast = now;
  XPORT.postMessage({ src: "seq", t: UI.t, playing: UI.playing }); }
if (XPORT) XPORT.onmessage = (e) => { const m = e.data; if (!m || m.src === "seq" || UI.playing) return;  // ignore own echo + while I lead
  UI.t = clamp(m.t, 0, SEQ.dur); _xportPrevT = UI.t; updateClock();
  if (UI.live) sendLive(UI.t); if (UI.tab === "patch") drawStage(UI.t); else drawTimeline(); };
function togglePlay() { if (UI.showLive) return playShow(); setPlaying(!UI.playing); }
function loadAudio(file) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; const ctx = new AC();
  file.arrayBuffer().then((ab) => ctx.decodeAudioData(ab)).then((buf) => { const ch = buf.getChannelData(0), bins = 900, wave = new Float32Array(bins), step = Math.floor(ch.length / bins) || 1;
    for (let i = 0; i < bins; i++) { let m = 0; for (let j = 0; j < step; j++) { const v = Math.abs(ch[i * step + j] || 0); if (v > m) m = v; } wave[i] = m; }
    stopSong(); if (UI.audio) UI.audio.ctx.close();
    UI.audio = { ctx, buf, wave, src: null, startCtx: 0, startOff: 0 }; setDur(Math.ceil(buf.duration)); byId("dur").value = SEQ.dur; if (UI.playing) startSong(); drawTimeline(); commit(); toast("Loaded audio · " + SEQ.dur + "s"); })
    .catch(() => { ctx.close(); toast("Could not decode audio"); }); }
function setDur(d) { SEQ.dur = clamp(d, 2, 1800); pushTiming(); }
let lastRAF = 0;
function advance(ts) { const dt = Math.max(0, ts - lastRAF) / 1000; lastRAF = ts;
  if (UI.playing) { const A = UI.audio; if (A && A.buf && A.src) UI.t = A.startOff + (A.ctx.currentTime - A.startCtx); else UI.t += dt;
    if (UI.t >= SEQ.dur) { UI.t = UI.showLive ? SEQ.dur : 0; if (!UI.showLive) startSong(); }
    updateClock(); if (UI.live && ts - UI.lastSend > 30) sendLive(UI.t); } }
function loop(ts) { advance(ts);
  if (UI.tab === "patch") drawStage(UI.t); else { drawTimeline(); drawPreview(UI.t); }
  if (XPORT && (UI.playing || UI.t !== _xportPrevT)) { _xportPrevT = UI.t; xbroadcast(); }   // publish playhead to other pages
  requestAnimationFrame(loop); }

/* ---------------- persistence ---------------- */
const showList = (names, label) => `<option value="">${label}</option>` + names.map((n) => `<option>${esc(n)}</option>`).join("");
function showData() { return { name: byId("showName").value, controllers: SHOW.controllers,
  props: SHOW.props.map((p) => ({ key: p.key, name: p.name, x: p.x, y: p.y, controllerId: p.controllerId, universe: p.universe, address: p.address, base: p.base, caps: p.caps, channels: p.channels })),
  groups: SHOW.groups.map((g) => ({ name: g.name, id: g.id, members: g.propIds.map((i) => SHOW.props.findIndex((p) => p.id === i)).filter((i) => i >= 0) })), presets: SHOW.presets, laserZones: SHOW.laserZones || [] }; }
async function saveNamed(url, name, data, what) {
  try { const j = await (await postJSON(url, { name, data })).json();
    if (j.ok) { toast(what + " saved: " + name); return true; } toast("Not saved: " + (j.error || "server error"), 6000); }
  catch (e) { toast("Not saved — is the WLI Studio server still running?", 6000); }
  return false;
}
async function saveShow() { const name = byId("showName").value.trim(); if (!name) return; SHOW.name = name;
  if (await saveNamed("/api/show", name, showData(), "Show")) { SAVED.show = JSON.stringify(showData()); listShows(); } }
function loadShowData(d) {
  const props = (d.props || []).map((p) => { const pr = profile(p.key) || profile("generic16");   // saved channels win: imported profiles may not be in this library
    return { id: uid("p"), key: p.key, name: p.name, x: p.x, y: p.y, controllerId: p.controllerId, universe: p.universe || 1, address: p.address || 1,
      caps: p.caps || pr.caps || {}, channels: p.channels || pr.channels, base: Object.assign(defaultState(), p.base) }; });
  // groups point at props by position (older files stored ids that a reload replaced)
  const groups = (d.groups || []).map((g) => ({ id: g.id || uid("g"), name: g.name, propIds: (g.members || []).map((i) => props[i] && props[i].id).filter(Boolean) }));
  SHOW = { name: d.name || "untitled", controllers: d.controllers || [], groups, presets: d.presets || [], props, laserZones: d.laserZones || [] };
  if (!SHOW.controllers.length) addController();
  props.forEach((p) => { if (!ctrlById(p.controllerId)) p.controllerId = SHOW.controllers[0].id; });
  AUTO.effects = []; AUTO.groupMembers = {}; UI.selProp = null; renderShow(); }
function renderShow() { byId("showName").value = SHOW.name; renderControllers(); renderPatch(); renderPropInsp(); renderGroups(); refreshTrackSidebar(); renderGroupFx(); renderLooks(); }
async function listShows() { const j = await (await fetch("/api/shows")).json(); byId("loadShow").innerHTML = showList(j.shows, "Load show…"); }
function seqData() { return { name: byId("seqName").value, bpm: SEQ.bpm, dur: SEQ.dur, fps: SEQ.fps, tracks: SEQ.tracks.map((t) => ({ target: t.target, layers: t.layers })), laser: SEQ.laser || null }; }
async function saveSeq() { const name = byId("seqName").value.trim(); if (!name) return; SEQ.name = name;
  if (await saveNamed("/api/sequence", name, Object.assign(seqData(), { laser: laserData() }), "Sequence")) { SAVED.seq = JSON.stringify(seqData()); listSeqs(); } }
function renderSeq() { byId("seqName").value = SEQ.name; byId("bpm").value = SEQ.bpm; byId("dur").value = SEQ.dur; renderTrackInsp(); drawTimeline(); pushLaserToFrame(); }
function loadSeqData(d) { SEQ = { name: d.name || "seq1", bpm: d.bpm || 120, dur: d.dur || 30, fps: d.fps || 30,
    tracks: (d.tracks || []).map((t) => ({ id: uid("t"), target: t.target, layers: (t.layers || []).map((l) => ({ id: uid("l"), name: l.name, on: l.on !== false, blend: l.blend || "normal", keys: l.keys || [] })) })), laser: d.laser || null };
  UI.selTrack = UI.selLayer = null; UI.t = 0; updateClock(); renderSeq();
  const missing = SEQ.tracks.filter((t) => resolveTarget(t.target).length === 0).map((t) => t.target.ref);
  if (missing.length) toast("Sequence loaded. Unmatched targets (make groups/props with these names): " + [...new Set(missing)].join(", "), 6000); }
async function listSeqs() { const j = await (await fetch("/api/sequences")).json(); byId("loadSeq").innerHTML = showList(j.sequences, "Load sequence…"); }

/* ---------------- undo / redo + unsaved-changes guard ---------------- */
const HIST = { undo: [], redo: [], last: "" }, SAVED = { show: "", seq: "" };
const snapshot = () => JSON.stringify({ show: SHOW, seq: SEQ, name: byId("showName").value, seqName: byId("seqName").value });
function commit() {                                       // called after anything that may have edited
  const now = snapshot(); if (now === HIST.last) return;
  HIST.undo.push(HIST.last); HIST.redo = []; HIST.last = now;
  // at most 60 steps, and no more than ~100 MB of text however large the show is
  let size = HIST.undo.reduce((n, s) => n + s.length, 0);
  while (HIST.undo.length > 1 && (HIST.undo.length > 60 || size > 5e7)) size -= HIST.undo.shift().length; }
function restore(from, to) {
  commit(); if (!from.length) return toast(from === HIST.undo ? "Nothing to undo" : "Nothing to redo");
  to.push(HIST.last); HIST.last = from.pop();
  const s = JSON.parse(HIST.last); SHOW = s.show; SEQ = s.seq; byId("showName").value = s.name;
  if (!propById(UI.selProp)) UI.selProp = null;
  renderShow(); byId("showName").value = s.name; renderSeq(); byId("seqName").value = s.seqName; }
const undo = () => restore(HIST.undo, HIST.redo), redo = () => restore(HIST.redo, HIST.undo);
let _commitTimer = 0;
const commitSoon = () => { clearTimeout(_commitTimer); _commitTimer = setTimeout(commit, 250); };
["click", "change", "pointerup", "dblclick", "keyup"].forEach((ev) => addEventListener(ev, commitSoon));
addEventListener("beforeunload", (e) => {
  if (SAVED.show !== JSON.stringify(showData()) || SAVED.seq !== JSON.stringify(seqData())) { e.preventDefault(); e.returnValue = ""; } });

async function exportFseq() {
  if (!SHOW.props.length) return toast("Add some fixtures first");
  const at = (p) => (p.universe - 1) * 512 + p.address - 1;                 // same numbering as the xLights layout export
  const channels = Math.max(16, ...SHOW.props.map((p) => at(p) + p.channels.length));
  if (channels > 256 * 512) return toast("Universe numbers above 256 are too high for an .fseq export — lower them first", 6000);
  const step = Math.round(1000 / SEQ.fps), n = Math.round(SEQ.dur * 1000 / step), frames = [];
  for (let i = 0; i < n; i++) { const t = i * step / 1000, fr = new Array(channels).fill(0);
    SHOW.props.forEach((p, idx) => { const base = at(p); propEval(p, t, idx).buf.forEach((v, k) => { fr[base + k] = v; }); });
    frames.push(fr); }
  const j = await (await postJSON("/api/export/fseq", { name: byId("showName").value.trim() || "show", channel_count: channels, step_ms: step, frames })).json();
  const shared = new Set(SHOW.props.map((p) => p.universe + "|" + p.controllerId)).size > new Set(SHOW.props.map((p) => p.universe)).size;
  toast(j.ok ? `Exported ${j.frames} frames · ${j.channels}ch · ${j.seconds}s → ${j.path}` + (shared ? "\n⚠ Two controllers use the same universe number; an .fseq can only hold one of them." : "") : "Export failed: " + (j.error || ""), 6000);
  return j; }

// ---- xLights interop (UI) ----
async function exportXlights() {
  const name = byId("showName").value.trim() || "show";
  const show = { props: SHOW.props.map((p, i) => ({ id: p.id || "p" + i, name: p.name, x: Math.round(p.x * 1000), y: Math.round((1 - p.y) * 600),
    universe: p.universe, address: p.address, caps: p.caps, channels: p.channels })),
    groups: SHOW.groups.map((g) => ({ name: g.name, props: (g.propIds || g.props || []).map((pid) => { const pr = SHOW.props.find((x) => x.id === pid); return pr ? pr.name : pid; }) })) };
  const j = await (await fetch("/api/export/xlights", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, show }) })).json();
  if (!j.ok) return toast("xLights export failed: " + (j.error || ""), 6000);
  await exportFseq();   // also drop the matching .fseq so the sequence lines up in xLights/FPP
  toast(`Exported ${j.models} models + ${j.groups} groups → ${j.dir} (open xlights_rgbeffects.xml; .fseq for the show)`, 8000); }

async function importXlightsLayout(file) {
  const content = await file.text();
  const j = await (await fetch("/api/import/xlights/layout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) })).json();
  if (!j.ok) return toast("Layout import failed: " + (j.error || ""), 6000);
  if (!SHOW.controllers.length) addController();
  const first = SHOW.controllers[0];
  const ctrlFor = (u) => SHOW.controllers.find((c) => c.universe === u) || (SHOW.controllers.push(
    { id: uid("c"), name: "Universe " + u, proto: first.proto, ip: first.ip, universe: u }), SHOW.controllers[SHOW.controllers.length - 1]);
  // xLights uses world coordinates with y up; fit them into the stage, keeping proportions
  const xs = j.props.map((p) => p.x), ys = j.props.map((p) => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - x0, (Math.max(...ys) - y0) * 1.6, 1);
  const nameToId = {};
  j.props.forEach((p) => {
    if (!LIB.fixtures.find((f) => f.key === p.key)) LIB.fixtures.push({ key: p.key, name: p.name, cat: p.cat, caps: p.caps, channels: p.channels, source: "xlights" });
    const universe = p.universe || first.universe;
    const prop = { id: uid("p"), key: p.key, name: uniqueName(p.name, SHOW.props),
      x: .08 + .84 * (p.x - x0) / span, y: clamp(.85 - .84 * (p.y - y0) * 1.6 / span, .05, .92),
      controllerId: ctrlFor(universe).id, universe, address: p.address || 1,
      caps: p.caps || {}, channels: p.channels, base: defaultState() };
    SHOW.props.push(prop); nameToId[p.name] = prop.id; });
  (j.groups || []).forEach((g) => SHOW.groups.push({ id: uid("g"), name: uniqueName(g.name, SHOW.groups), propIds: (g.props || []).map((n) => nameToId[n]).filter(Boolean) }));
  buildPalette(); renderControllers(); renderPatch(); renderPropInsp(); renderGroups(); refreshTrackSidebar(); commit();
  toast(`Imported ${j.counts.props} fixtures + ${j.counts.groups} groups from xLights`, 7000); }

async function importXlightsSequence(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  const b64 = btoa(bin);
  const props = SHOW.props.map((p) => ({ name: p.name, universe: p.universe, address: p.address, channels: p.channels }));
  const j = await (await fetch("/api/import/xlights/sequence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ b64, props }) })).json();
  if (!j.ok) return toast("Sequence import failed: " + (j.error || ""), 6000);
  loadSeqData(j.sequence); commit();
  toast(`Imported ${j.meta.frames} frames → ${j.meta.tracks} tracks · ${j.meta.keys} keyframes · ${j.meta.seconds}s`, 7000); }

function toast(m, ms = 2800) { let t = byId("_t"); if (!t) { t = document.createElement("div"); t.id = "_t";
  t.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:60;background:#1c212c;color:#e7eaf0;border:1px solid #f0a84a;border-radius:9px;padding:10px 15px;font:12px/1.4 'IBM Plex Mono',monospace;white-space:pre-line;max-width:74vw"; document.body.appendChild(t); }
  t.textContent = m; t.style.opacity = "1"; clearTimeout(t._h); t._h = setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; }, ms); }

/* ---------------- external MIDI timecode (MTC) ---------------- */
const MTC = { on: false, qf: new Array(8).fill(0), rate: 30, t: 0, access: null };
function mtcQuarter(dataByte) {                 // handle a 0xF1 quarter-frame data byte
  const piece = (dataByte >> 4) & 7, val = dataByte & 15; MTC.qf[piece] = val;
  if (piece === 7) {
    MTC.rate = [24, 25, 29.97, 30][(val >> 1) & 3] || 30;
    const hour = MTC.qf[6] | ((val & 1) << 4);
    const mm = MTC.qf[4] | (MTC.qf[5] << 4), ss = MTC.qf[2] | (MTC.qf[3] << 4), ff = MTC.qf[0] | (MTC.qf[1] << 4);
    MTC.t = hour * 3600 + mm * 60 + ss + ff / MTC.rate;
    if (MTC.on) chase(MTC.t);
  }
}
function mtcSysex(bytes) {                       // full-frame F0 7F cc 01 01 hh mm ss ff F7
  if (bytes.length >= 10 && bytes[1] === 0x7F && bytes[3] === 0x01 && bytes[4] === 0x01) {
    const hour = bytes[5] & 31, rate = [24, 25, 29.97, 30][(bytes[5] >> 5) & 3] || 30;
    MTC.t = hour * 3600 + bytes[6] * 60 + bytes[7] + bytes[8] / rate;
    if (MTC.on) chase(MTC.t);
  }
}
function onMidi(e) { const d = e.data; if (d[0] === 0xF1) mtcQuarter(d[1]); else if (d[0] === 0xF0) mtcSysex(d); }
async function toggleMTC() {
  if (MTC.on) { MTC.on = false; byId("mtcBtn").classList.remove("on"); byId("mtcBtn").textContent = "⧗ MTC"; return; }
  if (!navigator.requestMIDIAccess) { toast("Web MIDI not available in this browser"); return; }
  try { if (!MTC.access) { MTC.access = await navigator.requestMIDIAccess({ sysex: true });
      const bind = () => MTC.access.inputs.forEach((i) => i.onmidimessage = onMidi);
      MTC.access.onstatechange = bind; bind(); }                 // devices plugged in later work too
    MTC.on = true; byId("mtcBtn").classList.add("on"); byId("mtcBtn").textContent = "⧗ MTC on";
    const names = [...MTC.access.inputs.values()].map((i) => i.name);
    toast(names.length ? "Following MTC from: " + names.join(", ") : "MTC on — waiting for a MIDI timecode source");
  } catch (e) { toast("MIDI access denied"); }
}

/* ---------------- external SMPTE LTC (audio timecode) ---------------- */
const LTC_SYNC = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];
function parseLTC(b) {                           // 80 transmitted bits → {h,m,s,f} or null
  if (b.length < 80) return null;
  for (let k = 0; k < 16; k++) if (b[64 + k] !== LTC_SYNC[k]) return null;
  const val = (s, n) => { let v = 0; for (let i = 0; i < n; i++) v |= (b[s + i] & 1) << i; return v; };
  return { f: val(8, 2) * 10 + val(0, 4), s: val(24, 3) * 10 + val(16, 4),
           m: val(40, 3) * 10 + val(32, 4), h: val(56, 2) * 10 + val(48, 4) };
}
function decodeLTC(samples, sr) {               // biphase-mark LTC audio → [{h,m,s,f}] (JS port of engine/timecode.py)
  const trans = []; let prev = samples[0] || 0;
  for (let i = 1; i < samples.length; i++) { if ((samples[i] >= 0) !== (prev >= 0)) trans.push(i); prev = samples[i]; }
  if (trans.length < 4) return [];
  const gaps = []; for (let i = 0; i < trans.length - 1; i++) gaps.push(trans[i + 1] - trans[i]);
  // half-cells are at least a quarter of all gaps: the 10th percentile is one, and ignores noise clicks
  const thr = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 10)] * 1.5, bits = [];
  for (let i = 0; i < gaps.length;) { if (gaps[i] > thr) { bits.push(0); i++; } else { bits.push(1); i += 2; } }
  const frames = [];
  for (let j = 0; j + 16 <= bits.length;) { let sync = true;
    for (let k = 0; k < 16; k++) if (bits[j + k] !== LTC_SYNC[k]) { sync = false; break; }
    if (sync) { const start = j - 64; if (start >= 0) { const tc = parseLTC(bits.slice(start, start + 80)); if (tc) frames.push(tc); } j += 16; }
    else j++; }
  const full = gaps.filter((g) => g > thr && g < thr * 2);      // averaged, so sample rounding cancels
  if (frames.length && full.length) frames[frames.length - 1].rate = sr / (full.reduce((a, b) => a + b, 0) / full.length * 80);
  return frames;
}
const LTC = { on: false, ctx: null, node: null, stream: null, src: null, buf: [], fps: 30, offset: 0, last: null };
async function toggleLTC() {
  if (LTC.on) { stopLTC(); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast("No audio input API in this browser"); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (e) => {
      const inp = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < inp.length; i++) LTC.buf.push(inp[i]);
      const cap = ctx.sampleRate; if (LTC.buf.length > cap) LTC.buf = LTC.buf.slice(-cap);
      const fr = decodeLTC(LTC.buf, ctx.sampleRate);
      if (fr.length) { const tc = fr[fr.length - 1]; LTC.last = tc;
        LTC.fps = [24, 25, 29.97, 30].reduce((a, b) => (Math.abs(b - tc.rate) < Math.abs(a - tc.rate) ? b : a));
        const secs = tc.h * 3600 + tc.m * 60 + tc.s + tc.f / LTC.fps;
        chase(secs - LTC.offset);
        LTC.buf = LTC.buf.slice(-Math.floor(ctx.sampleRate / LTC.fps)); }
    };
    src.connect(node); node.connect(ctx.destination);
    Object.assign(LTC, { on: true, ctx, node, stream, src });
    byId("ltcBtn").classList.add("on"); byId("ltcBtn").textContent = "⧗ LTC on";
    toast("Following SMPTE LTC from the audio input");
  } catch (e) { toast("Audio input denied / unavailable for LTC"); }
}
function stopLTC() {
  try { LTC.node && LTC.node.disconnect(); LTC.src && LTC.src.disconnect();
    LTC.stream && LTC.stream.getTracks().forEach((t) => t.stop()); LTC.ctx && LTC.ctx.close(); } catch (e) {}
  LTC.on = false; LTC.buf = []; byId("ltcBtn").classList.remove("on"); byId("ltcBtn").textContent = "⧗ LTC";
}

/* ---------------- AI / auto sequencing ---------------- */
const COLORWORDS = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], cyan: [0, 255, 255],
  magenta: [255, 0, 255], pink: [255, 0, 180], yellow: [255, 255, 0], white: [255, 255, 255],
  amber: [255, 120, 0], orange: [255, 90, 0], purple: [150, 0, 255], gold: [255, 180, 0], teal: [0, 200, 180] };
function parsePalette(prompt) {
  const p = (prompt || "").toLowerCase();
  if (/rainbow|spectrum/.test(p)) return [[255, 0, 0], [255, 140, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255]];
  const found = Object.keys(COLORWORDS).filter((k) => p.includes(k)).map((k) => COLORWORDS[k]);
  return found.length ? found : [[0, 255, 255], [255, 0, 255], [255, 255, 0], [0, 255, 0]];
}
function audioEnergyAt(t) { if (!UI.audio || !UI.audio.wave) return -1; const n = UI.audio.wave.length;
  return UI.audio.wave[clamp(Math.floor(t / UI.audio.buf.duration * n), 0, n - 1)]; }
function genKeys(caps, opts) {
  const beat = 60 / SEQ.bpm, pal = parsePalette(opts.prompt);
  const p = (opts.prompt || "").toLowerCase();
  const fast = opts.energy > 0.75 || /fast|strob|edm|energetic|hard|rave|dnb/.test(p);
  const slow = /slow|chill|ambient|calm|soft|gentle/.test(p);
  const step = beat * (fast ? 0.5 : slow ? 2 : 1), colorBeats = fast ? 1 : 2, keys = [];
  for (let t = 0, i = 0; t <= SEQ.dur + 1e-6; t += step, i++) {
    const st = defaultState(), beatIdx = Math.round(t / beat);
    const col = pal[Math.floor(beatIdx / colorBeats) % pal.length];
    st.r = col[0]; st.g = col[1]; st.b = col[2];
    let e = audioEnergyAt(t); if (e < 0) e = 0.5 + 0.5 * Math.sin(t * 2 * Math.PI / (beat * 4));
    st.dim = clamp(0.25 + opts.energy * 0.75 * (0.35 + 0.65 * e), 0, 1);
    if (fast && e > 0.8) { st.r = st.g = st.b = 255; st.w = 255; }          // accent flash on peaks
    if (caps.moves) { const sec = Math.floor(t / (beat * 8)), pats = ["Circle", "Sweep", "Figure 8", "Fan Out"];
      st.motion = opts.energy > 0.2 ? { type: pats[sec % pats.length], size: 0.3 + opts.energy * 0.5, speed: 0.3 + opts.energy * 1.2 } : null;
      const pp = LIB.positionPresets[sec % LIB.positionPresets.length]; st.pan = pp.pan; st.tilt = pp.tilt; }
    if (caps.laser) { const sec = Math.floor(t / (beat * 4)), lp = LIB.laserPatterns[sec % LIB.laserPatterns.length];
      st.laser.pattern = lp.pattern; st.laser.color = (beatIdx * 40) % 255; st.laser.zoom = 0.3 + 0.5 * e; st.laser.rot = fast ? 0.6 : 0.2; }
    keys.push({ t: +t.toFixed(3), state: st });
  }
  return keys;
}
function aiTargets(scope) {
  if (scope === "selected" && selTrack()) return [selTrack()];
  if (SHOW.groups.length) { const g = SHOW.groups.find((x) => x.name === "All") || SHOW.groups[0]; addTrack("group", g.name); return [selTrack()]; }
  return SHOW.props.map((p) => { addTrack("prop", p.name); return selTrack(); });
}
async function aiGenerate(opts) {
  const engine = opts.engine === "claude" ? "claude" : "offline";
  const fixtures = SHOW.props.map((p) => ({ name: p.name, caps: p.caps || {}, channels: p.channels || [] }));
  // music-sync: pass the loaded audio's energy envelope to the (tested) server engine
  let energy = null, hop_dt = null;
  if (UI.audio && UI.audio.wave) { energy = Array.from(UI.audio.wave); hop_dt = UI.audio.buf.duration / energy.length; }
  try {
    const j = await (await fetch("/api/ai", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine, prompt: opts.prompt, bpm: SEQ.bpm, dur: SEQ.dur, fixtures, key: opts.key || "", energy, hop_dt }) })).json();
    if (j.ok && j.tracks) { applyAITracks(j.tracks); commit();
      toast(`${engine === "claude" ? "Claude" : "Offline engine"} generated ${j.tracks.length} track(s)` + (j.beats ? ` · ${j.beats} beats` : (energy ? " · music-synced" : "")), 4500); return; }
    toast((j.error || "Generation failed") + " — using built-in fallback", 4000);
  } catch (e) { toast("AI call failed — using built-in fallback"); }
  // last-resort client fallback (no server)
  const tracks = aiTargets(opts.scope); let total = 0;
  for (const tr of tracks) { const caps = unionCaps(resolveTarget(tr.target)); const keys = genKeys(caps, opts);
    tr.layers[0].keys = keys; total += keys.length; }
  if (tracks[0]) { UI.selTrack = tracks[0].id; UI.selLayer = tracks[0].layers[0].id; }
  renderTrackInsp(); drawTimeline(); commit();
  toast(`Generated ${total} keyframes across ${tracks.length} track(s) (built-in)`);
}
function applyAITracks(aiTr) {
  aiTr.forEach((a) => { let tr = SEQ.tracks.find((t) => t.target.type === a.target.type && t.target.ref === a.target.ref);
    if (!tr || !tr.layers.length) { addTrack(a.target.type, a.target.ref); tr = selTrack(); } tr.layers[0].keys = a.keys || []; });
  if (SEQ.tracks[0]) { UI.selTrack = SEQ.tracks[0].id; UI.selLayer = SEQ.tracks[0].layers[0].id; } renderTrackInsp(); drawTimeline();
}
function aiPanel() {
  let m = byId("_ai"); if (m) { m.remove(); return; }
  m = document.createElement("div"); m.id = "_ai";
  m.style.cssText = "position:fixed;right:18px;top:120px;z-index:70;width:320px;background:var(--panel);border:1px solid var(--accent);border-radius:12px;padding:16px;box-shadow:0 20px 50px rgba(0,0,0,.55)";
  m.innerHTML = `<div style="font-family:var(--disp);font-weight:700;margin-bottom:8px">✨ Auto-Sequence</div>
    <textarea id="aiP" placeholder="e.g. high-energy EDM, cyan &amp; magenta, fast strobing heads, laser tunnels on the beat" style="width:100%;min-height:62px;background:var(--panel2);border:1px solid var(--line);border-radius:8px;color:var(--ink);padding:8px;font:13px var(--body)"></textarea>
    <div class="field">Energy <input type="range" id="aiE" min="0" max="100" value="70"></div>
    <div class="field">Apply to <select id="aiScope"><option value="all">All (group)</option><option value="selected">Selected track</option></select></div>
    <div class="field">Engine <select id="aiEng"><option value="offline">Offline (instant)</option><option value="claude">Claude API</option></select></div>
    <div id="aiKeyRow" class="field" style="display:none">API key <input type="password" id="aiKey" placeholder="sk-ant-… (or set env)" style="width:150px"></div>
    <div style="display:flex;gap:8px;margin-top:10px"><button id="aiGo" class="pri" style="flex:1">Generate</button><button id="aiClose" style="flex:1">Close</button></div>
    <div style="font-size:11px;color:var(--soft);margin-top:8px">Tip: load a song (♪) first and the offline engine syncs intensity to the music.</div>`;
  document.body.appendChild(m);
  byId("aiEng").onchange = (e) => byId("aiKeyRow").style.display = e.target.value === "claude" ? "" : "none";
  byId("aiClose").onclick = () => m.remove();
  byId("aiGo").onclick = () => { aiGenerate({ prompt: byId("aiP").value, energy: +byId("aiE").value / 100,
    scope: byId("aiScope").value, engine: byId("aiEng").value, key: (byId("aiKey") || {}).value || "" }); m.remove(); };
}

/* ---------------- fixture library / imports ---------------- */
function buildPalette() {
  const pal = byId("palette"); pal.innerHTML = "";
  LIB.fixtures.forEach((p) => { const b = document.createElement("button"); b.className = "addbtn";
    b.innerHTML = `${esc(p.name.split(" · ")[0])}<small>${esc(p.cat)} · ${p.channels.length}ch${p.source ? " · " + esc(p.source) : ""}</small>`;
    b.onclick = () => addProp(p.key); pal.appendChild(b); });
}
async function refreshProfiles() { LIB = await (await fetch("/api/profiles")).json(); buildPalette(); }

/* ---------------- tabs + init ---------------- */
function setTab(tab) { UI.tab = tab; byId("panePatch").hidden = tab !== "patch"; byId("paneSeq").hidden = tab !== "seq";
  byId("tabbtnPatch").classList.toggle("active", tab === "patch"); byId("tabbtnSeq").classList.toggle("active", tab === "seq");
  if (tab === "seq") { refreshTrackSidebar(); renderTrackInsp(); } }
async function init() {
  LIB = await (await fetch("/api/profiles")).json();
  buildPalette();
  byId("importFile").onchange = (e) => { const f = e.target.files[0]; if (!f) return; const kind = f.name.toLowerCase().endsWith(".qxf") ? "qxf" : "xmodel";
    f.text().then(async (content) => { const j = await (await fetch("/api/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, content }) })).json();
      if (j.ok) { await refreshProfiles(); toast("Imported: " + j.profile.name); } else toast("Import failed: " + (j.error || "")); }); e.target.value = ""; };
  byId("importBulk").onclick = async () => { const dir = prompt("Full path to a folder of xLights .xmodel fixtures:", ""); if (!dir) return;
    toast("Importing…"); const j = await (await fetch("/api/import/xlights-bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir }) })).json();
    if (j.ok) { await refreshProfiles(); toast("Imported " + j.imported + " fixtures into the library"); } else toast("Import failed: " + (j.error || "")); };
  byId("tabbtnPatch").onclick = () => setTab("patch"); byId("tabbtnSeq").onclick = () => setTab("seq");
  initPreview();
  byId("addCtrl").onclick = addController; byId("newGroup").onclick = newGroup;
  byId("live").onclick = () => setLive(!UI.live); byId("blackout").onclick = () => setLive(false);
  byId("showplay").onclick = playShow;
  byId("exportfseq").onclick = exportFseq;
  byId("exportxl").onclick = exportXlights;
  byId("importLayout").onchange = (e) => { const f = e.target.files[0]; if (f) importXlightsLayout(f); e.target.value = ""; };
  byId("importFseq").onchange = (e) => { const f = e.target.files[0]; if (f) importXlightsSequence(f); e.target.value = ""; };
  byId("saveShow").onclick = saveShow; byId("loadShow").onchange = async (e) => { if (!e.target.value) return; const j = await (await fetch("/api/show?name=" + encodeURIComponent(e.target.value))).json(); e.target.value = "";
    if (j.data) { loadShowData(j.data); SAVED.show = JSON.stringify(showData()); pushLaserToFrame(); commit(); } else toast("Could not load: " + (j.error || ""), 6000); };
  byId("autoGen").onclick = async () => { await autoGeneratePresets(); renderLooks(); renderGroupFx();
    toast("Generated " + SHOW.presets.length + " presets + " + AUTO.effects.length + " group effects", 5000); };
  byId("newShow").onclick = () => { if (!confirm("Start a new, empty show?")) return; SHOW = { name: "untitled", controllers: [], props: [], groups: [], presets: [] };
    AUTO.effects = []; AUTO.groupMembers = {}; addController(); UI.selProp = null; renderShow(); pushLaserToFrame(); };
  byId("saveSeq").onclick = saveSeq; byId("newSeq").onclick = () => { SEQ = { name: byId("seqName").value || "seq1", bpm: SEQ.bpm, dur: SEQ.dur, fps: 30, tracks: [], laser: null }; UI.selTrack = UI.selLayer = null; renderSeq(); };
  byId("loadSeq").onchange = async (e) => { if (!e.target.value) return; const j = await (await fetch("/api/sequence?name=" + encodeURIComponent(e.target.value))).json(); e.target.value = "";
    if (j.data) { loadSeqData(j.data); SAVED.seq = JSON.stringify(seqData()); commit(); } else toast("Could not load: " + (j.error || ""), 6000); };
  byId("play").onclick = togglePlay; byId("key").onclick = keyLayer; byId("delkey").onclick = delKey; byId("aiBtn").onclick = aiPanel; byId("mtcBtn").onclick = toggleMTC; byId("ltcBtn").onclick = toggleLTC;
  byId("bpm").onchange = (e) => { SEQ.bpm = clamp(+e.target.value || 120, 20, 300); e.target.value = SEQ.bpm; pushTiming(); }; byId("dur").onchange = (e) => { setDur(+e.target.value || 30); e.target.value = SEQ.dur; };
  byId("undo").onclick = undo; byId("redo").onclick = redo;
  byId("laserToggle").onclick = () => { const p = byId("laserPanel"); p.hidden = !p.hidden;
    byId("laserToggle").classList.toggle("pri", !p.hidden); byId("paneSeq").classList.toggle("laseropen", !p.hidden);
    drawTimeline();                              // re-fit the DMX timeline to its new height
    if (!p.hidden) { pushLaserToFrame(); setTimeout(() => p.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60); } };
  byId("audiofile").onchange = (e) => { const f = e.target.files[0]; if (f) loadAudio(f); };
  addEventListener("keydown", (e) => { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") { e.preventDefault(); return redo(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); return UI.tab === "seq" ? saveSeq() : saveShow(); }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); } if (e.key === "k") keyLayer(); if (e.key === "p" && UI.tab === "seq") togglePreview(); });
  // sACN receivers drop a source that goes quiet for 2.5 s, so keep a still look alive
  setInterval(() => { if (UI.live && performance.now() - UI.lastSend > 500) sendLive(UI.t); }, 500);
  // seed a working demo show
  addController(); addProp("par_rgbw"); addProp("wash_head"); addProp("laser_dmx");
  SHOW.props[0].x = .3; SHOW.props[1].x = .5; SHOW.props[2].x = .7;
  SHOW.groups.push({ id: uid("g"), name: "All", propIds: SHOW.props.map((p) => p.id) });
  selectProp(SHOW.props[0].id); renderControllers(); renderGroups(); refreshTrackSidebar();
  listShows(); listSeqs(); updateClock(); requestAnimationFrame(loop);
  SAVED.show = JSON.stringify(showData()); SAVED.seq = JSON.stringify(seqData()); HIST.last = snapshot();
  // browsers freeze animation frames in background tabs; a worker timer keeps playback and live output running
  const ticker = new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 33)"], { type: "text/javascript" })));
  ticker.onmessage = () => { if (document.hidden) advance(performance.now()); };
}
init();
