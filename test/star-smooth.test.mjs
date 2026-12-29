// Smooth light of a galaxy or nebula that star removal took into the star layer (M31, 2026-12-27: a patch with straight edges
// beside the core, a lilac spot in the finished picture). It goes back; what belongs to a star stays with its star.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import { findSmoothLight, moveSmoothLight, restoreSmoothLight, smoothLightReport, starOverlapFor } from '../agents/ops/star-smooth.mjs';

const W = 960, H = 800, NOISE = 1e-4;
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const plane = () => [0, 1, 2].map(() => new Float32Array(W * H)), TINT = [1, 0.85, 0.7];
/** A star with the halo every star of this layer has: its light times one profile. `halo` = how much stronger, `clip` = the camera's limit, `wide` = px over which the halo falls (10 for all others), `lean` = how much stronger it is on one side. */
function star(ch, x, y, peak, { halo = 1, clip = 1, wide = 10, lean = 0 } = {}) {
  const R = 11 * wide; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const r = Math.hypot(i, j), v = peak * (Math.exp(-r * r / 6) + halo * 0.004 * Math.exp(-r / wide) * (1 - lean * j / Math.max(r, 1)));
    for (let c = 0; c < 3; c++) ch[c][Y * W + X] = Math.min(clip, ch[c][Y * W + X] + v);
  }
}
/** Two layers: stars on a grid, a galaxy with its core at (480, 400) without them. */
function layers({ stars = 120, galaxy = true } = {}) {
  seed = 5; const s = plane(), b = plane(); for (let k = 0; k < stars; k++) { const x = 40 + (k % 12) * 80 + Math.floor(rnd() * 20), y = 40 + Math.floor(k / 12) * 74 + Math.floor(rnd() * 20); if (Math.hypot(x - 480, y - 400) > 130) star(s, x, y, 0.01 * 60 ** rnd()); }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) b[c][y * W + x] = 0.002 + (galaxy ? TINT[c] * 0.02 * Math.exp(-Math.hypot(x - 480, y - 400) / 90) : 0) + NOISE * gauss();
  return { s, b, W, H };
}
/** Star removal took a rectangle of smooth light: it is missing in one layer and stands in the other. */
function take({ s, b }, [x0, y0, x1, y1], part = 0.1) { for (let c = 0; c < 3; c++) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const k = y * W + x, v = part * (b[c][k] - 0.002); s[c][k] += v; b[c][k] -= v; } }
const img = ch => ({ W, H, ch }), find = (l, o) => findSmoothLight(img(l.s), img(l.b), o), sum = (a, x, y, r) => { let t = 0; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) t += a[(y + j) * W + x + i]; return t; };

test('a rectangle of the galaxy goes back whole, the two layers still add up, and the star on it stays', () => {
  const clean = layers(), l = layers(), box = [500, 330, 660, 450]; star(clean.s, 600, 380, 0.3); star(l.s, 600, 380, 0.3); take(l, box); const f = find(l);
  assert.equal(f.patches.length, 1, JSON.stringify(f)); assert.ok(Math.abs(f.patches[0].x - 580) < 40 && Math.abs(f.patches[0].y - 390) < 40, JSON.stringify(f.patches)); const m = moveSmoothLight(img(l.s), img(l.b), f);
  let off = 0, left = 0, n = 0; for (let c = 0; c < 3; c++) for (let k = 0; k < W * H; k++) off = Math.max(off, Math.abs(m.stars[c][k] + m.starless[c][k] - l.s[c][k] - l.b[c][k])); assert.ok(off < 1e-7, `sum off by ${off}`);
  for (let c = 0; c < 3; c++) for (let y = box[1] + 2; y < box[3] - 2; y++) for (let x = box[0] + 2; x < box[2] - 2; x++) if (Math.hypot(x - 600, y - 380) > 60) { left += m.starless[c][y * W + x] - clean.b[c][y * W + x]; n++; }
  assert.ok(Math.abs(left / n) < 2.5e-5, `mean left ${left / n}`);   // 3 % of it: the strip at the edge on the far side of the star may be the star's own glow, and in doubt nothing moves assert.ok(Math.abs(sum(m.stars[0], 600, 380, 6) / sum(clean.s[0], 600, 380, 6) - 1) < 0.05);
  assert.ok(m.stars.every(a => a.every(v => v >= 0)));
});

