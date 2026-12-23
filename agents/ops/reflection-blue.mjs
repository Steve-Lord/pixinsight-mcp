// ============================================================================
// Blue-reflection hue correction on LINEAR data, after SPCC (2026-11-21, M45 Pleiades, Canon full-spectrum DSLR).
//
// SPCC with the Canon Full Spectrum curves left the Pleiades reflection nebula cyan: linear R:G:B 0.49:0.86:1.00,
// hue ~195 deg (reflection nebulae lit by B stars usually render ~210-220 deg). Adding any broadband filter curve
// moved it <= 1 deg (SPCC normalises on the stars), so this is a per-image correction, not a calibration setting.
//
// Measures the median sky-subtracted colour of the BRIGHTER bluish nebula pixels (B the largest channel, above sky +
// sigmaMin sigma; M45: the faint outskirts read 202 deg, the visible nebula 195 deg),
// and if its hue is below `minHue`, scales down the green EXCESS in bluish pixels only:
//   w  = clamp(2 * (B' - R') / B', 0, 1), X' = X - skyX  (0 for neutral sky / white or red stars, 1 for blue nebula)
//   G' = G - k * w * max(0, G - skyG)
// with k chosen so the median nebula pixel lands on `targetHue`, capped at `maxK`. Red/neutral pixels are untouched.
// ============================================================================

export const REFLECTION_BLUE_DEFAULTS = { targetHue: 212, minHue: 205, maxK: 0.30, minPixels: 2000, sigmaMin: 10 };

/** Hue (deg) of an RGB excess triple, same convention as the measurements in processing-knowledge. Pure. */
export function hueOf([r, g, b]) {
  return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI + 360) % 360;
}

/** Green value (relative to b) that puts (r, g, b) on hue `h` (deg), r and b fixed. Pure. */
export function greenForHue(r, b, h) {
  const t = Math.tan(h * Math.PI / 180);
  return (t * (2 * r - b) + Math.sqrt(3) * b) / (Math.sqrt(3) + t);
}

/** Correction factor k for a measured median excess colour. Returns { k, hueBefore, hueAfter } (k 0 = no change). Pure. */
export function reflectionBlueK(rgb, { targetHue = REFLECTION_BLUE_DEFAULTS.targetHue, minHue = REFLECTION_BLUE_DEFAULTS.minHue, maxK = REFLECTION_BLUE_DEFAULTS.maxK } = {}) {
  const [r, g, b] = rgb;
  const hueBefore = hueOf(rgb);
  if (!(b > 0) || !(b >= g) || !(b >= r) || hueBefore >= minHue || hueBefore < 150) return { k: 0, hueBefore, hueAfter: hueBefore };
  const gT = greenForHue(r, b, targetHue);
  let k = g > 0 ? (g - gT) / g : 0;
  k = Math.max(0, Math.min(maxK, k));
  return { k, hueBefore, hueAfter: hueOf([r, g * (1 - k), b]) };
}

/** PJSR: sky level per channel + median excess colour of bluish nebula pixels on viewId. */
export function reflectionBlueMeasurePjsr(viewId, sigmaMin = REFLECTION_BLUE_DEFAULTS.sigmaMin) {
  return `
(function () {   // loops outside a function are some 200x slower
var w = ImageWindow.windowById('${viewId}');
if (w.isNull) throw new Error('reflectionBlue: view not found: ${viewId}');
var img = w.mainView.image, W = img.width, H = img.height;
if (img.numberOfChannels < 3) throw new Error('reflectionBlue: colour image required');
var rect = new Rect(0, 0, W, H), N = W * H, px = [];
for (var c = 0; c < 3; c++) { px[c] = new Float32Array(N); img.getSamples(px[c], rect, c); }
function med(a) { a.sort(function (p, q) { return p - q; }); return a.length ? a[a.length >> 1] : 0; }
var sky = [], sig = [];
for (var c = 0; c < 3; c++) {
  var s = []; for (var i = 0; i < N; i += 53) s.push(px[c][i]);
  var m = med(s.slice()), d = []; for (var i = 0; i < s.length; i++) d.push(Math.abs(s[i] - m));
  sky.push(m); sig.push(1.4826 * med(d));
}
var R = [], G = [], B = [];
for (var i = 0; i < N; i += 7) {
  var r = px[0][i] - sky[0], g = px[1][i] - sky[1], b = px[2][i] - sky[2];
  if (b > ${sigmaMin} * sig[2] && b > r && b >= g && px[2][i] < 0.9) { R.push(r); G.push(g); B.push(b); }
}
return JSON.stringify({ sky: sky, sigma: sig, n: R.length, rgb: [med(R), med(G), med(B)] });
})();`;
}

