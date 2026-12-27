// The colour of glowing hydrogen in a stretched starless nebula, brought to a wanted strength and hue. How far each has to go is
// worked out on the picture's own blocks and checked on its pixels. The strongest channel of a place never changes, so the levels stay.
// Hue goes one way only, from crimson towards orange-red (the user's word, 2026-12-25), and only where red leads: pink with blue light
// in it (M8, M42) and blue nebulae keep theirs. For two gases side by side: two-colours.mjs settleTwoColours.
import { bodyFrom, hydrogenOf, strengthOf } from './finish-measure.mjs';
import { redExcess } from './hue.mjs';
import { pictureLevels } from './picture-levels.mjs';
import { measureTwoColours } from './two-colours.mjs';
import { clamp, ramp, rowsOf, soft } from './pixels.mjs';
import { ownOf } from './galaxy-colour.mjs';

/**
 * most: no place gets a stronger colour; blue: share of the green the blue may keep; orange: the most red that goes into the green; pale: part of the change bright pale places are spared;
 * k: how many times the weakest colours may gain (vivid in stretch-plan.mjs: 2.3); trust: from which height above the sky, against that of the bright parts, a colour may gain (near the sky it is mostly the sky's own).
 */
const MOST = 0.9, BLUE = 0.92, ORANGE = 0.12, PALE = 1 / 3, K = [0.15, 3], TRUST = [0.05, 0.3], NEAR = { strength: 0.01, hue: 1 }, ROUNDS = 4, NONE = 0.05, FULL = [0.25, 0.55], REDDEST = 0.75;

/**
 * From which lead of red a place of this nebula turns like hydrogen: that of its own reddest quarter. Paler gas turns by as much less as it is paler. With one fixed limit for all nebulae, two pale pinks
 * that differ slightly were treated so differently that one looked like a stain in the other (NGC 281), and hydrogen that is pale everywhere would hardly turn at all.
 */
const fullLead = (rows, body) => { const some = rows.filter(([r, g, b]) => r > body && redExcess(r, g, b) > NONE).map(([r, g, b]) => redExcess(r, g, b)).sort((a, b) => a - b); return some.length < 12 ? FULL[0] : clamp(some[Math.floor(some.length * REDDEST)], ...FULL); };
/** How much of a hydrogen place it is, 0 to 1, rising evenly; pink with much blue in it is none. */
const leadOf = (r, g, b, full) => clamp((redExcess(r, g, b) - NONE) / (full - NONE));
/** Hue step on one colour: `warm` 0 to 1 takes blue out, 1 to 2 also brings red into the green; `lead` = leadOf there. */
const warmer = (r, g, b, warm, lead) => [r, g + ORANGE * clamp(warm - 1) * lead * Math.max(0, r - g), b - clamp(warm) * lead * Math.max(0, b - BLUE * g)];
/**
 * Factor on the distance of every channel from the strongest one. The strength of a place is taken above the sky, where the stretch keeps it as in the raw data, so each place gets its own colour
 * made more vivid: star clouds stay pale beside strongly coloured gas. No channel ends below the sky.
 */
function stronger(r, g, b, k, sky, height) {
  const v = Math.max(r, g, b), h = v - sky, q = (v - Math.min(r, g, b)) / h; if (!(h > 0.02 * height) || q < 1e-4) return 1; const s = Math.min(1, q), near = ramp(h / height, 0.02, 0.06);
  const f = MOST * (1 - Math.exp(-k * s / MOST)) / q, all = f > 1 ? ramp(h / height, ...TRUST) : near, spared = 1 - PALE * ramp(v, 0.5, 0.9) * (1 - ramp(s, 0.2, 0.5)); return Math.min(1 + (f - 1) * all * spared, 1 + (1 / q - 1) * near);
}
/**
 * The light of stars on dust: one blue, stronger here and paler there, on the line from white through the nebula's own colour. What is more violet or greener than that comes from the lens (violet around bright
 * stars) or from the sky, and gets the green that belongs to its blue. Read from the calm colour (SMOOTH); red gas and what does not stand clear of the sky stay.
 */
