// Fine sharpening of a finished starless picture, the last step before its stars. Trial of 2026-12-24 (Seestar M33 and Rosette): the
// most visible gain in sharpness after BlurXTerminator, which has done its work on the linear image long before. It raises the contrast
// of detail 2-8 px across that is there already. The user's rule is that no fixed number fits every picture, so the strength is worked
// out from this one (finePlan). Two things keep it natural, both found on 13 targets on 2026-12-25: only what stands out from the grain
// of its place is raised (sharpened evenly, the smooth parts of the Rosette got two thirds more grain), and detail that is strong
// already is left alone (else dark globules and dust lanes became black specks with bright rims).
import { pictureLevels } from './picture-levels.mjs';
import { run } from './stretch-sequence.mjs';

/**
 * `wanted`: detail in the richest tenth of the object. The strengths that looked best were 1.0 for M33 (detail 0.023) and 2.2 for the
 * Rosette (0.0153); both bring it to 0.042. `gain`: how much of the strength arrives in the measured detail. `most`: the strongest that was
 * looked at and good. `part`: how much of that strength is used. The user's choice of 2026-12-25 between none, half and all, seen beside Hubble's
 * M33: all of it felt "a little over done", and measured above natural contrast. `limit`: detail this strong is not raised, weaker detail not past it. `beside`: weight of the wider surroundings for that
 * limit, so that the edge of a bright knot is held back too (without it M33's knots got a faint dark ring). `colour`: the strongest channel changes at most this many times as much as the brightness. In
 * narrowband pictures the brightness is nearly all green and the red up to three times that, so dark red spots turned black; ordinary
 * pictures rarely get there. `clear`: detail counts from this many times the
 * grain. `top`: brighter is burnt (quality gates); `room`: from this far below it the gain fades out.
 */
export const FINE = { wanted: 0.042, gain: 0.8, most: 2.2, part: 0.5, limit: 0.07, beside: 2, colour: 2, clear: 1.5, top: 0.95, room: 0.25 };

/**
 * ES5 function detailRows(readY, readD, readF, w, h, max): [median brightness, strength of the detail, strength of the finest layer] of
 * 16 px blocks, at most about `max` of them; strength = root mean square. read(x, y, bw, bh) gives the samples of a rectangle. The two
 * outermost blocks on every side and blocks with an empty pixel (outside the picture) are left out.
 */
export const DETAIL_ROWS = `function detailRows(readY, readD, readF, w, h, max) {
  var B = 16, n = B * B, nx = Math.floor(w / B), ny = Math.floor(h / B), step = Math.max(1, Math.ceil(Math.sqrt(nx * ny / (max || 20000)))), out = [], W = nx * B, one = new Float64Array(n);
  function sig(v) { return +v.toPrecision(5); }
  for (var j = 2; j < ny - 2; j += step) {
    var Y = readY(0, j * B, W, B), D = readD(0, j * B, W, B), F = readF(0, j * B, W, B);
    for (var i = 2; i < nx - 2; i += step) {
      var d = 0, f = 0, k = 0, low = 1; for (var y = 0; y < B; y++) for (var x = 0; x < B; x++) { var p = y * W + i * B + x; if (Y[p] < low) low = Y[p]; one[k++] = Y[p]; d += D[p] * D[p]; f += F[p] * F[p]; }
      if (!(low > 0)) continue; one.sort(); out.push([sig((one[n / 2 - 1] + one[n / 2]) / 2), sig(Math.sqrt(d / n)), sig(Math.sqrt(f / n))]);
    }
  }
  return out;
}`;

const at = (values, p) => { const s = [...values].sort((a, b) => a - b); return s[Math.round((s.length - 1) * p / 100)]; };

/**
 * What the picture asks for, from its detailRows; null without an object. grain = detail that comes with every bit of the finest layer
 * where there is only grain (the darkest fifth; on 13 targets the object has the same within 15 %). detail = that of the object's richest
 * tenth, share = how much of the object has detail clear of its grain. strength = FINE.part of what brings the richest to FINE.wanted, times `amount`;
 * 0 when it is that crisp already or nothing is clear of the grain. The step works from the brightness `sky` up, fully from `full` on.
 */
export function finePlan(rows, amount = 1) {
  const l = pictureLevels(rows.map(([y]) => [y])); if (l?.middle == null) return null;
  const dark = [...rows].sort((a, b) => a[0] - b[0]).slice(0, Math.max(1, Math.floor(rows.length / 5))), grain = at(dark.map(([, d, f]) => d / Math.max(f, 1e-9)), 50);
  const object = rows.filter(([y]) => y > l.from), detail = at(object.map(r => r[1]), 90), share = object.filter(([, d, f]) => d > FINE.clear * grain * f).length / object.length;
  return { sky: l.sky, full: l.middle, grain, detail, share, strength: share > 0.002 ? amount * FINE.part * Math.min(FINE.most, Math.max(0, (FINE.wanted / detail - 1) / FINE.gain)) : 0 };
}

