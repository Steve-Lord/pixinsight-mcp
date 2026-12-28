// ============================================================================
// The brightness of a Milky Way field (2026-12-28).
//
// One curve from the linear light to the picture. The nebula stretch had pressed the clouds together before the finishing steps pulled them apart again: whatever goal those had, the brightest clouds came out flat, held
// down in one version and run together in the next. A field has little range (clouds 3 to 15 times as high as the haze), so a curve that is nearly straight for the clouds shows them as they are.
//  - ground: the sky of the linear picture. highest light: what 1 pixel in 1000 is above, of the picture smoothed over some 6 px, so that rests of removed stars do not count.
//  - in between asinh(a x^POWER): how far it bends (a) is worked out for each field, so that its bright clouds (3 % of the picture is brighter) come where the look wants them: 2 in Cygnus, 10 in Aquila and Sagittarius.
//  - this curve sets how bright the clouds are over some 40 px. What is finer is put on top as the light itself has it, in proportion and a little stronger: under one curve for every pixel the brightest clouds lost a third of their
//    structure, because they stand where the curve is flattest (great cloud of Cygnus: 6 of the 10 % that the kept picture shows). Only near the top it gives way, softly, by the brightest channel. Grain, finer than 2 px, gets no more than its share.
//  - small dark specks where stars were removed are filled for the larger part, or crowded places look peppered.
// ============================================================================
import { clamp, lum, soft } from './pixels.mjs';

/** bright: level of the bright clouds per look. top: where the broad light ends; its structure needs the space above, and with the top at 0.78 the Scutum cloud was a plateau. least: the least bend per look; nearly straight, Cygnus had a hard top and its haze was gritty. fill, near: part of a dark speck that is filled, from how many px around. broad: px over which the light is smoothed before it is measured.
 * wide: px over which the curve sets the brightness. detail: how much stronger than in the light the structure below that is shown, `fine` px: what is finer is grain. */
export const FIELD_TONE = Object.freeze({ bright: Object.freeze({ 'ghs-calm': 0.36, 'ghs-middle': 0.42, 'ghs-bold': 0.48 }), sky: 0.07, top: 0.62, least: Object.freeze({ 'ghs-calm': 1.4, 'ghs-middle': 2, 'ghs-bold': 3 }), fill: 0.65, near: 5, broad: 6, wide: 40, detail: 1.3, fine: 2 });
/**
 * The top, for the brightest channel of a place: above `from` it grows ever more slowly and never gets beyond `to`. What stands out of its surroundings by more than e^`far` does so half as much: M8 is five times as bright as the light around it.
 * The channel decides, not the brightness: red light at 0.6 has its red at 0.95, and cut off there M8 was a flat pink disc, while eased by brightness alone the golden clouds went flat before it did.
 */
const EASE = { from: 0.78, to: 0.98, far: 0.8 };
const eased = v => { const room = EASE.to - EASE.from, u = (v - EASE.from) / room; return u > 0 ? EASE.from + room * (1 - 1 / Math.sqrt(1 + 2 * u)) : v; }, held = v => (v > EASE.far ? EASE.far + (v - EASE.far) / 2 : v);
/** Of the highest light: added on both sides where a place is compared with its surroundings, so that the dark ground stays calm. */
const CALM = 0.04;
const HIGHER = 0.04;
const POWER = 1.25, SHOULDER = 0.85, MOST = 400, CLOUDS = 0.97, HIGHEST = 0.999, OFF = 0.1;   // OFF: taking back the haze lowers the clouds by up to 0.07, and that is meant

const at = (sorted, p) => sorted[Math.floor(p * (sorted.length - 1))];
/** `a` smoothed over `s` px without what lies outside the picture, 0 there. */
const known = (there, W, H) => s => { const n = soft(there, W, H, s); return a => soft(a, W, H, s).map((v, k) => (there[k] ? v / n[k] : 0)); };
const insideOf = ch => ch[0].map((v, k) => (v > 0 || ch[1][k] > 0 || ch[2][k] > 0 ? 1 : 0)), lightOf = ch => ch[0].map((v, k) => lum(v, ch[1][k], ch[2][k]));
/** The bright clouds and the highest light of a picture smoothed over FIELD_TONE.broad. */
function cloudsOf(L, there, W, H) { const broad = known(there, W, H)(FIELD_TONE.broad)(L).filter((_, k) => there[k]).sort(); return { clouds: at(broad, CLOUDS), highest: at(broad, HIGHEST) }; }

