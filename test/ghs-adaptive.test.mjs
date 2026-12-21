// Adaptive GHS planner (pure): scene-aimed passes, noise brake, fixed-recipe prediction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGHSCoefficients, ghsValue } from '../agents/ops/stretch.mjs';
import { GHS3_RECIPE_DEFAULTS } from '../agents/llm/recipe-stage.mjs';
import { ghsApplyPasses } from '../agents/ops/galaxy-finish.mjs';
import {
  GHS_ADAPTIVE_DEFAULTS, resolveAdaptiveCfg, planVariant, predictFixed, samePlan, softenPlan, noiseLimitFrom,
  createAdaptiveGhs, VariantSkipped, stretchLWithVariant, blackPointScene,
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
    assert.equal(p.passes[0].SP, blackPointScene(scene, cfg).scene.sky);   // the sky after the black point
    assert.ok(p.predicted.sky >= 0.08 - 1e-9 && p.predicted.sky <= 0.12 + 1e-9, `${kind}: final sky ${p.predicted.sky}`);
  }
});

test('faint reaches its goal without the brake', () => {
  const p = planVariant(M33, 'faint', opts());
  assert.ok(p.predicted.band >= 0.98 * 0.25, `band ${p.predicted.band}`);
  assert.equal(p.stop, 'goal');
  assert.ok(p.passes.length >= 1);
  assert.ok(p.predicted.sky <= 0.12 + 1e-9, `sky ${p.predicted.sky}`);
});

