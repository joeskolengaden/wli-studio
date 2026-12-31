"use strict";
/* The Bluetooth Laser page. The protocol and transport are in lightelf.js. */
(function () {
  const $ = (id) => document.getElementById(id);
  const L = window.LightElf, E = window.LaserEngine, FT = window.LaserFont, FX = window.LaserFX, T = window.LightElfTrace, NY = window.LightElfNewYear;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const options = (list, cur) => list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(label)}</option>`).join("");
  const MODE_NAMES = ["DMX", "Random", "Line", "Animation", "Text", "Christmas", "Outdoor", "Program", "Draw"];
  // on the older firmware a drawing keeps its own colours whatever these two say
  const DRAW_SHOWN = L.DRAW_FX.filter((f) => f.key !== "color" && f.key !== "flow");
  const MISSING_GROUP = 4;                      // its "Christmas" scene pictures showed only a plain line
  const PIC_MODES = [1, 2, 3, 5, 6];
  const COLOUR_CHOICES = [[9, "As made (full colour)"], [1, "Red"], [2, "Green"], [3, "Blue"], [4, "Yellow"], [5, "Cyan"], [6, "Purple"], [7, "White"], [8, "Jumping colours"]];

  let toastTimer = 0;
  function toast(msg, ms) { const t = $("toast"); t.textContent = msg; t.style.display = "block"; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = "none"), ms || 3500); }

  // ---------- kept between visits ----------
  const KEY = "wli_lightelf";
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })();
  const S = {
    shapes: saved.shapes || [], fx: saved.fx || {}, pointTime: saved.pointTime != null ? saved.pointTime : 50,
    lines: saved.lines || [{ text: "MERRY CHRISTMAS", seconds: 5 }], tx: saved.tx || { color: 9, speed: 50, size: 50, dist: 50 },
    scenes: saved.scenes || [{ group: 0, picture: 0, fx: {}, seconds: 5 }], speed: saved.speed || "30", music: saved.music || null,
  };
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

  // ---------- projector state ----------
  const link = new L.Link(navigator.bluetooth, { delay: +S.speed });
  let body = L.DEFAULT_MODE, firstBody = null, settings = L.DEFAULT_SETTINGS, stored = null;
  let projectorMode = null, laserOn = true, firstOn = true;
  let borrowed = null;                          // the saved program that showing a built-in picture live has replaced

  // "Laser off" moves the epoch on: anything started before it may not send any more,
  // so a half-finished job can never switch the laser back on.
  let epoch = 0;
  const send = (message, opts, mine) => (mine != null && mine !== epoch ? Promise.resolve(false) : link.send(message, opts));
  const failed = (e) => toast(e.message, 6000);
  async function ensureOn(mine) { if (laserOn || mine !== epoch) return; laserOn = true; renderPower(); await send(L.powerMessage(true), null, mine); }
  async function ensureMode(mode, mine) {
    if (projectorMode === mode || mine !== epoch) return;
    body = L.patchMode(body, { mode }); projectorMode = mode;
    await send(L.modeMessage(body), { key: "mode" }, mine);
  }
  async function giveBack() {                    // puts that program into the projector again
    if (!borrowed || !link.connected) return;
    const program = borrowed; borrowed = null;
    try { await send(L.scenesMessage(program), { key: "program-back" }); } catch (e) { borrowed = program; throw e; }
  }
  function need() { if (link.connected) return true; toast("Press Connect first."); return false; }

  function renderPower() {
    $("status").textContent = !link.connected ? "Not connected" : `${link.device.name || "Projector"} · ${laserOn ? "on" : "laser off"}`;
    $("status").className = link.connected ? "good" : "";
  }
  link.onchange = () => {
    $("connect").textContent = link.connected ? "Disconnect" : "Connect"; $("connect").classList.toggle("pri", !link.connected);
    ["on", "off", "restore"].forEach((id) => ($(id).disabled = !link.connected));
    if (!link.connected) { projectorMode = null; stopShow(); stopTimeline(); $("devInfo").textContent = "Not connected."; }
    renderPower();
  };
  link.onprogress = (f) => ($("progress").style.width = f * 100 + "%");

  async function connect() {
    if (link.connected) { await giveBack().catch(() => {}); return link.disconnect(); }
    $("connect").disabled = true; $("status").textContent = "Connecting…";
    try {
      const info = await link.connect();
      body = info.mode || L.DEFAULT_MODE; firstBody = info.mode; settings = info.settings || L.DEFAULT_SETTINGS;
      stored = info.scenes ? L.parseScenes(info.scenes) : null;
      projectorMode = L.modeState(body).mode; laserOn = firstOn = info.deviceOn;
      $("restore").disabled = !firstBody;
      $("devInfo").textContent = `Model ${info.deviceType}, version ${info.version}. When you connected it was in ${MODE_NAMES[projectorMode] || projectorMode} mode.`;
      renderPictures(); renderSettings(); renderPower();
      toast("Connected. Nothing on the projector changes until you send something.");
    } catch (e) {
      if (e.name !== "NotFoundError") failed(e); else toast("No projector picked.");
      renderPower();
    } finally { $("connect").disabled = false; }
  }

  // ---------- built-in pictures ----------
  let picMode = 2, picTimer = 0;
  const picState = () => L.modeState(body);
  function renderPictures() {
    const st = picState();
    if (PIC_MODES.includes(st.mode)) picMode = st.mode;
    $("picModes").innerHTML = PIC_MODES.map((m) => `<button data-mode="${m}" class="${m === picMode ? "on" : ""}">${MODE_NAMES[m]}</button>`).join("");
    $("picColor").innerHTML = options(COLOUR_CHOICES, st.color);
    document.querySelector(`input[name=play][value=${st.sound ? "sound" : "auto"}]`).checked = true;
    [["picSpeed", st.speed], ["picSens", st.sensitivity]].forEach(([id, v]) => { $(id).value = v; $(id + "v").textContent = v; });
    const g = st.groups[picMode];
    $("picPick").hidden = !g;
    if (!g) return;
    $("picOnly").checked = g.selectedOnly;
    $("picGrid").innerHTML = g.selected.map((on, i) => `<button data-n="${i}" class="${on ? "on" : ""}" aria-pressed="${on}">${i + 1}</button>`).join("");
  }
  function changePictures(change, now) {
    body = L.patchMode(body, { mode: picMode, ...change });
    renderPictures();
    if (!link.connected) return;
    clearTimeout(picTimer);
    const mine = epoch;
    picTimer = setTimeout(async () => {
      try {
        if (now) await ensureOn(mine); else if (!laserOn) return toast("The laser is off. Press Send or Laser on.");
        projectorMode = picMode;
        await send(L.modeMessage(body), { key: "mode" }, mine);
      } catch (e) { failed(e); }
    }, 150);
  }
  function changeGroup(edit) {
    const g = picState().groups[picMode], next = { selectedOnly: g.selectedOnly, selected: g.selected.slice(), show: 0 };
    edit(next);
    changePictures({ groups: { [picMode]: next } });
  }

  // ---------- drawing ----------
  const TOOLS = [["pen", "Pen"], ["line", "Line"], ["box", "Box"], ["oval", "Oval"], ["tri", "Triangle"], ["star", "Star"], ["heart", "Heart"]];
  let tool = "pen", colour = 7, live = null;
  const drawCv = $("drawCv"), dc = drawCv.getContext("2d");
  const at = (ev) => { const r = drawCv.getBoundingClientRect(); return [clamp(Math.round((ev.clientX - r.left) / r.width * 800 - 400), -400, 400), clamp(Math.round(400 - (ev.clientY - r.top) / r.height * 800), -400, 400)]; };
  function shapePoints(kind, a, b) {
    const [x0, y0] = a, [x1, y1] = b, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
    const ring = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n * Math.PI * 2, i));
    if (kind === "line") return [a, b];
    if (kind === "box") return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
    if (kind === "tri") return [[cx - rx, cy - ry], [cx, cy + ry], [cx + rx, cy - ry], [cx - rx, cy - ry]];
    if (kind === "oval") return ring(32, (t) => [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
    if (kind === "star") return ring(10, (t, i) => { const k = i % 2 ? 0.42 : 1; return [cx + rx * k * Math.sin(t), cy + ry * k * Math.cos(t)]; });
    return ring(36, (t) => [cx + rx * Math.sin(t) ** 3, cy + ry * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16]);
  }
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  function shapesToStrokes(shapes) {
    const pts = [];
    for (const s of shapes) {
      const [r, g, b] = hexRgb(L.COLOUR_CSS[s.colour]);
      s.pts.forEach(([x, y]) => pts.push({ x: x / 400, y: y / 400, r, g, b }));
      pts.push({ blank: true });
    }
    return L.strokesFromPoints(pts);
  }
  function paintStrokes(ctx, strokes) {
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, 800, 800);
    ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const s of strokes) for (let i = 1; i < s.length; i++) {
      ctx.strokeStyle = L.COLOUR_CSS[s[i][2]]; ctx.beginPath(); ctx.moveTo(s[i - 1][0] + 400, 400 - s[i - 1][1]); ctx.lineTo(s[i][0] + 400, 400 - s[i][1]); ctx.stroke();
      if (s[i][0] === s[i - 1][0] && s[i][1] === s[i - 1][1]) { ctx.fillStyle = L.COLOUR_CSS[s[i][2]]; ctx.beginPath(); ctx.arc(s[i][0] + 400, 400 - s[i][1], 5, 0, Math.PI * 2); ctx.fill(); }
    }
  }
  function renderDrawing() {
    const res = shapesToStrokes(live ? S.shapes.concat([live]) : S.shapes);
    paintStrokes(dc, res.strokes);
    $("drawCount").textContent = `${res.count} / ${L.LIMITS.drawPoints} points` + (res.dropped ? ` · ${res.dropped} strokes left out` : res.simplified ? " · simplified to fit" : "");
  }
  function drawingChanged() { keep(); renderDrawing(); if ($("drawAuto").checked && link.connected && laserOn) sendDrawing(false); }
  async function sendStrokes(strokes, fx, pointTime) {
    const mine = epoch;
    await ensureOn(mine); await ensureMode(L.MODES.DRAW, mine);
    return send(L.drawingMessage(strokes, { fx, pointTime }), { key: "draw" }, mine);
  }
  async function sendDrawing(say) {
    if (!need()) return;
    const res = shapesToStrokes(S.shapes);
    if (!res.count) return toast("Draw something first.");
    try { if ((await sendStrokes(res.strokes, S.fx, S.pointTime)) && say) toast("Drawing sent."); } catch (e) { failed(e); }
  }
  function stampWords() {
    const words = $("drawWords").value.trim(); if (!words) return;
    const paths = FT.textToPaths(words, { size: 1 }); if (!paths.length) return;
    const xs = paths.flatMap((p) => p.pts.map((q) => q[0])), ys = paths.flatMap((p) => p.pts.map((q) => q[1]));
    const k = Math.min(720 / Math.max(0.01, Math.max(...xs) - Math.min(...xs)), 160 / Math.max(0.01, Math.max(...ys) - Math.min(...ys)));
    paths.forEach((p) => S.shapes.push({ colour, group: words + Date.now(), pts: p.pts.map(([x, y]) => [Math.round(x * k), Math.round(y * k)]) }));
    $("drawWords").value = ""; drawingChanged();
  }
  let turned = null;                            // what a flip or mirror replaced, so Undo can put it back
  function transform(make, replaces) {
    if (!S.shapes.length && !replaces) return toast("Draw something first.");
    const before = S.shapes; S.shapes = make(before);
    // trying another trace setting must not lose what Undo should bring back
    const again = replaces && turned && turned.replaces && JSON.stringify(before) === turned.after;
    turned = { before: again ? turned.before : before, after: JSON.stringify(S.shapes), replaces: !!replaces }; drawingChanged();
  }
  function undo() {
    if (turned && JSON.stringify(S.shapes) === turned.after) { S.shapes = turned.before; turned = null; return drawingChanged(); }
    const last = S.shapes.pop(); if (last && last.group) while (S.shapes.length && S.shapes[S.shapes.length - 1].group === last.group) S.shapes.pop(); drawingChanged(); }

  // ---------- picture or logo -> drawing ----------
  let traced = null;                            // the picture last opened, so the options can re-trace it
  function openFile(file) {
    if (!file) return;
    if (file.size > 10e6) return toast("That file is too large (10 MB at most).");
    const name = file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 40);
    if (/\.json$/i.test(file.name)) return file.text().then((t) => useDrawing(T.readDrawing(t))).catch(failed);
    // an <img> never runs anything inside an SVG, and loads nothing from elsewhere
    const url = URL.createObjectURL(/\.svg$/i.test(file.name) ? new Blob([file], { type: "image/svg+xml" }) : file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); traced = { img }; $("dfName").value = name; $("traceOpts").hidden = false; retrace(true); };
    img.onerror = () => { URL.revokeObjectURL(url); toast("That picture could not be opened."); };
    img.src = url;
  }
  function retrace(say) {
    if (!traced) return;
    const img = traced.img, iw = img.naturalWidth || 320, ih = img.naturalHeight || 320, k = 320 / Math.max(iw, ih);
    const w = Math.max(16, Math.round(iw * k)), h = Math.max(16, Math.round(ih * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
    let res;
    try {
      res = T.traceImage(g.getImageData(0, 0, w, h).data, w, h, { mode: $("trMode").value, colour: +$("trColour").value, threshold: +$("trThresh").value, points: +$("trPoints").value });
    } catch (e) { return toast("That picture could not be read."); }
    if (!res.shapes.length) return toast("Nothing was found in that picture. Try moving “Ignore faint parts” down.", 6000);
    transform(() => res.shapes, true);
    if (say) toast(`Traced: ${res.shapes.length} lines, ${res.points} points.` + (res.dropped ? ` ${res.dropped} small pieces were left out.` : "") + " Undo brings back what was there.", 5000);
  }

  const currentDrawing = () => ({ name: $("dfName").value.trim() || "Drawing", shapes: S.shapes, fx: S.fx, pointTime: S.pointTime });
  function useDrawing(d) {
    traced = null; $("traceOpts").hidden = true;
    for (const k in S.fx) delete S.fx[k];
    Object.assign(S.fx, d.fx); S.pointTime = d.pointTime; $("dfName").value = d.name;
    $("pointTime").value = S.pointTime; $("pointTimev").textContent = S.pointTime;
    renderFx($("drawFx"), DRAW_SHOWN, S.fx, drawFxChanged);
    transform(() => d.shapes, true);
  }
  async function api(path, payload) {
    const r = await fetch(path, payload ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : undefined);
    const j = await r.json(); if (!r.ok) throw new Error(j.error || "The server said " + r.status);
    return j;
  }
  async function listDrawings(pick) {
    try {
      const names = (await api("/api/drawings")).drawings || [];
      for (const id of ["dfSel", "tlSaved"]) $(id).innerHTML = '<option value="">Saved drawings…</option>' + options(names.map((n) => [n, n]), pick || $(id).value);
    } catch (e) { toast("Could not list the saved drawings."); }
  }
  const readSaved = async (name) => T.readDrawing(JSON.stringify((await api("/api/drawing?name=" + encodeURIComponent(name))).data));
  async function saveDrawing() {
    if (!S.shapes.length) return toast("Draw something first.");
    const d = currentDrawing();
    try {
      const names = (await api("/api/drawings")).drawings || [];
      if (names.includes(d.name) && !confirm(`Replace the saved drawing “${d.name}”?`)) return;
      await api("/api/drawing", { name: d.name, data: JSON.parse(T.writeDrawing(d)) });
      await listDrawings(d.name); toast(`Saved as “${d.name}”.`);
    } catch (e) { failed(e); }
  }
  async function openDrawing() {
    const name = $("dfSel").value; if (!name) return toast("Choose a saved drawing first.");
    try { useDrawing(await readSaved(name)); } catch (e) { failed(e); }
  }
  async function deleteDrawing() {
    const name = $("dfSel").value; if (!name) return toast("Choose a saved drawing first.");
    if (!confirm(`Delete the saved drawing “${name}”? This cannot be undone.`)) return;
    try { await api("/api/drawing/delete", { name }); await listDrawings(); toast("Deleted."); } catch (e) { failed(e); }
  }
  function downloadDrawing() {
    if (!S.shapes.length) return toast("Draw something first.");
    const d = currentDrawing(), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([T.writeDrawing(d)], { type: "application/json" }));
    a.download = d.name.replace(/[^\w .-]+/g, "_") + ".json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- the projector's effects (drawing and scenes) ----------
  function renderFx(host, defs, values, changed) {
    host.innerHTML = defs.map((d) => {
      const v = values[d.key] | 0, r = d.ranges.find((x) => v >= x.from && v < x.from + x.count) || d.ranges[0];
      return `<div class="fx"><span>${esc(d.name)}</span><select data-fx="${d.key}" aria-label="${esc(d.name)}">${options(d.ranges.map((x) => [x.from, x.label]), r.from)}</select>
        <input type="range" data-amt="${d.key}" min="0" max="${r.count - 1}" value="${v - r.from}" aria-label="${esc(d.name)} amount"><span>${v - r.from}</span></div>`;
    }).join("");
    host.querySelectorAll("select[data-fx]").forEach((sel) => (sel.onchange = () => {
      const d = defs.find((x) => x.key === sel.dataset.fx), r = d.ranges.find((x) => x.from === +sel.value);
      values[d.key] = r.from + Math.floor((r.count - 1) / 2); if (r.from === 0 && /^(None|Off|As drawn)$/.test(r.label)) values[d.key] = 0;
      renderFx(host, defs, values, changed); changed();
    }));
    host.querySelectorAll("input[data-amt]").forEach((inp) => (inp.oninput = () => {
      const key = inp.dataset.amt; values[key] = +host.querySelector(`select[data-fx="${key}"]`).value + +inp.value; inp.nextElementSibling.textContent = inp.value; changed();
    }));
  }
  const drawFxChanged = () => { keep(); };

  // ---------- text ----------
  function renderText() {
    $("textRows").innerHTML = [0, 1, 2, 3].map((i) => { const l = S.lines[i] || { text: "", seconds: 5 };
      return `<div class="row"><input type="text" data-line="${i}" value="${esc(l.text)}" placeholder="Line ${i + 1}" maxlength="100" style="flex:1" aria-label="Line ${i + 1}">
        <label><input type="number" data-sec="${i}" value="${l.seconds}" min="1" max="25.5" step="0.5"> s</label></div>`; }).join("");
    $("textRows").querySelectorAll("input").forEach((inp) => (inp.oninput = () => {
      S.lines = [0, 1, 2, 3].map((i) => ({ text: $("textRows").querySelector(`[data-line="${i}"]`).value, seconds: clamp(parseFloat($("textRows").querySelector(`[data-sec="${i}"]`).value) || 5, 1, 25.5) }));
      keep(); previewText();
    }));
    $("txColor").innerHTML = options(COLOUR_CHOICES, S.tx.color);
    [["txSpeed", "speed"], ["txSize", "size"], ["txDist", "dist"]].forEach(([id, k]) => { $(id).value = S.tx[k]; $(id + "v").textContent = S.tx[k]; });
    previewText();
  }
  const textLines = () => S.lines.filter((l) => l.text.trim());
  function previewText() {
    const c = $("textCv").getContext("2d"); c.fillStyle = "#000"; c.fillRect(0, 0, 800, 800);
    c.lineWidth = 4; c.lineCap = "round";
    textLines().forEach((l, row) => {
      const paths = FT.textToPaths(l.text, { size: 1 }); if (!paths.length) return;
      const xs = paths.flatMap((p) => p.pts.map((q) => q[0]));
      const k = Math.min(760 / Math.max(0.01, Math.max(...xs) - Math.min(...xs)), 110);
      c.strokeStyle = L.COLOUR_CSS[S.tx.color <= 7 ? S.tx.color : 1 + (row % 7)];
      for (const p of paths) { c.beginPath(); p.pts.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](400 + x * k, 160 + row * 160 - y * k)); c.stroke(); }
    });
  }
  async function sendText(lineColours) {
    if (!need()) return;
    let message; try { message = L.textMessage(textLines(), FT.G); } catch (e) { return failed(e); }
    const mine = epoch;
    try {
      await ensureOn(mine);
      body = L.patchMode(body, { mode: L.MODES.TEXT, color: S.tx.color, speed: S.tx.speed, textSize: S.tx.size, textDist: S.tx.dist,
        // without a colour in each line's slot the projector draws the text in none
        groupColors: textLines().slice(0, 4).map((_, i) => (lineColours ? lineColours[i] : S.tx.color)), pointTime: 50 });
      projectorMode = L.MODES.TEXT;
      await send(L.modeMessage(body), { key: "mode" }, mine);
      if (await send(message, { key: "text" }, mine)) toast("Text sent.");
    } catch (e) { failed(e); }
  }
  function sendStill() {
    if (!need()) return;
    const line = textLines()[0]; if (!line) return toast("Type some text first.");
    const paths = FT.textToPaths(line.text, { size: 1 });
    const xs = paths.flatMap((p) => p.pts.map((q) => q[0])), ys = paths.flatMap((p) => p.pts.map((q) => q[1]));
    const k = Math.min(760 / Math.max(0.01, Math.max(...xs) - Math.min(...xs)), 300 / Math.max(0.01, Math.max(...ys) - Math.min(...ys)));
    const res = shapesToStrokes(paths.map((p) => ({ colour: S.tx.color <= 7 ? S.tx.color : 7, pts: p.pts.map(([x, y]) => [x * k, y * k]) })));
    sendStrokes(res.strokes, {}, 50).then((sent) => sent && toast("Words sent.")).catch(failed);
  }

  // ---------- timeline ----------
  // S.scenes holds the blocks: a built-in picture {group, picture, fx, seconds} (what the
  // projector's program can store), or a drawing of yours {kind: "drawing", name, shapes, fx, pointTime, seconds}.
  let scene = 0, running = null, runningAt = -1;
  const isDrawing = (b) => b.kind === "drawing";
  const MAX_BLOCKS = 100;
  const blockName = (b) => (isDrawing(b) ? b.name : `${L.SCENE_GROUPS[b.group][0]}, picture ${b.picture + 1}`);
  function renderTimeline() {
    scene = clamp(scene, 0, Math.max(0, S.scenes.length - 1));
    const total = S.scenes.reduce((a, b) => a + b.seconds, 0), own = S.scenes.filter(isDrawing).length;
    const bar = $("tlBar"), px = Math.max(8, Math.min(30, 900 / Math.max(1, total)));
    bar.innerHTML = S.scenes.map((b, i) => `<button data-i="${i}" class="${i === scene ? "sel" : ""} ${i === runningAt ? "playing" : ""}" style="width:${Math.round(b.seconds * px)}px" title="${esc(blockName(b))}, ${b.seconds} s">
      ${isDrawing(b) ? '<canvas width="800" height="800"></canvas>' : `<b>${esc(L.SCENE_GROUPS[b.group][0])} ${b.picture + 1}</b>`}<span>${b.seconds} s</span></button>`).join("");
    S.scenes.forEach((b, i) => { if (isDrawing(b)) paintStrokes(bar.children[i].querySelector("canvas").getContext("2d"), shapesToStrokes(b.shapes).strokes); });
    $("sceneList").innerHTML = S.scenes.map((b, i) => `<div class="item ${i === scene ? "sel" : ""} ${i === runningAt ? "playing" : ""}" data-i="${i}" tabindex="0"><b>${i + 1}. ${esc(blockName(b))}</b><small>${b.seconds} s</small></div>`).join("")
      || '<p class="hint">No blocks yet. Add a built-in picture or one of your drawings.</p>';
    $("tlInfo").textContent = !S.scenes.length ? "" : `${S.scenes.length} block${S.scenes.length > 1 ? "s" : ""}, ${Math.round(total * 10) / 10} s for one round · `
      + (own ? "has your drawings: plays from this computer" : S.scenes.length > L.LIMITS.scenes ? `the projector holds ${L.LIMITS.scenes} blocks at most` : "can be saved into the projector");
    $("tlInfo").className = "row hint";
  }
  function renderScenes() {
    renderTimeline();
    const b = S.scenes[scene];
    if (!b) { $("sceneEdit").innerHTML = ""; return; }
    const seconds = `<div class="row"><span class="name">Seconds</span><input type="number" id="scSec" min="${isDrawing(b) ? 1 : 0.1}" max="${isDrawing(b) ? 600 : 25.5}" step="0.5" value="${b.seconds}"></div>`;
    if (isDrawing(b)) {
      $("sceneEdit").innerHTML = `${seconds}<canvas id="blockCv" width="800" height="800" style="max-width:260px" aria-label="Drawing in this block"></canvas>
        <div class="row"><button id="scEdit">Open in Draw</button></div><p class="hint">This block keeps its own copy of the drawing.</p>`;
      paintStrokes($("blockCv").getContext("2d"), shapesToStrokes(b.shapes).strokes);
      $("scEdit").onclick = () => { useDrawing(JSON.parse(JSON.stringify(b))); showTab("draw"); };
    } else {
      $("sceneEdit").innerHTML = `<div class="row"><span class="name">Picture group</span><select id="scGroup">${options(L.SCENE_GROUPS.map(([n], i) => [i, n]).filter(([i]) => i !== MISSING_GROUP || b.group === i), b.group)}</select></div>
        <div class="row"><span class="name">Picture</span><input type="number" id="scPic" min="1" max="${L.SCENE_GROUPS[b.group][1]}" value="${b.picture + 1}"> <span class="hint">of ${L.SCENE_GROUPS[b.group][1]}</span></div>
        ${seconds}<h3>Effects</h3><div id="scFx"></div>`;
      $("scGroup").onchange = () => { b.group = +$("scGroup").value; b.picture = 0; keep(); renderScenes(); };
      $("scPic").onchange = () => { b.picture = clamp((parseInt($("scPic").value, 10) || 1) - 1, 0, L.SCENE_GROUPS[b.group][1] - 1); keep(); renderScenes(); };
      renderFx($("scFx"), L.SCENE_FX, b.fx, keep);
    }
    $("scSec").onchange = () => {
      b.seconds = clamp(Math.round((parseFloat($("scSec").value) || 5) * 10) / 10, isDrawing(b) ? 1 : 0.1, isDrawing(b) ? 600 : 25.5); keep(); renderScenes(); };
  }
  function addBlock(block) {
    if (S.scenes.length >= MAX_BLOCKS) return toast("A timeline holds " + MAX_BLOCKS + " blocks.");
    const at = S.scenes.length ? scene + 1 : 0;
    S.scenes.splice(at, 0, block); scene = at; keep(); renderScenes();
  }
  const drawingBlock = (d) => ({ kind: "drawing", name: d.name, shapes: JSON.parse(JSON.stringify(d.shapes)), fx: Object.assign({}, d.fx), pointTime: d.pointTime, seconds: 8 });
  function addCurrentDrawing() {
    if (!S.shapes.length) return toast("Draw something in the Draw tab first.");
    addBlock(drawingBlock(currentDrawing())); toast("Added to the timeline.");
  }
  async function addSavedDrawing() {
    const name = $("tlSaved").value; if (!name) return toast("Choose a saved drawing first.");
    try { addBlock(drawingBlock(await readSaved(name))); } catch (e) { failed(e); }
  }
  const moveScene = (d) => { const j = scene + d; if (j < 0 || j >= S.scenes.length) return; [S.scenes[scene], S.scenes[j]] = [S.scenes[j], S.scenes[scene]]; scene = j; keep(); renderScenes(); };

  async function showBlock(b, mine) {              // puts one block on the projector
    if (isDrawing(b)) {
      const res = shapesToStrokes(b.shapes); if (!res.count) return false;
      await ensureOn(mine); await ensureMode(L.MODES.DRAW, mine);
      return send(L.drawingMessage(res.strokes, { fx: b.fx, pointTime: b.pointTime }), { key: "draw" }, mine);
    }
    await ensureOn(mine); await ensureMode(L.MODES.PROGRAM, mine);
    // the projector writes a picture shown this way over its saved program
    if (!borrowed && stored && stored.length) borrowed = stored;
    return send(L.scenePreviewMessage(b, 0), { key: "program" }, mine);
  }
  async function previewBlock() {
    if (!need()) return;
    if (!S.scenes[scene]) return toast("Add a block first.");
    stopTimeline();
    try { if (await showBlock(S.scenes[scene], epoch)) toast(borrowed ? "Sent. Your saved program comes back when you press Laser off or Disconnect." : "Sent.", 5000); } catch (e) { failed(e); }
  }
  async function saveProgram() {
    if (!need()) return;
    if (!S.scenes.length) return toast("Add a built-in picture first.");
    if (S.scenes.some(isDrawing)) return toast("This projector can only store built-in pictures. Take your drawings out, or use “Play from this computer”.", 7000);
    if (S.scenes.length > L.LIMITS.scenes) return toast(`The projector holds ${L.LIMITS.scenes} blocks at most.`);
    stopTimeline();
    const mine = epoch;
    try {
      await ensureOn(mine); await ensureMode(L.MODES.PROGRAM, mine);
      const message = L.scenesMessage(S.scenes);
      if (await send(message, { key: "program" }, mine)) { stored = L.parseScenes(message.slice(8, -8)); borrowed = null; toast("Saved in the projector. It now plays on its own, so you can disconnect.", 6000); }
    } catch (e) { failed(e); }
  }
  // ---------- music ----------
  const audio = $("tlAudio");
  function setMusic(blob, name, kind) {
    stopTimeline();
    if (audio.src) URL.revokeObjectURL(audio.src);
    if (blob) audio.src = URL.createObjectURL(blob); else audio.removeAttribute("src");
    audio.hidden = $("tlNoMusic").hidden = !blob; $("tlMusicName").textContent = blob ? name : "";
    S.music = kind || null; keep();             // only the built-in tune can be brought back after a reload
  }
  const exampleMusic = () => setMusic(new Blob([NY.wav()], { type: "audio/wav" }), "Auld Lang Syne (traditional)", "newyear");
  function newYearExample() {
    if (S.scenes.some(isDrawing) && !confirm("Replace the timeline with the New Year example?")) return;
    S.scenes = NY.blocks(FT); scene = 0; keep(); exampleMusic(); renderScenes();
    toast("New Year example loaded. Press “Play from this computer”.", 5000);
  }

  async function storeNewYearWords() {
    if (!need()) return;
    stopTimeline();
    S.lines = [0, 1, 2, 3].map((i) => ({ ...NY.LINES[i] })); S.tx = { color: 9, speed: 50, size: 50, dist: 50 }; keep(); renderText();
    showTab("text"); await sendText(NY.LINE_COLOURS);
    if (laserOn) toast("The words are in the projector and play on their own, so you can disconnect. They are on the Text tab to change.", 7000);
  }

  // how long before its moment a block has to be sent, so that it appears on time
  function lead(b) {
    if (!isDrawing(b)) return projectorMode === L.MODES.PROGRAM ? 0.15 : 0.9;
    const res = shapesToStrokes(b.shapes); if (!res.count) return 0;
    return link.seconds(L.drawingMessage(res.strokes, { fx: b.fx, pointTime: b.pointTime })) - link.gap / 1000 + (projectorMode === L.MODES.DRAW ? 0 : 0.7);
  }
  async function playTimeline() {
    if (!S.scenes.length) return toast("Add a block first.");
    if (!need()) return;
    stopShow();
    const run = (running = {}), mine = epoch, music = !!audio.src;
    const going = () => running === run && mine === epoch;
    let t0 = 0;
    const clock = () => (music && !audio.ended ? audio.currentTime : (performance.now() - t0) / 1000);
    const until = async (t) => { while (going() && clock() < t) await new Promise((r) => setTimeout(r, 30)); };
    $("scPlay").textContent = "■ Stop"; $("scPlay").classList.add("on");
    laserOn = true; renderPower();
    try {
      await send(L.powerMessage(true), null, mine);
      do {
        if (!S.scenes.length) break;
        runningAt = 0; renderTimeline(); await showBlock(S.scenes[0], mine);     // up before the music starts
        if (!going()) break;
        if (music) { audio.currentTime = 0; await audio.play(); }
        t0 = performance.now();
        let start = 0;
        for (let i = 1; going() && i < S.scenes.length; i++) {
          start += S.scenes[i - 1].seconds;
          const b = S.scenes[i];
          await until(start - lead(b));
          if (!going()) break;
          await showBlock(b, mine);              // a block too long to send in time is simply late
          runningAt = i; renderTimeline();
        }
        await until(start + (S.scenes.length ? S.scenes[S.scenes.length - 1].seconds : 0));
      } while (going() && $("tlLoop").checked);
    } catch (e) { failed(e); }
    if (running === run) stopTimeline();
  }
  function endRun() { running = null; runningAt = -1; $("scPlay").textContent = "▶ Play from this computer"; $("scPlay").classList.remove("on"); renderTimeline(); }
  function stopTimeline() {                        // stopping it switches the laser off
    if (!running) return;
    endRun(); audio.pause();
    if (link.connected) laserOff();
  }

  // ---------- saved laser shows ----------
  let show = null, playing = false, playStart = 0, lastMessage = "", lit = true;
  const showCv = $("showCv"), sc = showCv.getContext("2d");
  async function listShows() {
    try {
      const names = (await (await fetch("/api/sequences")).json()).sequences || [];
      $("showSel").innerHTML = '<option value="">Choose a show…</option>' + options(names.map((n) => [n, n]), show && show.name);
    } catch (e) { toast("Could not list saved shows."); }
  }
  async function loadShow(name) {
    stopShow(); show = null;
    if (!name) return renderShow();
    try {
      const data = (await (await fetch("/api/sequence?name=" + encodeURIComponent(name))).json()).data;
      const lz = data && data.laser;
      if (!lz || !lz.entries || !lz.entries.length) { toast("That show has no laser clips."); return renderShow(); }
      lz.entries.forEach((e) => { e.base = e.base || {}; e.keys = e.keys || []; e.color = e.color || [0, 255, 100]; if (!Array.isArray(e.fx)) e.fx = FX.fxList(e); e.mods = e.mods || []; });
      const zones = lz.zones && lz.zones.length ? lz.zones : [{ id: "z1", name: "Laser 1" }];
      show = { name, data: { ...lz, zones }, dur: lz.dur || data.dur || 20 };
      $("zoneSel").innerHTML = options(zones.map((z) => [z.id, z.name || z.id]), zones[0].id);
      $("showT").max = show.dur; $("showT").value = 0;
      renderShow();
    } catch (e) { toast("Could not open that show: " + e.message); }
  }
  function frameAt(t) {
    return L.strokesFromPoints(E.zonePoints(show.data, $("zoneSel").value, t, { points: { spacing: 0.03 } }), +$("detail").value);
  }
  function renderShow() {
    const t = +$("showT").value; $("showTv").textContent = t.toFixed(1) + " s";
    if (!show) { sc.fillStyle = "#000"; sc.fillRect(0, 0, 800, 800); $("showInfo").textContent = ""; return; }
    const res = frameAt(t); paintStrokes(sc, res.strokes);
    const secs = res.count ? link.seconds(L.drawingMessage(res.strokes)) : 0;
    $("showInfo").textContent = res.count ? `This picture: ${res.count} points, about ${secs.toFixed(1)} s to send.` : "Nothing is drawn at this moment.";
  }
  async function sendMoment(t) {                    // returns true when something went to the projector
    const mine = epoch, res = frameAt(t);
    if (!res.count) { if (!lit) return false; lit = false; await send(L.powerMessage(false), { key: "power" }, mine); return true; }
    const message = L.drawingMessage(res.strokes, { pointTime: 50 });
    if (lit && message === lastMessage && projectorMode === L.MODES.DRAW) return false;
    if (!lit) { lit = true; await send(L.powerMessage(true), null, mine); }   // a dark moment in the show ends
    await ensureOn(mine); await ensureMode(L.MODES.DRAW, mine);
    if (await send(message, { key: "draw" }, mine)) lastMessage = message;
    return true;
  }
  async function playLoop(token) {
    while (playing === token) {
      let t = (performance.now() - playStart) / 1000;
      if (t >= show.dur) { if (!$("showLoop").checked) break; playStart = performance.now(); t = 0; }
      $("showT").value = t; renderShow();
      try { if (!(await sendMoment(t))) await new Promise((r) => setTimeout(r, 150)); } catch (e) { failed(e); break; }
    }
    if (playing === token) stopShow();
  }
  function startShow() {
    if (!show) return toast("Choose a show first.");
    if (!need()) return;
    stopTimeline();
    playing = {}; playStart = performance.now() - (+$("showT").value % show.dur) * 1000; lastMessage = ""; lit = true; laserOn = true;
    $("showPlay").textContent = "■ Stop"; $("showPlay").classList.add("on");
    send(L.powerMessage(true)).catch(failed); renderPower();
    playLoop(playing);
  }
  function stopShow() {                             // stopping a show switches the laser off
    if (!playing) return;
    playing = false; $("showPlay").textContent = "▶ Play on projector"; $("showPlay").classList.remove("on");
    if (link.connected) laserOff();
  }

  // ---------- settings ----------
  let settingsTimer = 0;
  function renderSettings() {
    const st = L.settingsState(settings);
    [["stSize", st.size], ["stR", st.r], ["stG", st.g], ["stB", st.b]].forEach(([id, v]) => { $(id).value = v; $(id + "v").textContent = v > 100 ? "–" : v; });
    $("stOrient").innerHTML = options(L.ORIENTATIONS, st.orientation);
    $("stWb").checked = st.whiteBalance; ["stR", "stG", "stB"].forEach((id) => ($(id).disabled = !st.whiteBalance));
    $("stAddr").value = st.address;
  }
  function changeSettings(change) {
    settings = L.patchSettings(settings, change); renderSettings();
    if (!link.connected) return toast("Press Connect first: these are read from the projector.");
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => send(L.settingsMessage(settings), { key: "settings" }).catch(failed), 250);
  }

  // ---------- power ----------
  async function laserOff() {
    epoch++; playing = false; laserOn = false;
    if (running) { endRun(); audio.pause(); } projectorMode = null; lastMessage = ""; renderPower(); clearTimeout(picTimer);
    try { await Promise.all([send(L.powerMessage(false), { urgent: true }), send(L.powerMessage(false))]); toast("Laser off sent."); await giveBack(); } catch (e) { failed(e); }
  }

  function showTab(name) {
    $("tabs").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.tab === name));
    document.querySelectorAll("main>section").forEach((s) => (s.hidden = s.id !== "pane-" + name));
    if (name === "shows") { listShows(); renderShow(); }
    if (name === "draw" || name === "program") listDrawings();
    if (name === "program") renderScenes();
  }

  // ---------- wiring ----------
  function wire() {
    $("speed").value = S.speed; $("speed").onchange = () => { S.speed = $("speed").value; link.delay = +S.speed; keep(); };
    $("connect").onclick = connect;
    $("off").onclick = () => { stopShow(); stopTimeline(); laserOff(); };
    $("on").onclick = () => { laserOn = true; send(L.powerMessage(true)).then(() => toast("Laser on sent.")).catch(failed); renderPower(); };
    // back to the mode and on/off state found at connect
    $("restore").onclick = async () => {
      if (!firstBody) return;
      stopShow(); stopTimeline(); const mine = ++epoch;
      body = L.patchMode(firstBody, {}); const mode = L.modeState(body).mode; projectorMode = mode;
      try {
        await giveBack();
        if (firstOn) await ensureOn(mine);
        if (!(await send(L.modeMessage(body), { key: "mode" }, mine))) return;
        if (!firstOn) { laserOn = false; await send(L.powerMessage(false), null, mine); }
        renderPictures(); renderPower();
        toast("Back to " + (MODE_NAMES[mode] || "the earlier") + " mode" + (firstOn ? "." : ", laser off."));
      } catch (e) { failed(e); }
    };

    $("tabs").onclick = (ev) => { const b = ev.target.closest("button"); if (b) showTab(b.dataset.tab); };

    $("picModes").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; picMode = +b.dataset.mode; changePictures({}); };
    $("picSend").onclick = () => { if (need()) changePictures({}, true); };
    $("picColor").onchange = () => changePictures({ color: +$("picColor").value });
    document.querySelectorAll("input[name=play]").forEach((r) => (r.onchange = () => changePictures({ sound: r.value === "sound" })));
    $("picSpeed").oninput = () => ($("picSpeedv").textContent = $("picSpeed").value);
    $("picSpeed").onchange = () => changePictures({ speed: +$("picSpeed").value });
    $("picSens").oninput = () => ($("picSensv").textContent = $("picSens").value);
    $("picSens").onchange = () => changePictures({ sensitivity: +$("picSens").value });
    $("picOnly").onchange = () => changeGroup((g) => (g.selectedOnly = $("picOnly").checked));
    $("picAll").onclick = () => changeGroup((g) => g.selected.fill(true));
    $("picNone").onclick = () => changeGroup((g) => g.selected.fill(false));
    $("picInvert").onclick = () => changeGroup((g) => (g.selected = g.selected.map((v) => !v)));
    $("picGrid").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; const n = +b.dataset.n;
      changeGroup((g) => { g.selected[n] = !g.selected[n]; if (g.selected[n]) g.show = n + 1; }); };

    $("tools").innerHTML = TOOLS.map(([k, n]) => `<button data-tool="${k}" class="${k === tool ? "on" : ""}">${n}</button>`).join("");
    $("tools").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; tool = b.dataset.tool; $("tools").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); };
    $("swatches").innerHTML = [1, 2, 3, 4, 5, 6, 7].map((c) => `<button class="sw ${c === colour ? "on" : ""}" data-c="${c}" style="background:${L.COLOUR_CSS[c]}" title="${L.COLOURS[c]}" aria-label="${L.COLOURS[c]}"></button>`).join("");
    $("swatches").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; colour = +b.dataset.c; $("swatches").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); };
    let from = null;
    drawCv.onpointerdown = (ev) => { drawCv.setPointerCapture(ev.pointerId); from = at(ev); live = { colour, pts: [from] }; renderDrawing(); };
    drawCv.onpointermove = (ev) => { if (!live) return; const p = at(ev);
      if (tool === "pen") { const q = live.pts[live.pts.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= 4) live.pts.push(p); }
      else live.pts = shapePoints(tool, from, p).map(([x, y]) => [Math.round(x), Math.round(y)]);
      renderDrawing(); };
    drawCv.onpointerup = () => { if (!live) return; const s = live; live = null; if (s.pts.length > 1 || tool === "pen") { S.shapes.push(s); drawingChanged(); } else renderDrawing(); };
    drawCv.onpointercancel = () => { live = null; renderDrawing(); };
    $("drawUndo").onclick = undo;
    $("flipX").onclick = () => transform((s) => L.flipShapes(s, "x")); $("flipY").onclick = () => transform((s) => L.flipShapes(s, "y"));
    $("mirrorX").onclick = () => transform((s) => L.mirrorShapes(s, "x")); $("mirrorY").onclick = () => transform((s) => L.mirrorShapes(s, "y"));
    $("drawClear").onclick = () => { S.shapes = []; drawingChanged(); };
    $("drawSend").onclick = () => sendDrawing(true);
    $("drawStamp").onclick = stampWords;
    $("drawWords").onkeydown = (ev) => { if (ev.key === "Enter") stampWords(); };
    $("pointTime").value = S.pointTime; $("pointTimev").textContent = S.pointTime;
    $("pointTime").oninput = () => { S.pointTime = +$("pointTime").value; $("pointTimev").textContent = S.pointTime; keep(); };
    $("fxReset").onclick = () => { for (const k in S.fx) delete S.fx[k]; S.pointTime = 50; $("pointTime").value = 50; $("pointTimev").textContent = 50; keep(); renderFx($("drawFx"), DRAW_SHOWN, S.fx, drawFxChanged); };

    $("txColor").onchange = () => { S.tx.color = +$("txColor").value; keep(); previewText(); };
    [["txSpeed", "speed"], ["txSize", "size"], ["txDist", "dist"]].forEach(([id, k]) => ($(id).oninput = () => { S.tx[k] = +$(id).value; $(id + "v").textContent = S.tx[k]; keep(); }));
    $("textSend").onclick = () => sendText(); $("textStill").onclick = sendStill;

    const pickBlock = (ev) => { const x = ev.target.closest("[data-i]"); if (x) { scene = +x.dataset.i; renderScenes(); } };
    $("sceneList").onclick = pickBlock; $("tlBar").onclick = pickBlock;
    $("sceneList").onkeydown = (ev) => { if (ev.key === "Enter") ev.target.click(); };
    $("scAdd").onclick = () => addBlock({ group: 0, picture: 0, fx: {}, seconds: 5 });
    $("scAddDraw").onclick = addCurrentDrawing; $("scAddSaved").onclick = addSavedDrawing;
    $("scCopy").onclick = () => S.scenes[scene] && addBlock(JSON.parse(JSON.stringify(S.scenes[scene])));
    $("scDel").onclick = () => { S.scenes.splice(scene, 1); keep(); renderScenes(); };
    $("scUp").onclick = () => moveScene(-1); $("scDown").onclick = () => moveScene(1);
    $("scLoad").onclick = () => { if (!stored) return toast("Connect first. The projector reports its program then."); if (!stored.length) return toast("The projector has no program stored.");
      if (S.scenes.some(isDrawing) && !confirm("Replace the timeline, including your drawings in it, with the projector's program?")) return;
      S.scenes = JSON.parse(JSON.stringify(stored)).map((s) => ({ ...s, picture: Math.min(s.picture, L.SCENE_GROUPS[s.group] ? L.SCENE_GROUPS[s.group][1] - 1 : 0), group: Math.min(s.group, L.SCENE_GROUPS.length - 1) })); scene = 0; keep(); renderScenes(); };
    $("scPreview").onclick = previewBlock; $("scSend").onclick = saveProgram;
    $("scPlay").onclick = () => (running ? stopTimeline() : playTimeline());
    $("tlExample").onclick = newYearExample; $("tlWords").onclick = storeNewYearWords; $("tlNoMusic").onclick = () => setMusic(null);
    $("tlMusic").onchange = () => { const f = $("tlMusic").files[0]; $("tlMusic").value = ""; if (f) setMusic(f, f.name); };

    $("picFile").onchange = () => { openFile($("picFile").files[0]); $("picFile").value = ""; };
    $("trColour").innerHTML = options([[0, "Keep the picture's colours"]].concat([1, 2, 3, 4, 5, 6, 7].map((c) => [c, "All " + L.COLOURS[c].toLowerCase()])), 0);
    ["trMode", "trColour", "trPoints", "trThresh"].forEach((id) => ($(id).onchange = () => retrace(false)));
    ["trPoints", "trThresh"].forEach((id) => ($(id).oninput = () => ($(id + "v").textContent = $(id).value)));
    $("dfSave").onclick = saveDrawing; $("dfOpen").onclick = openDrawing; $("dfDel").onclick = deleteDrawing;
    $("dfGet").onclick = downloadDrawing; $("dfTimeline").onclick = addCurrentDrawing;

    $("showSel").onchange = () => loadShow($("showSel").value);
    $("zoneSel").onchange = () => { lastMessage = ""; renderShow(); };
    $("detail").onchange = () => { lastMessage = ""; renderShow(); };
    $("showT").oninput = () => { if (playing) playStart = performance.now() - +$("showT").value * 1000; renderShow(); };
    $("showPlay").onclick = () => (playing ? stopShow() : startShow());
    $("showSend").onclick = () => { if (!show) return toast("Choose a show first."); if (!need()) return; stopShow(); const mine = epoch; lit = true; laserOn = true; lastMessage = "";
      send(L.powerMessage(true), null, mine).then(() => mine === epoch && sendMoment(+$("showT").value)).then((sent) => sent && toast("Sent.")).catch(failed); renderPower(); };

    $("stSize").onchange = () => changeSettings({ size: +$("stSize").value });
    ["stSize", "stR", "stG", "stB"].forEach((id) => ($(id).oninput = () => ($(id + "v").textContent = $(id).value)));
    $("stR").onchange = () => changeSettings({ r: +$("stR").value });
    $("stG").onchange = () => changeSettings({ g: +$("stG").value });
    $("stB").onchange = () => changeSettings({ b: +$("stB").value });
    $("stOrient").onchange = () => changeSettings({ orientation: +$("stOrient").value });
    $("stWb").onchange = () => { const st = L.settingsState(settings), on = $("stWb").checked; changeSettings(on && st.r > 100 ? { whiteBalance: true, r: 100, g: 100, b: 100 } : { whiteBalance: on }); };
    $("stAddr").onchange = () => changeSettings({ address: parseInt($("stAddr").value, 10) || 1 });
    $("stDmx").onclick = () => { if (!need()) return; stopShow(); const mine = epoch; ensureOn(mine).then(() => { projectorMode = null; return ensureMode(L.MODES.DMX, mine); }).then(() => mine === epoch && toast("The projector is in DMX mode.")).catch(failed); };

    addEventListener("pagehide", () => link.connected && link.disconnect());
    renderPictures(); renderDrawing(); renderText(); renderScenes(); renderSettings(); listDrawings();
    if (S.music === "newyear") exampleMusic();
    renderFx($("drawFx"), DRAW_SHOWN, S.fx, drawFxChanged);
    if (!navigator.bluetooth) toast("This browser has no Bluetooth.\nOpen " + location.origin + "/lightelf.html in Google Chrome or Microsoft Edge.", 15000);
  }
  wire();
})();
