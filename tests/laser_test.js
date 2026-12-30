"use strict";
/* Laser engine tests (no browser, no hardware):  node tests/laser_test.js */
global.window = undefined;
const assert = require("assert"), path = require("path");
const W = path.join(__dirname, "..", "web");
const E = require(path.join(W, "laserengine.js")), FX = require(path.join(W, "laserfx.js")), M = require(path.join(W, "lasermap.js"));

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; } catch (e) { failed++; console.log("FAIL " + name + "\n  " + (e.stack || e).toString().split("\n").slice(0, 4).join("\n  ")); } }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= (tol || 1e-6), `${msg || ""} expected ${b}, got ${a}`);

const tri = [{ color: null, pts: [[-.5, -.3], [0, .4], [.5, -.3], [-.5, -.3]] }, { color: [255, 0, 0], pts: [[-.2, 0], [.2, 0]] }];
const clip = (o) => Object.assign({ id: "e1", type: "art", zone: "z1", tStart: 0, tEnd: 10, mode3d: "2d", base: { x: 0, y: 0, scale: .8, rot: 0, dim: 1 }, color: [0, 255, 100], keys: [], rawPaths: tri }, o);
const data = (entries, zones) => ({ entries, zones: zones || [{ id: "z1" }], bpm: 120 });
const allFinite = (pts) => pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1
  && (p.blank || [p.r, p.g, p.b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255)));
const lit = (pts) => pts.filter((p) => !p.blank);

