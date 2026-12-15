// GHS curve evaluated in JS (ghsValue/ghsSlope): the same piecewise curve buildGHSExpr writes as PixelMath, so the
// adaptive GHS planner can predict each pass's effect before touching pixels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGHSCoefficients, ghsValue, ghsSlope } from '../agents/ops/stretch.mjs';

const SP = 0.002, HP = 0.85, D = 4;
const families = [['pow', 7.5], ['exp', 0], ['log', -1]];

for (const [type, b] of families) {
  const c = computeGHSCoefficients(D, b, SP, 0, HP);

  test(`ghsValue fixes 0 and 1 (${type})`, () => {
    assert.equal(c.type, type);
    assert.ok(Math.abs(ghsValue(c, 0)) < 1e-9, `v(0)=${ghsValue(c, 0)}`);
    assert.ok(Math.abs(ghsValue(c, 1) - 1) < 1e-9, `v(1)=${ghsValue(c, 1)}`);
  });

  test(`ghsValue is continuous at SP and HP (${type})`, () => {
    for (const p of [SP, HP]) {
      const d = Math.abs(ghsValue(c, p - 1e-9) - ghsValue(c, p + 1e-9));
      assert.ok(d < 1e-6, `jump ${d} at ${p}`);
    }
  });

  // never decreases; strictly increases where it has not yet reached 1.0 in double precision (b = 0, D = 4 is
  // 1 - 1e-16 by x = 0.67)
  test(`ghsValue increases (${type})`, () => {
    let prev = -Infinity;
    for (let i = 0; i <= 200; i++) {
      const x = i / 200, v = ghsValue(c, x);
      if (x <= 0.3) assert.ok(v > prev, `not increasing at ${x}: ${v} <= ${prev}`);
      else assert.ok(v >= prev, `decreasing at ${x}: ${v} < ${prev}`);
      prev = v;
    }
  });

  test(`ghsSlope is largest near SP (${type})`, () => {
    const s = ghsSlope(c, SP);
    assert.ok(s > ghsSlope(c, 10 * SP), `slope(SP)=${s} vs slope(10 SP)=${ghsSlope(c, 10 * SP)}`);
    assert.ok(s > ghsSlope(c, 0.5), `slope(SP)=${s} vs slope(0.5)=${ghsSlope(c, 0.5)}`);
  });
}
