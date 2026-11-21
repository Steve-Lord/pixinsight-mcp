import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveStarStretch } from '../agents/llm/tools.mjs';

const brief = (classification, stars) => ({ target: { classification }, processingProfile: stars ? { stars } : {} });

test('nebulae are capped at midtone 0.25 / 4 iterations (M42: 0.20x5 grew the iota Ori halo 228 px vs 96 px)', () => {
  const r = resolveStarStretch(brief('emission_nebula'), { midtone: 0.20, iterations: 5 });
  assert.equal(r.midtone, 0.25);
  assert.equal(r.iterations, 4);
  assert.deepEqual(r.caps.map(c => c.param), ['midtone', 'iterations']);
});

test('defaults with no input are the cap values', () => {
  const r = resolveStarStretch(brief('supernova_remnant'), {});
  assert.deepEqual([r.midtone, r.iterations, r.caps.length], [0.25, 4, 0]);
});

test('gentler requests pass through unchanged', () => {
  const r = resolveStarStretch(brief('emission_nebula'), { midtone: 0.30, iterations: 3 });
  assert.deepEqual([r.midtone, r.iterations, r.caps.length], [0.30, 3, 0]);
});

test('galaxy profiles keep their own tuned values (0.22 / 5)', () => {
  const r = resolveStarStretch(brief('galaxy_spiral', { stretch_midtone: 0.22, stretch_iterations: 5 }), { midtone: 0.20, iterations: 6 });
  assert.deepEqual([r.midtone, r.iterations], [0.22, 5]);
});

test('a class profile can set its own limits', () => {
  const r = resolveStarStretch(brief('reflection_nebula', { stretch_midtone: 0.28, stretch_iterations: 3 }), { midtone: 0.25, iterations: 4 });
  assert.deepEqual([r.midtone, r.iterations], [0.28, 3]);
});
