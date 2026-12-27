// The sky of a linear image as a smooth surface through the blocks that show nothing but sky. Two users: the preparation of
// narrowband channels takes the slope out before anything else (Seestar Veil East, 2026-12-25: the slope was half as high as the nebula;
// GradientCorrection left a quarter of it, this surface no more than the noise), and the leak check of agents/ops/dual-band.mjs.
// The class of the target does not matter, open sky does: masters of the Rosette, IC1805, NGC 2024, IC1396, M17 and M45 are refused in every channel.
// Degree 2 is enough: 3 and 4 were no better on sky blocks that the fit had not seen.
import { solve, terms } from './finish-field.mjs';
import { run } from './stretch-sequence.mjs';

const quantile = (values, p) => { const s = Float64Array.from(values).sort(); return s[Math.floor(p * (s.length - 1))]; };
const spread = v => 1.4826 * quantile(v.map(Math.abs), 0.5);
/** Sky has to show in this many of the nine ninths of the picture and in this share of its blocks; else the surface would follow the nebula. */
const NINTHS = 6, SHARE = 0.25;
/** Sky strays from its surface about as much as neighbouring blocks differ (the Seestar Veil: 1.2 and 1.1 times); a nebula all over the frame strays further (the Rosette: 1.7 and 1.8). */
const STRAY = 1.5;
/** A place shows a gas from this many waves of its sky on. */
const CLEAR = 5;

/**
 * blocks = [x, y, value per channel ...], x and y at the block's centre. Fits, leaves out what stands above the surface (nebula) or
 * far below it, and fits again. null where too little sky shows. Returns { at(x, y): value per channel, slope: highest - lowest value
 * of the surface over the blocks, noise: of the sky blocks around it, share: how much of the picture is sky }.
 */
export function skySurface(blocks, W, H) {
  const channels = (blocks[0]?.length || 2) - 2, ninths = bs => new Set(bs.map(b => `${Math.floor(3 * b[0] / W)},${Math.floor(3 * b[1] / H)}`)).size, enough = bs => bs.length >= Math.max(30, SHARE * blocks.length) && ninths(bs) >= NINTHS;
  let sky = blocks, at = null; if (channels < 1 || !enough(sky)) return null;
  const fit = () => { const A = sky.map(b => terms(b[0], b[1], W, H)), coef = Array.from({ length: channels }, (_, c) => solve(A, sky.map(b => b[2 + c]))); at = (x, y) => { const f = terms(x, y, W, H); return coef.map(a => a.reduce((s, v, k) => s + v * f[k], 0)); }; };
  for (let i = 0; i < 15; i++) {
    fit(); const above = b => at(b[0], b[1]).reduce((s, v, c) => s + b[2 + c] - v, 0), mid = quantile(sky.map(above), 0.5), s = spread(sky.map(b => above(b) - mid)), next = blocks.filter(b => { const d = above(b); return d < 1.5 * s && d > -3.5 * s; });
    if (!enough(next)) return null; if (next.length === sky.length) break; sky = next;
  }
  const off = new Map(sky.map(b => { const v = at(b[0], b[1]); return [`${b[0]},${b[1]}`, b.slice(2).map((x, c) => x - v[c])]; })), step = Math.min(...blocks.map(b => b[0] - blocks[0][0]).filter(d => d > 0));
  const all = blocks.map(b => at(b[0], b[1])), each = f => Array.from({ length: channels }, (_, c) => f(c));
  const noise = each(c => spread([...off.values()].map(v => v[c]))), fine = each(c => spread(sky.flatMap(b => { const n = off.get(`${b[0] + step},${b[1]}`); return n ? [(n[c] - off.get(`${b[0]},${b[1]}`)[c]) / Math.SQRT2] : []; })));
  if (noise.some((v, c) => v > STRAY * fine[c] + 1e-12)) return null;
  return { at, slope: each(c => Math.max(...all.map(v => v[c])) - Math.min(...all.map(v => v[c]))), noise, fine, share: sky.length / blocks.length };
}

