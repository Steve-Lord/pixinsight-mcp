// Larger detail near the top (agents/ops/larger-detail.mjs; the rest is in calm-noise.test.mjs): bright rims keep their threads, and the light of stars on dust, which has one colour, keeps that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { raiseDetail } from '../agents/ops/larger-detail.mjs';

const W = 960, H = 720, N = W * H;
/** A cloud `size` px wide with lanes across it; `lanes` = their strength. */
function cloud(size, lanes = 0.12, top = 0.75) {
  let s = 3; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ch = [0, 1, 2].map(() => new Float32Array(N));
  for (let k = 0; k < N; k++) { const x = k % W - W / 2, y = ((k / W) | 0) - H / 2, r = Math.hypot(x, y) / (size / 2), v = r < 1.3 ? top * Math.exp(-2 * r * r) * (1 + lanes * Math.sin(x / 6)) : 0; [1, 0.95, 0.88].forEach((c, i) => { ch[i][k] = 0.07 + v * c + 0.002 * (rnd() - 0.5); }); } return { W, H, ch };
}

// M45 beside Maia, 2026-12-27: raised one by one, blue came to its limit first; twice as much blue as red became 1.5 times, and beside the deep blue threads that looked yellow.
test('light of one colour keeps it while its detail grows: all channels alike, and none reaches white', () => {
  const img = cloud(700, 0.1, 0.3), tint = [0.5, 0.72, 1], X = W / 2 + 20, Y = H / 2; for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, v = img.ch[0][k] - 0.07 + 0.55 * Math.exp(-((Math.hypot(x - X, y - Y) / 14) ** 2)); tint.forEach((c, i) => { img.ch[i][k] = 0.07 + v * c; }); }
  const r = raiseDetail(img, { gain: 0.8, grain: 0.02, alike: true }), blue = (ch, k) => (ch[2][k] - 0.07) / (ch[0][k] - 0.07); assert.ok(Math.max(...r.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0))) < 0.975);
  for (const d of [0, 5, 10, 60, 120]) { const k = Y * W + X + d; assert.ok(Math.abs(blue(r.ch, k) / blue(img.ch, k) - 1) < 0.04, `${d}: ${blue(img.ch, k)} to ${blue(r.ch, k)}`); } assert.ok(r.ch[2][Y * W + X] > img.ch[2][Y * W + X] + 0.03, 'it still gains');
});

