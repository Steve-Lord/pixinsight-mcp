// ============================================================================
// Recipes promoted from ad-hoc session scripts (2026-11): crop + re-solve, SXT layer split,
// masked Ha lift, and an ORF/raw moon stack. Each has a pure *Code() builder (tested without
// PixInsight) and a runner that sends it through the bridge. CLI: scripts/astro-tools.mjs.
// ============================================================================
import fs from 'fs';
import { nxtSettings, bxtSettings } from './rc-astro.mjs';
import path from 'path';
import { SEED_FN } from './solver-seed.mjs';

const q = s => JSON.stringify(String(s));
const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${name} must be a number (got ${v})`); return n; };

// Open a file, close the extra windows XISF files bring (crop_mask etc.), and set the view id.
const OPEN_FN = `function __open(f, id, hints) { if (id) { var o = ImageWindow.windowById(id); if (!o.isNull) o.forceClose(); }
  var a = hints ? ImageWindow.open(f, '', hints) : ImageWindow.open(f);
  if (!a || !a.length) throw new Error('could not open ' + f); for (var i = 1; i < a.length; i++) a[i].forceClose();
  if (id) a[0].mainView.id = id; return a[0]; }
function __save(w, p) { if (File.exists(p)) File.remove(p); if (!w.saveAs(p, false, false, false, false)) throw new Error('save failed: ' + p); }
function __closeIds(ids) { for (var i = 0; i < ids.length; i++) { var o = ImageWindow.windowById(ids[i]); if (!o.isNull) o.forceClose(); } }
`;

export function parseResult(r, what) {
  if (r?.status === 'error') throw new Error(`${what}: ${r.error?.message || r.message || JSON.stringify(r).slice(0, 400)}`);
  const out = r?.outputs?.consoleOutput;
  try { return JSON.parse(out); } catch { throw new Error(`${what}: unexpected output ${String(out).slice(0, 400)}`); }
}

function mustExist(...files) {
  for (const f of files) if (!fs.existsSync(f)) throw new Error(`file not found: ${f}`);
}

// ----------------------------------------------------------------------------
// Crop + re-solve. PixInsight's Crop drops the astrometric solution; re-solve with ImageSolver
// using the crop centre (from the input's solution, or --ra/--dec) as the hint. With no solution and no
// hint the solve is blind (needs the Gaia astrometric index, see solver-seed.mjs).
// Margins are the pixels to REMOVE from each side.
// ----------------------------------------------------------------------------
export function cropSolveCode({ input, output, left = 0, top = 0, right = 0, bottom = 0, ra, dec, scale }) {
  const [l, t, r, b] = [left, top, right, bottom].map((v, i) => num(v, ['left', 'top', 'right', 'bottom'][i]));
  if ([l, t, r, b].some(v => v < 0)) throw new Error('crop margins are pixels to remove and must be >= 0');
  const hint = ra != null && dec != null ? `{ x: ${num(ra, 'ra')}, y: ${num(dec, 'dec')} }` : 'null';
  return `${OPEN_FN}${SEED_FN}
var w = __open(${q(input)}, 'CS_IN'), W = w.mainView.image.width, H = w.mainView.image.height;
var nw = W - ${l} - ${r}, nh = H - ${t} - ${b}; if (nw < 64 || nh < 64) throw new Error('crop leaves ' + nw + 'x' + nh);
var cc = ${hint}, sc = ${scale != null ? num(scale, 'scale') : 'null'};
function angDeg(a, b) { var d = Math.PI / 180, s = Math.sin((b.y - a.y) * d / 2), t = Math.sin((b.x - a.x) * d / 2);
  return 2 * Math.asin(Math.sqrt(s * s + Math.cos(a.y * d) * Math.cos(b.y * d) * t * t)) / d; }
if (w.hasAstrometricSolution) { var px = ${l} + nw / 2, py = ${t} + nh / 2, c0 = w.imageToCelestial(new Point(px, py));
  if (!cc) cc = { x: c0.x, y: c0.y }; if (!sc) sc = angDeg(c0, w.imageToCelestial(new Point(px + 100, py))) * 36; }
// PI 1.9.6 Crop carries a linear solution through the crop but cannot transform a spline (distortion) one, and then
// asks in a modal dialog before deleting it, which blocks the bridge (857 s on the Bubble master, 2026-11-30). The
// centre and scale are read above, and the image is re-solved below, so remove the solution first.
if (w.hasAstrometricSolution) w.clearAstrometricSolution();

