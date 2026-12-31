"use strict";
// Tests for web/lightelf.js. The expected bytes come from a real LightElf TD5322A
// (model 1, version 2): its connect reply, and a drawing it displayed correctly.
const assert = require("assert");
const L = require("../web/lightelf.js");
const E = require("../web/laserengine.js");
const FT = require("../web/laserfont.js");
const T = require("../web/lightelf-trace.js");
const NY = require("../web/lightelf-newyear.js");

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const MODE = "020008F7F7C2C2C600E6000000005B0080000000000000080080000000000040000000FFFFFFFFFFFFFFFF0000000000000008".padEnd(192, "0");
const SETTINGS = "0001002D0464556403FF000000000000";
const SCENE = "001900000000000000000000003200";
const REPLY = "E0E1E2E3B0B1B2B3FFB4B5B6B7C0C1C2C3" + MODE + "C4C5C6C700010203" + SETTINGS + "04050607D0D1D2D38100" + SCENE + "FFD4D5D6D76D737F57FF010200E4E5E6E7";

test("connect reply is decoded", () => {
  const info = L.parseReply(REPLY);
  assert.strictEqual(info.deviceType, 1); assert.strictEqual(info.version, 2); assert.strictEqual(info.older, true);
  assert.strictEqual(info.deviceOn, true); assert.strictEqual(info.mode, MODE); assert.strictEqual(info.settings, SETTINGS);
  assert.strictEqual(L.parseReply("E0E1E2E3"), null);
});

test("mode settings: read, and only the asked fields change", () => {
  const st = L.modeState(MODE);
  assert.strictEqual(st.mode, 2); assert.strictEqual(st.color, 8);
  assert.strictEqual(st.groups[2].selectedOnly, true);
  assert.deepStrictEqual(st.groups[2].selected.map((v, i) => (v ? i + 1 : 0)).filter(Boolean), [12]);
  assert.strictEqual(st.groups[5].selectedOnly, false);
  assert.strictEqual(st.groups[5].selected.every(Boolean), true);
  const same = L.patchMode(MODE, {});                     // the app sends 0 in bytes 1 and 6
  assert.strictEqual(same, MODE.slice(0, 2) + "00" + MODE.slice(4, 12) + "00" + MODE.slice(14));
  const next = L.patchMode(MODE, { mode: 3, color: 1, groups: { 3: { selectedOnly: true, selected: Array.from({ length: 64 }, (_, i) => i === 0 || i === 63), show: 64 } } });
  assert.strictEqual(next.length, 192);
  const got = L.modeState(next);
  assert.strictEqual(got.mode, 3); assert.strictEqual(got.color, 1);
  assert.strictEqual(next.slice(50, 68), "C08000000000000001");
  assert.deepStrictEqual(got.groups[3].selected.map((v, i) => (v ? i + 1 : 0)).filter(Boolean), [1, 64]);
  assert.strictEqual(next.slice(68), same.slice(68));
  assert.strictEqual(L.modeMessage(next).length, 208);
});

test("settings: read and patch", () => {
  const st = L.settingsState(SETTINGS);
  assert.deepStrictEqual(st, { address: 1, size: 45, orientation: 4, r: 100, g: 85, b: 100, whiteBalance: true });
  assert.strictEqual(L.patchSettings(SETTINGS, {}), SETTINGS);
  const next = L.patchSettings(SETTINGS, { address: 300, size: 500, orientation: 2 });
  assert.strictEqual(L.settingsState(next).address, 300); assert.strictEqual(L.settingsState(next).size, 100);
  assert.strictEqual(L.patchSettings(SETTINGS, { whiteBalance: false }).slice(10, 16), "FFFFFF");
  assert.strictEqual(L.settingsMessage(SETTINGS), "00010203" + SETTINGS + "04050607");
});

// the shape that was drawn on the real projector
const SQUARE = [[-250, -250, 0], [250, -250, 1], [250, 250, 2], [-250, 250, 3], [-250, -250, 4]];
const TRIANGLE = [[-120, -80, 0], [0, 150, 7], [120, -80, 7], [-120, -80, 7]];
const SEEN = "F0F1F2F3" + "00".repeat(14) + "3200" + "0009"
  + "80FA80FA02" + "00FA80FA11" + "00FA00FA21" + "80FA00FA31" + "80FA80FA43"
  + "8078805002" + "0000009671" + "0078805071" + "8078805073" + "F4F5F6F7";

