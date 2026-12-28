// The stars of a nebula picture. How bright they become follows from the linear star layer itself: a bright star of this field ends
// just below white, a faint one just above the sky, whatever the exposure. Before, every
// field got the same four passes, and crowded ones were covered in stars.
import { lum, median, ramp, soft } from './pixels.mjs';
import { ownStarColour } from './two-colours.mjs';

/**
 * The curve hangs on the pixels, not on the stars found: `part` of all pixels lie above twice the level `faint`, `few` above `bright`, and `power` keeps
 * faint stars small. So stars are points that leave the nebula the picture, also in HDR data, where the faintest stars are 5000 times weaker than the bright ones: hung on those, bright stars swelled to blue balls (Horsehead, M42).
 * `rich`: by `part` alone every field got the same share of its sky in stars, and those in the Milky Way looked empty (NGC7000, IC 1396: 2 % where today's pictures had 6 to 7).
 * How crowded a field is shows in bright / faint: 45 to 70 there, 350 and more in a sparse one. Below `rich` the level `faint` goes down half of the way (the root), so rich fields get 3 to 4 %.
 * `cover`: most of the open sky that stars brighter than `seen` may take. `open`: the sky of the finished picture is below this (its goal is 0.07). `most`: how far faint stars are held back at the most.
 * `colour`: 1 = as measured; at 1.5 bright blue stars looked like lamps (Alnitak, the stars around M42). `vivid` (`colour` of starCurve): for galaxies, whose stars looked muted as measured (M31, M33). Not for dust: M45's bright blue stars got a neon glow.
 * `top`: how bright the brightest stars become; `full`: the most star and picture may come to together, below the 0.95 from which the burn check counts a place as burnt.
 * `grand`: the same as `few`, where the brightest stars light the nebula and are half of the picture (`grand` of starCurve). In the Pleiades five giants take up `few` by themselves and came out half as wide as before.
 * `beside`: a star with this part of the light of the gas around it is dimmed to a half. */
export const STAR = { top: 0.92, full: 0.945, part: 0.01, few: 0.00005, grand: 0.0007, power: 1.3, rich: 600, clear: 5, cover: 0.06, seen: 0.1, open: 0.105, least: 0.05, most: 1.5, colour: 1, vivid: 1.5, beside: 0.3 };

/** Brightness of every star: the local peaks that stand clear of the grain between them, sorted. */
function peaksOf(L, W, H) {
  const some = []; for (let k = 0; k < L.length; k += 11) some.push(L[k]); const base = median(some), grain = 1.4826 * median(some.map(v => Math.abs(v - base))), from = Math.max(base + STAR.clear * grain, 1e-7), out = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const k = y * W + x, v = L[k]; if (v > from && v > L[k - 1] && v >= L[k + 1] && v > L[k - W] && v >= L[k + W] && L[k - 1] + L[k + 1] + L[k - W] + L[k + W] > v) out.push(v); }
  return Float32Array.from(out).sort();
}

/**
 * A star has to outshine the gas it stands in: each is dimmed by the light, in the units of the linear layer, that a star would need to look as bright as the
 * picture does there. `span` = bright / faint of the curve. Over dark sky nothing changes; the specks left over in a glaring core (M42) go.
 */
export function outshine(stars, starless, span) {
  const { W, H, ch } = stars; if (starless.W !== W || starless.H !== H) throw new Error(`the star layer (${W}x${H}) and the picture (${starless.W}x${starless.H}) differ in size`);
  const full = Math.asinh(span), light = v => Math.sinh(full * Math.min(1, Math.max(0, v) / STAR.top) ** (1 / STAR.power)), gas = soft(starless.ch[0].map((v, k) => Math.max(v, starless.ch[1][k], starless.ch[2][k])), W, H, 4), dark = light(STAR.open);
  const f = gas.map((g, k) => { const v = lum(ch[0][k], ch[1][k], ch[2][k]); if (!(v > 0 && g > STAR.open)) return 1; const l = light(v); return l / (l + STAR.beside * (light(g) - dark)); }); return { ch: ch.map(a => a.map((v, k) => v * f[k])) };
}

