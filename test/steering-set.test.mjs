// Steering set (spec 2026-12-11-steering-design): candidates from a tournament run, discard with a reason, settle
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { appendRunIndex, readPicks } from '../agents/llm/preferences.mjs';
import { loadSteeringSet, saveSteeringSet, updateSteeringSet, nextLabel, discardCandidate, settleRun, insideAllowed, openSteeringRunIds } from '../agents/llm/steering-set.mjs';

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

test("lists the GHS round's variants and takes recipe paths from tournament.json", () => {
  const f = fixture();
  const rec = (r) => ({ stretchedXisf: touch(path.join(f.runDir, `prep/recipes/${r}/stretched.xisf`)), quickXisf: touch(path.join(f.runDir, `prep/recipes/${r}/quick.xisf`)),
    overview: touch(path.join(f.runDir, `prep/recipes/${r}/${r}.jpg`)), crop: touch(path.join(f.runDir, `prep/recipes/${r}/${r}_crop.jpg`)) });
  const faint = rec('ghs-faint'), fixed = rec('ghs-fixed'), body = rec('ghs-body'), mas = rec('mas'), seti = rec('seti');
  fs.rmSync(path.join(f.runDir, 'prep/recipes/ghs3'), { recursive: true });
  touch(path.join(f.runDir, 'prep/recipes/tournament.json'), JSON.stringify({ winner: 'mas', runnerUp: 'ghs3', ranking: ['mas', 'ghs3', 'seti'],
    candidates: { mas, seti, ghs3: { ...faint, applied: { variant: 'ghs-faint' } } },
    subRounds: { ghs3: { winner: 'ghs-faint', ranking: ['ghs-faint', 'ghs-fixed', 'ghs-body'], candidates: { 'ghs-faint': faint, 'ghs-fixed': fixed, 'ghs-body': body } } } }));
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  assert.deepEqual(set.candidates.filter(c => c.kind === 'recipe').map(c => c.label), ['R-mas', 'R-ghs3', 'R-seti', 'R-ghs-fixed', 'R-ghs-body']);
  const g = set.candidates.find(c => c.label === 'R-ghs3');
  assert.equal(g.xisf, faint.quickXisf);
  assert.equal(g.jpg.full, faint.overview); assert.equal(g.jpg.core, faint.crop);
  assert.match(g.how, /ghs-faint/);
  assert.match(set.candidates.find(c => c.label === 'R-ghs-body').how, /lost the GHS round to ghs-faint/);
  assert.equal(set.candidates.find(c => c.label === 'R-ghs-fixed').xisf, fixed.quickXisf);
});

test('an older tournament.json without subRounds builds as before', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const recs = set.candidates.filter(c => c.kind === 'recipe');
  assert.deepEqual(recs.map(c => c.label), ['R-mas', 'R-ghs3']);
  for (const r of ['mas', 'ghs3']) {
    const c = recs.find(x => x.label === `R-${r}`);
    assert.equal(c.xisf, path.join(f.runDir, `prep/recipes/${r}/quick.xisf`));
    assert.deepEqual(c.jpg, { full: path.join(f.runDir, `prep/recipes/${r}/${r}.jpg`), core: path.join(f.runDir, `prep/recipes/${r}/${r}_crop.jpg`) });
    assert.equal(c.how, `prep's quick finish (${r})`);
  }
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
  saveSteeringSet(set);
  assert.throws(() => discardCandidate(set, 'C', '  ', { prefsDir: f.prefsDir }), /reason/);
  const r = discardCandidate(set, 'C', 'too pink', { prefsDir: f.prefsDir });
  assert.deepEqual(r.deleted.sort(), [c.xisf, c.starless, c.stars].sort());
  assert.ok(!fs.existsSync(c.xisf)); assert.ok(fs.existsSync(c.jpg.full));
  const c2 = set.candidates.find(x => x.label === 'C');   // the caller's copy is refreshed from disk
  assert.equal(c2.status, 'discarded'); assert.equal(c2.discardReason, 'too pink');
  const rec = readPicks(f.prefsDir).at(-1);
  assert.equal(rec.kind, 'discard'); assert.equal(rec.label, 'C'); assert.equal(rec.reason, 'too pink'); assert.equal(rec.runId, RUN);
  assert.equal(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }).candidates.find(x => x.label === 'C').status, 'discarded');
  assert.throws(() => discardCandidate(set, 'C', 'again', { prefsDir: f.prefsDir }), /already discarded/);
  assert.throws(() => discardCandidate(set, 'Z', 'x', { prefsDir: f.prefsDir }), /no candidate Z/);
});

