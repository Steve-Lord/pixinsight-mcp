// Editor steering API and queue (spec 2026-12-11-steering-design "Picker changes", "Where it runs")
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { appendRunIndex } from '../agents/llm/preferences.mjs';
import { loadSteeringSet, saveSteeringSet } from '../agents/llm/steering-set.mjs';
import { steeringView, resolveSteeringImage, steerRequest, discardRequest, settleRequest, createQueue, isJsonRequest } from '../editor/steering-api.mjs';

const RUN = 'run_2026-12-11_abcd1234';
const touch = (f, s = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steerapi-'));
  const prefsDir = path.join(root, 'prefs'), runsDir = path.join(root, 'runs'), outputDir = path.join(root, 'out');
  const fin = (L) => ({ label: L, how: `how ${L}`, xisf: touch(path.join(outputDir, `fin_${L}.xisf`)),
    jpg: { full: touch(path.join(outputDir, `${L}_full.jpg`)), core: touch(path.join(outputDir, `${L}_core.jpg`)), edge: touch(path.join(outputDir, `${L}_edge.jpg`)) }, defects: [] });
  const finalistsJson = touch(path.join(outputDir, 'fin.json'), JSON.stringify({ runId: RUN, target: 'M', classification: 'emission_nebula', criticPick: 'A', verdicts: [], finalists: ['A', 'B', 'C'].map(fin) }));
  appendRunIndex(prefsDir, { runId: RUN, target: 'M', classification: 'emission_nebula', finalistsJson, ts: 1 });
  const rd = path.join(runsDir, RUN, 'prep/recipes');
  touch(path.join(rd, 'tournament.json'), JSON.stringify({ ranking: ['ghs3'] }));
  touch(path.join(rd, 'ghs3/quick.xisf')); touch(path.join(rd, 'ghs3/ghs3.jpg')); touch(path.join(rd, 'ghs3/ghs3_crop.jpg'));
  return { root, prefsDir, runsDir, outputDir, opts: { runsDir } };
}

test('view groups and orders candidates', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, f.opts);
  set.candidates.push({ label: 'D', kind: 'steer', how: 'hue +5°', xisf: 'x', jpg: { full: 'f' }, parents: ['A'], words: 'w', status: 'live' });
  set.candidates.find(c => c.label === 'C').status = 'discarded'; set.candidates.find(c => c.label === 'C').discardReason = 'too pink';
  saveSteeringSet(set);
  const v = steeringView(f.prefsDir, RUN, f.opts);
  assert.deepEqual(v.groups.map(g => [g.name, g.candidates.map(c => c.label)]), [['Recipe stage', ['R-ghs3']], ['Finalists', ['A', 'B']], ['Steered', ['D']]]);
  assert.deepEqual(v.discarded, [{ label: 'C', how: 'how C', reason: 'too pink' }]);
  assert.deepEqual(v.groups[0].candidates[0].kinds, ['full', 'core']);
  assert.equal(v.groups[2].candidates[0].words, 'w');
  assert.equal(v.criticPick, 'A'); assert.equal(v.state, 'open');
  assert.equal(steeringView(f.prefsDir, 'run_nope', f.opts), null);
});

test('image route serves only listed JPEGs', () => {
  const f = fixture();
  assert.equal(resolveSteeringImage(f.prefsDir, RUN, 'A', 'core', f.opts), path.join(f.outputDir, 'A_core.jpg'));
  assert.equal(resolveSteeringImage(f.prefsDir, RUN, 'R-ghs3', 'edge', f.opts), null);
  assert.equal(resolveSteeringImage(f.prefsDir, RUN, 'A', 'xisf', f.opts), null);
  assert.equal(resolveSteeringImage(f.prefsDir, RUN, '../A', 'full', f.opts), null);
  assert.equal(resolveSteeringImage(f.prefsDir, 'run_nope', 'A', 'full', f.opts), null);
});

test('steer, discard and settle status codes', () => {
  const f = fixture(), queued = [];
  const queue = { enqueue: (runId, jobId) => queued.push([runId, jobId]) };
  assert.equal(steerRequest(f.prefsDir, null, { ...f.opts, queue }).status, 400);
  assert.equal(steerRequest(f.prefsDir, { runId: 'run_nope', from: ['A'], words: 'x' }, { ...f.opts, queue }).status, 404);
  assert.equal(steerRequest(f.prefsDir, { runId: RUN, from: ['Q'], words: 'x' }, { ...f.opts, queue }).status, 404);
  assert.equal(steerRequest(f.prefsDir, { runId: RUN, from: ['A'], words: ' ' }, { ...f.opts, queue }).status, 400);
  const ok = steerRequest(f.prefsDir, { runId: RUN, from: ['A'], words: 'more orange' }, { ...f.opts, queue });
  assert.equal(ok.status, 200); assert.deepEqual(queued, [[RUN, ok.json.job.id]]);
  assert.equal(discardRequest(f.prefsDir, { runId: RUN, label: 'B' }, f.opts).status, 400);
  assert.equal(discardRequest(f.prefsDir, { runId: RUN, label: 'A', reason: 'x' }, f.opts).status, 409);   // a queued steer starts from A
  assert.equal(discardRequest(f.prefsDir, { runId: RUN, label: 'Z', reason: 'x' }, f.opts).status, 404);
  assert.equal(discardRequest(f.prefsDir, { runId: RUN, label: 'B', reason: 'dull' }, f.opts).status, 200);
  assert.equal(settleRequest(f.prefsDir, { runId: RUN, label: 'A' }, { ...f.opts, applyPick: () => ({}) }).status, 409);   // a steer is queued
  const set = loadSteeringSet(f.prefsDir, RUN, f.opts); set.jobs[0].state = 'done'; saveSteeringSet(set);
  assert.equal(settleRequest(f.prefsDir, { runId: RUN }, { ...f.opts, applyPick: () => ({}) }).status, 400);
  assert.equal(settleRequest(f.prefsDir, { runId: RUN, label: 'A' }, { ...f.opts, applyPick: () => ({ exported: 'e' }) }).status, 200);
  assert.equal(settleRequest(f.prefsDir, { runId: RUN, label: 'A' }, { ...f.opts, applyPick: () => ({}) }).status, 409);   // already settled
});

