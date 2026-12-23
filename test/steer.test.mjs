// One steer end to end with fakes (spec 2026-12-11-steering-design "Where it runs")
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { appendRunIndex } from '../agents/llm/preferences.mjs';
import { loadSteeringSet, saveSteeringSet, nextLabel, discardCandidate } from '../agents/llm/steering-set.mjs';
import { enqueueSteer, runSteerJob, isVisibleChange, renderCandidate } from '../agents/llm/steer.mjs';

const RUN = 'run_2026-12-11_abcd1234';
const touch = (f, s = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steer-'));
  const prefsDir = path.join(root, 'prefs'), runsDir = path.join(root, 'runs'), outputDir = path.join(root, 'out');
  const fin = (L) => ({ label: L, how: `how ${L}`, xisf: touch(path.join(outputDir, `fin_${L}.xisf`)), jpg: { full: touch(path.join(outputDir, `${L}.jpg`)) }, defects: [] });
  const finalistsJson = touch(path.join(outputDir, 'fin.json'), JSON.stringify({ runId: RUN, target: 'M', classification: 'emission_nebula', finalists: ['A', 'B', 'C'].map(fin) }));
  appendRunIndex(prefsDir, { runId: RUN, target: 'M', classification: 'emission_nebula', finalistsJson, ts: 1 });
  touch(path.join(runsDir, RUN, 'brief.json'), JSON.stringify({ _inventory: { centre: [40, 30] } }));
  return { root, prefsDir, runsDir, runDir: path.join(runsDir, RUN) };
}

function fakeDeps({ alive = true, reading = { route: 'adjust', adjustments: [{ name: 'hue', degrees: 8 }], dropped: [], reason: 'r', summary: 'hue +8° towards orange' }, adjustThrows = false } = {}) {
  const calls = { split: [], adjust: [], render: [] };
  return { calls, deps: {
    ctx: {}, ping: async () => alive,
    starSplit: async (ctx, { input, outDir }) => { calls.split.push(input); return { starless: touch(path.join(outDir, 'starless.xisf')), stars: touch(path.join(outDir, 'stars.xisf')) }; },
    readSteer: async () => reading,
    applyAdjustments: async (ctx, { from, outDir, adjustments }) => {
      calls.adjust.push({ from, adjustments });
      touch(path.join(outDir, 'starless.xisf'));
      if (adjustThrows) throw new Error('PixInsight said no');
      return { xisf: touch(path.join(outDir, 'image.xisf')), starless: path.join(outDir, 'starless.xisf'), stars: touch(path.join(outDir, 'stars.xisf')), notes: [] };
    },
    render: async (ctx, xisf, outDir, opts) => { calls.render.push({ xisf, centre: opts?.centre }); return { full: touch(path.join(outDir, 'full.jpg')), core: touch(path.join(outDir, 'core.jpg')), edge: touch(path.join(outDir, 'edge.jpg')) }; },
  } };
}

test('enqueue rejects discarded or unknown labels and empty words', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  set.candidates.find(c => c.label === 'C').status = 'discarded'; saveSteeringSet(set);
  assert.throws(() => enqueueSteer(set, { from: ['A'], words: '   ' }), /words/);
  assert.throws(() => enqueueSteer(set, { from: ['C'], words: 'x' }), /C is discarded/);
  assert.throws(() => enqueueSteer(set, { from: ['Q'], words: 'x' }), /no candidate Q/);
  assert.throws(() => enqueueSteer(set, { from: [], words: 'x' }), /from/);
  const j = enqueueSteer(set, { from: ['A'], words: 'more orange' });
  assert.equal(j.state, 'queued');
  assert.equal(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }).jobs.length, 1);
});

