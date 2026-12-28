// More contrast in the larger detail (10 and 50 px) of a stretched starless nebula, in brightness and in colour, only where that detail
// stands clear of the grain and only in the object. Finer detail is the business of sharpen_fine (fine-detail.mjs).
import { grainOf, measureFinish } from './finish-measure.mjs';
import { brightness, clamp, ramp, soft } from './pixels.mjs';

/** BARE: a sky with less grain than this part of the object's was smoothed and tells nothing; then SPECKLE of the grain of the object counts, what is left of plain grain at the two larger sizes. */
/** LOSE: no place gets darker by more than this part of its height above the sky, or dark rims appear beside bright edges. */
const SIZES = [1, 10, 50], LIMIT = 0.1, LOSE = 0.25, CLEAR = [1.5, 4], TOP = [0.85, 0.95], CALMEST = 0.1, KEEP = 1.1, ROOF = 0.97, BARE = 0.1, SPECKLE = [0.28, 0.028], FULL = 0.95, AROUND = 8, TWICE = 2;

/**
 * `alike`: light of one colour (reflection nebulae). All channels grow by the same factor, or blue, the strongest, comes to its limit first and bright threads turn yellow (M45, 2026-12-27).
 * `room`: where the detail goes over the top (FULL), that place comes down, all colours alike, by TWICE the mean of what is too much within AROUND px, and by the part it comes down it also gets paler: the colours move
 * towards the strongest, all in proportion. For nebulae whose levels settle_tone sets afterwards. Cut off at white, the threads in the rim of the Crescent were gone. Without getting paler, or with the whole picture taken
 * down, the bar of M17 no longer glowed; with half of the lost light given back to each colour, some caught up with the strongest and M42's core had grey blotches; each colour by itself turned the Crescent's rim green.
 * The brightest places gain like the rest here (no TOP), or they come down with their surroundings and the hot spot of the Bubble is a grey hole (2026-12-28).
 * Returns { ch, gain, held }: `gain` = by which part the detail grew; `held`: less than asked for, because the object would have got more grain than `grain` or than it had.
 */
export function raiseDetail(img, { gain = 0.4, grain = 0, alike = false, room = false } = {}) {
  const { W, H, ch } = img, N = W * H, m = measureFinish(img); if (!m || m.bright == null) return { ch, gain: 0, held: false };
  const L = brightness(img), full = L.map(v => (v > 0 ? 1 : 0)), part = soft(full, W, H, SIZES[2]), base = soft(L, W, H, 6), where = L.map((v, k) => ramp(base[k], m.sky * 1.15, m.from * 1.3) * (room ? 1 : 1 - ramp(v, ...TOP))), cover = SIZES.map(s => soft(full, W, H, s));
  // every channel by itself: threads often differ from the gas around them in colour alone (M42), and what is only grain in one channel gains nothing there
  let adds = (alike ? [L] : ch).map(x => {
    const [a, b, c] = SIZES.map((s, i) => soft(x, W, H, s).map((v, k) => (cover[i][k] > 0 ? v / cover[i][k] : 0))), add = new Float32Array(N);
    for (const [i, [fine, broad, size]] of [[a, b, SIZES[1]], [b, c, SIZES[2]]].entries()) {
      const d = fine.map((v, k) => (full[k] ? v - broad[k] : 0)), local = soft(d.map(v => v * v), W, H, size).map(Math.sqrt), some = []; for (let k = 0; k < N; k += 13) if (full[k] && part[k] > 0.99) some.push(local[k]);
      const least = Float32Array.from(some).sort()[Math.floor(some.length * CALMEST)], calm = m.grain > BARE * m.objectGrain ? least * Math.max(1, m.objectGrain / m.grain) : Math.max(least, m.objectGrain * (i ? SPECKLE[1] : SPECKLE[0]));   // its grain at this size: the calmest places of the picture
      for (let k = 0; k < N; k++) add[k] += clamp(d[k], -LIMIT, LIMIT) * ramp(local[k] / Math.max(calm, 1e-6), ...CLEAR);
    }
    return add.map((v, k) => v * where[k]);
  });
  if (alike) { const [add] = adds; adds = ch.map(x => { const own = soft(x, W, H, 6); return add.map((v, k) => (v ? v * clamp((own[k] - m.sky) / Math.max(base[k] - m.sky, 1e-4), 0, 3) : 0)); }); }
  const most = Math.max(grain, KEEP * m.objectGrain), level = (l, d) => { if (d >= 0) return l + d; const h = l - m.sky; return h > 0 ? l - h * LOSE * (1 - Math.exp(d / (h * LOSE))) : l; }, 
    // where the colour has to stay: the nearer to white, the less a place may still rise, all channels alike, so it keeps its colour
    share = (k, g) => { if (!alike) return 1; const v = Math.max(ch[0][k], ch[1][k], ch[2][k]), rise = Math.max(...ch.map((x, c) => x[k] + g * adds[c][k])) - v, room = Math.max(ROOF - v, 1e-4); return rise > 0 ? room * (1 - Math.exp(-rise / room)) / rise : 1; },
    out = g => { const part = L.map((v, k) => (v > 0 ? share(k, g) : 0)); return { W, H, ch: ch.map((x, c) => x.map((v, k) => (L[k] > 0 ? clamp(level(v, g * part[k] * adds[c][k]), 0, room ? 9 : 1) : v))) }; };
  let now = gain, r = out(now); for (let i = 0; i < 5 && grainOf(r, m.from) > most; i++) { now *= 0.6; r = out(now); }
  if (!room) return { ch: r.ch, gain: now, held: now < gain };
  const strongest = r.ch[0].map((v, k) => Math.max(v, r.ch[1][k], r.ch[2][k])), over = soft(strongest.map(v => Math.max(0, v - FULL)), W, H, AROUND), high = FULL - m.sky, stays = over.map(v => high / (high + TWICE * v)), down = (v, k) => (v > m.sky ? m.sky + (v - m.sky) * stays[k] : v);
  return { ch: r.ch.map(x => x.map((v, k) => { if (!(over[k] > 0)) return clamp(v); const low = down(v, k); return clamp(low + (1 - stays[k]) * (down(strongest[k], k) - low)); })), gain: now, held: now < gain };
}
