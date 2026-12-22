import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { skyBlocks, fitSky, subtractSky, starColour, screen, lift, outline } from '../agents/ops/finish-field.mjs';
import { writePng16 } from '../agents/ops/mosaic.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const picture = (W, H, f) => { const ch = [0, 1, 2].map(() => new Float32Array(W * H)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f(x, y).forEach((v, c) => { ch[c][y * W + x] = v; }); return { W, H, ch }; };
const lumAt = (ch, k) => 0.2126 * ch[0][k] + 0.7152 * ch[1][k] + 0.0722 * ch[2][k], median = a => Float32Array.from(a).sort()[a.length >> 1];

// ---------- sky ----------
const rnd0 = random(5), hazy = picture(640, 512, (x, y) => { const g = 0.004 * (rnd0() - 0.5), neb = Math.hypot(x - 400, y - 250) < 90 ? 0.3 : 0; return [0.06 + 2e-5 * x + g + neb, 0.05 + 1e-5 * y + g + neb * 0.5, 0.055 + 3e-8 * (x - 320) ** 2 + g + neb * 0.4]; });

test('sky fit: a tilted, coloured sky becomes flat grey, the nebula stays', () => {
  const b = skyBlocks(hazy); assert.equal(b.length, 80); assert.deepEqual(b[1].slice(0, 2), [96, 32]);
  const fit = fitSky(b, 640, 512), r = subtractSky(hazy, fit), after = skyBlocks({ ...hazy, ch: r }).sort((p, q) => p[3] - q[3]).slice(0, 50);
  for (const e of after) for (let c = 0; c < 3; c++) assert.ok(Math.abs(e[2 + c] - fit.T) < 8e-4, `${e} grey ${fit.T}`);
  assert.equal(fit.used, 24); assert.ok(fit.T > 0.05 && fit.T < 0.06); const k = 250 * 640 + 400; assert.ok(Math.abs((r[0][k] - r[2][k]) - 0.18) < 0.01);
});

test('sky fit: blocks on the black outline are left out', () => {
  const cut = { ...hazy, ch: hazy.ch.map(a => a.map((v, k) => (k % 640 < 200 ? 0 : v))) }, all = skyBlocks(cut), some = skyBlocks(cut, { min: 0.01 });
  assert.equal(all.length, 80); assert.equal(some.length, 56, 'three of ten columns are mostly black'); assert.ok(some.every(b => Math.min(...b.slice(2)) >= 0.01)); assert.ok(Math.abs(fitSky(some, 640, 512).T - fitSky(skyBlocks(hazy), 640, 512).T) < 0.003);
});

test('sky fit refuses too few blocks', () => assert.throws(() => fitSky(skyBlocks(hazy).slice(0, 10), 640, 512), /sky/));

// ---------- stars: the linear master is 5 px wider on the left and 3 px on top than the finished picture ----------
const W = 300, H = 240, OFF = [5, 3], COLOURS = [[1.5, 1, 0.6], [1, 1, 1], [0.6, 1, 1.5], [0.7, 1.6, 0.7]];
const rnd1 = random(11), spots = Array.from({ length: 80 }, (_, i) => ({ x: 12 + Math.floor(rnd1() * (W - 24)), y: 12 + Math.floor(rnd1() * (H - 24)), c: COLOURS[i % 8 === 7 ? 3 : i % 3], p: 0.02 + 0.03 * rnd1() }));
const light = (x, y, dx, dy) => spots.reduce((s, q) => { const r2 = (x - dx - q.x) ** 2 + (y - dy - q.y) ** 2; if (r2 < 60) { const g = q.p * Math.exp(-r2 / 4.5); return s.map((v, c) => v + g * q.c[c]); } return s; }, [0, 0, 0]);
const linear = picture(W + 8, H + 6, (x, y) => light(x, y, ...OFF).map((v, c) => v + [0.01, 0.012, 0.009][c] + 2e-4 * (rnd1() - 0.5)));
const layer = picture(W, H, (x, y) => { const l = light(x, y, 0, 0)[1], v = Math.min(1, 25 * l); return [v, v, v]; });
const at = s => s.y * W + s.x, alone = s => spots.every(q => q === s || Math.hypot(q.x - s.x, q.y - s.y) > 14);

