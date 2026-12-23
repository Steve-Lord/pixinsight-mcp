// ============================================================================
// RC-Astro (BlurXTerminator / NoiseXTerminator / StarXTerminator) guards.
//
// When an RC-Astro tool is unlicensed, PixInsight prints
// "*** Error: A license is required to use this software" and executeOn()
// returns FALSE without throwing, so a bare P.executeOn(...) carries on with
// the image untouched (2026-11-20: M42 prep ran with no BXT/NXT/SXT at all and
// its core metrics were measured on an image that still had stars).
//   - rcExec(): checked execute for PJSR snippets (throws on false).
//   - checkRcAstro(): preflight on a tiny synthetic image before any prep work.
// ============================================================================

const RC_HINT = 'Check the RC-Astro license: activate it in PixInsight (tick each product, Apply, "Activated on this computer"), then restart PixInsight.';
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/**
 * PJSR assignments that fully configure the NoiseXTerminator instance held in PJSR variable `v`.
 *
 * Every strength dial, both separation switches, iterations, detail and overlap are always set, because
 * (tested 2026-12-05, RC-Astro 2.6.x):
 *   - a fresh NoiseXTerminator instance inherits the settings of the LAST run, GUI or script, not factory defaults;
 *   - which dial is live depends on the switches: no separation -> denoise; colour -> denoise_intensity +
 *     denoise_color; frequency -> denoise_high_freq + denoise_low_freq; both -> denoise_intensity_high_freq,
 *     denoise_intensity_low_freq, denoise_color_high_freq, denoise_color_low_freq.
 * So a call that set only `denoise` ran at whatever intensity the last colour-separated run left (0.9 seen).
 * Values are pasted in as PJSR source: pass numbers, or a string naming a PJSR variable.
 *
 * @param {string} v PJSR variable name, e.g. 'P'
 * @param {{denoise:number|string, detail?:number|string, iterations?:number, colorSeparation?:boolean,
 *          frequencySeparation?:boolean, denoiseLf?:number|string, denoiseColor?:number|string,
 *          denoiseLfColor?:number|string, frequencyScale?:number|string, overlap?:number|string}} o
 *   denoise is the (high-frequency) luminance strength; denoiseLf the low-frequency one (frequency separation);
 *   denoiseColor / denoiseLfColor the chroma strengths (colour separation). Unset dials follow denoise.
 */
export function nxtSettings(v, o = {}) {
  if (o.denoise === undefined || o.denoise === null) throw new Error('nxtSettings: denoise is required');
  const d = o.denoise;
  const lf = o.denoiseLf ?? d;
  const col = o.denoiseColor ?? d;
  const lfCol = o.denoiseLfColor ?? col;
  return [
    ['enable_color_separation', !!o.colorSeparation], ['enable_frequency_separation', !!o.frequencySeparation],
    ['denoise', d], ['denoise_intensity', d], ['denoise_color', col],
    ['denoise_high_freq', d], ['denoise_low_freq', lf],
    ['denoise_intensity_high_freq', d], ['denoise_intensity_low_freq', lf],
    ['denoise_color_high_freq', col], ['denoise_color_low_freq', lfCol],
    ['frequency_scale', o.frequencyScale ?? 5.0], ['iterations', o.iterations ?? 1],
    ['detail', o.detail ?? 0.15], ['overlap', o.overlap ?? 0.20],
  ].map(([k, x]) => `${v}.${k}=${x};`).join('');
}

/** Highest sharpen_stars BlurXTerminator accepts (RC-Astro 2.6.x; a higher value is a PJSR error). */
export const BXT_SHARPEN_STARS_MAX = 0.7;