test('queue runs one job at a time', async () => {
  const started = [], finish = [];
  const q = createQueue({ run: (runId, jobId) => { started.push(jobId); return new Promise(r => finish.push(r)); } });
  q.enqueue('r', 'j1'); q.enqueue('r', 'j2');
  await new Promise(r => setImmediate(r));
  assert.deepEqual(started, ['j1']); assert.equal(q.size(), 2);
  finish[0](); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.deepEqual(started, ['j1', 'j2']);
  finish[1](); await q.idle();
  assert.equal(q.size(), 0);
});

test('recover requeues queued jobs and fails working ones', async () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, f.opts);
  set.jobs.push({ id: 'jq', from: ['A'], words: 'a', state: 'queued', ts: 1 }, { id: 'jw', from: ['A'], words: 'b', state: 'working', ts: 2 }, { id: 'jd', from: ['A'], words: 'c', state: 'done', ts: 3 });
  saveSteeringSet(set);
  const started = [];
  const q = createQueue({ prefsDir: f.prefsDir, runsDir: f.runsDir, run: async (runId, jobId) => { started.push(jobId); } });
  q.recover(); await q.idle();
  assert.deepEqual(started, ['jq']);
  const after = loadSteeringSet(f.prefsDir, RUN, f.opts);
  assert.equal(after.jobs.find(j => j.id === 'jw').state, 'failed'); assert.match(after.jobs.find(j => j.id === 'jw').error, /editor restarted/);
});

test('a steer process that ends without finishing its job marks it failed (review I1)', async () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, f.opts);
  set.jobs.push({ id: 'jx', from: ['A'], words: 'a', state: 'queued', ts: 1 }); saveSteeringSet(set);
  const q = createQueue({ prefsDir: f.prefsDir, runsDir: f.runsDir, run: async () => 1 });
  q.enqueue(RUN, 'jx'); await q.idle();
  const j = loadSteeringSet(f.prefsDir, RUN, f.opts).jobs.find(x => x.id === 'jx');
  assert.equal(j.state, 'failed'); assert.match(j.error, /exit 1/);
});

test('the queue waits while a pipeline run uses PixInsight, and says when it is busy (review I4)', async () => {
  let free = false; const started = [];
  const q = createQueue({ run: async (r, j) => { started.push(j); }, canRun: () => free, waitMs: 5 });
  assert.equal(q.busy(), false);
  q.enqueue('r', 'j1');
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(started, []); assert.equal(q.busy(), true);
  free = true; await q.idle();
  assert.deepEqual(started, ['j1']); assert.equal(q.busy(), false);
});

test('destructive routes accept JSON bodies only (review M2: no cross-site form posts)', () => {
  assert.equal(isJsonRequest('application/json'), true);
  assert.equal(isJsonRequest('application/json; charset=utf-8'), true);
  for (const t of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', undefined, '']) assert.equal(isJsonRequest(t), false, String(t));
});

test('the view of a run without AI says so and names no critic', () => {
  const f = fixture(), file = path.join(f.outputDir, 'fin.json'); assert.equal(steeringView(f.prefsDir, RUN, f.opts).noAi, false);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), noAi: true, criticPick: null })); const v = steeringView(f.prefsDir, RUN, f.opts); assert.equal(v.noAi, true); assert.equal(v.criticPick, null);
  assert.deepEqual(v.groups.map(g => g.name), ['Finalists', 'Recipe stage']);   // the finished pictures first: they are what the user chooses from
});

test('the labelled copy: listed and served only while its file exists', () => {
  const f = fixture(), set = loadSteeringSet(f.prefsDir, RUN, f.opts), file = path.join(f.outputDir, 'A_names.jpg'); set.candidates.find(c => c.label === 'A').jpg.names = file; saveSteeringSet(set);
  const kinds = () => steeringView(f.prefsDir, RUN, f.opts).groups[1].candidates[0].kinds; assert.ok(!kinds().includes('names')); assert.equal(resolveSteeringImage(f.prefsDir, RUN, 'A', 'names', f.opts), null);
  fs.writeFileSync(file, 'x'); assert.ok(kinds().includes('names')); assert.equal(resolveSteeringImage(f.prefsDir, RUN, 'A', 'names', f.opts), file);
});
