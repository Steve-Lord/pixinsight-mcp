// Fixed steering adjustments (spec 2026-12-11-steering-design "Fixed adjustments")
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ADJUSTMENTS, normaliseAdjustments, passOptions, pixelFn, blurFn, xisfDims, applyAdjustments, pixelPassCode } from '../agents/llm/steer-adjust.mjs';

const px = (r, g, b, o, d = null, c = null) => {
  const f = pixelFn();
  const R = [r], G = [g], B = [b];
  f(R, G, B, d && [d[0]], d && [d[1]], d && [d[2]], c && [c[0]], c && [c[1]], c && [c[2]], 1, o);
  return [R[0], G[0], B[0]];
};
const Y = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test('normalises: unknown dropped, values clamped, fixed order', () => {
  const r = normaliseAdjustments([{ name: 'stars', strength: 0.1 }, { name: 'hue', degrees: 45 }, { name: 'zoom' }, { name: 'saturation', amount: 'lots' }], ['A', 'B']);
  assert.deepEqual(r.applied, [{ name: 'hue', degrees: 20 }, { name: 'stars', strength: 0.3 }]);
  assert.deepEqual(r.dropped, ['zoom', 'saturation (amount is not a number)']);
  assert.ok(ADJUSTMENTS.stretch && ADJUSTMENTS.detail_colour && ADJUSTMENTS.stop);
});

test('detail_colour with an unknown label is dropped; the order puts it first', () => {
  const r = normaliseAdjustments([{ name: 'stretch', amount: 0.1 }, { name: 'detail_colour', detail: 'R-ghs3', colour: 'A' }, { name: 'detail_colour', detail: 'Q', colour: 'A' }], ['A', 'R-ghs3']);
  assert.deepEqual(r.applied.map(a => a.name), ['detail_colour', 'stretch']);
  assert.deepEqual(r.dropped, ['detail_colour (unknown label Q)']);
});

test('the pixel function: identity, hue towards orange, saturation, stretch, detail with colour', () => {
  const o0 = passOptions([]);
  assert.deepEqual(px(0.6, 0.1, 0.1, o0).map(v => +v.toFixed(6)), [0.6, 0.1, 0.1]);
  const warm = px(0.6, 0.1, 0.1, passOptions([{ name: 'hue', degrees: 15 }]));
  assert.ok(warm[1] > 0.1 + 0.015, `green rises towards orange: ${warm}`);
  assert.ok(Math.abs(Y(warm) - Y([0.6, 0.1, 0.1])) < 1e-6, 'luminance kept');
  const cool = px(0.6, 0.1, 0.1, passOptions([{ name: 'hue', degrees: -15 }]));
  assert.ok(cool[2] > 0.1 + 0.02, `blue rises towards magenta: ${cool}`);
  const grey = px(0.6, 0.1, 0.1, passOptions([{ name: 'saturation', amount: -0.5 }]));
  assert.ok(grey[0] - grey[1] < 0.5 * (0.6 - 0.1) + 1e-6);
  const bright = px(0.2, 0.2, 0.2, passOptions([{ name: 'stretch', amount: 0.2 }]));
  assert.ok(bright[0] > 0.25, `stretch more brightens mid-tones: ${bright}`);
  const dim = px(0.2, 0.2, 0.2, passOptions([{ name: 'stretch', amount: -0.2 }]));
  assert.ok(dim[0] < 0.17);
  // detail_colour: the detail pixel's luminance moved by dcShift (sky level of the colour image), with the colour
  // image's colour as proportions of its luminance, so a dim colour image still gives its full saturation
  const o = { ...passOptions([{ name: 'detail_colour', detail: 'X', colour: 'Y' }]), dcShift: -0.1 };
  const dc = px(0.1, 0.1, 0.1, o, [0.5, 0.5, 0.5], [0.15, 0.05, 0.05]);
  assert.ok(Math.abs(Y(dc) - 0.4) < 1e-6, `luminance ${Y(dc)}`);
  const yc = Y([0.15, 0.05, 0.05]);
  assert.ok(Math.abs(dc[0] / Y(dc) - 0.15 / yc) < 1e-6 && Math.abs(dc[2] / Y(dc) - 0.05 / yc) < 1e-6, `ratios ${dc}`);
  const dark = px(0.1, 0.1, 0.1, { ...o, dcShift: 0 }, [0.2, 0.2, 0.2], [0, 0, 0]);   // black colour pixel: grey, no blow-up
  assert.deepEqual(dark.map(v => +v.toFixed(6)), [0.2, 0.2, 0.2]);
  const clipped = px(0.99, 0.5, 0.0, passOptions([{ name: 'saturation', amount: 0.5 }]));
  assert.ok(clipped.every(v => v >= 0 && v <= 1));
});

