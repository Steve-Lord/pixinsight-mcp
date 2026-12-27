// What a stretched starless nebula measures, for the finishing steps that work towards a wanted result (docs/superpowers/specs/
// 2026-12-26-measured-finish-design.md): each step measures, acts and measures again, and the last check looks at everything once more.
// The wanted results are in agents/llm/finish-goals.mjs. An image is { W, H, ch: [R, G, B] }.
import { TOLERANCE } from '../llm/finish-goals.mjs';
import { pictureLevels } from './picture-levels.mjs';
import { measureTwoColours } from './two-colours.mjs';
import { lum, ramp, rowsOf } from './pixels.mjs';

/** How far red leads at a place, 0 to 1: glowing hydrogen has all of it, pink with blue light in it little, dust and blue nebulae none. */
export const redLead = (r, g, b) => (r > 0 ? ramp((r - Math.max(g, b)) / r, 0.05, 0.25) : 0);
/** Hue in degrees, -180 to 180, 0 = red. */
export const hueOf = (r, g, b) => { const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); if (!(d > 0)) return 0; const h = 60 * (hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d); return h > 180 ? h - 360 : h; };

/** From this share of the object on, a nebula counts as one of hydrogen, and the goals for its colour hold in full. */
export const HYDROGEN = 0.5;
const LEAST = 0.02;   // of the object; less red than this is noise, not hydrogen
const mid = a => { const s = Float64Array.from(a).sort(), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

/** Level from which a place belongs to the body of the nebula: 30 % of the way from the sky to the bright parts. */
export const bodyFrom = l => l.sky + 0.3 * (l.bright - l.sky);
/**
 * Colour strength ((strongest - weakest) / strongest) and hue of the glowing hydrogen in the object, both weighted by redLead; null without any.
 * `body` (bodyFrom): measured there, where there is enough of it. Next to the sky every colour is weak, so with the faint parts counted in, the
 * result said how much faint glow a picture has: the same number for a vivid nebula in a wide glow and a pale one without.
 */
export function hydrogenOf(rows, from, body = null) {
  if (body != null) { const all = hydrogenOf(rows, from), inside = all && rows.filter(([r, g, b]) => Math.max(r, g, b) > body), m = inside?.length >= 12 ? hydrogenOf(inside, from) : null; return m ? { ...m, share: all.share } : all; }
  let sum = 0, s = 0, n = 0; const c = [0, 0, 0];
  for (const [r, g, b] of rows) { if (!(lum(r, g, b) > from)) continue; n++; const w = redLead(r, g, b), hi = Math.max(r, g, b); sum += w; s += w * (hi - Math.min(r, g, b)) / hi; c[0] += w * r; c[1] += w * g; c[2] += w * b; }
  return n && sum / n >= LEAST ? { strength: s / sum, hue: hueOf(...c), share: sum / n } : null;
}

const darkest = rows => rows.map(r => ({ r, L: lum(r[0], r[1], r[2]) })).sort((a, b) => a.L - b.L).slice(0, Math.max(1, Math.floor(rows.length / 5))).map(o => o.r);
/** Finest noise of the sky, or with `from` that of everything brighter; null without a usable block. */
export function grainOf(img, from = null, rows = rowsOf(img)) { const some = from == null ? darkest(rows) : rows.filter(r => lum(r[0], r[1], r[2]) > from); return some.length ? mid(some.map(r => r[4])) : null; }

/**
 * { sky, tint, dark, faint, middle, bright, brightest, from, grain, objectGrain, hydrogen, red, teal }: levels as pictureLevels gives them; tint =
 * largest difference between the channels of the sky; grain = finest noise of the sky and of the object. Null without a usable block.
 */
export function measureFinish(img, rows = rowsOf(img)) {
  const l = pictureLevels(rows); if (!l) return null;
  const tone = [0, 1, 2].map(c => mid(darkest(rows).map(r => r[c]))), { red, teal } = measureTwoColours(img), { area, white, peak, ...levels } = l;
  return { ...levels, tint: Math.max(...tone) - Math.min(...tone), grain: grainOf(img, null, rows), objectGrain: grainOf(img, l.from, rows), hydrogen: l.bright == null ? null : hydrogenOf(rows, l.from, bodyFrom(l)), red, teal };
}

/** What is out of its tolerance: [{ what, is, wanted }]. A goal that is not given, or a part the picture does not have, is no fault; nor is less grain. */
export function offGoal(m, goals) {
  const out = [], add = (what, is, wanted, bad) => { if (is != null && wanted != null && bad) out.push({ what, is, wanted }); }, far = (a, b) => Math.abs(a - b) > TOLERANCE.level * b;
  if (!m) return out; add('dark', m.dark, TOLERANCE.dark, m.dark < TOLERANCE.dark);
  for (const k of ['sky', 'bright', 'brightest']) add(k, m[k], goals[k], far(m[k], goals[k])); add('grain', m.grain, goals.grain, m.grain > goals.grain * (1 + TOLERANCE.level));
  const colour = (name, is, wanted) => { if (!is || !wanted) return; add(name, is.strength, wanted.strength, Math.abs(is.strength - wanted.strength) > TOLERANCE.colour); add(name === 'colour' ? 'hue' : `${name} hue`, is.hue, wanted.hue, Math.abs(is.hue - wanted.hue) > TOLERANCE.hue); };
  if (goals.colour != null && !(m.hydrogen?.share < HYDROGEN)) colour('colour', m.hydrogen, { strength: goals.colour, hue: goals.hue }); for (const k of ['red', 'teal']) colour(k, m[k], goals[k]);
  return out;
}
