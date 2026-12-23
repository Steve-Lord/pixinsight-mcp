// Same-image check: comparing two images (scripts/image-check/compare.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { writeXisf } from '../agents/ops/mosaic.mjs';
import { fingerprint, comparePixels, cleanText, cleanJson, differencePicture } from '../scripts/image-check/compare.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imgcheck-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const img = (name, w, h, c, change = () => {}, xml = '') => { const p = Array.from({ length: c }, (_, k) => Float32Array.from({ length: w * h }, (_, i) => 0.1 + 0.001 * (i % 50) + 0.1 * k)); change(p); const f = path.join(dir, name); writeXisf(f, w, h, c, p, xml); return f; };
const base = img('base.xisf', 60, 40, 3);

test('the same pixels are the same, whatever the header says', () => {
  const other = img('header.xisf', 60, 40, 3, () => {}, '<FITSKeyword name="DATE" value="2026" comment=""/>');
  assert.equal(comparePixels(base, other).same, true);
  assert.equal(fingerprint(base).sha, fingerprint(other).sha);
  assert.equal(fingerprint(base).size, '60x40x3');
});

test('one pixel off by a hair is a difference, marked as too small to see', () => {
  const r = comparePixels(base, img('hair.xisf', 60, 40, 3, p => { p[1][777] += 1e-6; }));
  assert.equal(r.same, false); assert.equal(r.tiny, true); assert.ok(r.max > 0 && r.max < 2e-6);
  assert.ok(Math.abs(r.share - 1 / 7200) < 1e-9);
  assert.notEqual(fingerprint(base).sha, fingerprint(path.join(dir, 'hair.xisf')).sha);
});

test('a visible difference is measured', () => {
  const r = comparePixels(base, img('seen.xisf', 60, 40, 3, p => { p[0][5] += 0.25; }));
  assert.equal(r.tiny, false); assert.ok(Math.abs(r.max - 0.25) < 1e-6);
});

test('not-a-number pixels never pass as equal to a number', () => {
  const r = comparePixels(base, img('nan.xisf', 60, 40, 3, p => { p[2][9] = NaN; }));
  assert.equal(r.same, false); assert.equal(r.tiny, false);
});

test('another size or channel count is a difference with a reason', () => {
  assert.match(comparePixels(base, img('size.xisf', 61, 40, 3)).reason, /60x40x3.*61x40x3/);
  assert.match(comparePixels(base, img('mono.xisf', 60, 40, 1)).reason, /60x40x3.*60x40x1/);
});

test('a plate solution is noticed', () => {
  assert.equal(fingerprint(base).solved, false);
  assert.equal(fingerprint(img('wcs.xisf', 60, 40, 3, () => {}, '<Property id="PCL:AstrometricSolution:ProjectionSystem" type="String">Gnomonic</Property>')).solved, true);
});

test('texts lose timings and temporary paths, and keep every measured number', () => {
  assert.equal(cleanText('GraXpert BGE complete (smoothing 0.5, 8 s). Stats: median=0.0342'), cleanText('GraXpert BGE complete (smoothing 0.5, 11 s). Stats: median=0.0342'));
  assert.notEqual(cleanText('median=0.0342'), cleanText('median=0.0343'));
  assert.equal(cleanText('took 8.31 s'), cleanText('took 9.1 s'));
  assert.equal(cleanText('saved /private/tmp/image-check-AbC123/case/a.xisf'), cleanText('saved /private/tmp/image-check-Zz9/case/a.xisf'));
  assert.equal(cleanText('agent  3  9s       0 (0)'), cleanText('agent  3  102s     0 (0)'), 'a column stays a column however long a step took');
  assert.equal(cleanText('agent  3  # s       0 (0)'), cleanText('agent  3  9s       0 (0)'), 'a text cleaned before is as good as a new one');
  assert.notEqual(cleanText('agent  3  9s       0 (0)'), cleanText('agent  3  9s       1 (0)'));
  assert.notEqual(cleanText('masks 3 shells'), cleanText('masks 4 shells'));
  assert.notEqual(cleanText('radius 5 stars'), cleanText('radius 6 stars'));
});

test('the picture shows three panels side by side', () => {
  const out = path.join(dir, 'd.png'); differencePicture(base, path.join(dir, 'seen.xisf'), out);
  const b = fs.readFileSync(out); assert.equal(b.toString('latin1', 1, 4), 'PNG');
  assert.ok(b.readUInt32BE(16) >= 180 && b.readUInt32BE(16) <= 200); assert.equal(b.readUInt32BE(20), 40);
});

test('the random id a brief gets is no part of its settings', () => {
  assert.equal(cleanJson({ briefId: 'brief_4567f7d4', a: 1 }), cleanJson({ briefId: 'brief_a54ad397', a: 1 }));
});

test('results lose time stamps and durations, at any depth', () => {
  const a = { createdAt: '2026-12-22T10:00:00.000Z', b: [{ prepSeconds: 4, keep: 1.25 }], c: { cachedAt: 'x', at: 'made 2026-12-22T10:00:00Z' } };
  assert.equal(cleanJson(a), cleanJson({ ...a, createdAt: 'y', c: { cachedAt: 'z', at: 'made 2027-01-02T10:00:00Z' } })); assert.match(cleanJson(a), /1\.25/); assert.notEqual(cleanJson(a), cleanJson({ ...a, b: [{ keep: 1.26 }] }));
});
