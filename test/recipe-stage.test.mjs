// Recipe stage (tournament prep): stretch several ways, quick-finish each, judge side by side, keep the winner.
// PixInsight is replaced by fake ops that track open views and write placeholder files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runRecipeStage, ghs3Params, GHS3_RECIPE_DEFAULTS } from '../agents/llm/recipe-stage.mjs';
import { VariantSkipped } from '../agents/llm/ghs-adaptive.mjs';

function fakeOps({ blendRefused = false, renderThrows = null } = {}) {
  const views = new Set(['M33', 'M33_stars']);
  const calls = [];
  const need = (id) => { if (!views.has(id)) throw new Error(`no view ${id}`); };
  return {
    calls,
    openIds: () => [...views].sort(),
    async dims(_ctx, id) { need(id); return { w: 2000, h: 3000 }; },
    async clone(_ctx, src, dst) { need(src); views.add(dst); calls.push(['clone', src, dst]); },
    async save(_ctx, id, file) { need(id); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, id); },
    async close(_ctx, id) { views.delete(id); calls.push(['close', id]); },
    async assignFromFile(_ctx, file, targetId) { need(targetId); calls.push(['assign', path.basename(path.dirname(file)), targetId]); },
    async prepareStars(_ctx, _brief, id) { need(id); calls.push(['stars', id]); return { ok: true, text: 'ok' }; },
    async blendStars(_ctx, _brief, targetId, starsId) { need(targetId); need(starsId); return blendRefused ? { ok: false, text: 'REFUSED: x' } : { ok: true, text: 'blended' }; },
    async render(_ctx, viewId, outDir, id, { rect }) {
      need(viewId);
      if (renderThrows && renderThrows.test(viewId)) throw new Error('render failed');
      fs.mkdirSync(outDir, { recursive: true });
      const overview = path.join(outDir, `${id}.jpg`), crop = path.join(outDir, `${id}_crop.jpg`);
      fs.writeFileSync(overview, viewId); fs.writeFileSync(crop, viewId);
      return { id, overview, crop, rect };
    },
  };
}

const okStretchers = () => ({ seti: async () => ({ method: 'seti' }), ghs3: async () => ({ sp1: 1e-4 }), mas: async () => ({ params: {} }) });
const preferGhs3 = async (X, Y) => ({ winner: X.id === 'ghs3' ? X.id : Y.id === 'ghs3' ? Y.id : X.id === 'seti' ? X.id : Y.id, confidence: 'high', reasons: ['r'], flaws: {}, agreed: true });
const allTie = async () => ({ winner: 'tie', confidence: 'low', reasons: [], flaws: {}, agreed: false });

function base(ops, extra = {}) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipes-'));
  return { outDir, args: { targetName: 'M33', starsId: 'M33_stars', brief: { processingProfile: {} }, recipes: ['seti', 'ghs3', 'mas'], outDir,
    stretchers: okStretchers(), postStretch: async () => {}, compare: preferGhs3, defaultRecipe: 'seti', log: () => {}, ops, ...extra } };
}

test('ranks survivors with the default recipe as tie-break and hands the winner over', async () => {
  const ops = fakeOps();
  const { outDir, args } = base(ops);
  const r = await runRecipeStage({}, args);
  assert.equal(r.winner, 'ghs3'); assert.equal(r.runnerUp, 'seti');
  assert.deepEqual(r.ranking, ['ghs3', 'seti', 'mas']);
  assert.equal(r.verdicts.length, 3);
  assert.deepEqual(r.cropRect, { x0: 600, y0: 1100, size: 800 });
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);     // only the (now stretched) target and the linear stars remain
  assert.deepEqual(ops.calls.filter(c => c[0] === 'assign'), [['assign', 'ghs3', 'M33']]);
  for (const n of ['seti', 'ghs3', 'mas']) {
    assert.ok(fs.existsSync(r.candidates[n].stretchedXisf) && fs.existsSync(r.candidates[n].quickXisf), n);
    assert.equal(r.candidates[n].applied.starsBlended, true);
  }
  const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'tournament.json'), 'utf8'));
  assert.equal(saved.winner, 'ghs3'); assert.equal(saved.verdicts.length, 3);
});

test('all ties -> default recipe', async () => {
  const { args } = base(fakeOps(), { compare: allTie, defaultRecipe: 'mas' });
  assert.equal((await runRecipeStage({}, args)).winner, 'mas');
});

test('a stretcher that throws is skipped and its clone closed', async () => {
  const ops = fakeOps();
  const { args } = base(ops, { stretchers: { ...okStretchers(), mas: async () => { throw new Error('MAS not installed'); } } });
  const r = await runRecipeStage({}, args);
  assert.deepEqual(r.failed, [{ recipe: 'mas', error: 'MAS not installed' }]);
  assert.equal(r.verdicts.length, 1);
  assert.equal(ops.openIds().some(id => /__r_mas|__q_mas/.test(id)), false);
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
});

