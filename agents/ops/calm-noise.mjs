// Takes grain out of a stretched starless picture until its sky has no more than wanted. How much noise there is at each brightness is read
// from the calmest places of that brightness in the picture itself; whatever varies more than that is structure and stays. After the
// scripts behind the export2 pictures of 2026-12-26.
import { grainOf } from './finish-measure.mjs';
import { box, brightness, clamp, ramp, soft } from './pixels.mjs';

const LEVELS = 40, CALM = 0.3, OVER = 1.5, COLOUR = 3, BROAD = 16, SOFT = 3, REGION = 48, DOUBLE = [1.5, 2.5], RARE = 0.01, LEAVE = 0.3, MOST = 0.003, COARSE = [12, 6], CLEAR = [2, 3.5], STEP = 1.5, WORTH = 0.01, FAINT = [3, 6.4], WIDE = 5, AROUND = 12, LONE = 2, NEAR = 8, FILLED = [0.4, 0.65], PEAK = 1.6;

/**
 * How many times more grain (in variance) a region has than the picture usually has at its brightness, for every pixel; 1 where it is no more than DOUBLE. Fewer exposures overlap
 * at the edges of a mosaic or of two nights (IC 1805), and grain that is no more than usual elsewhere would count as structure there. Read from the finest differences, in blocks.
 */