var C = new Crop; C.mode = Crop.prototype.AbsolutePixels; C.leftMargin = -${l}; C.topMargin = -${t}; C.rightMargin = -${r}; C.bottomMargin = -${b}; C.noGUIMessages = true;
C.executeOn(w.mainView);
var kw = w.keywords, nk = []; for (var i = 0; i < kw.length; i++) { var n = kw[i].name; if (n != 'RA' && n != 'DEC' && n != 'OBJCTRA' && n != 'OBJCTDEC') nk.push(kw[i]); }
if (cc) { nk.push(new FITSKeyword('RA', String(cc.x), 'crop centre')); nk.push(new FITSKeyword('DEC', String(cc.y), 'crop centre')); }
nk.push(new FITSKeyword('HISTORY', '', 'Cropped L${l} T${t} R${r} B${b} px and re-solved')); w.keywords = nk;
var seeds = sc ? [sc, sc * 1.02, sc * 0.98] : [null], err = '';
for (var k = 0; k < seeds.length && !w.hasAstrometricSolution; k++) { var P = new ImageSolver;
  try { P.initialize(w); __seedSolver(P, cc ? cc.x : null, cc ? cc.y : null, seeds[k]);
    try { P.solverCfg.catalogMode = 2; P.solverCfg.autoMagnitude = true; P.solverCfg.distortionCorrection = true; } catch (e) {}
    try { P.solverCfg.showStars = false; P.solverCfg.generateErrorImg = false; P.solverCfg.showDistortion = false; P.solverCfg.showSimplifiedSurfaces = false; } catch (e) {}
    P.solveImage(w); } catch (e) { err = String(e); } }
var res = { width: w.mainView.image.width, height: w.mainView.image.height, hint: cc ? [cc.x, cc.y] : null, scale: sc, blind: !cc || !sc, solved: w.hasAstrometricSolution };
if (res.solved) { var cs = w.imageToCelestial(new Point(res.width / 2, res.height / 2)); res.centre = [cs.x, cs.y]; }
if (res.solved) { var m = w.astrometricSolutionSummary().match(/Resolution[ .]*([0-9.]+) arcsec/); if (m) res.solvedScale = +m[1]; }
else res.error = err || 'ImageSolver found no solution';
__save(w, ${q(output)}); res.saved = ${q(output)}; w.forceClose();
JSON.stringify(res);`;
}

export async function cropSolve(ctx, opts) {
  mustExist(opts.input);
  fs.mkdirSync(path.dirname(opts.output), { recursive: true });
  return parseResult(await ctx.pjsr(cropSolveCode(opts)), 'crop-solve');
}

// ----------------------------------------------------------------------------
// Star split: StarXTerminator into starless + stars layers.
// Non-linear input: stars + unscreen (screen back with ~(~S*~T)). Linear: stars only (add back).
// ----------------------------------------------------------------------------
export function starSplitCode({ input, outDir, linear = false, overlap = 0.2 }) {
  const dir = String(outDir).replace(/\/+$/, '');
  return `${OPEN_FN}
__closeIds(['SS_IN']);
var w = __open(${q(input)}, 'SS_IN'), before = {}, ws0 = ImageWindow.windows; for (var i = 0; i < ws0.length; i++) before[ws0[i].mainView.id] = 1;
var X = new StarXTerminator; X.stars = true; X.unscreen = ${linear ? 'false' : 'true'}; X.overlap = ${num(overlap, 'overlap')};
if (!X.executeOn(w.mainView)) throw new Error('StarXTerminator failed');
var sw = null, ws = ImageWindow.windows; for (var i = 0; i < ws.length; i++) if (!before[ws[i].mainView.id]) sw = ws[i];
if (!sw) throw new Error('StarXTerminator produced no star window');
__save(w, ${q(dir + '/starless.xisf')}); __save(sw, ${q(dir + '/stars.xisf')});
var im = w.mainView.image, med = []; for (var c = 0; c < im.numberOfChannels; c++) { im.selectedChannel = c; med.push(+im.median().toFixed(5)); } im.resetChannelSelection();
var res = { width: im.width, height: im.height, starlessMedian: med, starsMean: +sw.mainView.image.mean().toFixed(5), unscreen: ${!linear},
  starless: ${q(dir + '/starless.xisf')}, stars: ${q(dir + '/stars.xisf')} };