test('a render failure after the stretch also skips the recipe and closes both clones', async () => {
  const ops = fakeOps({ renderThrows: /__q_seti/ });
  const { args } = base(ops);
  const r = await runRecipeStage({}, args);
  assert.deepEqual(r.failed.map(f => f.recipe), ['seti']);
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
});

test('one survivor: no judging; none: RecipeStageEmpty with the linear views untouched', async () => {
  let ops = fakeOps();
  const mustNotBeCalled = async () => { throw new Error('compare must not run'); };
  let { args } = base(ops, { recipes: ['ghs3'], compare: mustNotBeCalled });
  const one = await runRecipeStage({}, args);
  assert.equal(one.winner, 'ghs3'); assert.equal(one.runnerUp, null); assert.deepEqual(one.verdicts, []);
  ops = fakeOps();
  const boom = async () => { throw new Error('boom'); };
  ({ args } = base(ops, { stretchers: { seti: boom, ghs3: boom, mas: boom } }));
  await assert.rejects(runRecipeStage({}, args), { name: 'RecipeStageEmpty' });
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
  assert.equal(ops.calls.some(c => c[0] === 'assign'), false);
});

test('no star layer or a refused blend: the quick finish stays starless and says so', async () => {
  let ops = fakeOps({ blendRefused: true });
  let { args } = base(ops);
  let r = await runRecipeStage({}, args);
  assert.equal(r.candidates.ghs3.applied.starsBlended, false);
  ops = fakeOps();
  ({ args } = base(ops, { starsId: null }));
  r = await runRecipeStage({}, args);
  assert.equal(r.candidates.seti.applied.starsBlended, false);
  assert.equal(ops.calls.some(c => c[0] === 'stars'), false);
});

test('ghs3Params: user recipe defaults, profile ghs2 wins', () => {
  assert.equal(ghs3Params({}).D3, 0.75); assert.equal(ghs3Params({ ghs2: { D1: 3 } }).D1, 3);
  assert.deepEqual(GHS3_RECIPE_DEFAULTS, { D1: 4, b1: 7.5, HP1: 0.875, D2: 1.5, b2: 4, HP2: 0.85, D3: 0.75, b3: 2.5, HP3: 0.8, colour: 'luminance' });
});

test('quick-finish stars: a clipped star layer gets the documented soft roll-off, then a second check', async () => {
  const { prepareQuickStars } = await import('../agents/llm/recipe-stage.mjs');
  const { starRolloffExpr } = await import('../agents/ops/star-guards.mjs');
  const calls = []; let checks = 0;
  const tools = {
    stretch_stars: { handler: async (_c, _s, _b, i) => { calls.push(['stretch', i.view_id]); return { text: 'Stars stretched' }; } },
    check_star_layer_integrity: { handler: async () => { calls.push(['check']); return { text: ++checks === 1 ? '[STAR INTEGRITY: FAIL] CLIPPED STARS: max=1.0000' : '[STAR INTEGRITY: PASS]' }; } },
    run_pixelmath: { handler: async (_c, _s, _b, i) => { calls.push(['pm', i.view_id, i.expression]); return { text: 'PixelMath applied' }; } },
  };
  const r = await prepareQuickStars({}, {}, 'M33__qs', tools);
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [['stretch', 'M33__qs'], ['check'], ['pm', 'M33__qs', starRolloffExpr()], ['check']]);
  checks = 0; tools.check_star_layer_integrity.handler = async () => ({ text: '[STAR INTEGRITY: FAIL] CLIPPED STARS' });
  assert.equal((await prepareQuickStars({}, {}, 'M33__qs', tools)).ok, false);
});

// ---- the GHS round (adaptive GHS, 2026-12-15) ----
const GHS_ROUND = { ghs3: { variants: ['ghs-fixed', 'ghs-faint', 'ghs-body'], defaultVariant: 'ghs-fixed' } };
const variantStretchers = (over = {}) => {
  const seen = [];
  const mk = (v) => async (_id, opts) => { seen.push([v, opts?.attempt ?? 0]); return { variant: v }; };
  return { seen, s: { ...okStretchers(), 'ghs-fixed': mk('ghs-fixed'), 'ghs-faint': mk('ghs-faint'), 'ghs-body': mk('ghs-body'), ...over } };
};
const prefer = (order) => async (X, Y) => {
  const ix = order.indexOf(X.id), iy = order.indexOf(Y.id);
  return { winner: ix <= iy ? X.id : Y.id, confidence: 'high', reasons: ['r'], flaws: {}, agreed: true };
};

