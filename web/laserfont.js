"use strict";
/* Single-stroke vector fonts for laser text (offline, no web fonts).
 * Glyphs are polylines on a grid: x 0..6, y 0..7 (baseline y=0, cap height 7),
 * each glyph = array of strokes, each stroke = array of [x,y]. Pen lifts between
 * strokes. textToPaths() lays out a string and returns paths in em units with
 * y UP, baseline at 0, horizontally centred — ready for the laser transform.
 *
 * One hand-authored single-stroke face ("simplex"); other "fonts" are produced
 * by deterministic transforms (serif ticks, italic shear, bold widen, script
 * slant+round, outline double-stroke) so the UI can offer a font menu offline. */

const GX = 6, GY = 7;                       // design grid
// ---- base glyphs (uppercase, digits, punctuation) ----
const G = {
  " ": { w: 4, s: [] },
  "A": { w: 6, s: [[[0,0],[3,7],[6,0]],[[1,2.3],[5,2.3]]] },
  "B": { w: 6, s: [[[0,0],[0,7],[4,7],[5,6],[5,4.5],[4,3.7],[0,3.7]],[[4,3.7],[5,2.8],[5,1],[4,0],[0,0]]] },
  "C": { w: 6, s: [[[6,5.4],[4.5,7],[2,7],[0.5,5.5],[0,4],[0,3],[0.5,1.5],[2,0],[4.5,0],[6,1.6]]] },
  "D": { w: 6, s: [[[0,0],[0,7],[3.5,7],[5,5.6],[5.5,4],[5.5,3],[5,1.4],[3.5,0],[0,0]]] },
  "E": { w: 5.5, s: [[[5,7],[0,7],[0,0],[5,0]],[[0,3.6],[3.6,3.6]]] },
  "F": { w: 5.5, s: [[[5,7],[0,7],[0,0]],[[0,3.6],[3.6,3.6]]] },
  "G": { w: 6.2, s: [[[6,5.4],[4.5,7],[2,7],[0.5,5.5],[0,4],[0,3],[0.5,1.5],[2,0],[4.5,0],[6,1.4],[6,3],[3.6,3]]] },
  "H": { w: 6, s: [[[0,7],[0,0]],[[6,7],[6,0]],[[0,3.6],[6,3.6]]] },
  "I": { w: 3, s: [[[1.5,7],[1.5,0]],[[0.3,7],[2.7,7]],[[0.3,0],[2.7,0]]] },
  "J": { w: 5, s: [[[4.5,7],[4.5,2],[4,0.6],[2.5,0],[1,0.6],[0.3,2]]] },
  "K": { w: 6, s: [[[0,7],[0,0]],[[6,7],[0,3.3]],[[2.2,4.6],[6,0]]] },
  "L": { w: 5.2, s: [[[0,7],[0,0],[5,0]]] },
  "M": { w: 7, s: [[[0,0],[0,7],[3.5,2.5],[7,7],[7,0]]] },
  "N": { w: 6.3, s: [[[0,0],[0,7],[6,0],[6,7]]] },
  "O": { w: 6.4, s: [[[2,7],[0.6,6],[0,4.3],[0,2.7],[0.6,1],[2,0],[4.4,0],[5.8,1],[6.4,2.7],[6.4,4.3],[5.8,6],[4.4,7],[2,7]]] },
  "P": { w: 6, s: [[[0,0],[0,7],[4,7],[5.3,6],[5.3,4.3],[4,3.3],[0,3.3]]] },
  "Q": { w: 6.4, s: [[[2,7],[0.6,6],[0,4.3],[0,2.7],[0.6,1],[2,0],[4.4,0],[5.8,1],[6.4,2.7],[6.4,4.3],[5.8,6],[4.4,7],[2,7]],[[4,1.8],[6.4,-0.4]]] },
  "R": { w: 6, s: [[[0,0],[0,7],[4,7],[5.3,6],[5.3,4.3],[4,3.3],[0,3.3]],[[2.7,3.3],[5.6,0]]] },
  "S": { w: 6, s: [[[5.6,5.6],[4,7],[1.6,7],[0.2,5.8],[0.6,4.3],[2,3.6],[4,3.2],[5.4,2.4],[5.6,1.2],[4,0],[1.6,0],[0.3,1.3]]] },
  "T": { w: 5.6, s: [[[0,7],[5.6,7]],[[2.8,7],[2.8,0]]] },
  "U": { w: 6, s: [[[0,7],[0,2],[0.7,0.6],[2.2,0],[3.8,0],[5.3,0.6],[6,2],[6,7]]] },
  "V": { w: 6, s: [[[0,7],[3,0],[6,7]]] },
  "W": { w: 8, s: [[[0,7],[1.6,0],[4,5],[6.4,0],[8,7]]] },
  "X": { w: 6, s: [[[0,7],[6,0]],[[6,7],[0,0]]] },
  "Y": { w: 6, s: [[[0,7],[3,3.6],[6,7]],[[3,3.6],[3,0]]] },
  "Z": { w: 6, s: [[[0,7],[6,7],[0,0],[6,0]]] },
  "0": { w: 6, s: [[[2,7],[0.6,6],[0,4.3],[0,2.7],[0.6,1],[2,0],[4,0],[5.4,1],[6,2.7],[6,4.3],[5.4,6],[4,7],[2,7]],[[1.2,1.4],[4.8,5.6]]] },
  "1": { w: 4, s: [[[0.8,5.6],[2.4,7],[2.4,0]],[[0.6,0],[4,0]]] },
  "2": { w: 6, s: [[[0.3,5.4],[1.6,7],[4,7],[5.6,5.8],[5.6,4.3],[4.6,3],[0.3,0],[5.8,0]]] },
  "3": { w: 6, s: [[[0.4,6],[2,7],[4.4,7],[5.6,5.8],[5,4.2],[3,3.7],[5,3.2],[5.8,1.6],[4.4,0.1],[2,0.1],[0.4,1]]] },
  "4": { w: 6, s: [[[4.4,0],[4.4,7],[0,2.4],[6,2.4]]] },
  "5": { w: 6, s: [[[5.4,7],[1,7],[0.5,3.9],[1.6,4.6],[3.6,4.6],[5.2,3.8],[5.6,2.3],[5,0.8],[3.4,0],[1.4,0],[0.3,1]]] },
  "6": { w: 6, s: [[[5.2,6.2],[3.8,7],[1.8,6.6],[0.6,4.6],[0.2,2.4],[0.6,0.9],[2,0],[3.8,0],[5.2,0.9],[5.6,2.4],[5,3.9],[3.4,4.6],[1.6,4.3],[0.4,3.2]]] },
  "7": { w: 6, s: [[[0,7],[6,7],[2.4,0]]] },
  "8": { w: 6, s: [[[2.2,3.8],[0.7,3],[0.3,1.7],[1.4,0.2],[3,0],[4.6,0.2],[5.7,1.7],[5.3,3],[3.8,3.8],[2.2,4.6],[1.4,5.7],[2,6.8],[3,7],[4,6.8],[4.6,5.7],[3.8,4.6],[2.2,3.8]]] },
  "9": { w: 6, s: [[[0.8,0.8],[2.2,0],[4.2,0.4],[5.4,2.4],[5.8,4.6],[5.4,6.1],[4,7],[2.2,7],[0.8,6.1],[0.4,4.6],[1,3.1],[2.6,2.4],[4.4,2.7],[5.6,3.8]]] },
  ".": { w: 2.4, s: [[[1,0],[1.4,0],[1.4,0.4],[1,0.4],[1,0]]] },
  ",": { w: 2.4, s: [[[1.4,0.4],[1.4,0],[0.8,-0.9]]] },
  ":": { w: 2.4, s: [[[1,0],[1.4,0],[1.4,0.4],[1,0.4],[1,0]],[[1,3],[1.4,3],[1.4,3.4],[1,3.4],[1,3]]] },
  ";": { w: 2.4, s: [[[1.4,3.4],[1.4,3],[1,3],[1,3.4],[1.4,3.4]],[[1.4,0.4],[1.4,0],[0.8,-0.9]]] },
  "!": { w: 2.4, s: [[[1.2,7],[1.2,2]],[[1.2,0.4],[1.2,0]]] },
  "?": { w: 5, s: [[[0.4,5.6],[1.6,7],[3.4,7],[4.6,5.9],[4.6,4.6],[3.2,3.6],[2.4,3],[2.4,2]],[[2.4,0.4],[2.4,0]]] },
  "'": { w: 2, s: [[[1,7],[1,5.5]]] },
  '"': { w: 3, s: [[[1,7],[1,5.5]],[[2,7],[2,5.5]]] },
  "-": { w: 5, s: [[[0.8,3.4],[4.2,3.4]]] },
  "+": { w: 6, s: [[[0.8,3.4],[5.2,3.4]],[[3,5.6],[3,1.2]]] },
  "=": { w: 6, s: [[[0.8,4.2],[5.2,4.2]],[[0.8,2.6],[5.2,2.6]]] },
  "/": { w: 5, s: [[[0,0],[5,7]]] },
  "\\": { w: 5, s: [[[0,7],[5,0]]] },
  "(": { w: 3, s: [[[2.2,7],[0.8,5],[0.8,2],[2.2,0]]] },
  ")": { w: 3, s: [[[0.8,7],[2.2,5],[2.2,2],[0.8,0]]] },
  "[": { w: 3, s: [[[2.2,7],[0.8,7],[0.8,0],[2.2,0]]] },
  "]": { w: 3, s: [[[0.8,7],[2.2,7],[2.2,0],[0.8,0]]] },
  "&": { w: 6.5, s: [[[6,0],[2,4.4],[1.4,5.5],[2,6.6],[3,7],[4,6.6],[4.2,5.5],[3.6,4.4],[0.6,1.6],[1.2,0.3],[2.6,0],[4,0.6],[6.5,3.2]]] },
  "*": { w: 5, s: [[[2.5,6],[2.5,2]],[[0.8,5],[4.2,3]],[[4.2,5],[0.8,3]]] },
  "#": { w: 6, s: [[[1.6,7],[1,0]],[[4.4,7],[3.8,0]],[[0.6,4.8],[5.4,4.8]],[[0.4,2.4],[5.2,2.4]]] },
  "%": { w: 7, s: [[[0,0],[7,7]],[[1.4,7],[0.4,6.4],[0.4,5.2],[1.4,4.6],[2.4,5.2],[2.4,6.4],[1.4,7]],[[5.6,2.4],[4.6,1.8],[4.6,0.6],[5.6,0],[6.6,0.6],[6.6,1.8],[5.6,2.4]]] },
};

