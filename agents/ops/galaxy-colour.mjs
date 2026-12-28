// The colours of a galaxy in a stretched, finished starless picture. What is wanted is the same for every galaxy: how strong they are, and no broad cast that star light
// cannot have. How much of a step that takes is read from the picture. Measured on the pictures the user kept (M33 e4a7f92e and M31, 2026-12-26): both lie on the line of
// star light within 0.02 and have a strength of 0.30 and 0.33, while the finishing steps alone gave M33 0.23 and an M31 with an olive cast of 0.06.
//
// Colours made vivid around the galaxy's own, together with a stretch that lifted the outer disc, were tried first: M33 turned foggy and its colours patchy, and the user found
// nothing of it as good as the picture they had (2026-12-27).
import { brightness, clamp, ramp, soft } from './pixels.mjs';

/** strength: see colourStrength; near: so far from it is good enough; cast: broad green or pink this small stays, as in the pictures the user kept; least, most: limits of the gain. */
export const GALAXY_COLOUR = Object.freeze({ strength: 0.32, near: 0.03, cast: 0.02, least: 0.5, most: 2.2 });
/**
 * Star light, as logarithms against red: a cooler star, or dust in front of it, takes half as much from the green as from the blue (1/530 - 1/620 against 1/460 - 1/620). What lies off that line
 * is gas or a cast; gas is in small clouds, so what is broad is the cast.
 */
const LINE = 0.49;
/** px: BROAD = the smallest a cast can be; GRAIN = what the eye takes together; CALM = colours finer than this are grain, unless a place differs by KNOT, in part and in full. */
const BROAD = 40, GRAIN = 2, CALM = 3, KNOT = [0.05, 0.13];
/** Height above the sky: from where the colour may change, in part and in full, and from where a place belongs to the galaxy's body. LOW: so much of the picture is sky at least. */
const CLEAR = [0.015, 0.065], BODY = 0.09, LOW = 0.08, EVERY = 5, WHITE = 0.98, FEW = 200;

const sorted = a => Float32Array.from(a).sort(), share = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
/** The picture blurred, places without data left out; null there. */
function blurred({ W, H, ch }, sigma, there, cover = soft(there, W, H, sigma)) { return ch.map(a => soft(a, W, H, sigma).map((v, k) => (there[k] ? v / cover[k] : 0))); }
const thereOf = ({ ch: [r, g, b] }) => r.map((v, k) => (v + g[k] + b[k] > 0 ? 1 : 0));
/** Every EVERY-th place in both directions. */
function* places(W, H) { for (let y = 2; y < H; y += EVERY) for (let x = 2; x < W; x += EVERY) yield y * W + x; }

/** The broad colours: cast of every place (0 = on the line of star light, above it green, below pink), its height above the sky, the sky of every channel. Null without a galaxy. */
function broad(img, there) {
  const { W, H } = img, b = blurred(img, BROAD, there), light = brightness({ ch: b }), at = [...places(W, H)].filter(k => there[k]); if (at.length < FEW) return null;
  const sky = b.map(a => share(sorted(at.map(k => a[k])), LOW)), dark = share(sorted(at.map(k => light[k])), LOW), body = at.filter(k => light[k] - dark > BODY); if (body.length < FEW / 4) return null;
  const above = (c, k) => Math.max(b[c][k] - sky[c], 0) + 0.004, off = k => Math.log(above(1, k) / above(0, k)) - LINE * Math.log(above(2, k) / above(0, k));
  return { sky, dark, light, off, cast: share(sorted(body.map(off)), 0.5) };
}
/** Median cast over the body of the galaxy; null without one. */
export const castOf = img => broad(img, thereOf(img))?.cast ?? null;