test('adjust route adds candidate D with the reading as its how', async () => {
  const f = fixture(), { deps, calls } = fakeDeps();
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'more orange' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  const D = set.candidates.find(c => c.label === 'D');
  assert.equal(D.kind, 'steer'); assert.equal(D.how, 'hue +8° towards orange'); assert.deepEqual(D.parents, ['A']); assert.equal(D.words, 'more orange');
  assert.equal(D.xisf, path.join(f.runDir, 'steer/D/image.xisf')); assert.ok(D.jpg.edge && D.starless && D.stars);
  assert.equal(set.jobs[0].state, 'done'); assert.equal(set.jobs[0].result, 'D');
  assert.deepEqual(calls.render[0].centre, [40, 30]);   // the run's target centre, as the finalists' crops
  assert.equal(calls.adjust[0].from.label, 'A'); assert.equal(calls.adjust[0].from.starless, path.join(f.runDir, 'steer/split/A/starless.xisf'));
  assert.equal(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }).candidates.find(c => c.label === 'D').how, 'hue +8° towards orange');
});

test('splits once and reuses the split; a steered image needs no split', async () => {
  const f = fixture(), { deps, calls } = fakeDeps();
  for (const w of ['one', 'two']) {
    const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: w });
    await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  }
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['D'], words: 'three' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(calls.split.length, 1);
  assert.deepEqual(set.candidates.filter(c => c.kind === 'steer').map(c => c.label), ['D', 'E', 'F']);
});

test('detail_colour splits both images it names', async () => {
  const f = fixture();
  const { deps, calls } = fakeDeps({ reading: { route: 'adjust', adjustments: [{ name: 'detail_colour', detail: 'B', colour: 'A' }], dropped: [], reason: '', summary: 'detail from B, colour from A' } });
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A', 'B'], words: "B's detail, A's colour" });
  await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(calls.split.length, 2);
});

test('bridge down -> job failed, set unchanged', async () => {
  const f = fixture(), { deps } = fakeDeps({ alive: false });
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'x' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(set.jobs[0].state, 'failed'); assert.match(set.jobs[0].error, /PixInsight is not running/);
  assert.deepEqual(set.candidates.map(c => c.label), ['A', 'B', 'C']);
  assert.ok(!fs.existsSync(path.join(f.runDir, 'steer/D')));
});

test('an adjustment error fails the job and removes the half-written folder', async () => {
  const f = fixture(), { deps } = fakeDeps({ adjustThrows: true });
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'x' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(set.jobs[0].state, 'failed'); assert.match(set.jobs[0].error, /PixInsight said no/);
  assert.ok(!fs.existsSync(path.join(f.runDir, 'steer/D')));
  assert.equal(set.candidates.length, 3);
});

test('agent route without agentSteer fails with a clear reason', async () => {
  const f = fixture(), { deps } = fakeDeps({ reading: { route: 'agent', adjustments: [], dropped: [], reason: 'local work', summary: 'agent: local work' } });
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'x' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(set.jobs[0].state, 'failed'); assert.match(set.jobs[0].error, /agent route is not available/);
});

test('a job that is not queued is not run again', async () => {
  const f = fixture(), { deps, calls } = fakeDeps();
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'x' });
  await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  await assert.rejects(runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps }), /is done, not queued/);
  assert.equal(calls.adjust.length, 1);
});

test('a steer queued or a discard made while another steer runs survives its commit (review C1, I3)', async () => {
  const f = fixture(), { deps } = fakeDeps();
  const j1 = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'more orange' });
  let j2 = null, labelMidRun = null;
  const inner = deps.applyAdjustments;
  deps.applyAdjustments = async (ctx, a) => {   // the editor acts while the pass runs
    const live = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
    j2 = enqueueSteer(live, { from: ['B'], words: 'brighter' });
    discardCandidate(live, 'C', 'too pink', {});
    labelMidRun = nextLabel(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }));
    return inner(ctx, a);
  };
  await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j1.id, runsDir: f.runsDir, deps });
  const disk = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  assert.equal(disk.jobs.find(j => j.id === j2.id)?.state, 'queued');
  assert.equal(disk.candidates.find(c => c.label === 'C').status, 'discarded');
  assert.equal(disk.candidates.find(c => c.label === 'D')?.kind, 'steer');
  assert.equal(labelMidRun, 'E', 'D is reserved while its steer runs');
});

