// ============================================================================
// Bright-star halos (2026-11-23, NGC2024 run 97032a17: Alnitak a featureless white disc, critic "blown out").
//
// The raws clip only Alnitak's core (linear master: flat top ~950 px, r ~17 px). Two pipeline steps grew it:
//  1. stretch_stars applies the same 4 x MTF(0.25) to every star. That curve lifts faint stars, but it multiplies
//     Alnitak's real optical halo (linear 0.08 of white at r=30, 0.015 at r=60) to 0.83 / 0.57, so the star layer
//     alone was >= 0.8 out to r=34.
//  2. StarXTerminator leaves a ring (bright annulus r ~45-60, cyan rim) in the STARLESS layer around a star this
//     big; every later lift brightened it into a flat grey disc (~0.54) of r ~65.
//
// Fix, both keyed to a weight map built from the LINEAR star layer: luminance blurred at sigma 25 px, relative to
// the layer's brightest pixel. A normal saturated star (FWHM ~6 px) blurs to ~1% of white; Alnitak 18%, the next
// brightest star on the NGC2024 frame 3.3%. core = ramp(blur, t0, t1); W = soften(circular grey dilation of core) so
// each star's weight covers its whole halo at the star's own strength (a weight confined to the core left a bright
// ring at r 45-60; a blur-spread core diluted the medium M45 stars to W 0.2-0.6, leaving bright halo discs).
//  - stretch_stars: out = (1-W) * MTF^n(x) + W * logCurve(x) (slope-matched, see below). Same white point, and stars
//    outside any footprint are bit-identical (NGC2024: max change 0.0045 more than 250 px from Alnitak).
//  - prep: inside footprint F (own stricter core fillT0-fillT1: only the biggest stars leave an SXT ring) the linear
//    starless image is replaced by its own surroundings (normalized convolution: blur(S*(1-F)) / blur(1-F)) plus its
//    own high-pass below fillTexture px, so grain and fine nebula survive (M45 run 7ffae97f, flat fill: critic
//    "flat, smooth halo discs ... like an artificial ring-fill").
// Result on NGC2024 (same agent curves): r(L >= 0.8) 38 -> 5 px; no disc, no ring.
// ============================================================================

export const BRIGHT_STAR_HALO_DEFAULTS = {
  sigma: 25,          // px, detection blur on the linear star luminance
  t0: 0.025,          // blurred flux / brightest pixel where the core ramp starts (normal saturated star ~0.01)
  t1: 0.10,           // ... and reaches 1
  dilate: 60,         // px, the core is dilated this far so its weight covers the halo at full strength
  soften: 20,         // px, Gaussian blur on the dilated core (soft footprint edge)
  // Inside the footprint the star layer gets a log curve ln(1+a x)/ln(1+a) whose slope at 0 equals the full MTF
  // stretch: faint halo tails come out the same, so the footprint edge cannot ring (a 2-pass MTF there left a dark
  // moat at r 60-90 and a brighter 4-pass tail outside it on Alnitak), while halo levels are compressed
  // (0.25 x 4: 0.01 -> 0.29 instead of 0.50, 0.05 -> 0.53 instead of 0.85).
  // logAScale < 1 trades a little faint-end match for more compression: slope-matched (a=504) left Alcyone's SXT
  // shell (linear 0.046 at r=45) a 0.5 disc; a x 0.2 (~100) gives a compact glow and Alnitak's tail rises only 0.003
  // where the footprint ends (r 90 -> 130).
  logAScale: 0.2,
  // Starless fill: SXT leaves a ring only around the very biggest stars (M45: Alcyone 0.113 clear ring, the next star
  // 0.076 a faint smudge, Merope 0.058 clean nebula), so the fill has its own, stricter core and a tighter footprint.
  fillT0: 0.08,       // blurred flux / brightest pixel where the fill core starts ...
  fillT1: 0.11,       // ... and reaches 1
  fillDilate: 50,     // px, fill footprint radius beyond the core (Alnitak ring r 45-60)
  fillSoften: 10,     // px
  fillLow: 0.30,      // footprint weight where the fill starts ...
  fillHigh: 0.70,     // ... and is complete
  fillSigma: 50,      // px, normalized-convolution blur for the fill
  fillTexture: 4,     // px, the starless high-pass below this scale is kept (grain + fine nebula), 0 = flat fill
  minWeight: 0.05,    // below this weight maximum nothing is changed
};

const num = (v) => Number(v).toFixed(6);

