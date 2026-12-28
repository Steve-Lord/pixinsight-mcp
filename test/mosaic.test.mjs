import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { autoCropBox, buildMosaic, writeXisf, readXisf, readXisfHeader, parseXisfImage, xisfKeywords, subHint,
  debayerCode, solveGridCode, solveMosaicCode, cropMosaicData } from '../agents/ops/mosaic.mjs';

const rad = Math.PI / 180;
const parses = code => { new vm.Script(code); return true; };

// Inverse gnomonic projection about (a0, d0) in degrees.
function untan(xi, eta, a0, d0) {
  a0 *= rad; d0 *= rad; const rho = Math.hypot(xi, eta); if (!rho) return [a0 / rad, d0 / rad]; const c = Math.atan(rho);
  const dec = Math.asin(Math.cos(c) * Math.sin(d0) + eta * Math.sin(c) * Math.cos(d0) / rho);
  const ra = a0 + Math.atan2(xi * Math.sin(c), rho * Math.cos(d0) * Math.cos(c) - eta * Math.sin(d0) * Math.sin(c));
  return [ra / rad, dec / rad];
}
const sky = (ra, dec) => 0.2 + 0.05 * Math.sin((ra - 40) * 40) * Math.cos((dec - 60) * 30);

// Frames of W x H at `scale` "/px centred on (ra, dec), rotated by rot degrees, plus a per-frame sky offset.
function makeFrames(dir, specs, W = 400, H = 300, scale = 10) {
  fs.mkdirSync(path.join(dir, 'subs'), { recursive: true }); fs.mkdirSync(path.join(dir, 'grids'), { recursive: true });
  const s = scale / 3600 * rad;
  specs.forEach(({ ra, dec, rot, off }, i) => {
    const cr = Math.cos(rot * rad), sr = Math.sin(rot * rad);
    const toSky = (x, y) => { const u = (x - W / 2) * s, v = (y - H / 2) * s; return untan(-(cr * u - sr * v), -(sr * u + cr * v), ra, dec); };
    const planes = [0, 1, 2].map(() => new Float32Array(W * H));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [a, d] = toSky(x, y); for (let c = 0; c < 3; c++) planes[c][y * W + x] = sky(a, d) + off[c]; }
    const name = `f${i}`;
    writeXisf(path.join(dir, 'subs', name + '.xisf'), W, H, 3, planes);
    const grid = []; for (let y = 0; y <= H; y += 20) for (let x = 0; x <= W; x += 20) { const gx = Math.min(x, W - 0.5), gy = Math.min(y, H - 0.5); grid.push([gx, gy, ...toSky(gx, gy)]); }
    fs.writeFileSync(path.join(dir, 'grids', name + '.json'), JSON.stringify({ W, H, ra, dec, grid }));
  });
}

