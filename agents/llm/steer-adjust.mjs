// Fixed steering adjustments (spec docs/superpowers/specs/2026-12-11-steering-design.md): deterministic changes
// to a candidate's starless image and star layer, in one PixInsight pixel pass.
//   Colour maths: Rec.709 luminance Y plus two colour-difference channels (R-Y, B-Y). Hue turns that pair,
//   saturation scales it, detail_colour takes Y from one image and the pair from another, stretch is a
//   midtones transfer per channel, stars are screened back at strength k: 1-(1-starless)*(1-k*stars).
// The per-pixel function is ES5 source run both by PJSR and by the unit tests, so its direction is pinned.
import fs from 'node:fs';
import path from 'node:path';

export const ADJUSTMENTS = Object.freeze({
  stretch: { amount: [-0.3, 0.3], meaning: 'positive = stretch more (brighter mid-tones), negative = less' },
  hue: { degrees: [-20, 20], meaning: 'positive = warmer, towards orange; negative = cooler, towards magenta/blue' },
  saturation: { amount: [-0.5, 0.5], meaning: 'relative: +0.2 = 20% more colour, -0.2 = 20% less' },
  stars: { strength: [0.3, 1.5], meaning: 'star layer strength: 0.7 = smaller/fainter stars, 1 = unchanged, 1.3 = stronger' },
  detail_colour: { detail: 'label', colour: 'label', meaning: 'the structure/detail of one image with the colour and sky darkness of another (labels from the set)' },
  stop: { meaning: 'no change: this is as far as the stretch should go' },
});
const ORDER = ['detail_colour', 'stretch', 'hue', 'saturation', 'stars', 'stop'];

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

/** Keep known adjustments with valid values (clamped), in the fixed order; report what was dropped and why. */
export function normaliseAdjustments(list, labels = []) {
  const applied = [], dropped = [];
  for (const a of Array.isArray(list) ? list : []) {
    const name = a?.name, spec = ADJUSTMENTS[name];
    if (!spec) { dropped.push(String(name)); continue; }
    if (name === 'detail_colour') {
      const bad = [a.detail, a.colour].find(L => !labels.includes(L));
      if (bad !== undefined) { dropped.push(`detail_colour (unknown label ${bad})`); continue; }
      applied.push({ name, detail: a.detail, colour: a.colour }); continue;
    }
    if (name === 'stop') { applied.push({ name }); continue; }
    const key = Object.keys(spec).find(k => Array.isArray(spec[k]));
    const v = Number(a[key]);
    if (a[key] === undefined || a[key] === null || !Number.isFinite(v)) { dropped.push(`${name} (${key} is not a number)`); continue; }
    applied.push({ name, [key]: +clamp(v, spec[key]).toFixed(3) });
  }
  const seen = new Set();
  const unique = applied.filter(a => (seen.has(a.name) ? false : seen.add(a.name)));
  unique.sort((x, y) => ORDER.indexOf(x.name) - ORDER.indexOf(y.name));
  return { applied: unique, dropped };
}

/** One short phrase per adjustment, for the candidate's card. */
export function describe(a) {
  const pct = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  switch (a.name) {
    case 'hue': return `hue ${a.degrees > 0 ? '+' : ''}${a.degrees}° towards ${a.degrees >= 0 ? 'orange' : 'magenta'}`;
    case 'saturation': return `saturation ${pct(a.amount)}`;
    case 'stretch': return `stretch ${a.amount >= 0 ? 'more' : 'less'} (${a.amount > 0 ? '+' : ''}${a.amount})`;
    case 'stars': return `stars at ${Math.round(a.strength * 100)}%`;
    case 'detail_colour': return `detail from ${a.detail}, smoothed colour and sky level from ${a.colour}`;
    default: return 'stop: no change';
  }
}

/** The pass's numeric options from normalised adjustments. */
export function passOptions(applied) {
  const o = { m: 0.5, rot: 0, sat: 1, k: 1, dc: false };
  for (const a of applied) {
    if (a.name === 'stretch') o.m = 0.5 - a.amount;
    if (a.name === 'hue') o.rot = -a.degrees * Math.PI / 180;   // pinned by test: +degrees lifts green in a red (towards orange)
    if (a.name === 'saturation') o.sat = 1 + a.amount;
    if (a.name === 'stars') o.k = a.strength;
    if (a.name === 'detail_colour') { o.dc = true; o.chromaRadius = 3; }   // colour is taken from a 7x7 mean: its grain stays out
  }
  return o;
}