test("drawing bytes are the ones the projector displayed correctly", () => {
  assert.strictEqual(L.drawingMessage([SQUARE, TRIANGLE]), SEEN);
});

test("a WLI Studio point stream becomes the same drawing", () => {
  const rgb = [null, [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], null, null, [255, 255, 255]];
  const pts = [];
  for (const stroke of [SQUARE, TRIANGLE]) {
    for (let k = 0; k < 4; k++) pts.push({ x: stroke[0][0] / 400, y: stroke[0][1] / 400, blank: true });
    for (let i = 1; i < stroke.length; i++) {
      const [r, g, b] = rgb[stroke[i][2]], a = stroke[i - 1], z = stroke[i];
      for (let s = 0; s <= 20; s++) pts.push({ x: (a[0] + (z[0] - a[0]) * s / 20) / 400, y: (a[1] + (z[1] - a[1]) * s / 20) / 400, r, g, b });
    }
  }
  const res = L.strokesFromPoints(pts);
  assert.strictEqual(res.count, 9); assert.strictEqual(L.drawingMessage(res.strokes), SEEN);
});

test("a busy engine frame is fitted to the point limit", () => {
  const paths = [];
  for (let i = 0; i < 40; i++) paths.push({ color: [0, 255, 0], pts: Array.from({ length: 60 }, (_, k) => [Math.cos(k / 9) * (i + 1) / 45, Math.sin(k / 7) * (i + 1) / 45]) });
  const points = E.buildPoints(paths, {});
  for (const limit of [660, 120]) {
    const res = L.strokesFromPoints(points, limit);
    assert.ok(res.count > 0 && res.count <= limit, res.count + " > " + limit);
    L.drawingMessage(res.strokes);
  }
  assert.throws(() => L.drawingMessage([Array.from({ length: 700 }, () => [0, 0, 1])]));
  assert.strictEqual(L.strokesFromPoints([{ x: 0, y: 0, blank: true }]).count, 0);
});

test("a parked beam stays a dot", () => {
  const res = L.strokesFromPoints([{ x: 0.5, y: 0.5, r: 255, g: 0, b: 0 }, { x: 0.5, y: 0.5, r: 255, g: 0, b: 0 }]);
  assert.deepStrictEqual(res.strokes, [[[200, 200, 0], [200, 200, 1]]]);
});

test("program scenes match what the projector reports", () => {
  const stored = L.parseScenes(L.parseReply(REPLY).scenes);
  assert.strictEqual(stored.length, 1);
  assert.strictEqual(stored[0].group, 1); assert.strictEqual(stored[0].picture, 0); assert.strictEqual(stored[0].seconds, 5);
  assert.strictEqual(L.sceneBytes(stored[0]), SCENE);
  assert.strictEqual(L.scenesMessage(stored), "D0D1D2D38100" + SCENE + "FFD4D5D6D7");
  assert.strictEqual(L.scenePreviewMessage(stored[0], 0), "D0D1D2D30100" + SCENE + "00D4D5D6D7");
  for (const list of [L.DRAW_FX, L.SCENE_FX]) for (const f of list)
    assert.strictEqual(f.ranges.reduce((n, r) => n + r.count, 0), 256, f.name);
});

