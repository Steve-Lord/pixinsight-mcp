// HDR merge (files.RGBShort): fit, weight, PJSR build and the giga-run cache hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hdrFitScale, hdrWeight, hdrMergePjsr, hdrOutputPath, ensureHdrMaster, hdrMergeReport, HDR_DEFAULTS } from '../agents/ops/hdr-merge.mjs';

function synth(n, a, b, noise, seed = 1) {
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const S = new Float32Array(n), L = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = 0.0002 + 0.006 * rnd() * rnd(); S[i] = x; L[i] = Math.min(0.055, a * x + b + noise * (rnd() - 0.5) * x); }
  return { L, S };
}

test('fit recovers the exposure ratio and offset, ignoring clipped pixels', () => {
  const { L, S } = synth(200000, 9.6, 0.0004, 0.05);
  const f = hdrFitScale(L, S, 0.003, 0.7 * 0.055, 1);
  assert.ok(f.ok);
  assert.ok(Math.abs(f.a - 9.6) < 0.1, `a=${f.a}`);
  assert.ok(Math.abs(f.b - 0.0004) < 0.0003, `b=${f.b}`);
  assert.ok(f.rel < 0.05, `rel=${f.rel}`);
});

test('fit rejects outliers (stars that moved, hot pixels)', () => {
  const { L, S } = synth(100000, 10, 0, 0.02, 7);
  for (let i = 0; i < 3000; i++) L[i * 31] = 0.02 + (i % 7) * 0.001;   // unrelated values
  const f = hdrFitScale(L, S, 0.003, 0.0385, 1);
  assert.ok(Math.abs(f.a - 10) < 0.3, `a=${f.a}`);
});

test('fit fails cleanly with too few pixels', () => {
  const f = hdrFitScale(new Float32Array(10), new Float32Array(10), 0.1, 0.2, 1);
  assert.equal(f.ok, false);
});

test('weight is a smoothstep between the ramp ends', () => {
  assert.equal(hdrWeight(0.5, 0.7, 0.9), 0);
  assert.equal(hdrWeight(0.95, 0.7, 0.9), 1);
  assert.ok(Math.abs(hdrWeight(0.8, 0.7, 0.9) - 0.5) < 1e-9);
  assert.ok(hdrWeight(0.75, 0.7, 0.9) < 0.5);
});

test('PJSR embeds the helpers and the paths, and refuses mismatched geometry', () => {
  const js = hdrMergePjsr('/a/long.xisf', '/a/short.xisf', '/a/long_hdr.xisf');
  assert.match(js, /function hdrFitScale/);
  assert.match(js, /function hdrWeight/);
  assert.match(js, /geometry differs/);
  assert.ok(js.includes('"/a/short.xisf"') && js.includes('"/a/long_hdr.xisf"'));
  assert.ok(!/=>/.test(js.split('\n').slice(0, 40).join('\n')), 'helpers stay ES5');
  assert.equal(hdrOutputPath('/m/master_autocrop.xisf'), '/m/master_autocrop_hdr.xisf');
});

test('ensureHdrMaster builds once, then reuses while inputs and params are unchanged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdr-'));
  const long = path.join(dir, 'long.xisf'), short = path.join(dir, 'short.xisf');
  fs.writeFileSync(long, 'L'); fs.writeFileSync(short, 'S');
  const report = { fits: [{ a: 9.8, b: 0, n: 1000, rel: 0.03 }], replacedPx: 4000, replacedFrac: 0.001, mergedTop: 0.5, scale: 2 };
  let calls = 0;
  const ctx = { pjsr: async (code) => { calls++; const out = /var outPath = ("[^"]+")/.exec(code)[1]; fs.writeFileSync(JSON.parse(out), 'H'); return { status: 'ok', outputs: { consoleOutput: JSON.stringify(report) } }; } };
  const files = { RGB: long, RGBShort: short };
  const r1 = await ensureHdrMaster(ctx, files, { log: () => {} });
  assert.equal(r1.path, path.join(dir, 'long_hdr.xisf'));
  assert.equal(r1.reused, false);
  const r2 = await ensureHdrMaster(ctx, files, { log: () => {} });
  assert.equal(r2.reused, true);
  assert.equal(calls, 1);
  await ensureHdrMaster(ctx, { ...files, hdr: { rampLo: 0.6 } }, { log: () => {} });
  assert.equal(calls, 2, 'changed params rebuild');
  assert.equal(await ensureHdrMaster(ctx, { RGB: long }, { log: () => {} }), null);
  await assert.rejects(ensureHdrMaster(ctx, { RGB: long, RGBShort: path.join(dir, 'nope.xisf') }, { log: () => {} }), /missing/);
});

test('report warns on a poor fit (misaligned masters)', () => {
  const txt = hdrMergeReport({ fits: [{ a: 3, b: 0, n: 100, rel: 0.4 }], replacedPx: 1, replacedFrac: 0, mergedTop: 1, scale: 1 });
  assert.match(txt, /may not be aligned/);
  assert.ok(HDR_DEFAULTS.rampLo < HDR_DEFAULTS.rampHi && HDR_DEFAULTS.fitHi <= HDR_DEFAULTS.rampLo);
});