sw.forceClose(); w.forceClose(); JSON.stringify(res);`;
}

export async function starSplit(ctx, opts) {
  mustExist(opts.input);
  fs.mkdirSync(opts.outDir, { recursive: true });
  return parseResult(await ctx.pjsr(starSplitCode(opts)), 'star-split');
}

// ----------------------------------------------------------------------------
// Masked Ha lift on a non-linear starless layer, stars screened back.
//   mask = smoothstep(e0, e1, blur_sigma(R - (G+B)/2)) * (1 - smoothstep(coreLo, coreHi, L))
//   e0 = median + k0*sd (sd from the lower quartile), e1 = e0 + fr*(p99.5 - e0)
//   out = x + mask*(mtf(mid, x) - x), then ~(~out * ~(starStrength*stars))
// Validated on NGC 7635 (2026-11-26): mid 0.30, sigma 12, k0 2, fr 0.5. A low k0 with a narrow
// fr saturates the mask over a large disc and gives a halo.
// ----------------------------------------------------------------------------
export const LIFT_DEFAULTS = { mid: 0.30, sigma: 12, k0: 2, fr: 0.5, coreLo: 0.45, coreHi: 0.75, starStrength: 1 };

// 'channels' = the validated CLI lift (mtf on each channel); 'luminance' = mtf on Rec.709 luminance, each channel scaled
// by L'/L so colour ratios are kept (2026-11-30: on a dark, weakly red image the per-channel lift turned the faint
// red cloud into a pale grey-pink wash).
export const LIFT_MODES = ['channels', 'luminance'];

function liftOpts(opts) {
  const o = { ...LIFT_DEFAULTS, ...Object.fromEntries(Object.entries(opts || {}).filter(([, v]) => v != null)) };
  for (const k of Object.keys(LIFT_DEFAULTS)) o[k] = num(o[k], k);
  if (!(o.mid > 0 && o.mid < 0.5)) throw new Error('mid must be in (0, 0.5): lower is a stronger lift');
  if (!(o.sigma > 0 && o.sigma <= 64)) throw new Error('sigma must be in (0, 64]');
  if (!(o.fr > 0 && o.fr <= 1)) throw new Error('fr must be in (0, 1]');
  if (!(o.coreHi > o.coreLo)) throw new Error('coreHi must exceed coreLo');
  o.mode = opts?.mode || 'channels';
  if (!LIFT_MODES.includes(o.mode)) throw new Error(`mode must be one of ${LIFT_MODES.join(', ')}`);
  return o;
}

// Shared core: `sl` is the starless RGB window whose view id is `id`. Leaves the mask in window ML_M and the lift
// applied to sl; defines e0, e1, med, sd, cov, N, m0 (channel medians before). Its pixel loop needs a function around it.
function liftCoreJs(id, o) {
  const v = c => `${id}[${c}]`;
  return `if (sl.mainView.image.numberOfChannels !== 3) throw new Error('masked lift needs an RGB starless image');
var W = sl.mainView.image.width, H = sl.mainView.image.height, N = W * H, R = new Rect(0, 0, W, H);
var m0 = []; (function () { var im = sl.mainView.image; for (var c = 0; c < 3; c++) { im.selectedChannel = c; m0.push(+im.median().toFixed(5)); } im.resetChannelSelection(); })();
var mw = new ImageWindow(W, H, 1, 32, true, false, 'ML_M');
var PM = new PixelMath; PM.expression = 'max(0, ${v(0)} - (${v(1)} + ${v(2)}) / 2)'; PM.useSingleExpression = true; PM.rescale = false; PM.truncate = true; PM.executeOn(mw.mainView);
var CV = new Convolution; CV.mode = Convolution.prototype.Parametric; CV.sigma = ${o.sigma}; CV.shape = 2; CV.aspectRatio = 1; CV.rotationAngle = 0; CV.executeOn(mw.mainView);
var e = new Float32Array(N); mw.mainView.image.getSamples(e, R, 0);
var s = e.slice().sort(), med = s[N >> 1], p25 = s[Math.floor(N * 0.25)], p995 = s[Math.floor(N * 0.995)]; s = null;
var sd = Math.max(1e-7, (med - p25) / 0.6745), e0 = med + ${o.k0} * sd, e1 = e0 + ${o.fr} * Math.max(1e-6, p995 - e0);
var c0 = new Float32Array(N), c1 = new Float32Array(N), c2 = new Float32Array(N), img = sl.mainView.image;
img.getSamples(c0, R, 0); img.getSamples(c1, R, 1); img.getSamples(c2, R, 2);
function ss(v, a, b) { var t = (v - a) / (b - a); if (t <= 0) return 0; if (t >= 1) return 1; return t * t * (3 - 2 * t); }
var cov = 0, covDef = 0, d0 = med + ${LIFT_DEFAULTS.k0} * sd, d1 = d0 + ${LIFT_DEFAULTS.fr} * Math.max(1e-6, p995 - d0);
var sat0 = 0;
function __sat(r, g, b) { var mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx > 1e-6 ? (mx - mn) / mx : 0; }
for (var i = 0; i < N; i++) { var l = 0.2126 * c0[i] + 0.7152 * c1[i] + 0.0722 * c2[i], tp = 1 - ss(l, ${o.coreLo}, ${o.coreHi}); var wt = ss(e[i], e0, e1) * tp; if (ss(e[i], d0, d1) * tp > 0.5) covDef++; e[i] = wt; if (wt > 0.5) { cov++; sat0 += __sat(c0[i], c1[i], c2[i]); } }
c0 = c1 = c2 = null;
mw.mainView.beginProcess(); mw.mainView.image.setSamples(e, R, 0); mw.mainView.endProcess(); e = null;
${o.mode === 'luminance'
  ? `var LUM = 'L = 0.2126 * ${id}[0] + 0.7152 * ${id}[1] + 0.0722 * ${id}[2]; Ln = L + ML_M * (mtf(${o.mid}, L) - L); ';
var lift = function (c) { return LUM + 'iif(L > 1e-6, ${id}[' + c + '] * Ln / L, ${id}[' + c + '])'; };`
  : `var lift = function (c) { return '${id}[' + c + '] + ML_M * (mtf(${o.mid}, ${id}[' + c + ']) - ${id}[' + c + '])'; };`}