/**
 * PJSR that creates mono window `weightId` (W in [0,1]) from the LINEAR star view `starsId`, plus `${weightId}_core`
 * stays closed. Defines no globals other than the window. Sets var __bshMax / __bshMean for the caller.
 * The caller puts it inside a function: its pixel loops are some 200x slower outside one.
 */
export function haloWeightPjsr(starsId, weightId, o = {}) {
  const p = { ...BRIGHT_STAR_HALO_DEFAULTS, ...o };
  return `
var __bshSw = ImageWindow.windowById('${starsId}');
if (__bshSw.isNull) throw new Error('bright-star halo: view not found: ${starsId}');
var __bshOld = ImageWindow.windowById('${weightId}'); if (!__bshOld.isNull) __bshOld.forceClose();
var __bshIm = __bshSw.mainView.image;
var __bshWw = new ImageWindow(__bshIm.width, __bshIm.height, 1, 32, true, false, '${weightId}');
var __bshWv = __bshWw.mainView;
function __bshPx(e) { var P = new PixelMath; P.expression = e; P.useSingleExpression = true; P.createNewImage = false; P.use64BitWorkingImage = true; P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1; if (!P.executeOn(__bshWv)) throw new Error('bright-star halo: PixelMath rejected: ' + e); }
function __bshCv(s) { var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = s; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(__bshWv); }
__bshPx(__bshIm.isColor ? '0.2126*${starsId}[0]+0.7152*${starsId}[1]+0.0722*${starsId}[2]' : '${starsId}');
var __bshRef = Math.max(__bshWv.image.maximum(), 1e-6);
__bshCv(${p.sigma});
__bshPx('max(0, min(1, ($T/' + __bshRef + ' - ${num(p.t0)}) / (${num(p.t1)} - ${num(p.t0)})))');
var __bshCoreMax = __bshWv.image.maximum();
if (__bshCoreMax > 0) {
  // Circular grey dilation by ${p.dilate} px on a 4x-downsampled grid (MorphologicalTransformation grows only 1 px
  // per pass with a square kernel): every core cell stamps its value over a disc; max wins.
  var __bI = __bshWv.image, __bW = __bI.width, __bH = __bI.height, __bA = new Float32Array(__bW * __bH);
  __bI.getSamples(__bA, new Rect(0, 0, __bW, __bH), 0);
  var __bq = 4, __gw = Math.ceil(__bW / __bq), __gh = Math.ceil(__bH / __bq), __g = new Float32Array(__gw * __gh), __o = new Float32Array(__gw * __gh);
  for (var y = 0; y < __bH; y++) for (var x = 0; x < __bW; x++) { var v = __bA[y * __bW + x], gi = ((y / __bq) | 0) * __gw + ((x / __bq) | 0); if (v > __g[gi]) __g[gi] = v; }
  var __R = Math.max(1, Math.round(${p.dilate} / __bq)), __disc = [];
  for (var dy = -__R; dy <= __R; dy++) for (var dx = -__R; dx <= __R; dx++) if (dx * dx + dy * dy <= __R * __R) __disc.push([dx, dy]);
  for (var gy = 0; gy < __gh; gy++) for (var gx = 0; gx < __gw; gx++) { var c = __g[gy * __gw + gx]; if (c <= 0) continue;
    for (var d = 0; d < __disc.length; d++) { var xx = gx + __disc[d][0], yy = gy + __disc[d][1]; if (xx < 0 || yy < 0 || xx >= __gw || yy >= __gh) continue; var k = yy * __gw + xx; if (c > __o[k]) __o[k] = c; } }
  for (var y = 0; y < __bH; y++) for (var x = 0; x < __bW; x++) __bA[y * __bW + x] = __o[((y / __bq) | 0) * __gw + ((x / __bq) | 0)];
  __bshWv.beginProcess(); __bI.setSamples(__bA, new Rect(0, 0, __bW, __bH), 0); __bshWv.endProcess();
  __bshCv(${p.soften});
}
var __bshMax = __bshWv.image.maximum(), __bshMean = __bshWv.image.mean();
`;
}

/** MTF value after n passes (pure; mirrors the PixelMath stretch). */
export function mtfN(x, m, n) {
  for (let i = 0; i < n; i++) x = ((1 - m) * x) / ((1 - 2 * m) * x + m);
  return x;
}

/** a such that ln(1+a x)/ln(1+a) has the slope ((1-m)/m)^n of n MTF passes at x=0 (bisection; pure). */
export function logCurveA(m, n) {
  const target = Math.pow((1 - m) / m, n);
  if (!(target > 1)) return 1e-6;
  let lo = 1e-6, hi = 1e9;
  for (let i = 0; i < 200; i++) { const mid = Math.sqrt(lo * hi); if (mid / Math.log1p(mid) < target) lo = mid; else hi = mid; }
  return Math.sqrt(lo * hi);
}