// ES5 on purpose: embedded verbatim in the PJSR pass.
// Box mean of radius r in place, separable, over the part of the window inside the image (so edges keep their level).
const BLUR_SRC = `function __blur(a, w, h, r) {
  var t = new Float32Array(Math.max(w, h)), x, y, i, s, cnt;
  for (y = 0; y < h; y++) {
    var row = y * w; s = 0; cnt = 0;
    for (x = 0; x <= r && x < w; x++) { s += a[row + x]; cnt++; }
    for (x = 0; x < w; x++) {
      t[x] = s / cnt;
      if (x + r + 1 < w) { s += a[row + x + r + 1]; cnt++; }
      if (x - r >= 0) { s -= a[row + x - r]; cnt--; }
    }
    for (x = 0; x < w; x++) a[row + x] = t[x];
  }
  for (x = 0; x < w; x++) {
    s = 0; cnt = 0;
    for (y = 0; y <= r && y < h; y++) { s += a[y * w + x]; cnt++; }
    for (y = 0; y < h; y++) {
      t[y] = s / cnt;
      if (y + r + 1 < h) { s += a[(y + r + 1) * w + x]; cnt++; }
      if (y - r >= 0) { s -= a[(y - r) * w + x]; cnt--; }
    }
    for (y = 0; y < h; y++) a[y * w + x] = t[y];
  }
}`;
export function blurFn() { return new Function(`${BLUR_SRC}; return __blur;`)(); }   // eslint-disable-line no-new-func

const PIXEL_SRC = `function __steerPass(R, G, B, dR, dG, dB, cR, cG, cB, n, o) {
  var cs = Math.cos(o.rot), sn = Math.sin(o.rot), m = o.m, doM = Math.abs(m - 0.5) > 1e-9;
  function mtf(x) { return ((m - 1) * x) / ((2 * m - 1) * x - m); }
  function c01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
  for (var i = 0; i < n; i++) {
    var r = R[i], g = G[i], b = B[i], y, cr, cb;
    if (o.dc) {
      y = c01(0.2126 * dR[i] + 0.7152 * dG[i] + 0.0722 * dB[i] + (o.dcShift || 0));
      var yc = 0.2126 * cR[i] + 0.7152 * cG[i] + 0.0722 * cB[i];
      if (yc > 1e-3) { r = y * cR[i] / yc; g = y * cG[i] / yc; b = y * cB[i] / yc; } else { r = y; g = y; b = y; }
    }
    if (doM) { r = mtf(c01(r)); g = mtf(c01(g)); b = mtf(c01(b)); }
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b; cr = r - y; cb = b - y;
    var cr2 = (cr * cs - cb * sn) * o.sat, cb2 = (cr * sn + cb * cs) * o.sat;
    r = y + cr2; b = y + cb2; g = (y - 0.2126 * r - 0.0722 * b) / 0.7152;
    R[i] = c01(r); G[i] = c01(g); B[i] = c01(b);
  }
}`;

export function pixelFn() { return new Function(`${PIXEL_SRC}; return __steerPass;`)(); }   // eslint-disable-line no-new-func

/** Width, height and channels from an XISF header (no PixInsight needed). */
export function xisfDims(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0);
    if (head.toString('ascii', 0, 8) !== 'XISF0100') throw new Error(`${file} is not an XISF file`);
    const len = head.readUInt32LE(8), xml = Buffer.alloc(len); fs.readSync(fd, xml, 0, len, 16);
    const m = /geometry="(\d+):(\d+)(?::(\d+))?"/.exec(xml.toString('utf8'));
    if (!m) throw new Error(`no geometry in ${file}`);
    return { w: +m[1], h: +m[2], c: +(m[3] || 1) };
  } finally { fs.closeSync(fd); }
}

const Q = (s) => JSON.stringify(String(s));

