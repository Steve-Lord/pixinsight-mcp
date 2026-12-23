// HDR merge of a long and a short linear colour master (2026-11-24, M42_2 Canon 10D: 30 x 300 s + 10 x 30 s).
//
// The 300 s subs saturate the M42 Trapezium region (a ~3000 px plateau), so no stretch can recover core
// structure. A short-exposure master registered to the SAME reference (identical geometry) holds that structure.
// Per channel, fit long = a*short + b on pixels that are well above the sky and below the long master's clip
// level; replace the long data with the scaled short data where ANY channel of the long master approaches its
// clip level (one weight for all channels, so colour stays consistent); then divide by the merged maximum so the
// result fits [0,1]. The long master's window is modified in place, so its astrometric solution and keywords
// are kept. Wired into giga-run through `files.RGBShort` (see ensureHdrMaster); standalone: scripts/hdr-merge.mjs.
import fs from 'node:fs';
import path from 'node:path';

export const HDR_DEFAULTS = {
  topN: 300,        // clip level per channel = the topN-th highest pixel of the long master (robust to hot pixels)
  fitLo: 0.05,      // fit pixels from sky + fitLo x (clip - sky) ...
  fitHi: 0.70,      // ... up to fitHi x clip (safely unsaturated in the long master)
  rampLo: 0.70,     // weight ramp on max_c(long_c / clip_c), measured on a blurred copy:
  rampHi: 0.90,     //   0 below rampLo, 1 above rampHi (smoothstep)
  maskBlur: 1.5,    // px, Gaussian sigma of the copy the weight is measured on (no speckle at the ramp)
  step: 3,          // fit sampling stride
};
export const HDR_MERGE_VERSION = 1;

// ---- ES5 helpers: embedded verbatim into the PJSR script and unit-tested in Node ----

/** Robust least squares long = a*short + b over sampled pixels with lo <= long <= hi; 3 rounds of 3-sigma clipping. */
function hdrFitScale(L, S, lo, hi, step) {
  var xs = [], ys = [], i, k;
  for (i = 0; i < L.length; i += step) { var y = L[i], x = S[i]; if (y >= lo && y <= hi && x > 0) { xs.push(x); ys.push(y); } }
  var keep = new Uint8Array(xs.length); for (k = 0; k < keep.length; k++) keep[k] = 1;
  var a = 0, b = 0, n = 0, sd = 0;
  for (var it = 0; it < 4; it++) {
    var sx = 0, sy = 0, sxx = 0, sxy = 0; n = 0;
    for (k = 0; k < xs.length; k++) if (keep[k]) { sx += xs[k]; sy += ys[k]; sxx += xs[k] * xs[k]; sxy += xs[k] * ys[k]; n++; }
    if (n < 50) return { a: 0, b: 0, n: n, rel: 1, ok: false };
    var den = n * sxx - sx * sx; if (den <= 0) return { a: 0, b: 0, n: n, rel: 1, ok: false };
    a = (n * sxy - sx * sy) / den; b = (sy - a * sx) / n;
    var ss = 0; for (k = 0; k < xs.length; k++) if (keep[k]) { var r = ys[k] - a * xs[k] - b; ss += r * r; }
    sd = Math.sqrt(ss / Math.max(1, n - 2));
    if (it < 3) for (k = 0; k < xs.length; k++) keep[k] = Math.abs(ys[k] - a * xs[k] - b) <= 3 * sd ? 1 : 0;
  }
  var rels = []; for (k = 0; k < xs.length; k++) if (keep[k]) rels.push(Math.abs(ys[k] - a * xs[k] - b) / ys[k]);
  rels.sort(function (p, q) { return p - q; });
  var rel = rels.length ? 1.4826 * rels[rels.length >> 1] : 1;
  return { a: a, b: b, n: n, rel: rel, ok: a > 0 };
}

/** Smoothstep weight of v between lo and hi. */
function hdrWeight(v, lo, hi) {
  var t = (v - lo) / (hi - lo); if (t <= 0) return 0; if (t >= 1) return 1; return t * t * (3 - 2 * t);
}

export { hdrFitScale, hdrWeight };