test("scrolling text: the tables agree with the points", () => {
  const msg = L.textMessage([{ text: "HI THERE", seconds: 5 }, { text: "Noël 2027", seconds: 2.5 }], FT.G);
  assert.ok(msg.startsWith("A0A1A2A3") && msg.endsWith("A4A5A6A7"));
  let at = 8;
  const take = (bytes) => { const s = msg.slice(at, at + bytes * 2); at += bytes * 2; return s; };
  const list = (bytes) => L.toBytes(take(bytes));
  const points = parseInt(take(2), 16), chars = parseInt(take(1), 16);
  // each line's words and trailing blanks must be centred together, or they start off the wall
  const xs = []; for (let i = 0; i < points; i++) { const w = parseInt(take(5).slice(0, 4), 16); xs.push(w & 0x8000 ? -(w & 0x7fff) : w); }
  const first = L.textMessage([{ text: "MERRY CHRISTMAS 2027", seconds: 5 }], FT.G);
  const one = [], n = parseInt(first.slice(8, 12), 16);
  for (let i = 0; i < n; i++) { const w = parseInt(first.substr(14 + i * 10, 4), 16); one.push(w & 0x8000 ? -(w & 0x7fff) : w); }
  const lo = Math.min(...one), hi = Math.max(...one);
  assert.ok(Math.abs(lo + hi) < 150, "strip is off centre: " + lo + " to " + hi);
  const groups = parseInt(take(1), 16), perGroup = list(groups);
  assert.strictEqual(groups, 2); assert.deepStrictEqual(perGroup, [8 + 9, 9 + 9]); assert.strictEqual(chars, 35);
  const widths = list(chars), perChar = list(chars), from = list(chars), shown = list(chars);
  assert.strictEqual(perChar.reduce((a, b) => a + b, 0), points);
  assert.ok(widths.every((w) => w > 0 && w <= 200));
  assert.ok(from.every((f, i) => f + shown[i] <= chars && shown[i] >= 1));
  assert.deepStrictEqual(list(groups), [0, 0]); assert.deepStrictEqual(list(groups), [50, 25]);
  assert.strictEqual(at, msg.length - 8);
  assert.throws(() => L.textMessage([{ text: "", seconds: 5 }], FT.G));
  assert.throws(() => L.textMessage([{ text: "W".repeat(101), seconds: 5 }], FT.G));
});

test("text mode: every line slot gets a colour", () => {
  // the real projector reported 00 here, and text sent with that stayed invisible
  const b = L.toBytes(L.patchMode(MODE, { mode: L.MODES.TEXT, color: 9, groupColors: [9], pointTime: 50 }));
  assert.deepStrictEqual(b.slice(10, 16), [9, 255, 255, 255, 50, 0]);
});

// ---------- the Bluetooth link, against a stand-in projector ----------
function standIn(reply) {
  const writes = []; let notify = null;
  const listener = { addEventListener: (_, f) => (notify = f), startNotifications: async () => {} };
  const writer = { writeValueWithoutResponse: async (d) => {
    const hex = L.fromBytes(d); writes.push(hex);
    if (hex.startsWith("E0E1E2E3")) {
      const rnd = L.toBytes(hex.slice(8, 16)), full = reply.replace("6D737F57", L.replyToken(rnd)), bytes = Uint8Array.from(L.toBytes(full));
      for (let i = 0; i < bytes.length; i += 20) { const p = bytes.slice(i, i + 20); notify({ target: { value: new DataView(p.buffer) } }); }
    }
  } };
  const service = { getCharacteristic: async (u) => (u.startsWith("0000ff02") ? writer : listener) };
  const device = { name: "TD5322A_TEST", gatt: { connected: true, connect: async () => ({ getPrimaryService: async () => service, disconnect() {} }), disconnect() {} }, addEventListener() {} };
  return { writes, bluetooth: { requestDevice: async () => device } };
}

test("link: connects, checks the code and sends in 20-byte pieces", async () => {
  const sim = standIn(REPLY), link = new L.Link(sim.bluetooth, { delay: 0, gap: 0 });
  await assert.rejects(link.send("B0B1B2B3FFB4B5B6B7"));
  const info = await link.connect();
  assert.strictEqual(info.version, 2); assert.strictEqual(link.connected, true);
  sim.writes.length = 0;
  assert.strictEqual(await link.send(SEEN), true);
  assert.ok(sim.writes.every((w) => w.length <= 40));
  assert.strictEqual(sim.writes.join(""), SEEN);
});

test("link: newer messages replace waiting ones, and an urgent one drops the rest", async () => {
  const sim = standIn(REPLY), link = new L.Link(sim.bluetooth, { delay: 1, gap: 0 });
  await link.connect(); sim.writes.length = 0;
  const first = link.send(SEEN, { key: "draw" });
  const stale = link.send("AA", { key: "draw" }), fresh = link.send("BB", { key: "draw" });
  assert.deepStrictEqual(await Promise.all([first, stale, fresh]), [true, false, true]);
  assert.strictEqual(sim.writes.join(""), SEEN + "BB");
  sim.writes.length = 0;
  const running = link.send(SEEN), waiting = link.send("CC"), off = link.send(L.powerMessage(false), { urgent: true });
  assert.deepStrictEqual(await Promise.all([running, waiting, off]), [true, false, true]);
  assert.strictEqual(sim.writes.join(""), SEEN + "B0B1B2B300B4B5B6B7");
});

