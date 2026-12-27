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
});

// M31, 2026-12-27: its bright peak counted as detail: a flat, wide disc with a dent in the middle instead of a core.
test('the peak of a galaxy is not detail: light falls outwards as before, the lanes across it gain', () => {
  const peak = (() => { const img = galaxy(900, 0); for (let k = 0; k < N; k++) { const x = k % W - W / 2, y = ((k / W) | 0) - H / 2, r = Math.hypot(x, y), v = (0.42 * Math.exp(-r / 45) + 0.36 * Math.exp(-r / 260)) * (r > 90 ? 1 + 0.1 * Math.sin(Math.atan2(y, x) * 16) : 1); img.ch.forEach((a, i) => { a[k] = 0.07 + (a[k] - 0.07) * 0 + v * [1, 0.9, 0.76][i] + 0.001 * ((k * 7919) % 13 - 6) / 6; }); } return img; })();
  const rings = ({ ch }) => [0, 15, 30, 45, 60, 80].map((from, i, all) => { const to = all[i + 1] ?? 100; let s = 0, n = 0; for (let y = -100; y <= 100; y++) for (let x = -100; x <= 100; x++) { const r = Math.hypot(x, y); if (r >= from && r < to) { s += ch[0][(H / 2 + y) * W + W / 2 + x]; n++; } } return s / n; });
  const r = raiseDetail(peak, { gain: 1, grain: 0.002, size: 900 }), was = rings(peak), is = rings(r); is.forEach((v, i) => assert.ok(Math.abs(v - was[i]) < 0.015, `ring ${i}: ${was[i]} to ${v}`)); const slope = l => l[0] - l[2]; assert.ok(slope(is) > 0.9 * slope(was), `${slope(is)} of ${slope(was)}`);
  const swing = ({ ch }) => { const v = []; for (let i = 0; i < 720; i++) { const t = i * Math.PI / 360; v.push(ch[0][Math.round(H / 2 + 160 * Math.sin(t)) * W + Math.round(W / 2 + 160 * Math.cos(t))]); } v.sort((a, b) => a - b); return v[680] - v[40]; }; assert.ok(swing(r) > 1.3 * swing(peak), `${swing(r)} of ${swing(peak)}`);
});

// M32 beside M31, 2026-12-27: lifted by 0.17 as "detail", it ended as a white disc with a ring.
test('a compact companion stands out already: it stays as it is, without a ring, while the lanes of the galaxy gain', () => {
  const img = galaxy(700, 0.1, 0.5), X = W / 2 + 330, Y = H / 2 - 230; for (let y = Y - 110; y < Y + 110; y++) for (let x = X - 110; x < X + 110; x++) { const r = Math.hypot(x - X, y - Y), v = 0.25 * Math.exp(-r / 8) + 0.55 * Math.exp(-((r / 38) ** 2)); img.ch.forEach((a, i) => { a[y * W + x] = Math.min(1, a[y * W + x] + v * [1, 0.92, 0.8][i]); }); }
  const r = raiseDetail(img, { gain: 1.2, grain: 0.002, size: 700 }), ring = (ch, d) => { let s = 0; for (let i = 0; i < 90; i++) { const t = i * Math.PI / 45; s += ch[0][Math.round(Y + d * Math.sin(t)) * W + Math.round(X + d * Math.cos(t))]; } return s / 90; };
  let last = 2; for (let d = 0; d <= 60; d += 4) { const was = ring(img.ch, d), is = ring(r.ch, d); assert.ok(Math.abs(is - was) < 0.045, `at ${d}: ${was} to ${is}`); assert.ok(is < last + 0.004, `falls outwards at ${d}`); last = is; }
  const swing = ch => { const v = []; for (let x = W / 2 - 200; x < W / 2 + 60; x++) { let s = 0; for (let y = 0; y < 9; y++) s += ch[0][(H / 2 + y) * W + x]; v.push(s / 9 / Math.exp(-2 * ((x - W / 2) / 350) ** 2)); } v.sort((p, q) => p - q); return v[240] - v[20]; }; assert.ok(swing(r.ch) > 1.25 * swing(img.ch), `${swing(img.ch)} ${swing(r.ch)}`);
});

