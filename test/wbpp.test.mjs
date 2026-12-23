import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wbppParams, builderScript, limitMinutes, readWbppLog, wbppVerdict, runWbpp } from '../agents/ops/wbpp.mjs';

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbpp-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const CLEAN = fs.readFileSync(new URL('./fixtures/wbpp-clean.log', import.meta.url), 'utf8');   // real run, 20 Rosette subs, 2026-12-22
const withLine = line => CLEAN.replace(/(\] 12 operation\(s\) completed.*\n)/, `$1[2026-12-22 14:47:16] ${line}\n`);
const BASE = 'masterLight_BIN-1_2160x3840_EXPOSURE-60.00s_FILTER-LP_RGB';
function masters(t, ...suffixes) { const d = tmp(t); for (const s of suffixes) fs.writeFileSync(path.join(d, `${BASE}${s}.xisf`), 'x'); fs.writeFileSync(path.join(d, 'LN_Reference_x.xisf'), 'x'); return d; }
const ALL = ['', '_autocrop', '_drizzle_1x', '_drizzle_1x_autocrop'];

test('params carry the fixed settings', () => {
  assert.deepEqual(wbppParams({ subsDir: '/w/subs', outDir: '/w/out', builder: '/w/b.js' }), {
    automationMode: true, outputDirectory: '/w/out', lightExposureTolerancePost: 60, autoIntegrationMode: false,
    usePipelineBuilderScript: true, pipelineBuilderScriptFile: '/w/b.js', dir: '/w/subs' });
});

// Runs the builder script against a stand-in for WBPP's engine and records what it asked for.
function runBuilder(opts) {
  const calls = [], group = { imageType: 'light', fileItems: [1, 2], exposureTimes: [30, 60], drizzleData: { scale: 1 },
    enableFastIntegration: (on, manual) => calls.push(['fast', on, manual]), enableDrizzle: () => calls.push(['drizzle', true]),
    disableDrizzle: () => calls.push(['drizzle', false]), setDrizzleFast: on => calls.push(['drizzle table', on]), isDrizzleEnabled: () => true };
  const flat = { ...group, imageType: 'flat', enableDrizzle: () => calls.push(['flat touched']) }, lines = [];
  vm.runInNewContext(`{ ${builderScript(opts)} }`, { BPP: { GroupingMode: { POST: 1 } }, ImageType: { Light: 'light' }, console: { noteln: s => lines.push(s) },
    engine: { groupsManager: { groupsForMode: () => [group, flat] }, pipelineManager: { buildPipelineForLight: () => calls.push(['build']) } } });
  return { calls, lines };
}
test('builder script turns drizzle on, its look-up table and fast integration off, then builds the standard pipeline', () => {
  const { calls, lines } = runBuilder({ drizzle: true });
  assert.deepEqual(calls, [['fast', false, true], ['drizzle', true], ['drizzle table', false], ['build']]);
  assert.match(lines[0], /^seestar-stack settings:/);
});
test('builder script without drizzle', () => { assert.deepEqual(runBuilder({ drizzle: false }).calls, [['fast', false, true], ['drizzle', false], ['build']]); });

test('reads a clean log', () => {
  const r = readWbppLog(CLEAN);
  assert.equal(r.finished, true); assert.equal(r.configured, true); assert.deepEqual(r.failed, []); assert.equal(r.excluded.length, 2);
  assert.equal(r.excluded[0].file, '/data/lights/Light_NGC 2244 Satellite Cluster_60.0s_LP_20261209-041622.fit');
  assert.equal(r.crop, '(0,34), (2053,3720)');
  assert.match(r.excluded[0].reason, /weight below the minimum/); assert.match(r.excluded[1].reason, /excluded from the integration/);
});

