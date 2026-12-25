// ============================================================================
// Plate solving: where in the sky does a picture point? The only place that calls PixInsight's ImageSolver (a script
// library compiled into the watcher, see pjsr/pixinsight-mcp-watcher.js; ImageSolver 6.6.1 / PI 1.9.6).
//   SOLVE_FN   PJSR text with __solve(w, hint, factors), for scripts that do more with the window
//   solveView  the same for one open view, from Node
//
// Hints are optional. Without a centre or a scale the solve is blind; that needs the astrometric index file set in the
// Gaia process preferences (gdr3-idx-*.xpsd).
//   - our hint given -> it is marked as trusted (P.userSeed): the standard solve runs, and ImageSolver itself goes on
//     blindly when that finds no match;
//   - no hint, and the image gives none -> cleared. initialize() otherwise brings back centre and scale of the LAST
//     picture solved (IC5146 got M101's centre on 2026-10-30; M101 a 4x wrong scale the day before);
//   - what the image says itself (keywords, an existing solution) is left alone.
// Settings last used in the ImageSolver window do not count (useDefaultSettings), and nothing may open a window: a
// dialog would block the bridge.
// ============================================================================

export const SOLVER_MISSING = 'the ImageSolver library is not compiled into the watcher (MCP_WITH_SOLVER)';

/** For a scale worked out from the header: a binned, drizzled or borrowed picture is off by such steps. */
export const HEADER_FACTORS = [2, 0.5, 4, 0.25];

// hint { ra, dec, scale } in degrees and arcsec/px, each may be null. A scale that finds no match is tried again times
// each of `factors`. Always solves, also a window that has a solution; `solved` is about this attempt.
export const SOLVE_FN = `function __solve(w, hint, factors) {
  if (typeof ImageSolver === 'undefined') return { solved: false, missing: true, tried: [], error: ${JSON.stringify(SOLVER_MISSING)} };
  var had = w.hasAstrometricSolution, centre = hint.ra != null && hint.dec != null && isFinite(hint.ra) && isFinite(hint.dec);
  var scales = hint.scale > 0 ? [hint.scale].concat(factors.map(function (f) { return hint.scale * f; })) : [null], res = { solved: false, tried: [], error: '', had: had };
  for (var k = 0; k < scales.length && !res.solved; k++) {
    var P = new ImageSolver, err = '';
    P.useDefaultSettings = true; P.interactive = false;
    try {
      P.initialize(w);
      if (!P.userSeed) P.userSeed = { coordinates: false, scale: false };
      var own = P.seedFromImage || { coordinates: false, scale: false }, m = P.metadata, c = P.solverCfg;
      if (centre) { m.ra = hint.ra; m.dec = hint.dec; P.userSeed.coordinates = true; } else if (!own.coordinates) { m.ra = null; m.dec = null; }
      if (scales[k]) { m.useFocal = false; m.resolution = scales[k] / 3600; P.userSeed.scale = true; } else if (!own.scale) m.resolution = null;
      c.catalogMode = 2; c.autoMagnitude = true; c.tryExhaustiveInitialAlignment = true; c.distortionCorrection = true;
      c.showStars = false; c.showStarMatches = false; c.showSimplifiedSurfaces = false; c.showDistortion = false; c.generateErrorImg = false; c.generateDistortModel = false;
      P.solveImage(w);
    } catch (e) { err = String(e); }
    res.tried.push(scales[k]);
    res.solved = w.hasAstrometricSolution && (!err || !had);
    res.error = res.solved ? '' : err || 'ImageSolver found no solution';
  }
  return res;
}
`;

const number = v => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
/** A hint as PJSR text; anything that is not a number counts as not given. */
export const hintCode = ({ ra, dec, scale }) => JSON.stringify({ ra: number(ra), dec: number(dec), scale: number(scale) });

/**
 * Solves one open view. With `hintFile` (a master), centre and scale not given are read from the keywords of the view,
 * and what is missing there from that file. Returns { solved, tried, error, hint } and, when so, noView or missing.
 */
export async function solveView(ctx, { view, ra, dec, scale, hintFile = null, factors = [] }) {
  const r = await ctx.pjsr(`${SOLVE_FN}
    function __header(w) { var get = function (n) { for (var i = 0; i < w.keywords.length; i++) if (w.keywords[i].name === n) return parseFloat(String(w.keywords[i].value).replace(/'/g, '')); return NaN; };
      var ra = get('RA'), dec = get('DEC'), fl = get('FOCALLEN'), px = get('XPIXSZ'), centre = ra >= 0 && dec > -91;
      return { ra: centre ? ra : null, dec: centre ? dec : null, scale: fl > 0 && px > 0 ? 206.265 * px / fl : null }; }
    function __fill(h, from) { if (h.ra == null || h.dec == null) { h.ra = from.ra; h.dec = from.dec; } if (!(h.scale > 0)) h.scale = from.scale; }
    var w = ImageWindow.windowById(${JSON.stringify(String(view))}), hint = ${hintCode({ ra, dec, scale })}, file = ${JSON.stringify(hintFile)}, res;
    if (w.isNull) res = { solved: false, noView: true, tried: [], error: 'no such view' };
    else {
      if (file) __fill(hint, __header(w));
      if (file && (hint.ra == null || !(hint.scale > 0)) && File.exists(file)) { var a = ImageWindow.open(file); __fill(hint, __header(a[0])); for (var i = 0; i < a.length; i++) a[i].forceClose(); }
      res = __solve(w, hint, ${JSON.stringify(factors)});
    }
    res.hint = hint; JSON.stringify(res);`);
  try { return JSON.parse(r.outputs.consoleOutput); }
  catch { return { solved: false, tried: [], error: r?.error?.message || r?.message || 'unexpected answer: ' + String(r?.outputs?.consoleOutput).slice(0, 300) }; }
}
