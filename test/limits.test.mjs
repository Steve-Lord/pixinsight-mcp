// Tournament mode: profile values are limits, not defaults the agent can exceed (pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMaskedGalaxyParams } from '../agents/ops/galaxy-finish.mjs';
import { resolveLimits, limitMaskedGalaxyParams, limitMultiScale, limitHdrmt, predictLevelsSky, levelsSkyRefusal } from '../agents/llm/limits.mjs';

const M33 = { gal_lo: 0.01, gal_hi: 0.1, gal_blur: 40, lhe: [[128, 0.2, 1.5], [256, 0.1, 1.4]] };

test('agentic_ghs3d override is limited to the profile', () => {
  const p = resolveMaskedGalaxyParams({ lhe: [[80, 0.36, 1.8], [180, 0.2, 1.5], [300, 0.1, 1.2]], hdrmt_layers: 8 }, M33);
  const { params, limited } = limitMaskedGalaxyParams(p, M33);
  assert.deepEqual(params.lhe, [[128, 0.2, 1.5], [256, 0.1, 1.4]]);
  assert.equal(params.hdrmt_layers, 8);                 // profile does not set it: unchanged (today's caps still apply later)
  assert.ok(limited.some(s => /lhe\[0\] radius 80->128/.test(s)));
  assert.ok(limited.some(s => /lhe\[0\] amount 0\.36->0\.2/.test(s)));
  assert.ok(limited.some(s => /lhe: 3 passes -> 2/.test(s)));
  assert.equal(p.lhe.length, 3);                        // input not mutated
});

test('masked galaxy numbers limited where the profile sets them; gentler input passes', () => {
  const prof = { hdrmt_layers: 6, colour_contrast_local: 1.5, colour_contrast_global: 1.2, lane_warmth: 0.3, lhe: [[128, 0.2, 1.5]] };
  const p = resolveMaskedGalaxyParams({ hdrmt_layers: 8, colour_contrast_local: 2.4, colour_contrast_global: 1.0, lane_warmth: 0.6, lhe: [[200, 0.1, 1.2]] }, prof);
  const { params, limited } = limitMaskedGalaxyParams(p, prof);
  assert.equal(params.hdrmt_layers, 6); assert.equal(params.colour_contrast_local, 1.5);
  assert.equal(params.colour_contrast_global, 1.0); assert.equal(params.lane_warmth, 0.3);
  assert.deepEqual(params.lhe, [[200, 0.1, 1.2]]);      // gentler than the profile: untouched
  assert.equal(limited.length, 3);
});

test('no profile value, no limit', () => {
  assert.deepEqual(limitMaskedGalaxyParams(resolveMaskedGalaxyParams({}, {}), {}).limited, []);
  assert.deepEqual(limitMaskedGalaxyParams(resolveMaskedGalaxyParams({ lhe: [[40, 0.5, 2.5]] }, {}), null).limited, []);
});

test('resolveLimits reads the profile masked_galaxy block and the optional limits block', () => {
  const l = resolveLimits({ processingProfile: { masked_galaxy: M33, limits: { lhe_amount: 0.25, min_sky: 0.08 } } });
  assert.deepEqual(l, { maskedGalaxy: M33, lhe_amount: 0.25, lhe_min_radius: null, hdrmt_layers: null, min_sky: 0.08 });
  assert.deepEqual(resolveLimits({}), { maskedGalaxy: null, lhe_amount: null, lhe_min_radius: null, hdrmt_layers: null, min_sky: null });
});

test('multi_scale and hdrmt limits', () => {
  const { input, limited } = limitMultiScale({ lhe_fine_radius: 24, lhe_fine_amount: 0.3, lhe_large_radius: 100, lhe_large_amount: 0.4, hdrmt_layers: 7 }, { lhe_amount: 0.25, lhe_min_radius: 96, hdrmt_layers: 5 });
  assert.equal(input.lhe_fine_amount, 0); assert.equal(input.lhe_large_amount, 0.25); assert.equal(input.hdrmt_layers, 5);
  assert.equal(input.lhe_mid_amount, 0);                // default mid radius 48 < 96: off
  assert.ok(limited.length >= 4);
  const untouched = limitMultiScale({ lhe_fine_amount: 0.1 }, { lhe_amount: null, lhe_min_radius: null, hdrmt_layers: null });
  assert.deepEqual(untouched, { input: { lhe_fine_amount: 0.1 }, limited: [] });
  assert.deepEqual(limitHdrmt({ layers: 7 }, { hdrmt_layers: 5 }), { input: { layers: 5 }, limited: ['layers 7->5'] });
  assert.deepEqual(limitHdrmt({ layers: 4 }, { hdrmt_layers: 5 }), { input: { layers: 4 }, limited: [] });
});

