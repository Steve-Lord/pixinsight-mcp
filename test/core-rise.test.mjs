// A core far brighter than its disc comes out of the stretch pressed flat, and rises to its centre again (agents/ops/core-rise.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CORE, coreCurve, coreHeight } from '../agents/ops/core-rise.mjs';

const W = 600, H = 480;
/** A galaxy with a wide core that hardly rises towards its centre, and a small companion that is brighter (M32 beside M31). */
function galaxy({ core = 0.79, companion = 0.86, colour = [1.12, 0.98, 0.83] } = {}) {
  const ch = [0, 1, 2].map(() => new Float32Array(W * H)); for (let k = 0; k < W * H; k++) {
    const x = k % W, y = (k / W) | 0, r = Math.hypot((x - 250) / 1.6, y - 220), v = Math.max(0.06, 0.45 * Math.exp(-((r / 90) ** 2)) + (core - 0.45) * Math.exp(-((r / 30) ** 2)), companion * Math.exp(-((Math.hypot(x - 520, y - 400) / 7) ** 2)));
    for (const c of [0, 1, 2]) ch[c][k] = v > 0.061 ? Math.min(1, v * colour[c]) : v; } return { W, H, ch };
}
const line = pts => x => { const i = Math.max(1, pts.findIndex(p => p[0] >= x)), [a, b] = [pts[i - 1], pts[i]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); };

test('the core is found by its size: a brighter small companion is not taken for it', () => {
  const h = coreHeight(galaxy()); assert.ok(Math.hypot(h.x - 250, h.y - 220) < 6, `${h.x}, ${h.y}`); assert.ok(h.centre > 0.78 && h.centre < 0.84, `lightness ${h.centre}`); assert.ok(h.sky < 0.06);
  const grey = coreHeight(galaxy({ colour: [1, 1, 1], core: 0.5, companion: 0.3 })); assert.ok(Math.abs(grey.centre - 0.534) < 0.02, `a grey of 0.5 has the lightness 0.534: ${grey.centre}`);
});

test('the centre goes up to its level, what lies below the core stays, and nothing turns round', () => {
  const h = { sky: 0.04, centre: 0.83 }, c = coreCurve(h), at = line(c); assert.equal(CORE, 0.92); assert.ok(Math.abs(at(0.83) - CORE) < 1e-3); for (const x of [0, 0.1, 0.35, 0.6, 0.7]) assert.ok(Math.abs(at(x) - x) < 1e-3, `${x}: ${at(x)}`);
  for (let i = 1; i < c.length; i++) assert.ok(c[i][0] > c[i - 1][0] && c[i][1] > c[i - 1][1], JSON.stringify(c)); assert.deepEqual([c[0], c.at(-1)], [[0, 0], [1, 1]]); assert.ok(at(0.8) - at(0.77) > 0.045, 'the core gets more contrast'); assert.ok(at(0.86) > CORE && at(0.86) < 0.95, 'a brighter companion stays below white');
});

test('a core that is bright enough stays, and so does a picture that was not measured', () => {
  for (const h of [{ sky: 0.04, centre: 0.92 }, { sky: 0.04, centre: 0.905 }, { sky: 0.04, centre: 0.97 }, null, undefined, { sky: 0.04, centre: NaN }]) assert.equal(coreCurve(h), null, JSON.stringify(h));
  const low = coreCurve({ sky: 0.04, centre: 0.3 }); assert.ok(low === null || line(low)(0.3) <= 0.3 * 1.25, 'a galaxy without a bright core gets no lamp');
});