test('discard refuses the final and a candidate a queued steer starts from', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  set.jobs.push({ id: 'j1', from: ['R-mas', 'A'], words: 'x', state: 'queued', ts: 1 }); saveSteeringSet(set);
  assert.throws(() => discardCandidate(set, 'A', 'bad', { prefsDir: f.prefsDir }), /still queued/);
  set.candidates.find(c => c.label === 'B').status = 'final'; saveSteeringSet(set);
  assert.throws(() => discardCandidate(set, 'B', 'bad', { prefsDir: f.prefsDir }), /final/);
});

test('paths outside the run and output folders are never deleted', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const elsewhere = touch(path.join(f.root, 'elsewhere', 'precious.xisf'));
  set.candidates.find(c => c.label === 'B').xisf = elsewhere; saveSteeringSet(set);   // a tampered set on disk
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
  saveSteeringSet(set);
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

test('a stale copy of the set never undoes a newer write (review C1)', () => {
  const f = fixture();
  const stale = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const other = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  discardCandidate(other, 'C', 'too pink', { prefsDir: f.prefsDir });
  updateSteeringSet(stale, (s) => { s.jobs.push({ id: 'j1', from: ['A'], words: 'w', state: 'queued', ts: 1 }); });
  discardCandidate(stale, 'B', 'too dim', { prefsDir: f.prefsDir });
  const disk = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  assert.equal(disk.candidates.find(c => c.label === 'C').status, 'discarded');
  assert.equal(disk.candidates.find(c => c.label === 'B').status, 'discarded');
  assert.deepEqual(disk.jobs.map(j => j.id), ['j1']);
  assert.equal(stale.candidates.find(c => c.label === 'C').status, 'discarded', 'the caller\'s copy is refreshed');
  assert.ok(!fs.existsSync(path.join(f.runDir, 'steering.json.lock')));
});

test('labels reserved by running steers are not handed out again (review I3)', () => {
  const set = { candidates: ['A', 'B', 'C'].map(label => ({ label })), jobs: [{ state: 'working', label: 'D' }, { state: 'failed', label: 'E' }] };
  assert.equal(nextLabel(set), 'E');
});

test('discard refuses an image a running steer reads as detail or colour (review M3)', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  updateSteeringSet(set, (s) => { s.jobs.push({ id: 'j1', from: ['A'], uses: ['A', 'R-ghs3'], words: 'w', state: 'working', ts: 1 }); });
  assert.throws(() => discardCandidate(set, 'R-ghs3', 'noisy', { prefsDir: f.prefsDir }), /still working/);
});

test('settling on a finalist asks the pick to skip discarded finalists (review I2)', () => {
  const f = fixture();
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  discardCandidate(set, 'A', 'too noisy', { prefsDir: f.prefsDir });
  const calls = [];
  settleRun(set, 'B', { prefsDir: f.prefsDir, applyPick: (a) => { calls.push(a); return { exported: 'x' }; } });
  assert.equal(calls[0].skipMissing, true);
});

