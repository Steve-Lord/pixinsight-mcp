import test from 'node:test';
import assert from 'node:assert/strict';
import { STAR_MIN_TOP, STAR_MIN_STRENGTH, STAR_ROLLOFF, starRolloffExpr, starGuardsEnabled, starCurveRefusal, starBlendInput } from '../agents/ops/star-guards.mjs';
import { buildGigaOrchestratorPrompt } from '../agents/llm/prompts/giga-orchestrator.mjs';
import { generateBrief } from '../agents/classifier.mjs';
import { buildToolSet } from '../agents/llm/tools.mjs';

const emission = { core_threshold_low: 0.55, core_threshold_high: 0.75, min_strength_fraction: 0.1, screen_blend_strength: 0.95 };

test('rolloff tops out above the curve floor and below the integrity limit', () => {
  const top = STAR_ROLLOFF.knee + (1 - STAR_ROLLOFF.knee) * STAR_ROLLOFF.slope;
  assert.ok(top >= STAR_MIN_TOP && top < 0.98, `top ${top}`);
  assert.match(starRolloffExpr(), /^iif\(\$T > 0\.8, 0\.8 \+ \(\$T - 0\.8\) \* 0\.7, \$T\)$/);
});

test('star curve guard: refuses the old 0.81 / 0.70 caps, allows top 0.95 and toe curves', () => {
  assert.match(starCurveRefusal({ view_id: 'M17_stars', channel: 'RGB', points: [[0, 0], [0.65, 0.65], [1, 0.81]] }), /REFUSED/);
  assert.match(starCurveRefusal({ view_id: 'x_stars_red', channel: 'RGB', points: [[0, 0], [0.3, 0.22], [0.65, 0.5], [1, 0.7]] }), /REFUSED/);
  assert.equal(starCurveRefusal({ view_id: 'M17_stars', channel: 'RGB', points: [[0, 0], [0.7, 0.7], [1, 0.95]] }), null);
  assert.equal(starCurveRefusal({ view_id: 'M17_stars', channel: 'RGB', points: [[0, 0], [0.2, 0.1], [0.6, 0.55], [1, 0.95]] }), null);
  assert.equal(starCurveRefusal({ view_id: 'M17_stars', channel: 'S', points: [[0, 0], [1, 0.5]] }), null, 'saturation curves pass');
  assert.equal(starCurveRefusal({ view_id: 'M17', channel: 'RGB', points: [[0, 0], [1, 0.8]] }), null, 'non-star views pass');
});

test('star blend floor: M17 agent strength is raised, thresholds left alone', () => {
  const r = starBlendInput({ strength: 0.7, core_threshold_low: 0.5, core_threshold_high: 0.7, min_strength_fraction: 0.05 }, emission);
  assert.deepEqual([r.input.strength, r.input.core_threshold_low, r.input.core_threshold_high, r.input.min_strength_fraction], [STAR_MIN_STRENGTH, 0.5, 0.7, 0.05]);
  assert.match(r.note, /star guard/);
  const ok = starBlendInput({ strength: 0.95, core_threshold_low: 0.6 }, emission);
  assert.equal(ok.note, '');
  assert.equal(starBlendInput({}, emission).note, '', 'defaults left alone');
  assert.equal(starBlendInput({ strength: 0.6 }, { screen_blend_strength: 0.7 }).input.strength, 0.7, 'floor never exceeds a lower profile cap');
});

test('star guards: broadband only', () => {
  assert.equal(starGuardsEnabled({ dataDescription: {}, processingProfile: { stars: emission } }), true);
  assert.equal(starGuardsEnabled({ dataDescription: { narrowband: true } }), false);
  assert.equal(starGuardsEnabled({ dataDescription: { starless: true } }), false);
  assert.equal(starGuardsEnabled(null), false);
});

const m17 = { version: 2, files: { RGB: '/m/rgb.xisf', outputDir: '/tmp/o', targetName: 'M17' } };

test('giga prompt (M17) teaches the top-0.94 rolloff, not the 0.81 one', () => {
  const brief = generateBrief(m17);
  assert.equal(starGuardsEnabled(brief), true);
  const p = buildGigaOrchestratorPrompt(brief, m17);
  assert.ok(p.includes(starRolloffExpr()));
  assert.ok(!p.includes('* 0.46'), 'old knee formula gone');
  assert.ok(!p.includes("Soft rolloff** (always)"));
});

test('giga toolset (M17) refuses a capping star curve', async () => {
  const brief = generateBrief(m17);
  const H = buildToolSet('giga_orchestrator', [], { brief }).handlers;
  const r = await H.get('run_curves')(null, null, brief, { view_id: 'M17_stars', channel: 'RGB', points: [[0, 0], [0.65, 0.65], [1, 0.81]] }, 'giga_orchestrator');
  assert.match(r.text, /REFUSED \(star guard\)/);
});

test('subdued star profiles (SNR) get the lower 0.6 floor', () => {
  const snr = { screen_blend_strength: 0.8, prominence: 'subdued' };
  assert.equal(starBlendInput({ strength: 0.6 }, snr).input.strength, 0.6);
  assert.equal(starBlendInput({ strength: 0.45 }, snr).input.strength, 0.6);
  assert.match(starBlendInput({ strength: 0.45 }, snr).note, /reduced/);
  assert.equal(starBlendInput({ strength: 0.6 }, { screen_blend_strength: 0.95, prominence: 'balanced' }).input.strength, 0.8);
});
