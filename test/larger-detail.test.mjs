// Larger detail of reflection nebulae (agents/ops/larger-detail.mjs; for the other nebulae see calm-noise.test.mjs): the light of stars on dust has one colour, and keeps it.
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
