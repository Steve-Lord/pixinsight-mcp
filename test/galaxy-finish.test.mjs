import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMaskedGalaxyParams, resolveGhs2Params, maskedGalaxyFinishPjsr, maskedGalaxyReportText,
  MASKED_GALAXY_DEFAULTS, GHS2_DEFAULTS, MGF_MASKS,
  ghsPassExpr, colourStagePjsr, capMaskedGalaxyParams, maskedNxtGuard, maskedCurvesRefusal, maskedStarBlendInput, MASKED_STAR_MIN_STRENGTH, MASKED_MODE_WITHHELD, MASKED_NXT_MAX,
} from '../agents/ops/galaxy-finish.mjs';
import { computeGHSCoefficients, buildGHSExpr } from '../agents/ops/stretch.mjs';
import { maskedGalaxyEnabled, maskedGalaxySection } from '../agents/llm/prompts/giga-orchestrator.mjs';
import { STATE_TOOLS } from '../agents/llm/state-machine.mjs';
import { buildToolSet, maskedModeExcludes, summarizeWindows } from '../agents/llm/tools.mjs';
import { isModifyingTool } from '../agents/llm/repair-policies.mjs';

test('defaults are the M31-validated recipe', () => {
  const p = resolveMaskedGalaxyParams();
  assert.equal(p.scnr, 0);
  assert.equal(p.core_lo, 0.62);
  assert.equal(p.hdrmt_layers, 8);
  assert.deepEqual(p.lhe, [[80, 0.30, 1.8], [180, 0.12, 1.5]]);
  assert.deepEqual(p.saturation_curve, MASKED_GALAXY_DEFAULTS.saturation_curve);
});

test('tool input overrides the profile block, which overrides the defaults', () => {
  const p = resolveMaskedGalaxyParams({ scnr: 0.2 }, { scnr: 0.5, hdrmt_layers: 6 });
  assert.equal(p.scnr, 0.2);
  assert.equal(resolveMaskedGalaxyParams({}, { scnr: 0.5 }).scnr, 0.5);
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
  assert.equal(GHS2_DEFAULTS.colour, 'luminance');
  assert.equal(resolveGhs2Params({ ghs2: { colour: 'channels' } }).colour, 'channels');
  assert.equal(resolveGhs2Params({ ghs2: { colour: 'rgb' } }).colour, 'luminance');
  const o = resolveGhs2Params({ ghs2: { D1: 5, HP2: 1.4, sp2_offset: 'x' } });
  assert.equal(o.D1, 5);
  assert.equal(o.HP2, 0.99);
  assert.equal(o.sp2_offset, GHS2_DEFAULTS.sp2_offset);
});