/**
 * The PixelMath, from the brightness `y`, its detail `d`, and around each pixel: mean squares of the detail `e` (further around: `w`) and of the finest layer `f`, brightness `s`.
 * r = strength of the detail there; its gain fades towards the sky, towards the grain, and towards FINE.limit. All channels grow alike, so colour stays.
 * Darker goes by the factor that lighter would get (halved where the light would double), so small dark spots do not turn black.
 */
export function fineExpressions({ sky, full, grain, strength }, { y, d, e, w, s, f }, { mono = false } = {}) {
  const n = v => v.toFixed(10), { gain, limit, beside, colour, clear, top, room } = FINE;
  return { symbols: 'r,g,a,m,x,q', expression: [
    `r=sqrt(max(${e},max(${beside}*${w},1.0e-12)))`,
    `g=min(${n(strength)},max(0,(${limit}/r-1)/${gain}))*min(1,max(0,(${s}-${n(sky)})/${n(full - sky)}))*max(0,1-${n((clear * grain) ** 2)}*${f}/max(${e},1.0e-12))`,
    `a=g*${d}`,
    `m=${mono ? '$T' : 'max($T[0],max($T[1],$T[2]))'}`,
    `x=a*iif(a>0,min(1,max(0,(${top}-m)/${room})),1)/max(${y},max(m/${colour},0.000001))`,
    `q=iif(x>0,min(1+x,max(1,${top}/max(m,0.000001))),max(1/(1+abs(x)),min(1,${n(sky)}/max(${y},0.000001))))`, '$T*q'].join('; ') };
}

const HELPERS = ['y', 'd', 'e', 'w', 's', 'f'], names = id => Object.fromEntries(HELPERS.map(k => [k, `${id}__${k}`]));
const FIND = `function win(id) { var w = ImageWindow.windowById(id); if (w.isNull) throw new Error('no view ' + id); return w; }
  function math(w, expression, symbols) { var P = new PixelMath; P.expression = expression; P.symbols = symbols || ''; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = false; P.use64BitWorkingImage = true; if (!P.executeOn(w.mainView)) throw new Error('PixelMath failed'); }
  function grey(id, like, expression) { var o = ImageWindow.windowById(id); if (!o.isNull) o.forceClose(); var w = new ImageWindow(like.width, like.height, 1, 32, true, false, id); math(w, expression); return w; }
  function soft(w, sigma) { var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = sigma; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; if (!C.executeOn(w.mainView)) throw new Error('Convolution failed'); }`;

/**
 * Makes the brightness, its detail and its finest layer as helpers next to the view, and returns their detailRows. Detail = layers 2, 3 and
 * 4 of a wavelet split (2 and 4 px in full, 8 px at 0.7), as differences of blurs.
 */
async function measure(ctx, id) {
  const v = names(id);
  return JSON.parse(await run(ctx, `(function(){ ${DETAIL_ROWS} ${FIND}
    var im = win('${id}').mainView.image, y = grey('${v.y}', im, im.numberOfChannels < 3 ? '${id}' : '0.2126*${id}[0]+0.7152*${id}[1]+0.0722*${id}[2]');
    var d = grey('${v.d}', im, '${v.y}'), e = grey('${v.e}', im, '${v.y}'), s = grey('${v.s}', im, '${v.y}'), f = grey('${v.f}', im, '${v.y}'); soft(d, 1); soft(e, 4.583); soft(s, 9.22); soft(f, 0.7); math(d, '$T-0.3*${v.e}-0.7*${v.s}'); math(f, '${v.y}-$T');
    function read(w) { return function (x, y, bw, bh) { var a = new Float32Array(bw * bh); w.mainView.image.getSamples(a, new Rect(x, y, x + bw, y + bh), 0); return a; }; }
    return JSON.stringify(detailRows(read(y), read(d), read(f), im.width, im.height)); })()`, `detail of ${id}`));
}

async function apply(ctx, id, plan) {
  const v = names(id), [rgb, mono] = [false, true].map(m => fineExpressions(plan, v, { mono: m }));
  await run(ctx, `(function(){ ${FIND} var w = win('${id}'), e = win('${v.e}'), f = win('${v.f}'), s = win('${v.s}'), o = grey('${v.w}', w.mainView.image, '${v.d}*${v.d}'); math(e, '${v.w}'); soft(e, 4); soft(o, 8); math(f, '$T*$T'); soft(f, 4); math(s, '${v.y}'); soft(s, 2);
    math(w, w.mainView.image.numberOfChannels < 3 ? '${mono.expression}' : '${rgb.expression}', '${rgb.symbols}'); return 'ok'; })()`, `fine sharpening of ${id}`);
}

const close = (ctx, id) => ctx.pjsr(`${JSON.stringify(Object.values(names(id)))}.forEach(function (n) { var w = ImageWindow.windowById(n); if (!w.isNull) w.forceClose(); }); 'ok';`);
export const FINE_OPS = { measure, apply, close };

/** Sharpens a finished starless view in place. `amount` = share of what the picture asks for. Returns the plan, or null without an object. */
export async function sharpenFine(ctx, viewId, { amount = 1, ops = FINE_OPS } = {}) {
  try { const plan = finePlan(await ops.measure(ctx, viewId), amount); if (plan?.strength > 0) await ops.apply(ctx, viewId, plan); return plan; } finally { await ops.close(ctx, viewId); }
}
