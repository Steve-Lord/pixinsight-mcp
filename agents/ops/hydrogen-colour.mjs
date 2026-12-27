// The colour of glowing hydrogen in a stretched starless nebula, brought to a wanted strength and hue. How far each has to go is
// worked out on the picture's own blocks and checked on its pixels. The strongest channel of a place never changes, so the levels stay.
// Hue goes one way only, from crimson towards orange-red (the user's word, 2026-12-25), and only where red leads: pink with blue light
// in it (M8, M42) and blue nebulae keep theirs. For two gases side by side: two-colours.mjs settleTwoColours.
import { bodyFrom, hydrogenOf, redLead, strengthOf } from './finish-measure.mjs';
import { pictureLevels } from './picture-levels.mjs';
import { measureTwoColours } from './two-colours.mjs';
import { clamp, ramp, rowsOf, soft } from './pixels.mjs';

/** most: no place gets a stronger colour; blue: share of the green the blue may keep; orange: the most red that goes into the green; pale: part of the change bright pale places are spared. */
const MOST = 0.86, BLUE = 0.92, ORANGE = 0.12, PALE = 1 / 3, K = [0.15, 8], NEAR = { strength: 0.01, hue: 1 }, ROUNDS = 4;

/** Hue step on one colour: `warm` 0 to 1 takes blue out, 1 to 2 also brings red into the green; `lead` = redLead there. */
const warmer = (r, g, b, warm, lead) => [r, g + ORANGE * clamp(warm - 1) * lead * Math.max(0, r - g), b - clamp(warm) * lead * Math.max(0, b - BLUE * g)];
/** Factor on the distance of every channel from the strongest one. */
function stronger(r, g, b, k, inside) {
  const v = Math.max(r, g, b), s = v > 0 ? (v - Math.min(r, g, b)) / v : 0; if (s < 1e-4) return 1;
  const f = MOST * (1 - Math.exp(-k * s / MOST)) / s; return 1 + (f - 1) * (f > 1 ? inside : 1) * (1 - PALE * ramp(v, 0.5, 0.9) * (1 - ramp(s, 0.2, 0.5)));
}
/** Smallest x in [lo, hi] at which the rising f(x) reaches `wanted`. */
const reach = (f, wanted, lo, hi) => { if (f(hi) <= wanted) return hi; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (f(m) < wanted) lo = m; else hi = m; } return hi; };

/**
 * Returns { ch, before, after, k, warm }: before and after = { strength, hue }, strength over the whole body (strengthOf), hue of its hydrogen or null without any; k and warm
 * = the amounts that were needed (1 and 0 = none). colour null: the strength stays. `teal`: the picture shows real teal, so its green stays; otherwise
 * green above the mean of red and blue is a cast.
 */
export function settleHydrogen(img, { colour, hue }, { teal = measureTwoColours(img).teal != null } = {}) {
  const { W, H } = img, rows = rowsOf(img), l = pictureLevels(rows), body = l?.bright == null ? null : bodyFrom(l), measured = rs => ({ strength: strengthOf(rs, l.sky, body), hue: hydrogenOf(rs, l.from, l.sky, body)?.hue ?? null }), before = body == null ? null : measured(rows);
  if (before?.strength == null) return { ch: img.ch, before: null, after: null, k: 1, warm: 0 }; colour ??= before.strength;
  let ch = img.ch; if (!teal) { const [r, g, b] = ch.map(a => soft(a, W, H, 2)), over = g.map((v, k) => Math.max(0, v - (r[k] + b[k]) / 2)); ch = [ch[0], ch[1].map((v, k) => (v > 0 ? Math.max(0, v - over[k]) : v)), ch[2]]; }
  const start = rowsOf({ W, H, ch }), inside = v => ramp(v, 1.15 * l.sky, 1.3 * l.from), turned = (rs, warm, k) => rs.map(([r, g, b, ...rest]) => { const c = warmer(r, g, b, warm, redLead(r, g, b)), v = Math.max(...c), f = k == null ? 1 : stronger(...c, k, inside(v)); return [...c.map(x => v - (v - x) * f), ...rest]; });
  const short = m => (m.hue == null || hue == null ? 0 : Math.max(0, hue - m.hue)), done = m => Math.abs(m.strength - colour) <= NEAR.strength && short(m) <= NEAR.hue; if (done(before)) return { ch, before, after: before, k: 1, warm: 0 };
  const [r, g, b] = ch.map(a => soft(a, W, H, 2)), aim = { strength: colour, hue }; let best = null;
  for (let i = 0; i < ROUNDS; i++) {
    const warm = short(measured(start)) <= NEAR.hue ? 0 : reach(w => measured(turned(start, w)).hue ?? 90, aim.hue, 0, 2), k = reach(x => measured(turned(start, warm, x)).strength, aim.strength, ...K), out = ch.map(a => new Float32Array(a.length));
    for (let p = 0; p < r.length; p++) {
      const lead = redLead(r[p], g[p], b[p]), s = warmer(r[p], g[p], b[p], warm, lead), v = Math.max(...s), f = stronger(...s, k, inside(v)), c = warmer(ch[0][p], ch[1][p], ch[2][p], warm, lead), hi = Math.max(c[0], c[1], c[2]); for (let j = 0; j < 3; j++) out[j][p] = clamp(hi - (hi - c[j]) * f);
    }
    const after = measured(rowsOf({ W, H, ch: out })), miss = Math.abs(after.strength - colour) + short(after) / 60; if (!best || miss < best.miss) best = { ch: out, after, k, warm, miss }; if (done(after)) break;
    aim.strength += colour - after.strength; if (warm > 0) aim.hue += short(after);
  }
  const { miss, ...told } = best; return { before, ...told };
}
