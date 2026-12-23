// Local preference store: taste text, the user's picks, the tournament run index and critic examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { preferencesDir, readTaste, appendPickRecords, readPicks, appendRunIndex, listTournamentRuns, thumbPathFor, selectExamples } from '../agents/llm/preferences.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-'));

test('preferencesDir: home default, PIXINSIGHT_PREFS_DIR overrides', () => {
  const saved = process.env.PIXINSIGHT_PREFS_DIR;
  delete process.env.PIXINSIGHT_PREFS_DIR;
  assert.equal(preferencesDir('/h'), '/h/.pixinsight-mcp/preferences');
  const dir = tmp();
  process.env.PIXINSIGHT_PREFS_DIR = dir;
  assert.equal(preferencesDir(), dir);
  if (saved === undefined) delete process.env.PIXINSIGHT_PREFS_DIR; else process.env.PIXINSIGHT_PREFS_DIR = saved;
});

test('taste is empty when absent and verbatim when present', () => {
  const dir = tmp();
  assert.equal(readTaste(dir), '');
  fs.writeFileSync(path.join(dir, 'taste.md'), 'vivid\n');
  assert.equal(readTaste(dir), 'vivid\n');
  assert.equal(readTaste(path.join(dir, 'missing')), '');
});

test('picks and run index round-trip; run index keeps the latest per run, newest first', () => {
  const dir = path.join(tmp(), 'nested');   // created on first write
  assert.deepEqual(readPicks(dir), []);
  assert.deepEqual(listTournamentRuns(dir), []);
  appendPickRecords(dir, [{ runId: 'r1' }, { runId: 'r1' }]);
  assert.equal(readPicks(dir).length, 2);
  appendRunIndex(dir, { runId: 'r1', ts: 1, finalistsJson: '/a' });
  appendRunIndex(dir, { runId: 'r2', ts: 2, finalistsJson: '/b' });
  appendRunIndex(dir, { runId: 'r1', ts: 3, finalistsJson: '/c' });
  assert.deepEqual(listTournamentRuns(dir).map(r => [r.runId, r.finalistsJson]), [['r1', '/c'], ['r2', '/b']]);
});

test('a torn last line in a jsonl file is skipped, not fatal', () => {
  const dir = tmp();
  appendPickRecords(dir, [{ runId: 'r1' }]);
  fs.appendFileSync(path.join(dir, 'picks.jsonl'), '{"runId":"r2"');
  assert.deepEqual(readPicks(dir).map(p => p.runId), ['r1']);
});

test('thumb path is <dir>/thumbs/<basename>.jpg', () => {
  assert.equal(thumbPathFor('/p', '/x/approved/galaxy/M33_9e130da3.xisf'), '/p/thumbs/M33_9e130da3.jpg');
});

// --- examples -------------------------------------------------------------------------------------------------
const entry = (id, classification, verdict = 'approved') => ({ id, path: `/approved/${classification}/${id}.xisf`, target: id.split('_')[0], classification, verdict });
const pick = (runId, target, classification, ts, chosen, over, note = '') =>
  ({ ts, runId, target, classification, chosen: { label: chosen[0], how: chosen[1], path: `/f/${chosen[0]}` }, over: { label: over[0], how: over[1], path: `/f/${over[0]}` }, note, criticPick: 'A' });

function fixture() {
  const dir = tmp();
  const approvedEntries = [
    entry('M51_aaaa1111', 'galaxy_spiral'),          // oldest galaxy, thumb
    entry('M101_bbbb2222', 'galaxy_spiral'),         // no thumb
    entry('IC1805_cccc3333', 'emission_nebula'),     // thumb
    entry('M33_dddd4444', 'galaxy_spiral', 'superseded'), // thumb but not approved
    entry('M33_eeee5555', 'galaxy_spiral'),          // newest galaxy, thumb
  ];
  fs.mkdirSync(path.join(dir, 'thumbs'), { recursive: true });
  for (const id of ['M51_aaaa1111', 'IC1805_cccc3333', 'M33_dddd4444', 'M33_eeee5555']) fs.writeFileSync(path.join(dir, 'thumbs', `${id}.jpg`), 'jpg');
  const picks = [
    pick('r1', 'M33', 'galaxy_spiral', 100, ['A', 'agent finish (ghs3)'], ['B', 'quick finish (seti)']),
    pick('r1', 'M33', 'galaxy_spiral', 100, ['A', 'agent finish (ghs3)'], ['C', 'bolder version of A']),
    pick('r2', 'M31', 'galaxy_spiral', 200, ['C', 'bolder version of A'], ['A', 'agent finish (ghs3)']),
    pick('r2', 'M31', 'galaxy_spiral', 200, ['C', 'bolder version of A'], ['B', 'quick finish (seti)']),
    pick('r1', 'M33', 'galaxy_spiral', 300, ['B', '3-pass GHS'], ['A', 'gentler'], 'too soft'),   // re-pick of r1
    pick('r1', 'M33', 'galaxy_spiral', 300, ['B', '3-pass GHS'], ['C', 'bolder version of A'], 'too soft'),
    pick('r3', 'IC1805', 'emission_nebula', 400, ['A', 'agent finish (seti)'], ['B', 'quick finish (mas)']),
  ];
  return { dir, approvedEntries, picks };
}

test('examples: same class first, newest first, only approved entries with a thumb, capped', () => {
  const { dir, approvedEntries, picks } = fixture();
  const ex = selectExamples({ dir, picks, approvedEntries, classification: 'galaxy_spiral' });
  assert.deepEqual(ex.images.map(i => i.path), [path.join(dir, 'thumbs', 'M33_eeee5555.jpg'), path.join(dir, 'thumbs', 'M51_aaaa1111.jpg')]);
  assert.ok(ex.images.every(i => i.classification === 'galaxy_spiral'));
  // a re-pick replaces the run's earlier pick: r1@100 is dropped, leaving 2 + 2 + 1 notes
  assert.equal(ex.notes.length, 5);
  assert.equal(ex.notes[0], 'M33 (galaxy_spiral): chose B (3-pass GHS) over A (gentler): too soft');
  assert.match(ex.notes[2], /^M31 \(galaxy_spiral\): chose C/);
  assert.match(ex.notes[4], /^IC1805 \(emission_nebula\)/);
  assert.equal(selectExamples({ dir, picks, approvedEntries, classification: 'galaxy_spiral', maxImages: 1, maxNotes: 2 }).notes.length, 2);
});

test('examples fall back to other classes when the class has none', () => {
  const { dir, approvedEntries, picks } = fixture();
  const ex = selectExamples({ dir, picks, approvedEntries, classification: 'planetary_nebula' });
  assert.equal(ex.images.length, 2);
  assert.equal(ex.notes.length, 5);
  assert.match(ex.notes[0], /^IC1805/);   // no same-class notes: newest first across classes
  assert.deepEqual(selectExamples({ dir, picks: [], approvedEntries: [], classification: 'x' }), { images: [], notes: [] });
});

test('one run gives the critic at most two notes, so a choice among five does not crowd out the others', () => {
  const pick = (runId, ts, over) => ({ runId, ts, target: runId, classification: 'g', chosen: { label: 'A', how: 'x' }, over: { label: over, how: 'y' } });
  const picks = [...['B', 'C', 'D', 'E'].map(l => pick('new', 2, l)), ...['B', 'C'].map(l => pick('old', 1, l))], { notes } = selectExamples({ dir: tmp(), picks, classification: 'g' });
  assert.deepEqual(notes.map(n => `${n.split(' ')[0]} ${n.match(/over (\w)/)[1]}`), ['new B', 'new C', 'old B', 'old C']);
});