test('settling on a steered image keeps the earlier export and leaves a viewable JPEG (review I5)', () => {
  const f = fixture();
  touch(path.join(f.outputDir, 'M_giga.xisf'), 'newer run'); touch(path.join(f.outputDir, 'M_giga.png'), 'png');
  touch(path.join(f.outputDir, 'M_giga_previous.xisf'), 'oldest');
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const xisf = touch(path.join(f.runDir, 'steer/D/image.xisf'), 'steered');
  updateSteeringSet(set, (s) => { s.candidates.push({ label: 'D', kind: 'steer', how: 'h', xisf, jpg: { full: touch(path.join(f.runDir, 'steer/D/full.jpg'), 'jpeg') }, parents: ['A'], words: 'w', status: 'live' }); });
  const r = settleRun(set, 'D', { prefsDir: f.prefsDir, applyPick: () => { throw new Error('no'); } });
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'M_giga.xisf'), 'utf8'), 'steered');
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'M_giga.jpg'), 'utf8'), 'jpeg');
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'M_giga_previous.xisf'), 'utf8'), 'oldest', 'an older backup is not overwritten');
  const kept = r.exported.previous;
  assert.ok(kept && fs.readFileSync(kept.xisf, 'utf8') === 'newer run' && fs.existsSync(kept.png), JSON.stringify(r.exported));
});

test('settling on a steer of a starless deliverable moves the starred export too', () => {
  const f = fixture();
  touch(path.join(f.outputDir, 'M_giga_RGBstars.xisf'), 'critic'); touch(path.join(f.outputDir, 'M_giga_RGBstars.jpg'), 'critic-jpg');
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir });
  const xisf = touch(path.join(f.runDir, 'steer/D/image.xisf'), 'steered');
  set.candidates.push({ label: 'D', kind: 'steer', how: 'x', xisf, jpg: { full: touch(path.join(f.runDir, 'steer/D/full.jpg'), 'steered-jpg') }, parents: ['A'], words: 'x', status: 'live' });
  saveSteeringSet(set);
  settleRun(set, 'D', { prefsDir: f.prefsDir, applyPick: () => { throw new Error('not for steered images'); } });
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'M_giga_RGBstars.xisf'), 'utf8'), 'steered');
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'M_giga_RGBstars.jpg'), 'utf8'), 'steered-jpg');
});

test('a run without AI: its own config, no copy of a picture that is only stretched, the star layer goes when it is settled', () => {
  const f = fixture(), rec = JSON.parse(fs.readFileSync(f.finalistsJson, 'utf8')), stars = touch(path.join(f.runDir, 'prep/stars_linear.xisf')), config = touch(path.join(f.root, 'c.json'), '{}');
  Object.assign(rec, { noAi: true, criticPick: null, ranking: [], configPath: config }); rec.finalists[0] = { ...rec.finalists[0], stretch: 'mas', finished: false }; rec.finalists[1] = { ...rec.finalists[1], stretch: 'ghs-faint', finished: true }; fs.writeFileSync(f.finalistsJson, JSON.stringify(rec));
  touch(path.join(f.runDir, 'prep/recipes/tournament.json'), JSON.stringify({ ranking: ['ghs3', 'mas'], candidates: { ghs3: { applied: { variant: 'ghs-faint' } } } }));
  const set = loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }); assert.deepEqual(set.candidates.map(c => c.label), ['A', 'B', 'C', 'R-ghs3']); assert.equal(set.configPath, config);
  const r = settleRun(set, 'A', { prefsDir: f.prefsDir, applyPick: () => ({ exported: 'x' }) }); assert.ok(r.deleted.includes(stars)); assert.equal(fs.existsSync(stars), false);
});

test('in a run without AI no stretch lost to another', () => {
  const f = fixture(), rec = JSON.parse(fs.readFileSync(f.finalistsJson, 'utf8')); fs.writeFileSync(f.finalistsJson, JSON.stringify({ ...rec, noAi: true }));
  for (const v of ['ghs-faint', 'ghs-body']) touch(path.join(f.runDir, `prep/recipes/${v}/quick.xisf`));
  touch(path.join(f.runDir, 'prep/recipes/tournament.json'), JSON.stringify({ ranking: ['mas'], subRounds: { ghs3: { winner: 'ghs-faint', ranking: ['ghs-faint', 'ghs-body'] } } }));
  assert.equal(loadSteeringSet(f.prefsDir, RUN, { runsDir: f.runsDir }).candidates.find(c => c.label === 'R-ghs-body').how, "prep's quick finish (ghs-body)");
});
