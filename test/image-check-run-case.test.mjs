// Same-image check: turning a case into named items (scripts/image-check/run-case.mjs). Stand-in PixInsight: views are
// arrays in memory, files are real XISF files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { writeXisf, readXisf } from '../agents/ops/mosaic.mjs';
import { runCase, needed } from '../scripts/image-check/run-case.mjs';
import { fingerprint, shaOf } from '../scripts/image-check/compare.mjs';
import { spccCurvesFile } from '../agents/ops/spcc-profile.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runcase-')); test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const put = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeXisf(file, 8, 8, 1, [new Float32Array(64).fill(v)], ''); return file; };
let serial = 0;
function kit({ tools = {}, ...more } = {}) {
  const dir = path.join(root, `k${++serial}`), views = {}, calls = [], fx = path.join(dir, 'fixtures');
  for (const [n, v] of Object.entries({ NEB: 0.5, LIN: 0.1 })) put(path.join(fx, `${n}.xisf`), v);
  const k = {
    ctx: {}, inputs: path.join(dir, 'inputs'), work: path.join(dir, 'work'), realHome: '/Users/me', calls, views,
    fixture: n => path.join(fx, `${n}.xisf`),
    io: { open: async (f, id) => { views[id] = readXisf(f).data[0]; }, save: async (id, f) => { if (!(id in views)) throw new Error(`no ${id}`); put(f, views[id]); }, closeAll: async () => { for (const v in views) delete views[v]; }, list: async () => Object.keys(views).map(id => ({ id, width: 8, height: 8, channels: 1 })) },
    stack: { tool: async (_c, name, args, brief, store) => { calls.push([name, args, brief, store]); return tools[name](args, views, brief, store); }, settings: config => ({ createdAt: new Date().toISOString(), of: config.files.RGB, kept: 1 }) },
    ...more };
  fs.mkdirSync(k.work, { recursive: true }); fs.mkdirSync(path.join(k.inputs, 'r', 'run'), { recursive: true });
  fs.writeFileSync(path.join(k.inputs, 'r', 'run', 'brief.json'), JSON.stringify({ _inventory: { centre: [1000, 1500] }, dataDescription: { channels: {} }, p: '/Users/me/.pixinsight-mcp/runs/run_9/prep/x.xisf' }));
  fs.writeFileSync(path.join(k.inputs, 'r', 'run', 'manifest.json'), JSON.stringify({ runId: 'run_9' }));
  fs.writeFileSync(path.join(k.inputs, 'r', 'config.json'), JSON.stringify({ files: { RGB: '/old/m.xisf', targetName: 'T' } }));
  return k;
}
const run = async (k, c) => { const out = { items: {}, notChecked: {} }; await runCase(k, c, out); return out; };
const tool = (name, args, views, more = {}) => ({ id: `tools:${name}`, kind: 'tool', tool: name, args, views, brief: 'r', ...more });

