// The PixInsight side of the stretches worked out from the image (agents/llm/stretch-plan.mjs): measure the blocks, clean, apply.
import { nxtSettings, rcExec } from './rc-astro.mjs';
import { ghsApplyPasses } from './galaxy-finish.mjs';
import { cloneImage } from './image-mgmt.mjs';
import { EASE, coreShare, curveOf } from '../llm/stretch-plan.mjs';

/**
 * ES5 function blockRows(read, w, h, channels, max): rows of the lattice of 16 px blocks, at most `max` of them.
 * read(c, x, y, bw, bh) gives the samples of a rectangle. Colour: [r, g, b, spread, grain], one channel: [value, spread, grain];
 * medians per channel, spread = standard deviation of the brightness, grain = its finest noise (3x3 Laplacian, 1.4826 x median).
 * Blocks with an empty pixel (outside the picture) are left out.
 */
export const BLOCK_ROWS = `function blockRows(read, w, h, channels, max) {
  var B = 16, nx = Math.floor(w / B), ny = Math.floor(h / B), step = Math.max(1, Math.ceil(Math.sqrt(nx * ny / max))), out = [], K = channels < 3 ? [1] : [0.2126, 0.7152, 0.0722], n = B * B, m = (B - 2) * (B - 2);
  var L = new Float64Array(n), lap = new Float64Array(m), one = new Float64Array(n);
  function mid(a) { a.sort(); var k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; }
  function sig(v) { return +v.toPrecision(5); }
  for (var j = step >> 1; j < ny; j += step) {
    var strips = []; for (var c = 0; c < K.length; c++) strips.push(read(c, 0, j * B, nx * B, B));
    for (var i = step >> 1; i < nx; i += step) {
      var row = [], x0 = i * B, W = nx * B, low = 1, s = 0, s2 = 0, x, y, k = 0;
      for (y = 0; y < n; y++) L[y] = 0;
      for (c = 0; c < K.length; c++) { k = 0; for (y = 0; y < B; y++) for (x = 0; x < B; x++) { var v = strips[c][y * W + x0 + x]; one[k] = v; L[k++] += K[c] * v; } row.push(sig(mid(one))); }
      for (k = 0; k < n; k++) { if (L[k] < low) low = L[k]; s += L[k]; s2 += L[k] * L[k]; }
      if (!(low > 0)) continue;
      k = 0; for (y = 1; y < B - 1; y++) for (x = 1; x < B - 1; x++) { var p = y * B + x; lap[k++] = Math.abs(4 * L[p] - 2 * (L[p - 1] + L[p + 1] + L[p - B] + L[p + B]) + L[p - B - 1] + L[p - B + 1] + L[p + B - 1] + L[p + B + 1]) / 6; }
      row.push(sig(Math.sqrt(Math.max(0, s2 / n - (s / n) * (s / n)))), sig(1.4826 * mid(lap))); out.push(row);
    }
  }
  return out;
}`;

export async function run(ctx, code, what) { const r = await ctx.pjsr(code); if (r.status === 'error') throw new Error(`${what}: ${r.error?.message || 'PJSR error'}`); return (r.outputs?.consoleOutput || '').trim(); }

/** The blocks of an open view (see BLOCK_ROWS). */
export async function measureBlocks(ctx, viewId, max = 8000) {
  return JSON.parse(await run(ctx, `(function(){ ${BLOCK_ROWS}
    var w = ImageWindow.windowById('${viewId}'); if (w.isNull) throw new Error('no view ${viewId}'); var im = w.mainView.image;
    function read(c, x, y, bw, bh) { var a = new Float32Array(bw * bh); im.getSamples(a, new Rect(x, y, x + bw, y + bh), c); return a; }
    return JSON.stringify(blockRows(read, im.width, im.height, im.numberOfChannels, ${max})); })()`, `measure ${viewId}`));
}

/**
 * ES5 function spotLevel(read, w, h, channels): of every 50 px block the level that 3 % of its pixels lie above, by the strongest
 * channel; the highest of them. The burn scan of the quality gates calls a block burnt when this is over 0.95. Shows rims too thin for blockRows.
 */