var P2 = new PixelMath; P2.expression = lift(0); P2.expression1 = lift(1); P2.expression2 = lift(2); P2.useSingleExpression = false;${o.mode === 'luminance' ? " P2.symbols = 'L, Ln';" : ''} P2.rescale = false; P2.truncate = true; P2.executeOn(sl.mainView);
var sat1 = 0; (function () { var m = new Float32Array(N), a = new Float32Array(N), b = new Float32Array(N), d = new Float32Array(N), im = sl.mainView.image;
  mw.mainView.image.getSamples(m, R, 0); im.getSamples(a, R, 0); im.getSamples(b, R, 1); im.getSamples(d, R, 2);
  for (var i = 0; i < N; i++) if (m[i] > 0.5) sat1 += __sat(a[i], b[i], d[i]); })();
var maskSat = cov ? [+(sat0 / cov).toFixed(4), +(sat1 / cov).toFixed(4)] : null;
function __med3(w) { var im = w.mainView.image, m = []; for (var c = 0; c < 3; c++) { im.selectedChannel = c; m.push(+im.median().toFixed(5)); } im.resetChannelSelection(); return m; }`;
}

export function maskedLiftCode(opts) {
  const o = liftOpts(opts);
  const base = String(o.output).replace(/\.(xisf|png|jpe?g|tiff?)$/i, '');
  const stars = o.stars ? `__open(${q(o.stars)}, 'ML_ST')` : 'null';
  return `${OPEN_FN}
(function () {
__closeIds(['ML_SL', 'ML_ST', 'ML_M', 'ML_MC']);
var sl = __open(${q(o.starless)}, 'ML_SL'), st = ${stars};
${liftCoreJs('ML_SL', o)}
var mc = new ImageWindow(W, H, 1, 32, true, false, 'ML_MC'); mc.mainView.beginProcess(); mc.mainView.image.assign(mw.mainView.image); mc.mainView.endProcess();
var RS = new Resample; RS.mode = Resample.prototype.RelativeDimensions; RS.xSize = 0.5; RS.ySize = 0.5; RS.executeOn(mc.mainView); __save(mc, ${q(base + '_mask.png')}); mc.forceClose();
if (st) { var P3 = new PixelMath; P3.expression = '~(~$T * ~(${o.starStrength} * ML_ST))'; P3.useSingleExpression = true; P3.rescale = false; P3.truncate = true; P3.executeOn(sl.mainView); }
__save(sl, ${q(base + '.xisf')}); __save(sl, ${q(base + '.png')});
var res = { e0: e0, e1: e1, excessMedian: med, excessSd: sd, maskOver50pct: +(100 * cov / N).toFixed(2), median: __med3(sl), maskSaturation: maskSat, mode: '${o.mode}', starsAdded: !!st,
  xisf: ${q(base + '.xisf')}, png: ${q(base + '.png')}, mask: ${q(base + '_mask.png')} };
mw.forceClose(); if (st) st.forceClose(); sl.forceClose(); return JSON.stringify(res);
})();`;
}

/** In-place masked lift of an open starless RGB view (agent tool). keepMask -> the mask stays open as maskId. */
export function maskedLiftViewCode(viewId, opts = {}) {
  const id = String(viewId);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) throw new Error(`bad view id: ${id}`);
  const o = liftOpts(opts);
  const maskId = opts.maskId || `${id}_lift_mask`;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(maskId)) throw new Error(`bad mask id: ${maskId}`);
  return `${OPEN_FN}