test('its colour goes back with it', () => {
  const clean = layers(), l = layers(); take(l, [500, 330, 660, 450]); for (let y = 330; y < 450; y++) for (let x = 500; x < 660; x++) { const v = 0.04 * (l.b[0][y * W + x] - 0.002); l.s[0][y * W + x] += v; l.b[0][y * W + x] -= v; }
  const m = moveSmoothLight(img(l.s), img(l.b), find(l)), mean = (a, c) => sum(a[c], 580, 390, 40) / 81 ** 2 - 0.002; for (const c of [1, 2]) assert.ok(Math.abs(mean(m.starless, c) / mean(m.starless, 0) / (mean(clean.b, c) / mean(clean.b, 0)) - 1) < 0.01);
});

test('stars with their halos alone: nothing moves', () => {
  const l = layers(); star(l.s, 760, 200, 0.95); star(l.s, 200, 620, 0.8); const f = find(l); assert.deepEqual(f.patches, []); assert.equal(f.weight, null); assert.match(f.reason, /stars explain/);
  assert.equal(moveSmoothLight(img(l.s), img(l.b), f).moved, 0);
});

test('a star the camera cut flat keeps its halo, which looks far too bright for it (M45)', () => {
  const l = layers({ galaxy: false }); star(l.s, 480, 400, 0.95, { halo: 9, clip: 0.9 }); star(l.s, 250, 300, 0.95, { halo: 6, clip: 0.9 }); assert.deepEqual(find(l).patches, []);
});

test('a patch beside such a star still goes back', () => {
  const l = layers(); star(l.s, 250, 300, 0.95, { halo: 6, clip: 0.9 }); take(l, [500, 330, 660, 450]); const f = find(l); assert.equal(f.patches.length, 1); assert.ok(f.weight[300 * W + 250] === 0);
});

test('the glow of a very bright star falls more slowly than that of the others and is stronger on one side: it stays with its star (Alnitak)', () => {
  const l = layers({ galaxy: false }); star(l.s, 480, 400, 0.95, { halo: 9, clip: 0.9, wide: 25, lean: 0.25 }); assert.deepEqual(find(l).patches, []);
});

test('beside such a star smooth light that is not its own still goes back', () => {
  const l = layers(); star(l.s, 200, 250, 0.95, { halo: 9, clip: 0.9, wide: 25, lean: 0.25 }); take(l, [500, 330, 660, 450]); const f = find(l);
  assert.equal(f.patches.length, 1, JSON.stringify(f.patches)); assert.ok(Math.abs(f.patches[0].x - 580) < 40 && Math.abs(f.patches[0].y - 390) < 40, JSON.stringify(f.patches));
});

test('the glow of a star just outside the picture is no nebula: nearly all of it was taken (Horsehead, top edge)', () => {
  const l = layers({ galaxy: false }); star(l.s, 300, -30, 0.95, { halo: 9, clip: 0.9, wide: 25 }); assert.deepEqual(find(l).patches, []);
});

test('nebula at the edge of the picture goes back: more of it stayed than was taken (Bubble)', () => {
  const l = layers({ galaxy: false }); for (let c = 0; c < 3; c++) for (let y = 0; y < 90; y++) for (let x = 220; x < 480; x++) l.b[c][y * W + x] += TINT[c] * 0.004; take(l, [270, 0, 430, 64], 0.3);
  const f = find(l); assert.equal(f.patches.length, 1, JSON.stringify(f.patches)); assert.ok(Math.abs(f.patches[0].x - 350) < 40 && f.patches[0].y < 60, JSON.stringify(f.patches));
});

