// The colour of stars that filled the camera. Where the light of a star was more than the camera could hold, its channels end at the same height, whatever its colour was: in the untouched master of the Double Cluster green and blue stop
// at magnitude 11, red at 9.5, and white balance then turns those stars pink. The Gaia catalogue knows how blue or red each of them is.
// Read in the picture as it came from stacking, used on the linear star layer. Only the colour changes, never the brightness.
import { lum, median, onPixels, ramp } from './pixels.mjs';

/**
 * `clear`: a peak counts from this many times the grain. `over`: a star whose light should reach this many times the ceiling tells about it, `least` of them are needed, with peaks alike within `alike` (natural logarithm).
 * `near`: from this part of the ceiling on a star is counted as clipped, the first value not at all, the second fully; the frames of a stack are not all equally full.
 * `slope`: `moffat`, `width`: the shape of a star, for whose light it is. `alone`: stars that show what the camera makes of a colour have no other within this many px; `law`: that many of them are needed.
 */
export const CLIPPED = { clear: 8, over: 1.4, least: 3, alike: 0.25, near: [0.6, 0.9], moffat: 2.2, width: 4.5, alone: 9, law: 25 };

/** Colour [red, 1, blue] of a star with this BP - RP, against one like the Sun: light of a glowing body at the temperature that belongs to it (Ballesteros), at the middle of the three channels. */
export function starlightColour(bpRp) {
  const bv = Math.max(-0.3, Math.min(2.6, (bpRp - 0.02) / 1.22)), t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)), glow = (nm, k) => nm ** -5 / (Math.exp(1.4388e7 / (nm * k)) - 1), [r, g, b] = [605, 545, 460].map(nm => glow(nm, t) / glow(nm, 5800)); return [r / g, 1, b / g];
}
const known = s => s[5] > 0 && s[5] < 30 && s[6] > 0 && s[6] < 30, colourOf = s => (known(s) ? starlightColour(s[5] - s[6]) : [1, 1, 1]);
const mid = a => { const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };

/** Where the peaks of one channel stop growing with the light of the stars, or null. seen = [[expected logarithm, peak], ...]. */
function ceilingOf(seen) {
  if (seen.length < 10) return null; const all = seen.map(([x, p]) => [x, Math.log(p)]), top = Math.max(...all.map(s => s[1])); let best = null;
  for (let i = 0; i <= 40; i++) {
    const C = top - i * 0.05, low = all.filter(s => s[1] < C - 0.7 && s[1] > C - 3.5); if (low.length < 5) continue; const a = mid(low.map(([x, p]) => p - x)), over = all.filter(([x]) => a + x > C + Math.log(CLIPPED.over)); if (over.length < CLIPPED.least) continue;
    const at = mid(over.map(s => s[1])), off = mid(over.map(s => Math.abs(s[1] - at))), grown = mid(over.map(([x]) => a + x)) - at; if (off > CLIPPED.alike || grown < Math.log(CLIPPED.over) || Math.abs(at - C) > 0.1) continue;
    let cost = 0; for (const [x, p] of all) if (p > C - 1.5) cost += Math.min(0.7, Math.abs(p - Math.min(at, a + x))); if (!best || cost < best.cost) best = { cost, at };
  }
  return best && Math.exp(best.at);
}

/**
 * Which stars of the catalogue filled the camera. `raw` = { W, H, ch } the picture as it came from stacking, `stars` = [[x, y, G, ra, dec, BP, RP], ...] in it. Returns { ceiling: height above the sky per channel or null, list: [{ index, weight }] };
 * weight = how much of the star's colour is lost.
 */
export function clippedStars(raw, stars) {
  const { W, H, ch } = raw, none = { ceiling: [null, null, null], list: [] }; if (!stars.length) return none;
  const levels = ch.map(a => { const o = []; for (let k = 0; k < a.length; k += 37) if (a[k] > 0) o.push(a[k]); const sky = median(o); return { sky, grain: 1.4826 * median(o.map(v => Math.abs(v - sky))) }; }), own = [];
  stars.forEach((s, index) => {
    const x = Math.round(s[0]), y = Math.round(s[1]); if (x < 3 || y < 3 || x > W - 4 || y > H - 4) return;
    const peak = ch.map((a, c) => { let m = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) m = Math.max(m, a[(y + j) * W + x + i]); return m - levels[c].sky; }); if (peak.some((p, c) => p > CLIPPED.clear * levels[c].grain)) own.push({ index, s, peak, colour: colourOf(s) });
  });
  const ceiling = [0, 1, 2].map(c => ceilingOf(own.filter(o => o.peak[c] > CLIPPED.clear * levels[c].grain).map(o => [-0.921 * o.s[2] + Math.log(o.colour[c] / lum(...o.colour)), o.peak[c]]))); if (ceiling.every(c => c == null)) return none;
  return { ceiling, list: own.map(({ index, peak }) => ({ index, weight: Math.max(...ceiling.map((C, c) => (C == null ? 0 : ramp(peak[c] / C, ...CLIPPED.near)))) })).filter(o => o.weight > 0) };
}

