// Narrowband recipe round (decisionMode "tournament" on HOO / SHO configs, 2026-12-17): each recipe stretches every
// linear starless channel on its own, then builds the palette composite into the round's clone.
// PixInsight is replaced by fake ops that track open views and record calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNbStretchers, runNbTournament, DEFAULT_NB_OPS } from '../agents/llm/nb-recipes.mjs';
import { LOOKS } from '../agents/llm/stretch-plan.mjs';
import { VariantSkipped } from '../agents/llm/planned-stretch.mjs';

function fakeOps({ stretchThrows = null, planned = null } = {}) {
  const openViews = new Set(), calls = [];
  const need = (id) => { if (!openViews.has(id)) throw new Error(`no view ${id}`); };
  return {
    calls, openViews,
    async open(_c, file, id) { if (!fs.existsSync(file)) throw new Error(`missing ${file}`); openViews.add(id); calls.push(['open', path.basename(file), id]); },
    async close(_c, id) { openViews.delete(id); },
    async save(_c, id, file) { need(id); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, id); calls.push(['save', id, file]); },
    async assign(_c, fromId, toId) { need(fromId); calls.push(['assign', fromId, toId]); },
    async seti(_c, id, o) { need(id); if (stretchThrows === id) throw new Error('stretch failed'); calls.push(['seti', id, o]); return { median: 0.1 }; },
    async mas(_c, id, o) { need(id); calls.push(['mas', id, o]); return { median: 0.1 }; },
    async ghsFixed(_c, id, p) { need(id); calls.push(['ghsFixed', id, p.D1, p.colour]); return {}; },
    async nxt(_c, id, d) { need(id); calls.push(['nxt', id, d]); },
    async repair(_c, ids, layers, o) { ids.forEach(need); calls.push(['repair', ids, layers, o]); },
    async combine(_c, s, h, o, opts) { [s, h, o].filter(Boolean).forEach(need); openViews.add(opts.output_id); calls.push(['combine', s, h, o, opts]); return { median: 0.1 }; },
    async hueShift(_c, id, hs) { need(id); calls.push(['hueShift', id, hs]); },
    async scnr(_c, id, s) { need(id); calls.push(['scnr', id, s]); },
    async neutralize(_c, id) { calls.push(['neutralize', id]); },
    planned: planned || (() => { throw new Error('planned stretches off in this test'); }),
  };
}

