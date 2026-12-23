import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { nameRun, nameSteered, noteObjects } from '../agents/llm/run-names.mjs';
import { applyPick } from '../agents/llm/pick.mjs';
import { loadSteeringSet, saveSteeringSet, setAsidePrevious, settleRun } from '../agents/llm/steering-set.mjs';
import { appendRunIndex, thumbPathFor } from '../agents/llm/preferences.mjs';
import { isOurs, markOurs } from '../agents/ops/sky-names-draw.mjs';

const read = f => fs.readFileSync(f, 'latin1'), json = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const jpeg = (f, text) => { fs.writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from(text), Buffer.from([0xff, 0xd9])])); markOurs(f); return f; };
/** A finished run on disk with two pictures, and stand-ins for the parts that need PixInsight. */
function bench({ over = {}, config = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-names-')), out = path.join(root, 'out'), prefsDir = path.join(root, 'prefs'), runsDir = path.join(root, 'runs'), runId = 'run_2026-12-23_abcd1234', runDir = path.join(runsDir, runId);
  for (const d of [out, runDir, path.join(prefsDir, 'thumbs')]) fs.mkdirSync(d, { recursive: true });
  const finalists = ['A', 'B'].map(L => { const b = path.join(out, `M33_abcd1234_finalist_${L}`); for (const e of ['.xisf', '.png', '_full.jpg']) fs.writeFileSync(b + e, L); fs.writeFileSync(thumbPathFor(prefsDir, `${b}.xisf`), L); return { label: L, how: L, xisf: `${b}.xisf`, png: `${b}.png`, jpg: { full: `${b}_full.jpg` }, thumb: thumbPathFor(prefsDir, `${b}.xisf`), defects: [] }; });
  const finalistsJson = path.join(out, 'M33_abcd1234_finalists.json'); fs.writeFileSync(finalistsJson, JSON.stringify({ runId, target: 'M33', classification: 'galaxy_spiral', finalists, criticPick: null, noAi: true }));
  fs.writeFileSync(path.join(out, 'M33_giga.xisf'), 'A'); fs.writeFileSync(path.join(out, 'M33_giga.png'), 'A'); fs.writeFileSync(path.join(runDir, 'sky-objects.json'), '{}'); appendRunIndex(prefsDir, { runId, target: 'M33', classification: 'galaxy_spiral', finalistsJson, ts: Date.now() });
  const calls = [], lines = [], parts = {
    plan: async (_c, o) => { calls.push(['plan', path.basename(o.xisf), o.options, o.runName]); return { main: { no: 'M33', name: 'Triangulum Galaxy' }, labels: [{ no: 'M33' }, { no: 'NGC 604' }], left: [], unknown: [], width: 1, height: 1 }; },
    draw: async (_c, o) => { calls.push(['draw', path.basename(o.xisf)]); return jpeg(o.jpg, `names on ${read(o.xisf)}`); },
    charts: async o => { calls.push(['charts']); return { chart: markPdf(`${o.base}_chart.pdf`), where: markPdf(`${o.base}_where.pdf`) }; }, ...over };
  const markPdf = f => { fs.writeFileSync(f, '%PDF\n'); markOurs(f); return f; };
  const run = (more = {}) => nameRun({ ctx: {}, runDir, config, targetName: 'M33', outputDir: out, finalistsJson, exported: { sameAs: 'A' }, log: m => lines.push(m), parts, ...more });
  return { root, out, prefsDir, runsDir, runDir, runId, finalistsJson, calls, lines, run, parts, at: n => path.join(out, n) };
}

test('nameRun: every picture gets the same names, the record and the export know them', async () => {
  const b = bench({ config: { names: { max: 6 } } }); await b.run(); const rec = json(b.finalistsJson);
  assert.deepEqual(b.calls, [['plan', 'M33_abcd1234_finalist_A.xisf', { max: 6 }, 'M33'], ['draw', 'M33_abcd1234_finalist_A.xisf'], ['draw', 'M33_abcd1234_finalist_B.xisf'], ['charts']], 'placed once, drawn on each');
  assert.deepEqual(rec.finalists.map(f => path.basename(f.jpg.names)), ['M33_abcd1234_finalist_A_names.jpg', 'M33_abcd1234_finalist_B_names.jpg']); assert.equal(path.basename(rec.charts.chart), 'M33_abcd1234_chart.pdf');
  assert.match(read(b.at('M33_giga_names.jpg')), /names on A/); assert.ok(isOurs(b.at('M33_giga_chart.pdf')) && isOurs(b.at('M33_giga_where.pdf'))); assert.ok(json(path.join(b.runDir, 'names.json')).labels.length);
  assert.equal(b.lines.length, 1); assert.match(b.lines[0], /M33 and 1 other on 2 pictures/);
});

test('nameRun: switched off, or without coordinates: no names, and an older copy does not stay', async () => {
  for (const [config, prepare, says] of [[{ names: false }, () => {}, /off/], [{}, b => fs.rmSync(path.join(b.runDir, 'sky-objects.json')), /no object list/]]) {
    const b = bench({ config }); jpeg(b.at('M33_giga_names.jpg'), 'old'); prepare(b); const before = read(b.finalistsJson); await b.run();
    assert.deepEqual(b.calls, []); assert.ok(!fs.existsSync(b.at('M33_giga_names.jpg'))); assert.equal(read(b.finalistsJson), before); assert.match(b.lines.join('\n'), says);
  }
});

test('nameRun: an error costs that copy, never the run or its record', async () => {
  const one = bench(); one.parts.draw = async (_c, o) => { if (/_B/.test(o.xisf)) throw new Error('no memory'); return jpeg(o.jpg, 'names on A'); }; await one.run();
  assert.deepEqual(json(one.finalistsJson).finalists.map(f => !!f.jpg.names), [true, false]); assert.match(one.lines.join('\n'), /B.*no memory/); assert.ok(fs.existsSync(one.at('M33_giga_names.jpg')));
  const all = bench({ over: { plan: async () => { throw new Error('gone'); } } }); await all.run(); assert.match(all.lines.join('\n'), /Names: none \(gone\)/);
  const chart = bench({ over: { charts: async () => ({ reason: 'no chart tool' }) } }); await chart.run(); assert.ok(fs.existsSync(chart.at('M33_giga_names.jpg'))); assert.match(chart.lines.join('\n'), /no chart tool/); assert.equal(json(chart.finalistsJson).charts, undefined);
  const none = bench({ over: { plan: async () => ({ reason: 'the picture is 1x1, its coordinates are for 2x2' }) } }); await none.run(); assert.match(none.lines.join('\n'), /1x1/);
});

test('nameRun: what found no room and what is not in the field are named', async () => {
  const b = bench({ over: { plan: async () => ({ main: null, labels: [{ no: 'M20' }], left: ['M21'], unknown: ['M99'], width: 1, height: 1 }) } }); await b.run(); assert.match(b.lines[0], /M20 on 2 pictures.*no room for M21.*not in this field: M99/);
});

test('nameRun: an export of its own (with an agent) is drawn from the exported file; without finalists too', async () => {
  const b = bench(); fs.writeFileSync(b.at('M33_giga.xisf'), 'nudged'); await b.run({ exported: { xisf: b.at('M33_giga.xisf') } }); assert.match(read(b.at('M33_giga_names.jpg')), /names on nudged/);
  const c = bench(); fs.writeFileSync(c.at('M33_giga.xisf'), 'agent'); await c.run({ finalistsJson: null, exported: { xisf: c.at('M33_giga.xisf') } }); assert.deepEqual(c.calls.map(x => x[0]), ['plan', 'draw', 'charts']); assert.match(read(c.at('M33_giga_names.jpg')), /names on agent/);
});

test('nameRun: a run that starts from another run uses that run\'s object list', async () => {
  const b = bench(), other = path.join(b.runsDir, 'later'); fs.mkdirSync(other); await b.run({ runDir: other, baseRunDir: b.runDir }); assert.ok(json(b.finalistsJson).finalists[0].jpg.names);
});

test('a pick takes its labelled copy along; a picture without one removes the old copy', async () => {
  const b = bench(); await b.run(); const pick = p => applyPick({ finalistsJson: b.finalistsJson, pick: p, prefsDir: b.prefsDir });
  pick('B'); assert.match(read(b.at('M33_giga_names.jpg')), /names on B/); pick('B'); assert.match(read(b.at('M33_giga_names.jpg')), /names on B/, 'picked twice');
  const rec = json(b.finalistsJson); delete rec.finalists[0].jpg.names; fs.writeFileSync(b.finalistsJson, JSON.stringify(rec)); pick('A'); assert.ok(!fs.existsSync(b.at('M33_giga_names.jpg')));
});

test('a steered version gets the run\'s names; settling on it exports them, or removes the old copy', async () => {
  const b = bench(); await b.run(); const dir = path.join(b.runDir, 'steer', 'D'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'image.xisf'), 'steered'); fs.writeFileSync(path.join(dir, 'full.jpg'), 'x');
  const at = { ctx: {}, runDir: b.runDir, xisf: path.join(dir, 'image.xisf'), jpg: path.join(dir, 'names.jpg'), log: m => b.lines.push(m), parts: b.parts }, names = await nameSteered(at); assert.match(read(names), /names on steered/);
  const settle = (jpg) => { const s = loadSteeringSet(b.prefsDir, b.runId, { runsDir: b.runsDir }); s.state = 'open'; s.finalLabel = null; s.candidates = s.candidates.filter(c => c.label !== 'D'); s.candidates.push({ label: 'D', kind: 'steer', how: 'x', xisf: at.xisf, jpg, parents: ['A'], status: 'live' }); saveSteeringSet(s); settleRun(s, 'D', { prefsDir: b.prefsDir, applyPick }); };
  settle({ full: path.join(dir, 'full.jpg'), names }); assert.match(read(b.at('M33_giga_names.jpg')), /names on steered/); assert.match(read(b.at('M33_giga_previous_names.jpg')), /names on A/);
  settle({ full: path.join(dir, 'full.jpg') }); assert.ok(!fs.existsSync(b.at('M33_giga_names.jpg')));
  fs.rmSync(path.join(b.runDir, 'names.json')); assert.equal(await nameSteered(at), null, 'a run from before the names'); fs.writeFileSync(path.join(b.runDir, 'names.json'), '{}');
  assert.equal(await nameSteered({ ...at, parts: { draw: async () => { throw new Error('another size'); } } }), null); assert.match(b.lines.at(-1), /another size/);
});