export const logCurve = (x, a) => Math.log1p(a * x) / Math.log1p(a);

/** Star value after the halo-aware stretch for a linear x and weight w (pure; documents the blend). */
export function haloAwareValue(x, w, m, n, logAScale = BRIGHT_STAR_HALO_DEFAULTS.logAScale) {
  return (1 - w) * mtfN(x, m, n) + w * logCurve(x, logCurveA(m, n) * logAScale);
}

/**
 * PJSR body for stretch_stars after the background clip: runs `iterations` MTF passes on view `v` (already in scope
 * as a View), and when a bright-star footprint exists blends in a slope-matched log-curve copy through the weight map.
 * Leaves `var __bsh = {...}` with the report.
 */
export function haloAwareStretchPjsr(viewId, midtone, iterations, o = {}) {
  const p = { ...BRIGHT_STAR_HALO_DEFAULTS, ...o };
  const a = p.logA ?? logCurveA(midtone, iterations) * p.logAScale;
  const wId = `${viewId}__bshw`, gId = `${viewId}__bshg`;
  return `
${haloWeightPjsr(viewId, wId, p)}
var __bsh = { applied: false, weightMax: __bshMax, weightMean: __bshMean, logA: ${a.toFixed(3)} };
function __bshMtf(view, n) {
  var m = ${num(midtone)};
  var e = '(' + (1 - m).toFixed(6) + '*$T)/((' + (1 - 2 * m).toFixed(6) + ')*$T+' + m.toFixed(6) + ')';
  for (var i = 0; i < n; i++) { var P = new PixelMath; P.expression = e; P.useSingleExpression = true; P.createNewImage = false; P.use64BitWorkingImage = true; P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1; P.executeOn(view); processEvents(); }
}
var __bshDo = __bshMax >= ${num(p.minWeight)} && ${iterations} > 1;
var __bshGw = null;
if (__bshDo) {
  var __bshSrc = ImageWindow.windowById('${viewId}').mainView;
  var __bshOldG = ImageWindow.windowById('${gId}'); if (!__bshOldG.isNull) __bshOldG.forceClose();
  __bshGw = new ImageWindow(__bshSrc.image.width, __bshSrc.image.height, __bshSrc.image.numberOfChannels, 32, true, __bshSrc.image.isColor, '${gId}');
  __bshGw.mainView.beginProcess(); __bshGw.mainView.image.assign(__bshSrc.image); __bshGw.mainView.endProcess();
  var PL = new PixelMath; PL.expression = 'ln(1+${a.toFixed(6)}*$T)/${Math.log1p(a).toFixed(9)}'; PL.useSingleExpression = true; PL.createNewImage = false;
  PL.use64BitWorkingImage = true; PL.truncate = true; PL.truncateLower = 0; PL.truncateUpper = 1;
  if (!PL.executeOn(__bshGw.mainView)) throw new Error('bright-star halo: log curve rejected');
}
__bshMtf(ImageWindow.windowById('${viewId}').mainView, ${iterations});
if (__bshDo) {
  var PB = new PixelMath; PB.expression = '(1-${wId})*$T + ${wId}*${gId}'; PB.useSingleExpression = true; PB.createNewImage = false;
  PB.use64BitWorkingImage = true; PB.truncate = true; PB.truncateLower = 0; PB.truncateUpper = 1;
  if (!PB.executeOn(ImageWindow.windowById('${viewId}').mainView)) throw new Error('bright-star halo: blend rejected');
  __bshGw.forceClose();
  __bsh.applied = true;
}
__bshWw.forceClose();
`;
}

/**
 * PJSR: replace the SXT residual inside bright-star footprints of the LINEAR starless view `starlessId`, using the
 * LINEAR star view `starsId`. `exclude` = [x0,y0,x1,y1] boxes (e.g. a sensor-clipped nebula core) kept untouched.
 */