/** Colours of the body, one by one, for a quick look at what a gain does: [r, g, b, part of the gain that counts there]. */
function samples(img, there, base) {
  const fine = blurred(img, GRAIN, there), wide = soft(brightness(img), img.W, img.H, 12), out = []; for (const k of places(img.W, img.H)) if (there[k] && wide[k] - base.dark > BODY) out.push([fine[0][k], fine[1][k], fine[2][k], ramp(base.light[k] - base.dark, ...CLEAR)]); return out;
}
const strengthOf = (some, gain = 1) => share(sorted(some.map(([r, g, b, part]) => { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, k = 1 + (gain - 1) * part, c = [r, g, b].map(v => clamp(l + (v - l) * k)); return (Math.max(...c) - Math.min(...c)) / Math.max(...c, 1e-3); })), 0.9);
/** How strong the colours are: (strongest - weakest) / strongest channel as on the screen, so strong or stronger in a tenth of the body. Null without a galaxy. */
export function colourStrength(img) { const there = thereOf(img), base = broad(img, there); return base ? strengthOf(samples(img, there, base)) : null; }

/** `strength`: the wanted one. The brightness of every place stays. Returns { ch, before, after: { strength, cast } or null, k: gain of the colours }. */
export function settleGalaxy(img, { strength = GALAXY_COLOUR.strength } = {}) {
  const { W, H, ch } = img, there = thereOf(img), base = broad(img, there); if (!base) return { ch, before: null, after: null, k: 1 };
  const { near, cast, least, most } = GALAXY_COLOUR, L = brightness(img), before = { strength: strengthOf(samples(img, there, base)), cast: base.cast };
  /** What of the cast goes beyond `stays` is taken out of the green, the brightness stays; then the grain in the colour goes, a knot of its own colour does not. */
  const coloured = stays => {
    const [r, , b] = ch, green = ch[1].map((v, k) => { if (!there[k]) return 0; const off = base.off(k), much = Math.sign(off) * Math.max(0, Math.abs(off) - stays); return base.sky[1] + (v - base.sky[1]) * Math.exp(-much * ramp(base.light[k] - base.dark, ...CLEAR)); });
    const back = L.map((l, k) => (there[k] ? l / Math.max(0.2126 * r[k] + 0.7152 * green[k] + 0.0722 * b[k], 1e-6) : 0)), own = [r, green, b].map(a => a.map((v, k) => (there[k] ? v * back[k] - L[k] : 0)));
    const calm = blurred({ W, H, ch: own }, CALM, there), knot = L.map((_, k) => ramp(Math.max(...own.map((a, c) => Math.abs(a[k] - calm[c][k]))), ...KNOT)); return own.map((a, c) => a.map((v, k) => calm[c][k] + knot[k] * (v - calm[c][k])));
  };
  const gainFor = colour => {
    const some = samples({ W, H, ch: colour.map(a => a.map((v, k) => (there[k] ? L[k] + v : 0))) }, there, base), is = strengthOf(some); if (Math.abs(is - strength) <= near) return 1;
    let lo = is < strength ? 1 : least, hi = is < strength ? most : 1; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (strengthOf(some, m) < strength) lo = m; else hi = m; } return (lo + hi) / 2;
  };
  let colour = coloured(cast), k = gainFor(colour); if (k > 1) { colour = coloured(cast / k); k = gainFor(colour); }   // the gain makes what stays of the cast larger as well
  const out = ch.map(() => new Float32Array(W * H));
  for (let q = 0; q < W * H; q++) {
    if (!there[q]) continue; const l = L[q], c = colour.map(a => a[q]), top = Math.max(...c), low = -Math.min(...c), g = 1 + (k - 1) * ramp(base.light[q] - base.dark, ...CLEAR);
    const f = Math.min(g, Math.max(Math.min(1, g), top > 0 ? (WHITE - l) / top : g), low > 0 ? l / low : g); for (let i = 0; i < 3; i++) out[i][q] = clamp(l + c[i] * f);   // no more colour than there is room for below white
  }
  const now = { W, H, ch: out }, end = broad(now, there); return { ch: out, before, after: { strength: strengthOf(samples(now, there, end ?? base)), cast: end?.cast ?? base.cast }, k };
}
