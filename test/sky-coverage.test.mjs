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

test('a zone takes the full offset, blended across its boundary', () => {
  const m = cov(100, 100, (x, y) => (y < 40 ? 26 : 62));
  // 2026-12-16: a weight that ramped up from 0 at the boundary left the step at the line itself (IC1805 top strip
  // unchanged); the zone takes the full offset and the blend straddles the boundary
  const w = zoneWeights(m, 26, { featherPx: 16 });     // 8 px cells: +-2 cells either side of the line
  assert.equal(w[50 * 100 + 50], 0);                   // full coverage, away from the line: untouched
  assert.ok(w[39 * 100 + 50] > 0.5 && w[39 * 100 + 50] < 1);   // one cell inside: past half
  assert.ok(w[40 * 100 + 50] > 0 && w[40 * 100 + 50] < 0.5);   // one cell outside: a little
  assert.equal(w[36 * 100 + 50], 1);                   // four cells inside: full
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

// 2026-12-16 IC1805 run 00760a97: the linear levelling found ~0.0001 steps; the stretch made them a blue band (A, steer E)
test('stretchedSkyPass levels coverage zones, then neutralises the sky tapered, on the stretched view', async () => {
  const { stretchedSkyPass } = await import('../agents/ops/sky-coverage.mjs');
  const calls = [], logs = [];
  const cov = { w: 4, h: 4, factor: 8, grid: new Array(16).fill(62) };
  const r = await stretchedSkyPass({}, 'IC1805__r_mas', { cov, log: (s) => logs.push(s),
    level: async (_c, v, c) => { calls.push(['level', v, c === cov]); return [{ level: 26, offsets: [0.002, 0.011, 0.014] }]; },
    neutral: async (_c, v, o) => { calls.push(['neutral', v, o.taper, o.cov === cov]); return { blocks: 139, refs: [0.05, 0.07, 0.07], offsets: [0.02, 0, 0], tapered: true }; } });
  assert.deepEqual(calls, [['level', 'IC1805__r_mas', true], ['neutral', 'IC1805__r_mas', 'auto', true]]);
  assert.equal(r.zones.length, 1);
  assert.match(logs.join('\n'), /coverage 26.*0\.0110/);
});

test('stretchedSkyPass without a coverage map only neutralises, and a levelling failure does not stop it', async () => {
  const { stretchedSkyPass } = await import('../agents/ops/sky-coverage.mjs');
  const calls = [], logs = [];
  const neutral = async () => { calls.push('neutral'); return { blocks: 12, refs: [0, 0, 0], offsets: [0, 0, 0], tapered: true }; };
  await stretchedSkyPass({}, 'v', { cov: null, log: () => {}, level: async () => { calls.push('level'); return []; }, neutral });
  assert.deepEqual(calls, ['neutral']);
  calls.length = 0;
  await stretchedSkyPass({}, 'v', { cov: { grid: [] }, log: (s) => logs.push(s), level: async () => { throw new Error('boom'); }, neutral });
  assert.deepEqual(calls, ['neutral']);
  assert.match(logs.join('\n'), /skipped \(boom\)/);
});

// prep may crop (corner wedges, autocrop) after reading the map; a cropped frame would be levelled in the wrong place
test('levelCoverage refuses a frame that no longer matches the coverage map', async () => {
  const { levelCoverage } = await import('../agents/ops/sky-coverage.mjs');
  const grid = []; for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) grid.push(x > 30 ? 26 : 62);
  const codes = [];
  const ctx = { pjsr: async (c) => { codes.push(c); return { status: 'error', error: { message: 'frame size does not match the coverage map' } }; } };
  await assert.rejects(levelCoverage(ctx, 'v', { w: 40, h: 40, factor: 8, grid }), /does not match/);
  assert.match(codes[0], /Math\.ceil\(W\/f\)!==cw\|\|Math\.ceil\(H\/f\)!==ch/);
});

// 2026-12-16: IC1805's 16-sub level is three separate pieces (top strip, left edge, bottom-left corner); one offset for
// all of them left the top strip half levelled, with its line at y ~200 px
test('levelCoverage measures and levels each separate piece of a zone on its own', async () => {
  const { levelCoverage, zonePieces } = await import('../agents/ops/sky-coverage.mjs');
  const grid = []; for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) grid.push(y < 6 ? 16 : (x < 3 ? 16 : 62));
  // the top strip and the left edge touch: one piece; a separate bottom-right patch is a second piece
  for (let y = 50; y < 60; y++) for (let x = 60; x < 80; x++) grid[y * 80 + x] = 16;
  const cov = { w: 80, h: 60, factor: 8, grid };
  const pieces = zonePieces(cov, 16);
  assert.equal(pieces.length, 2);
  assert.ok(pieces.every(p => p.grid.filter(v => v === 16).length > 0 && p.grid.length === grid.length));
  const codes = [];
  const ctx = { pjsr: async (c) => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: '{"off":[0.01,0.01,0.01],"zp":[0,0,0],"gp":[0,0,0]}' } }; } };
  const out = await levelCoverage(ctx, 'v', cov);
  assert.equal(codes.filter(c => /var role=/.test(c)).length, 2);
  assert.deepEqual(out.map(z => z.level), [16, 16]);
  assert.ok(out.every(z => typeof z.cells === 'number' && z.cells > 0));
});