test('setAsidePrevious: the labelled copy goes with its picture', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aside-')), base = path.join(d, 'T_giga'); fs.writeFileSync(`${base}.xisf`, 'x'); jpeg(`${base}_names.jpg`, 'x'); setAsidePrevious(base); assert.deepEqual(fs.readdirSync(d).sort(), ['T_giga_previous.xisf', 'T_giga_previous_names.jpg']);
});

test('the preparation asks for the objects while the picture has its coordinates, and both crops move them', () => {
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8'), at = s => { const i = src.indexOf(s); assert.ok(i >= 0, s); return i; };
  const ask = at('{ view: targetName }, dir: opts.runDir || outputDir'), auto = at('await cropped(await autoCropViews('), wedge = at('await cropped(await cornerWedgeCrop('); assert.ok(at('SPCC (${spccProfile.red}') < ask && ask < auto && auto < wedge);
  assert.ok(at('if (detectNarrowbandWorkflow(F)) {') < at('from: { path: F.Ha || F.H }') && at('from: { path: F.Ha || F.H }') < at('return runNarrowbandPrep(ctx'), 'narrowband pictures keep the size of the Ha master');
});

test('both kinds of run name their pictures after writing them; a steer by the agent does not touch the export', () => {
  const src = f => fs.readFileSync(new URL(`../agents/llm/${f}`, import.meta.url), 'utf8'), g = src('giga-run.mjs'), n = src('run/without-ai.mjs');
  assert.ok(g.indexOf('await exportFinal(') < g.indexOf('await nameRun(')); assert.match(g, /if \(!opts\.steerOut && finalSelection [^\n]*await nameRun\(/); assert.ok(n.indexOf('exportFirst({ outputDir, targetName, first: a })') < n.indexOf('await nameRun('));
  assert.match(g, /finishWithoutAi\(\{ ctx, config,/);
});

test('noteObjects: into the folder of the run, said in one line; nothing is asked when names are off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'note-')), lines = [], asked = [], log = m => lines.push(m), save = r => async (_c, from, file) => { asked.push([from, file]); return r; }, file = path.join(dir, 'sky-objects.json');
  assert.deepEqual(await noteObjects({ ctx: {}, config: {}, from: { view: 'M33' }, dir, log, save: save({ file, objects: 73 }) }), { file, objects: 73 }); assert.deepEqual(asked, [[{ view: 'M33' }, file]]);
  assert.equal((await noteObjects({ ctx: {}, config: {}, from: { view: 'M33' }, dir, log, save: save({ reason: 'no plate solution' }) })).file, undefined); assert.equal((await noteObjects({ ctx: {}, config: { names: false }, from: {}, dir, log, save: save({}) })).file, undefined); assert.equal(asked.length, 2);
  assert.deepEqual(lines.map(l => l.trim()), ['Known objects in the field: 73', 'Known objects in the field: none (no plate solution)']);
});