// ---------- effects ----------
for (const type of Object.keys(FX.FX)) {
  test("effect " + type + " gives valid points at defaults, extremes and junk", () => {
    const d = FX.FX[type];
    const variants = [{}, Object.fromEntries(d.params.map((p) => [p.key, p.min])), Object.fromEntries(d.params.map((p) => [p.key, p.max])),
      Object.fromEntries(d.params.map((p) => [p.key, "junk"]))];
    for (const k in d.opts || {}) for (const v of d.opts[k]) variants.push({ [k]: v });
    for (const over of variants) for (const sync of [false, true]) {
      const en = clip({ fx: [FX.newFx(type, Object.assign({ sync }, over))] });
      for (const t of [0, 0.01, 0.73, 2.5, 9.99]) { const pts = E.zonePoints(data([en]), "z1", t); assert.ok(allFinite(pts), type + " " + JSON.stringify(over) + " t=" + t); }
    }
  });
}
test("every effect changes the picture at some moment", () => {
  const plain = JSON.stringify([.37, 1.1, 4.05, 9.5].map((t) => E.zonePoints(data([clip({})]), "z1", t)));
  for (const type of Object.keys(FX.FX)) {
    const over = type === "hue" ? { deg: 90 } : type === "grow" ? { frac: 0.6 } : {};
    const got = JSON.stringify([.37, 1.1, 4.05, 9.5].map((t) => E.zonePoints(data([clip({ fx: [FX.newFx(type, over)] })]), "z1", t)));
    assert.notStrictEqual(got, plain, type + " had no effect");
  }
});
test("a switched-off effect does nothing", () => {
  const a = E.zonePoints(data([clip({})]), "z1", 1), b = E.zonePoints(data([clip({ fx: [FX.newFx("rainbow", { on: false }), FX.newFx("rotate", { on: false })] })]), "z1", 1);
  assert.deepStrictEqual(a, b);
});
test("effects stack in order", () => {
  const two = [FX.newFx("clone", { cols: 2, rows: 1 }), FX.newFx("mirror", { axis: "y" })];
  assert.strictEqual(E.entryPaths(clip({ fx: two }), 1).length, 8);              // 2 strokes x2 copies x2 mirror
});
test("copy effects cannot run away", () => {
  const many = ["radial", "clone", "echo", "radial", "clone", "mirror", "radial"].map((t) => FX.newFx(t, { count: 16, cols: 6, rows: 6 }));
  const t0 = Date.now(); const pts = E.zonePoints(data([clip({ fx: many })]), "z1", 1);
  assert.ok(allFinite(pts)); assert.ok(Date.now() - t0 < 3000, "took " + (Date.now() - t0) + "ms");
});
test("old single-effect clips still work and become a one-item stack", () => {
  const old = clip({ effect: "wave", effAmp: .2, effFreq: 3, effSpeed: 2 });
  const list = FX.fxList(old);
  assert.strictEqual(list.length, 1); assert.strictEqual(list[0].type, "wave"); assert.strictEqual(list[0].amp, .2); assert.strictEqual(list[0].rate, 2);
  const migrated = Object.assign({}, old, { fx: JSON.parse(JSON.stringify(list)) });
  assert.deepStrictEqual(E.entryPaths(migrated, 1.3), E.entryPaths(old, 1.3));
});
test("beat sync follows the tempo", () => {
  const en = clip({ fx: [FX.newFx("strobe", { rate: 1, duty: .5, sync: true })] });
  const on = (bpm, t) => lit(E.zonePoints({ entries: [en], zones: [{ id: "z1" }], bpm }, "z1", t)).length > 0;
  assert.ok(on(120, 0.1)); assert.ok(!on(120, 0.3));          // 0.5 s beat
  assert.ok(on(60, 0.3)); assert.ok(!on(60, 0.7));            // 1 s beat
});
test("rainbow colours change along the shape and travel with it", () => {
  const en = clip({ fx: [FX.newFx("rainbow", { map: "x", rate: 0, spread: 1 })] });
  const cols = new Set(lit(E.zonePoints(data([en]), "z1", 1)).map((p) => p.r + "," + p.g + "," + p.b));
  assert.ok(cols.size > 10, "only " + cols.size + " colours");
  const p0 = E.entryPaths(en, 1)[0], p1 = E.entryPaths(Object.assign({}, en, { base: { x: .2, y: .1, scale: .8, rot: 0, dim: 1 } }), 1)[0];
  assert.deepStrictEqual(p1.paint(p1.pts[1][0], p1.pts[1][1], 0), p0.paint(p0.pts[1][0], p0.pts[1][1], 0));
});
test("gradient colours stick to the stroke when it is drawn backwards", () => {
  const en = clip({ rawPaths: [{ color: null, pts: [[-.5, 0], [.5, 0]] }, { color: null, pts: [[-.5, -.4], [.5, -.4]] }], fx: [FX.newFx("gradient", { map: "path", rate: 0, colors: ["#ff0000", "#0000ff"], spread: .5 })] });
  const pts = lit(E.zonePoints(data([en]), "z1", 1));
  const left = pts.filter((p) => p.x < -.38), right = pts.filter((p) => p.x > .38);     // path-mapped: both strokes redden at the same end
  assert.ok(left.every((p) => p.r > p.b) && right.every((p) => p.b > p.r), "gradient flipped with draw order");
});
test("strobe off means the beam is off", () => {
  const en = clip({ fx: [FX.newFx("strobe", { rate: 1, duty: .5 })] });
  assert.strictEqual(lit(E.zonePoints(data([en]), "z1", 0.75)).length, 0);
});
test("modulators move, size and colour a clip and drive effect settings", () => {
  const x = (e, t) => { const p = E.entryPaths(e, t)[0].pts; return p[1][0]; };
  const en = clip({ mods: [FX.newMod("x", { wave: "square", rate: 1, amount: .3 })] });
  near(x(en, .25) - x(en, .75), .6, 1e-9, "square LFO on X");
  const size = clip({ mods: [FX.newMod("scale", { wave: "square", rate: 1, amount: .4 })] });
  assert.ok(E.entryPaths(size, .25)[0].pts[1][1] > E.entryPaths(size, .75)[0].pts[1][1]);
  const dim = clip({ mods: [FX.newMod("dim", { wave: "square", rate: 1, amount: 1 })] });
  assert.strictEqual(lit(E.zonePoints(data([dim]), "z1", .75)).length, 0);
  const hue = clip({ mods: [FX.newMod("hue", { wave: "square", rate: 1, amount: 120 })] });
  assert.notDeepStrictEqual(E.entryPaths(hue, .25)[0].color, E.entryPaths(hue, .75)[0].color);
  const f = FX.newFx("pulse", { amp: 0 }), drv = clip({ fx: [f], mods: [FX.newMod("fx:" + f.id + ":amp", { wave: "square", rate: .1, amount: .5 })] });
  assert.notDeepStrictEqual(E.entryPaths(drv, .25)[0].pts, E.entryPaths(clip({}), .25)[0].pts);
  assert.ok(FX.targets(drv).some((t) => t.value === "fx:" + f.id + ":amp"));
  E.entryPaths(clip({ mods: [FX.newMod("fx:gone:amp"), FX.newMod("nonsense"), null, { wave: "??", amount: "x" }] }), 1);   // junk is ignored
});
test("all waveforms stay within -1..1", () => {
  for (const w of FX.WAVES) for (let ph = -3; ph < 3; ph += 0.013) assert.ok(Math.abs(FX.waveAt(w, ph)) <= 1.0001, w + " " + ph);
});
test("fades", () => {
  const en = clip({ fadeIn: 2, fadeOut: 2 }), g = (t) => E.entryPaths(en, t)[0].color[1];
  near(g(1), 128, 1); assert.strictEqual(g(5), 255); near(g(9), 128, 1);
});
test("keyframe easing", () => {
  const at = (ease, t) => E.interpKeys(clip({ keys: [{ t: 0, v: { x: 0 }, ease }, { t: 4, v: { x: 1 } }] }), t).x;
  near(at(undefined, 1), .25); near(at("linear", 1), .25); near(at("in", 1), .0625); near(at("out", 1), .4375); near(at("inout", 1), .15625);
  near(at("hold", 3.9), 0); near(at("hold", 4), 1);
});
test("own artwork colours can be overridden", () => {
  const cols = (e) => E.entryPaths(e, 1).map((p) => p.color.join());
  assert.ok(cols(clip({})).includes("255,0,0")); assert.ok(!cols(clip({ recolor: true })).includes("255,0,0"));
});

