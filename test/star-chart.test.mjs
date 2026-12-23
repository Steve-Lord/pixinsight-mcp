import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { chartJob, chartsCode, makeCharts, nameFinished } from '../agents/ops/star-chart.mjs';
import { isOurs, markOurs } from '../agents/ops/sky-names-draw.mjs';
import { parseArgs, namesOptions } from '../scripts/astro-tools.mjs';

const field = { ra: 23.6, dec: 30.7, rotation: 90.2, mirrored: false, width: 1.29, height: 2.3, outline: [{ ra: 1, dec: 2 }] }, plan = { main: { no: 'M33', name: 'Triangulum Galaxy' }, faintest: 18.45, labels: [] };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chart-')), PI = dir(); fs.mkdirSync(path.join(PI, 'src/scripts/SkyChartGenerator'), { recursive: true }); fs.writeFileSync(path.join(PI, 'src/scripts/SkyChartGenerator/SkyChartGenerator.js'), ''); const bin = path.join(PI, 'app/bin/PixInsight');
/** Stand-in for the chart script: writes what it is asked for. */
const launch = (over = {}) => async ({ script, cwd }) => { const code = fs.readFileSync(script, 'utf8'), job = JSON.parse(/var job = (\{.*\});/.exec(code)[1]); for (const f of [job.chart, job.where]) if (!over.silent) fs.writeFileSync(f, '%PDF-1.4\n%%EOF\n'); if (!over.silent) fs.writeFileSync(job.result, JSON.stringify(over.result || { ok: true })); return { code: 0, timedOut: false, log: path.join(cwd, 'log') }; };

test('chartJob: the main object is the title, the map shows more sky than the field', () => {
  const j = chartJob({ field, plan, title: 'M33' }); assert.equal(j.title, 'M33 Triangulum Galaxy'); assert.equal(j.faintest, 18.45); assert.equal(j.whereWidth, 40); assert.equal(j.wide, false);
  const m = chartJob({ field: { ...field, width: 106, height: 55 }, plan: { ...plan, main: null }, title: 'MilkyWay_Mosaic' }); assert.equal(m.title, 'MilkyWay Mosaic'); assert.ok(m.whereWidth > 106 && m.whereWidth <= 180); assert.equal(m.wide, true);
});