// ---- no visible change (2026-12-15: IC1805 steer D lowered blue 1 % in the sky; the user saw A twice) ----
const AGENT = { route: 'agent', adjustments: [], dropped: [], reason: 'local work', summary: 'agent: local work' };
function agentDeps(change) {
  const { deps, calls } = fakeDeps({ reading: AGENT });
  calls.change = [];
  deps.agentSteer = async ({ outDir }) => ({ xisf: touch(path.join(outDir, 'image.xisf')), summary: 'agent steer: B pulled down in the sky; diagonal edge NOT fixed' });
  deps.visibleChange = async (ctx, a, b) => { calls.change.push([path.basename(a), path.basename(b)]); return change; };
  return { deps, calls };
}

test('isVisibleChange: a size change is visible; otherwise any 3x3 cell with a channel mean |d| >= 0.015', () => {
  const flat = (v) => Array.from({ length: 9 }, () => [0, 0, v]);
  assert.equal(isVisibleChange({ sizeChanged: true, cells: [] }), true);
  assert.equal(isVisibleChange({ sizeChanged: false, cells: flat(0.0105) }), false);   // steer D's top right
  const one = flat(0); one[2] = [0.016, 0, 0];
  assert.equal(isVisibleChange({ sizeChanged: false, cells: one }), true);
});

test('an agent steer with no visible change fails with its notes; no card, folder removed', async () => {
  const f = fixture(), { deps, calls } = agentDeps({ sizeChanged: false, cells: Array.from({ length: 9 }, () => [0, 0, 0.006]) });
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'top right has issues' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(set.jobs[0].state, 'failed');
  assert.match(set.jobs[0].error, /no visible change.*diagonal edge NOT fixed/);
  assert.deepEqual(calls.change, [['fin_A.xisf', 'image.xisf']]);
  assert.equal(set.candidates.length, 3);
  assert.ok(!fs.existsSync(path.join(f.runDir, 'steer/D')));
});

test('an agent steer that changes the image visibly is added', async () => {
  const f = fixture(), { deps } = agentDeps({ sizeChanged: true, cells: [] });
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'crop the edge' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(set.jobs[0].state, 'done');
  assert.equal(set.candidates.at(-1).label, 'D');
});

test('the fixed adjustments are not checked for a visible change (the user asked for exactly them)', async () => {
  const f = fixture(), { deps } = fakeDeps();
  let called = false; deps.visibleChange = async () => { called = true; return { sizeChanged: false, cells: [] }; };
  const j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'warmer' });
  const set = await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps });
  assert.equal(set.jobs[0].state, 'done'); assert.equal(called, false);
});

// 2026-12-15: renders into a folder that did not exist left PixInsight JPEG-write errors on the user's screen
test('renderCandidate makes its folder before PixInsight writes into it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rend-'));
  const xml = '<?xml version="1.0"?><xisf version="1.0"><Image geometry="200:100:3" sampleFormat="Float32"/></xisf>';
  const head = Buffer.alloc(16); head.write('XISF0100', 0); head.writeUInt32LE(Buffer.byteLength(xml), 8);
  const xisf = path.join(dir, 'a.xisf'); fs.writeFileSync(xisf, Buffer.concat([head, Buffer.from(xml)]));
  const outDir = path.join(dir, 'not', 'there', 'yet');
  let existed = null, listed = 0;
  const ctx = {
    listImages: async () => (listed++ ? [{ id: '__steer_render' }] : []),
    send: async () => ({ status: 'ok', outputs: { id: '__steer_render' } }),
    pjsr: async () => { if (existed === null) existed = fs.existsSync(outDir); throw new Error('stop here'); },
  };
  await assert.rejects(renderCandidate(ctx, xisf, outDir), /stop here/);
  assert.equal(existed, true);
});

test('a steered version gets the names of its run; without them it is as before', async () => {
  for (const [names, want] of [[async ({ runDir, xisf, jpg }) => { assert.ok(runDir && xisf.endsWith('image.xisf')); return touch(jpg); }, true], [async () => null, false], [undefined, false]]) {
    const f = fixture(), { deps } = fakeDeps(), j = enqueueSteer(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }), { from: ['A'], words: 'more orange' });
    const D = (await runSteerJob({ prefsDir: f.prefsDir, runId: RUN, jobId: j.id, runsDir: f.runsDir, deps: { ...deps, names } })).candidates.find(c => c.label === 'D'); assert.equal(!!D.jpg.names, want); assert.ok(D.jpg.full);
  }
});