// ---------- shapes and looks ----------
test("every shape at every count", () => {
  for (const k in FX.SHAPES) { const s = FX.SHAPES[k];
    for (const n of s.count ? [s.min, s.def, s.max, "x", -5, 999] : [0]) {
      const paths = FX.makeShape(k, n); assert.ok(paths.length, k);
      assert.ok(paths.every((p) => p.pts.length > 1 && p.pts.every(([x, y]) => Math.abs(x) <= .5001 && Math.abs(y) <= .5001)), k + " " + n + " out of range");
      assert.ok(lit(E.zonePoints(data([clip({ rawPaths: paths })]), "z1", 1)).length, k + " draws nothing");
    } }
});
test("every look builds and animates", () => {
  for (const look of FX.LOOKS) {
    const en = clip(Object.assign({ rawPaths: FX.makeShape(look.shape, look.count), recolor: false }, FX.lookParts(look), look.color ? { color: look.color } : {}));
    assert.ok(en.fx.every(Boolean), look.name + " names an unknown effect");
    const frames = [.1, .6, 1.35, 2.2].map((t) => E.zonePoints(data([en]), "z1", t));
    assert.ok(frames.every(allFinite), look.name);
    assert.ok(frames.some((f) => lit(f).length), look.name + " draws nothing");
    assert.ok(new Set(frames.map((f) => JSON.stringify(f))).size > 1, look.name + " does not move");
  }
});

