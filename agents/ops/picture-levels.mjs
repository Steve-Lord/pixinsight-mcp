// What a finished picture measures, and whether it is worth showing. The user, 2026-12-23: an "over stretched and blown out pink
// version" of a nebula "is never going to be acceptable" - such a picture is left out, not labelled. Also the two finishing steps that
// work towards a wanted result instead of adding a fixed amount: colour strength, and the limit for the brightest parts.
import { measureBlocks, measureSpot, run } from './stretch-sequence.mjs';

const at = (sorted, p) => { const i = (sorted.length - 1) * p / 100, k = Math.floor(i); return k + 1 < sorted.length ? sorted[k] + (sorted[k + 1] - sorted[k]) * (i - k) : sorted[k]; }, up = (a) => a.sort((x, y) => x - y);

/**
 * Levels of the strongest colour channel, from the blocks of a finished picture (stretch-sequence.mjs, BLOCK_ROWS): the sky (darkest
 * fifth), and of the object above it the faint (25 %), middle (60 %), bright (95 %) and brightest (99.5 %) parts and `peak` (99.95 %);
 * `white` = share of the picture above 0.9; `dark` = the darkest 2 % against the sky level. Without an object only the sky is known; null without blocks.
 */
export function pictureLevels(rows) {
  const b = rows.map(r => r.length > 3 ? { L: 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2], x: Math.max(r[0], r[1], r[2]) } : { L: r[0], x: r[0] }).filter(o => o.x > 0.002).sort((p, q) => p.L - q.L); if (!b.length) return null;
  const dark = b.slice(0, Math.max(1, Math.floor(b.length / 5))), base = at(dark.map(o => o.L), 50), dev = 1.4826 * at(up(dark.map(o => Math.abs(o.L - base))), 50), obj = up(b.filter(o => o.L > base * 1.25 + 3 * dev).map(o => o.x)), known = obj.length >= Math.max(8, 0.002 * b.length);
  return { sky: at(up(dark.map(o => o.x)), 50), dark: b[Math.floor(b.length * 0.02)].L / base, from: base * 1.25 + 3 * dev, area: obj.length / b.length, ...Object.fromEntries([['faint', 25], ['middle', 60], ['bright', 95], ['brightest', 99.5], ['peak', 99.95]].map(([k, p]) => [k, known ? at(obj, p) : null])), white: b.filter(o => o.x > 0.9).length / b.length };
}

/** Limits set 2026-12-23 between the user's own pictures (sky 0.047-0.133; bright parts 0.33 up, galaxies 0.60 up; darkest 2 % at 0.79 of the sky or more; brightest 0.85 and in galaxies 0.95 at most) and the burnt-out, black or grey ones of 11 test runs. */
const LIMITS = { sky: [0.04, 0.14], dark: 0.5, nebula: { bright: 0.25, brightest: 0.93, white: 0.003 }, galaxy: { bright: 0.35, brightest: 0.97, white: 0.015 } };

/** Why a finished picture is not worth showing: { text, by }, `by` = how far past the limit; null when it is fine or unknown. */
export function pictureFault(l, { nebula }) {
  if (!l) return null;
  const m = LIMITS[nebula ? 'nebula' : 'galaxy'], [low, high] = LIMITS.sky, far = (a, b) => Math.log(Math.max(a, 1e-4) / Math.max(b, 1e-4)), pc = (v) => `${(100 * v).toFixed(1)} %`, faults = [];
  const add = (by, text) => { if (by > 0) faults.push({ by, text }); };
  if (l.brightest != null) add(Math.max(far(l.white, m.white), 5 * far(l.brightest, m.brightest)), `burnt out (${pc(l.white)} of the picture is full)`);
  if (l.dark != null) add(far(LIMITS.dark, l.dark), 'dark parts cut out in black'); add(far(low, l.sky), 'sky much too dark'); add(far(l.sky, high), 'sky much too bright'); if (l.bright != null) add(far(m.bright, l.bright), 'object much too dim');
  return faults.sort((a, b) => b.by - a.by)[0] || null;
}

