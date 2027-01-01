// ============================================================================
// Recipes promoted from ad-hoc session scripts (2026-11): crop + re-solve, SXT layer split,
// masked Ha lift (the moon stack moved to moon-lucky.mjs). Each has a pure *Code() builder (tested without
// PixInsight) and a runner that sends it through the bridge. CLI: scripts/astro-tools.mjs.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { SOLVE_FN } from './plate-solve.mjs';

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
// hint the solve is blind (needs the Gaia astrometric index, see plate-solve.mjs).
// Margins are the pixels to REMOVE from each side.
// ----------------------------------------------------------------------------
export function cropSolveCode({ input, output, left = 0, top = 0, right = 0, bottom = 0, ra, dec, scale }) {
  const [l, t, r, b] = [left, top, right, bottom].map((v, i) => num(v, ['left', 'top', 'right', 'bottom'][i]));
  if ([l, t, r, b].some(v => v < 0)) throw new Error('crop margins are pixels to remove and must be >= 0');
  const hint = ra != null && dec != null ? `{ x: ${num(ra, 'ra')}, y: ${num(dec, 'dec')} }` : 'null';
  return `${OPEN_FN}${SOLVE_FN}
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
var s = __solve(w, { ra: cc ? cc.x : null, dec: cc ? cc.y : null, scale: sc }, [1.02, 0.98]);
var res = { width: w.mainView.image.width, height: w.mainView.image.height, hint: cc ? [cc.x, cc.y] : null, scale: sc, blind: !cc || !sc, solved: s.solved };
if (res.solved) { var cs = w.imageToCelestial(new Point(res.width / 2, res.height / 2)); res.centre = [cs.x, cs.y]; }
if (res.solved) { var m = w.astrometricSolutionSummary().match(/Resolution[ .]*([0-9.]+) arcsec/); if (m) res.solvedScale = +m[1]; }
else res.error = s.error;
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