function roughness(L, W, H) {
  const m = box(L, W, H, 2), s3 = box(L, W, H, 1), fine = box(L.map((v, k) => (v - s3[k]) ** 2), W, H, 2), level = v => clamp(Math.floor(v * LEVELS), 0, LEVELS - 1), third = a => Float32Array.from(a).sort()[Math.floor(a.length * CALM)];
  const w = Math.ceil(W / REGION), h = Math.ceil(H / REGION), blocks = Array.from({ length: w * h }, () => [[], []]), usual = Array.from({ length: LEVELS }, () => []);
  for (let y = 1; y < H; y += 2) for (let x = 1; x < W; x += 2) { const k = y * W + x; if (!(m[k] > 0 && fine[k] > 0)) continue; const b = blocks[Math.floor(y / REGION) * w + Math.floor(x / REGION)]; b[0].push(m[k]); b[1].push(fine[k]); usual[level(m[k])].push(fine[k]); }
  const of = usual.map(a => (a.length > 50 ? third(a) : null)), f = blocks.map(([a, b]) => { if (a.length < 50) return 1; const u = of[level(third(a))]; return u ? third(b) / u : 1; });
  // only what is joined to the edge of the picture: an island of fine differences is structure (the core of M42)
  const joined = new Uint8Array(w * h), next = f.map((_, i) => i).filter(i => i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1); while (next.length) { const i = next.pop(), x = i % w; if (joined[i] || !(f[i] > DOUBLE[0] || blocks[i][0].length < 50)) continue; joined[i] = 1; if (x > 0) next.push(i - 1); if (x < w - 1) next.push(i + 1); if (i >= w) next.push(i - w); if (i < w * (h - 1)) next.push(i + w); }
  f.forEach((_, i) => { if (!joined[i]) f[i] = 1; });
  const out = new Float32Array(W * H), at = (i, j) => { const v = f[clamp(j, 0, h - 1) * w + clamp(i, 0, w - 1)]; return 1 + (v - 1) * clamp((v - DOUBLE[0]) / (DOUBLE[1] - DOUBLE[0])); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x / REGION - 0.5, v = y / REGION - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j; out[y * W + x] = Math.max(1, (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b); }
  return out;
}

/** One round over squares of `r`: every pixel of `L` moves towards the mean around it by the part of the variance there that is noise. How much is noise is told for every level of `by`, the brightness, so it works for a colour difference too. `high`: a pixel that stands out by more than CLEAR times that noise stays, however calm the rest of its square is. */
function round(L, W, H, r, by = L, rough = null, high = false) {
  const m = box(L, W, H, r), mean = by === L ? m : box(by, W, H, r), q = box(L.map(v => v * v), W, H, r), v = q.map((s, k) => Math.max(0, s - m[k] * m[k])), level = k => clamp(Math.floor(mean[k] * LEVELS), 0, LEVELS - 1), some = Array.from({ length: LEVELS }, () => []);
  for (let k = 0; k < L.length; k += 5) if (mean[k] > 0 && v[k] > 0) some[level(k)].push(v[k]); const all = some.reduce((n, s) => n + s.length, 0), own = some.map(s => (s.length ? OVER * Float32Array.from(s).sort()[Math.floor(s.length * CALM)] : Infinity)), known = own.map((n, i) => [i, n]).filter(([i]) => some[i].length > Math.max(20, RARE * all)); if (!known.length) return L;
  // Bright places are few and full of structure, and their calmest third is structure too (M42 turned to wax). The very finest differences between neighbours hold
  // hardly any of it: how much noise they mean for a square is read from the sky, where there is nothing else, and no brightness counts as noisier than that says.
  const h = box(L, W, H, 1).map((s, k) => (L[k] - s) ** 2), fine = box(h, W, H, r), tiny = Array.from({ length: LEVELS }, () => []); for (let k = 0; k < L.length; k += 5) if (mean[k] > 0 && v[k] > 0) tiny[level(k)].push(fine[k]);
  const third = a => Float32Array.from(a).sort()[Math.floor(a.length * CALM)], base = some.map((s, i) => [s.length, i]).sort((a, b) => b[0] - a[0])[0][1], per = third(some[base]) / Math.max(third(tiny[base]), 1e-12); for (const e of known) { e[1] = own[e[0]] = Math.min(own[e[0]], OVER * per * third(tiny[e[0]])); }
  // a brightness that few places have may be found in threads only, where nothing is calm: it never counts as noisier than its neighbours
  const between = some.map((_, i) => { const lo = known.filter(([j]) => j <= i).pop(), hi = known.find(([j]) => j >= i); if (!lo) return hi[1]; if (!hi || hi[0] === lo[0]) return lo[1]; return lo[1] + (hi[1] - lo[1]) * (i - lo[0]) / (hi[0] - lo[0]); }), noise = between.map((n, i) => (known.some(([j]) => j === i) ? n : Math.min(n, own[i])));
  // in a smoothed picture the finest differences tell nothing, so there the noise may only change slowly from the commonest brightness on: one found in a single thread counted 800 times too noisy
  if (high) { for (let i = base + 1; i < LEVELS; i++) noise[i] = Math.min(noise[i], STEP * noise[i - 1]); for (let i = base - 1; i >= 0; i--) noise[i] = Math.min(noise[i], STEP * noise[i + 1]); }
  return L.map((l, k) => { if (!(v[k] > 0)) return l; const n = noise[level(k)] * (rough ? rough[k] : 1), part = Math.max(0, v[k] - n) / v[k], d = l - m[k]; return m[k] + (high ? Math.max(part, ramp(Math.abs(d) / Math.sqrt(n), ...CLEAR)) : part) * d; });
}

/**
 * The rest for dust in a picture with very much grain: `img` before anything was taken out, with `grain`; `calmed` what the rounds left. In two steps:
 * Grains that lie together by chance vary like structure and were left, as lone dark specks (M45). They are rare and stand far above what is usual around them, while threads fill their surroundings evenly
 * (a ripple stands PEAK times above its own mean): so what stands out further is cut. Where most of what varied there before still varies (FILLED), it is structure and stays whole.
 * Where the light around a place is no more than FAINT[0] grains above the sky, nothing smaller than WIDE can be told from noise, and it goes out whole; from FAINT[1] grains on everything stays.
 * There `leave` of the finest grain the picture had comes back: without any the sky looks like wax, and the steps after this one measure its grain.
 * Black borders stay black and darken nothing beside them.
 */
function calmDust(img, calmed, grain, leave) {
  const { W, H } = img, there = img.ch[0].map((v, k) => (v > 0 || img.ch[1][k] > 0 || img.ch[2][k] > 0 ? 1 : 0)), known = s => { const n = soft(there, W, H, s); return a => soft(a, W, H, s).map((v, k) => (there[k] ? v / n[k] : 0)); }, fine = known(LONE), near = known(NEAR), wide = known(WIDE);
  const differ = a => { const m = fine(a); return a.map((v, k) => (there[k] ? v - m[k] : 0)); }, varies = ch => near(differ(brightness({ ch })).map(d => d * d)), was = varies(img.ch), filled = varies(calmed.ch).map((v, k) => ramp(Math.sqrt(v / Math.max(was[k], 1e-12)), ...FILLED));
  const light = known(AROUND)(brightness(calmed)), some = []; for (let k = 0; k < light.length; k += 7) if (there[k]) some.push(light[k]); const sky = Float32Array.from(some).sort()[some.length >> 2], faint = light.map(l => 1 - ramp(l - sky, FAINT[0] * grain, FAINT[1] * grain));
  return calmed.ch.map((a, c) => {
    let cut = a; for (let i = 0; i < 2; i++) { const d = differ(cut), usual = near(d.map(Math.abs)); cut = cut.map((v, k) => { const most = PEAK * usual[k]; return v - d[k] + clamp(d[k], -most, most); }); }
    const own = a.map((v, k) => cut[k] + filled[k] * (v - cut[k])), s = wide(own), back = differ(img.ch[c]); return own.map((v, k) => (there[k] ? clamp(v + faint[k] * (s[k] - v + leave * back[k])) : v));
  });
}

/** Returns { ch, before, after, share }: grain of the sky before and after, share = how much of the smoothed picture went in; 0 = the grain was no more than `grain`. LEAVE of the grain always stays: without any, gas looks like wax. But no more than MOST: 30 % of M45's grain, 0.020 after a light cleaning, was a mottled sky. `dust`: the faint light of the object is broad, without threads (reflection nebulae); then with so much grain calmFaint follows. */
export function calmNoise(img, { grain, dust = false }) {
  const { W, H, ch } = img, before = grainOf(img); if (!(before > grain)) return { ch, before, after: before, share: 0 };
  // Colour is treated like brightness: what differs from its surroundings by more than noise does is structure (the red threads of M42 are no brighter than the blue gas beside them)
  // Where fewer exposures overlap, mottling some 10 px wide is left when the fine grain is gone, and raise_detail would take it for structure: it goes first, as far as it is no more than noise of that size there.
  // Elsewhere rough is 1 and nothing changes; without such edges (WORTH of the picture) the pass is skipped. Wider squares than COARSE smear bright objects into the sky beside them.
  const seen = brightness(img), rough = roughness(seen, W, H), poor = rough.reduce((n, v) => n + (v > DOUBLE[0]), 0) > WORTH * rough.length;
  const evened = a => { if (poor) for (const r of COARSE) { const c = box(box(a, W, H, r >> 2), W, H, r >> 2), f = round(c, W, H, r, seen, rough, true); a = a.map((v, k) => v + (1 - 1 / Math.sqrt(rough[k])) * (f[k] - c[k])); } return a; };
  const L = evened(seen), quiet = a => round(round(a, W, H, COLOUR, L, rough), W, H, 1, L, rough), calm = round(round(L, W, H, 2, L, rough), W, H, 1, undefined, rough);
  // Patches of colour some 10 to 30 px wide that differ no more than the calm places do go out whole, however little the brightness needs: the steps for detail and colour
  // would multiply them into stains (Horsehead, M8), and no gas looks like wax for want of them
  // Only what is broad: in so large a square a thin thread counts for nothing and would go with it (M42).
  const even = ch.map(a => { const own = evened(a.map((v, k) => v - seen[k])), broad = box(box(own, W, H, SOFT), W, H, SOFT), flat = round(broad, W, H, BROAD, L, rough); return own.map((v, k) => v + flat[k] - broad[k]); }), full = even.map(quiet);
  const mixed = share => ({ W, H, ch: ch.map((a, c) => a.map((v, k) => (ch[0][k] > 0 || ch[1][k] > 0 || ch[2][k] > 0 ? clamp(L[k] + even[c][k] + (1 - (1 - share) / Math.sqrt(rough[k])) * (calm[k] - L[k] + full[c][k] - even[c][k])) : v))) });
  const goal = Math.max(grain, Math.min(LEAVE * before, MOST)); let lo = 0, hi = 1, best = mixed(1), after = grainOf(best), share = 1; for (let i = 0; i < 6 && Math.abs(after - goal) > 0.05 * goal && (after < goal || share < 1); i++) { if (after < goal) hi = share; else lo = share; share = (lo + hi) / 2; best = mixed(share); after = grainOf(best); }
  // M45 after a light cleaning: grain down to 0.003, and its sky was mottled 5 to 10 px wide all the same. Never without `dust`: a faint thread of the Veil would lose four fifths of its height.
  if (dust && LEAVE * before > MOST) { best = { W, H, ch: calmDust({ W, H, ch }, best, before, goal / before) }; after = grainOf(best); }
  return { ch: best.ch, before, after, share };
}