test('xisfDims reads the geometry from the XISF header', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdims-'));
  const xml = '<?xml version="1.0"?><xisf version="1.0"><Image geometry="2900:1990:3" sampleFormat="Float32"/></xisf>';
  const head = Buffer.alloc(16); head.write('XISF0100', 0); head.writeUInt32LE(Buffer.byteLength(xml), 8);
  const f = path.join(dir, 'a.xisf'); fs.writeFileSync(f, Buffer.concat([head, Buffer.from(xml)]));
  assert.deepEqual(xisfDims(f), { w: 2900, h: 1990, c: 3 });
});

function fakeOps(dims = {}) {
  const calls = [];
  return { calls, dims: (f) => dims[f] || { w: 100, h: 80, c: 3 },
    async pixelPass(ctx, spec) { calls.push(spec); for (const f of [spec.outStarless, spec.outStars, spec.outImage]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); } } };
}

test('applies in one pass and writes three files', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adj-'));
  const ops = fakeOps();
  const r = await applyAdjustments({}, { from: { starless: '/s.xisf', stars: '/k.xisf' }, others: {}, adjustments: [{ name: 'hue', degrees: 8 }, { name: 'stars', strength: 0.7 }], outDir, ops });
  assert.equal(ops.calls.length, 1);
  const s = ops.calls[0];
  assert.equal(s.starless, '/s.xisf'); assert.equal(s.stars, '/k.xisf'); assert.equal(s.options.k, 0.7);
  assert.deepEqual([r.xisf, r.starless, r.stars], ['image', 'starless', 'stars'].map(n => path.join(outDir, `${n}.xisf`)));
  assert.deepEqual(r.notes, ['hue +8° towards orange', 'stars at 70%']);
});

test('detail_colour passes the other images and checks their sizes', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adj-'));
  const ops = fakeOps({ '/x.xisf': { w: 2800, h: 1990, c: 3 }, '/s.xisf': { w: 2900, h: 1990, c: 3 } });
  await assert.rejects(applyAdjustments({}, { from: { starless: '/s.xisf', stars: '/k.xisf', label: 'A' }, others: { 'R-ghs3': { starless: '/x.xisf' } },
    adjustments: [{ name: 'detail_colour', detail: 'R-ghs3', colour: 'A' }], outDir, ops }), /R-ghs3 and A differ in size \(2800x1990 vs 2900x1990\)/);
  assert.equal(ops.calls.length, 0);
  const ok = fakeOps();
  await applyAdjustments({}, { from: { starless: '/s.xisf', stars: '/k.xisf', label: 'A' }, others: { 'R-ghs3': { starless: '/x.xisf' } },
    adjustments: [{ name: 'detail_colour', detail: 'R-ghs3', colour: 'A' }], outDir, ops: ok });
  assert.equal(ok.calls[0].detail, '/x.xisf'); assert.equal(ok.calls[0].colour, '/s.xisf');
});

test('the PJSR pass is ES5-style, quotes paths and always closes its windows', () => {
  const code = pixelPassCode({ starless: "/a b/it's.xisf", stars: '/k.xisf', detail: null, colour: null, outStarless: '/o/s.xisf', outStars: '/o/k.xisf', outImage: '/o/i.xisf', options: passOptions([]) });
  assert.ok(!/=>|\blet\b|\bconst\b|`/.test(code), 'no arrows, let, const or template literals');
  assert.ok(code.includes(JSON.stringify("/a b/it's.xisf")));
  assert.match(code, /finally/);
  assert.match(code, /dcShift/);   // the sky-level shift is measured in the pass
});

test('detail_colour smooths the colour image before taking its colour (chroma grain)', () => {
  assert.equal(passOptions([{ name: 'detail_colour', detail: 'X', colour: 'Y' }]).chromaRadius, 3);
  assert.equal(passOptions([{ name: 'stretch', amount: 0.1 }]).chromaRadius, undefined);
  const blur = blurFn();
  const W = 15, H = 15, flat = new Float32Array(W * H).fill(0.4);
  blur(flat, W, H, 3);
  assert.ok(flat.every(v => Math.abs(v - 0.4) < 1e-6), 'a flat image stays flat, edges included');
  const imp = new Float32Array(W * H); imp[7 * W + 7] = 49;
  blur(imp, W, H, 3);
  assert.ok(Math.abs(imp[7 * W + 7] - 1) < 1e-5 && Math.abs(imp[4 * W + 4] - 1) < 1e-5 && imp[3 * W + 7] === 0, `7x7 box: ${imp[7 * W + 7]}, ${imp[4 * W + 4]}, ${imp[3 * W + 7]}`);
  assert.ok(Math.abs(imp.reduce((a, v) => a + v, 0) - 49) < 1e-3, 'mass kept away from the edges');
  const code = pixelPassCode({ starless: '/a', stars: '/b', detail: '/d', colour: '/c', outStarless: '/x', outStars: '/y', outImage: '/z', options: passOptions([{ name: 'detail_colour', detail: 'X', colour: 'Y' }]) });
  assert.match(code, /__blur\(C\[c\], W, H, o\.chromaRadius\)/);
});
