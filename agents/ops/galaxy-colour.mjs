// The colours of a galaxy in a stretched starless picture. All of its stars together have a colour, its own; the core lies on the yellow side of it, arms on the blue
// side, dust lanes on the red. Made stronger away from grey, all of that sinks into the own colour: M31 became orange with brown arms (2026-12-27). So the differences
// are made more vivid around the own colour, as far as they are such as star light has, and the own colour stays. Both are wanted as the raw data have them, so a second time changes nothing.
import { pictureLevels } from './picture-levels.mjs';
import { FEW, MOST, along, channels, logs, ownColour, starLight } from './own-colour.mjs';
import { clamp, ramp, rowsOf, soft } from './pixels.mjs';

/** K: small differences grow so many times. TRUST: from which height above the sky, against that of the bright parts, a colour may change; next to the sky it is mostly the sky's own. CALM: sigma of the colours in clear and in faint places. */
const K = [1, 3], TRUST = [0.05, 0.3], CALM = [2, 8], CLEAR = [0.1, 0.35], NEAR = 0.05, FAINTEST = 0.02;
const grown = (d, k) => (d > 1e-6 ? Math.max(1, MOST * (1 - Math.exp(-k * d / MOST)) / d) : 1);
/** Smallest x in [lo, hi] at which the rising f(x) reaches `wanted`. */
const reach = (f, wanted, lo, hi) => { if (f(hi) <= wanted) return hi; if (f(lo) >= wanted) return lo; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (f(m) < wanted) lo = m; else hi = m; } return hi; };
/** The same of the brightest `part` of the rows of a picture. */
export const ownOf = (rows, sky, part) => { const some = rows.map(r => [r[0] - sky, r[1] - sky, r[2] - sky]).sort((a, b) => Math.max(...b) - Math.max(...a)); return ownColour(some.slice(0, Math.max(FEW, Math.round(part * some.length)))); };

/** What of it is off in a picture, as offGoal names it. */
export function offOwn(img, goals) {
  const own = goals.own, is = own && ownOf(rowsOf(img), goals.sky, own.part); if (!is) return []; const s = t => 1 - Math.min(...channels(t)), off = []; if (Math.max(...is.tint.map((v, i) => Math.abs(v - own.tint[i]))) > 1.5 * NEAR) off.push({ what: 'own colour', is: s(is.tint), wanted: s(own.tint) }); if (Math.abs(is.spread - own.spread) > Math.max(0.015, 0.25 * own.spread)) off.push({ what: 'colour differences', is: is.spread, wanted: own.spread }); return off;
}

/** `goals`: { sky, green, own: wantedOwn of the raw data }. The strongest channel of a place stays, so the levels do. Returns { ch, before, after, k }: own colours before and after, k = how many times small differences grew. Without `own` only the green goes. */
export function settleGalaxy(img, { sky, green = 0, own = null }) {
  const { W, H, ch } = img, rows = rowsOf(img), l = pictureLevels(rows), none = { ch, before: null, after: null, k: 1 }; if (l?.bright == null) return none; const part = own?.part ?? 0.25, before = ownOf(rows, sky, part), aim = own && before ? own : null, height = l.bright - sky; if (!before) return none;
  const turn = (c, k, t) => { if (!aim) return channels(c, green); const d = [c[0] - before.tint[0], c[1] - before.tint[1]], x = along(d), more = starLight(x * (grown(Math.abs(x), k) - 1)); return channels(c.map((v, i) => v + t * (aim.tint[i] + d[i] + more[i] - v)), green); };
  const rowsWith = k => rows.map(([r, g, b]) => { const p = [r - sky, g - sky, b - sky], v = Math.max(...p); return v > 0 ? turn(logs(p), k, ramp(v / height, ...TRUST)).map(x => sky + v * x) : [r, g, b]; }), k = aim ? reach(x => ownOf(rowsWith(x), sky, part)?.spread ?? 0, aim.spread, ...K) : 1;
  const [fine, wide] = CALM.map(s => ch.map(a => soft(a, W, H, s))), out = ch.map(a => Float32Array.from(a));
  for (let q = 0; q < W * H; q++) {
    if (!(ch[0][q] + ch[1][q] + ch[2][q] > 0)) continue; const p = [0, 1, 2].map(c => fine[c][q] - sky), v = Math.max(...p); if (!(v > FAINTEST * height)) continue; const far = [0, 1, 2].map(c => wide[c][q] - sky), top = Math.max(...far), w = ramp(v / height, ...CLEAR), c = logs(p), from = top > 0 ? logs(far).map((x, i) => x + w * (c[i] - x)) : c;
    // how a colour moves is read from the calm colour; what is added to a place is as smooth as that, or the grain would grow with it
    const is = channels(from), to = turn(from, k, ramp(v / height, ...TRUST)); for (let i = 0; i < 3; i++) out[i][q] = clamp(ch[i][q] + v * (to[i] - is[i]) * ramp(v / height, FAINTEST, 2 * FAINTEST));
  }
  return { ch: out, before, after: ownOf(rowsOf({ W, H, ch: out }), sky, part), k };
}