test('chartsCode: own settings, no window, a faint limit that keeps every named object', () => {
  const code = chartsCode({ ...chartJob({ field, plan, title: 'M33' }), chart: '/a "b"/c.pdf', where: '/w.pdf', result: '/r.json' }, '/PI/SkyChartGenerator.js');
  assert.match(code, /^#engine v8\n#define SETTINGS_MODULE/); assert.match(code, /#include "\/PI\/SkyChartGenerator\.js"/); assert.match(code, /autoDSOLimit = false/); assert.match(code, /Math\.max\(e\.DSOLimit\(\), job\.faintest \+/);
  new Function(code.replace(/^#.*$/gm, ''));
});

test('chartsCode: beside an open PixInsight the script borrows the Gaia files for as long as it runs', () => {
  const code = chartsCode({ ...chartJob({ field, plan, title: 'M33', gaia: [['/g/dr3-01.xpsd', true]] }), chart: '/c.pdf', where: '/w.pdf', result: '/r.json' }, '/PI/x.js').replace(/^#.*$/gm, '');
  const run = own => { const seen = []; let have = own;
    class Gaia { static DataRelease_3 = 3; executeGlobal() { if (this.command === 'configure') { seen.push(this.databaseFilePaths); have = this.databaseFilePaths; } this.isValid = have.length > 0; if (this.command === 'get-info') this.databaseFilePaths = have; return true; } }
    class SkyChartEngine { frame = { width: 2, height: 1 }; SetDefaults() { seen.push(`stars: ${have.length > 0}`); } UpdateGeometry() {} DSOLimit() { return 18.1; } Render() { seen.push(this.dsoLimitMagnitude ?? 'auto'); } }
    let text; new Function('Gaia', 'SkyChartEngine', 'File', code)(Gaia, SkyChartEngine, { exists: () => true, writeTextFile: (_f, t) => { text = JSON.parse(t); } }); assert.equal(text.ok, true, text.error); return seen; };
  assert.deepEqual(run([]), [[['/g/dr3-01.xpsd', true]], 'stars: true', 18.55, 'stars: true', 'auto', []], 'named, used, taken away again'); assert.deepEqual(run([['/own.xpsd', true]]), ['stars: true', 18.55, 'stars: true', 'auto']);
});

test('makeCharts: both files, marked as ours; without the tool, without an answer or with an error a reason', async () => {
  const d = dir(), sky = path.join(d, 'sky.json'), at = { file: sky, plan, title: 'M33', base: path.join(d, 'M33_abcd'), workDir: path.join(d, 'work'), bin }; fs.writeFileSync(sky, JSON.stringify({ field, gaia: [['/g', true]] }));
  const r = await makeCharts({ ...at, launch: launch() }); assert.deepEqual(r, { chart: path.join(d, 'M33_abcd_chart.pdf'), where: path.join(d, 'M33_abcd_where.pdf') }); assert.ok(isOurs(r.chart) && isOurs(r.where)); assert.ok(!fs.existsSync(at.workDir), 'its scratch files go');
  assert.match((await makeCharts({ ...at, launch: launch({ silent: true }) })).reason, /no answer/); assert.match((await makeCharts({ ...at, launch: launch({ result: { ok: false, error: 'no stars' } }) })).reason, /no stars/); assert.match((await makeCharts({ ...at, bin: '/nowhere/PixInsight', launch: launch() })).reason, /no chart tool/);
  fs.writeFileSync(sky, JSON.stringify({})); assert.match((await makeCharts({ ...at, launch: launch() })).reason, /coordinates/);
  fs.writeFileSync(sky, JSON.stringify({ field })); fs.writeFileSync(`${at.base}_chart.pdf`, 'mine'); assert.match((await makeCharts({ ...at, launch: launch() })).reason, /_chart\.pdf.*not made here/); assert.equal(fs.readFileSync(`${at.base}_chart.pdf`, 'utf8'), 'mine');
});

const args = (...l) => parseArgs(['names', ...l]);
test('names options: the picture, its master, how many, which', () => {
  const d = dir(), p = path.join(d, 'M33_giga.xisf'), m = path.join(d, 'm.xisf'); for (const f of [p, m]) fs.writeFileSync(f, 'x');
  assert.deepEqual(namesOptions(args('--in', p, '--master', m, '--target', 'M33', '--max', '6', '--add', 'IC 135', '--add', 'IC 137', '--skip', 'NGC 1975')), { input: p, master: m, target: 'M33', options: { max: 6, add: ['IC 135', 'IC 137'], skip: ['NGC 1975'] }, base: path.join(d, 'M33_giga'), force: false });
  assert.equal(namesOptions(args('--in', p)).target, 'M33', 'from the file name'); assert.equal(namesOptions(args('--in', p)).master, null); assert.deepEqual(namesOptions(args('--in', p)).options, {});
  fs.renameSync(p, path.join(d, 'Rosette_1a2b3c4d_finalist_A.xisf')); assert.equal(namesOptions(args('--in', path.join(d, 'Rosette_1a2b3c4d_finalist_A.xisf'))).target, 'Rosette');
  assert.throws(() => namesOptions(args()), /--in is required/); assert.throws(() => namesOptions(args('--in', '/none.xisf')), /file not found: \/none/); assert.throws(() => namesOptions(args('--in', m, '--max', '0')), /--max/); assert.throws(() => namesOptions(args('--in', m, '--maximum', '3')), /--maximum is not an option/); assert.throws(() => namesOptions(args('--in', m, '--add')), /--add needs/);
});

test('names options: a file of the user\'s is not replaced without --force, an own one is', () => {
  const d = dir(), p = path.join(d, 'T.xisf'), j = path.join(d, 'T_names.jpg'); fs.writeFileSync(p, 'x'); fs.writeFileSync(j, Buffer.from([0xff, 0xd8, 0xff, 0xd9])); assert.throws(() => namesOptions(args('--in', p)), /T_names\.jpg.*--force/);
  assert.equal(namesOptions(args('--in', p, '--force')).force, true); markOurs(j); namesOptions(args('--in', p));
});

test('nameFinished: names and charts next to the picture; a missing solution says what to give', async () => {
  const d = dir(), base = path.join(d, 'M33_giga'), o = { input: `${base}.xisf`, master: null, target: 'M33', options: {}, base, force: false }, seen = [];
  const deps = { session: async fn => { seen.push('PixInsight'); return fn({}); }, objects: async (_c, from, file) => { seen.push(from.path); fs.writeFileSync(file, JSON.stringify({ field })); return { file, objects: 3 }; }, plan: async () => ({ ...plan, labels: [{ no: 'M33' }], left: [], unknown: ['M99'] }), draw: async (_c, { jpg }) => { fs.writeFileSync(jpg, 'x'); return jpg; }, charts: async ({ base: b }) => ({ chart: `${b}_chart.pdf`, where: `${b}_where.pdf` }) };
  const r = await nameFinished(o, deps); assert.deepEqual(r, { names: `${base}_names.jpg`, chart: `${base}_chart.pdf`, where: `${base}_where.pdf`, named: ['M33'], notInField: ['M99'] }); assert.deepEqual(seen, ['PixInsight', o.input]);
  await nameFinished({ ...o, master: '/m.xisf' }, deps); assert.equal(seen.at(-1), '/m.xisf');
  await assert.rejects(nameFinished(o, { ...deps, objects: async () => ({ reason: 'no plate solution' }) }), /no plate solution.*--master/); await assert.rejects(nameFinished(o, { ...deps, plan: async () => ({ reason: 'the picture is 1x1' }) }), /1x1/);
  assert.match((await nameFinished(o, { ...deps, charts: async () => ({ reason: 'no chart tool' }) })).noCharts, /no chart tool/);
});