/**
 * PJSR assignments that fully configure the BlurXTerminator instance held in PJSR variable `v`.
 *
 * Every parameter is always set, because (tested 2026-12-05, RC-Astro 2.6.x) a fresh BlurXTerminator instance inherits the
 * LAST run's settings, and names PixInsight does not know are silently ignored: camelCase sharpenStars and
 * sharpen_stellar left the output byte-identical, and sharpenStars / correctOnly / adjustStarHalos /
 * sharpenNonstellar / nonstellar_then_stellar / AI / AI_file / device are not in the process's parameter list,
 * so calls using them ran at the previous run's settings.
 * Real names: correct_only, sharpen_stars (0..0.7), adjust_star_halos (adjust_halos is a working alias),
 * sharpen_nonstellar, auto_nonstellar_psf, nonstellar_diameter (manual PSF FWHM px, used when auto is off),
 * lunar_planetary, overlap. Values are pasted in as PJSR source (numbers, or a string naming a PJSR variable).
 *
 * @param {string} v PJSR variable name, e.g. 'P'
 * @param {{correctOnly?:boolean, sharpenStars?:number|string, adjustStarHalos?:number|string,
 *          sharpenNonstellar?:number|string, autoNonstellarPsf?:boolean, nonstellarDiameter?:number|string,
 *          overlap?:number|string}} o  defaults: false, 0.25, 0, 0.5, true, 0, 0.20
 */
export function bxtSettings(v, o = {}) {
  const stars = o.sharpenStars ?? 0.25;
  if (typeof stars === 'number' && (stars < 0 || stars > BXT_SHARPEN_STARS_MAX)) {
    throw new Error(`bxtSettings: sharpen_stars ${stars} is outside 0..${BXT_SHARPEN_STARS_MAX}`);
  }
  return [
    ['correct_only', !!o.correctOnly], ['sharpen_stars', stars], ['adjust_star_halos', o.adjustStarHalos ?? 0.0],
    ['sharpen_nonstellar', o.sharpenNonstellar ?? 0.5], ['auto_nonstellar_psf', o.autoNonstellarPsf ?? true],
    ['nonstellar_diameter', o.nonstellarDiameter ?? 0.0], ['lunar_planetary', !!o.lunarPlanetary], ['overlap', o.overlap ?? 0.20],
  ].map(([k, x]) => `${v}.${k}=${x};`).join('');
}

/** PJSR: execute process variable P on viewExpr; throw (naming the step) when PixInsight rejects it. */
export function rcExec(viewExpr, label) {
  return `if (!P.executeOn(${viewExpr})) throw new Error('${esc(label)} failed: executeOn returned false. ${esc(RC_HINT)}');`;
}

/**
 * PJSR: one BlurXTerminator pass on a view, with the settings of bxtSettings().
 *
 * enlarged: work on a copy enlarged 2x, reduce it to the old size and write the pixels back. Off unless a config asks for
 * it: on a single sharp night BXT made stars 18 % smaller this way, in the real preparation it gained nothing on average
 * (2026-12-23, see xterminator-tools.md).
 * The image is never resized itself, so it keeps its plate solution. Both filters are chosen for their places: Resample
 * lines up pixel centres, so Lanczos3 leaves every old pixel as it was and Mitchell-Netravali puts the stars back within
 * 0.002 px. IntegerResample averages instead and moves the image 0.22 px; Catmull-Rom leaves stars only 1.06 px wide.
 */
export function bxtPjsr(viewId, settings, { enlarged = false } = {}) {
  const label = `BXT on ${viewId}`;
  const pass = id => `
    var P=new BlurXTerminator;
    ${bxtSettings('P', settings)}
    ${rcExec(`ImageWindow.windowById('${id}').mainView`, label)}
  `;
  if (!enlarged) return pass(viewId);
  const resize = (factor, filter) => `
      var R=new Resample;R.mode=Resample.RelativeDimensions;R.absoluteMode=Resample.ForceWidthAndHeight;
      R.xSize=${factor};R.ySize=${factor};R.interpolation=Resample.${filter};R.clampingThreshold=0.3;
      if(!R.executeOn(big.mainView)) throw new Error('${esc(label)}: resizing by ${factor} failed');`;
  return `(function(){
    var src=ImageWindow.windowById('${viewId}').mainView, W=src.image.width, H=src.image.height;
    var old=ImageWindow.windowById('bxt_enlarged'); if(!old.isNull) old.forceClose();
    var big=new ImageWindow(W,H,src.image.numberOfChannels,32,true,src.image.isColor,'bxt_enlarged');
    try{
      big.mainView.beginProcess(); big.mainView.image.assign(src.image); big.mainView.endProcess();
      ${resize(2, 'Lanczos3')}
      ${pass('bxt_enlarged')}
      ${resize(0.5, 'MitchellNetravaliFilter')}
      var b=big.mainView.image;
      if(b.width!==W||b.height!==H) throw new Error('${esc(label)}: the reduced copy is '+b.width+'x'+b.height+', not '+W+'x'+H);
      src.beginProcess(); src.image.assign(b); src.endProcess();
    } finally { big.forceClose(); }
  })();`;
}