/** PJSR (ES5) that merges `short` into `long` and saves `out`; prints a JSON report. */
export function hdrMergePjsr(long, short, out, params = {}) {
  const p = { ...HDR_DEFAULTS, ...params };
  const J = JSON.stringify;
  return `${hdrFitScale.toString()}
${hdrWeight.toString()}
function __open(f) { var ws = ImageWindow.open(f); if (!ws.length) throw new Error('hdr-merge: cannot open ' + f); for (var i = 1; i < ws.length; i++) ws[i].forceClose(); return ws[0]; }
(function () {   // loops outside a function are some 200x slower
var wL = __open(${J(long)}), wS = __open(${J(short)});
var iL = wL.mainView.image, iS = wS.mainView.image, W = iL.width, H = iL.height, N = W * H, NC = iL.numberOfChannels;
if (iS.width !== W || iS.height !== H || iS.numberOfChannels !== NC) { var g = iS.width + 'x' + iS.height; wL.forceClose(); wS.forceClose();
  throw new Error('hdr-merge: geometry differs (long ' + W + 'x' + H + ', short ' + g + '): register both groups to the same reference and crop them identically'); }
var R = new Rect(0, 0, W, H), clip = [], sky = [], fits = [];
var ratio = new Float32Array(N);
for (var c = 0; c < NC; c++) {
  var L = new Float32Array(N); iL.getSamples(L, R, c);
  var srt = L.slice().sort(); clip.push(srt[Math.max(0, N - ${p.topN})]); sky.push(srt[N >> 1]); srt = null;
  for (var i = 0; i < N; i++) { var q = L[i] / clip[c]; if (q > ratio[i]) ratio[i] = q; }
}
// weight from a lightly blurred max-ratio image
var mw = new ImageWindow(W, H, 1, 32, true, false, 'HDR_W');
mw.mainView.beginProcess(); mw.mainView.image.setSamples(ratio, R, 0); mw.mainView.endProcess();
var CV = new Convolution; CV.mode = Convolution.prototype.Parametric; CV.sigma = ${p.maskBlur}; CV.shape = 2; CV.aspectRatio = 1; CV.rotationAngle = 0; CV.executeOn(mw.mainView);
var Wt = new Float32Array(N); mw.mainView.image.getSamples(Wt, R, 0); mw.forceClose();
var replaced = 0; for (var i = 0; i < N; i++) { Wt[i] = hdrWeight(Wt[i], ${p.rampLo}, ${p.rampHi}); if (Wt[i] >= 0.5) replaced++; }
ratio = null;
var outCh = [], top = 0;
for (var c = 0; c < NC; c++) {
  var L = new Float32Array(N), S = new Float32Array(N); iL.getSamples(L, R, c); iS.getSamples(S, R, c);
  var f = hdrFitScale(L, S, sky[c] + ${p.fitLo} * (clip[c] - sky[c]), ${p.fitHi} * clip[c], ${p.step});
  fits.push(f);
  if (!f.ok) { wL.forceClose(); wS.forceClose(); throw new Error('hdr-merge: channel ' + c + ' fit failed (n=' + f.n + ')'); }
  for (var i = 0; i < N; i++) { var w = Wt[i]; if (w > 0) L[i] = L[i] + w * (f.a * S[i] + f.b - L[i]); }
  outCh.push(L); S = null;
}
wS.forceClose();
// normalise by the robust maximum of the merged data (topN-th highest over all channels)
var allTop = [];
for (var c = 0; c < NC; c++) { var s2 = outCh[c].slice().sort(); allTop.push(s2[Math.max(0, N - ${p.topN})]); s2 = null; }
top = Math.max.apply(null, allTop);
var scale = 1 / top;
wL.mainView.beginProcess();
for (var c = 0; c < NC; c++) { var L = outCh[c]; for (var i = 0; i < N; i++) { var v = L[i] * scale; L[i] = v < 0 ? 0 : (v > 1 ? 1 : v); } iL.setSamples(L, R, c); outCh[c] = null; }
wL.mainView.endProcess();
var kw = wL.keywords;
kw.push(new FITSKeyword('HISTORY', '', 'HDR merge v${HDR_MERGE_VERSION}: short ' + ${J(path.basename(short))}.substring(0, 50)));
kw.push(new FITSKeyword('HISTORY', '', 'HDR fit a=' + fits.map(function (f) { return f.a.toFixed(3); }).join('/') + ' scale=' + scale.toExponential(3)));
wL.keywords = kw;
var outPath = ${J(out)};
if (File.exists(outPath)) File.remove(outPath);
wL.saveAs(outPath, false, false, false, false);
wL.forceClose();
return JSON.stringify({ width: W, height: H, clip: clip, sky: sky, fits: fits, replacedPx: replaced, replacedFrac: replaced / N, mergedTop: top, scale: scale });
})();`;
}

