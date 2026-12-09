import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGateTable, gatePolicy, isAdvisoryLookGate, LOOK_GATES } from '../agents/llm/gate-contract.mjs';
import fs from 'fs';

const profiles = JSON.parse(fs.readFileSync(new URL('../agents/processing-profiles.json', import.meta.url)));
const brief = (extra = {}) => ({ target: { classification: 'galaxy_spiral' }, processingProfile: profiles.galaxy_spiral,
  brightness: { lo: 0.07, hi: 0.09, source: 'ref', blocking: true }, dataDescription: {}, ...extra });

test('strict is the default policy', () => {
  assert.equal(gatePolicy(brief()), 'strict');
  assert.equal(gatePolicy(brief({ gatePolicy: 'nonsense' })), 'strict');
  assert.equal(isAdvisoryLookGate(brief(), 'sky_level'), false);
});

test('defects policy turns look gates into advice and leaves defect gates blocking', () => {
  const b = brief({ gatePolicy: 'defects' });
  const rows = Object.fromEntries(buildGateTable(b).map(r => [r.gate, r]));
  for (const g of ['sky_level', 'tonal_presence', 'core_contrast', 'bright_blocks', 'subject_brightness']) {
    assert.notEqual(rows[g].status, 'BLOCKING', g);
  }
  for (const g of ['burn_clip', 'noise_bg', 'saturation', 'exposure']) assert.equal(rows[g].status, 'BLOCKING', g);
  assert.ok(isAdvisoryLookGate(b, 'nucleus_colour'));
  assert.ok(!isAdvisoryLookGate(b, 'burn_clip'));
});

test('strict table is unchanged by the policy code', () => {
  const rows = Object.fromEntries(buildGateTable(brief()).map(r => [r.gate, r]));
  assert.equal(rows.sky_level.status, 'BLOCKING');
  assert.equal(rows.tonal_presence.status, 'BLOCKING');
});

test('no defect gate is listed as a look gate', () => {
  for (const g of ['burn_clip', 'noise', 'gradient', 'stars_fwhm', 'star_retention', 'saturation', 'envelope_clip', 'edge_softness', 'l_usage', 'aesthetic', 'exposure', 'background_floor']) {
    assert.ok(!LOOK_GATES.has(g), g);
  }
});

test('defects policy makes the critic block, with config overrides', async () => {
  const { criticPolicy } = await import('../agents/llm/gate-contract.mjs');
  assert.equal(criticPolicy(brief()), null);
  assert.deepEqual(criticPolicy(brief({ gatePolicy: 'defects' })), { minScore: 7.5, maxRejections: 2 });
  assert.deepEqual(criticPolicy(brief({ gatePolicy: 'defects', critic: { minScore: 8, maxRejections: 1 } })), { minScore: 8, maxRejections: 1 });
  const rows = buildGateTable(brief({ gatePolicy: 'defects' }));
  const aes = rows.filter(r => r.gate === 'aesthetic');
  assert.equal(aes.length, 1); assert.equal(aes[0].status, 'BLOCKING');
  assert.ok(rows.some(r => r.gate === 'reference'));
});
