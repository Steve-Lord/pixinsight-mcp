// Star clusters, where the stars are the picture: an even sky under them. An image is { W, H, ch: [R, G, B] }.
import { brightness, median, ramp, soft } from './pixels.mjs';

/** `wide`: blotches are wider than this many px. `clear`: a glow counts as nebulosity between so many times the unevenness of the sky (not at all .. fully). `most`: grain further out than so many times its spread is cut off. */
const SKY = { wide: 10, clear: [3, 5], most: 3 };
const spreadOf = a => { const o = []; for (let k = 0; k < a.length; k += 37) o.push(a[k]); const m = median(o); return [m, 1.4826 * median(o.map(v => Math.abs(v - m)))]; };

/** Brings the stretched starless picture to one neutral sky with `grain` of its own fine grain. Nebulosity that stands clear of the blotches of the camera stays, with its colour. Returns { ch, blotches, grain, nebula }: unevenness and grain found, share of the picture with nebulosity. */
export function evenClusterSky(img, { sky, grain }) {
  const { W, H, ch } = img, B = brightness(img), wide = soft(B, W, H, SKY.wide), fine = B.map((v, k) => v - wide[k]), [level, blotches] = spreadOf(wide), [, g] = spreadOf(fine), part = g > 0 ? Math.min(1, grain / g) : 0;
  const glow = soft(wide.map(v => ramp((v - level) / Math.max(blotches, 1e-5), ...SKY.clear)), W, H, SKY.wide), own = ch.map(a => { const s = soft(a, W, H, SKY.wide), [m] = spreadOf(s); return s.map((v, k) => glow[k] * (v - m)); }); let nebula = 0; for (const v of glow) nebula += v > 0.5;
  const base = fine.map((v, k) => sky + (part + (1 - part) * glow[k]) * Math.max(-SKY.most * g, Math.min(SKY.most * g, v))); return { ch: own.map(o => o.map((v, k) => Math.max(0, Math.min(1, base[k] + v)))), blotches, grain: g, nebula: nebula / glow.length };
}
