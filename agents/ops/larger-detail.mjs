// More contrast in the larger detail (10 and 50 px) of a stretched starless nebula, in brightness and in colour, only where that detail
// stands clear of the grain and only in the object. Finer detail is the business of sharpen_fine (fine-detail.mjs).
import { grainOf, measureFinish } from './finish-measure.mjs';
import { brightness, clamp, ramp, soft } from './pixels.mjs';

/** LOSE: no place gets darker by more than this part of its height above the sky, or dark rims appear beside bright edges. */
const SIZES = [1, 10, 50], LIMIT = 0.1, LOSE = 0.25, CLEAR = [1.5, 4], TOP = [0.85, 0.95], CALMEST = 0.1, KEEP = 1.1;

/** Returns { ch, gain, held }: `gain` = by which part the detail grew; `held`: less than asked for, because the object would have got more grain than `grain` or than it had. */
export function raiseDetail(img, { gain = 0.4, grain = 0 } = {}) {
  const { W, H, ch } = img, N = W * H, m = measureFinish(img); if (!m || m.bright == null) return { ch, gain: 0, held: false };
  const L = brightness(img), full = L.map(v => (v > 0 ? 1 : 0)), part = soft(full, W, H, SIZES[2]), base = soft(L, W, H, 6), where = L.map((v, k) => ramp(base[k], m.sky * 1.15, m.from * 1.3) * (1 - ramp(v, ...TOP))), cover = SIZES.map(s => soft(full, W, H, s));
  // every channel by itself: threads often differ from the gas around them in colour alone (M42), and what is only grain in one channel gains nothing there
  const adds = ch.map(x => {
    const [a, b, c] = SIZES.map((s, i) => soft(x, W, H, s).map((v, k) => (cover[i][k] > 0 ? v / cover[i][k] : 0))), add = new Float32Array(N);
    for (const [fine, broad, size] of [[a, b, SIZES[1]], [b, c, SIZES[2]]]) {
      const d = fine.map((v, k) => (full[k] ? v - broad[k] : 0)), local = soft(d.map(v => v * v), W, H, size).map(Math.sqrt), some = []; for (let k = 0; k < N; k += 13) if (full[k] && part[k] > 0.99) some.push(local[k]);
      const calm = Float32Array.from(some).sort()[Math.floor(some.length * CALMEST)] * Math.max(1, m.objectGrain / m.grain || 1);   // its grain at this size: the calmest places of the picture
      for (let k = 0; k < N; k++) add[k] += clamp(d[k], -LIMIT, LIMIT) * ramp(local[k] / Math.max(calm, 1e-6), ...CLEAR);
    }
    return add.map((v, k) => v * where[k]);
  });
  const most = Math.max(grain, KEEP * m.objectGrain), level = (l, d) => { if (d >= 0) return l + d; const h = l - m.sky; return h > 0 ? l - h * LOSE * (1 - Math.exp(d / (h * LOSE))) : l; }, out = g => ({ W, H, ch: ch.map((x, c) => x.map((v, k) => (L[k] > 0 ? clamp(level(v, g * adds[c][k])) : v))) });
  let now = gain, r = out(now); for (let i = 0; i < 5 && grainOf(r, m.from) > most; i++) { now *= 0.6; r = out(now); }
  return { ch: r.ch, gain: now, held: now < gain };
}
