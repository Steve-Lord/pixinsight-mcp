// Grain and larger detail of a stretched starless nebula (agents/ops/calm-noise.mjs, agents/ops/larger-detail.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { calmNoise } from '../agents/ops/calm-noise.mjs';
import { raiseDetail } from '../agents/ops/larger-detail.mjs';
import { measureFinish } from '../agents/ops/finish-measure.mjs';
import { brightness } from '../agents/ops/pixels.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const W = 640, H = 480, N = W * H, near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} instead of ${b}`);
/** `f(x, y)` = [R, G, B], with grain of its own in every channel. */
const picture = (f, grain, seed = 3) => { const rnd = random(seed), bell = () => { let s = -6; for (let i = 0; i < 12; i++) s += rnd(); return s; }, ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const c = f(k % W, (k / W) | 0); if (c) c.forEach((v, i) => { ch[i][k] = Math.max(1e-6, v + grain * bell()); }); } return { W, H, ch }; };
/** Sky at the left; a nebula at the right with ripples of 40 px and one thread, 3 px wide. */
const nebula = (x, y) => { if (x < 260) return [0.07, 0.07, 0.07]; const v = 0.35 + 0.05 * Math.sin(2 * Math.PI * x / 40) * Math.sin(2 * Math.PI * y / 40) + (Math.abs(x - 500) < 1.5 ? 0.15 : 0); return [1.3 * v, 0.9 * v, 0.8 * v]; };
const spread = (a, [x0, y0, x1, y1]) => { let s = 0, q = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = a[y * W + x]; s += v; q += v * v; n++; } return Math.sqrt(q / n - (s / n) ** 2); }, average = (a, [x0, y0, x1, y1]) => { let s = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += a[y * W + x]; return s / ((x1 - x0) * (y1 - y0)); };

test('too much grain comes down to its goal, little stays as it is', () => {
  const img = picture(nebula, 0.006), before = measureFinish(img).grain, goal = before / 3, r = calmNoise(img, { grain: goal }); near(r.before, before, 1e-6, 'before'); near(r.after, goal, 0.1 * goal, 'after'); near(measureFinish({ W, H, ch: r.ch }).grain, r.after, 1e-6, 'told'); assert.ok(r.share > 0 && r.share <= 1);
  const calm = calmNoise(img, { grain: 2 * before }); assert.equal(calm.share, 0); assert.equal(calm.ch, img.ch);
});

test('a thread of 3 px keeps its height, and colour that is really there its strength', () => {
  const img = picture(nebula, 0.004), r = calmNoise(img, { grain: 0.0008 }), height = ch => { const L = brightness({ ch }); return average(L, [499, 40, 502, 440]) - (average(L, [490, 40, 494, 440]) + average(L, [507, 40, 511, 440])) / 2; }; assert.ok(height(r.ch) > 0.9 * height(img.ch), `${height(r.ch)} of ${height(img.ch)}`);
  for (const c of [0, 1, 2]) near(average(r.ch[c], [300, 40, 480, 440]) / average(img.ch[c], [300, 40, 480, 440]), 1, 0.01, `colour ${c}`);
});

test('larger detail gains where it stands clear of the grain; grain alone gains nothing, nor does the sky', () => {
  const img = picture(nebula, 0.002), r = raiseDetail(img, { gain: 0.4, grain: 0.002 }), a = brightness(img), b = brightness(r), box = [300, 40, 480, 440]; const more = spread(b, box) / spread(a, box); assert.ok(more > 1.25 && more < 1.55, `gain ${more}`); near(average(b, box), average(a, box), 0.005, 'level');
  near(spread(b, [20, 20, 220, 460]) / spread(a, [20, 20, 220, 460]), 1, 0.03, 'sky'); near(average(b, [20, 20, 200, 460]), 0.07, 0.001, 'level of the sky');
  const plain = picture((x) => (x < 260 ? [0.07, 0.07, 0.07] : [0.5, 0.33, 0.3]), 0.01), p = raiseDetail(plain, { gain: 0.4, grain: 0.01 }), flat = [340, 40, 600, 440]; near(spread(brightness(p), flat) / spread(brightness(plain), flat), 1, 0.05, 'grain');
});

test('detail never makes more grain in the object than it may have, and says so when it held back', () => {
  const img = picture(nebula, 0.004), m = measureFinish(img), r = raiseDetail(img, { gain: 3, grain: 0.001 }); assert.ok(measureFinish({ W, H, ch: r.ch }).objectGrain <= 1.11 * m.objectGrain); assert.ok(r.gain <= 3); assert.equal(r.held, r.gain < 3);
});

test('a nebula that fills the frame, a black border and bright cores', () => {
  const full = picture((x, y) => { const v = (0.12 + 0.4 * x / W) * (1 + 0.15 * Math.sin(x / 6) * Math.sin(y / 6)); return [1.3 * v, 0.9 * v, 0.8 * v]; }, 0.002), r = raiseDetail(full, { gain: 0.4, grain: 0.002 }); const box = [500, 40, 538, 440]; assert.ok(spread(brightness(r), box) > 1.15 * spread(brightness(full), box), `${spread(brightness(r), box)} from ${spread(brightness(full), box)}`);
  const cut = picture((x, y) => (y < 60 ? null : nebula(x, y)), 0.004); for (const o of [calmNoise(cut, { grain: 0.001 }), raiseDetail(cut, { gain: 0.4, grain: 0.004 })]) { for (const a of o.ch) assert.ok(a.subarray(0, 60 * W).every(v => v === 0)); near(average(brightness(o), [20, 61, 220, 70]), 0.07, 0.002, 'beside the border'); }
  const core = picture((x, y) => { const v = Math.hypot(x - 450, y - 240) < 60 ? 0.97 : 0.3; return [v, v, v]; }, 0.001), c = raiseDetail(core, { gain: 0.4, grain: 0.001 }); assert.ok(c.ch[0].every(v => v <= 1)); near(average(c.ch[0], [430, 220, 470, 260]), 0.97, 0.005, 'core');
});