test('star colour: finds the crop, gives stars their colour, keeps their brightness', () => {
  const r = starColour(linear, layer, { strength: 1.5 }); assert.deepEqual(r.off, OFF); assert.ok(r.starPixels > 300);
  let red = 0, blue = 0; for (const s of spots.filter(alone)) { const k = at(s), [a, , b] = r.ch.map(c => c[k]); if (s.c === COLOURS[0]) { assert.ok(a > b * 1.3); red++; } if (s.c === COLOURS[2]) { assert.ok(b > a * 1.3); blue++; } if (Math.max(...r.ch.map(c => c[k])) < 1) assert.ok(Math.abs(lumAt(r.ch, k) - lumAt(layer.ch, k)) < 1e-6); }
  assert.ok(red > 5 && blue > 5); assert.deepEqual([...layer.ch[0].slice(0, 5)], [...picture(W, H, (x, y) => { const v = Math.min(1, 25 * light(x, y, 0, 0)[1]); return [v, v, v]; }).ch[0].slice(0, 5)], 'the input is left alone');
});

test('star colour: green lies midway between red and blue, unless the measured green is asked for', () => {
  const s = spots.find(q => q.c === COLOURS[3] && alone(q)), k = at(s) + 2, usual = starColour(linear, layer, {}), own = starColour(linear, layer, { measuredGreen: true });
  assert.ok(Math.abs(usual.ch[1][k] - (usual.ch[0][k] + usual.ch[2][k]) / 2) < 1e-6); assert.ok(own.ch[1][k] > own.ch[0][k] * 1.4 && own.ch[1][k] > own.ch[2][k] * 1.4);
});

test('star colour: a clipped star turns white', () => {
  const s = spots.find(q => q.c === COLOURS[0] && alone(q) && q.p > 0.04), k = at(s), r = starColour(linear, layer, { clip: 0.045 }); assert.equal(r.ch[0][k], r.ch[1][k]); assert.equal(r.ch[1][k], r.ch[2][k]);
  const plain = starColour(linear, layer, {}); assert.ok(plain.ch[0][k] > plain.ch[2][k]);
});

test('star colour: reduce makes stars darker and keeps their colour', () => {
  const a = starColour(linear, layer, {}), b = starColour(linear, layer, { reduce: 1.5 }), s = spots.find(q => q.c === COLOURS[0] && alone(q)), k = at(s) + 2, la = lumAt(a.ch, k), lb = lumAt(b.ch, k);
  assert.ok(la > 0.05 && la < 0.95); assert.ok(Math.abs(lb - la ** 1.5) < 1e-5); assert.ok(Math.abs(a.ch[0][k] / a.ch[2][k] - b.ch[0][k] / b.ch[2][k]) < 1e-4);
});

test('star colour: no usable star, or a linear master that is too small, is refused', () => {
  assert.throws(() => starColour(picture(W, H, () => [0.01, 0.01, 0.01]), layer, {}), /no usable star/); assert.throws(() => starColour(layer, linear, {}), /smaller than the star layer/);
  assert.throws(() => starColour(linear, layer, { maxLevel: 0.001 }), /no usable star/);
});

// ---------- the rest ----------
test('screen puts stars on a base', () => { const r = screen(picture(1, 1, () => [0.2, 0.5, 1]), picture(1, 1, () => [0.5, 0, 0.3])); assert.deepEqual(r.map(a => +a[0].toFixed(6)), [0.6, 0.5, 1]); assert.throws(() => screen(layer, linear), /different sizes/); });