/** Light of a star of magnitude `G` at a squared distance, and how far it is looked at. */
const lightAt = (G, d2) => 10 ** (-0.4 * (G - 10)) * (1 + d2 / CLIPPED.width) ** -CLIPPED.moffat, reach = G => Math.round(Math.max(6, Math.min(40, 40 - 3 * (G - 5))));
/** Calls back for every pixel of a square around a star. */
function around([x, y], R, W, H, each) { const x0 = Math.max(0, Math.round(x) - R), x1 = Math.min(W - 1, Math.round(x) + R), y0 = Math.max(0, Math.round(y) - R), y1 = Math.min(H - 1, Math.round(y) + R); for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) each(j * W + i, (i - x) ** 2 + (j - y) ** 2); }
/** Colour of the layer between two distances from a star, or null. */
function colourAround({ W, H, ch }, s, from, to) { const t = [0, 0, 0]; around(s, Math.ceil(to), W, H, (k, d2) => { if (d2 >= from * from && d2 <= to * to) for (let c = 0; c < 3; c++) t[c] += ch[c][k]; }); return t.every(v => v > 0) ? [t[0] / t[1], 1, t[2] / t[1]] : null; }

/** What this camera makes of the colours of the catalogue: per channel (red, blue) the line in logarithms through the stars that stand alone and are not clipped, else the colours as they are. */
function cameraLaw(layer, stars, clipped) {
  const { W, H } = layer, cell = CLIPPED.alone, grid = new Map(), key = (i, j) => j * 100000 + i, bright = stars.filter((s, i) => !clipped.has(i)).sort((a, b) => a[2] - b[2]).slice(0, 4000);
  for (const s of stars) { const k = key(Math.floor(s[0] / cell), Math.floor(s[1] / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }
  const alone = s => { const i = Math.floor(s[0] / cell), j = Math.floor(s[1] / cell); for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) for (const q of grid.get(key(i + a, j + b)) || []) if (q !== s && q[2] < s[2] + 2.5 && Math.hypot(q[0] - s[0], q[1] - s[1]) < cell) return false; return true; };
  const seen = []; for (const s of bright) { if (seen.length >= 600) break; if (!known(s) || s[0] < 5 || s[1] < 5 || s[0] > W - 6 || s[1] > H - 6 || !alone(s)) continue; const is = colourAround(layer, s, 0, 3); if (is) seen.push([starlightColour(s[5] - s[6]), is]); }
  return [0, 1, 2].map(c => {
    if (c === 1 || seen.length < CLIPPED.law) return v => v; const pts = seen.map(([a, b]) => [Math.log(a[c]), Math.log(b[c])]).sort((a, b) => a[0] - b[0]), third = Math.floor(pts.length / 3), end = part => [mid(part.map(p => p[0])), mid(part.map(p => p[1]))], [x0, y0] = end(pts.slice(0, third)), [x1, y1] = end(pts.slice(-third));
    const slope = x1 - x0 > 0.05 ? Math.max(0.2, Math.min(2, (y1 - y0) / (x1 - x0))) : 1, shift = mid(pts.map(([x, y]) => y - slope * x)); return v => Math.exp(shift + slope * Math.log(v));
  });
}

/** Gives the stars of `list` (from clippedStars) in the linear star layer { W, H, ch } the colour of their light, each pixel as far as its light comes from them. Returns { ch, count }; without one the same `ch`. */
export function mendClipped(layer, stars, list) {
  const { W, H, ch } = layer; if (!list.length) return { ch, count: 0 }; const N = W * H, all = new Float32Array(N), theirs = new Float32Array(N), sum = ch.map(() => new Float32Array(N)), weight = new Map(list.map(l => [l.index, l.weight])), law = cameraLaw(layer, stars, weight);
  for (const { index } of list) { const s = stars[index], own = known(s) ? starlightColour(s[5] - s[6]).map((v, c) => law[c](v)) : colourAround(layer, s, 4, 8) || [1, 1, 1], l = lum(...own), w = weight.get(index); around(s, reach(s[2]), W, H, (k, d2) => { const f = lightAt(s[2], d2); all[k] += f; theirs[k] += w * f; for (let c = 0; c < 3; c++) sum[c][k] += w * f * own[c] / l; }); }
  stars.forEach((s, i) => { if (!weight.has(i)) around(s, reach(s[2]), W, H, (k, d2) => { if (theirs[k] > 0) all[k] += lightAt(s[2], d2); }); });
  const out = ch.map(a => Float32Array.from(a)); for (let k = 0; k < N; k++) { if (!(theirs[k] > 0)) continue; const Y = lum(ch[0][k], ch[1][k], ch[2][k]); if (!(Y > 0)) continue; const part = theirs[k] / all[k]; for (let c = 0; c < 3; c++) out[c][k] = (1 - part) * ch[c][k] + part * Y * sum[c][k] / theirs[k]; }
  return { ch: out, count: list.length };
}

/** On the open linear star layer `starsId`; `raw` = the picture as it came from stacking, `origin` = where the layer lies in it, `at` = what has to be taken off the positions of the list to be in the layer. */
export async function mendStarColours(ctx, starsId, { raw, stars, origin = { x0: 0, y0: 0 }, at = { x0: 0, y0: 0 } }) {
  const moved = (s, x, y) => [s[0] + x, s[1] + y, ...s.slice(2)], { ceiling, list } = clippedStars(raw, stars.map(s => moved(s, origin.x0, origin.y0))); if (!list.length) return { count: 0, ceiling };
  const { count } = await onPixels(ctx, starsId, img => mendClipped(img, stars.map(s => moved(s, -at.x0, -at.y0)), list)); return { count, ceiling };
}

export const starColoursReport = r => (r.count ? `  Colour of clipped stars: ${r.count} from the Gaia catalogue (the camera was full at ${['red', 'green', 'blue'].map((n, c) => r.ceiling?.[c] != null && `${n} ${+r.ceiling[c].toPrecision(2)}`).filter(Boolean).join(', ')} above the sky)` : '  Colour of clipped stars: none to mend');