test('the GHS round picks a variant and hands it on as ghs3', async () => {
  const ops = fakeOps();
  const { s } = variantStretchers();
  const { outDir, args } = base(ops, { stretchers: s, subRounds: GHS_ROUND, compare: prefer(['ghs-faint', 'ghs-fixed', 'ghs-body', 'ghs3', 'seti', 'mas']) });
  const r = await runRecipeStage({}, args);
  assert.equal(r.subRounds.ghs3.winner, 'ghs-faint');
  assert.deepEqual(r.subRounds.ghs3.ranking, ['ghs-faint', 'ghs-fixed', 'ghs-body']);
  assert.equal(r.subRounds.ghs3.verdicts.length, 3);
  assert.ok(r.candidates.ghs3.quickXisf.endsWith(path.join('ghs-faint', 'quick.xisf')));
  assert.equal(r.candidates.ghs3.applied.variant, 'ghs-faint');
  assert.ok(r.verdicts.some(v => v.a === 'ghs3' || v.b === 'ghs3'));
  assert.equal(r.winner, 'ghs3');
  assert.deepEqual(ops.calls.filter(c => c[0] === 'assign'), [['assign', 'ghs-faint', 'M33']]);
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
  const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'tournament.json'), 'utf8'));
  assert.equal(saved.subRounds.ghs3.winner, 'ghs-faint');
  assert.ok(saved.subRounds.ghs3.candidates['ghs-body'].quickXisf.endsWith(path.join('ghs-body', 'quick.xisf')));
});

test('GHS round ties go to ghs-fixed', async () => {
  const { s } = variantStretchers();
  const { args } = base(fakeOps(), { stretchers: s, subRounds: GHS_ROUND, compare: allTie });
  const r = await runRecipeStage({}, args);
  assert.equal(r.subRounds.ghs3.winner, 'ghs-fixed');
});

test('a skipped variant is listed, not judged', async () => {
  const { s } = variantStretchers({ 'ghs-body': async () => { throw new VariantSkipped('same as ghs-faint'); } });
  const ops = fakeOps();
  const { args } = base(ops, { stretchers: s, subRounds: GHS_ROUND });
  const r = await runRecipeStage({}, args);
  assert.deepEqual(r.subRounds.ghs3.skipped, [{ variant: 'ghs-body', reason: 'same as ghs-faint' }]);
  assert.deepEqual(r.subRounds.ghs3.failed, []);
  assert.deepEqual(r.failed, []);
  assert.equal(r.subRounds.ghs3.verdicts.some(v => v.a === 'ghs-body' || v.b === 'ghs-body'), false);
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
});

test('a noisy adaptive variant is retried once; a noisy fixed one is not', async () => {
  const { s, seen } = variantStretchers();
  const noise = { 'ghs-faint': [0.02, 0.012], 'ghs-fixed': [0.03] };
  const checked = [];
  const ops = fakeOps();
  const { args } = base(ops, {
    stretchers: s, subRounds: GHS_ROUND,
    noiseCheck: async (id, name) => { checked.push([id, name]); return (noise[name] || [0.01]).shift() ?? 0.01; },
    retryable: (n) => n === 'ghs-faint' || n === 'ghs-body',
  });
  const r = await runRecipeStage({}, args);
  assert.deepEqual(seen.filter(x => x[0] === 'ghs-faint'), [['ghs-faint', 0], ['ghs-faint', 1]]);
  assert.deepEqual(seen.filter(x => x[0] === 'ghs-fixed'), [['ghs-fixed', 0]]);
  const faint = r.subRounds.ghs3.candidates['ghs-faint'].applied;
  assert.equal(faint.noise, 0.012); assert.equal(faint.firstNoise, 0.02); assert.equal(faint.attempt, 1);
  assert.equal(r.subRounds.ghs3.candidates['ghs-fixed'].applied.noise, 0.03);
  assert.ok(checked.some(([, n]) => n === 'seti'));
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
});

test('every GHS variant failing leaves seti and mas', async () => {
  const boom = async () => { throw new Error('boom'); };
  const { s } = variantStretchers({ 'ghs-fixed': boom, 'ghs-faint': boom, 'ghs-body': boom });
  const ops = fakeOps();
  const { args } = base(ops, { stretchers: s, subRounds: GHS_ROUND });
  const r = await runRecipeStage({}, args);
  assert.deepEqual(r.failed.map(f => f.recipe), ['ghs3']);
  assert.match(r.failed[0].error, /no GHS variant survived/);
  assert.deepEqual([...r.ranking].sort(), ['mas', 'seti']);
  assert.equal(r.subRounds.ghs3.failed.length, 3);
  assert.deepEqual(ops.openIds(), ['M33', 'M33_stars']);
});