test('lift: reaches the target median, keeps the colour ratios, never passes 1', () => {
  const p = picture(200, 150, (x, y) => [0.02 + x / 260, 0.03 + x / 400, 0.02 + y / 500]), r = lift(p, { target: 0.4 }), m = r.ch.map(median);
  assert.ok(Math.abs(0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2] - 0.4) < 0.03, `${m}`); let top = 0;
  for (let k = 0; k < 30000; k += 7) { top = Math.max(top, r.ch[0][k]); assert.ok(Math.abs(r.ch[0][k] / r.ch[1][k] - p.ch[0][k] / p.ch[1][k]) < 1e-4); } assert.ok(top <= 1); assert.ok(r.midtone > 0 && r.midtone < 0.5);
  assert.equal(lift(p, { midtone: 0.387 }).midtone, 0.387); assert.throws(() => lift(p, {}), /target or midtone/); assert.throws(() => lift(p, { target: 1.2 }), /between 0 and 1/);
});

test('lift: with a coverage mask the outline does not count for the median', () => {
  const inside = x => x >= 120, p = picture(200, 150, x => (inside(x) ? [0.1, 0.1, 0.1] : [0, 0, 0])), cov = Float32Array.from({ length: 30000 }, (_, k) => +inside(k % 200)), r = lift(p, { target: 0.2, coverage: cov });
  assert.ok(Math.abs(r.ch[1][199] - 0.2) < 1e-6); assert.equal(r.ch[1][0], 0); assert.throws(() => lift(p, { target: 0.2 }), /median is 0/);
});

test('outline: black outside, one soft pixel at the edge', () => {
  const p = picture(20, 10, () => [0.6, 0.6, 0.6]), cov = Float32Array.from({ length: 200 }, (_, k) => +(k % 20 >= 8)), r = outline(p, cov), row = [...r[0].slice(100, 120)].map(v => +v.toFixed(4));
  assert.deepEqual(row.slice(6, 11), [0, 0, 0.4, 0.6, 0.6]); assert.throws(() => outline(p, new Float32Array(5)), /coverage mask/);
});

test('16-bit PNG: the pixel values, rounded to 1 of 65535', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'png16-')), 'a.png'); writePng16(f, 3, 2, [[0, 0.25, 1, 0.5, 0.1, 2], [0, 0, 0, 0, 0, -1], [1, 1, 1, 1, 1, 1]].map(a => Float32Array.from(a)));
  const b = fs.readFileSync(f), n = b.indexOf('IDAT'), raw = zlib.inflateSync(b.subarray(n + 4, n + 4 + b.readUInt32BE(n - 4))); assert.equal(b[24], 16); assert.equal(raw.length, 2 * (3 * 6 + 1));
  assert.deepEqual([0, 1, 2].map(x => raw.readUInt16BE(1 + x * 6)), [0, 16384, 65535]); assert.deepEqual([0, 1, 2].map(x => raw.readUInt16BE(20 + x * 6)), [32768, 6554, 65535]); assert.equal(raw.readUInt16BE(20 + 14), 0);
  writePng16(f, 1, 1, [[0.5 / 65535], [1.5 / 65535], [2.5 / 65535]].map(a => Float32Array.from(a))); const c = fs.readFileSync(f), m = c.indexOf('IDAT'), one = zlib.inflateSync(c.subarray(m + 4, m + 4 + c.readUInt32BE(m - 4))); assert.deepEqual([1, 3, 5].map(i => one.readUInt16BE(i)), [0, 2, 2], 'halves go to the even number, as in PixInsight'); fs.rmSync(path.dirname(f), { recursive: true });
});

// ---------- files, white cores, green cast ----------
import { readPicture, writePicture, coreMask, whitenCores, brightLevels, removeGreen } from '../agents/ops/finish-field.mjs';
import { writeXisf, readXisfHeader } from '../agents/ops/mosaic.mjs';