// ---------- routing ----------
const Z = ["a", "b", "c", "d"].map((id) => ({ id }));
const routed = (route, extra) => clip(Object.assign({ zones: ["a", "b", "c", "d"], route }, extra));
test("one clip on several zones; clips without a list keep their single zone", () => {
  const d = data([routed({})], Z); for (const z of Z) assert.ok(E.zonePoints(d, z.id, 1).length);
  const solo = data([clip({ zone: "c" })], Z);
  assert.ok(E.zonePoints(solo, "c", 1).length && !E.zonePoints(solo, "a", 1).length);
  assert.ok(E.zonePoints(data([clip({ zone: "gone" })], Z), "a", 1).length, "clip on a deleted zone falls back to the first");
});
test("zone delay sweeps across the lasers", () => {
  const off = (order) => Z.map((z) => E.routeOn(routed({ delay: 1, order }), Z, z.id, 5, 120).off);
  assert.deepStrictEqual(off("ltr"), [0, 1, 2, 3]); assert.deepStrictEqual(off("rtl"), [3, 2, 1, 0]);
  assert.deepStrictEqual(off("inout"), [1, 0, 0, 1]); assert.deepStrictEqual(off("outin"), [0, 1, 1, 0]);
  assert.deepStrictEqual(Z.map((z) => E.routeOn(routed({ delay: 1, sync: true }), Z, z.id, 5, 120).off), [0, .5, 1, 1.5]);
  const d = data([routed({ delay: 1 })], Z);
  assert.ok(E.zonePoints(d, "a", 0.5).length && !E.zonePoints(d, "b", 0.5).length, "second zone should still be waiting");
});
test("chase and bounce light one step at a time", () => {
  const on = (mode, t) => Z.map((z) => (E.routeOn(routed({ mode, rate: 1 }), Z, z.id, t, 120).lit ? 1 : 0)).join("");
  assert.deepStrictEqual([0, 1, 2, 3, 4].map((s) => on("chase", s + .5)), ["1000", "0100", "0010", "0001", "1000"]);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6].map((s) => on("bounce", s + .5)), ["1000", "0100", "0010", "0001", "0010", "0100", "1000"]);
});
test("mirrored zones are mirror images", () => {
  const d = data([clip({ zones: ["a", "b"], route: { mirror: "alternate" }, base: { x: .4, y: 0, scale: .3, rot: 0, dim: 1 }, fx: [FX.newFx("gradient", { rate: 0 })] })], Z.slice(0, 2));
  const a = E.zoneContentPaths(d, "a", 1), b = E.zoneContentPaths(d, "b", 1);
  near(a[0].pts[0][0], -b[0].pts[0][0]);
  assert.deepStrictEqual(b[0].paint(b[0].pts[1][0], b[0].pts[1][1], 0), a[0].paint(a[0].pts[1][0], a[0].pts[1][1], 0));
});
test("mute and solo", () => {
  const zones = [{ id: "a", out: { mute: true } }, { id: "b" }], d = data([clip({ zones: ["a", "b"] })], zones);
  assert.ok(!E.zonePoints(d, "a", 1).length && E.zonePoints(d, "b", 1).length);
  zones[0].out = { solo: true }; assert.ok(E.zonePoints(d, "a", 1).length && !E.zonePoints(d, "b", 1).length);
});