function setup({ workflow = 'HOO', nb = {}, starLayers = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-recipes-'));
  const keys = workflow === 'SHO' ? ['H', 'O', 'S'] : ['H', 'O'];
  const channels = Object.fromEntries(keys.map(k => { const f = path.join(dir, `FILTER_${k}_linear_starless.xisf`); fs.writeFileSync(f, k); return [k, f]; }));
  return { dir, channels, workflow, nb: { palette: workflow === 'SHO' ? 'sho' : 'hoo', nxtPost: {}, ...nb }, target: 0.1, headroom: 0.05, profileStretch: {}, outDir: path.join(dir, 'recipes'), starLayers };
}

test('each recipe stretches every channel on its own and assigns the HOO composite', async () => {
  const s = setup(), ops = fakeOps();
  const nbs = createNbStretchers({ ctx: {}, ...s, ops });
  for (const name of ['seti', 'mas']) {
    const info = await nbs.stretchers[name]('Rosette__r_' + name, { attempt: 0 });
    assert.equal(info.recipe, name);
  }
  const opens = ops.calls.filter(c => c[0] === 'open');
  assert.equal(opens.length, 4);
  assert.deepEqual(ops.calls.filter(c => c[0] === 'seti').map(c => c[1]).sort(), ['__nb_H', '__nb_O']);
  assert.deepEqual(ops.calls.filter(c => c[0] === 'seti')[0][2], { targetMedian: 0.1, hdrAmount: 0.25, hdrKnee: 0.35, hdrHeadroom: 0.05 });
  assert.deepEqual(ops.calls.filter(c => c[0] === 'mas').map(c => c[2].targetBackground), [0.1, 0.1]);
  const combines = ops.calls.filter(c => c[0] === 'combine');
  assert.equal(combines.length, 2);
  assert.equal(combines[0][4].palette, 'hoo');
  assert.equal(combines[0][1], null);
  assert.deepEqual(ops.calls.filter(c => c[0] === 'assign').map(c => c[2]), ['Rosette__r_seti', 'Rosette__r_mas']);
  for (const name of ['seti', 'mas']) for (const k of ['H', 'O']) assert.ok(fs.existsSync(path.join(s.outDir, name, `FILTER_${k}.xisf`)), `${name} ${k}`);
  assert.deepEqual(nbs.channelFiles('mas'), { H: path.join(s.outDir, 'mas', 'FILTER_H.xisf'), O: path.join(s.outDir, 'mas', 'FILTER_O.xisf') });
  assert.deepEqual([...ops.openViews], []);
});

test('SHO composites get hue shift and SCNR', async () => {
  const s = setup({ workflow: 'SHO', nb: { hGain: 0.8, hueShift: { deg: 10 }, scnr: { amount: 0.5 } } }), ops = fakeOps();
  const nbs = createNbStretchers({ ctx: {}, ...s, ops });
  await nbs.stretchers.seti('T__r_seti');
  assert.equal(ops.calls.filter(c => c[0] === 'open').length, 3);
  const after = ops.calls.slice(ops.calls.findIndex(c => c[0] === 'combine')).map(c => c[0]);
  assert.deepEqual(after.slice(0, 3), ['combine', 'hueShift', 'scnr']);
  const comb = ops.calls.find(c => c[0] === 'combine');
  assert.equal(comb[4].palette, 'sho');
  assert.equal(comb[4].h_gain, 0.8);
  assert.equal(comb[1], '__nb_S');
  assert.deepEqual([...ops.openViews], []);
});

test('per-channel NXT post and star-residual repair follow the config', async () => {
  const s = setup({ nb: { nxtPost: { H: 0.4 }, repairStarResiduals: true }, starLayers: { H: '/x/stars_linear_H.xisf', O: '/x/stars_linear_O.xisf' } }), ops = fakeOps();
  const nbs = createNbStretchers({ ctx: {}, ...s, ops });
  await nbs.stretchers.mas('T__r_mas');
  assert.deepEqual(ops.calls.filter(c => c[0] === 'nxt').map(c => [c[1], c[2]]), [['__nb_H', 0.4]]);
  const rep = ops.calls.filter(c => c[0] === 'repair');
  assert.equal(rep.length, 1);
  assert.deepEqual(rep[0][1].sort(), ['__nb_H', '__nb_O']);
  assert.deepEqual(rep[0][2], ['/x/stars_linear_H.xisf', '/x/stars_linear_O.xisf']);
});

/** A planned stretch per channel; `against` = { <channel view>: { <version>: { kind, text } } }. */
const plannedSeen = [];
const fakePlanned = (against = {}) => ({ nebula }) => {
  const plans = {}; return { plans, async measure(id) { plannedSeen.push([id, nebula]); if (against[id] === 'nothing') throw new Error('no object above the sky'); for (const v of LOOKS) plans[v] = { why: against[id]?.[v] || null }; },
    stretcher: (v, { always } = {}) => async (id) => { assert.equal(always, true); plannedSeen.push([v, id]); return { variant: v }; } };
};
const nbWith = async (against, more = {}) => { const s = setup(), ops = fakeOps({ planned: fakePlanned(against) }), nbs = createNbStretchers({ ctx: {}, ...s, ops, ...more }); plannedSeen.length = 0; await nbs.planGhs(); return { nbs, ops }; };

test('the three versions are planned on every channel and made per channel', async () => {
  const { nbs, ops } = await nbWith({}); assert.deepEqual(nbs.subRounds, { ghs3: { variants: ['ghs-calm', 'ghs-middle', 'ghs-bold'], defaultVariant: 'ghs-middle' } }); assert.deepEqual(plannedSeen, [['__nb_m_H', true], ['__nb_m_O', true]]);
  assert.equal((await nbs.stretchers['ghs-middle']('T__r')).recipe, 'ghs-middle'); assert.deepEqual(plannedSeen.slice(2), [['ghs-middle', '__nb_H'], ['ghs-middle', '__nb_O']]); assert.deepEqual([...ops.openViews], []);
  assert.deepEqual((await nbWith({}, { nebula: false }), plannedSeen[0]), ['__nb_m_H', false]);
});

test('burnt out in one channel: not made; one weak channel is no reason; every channel the same as before is', async () => {
  const why = (kind) => ({ 'ghs-bold': { kind, text: `reason ${kind}` } }), bold = async (against) => (await nbWith(against)).nbs.stretchers['ghs-bold']('T__r').catch(e => e);
  const e = await bold({ __nb_m_O: why('burnt') }); assert.ok(e instanceof VariantSkipped); assert.equal(e.message, 'O: reason burnt'); assert.equal((await bold({ __nb_m_O: why('dim') })).recipe, 'ghs-bold'); assert.equal((await bold({ __nb_m_O: why('same') })).recipe, 'ghs-bold');
  assert.ok(await bold({ __nb_m_H: why('same'), __nb_m_O: why('same') }) instanceof VariantSkipped);
});

test('a channel with nothing to aim at: the plain ghs3 recipe, and nothing stays open', async () => {
  const { nbs, ops } = await nbWith({ __nb_m_O: 'nothing' }); assert.deepEqual(nbs.subRounds, {}); assert.deepEqual([...ops.openViews], []); await assert.rejects(nbs.stretchers['ghs-calm']('T__r'), /not planned/);
});

test('without planned stretches the ghs3 recipe is the fixed two-pass per channel', async () => {
  const s = setup(), ops = fakeOps();
  const nbs = createNbStretchers({ ctx: {}, ...s, ops });
  assert.deepEqual(nbs.subRounds, {});
  await nbs.stretchers.ghs3('T__r_ghs3');
  assert.deepEqual(ops.calls.filter(c => c[0] === 'ghsFixed').map(c => c[1]).sort(), ['__nb_H', '__nb_O']);
  assert.deepEqual([...ops.openViews], []);
});

test('a stretch error closes every temporary view', async () => {
  const s = setup(), ops = fakeOps({ stretchThrows: '__nb_O' });
  const nbs = createNbStretchers({ ctx: {}, ...s, ops });
  await assert.rejects(nbs.stretchers.seti('T__r_seti'), /stretch failed/);
  assert.deepEqual([...ops.openViews], []);
});

function tournamentSetup({ linear = ['H', 'O'], decisionMode = 'tournament', stageThrows = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-tour-'));
  const linearStarless = Object.fromEntries(linear.map(k => [k, path.join(dir, `FILTER_${k}_linear_starless.xisf`)]));
  const reloads = [], stageArgs = [], logs = [];
  const brief = { decisionMode, tournament: { recipes: ['seti', 'ghs3', 'mas'] }, processingProfile: { stretch: {} } };
  const result = { views: { rgb: 'Rosette' }, stats: {}, narrowband: { workflow: 'HOO', linearStarless, starLayers: {} } };
  const deps = {
    exists: (f) => Object.values(linearStarless).includes(f),
    createNbStretchers: (o) => ({ stretchers: { seti() {}, ghs3() {}, mas() {} }, subRounds: {}, async planGhs() {},
      channelFiles: (r) => ({ H: path.join(o.outDir, r, 'FILTER_H.xisf'), O: path.join(o.outDir, r, 'FILTER_O.xisf') }) }),
    async runRecipeStage(_c, a) { stageArgs.push(a); if (stageThrows) throw new Error('critic down'); return { winner: 'mas', ranking: ['mas', 'seti', 'ghs3'], verdicts: [], failed: [], candidates: { mas: { applied: { stretch: {} } } } }; },
    compare: async () => ({ winner: 'A' }),
    async reloadChannel(_c, file, id) { reloads.push([file, id]); },
    async stats(_c, id) { return { median: 0.1, id }; },
  };
  return { dir, brief, result, deps, reloads, stageArgs, logs, log: (m) => logs.push(m) };
}

test('runNbTournament runs the round and reloads the winner channels', async () => {
  const t = tournamentSetup();
  const out = await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'Rosette', workflow: 'HOO', nb: { palette: 'hoo' }, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: t.deps });
  assert.equal(out.winner, 'mas');
  assert.equal(t.stageArgs.length, 1);
  assert.equal(t.stageArgs[0].starsId, null);
  assert.equal(t.stageArgs[0].targetName, 'Rosette');
  assert.deepEqual(t.stageArgs[0].recipes, ['seti', 'ghs3', 'mas']);
  assert.equal(t.stageArgs[0].outDir, path.join(t.dir, 'prep', 'recipes'));
  assert.deepEqual(t.reloads, [[path.join(t.dir, 'prep', 'recipes', 'mas', 'FILTER_H.xisf'), 'FILTER_Ha'], [path.join(t.dir, 'prep', 'recipes', 'mas', 'FILTER_O.xisf'), 'FILTER_O']]);
  assert.equal(t.result.tournament.winner, 'mas');
  assert.equal(t.brief.processingProfile.stretch.method, 'mas');
  assert.equal(t.result.stats.ha.id, 'FILTER_Ha');
  assert.equal(t.result.stats.rgb.id, 'Rosette');
});

