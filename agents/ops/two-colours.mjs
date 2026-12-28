// The finishing steps a supernova remnant needs besides those of a nebula (agents/llm/fixed-finish.mjs). Its red and its teal are two
// gases, and one curve for all colour cannot serve both: on the Eastern Veil (2026-12-25) the red came out nearly right and the teal at
// half its strength. So each is measured and brought to its own wanted strength, on the starless picture. The user's rule holds:
// only the wanted result is fixed, the amounts follow from the picture. An image is { W, H, ch: [R, G, B] } (finish-field.mjs).
import { fitSky, skyBlocks, subtractSky } from './finish-field.mjs';
import { pictureLevels } from './picture-levels.mjs';
import { brightness, clamp, lum, median, ramp, rowsOf, soft } from './pixels.mjs';

/**
 * What the Eastern Veil measures that the user chose on 2026-12-25. `red`, `teal`: strength = (strongest - weakest) / strongest channel of
 * the average colour (the approved Veils: red 0.57 and 0.54, teal 0.46 and 0.34). `hue`, `tealHue` in degrees: orange-red instead of
 * crimson is the user's word; from about 12 on it looked like rust.
 */
export const REMNANT = { sky: 0.058, red: 0.58, teal: 0.47, hue: 6, tealHue: 176 };
/** How far the step goes: more than twice the teal or 1.6 times the red would only colour the noise. `orange`: the most red that goes into the green. `quiet`: colour that stays in the empty sky. */
const MOST = { red: 1.6, teal: 2, orange: 0.12 }, LEAST = 0.5, QUIET = 0.5, SAME = 0.28;

// ---------- the sky ----------
const CELLS = 6;   // of the nine ninths of a picture: with sky in that many, a surface through it holds for the rest too
/** The sky as finish-field.mjs fitSky gives it, whichever way it slopes: from the blocks near the darkest ones, then again without what stands above that surface. `even`: false when sky is seen in a part of the picture only; then it is one level. */
function skyOf(img) {
  const L = b => lum(b[2], b[3], b[4]), all = skyBlocks(img, { min: 1e-5 }).sort((p, q) => L(p) - L(q)); if (!all.length) throw new Error('the picture is too small to find its sky');
  const base = L(all[Math.floor(all.length / 10)]), cells = bs => new Set(bs.map(b => `${Math.floor(3 * b[0] / img.W)},${Math.floor(3 * b[1] / img.H)}`)).size, enough = bs => bs.length >= 12 && cells(bs) >= CELLS;
  let blocks = all.filter(b => L(b) <= 1.25 * base), fit = null; const fitted = () => { fit = fitSky(blocks, img.W, img.H, { part: 1 }); };
  if (!enough(blocks)) { const grey = [2, 3, 4].map(c => median(blocks.map(b => b[c]))); return { coef: grey.map(v => [v, 0, 0, 0, 0, 0]), T: lum(...grey), even: false }; }
  const above = b => { const u = 2 * b[0] / img.W - 1, v = 2 * b[1] / img.H - 1, f = [1, u, v, u * u, u * v, v * v]; return L(b) - lum(...fit.coef.map(a => a.reduce((s, x, i) => s + x * f[i], 0))); };
  fitted(); for (let i = 0; i < 4; i++) { const rest = blocks.map(above), limit = 1.5 * 1.4826 * median(rest.map(Math.abs)), next = blocks.filter((_, k) => rest[k] <= limit); if (next.length === blocks.length || next.length < 30 || !enough(next)) break; blocks = next; fitted(); }
  return { ...fit, even: true };
}

/** The darkest a pixel of the picture gets: 0 in every channel means the black border (rowsOf and others leave such blocks out). */
const DARKEST = 1e-4;
/**
 * One grey sky of the level `wanted`. A slope is taken out only where sky is seen all over the picture. From the brightness SAME on the
 * picture keeps its own. Colour in the empty sky is calmed to QUIET; what is brighter than the sky or clearly more coloured than its
 * usual blotches keeps its colour, so faint wisps stay.
 */