// ---------- projector mapping ----------
const P = (x, y, o) => Object.assign({ x, y, r: 200, g: 100, b: 50 }, o);
const at = (out, x, y) => { const q = M.apply([P(x, y)], M.norm(out))[0]; return [q.x, q.y, !!q.blank]; };
test("default mapping changes nothing", () => {
  const pts = E.zonePoints(data([clip({})]), "z1", 1, { mapped: false });
  assert.deepStrictEqual(M.apply(pts, M.norm()), pts.map((p) => (p.blank ? { x: p.x, y: p.y, blank: true } : p)));
});
test("orientation, size, position, rotation", () => {
  assert.deepStrictEqual(at({ flipX: true }, .5, .25).slice(0, 2), [-.5, .25]);
  assert.deepStrictEqual(at({ flipY: true }, .5, .25).slice(0, 2), [.5, -.25]);
  assert.deepStrictEqual(at({ swap: true }, .5, .25).slice(0, 2), [.25, .5]);
  const s = at({ sizeX: .5, sizeY: .5, posX: .1, posY: -.1 }, 1, 1); near(s[0], .6); near(s[1], .4);
  const r = at({ rot: 90 }, .5, 0); near(r[0], 0, 1e-9); near(r[1], .5, 1e-9);
});
test("keystone, bow and shear", () => {
  assert.ok(at({ keyX: .5 }, .5, .8)[0] > .5 && at({ keyX: .5 }, .5, -.8)[0] < .5);
  assert.ok(at({ bowX: .5 }, .5, 0)[0] > .5); near(at({ bowX: .5 }, .5, 1)[0], .5);
  near(at({ shearX: .5 }, 0, .5)[0], .25);
});
test("four-corner warp puts the corners where asked", () => {
  const grid = [[-.8, .9], [.7, .6], [-.9, -.5], [.6, -.9]];
  for (const persp of [false, true]) {
    const g = M.geometry(M.norm({ grid, persp }));
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([x, y], i) => { const q = g(x, y); near(q[0], grid[i][0], 1e-9, "corner " + i); near(q[1], grid[i][1], 1e-9); });
  }
});
test("perspective keeps straight lines straight and differs from bilinear", () => {
  const grid = [[-.4, .8], [.4, .8], [-1, -.8], [1, -.8]], H = M.geometry(M.norm({ grid, persp: true })), Bl = M.geometry(M.norm({ grid }));
  const a = H(-1, 1), b = H(0, 0), c = H(1, -1); near((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), 0, 1e-9, "diagonal not straight");
  assert.ok(Math.abs(H(0, 0)[1] - Bl(0, 0)[1]) > .05);
});
test("mesh points and grid resizing", () => {
  const grid = M.identityGrid(3); grid[4] = [.2, -.1];
  const g = M.geometry(M.norm({ gridN: 3, grid }));
  near(g(0, 0)[0], .2); near(g(0, 0)[1], -.1); near(g(1, 1)[0], 1); near(g(.5, 0)[0], .6);
  const five = M.resizeGrid(M.norm({ gridN: 3, grid }), 5);
  assert.strictEqual(five.length, 25); near(five[12][0], .2); near(five[12][1], -.1);
  for (const n of M.GRIDS) assert.deepStrictEqual(M.resizeGrid(M.norm({}), n), M.identityGrid(n));
});
test("a twisted quad does not blow up", () => {
  const o = M.norm({ persp: true, grid: [[1, 1], [-1, 1], [-1, -1], [1, -1]] });
  assert.ok(allFinite(M.apply(E.zonePoints(data([clip({})]), "z1", 1, { mapped: false }), o)));
});
const dense = () => E.zonePoints(data([clip({ rawPaths: FX.makeShape("grid", 9), base: { x: 0, y: 0, scale: 2, rot: 0, dim: 1 } })]), "z1", 1, { mapped: false });
const inside = (m, pts) => pts.filter((p, i) => !p.blank && M.inMask(m, p.x, p.y)).length;
// does any lit move pass through the mask?
function crosses(m, pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) if (!pts[i].blank) for (let k = 0; k <= 40; k++) if (M.inMask(m, pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k / 40, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k / 40)) { n++; break; }
  return n;
}
test("blocking masks let no lit point and no lit move inside", () => {
  for (const m of [{ type: "rect", x: 0, y: -.5, w: 2, h: 1 }, { type: "ellipse", x: .2, y: .1, w: .6, h: .4 }, { type: "rect", x: .33, y: 0, w: .012, h: 2 },
    { type: "quad", pts: [[-.5, .5], [.5, .3], [.4, -.6], [-.3, -.2]] }]) {
    const o = M.norm({ masks: [m] }), out = M.apply(dense(), o);
    assert.strictEqual(inside(o.masks[0], out), 0, m.type); assert.strictEqual(crosses(o.masks[0], out), 0, m.type + " crossed");
    assert.ok(lit(out).length > 100, "everything went dark");
  }
});
test("keep-inside mask, partial dimming, switched off", () => {
  const box = { type: "rect", x: 0, y: 0, w: 1, h: 1, invert: true };
  assert.ok(lit(M.apply(dense(), M.norm({ masks: [box] }))).every((p) => Math.abs(p.x) <= .5 && Math.abs(p.y) <= .5));
  const half = M.apply([P(0, 0)], M.norm({ masks: [{ type: "rect", reduce: .5 }] }))[0];
  assert.deepStrictEqual([half.r, half.g, half.b], [100, 50, 25]);
  assert.ok(!M.apply([P(0, 0)], M.norm({ masks: [{ type: "rect", on: false }] }))[0].blank);
});
test("masks act on the projector's output, after warping", () => {
  const o = M.norm({ flipY: true, masks: [{ type: "rect", x: 0, y: -.5, w: 2, h: 1 }] });
  assert.ok(M.apply([P(0, .5)], o)[0].blank && !M.apply([P(0, -.5)], o)[0].blank);
});
test("masks hold with every colour delay", () => {
  for (const colorShift of [-12, -3, 1, 6, 12]) {
    const o = M.norm({ colorShift, masks: [{ type: "rect", x: 0, y: -.5, w: 2, h: 1 }] });
    assert.strictEqual(inside(o.masks[0], M.apply(dense(), o)), 0, "shift " + colorShift);
  }
});
test("colour delay slides colour against position", () => {
  const src = [0, 1, 2, 3, 4].map((i) => (i === 2 ? P(i / 10, 0) : { x: i / 10, y: 0, blank: true }));
  const out = M.apply(src, M.norm({ colorShift: 1 }));
  assert.deepStrictEqual(out.map((p) => !p.blank), [false, false, false, true, false]); assert.deepStrictEqual(out.map((p) => p.x), src.map((p) => p.x));
});
test("brightness and colour calibration; off stays off", () => {
  const q = M.apply([P(0, 0, { r: 255, g: 128, b: 0 })], M.norm({ bright: .5 }))[0]; assert.deepStrictEqual([q.r, q.g, q.b], [128, 64, 0]);
  const c = M.norm({ calR: [.2, .25, .5, .75, .8] });
  assert.strictEqual(M.calibrate(255, c.calR), 204); assert.strictEqual(M.calibrate(0, c.calR), 0); assert.ok(M.calibrate(1, c.calR) >= 51);
  assert.ok(M.apply([P(0, 0)], M.norm({ bright: 0 }))[0].blank);
});
test("anything pushed off the field is blanked, not piled on the edge", () => {
  const out = M.apply(dense(), M.norm({ sizeX: 1.97, sizeY: 1.93, posX: .503 }));
  assert.ok(allFinite(out)); assert.ok(out.filter((p) => !p.blank && (Math.abs(p.x) === 1 || Math.abs(p.y) === 1)).length < 5);
});
test("hostile settings are made safe", () => {
  const o = M.norm({ sizeX: "NaN", posX: 1e9, rot: null, gridN: 4, grid: [[1]], masks: [null, { type: "nope" }, { type: "rect", w: -1 }, { type: "quad", pts: 3 }], calR: "x", pps: 1e12, maxPoints: -1, colorShift: 999 });
  assert.strictEqual(o.sizeX, 1); assert.strictEqual(o.posX, 1); assert.strictEqual(o.gridN, 2); assert.strictEqual(o.masks.length, 2);
  assert.strictEqual(o.pps, 100000); assert.strictEqual(o.maxPoints, 100); assert.strictEqual(o.colorShift, 12);
  for (const junk of [null, 5, "x", [], { masks: {} , grid: 7 }]) assert.ok(allFinite(M.apply([P(.1, .1)], M.norm(junk))));
});
test("test patterns go through the mapping", () => {
  for (const name of M.TESTS) { const pts = E.zonePoints(data([], [{ id: "z1", out: { sizeX: .5, sizeY: .5 } }]), "z1", 0, { test: name });
    assert.ok(lit(pts).length > 10, name); assert.ok(pts.every((p) => Math.abs(p.x) <= .5 && Math.abs(p.y) <= .5), name + " ignored the size"); }
  assert.ok(E.zonePoints(data([], [{ id: "z1", out: { mute: true } }]), "z1", 0, { test: M.TESTS[0] }).length, "test pattern on a muted zone");
});

