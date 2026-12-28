// The colour of a galaxy's core that filled the camera, mended in the linear starless picture (agents/ops/core-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mendCore, mendFullCore, coreReport } from '../agents/ops/core-colour.mjs';

const W = 400, H = 300, N = W * H, SKY = [0.0108, 0.0107, 0.0107], [X, Y] = [230, 140], STARS = [1, 0.93, 0.79];
/**
 * A galaxy as the camera saw it, then balanced: every channel stops at 1 before the balance (red x 0.82, green x 0.7, blue x 0.71, as in the Canon M31 of 2026-12-27) with light `up` times what fills it.
 * `inner` = another colour of its own inside 14 px; `cloud` = a pink gas cloud brighter than the core; `scale` = the master's own scale.
 */
function galaxy({ up = 0.5, inner = null, cloud = false, scale = 1 } = {}) {
  let s = 5; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ch = [0, 1, 2].map(() => new Float32Array(N)), balance = [0.82, 0.7, 0.71];
  for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, r = Math.hypot(x - X, y - Y), far = Math.hypot(x - 90, y - 80), v = up * (0.8 * Math.exp(-r / 14) + 0.2 * Math.exp(-r / 60)), c = inner && r < 14 ? inner : STARS; for (const i of [0, 1, 2]) ch[i][k] = scale * (SKY[i] + balance[i] * Math.min(1, v * c[i] / balance[i] + (cloud && far < 7 ? 1.2 * up * [1, 0.35, 0.5][i] : 0)) + 0.0006 * (rnd() - 0.5)); }
  return { W, H, ch };
}
const at = (ch, x, y, r, scale = 1) => { const s = [0, 0, 0]; let n = 0; for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { for (const c of [0, 1, 2]) s[c] += ch[c][j * W + i] - scale * SKY[c]; n++; } return s.map(v => v / n); }, ratio = c => [c[1] / c[0], c[2] / c[0]], near = (a, b, by, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${what}: ${a} instead of ${b}`));

test('a core that filled the camera takes the colour of the ring around it; its light stays', () => {
  for (const scale of [1, 0.06]) {
    const img = galaxy({ up: 1.6, scale }), was = at(img.ch, X, Y, 2, scale), r = mendCore(img), is = at(r.ch, X, Y, 2, scale); assert.ok(ratio(was)[0] < 0.87, String(ratio(was))); near(ratio(is), STARS.slice(1), 0.02, 'colour'); near([is[0] / scale], [was[0] / scale], 0.005, 'light'); assert.ok(r.radius > 6 && r.radius < 40, String(r.radius)); near([r.x, r.y], [X, Y], 12, 'place');
    near(ratio(at(r.ch, X + 70, Y, 3, scale)), ratio(at(img.ch, X + 70, Y, 3, scale)), 1e-9, 'the galaxy around it'); for (let d = 0; d < 50; d += 3) { const g = ratio(at(r.ch, X + d, Y, 1, scale))[0]; assert.ok(Math.abs(g - 0.93) < 0.03, `no seam at ${d}: ${g}`); }
  }
});

// M31 blended from the Seestar's and the Canon's picture, 2026-12-27: its nucleus was green out to 10 px, turquoise in the finished picture.
test('a green core takes the colour around it too: no star light is green', () => {
  const img = galaxy({ inner: [0.88, 1, 0.88] }), was = at(img.ch, X, Y, 2), r = mendCore(img), is = at(r.ch, X, Y, 2); assert.ok(ratio(was)[0] > 1.05, String(ratio(was))); near(ratio(is), STARS.slice(1), 0.03, 'colour'); near([is[0]], [was[0]], 0.005, 'light'); assert.ok(r.radius >= 12 && r.radius < 30, String(r.radius));
});

// M33 of the Seestar with its stars still in it: one hot star near the middle, 2 px wide, counted as a core and 46 px around it changed colour.
test('one odd spot in the middle is no core: the wrong colour must fill it', () => {
  const img = galaxy(); for (let y = Y - 2; y <= Y + 2; y++) for (let x = X - 2; x <= X + 2; x++) if (Math.hypot(x - X, y - Y) < 2.2) for (const c of [0, 1, 2]) img.ch[c][y * W + x] += [0.05, 0.5, 0.05][c]; assert.equal(mendCore(img).ch, img.ch);
});

test('a core with the light of stars stays as it is: like its disc, bluer or redder', () => {
  for (const inner of [null, [1, 1, 1.02], [1, 0.8, 0.55], [0.9, 0.95, 1]]) { const img = galaxy({ inner }), r = mendCore(img); assert.equal(r.ch, img.ch, String(inner)); assert.equal(r.radius, null); }
});

test('a pink cloud in an arm is no core; a picture without an object, or all of one odd colour, changes nothing', () => {
  const img = galaxy({ cloud: true, up: 0.3 }); assert.equal(mendCore(img).ch, img.ch); const flat = { W, H, ch: [0, 1, 2].map(() => new Float32Array(N).fill(0.01)) }; assert.equal(mendCore(flat).ch, flat.ch);
  const pink = { W, H, ch: galaxy().ch.map((a, i) => a.map(v => SKY[i] + (v - SKY[i]) * [1, 0.7, 1.2][i])) }; assert.equal(mendCore(pink).ch, pink.ch, 'no ring with the colour of stars to take it from');
});

test('on an open view: written only where something was mended, and told', async () => {
  const run = async img => { const wrote = [], io = { read: async () => img, write: async (_c, id, out) => { wrote.push([id, out.ch.length]); } }, r = await mendFullCore({}, 'V', io); return { r, wrote, told: coreReport('V', r) }; };
  const a = await run(galaxy({ up: 1.6 })), b = await run(galaxy()); assert.deepEqual(a.wrote, [['V', 3]]); assert.equal(a.r.applied, true); assert.match(a.told, /Core .*no star light .*within \d+ px/); assert.deepEqual(b.wrote, []); assert.match(b.told, /nothing to mend/); assert.equal((await run({ W, H, ch: [galaxy().ch[0]] })).r.applied, false, 'one channel has no colour');
});
