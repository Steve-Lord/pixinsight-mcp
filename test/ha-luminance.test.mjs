// ha_inject_luminance with a limit: red that is nearly full gets less, and nothing is cut off flat (IC1805, 2026-12-24).
import test from 'node:test';
import assert from 'node:assert/strict';
import { haLuminanceExpr } from '../agents/llm/tools/luminance-ha.mjs';

/** What PixInsight would make of the expression: `$T` alone is the channel itself. */
const run = (expr, rgb, ha) => rgb.map((v, c) => { const f = new Function('min', 'max', 'iif', 'HA', 'T', 'V', `return ${expr.replace(/\$T\[(\d)\]/g, 'T[$1]').replace(/\$T/g, 'V')};`); return f(Math.min, Math.max, (a, b, d) => (a ? b : d), ha, rgb, v); });
const red = (r) => [r, r * 0.38, r * 0.34];

test('without a limit it is the blend it always was', () => {
  const [r, g, b] = red(0.5), y = 0.2126 * r + 0.7152 * g + 0.0722 * b, f = 1 + 0.25 * (0.6 - y) / y; run(haLuminanceExpr('HA', 0.25), [r, g, b], 0.6).forEach((v, i) => assert.ok(Math.abs(v - [r, g, b][i] * f) < 1e-9));
  assert.ok(run(haLuminanceExpr('HA', 0.25), red(0.88), 0.95)[0] > 1, 'and red could run past full');
});

test('with a limit: always rising, never past it, the colour stays, little changes where there is room', () => {
  const e = haLuminanceExpr('HA', 0.25, 0.92); let last = 0;
  for (let r = 0.02; r <= 1; r += 0.01) { const out = run(e, red(r), Math.min(1, r * 1.05)); assert.ok(out[0] > last, `${r}: ${out[0]} after ${last}`); assert.ok(out[0] <= Math.max(r, 0.92) + 1e-9, `${r}: ${out[0]}`); assert.ok(Math.abs(out[1] / out[0] - 0.38) < 1e-6); last = out[0]; }
  const free = run(haLuminanceExpr('HA', 0.25), red(0.2), 0.21)[0] - 0.2, held = run(e, red(0.2), 0.21)[0] - 0.2; assert.ok(held > 0.85 * free && held <= free, `${held} of ${free}`);
  assert.deepEqual(run(e, red(0.4), 0.05).map(v => +v.toFixed(9)), red(0.4).map(v => +v.toFixed(9)), 'where Ha is fainter nothing changes'); assert.ok(run(e, [0, 0, 0], 0.3).every(Number.isFinite));
});
