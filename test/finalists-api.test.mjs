// Picker page API: run list, image route limited to the run's own finalist JPEGs, pick submission.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listRuns, resolveImage, submitPick } from '../editor/finalists-api.mjs';
import { appendRunIndex } from '../agents/llm/preferences.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'finapi-'));
  const prefsDir = path.join(root, 'prefs'), out = path.join(root, 'out');
  fs.mkdirSync(out, { recursive: true });
  const finalists = ['A', 'B', 'C'].map(L => {
    const jpg = {};
    for (const k of ['full', 'core', 'edge']) { jpg[k] = path.join(out, `M33_finalist_${L}_${k}.jpg`); fs.writeFileSync(jpg[k], `${L}${k}`); }
    return { label: L, how: `how ${L}`, xisf: path.join(out, `M33_finalist_${L}.xisf`), png: '', jpg, thumb: '', defects: L === 'C' ? ['saturation'] : [] };
  });
  const fin = { version: 1, runId: 'run_x', target: 'M33', classification: 'galaxy_spiral', criticPick: 'B', ranking: ['B', 'A', 'C'],
    verdicts: [{ a: 'A', b: 'B', winner: 'B', confidence: 'high', reasons: ['cleaner sky', 'stronger arms'] }, { a: 'A', b: 'C', winner: 'tie', confidence: 'low', reasons: [] }], finalists };
  const finalistsJson = path.join(out, 'M33_finalists.json');
  fs.writeFileSync(finalistsJson, JSON.stringify(fin));
  appendRunIndex(prefsDir, { runId: 'run_x', target: 'M33', classification: 'galaxy_spiral', finalistsJson, ts: 5 });
  return { prefsDir, fin, finalistsJson, out };
}

test('listRuns summarises each run for the page', () => {
  const { prefsDir } = fixture();
  const [r] = listRuns(prefsDir);
  assert.equal(r.runId, 'run_x'); assert.equal(r.target, 'M33'); assert.equal(r.criticPick, 'B'); assert.equal(r.userPick, null); assert.equal(r.ts, 5);
  assert.deepEqual(r.finalists, [{ label: 'A', how: 'how A', defects: [] }, { label: 'B', how: 'how B', defects: [] }, { label: 'C', how: 'how C', defects: ['saturation'] }]);
  assert.deepEqual(r.reasons, ['A vs B: B preferred (high): cleaner sky; stronger arms', 'A vs C: tie (low)']);
});

test('a run whose finalists.json is gone is left out', () => {
  const { prefsDir, finalistsJson } = fixture();
  fs.rmSync(finalistsJson);
  assert.deepEqual(listRuns(prefsDir), []);
});

test('image route serves only files listed in finalists.json', () => {
  const { prefsDir, fin } = fixture();
  assert.equal(resolveImage(prefsDir, 'run_x', 'A', 'full'), fin.finalists[0].jpg.full);
  assert.equal(resolveImage(prefsDir, 'run_x', 'C', 'edge'), fin.finalists[2].jpg.edge);
  assert.equal(resolveImage(prefsDir, 'run_x', 'A', '../../etc/passwd'), null);
  assert.equal(resolveImage(prefsDir, 'run_x', 'A', 'xisf'), null);
  assert.equal(resolveImage(prefsDir, 'run_nope', 'A', 'full'), null);
  assert.equal(resolveImage(prefsDir, 'run_x', 'Z', 'full'), null);
  fs.rmSync(fin.finalists[1].jpg.core);
  assert.equal(resolveImage(prefsDir, 'run_x', 'B', 'core'), null);
});

test('submitPick validates and calls applyPick', () => {
  const { prefsDir, finalistsJson } = fixture();
  const calls = [];
  const deps = { applyPick: (a) => { calls.push(a); return { exported: '/o/M33_giga.xisf', criticCopy: null, records: 2, approved: null }; } };
  assert.equal(submitPick(prefsDir, { runId: 'run_x', pick: 'Z' }, deps).status, 400);
  assert.equal(submitPick(prefsDir, { runId: 'run_nope', pick: 'A' }, deps).status, 404);
  assert.equal(submitPick(prefsDir, null, deps).status, 400);
  assert.equal(calls.length, 0);
  const r = submitPick(prefsDir, { runId: 'run_x', pick: 'A', note: 'punchier', approve: true }, deps);
  assert.equal(r.status, 200); assert.equal(r.json.records, 2);
  assert.deepEqual(calls, [{ finalistsJson, pick: 'A', note: 'punchier', approve: true, prefsDir }]);
  const failing = { applyPick: () => { throw new Error('disk full'); } };
  const e = submitPick(prefsDir, { runId: 'run_x', pick: 'A' }, failing);
  assert.equal(e.status, 500); assert.match(e.json.error, /disk full/);
});

test('a run index entry pointing at another run\'s finalists.json is ignored', () => {
  const { prefsDir, finalistsJson } = fixture();
  appendRunIndex(prefsDir, { runId: 'run_y', target: 'M33', classification: 'galaxy_spiral', finalistsJson, ts: 9 });
  assert.equal(resolveImage(prefsDir, 'run_y', 'A', 'full'), null);
  assert.equal(submitPick(prefsDir, { runId: 'run_y', pick: 'A' }, { applyPick: () => ({}) }).status, 404);
  assert.deepEqual(listRuns(prefsDir).map(r => r.runId), ['run_x']);
});