test('body aims higher than faint', () => {
  const f = planVariant(NEB, 'faint', opts()), b = planVariant(NEB, 'body', opts());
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
  const bs = blackPointScene(s, cfg).scene;
  const expected = ghsValue(coef(p.passes[0]), bs.sky + 3 * bs.sigma);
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
  assert.ok(!samePlan(p, softenPlan(p, 0.5), 0.15));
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

// ---- per-run session (fake PixInsight ops) ----
function session(scene = M33, extra = {}) {
  const calls = [];
  const ops = {
    async measure(_ctx, id) { calls.push(['measure', id]); return { ...scene }; },
    async apply(_ctx, id, passes, colour, o) { calls.push(['apply', id, passes, colour, o]); return { skies: passes.map(() => 0.1) }; },
    async applyFixed(_ctx, id, params) { calls.push(['fixed', id, params]); return { sp1: scene.sky, sky1: 0.1, sp2: 0.14, sky2: 0.12 }; },
  };
  const ga = createAdaptiveGhs({ ctx: {}, targetSky: 0.10, headroom: 0.12, cfg, fixedParams: GHS3_RECIPE_DEFAULTS, log: () => {}, ops, ...extra });
  return { ga, calls };
}

test("fixed runs today's recipe untouched", async () => {
  const { ga, calls } = session();
  await ga.measure('M33');
  const info = await ga.stretcher('ghs-fixed')('v1', { attempt: 0 });
  const f = calls.find(c => c[0] === 'fixed');
  assert.deepEqual(f[2], GHS3_RECIPE_DEFAULTS);
  assert.equal(info.variant, 'ghs-fixed');
  assert.equal(info.sp1, M33.sky);
});

test("the fixed variant's noise sets the brake", async () => {
  const { ga } = session();
  await ga.measure('M33');
  await ga.stretcher('ghs-fixed')('v1');
  ga.recordNoise('ghs-fixed', 0.03);
  const info = await ga.stretcher('ghs-faint')('v2', { attempt: 0 });
  const want = noiseLimitFrom(0.03, predictFixed(M33, GHS3_RECIPE_DEFAULTS).predicted.noise, 0.015);
  assert.ok(Math.abs(info.noiseLimit - want) < 1e-15, `${info.noiseLimit} vs ${want}`);
  assert.ok(info.plan.predicted.noise <= want + 1e-12);
});

test('no fixed noise: plans without the brake', async () => {
  for (const rec of [false, true]) {
    const { ga, calls } = session();
    await ga.measure('M33');
    if (rec) ga.recordNoise('ghs-fixed', null);
    const info = await ga.stretcher('ghs-faint')('v2');
    assert.equal(info.noiseLimit, null);
    assert.ok(calls.some(c => c[0] === 'apply' && c[3] === 'luminance'));
  }
});

test('a duplicate variant is skipped without touching pixels', async () => {
  // equal bands and equal goals give the same plan twice
  const { ga, calls } = session({ ...M33, faint: 0.005, body: 0.005 }, { cfg: { ...cfg, bodyGoal: cfg.faintGoal } });
  await ga.measure('M33');
  await ga.stretcher('ghs-faint')('v2');
  const before = calls.filter(c => c[0] === 'apply').length;
  await assert.rejects(ga.stretcher('ghs-body')('v3'), (e) => e instanceof VariantSkipped && /same as ghs-faint/.test(e.message));
  assert.equal(calls.filter(c => c[0] === 'apply').length, before);
});

test('low signal: the body variant is skipped, not failed', async () => {
  const { ga } = session({ ...M33, signalFrac: 0.005, faint: null, body: null });
  await ga.measure('M33');
  await assert.rejects(ga.stretcher('ghs-body')('v3'), (e) => e instanceof VariantSkipped && /no signal bands/.test(e.message));
});

test('attempt 1 softens the last pass', async () => {
  const { ga, calls } = session();
  await ga.measure('M33');
  const first = await ga.stretcher('ghs-faint')('v2', { attempt: 0 });
  await ga.stretcher('ghs-faint')('v2b', { attempt: 1 });
  const applied = calls.filter(c => c[0] === 'apply').map(c => c[2]);
  assert.deepEqual(applied[1], softenPlan(first.plan, 0.7).passes);
});

test('retryable: adaptive variants only', () => {
  const { ga } = session();
  assert.equal(ga.retryable('ghs-fixed'), false);
  assert.equal(ga.retryable('ghs-faint'), true);
  assert.equal(ga.retryable('ghs-body'), true);
  assert.equal(ga.retryable('seti'), false);
});

test('planFor plans another scene (the L channel) with its own target', async () => {
  const { ga } = session();
  await ga.measure('M33');
  const p = ga.planFor('ghs-body', NEB, { targetSky: 0.15 });
  assert.equal(p.kind, 'body');
  assert.ok(p.predicted.sky >= 0.12 - 1e-9 && p.predicted.sky <= 0.18 + 1e-9, `sky ${p.predicted.sky}`);
  assert.equal(ga.planFor('ghs-fixed', NEB).kind, 'fixed');
});

// ---- review fixes ----
test('review I1: the kept plan lands close to the target sky, not at the ceiling', () => {
  for (const scene of [M33, NEB, { sky: 0.0047, sigma: 0.00005, faint: 0.0060, body: 0.0085, bright: 0.03, signalFrac: 0.6 }]) {
    for (const kind of ['faint', 'body']) {
      const p = planVariant(scene, kind, opts());
      assert.ok(Math.abs(p.predicted.sky - 0.10) <= 0.012, `${kind}: final sky ${p.predicted.sky}`);
    }
  }
});

test('review I2: faint and body that end at the same place are duplicates', async () => {
  for (const [f, b] of [[0.0025, 0.0026], [0.011, 0.0112]]) {
    const { ga } = session({ ...M33, faint: f, body: b });
    await ga.measure('M33');
    await ga.stretcher('ghs-faint')('v2');
    await assert.rejects(ga.stretcher('ghs-body')('v3'), (e) => e instanceof VariantSkipped && /same as ghs-faint/.test(e.message), `bands ${f}/${b}`);
  }
  // clearly separate bands are both made (on M33 a single D 5 pass takes both bands past their goals: one plan)
  const { ga } = session(NEB);
  await ga.measure('M33');
  await ga.stretcher('ghs-faint')('v2');
  await ga.stretcher('ghs-body')('v3');
});

test('review I3: a failing adaptive L stretch falls back to the fixed recipe', async () => {
  const { ga } = session();
  await ga.measure('M33');
  const logs = [], calls = [];
  const ops = {
    measure: async () => { throw new Error('implausible sky'); },
    apply: async () => { calls.push('apply'); return { skies: [0.1] }; },
    fallback: async () => { calls.push('fallback'); return { sp1: 0.001 }; },
  };
  const r = await stretchLWithVariant({ ga, variant: 'ghs-body', viewId: 'FILTER_L', targetSky: 0.2, cfg, ops, log: (m) => logs.push(m) });
  assert.equal(r.fallback, true);
  assert.deepEqual(calls, ['fallback']);
  assert.ok(logs.some(m => /implausible sky/.test(m)));
  // the happy path applies the variant's plan in channels mode
  const calls2 = [];
  const ok = await stretchLWithVariant({ ga, variant: 'ghs-faint', viewId: 'FILTER_L', targetSky: 0.2, cfg, log: () => {},
    ops: { measure: async () => ({ ...M33 }), apply: async (_c, id, passes, colour) => { calls2.push([id, colour, passes.length]); return { skies: passes.map(() => 0.2) }; }, fallback: async () => { throw new Error('no'); } } });
  assert.equal(ok.fallback, false);
  assert.equal(calls2[0][0], 'FILTER_L'); assert.equal(calls2[0][1], 'channels');
});

// ---- black point (2026-12-15, after the live IC1805 30D prep: sky 0.0157 linear, nebula only 2 % above it) ----
const IC = Object.freeze({ sky: 0.0157, sigma: 0.000206, faint: 0.0160, body: 0.0162, bright: 0.0197, signalFrac: 0.729 });

test('blackPointScene moves the black point to sky - 3 sigma and rescales the levels', () => {
  const { scene, blackPoint } = blackPointScene(IC, cfg);
  const bp = 0.0157 - 3 * 0.000206;
  assert.ok(Math.abs(blackPoint - bp) < 1e-12);
  const t = (x) => (x - bp) / (1 - bp);
  assert.ok(Math.abs(scene.sky - t(0.0157)) < 1e-12);
  assert.ok(Math.abs(scene.faint - t(0.0160)) < 1e-12);
  assert.ok(Math.abs(scene.bright - t(0.0197)) < 1e-12);
  assert.ok(Math.abs(scene.sigma - 0.000206 / (1 - bp)) < 1e-12);
  assert.equal(blackPointScene(IC, { ...cfg, bpSigma: 0 }).blackPoint, 0);
});

test('with the black point the faint band of a low-contrast nebula clears the sky', () => {
  const p = planVariant(IC, 'faint', opts());
  assert.ok(p.blackPoint > 0.015, `black point ${p.blackPoint}`);
  assert.ok(p.predicted.band - p.predicted.sky >= 0.05, `band ${p.predicted.band} vs sky ${p.predicted.sky}`);
  assert.ok(Math.abs(p.predicted.sky - 0.10) <= 0.012, `sky ${p.predicted.sky}`);
});

test('faint and body are compared after the black point: IC1805 keeps both variants', async () => {
  const { ga, calls } = session(IC);
  await ga.measure('IC1805');
  await ga.stretcher('ghs-faint')('v2');
  await ga.stretcher('ghs-body')('v3');
  const applied = calls.filter(c => c[0] === 'apply');
  assert.equal(applied.length, 2);
  assert.ok(applied[0][4]?.blackPoint > 0.015, `apply got ${JSON.stringify(applied[0][4])}`);
});

test('ghsApplyPasses sets the black point before the passes', async () => {
  const codes = [];
  const ctx = { pjsr: async (code) => { codes.push(code); return { status: 'ok', outputs: { consoleOutput: '0.1' } }; } };
  const passes = [{ D: 2, b: 7.5, SP: 0.001, HP: 0.8 }];
  const r = await ghsApplyPasses(ctx, 'V', passes, 'luminance', { blackPoint: 0.015 });
  assert.equal(codes.length, 2);
  assert.match(codes[0], /\(Lx-0\.015\)\/0\.985/);
  assert.deepEqual(r.skies, [0.1]);
  const mono = [];
  await ghsApplyPasses({ pjsr: async (c) => { mono.push(c); return { status: 'ok', outputs: { consoleOutput: '0.1' } }; } }, 'V', passes, 'channels', { blackPoint: 0.015 });
  assert.match(mono[0], /\(\$T-0\.015\)\/0\.985/);
  const none = [];
  await ghsApplyPasses({ pjsr: async (c) => { none.push(c); return { status: 'ok', outputs: { consoleOutput: '0.1' } }; } }, 'V', passes, 'luminance');
  assert.equal(none.length, 1);
});

// 2026-12-17 (narrowband tournament): mono channels have no $T[1]/$T[2], so their passes run in channels mode
test('colour "channels" reaches every pass of an adaptive variant; luminance stays the default', async () => {
  const mono = session(M33, { colour: 'channels' });
  await mono.ga.measure('H');
  await mono.ga.stretcher('ghs-faint')('v1', { attempt: 0 });
  assert.equal(mono.calls.find(c => c[0] === 'apply')[3], 'channels');
  const rgb = session();
  await rgb.ga.measure('RGB');
  await rgb.ga.stretcher('ghs-faint')('v1', { attempt: 0 });
  assert.equal(rgb.calls.find(c => c[0] === 'apply')[3], 'luminance');
});