/** PJSR: apply the correction with factor k; sky = [R, G, B] sky levels (the weight uses sky-subtracted values). */
export function reflectionBlueApplyPjsr(viewId, k, sky) {
  const [sr, sg, sb] = sky.map(v => v.toFixed(8));
  return `
var P = new PixelMath; P.useSingleExpression = false;
P.expression = '$T[0]';
P.expression1 = 'eb = max($T[2]-${sb}, 0); w = iif(eb > 0, max(0, min(1, 2*(eb - max($T[0]-${sr}, 0))/max(eb, 0.000001))), 0); $T[1] - ${k.toFixed(4)}*w*max(0, $T[1]-${sg})';
P.expression2 = '$T[2]';
P.symbols = 'eb, w'; P.createNewImage = false; P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
P.executeOn(ImageWindow.windowById('${viewId}').mainView);
'ok';`;
}

/** Measure and, if the reflection nebula reads cyan, correct it. Returns a result object for logging. */
export async function correctReflectionBlue(ctx, viewId, opts = {}) {
  const o = { ...REFLECTION_BLUE_DEFAULTS, ...opts };
  const r = await ctx.pjsr(reflectionBlueMeasurePjsr(viewId, o.sigmaMin));
  if (r.status === 'error') throw new Error(`reflectionBlue(${viewId}): ${r.error?.message || r.error}`);
  const m = JSON.parse(r.outputs?.consoleOutput || '{}');
  if (!(m.n >= o.minPixels)) return { applied: false, reason: `only ${m.n} bluish nebula pixels`, ...m };
  const res = reflectionBlueK(m.rgb, o);
  if (res.k <= 0.005) return { applied: false, reason: `hue ${res.hueBefore.toFixed(0)} deg already >= ${o.minHue}`, ...m, ...res };
  const a = await ctx.pjsr(reflectionBlueApplyPjsr(viewId, res.k, m.sky));
  if (a.status === 'error') throw new Error(`reflectionBlue apply(${viewId}): ${a.error?.message || a.error}`);
  return { applied: true, ...m, ...res };
}

/** One log line for a correctReflectionBlue result. */
export function reflectionBlueReport(viewId, res) {
  const c = (res.rgb || []).map(v => (v / Math.max(...res.rgb)).toFixed(2)).join(':');
  if (!res.applied) return `  Reflection hue ${viewId}: ${res.reason}${c ? ` (nebula ${c})` : ''} -> left`;
  return `  Reflection hue ${viewId}: nebula ${c} hue ${res.hueBefore.toFixed(0)} -> ${res.hueAfter.toFixed(0)} deg (green excess x${(1 - res.k).toFixed(2)} in bluish pixels, n=${res.n})`;
}

// ============================================================================
// Reflection LIFT for emission fields (2026-11-22, M8/M20 8e51e505): the Trifid's blue reflection lobe came out the right
// colour (hue 206 deg) but faint — emission-nebula processing lifts the scene as a whole, which the bright red emission
// dominates. On the LINEAR starless image (after SXT, before the stretch), multiply the sky-subtracted light of bluish
// pixels by `gain`: X' = X + (gain - 1) * w * max(0, X - skyX) for every channel, with the same sky-subtracted weight w as
// above (red/pink emission and neutral sky get w = 0). Skipped when too few bluish nebula pixels exist.
// ============================================================================
export const REFLECTION_LIFT_DEFAULTS = { gain: 2.0, minPixels: 1500, sigmaMin: 5, smoothSigma: 3.0 };