export function evenSky(img, wanted) {
  const { W, H } = img, fit = skyOf(img), ch = subtractSky(img, fit), d = clamp(fit.T - wanted, -0.06, 0.06), L = brightness({ ch }), near = soft(L, W, H, 4), tint = [0, 2].map(c => soft(ch[c].map((v, k) => v - ch[1][k]), W, H, 8)), colour = tint[0].map((v, k) => Math.hypot(v, tint[1][k])), some = colour.filter((_, k) => k % 7 === 0 && near[k] < 1.05 * fit.T), usual = some.length ? median(some) : 0;
  for (let k = 0; k < L.length; k++) {
    if (!(img.ch[0][k] > 0 || img.ch[1][k] > 0 || img.ch[2][k] > 0)) { const v = near[k] > 0.75 * fit.T ? DARKEST : 0; for (const a of ch) a[k] = v; continue; }   // a black border stays; an empty pixel in the midst of sky is grain
    const l = L[k], to = l - d * (1 - ramp(l, 1.05 * fit.T, SAME)), keep = Math.max(ramp(near[k], 1.12 * fit.T, 1.9 * fit.T), ramp(colour[k], 3 * usual, 6 * usual + 1e-6)), c = (l > fit.T ? 1 : to / Math.max(l, 1e-4)) * (QUIET + (1 - QUIET) * keep); for (const a of ch) a[k] = clamp(to + (a[k] - l) * c, DARKEST);
  }
  return { ch, even: fit.even, before: fit.T };
}

// ---------- red and teal ----------
const BLOCK = 16;
/** Does the block touch a black border? Its pixels are no sky. */
const empty = (ch, W, x, y) => { for (let j = 0; j < BLOCK; j++) for (let k = (y + j) * W + x, e = k + BLOCK; k < e; k++) if (!(ch[0][k] > 0 || ch[1][k] > 0 || ch[2][k] > 0)) return true; return false; };
/** { sky, red, teal } of a starless picture, a colour as { strength, hue, blocks }, or null where the nebula has none of it. */
export function measureTwoColours({ W, H, ch }) {
  const all = []; for (let y = 0; y + BLOCK <= H; y += BLOCK) for (let x = 0; x + BLOCK <= W; x += BLOCK) { const m = ch.map(a => { let s = 0; for (let j = 0; j < BLOCK; j++) for (let k = (y + j) * W + x, e = k + BLOCK; k < e; k++) s += a[k]; return s / (BLOCK * BLOCK); }); all.push([...m, lum(...m), empty(ch, W, x, y)]); }
  const full = all.filter(m => !m[4]), b = full.length >= all.length / 2 ? full : all;   // more black than that is the sky itself
  const dark = b.map(m => m[3]).sort((p, q) => p - q).slice(0, Math.max(1, Math.floor(b.length / 5))), sky = median(dark), from = Math.max(1.9 * sky, sky + 6 * 1.4826 * median(dark.map(v => Math.abs(v - sky)))), nebula = b.filter(m => m[3] > from);
  const colour = part => {
    if (part.length < 12) return null; const [r, g, bl] = [0, 1, 2].map(c => part.reduce((s, m) => s + m[c], 0) / part.length), hi = Math.max(r, g, bl), d = hi - Math.min(r, g, bl);
    return { strength: d / hi, hue: 60 * (hi === r ? (g - bl) / d : hi === g ? 2 + (bl - r) / d : 4 + (r - g) / d), blocks: part.length };
  };
  return { sky, red: colour(nebula.filter(m => m[0] > 1.35 * m[1])), teal: colour(nebula.filter(m => Math.min(m[1], m[2]) > 1.1 * m[0])) };
}

/**
 * Brings the red and the teal of a starless nebula to the strengths and hues in `wanted`, up or down, brightness unchanged. The hues move
 * one way only: red towards orange, teal away from green. A colour the nebula does not have is left alone, and so is the yellowish glow of
 * unresolved stars: red has to lead both other channels, teal has both of them ahead of red. The amounts come from doing
 * it and measuring again, up to five times. Returns { ch, before, after, red, teal, orange }.
 */
