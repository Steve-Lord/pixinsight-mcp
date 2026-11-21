import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMaskedGalaxyParams, resolveGhs2Params, maskedGalaxyFinishPjsr, maskedGalaxyReportText,
  MASKED_GALAXY_DEFAULTS, GHS2_DEFAULTS, MGF_MASKS,
} from '../agents/ops/galaxy-finish.mjs';
import { maskedGalaxyEnabled, maskedGalaxySection } from '../agents/llm/prompts/giga-orchestrator.mjs';
import { STATE_TOOLS } from '../agents/llm/state-machine.mjs';
import { buildToolSet } from '../agents/llm/tools.mjs';
import { isModifyingTool } from '../agents/llm/repair-policies.mjs';

test('defaults are the M31-validated recipe', () => {
  const p = resolveMaskedGalaxyParams();
  assert.equal(p.scnr, 0.4);
  assert.equal(p.core_lo, 0.62);
  assert.equal(p.hdrmt_layers, 8);
  assert.deepEqual(p.lhe, [[80, 0.30, 1.8], [180, 0.12, 1.5]]);
  assert.deepEqual(p.saturation_curve, MASKED_GALAXY_DEFAULTS.saturation_curve);
});

test('tool input overrides the profile block, which overrides the defaults', () => {
  const p = resolveMaskedGalaxyParams({ scnr: 0.2 }, { scnr: 0.5, hdrmt_layers: 6 });
  assert.equal(p.scnr, 0.2);
  assert.equal(p.hdrmt_layers, 6);
});

test('out-of-range and malformed values are clamped or ignored', () => {
  const p = resolveMaskedGalaxyParams({
    scnr: 3, hdrmt_layers: 7.6, core_lo: 0.9, core_hi: 0.5, chroma_blur: 'x',
    lhe: [[500, 2, 9], [40, 0.2], 'bad'], saturation_curve: [[0, 0], [2, 1]],
  });
  assert.equal(p.scnr, 1);
  assert.equal(p.hdrmt_layers, 8);
  assert.ok(p.core_hi > p.core_lo, 'hi kept above lo');
  assert.equal(p.chroma_blur, MASKED_GALAXY_DEFAULTS.chroma_blur);
  assert.deepEqual(p.lhe, [[256, 0.6, 3]]);
  assert.deepEqual(p.saturation_curve, MASKED_GALAXY_DEFAULTS.saturation_curve);
});

test('ghs2 params: defaults, overrides, clamping', () => {
  assert.deepEqual(resolveGhs2Params({}), { ...GHS2_DEFAULTS });
  const o = resolveGhs2Params({ ghs2: { D1: 5, HP2: 1.4, sp2_offset: 'x' } });
  assert.equal(o.D1, 5);
  assert.equal(o.HP2, 0.99);
  assert.equal(o.sp2_offset, GHS2_DEFAULTS.sp2_offset);
});

test('finish PJSR is valid JavaScript for defaults and with optional steps off', () => {
  for (const inp of [{}, { scnr: 0, chroma_blur: 0, hdrmt_layers: 0, core_window: 0, lhe: [] }]) {
    const s = maskedGalaxyFinishPjsr('M31_Seestar', resolveMaskedGalaxyParams(inp));
    assert.doesNotThrow(() => new Function(s));
    assert.ok(s.includes(MGF_MASKS.core));
  }
  const on = maskedGalaxyFinishPjsr('V', resolveMaskedGalaxyParams());
  for (const k of ['new SCNR', 'HDRMultiscaleTransform', 'LocalHistogramEqualization', 'CurvesTransformation', 'MGF_cb']) assert.ok(on.includes(k), k);
  const off = maskedGalaxyFinishPjsr('V', resolveMaskedGalaxyParams({ scnr: 0, chroma_blur: 0, hdrmt_layers: 0 }));
  for (const k of ['new SCNR', 'HDRMultiscaleTransform', 'MGF_cb']) assert.ok(!off.includes(k), k);
});

test('report text flags an empty core mask and a white core', () => {
  const report = { view: 'V', localContrastBefore: 0.01, localContrastAfter: 0.025, sky: 0.2, skyRGB: [0.2, 0.2, 0.2], nucleus: [10, 20], coreRadius: 100, coreWhiteFraction: 0.08, [MGF_MASKS.gal]: 0.3, [MGF_MASKS.disc]: 0.2, [MGF_MASKS.core]: 0.001 };
  const t = maskedGalaxyReportText({ report, params: resolveMaskedGalaxyParams() });
  assert.match(t, /x2\.50/);
  assert.match(t, /core mask nearly empty/);
  assert.match(t, /white/);
  assert.match(maskedGalaxyReportText({ error: 'boom' }), /FAILED: boom/);
});

test('prompt section only for ghs2 / masked_galaxy.enabled profiles', () => {
  const b = pp => ({ target: { classification: 'galaxy_spiral' }, processingProfile: pp });
  assert.equal(maskedGalaxyEnabled(b({ stretch: { target_median: 0.08 } })), false);
  assert.equal(maskedGalaxySection(b({})), '');
  assert.equal(maskedGalaxyEnabled(b({ stretch: { method: 'ghs2' } })), true);
  assert.equal(maskedGalaxyEnabled(b({ stretch: { method: 'ghs2' }, masked_galaxy: { enabled: false } })), false);
  assert.equal(maskedGalaxyEnabled(b({ masked_galaxy: { enabled: true } })), true);
  assert.match(maskedGalaxySection(b({ stretch: { method: 'ghs2' } })), /masked_galaxy_finish/);
});

test('the giga agent gets the tool in generate_candidates and compose, and it counts as modifying', () => {
  const { handlers } = buildToolSet('giga_orchestrator');
  assert.ok(handlers.has('masked_galaxy_finish'));
  assert.ok(STATE_TOOLS.generate_candidates.has('masked_galaxy_finish'));
  assert.ok(STATE_TOOLS.compose.has('masked_galaxy_finish'));
  assert.ok(isModifyingTool('masked_galaxy_finish'));
});