(function () {
__closeIds(['ML_M']);
var sl = ImageWindow.windowById(${q(id)}); if (sl.isNull) throw new Error('view not found: ${id}');
${liftCoreJs(id, o)}
var res = { e0: e0, e1: e1, excessMedian: med, excessSd: sd, maskOver50pct: +(100 * cov / N).toFixed(2), maskOver50pctDefault: +(100 * covDef / N).toFixed(2), medianBefore: m0, median: __med3(sl), maskSaturation: maskSat, mode: '${o.mode}', maskId: null };
${opts.keepMask ? `mw.mainView.id = ${q(maskId)}; res.maskId = ${q(maskId)};` : 'mw.forceClose();'}
return JSON.stringify(res);
})();`;
}

/** Run the in-place lift; returns the parsed result. */
export async function maskedLiftView(ctx, viewId, opts = {}) {
  const maskId = opts.maskId || `${viewId}_lift_mask`;
  // an earlier lift mask may still be applied to a view: closing an active mask crashed PI 1.9.5, safeClose detaches it
  if (opts.keepMask && ctx.safeClose) await ctx.safeClose(maskId, 200).catch(() => {});
  return parseResult(await ctx.pjsr(maskedLiftViewCode(viewId, opts)), 'masked-lift');
}

export async function maskedLift(ctx, opts) {
  mustExist(opts.starless, ...(opts.stars ? [opts.stars] : []));
  fs.mkdirSync(path.dirname(opts.output), { recursive: true });
  return parseResult(await ctx.pjsr(maskedLiftCode(opts)), 'masked-lift');
}

// ----------------------------------------------------------------------------
// Moon from camera raws (validated on two Olympus ORFs, moon3 2026-11-27):
//  1. open as raw CFA, Debayer (VNG), find the disc, crop all frames to one square on their own disc;
//  2. align each frame to frame 1: translation Lucas-Kanade then affine LK on band-pass detail
//     (blur 1 - blur 6) inside the disc interior (handles field rotation between frames);
//  3. average; subtract the per-channel raw black level (corner sky median); white-balance on the
//     disc medians (raw is not WB'd: G ~2x R,B); normalise the brightest channel p99.95 -> 0.9
//     (normalising luminance clipped the highlands);
//  4. finish: NXT 0.25 / BXT non-stellar 0.5, tone (x/top)^0.85, gentle S-curve.
// ----------------------------------------------------------------------------
const MOON_LIB = `
function __lum(C, N) { var L = new Float32Array(N); for (var i = 0; i < N; i++) L[i] = (C[0][i] + C[1][i] + C[2][i]) / 3; return L; }
function __blurArr(L, n, s) { var w = new ImageWindow(n, n, 1, 32, true, false, 'MS_TMP'); w.mainView.beginProcess(); w.mainView.image.setSamples(L, new Rect(0, 0, n, n), 0); w.mainView.endProcess();
  var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = s; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(w.mainView);
  var b = new Float32Array(n * n); w.mainView.image.getSamples(b, new Rect(0, 0, n, n), 0); w.forceClose(); return b; }
function __chans(w) { var im = w.mainView.image, n = im.width, N = n * im.height, o = []; for (var c = 0; c < 3; c++) { var x = new Float32Array(N); im.getSamples(x, new Rect(0, 0, im.width, im.height), c); o.push(x); } return o; }
function __put(w, C) { var im = w.mainView.image; w.mainView.beginProcess(); for (var c = 0; c < 3; c++) im.setSamples(C[c], new Rect(0, 0, im.width, im.height), c); w.mainView.endProcess(); }
`;

export function moonPrepCode({ raws, workDir, cfa = 'RGGB' }) {
  if (!Array.isArray(raws) || raws.length < 1) throw new Error('need at least one raw frame');
  if (!/^[RGB]{4}$/.test(cfa)) throw new Error('cfa must be a 4-letter Bayer pattern such as RGGB');
  const dir = String(workDir).replace(/\/+$/, '');
  return `${OPEN_FN}${MOON_LIB}
function disc(im) { var W = im.width, H = im.height, N = W * H, L = new Float32Array(N), t = new Float32Array(N);
  for (var c = 0; c < 3; c++) { im.getSamples(t, new Rect(0, 0, W, H), c); for (var i = 0; i < N; i++) L[i] += t[i] / 3; }
  var s = []; for (var i = 0; i < N; i += 13) s.push(L[i]); s.sort(function (p, q) { return p - q; });
  var sky = s[s.length >> 1], pk = s[Math.floor(s.length * 0.9995)], thr = sky + 0.15 * (pk - sky);
  var colN = new Int32Array(W), rowN = new Int32Array(H);
  for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) if (L[y * W + x] > thr) { colN[x]++; rowN[y]++; }
  var x0 = -1, x1 = -1, y0 = -1, y1 = -1;
  for (var x = 0; x < W; x++) if (colN[x] >= 5) { if (x0 < 0) x0 = x; x1 = x; }
  for (var y = 0; y < H; y++) if (rowN[y] >= 5) { if (y0 < 0) y0 = y; y1 = y; }
  if (x0 < 0 || y0 < 0) throw new Error('no lunar disc found');
  return { W: W, H: H, box: [x0, x1, y0, y1], cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, D: Math.max(x1 - x0, y1 - y0) + 1 }; }
var raws = ${JSON.stringify(raws)}, wins = [], info = [];
for (var k = 0; k < raws.length; k++) {
  var w = __open(raws[k], 'MS_RAW', 'raw cfa'), before = {}, ws0 = ImageWindow.windows; for (var i = 0; i < ws0.length; i++) before[ws0[i].mainView.id] = 1;
  var DB = new Debayer; DB.cfaPattern = Debayer.prototype.${cfa}; DB.debayerMethod = Debayer.prototype.VNG; DB.evaluateNoise = false; DB.executeOn(w.mainView);
  var rgb = null, ws = ImageWindow.windows; for (var i = 0; i < ws.length; i++) if (!before[ws[i].mainView.id]) rgb = ws[i];
  if (!rgb) throw new Error('Debayer produced no window for ' + raws[k]);
  w.forceClose(); var d = disc(rgb.mainView.image); d.file = raws[k]; info.push(d); wins.push(rgb); }