/**
 * PJSR: apply the lift with `gain` and sky = [R, G, B]. The weight and the added light both come from a Gaussian-smoothed
 * copy (sigma `smoothSigma` px): only large-scale nebula light is lifted, so pixel noise is not amplified and the colour
 * weight does not flicker pixel to pixel. 2026-11-23 NGC2024: the per-pixel lift raised grain in Alnitak's blue glow
 * from 0.034 to 0.056 (stretched, 7x7 high-pass std); the user saw it as an overstretched, grainy blue.
 */
export function reflectionLiftPjsr(viewId, gain, sky, smoothSigma = REFLECTION_LIFT_DEFAULTS.smoothSigma) {
  const [sr, sg, sb] = sky.map(v => v.toFixed(8));
  const sm = `${viewId}__liftsm`;
  const w = `eb = max(${sm}[2]-${sb}, 0); w = iif(eb > 0, max(0, min(1, 2*(eb - max(${sm}[0]-${sr}, 0))/max(eb, 0.000001))), 0)`;
  const g = (gain - 1).toFixed(4);
  return `
var src = ImageWindow.windowById('${viewId}'); if (src.isNull) throw new Error('reflectionLift: view not found: ${viewId}');
var old = ImageWindow.windowById('${sm}'); if (!old.isNull) old.forceClose();
var im = src.mainView.image;
var smw = new ImageWindow(im.width, im.height, im.numberOfChannels, 32, true, im.isColor, '${sm}');
smw.mainView.beginProcess(); smw.mainView.image.assign(im); smw.mainView.endProcess();
var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${smoothSigma.toFixed(2)}; C.shape = 2.00; C.aspectRatio = 1.00; C.rotationAngle = 0.00;
C.executeOn(smw.mainView);
var P = new PixelMath; P.useSingleExpression = false;
P.expression = '${w}; $T + ${g}*w*max(0, ${sm}-${sr})';
P.expression1 = '${w}; $T + ${g}*w*max(0, ${sm}-${sg})';
P.expression2 = '${w}; $T + ${g}*w*max(0, ${sm}-${sb})';
P.symbols = 'eb, w'; P.createNewImage = false; P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
var ok = P.executeOn(src.mainView);
smw.forceClose();
if (!ok) throw new Error('reflectionLift: PixelMath failed');
'ok';`;
}

/** Measure bluish nebula on the starless linear view and lift it. Returns a result object for logging. */
export async function liftReflection(ctx, viewId, opts = {}) {
  const o = { ...REFLECTION_LIFT_DEFAULTS, ...opts };
  const r = await ctx.pjsr(reflectionBlueMeasurePjsr(viewId, o.sigmaMin));
  if (r.status === 'error') throw new Error(`reflectionLift(${viewId}): ${r.error?.message || r.error}`);
  const m = JSON.parse(r.outputs?.consoleOutput || '{}');
  if (!(m.n >= o.minPixels)) return { applied: false, reason: `only ${m.n} bluish nebula pixels`, ...m };
  const a = await ctx.pjsr(reflectionLiftPjsr(viewId, o.gain, m.sky, o.smoothSigma));
  if (a.status === 'error') throw new Error(`reflectionLift apply(${viewId}): ${a.error?.message || a.error}`);
  return { applied: true, gain: o.gain, smoothSigma: o.smoothSigma, ...m };
}

export function reflectionLiftReport(viewId, res) {
  const c = (res.rgb || []).length ? res.rgb.map(v => (v / Math.max(...res.rgb)).toFixed(2)).join(':') : '';
  return res.applied
    ? `  Reflection lift ${viewId}: bluish nebula ${c} hue ${hueOf(res.rgb).toFixed(0)} deg, n=${res.n} -> x${res.gain} on the ${res.smoothSigma ?? REFLECTION_LIFT_DEFAULTS.smoothSigma} px-smoothed light (starless, linear)`
    : `  Reflection lift ${viewId}: ${res.reason} -> left`;
}
