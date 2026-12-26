import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LEAK, oiiiExpression, dualBandCode, measureLeak, leakWarning, dualBand } from '../agents/ops/dual-band.mjs';
import { dualBandOptions } from '../scripts/astro-tools.mjs';

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dual-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
// PixelMath's channel syntax rewritten as JS, so the expression itself is evaluated.
const evalPM = (e, rgb) => vm.runInNewContext(e.replace(/\$T\[(\d)\]/g, 'T[$1]').replace(/max\(/g, 'Math.max('), { T: rgb, Math });

test('expression is the documented formula', () => {
  assert.deepEqual(LEAK, { g: 0.36, b: 0.28 });
  assert.ok(Math.abs(evalPM(oiiiExpression(LEAK), [0.05, 0.04, 0.03]) - (0.7 * (0.04 - 0.36 * 0.05) + 0.3 * (0.03 - 0.28 * 0.05))) < 1e-12);
  assert.equal(evalPM(oiiiExpression(LEAK), [0.5, 0.01, 0.01]), 0);
});
test('expression takes other leak factors', () => {
  assert.ok(Math.abs(evalPM(oiiiExpression({ g: 0.2, b: 0.1 }), [0.05, 0.04, 0.03]) - (0.7 * 0.03 + 0.3 * 0.025)) < 1e-12);
});

// A sky with a smooth nebula that emits Ha only, seen through a filter that leaks (g, b) of it into G and B.
function haOnly(g, b, W = 640, H = 640) {
  const n = W * H, data = new Float32Array(3 * n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ha = 0.05 * Math.exp(-((x - 320) ** 2 + (y - 320) ** 2) / (2 * 110 ** 2)), i = y * W + x;
    data[i] = 0.03 + ha; data[n + i] = 0.034 + g * ha; data[2 * n + i] = 0.035 + b * ha;
  }
  return { W, H, C: 3, data };
}
test('measures the leak on a synthetic Ha-only nebula', () => {
  const m = measureLeak(haOnly(0.36, 0.28));
  assert.ok(Math.abs(m.g - 0.36) < 0.01, `g ${m.g}`); assert.ok(Math.abs(m.b - 0.28) < 0.01, `b ${m.b}`);
});
test('a thin nebula on a sky that slopes from red to blue is measured as it is', () => {   // the Seestar Veil East read 0.20 / 0.20
  const W = 1280, H = 640, n = W * H, data = new Float32Array(3 * n); let s = 7; const noise = () => { s = (s * 16807) % 2147483647; return 2e-4 * (s / 2147483647 - 0.5); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, u = 2 * x / W - 1, v = 2 * y / H - 1, ha = 0.0015 * Math.exp(-((x - 500 - 80 * v) ** 2) / (2 * 45 ** 2));
    data[i] = 0.043 - 6e-4 * u + 1e-4 * v * v + ha + noise(); data[n + i] = 0.0438 + 0.36 * ha + noise(); data[2 * n + i] = 0.0444 + 6e-4 * u + 1e-4 * u * v + 0.28 * ha + noise();
  }
  const m = measureLeak({ W, H, C: 3, data });
  assert.ok(Math.abs(m.g - 0.36) < 0.05, `g ${m.g}`); assert.ok(Math.abs(m.b - 0.28) < 0.05, `b ${m.b}`);
});
test('measures nothing on an empty sky', () => {
  const flat = { W: 64, H: 64, C: 3, data: new Float32Array(3 * 64 * 64).fill(0.03) };
  assert.equal(measureLeak(flat), null);
});

test('warns only beyond 25 %', () => {
  assert.equal(leakWarning({ g: 0.37, b: 0.28 }, LEAK), null);
  const w = leakWarning({ g: 0.19, b: 0.22 }, LEAK);
  for (const s of ['0.19', '0.22', '0.36', '0.28']) assert.ok(w.includes(s), `${s} in: ${w}`);
  assert.match(leakWarning(null, LEAK), /not measured/);
});

test('the PixInsight script refuses a mono image before writing', () => {
  const code = dualBandCode({ input: '/m a.xisf', ha: '/h.xisf', oiii: '/o.xisf', leak: LEAK, resultFile: '/r.json' });
  new vm.Script(code.replace(/^#.*$/m, ''));
  assert.match(code, /^#engine v8/);
  assert.ok(code.indexOf('numberOfChannels < 3') > 0 && code.indexOf('numberOfChannels < 3') < code.indexOf('.saveAs('));
});

const fakeRun = result => async ({ script, cwd }) => {
  const code = fs.readFileSync(script, 'utf8'), out = JSON.parse(code.match(/var RESULT = (".*?");/)[1]);
  if (result) fs.writeFileSync(out, JSON.stringify(result));
  return { code: 0, timedOut: false, minutes: 0.1, log: path.join(cwd, 'pixinsight-stdout.log') };
};
test('dualBand returns the file names and the leak check', async t => {
  const d = tmp(t), input = path.join(d, 'm.xisf'); fs.writeFileSync(input, 'x');
  const r = await dualBand({ input, outDir: d, name: 'Rosette_LP', workDir: path.join(d, 'w'), launch: fakeRun({ ok: true, solved: true }), readImage: () => haOnly(0.2, 0.28) });
  assert.equal(r.ha, path.join(d, 'Rosette_LP_Ha.xisf')); assert.equal(r.oiii, path.join(d, 'Rosette_LP_OIII.xisf'));
  assert.equal(r.solved, true); assert.match(r.warning, /0\.20/);
});
test('dualBand passes on the error the script reported', async t => {
  const d = tmp(t), input = path.join(d, 'm.xisf'); fs.writeFileSync(input, 'x');
  const o = { input, outDir: d, name: 'n', workDir: path.join(d, 'w'), readImage: () => haOnly(0.36, 0.28) };
  await assert.rejects(dualBand({ ...o, launch: fakeRun({ ok: false, error: 'needs a colour master' }) }), /needs a colour master/);
  await assert.rejects(dualBand({ ...o, launch: fakeRun(null) }), /no result.*pixinsight-stdout\.log/);
});
test('a master Node cannot read is still extracted, with the leak not measured', async t => {
  const d = tmp(t), input = path.join(d, 'm.xisf'); fs.writeFileSync(input, 'x');
  const r = await dualBand({ input, outDir: d, name: 'n', workDir: path.join(d, 'w'), launch: fakeRun({ ok: true, solved: false }), readImage: () => { throw new Error('compressed'); } });
  assert.equal(r.measured, null); assert.match(r.warning, /not measured/);
});
test('refuses a missing master', async t => {
  const d = tmp(t);
  await assert.rejects(dualBand({ input: path.join(d, 'no.xisf'), outDir: d, name: 'n', workDir: d }), /not found/);
});

test('dual-band command options', t => {
  const d = tmp(t);
  assert.deepEqual(dualBandOptions({ in: '/m/My master.xisf', outDir: d }), { input: '/m/My master.xisf', outDir: d, name: 'My_master', leak: { g: 0.36, b: 0.28 } });
  assert.deepEqual(dualBandOptions({ in: '/m/a.xisf', outDir: d, name: 'Veil East', leakG: '0.2', leakB: '0.1' }).leak, { g: 0.2, b: 0.1 });
  assert.throws(() => dualBandOptions({ in: '/m/a.xisf' }), /--out-dir is required/);
  assert.throws(() => dualBandOptions({ in: '/m/a.xisf', outDir: d, leakG: 'x' }), /--leak-g/);
  assert.throws(() => dualBandOptions({ in: '/m/a.xisf', outDir: d, leakB: '1.5' }), /--leak-b/);
});
test('dual-band command keeps existing files unless --force', t => {
  const d = tmp(t); fs.writeFileSync(path.join(d, 'a_OIII.xisf'), 'x');
  assert.throws(() => dualBandOptions({ in: '/m/a.xisf', outDir: d }), /a_OIII\.xisf exists.*--force/);
  assert.equal(dualBandOptions({ in: '/m/a.xisf', outDir: d, force: true }).name, 'a');
});