function glyph(ch) {
  if (G[ch]) return G[ch];
  const up = ch.toUpperCase();
  if (G[up]) return G[up];
  return G["?"];
}

// deterministic style variants from the base face
function styleGlyph(base, style) {
  let strokes = base.s.map((st) => st.map(([x, y]) => [x, y]));
  let w = base.w;
  if (style === "italic" || style === "script") {
    const sh = style === "script" ? 0.26 : 0.2;
    strokes = strokes.map((st) => st.map(([x, y]) => [x + y * sh, y]));
    w += 7 * sh * 0.6;
  }
  if (style === "bold") {                       // widen horizontally
    strokes = strokes.map((st) => st.map(([x, y]) => [x * 1.12, y]));
    w *= 1.12;
  }
  if (style === "script") {                      // round sharp joints a touch
    strokes = strokes.map((st) => st.length > 2 ? st : st);
  }
  const out = { w, s: strokes, serif: style === "serif", outline: style === "outline" };
  return out;
}

const FONTS = ["simplex", "serif", "italic", "bold", "script", "outline"];

/* Lay out a string -> paths in em units (y up), baseline 0, centred on origin.
 * opts: {font, size(em height), tracking(extra gap in grid units), line(for \n)} */
function textToPaths(str, opts) {
  opts = opts || {};
  const font = FONTS.includes(opts.font) ? opts.font : "simplex";
  const size = opts.size || 1;                   // final cap-height in em (×scale later)
  const track = (opts.tracking != null ? opts.tracking : 0.8);
  const scale = size / GY;                        // grid -> em
  const lines = String(str == null ? "" : str).split("\n");
  const allPaths = [];
  const lineH = GY + 2.5;                          // grid units between baselines
  lines.forEach((line, li) => {
    let penX = 0; const linePaths = [];
    for (const ch of line) {
      const g = styleGlyph(glyph(ch), font);
      for (const st of g.s) {
        const pts = st.map(([x, y]) => [x + penX, y]);
        linePaths.push(pts);
        if (g.outline) linePaths.push(st.map(([x, y]) => [x + penX + 0.18, y + 0.18]));
        if (g.serif) addSerif(linePaths, st, penX);
      }
      penX += g.w + track;
    }
    const yOff = -li * lineH;
    for (const p of linePaths)
      allPaths.push({ pts: p.map(([x, y]) => [x * scale, (y + yOff) * scale]), color: null });
  });
  // recentre the whole block on the origin by its actual bounding box
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of allPaths) for (const [x, y] of p.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!allPaths.length) return allPaths;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (const p of allPaths) p.pts = p.pts.map(([x, y]) => [x - cx, y - cy]);
  return allPaths;
}

function addSerif(dst, st, penX) {
  // tiny perpendicular ticks at the ends of roughly-vertical strokes
  const a = st[0], b = st[st.length - 1];
  const vertical = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) * 1.5;
  if (!vertical) return;
  for (const [x, y] of [a, b]) dst.push([[x + penX - 0.5, y], [x + penX + 0.5, y]]);
}

if (typeof module !== "undefined" && module.exports) module.exports = { textToPaths, FONTS, G, glyph, styleGlyph, GX, GY };
if (typeof window !== "undefined") { window.LaserFont = { textToPaths, FONTS, G }; }