export function fillBrightStarResidualsPjsr(starlessId, starsId, o = {}, exclude = []) {
  const p = { ...BRIGHT_STAR_HALO_DEFAULTS, ...o };
  const fId = `${starlessId}__bshf`, nId = `${starlessId}__bshn`, dId = `${starlessId}__bshd`;
  const ex = exclude.filter(b => Array.isArray(b) && b.length === 4).map(b => b.map(v => Math.round(v)));
  return `
(function () {
${haloWeightPjsr(starsId, fId, { ...p, t0: p.fillT0, t1: p.fillT1, dilate: p.fillDilate, soften: p.fillSoften })}
var __bshRes = { applied: false, weightMax: __bshMax, footprintPx: 0, excluded: ${ex.length} };
if (__bshMax >= ${num(p.minWeight)}) {
  __bshPx('max(0, min(1, ($T - ${num(p.fillLow)}) / (${num(p.fillHigh)} - ${num(p.fillLow)})))');
  var __bshEx = ${JSON.stringify(ex)};
  if (__bshEx.length) {
    var fim = __bshWv.image; __bshWv.beginProcess();
    for (var b = 0; b < __bshEx.length; b++) { var e = __bshEx[b]; fim.fill(0, new Rect(Math.max(0, e[0]), Math.max(0, e[1]), Math.min(fim.width, e[2]), Math.min(fim.height, e[3]))); }
    __bshWv.endProcess();
  }
  var __bshFp = 0, __fi = __bshWv.image;
  for (var y = 0; y < __fi.height; y += 2) for (var x = 0; x < __fi.width; x += 2) if (__fi.sample(x, y) > 0.5) __bshFp += 4;
  __bshRes.footprintPx = __bshFp;
  if (__bshFp > 0) {
    var tw = ImageWindow.windowById('${starlessId}'); if (tw.isNull) throw new Error('bright-star fill: view not found: ${starlessId}');
    var ti = tw.mainView.image, nc = ti.numberOfChannels;
    function __mk(id, n) { var o2 = ImageWindow.windowById(id); if (!o2.isNull) o2.forceClose(); return new ImageWindow(ti.width, ti.height, n, 32, true, n > 1, id); }
    function __pm(v, e) { var P = new PixelMath; P.expression = e; P.useSingleExpression = true; P.createNewImage = false; P.use64BitWorkingImage = true; P.truncate = false; if (!P.executeOn(v)) throw new Error('bright-star fill: PixelMath rejected: ' + e); }
    function __cv(v) { var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${p.fillSigma}; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(v); }
    var nw = __mk('${nId}', nc), dw = __mk('${dId}', 1);
    __pm(nw.mainView, '${starlessId}*(1-${fId})'); __cv(nw.mainView);
    __pm(dw.mainView, '1-${fId}'); __cv(dw.mainView);
    var __tex = '0';${p.fillTexture > 0 ? `
    var hw = __mk('${starlessId}__bsht', nc); __pm(hw.mainView, '${starlessId}');
    var CH = new Convolution; CH.mode = Convolution.prototype.Parametric; CH.sigma = ${p.fillTexture}; CH.shape = 2; CH.aspectRatio = 1; CH.rotationAngle = 0; CH.executeOn(hw.mainView);
    __pm(hw.mainView, '${starlessId}-$T'); __tex = '${starlessId}__bsht';` : ''}
    var PF = new PixelMath; PF.expression = '$T*(1-${fId}) + ${fId}*(${nId}/max(${dId},0.02) + ' + __tex + ')'; PF.useSingleExpression = true; PF.createNewImage = false;
    PF.use64BitWorkingImage = true; PF.truncate = true; PF.truncateLower = 0; PF.truncateUpper = 1;
    if (!PF.executeOn(tw.mainView)) throw new Error('bright-star fill: blend rejected');
    nw.forceClose(); dw.forceClose(); if (__tex !== '0') ImageWindow.windowById(__tex).forceClose();
    __bshRes.applied = true;
  }
}
__bshWw.forceClose();
return JSON.stringify(__bshRes);
})();
`;
}

/** Run the starless fill. Returns { applied, weightMax, footprintPx, excluded }. */
export async function fillBrightStarResiduals(ctx, starlessId, starsId, opts = {}, exclude = []) {
  const r = await ctx.pjsr(fillBrightStarResidualsPjsr(starlessId, starsId, opts, exclude));
  if (r.status === 'error') throw new Error(`fillBrightStarResiduals(${starlessId}): ${r.error?.message}`);
  return JSON.parse(r.outputs?.consoleOutput || '{}');
}

export function brightStarFillReport(id, r) {
  if (!r?.applied) return `  Bright-star residual fill ${id}: none (halo weight max ${(r?.weightMax ?? 0).toFixed(2)}${r?.excluded ? `, ${r.excluded} excluded box` : ''})`;
  return `  Bright-star residual fill ${id}: ${r.footprintPx} px replaced from surroundings (halo weight max ${r.weightMax.toFixed(2)}${r.excluded ? `, ${r.excluded} excluded box` : ''})`;
}
