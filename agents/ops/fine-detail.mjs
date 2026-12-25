// Fine sharpening of a finished starless picture, the last step before its stars. Trial of 2026-12-24 (Seestar M33 and Rosette): the
// most visible gain in sharpness after BlurXTerminator, which has done its work on the linear image long before. It raises the contrast
// of detail 2-8 px across that is there already. The user's rule is that no fixed number fits every picture, so the strength is worked
// out from this one (finePlan), and only what stands out from the grain is raised: sharpened evenly, the smooth parts of the Rosette
// got two thirds more grain.
import { pictureLevels } from './picture-levels.mjs';
import { run } from './stretch-sequence.mjs';

/**
 * `wanted`: detail in the richest tenth of the object. The strengths that looked best were 1.0 for M33 (detail 0.023) and 2.2 for the
 * Rosette (0.0153); both bring it to 0.042. `gain`: how much of the strength arrives in the measured detail. `most`: the strongest that was
 * looked at and good. `grainFactor`: detail counts from this many times the grain. `top`: brighter is burnt (quality gates); `room`: from this far below it the gain fades out.
 */
export const FINE = { wanted: 0.042, gain: 0.8, most: 2.2, grainFactor: 1.3, top: 0.95, room: 0.25 };

/**
 * ES5 function detailRows(readY, readD, w, h, max): [median brightness, strength of the detail (root mean square)] of 16 px blocks, at
 * most about `max` of them. read(x, y, bw, bh) gives the samples of a rectangle. The two outermost blocks on every side and blocks
 * with an empty pixel (outside the picture) are left out.
 */
export const DETAIL_ROWS = `function detailRows(readY, readD, w, h, max) {
  var B = 16, nx = Math.floor(w / B), ny = Math.floor(h / B), step = Math.max(1, Math.ceil(Math.sqrt(nx * ny / (max || 20000)))), out = [], W = nx * B, one = new Float64Array(B * B);
  function sig(v) { return +v.toPrecision(5); }
  for (var j = 2; j < ny - 2; j += step) {
    var Y = readY(0, j * B, W, B), D = readD(0, j * B, W, B);
    for (var i = 2; i < nx - 2; i += step) {
      var s = 0, k = 0, low = 1; for (var y = 0; y < B; y++) for (var x = 0; x < B; x++) { var p = y * W + i * B + x; if (Y[p] < low) low = Y[p]; one[k++] = Y[p]; s += D[p] * D[p]; }
      if (!(low > 0)) continue; one.sort(); out.push([sig((one[B * B / 2 - 1] + one[B * B / 2]) / 2), sig(Math.sqrt(s / (B * B)))]);
    }
  }
  return out;
}`;

const at = (sorted, p) => sorted[Math.round((sorted.length - 1) * p / 100)];

/**
 * What the picture asks for, from its detailRows; null without an object. grain = detail of the object's smoothest tenth, detail = of its richest;
 * strength = what brings the richest to FINE.wanted, times `amount`; 0 when it is that crisp already or stands out nowhere. It works from `sky` up, fully from `full` on.
 */
export function finePlan(rows, amount = 1) {
  const l = pictureLevels(rows.map(([y]) => [y])); if (l?.middle == null) return null;
  const d = rows.filter(([y]) => y > l.from).map(r => r[1]).sort((a, b) => a - b), grain = at(d, 10), detail = at(d, 90), some = detail > FINE.grainFactor * grain;
  return { sky: l.sky, full: l.middle, grain, detail, strength: some ? amount * Math.min(FINE.most, Math.max(0, (FINE.wanted / detail - 1) / FINE.gain)) : 0 };
}