var half = 0; for (var k = 0; k < info.length; k++) half = Math.max(half, Math.round(info[k].D));
for (var k = 0; k < info.length; k++) { var d = info[k], cx = Math.round(d.cx), cy = Math.round(d.cy); half = Math.min(half, cx, cy, d.W - cx, d.H - cy); }
var n = 2 * half, out = [];
for (var k = 0; k < info.length; k++) { var im = wins[k].mainView.image, d = info[k], cx = Math.round(d.cx), cy = Math.round(d.cy);
  var R = new Rect(cx - half, cy - half, cx + half, cy + half), o = new ImageWindow(n, n, 3, 32, true, true, 'MS_CROP'), b = new Float32Array(n * n);
  o.mainView.beginProcess(); for (var c = 0; c < 3; c++) { im.getSamples(b, R, c); o.mainView.image.setSamples(b, new Rect(0, 0, n, n), c); } o.mainView.endProcess();
  o.keywords = wins[k].keywords; var p = ${q(dir)} + '/frame_' + (k + 1) + '.xisf'; __save(o, p); o.forceClose(); wins[k].forceClose();
  out.push({ file: d.file, frame: p, discDiameter: d.D, crop: [R.x0, R.y0] }); }
JSON.stringify({ size: n, frames: out });`;
}

// Align frame (path) to reference (path); writes the aligned frame with out-of-field pixels
// filled from the reference. Returns the transform and band-pass correlation before/after.
export function moonAlignCode({ reference, frame, output }) {
  return `${OPEN_FN}${MOON_LIB}
__closeIds(['MS_A', 'MS_B']);
var w1 = __open(${q(reference)}, 'MS_A'), w2 = __open(${q(frame)}, 'MS_B');
var n = w1.mainView.image.width, N = n * n; if (w2.mainView.image.width !== n || w2.mainView.image.height !== n) throw new Error('frame size mismatch');
var A = __chans(w1), B = __chans(w2), L1 = __lum(A, N), L2 = __lum(B, N);
var lo1 = __blurArr(L1, n, 6), I1 = __blurArr(L1, n, 1), lo2 = __blurArr(L2, n, 6), I2 = __blurArr(L2, n, 1);
for (var i = 0; i < N; i++) { I1[i] -= lo1[i]; I2[i] -= lo2[i]; } L1 = L2 = lo2 = null;
var srt = lo1.slice().sort(), sky = srt[N >> 1], top = srt[Math.floor(N * 0.995)], thr = sky + 0.4 * (top - sky); srt = null;
var M = new Uint8Array(N), cnt = 0; for (var y = 40; y < n - 40; y++) for (var x = 40; x < n - 40; x++) { var i = y * n + x; if (lo1[i] > thr) { M[i] = 1; cnt++; } }
if (cnt < 1000) throw new Error('disc interior mask too small (' + cnt + ' px)');
var gx = new Float32Array(N), gy = new Float32Array(N);
for (var y = 1; y < n - 1; y++) for (var x = 1; x < n - 1; x++) { var i = y * n + x; gx[i] = (I1[i + 1] - I1[i - 1]) / 2; gy[i] = (I1[i + n] - I1[i - n]) / 2; }
var cx = n / 2, cy = n / 2;
function warp(X, p) { var o = new Float32Array(N); for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
  var sx = x + p[0] + p[2] * (x - cx) + p[3] * (y - cy), sy = y + p[1] + p[4] * (x - cx) + p[5] * (y - cy), x0 = Math.floor(sx), y0 = Math.floor(sy);
  if (x0 < 0 || y0 < 0 || x0 >= n - 1 || y0 >= n - 1) { o[y * n + x] = NaN; continue; } var fx = sx - x0, fy = sy - y0, i = y0 * n + x0;
  o[y * n + x] = (1 - fy) * ((1 - fx) * X[i] + fx * X[i + 1]) + fy * ((1 - fx) * X[i + n] + fx * X[i + n + 1]); } return o; }
function solve(Am, b) { var m = b.length, M2 = []; for (var r = 0; r < m; r++) M2.push(Am[r].concat([b[r]]));
  for (var c = 0; c < m; c++) { var piv = c; for (var r = c + 1; r < m; r++) if (Math.abs(M2[r][c]) > Math.abs(M2[piv][c])) piv = r; var t = M2[c]; M2[c] = M2[piv]; M2[piv] = t;
    for (var r = 0; r < m; r++) if (r !== c) { var f = M2[r][c] / M2[c][c]; for (var k = c; k <= m; k++) M2[r][k] -= f * M2[c][k]; } }
  var x = []; for (var r = 0; r < m; r++) x.push(M2[r][m] / M2[r][r]); return x; }
