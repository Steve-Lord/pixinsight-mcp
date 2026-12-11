// Steering set (spec 2026-12-11-steering-design): candidates from a tournament run, discard with a reason, settle
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { appendRunIndex, readPicks } from '../agents/llm/preferences.mjs';
import { loadSteeringSet, saveSteeringSet, nextLabel, discardCandidate, settleRun, insideAllowed, openSteeringRunIds } from '../agents/llm/steering-set.mjs';

const RUN = 'run_2026-12-11_abcd1234';
const touch = (f, s = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steerset-'));
  const prefsDir = path.join(root, 'prefs'), runsDir = path.join(root, 'runs'), outputDir = path.join(root, 'out');
  const runDir = path.join(runsDir, RUN);
  const fin = (L) => ({ label: L, how: `how ${L}`, xisf: touch(path.join(outputDir, `M_abcd1234_finalist_${L}.xisf`)),
    png: touch(path.join(outputDir, `M_abcd1234_finalist_${L}.png`)),
    jpg: { full: touch(path.join(outputDir, `M_${L}_full.jpg`)), core: touch(path.join(outputDir, `M_${L}_core.jpg`)), edge: touch(path.join(outputDir, `M_${L}_edge.jpg`)) }, defects: [] });
  const finalistsJson = touch(path.join(outputDir, 'M_abcd1234_finalists.json'), JSON.stringify({
    version: 1, runId: RUN, target: 'M', classification: 'emission_nebula', criticPick: 'A', ranking: ['A', 'C', 'B'], verdicts: [], finalists: ['A', 'B', 'C'].map(fin) }));
  appendRunIndex(prefsDir, { runId: RUN, target: 'M', classification: 'emission_nebula', finalistsJson, ts: 1 });
  touch(path.join(runDir, 'prep/recipes/tournament.json'), JSON.stringify({ winner: 'mas', runnerUp: 'ghs3', ranking: ['mas', 'ghs3'] }));
  for (const r of ['mas', 'ghs3']) {
    touch(path.join(runDir, `prep/recipes/${r}/quick.xisf`)); touch(path.join(runDir, `prep/recipes/${r}/stretched.xisf`));
    touch(path.join(runDir, `prep/recipes/${r}/${r}.jpg`)); touch(path.join(runDir, `prep/recipes/${r}/${r}_crop.jpg`));
  }
  touch(path.join(runDir, 'giga_orchestrator/variant_01/image.xisf')); touch(path.join(runDir, 'giga_orchestrator/variant_01/preview.jpg'));
  return { root, prefsDir, runsDir, runDir, outputDir, finalistsJson };
}

test('builds the set from finalists and the recipe stage', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  assert.deepEqual(set.candidates.map(c => c.label), ['A', 'B', 'C', 'R-mas', 'R-ghs3']);
  const r = set.candidates.find(c => c.label === 'R-ghs3');
  assert.equal(r.kind, 'recipe'); assert.equal(r.jpg.edge, undefined);
  assert.equal(r.xisf, path.join(f.runDir, 'prep/recipes/ghs3/quick.xisf'));
  assert.equal(set.state, 'open'); assert.equal(set.outputDir, f.outputDir); assert.equal(set.runDir, f.runDir);
  assert.ok(fs.existsSync(path.join(f.runDir, 'steering.json')));
  set.candidates[0].how = 'changed'; saveSteeringSet(set);
  assert.equal(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }).candidates[0].how, 'changed');   // reads the saved file
});

test('unknown run throws', () => {
  const f = fixture();
  assert.throws(() => loadSteeringSet(f.prefsDir, 'run_x', { runsDir: f.runsDir }), /no tournament run/);
});

test('nextLabel skips used letters', () => {
  assert.equal(nextLabel({ candidates: ['A', 'B', 'C', 'D', 'R-mas'].map(label => ({ label })) }), 'E');
  assert.equal(nextLabel({ candidates: ['A', 'B', 'C'].map(label => ({ label })) }), 'D');
});

test('discard needs a reason and deletes only XISF files', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const c = set.candidates.find(x => x.label === 'C');
  c.starless = touch(path.join(f.runDir, 'steer/split/C/starless.xisf')); c.stars = touch(path.join(f.runDir, 'steer/split/C/stars.xisf'));
  assert.throws(() => discardCandidate(set, 'C', '  ', { prefsDir: f.prefsDir }), /reason/);
  const r = discardCandidate(set, 'C', 'too pink', { prefsDir: f.prefsDir });
  assert.deepEqual(r.deleted.sort(), [c.xisf, c.starless, c.stars].sort());
  assert.ok(!fs.existsSync(c.xisf)); assert.ok(fs.existsSync(c.jpg.full));
  assert.equal(c.status, 'discarded'); assert.equal(c.discardReason, 'too pink');
  const rec = readPicks(f.prefsDir).at(-1);
  assert.equal(rec.kind, 'discard'); assert.equal(rec.label, 'C'); assert.equal(rec.reason, 'too pink'); assert.equal(rec.runId, RUN);
  assert.equal(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }).candidates.find(x => x.label === 'C').status, 'discarded');
  assert.throws(() => discardCandidate(set, 'C', 'again', { prefsDir: f.prefsDir }), /already discarded/);
  assert.throws(() => discardCandidate(set, 'Z', 'x', { prefsDir: f.prefsDir }), /no candidate Z/);
});