test("link: newer firmware is refused", async () => {
  const sim = standIn(REPLY.replace("FF010200E4", "FF033000E4")), link = new L.Link(sim.bluetooth, { delay: 0, gap: 0 });
  await assert.rejects(link.connect(), /newer firmware/);
  assert.strictEqual(link.connected, false);
});

test("flip turns the picture over where it stands, and twice is no change", () => {
  const F = [{ colour: 7, pts: [[-100, -100], [-100, 100]] }, { colour: 1, pts: [[-100, 100], [60, 100]] }];
  const x = L.flipShapes(F, "x"), y = L.flipShapes(F, "y");
  assert.deepStrictEqual(x[1].pts, [[60, 100], [-100, 100]]);
  assert.deepStrictEqual(y[1].pts, [[-100, -100], [60, -100]]);
  assert.deepStrictEqual(L.flipShapes(x, "x"), F); assert.deepStrictEqual(L.flipShapes(y, "y"), F);
  assert.strictEqual(x[1].colour, 1); assert.deepStrictEqual(L.flipShapes([], "x"), []);
});

test("mirror keeps the picture, adds its reflection, and stays inside the drawing area", () => {
  const shape = [{ colour: 2, group: "w", pts: [[0, 0], [100, 50]] }];
  const beside = L.mirrorShapes(shape, "x", 40), below = L.mirrorShapes(shape, "y", 40);
  assert.deepStrictEqual(beside.map((s) => s.pts), [[[-120, -25], [-20, 25]], [[120, -25], [20, 25]]]);
  assert.deepStrictEqual(below.map((s) => s.pts), [[[-50, 20], [50, 70]], [[-50, -20], [50, -70]]]);
  assert.strictEqual(beside[1].group, "wm");
  const wide = L.mirrorShapes([{ colour: 2, pts: [[-400, 0], [400, 10]] }], "x");
  assert.ok(wide.every((s) => s.pts.every(([x, y]) => Math.abs(x) <= 400 && Math.abs(y) <= 400)));
});

