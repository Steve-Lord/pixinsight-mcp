// Larger detail of galaxies (agents/ops/larger-detail.mjs; for nebulae see calm-noise.test.mjs): no detail wider than the galaxy allows, and
// what the tone step took from the bright inner disc comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { innerDetail, raiseDetail, widthOf } from '../agents/ops/larger-detail.mjs';
import { checkFinish } from '../agents/ops/finish-check.mjs';
import { measureFinish } from '../agents/ops/finish-measure.mjs';

const W = 960, H = 720, N = W * H;
/** A galaxy `size` px wide with lanes across it; `lanes` = their strength. */
function galaxy(size, lanes = 0.12, top = 0.75) {
  let s = 3; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ch = [0, 1, 2].map(() => new Float32Array(N));
  for (let k = 0; k < N; k++) { const x = k % W - W / 2, y = ((k / W) | 0) - H / 2, r = Math.hypot(x, y) / (size / 2), v = r < 1.3 ? top * Math.exp(-2 * r * r) * (1 + lanes * Math.sin(x / 6)) : 0; [1, 0.95, 0.88].forEach((c, i) => { ch[i][k] = 0.07 + v * c + 0.002 * (rnd() - 0.5); }); } return { W, H, ch };
}

test('the width of the object is measured, near enough', () => { for (const size of [160, 400, 700]) { const w = widthOf(galaxy(size)); assert.ok(w > 0.7 * size && w < 1.6 * size, `${size}: ${w}`); } });

test('a small galaxy gets no detail wider than a tenth of it, a large one is treated as a nebula is', () => {
  const profile = img => { const r = []; for (let x = W / 2; x < W / 2 + 120; x += 8) { let s = 0; for (let y = -20; y < 20; y++) for (let i = 0; i < 8; i++) s += img.ch[0][(H / 2 + y) * W + x + i]; r.push(s / 320); } return r; }, off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  const small = galaxy(160, 0), was = profile(small), free = off(was, profile({ ...small, ch: raiseDetail(small, { gain: 1, grain: 0.002 }).ch })), held = off(was, profile({ ...small, ch: raiseDetail(small, { gain: 1, grain: 0.002, size: widthOf(small) }).ch })); assert.ok(held < 0.5 * free, `the shape of the galaxy moves by ${held}, without the limit by ${free}`);
  const large = galaxy(900), a = raiseDetail(large, { gain: 0.6, grain: 0.002 }), b = raiseDetail(large, { gain: 0.6, grain: 0.002, size: 1300 }); assert.deepEqual(a.ch[0].slice(0, 9000), b.ch[0].slice(0, 9000));
});

test('the bright inner disc: its contrast is measured against its height, and comes back where a curve took it', () => {
  const img = galaxy(700), inner = innerDetail(img), flat = galaxy(700, 0.05), m = measureFinish(flat), wanted = { sky: m.sky, bright: m.bright, brightest: m.brightest }, goals = { sky: m.sky, grain: 0.002, colour: m.colour, hue: null, green: 0 }; assert.ok(inner > 1.6 * innerDetail(flat), `${inner} ${innerDetail(flat)}`);
  const r = checkFinish(flat, goals, wanted, {}, { inner }); assert.ok(r.done.includes('inner detail'), r.done.join()); assert.ok(innerDetail({ W, H, ch: r.ch }) > 0.65 * inner, `${innerDetail({ W, H, ch: r.ch })} of ${inner}`); assert.ok(Math.abs(r.after.bright / m.bright - 1) < 0.06);
  assert.deepEqual(checkFinish(img, { ...goals, colour: measureFinish(img).colour }, { sky: 0.07, bright: measureFinish(img).bright, brightest: measureFinish(img).brightest }, {}, { inner }).done.filter(d => d === 'inner detail'), [], 'enough detail: nothing to do');
  assert.ok(!checkFinish(flat, goals, wanted).done.includes('inner detail'), 'not asked for');
});