export async function hdrMerge(ctx, { long, short, out, params = {} }) {
  const r = await ctx.pjsr(hdrMergePjsr(long, short, out, params), { timeout: 900000 });
  if (r.status === 'error') throw new Error(r.error?.message || 'hdr-merge failed');
  return JSON.parse(r.outputs.consoleOutput);
}

/** Default output path: <long>_hdr.xisf next to the long master. */
export function hdrOutputPath(long) { return long.replace(/\.xisf$/i, '') + '_hdr.xisf'; }

/** Human-readable summary of a merge report. */
export function hdrMergeReport(rep, { expectedRatio = null } = {}) {
  const lines = [`  HDR merge: ${rep.replacedPx} px (${(100 * rep.replacedFrac).toFixed(2)}%) taken from the short master; merged max ${rep.mergedTop.toFixed(4)} -> 1.0 (x${rep.scale.toFixed(3)})`];
  rep.fits.forEach((f, c) => lines.push(`    ch${c}: long = ${f.a.toFixed(3)} x short + ${f.b.toExponential(2)}  (n=${f.n}, scatter ${(100 * f.rel).toFixed(1)}%)${expectedRatio ? `  [exposure ratio ${expectedRatio}]` : ''}`));
  const bad = rep.fits.filter(f => f.rel > 0.25);
  if (bad.length) lines.push('    WARNING: fit scatter > 25% — the masters may not be aligned (same registration reference and crop?)');
  return lines.join('\n');
}

/**
 * giga-run hook: when config.files.RGBShort is set, build (or reuse) the HDR master and point files.RGB at it.
 * Reuse requires the sidecar <out>.json to match both inputs' size+mtime, the params and HDR_MERGE_VERSION.
 */
export async function ensureHdrMaster(ctx, files, { log = console.log, dryRun = false } = {}) {
  const long = files?.RGB, short = files?.RGBShort;
  if (!short) return null;
  if (!long) throw new Error('files.RGBShort needs files.RGB (the long-exposure master)');
  for (const f of [long, short]) if (!fs.existsSync(f)) throw new Error(`HDR merge input missing: ${f}`);
  const params = { ...HDR_DEFAULTS, ...(files.hdr || {}) };
  const out = files.hdr?.out || hdrOutputPath(long);
  const stamp = f => { const s = fs.statSync(f); return { path: f, size: s.size, mtimeMs: Math.round(s.mtimeMs) }; };
  const key = { version: HDR_MERGE_VERSION, long: stamp(long), short: stamp(short), params };
  const side = out + '.json';
  log(`\n--- HDR merge (files.RGBShort) ---\n  long:  ${path.basename(long)}\n  short: ${path.basename(short)}\n  out:   ${out}`);
  if (fs.existsSync(out) && fs.existsSync(side)) {
    try {
      const prev = JSON.parse(fs.readFileSync(side, 'utf-8'));
      if (JSON.stringify(prev.key) === JSON.stringify(key)) { log('  reusing the existing HDR master (inputs and params unchanged)'); log(hdrMergeReport(prev.report)); return { path: out, report: prev.report, reused: true }; }
    } catch { /* rebuild */ }
  }
  if (dryRun) { log('  (dry run: would build the HDR master)'); return { path: out, report: null, reused: false, dryRun: true }; }
  const report = await hdrMerge(ctx, { long, short, out, params });
  fs.writeFileSync(side, JSON.stringify({ key, report, createdAt: new Date().toISOString() }, null, 2));
  log(hdrMergeReport(report));
  return { path: out, report, reused: false };
}
