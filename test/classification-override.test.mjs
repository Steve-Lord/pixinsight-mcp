import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBrief } from '../agents/classifier.mjs';
import { computeCacheKey } from '../agents/llm/deterministic-prep.mjs';

const cfg = (targetName, extra = {}) => ({ files: { RGB: '/nonexistent/rgb.xisf', targetName }, ...extra });

test('Veil names classify as a supernova remnant, not a mixed field', () => {
  // 2026-12-03: "Veil_West" fell through to mixed_field and the agent ran SCNR on the OIII teal
  for (const name of ['Veil_West', 'Veil_East', 'Eastern Veil', 'Cygnus_Loop', 'NGC6995', 'Pickering_Triangle', 'NGC6979'])
    assert.equal(generateBrief(cfg(name)).target.classification, 'supernova_remnant', name);
});

test('config.classification overrides the name-based class', () => {
  assert.equal(generateBrief(cfg('SomeField', { classification: 'supernova_remnant' })).target.classification, 'supernova_remnant');
  assert.equal(generateBrief(cfg('M31', { classification: 'mixed_field' })).target.classification, 'mixed_field');
});

test('an unknown config.classification is refused with the valid names', () => {
  assert.throws(() => generateBrief(cfg('X', { classification: 'snr' })), /unknown classification "snr".*supernova_remnant/s);
});

test('the prep cache key changes with the classification', () => {
  const a = cfg('X', { classification: 'emission_nebula' }), b = cfg('X', { classification: 'reflection_nebula' });
  assert.notEqual(computeCacheKey(a, generateBrief(a)), computeCacheKey(b, generateBrief(b)));
});