/** Blocks of an open view of one channel: { W, H, blocks: [x, y, median] }. */
const blocksOf = async (ctx, viewId) => JSON.parse(await run(ctx, `(function(){ var w = ImageWindow.windowById('${viewId}'); if (w.isNull) throw new Error('no view ${viewId}');
    var im = w.mainView.image, W = im.width, H = im.height, B = 32, out = [], a = new Float32Array(B * B);
    for (var y = 0; y + B <= H; y += B) for (var x = 0; x + B <= W; x += B) { im.getSamples(a, new Rect(x, y, x + B, y + B), 0); a.sort(); out.push([x + B / 2, y + B / 2, +((a[B * B / 2 - 1] + a[B * B / 2]) / 2).toPrecision(8)]); }
    return JSON.stringify({ W: W, H: H, blocks: out }); })()`, `sky of ${viewId}`));

/** The blocks in which `guide`, another gas of the same field, shows nothing: no more than CLEAR times the waves of its own sky above it. */
function emptyIn(guide, blocks) {
  const of = new Map(guide.map(([x, y, v]) => [`${x},${y}`, v])), dark = guide.map(b => b[2]).filter(v => v > 0).sort((p, q) => p - q).slice(0, Math.floor(guide.length / 5)); if (!dark.length) return [];
  const sky = quantile(dark, 0.5), limit = sky + CLEAR * spread(dark.map(v => v - sky)); return blocks.filter(([x, y, v]) => { const g = of.get(`${x},${y}`); return v > 0 && g > 0 && g < limit; });
}

/**
 * Takes the slope of the sky out of an open linear view of one channel; its level stays. Returns { applied, slope, noise } or { applied: false, reason }.
 * `guide`: the open view of a stronger gas of the same field, both without stars. Then the sky is looked for only where that gas shows none: in a
 * nebula that fills the frame the light of its weak gas is otherwise taken for sky, or no sky is found at all (Rosette OIII, 2026-12-26).
 */
export async function levelSky(ctx, viewId, { guide = null } = {}) {
  const { W, H, blocks: all } = await blocksOf(ctx, viewId), blocks = guide ? emptyIn((await blocksOf(ctx, guide)).blocks, all) : all; if (blocks.length < SHARE * all.length) return { applied: false, reason: 'too little open sky for a surface' };
  const s = skySurface(blocks, W, H); if (!s) return { applied: false, reason: 'too little open sky for a surface' };
  const slope = s.slope[0], noise = s.noise[0]; if (slope < 2 * noise) return { applied: false, reason: 'the sky is level', slope, noise };
  const e = v => v.toFixed(12), middle = s.at(W / 2, H / 2)[0], at = (u, v) => s.at((u + 1) * W / 2, (v + 1) * H / 2)[0];
  // the six factors of the surface around its middle, from its values: a u + b v + c u^2 + d u v + e v^2
  const [l, r, t, b, k] = [at(-1, 0), at(1, 0), at(0, -1), at(0, 1), at(1, 1)].map(v => v - middle), a1 = (r - l) / 2, b1 = (b - t) / 2, a2 = (r + l) / 2, b2 = (b + t) / 2, ab = k - a1 - b1 - a2 - b2;
  const u = `(2*(x()+0.5)/${W}-1)`, v = `(2*(y()+0.5)/${H}-1)`, surface = `${u}*(${e(a1)}+${u}*(${e(a2)})+${v}*(${e(ab)}))+${v}*(${e(b1)}+${v}*(${e(b2)}))`;
  await run(ctx, `var w = ImageWindow.windowById('${viewId}'), P = new PixelMath; P.expression = 'iif($T==0, 0, max(0, $T-(${surface})))'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; if (!P.executeOn(w.mainView)) throw new Error('PixelMath refused'); 'ok';`, `level the sky of ${viewId}`);
  return { applied: true, slope, noise };
}
