import test from 'node:test';
import assert from 'node:assert/strict';
import { coreGuardCandidateNames, coreGuardSettings } from '../agents/llm/deterministic-prep.mjs';

const brief = (classification, core_burn) => ({ target: { classification }, processingProfile: core_burn === undefined ? {} : { core_burn } });

test('galaxy RGB keeps the nucleus colour candidates', () => {
  const n = coreGuardCandidateNames({ isL: false, colourCore: true });
  assert.equal(n[0], 'seti');
  assert.ok(n.some(x => x.includes('colour')));
  assert.ok(n.includes('mas drc0.85'));
});

test('nebula candidates: HDR + MAS only, no galaxy-nucleus colour blends', () => {
  const n = coreGuardCandidateNames({ isL: false, colourCore: false });
  assert.deepEqual(n, ['seti', 'seti+hdr', 'seti+hdr strong', 'mas drc0.6', 'mas drc0.85']);
});

test('galaxies use the profile core_burn unchanged', () => {
  const s = coreGuardSettings(brief('galaxy_spiral', { rel_contrast_hard: 0.1, white_hard: 0.15 }));
  assert.deepEqual(s, { coreCfg: { rel_contrast_hard: 0.1, white_hard: 0.15 }, colourCore: true });
});

test('nebulae without core_burn get the finish-gate default 0.22', () => {
  const s = coreGuardSettings(brief('emission_nebula', null));
  assert.equal(s.coreCfg.rel_contrast_hard, 0.22);
  assert.equal(s.colourCore, false);
});

test('a class core_burn threshold wins over the default', () => {
  const s = coreGuardSettings(brief('reflection_nebula', { rel_contrast_hard: 0.35, white_hard: 0.1 }));
  assert.equal(s.coreCfg.rel_contrast_hard, 0.35);
  assert.equal(s.coreCfg.white_hard, 0.1);
});
