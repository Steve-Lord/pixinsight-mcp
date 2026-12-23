// The user's pick among the three finalists: swap the export, keep the critic's copy, record preferences, approve.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { applyPick, findFinalists } from '../agents/llm/pick.mjs';
import { approveImage } from '../agents/llm/approve.mjs';
import { readPicks, thumbPathFor, appendRunIndex } from '../agents/llm/preferences.mjs';

const read = (f) => fs.readFileSync(f, 'utf8');

function setup({ criticPick = 'B' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-'));
  const out = path.join(root, 'out'), prefsDir = path.join(root, 'prefs'), approvedDir = path.join(root, 'approved');
  const registryPath = path.join(root, 'approved-images.json');
  fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(path.join(prefsDir, 'thumbs'), { recursive: true });
  const how = { A: 'agent finish (ghs3)', B: 'quick finish (seti)', C: 'bolder version of A' };
  const finalists = ['A', 'B', 'C'].map(L => {
    const xisf = path.join(out, `M33_finalist_${L}.xisf`), png = path.join(out, `M33_finalist_${L}.png`);
    fs.writeFileSync(xisf, L.toLowerCase()); fs.writeFileSync(png, `${L.toLowerCase()}-png`);
    const thumb = thumbPathFor(prefsDir, xisf); fs.writeFileSync(thumb, `${L}-thumb`);
    return { label: L, how: how[L], xisf, png, jpg: {}, thumb, defects: [] };
  });
  const rec = { version: 1, runId: 'run_2026-12-10_abcd1234', target: 'M33', classification: 'galaxy_spiral', criticPick, ranking: [criticPick], verdicts: [], finalists };
  const finalistsJson = path.join(out, 'M33_finalists.json');
  fs.writeFileSync(finalistsJson, JSON.stringify(rec));
  const pick = finalists.find(f => f.label === criticPick);
  fs.copyFileSync(pick.xisf, path.join(out, 'M33_giga.xisf')); fs.copyFileSync(pick.png, path.join(out, 'M33_giga.png'));
  return { root, out, prefsDir, approvedDir, registryPath, finalistsJson };
}

test('picking a non-critic finalist replaces the export and keeps the critic copy', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = setup();
  const r = applyPick({ finalistsJson, pick: 'A', note: 'B too soft', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'a'); assert.equal(read(`${out}/M33_giga.png`), 'a-png');
  assert.equal(read(`${out}/M33_giga_critic.xisf`), 'b'); assert.equal(read(`${out}/M33_giga_critic.png`), 'b-png');
  assert.equal(r.exported, `${out}/M33_giga.xisf`); assert.equal(r.criticCopy, `${out}/M33_giga_critic.xisf`);
  assert.equal(r.records, 2); assert.equal(r.approved, null);
  const up = JSON.parse(read(finalistsJson)).userPick;
  assert.equal(up.label, 'A'); assert.equal(up.note, 'B too soft'); assert.ok(up.ts);
  assert.equal(fs.existsSync(registryPath), false);
});

test('picking twice: latest pick wins; picking the critic choice removes the critic copy', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = setup();
  applyPick({ finalistsJson, pick: 'C', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'c');
  const r = applyPick({ finalistsJson, pick: 'B', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'b'); assert.equal(r.criticCopy, null);
  assert.equal(fs.existsSync(`${out}/M33_giga_critic.xisf`), false); assert.equal(fs.existsSync(`${out}/M33_giga_critic.png`), false);
  assert.equal(JSON.parse(read(finalistsJson)).userPick.label, 'B');
});

test('records one preference per losing finalist with the note', () => {
  const { finalistsJson, prefsDir, registryPath, approvedDir } = setup();
  const now = new Date('2026-12-10T20:00:00Z');
  applyPick({ finalistsJson, pick: 'A', note: 'more contrast', prefsDir, registryPath, approvedDir, now });
  const picks = readPicks(prefsDir);
  assert.equal(picks.length, 2);
  assert.deepEqual(picks.map(p => p.over.label), ['B', 'C']);
  assert.deepEqual(picks[0], {
    ts: '2026-12-10T20:00:00.000Z', runId: 'run_2026-12-10_abcd1234', target: 'M33', classification: 'galaxy_spiral',
    chosen: { label: 'A', how: 'agent finish (ghs3)', path: JSON.parse(read(finalistsJson)).finalists[0].xisf },
    over: { label: 'B', how: 'quick finish (seti)', path: JSON.parse(read(finalistsJson)).finalists[1].xisf },
    note: 'more contrast', criticPick: 'B',
  });
});

test('approve registers the pick and copies its thumb', () => {
  const { finalistsJson, prefsDir, registryPath, approvedDir } = setup();
  const r = applyPick({ finalistsJson, pick: 'C', approve: true, prefsDir, registryPath, approvedDir });
  assert.equal(r.approved, path.join(approvedDir, 'galaxy_spiral', 'M33_abcd1234.xisf'));
  assert.equal(read(r.approved), 'c');
  assert.equal(read(thumbPathFor(prefsDir, r.approved)), 'C-thumb');
  const reg = JSON.parse(read(registryPath));
  assert.equal(reg.entries.length, 1); assert.equal(reg.entries[0].verdict, 'approved'); assert.equal(reg.entries[0].path, r.approved);
  assert.match(reg.entries[0].source, /^pick --approve \(run_2026-12-10_abcd1234\), /);
});

test('unknown label throws, nothing written', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = setup();
  const before = read(finalistsJson);
  assert.throws(() => applyPick({ finalistsJson, pick: 'D', prefsDir, registryPath, approvedDir }), /pick must be one of A, B, C/);
  assert.equal(read(finalistsJson), before); assert.equal(read(`${out}/M33_giga.xisf`), 'b');
  assert.equal(readPicks(prefsDir).length, 0);
});

test('approveImage keeps the registry entry fields of the old approveExport, replacing an entry with the same path', () => {
  const { root, prefsDir, registryPath, approvedDir } = setup();
  const x = path.join(root, 'final.xisf'); fs.writeFileSync(x, 'final');
  const args = { classification: 'emission_nebula', targetName: 'NGC 7000', runId: 'run_2026-12-09_ffff0000', xisfPath: x, variantPath: '/runs/v9.xisf',
    narrowband: false, starless: true, registryPath, approvedDir, prefsDir };
  approveImage(args);
  const { dest, entry } = approveImage(args);
  assert.equal(dest, path.join(approvedDir, 'emission_nebula', 'NGC_7000_ffff0000.xisf'));
  assert.deepEqual(Object.keys(entry), ['id', 'path', 'target', 'sourceVariantPath', 'classification', 'narrowband', 'starless', 'verdict', 'source', 'notes']);
  assert.equal(entry.id, 'NGC_7000_ffff0000'); assert.equal(entry.sourceVariantPath, '/runs/v9.xisf'); assert.equal(entry.starless, true);
  assert.match(entry.source, /^giga-run --approve \(run_2026-12-09_ffff0000\), \d{4}-/);
  assert.equal(JSON.parse(read(registryPath)).entries.length, 1);
  assert.equal(fs.existsSync(thumbPathFor(prefsDir, dest)), false);   // no thumbSrc: no thumb
});

test('findFinalists resolves a run id or its short form through the run index', () => {
  const { prefsDir, finalistsJson } = setup();
  appendRunIndex(prefsDir, { runId: 'run_2026-12-10_abcd1234', target: 'M33', classification: 'galaxy_spiral', finalistsJson, ts: 1 });
  assert.equal(findFinalists(prefsDir, 'run_2026-12-10_abcd1234'), finalistsJson);
  assert.equal(findFinalists(prefsDir, 'abcd1234'), finalistsJson);
  assert.throws(() => findFinalists(prefsDir, 'nope'), /no tournament run matches/);
});

test('findFinalists refuses an index entry whose finalists.json belongs to another run', () => {
  const { prefsDir, finalistsJson } = setup();
  appendRunIndex(prefsDir, { runId: 'run_2026-12-11_00000000', target: 'M33', classification: 'galaxy_spiral', finalistsJson, ts: 2 });
  assert.throws(() => findFinalists(prefsDir, 'run_2026-12-11_00000000'), /belongs to run_2026-12-10_abcd1234/);
});

test('steeringCommand: --discard needs --reason; --settle settles the run', async () => {
  const { steeringCommand } = await import('../agents/llm/pick.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pickcmd-'));
  const prefsDir = path.join(root, 'prefs'), runsDir = path.join(root, 'runs'), out = path.join(root, 'out');
  const RUN = 'run_2026-12-11_feed0001';
  const t = (f) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); return f; };
  const fin = (L) => ({ label: L, how: L, xisf: t(path.join(out, `${L}.xisf`)), jpg: { full: t(path.join(out, `${L}.jpg`)) }, defects: [] });
  const finalistsJson = path.join(out, 'fin.json');
  fs.writeFileSync(finalistsJson, JSON.stringify({ runId: RUN, target: 'M', classification: 'c', finalists: ['A', 'B', 'C'].map(fin) }));
  appendRunIndex(prefsDir, { runId: RUN, target: 'M', classification: 'c', finalistsJson, ts: 1 });
  assert.throws(() => steeringCommand(['--run', RUN, '--discard', 'B'], { prefsDir, runsDir }), /--reason/);
  assert.match(steeringCommand(['--run', RUN, '--discard', 'B', '--reason', 'dull'], { prefsDir, runsDir }), /Discarded B/);
  const picks = [];
  assert.match(steeringCommand(['--run', RUN, '--settle', 'A'], { prefsDir, runsDir, applyPick: (a) => { picks.push(a.pick); return { exported: 'e' }; } }), /Settled on A/);
  assert.deepEqual(picks, ['A']);
  assert.equal(steeringCommand(['--run', RUN], { prefsDir, runsDir }), null);   // not a steering command
});