/**
 * PJSR: run BXT (correct only), NXT and SXT on a 256x256 synthetic star field, capture each tool's console
 * error line, close everything it opened, and return JSON {BXT:{ok,msg},NXT:{...},SXT:{...}}.
 */
export function rcPreflightPjsr() {
  return `(function(){
  var before = {}; var ws0 = ImageWindow.windows; for (var i = 0; i < ws0.length; i++) before[ws0[i].mainView.id] = true;
  var out = {};
  try {
  var W = new ImageWindow(256, 256, 3, 32, true, true, '__rc_preflight');
  var v = W.mainView; v.beginProcess();
  var img = v.image; img.fill(0.02);
  var stars = [[60,70],[180,40],[128,128],[40,200],[210,190],[100,230]];
  for (var s = 0; s < stars.length; s++) for (var dy = -6; dy <= 6; dy++) for (var dx = -6; dx <= 6; dx++) {
    var x = stars[s][0] + dx, y = stars[s][1] + dy, val = 0.02 + 0.6 * Math.exp(-(dx*dx + dy*dy) / 4.5);
    for (var c = 0; c < 3; c++) img.setSample(val + 0.002 * Math.random(), x, y, c);
  }
  v.endProcess();
  var tests = [
    ['BXT', function(){ var P = new BlurXTerminator; ${bxtSettings('P', { correctOnly: true })} return P.executeOn(v); }],
    ['NXT', function(){ var P = new NoiseXTerminator; ${nxtSettings('P', { denoise: 0.3 })} return P.executeOn(v); }],
    ['SXT', function(){ var P = new StarXTerminator; P.stars = true; P.unscreen = false; P.overlap = 0.2; return P.executeOn(v); }]];
  for (var t = 0; t < tests.length; t++) {
    var log = File.systemTempDirectory + '/rc-preflight-' + tests[t][0] + '.log', ok = false, msg = '';
    try { console.beginLog(log); } catch (e) {}
    try { ok = !!tests[t][1](); } catch (e) { msg = String(e); }
    try { console.endLog(); } catch (e) {}
    if (!ok && !msg) { try { var ls = File.readLines(log); for (var k = 0; k < ls.length; k++) if (/error|licen|trial/i.test(ls[k])) { msg = ls[k].replace(/\\x1b\\[[0-9;]*m/g, '').replace(/^\\[[^\\]]*\\]\\s*/, '').trim(); break; } } catch (e) {} }
    try { File.remove(log); } catch (e) {}
    out[tests[t][0]] = { ok: ok, msg: msg };
  }
  } finally {
    var ws = ImageWindow.windows; for (var j = 0; j < ws.length; j++) if (!before[ws[j].mainView.id]) ws[j].forceClose();
  }
  return JSON.stringify(out);
})();`;
}

/** Parse the preflight's console output. Anything unreadable counts as failed (never a silent pass). */
export function parseRcPreflight(text) {
  let j = null;
  try { j = JSON.parse(String(text || '').trim()); } catch { /* unreadable */ }
  const failed = [];
  for (const tool of ['BXT', 'NXT', 'SXT']) {
    const r = j?.[tool];
    if (!r?.ok) failed.push({ tool, msg: r ? (r.msg || 'executeOn returned false') : 'no result from the preflight' });
  }
  const message = failed.length
    ? `RC-Astro preflight failed: ${failed.map(f => `${f.tool}: ${f.msg}`).join('; ')}. ${RC_HINT}`
    : 'RC-Astro preflight: BXT, NXT and SXT OK';
  return { failed, message };
}

/** Run the preflight through the bridge; throws a clear error when any tool fails. */
export async function checkRcAstro(ctx, log = () => {}) {
  const r = await ctx.pjsr(rcPreflightPjsr());
  const out = r.status === 'error' ? '' : (r.outputs?.consoleOutput ?? '');
  const res = parseRcPreflight(out);
  if (r.status === 'error') res.message += ` (bridge error: ${r.error?.message || 'unknown'})`;
  if (res.failed.length) throw new Error(res.message);
  log(`[PREP] ${res.message}`);
  return res;
}