// ---------- frames ----------
test("point budget and scanner settings", () => {
  const big = clip({ rawPaths: FX.makeShape("grid", 9), base: { scale: 2 } });
  const n = (out) => E.zonePoints(data([big], [{ id: "z1", out }]), "z1", 1).length;
  assert.ok(n({ maxPoints: 800 }) < n({ maxPoints: 8000 })); assert.ok(n({ spacing: .05 }) < n({ spacing: .008 })); assert.ok(n({ blank: 12 }) > n({ blank: 0 }));
});
test("rendering a timeline and joining two zones on one DAC", () => {
  const d = data([clip({ tStart: 1, tEnd: 2 })]), f = E.renderZoneFrames(d, "z1", 3, 10);
  assert.strictEqual(f.length, 30); assert.ok(!f[0].length && f[15].length && !f[25].length);
  const a = [P(-.9, 0)], b = [P(.9, 0, { blank: true })], j = E.joinFrames(a, b);
  assert.ok(j.length > 10 && j.slice(1, -1).every((p) => p.blank)); assert.strictEqual(E.joinFrames([], b), b); assert.strictEqual(E.joinFrames(a, []), a);
});

test("strokes that touch are drawn straight through, with no extra blanking", () => {
  const red = [255, 0, 0], blue = [0, 0, 255], line = (a, b, color) => ({ color, pts: [[a, 0], [b, 0]] });
  const whole = E.buildPoints([line(-0.8, 0.8, red)], { spacing: 0.02 });
  const split = E.buildPoints([line(-0.8, 0, red), line(0, 0.8, blue)], { spacing: 0.02 });
  assert.strictEqual(split.filter((p) => p.blank).length, whole.filter((p) => p.blank).length);
  assert.ok(Math.abs(split.length - whole.length) <= 2, split.length + " vs " + whole.length);
  assert.ok(split.some((p) => p.r === 255) && split.some((p) => p.b === 255));
  const apart = E.buildPoints([line(-0.8, -0.1, red), line(0.1, 0.8, blue)], { spacing: 0.02 });
  assert.ok(apart.some((p) => p.blank && p.x > -0.05 && p.x < 0.05), "a real gap is still crossed with the beam off");
});