// The rim of the Crescent, 2026-12-28: the stretch left it at 0.8 to 0.99, 98 % more detail pushed a quarter of it over 1, and there it was cut off flat. The tone step then pressed what was left into 0.86 to 0.90.
test('a bright rim keeps its threads: where the detail goes over the top, that place comes down with all its colours, and the rest of the nebula stays', () => {
  const img = cloud(700, 0.1, 0.35), X = W / 2 + 60, box = [X - 20, X + 20, H / 2 - 30, H / 2 + 30]; for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, rim = Math.exp(-((Math.hypot(x - X, y - H / 2) / 60) ** 4)); if (rim < 0.01) continue; [0.5, 0.3, 0.28].forEach((c, i) => { img.ch[i][k] += rim * c * (1 + 0.16 * Math.sin(x / 4)); }); }
  const top = r => r.ch.reduce((m, a) => a.reduce((n, v) => Math.max(n, v), m), 0), column = (r, x) => { let s = 0; for (let y = box[2]; y < box[3]; y++) s += r.ch[0][y * W + x]; return s / 60; }, seen = r => { const v = []; for (let x = box[0]; x < box[1]; x++) v.push(column(r, x)); const m = v.reduce((a, b) => a + b) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) / (m - 0.07); };
  const cut = raiseDetail(img, { gain: 1, grain: 0.02 }), r = raiseDetail(img, { gain: 1, grain: 0.02, room: true }), full = a => a.reduce((n, v) => n + (v > 0.995), 0); assert.ok(full(cut.ch[0]) > 1000, `the fault: ${full(cut.ch[0])} pixels cut off`);
  assert.ok(full(r.ch[0]) < 0.01 * full(cut.ch[0]), `still cut off: ${full(r.ch[0])}`); assert.ok(top(r) > 0.9, `it uses the room there is: ${top(r)}`); assert.ok(seen(r) > 1.15 * seen(cut), `threads ${seen(r)}, cut off ${seen(cut)}`); assert.ok(seen(r) > 1.2 * seen(img), `stronger than before: ${seen(img)}`);
  const far = (H / 2) * W + W / 2 - 200; for (const c of [0, 1, 2]) assert.ok(Math.abs(r.ch[c][far] - cut.ch[c][far]) < 0.002, `far from the rim: ${cut.ch[c][far]} to ${r.ch[c][far]}`);
  const mean = (a, c) => { let s = 0, n = 0; for (let y = box[2]; y < box[3]; y++) for (let x = box[0]; x < box[1]; x++, n++) s += a.ch[c][y * W + x] - 0.07; return s / n; }, tint = (a, c) => mean(a, c) / mean(a, 0); for (const c of [1, 2]) { const [was, is] = [img, r].map(a => tint(a, c)); assert.ok(is > was + 0.04, `it glows: ${was} to ${is}`); assert.ok(1 - is > 0.5 * (1 - was), `at least half of its colour stays: ${was} to ${is}`); }
});
// The hot spot of the Bubble, 2026-12-28: at 0.93 it was too near white to get more detail, the gas around it was not; brought down together, the brightest place of the picture became a grey hole.
test('the brightest knot in bright gas stays the brightest', () => {
  const img = cloud(700, 0.1, 0.35), X = W / 2 + 60, Y = H / 2; for (let k = 0; k < N; k++) { const d = Math.hypot(k % W - X, ((k / W) | 0) - Y), shell = Math.exp(-((d / 45) ** 4)), knot = Math.exp(-((d / 9) ** 4)); [0.52, 0.24, 0.24].forEach((c, i) => { img.ch[i][k] = Math.min(0.997, img.ch[i][k] + shell * c + knot * (i ? 0.36 : 0.08)); }); }
  const mean = (r, c, a, b) => { let s = 0, n = 0; for (let k = 0; k < N; k++) { const d = Math.hypot(k % W - X, ((k / W) | 0) - Y); if (d >= a && d < b) { s += r.ch[c][k]; n++; } } return s / n; }, r = raiseDetail(img, { gain: 1, grain: 0.02, room: true });
  for (const c of [0, 1, 2]) { const [was, is] = [img, r].map(a => [mean(a, c, 0, 5), mean(a, c, 16, 26)]); assert.ok(was[0] > 0.93 && was[0] > was[1] + 0.05, `the case: ${was}`); assert.ok(is[0] > is[1], `${['red', 'green', 'blue'][c]}: knot ${is[0]}, around it ${is[1]}`); }
});
// The core of M42, 2026-12-28: light blue, the colours close together. Given back a part of what each had lost, the weaker ones caught up with blue in places, and grey blotches were left.
test('a pale core keeps its colour all over: no place in it turns grey', () => {
  const img = cloud(700, 0.1, 0.3), X = W / 2 + 60, Y = H / 2, inside = []; for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, d = Math.hypot(x - X, y - Y), core = Math.exp(-((d / 45) ** 4)); if (d < 30) inside.push(k); [0.35, 0.44, 0.56].forEach((c, i) => { img.ch[i][k] += core * c * (1 + (i < 2 ? 0.14 : 0.05) * Math.sin(x / 5) * Math.sin(y / 5)); }); }
  const pale = r => inside.map(k => (r.ch[2][k] - Math.min(r.ch[0][k], r.ch[1][k])) / r.ch[2][k]).sort((a, b) => a - b), r = raiseDetail(img, { gain: 1, grain: 0.02, room: true }), low = a => a[Math.floor(a.length * 0.02)], mid = a => a[a.length >> 1];
  assert.ok(low(pale(r)) > 0.65 * low(pale(img)), `the palest places: ${low(pale(img))} to ${low(pale(r))}`); assert.ok(mid(pale(r)) > 0.8 * mid(pale(img)), `the core: ${mid(pale(img))} to ${mid(pale(r))}`);
});
// The ridge of the Crescent again, the same day: what went over the top came down by how much too much it was, so the brightest gas came down furthest and ended level with the gas around it, a smooth plateau.
test('bright gas keeps its order: the crest of a broad ridge stays brighter than its slopes', () => {
  const img = cloud(700, 0.1, 0.3), X = W / 2 + 60, Y = H / 2; for (let k = 0; k < N; k++) { const d = Math.hypot(k % W - X, ((k / W) | 0) - Y), hill = Math.exp(-((d / 40) ** 2)); [0.61, 0.37, 0.35].forEach((c, i) => { img.ch[i][k] = Math.min(0.99, img.ch[i][k] + hill * c); }); }
  const ring = (r, a) => { let s = 0, n = 0; for (let k = 0; k < N; k++) { const d = Math.hypot(k % W - X, ((k / W) | 0) - Y); if (d >= a && d < a + 6) { s += r.ch[0][k]; n++; } } return s / n; }, r = raiseDetail(img, { gain: 1, grain: 0.02, room: true }), was = [0, 8, 16, 24].map(a => ring(img, a)), is = [0, 8, 16, 24].map(a => ring(r, a));
  assert.ok(was[0] > 0.93, `the case: ${was}`); for (let i = 1; i < 4; i++) assert.ok(is[i - 1] > is[i] + 0.25 * (was[i - 1] - was[i]), `ring ${i}: ${is[i - 1]} and ${is[i]}, before ${was[i - 1]} and ${was[i]}`);
});
test('fine threads in bright gas gain about as much as the same threads in gas half as bright', () => {
  const img = cloud(700, 0, 0.3), spots = [[W / 2 - 90, 0.28], [W / 2 + 90, 0.62]], Y = H / 2; for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0; for (const [X, h] of spots) { const g = Math.exp(-((Math.hypot(x - X, y - Y) / 45) ** 4)); if (g > 0.01) [1, 0.6, 0.55].forEach((c, i) => { img.ch[i][k] = Math.min(0.995, img.ch[i][k] + g * h * c * (1 + 0.1 * Math.sin(x / 1.6))); }); } }
  const threads = (r, X) => { const v = []; for (let x = X - 25; x < X + 25; x++) { let s = 0; for (let y = Y - 20; y < Y + 20; y++) s += r.ch[1][y * W + x]; v.push(s / 40); } const w = v.map((u, i) => u - v.slice(Math.max(0, i - 5), i + 6).reduce((a, b) => a + b) / v.slice(Math.max(0, i - 5), i + 6).length), m = v.reduce((a, b) => a + b) / v.length; return Math.sqrt(w.reduce((a, b) => a + b * b, 0) / w.length) / (m - 0.07); };
  const r = raiseDetail(img, { gain: 1, grain: 0.02, room: true }), [half, bright] = spots.map(([X]) => threads(r, X) / threads(img, X)); assert.ok(bright > 0.85 * half, `gain in bright gas ${bright}, in half as bright gas ${half}`); assert.ok(bright < 1.6 * half, `not overdone: ${bright} against ${half}`);
});
test('a nebula with room above it is not taken down', () => {
  const img = cloud(700, 0.1, 0.35), a = raiseDetail(img, { gain: 0.8, grain: 0.02 }), b = raiseDetail(img, { gain: 0.8, grain: 0.02, room: true }); assert.deepEqual(b.ch, a.ch); assert.ok(b.gain > 0.5);
});
