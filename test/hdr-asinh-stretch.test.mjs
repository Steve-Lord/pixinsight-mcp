// HDR-merged masters: arcsinh core-guard candidate (2026-11-24, M42_2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { asinhK, asinhExpr } from '../agents/ops/stretch.mjs';
import { coreGuardCandidateNames } from '../agents/llm/deterministic-prep.mjs';

test('asinhK puts the sky median at the target and keeps the core below white', () => {
  const m = 2.97e-4, k = asinhK(m, 0.1);   // M42_2 merged master, rescaled sky
  const y = x => Math.asinh(k * x) / Math.asinh(k);
  assert.ok(Math.abs(y(m) - 0.1) < 1e-9);
  assert.ok(y(0.05) < 0.7 && y(0.3) < 0.9, 'core decades stay separated');
  assert.throws(() => asinhK(0.2, 0.1), /need/);
});

test('asinh expression uses the shared luminance factor for every channel', () => {
  const e0 = asinhExpr(0, 0.001, 3000), e2 = asinhExpr(2, 0.001, 3000);
  assert.match(e0, /x0\*s\/max\(1,mx\)$/);
  assert.match(e2, /x2\*s\/max\(1,mx\)$/);
  assert.equal(e0.replace(/x0\*s\/max\(1,mx\)$/, ''), e2.replace(/x2\*s\/max\(1,mx\)$/, ''));
  assert.ok(!/\^|pow\(/.test(e0), 'PixelMath has no pow()');
});

test('asinh candidates only for HDR-merged RGB, tried first', () => {
  const h = coreGuardCandidateNames({ colourCore: false, hdrInput: true });
  assert.deepEqual(h.slice(0, 2), ['hdr asinh', 'hdr asinh x0.7']);
  assert.ok(h.indexOf('hdr asinh x0.7+hdrmt5x2') < h.indexOf('seti'));
  assert.ok(!coreGuardCandidateNames({ colourCore: false }).some(n => n.includes('asinh')));
  assert.ok(!coreGuardCandidateNames({ isL: true, colourCore: false, hdrInput: true }).some(n => n.includes('asinh')));
});