test("a frame walks back to its start with the beam off, never jumping", () => {
  const line = (a, b) => ({ color: [255, 0, 0], pts: [a, b] });
  for (const paths of [[line([-0.9, -0.9], [-0.5, -0.9]), line([0.9, 0.9], [0.5, 0.9])], [line([-0.9, 0], [0.9, 0])]]) {
    const pts = E.buildPoints(paths, { spacing: 0.02 });
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= 0.121, "jump " + Math.hypot(a.x - b.x, a.y - b.y) + " at " + i); }
  }
});
test("a closed outline is entered at the point nearest the beam", () => {
  const box = { color: [255, 0, 0], pts: [[0.8, 0.5], [0.8, -0.5], [0.2, -0.5], [0.2, 0.5], [0.8, 0.5]] };
  const lead = { color: [0, 0, 255], pts: [[-0.8, -0.5], [0.0, -0.5]] };
  const pts = E.buildPoints([lead, box], { spacing: 0.02 }), first = pts.find((p) => p.r === 255);
  near(first.x, 0.2, 0.05, "entry x"); near(first.y, -0.5, 0.05, "entry y");
  const red = pts.filter((p) => p.r === 255);
  for (const [x, y] of box.pts) assert.ok(red.some((p) => Math.hypot(p.x - x, p.y - y) < 0.05), "corner lost " + x + "," + y);
});

console.log(`laser_test.js: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
