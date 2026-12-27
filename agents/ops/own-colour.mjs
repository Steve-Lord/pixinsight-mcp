// The colour of a galaxy as a whole, and how far its parts lie from it: measured alike in the raw data and in the picture (galaxy-colour.mjs).

/** VIVID: how many times small differences grow, a little less than in the M31 and M33 the user chose (3.0 and 3.2 times the raw data); no difference beyond MOST (in natural logarithms of a ratio). */
const VIVID = 3; export const MOST = 0.9, FEW = 12;
/**
 * The way star light changes colour, in the logarithms of green and blue against red: a cooler star and dust in front of it both take about half as much from the green as from the blue
 * (from the wavelengths of the three channels: 1/530 - 1/620 against 1/460 - 1/620). What lies across it, green or pink, is gas, or the camera.
 */
const STARS = [0.49, 1], LENGTH = Math.hypot(...STARS); export const along = ([g, b]) => (g * STARS[0] + b * STARS[1]) / LENGTH; export const starLight = x => STARS.map(v => x * v / LENGTH);
/** How far a colour lies across that line: greener above 0, pinker below. And back. */
export const across = ([g, b]) => (g * STARS[1] - b * STARS[0]) / LENGTH; export const pinker = x => [-x * STARS[1] / LENGTH, x * STARS[0] / LENGTH];
const median = a => a.sort((x, y) => x - y)[a.length >> 1];
/** A colour as the logarithms of green and blue against red. */
export const logs = ([r, g, b]) => { const least = 0.05 * Math.max(r, g, b, 1e-9), l = Math.log(Math.max(r, least)); return [Math.log(Math.max(g, least)) - l, Math.log(Math.max(b, least)) - l]; };
/** And back: channels against the strongest one. `green`: so much of it, against the strongest, may stand above the mean of red and blue; null = all. */
export function channels([g, b], green = null) { const c = [1, Math.exp(g), Math.exp(b)]; if (green != null) c[1] = Math.min(c[1], (c[0] + c[2]) / 2 + green * Math.max(c[0], c[2])); const top = Math.max(...c); return c.map(v => v / top); }


/** `places`: [r, g, b] above the sky. Returns { tint: the median colour as logarithms, spread: how far half of the places lie from it, yellow or blue }, or null with too few places. */
export function ownColour(places) {
  const some = places.filter(p => Math.max(...p) > 0).map(logs); if (some.length < FEW) return null; const tint = [0, 1].map(i => median(some.map(l => l[i]))); return { tint, spread: median(some.map(l => Math.abs(along(l) - along(tint)))) };
}
/** What the raw data ({ tint, spread, part }) make of it: the differences vivid, the own colour as it is, without a cast. Made stronger too, it took the blue out of M31's outer arms. */
export const wantedOwn = raw => (raw ? { ...raw, tint: starLight(along(raw.tint)), spread: Math.max(raw.spread, MOST * (1 - Math.exp(-VIVID * raw.spread / MOST))) } : null);