test('skipMissing: a discarded (deleted) finalist does not stop a pick of another (review I2)', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = setup({ criticPick: 'B' });
  fs.rmSync(path.join(out, 'M33_finalist_B.xisf'));   // the critic's pick was discarded
  assert.throws(() => applyPick({ finalistsJson, pick: 'C', prefsDir, registryPath, approvedDir }), /missing on disk/);
  const r = applyPick({ finalistsJson, pick: 'C', prefsDir, registryPath, approvedDir, skipMissing: true });
  assert.equal(fs.readFileSync(`${out}/M33_giga.xisf`, 'utf8'), 'c');
  assert.equal(r.criticCopy, null);
  assert.throws(() => applyPick({ finalistsJson, pick: 'B', prefsDir, registryPath, approvedDir, skipMissing: true }), /missing on disk/);
});

test('repeating the same pick (a second submit, or settling on it) records nothing new; a new note or label does', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = setup({ criticPick: 'B' });
  const a = applyPick({ finalistsJson, pick: 'C', prefsDir, registryPath, approvedDir });
  assert.equal(a.records, 2);
  const again = applyPick({ finalistsJson, pick: 'C', prefsDir, registryPath, approvedDir });
  assert.equal(again.records, 0); assert.equal(readPicks(prefsDir).length, 2);
  assert.equal(read(`${out}/M33_giga.xisf`), 'c', 'the export is still written');
  const noted = applyPick({ finalistsJson, pick: 'C', note: 'darker sky', prefsDir, registryPath, approvedDir });
  assert.equal(noted.records, 2);
  assert.equal(applyPick({ finalistsJson, pick: 'C', note: 'darker sky', prefsDir, registryPath, approvedDir }).records, 0);
  assert.equal(applyPick({ finalistsJson, pick: 'A', prefsDir, registryPath, approvedDir }).records, 2);
  assert.equal(readPicks(prefsDir).length, 6);
});