function lk(p0, np) { var p = p0.slice(), it;
  for (it = 0; it < 30; it++) { var W2 = warp(I2, p), Hm = [], bv = []; for (var r = 0; r < np; r++) { bv.push(0); Hm.push([]); for (var k = 0; k < np; k++) Hm[r].push(0); }
    for (var y = 0; y < n; y += 2) for (var x = 0; x < n; x += 2) { var i = y * n + x; if (!M[i] || W2[i] !== W2[i]) continue; var e = W2[i] - I1[i], X = x - cx, Y = y - cy;
      var J = [gx[i], gy[i], gx[i] * X, gx[i] * Y, gy[i] * X, gy[i] * Y]; for (var r = 0; r < np; r++) { bv[r] += J[r] * e; for (var k = 0; k < np; k++) Hm[r][k] += J[r] * J[k]; } }
    var u = solve(Hm, bv.map(function (v) { return -v; })), step = 0; for (var r = 0; r < np; r++) { p[r] += u[r]; step += r < 2 ? Math.abs(u[r]) : 1000 * Math.abs(u[r]); }
    if (step < 0.002) break; }
  return { p: p, it: it }; }
function corr(P, Q) { var sp = 0, sq = 0, spp = 0, sqq = 0, spq = 0, m = 0; for (var i = 0; i < N; i++) if (M[i] && Q[i] === Q[i]) { sp += P[i]; sq += Q[i]; spp += P[i] * P[i]; sqq += Q[i] * Q[i]; spq += P[i] * Q[i]; m++; }
  return (spq / m - sp * sq / m / m) / Math.sqrt((spp / m - sp * sp / m / m) * (sqq / m - sq * sq / m / m)); }
var t = lk([0, 0, 0, 0, 0, 0], 2), aff = lk(t.p, 6), P = aff.p;
var res = { maskPx: cnt, shift: [+t.p[0].toFixed(3), +t.p[1].toFixed(3)], affine: P.map(function (v) { return +v.toPrecision(4); }), iterations: aff.it,
  rotationDeg: +(Math.atan2(P[4] - P[3], 2 + P[2] + P[5]) * 180 / Math.PI).toFixed(3),
  corrNone: +corr(I1, I2).toFixed(3), corrShift: +corr(I1, warp(I2, t.p)).toFixed(3), corrAffine: +corr(I1, warp(I2, P)).toFixed(3) };
var C = []; for (var k = 0; k < 3; k++) { var s = warp(B[k], P); for (var i = 0; i < N; i++) if (s[i] !== s[i]) s[i] = A[k][i]; C.push(s); }
__put(w2, C); __save(w2, ${q(output)}); w1.forceClose(); w2.forceClose(); res.output = ${q(output)}; JSON.stringify(res);`;
}

// Average aligned frames, subtract black level, white-balance, normalise; write the stack.
export function moonCombineCode({ frames, output, corner = 300 }) {
  return `${OPEN_FN}${MOON_LIB}
__closeIds(['MS_OUT']);
var files = ${JSON.stringify(frames)}, S = null, n = 0, N = 0, ref = null;
for (var k = 0; k < files.length; k++) { var w = __open(files[k], 'MS_F'); var C = __chans(w);
  if (!S) { n = w.mainView.image.width; N = n * w.mainView.image.height; S = [new Float32Array(N), new Float32Array(N), new Float32Array(N)]; }
  for (var c = 0; c < 3; c++) for (var i = 0; i < N; i++) S[c][i] += C[c][i] / files.length;
  if (k === 0) { ref = w; ref.mainView.id = 'MS_OUT'; } else w.forceClose(); }
var cs = Math.min(${num(corner, 'corner')}, Math.floor(n / 4)), sky = [];
for (var c = 0; c < 3; c++) { var v = [], x = S[c];
  [[0, 0], [n - cs, 0], [0, n - cs], [n - cs, n - cs]].forEach(function (o) { for (var y = o[1]; y < o[1] + cs; y += 2) for (var xx = o[0]; xx < o[0] + cs; xx += 2) v.push(x[y * n + xx]); });
  v.sort(function (p, q) { return p - q; }); sky.push(v[v.length >> 1]); }