export const SPOT_LEVEL = `function spotLevel(read, w, h, channels) {
  var B = 50, C = channels < 3 ? 1 : 3, most = 0;
  for (var j = 0; j < h; j += B) {
    var bh = Math.min(B, h - j), s = []; for (var c = 0; c < C; c++) s.push(read(c, 0, j, w, bh));
    for (var i = 0; i < w; i += B) {
      var bw = Math.min(B, w - i), n = bw * bh, v = new Float32Array(n), k = 0;
      for (var y = 0; y < bh; y++) for (var x = 0; x < bw; x++) { var p = y * w + i + x, m = s[0][p]; for (c = 1; c < C; c++) if (s[c][p] > m) m = s[c][p]; v[k++] = m; }
      v.sort(); m = v[Math.max(0, n - 1 - Math.floor(n * 0.03))]; if (m > most) most = m;
    }
  }
  return most;
}`;

/** The level of the brightest small spot of an open view (see SPOT_LEVEL). */
export async function measureSpot(ctx, viewId) {
  return +await run(ctx, `(function(){ ${SPOT_LEVEL}
    var w = ImageWindow.windowById('${viewId}'); if (w.isNull) throw new Error('no view ${viewId}'); var im = w.mainView.image;
    function read(c, x, y, bw, bh) { var a = new Float32Array(bw * bh); im.getSamples(a, new Rect(x, y, x + bw, y + bh), c); return a; }
    return String(spotLevel(read, im.width, im.height, im.numberOfChannels)); })()`, `brightest spot of ${viewId}`);
}

/** NoiseXTerminator on a linear view, before the stretch. */
const cleanAll = (ctx, viewId, strength) => run(ctx, `var P = new NoiseXTerminator; ${nxtSettings('P', { denoise: strength })} ${rcExec(`ImageWindow.windowById('${viewId}').mainView`, `NXT before the stretch on ${viewId}`)}`, `clean ${viewId}`);
/** From how many times the noise above the sky the brightness of a place needs no cleaning: in part from the first, not at all from the second. Behind the curve its grain is out of sight there. GENTLY: how strongly its colour is cleaned. */
const SPARED = [8, 25], GENTLY = 0.4;
/**
 * The same, with `keep` = { sky, sigma, mono } of the scene only where the noise shows. What stands far above it keeps its brightness as it was, and its colour is cleaned gently. Cleaned like the faint parts, the
 * core of M33 lost its fine texture and looked like a map of smooth patches; left as it was, its grain stood out in blue and orange specks (2026-12-27).
 */
export async function cleanLinear(ctx, viewId, strength, keep = null) {
  if (!keep) return cleanAll(ctx, viewId, strength); const raw = `${viewId}__raw`, soft = `${viewId}__soft`, close = [raw, soft].map(v => `var o = ImageWindow.windowById('${v}'); if (!o.isNull) o.forceClose();`).join(' '), [lo, hi] = SPARED.map(n => (keep.sky + n * keep.sigma).toFixed(12)), light = v => (keep.mono ? v : `(0.2126*${v}[0]+0.7152*${v}[1]+0.0722*${v}[2])`);
  try {
    await cloneImage(ctx, viewId, raw); await cloneImage(ctx, viewId, soft); await cleanAll(ctx, soft, GENTLY); await cleanAll(ctx, viewId, strength);
    await run(ctx, `var P = new PixelMath; P.expression = 'k=min(1,max(0,(${light('$T')}-${lo})/(${hi}-${lo})));y=${light(raw)}/max(${light(soft)},0.000000001);k*${soft}*y+(1-k)*$T'; P.symbols = 'k,y'; P.useSingleExpression = true; P.createNewImage = false; P.use64BitWorkingImage = true; P.rescale = false; P.truncate = true; if (!P.executeOn(ImageWindow.windowById('${viewId}').mainView)) throw new Error('PixelMath failed'); 'ok';`, `bright parts of ${viewId}`);
  } finally { await ctx.pjsr(`${close} 'ok';`); }
}

/**
 * PixelMath for the colour of the stretched picture, one expression per channel: the finished brightness (view `y`) plus the
 * colour of the light above the sky, lifted as much as its brightness was. Near the sky level colour fades (colourShare), in
 * nebulae it eases in a core that stands out in the data (paler), and no channel leaves 0..1; in galaxies the core eases off below white (whiteShare), and what has more colour than the core (scene.lead)
 * gets as bright as the core would there, its colour giving way: eased like the core, a blue knot ends darker than the fainter light around it. The planner reckons with the same rules (judge).
 * at = { skyOut: the sky after the curve, slope: of the curve at the sky }.
 */