/** PJSR for one pass: read the inputs, run __steerPass, screen the stars at k, save three files, close everything. */
export function pixelPassCode({ starless, stars, detail, colour, outStarless, outStars, outImage, options }) {
  return `${PIXEL_SRC}
${BLUR_SRC}
(function () {   // loops outside a function are some 200x slower
var __wins = [];
function __open(f) { var ws = ImageWindow.open(f); if (!ws || ws.length < 1) throw new Error('cannot open ' + f);
  for (var i = 1; i < ws.length; i++) ws[i].forceClose(); __wins.push(ws[0]); return ws[0]; }
function __read(w) { var im = w.mainView.image, n = im.width * im.height, r = new Rect(0, 0, im.width, im.height), out = [];
  for (var c = 0; c < 3; c++) { var a = new Float32Array(n); im.getSamples(a, r, Math.min(c, im.numberOfChannels - 1)); out.push(a); } return out; }
function __write(chs, w, h, f) { var ow = new ImageWindow(w, h, 3, 32, true, true, '__steer_out'); __wins.push(ow);
  var v = ow.mainView, r = new Rect(0, 0, w, h); v.beginProcess();
  for (var c = 0; c < 3; c++) v.image.setSamples(chs[c], r, c); v.endProcess();
  if (File.exists(f)) File.remove(f); ow.saveAs(f, false, false, false, false); ow.forceClose(); }
var __res;
try {
  var o = ${JSON.stringify(options)};
  var sw = __open(${Q(starless)}), W = sw.mainView.image.width, H = sw.mainView.image.height, n = W * H, S = __read(sw);
  var D = null, C = null;
  ${detail ? `D = __read(__open(${Q(detail)}));` : ''}
  ${colour ? `C = __read(__open(${Q(colour)}));` : ''}
  if (o.dc && (!D || !C || D[0].length !== n || C[0].length !== n)) throw new Error('detail/colour images differ in size from the starting image');
  if (o.dc && o.chromaRadius) for (var c = 0; c < 3; c++) __blur(C[c], W, H, o.chromaRadius);
  if (o.dc) {   // dcShift: move the detail image's luminance so its sky (median) sits at the colour image's sky level
    var yd = [], yc = [], st = Math.max(1, Math.floor(n / 200000));
    for (var s = 0; s < n; s += st) { yd.push(0.2126 * D[0][s] + 0.7152 * D[1][s] + 0.0722 * D[2][s]); yc.push(0.2126 * C[0][s] + 0.7152 * C[1][s] + 0.0722 * C[2][s]); }
    yd.sort(function (a, b) { return a - b; }); yc.sort(function (a, b) { return a - b; });
    o.dcShift = yc[yc.length >> 1] - yd[yd.length >> 1];
  }
  __steerPass(S[0], S[1], S[2], D && D[0], D && D[1], D && D[2], C && C[0], C && C[1], C && C[2], n, o);
  __write(S, W, H, ${Q(outStarless)});
  var K = __read(__open(${Q(stars)}));
  if (K[0].length !== n) throw new Error('star layer differs in size from the starless image');
  for (var c = 0; c < 3; c++) for (var i = 0; i < n; i++) K[c][i] = o.k * K[c][i];
  __write(K, W, H, ${Q(outStars)});
  for (var c2 = 0; c2 < 3; c2++) for (var j = 0; j < n; j++) S[c2][j] = 1 - (1 - S[c2][j]) * (1 - K[c2][j]);
  __write(S, W, H, ${Q(outImage)});
  __res = JSON.stringify({ w: W, h: H });
} finally {
  for (var q = 0; q < __wins.length; q++) { try { if (!__wins[q].isNull) __wins[q].forceClose(); } catch (e) {} }
}
return __res;
})();`;
}

export const DEFAULT_OPS = {
  dims: (file) => xisfDims(file),
  async pixelPass(ctx, spec) {
    const r = await ctx.pjsr(pixelPassCode(spec));
    if (r.status === 'error') throw new Error(`steer pixel pass: ${r.error?.message}`);
  },
};

/**
 * Apply normalised adjustments to a candidate's split.
 * @param from { starless, stars, label }  others: { [label]: { starless } } for detail_colour
 * @returns { xisf, starless, stars, notes } (files in outDir); never touches the inputs
 */
export async function applyAdjustments(ctx, { from, others = {}, adjustments, outDir, ops = DEFAULT_OPS }) {
  const fileOf = (L) => (L === from.label ? from.starless : others[L]?.starless);
  const spec = { starless: from.starless, stars: from.stars, detail: null, colour: null,
    outStarless: path.join(outDir, 'starless.xisf'), outStars: path.join(outDir, 'stars.xisf'), outImage: path.join(outDir, 'image.xisf'),
    options: passOptions(adjustments) };
  const dc = adjustments.find(a => a.name === 'detail_colour');
  if (dc) {
    spec.detail = fileOf(dc.detail); spec.colour = fileOf(dc.colour);
    if (!spec.detail || !spec.colour) throw new Error(`detail_colour needs the split of ${!spec.detail ? dc.detail : dc.colour}`);
    const d0 = ops.dims(from.starless);
    for (const L of [dc.detail, dc.colour]) {
      const d = ops.dims(fileOf(L));
      if (d.w !== d0.w || d.h !== d0.h) throw new Error(`${L} and ${from.label} differ in size (${d.w}x${d.h} vs ${d0.w}x${d0.h})`);
    }
  }
  fs.mkdirSync(outDir, { recursive: true });
  await ops.pixelPass(ctx, spec);
  return { xisf: spec.outImage, starless: spec.outStarless, stars: spec.outStars, notes: adjustments.map(describe) };
}