test('a clean run gives the cropped and the full drizzled master', t => {
  const d = masters(t, ...ALL), v = wbppVerdict({ log: CLEAN, masterDir: d, drizzle: true });
  assert.deepEqual([v.ok, v.solved], [true, true]);
  assert.equal(path.basename(v.cropped), `${BASE}_drizzle_1x_autocrop.xisf`); assert.equal(path.basename(v.full), `${BASE}_drizzle_1x.xisf`);
});
test('without drizzle it gives the plain masters', t => {
  const v = wbppVerdict({ log: CLEAN, masterDir: masters(t, '', '_autocrop'), drizzle: false });
  assert.equal(path.basename(v.cropped), `${BASE}_autocrop.xisf`); assert.equal(path.basename(v.full), `${BASE}.xisf`);
});
test('a failed plate solution is ok but not solved', t => {
  const log = fs.readFileSync(new URL('./fixtures/wbpp-unsolved.log', import.meta.url), 'utf8');   // real run beside an open PixInsight, 2026-12-22
  const v = wbppVerdict({ log, masterDir: masters(t, ...ALL), drizzle: true });
  assert.deepEqual([v.ok, v.solved, v.excluded.length], [true, false, 2]);
});
test('any other failed step fails the run and is named', t => {
  const v = wbppVerdict({ log: withLine('*** Failed: Autocrop [Light frames]: 1 failed'), masterDir: masters(t, ...ALL), drizzle: true });
  assert.equal(v.ok, false); assert.match(v.reason, /Autocrop/);
});
test('a cancelled step or an interrupted run fails', t => {
  for (const l of ['** Canceled: Drizzle integration [Light frames]', '** Warning: The execution was interrupted before its completion.'])
    assert.equal(wbppVerdict({ log: withLine(l), masterDir: masters(t, ...ALL), drizzle: true }).ok, false, l);
});
test('a missing drizzled master fails the run', t => {
  const v = wbppVerdict({ log: CLEAN, masterDir: masters(t, '', '_autocrop'), drizzle: true });
  assert.equal(v.ok, false); assert.match(v.reason, /drizzle/);
});
test('more than one master fails the run', t => {
  const d = masters(t, ...ALL); fs.writeFileSync(path.join(d, 'masterLight_EXPOSURE-10.00s_FILTER-LP_RGB_drizzle_1x.xisf'), 'x');
  assert.match(wbppVerdict({ log: CLEAN, masterDir: d, drizzle: true }).reason, /2 masters/);
});
test('a log with no execution summary fails the run', t => {
  const v = wbppVerdict({ log: CLEAN.slice(0, CLEAN.indexOf('Execution summary')), masterDir: masters(t, ...ALL), drizzle: true });
  assert.equal(v.ok, false); assert.match(v.reason, /did not finish/);
});
test('settings that were not applied fail the run', t => {
  assert.match(wbppVerdict({ log: CLEAN.replace('seestar-stack settings:', ''), masterDir: masters(t, ...ALL), drizzle: true }).reason, /settings/);
});
test('a run WBPP refused to start gives its reason', t => {
  const log = 'Weighted Batch Preprocessing 3.2.2\n\n*** Error: The automation run has not been started: 1 error(s) found by the diagnostics prevent the execution.\n';
  assert.match(wbppVerdict({ log, masterDir: tmp(t), drizzle: true }).reason, /1 error\(s\) found by the diagnostics/);
});
test('uses the full master when WBPP wrote no cropped one', t => {
  const v = wbppVerdict({ log: CLEAN, masterDir: masters(t, '', '_drizzle_1x'), drizzle: true });
  assert.equal(v.ok, true); assert.equal(v.cropped, v.full);
});

test('limitMinutes', () => { assert.equal(limitMinutes(20), 19); assert.equal(limitMinutes(760), 167); });

test('runWbpp launches WBPP in the work folder and judges what it left, not its exit code', async t => {
  const work = tmp(t), seen = {};
  const launch = async o => { Object.assign(seen, o);
    fs.mkdirSync(path.join(work, 'out/logs'), { recursive: true }); fs.mkdirSync(path.join(work, 'out/master'));
    fs.writeFileSync(path.join(work, 'out/logs/20261222144640.log'), CLEAN); return { code: 0, timedOut: false, minutes: 1, log: 'x' }; };
  const v = await runWbpp({ subsDir: path.join(work, 'subs'), workDir: work, n: 20, drizzle: true, launch });
  assert.equal(v.ok, false); assert.match(v.reason, /drizzle/);
  assert.equal(seen.cwd, work); assert.equal(seen.limitMin, 19); assert.match(seen.script, /WBPP\.js$/);
  assert.match(fs.readFileSync(seen.params.pipelineBuilderScriptFile, 'utf8'), /enableDrizzle/);
});
test('runWbpp reports a time limit and a run that left no log', async t => {
  const work = tmp(t);
  const late = await runWbpp({ subsDir: '/s', workDir: work, n: 20, drizzle: true, launch: async () => ({ code: null, timedOut: true, minutes: 17, log: 'x' }) });
  assert.match(late.reason, /19 min/);
  const none = await runWbpp({ subsDir: '/s', workDir: work, n: 20, drizzle: true, launch: async () => ({ code: 1, timedOut: false, minutes: 0, log: '/w/pixinsight-stdout.log' }) });
  assert.match(none.reason, /no log.*pixinsight-stdout\.log/);
});