test('synthetic mosaic: reprojection recovers the sky and overlap matching removes frame offsets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaic-'));
  try {
    const specs = [
      { ra: 40.00, dec: 60.00, rot: 0, off: [0.00, 0.01, 0.02] },
      { ra: 40.12, dec: 60.00, rot: 7, off: [0.03, 0.00, -0.01] },
      { ra: 40.06, dec: 60.05, rot: -5, off: [-0.02, 0.02, 0.00] },
      { ra: 40.06, dec: 59.97, rot: 3, off: [0.01, -0.01, 0.01] },
    ];
    makeFrames(dir, specs);
    const m = buildMosaic({ gridsDir: path.join(dir, 'grids'), subsDir: path.join(dir, 'subs'), out: path.join(dir, 'master', 'syn'), scale: 10, margin: 2, match: true });
    assert.equal(m.frames, 4);
    assert.ok(Math.max(...m.rms) < 0.05, `polynomial fit rms ${m.rms}`);
    const img = readXisf(m.xisf), W = img.W, N = W * img.H, s = m.scale / 3600 * rad;
    // residual = mosaic - true sky, over pixels covered by >= 2 frames; after matching it should be one constant per channel
    for (let c = 0; c < 3; c++) {
      const r = [];
      for (let o = 0; o < N; o += 13) { if (m.count[o] < 2) continue; const x = o % W, y = Math.floor(o / W);
        const [a, d] = untan(-(x - m.crpix[0]) * s, -(y - m.crpix[1]) * s, m.ra0, m.dec0); r.push(img.data[c * N + o] - sky(a, d)); }
      r.sort((p, q) => p - q);
      const spread = r[Math.floor(r.length * 0.95)] - r[Math.floor(r.length * 0.05)];
      const meanOff = specs.reduce((t, f) => t + f.off[c], 0) / specs.length;
      assert.ok(r.length > 1000, 'overlap pixels');
      assert.ok(spread < 0.004, `channel ${c}: residual spread ${spread} (offsets ${specs.map(f => f.off[c])})`);
      assert.ok(Math.abs(r[r.length >> 1] - meanOff) < 0.004, `channel ${c}: level ${r[r.length >> 1]} vs mean offset ${meanOff}`);
    }
    // without matching, the per-frame offset model removes each frame's median: overlaps disagree less than raw offsets
    const cov = readXisf(path.join(dir, 'master', 'syn_coverage.xisf'));
    assert.equal(cov.C, 1);
    assert.ok(fs.existsSync(path.join(dir, 'master', 'syn_stf.png')));
    // crop data + TAN centre hint round-trip: hint for the crop centre equals the projection of that canvas pixel
    const box = autoCropBox(m.count, W, img.H, 2, 16);
    assert.ok(box && box.x1 - box.x0 >= 64 && box.y1 - box.y0 >= 64, JSON.stringify(box));
    const d = cropMosaicData(path.join(dir, 'master', 'syn'), box);
    const [ea, ed] = untan(-((box.x0 + box.x1) / 2 - m.crpix[0]) * s, -((box.y0 + box.y1) / 2 - m.crpix[1]) * s, m.ra0, m.dec0);
    assert.ok(Math.abs(d.ra - ea) < 1e-9 && Math.abs(d.dec - ed) < 1e-9);
    assert.equal(d.planes[0][0], img.data[box.y0 * W + box.x0]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('autoCropBox finds the largest fully covered rectangle', () => {
  const W = 200, H = 120, count = new Uint16Array(W * H);
  for (let y = 20; y < 100; y++) for (let x = 40; x < 180; x++) count[y * W + x] = 8;      // big block
  for (let y = 0; y < 120; y++) for (let x = 0; x < 20; x++) count[y * W + x] = 9;         // tall thin strip
  assert.deepEqual(autoCropBox(count, W, H, 6, 20), { x0: 40, x1: 180, y0: 20, y1: 100 });
  assert.deepEqual(autoCropBox(count, W, H, 9, 20), { x0: 0, x1: 20, y0: 0, y1: 120 });
  assert.equal(autoCropBox(count, W, H, 10, 20), null);
});

test('XISF header parsing: geometry, keywords and the solve hint', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xisf-'));
  try {
    const f = path.join(dir, 'a.xisf');
    writeXisf(f, 8, 4, 3, [0, 1, 2].map(() => new Float32Array(32)),
      `<FITSKeyword name="RA" value="38.5" comment=""/><FITSKeyword name="DEC" value="61.4" comment=""/><FITSKeyword name="XPIXSZ" value="2.9" comment=""/><FITSKeyword name="FOCALLEN" value="250" comment=""/><FITSKeyword name="OBJECT" value="'IC 1805 '" comment=""/>`);
    const h = readXisfHeader(f);
    assert.deepEqual(parseXisfImage(h), { W: 8, H: 4, C: 3, offset: 4096, length: 384 });
    assert.equal(xisfKeywords(h).OBJECT, 'IC 1805');
    const hint = subHint(h);
    assert.equal(hint.ra, 38.5); assert.equal(hint.dec, 61.4);
    assert.ok(Math.abs(hint.scale - 2.3927) < 1e-3);
    assert.throws(() => parseXisfImage(h.replace('sampleFormat="Float32"', 'sampleFormat="UInt16"')), /UInt16/);
    assert.throws(() => parseXisfImage(h.replace('<Image ', '<Image compression="zlib:384" ')), /compressed/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PixInsight phase code parses', () => {
  assert.ok(parses(debayerCode({ files: ['/r/a.fit', '/r/b.fit'], outDir: '/w/debayered/' })));
  assert.match(debayerCode({ files: ['/a'], outDir: '/w/' }), /DB\.outputDirectory = "\/w"/);
  assert.throws(() => debayerCode({ files: [], outDir: 'x', cfa: 'XTRANS' }), /cfa/);
  assert.ok(parses(solveGridCode({ file: '/w/a_d.xisf', out: '/w/grids/a_d.json', ra: 38.5, dec: 61.4, scale: 2.247 })));
  assert.ok(parses(solveMosaicCode({ file: '/m/x_nowcs.xisf', out: '/m/x.xisf', ra: '38.5', dec: '61.4', scale: 2.5, keywords: [['OBJECT', "'IC 1805'", ''], ['HISTORY', '', 'x']] })));
});

test('a file with 64-bit samples (a WBPP option) reads as 32-bit, and a picture written "like" it is a new 32-bit file', async () => {
  const { readPicture, writePicture } = await import('../agents/ops/finish-field.mjs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f64-')), f = path.join(dir, 'a.xisf');
  try {
    const px = Float64Array.from({ length: 4 * 2 * 3 }, (_, i) => i / 24), xml = off => `<?xml version="1.0"?><xisf version="1.0"><Image geometry="4:2:3" sampleFormat="Float64" bounds="0:1" colorSpace="RGB" location="attachment:${off}:${px.byteLength}"></Image></xisf>`;
    const head = Buffer.alloc(4096); head.write('XISF0100', 0, 'latin1'); head.writeUInt32LE(xml(4096).length, 8); head.write(xml(4096), 16, 'latin1'); fs.writeFileSync(f, Buffer.concat([head, Buffer.from(px.buffer)]));
    const r = readXisf(f); assert.equal(r.data.constructor, Float32Array); assert.equal(r.data.length, 24); assert.ok(Math.abs(r.data[17] - 17 / 24) < 1e-7);
    const p = readPicture(f), out = writePicture(path.join(dir, 'b.xisf'), { ...p, ch: p.ch.map(c => c.map(v => v / 2)) }, { like: f, png: false }), q = readXisf(out); assert.ok(Math.abs(q.data[17] - 17 / 48) < 1e-7);
    assert.throws(() => parseXisfImage(readXisfHeader(f)), /Float64/, 'who reads the bytes himself is still warned');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