// Starless deliverable (narrowband with RGB stars, 2026-12-18): every finalist is starred, the run's starred export
// is <target>_giga_RGBstars.{xisf,jpg}; a pick must move it too, or it keeps showing the critic's choice.
function starlessSetup() {
  const s = setup({ criticPick: 'B' });
  const rec = JSON.parse(read(s.finalistsJson));
  for (const f of rec.finalists) {
    f.starlessXisf = f.xisf.replace(/\.xisf$/, '_starless.xisf'); fs.writeFileSync(f.starlessXisf, `${f.label.toLowerCase()}-starless`);
    fs.writeFileSync(f.xisf.replace(/\.xisf$/, '.jpg'), `${f.label.toLowerCase()}-jpg`);
  }
  rec.starsReg = path.join(s.out, 'M33_finalist_A_stars_stretched_reg.xisf');
  fs.writeFileSync(s.finalistsJson, JSON.stringify(rec));
  fs.writeFileSync(path.join(s.out, 'M33_giga_RGBstars.xisf'), 'b'); fs.writeFileSync(path.join(s.out, 'M33_giga_RGBstars.jpg'), 'b-jpg');
  return s;
}

test('starless deliverable: the pick moves the starred export too', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = starlessSetup();
  applyPick({ finalistsJson, pick: 'A', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'a');
  assert.equal(read(`${out}/M33_giga_RGBstars.xisf`), 'a'); assert.equal(read(`${out}/M33_giga_RGBstars.jpg`), 'a-jpg');
  assert.equal(read(`${out}/M33_giga_critic.xisf`), 'b');
});

test('a run with its own stars gets no starred export from a pick', () => {
  const { out, finalistsJson, prefsDir, registryPath, approvedDir } = setup();
  applyPick({ finalistsJson, pick: 'A', prefsDir, registryPath, approvedDir });
  assert.equal(fs.existsSync(`${out}/M33_giga_RGBstars.xisf`), false);
});

test('a run without AI: any of its pictures can be picked, an earlier critic copy stays, and the listing shows its own labels', () => {
  const { root, out, finalistsJson, prefsDir, registryPath, approvedDir } = setup(), rec = JSON.parse(read(finalistsJson)), d = path.join(out, 'M33_finalist_D.xisf'); fs.writeFileSync(d, 'd');
  fs.writeFileSync(finalistsJson, JSON.stringify({ ...rec, noAi: true, criticPick: null, finalists: [...rec.finalists, { label: 'D', how: 'fixed finish (mas)', xisf: d, jpg: {}, defects: [] }] })); fs.writeFileSync(`${out}/M33_giga_critic.xisf`, 'an earlier run');
  appendRunIndex(prefsDir, { runId: rec.runId, target: 'M33', classification: 'galaxy_spiral', finalistsJson, ts: 1 });
  const shown = execFileSync(process.execPath, [fileURLToPath(new URL('../agents/llm/pick.mjs', import.meta.url)), '--run', rec.runId], { encoding: 'utf8', env: { ...process.env, PIXINSIGHT_PREFS_DIR: prefsDir, HOME: root } });
  assert.match(shown, /made without AI/); assert.doesNotMatch(shown, /critic/); assert.match(shown, /--pick A\|B\|C\|D /);
  applyPick({ finalistsJson, pick: 'D', prefsDir, registryPath, approvedDir }); assert.equal(read(`${out}/M33_giga.xisf`), 'd'); assert.equal(read(`${out}/M33_giga_critic.xisf`), 'an earlier run');
});