/** The levels of an open view. */
export const measurePicture = async (ctx, viewId) => pictureLevels(await measureBlocks(ctx, viewId));

/** Colour strength of the object: (max - min) / max of the channels, reached by 90 % of its brighter blocks (upper 40 %). The user's nebulae: 0.58-0.75. Null without an object. */
export function pictureColour(rows) {
  const l = pictureLevels(rows); if (l?.middle == null) return null;
  const s = up(rows.map(r => [Math.max(r[0], r[1], r[2]), Math.min(r[0], r[1], r[2])]).filter(([x]) => x >= l.middle).map(([x, n]) => (x - n) / x)); return s.length ? at(s, 90) : null;
}

const curve = (ctx, viewId, channel, points) => run(ctx, `var P = new CurvesTransformation; P.${channel} = ${JSON.stringify(points)}; if (!P.executeOn(ImageWindow.windowById('${viewId}').mainView)) throw new Error('curve failed'); 'ok';`, `${channel} curve on ${viewId}`);
export const SETTLE_OPS = { measure: measureBlocks, spot: measureSpot, curve };
const CLOSE = 0.015, MOST = 1.35, LEAST = 0.5;

/** Brings the colour strength of a starless picture to `wanted`, up by a third at most (more would only colour the noise). */
export async function settleColour(ctx, viewId, wanted, { ops = SETTLE_OPS, log = () => {} } = {}) {
  const before = pictureColour(await ops.measure(ctx, viewId)); let now = before, all = 1;
  for (let i = 0; i < 3 && now > 0.02 && Math.abs(now - wanted) > CLOSE; i++) {
    const f = Math.min(MOST / all, Math.max(LEAST / all, wanted / now)); if (Math.abs(f - 1) < 0.01) break;
    await ops.curve(ctx, viewId, 'S', f > 1 ? [[0, 0], [0.5, Math.min(0.94, 0.5 * f)], [1, 1]] : [[0, 0], [0.5, 0.5 * f], [1, f]]); all *= f; now = pictureColour(await ops.measure(ctx, viewId));
  }
  log(`  [fixed finish] colour strength ${before == null ? 'not measurable' : `${before.toFixed(2)} -> ${now.toFixed(2)}, wanted ${wanted}`}`); return { before, after: now };
}

const STRAIGHT = 0.55, RIM = 0.92, APART = 0.02;
/**
 * Eases the brightest parts of a starless picture back to `top` when they went past it, a small spot (`peak`) to a little above, and
 * a rim too thin for block medians (measureSpot) to 0.92, short of the 0.95 that counts as burnt. Only what is brighter than the
 * first of them that fits is touched. The curve keeps rising, so their structure stays.
 */
export async function settleTop(ctx, viewId, top, { ops = SETTLE_OPS, log = () => {} } = {}) {
  const { brightest, peak } = pictureLevels(await ops.measure(ctx, viewId)) || {}, rim = await ops.spot?.(ctx, viewId), parts = [[brightest, top], [peak, top + 0.05], [rim, RIM]].filter(([x]) => x > 0); if (!parts.some(([x, most]) => x > most)) return;
  const pts = [[0, 0], [0.3, 0.3], [STRAIGHT, STRAIGHT]]; let slope = 1;
  const add = (x, most) => { const [x0, y0] = pts.at(-1); slope = Math.min(slope, Math.max(0.05, (Math.min(x, most) - y0) / (x - x0))); pts.push([+x.toFixed(4), +(y0 + slope * (x - x0)).toFixed(4)]); };
  for (const [x, most] of parts.sort((a, b) => a[0] - b[0])) if (x - pts.at(-1)[0] >= APART && 1 - x >= APART) add(x, most);
  add(1, Math.min(...parts.filter(([x, most]) => x > most && 1 - x < APART).map(([, most]) => most), 1));
  await ops.curve(ctx, viewId, 'K', pts); log(`  [fixed finish] brightest parts ${[brightest, peak, rim].map(x => x?.toFixed(2) ?? '-').join(', ')} (object, small spot, thin rim): limited to ${top}, ${(top + 0.05).toFixed(2)} and ${RIM}`);
}