/** The PixelMath: brightness `y` plus the detail `d` where its strength `e` (mean square around the pixel) exceeds the grain and the smoothed brightness `s` the sky. All channels grow alike, so colour stays. */
export function fineExpressions({ sky, full, grain, strength }, { y, d, e, s }, { mono = false } = {}) {
  const n = v => v.toFixed(10), { grainFactor, top, room } = FINE;
  return { symbols: 'a,b,m,q', expression: [
    `a=${n(strength)}*min(1,max(0,(${s}-${n(sky)})/${n(full - sky)}))*max(0,1-${((grainFactor * grain) ** 2).toExponential(6)}/max(${e},1.0e-12))*${d}`,
    `m=${mono ? '$T' : 'max($T[0],max($T[1],$T[2]))'}`,
    `b=max(min(${y},${n(sky)}),${y}+a*iif(a>0,min(1,max(0,(${top}-m)/${room})),1))`,
    `q=min(max(1,${top}/max(m,0.000001)),b/max(${y},0.000001))`, '$T*q'].join('; ') };
}

const HELPERS = ['y', 'd', 'e', 's'], names = id => Object.fromEntries(HELPERS.map(k => [k, `${id}__${k}`]));
const FIND = `function win(id) { var w = ImageWindow.windowById(id); if (w.isNull) throw new Error('no view ' + id); return w; }
  function math(w, expression, symbols) { var P = new PixelMath; P.expression = expression; P.symbols = symbols || ''; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = false; P.use64BitWorkingImage = true; if (!P.executeOn(w.mainView)) throw new Error('PixelMath failed'); }
  function grey(id, like, expression) { var o = ImageWindow.windowById(id); if (!o.isNull) o.forceClose(); var w = new ImageWindow(like.width, like.height, 1, 32, true, false, id); math(w, expression); return w; }
  function soft(w, sigma) { var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = sigma; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; if (!C.executeOn(w.mainView)) throw new Error('Convolution failed'); }`;

/** Makes the brightness and its detail as helpers next to the view, and returns their detailRows. Detail = layers 2, 3 and 4 of a wavelet split (2 and 4 px in full, 8 px at 0.7), as differences of blurs. */
async function measure(ctx, id) {
  const v = names(id);
  return JSON.parse(await run(ctx, `(function(){ ${DETAIL_ROWS} ${FIND}
    var im = win('${id}').mainView.image, y = grey('${v.y}', im, im.numberOfChannels < 3 ? '${id}' : '0.2126*${id}[0]+0.7152*${id}[1]+0.0722*${id}[2]');
    var d = grey('${v.d}', im, '${v.y}'), e = grey('${v.e}', im, '${v.y}'), s = grey('${v.s}', im, '${v.y}'); soft(d, 1); soft(e, 4.583); soft(s, 9.22); math(d, '$T-0.3*${v.e}-0.7*${v.s}');
    function read(w) { return function (x, y, bw, bh) { var a = new Float32Array(bw * bh); w.mainView.image.getSamples(a, new Rect(x, y, x + bw, y + bh), 0); return a; }; }
    return JSON.stringify(detailRows(read(y), read(d), im.width, im.height)); })()`, `detail of ${id}`));
}

async function apply(ctx, id, plan) {
  const v = names(id), [rgb, mono] = [false, true].map(m => fineExpressions(plan, v, { mono: m }));
  await run(ctx, `(function(){ ${FIND} var w = win('${id}'); math(win('${v.e}'), '${v.d}*${v.d}'); soft(win('${v.e}'), 4); math(win('${v.s}'), '${v.y}'); soft(win('${v.s}'), 2);
    math(w, w.mainView.image.numberOfChannels < 3 ? '${mono.expression}' : '${rgb.expression}', '${rgb.symbols}'); return 'ok'; })()`, `fine sharpening of ${id}`);
}

const close = (ctx, id) => ctx.pjsr(`${JSON.stringify(Object.values(names(id)))}.forEach(function (n) { var w = ImageWindow.windowById(n); if (!w.isNull) w.forceClose(); }); 'ok';`);
export const FINE_OPS = { measure, apply, close };

/** Sharpens a finished starless view in place. `amount` = share of what the picture asks for. Returns the plan, or null without an object. */
export async function sharpenFine(ctx, viewId, { amount = 1, ops = FINE_OPS } = {}) {
  try { const plan = finePlan(await ops.measure(ctx, viewId), amount); if (plan?.strength > 0) await ops.apply(ctx, viewId, plan); return plan; } finally { await ops.close(ctx, viewId); }
}
