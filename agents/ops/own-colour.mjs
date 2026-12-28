// The colour of an object as a whole: the median of its places, as logarithms of green and blue against red (hydrogen-colour.mjs, reflection nebulae).
const FEW = 12, median = a => a.sort((x, y) => x - y)[a.length >> 1];
const logs = ([r, g, b]) => { const least = 0.05 * Math.max(r, g, b, 1e-9), l = Math.log(Math.max(r, least)); return [Math.log(Math.max(g, least)) - l, Math.log(Math.max(b, least)) - l]; };

/** Of the brightest `part` of the rows [r, g, b, ...] of a picture, above the `sky`. Returns { tint }, or null with too few places. */
export function ownOf(rows, sky, part) {
  const all = rows.map(r => [r[0] - sky, r[1] - sky, r[2] - sky]).sort((a, b) => Math.max(...b) - Math.max(...a)), some = all.slice(0, Math.max(FEW, Math.round(part * all.length))).filter(p => Math.max(...p) > 0).map(logs);
  return some.length < FEW ? null : { tint: [0, 1].map(i => median(some.map(l => l[i]))) };
}