test('discard refuses the final and a candidate a queued steer starts from', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  set.jobs.push({ id: 'j1', from: ['R-mas', 'A'], words: 'x', state: 'queued', ts: 1 });
  assert.throws(() => discardCandidate(set, 'A', 'bad', { prefsDir: f.prefsDir }), /still queued/);
  set.candidates.find(c => c.label === 'B').status = 'final';
  assert.throws(() => discardCandidate(set, 'B', 'bad', { prefsDir: f.prefsDir }), /final/);
});

test('paths outside the run and output folders are never deleted', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const elsewhere = touch(path.join(f.root, 'elsewhere', 'precious.xisf'));
  set.candidates.find(c => c.label === 'B').xisf = elsewhere;
  const r = discardCandidate(set, 'B', 'dull', { prefsDir: f.prefsDir });
  assert.deepEqual(r.skipped, [elsewhere]); assert.ok(fs.existsSync(elsewhere));
  assert.equal(insideAllowed(set, path.join(f.runDir, 'a/../../x.xisf')), false);
  assert.equal(insideAllowed(set, path.join(f.outputDir, 'y.xisf')), true);
});

test('settle exports the final, keeps JPEGs, deletes other working XISF', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const calls = [];
  const r = settleRun(set, 'B', { prefsDir: f.prefsDir, applyPick: (a) => { calls.push(a); return { exported: 'x' }; } });
  assert.deepEqual(calls.map(c => [c.finalistsJson, c.pick]), [[f.finalistsJson, 'B']]);
  const B = set.candidates.find(c => c.label === 'B');
  assert.ok(fs.existsSync(B.xisf)); assert.equal(B.status, 'final'); assert.equal(set.state, 'settled'); assert.equal(set.finalLabel, 'B');
  for (const L of ['A', 'C']) { const c = set.candidates.find(x => x.label === L); assert.ok(!fs.existsSync(c.xisf)); assert.ok(fs.existsSync(c.jpg.full)); }
  for (const p of ['giga_orchestrator/variant_01/image.xisf', 'prep/recipes/mas/quick.xisf', 'prep/recipes/mas/stretched.xisf', 'prep/recipes/ghs3/stretched.xisf']) assert.ok(!fs.existsSync(path.join(f.runDir, p)), p);
  assert.ok(fs.existsSync(path.join(f.runDir, 'giga_orchestrator/variant_01/preview.jpg')));
  assert.ok(fs.existsSync(path.join(f.runDir, 'prep/recipes/mas/mas.jpg')));
  assert.ok(r.deleted.length >= 6);
  assert.throws(() => settleRun(set, 'A', { prefsDir: f.prefsDir, applyPick: () => ({}) }), /already settled/);
});

test('settling on a steered image copies it and records its words', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const xisf = touch(path.join(f.runDir, 'steer/D/image.xisf'), 'steered');
  set.candidates.push({ label: 'D', kind: 'steer', how: 'hue +8° towards orange', xisf, jpg: { full: touch(path.join(f.runDir, 'steer/D/full.jpg')) }, parents: ['A'], words: 'more orange', status: 'live' });
  settleRun(set, 'D', { prefsDir: f.prefsDir, applyPick: () => { throw new Error('not for steered images'); } });
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'M_giga.xisf'), 'utf8'), 'steered');
  assert.ok(fs.existsSync(xisf));
  const rec = readPicks(f.prefsDir).at(-1);
  assert.equal(rec.kind, 'steer-final'); assert.equal(rec.words, 'more orange'); assert.equal(rec.label, 'D');
});

test('openSteeringRunIds lists open sets with steering begun', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  assert.deepEqual([...openSteeringRunIds(f.runsDir)], []);   // only looked at: not protected
  set.jobs.push({ id: 'j1', from: ['A'], words: 'x', state: 'done', ts: 1 }); saveSteeringSet(set);
  assert.deepEqual([...openSteeringRunIds(f.runsDir)], [RUN]);
  set.state = 'settled'; saveSteeringSet(set);
  assert.deepEqual([...openSteeringRunIds(f.runsDir)], []);
  assert.deepEqual([...openSteeringRunIds(path.join(f.root, 'missing'))], []);
});