test('a missing linear snapshot skips the round', async () => {
  const t = tournamentSetup({ linear: ['H'] });
  const out = await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'Rosette', workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: t.deps });
  assert.equal(out, null);
  assert.equal(t.stageArgs.length, 0);
  assert.ok(t.logs.some(m => /linear snapshot/.test(m)), t.logs.join('\n'));
});

test('not a tournament: nothing runs', async () => {
  const t = tournamentSetup({ decisionMode: 'classic' });
  const out = await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'Rosette', workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: t.deps });
  assert.equal(out, null);
  assert.equal(t.stageArgs.length, 0);
});

test('a failing round leaves the classic composite', async () => {
  const t = tournamentSetup({ stageThrows: true });
  const out = await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'Rosette', workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: t.deps });
  assert.equal(out, null);
  assert.deepEqual(t.reloads, []);
  assert.equal(t.result.tournament, undefined);
  assert.ok(t.logs.some(m => /Recipe tournament failed/.test(m)));
});

test('tournament.ghsAdaptive false keeps the plain ghs3 recipe', async () => {
  const t = tournamentSetup();
  let prepared = 0;
  const make = t.deps.createNbStretchers;
  t.deps.createNbStretchers = (o) => ({ ...make(o), async planGhs() { prepared++; } });
  t.brief.tournament.ghsAdaptive = false;
  await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'Rosette', workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: t.deps });
  assert.equal(prepared, 0);
  t.brief.tournament.ghsAdaptive = true;
  await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'Rosette', workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: t.deps });
  assert.equal(prepared, 1);
});