test('a tool case records its answer, every view it changed and every view it made', async () => {
  const k = kit({ tools: { t: (a, v) => { v.W = 0.7; v.Z = 0.2; return { text: 'done in 3.2 s\nmore' }; } } });
  const o = await run(k, tool('t', { view_id: 'W' }, { W: 'NEB', X: 'LIN' }));
  assert.deepEqual(Object.keys(o.items).sort(), ['W', 'Z', 'answer']);
  assert.equal(o.items.W.sha, fingerprint(o.items.W.file).sha); assert.equal(o.items.W.size, '8x8x1');
  assert.match(o.items.answer.text, /done in # s\nmore\nviews: W 8x8x1, X 8x8x1, Z 8x8x1/); assert.equal(o.items.answer.sha, shaOf(o.items.answer.text));
});

test('fixtures can be used in arguments; the brief is moved with the piece it was cut from', async () => {
  const k = kit({ tools: { t: () => 'ok' } });
  await run(k, tool('t', { view_id: 'W', file: '{LIN}', list: ['{NEB}'] }, { W: 'NEB' }));
  const [, args, brief] = k.calls[0]; assert.equal(args.file, k.fixture('LIN')); assert.deepEqual(args.list, [k.fixture('NEB')]);
  assert.deepEqual(brief._inventory.centre, [1000 - 480, 1500 - 1300]); assert.equal(brief.p, path.join(k.inputs, 'r', 'run', 'prep/x.xisf'));
});

test('a tool that fails is recorded as its message, marked, and never as an unchanged image', async () => {
  const k = kit({ tools: { a: () => { throw new Error('no such mask'); }, b: () => 'REFUSED: looks stretched', c: () => 'StarAlignment failed: x' } });
  const a = await run(k, tool('a', {}, { W: 'NEB' })), b = await run(k, tool('b', {}, { W: 'NEB' }));
  assert.match(a.items.answer.text, /^ERROR: no such mask/); assert.equal(a.items.answer.failed, true); assert.equal(b.items.answer.failed, true); assert.equal((await run(k, tool('c', {}, { W: 'NEB' }))).items.answer.failed, true);
  assert.deepEqual(Object.keys(a.items), ['answer']);
});

test('a view that only gained its plate solution counts as changed', async () => {
  const k = kit({ tools: { t: () => 'solved' } }), save = k.io.save;
  k.io.save = async (id, f) => { await save(id, f); writeXisf(f, 8, 8, 1, [new Float32Array(64).fill(k.views[id])], '<Property id="PCL:AstrometricSolution:ProjectionSystem" type="String">Gnomonic</Property>'); };
  const o = await run(k, tool('t', {}, { W: 'NEB' })); assert.equal(o.items.W?.solved, true);
});

test('a case can say what the data are, and bring a coverage map', async () => {
  const k = kit({ tools: { t: () => 'ok' } }); await run(k, tool('t', {}, { W: 'NEB' }, { data: { workflow: 'SHO', channels: { S: true } }, coverage: true }));
  const b = k.calls[0][2]; assert.deepEqual(b.dataDescription, { workflow: 'SHO', channels: { S: true } }); const m = JSON.parse(fs.readFileSync(b.coverageSource.explicit)); assert.equal(m.grid.length, m.w * m.h); assert.equal(m.w * m.factor, 1200);
});

test('a case can bring what the raw data of its target measured; the rest of the saved run stays', async () => {
  const k = kit({ tools: { t: () => 'ok' } }), scenes = { rgb: { sky: 0.0004 } }; await run(k, tool('t', {}, { W: 'NEB' }, { scenes })); assert.deepEqual(k.calls[0][2]._tournament.scenes, scenes);
  const plain = kit({ tools: { t: () => 'ok' } }); await run(plain, tool('t', {}, { W: 'NEB' })); assert.equal(plain.calls[0][2]._tournament?.scenes, undefined);
});

test('a case has no camera curves unless it asks for those of a run; they lie where the colour tool looks', async () => {
  const seen = [], t = (_a, _v, _b, store) => { const f = spccCurvesFile(store.baseDir); seen.push(fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null); return 'ok'; };
  for (const more of [{}, { curves: true }]) { const k = kit({ tools: { t } }); Object.assign(k.stack, { curvesFile: spccCurvesFile, curves: config => ({ red: '1,2', of: config.files.targetName }) }); await run(k, tool('t', {}, { W: 'NEB' }, more)); }
  assert.deepEqual(seen, [null, { red: '1,2', of: 'T' }]);
});

test('what must run before the tool runs before it', async () => {
  const k = kit({ tools: { first: () => 'x', t: () => 'y' } });
  const o = await run(k, tool('t', {}, { W: 'NEB' }, { before: [['first', { a: 1 }]] })); assert.deepEqual(k.calls.map(c => c[0]), ['first', 't']); assert.match(o.items.answer.text, /^y/);
});

const steps = [{ seq: 1, tool: 'up', args: { view_id: 'T' } }, { seq: 2, save: 2, stage: 'detail', view: 'T' }, { seq: 3, tool: 'stars', args: { target_id: 'T', stars_id: 'S' } }, { seq: 4, save: 3, stage: 'final', view: 'T' }];
const replay = { id: 'r', target: 'T', masters: {}, start: { T: 'run/v1.xisf', S: 'prep/S.xisf' }, record: { run: 'run_9', gradient: [], steps } };

test('a replay compares every saved stage and says what it could not do', async () => {
  const k = kit({ tools: { up: (a, v) => { v.T += 0.1; return 'brighter'; }, stars: () => 'blended' } }); put(path.join(k.inputs, 'r', 'run', 'v1.xisf'), 0.3);
  put(path.join(k.inputs, 'r', 'run', 'giga_orchestrator', 'variant_02', 'image.xisf'), 0.4);
  const o = await run(k, { id: 'r:steps', kind: 'steps', replay });
  assert.deepEqual(Object.keys(o.items), ['step-1-up', 'stage-2-detail']); assert.deepEqual(Object.keys(o.notChecked), ['step-3-stars', 'stage-3-final']);
  assert.match(o.notChecked['stage-3-final'], /needs S/); assert.match(o.items['stage-2-detail'].was, /variant_02/);
  assert.equal(o.items['stage-2-detail'].sha, fingerprint(o.items['stage-2-detail'].was).sha);
});

test('with all its inputs the replay runs to the end', async () => {
  const k = kit({ tools: { up: () => 'x', stars: (a, v) => { v.T += v.S; return 'blended'; } } }); put(path.join(k.inputs, 'r', 'run', 'v1.xisf'), 0.3); put(path.join(k.inputs, 'r', 'prep', 'S.xisf'), 0.2);
  const o = await run(k, { id: 'r:steps', kind: 'steps', replay }); assert.deepEqual(o.notChecked, {}); assert.ok(Math.abs(readXisf(o.items['stage-3-final'].file).data[0] - 0.5) < 1e-6);
});

test('settings are compared without the time they were made', async () => {
  const k = kit(), c = { id: 'r:settings', kind: 'settings', replay: { ...replay, masters: { RGB: 'master.xisf' } } }, a = await run(k, c);
  assert.doesNotMatch(a.items.settings.text, /createdAt/); assert.match(a.items.settings.text, /"kept": 1/); assert.match(a.items.settings.text, /inputs\/r\/master\.xisf/);
});

test('preparation starts from nothing, with the recorded judge, and yields every file and view it made', async () => {
  let seen; const k = kit(); const V = [{ a: 'x', b: 'y', winner: 'y', confidence: 'high', agreed: true }];
  fs.mkdirSync(path.join(k.inputs, 'r', 'run', 'prep', 'recipes'), { recursive: true }); fs.writeFileSync(path.join(k.inputs, 'r', 'run', 'prep', 'recipes', 'tournament.json'), JSON.stringify({ verdicts: V }));
  put(path.join(k.inputs, 'r', 'run', 'prep', 'recipes', 'y', 'quick.xisf'), 0.9);
  k.views.old = 1; k.stack.prepare = async (_c, config, opts) => { seen = { config, opts, open: Object.keys(k.views), w: await opts.compare({ id: 'y' }, { id: 'x' }) }; put(path.join(opts.outputDir, 'recipes', 'y', 'quick.xisf'), 0.9); fs.writeFileSync(path.join(opts.outputDir, 'recipes', 'tournament.json'), JSON.stringify({ winner: 'y', at: opts.outputDir })); k.views.T = 0.6; opts.log('a line'); return { stats: 5, narrowband: { prepSeconds: 9 } }; };
  const o = await run(k, { id: 'r:prep', kind: 'prep', replay });
  assert.deepEqual(seen.open, []); assert.equal(seen.w.winner, 'y'); assert.equal(seen.opts.onAfterCombine, undefined); assert.ok(seen.config.files.outputDir.startsWith(k.work));
  assert.deepEqual(Object.keys(o.items).sort(), ['recipes-y-quick', 'result', 'tournament', 'view-T']); assert.match(o.items['recipes-y-quick'].was, /run\/prep\/recipes\/y\/quick\.xisf$/);
  assert.doesNotMatch(o.items.result.text, /prepSeconds/); assert.doesNotMatch(o.items.tournament.text, new RegExp(path.basename(root)), 'no path of this very run');
});

test('a result does not depend on where in the run its case came', async () => {
  const texts = []; for (const n of ['3', '17']) {
    const k = kit(); k.work = path.join(root, 'image-check-Ab12Cd', 'work', n); fs.mkdirSync(k.work, { recursive: true }); k.stack.prepare = async (_c, _f, o) => ({ preview: path.join(o.outputDir, 'base.jpg') });
    texts.push((await run(k, { id: 'r:prep', kind: 'prep', replay })).items.result.text); }
  assert.equal(texts[0], texts[1]); assert.match(texts[0], /"work\/run\/prep\/base\.jpg"/);
});

test('a recorded gradient step is replayed inside preparation', async () => {
  const k = kit({ tools: { grad: () => 'flat' } }); k.stack.prepare = async (_c, _f, o) => { await o.onAfterCombine({}); return {}; };
  await run(k, { id: 'r:prep', kind: 'prep', replay: { ...replay, record: { ...replay.record, gradient: [{ seq: 1, tool: 'grad', args: { view_id: 'T' } }] } } }); assert.equal(k.calls[0][0], 'grad');
});

const withStars = { ...replay, id: 'r', masters: { Ha: 'ha.xisf' }, stars: { config: 'rgb-stars-config.json', linear: 'finalists/stars_linear.xisf', registered: 'finalists/stars_registered.xisf', starless: 'finalists/A_starless.xisf' } };
test('finalists get the saved registered star layer, so nothing has to be prepared by an agent', async () => {
  let seen; const k = kit(); k.stack.finalistStars = c => { seen = c.files.stars; return 'stars'; }; fs.mkdirSync(path.join(k.inputs, 'r', 'finalists')); fs.writeFileSync(path.join(k.inputs, 'r', 'finalists', 'finalists.json'), '{"verdicts":[]}');
  fs.writeFileSync(path.join(k.inputs, 'r', 'run', 'final-selection.json'), '{}'); fs.writeFileSync(path.join(k.inputs, 'r', 'config.json'), JSON.stringify({ files: { Ha: 'x', stars: { rgbConfig: '/old.json', ref: '/old.xisf', peak: 0.8 } } }));
  k.stack.finalists = async (_c, o) => { assert.equal(o.addStars, 'stars'); put(path.join(o.outputDir, 'T_9_finalist_A.xisf'), 0.4); const f = path.join(o.outputDir, 'f.json'); fs.writeFileSync(f, '{"criticPick":"A"}'); return { finalistsJson: f }; };
  put(path.join(k.inputs, 'r', 'finalists', 'A.xisf'), 0.4);
  const o = await run(k, { id: 'r:finalists', kind: 'finalists', replay: withStars }); const at = f => path.join(k.inputs, 'r', f);
  assert.deepEqual(seen, { rgbConfig: at('rgb-stars-config.json'), ref: at('ha.xisf'), peak: 0.8, reuseReg: at('finalists/stars_registered.xisf') }); assert.deepEqual(Object.keys(o.items), ['A', 'record']); assert.ok(o.items.A.was);
});

test('the star layer is stretched, registered and blended from the saved linear one', async () => {
  const k = kit(); let seen, open; put(path.join(k.inputs, 'r', 'finalists', 'stars_linear.xisf'), 0.01);
  k.stack.starLayer = async (a) => { seen = a; open = Object.keys(k.views); for (const [s, v] of [['', 0.6], ['_stars_linear', 0.01], ['_stars_stretched', 0.2], ['_stars_stretched_reg', 0.3]]) put(`${a.out}${s}.xisf`, v); };
  const o = await run(k, { id: 'r:stars', kind: 'stars', replay: withStars }); assert.deepEqual(open, ['T_stars']); assert.deepEqual(Object.keys(o.items), ['stars_stretched', 'stars_registered', 'blended']);
  assert.equal(seen.ref, path.join(k.inputs, 'r', 'ha.xisf')); assert.match(seen.starless, /finalists\/A_starless\.xisf$/);
});

test('the inputs a case reads are known beforehand', () => {
  assert.deepEqual(needed(tool('t', { f: '{LIN}' }, { W: 'NEB' })), ['fixtures/NEB.xisf', 'fixtures/LIN.xisf']);
  assert.deepEqual(needed({ kind: 'prep', replay: { ...replay, masters: { RGB: 'm.xisf' } } }), ['r/m.xisf']);
  assert.deepEqual(needed({ kind: 'stars', replay: withStars }), ['r/ha.xisf', 'r/finalists/stars_linear.xisf', 'r/finalists/A_starless.xisf']); assert.deepEqual(needed({ kind: 'finalists', replay: withStars }), ['r/finalists/stars_registered.xisf']);
  assert.deepEqual(needed({ kind: 'steps', replay }), ['r/run/v1.xisf', 'r/prep/S.xisf']);
});

test('a finishing step gets its files and keeps the picture and the numbers it reports', async () => {
  const seen = [], k = kit(); k.stack.finish = async (_ctx, cmd, a) => { seen.push([cmd, a]); put(a.out, 0.3); return { out: a.out, grey: 0.12345678901234 }; };
  const c = { id: 'widefield:x', kind: 'finish', step: 'lift', files: { in: 'NEB', linear: 'LIN' }, args: { target: 0.2 } }, o = await run(k, c); assert.deepEqual(needed(c), ['fixtures/NEB.xisf', 'fixtures/LIN.xisf']);
  assert.deepEqual(seen[0], ['lift', { in: k.fixture('NEB'), linear: k.fixture('LIN'), target: 0.2, out: path.join(k.work, 'items', 'result.xisf') }]); assert.deepEqual(Object.keys(o.items).sort(), ['numbers', 'result']); assert.match(o.items.numbers.text, /grey/); assert.doesNotMatch(o.items.numbers.text, /k\d+|0\.12345678901/);
});

test('a labelled picture is compared as 32-bit numbers, with the names and places that were chosen', async () => {
  const k = kit(), order = []; for (const f of ['open', 'save']) { const was = k.io[f]; k.io[f] = (...a) => { order.push(f); return was(...a); }; } k.io.toFloat = async id => { order.push(`float ${id}`); };
  let asked; k.stack.names = async (_ctx, a) => { asked = a; return { objects: 8, plan: { labels: [{ no: 'M1', x: 1.23456789 }] }, jpg: put(path.join(a.dir, 'names.jpg'), 0.6) }; };
  const c = { id: 'names:x', kind: 'names', files: { master: 'LIN', picture: 'NEB' }, runName: 'X', options: { max: 3 } }, o = await run(k, c); assert.deepEqual(needed(c), ['fixtures/LIN.xisf', 'fixtures/NEB.xisf']);
  assert.deepEqual(asked, { master: k.fixture('LIN'), picture: k.fixture('NEB'), runName: 'X', options: { max: 3 }, dir: k.work }); assert.deepEqual(order, ['open', 'float labelled', 'save']);
  assert.deepEqual(Object.keys(o.items).sort(), ['names', 'picture']); assert.match(o.items.names.text, /M1/); assert.doesNotMatch(o.items.names.text, /jpg|1\.23456789/);
});

test('a mosaic is built from a plan; its panels, pictures, config and numbers are kept', async () => {
  const k = kit(); let plan; k.stack.mosaic = async (_ctx, file) => { plan = JSON.parse(fs.readFileSync(file, 'utf8')); const f = n => put(path.join(plan.outDir, n), 0.4), files = { linear: f('M_linear.xisf'), filled: f('M_filled.xisf'), coverage: f('M_coverage.xisf'), config: path.join(plan.outDir, 'c.json') }; f('panels/A.xisf'); fs.writeFileSync(files.config, JSON.stringify({ files: { RGB: files.filled } })); return { solved: true, solution: { centre: [1.23456789, 2] }, panels: [{ id: 'A', gain: [1.000000012345] }], files, made: 'x', next: 'y' }; };
  const c = { id: 'widefield:m', kind: 'mosaic', files: { A: 'NEB', B: 'LIN' }, plan: { name: 'M', panels: [{ id: 'A' }, { id: 'B', prepared: true }] } }, o = await run(k, c); assert.deepEqual(plan.panels, [{ id: 'A', master: k.fixture('NEB') }, { id: 'B', prepared: true, master: k.fixture('LIN') }]);
  assert.deepEqual(Object.keys(o.items).sort(), ['config', 'coverage', 'filled', 'linear', 'panel-A', 'report']); assert.doesNotMatch(o.items.config.text, new RegExp(k.work)); assert.match(o.items.report.text, /1\.235/); assert.doesNotMatch(o.items.report.text, /1\.2345|made|next/); assert.deepEqual(needed(c), ['fixtures/NEB.xisf', 'fixtures/LIN.xisf']);
});