/** Holds the faint stars of a stretched layer back until stars cover no more than `cover` of the open sky of `starless`: { ch, held, cover }. */
export function holdBack(stars, starless, { cover = STAR.cover } = {}) {
  const { W, H, ch } = stars, N = W * H; if (starless.W !== W || starless.H !== H) throw new Error(`the star layer (${W}x${H}) and the picture (${starless.W}x${starless.H}) differ in size`);
  const L = ch[0].map((v, k) => lum(v, ch[1][k], ch[2][k])), sky = soft(starless.ch[0].map((v, k) => lum(v, starless.ch[1][k], starless.ch[2][k])), W, H, 4), open = [];
  for (let k = 0; k < N; k += 3) if (sky[k] > 0 && sky[k] < STAR.open) open.push(k); if (open.length < STAR.least * N / 3) return { ch, held: 0, cover: null };
  const curve = (l, held) => STAR.top * Math.min(1, l / STAR.top) ** (1 + held), covered = held => { let n = 0; for (const k of open) if (curve(L[k], held) > STAR.seen) n++; return n / open.length; };
  if (covered(0) <= cover) return { ch, held: 0, cover: covered(0) };
  let lo = 0, hi = STAR.most; if (covered(hi) <= cover) for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (covered(m) > cover) lo = m; else hi = m; }
  const f = L.map(l => (l > 0 ? Math.min(1, curve(l, hi) / l) : 1)); return { ch: ch.map(a => a.map((v, k) => v * f[k])), held: hi, cover: covered(hi) };
}

/** Keeps every star low enough that it and the light of the picture behind it (null = none), blended by screen, stay below STAR.full: it becomes paler first, and darker only where that is not enough. */
export function belowWhite({ W, H, ch }, starless) {
  const out = ch.map(a => Float32Array.from(a)), N = W * H; for (let k = 0; k < N; k++) {
    const l = lum(ch[0][k], ch[1][k], ch[2][k]), room = ch.map((_, c) => { const s = starless ? starless.ch[c][k] : 0; return Math.max(0, (STAR.full - s) / (1 - s)); }), f = Math.min(1, ...ch.map((a, c) => (a[k] > room[c] ? Math.max(0, room[c] - l) / Math.max(a[k] - l, 1e-6) : 1))); if (f === 1) continue;
    for (let c = 0; c < 3; c++) out[c][k] = Math.min(room[c], l + (ch[c][k] - l) * f);
  } return { ch: out };
}

/**
 * The stretched star layer for a finished `starless` picture, from the linear one of the same run, with its star colours. `faint`,
 * `bright`: the levels in the linear layer the curve is hung on; `held`: 0, or how far faint stars were held back so that they cover
 * no more than `cover` of the open sky; `cover`: what they cover now, null where hardly any open sky shows. Without `starless` (a layer still
 * to be aligned with its picture) none are dimmed or held back: outshine, holdBack and belowWhite do it afterwards.
 * options: `colour`, `grand`, `cover`, and for star clusters `part` and `few` in place of those of STAR.
 */
export function starCurve(linear, starless, options) {
  const { W, H, ch } = linear, N = W * H; if (starless && (starless.W !== W || starless.H !== H)) throw new Error(`the star layer (${W}x${H}) and the picture (${starless.W}x${starless.H}) differ in size`);
  const L = ch[0].map((v, k) => Math.max(0, lum(v, ch[1][k], ch[2][k]))), peaks = peaksOf(L, W, H); if (peaks.length < 5) throw new Error('no stars in the star layer');
  const order = Float32Array.from(L).sort(), above = share => order[Math.max(0, Math.floor((N - 1) * (1 - share)))];
  const share = above(options?.part ?? STAR.part) / 2, few = above(options?.few ?? STAR.few), faint = Math.max(Math.min(share, Math.sqrt(share * few / STAR.rich)), peaks[0]), bright = Math.max(options?.grand ? above(STAR.grand) : few, 3 * faint), full = Math.asinh(bright / faint), all = L.map(l => { const v = STAR.top * Math.min(1, Math.asinh(l / faint) / full) ** STAR.power; return v * ramp(v, 0, 0.02); });
  const { ch: [flat], held, cover } = starless ? holdBack({ W, H, ...outshine({ W, H, ch: [all, all, all] }, starless, bright / faint) }, starless, options) : { ch: [all], held: 0, cover: null }, stars = ownStarColour(linear, { W, H, ch: [flat, flat, flat] }, options?.colour ?? STAR.colour);
  return { ch: belowWhite({ W, H, ch: stars.ch }, starless).ch, faint, bright, held, cover, stars: peaks.length };
}