test('a crowded field and a star cluster: nothing moves', () => {
  const l = layers({ stars: 0, galaxy: false }); seed = 9; const put = (x, y, p) => { for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const X = Math.round(x) + i, Y = Math.round(y) + j; if (X >= 0 && Y >= 0 && X < W && Y < H) for (let c = 0; c < 3; c++) l.s[c][Y * W + X] += p * Math.exp(-(i * i + j * j) / 3); } };
  for (let k = 0; k < 9000; k++) put(rnd() * W, rnd() * H, 0.0006 * 200 ** rnd()); for (let k = 0; k < 2500; k++) put(480 + 60 * gauss(), 400 + 60 * gauss(), 0.0006 * 300 ** rnd()); assert.deepEqual(find(l).patches, []);
});

test('an empty star layer gives a reason', () => { const l = layers({ stars: 0 }), f = find(l); assert.deepEqual(f.patches, []); assert.equal(f.weight, null); assert.ok(f.reason); });

test('the nucleus of a galaxy goes back, a star near it does not, and other targets have none', () => {
  const l = layers(); star(l.s, 480, 400, 0.06); star(l.s, 540, 470, 0.2); const f = find(l, { galaxy: true }), m = moveSmoothLight(img(l.s), img(l.b), f); assert.deepEqual(f.nucleus, { x: 480, y: 400 });
  assert.ok(sum(m.stars[0], 480, 400, 3) < 0.05 * sum(l.s[0], 480, 400, 3), 'nucleus left the star layer'); assert.ok(sum(m.stars[0], 540, 470, 5) > 0.97 * sum(l.s[0], 540, 470, 5)); assert.equal(find(l).nucleus, null);
});

test('in PixInsight: both views are read once and written once; without a find nothing is written', async () => {
  const run = async l => { const did = [], views = { T: { ...img(l.b) }, S: { ...img(l.s) } }, r = await restoreSmoothLight({}, 'T', 'S', {}, { read: async (_c, id) => { did.push(`read ${id}`); return views[id]; }, write: async (_c, id, picture) => { did.push(`write ${id}`); views[id] = picture; } }); return { did, r }; };
  const l = layers(); take(l, [500, 330, 660, 450]); const a = await run(l); assert.deepEqual(a.did, ['read S', 'read T', 'write T', 'write S']); assert.equal(a.r.applied, true); assert.match(smoothLightReport('T', a.r), /1 patch.*580|1 patch.*5[5-9]\d/);
  const b = await run(layers()); assert.deepEqual(b.did, ['read S', 'read T']); assert.equal(b.r.applied, false); assert.match(smoothLightReport('T', b.r), /none/);
});

test('tiles overlap more for galaxies and reflection nebulae only, and the switch is part of the cache key', async () => {
  const of = classification => starOverlapFor({ target: { classification } }); assert.deepEqual(['galaxy_spiral', 'galaxy_edge_on', 'reflection_nebula', 'emission_nebula', 'supernova_remnant', undefined].map(of), [0.5, 0.5, 0.5, 0.2, 0.2, 0.2]);
  const { computeCacheKey } = await import('../agents/llm/deterministic-prep.mjs'), key = prep => computeCacheKey({ files: {}, prep }, { target: { classification: 'galaxy_spiral' } }); assert.notEqual(key({ smoothLight: false }), key({})); assert.equal(key({ smoothLight: true }), key({}));
  const { resolveNbOptions } = await import('../agents/llm/narrowband-prep.mjs'); assert.equal(resolveNbOptions({}, {}, 'HOO', {}).nb.smoothLight, true); assert.equal(resolveNbOptions({}, {}, 'HOO', { smoothLight: false }).nb.smoothLight, false);
});
