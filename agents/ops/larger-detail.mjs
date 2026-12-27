// More contrast in the larger detail (10 and 50 px) of a stretched starless nebula, in brightness and in colour, only where that detail
// stands clear of the grain and only in the object. Finer detail is the business of sharpen_fine (fine-detail.mjs).
import { grainOf, measureFinish } from './finish-measure.mjs';
import { brightness, clamp, median, ramp, rowsOf, soft } from './pixels.mjs';

/** LOSE: no place gets darker by more than this part of its height above the sky, or dark rims appear beside bright edges. */
const SIZES = [1, 10, 50], LIMIT = 0.1, LOSE = 0.25, CLEAR = [1.5, 4], TOP = [0.85, 0.95], CALMEST = 0.1, KEEP = 1.1, STANDS = 8, LEAST = 0.05, ROOF = 0.97;

/** Width in pixels of a disc as large as the object. */
export function widthOf(img) { const m = measureFinish(img), rows = rowsOf(img); return m?.from == null ? null : Math.sqrt(4 / Math.PI * img.W * img.H * rows.filter(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b > m.from).length / Math.max(rows.length, 1)); }
/** Where the bright inner disc begins and is fully reached, between sky and bright parts. */
const INNER = [0.45, 0.7];
/** Contrast of the detail up to 10 px in the bright inner disc of a galaxy, against its height above the sky; null without one. A curve that lifts the disc and keeps the core below white takes it away. */
export function innerDetail(img) {
  const { W, H } = img, m = measureFinish(img); if (m?.bright == null) return null; const L = brightness(img), a = soft(L, W, H, SIZES[0]), b = soft(L, W, H, SIZES[1]), power = soft(a.map((v, k) => (v - b[k]) ** 2), W, H, SIZES[1]), from = m.sky + INNER[1] * (m.bright - m.sky), some = [];
  for (let k = 0; k < L.length; k += 7) if (L[k] > 0 && b[k] > from && b[k] < TOP[0]) some.push(Math.sqrt(power[k]) / (b[k] - m.sky)); return some.length < 200 ? null : median(some);
}

/** What of a band `d` is the shape of the galaxy itself: its median among the places that are equally bright in `key`. */
function ownShape(d, key, where, steps = 64) {
  const some = []; for (let k = 0; k < d.length; k += 5) if (where[k] > 0) some.push([key[k], d[k]]); if (some.length < 50 * steps) return null; some.sort((p, q) => p[0] - q[0]);
  // steps of 20 places at the top and wider ones below: the peak is small, and it is what matters here
  const at = []; for (let end = some.length, i = 0; end > 0 && i < steps; i++) { const n = i === steps - 1 ? end : Math.min(end, Math.ceil(20 * 1.15 ** i)), part = some.slice(end - n, end); at.unshift([part[part.length >> 1][0], median(part.map(p => p[1]))]); end -= n; }
  return v => { let i = 0, j = at.length - 1; if (v <= at[0][0]) return at[0][1]; if (v >= at[j][0]) return at[j][1]; while (j - i > 1) { const m = (i + j) >> 1; if (at[m][0] <= v) i = m; else j = m; } return at[i][1] + (at[j][1] - at[i][1]) * (v - at[i][0]) / Math.max(at[j][0] - at[i][0], 1e-9); };
}

/**
 * 1 where the detail of a galaxy may grow, 0 in and close around things that stand out by themselves, such as a companion: `d` = the wide band of the brightness, without the galaxy's own shape. Such a thing
 * lies STANDS times as far above its surroundings as half of the galaxy's places do. M32 was lifted by 0.17 as if it were detail and ended as a white disc with a ring.
 */
function besideCompanions(d, where, W, H, width) {
  const some = []; for (let k = 0; k < d.length; k += 7) if (where[k] > 0.5) some.push(Math.abs(d[k])); if (some.length < 200) return null; const limit = Math.max(LEAST, STANDS * median(some)), out = d.map((v, k) => (where[k] > 0 && v > limit ? 1 : 0)); if (!out.some(v => v)) return null;
  const near = soft(out, W, H, width / 2).map(v => (v > 0.01 ? 1 : 0)); return soft(near, W, H, width / 4).map(v => 1 - v);
}

