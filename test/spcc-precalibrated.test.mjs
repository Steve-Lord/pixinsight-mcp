import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { computeCacheKey } from '../agents/llm/deterministic-prep.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';
import { spccCurvesFile } from '../agents/ops/spcc-profile.mjs';

const base = spcc => ({ files: { RGB: '/nonexistent/rgb.xisf' }, spcc });

test('prep cache key changes with the SPCC curves and with precalibrated', () => {
  const a = computeCacheKey(base({ filterSet: 'Canon Full Spectrum' }), {});
  const b = computeCacheKey(base({ filterSet: 'Canon EOS 60D' }), {});
  const c = computeCacheKey(base({ precalibrated: true }), {});
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.equal(a, computeCacheKey(base({ filterSet: 'Canon Full Spectrum' }), {}));
});

// The curves belong to the run (2026-12-22): one file for the whole Mac gave a run the camera of whatever was prepared last.
const runs = fs.mkdtempSync(path.join(os.tmpdir(), 'spcc-runs-')); test.after(() => fs.rmSync(runs, { recursive: true, force: true }));
const runWith = (id, curves) => { const dir = path.join(runs, id), f = spccCurvesFile(dir); fs.mkdirSync(path.dirname(f), { recursive: true }); if (curves) fs.writeFileSync(f, JSON.stringify(curves)); return { baseDir: dir }; };
const curves = cam => ({ red: '1,2', green: '1,2', blue: '1,2', qe: '1,2', whiteRef: '1,2', names: { red: `${cam}-R`, green: `${cam}-G`, blue: `${cam}-B`, qe: 'q', whiteRef: 'w' } });
async function calibrate(store, brief = null) {
  const code = [], ctx = { pjsr: async (c) => { code.push(c); return { status: 'ok', outputs: { consoleOutput: /SPCC_result/.test(c) ? 'SPCC_result=true' : '{"median":0.1,"mad":0.01}' } }; } };
  return { text: (await TOOL_CATALOG.run_spcc.handler(ctx, store, brief, { view_id: 'X' })).text, code: code.join('\n') };
}

test('run_spcc takes the curves of its own run, not those of another', async () => {
  const seestar = runWith('run_a', curves('Seestar')), canon = runWith('run_b', curves('Canon')), a = await calibrate(seestar);
  assert.match(a.text, /Seestar-R/); assert.ok(a.code.includes(spccCurvesFile(seestar.baseDir))); assert.match((await calibrate(canon)).text, /Canon-R/);
});

test('a warm start uses the curves of the run it starts from; a run without any says so', async () => {
  runWith('run_base', curves('Seestar')); const warm = { baseDir: path.join(runs, 'run_warm') };
  assert.match((await calibrate(warm, { warmStart: { baseRun: 'run_base' } })).text, /Seestar-R/);
  const none = await calibrate(warm); assert.match(none.text, /no camera curves in this run/); assert.doesNotMatch(none.code, /redFilterTrCurve/); assert.match((await calibrate(null)).text, /no camera curves in this run/);
});

test('run_spcc refuses when prep marked the master precalibrated', async () => {
  assert.match((await calibrate(runWith('run_c', { precalibrated: true }))).text, /refused/);
});

test('no code shares one curves file between runs', () => {
  const here = path.dirname(new URL(import.meta.url).pathname), files = ['agents', 'scripts'].flatMap(d => fs.readdirSync(path.join(here, '..', d), { recursive: true }).filter(f => String(f).endsWith('.mjs')).map(f => path.join(here, '..', d, String(f))));
  assert.deepEqual(files.filter(f => /\/tmp\/spcc-curves-prep/.test(fs.readFileSync(f, 'utf8'))), []);
});
