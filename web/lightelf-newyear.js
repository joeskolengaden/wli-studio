// The New Year example for the Bluetooth timeline: Auld Lang Syne (traditional),
// synthesised here so no music file is needed, and a drawing for each part of it.
(function () {
  "use strict";
  const BEAT = 0.6, BAR = BEAT * 4;             // 100 beats a minute; the tune starts with a one-beat pick-up

  // [MIDI note, beats]
  const TUNE = [[60, 1],
    [65, 1.5], [64, 0.5], [65, 1], [69, 1], [67, 1.5], [65, 0.5], [67, 1], [69, 1], [65, 1.5], [65, 0.5], [69, 1], [72, 1], [74, 3], [74, 1],
    [72, 1.5], [69, 0.5], [69, 1], [65, 1], [67, 1.5], [65, 0.5], [67, 1], [69, 1], [65, 1.5], [62, 0.5], [62, 1], [60, 1], [65, 3], [74, 1],
    [72, 1.5], [69, 0.5], [69, 1], [65, 1], [67, 1.5], [65, 0.5], [67, 1], [74, 1], [72, 1.5], [69, 0.5], [69, 1], [72, 1], [74, 3], [74, 1],
    [72, 1.5], [69, 0.5], [69, 1], [65, 1], [67, 1.5], [65, 0.5], [67, 1], [69, 1], [65, 1.5], [62, 0.5], [62, 1], [60, 1], [65, 4]];
  // bass note of each half bar
  const BASS = [41, 41, 48, 48, 41, 41, 46, 46, 41, 41, 48, 48, 46, 48, 41, 41, 41, 41, 48, 48, 41, 41, 46, 46, 41, 41, 48, 48, 46, 48, 41, 41];

  function wav(rate) {
    rate = rate || 22050;
    const beats = TUNE.reduce((a, n) => a + n[1], 0), seconds = beats * BEAT + 1.2, out = new Float32Array(Math.ceil(seconds * rate));
    const tone = (midi, at, length, loud) => {          // a soft music-box note
      const f = 440 * Math.pow(2, (midi - 69) / 12), from = Math.round(at * rate), n = Math.min(out.length - from, Math.round((length + 0.5) * rate));
      for (let i = 0; i < n; i++) {
        const t = i / rate, fade = Math.min(1, t / 0.008) * Math.exp(-t * 2.2) * Math.min(1, Math.max(0, (length + 0.5 - t) / 0.3));
        out[from + i] += loud * fade * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t) + 0.12 * Math.sin(6 * Math.PI * f * t));
      }
    };
    let at = 0; for (const [midi, len] of TUNE) { tone(midi + 12, at, len * BEAT, 0.3); at += len * BEAT; }
    BASS.forEach((midi, i) => tone(midi, BEAT + i * BEAT * 2, BEAT * 2, 0.22));
    const peak = out.reduce((a, v) => Math.max(a, Math.abs(v)), 1);
    const bytes = new ArrayBuffer(44 + out.length * 2), view = new DataView(bytes);
    const text = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
    text(0, "RIFF"); view.setUint32(4, 36 + out.length * 2, true); text(8, "WAVE"); text(12, "fmt "); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, out.length * 2, true);
    out.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(v / peak * 0.8 * 32767), true));
    return new Uint8Array(bytes);
  }

  // The same greeting as four lines of scrolling text, which the projector can
  // store and play without the computer. Their times add up to about the tune's.
  const LINES = [{ text: "3 2 1", seconds: 10 }, { text: "HAPPY", seconds: 9 }, { text: "NEW YEAR", seconds: 11 }, { text: "2027", seconds: 10 }];
  const LINE_COLOURS = [1, 4, 5, 6];            // red, yellow, cyan, purple

  // ---------- the drawings ----------
  const RED = 1, GREEN = 2, BLUE = 3, YELLOW = 4, CYAN = 5, PINK = 6, WHITE = 7;
  const P = (colour, pts) => ({ colour, pts: pts.map(([x, y]) => [Math.round(x), Math.round(y)]) });
  const ring = (cx, cy, r, n) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.sin(i / n * 2 * Math.PI), cy + r * Math.cos(i / n * 2 * Math.PI)]);
  function words(font, text, y, width, height, colours) {
    const paths = font.textToPaths(text, { size: 1 }); if (!paths.length) return [];
    const xs = paths.flatMap((p) => p.pts.map((q) => q[0])), ys = paths.flatMap((p) => p.pts.map((q) => q[1]));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const k = Math.min(width / Math.max(0.01, x1 - x0), height / Math.max(0.01, y1 - y0));
    return paths.map((p) => {                    // one colour for each letter's stretch of the line
      const mid = p.pts.reduce((a, q) => a + q[0], 0) / p.pts.length;
      const letter = Math.min(text.length - 1, Math.floor((mid - x0) / Math.max(0.01, x1 - x0) * text.length));
      return P(colours[letter % colours.length], p.pts.map(([x, yy]) => [(x - (x0 + x1) / 2) * k, (yy - (y0 + y1) / 2) * k + y]));
    });
  }
  const burst = (cx, cy, r, rays, colours) => Array.from({ length: rays }, (_, i) => {
    const a = i / rays * 2 * Math.PI, far = i % 2 ? r : r * 0.75;
    return P(colours[i % colours.length], [[cx + r * 0.3 * Math.sin(a), cy + r * 0.3 * Math.cos(a)], [cx + far * Math.sin(a), cy + far * Math.cos(a)]]);
  });
  const clock = (toGo) => [P(YELLOW, ring(0, 0, 330, 24)),
    ...[0, 3, 6, 9].map((h) => { const a = h / 12 * 2 * Math.PI; return P(WHITE, [[250 * Math.sin(a), 250 * Math.cos(a)], [300 * Math.sin(a), 300 * Math.cos(a)]]); }),
    P(RED, [[0, 0], [-toGo / 12, 165]]), P(CYAN, [[0, 0], [-240 * Math.sin(toGo / 60 * 2 * Math.PI), 240 * Math.cos(toGo / 60 * 2 * Math.PI)]])];
  const glasses = () => {
    const glass = (side) => {                    // a champagne glass leaning towards the middle
      const lean = side * 0.28, turn = ([x, y]) => [side * 130 + x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean) - 20];
      return [P(YELLOW, [[-75, 250], [-55, 90], [0, 40], [55, 90], [75, 250], [-75, 250]].map(turn)), P(WHITE, [[0, 40], [0, -180]].map(turn)),
        P(WHITE, [[-70, -185], [70, -185]].map(turn)), P(PINK, [[-62, 165], [62, 165]].map(turn))];
    };
    return [...glass(1), ...glass(-1), ...burst(0, 300, 80, 7, [CYAN, PINK, GREEN])];
  };

  // font: LaserFont. Returns timeline blocks; their times add up to the length of the tune.
  function blocks(font) {
    const grow = 40;                             // the projector's own zoom: small to large
    const b = (name, seconds, shapes, fx) => ({ kind: "drawing", name, seconds: Math.round(seconds * 10) / 10, shapes, fx: fx || {}, pointTime: 50 });
    return [
      // the minute hand comes round to twelve, one move every two beats
      b("Quarter to", BEAT + BAR / 2, clock(15)),
      b("Ten to", BAR / 2, clock(10)),
      b("Five to", BAR / 2, clock(5)),
      b("Midnight", BAR / 2, clock(0)),
      b("3", BAR, words(font, "3", 0, 300, 520, [RED]), { zoom: grow }),
      b("2", BAR, words(font, "2", 0, 300, 520, [YELLOW]), { zoom: grow }),
      b("1", BAR, words(font, "1", 0, 300, 520, [GREEN]), { zoom: grow }),
      b("2027", BAR, words(font, "2027", 0, 700, 300, [YELLOW, CYAN, PINK, GREEN]), { zoom: grow }),
      b("Fireworks", 2 * BAR, [...burst(-190, 140, 170, 12, [RED, YELLOW]), ...burst(190, 60, 150, 12, [CYAN, BLUE]), ...burst(-20, -190, 160, 12, [GREEN, PINK])], { zoom: grow }),
      b("Happy", 2 * BAR, words(font, "HAPPY", 0, 700, 260, [RED, YELLOW, GREEN, CYAN, PINK]), { wave: 20 }),
      b("New Year", 2 * BAR, [...words(font, "NEW", 140, 520, 220, [CYAN]), ...words(font, "YEAR", -140, 660, 220, [YELLOW])]),
      b("Cheers", 2 * BAR, glasses()),
      b("2027 finale", 2 * BAR + 1.2, [...words(font, "2027", -60, 640, 220, [WHITE, YELLOW, PINK, CYAN]), ...burst(-210, 210, 120, 10, [RED, PINK]), ...burst(210, 210, 120, 10, [GREEN, CYAN])], { wave: 10 }),
    ];
  }

  const API = { BEAT, TUNE, LINES, LINE_COLOURS, wav, blocks };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.LightElfNewYear = API;
})();
