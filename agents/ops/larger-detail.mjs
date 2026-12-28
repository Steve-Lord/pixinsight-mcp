// More contrast in the larger detail (10 and 50 px) of a stretched starless nebula, in brightness and in colour, only where that detail
// stands clear of the grain and only in the object. Finer detail is the business of sharpen_fine (fine-detail.mjs).
import { grainOf, measureFinish } from './finish-measure.mjs';
import { brightness, clamp, ramp, soft } from './pixels.mjs';

/** BARE: a sky with less grain than this part of the object's was smoothed and tells nothing; then SPECKLE of the grain of the object counts, what is left of plain grain at the two larger sizes. */
/** LOSE: no place gets darker by more than this part of its height above the sky, or dark rims appear beside bright edges. */
const SIZES = [1, 10, 50], LIMIT = 0.1, LOSE = 0.25, CLEAR = [1.5, 4], TOP = [0.85, 0.95], CALMEST = 0.1, KEEP = 1.1, ROOF = 0.97, BARE = 0.1, SPECKLE = [0.28, 0.028];
/** Bright gas (`room`): what counts as such; its mean within AROUND px goes from CREST[0].. to at most CREST[1]; threads of THREADS px get BACK of what that took, where the gas is bright all around (INSIDE); single peaks ease off from PEAK. */
const BRIGHT = [0.45, 0.75], AROUND = 8, CREST = [0.65, 0.88], THREADS = [0.8, 4], INSIDE = [0.5, 0.9], BACK = 3, PEAK = 0.92;

/**
 * `alike`: light of one colour (reflection nebulae). All channels grow by the same factor, or blue, the strongest, comes to its limit first and bright threads turn yellow (M45, 2026-12-27).
 * `room`: bright gas comes down as a whole and makes room for its detail. For nebulae whose levels settle_tone sets afterwards. Cut off at white, the threads in the rim of the Crescent were gone. What comes down is the mean of the
 * bright gas around a place, so the brighter gas stays the brighter one (taken down by how much too much it was, the crest of that rim ended level with its slopes), and only the smooth part of it: fine threads are given back what
 * they lost, more than once, because settle_tone presses the top again. Not at the edges of bright gas, or it gets a dark outline. By the part a place comes down it also gets paler, the colours moving towards the strongest, all in
 * proportion: otherwise the bar of M17 no longer glowed, M42's core had grey blotches, or the Crescent's rim turned green. No limit near white here (TOP), or the hot spot of the Bubble is a grey hole. All 2026-12-28.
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
  const lead = r.ch[0].map((v, k) => Math.max(v, r.ch[1][k], r.ch[2][k])), bright = lead.map(v => ramp(v, ...BRIGHT)), within = (x, s) => { const a = soft(x.map((v, k) => v * bright[k]), W, H, s), b = soft(bright, W, H, s); return a.map((v, k) => (bright[k] > 0 ? v / Math.max(b[k], 1e-6) : 0)); };
  const mean = within(lead, AROUND), most1 = mean.reduce((a, v) => Math.max(a, v), 0), end = { gain: now, held: now < gain }; if (most1 <= CREST[1]) return { ch: r.ch.map(x => x.map(v => clamp(v))), ...end };
  // the part of its height above the sky each place keeps: the mean of the bright gas goes from CREST[0]..most1 to CREST[0]..CREST[1], half of it evenly, half softly at the start
  const share1 = (CREST[1] - CREST[0]) / (most1 - CREST[0]), bend = (1 / share1 - 1) / (most1 - CREST[0]), keeps = mean.map((v, k) => { const d = v - CREST[0]; return d > 0 ? 1 - bright[k] * (1 - (CREST[0] + d * (share1 + 1 / (1 + bend * d)) / 2 - m.sky) / (v - m.sky)) : 1; });
  const deep = soft(bright, W, H, THREADS[1]).map(v => ramp(v, ...INSIDE)), lows = r.ch.map(x => { const [a, b] = THREADS.map(s => within(x, s)); return x.map((v, k) => (keeps[k] < 1 && v > m.sky ? m.sky + (v - m.sky) * keeps[k] + BACK * (1 - keeps[k]) * bright[k] * deep[k] * (a[k] - b[k]) : v)); });
  const top = lows[0].map((v, k) => Math.max(v, lows[1][k], lows[2][k])), eased = top.map(v => { const u = v - PEAK; return u > 0 ? (PEAK + u / (1 + u / (1 - PEAK)) - m.sky) / (v - m.sky) : 1; });
  return { ch: lows.map(x => x.map((v, k) => { if (keeps[k] === 1) return clamp(v); const low = v > m.sky ? m.sky + (v - m.sky) * eased[k] : v; return clamp(low + (1 - keeps[k]) * (m.sky + (top[k] - m.sky) * eased[k] - low)); })), ...end };
}
