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
test('a bright rim keeps its threads: what the detail lifts over the top takes the whole picture down with it, above the sky and in proportion', () => {
  const img = cloud(700, 0.1, 0.35), X = W / 2 + 60, box = [X - 20, X + 20, H / 2 - 30, H / 2 + 30]; for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, rim = Math.exp(-((Math.hypot(x - X, y - H / 2) / 60) ** 4)); if (rim < 0.01) continue; [0.5, 0.3, 0.28].forEach((c, i) => { img.ch[i][k] += rim * c * (1 + 0.16 * Math.sin(x / 4)); }); }
  const top = r => r.ch.reduce((m, a) => a.reduce((n, v) => Math.max(n, v), m), 0), column = (r, x) => { let s = 0; for (let y = box[2]; y < box[3]; y++) s += r.ch[0][y * W + x]; return s / 60; }, seen = r => { const v = []; for (let x = box[0]; x < box[1]; x++) v.push(column(r, x)); const m = v.reduce((a, b) => a + b) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) / (m - 0.07); };
  const cut = raiseDetail(img, { gain: 1, grain: 0.02 }), r = raiseDetail(img, { gain: 1, grain: 0.02, room: true }), full = a => a.reduce((n, v) => n + (v > 0.995), 0); assert.ok(full(cut.ch[0]) > 1000, `the fault: ${full(cut.ch[0])} pixels cut off`);
  assert.equal(full(r.ch[0]), 0); assert.ok(top(r) > 0.9, `it uses the room there is: ${top(r)}`); assert.ok(seen(r) > 1.15 * seen(cut), `threads ${seen(r)}, cut off ${seen(cut)}`); assert.ok(seen(r) > 1.2 * seen(img), `stronger than before: ${seen(img)}`);
  const at = (a, k) => a[k] - 0.07, far = (H / 2) * W + W / 2 - 200, by = at(r.ch[0], far) / at(cut.ch[0], far); assert.ok(by < 0.95); for (const c of [1, 2]) assert.ok(Math.abs(at(r.ch[c], far) / at(cut.ch[c], far) / by - 1) < 0.02, 'all alike'); let sky = 0; for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) sky += r.ch[0][y * W + x] / 6400; assert.ok(Math.abs(sky - 0.07) < 0.002, `the sky stays: ${sky}`);
});
test('a nebula with room above it is not taken down', () => {
  const img = cloud(700, 0.1, 0.35), a = raiseDetail(img, { gain: 0.8, grain: 0.02 }), b = raiseDetail(img, { gain: 0.8, grain: 0.02, room: true }); assert.deepEqual(b.ch, a.ch); assert.ok(b.gain > 0.5);
});
