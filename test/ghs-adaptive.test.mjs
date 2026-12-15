// Adaptive GHS planner (pure): scene-aimed passes, noise brake, fixed-recipe prediction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGHSCoefficients, ghsValue } from '../agents/ops/stretch.mjs';
import { GHS3_RECIPE_DEFAULTS } from '../agents/llm/recipe-stage.mjs';
import {
  GHS_ADAPTIVE_DEFAULTS, resolveAdaptiveCfg, planVariant, predictFixed, samePlan, softenPlan, noiseLimitFrom,
} from '../agents/llm/ghs-adaptive.mjs';

const M33 = Object.freeze({ sky: 0.0021, sigma: 0.0002, faint: 0.0040, body: 0.0090, bright: 0.060, signalFrac: 0.3 });
const NEB = Object.freeze({ sky: 0.03, sigma: 0.004, faint: 0.045, body: 0.06, bright: 0.2, signalFrac: 0.85 });
const cfg = resolveAdaptiveCfg({});
const coef = (p) => computeGHSCoefficients(p.D, p.b, p.SP, 0, p.HP);
const opts = (extra = {}) => ({ targetSky: 0.10, headroom: 0.12, noiseLimit: null, cfg, ...extra });

test('resolveAdaptiveCfg: defaults, profile overrides, non-finite values fall back', () => {
  assert.equal(cfg.faintGoal, 0.25);
  assert.deepEqual(cfg.bSeq, [7.5, 4, 2.5, 2.5]);
  const c = resolveAdaptiveCfg({ ghs_adaptive: { faintGoal: 0.3, maxPasses: 'x', bodyGoal: NaN } });
  assert.equal(c.faintGoal, 0.3);
  assert.equal(c.maxPasses, GHS_ADAPTIVE_DEFAULTS.maxPasses);
  assert.equal(c.bodyGoal, GHS_ADAPTIVE_DEFAULTS.bodyGoal);
});

test('pass 1 is aimed at the sky and the final sky lands near the target', () => {
  for (const scene of [M33, NEB]) for (const kind of ['faint', 'body']) {
    const p = planVariant(scene, kind, opts());
    assert.equal(p.passes[0].SP, scene.sky);
    assert.ok(p.predicted.sky >= 0.08 - 1e-9 && p.predicted.sky <= 0.12 + 1e-9, `${kind}: final sky ${p.predicted.sky}`);
  }
});

test('faint reaches its goal without the brake', () => {
  const p = planVariant(M33, 'faint', opts());
  assert.ok(p.predicted.band >= 0.98 * 0.25, `band ${p.predicted.band}`);
  assert.equal(p.stop, 'goal');
  assert.ok(p.passes.length >= 2);
  assert.ok(p.predicted.sky <= 0.12 + 1e-9, `sky ${p.predicted.sky}`);
});

test('body aims higher than faint', () => {
  const f = planVariant(M33, 'faint', opts()), b = planVariant(M33, 'body', opts());
  assert.ok(b.passes[1].SP > f.passes[1].SP, `body SP2 ${b.passes[1].SP} vs faint ${f.passes[1].SP}`);
});

test('the noise brake holds the plan back', () => {
  const free = planVariant(M33, 'faint', opts());
  const limit = 0.8 * free.predicted.noise;
  const p = planVariant(M33, 'faint', opts({ noiseLimit: limit }));
  assert.ok(p.predicted.noise <= limit + 1e-12, `noise ${p.predicted.noise} > ${limit}`);
  assert.ok(p.predicted.band < free.predicted.band, `braked band ${p.predicted.band} vs free ${free.predicted.band}`);
});

test('every plan is valid on a frame-filling nebula', () => {
  for (const kind of ['faint', 'body']) {
    const p = planVariant(NEB, kind, opts());
    assert.ok(p.passes.length >= 1);
    for (const q of p.passes) {
      assert.ok(q.SP < q.HP, `${kind}: SP ${q.SP} >= HP ${q.HP}`);
      assert.ok(q.D >= 0.2 && q.D <= 5, `${kind}: D ${q.D}`);
    }
    assert.ok(p.predicted.sky <= 0.12 + 1e-9, `${kind}: sky ${p.predicted.sky}`);
    assert.ok(p.predicted.bright <= 0.88 + 1e-9, `${kind}: bright ${p.predicted.bright}`);
  }
});

test('low signal: faint aims at S + 3 sigma, body refuses', () => {
  const s = { ...M33, signalFrac: 0.005, faint: null, body: null };
  const p = planVariant(s, 'faint', opts());
  const expected = ghsValue(coef(p.passes[0]), 0.0021 + 3 * 0.0002);
  assert.ok(Math.abs(p.passes[1].SP - expected) < 1e-9, `SP2 ${p.passes[1].SP} vs ${expected}`);
  assert.throws(() => planVariant(s, 'body', opts()), /no signal bands/);
});

test("predictFixed matches today's SP rule", () => {
  const p = predictFixed(M33, GHS3_RECIPE_DEFAULTS);
  assert.equal(p.kind, 'fixed');
  assert.equal(p.passes.length, 3);
  assert.equal(p.passes[0].SP, M33.sky);
  const t1 = ghsValue(coef(p.passes[0]), M33.sky);
  assert.ok(Math.abs(p.passes[1].SP - (t1 + 0.04)) < 1e-9);
  assert.ok(p.predicted.noise > M33.sigma);
});

test('samePlan and softenPlan', () => {
  const p = planVariant(M33, 'faint', opts());
  assert.ok(samePlan(p, p, 0.15));
  const moved = { ...p, passes: p.passes.map((q, i) => (i === 0 ? { ...q, D: q.D * 1.2 } : q)) };
  assert.ok(!samePlan(p, moved, 0.15));
  const s = softenPlan(p, 0.7);
  const last = p.passes.length - 1;
  assert.ok(Math.abs(s.passes[last].D - Math.max(0.2, 0.7 * p.passes[last].D)) < 1e-12);
  assert.ok(s.predicted.noise < p.predicted.noise, `softened noise ${s.predicted.noise} vs ${p.predicted.noise}`);
});

test('noiseLimitFrom', () => {
  assert.ok(Math.abs(noiseLimitFrom(0.02, 0.01, 0.015) - 0.0075) < 1e-12);
  assert.equal(noiseLimitFrom(0, 0.01, 0.015), null);
  assert.equal(noiseLimitFrom(0.02, NaN, 0.015), null);
  assert.equal(noiseLimitFrom(null, 0.01, 0.015), null);
});

test("a plan only says it stopped at the goal when the band got there", () => {
  for (const scene of [M33, NEB]) for (const kind of ['faint', 'body']) for (const noiseLimit of [null, 0.01]) {
    const p = planVariant(scene, kind, opts({ noiseLimit }));
    const goal = kind === 'faint' ? 0.25 : 0.45;
    if (p.stop === 'goal') assert.ok(p.predicted.band >= 0.9 * goal, `${kind}: stop goal at band ${p.predicted.band}`);
  }
});
