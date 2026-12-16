// Empty-sky colour reference and low-coverage levelling (spec docs/superpowers/specs/2026-12-15-sky-colour-and-coverage-design.md)
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chooseSkyBlocks, skyOffsets, skyTaperWeight, findCoverageMap, coverageZones, zoneWeights, seamCells, coverageBlockOk } from '../agents/ops/sky-coverage.mjs';

test('the sky reference is the darkest tenth of the interior blocks at full coverage', () => {
  const blocks = [];
  for (let i = 0; i < 200; i++) blocks.push({ lum: 0.1 + i * 0.001, med: [0.1, 0.1, 0.1], ok: true });
  blocks.push({ lum: 0.01, med: [0, 0, 0], ok: false });   // low coverage or border: never chosen
  const sel = chooseSkyBlocks(blocks);
  assert.equal(sel.length, 20);
  assert.ok(sel.every(b => b.ok && b.lum < 0.12));
  assert.equal(chooseSkyBlocks(blocks.slice(0, 50)).length, 12);   // at least 12 blocks
});

test('offsets lift each channel to the highest reference, so nothing clips', () => {
  const o = skyOffsets([0.060, 0.078, 0.082]);
  assert.deepEqual(o.map(v => +v.toFixed(3)), [0.022, 0.004, 0]);
});

test('on a stretched image the offset fades out above the sky', () => {
  assert.equal(skyTaperWeight(0.08, 0.08), 1);
  assert.equal(skyTaperWeight(0.10, 0.08), 1);
  assert.ok(Math.abs(skyTaperWeight(0.175, 0.08) - 0.5) < 1e-9);
  assert.equal(skyTaperWeight(0.30, 0.08), 0);
});

const cov = (w, h, fn) => ({ w, h, factor: 8, grid: Array.from({ length: w * h }, (_, i) => fn(i % w, Math.floor(i / w))) });

test('a coverage map beside the master is found when its grid matches the frame', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cov-'));
  const m = cov(440, 293, () => 62);
  fs.writeFileSync(path.join(dir, 'coverage_ic1805.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'masterRGB_ic1805.xisf'), 'x');
  assert.equal(findCoverageMap({ rgbPath: path.join(dir, 'masterRGB_ic1805.xisf'), W: 3520, H: 2344 }).w, 440);
  assert.equal(findCoverageMap({ rgbPath: path.join(dir, 'masterRGB_ic1805.xisf'), W: 3000, H: 2000 }), null);   // cropped frame: no match
  assert.equal(findCoverageMap({ rgbPath: path.join(dir, 'other.xisf'), W: 3520, H: 2344, explicit: path.join(dir, 'coverage_ic1805.json') }).h, 293);
});

test('zones are the coverage levels below the maximum with at least 0.5 % of the frame, highest first', () => {
  const m = cov(100, 100, (x, y) => (y < 10 ? 26 : (x < 2 ? 16 : (x === 99 && y === 99 ? 5 : 62))));
  assert.deepEqual(coverageZones(m), [26, 16]);   // 5 covers one cell: dropped
});

test('a zone weight is 0 at its boundary and ramps to 1 by the feather inside it', () => {
  const m = cov(100, 100, (x, y) => (y < 40 ? 26 : 62));
  const w = zoneWeights(m, 26, { featherPx: 128 });   // 16 cells
  assert.equal(w[50 * 100 + 50], 0);                   // full coverage: untouched
  assert.ok(w[39 * 100 + 50] > 0 && w[39 * 100 + 50] < 0.15);   // one cell inside
  assert.equal(w[10 * 100 + 50], 1);                   // deep inside
});

// A ring 256 px wide took in brighter Hα beside IC1805's top-right triangle and lifted the emptier zone into a grey band:
// the step is measured on narrow strips either side of the boundary, where the content matches.
test('the seam strips are the zone and higher-coverage cells within 64 px of the boundary', () => {
  const m = cov(100, 100, (x, y) => (y < 40 ? 26 : 62));
  const r = seamCells(m, 26, { edgePx: 64 });   // 8 cells
  assert.equal(r[39 * 100 + 50], 1);   // zone side
  assert.equal(r[33 * 100 + 50], 1);
  assert.equal(r[20 * 100 + 50], 0);   // deep in the zone
  assert.equal(r[40 * 100 + 50], 2);   // higher-coverage side
  assert.equal(r[47 * 100 + 50], 2);
  assert.equal(r[60 * 100 + 50], 0);
});

test('a sky block counts only where every covered cell is at full coverage', () => {
  const m = cov(100, 100, (x, y) => (x < 10 ? 26 : 62));
  assert.equal(coverageBlockOk(m, 0, 0, 64, 64), false);
  assert.equal(coverageBlockOk(m, 200, 200, 64, 64), true);
  assert.equal(coverageBlockOk(null, 0, 0, 64, 64), true);   // no map: every block is fine
});

// A fake PixInsight: one block-measure answer (a teal sky: dark blocks R 0.05, G/B 0.075), then records the PixelMath.
function fakeCtx({ median }) {
  const calls = [];
  const blocks = [];
  for (let y = 0; y < 2000; y += 64) for (let x = 0; x < 3000; x += 64) {
    const dark = x > 1000 && x < 2000;   // a band of empty sky
    blocks.push([x, y, dark ? 0.05 : 0.2, dark ? 0.075 : 0.15, dark ? 0.075 : 0.12]);
  }
  return { calls, pjsr: async (code) => {
    calls.push(code);
    if (/blocks:out/.test(code)) return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ W: 3000, H: 2000, median, blocks }) } };
    return { status: 'ok', outputs: { consoleOutput: 'OK' } };
  } };
}

test('neutralizeSky lifts red on the empty sky of a linear image everywhere', async () => {
  const { neutralizeSky } = await import('../agents/ops/sky-coverage.mjs');
  const ctx = fakeCtx({ median: 0.01 });
  const r = await neutralizeSky(ctx, 'v');
  assert.deepEqual(r.offsets.map(v => +v.toFixed(3)), [0.025, 0, 0]);
  assert.equal(r.tapered, false);
  assert.match(ctx.calls[1], /P\.expression='min\(1,\$T\+0\.0250000\*1\)'/);
});

test('on a stretched image the offset is tapered above the sky', async () => {
  const { neutralizeSky } = await import('../agents/ops/sky-coverage.mjs');
  const ctx = fakeCtx({ median: 0.12 });
  const r = await neutralizeSky(ctx, 'v');
  assert.equal(r.tapered, true);
  assert.match(ctx.calls[1], /0\.2126\*\$T\[0\]/);
});

test('the run_background_neutralization tool neutralises on the empty sky', async () => {
  const { TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
  assert.match(TOOL_CATALOG.run_background_neutralization.definition.description, /EMPTY sky/);
  const ctx = fakeCtx({ median: 0.12 });
  const r = await TOOL_CATALOG.run_background_neutralization.handler(ctx, null, {}, { view_id: 'starless' });
  assert.match(r.text, /empty sky/i);
  assert.match(r.text, /R\/G\/B \+0\.0250\/\+0\.0000\/\+0\.0000/);
});