// M32 beside a small M31: every channel ran into white, and a yellow companion turned bluish.
test('in a galaxy added contrast never reaches white, and a bright yellow place stays yellow', () => {
  const img = galaxy(220, 0.35, 0.5), X = W / 2 + 40, Y = H / 2; for (let y = Y - 60; y < Y + 60; y++) for (let x = X - 60; x < X + 60; x++) { const v = 0.4 * Math.exp(-((Math.hypot(x - X, y - Y) / 8) ** 2)); img.ch.forEach((a, i) => { a[y * W + x] = Math.min(0.95, a[y * W + x] + v * [1, 0.92, 0.78][i]); }); }
  const r = raiseDetail(img, { gain: 1.2, grain: 0.02, size: 220 }), top = Math.max(...r.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0))), at = (ch, d) => ch.map(a => a[Y * W + X + d]); assert.ok(top < 0.975, `top ${top}`);
  for (const d of [0, 3, 6]) { const [a, b] = [at(img.ch, d), at(r.ch, d)]; assert.ok(b[0] > a[0] + 0.03, 'it still gains'); assert.ok(Math.abs(b[2] / b[0] - a[2] / a[0]) < 0.03, `${d}: ${a} to ${b}`); }
});

// M45 beside Maia, 2026-12-27: raised one by one, blue came to its limit first; twice as much blue as red became 1.5 times, and beside the deep blue threads that looked yellow.
test('light of one colour keeps it while its detail grows: all channels alike, and none reaches white', () => {
  const img = galaxy(700, 0.1, 0.3), tint = [0.5, 0.72, 1], X = W / 2 + 20, Y = H / 2; for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, v = img.ch[0][k] - 0.07 + 0.55 * Math.exp(-((Math.hypot(x - X, y - Y) / 14) ** 2)); tint.forEach((c, i) => { img.ch[i][k] = 0.07 + v * c; }); }
  const r = raiseDetail(img, { gain: 0.8, grain: 0.02, alike: true }), blue = (ch, k) => (ch[2][k] - 0.07) / (ch[0][k] - 0.07); assert.ok(Math.max(...r.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0))) < 0.975);
  for (const d of [0, 5, 10, 60, 120]) { const k = Y * W + X + d; assert.ok(Math.abs(blue(r.ch, k) / blue(img.ch, k) - 1) < 0.04, `${d}: ${blue(img.ch, k)} to ${blue(r.ch, k)}`); } assert.ok(r.ch[2][Y * W + X] > img.ch[2][Y * W + X] + 0.03, 'it still gains');
});

test('the bright inner disc: its contrast is measured against its height, and comes back where a curve took it', () => {
  const img = galaxy(700), inner = innerDetail(img), flat = galaxy(700, 0.05), m = measureFinish(flat), wanted = { sky: m.sky, bright: m.bright, brightest: m.brightest }, goals = { sky: m.sky, grain: 0.002, colour: m.colour, hue: null, green: 0 }; assert.ok(inner > 1.6 * innerDetail(flat), `${inner} ${innerDetail(flat)}`);
  const r = checkFinish(flat, goals, wanted, {}, { inner }); assert.ok(r.done.includes('inner detail'), r.done.join()); assert.ok(innerDetail({ W, H, ch: r.ch }) > 0.65 * inner, `${innerDetail({ W, H, ch: r.ch })} of ${inner}`); assert.ok(Math.abs(r.after.bright / m.bright - 1) < 0.06);
  assert.deepEqual(checkFinish(img, { ...goals, colour: measureFinish(img).colour }, { sky: 0.07, bright: measureFinish(img).bright, brightest: measureFinish(img).brightest }, {}, { inner }).done.filter(d => d === 'inner detail'), [], 'enough detail: nothing to do');
  assert.ok(!checkFinish(flat, goals, wanted).done.includes('inner detail'), 'not asked for');
});