// a 100 x 80 white picture with coloured rectangles
const picture = (...rects) => {
  const d = new Uint8ClampedArray(100 * 80 * 4).fill(255);
  for (const [x0, y0, x1, y1, rgb, alpha] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set([...rgb, alpha == null ? 255 : alpha], (y * 100 + x) * 4);
  return d;
};
const RED = [220, 0, 0], INK = [20, 20, 20], WHITE = [255, 255, 255];
const inArea = (shapes) => shapes.every((s) => s.pts.every(([x, y]) => Math.abs(x) <= 400 && Math.abs(y) <= 400));

test("tracing: outline and hole, the picture's colours, black drawn as white, the right way up", () => {
  const r = T.traceImage(picture([10, 10, 50, 50, RED], [20, 20, 40, 40, WHITE], [60, 60, 90, 70, INK]), 100, 80);
  assert.deepStrictEqual(r.shapes.map((s) => s.colour).sort(), [1, 1, 7]);
  assert.ok(inArea(r.shapes)); assert.ok(r.shapes.every((s) => s.pts.length >= 5 && s.pts.length <= 10), "straight sides stay few points");
  for (const s of r.shapes) assert.deepStrictEqual(s.pts[0], s.pts[s.pts.length - 1], "outlines are closed");
  const red = r.shapes.filter((s) => s.colour === 1).flatMap((s) => s.pts), ink = r.shapes.find((s) => s.colour === 7).pts;
  assert.ok(Math.max(...red.map((p) => p[1])) > 0 && Math.max(...ink.map((p) => p[1])) < Math.max(...red.map((p) => p[1])), "top of the picture is up");
});

test("tracing: the soft edge of a coloured shape does not come out as a second colour", () => {
  const d = picture([30, 20, 70, 60, [20, 60, 220]], [29, 20, 30, 60, [196, 206, 246]], [70, 20, 71, 60, [196, 206, 246]]);
  assert.deepStrictEqual(T.traceImage(d, 100, 80).shapes.map((s) => s.colour), [3]);
});

test("tracing: centre lines of line art, one chosen colour, a cut-out background", () => {
  const bar = T.traceImage(picture([10, 38, 90, 42, INK]), 100, 80, { mode: "line", colour: 3 });
  assert.strictEqual(bar.shapes.length, 1); assert.strictEqual(bar.shapes[0].colour, 3);
  assert.ok(Math.max(...bar.shapes[0].pts.map((p) => p[1])) - Math.min(...bar.shapes[0].pts.map((p) => p[1])) < 40, "a bar becomes one line");
  const clear = picture([0, 0, 100, 80, WHITE, 0], [30, 20, 70, 60, WHITE]);        // white logo on a see-through background
  assert.strictEqual(T.traceImage(clear, 100, 80).shapes.length, 1);
  assert.deepStrictEqual(T.traceImage(picture(), 100, 80).shapes, []);
});

test("tracing stays inside the point budget and the projector takes the result", () => {
  const d = picture(...Array.from({ length: 80 }, (_, i) => [2 + (i % 10) * 10, 2 + Math.floor(i / 10) * 10, 8 + (i % 10) * 10, 8 + Math.floor(i / 10) * 10, INK]));
  for (const points of [60, 200, 660]) {
    const r = T.traceImage(d, 100, 80, { points });
    assert.ok(r.points <= points, r.points + " > " + points); assert.ok(r.shapes.length > 0 && inArea(r.shapes));
    const strokes = r.shapes.map((s) => s.pts.map(([x, y], i) => [x, y, i ? s.colour : 0]));
    assert.ok(L.drawingMessage(strokes).startsWith("F0F1F2F3"));
  }
  assert.ok(T.traceImage(d, 100, 80, { points: 60 }).dropped > 0);
});

test("drawing files: read back as written, and anything odd is cut down to size", () => {
  const d = { name: "Logo", shapes: [{ colour: 2, pts: [[-10, 5], [10, 5]] }], fx: { zoom: 40 }, pointTime: 60 };
  const back = T.readDrawing(T.writeDrawing(d));
  assert.strictEqual(back.name, "Logo"); assert.deepStrictEqual(back.shapes[0].pts, d.shapes[0].pts); assert.strictEqual(back.fx.zoom, 40); assert.strictEqual(back.pointTime, 60);
  const odd = T.readDrawing(JSON.stringify({ kind: "wli-drawing", shapes: [{ colour: 99, pts: [[9999, "x"], "no"] }, { pts: [] }], fx: { "<b>": 1 } }));
  assert.deepStrictEqual(odd.shapes, [{ colour: 7, group: undefined, pts: [[400, 0]] }]); assert.deepStrictEqual(odd.fx, {});
  assert.throws(() => T.readDrawing("not json"), /not a drawing/); assert.throws(() => T.readDrawing('{"shapes":[]}'), /not a drawing/);
});

test("New Year example: every frame fits the projector and the times follow the tune", () => {
  const blocks = NY.blocks(FT), tune = NY.TUNE.reduce((a, n) => a + n[1], 0) * NY.BEAT;
  const total = blocks.reduce((a, b) => a + b.seconds, 0);
  assert.ok(Math.abs(total - tune - 1.2) < 0.01, "blocks " + total + " s, tune " + tune + " s");
  for (const b of blocks) {
    assert.ok(b.shapes.length && b.shapes.every((s) => s.pts.every(([x, y]) => Math.abs(x) <= 400 && Math.abs(y) <= 400)), b.name);
    const strokes = b.shapes.map((s) => s.pts.map(([x, y], i) => [x, y, i ? s.colour : 0]));
    assert.ok(L.drawingMessage(strokes, { fx: b.fx }).startsWith("F0F1F2F3"), b.name);
  }
  assert.ok(L.textMessage(NY.LINES, FT.G).startsWith("A0A1A2A3"));
  const wav = NY.wav(8000);
  assert.strictEqual(String.fromCharCode(...wav.slice(0, 4)), "RIFF"); assert.ok(wav.length > 8000 * 2 * 39);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; }
    catch (e) { failed++; console.log("FAIL " + name + ": " + e.message.split("\n").slice(0, 4).join(" ")); }
  }
  console.log(`lightelf_test.js: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