/** The light above the ground, dark specks filled, and what of it counts for the curve. */
function lightAbove({ W, H, ch }, sky) {
  const { fill, near } = FIELD_TONE, there = insideOf(ch), L = lightOf(ch).map((v, k) => (there[k] ? v - sky : 0)), around = known(there, W, H)(near)(L), h = L.map((v, k) => v + fill * Math.max(0, around[k] - v)), c = cloudsOf(h, there, W, H);
  if (!(c.highest > 0 && c.clouds > 0)) throw new Error('no light above the ground'); return { there, h, ...c };
}
/** The curve of a look for a field with these bright clouds and this highest light: { bend, curve }. */
function curveFor({ clouds, highest }, look) {
  const { top, sky: ground } = FIELD_TONE, key = look in FIELD_TONE.bright ? look : 'ghs-middle', want = clamp((FIELD_TONE.bright[key] - ground) / (top - ground)), x = Math.max(0.02, clouds / highest) ** POWER;
  let lo = 0.05, hi = MOST; for (let i = 0; i < 50; i++) { const m = Math.sqrt(lo * hi); if (Math.asinh(m * x) / Math.asinh(m) < want) lo = m; else hi = m; }
  const bend = Math.max(FIELD_TONE.least[key], lo), full = Math.asinh(bend), share = v => { const t = Math.asinh(bend * Math.max(0, v / highest) ** POWER) / full; return t > SHOULDER ? SHOULDER + (1 - SHOULDER) * Math.tanh((t - SHOULDER) / (1 - SHOULDER)) : t; };
  // a field of so little range that even the least bend lifts its clouds too high, as Cygnus, gets a lower top instead, with its clouds at the most HIGHER above the wish: under the usual one they stood where every structure is pressed together
  const high = Math.min(top, ground + (FIELD_TONE.bright[key] + HIGHER - ground) / share(clouds));
  /** By how much the curve strengthens differences at this light: its slope in logarithms. */
  const slope = v => { const x = Math.max(v, 0.003 * highest); return Math.log(share(1.02 * x) / share(x)) / Math.log(1.02); };
  return { bend, top: high, share, slope, curve: v => ground + (high - ground) * share(v) };
}
/** Where the curves of these looks put the bright clouds of this picture: { look: level }. */
export function cloudLevels(img, { sky, looks = Object.keys(FIELD_TONE.bright) }) { const l = lightAbove(img, sky); return Object.fromEntries(looks.map(k => [k, curveFor(l, k).curve(l.clouds)])); }

/** `img`: linear, without stars; `sky`: its ground. `lift(x, y)`: how far the colour of a place will lift its brightest channel (liftOf). Returns { ch, bend, levels: { sky, bright, brightest } }, grey: the colours come from the maps of the field (field-colour.mjs). Black borders stay black. */
export function fieldTone(img, { sky, look = 'ghs-middle', lift = () => 1 }) {
  const { W, H } = img, l = lightAbove(img, sky), { bend, top, share, slope, curve } = curveFor(l, look), { sky: ground, wide, detail, fine } = FIELD_TONE, e = CALM * l.highest, h = l.h.map(v => Math.max(0, v)), over = known(l.there, W, H), around = over(wide)(h), near = over(fine)(h);
  const y = h.map((v, k) => {
    if (!l.there[k]) return 0; const a = around[k] + e, more = Math.log((v + e) / a) + (Math.max(detail, slope(around[k])) - 1) * Math.log((near[k] + e) / a), level = ground + (top - ground) * share(around[k]) * Math.exp(held(more));
    const up = level > EASE.from / 3 ? lift(k % W, Math.floor(k / W)) : 1; return eased(level * up) / up;
  });
  return { ch: [y, y.slice(), y.slice()], bend, levels: { sky: FIELD_TONE.sky, bright: curve(l.clouds), brightest: curve(l.highest) } };
}

/**
 * For a picture that is stretched already, by whatever stretch: when its bright clouds are clearly off `wanted.cloud`, one gentle curve moves them there; the ground (`wanted.sky`) and the highest light stay, and the three channels of a place are scaled alike.
 * Returns { ch, before, after }: the level of the bright clouds.
 */
export function settleFieldTone({ W, H, ch }, { sky, cloud }) {
  const there = insideOf(ch), L = lightOf(ch), { clouds, highest } = cloudsOf(L, there, W, H); if (!(cloud > sky && highest > clouds && clouds > sky + 0.01) || Math.abs(clouds - cloud) <= OFF) return { ch, before: clouds, after: clouds };
  const x = (clouds - sky) / (highest - sky), t = clamp((cloud - sky) / (highest - sky), 0.02, 0.98), m = (t - x) / (x * (1 - t)), curve = v => { const u = (v - sky) / (highest - sky); return u <= 0 || u >= 1 ? v : sky + (highest - sky) * u * (1 + m) / (1 + m * u); };
  const out = ch.map(a => a.map((v, k) => (L[k] > 0 ? Math.min(1, v * curve(L[k]) / L[k]) : v))); return { ch: out, before: clouds, after: cloudsOf(lightOf(out), there, W, H).clouds };
}