var L = new Float32Array(N); for (var c = 0; c < 3; c++) for (var i = 0; i < N; i++) { S[c][i] = Math.max(0, S[c][i] - sky[c]); L[i] += S[c][i] / 3; }
var lv = []; for (var i = 0; i < N; i += 3) lv.push(L[i]); lv.sort(function (p, q) { return p - q; }); var lt = lv[Math.floor(lv.length * 0.9995)];
var dm = []; for (var c = 0; c < 3; c++) { var u = []; for (var i = 0; i < N; i += 7) if (L[i] > 0.3 * lt) u.push(S[c][i]); u.sort(function (p, q) { return p - q; }); dm.push(u[u.length >> 1]); }
var wb = [dm[1] / dm[0], 1, dm[1] / dm[2]], v = [];
for (var c = 0; c < 3; c++) for (var i = 0; i < N; i++) S[c][i] *= wb[c];
for (var i = 0; i < N; i += 3) v.push(Math.max(S[0][i], S[1][i], S[2][i])); v.sort(function (p, q) { return p - q; }); var sc = 0.9 / v[Math.floor(v.length * 0.9995)];
var clip = 0; for (var c = 0; c < 3; c++) for (var i = 0; i < N; i++) { var y = S[c][i] * sc; if (y > 1) { clip++; y = 1; } S[c][i] = y; }
__put(ref, S); __save(ref, ${q(output)}); ref.forceClose();
JSON.stringify({ frames: files.length, size: n, blackLevel: sky.map(function (s) { return +s.toFixed(5); }), whiteBalance: wb.map(function (s) { return +s.toFixed(3); }), scale: +sc.toFixed(3), clippedSamples: clip, output: ${q(output)} });`;
}

export const MOON_FINISH_DEFAULTS = { denoise: 0.25, detail: 0.15, sharpen: 0.5, gamma: 0.85, curve: [[0, 0], [0.25, 0.215], [0.5, 0.5], [0.75, 0.785], [1, 1]] };

export function moonFinishCode({ input, outputBase, denoise, detail, sharpen, gamma, curve } = {}) {
  const o = { ...MOON_FINISH_DEFAULTS, ...Object.fromEntries(Object.entries({ denoise, detail, sharpen, gamma, curve }).filter(([, v]) => v != null)) };
  for (const k of ['denoise', 'detail', 'sharpen', 'gamma']) o[k] = num(o[k], k);
  const base = String(outputBase).replace(/\.(xisf|png)$/i, '');
  return `${OPEN_FN}
var w = __open(${q(input)}, 'MS_FIN');
${o.denoise > 0 ? `var X = new NoiseXTerminator; ${nxtSettings('X', { denoise: o.denoise, detail: o.detail })} X.executeOn(w.mainView);` : ''}
${o.sharpen > 0 ? `var B = new BlurXTerminator; ${bxtSettings('B', { sharpenStars: 0, sharpenNonstellar: o.sharpen })} B.executeOn(w.mainView);` : ''}
var im = w.mainView.image, W = im.width, H = im.height, N = W * H, L = new Float32Array(N), t = new Float32Array(N);
for (var c = 0; c < 3; c++) { im.getSamples(t, new Rect(0, 0, W, H), c); for (var i = 0; i < N; i++) L[i] += t[i] / 3; }
var s = []; for (var i = 0; i < N; i += 3) if (L[i] > 0.05) s.push(L[i]); s.sort(function (p, q) { return p - q; }); var top = s[Math.floor(s.length * 0.9995)];
var P = new PixelMath; P.expression = 'exp(${o.gamma}*ln(max(1e-7, $T/' + top + ')))'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; P.executeOn(w.mainView);
var CT = new CurvesTransformation; CT.K = ${JSON.stringify(o.curve)}; CT.Kt = CurvesTransformation.prototype.AkimaSubsplines; CT.executeOn(w.mainView);
__save(w, ${q(base + '.xisf')}); __save(w, ${q(base + '.png')}); w.forceClose();
JSON.stringify({ top: top, xisf: ${q(base + '.xisf')}, png: ${q(base + '.png')} });`;
}

export async function moonStack(ctx, { raws, outDir, name = 'moon', cfa = 'RGGB', finish = true, log = () => {} }) {
  mustExist(...raws);
  const work = path.join(outDir, `${name}_work`);
  fs.mkdirSync(work, { recursive: true });
  log(`prep: debayer + disc crop of ${raws.length} frame(s)`);
  const prep = parseResult(await ctx.pjsr(moonPrepCode({ raws, workDir: work, cfa })), 'moon prep');
  const aligned = [prep.frames[0].frame], alignments = [];
  for (let k = 1; k < prep.frames.length; k++) {
    log(`align frame ${k + 1} to frame 1`);
    const out = path.join(work, `aligned_${k + 1}.xisf`);
    const a = parseResult(await ctx.pjsr(moonAlignCode({ reference: aligned[0], frame: prep.frames[k].frame, output: out })), `moon align ${k + 1}`);
    alignments.push(a); aligned.push(out);
    log(`  rotation ${a.rotationDeg} deg, band-pass corr ${a.corrNone} -> ${a.corrAffine}`);
  }
  log('combine: average, black level, white balance, normalise');
  const stackPath = path.join(outDir, `${name}_stack.xisf`);
  const combine = parseResult(await ctx.pjsr(moonCombineCode({ frames: aligned, output: stackPath })), 'moon combine');
  let fin = null;
  if (finish) {
    log('finish: NXT, BXT non-stellar, tone, curve');
    fin = parseResult(await ctx.pjsr(moonFinishCode({ input: stackPath, outputBase: path.join(outDir, `${name}_final`) })), 'moon finish');
  }
  return { prep, alignments, combine, finish: fin };
}