export function settleTwoColours(img, wanted) {
  const { W, H, ch } = img, before = measureTwoColours(img); if (!before.red && !before.teal) return { ch, before, after: before };
  const N = W * H, L = brightness(img), near = soft(L, W, H, 4), wide = soft(L, W, H, 24), lead = [Math.min, Math.max].map(f => soft(ch[0].map((v, k) => f(ch[1][k], ch[2][k]) - v), W, H, 3)), green = soft(ch[1].map((v, k) => v - ch[2][k]), W, H, 2);
  const nebula = near.map((v, k) => ramp(v, 1.12 * before.sky, 1.9 * before.sky) * ramp(wide[k], 1.03 * before.sky, 1.22 * before.sky)), [tealer, redder] = lead.map(a => a.map((v, k) => v / Math.max(near[k], 0.02))), out = [0, 1, 2].map(() => new Float32Array(N));
  let greenLess = before.teal ? clamp(1 - (180 - wanted.tealHue) / Math.max(180 - before.teal.hue, 1e-3)) : 0, red = 1, teal = 1, orange = 0, after = before;
  const apply = () => {
    for (let k = 0; k < N; k++) {
      const l = L[k], n = nebula[k], wt = ramp(tealer[k], -0.02, 0.1), wr = ramp(-redder[k], 0.05, 0.25), f = 1 + ((teal - 1) * wt + (red - 1) * wr) * n; let r = (ch[0][k] - l) * f, g = (ch[1][k] - l) * f, b = (ch[2][k] - l) * f;
      const o = orange * wr * n * Math.max(r, 0), e = greenLess * wt * n * Math.max(green[k] * f, 0); g += o - 0.35 * e; b += 0.65 * e - 0.45 * o; const off = lum(r, g, b); r -= off; g -= off; b -= off;
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b), fit = Math.min(1, l + hi > 0.97 ? Math.max(0, 0.97 - l) / Math.max(hi, 1e-6) : 1, l + lo < 0.004 ? Math.max(0, l - 0.004) / Math.max(-lo, 1e-6) : 1);
      out[0][k] = clamp(l + r * fit); out[1][k] = clamp(l + g * fit); out[2][k] = clamp(l + b * fit);
    }
    after = measureTwoColours({ W, H, ch: out });
  };
  for (let i = 0; i < 5; i++) {
    apply(); const was = [red, teal, orange, greenLess];
    if (before.red && after.red) { red = clamp(red * wanted.red / after.red.strength, LEAST, MOST.red); orange = clamp(orange + (wanted.hue - after.red.hue) / 63, 0, MOST.orange); }
    if (before.teal && after.teal) {
      teal = clamp(teal * wanted.teal / after.teal.strength, LEAST, MOST.teal);
      const way = after.teal.hue - before.teal.hue; if (greenLess > 0 && way > 0.5) greenLess = clamp(greenLess * (wanted.tealHue - before.teal.hue) / way);   // what is blue already stays, so the first guess goes too far
    }
    if (Math.max(Math.abs(red - was[0]), Math.abs(teal - was[1]), 5 * Math.abs(orange - was[2]), Math.abs(greenLess - was[3]) / 5) < 0.01) break;
  }
  apply(); return { ch: out, before, after, red, teal, orange };
}

/**
 * The colours of a dual-band nebula (red = Ha, blue = OIII): green becomes a mix of both. The share of Ha in it grows with the height of the Ha above the sky, from RED (5 degrees,
 * the least the user wants of any hydrogen) up to `share` in the bright parts: there red turns golden, where both glow it stays pale, and faint hydrogen stays red, since dark orange looks brown. One rule for every place, so there are no edges. Strengths of their own for
 * red and teal made the gold of the Rosette salmon and its faint blue patchy (2026-12-26). The mix is made from red and blue alone, so a second time changes nothing. Returns { ch, before, after } as settleTwoColours does.
 */
const RED = 5 / 60;
export function mixGases(img, share) {
  const { W, H, ch } = img, l = pictureLevels(rowsOf(img)), sky = l?.sky ?? 0, span = Math.max((l?.bright ?? 1) - sky, 1e-3), next = [ch[0], ch[2].map((o, k) => { const s = RED + (share - RED) * clamp((ch[0][k] - sky) / span); return clamp((1 - s) * o + s * ch[0][k]); }), ch[2]];
  return { ch: next, before: measureTwoColours(img), after: measureTwoColours({ W, H, ch: next }) };
}

// ---------- stars ----------
/** `warm`: from this (red - blue) / (red + blue) on a star is warm; `step`: how finely the field is sampled; `enough` stars tell; `own`: the most a star may differ in green from others as red as it: more is noise. `calibrated`: a layer whose average star is no further from white than this went through SPCC.
 * `white`: a star no redder or bluer than the first gets no green of its own, from the second on all of it: a white star with 4 % too much looks green, which no star is. */
const GREEN = { warm: 0.1, step: 0.1, enough: 12, own: 0.05, calibrated: 0.1, white: [0.05, 0.2] };
/** Do these stars, balanced, show that the camera lets no infrared through? */
const trusted = stars => { const warm = stars.filter(([t]) => t > GREEN.warm).map(s => s[1]); return warm.length >= GREEN.enough && median(warm) >= 1; };
/**
 * How green the stars of this field are, against midway between their red and blue, by how red they are. Real yellow and orange stars have a little more than midway (M31, M33: 2 to 5 %); always midway, they all
 * got one hue and looked brown (2026-12-27). Cameras that let infrared through, and dual-band filters, show warm stars with less, which would turn them magenta (`trusted`): stay midway.
 */
