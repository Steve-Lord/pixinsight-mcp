// What a finished picture measures, and whether it is worth showing. The user, 2026-12-23: an "over stretched and blown out pink
// version" of a nebula "is never going to be acceptable" - such a picture is left out, not labelled.
import { measureBlocks } from './stretch-sequence.mjs';

const at = (sorted, p) => { const i = (sorted.length - 1) * p / 100, k = Math.floor(i); return k + 1 < sorted.length ? sorted[k] + (sorted[k + 1] - sorted[k]) * (i - k) : sorted[k]; }, up = (a) => a.sort((x, y) => x - y);

/**
 * Levels of the strongest colour channel, from the blocks of a finished picture (stretch-sequence.mjs, BLOCK_ROWS): the sky (darkest
 * fifth), and of the object above it the faint (25 %), middle (60 %), bright (95 %) and brightest (99.5 %) parts and `peak` (99.95 %);
 * `white` = share of the picture above 0.9; `dark` = the darkest 2 % against the sky level. Without an object only the sky is known; null without blocks.
 */
export function pictureLevels(rows) {
  const b = rows.map(r => r.length > 3 ? { L: 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2], x: Math.max(r[0], r[1], r[2]) } : { L: r[0], x: r[0] }).filter(o => o.x > 0.002).sort((p, q) => p.L - q.L); if (!b.length) return null;
  const dark = b.slice(0, Math.max(1, Math.floor(b.length / 5))), base = at(dark.map(o => o.L), 50), dev = 1.4826 * at(up(dark.map(o => Math.abs(o.L - base))), 50), obj = up(b.filter(o => o.L > base * 1.25 + 3 * dev).map(o => o.x)), known = obj.length >= Math.max(8, 0.002 * b.length);
  return { sky: at(up(dark.map(o => o.x)), 50), dark: b[Math.floor(b.length * 0.02)].L / base, from: base * 1.25 + 3 * dev, area: obj.length / b.length, ...Object.fromEntries([['faint', 25], ['middle', 60], ['bright', 95], ['brightest', 99.5], ['top', 99.8], ['peak', 99.95]].map(([k, p]) => [k, known ? at(obj, p) : null])), white: b.filter(o => o.x > 0.9).length / b.length };
}

/** Limits set 2026-12-23 between the user's own pictures (sky 0.047-0.133; bright parts 0.33 up, galaxies 0.60 up; darkest 2 % at 0.79 of the sky or more; brightest 0.85 and in galaxies 0.95 at most) and the burnt-out, black or grey ones of 11 test runs. */
const LIMITS = { sky: [0.04, 0.14], dark: 0.5, nebula: { bright: 0.25, brightest: 0.93, white: 0.003 }, galaxy: { bright: 0.35, brightest: 0.97, white: 0.015 } };

const far = (a, b) => Math.log(Math.max(a, 1e-4) / Math.max(b, 1e-4)), limitsOf = nebula => LIMITS[nebula ? 'nebula' : 'galaxy'];
/** Burnt out? { text, by } as pictureFault gives it, or null. Asked of a stretch before its finishing steps too: they bring the level down, not the lost structure back. */
export function burntOut(l, { nebula }) {
  const m = limitsOf(nebula), by = l?.brightest == null ? 0 : Math.max(far(l.white, m.white), 5 * far(l.brightest, m.brightest)); return by > 0 ? { by, text: `burnt out (${(100 * l.white).toFixed(1)} % of the picture is full)` } : null;
}

/** Why a finished picture is not worth showing: { text, by }, `by` = how far past the limit; null when it is fine or unknown. */
export function pictureFault(l, { nebula }) {
  if (!l) return null;
  const m = limitsOf(nebula), [low, high] = LIMITS.sky, faults = [burntOut(l, { nebula })].filter(Boolean);
  const add = (by, text) => { if (by > 0) faults.push({ by, text }); };
  if (l.dark != null) add(far(LIMITS.dark, l.dark), 'dark parts cut out in black'); add(far(low, l.sky), 'sky much too dark'); add(far(l.sky, high), 'sky much too bright'); if (l.bright != null) add(far(m.bright, l.bright), 'object much too dim');
  return faults.sort((a, b) => b.by - a.by)[0] || null;
}

/** The levels of an open view. */
export const measurePicture = async (ctx, viewId) => pictureLevels(await measureBlocks(ctx, viewId));