/** `size`: width of the object, given for galaxies: their own shape, brighter towards the middle, is no detail (ownShape), and no detail is wider than a tenth of it (at half height; a sigma of width / 24). `inner`: only the bright inner disc gains. `alike`: light of one colour (reflection nebulae); all channels grow by the same factor, or blue, the strongest, would come to its limit first and leave bright places pale. Returns { ch, gain, held }: `gain` = by which part the detail grew; `held`: less than asked for, because the object would have got more grain than `grain` or than it had. */
export function raiseDetail(img, { gain = 0.4, grain = 0, size = null, inner = false, alike = false } = {}) {
  const wide = size == null ? SIZES[2] : Math.min(SIZES[2], Math.max(3, size / 24)), sizes = wide === SIZES[2] ? SIZES : [SIZES[0], Math.min(SIZES[1], 0.6 * wide), wide];
  const { W, H, ch } = img, N = W * H, m = measureFinish(img); if (!m || m.bright == null) return { ch, gain: 0, held: false };
  const L = brightness(img), full = L.map(v => (v > 0 ? 1 : 0)), part = soft(full, W, H, sizes[2]), base = soft(L, W, H, 6), [low, high] = inner ? INNER.map(x => m.sky + x * (m.bright - m.sky)) : [m.sky * 1.15, m.from * 1.3], where = L.map((v, k) => ramp(base[k], low, high) * (1 - ramp(v, ...TOP))), cover = sizes.map(s => soft(full, W, H, s));
  const free = size == null || inner ? null : (() => { const [b, c] = [1, 2].map(i => soft(L, W, H, sizes[i]).map((v, k) => (cover[i][k] > 0 ? v / cover[i][k] : 0))), d = b.map((v, k) => (full[k] ? v - c[k] : 0)), own = ownShape(d, b, where); if (own) for (let k = 0; k < N; k++) if (where[k] > 0) d[k] -= own(b[k]); return besideCompanions(d, where, W, H, sizes[2]); })();
  // every channel by itself: threads often differ from the gas around them in colour alone (M42), and what is only grain in one channel gains nothing there
  let adds = (alike ? [L] : ch).map(x => {
    const [a, b, c] = sizes.map((s, i) => soft(x, W, H, s).map((v, k) => (cover[i][k] > 0 ? v / cover[i][k] : 0))), add = new Float32Array(N);
    for (const [fine, broad, width] of [[a, b, sizes[1]], [b, c, sizes[2]]]) {
      const d = fine.map((v, k) => (full[k] ? v - broad[k] : 0)), own = size == null || inner ? null : ownShape(d, b, where); if (own) for (let k = 0; k < N; k++) if (where[k] > 0) d[k] -= own(b[k]);
      const local = soft(d.map(v => v * v), W, H, width).map(Math.sqrt), some = []; for (let k = 0; k < N; k += 13) if (full[k] && part[k] > 0.99) some.push(local[k]);
      const calm = Float32Array.from(some).sort()[Math.floor(some.length * CALMEST)] * Math.max(1, m.objectGrain / m.grain || 1);   // its grain at this size: the calmest places of the picture
      for (let k = 0; k < N; k++) add[k] += clamp(d[k], -LIMIT, LIMIT) * ramp(local[k] / Math.max(calm, 1e-6), ...CLEAR);
    }
    return add.map((v, k) => v * where[k] * (free ? free[k] : 1));
  });
  if (alike) { const [add] = adds; adds = ch.map(x => { const own = soft(x, W, H, 6); return add.map((v, k) => (v ? v * clamp((own[k] - m.sky) / Math.max(base[k] - m.sky, 1e-4), 0, 3) : 0)); }); }
  const most = Math.max(grain, KEEP * m.objectGrain), level = (l, d) => { if (d >= 0) return l + d; const h = l - m.sky; return h > 0 ? l - h * LOSE * (1 - Math.exp(d / (h * LOSE))) : l; }, 
    // where the colour has to stay: the nearer to white, the less a place may still rise, all channels alike, so it keeps its colour
    share = (k, g) => { if (size == null && !alike) return 1; const v = Math.max(ch[0][k], ch[1][k], ch[2][k]), rise = Math.max(...ch.map((x, c) => x[k] + g * adds[c][k])) - v, room = Math.max(ROOF - v, 1e-4); return rise > 0 ? room * (1 - Math.exp(-rise / room)) / rise : 1; },
    out = g => { const part = L.map((v, k) => (v > 0 ? share(k, g) : 0)); return { W, H, ch: ch.map((x, c) => x.map((v, k) => (L[k] > 0 ? clamp(level(v, g * part[k] * adds[c][k])) : v))) }; };
  let now = gain, r = out(now); for (let i = 0; i < 5 && grainOf(r, m.from) > most; i++) { now *= 0.6; r = out(now); }
  return { ch: r.ch, gain: now, held: now < gain };
}