function greenOf(stars) {
  const bins = new Map(); for (const [t, q] of stars) { const i = Math.round(t / GREEN.step); if (!bins.has(i)) bins.set(i, []); bins.get(i).push(q); }
  const known = [...bins].filter(([, q]) => q.length >= GREEN.enough).map(([i, q]) => { const usual = median(q); return { t: i * GREEN.step, usual, own: Math.min(GREEN.own, 1.4826 * median(q.map(v => Math.abs(v - usual)))) }; }).sort((a, b) => a.t - b.t); if (!known.length) return null;
  return (t, q) => { let i = 0; while (i < known.length - 1 && known[i + 1].t < t) i++; const a = known[i], b = known[Math.min(i + 1, known.length - 1)], f = b.t > a.t ? clamp((t - a.t) / (b.t - a.t)) : 0, usual = a.usual + f * (b.usual - a.usual), own = a.own + f * (b.own - a.own); return 1 + ramp(Math.abs(t), ...GREEN.white) * (clamp(q, usual - own, usual + own) - 1); };
}

/**
 * Gives the stretched star layer the colours of the linear one from the same run (on the Eastern Veil they agree with those of the
 * master, correlation 0.94). `strength`: 1 = as measured. Where the camera can be trusted, the white point of SPCC stays, and a star keeps its own green (greenOf);
 * elsewhere the average of the bright stars is white and green lies midway between red and blue. A clipped core,
 * which has no colour of its own, takes that of the light around it. The brightness of every pixel stays.
 */
export function ownStarColour(linear, stars, strength) {
  const { W, H } = stars, N = W * H; if (linear.W !== W || linear.H !== H) throw new Error(`the linear star layer (${linear.W}x${linear.H}) and the stretched one (${W}x${H}) differ in size`);
  const top = linear.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0)), full = soft(linear.ch[0].map((v, k) => (Math.max(v / top[0], linear.ch[1][k] / top[1], linear.ch[2][k] / top[2]) > 0.7 ? 1 : 0)), W, H, 1.5), blurred = linear.ch.map(a => soft(a, W, H, 1.2)), g = linear.ch[1], peaks = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const k = y * W + x, v = g[k]; if (v > 0 && full[k] < 0.01 && v > g[k - 1] && v >= g[k + 1] && v > g[k - W] && v >= g[k + W]) peaks.push(k); }
  if (!peaks.length) throw new Error('no star with a colour in the linear star layer'); peaks.sort((a, b) => g[b] - g[a]); peaks.length = Math.min(2000, peaks.length);
  const white = [0, 2].map(c => 1 / median(peaks.map(k => blurred[c][k] / Math.max(blurred[1][k], 1e-9)))), lim = z => clamp(z, 0.35, 2.2), ch = [0, 1, 2].map(() => new Float32Array(N));
  const beside = [0, 2, 1].map(c => soft(linear.ch[c].map((v, k) => (full[k] < 0.02 ? v : 0)), W, H, 2.5));
  const seen = by => peaks.map(k => { const r = blurred[0][k] * by[0], b = blurred[2][k] * by[1]; return [(r - b) / (r + b), 2 * blurred[1][k] / (r + b)]; }).filter(s => s.every(Number.isFinite));
  const own = trusted(seen(white)), balance = own && white.every(v => Math.abs(v - 1) <= GREEN.calibrated) ? [1, 1] : white, green = own ? greenOf(seen(balance)) : null;
  for (let k = 0; k < N; k++) {
    const l = lum(stars.ch[0][k], stars.ch[1][k], stars.ch[2][k]); if (!(l > 0)) continue; const clipped = Math.min(1, 4 * full[k]), of = (here, around) => here + (around * (blurred[0][k] + blurred[2][k]) / Math.max(beside[0][k] + beside[1][k], 1e-9) - here) * clipped;
    const r = Math.max(0, of(blurred[0][k], beside[0][k]) * balance[0]), b = Math.max(0, of(blurred[2][k], beside[1][k]) * balance[1]), m = (r + b) / 2, on = strength * Math.min(1, l / 0.1);
    const q = green && m > 0 ? green((r - b) / (r + b), Math.max(0, of(blurred[1][k], beside[2][k])) / m) : 1, f = m > 0 ? [1 + on * (lim(r / m) - 1), 1 + on * (q - 1), 1 + on * (lim(b / m) - 1)] : [1, 1, 1], y = lum(...f), c = f.map(v => l * v / Math.max(y, 0.2) - l), fit = Math.min(1, Math.max(0, 1 - l) / Math.max(...c, 1e-6), l / Math.max(-Math.min(...c), 1e-6)); c.forEach((v, i) => { ch[i][k] = clamp(l + v * fit); });
  }
  return { ch, stars: peaks.length };
}