export function colourExpressions(scene, at, { nebula, y }) {
  const n = (v) => v.toFixed(12), lo = 1.5 * scene.sigma, span = nebula ? scene.parts[2] - scene.sky : 1, top = nebula ? (scene.parts[3] - scene.sky) / span : 1, core = nebula ? coreShare(top) : 0, share = `(0.3+0.7*min(1,max(0,d/${n(5 * scene.uneven + 1e-9)})))`, pale = core > 0 ? `*(1-${n(core)}*min(1,ln(max(1,d/${n(span)}))/${n(Math.log(Math.max(top, 1.01)))}))` : '';
  const eased = (r, s) => `${r}=iif(${s}>${EASE},(${EASE}+(${s}-${EASE})/(1+(${s}-${EASE})/${n(1 - EASE)}))/${s},1)`;
  const head = [`L=0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]`, `d=L-${n(scene.sky)}`, `g=iif(abs(d)>${n(lo)},max(0,(${y}-${n(at.skyOut)})/d),${n(at.slope)})*${share}${pale}`, ...[0, 1, 2].map(k => `c${k}=($T[${k}]-(${n(scene.shift[k])})-L)*g`), nebula ? `q=min(1,min((1-${y})/max(max(c0,max(c1,c2)),0.000001),0.97*${y}/max(0-min(c0,min(c1,c2)),0.000001)))` : `q=min(1,0.97*${y}/max(0-min(c0,min(c1,c2)),0.000001)); s=${y}+q*max(c0,max(c1,c2)); ${eased('r', 's')}; as=${scene.lead == null ? 's' : `min(s,${y}+${n(Math.max(0, scene.lead))}*max(0,d)*g)`}; ${eased('u', 'as')}; m=iif(s-${y}>0.000001,(s*r-${y}*u)/(s-${y}),r)`].join('; ');
  return { expressions: [0, 1, 2].map(k => `${head}; min(1,max(0,${nebula ? `(${y}+c${k}*q)` : `${y}*u+c${k}*q*m`}))`), symbols: `L,d,g,c0,c1,c2,q${nebula ? '' : ',s,r,as,u,m'}` };
}

/** A plan { blackPoint, passes } on a linear starless view. One channel: the curve alone. Colour: the curve on the brightness, then colourExpressions. */
export async function applySequence(ctx, viewId, plan, scene, { nebula = true } = {}) {
  if (scene.mono) return void await ghsApplyPasses(ctx, viewId, plan.passes, 'channels', { blackPoint: plan.blackPoint });
  const y = `${viewId}__y`, f = curveOf(plan), e = Math.max(1.5 * scene.sigma, 1e-7), at = { skyOut: f(scene.sky), slope: (f(scene.sky + e) - f(scene.sky - e)) / (2 * e) };
  const close = `var o = ImageWindow.windowById('${y}'); if (!o.isNull) o.forceClose();`;
  try {
    await run(ctx, `${close} var s = ImageWindow.windowById('${viewId}'); if (s.isNull) throw new Error('no view ${viewId}'); var im = s.mainView.image; var n = new ImageWindow(im.width, im.height, 1, 32, true, false, '${y}');
      var P = new PixelMath; P.expression = '0.2126*${viewId}[0]+0.7152*${viewId}[1]+0.0722*${viewId}[2]'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; if (!P.executeOn(n.mainView)) throw new Error('PixelMath failed'); 'ok';`, `brightness of ${viewId}`);
    await ghsApplyPasses(ctx, y, plan.passes, 'channels', { blackPoint: plan.blackPoint });
    const { expressions, symbols } = colourExpressions(scene, at, { nebula, y });
    await run(ctx, `var P = new PixelMath; P.useSingleExpression = false; P.expression = '${expressions[0]}'; P.expression1 = '${expressions[1]}'; P.expression2 = '${expressions[2]}'; P.symbols = '${symbols}'; P.createNewImage = false; P.use64BitWorkingImage = true; P.rescale = false; P.truncate = true;
      if (!P.executeOn(ImageWindow.windowById('${viewId}').mainView)) throw new Error('PixelMath failed'); 'ok';`, `colour of ${viewId}`);
  } finally { await ctx.pjsr(`${close} 'ok';`); }
}