test('luminance GHS pass keeps the channel ratios: one curve on Lx, RGB scaled by Ly/Lx', () => {
  const c = computeGHSCoefficients(4, 8, 0.0024, 0, 0.88);
  const lum = ghsPassExpr(c, 'luminance');
  assert.equal(lum.symbols, 'Lx,Ly');
  assert.match(lum.expression, /^Lx=0\.2126\*\$T\[0\]/);
  assert.ok(!/\$T(?!\[)/.test(lum.expression.split('Ly=')[1].split(';')[0]), 'the curve runs on Lx, not $T');
  assert.match(lum.expression, /\$T\*Ly\/max\(Lx/);
  assert.equal(ghsPassExpr(c, 'channels').expression, buildGHSExpr(c));
});

test('finish PJSR is valid JavaScript for defaults and with optional steps off', () => {
  for (const inp of [{}, { scnr: 0, chroma_blur: 0, hdrmt_layers: 0, core_window: 0, lhe: [] }]) {
    const s = maskedGalaxyFinishPjsr('M31_Seestar', resolveMaskedGalaxyParams(inp));
    assert.doesNotThrow(() => new Function(s));
    assert.ok(s.includes(MGF_MASKS.core));
  }
  const on = maskedGalaxyFinishPjsr('V', resolveMaskedGalaxyParams({ scnr: 0.4 }));
  for (const k of ['new SCNR', 'HDRMultiscaleTransform', 'LocalHistogramEqualization', 'CurvesTransformation', 'MGF_cb']) assert.ok(on.includes(k), k);
  const off = maskedGalaxyFinishPjsr('V', resolveMaskedGalaxyParams({ scnr: 0, chroma_blur: 0, hdrmt_layers: 0, halo_scnr: 0 }));
  for (const k of ['new SCNR', 'HDRMultiscaleTransform', 'MGF_cb']) assert.ok(!off.includes(k), k);
});

test('colour stage: on by default, off when every factor is neutral, valid PJSR both ways', () => {
  const on = maskedGalaxyFinishPjsr('V', resolveMaskedGalaxyParams());
  for (const k of ['MGF_cs', 'MGF_cw', 'MGF_halo', 'MS=satMask()', 'MGF_core; ', '1.25']) assert.ok(on.includes(k), k);
  const off = maskedGalaxyFinishPjsr('V', resolveMaskedGalaxyParams({ colour_contrast_local: 1, colour_contrast_global: 1, satellite_saturation: 1, core_saturation: 1, lane_warmth: 0, halo_scnr: 0 }));
  for (const k of ['MGF_cs', 'MGF_halo', 'MS=satMask()']) assert.ok(!off.includes(k), k);
  assert.doesNotThrow(() => new Function(on));
  assert.doesNotThrow(() => new Function(off));
  assert.equal(colourStagePjsr(resolveMaskedGalaxyParams({ colour_contrast_local: 1, colour_contrast_global: 1, satellite_saturation: 1, core_saturation: 1, lane_warmth: 0, halo_scnr: 0 })), '');
});

test('colour factors are clamped', () => {
  const p = resolveMaskedGalaxyParams({ colour_contrast_local: 9, lane_warmth: 3, satellite_saturation: -1, colour_scale: 1 });
  assert.deepEqual([p.colour_contrast_local, p.lane_warmth, p.satellite_saturation, p.colour_scale], [4, 1, 0, 4]);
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

const maskedBrief = () => ({ target: { classification: 'galaxy_spiral' }, processingProfile: { stretch: { method: 'ghs2' } } });

test('caps: run dfeb4a46 settings are pulled back to the validated limits and reported', () => {
  const p = resolveMaskedGalaxyParams({ lhe: [[80, 0.55, 2.2], [180, 0.22, 1.7]], colour_contrast_global: 2 });
  const { params, capped } = capMaskedGalaxyParams(p);
  assert.deepEqual(params.lhe, [[80, 0.42, 2.0], [180, 0.22, 1.7]]);
  assert.equal(params.colour_contrast_global, 1.8);
  assert.equal(capped.length, 3);
  assert.deepEqual(p.lhe[0], [80, 0.55, 2.2], 'input params not mutated');
  assert.deepEqual(capMaskedGalaxyParams(resolveMaskedGalaxyParams()).capped, [], 'defaults are inside the caps');
});

test('masked mode withholds the extra tools from the giga agent only', () => {
  const masked = buildToolSet('giga_orchestrator', [], { brief: maskedBrief() }).handlers;
  for (const t of MASKED_MODE_WITHHELD) assert.ok(!masked.has(t), t);
  assert.ok(masked.has('masked_galaxy_finish') && masked.has('run_nxt'));
  const plain = buildToolSet('giga_orchestrator', [], { brief: { target: { classification: 'galaxy_spiral' }, processingProfile: {} } }).handlers;
  assert.ok(plain.has('multi_scale_enhance') && plain.has('lift_dust'));
  assert.equal(maskedModeExcludes('core_specialist', maskedBrief()).size, 0);
});

test('masked NXT guard: one pass per view, denoise capped', () => {
  const b = maskedBrief();
  assert.match(maskedNxtGuard(b, { view_id: 'A', denoise: MASKED_NXT_MAX + 0.1 }), /REFUSED.*denoise/);
  assert.equal(maskedNxtGuard(b, { view_id: 'A', denoise: 0.3 }), null);
  assert.match(maskedNxtGuard(b, { view_id: 'A', denoise: 0.2 }), /already had one NXT pass/);
  assert.equal(maskedNxtGuard(b, { view_id: 'B', denoise: 0.3 }), null);
});

test('the wrapped run_nxt refuses a second pass without touching PixInsight', async () => {
  const b = maskedBrief();
  const h = buildToolSet('giga_orchestrator', [], { brief: b }).handlers.get('run_nxt');
  b._maskedNxt = { V: 0.3 };
  const r = await h(null, null, b, { view_id: 'V', denoise: 0.3 }, 'giga_orchestrator');
  assert.match(r.text, /REFUSED/);
});

test('masked curves guard: no raising S, no curve through a mask, star layers exempt', () => {
  const up = { view_id: 'M33_d', channel: 'S', points: [[0, 0], [0.3, 0.5], [1, 1]] };
  const down = { view_id: 'M33_d', channel: 'S', points: [[0, 0], [0.4, 0.3], [1, 0.6]] };
  const lift = { view_id: 'M33_d', channel: 'RGB', points: [[0, 0], [0.25, 0.36], [1, 1]] };
  assert.match(maskedCurvesRefusal(up, false), /raising saturation/);
  assert.equal(maskedCurvesRefusal(down, false), null);
  assert.equal(maskedCurvesRefusal(lift, false), null);
  assert.match(maskedCurvesRefusal(lift, true), /mask applied/);
  assert.equal(maskedCurvesRefusal({ ...up, view_id: 'M33_stars' }, true), null);
  assert.match(maskedCurvesRefusal({ view_id: 'M33_stars', channel: 'RGB', points: [[0, 0], [0.65, 0.65], [1, 0.81]] }), /caps the brightest stars/);
  assert.equal(maskedCurvesRefusal({ view_id: 'M33_stars', channel: 'RGB', points: [[0, 0], [0.7, 0.7], [1, 0.95]] }), null);
});

test('the wrapped run_curves refuses a raising S curve without running PixInsight', async () => {
  const h = buildToolSet('giga_orchestrator', [], { brief: maskedBrief() }).handlers.get('run_curves');
  const ctx = { pjsr: async () => ({ status: 'ok', outputs: { consoleOutput: 'none' } }) };
  const r = await h(ctx, null, maskedBrief(), { view_id: 'V', channel: 'S', points: [[0, 0], [0.5, 0.7], [1, 1]] }, 'giga_orchestrator');
  assert.match(r.text, /REFUSED/);
});

test('masked_galaxy_finish masks do not count toward the window limit', () => {
  const imgs = ['M33', 'M33_stars', 'MGF_gal', 'MGF_disc', 'MGF_core', 'MGF_sat'].map(id => ({ id, width: 10, height: 10, channels: 1 }));
  assert.equal(summarizeWindows(imgs).count, 2);
});

test('masked star blend: strength floor with a note, higher values untouched', () => {
  const lo = maskedStarBlendInput({ target_id: 'T', stars_id: 'S', strength: 0.45 });
  assert.equal(lo.input.strength, MASKED_STAR_MIN_STRENGTH);
  assert.match(lo.note, /raised/);
  const hi = maskedStarBlendInput({ strength: 0.95 });
  assert.equal(hi.input.strength, 0.95);
  assert.equal(hi.note, '');
  assert.equal(maskedStarBlendInput({}).note, '', 'default strength (profile-driven) left alone');
});

test('ghsApplyPjsr: native GHS with the PixelMath formula as fallback', async () => {
  const vm = await import('node:vm');
  const { ghsApplyPjsr, computeGHSCoefficients: cg, buildGHSExpr: be } = await import('../agents/ops/stretch.mjs');
  const expr = be(cg(5, -1, 0.005, 0, 1));
  const code = ghsApplyPjsr('__v', { D: 5, b: -1, SP: 0.005, LP: 0, HP: 1 }, expr);
  new vm.Script(code);
  assert.match(code, /typeof GeneralizedHyperbolicStretch !== 'undefined'/);
  assert.match(code, /G\.stretchFactor = 5; G\.localIntensity = -1; G\.symmetryPoint = 0\.005;/);
  assert.match(code, /SC_RGB/);
  assert.ok(code.includes(`P.expression = '${expr}'`));
  assert.throws(() => ghsApplyPjsr('__v', { D: NaN, b: 0, SP: 0.1 }, 'x'), /not finite/);
});