const SMOOTH = 8, BLUER = 0.3, SOME = 0.2;
function likeStars(ch, W, H, rows, sky, height) {
  const own = ownOf(rows, sky, SOME); if (!(own?.tint[1] > BLUER)) return ch; const slope = own.tint[0] / own.tint[1], calm = ch.map(a => soft(a, W, H, SMOOTH));
  return [ch[0], ch[1].map((v, k) => { const [r, g, b] = calm.map(a => a[k] - sky); if (!(v > 0 && r > 0 && b > r)) return v; const x = Math.log(b / r); return clamp(v + (r * Math.exp(slope * x) - g) * ramp(b / height, ...TRUST) * ramp(x, 0, BLUER)); }), ch[2]];
}
/** Smallest x in [lo, hi] at which the rising f(x) reaches `wanted`. */
const reach = (f, wanted, lo, hi) => { if (f(hi) <= wanted) return hi; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (f(m) < wanted) lo = m; else hi = m; } return hi; };

/**
 * Returns { ch, before, after, k, warm }: before and after = { strength, hue }, strength over the whole body (strengthOf), hue of its hydrogen or null without any; k and warm
 * = the amounts that were needed (1 and 0 = none). colour null: the strength stays. `teal`: the picture shows real teal, so its green stays; otherwise
 * green above the mean of red and blue is a cast. `green` decides that instead where the light is star light: 'own' = the nebula's own stays, the same everywhere (likeStars, reflection nebulae), a number = so much of it, against the
 * height above the sky, may stand above the mean of red and blue: none in a galaxy. Whatever its temperature, a star's green lies below that mean.
 */
export function settleHydrogen(img, { colour, hue, green }, { teal = green === undefined && measureTwoColours(img).teal != null } = {}) {
  const { W, H } = img, rows = rowsOf(img), l = pictureLevels(rows), body = l?.bright == null ? null : bodyFrom(l), measured = rs => ({ strength: strengthOf(rs, l.sky, body), hue: hydrogenOf(rs, l.from, l.sky, body)?.hue ?? null }), before = body == null ? null : measured(rows);
  if (before?.strength == null) return { ch: img.ch, before: null, after: null, k: 1, warm: 0 }; colour ??= before.strength;
  let ch = img.ch; const share = typeof green === 'number' ? green : 0; if (green === undefined ? !teal : green !== 'own') { const [r, g, b] = ch.map(a => soft(a, W, H, 2)), over = g.map((v, k) => Math.max(0, v - (r[k] + b[k]) / 2 - share * Math.max(0, Math.max(r[k], b[k]) - l.sky))); ch = [ch[0], ch[1].map((v, k) => (v > 0 ? Math.max(0, v - over[k]) : v)), ch[2]]; }
  const height = l.bright - l.sky; if (green === 'own') ch = likeStars(ch, W, H, rows, l.sky, height);
  const start = rowsOf({ W, H, ch }), full = fullLead(start, body), turned = (rs, warm, k) => rs.map(([r, g, b, ...rest]) => { const c = warmer(r, g, b, warm, leadOf(r, g, b, full)), v = Math.max(...c), f = k == null ? 1 : stronger(...c, k, l.sky, height); return [...c.map(x => v - (v - x) * f), ...rest]; });
  const short = m => (m.hue == null || hue == null ? 0 : Math.max(0, hue - m.hue)), done = m => Math.abs(m.strength - colour) <= NEAR.strength && short(m) <= NEAR.hue; if (done(before)) return { ch, before, after: before, k: 1, warm: 0 };
  const [r, g, b] = ch.map(a => soft(a, W, H, 2)), aim = { strength: colour, hue }; let best = null;
  for (let i = 0; i < ROUNDS; i++) {
    const warm = short(measured(start)) <= NEAR.hue ? 0 : reach(w => measured(turned(start, w)).hue ?? 90, aim.hue, 0, 2), k = reach(x => measured(turned(start, warm, x)).strength, aim.strength, ...K), out = ch.map(a => new Float32Array(a.length));
    for (let p = 0; p < r.length; p++) {
      const lead = leadOf(r[p], g[p], b[p], full), s = warmer(r[p], g[p], b[p], warm, lead), f = stronger(...s, k, l.sky, height), c = warmer(ch[0][p], ch[1][p], ch[2][p], warm, lead), hi = Math.max(c[0], c[1], c[2]), top = Math.max(s[0], s[1], s[2]);
      for (let j = 0; j < 3; j++) out[j][p] = clamp(f > 1 ? c[j] - (top - s[j]) * (f - 1) : hi - (hi - c[j]) * f);   // what is added comes from the smoothed colour, or the grain would grow with it
    }
    const after = measured(rowsOf({ W, H, ch: out })), miss = Math.abs(after.strength - colour) + short(after) / 60; if (!best || miss < best.miss) best = { ch: out, after, k, warm, miss }; if (done(after)) break;
    aim.strength += colour - after.strength; if (warm > 0) aim.hue += short(after);
  }
  const { miss, ...told } = best; return { before, ...told };
}
