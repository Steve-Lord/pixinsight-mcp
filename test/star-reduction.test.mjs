// Star reduction before the blend (2026-11-25, IC1396 dense field).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveStarReduction, starReductionExprs } from '../agents/llm/tools.mjs';

test('reduction: agent > profile > off, clamped to 1..2.5', () => {
  const b = g => ({ processingProfile: { stars: g == null ? {} : { reduction_gamma: g } } });
  assert.deepEqual(resolveStarReduction(b(null), {}), { gamma: 1, source: 'default' });
  assert.deepEqual(resolveStarReduction(b(1.5), {}), { gamma: 1.5, source: 'profile' });
  assert.deepEqual(resolveStarReduction(b(1.5), { reduction: 1.2 }), { gamma: 1.2, source: 'agent' });
  assert.equal(resolveStarReduction(b(9), {}).gamma, 2.5);
  assert.equal(resolveStarReduction(b(0.5), {}).gamma, 1);
});

test('the luminance gamma dims wings and faint stars far more than cores, and keeps colour ratios', () => {
  const f = (L, g) => Math.exp(g * Math.log(L));
  assert.ok(f(0.3, 1.5) / 0.3 < 0.6 && f(0.9, 1.5) / 0.9 > 0.9);
  const ex = starReductionExprs(1.5);
  assert.equal(ex.length, 3);
  ex.forEach((e, c) => assert.ok(e.endsWith(`$T[${c}]*k`)));
  assert.ok(!/pow\(|\^/.test(ex[0]), 'PixelMath has no pow()');
});

test('the blend uses a temporary reduced copy, never the star layer in place', () => {
  const src = fs.readFileSync(new URL('../agents/llm/tools.mjs', import.meta.url), 'utf-8');
  assert.match(src, /blendStars = `\$\{starsId\}__red`/);
  assert.match(src, /SL = \(\$\{blendStars\}\[0\]/);
  assert.match(src, /if \(blendStars !== starsId\) await ctx\.pjsr/);
});