// 2026-12-16 run 13522fa2: desaturating by the noise excess of fewer subs over-corrected the 16-sub strip and left the
// 26/52-sub zones blue (B-R 0.000/+0.006 vs -0.015 at full coverage): the cast is about the same in every low zone.
// Each piece's dark-sky colour is matched to the full-coverage sky instead.
test('matchEdgeColour runs once per low-coverage piece, small edge pieces included, with the sky taper and the frame check', async () => {
  const { matchEdgeColour } = await import('../agents/ops/sky-coverage.mjs');
  // 100 x 100 cells: a top strip (26), a thin left edge (16, 0.2 % of the frame) and full coverage elsewhere
  const m = cov(100, 100, (x, y) => (y < 10 ? 26 : (x < 1 && y > 50 && y < 70 ? 16 : 62)));
  const codes = [];
  const ctx = { pjsr: async (c) => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: '{"shift":[0.01,0,-0.01],"sky":0.05,"n":[10,20]}' } }; } };
  const r = await matchEdgeColour(ctx, 'starless', m);
  assert.equal(codes.length, 2);
  assert.deepEqual(r.map(p => p.level), [26, 16]);
  assert.deepEqual(r[0].shift, [0.01, 0, -0.01]);
  for (const c of codes) {
    assert.match(c, /does not match the coverage map/);
    assert.match(c, /lift=0\.02, span=0\.15/);
  }
  // only the rows the piece and its blend reach are touched: the 16-sub piece starts well below the top
  assert.match(codes[1], /y0=(3[6-9]\d|4\d\d)\b/);
});

test('matchEdgeColour does nothing on a full-coverage map', async () => {
  const { matchEdgeColour } = await import('../agents/ops/sky-coverage.mjs');
  const codes = [];
  const r = await matchEdgeColour({ pjsr: async (c) => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: '{}' } }; } }, 'v', cov(10, 10, () => 62));
  assert.deepEqual(r, []);
  assert.equal(codes.length, 0);
});

test('stretchedSkyPass levels, then matches the edge sky colour, then neutralises', async () => {
  const { stretchedSkyPass } = await import('../agents/ops/sky-coverage.mjs');
  const calls = [];
  await stretchedSkyPass({}, 'v', { cov: { grid: [] }, log: () => {},
    level: async () => { calls.push('level'); return []; },
    match: async () => { calls.push('match'); return [{ level: 16, shift: [0.01, 0, -0.01] }]; },
    neutral: async () => { calls.push('neutral'); return { blocks: 1, refs: [0, 0, 0], offsets: [0, 0, 0], tapered: true }; } });
  assert.deepEqual(calls, ['level', 'match', 'neutral']);
});