test('levels sky prediction and refusal', () => {
  assert.ok(Math.abs(predictLevelsSky(0.2, 0.1, 0.5, 1) - 0.1111) < 1e-3);
  assert.ok(predictLevelsSky(0.2, 0, 0.4, 1) > 0.2);   // midtones < 0.5 brightens
  assert.equal(predictLevelsSky(0.05, 0.1, 0.5, 1), 0);
  assert.match(levelsSkyRefusal(0.2, { shadows: 0.12 }, { min_sky: 0.12 }), /REFUSED/);
  assert.equal(levelsSkyRefusal(0.2, { shadows: 0.02 }, { min_sky: 0.12 }), null);
  assert.equal(levelsSkyRefusal(0.2, { shadows: 0.12 }, { min_sky: null }), null);
});

// --- handler wiring (tournament only) --------------------------------------------------------------------------
process.env.PIXINSIGHT_MCP_NATIVE = '0';
const mock = (out = { median: 0.2, mad: 0.01, min: 0, max: 1, bgLevel: 0.2 }) => {
  const codes = [];
  return { codes, log: () => {}, pjsr: async (c) => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: JSON.stringify(out) } }; } };
};
const tBrief = (limits) => ({ decisionMode: 'tournament', target: { classification: 'galaxy_spiral' }, processingProfile: { limits } });

test('run_hdrmt: tournament limits the layers, gates mode does not', async () => {
  const { TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
  let ctx = mock();
  const r = await TOOL_CATALOG.run_hdrmt.handler(ctx, null, tBrief({ hdrmt_layers: 5 }), { view_id: 'V', layers: 7 });
  assert.match(ctx.codes[0], /numberOfLayers = 5;/);
  assert.match(r.text, /LIMITED \(profile\): layers 7->5/);
  ctx = mock();
  await TOOL_CATALOG.run_hdrmt.handler(ctx, null, { ...tBrief({ hdrmt_layers: 5 }), decisionMode: undefined }, { view_id: 'V', layers: 7 });
  assert.match(ctx.codes[0], /numberOfLayers = 7;/);
});

test('adjust_levels: tournament refuses a black point that sinks the sky below min_sky', async () => {
  const { TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
  let ctx = mock();
  let r = await TOOL_CATALOG.adjust_levels.handler(ctx, null, tBrief({ min_sky: 0.12 }), { view_id: 'V', shadows: 0.12 });
  assert.match(r.text, /REFUSED/);
  assert.ok(!ctx.codes.some(c => /HistogramTransformation/.test(c)));
  ctx = mock();
  r = await TOOL_CATALOG.adjust_levels.handler(ctx, null, tBrief({ min_sky: 0.12 }), { view_id: 'V', shadows: 0.02 });
  assert.doesNotMatch(r.text, /REFUSED/);
  assert.ok(ctx.codes.some(c => /HistogramTransformation/.test(c)));
  ctx = mock();
  r = await TOOL_CATALOG.adjust_levels.handler(ctx, null, { ...tBrief({ min_sky: 0.12 }), decisionMode: undefined }, { view_id: 'V', shadows: 0.12 });
  assert.doesNotMatch(r.text, /REFUSED/);
});

test('maskedGalaxyFinish limits to the profile only when asked, and the report says so', async () => {
  const { maskedGalaxyFinish, maskedGalaxyReportText } = await import('../agents/ops/galaxy-finish.mjs');
  const fail = { pjsr: async () => ({ status: 'error', error: { message: 'x' } }) };
  const res = await maskedGalaxyFinish(fail, 'V', { lhe: [[80, 0.36, 1.8]] }, M33, { capped: true, limits: true });
  assert.deepEqual(res.params.lhe, [[128, 0.2, 1.5]]); assert.ok(res.limited.length);
  const res2 = await maskedGalaxyFinish(fail, 'V', { lhe: [[80, 0.36, 1.8]] }, M33, { capped: true });
  assert.deepEqual(res2.params.lhe, [[80, 0.36, 1.8]]); assert.deepEqual(res2.limited, []);
  const report = { view: 'V', localContrastBefore: 1, localContrastAfter: 1.2, sky: 0.1, skyRGB: [0.1, 0.1, 0.1], nucleus: [1, 2], coreRadius: 10, coreWhiteFraction: 0, MGF_gal: 0.3, MGF_disc: 0.1, MGF_core: 0.02 };
  assert.match(maskedGalaxyReportText({ report, params: res.params, capped: [], limited: res.limited }), /LIMITED \(profile\): lhe\[0\] radius 80->128/);
});