test('a picture written like another keeps its header, solution and all; a one-channel file is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'like-')), a = path.join(dir, 'a.xisf'), b = path.join(dir, 'b.xisf'), p = picture(9, 7, (x, y) => [x / 9, y / 7, 0.5]); writeXisf(a, 9, 7, 3, p.ch, '<Property id="PCL:AstrometricSolution:X" type="String">here</Property>');
  const q = { ...p, ch: p.ch.map(v => v.map(z => z / 2)) }; writePicture(b, q, { like: a }); assert.match(readXisfHeader(b), /AstrometricSolution:X/); assert.deepEqual(readPicture(b).ch, q.ch); assert.deepEqual(readPicture(a).ch, p.ch); assert.ok(fs.existsSync(path.join(dir, 'b.png')));
  assert.throws(() => writePicture(a, q, { like: a }), /its own input/); writePicture(b, picture(3, 3, () => [1, 1, 1]), { like: a }); assert.equal(readPicture(b).W, 3, 'another size: a plain file');
  writeXisf(b, 3, 3, 1, [new Float32Array(9)]); assert.throws(() => readPicture(b), /b\.xisf.*1 channel/); assert.throws(() => readPicture(path.join(dir, 'c.xisf')), /not found/); fs.rmSync(dir, { recursive: true });
});

test('white cores: the mask rises from `from` over `span`, and under it a pixel takes its brightest channel', () => {
  const m = coreMask(picture(4, 1, x => [[0.1, 0.2, 0.3][x] ?? 0, [0.45, 0.6, 0.9][x] ?? 0, 0]), { from: 0.45, span: 0.3 }); assert.deepEqual([...m].map(v => +v.toFixed(4)), [0, 0.5, 1, 0]);
  const r = whitenCores(picture(3, 1, () => [0.9, 0.4, 0.2]), Float32Array.from([0, 0.25, 0.8])); assert.deepEqual(r.map(a => [...a].map(v => +v.toFixed(3))), [[0.9, 0.9, 0.9], [0.4, 0.65, 0.9], [0.2, 0.55, 0.9]]);
  assert.throws(() => coreMask(layer, { from: 0.4 }), /span/); const l = brightLevels(linear); assert.ok(l.p999 < l.p9999 && l.p9999 <= l.max);
});

test('green cast: only the blurred excess goes, brightness stays, red and blue areas untouched', () => {
  const p = picture(2, 1, x => (x ? [0.5, 0.2, 0.3] : [0.2, 0.4, 0.2])), r = removeGreen(p, p, 1); assert.ok(Math.abs(lumAt(r, 0) - lumAt(p.ch, 0)) < 1e-3); assert.ok(r[1][0] < 0.35 && r[0][0] > 0.3); assert.deepEqual(r.map(a => +a[1].toFixed(6)), [0.5, 0.2, 0.3]);
});

test('a picture whose place in the larger master is not clear is refused, one with the same stars is found', async () => {
  const { cropLike } = await import('../agents/ops/finish-field.mjs'); let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, field = (w, h, n) => { const a = new Float32Array(w * h).fill(0.01); for (let i = 0; i < n; i++) { const x = 2 + Math.floor(rnd() * (w - 4)), y = 2 + Math.floor(rnd() * (h - 4)), v = 0.3 + 0.6 * rnd(); a[y * w + x] = v; for (const d of [1, -1, w, -w]) a[y * w + x + d] = Math.max(a[y * w + x + d], v / 2); } return { W: w, H: h, ch: [a, a, a] }; };
  const master = field(300, 260, 260), cutOut = new Float32Array(200 * 180); for (let y = 0; y < 180; y++) cutOut.set(master.ch[1].subarray((y + 33) * 300 + 41, (y + 33) * 300 + 241), y * 200); const own = { W: 200, H: 180, ch: [cutOut, cutOut, cutOut] };
  assert.deepEqual(cropLike(master, own).ch[1], cutOut); assert.throws(() => cropLike(master, field(200, 180, 110)), /cannot tell where the 200x180 picture lies in the 300x260 linear master/);
});