// mono channels have no $T[1]/$T[2]: every GHS pass on a channel runs in channels mode (2026-12-17 self-review)
test('the plain GHS recipe on a mono channel runs in channels mode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-mono-'));
  const channels = { H: path.join(dir, 'H.xisf'), O: path.join(dir, 'O.xisf') };
  for (const f of Object.values(channels)) fs.writeFileSync(f, 'x');
  const ops = fakeOps();
  const nbs = createNbStretchers({ ctx: {}, channels, workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, outDir: path.join(dir, 'out'), ops, log: () => {} });
  await nbs.stretchers.ghs3('R');
  assert.deepEqual([...new Set(ops.calls.filter(c => c[0] === 'ghsFixed').map(c => c[3]))], ['channels']);
});

// Rosette HOO run 2026-12-18: the channels are saved before the recipe stage makes prep/recipes/<recipe>/, and PJSR
// saveAs into a missing folder returns false without throwing, so the files were never written.
test('the default save makes the folder and fails when saveAs returns false', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-save-'));
  const file = path.join(dir, 'recipes', 'seti', 'FILTER_H.xisf');
  const scripts = [];
  await DEFAULT_NB_OPS.save({ pjsr: async (sc) => { scripts.push(sc); return { status: 'ok' }; } }, '__nb_H', file);
  assert.ok(fs.existsSync(path.dirname(file)), 'recipe folder made');
  assert.match(scripts[0], /if \(!w\.saveAs\(/, 'a false saveAs throws');
});

test('only a supernova remnant is stretched in proportion', async () => {
  const seen = [], ops = () => fakeOps({ planned: o => { seen.push(o.proportional); return fakePlanned()(o); } });
  for (const proportional of [true, undefined]) await createNbStretchers({ ctx: {}, ...setup(), ops: ops(), proportional }).planGhs(); assert.deepEqual(seen, [true, true, false, false]);
  const asked = async classification => { let got; const t = tournamentSetup(); t.brief.target = { classification }; await runNbTournament({}, { brief: t.brief, result: t.result, targetName: 'V', workflow: 'HOO', nb: {}, target: 0.1, headroom: 0.05, runDir: t.dir, log: t.log, deps: { ...t.deps, createNbStretchers: o => { got = o.proportional; return t.deps.createNbStretchers(o); } } }); return got; };
  assert.equal(await asked('supernova_remnant'), true); assert.equal(await asked('emission_nebula'), false);
});

test('two gases of a nebula: the curve of the weak one is planned beside that of Ha, and planned gases are not balanced again', async () => {
  const run = async (s, more = {}) => { const beside = [], made = [], ops = fakeOps({ planned: o => { beside.push(o.beside ?? null); const p = fakePlanned()(o); made.push(p); return p; } }), nbs = createNbStretchers({ ctx: {}, ...s, ops, ...more }); await nbs.planGhs(); for (const n of ['ghs-middle', 'seti']) await nbs.stretchers[n]('T__r'); return { beside: beside.map(b => b && made.indexOf(b)), gains: ops.calls.filter(c => c[0] === 'combine').map(c => c[4].o_gain) }; };
  assert.deepEqual(await run(setup()), { beside: [null, 0], gains: [1, undefined] }); assert.deepEqual(await run(setup(), { proportional: true }), { beside: [null, null], gains: [1, undefined] }); assert.deepEqual(await run(setup(), { nebula: false }), { beside: [null, null], gains: [1, undefined] });
  assert.deepEqual(await run(setup({ workflow: 'SHO' })), { beside: [null, null, null], gains: [undefined, undefined] }, 'three gases: as before');
});
