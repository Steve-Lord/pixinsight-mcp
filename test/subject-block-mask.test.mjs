// galaxyBlockMask picks the subject component on a 24 px block grid. Crescent 2026-11-24: a broad Ha glow along the
// right frame edge was the largest bright component, so the inventory centre landed in the corner (3036,228) instead
// of on the nebula. A component that touches the frame edge AND peaks at the edge is a glow; a frame-filling galaxy
// (M31) touches every edge but peaks at its interior nucleus and must still win.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'blockmask-'));
process.env.PIXINSIGHT_MCP_NATIVE = '0';
const { galaxyBlockMask } = await import('../agents/ops/subject-metrics.mjs');

const W = 40, H = 30, SKY = 0.1;
const grid = () => new Array(W * H).fill(SKY);
const set = (g, x, y, v) => { g[y * W + x] = v; };
const fill = (g, x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(g, x, y, v); };
const has = (m, x, y) => m.bits[y * W + x] === '1';

test('compact interior subject beats a larger edge glow that peaks at the edge', () => {
  const g = grid();
  fill(g, 15, 12, 20, 17, 0.3);                       // nebula: 36 blocks, interior
  for (let y = 0; y < H; y++) for (let x = 35; x < W; x++) set(g, x, y, 0.13 + 0.02 * (x - 35)); // glow: 150 blocks, brightest at x=39
  set(g, 39, 2, 0.25);
  const m = galaxyBlockMask(g, W, H);
  assert.ok(has(m, 17, 14), 'nebula chosen');
  assert.ok(!has(m, 39, 2), 'edge glow not chosen');
  assert.equal(m.blocks, 36);
});

test('a thin shell broken into small pieces is grouped and beats the edge glow (Crescent grid)', () => {
  // Crescent prep grid 2026-11-24: the shell splits into 12 + 12 + 8 blocks above sky+0.02, each < 20
  const g = grid();
  fill(g, 15, 10, 17, 13, 0.27);                      // 12 blocks (peak wall)
  fill(g, 13, 15, 15, 18, 0.26);                      // 12 blocks, 1-block gap below-left
  fill(g, 10, 16, 11, 19, 0.2);                       // 8 blocks, 1-block gap further left
  for (let y = 0; y < H; y++) for (let x = 35; x < W; x++) set(g, x, y, 0.13 + 0.02 * (x - 35));
  set(g, 39, 2, 0.25);
  const m = galaxyBlockMask(g, W, H);
  assert.ok(has(m, 16, 11) && has(m, 14, 16) && has(m, 10, 17), 'all shell pieces chosen');
  assert.ok(!has(m, 39, 2), 'edge glow not chosen');
  assert.equal(m.blocks, 32);
});

test('frame-filling galaxy (touches both side edges, nucleus interior) still wins', () => {
  const g = grid();
  // the sky is the median block, so a real frame-filler still leaves > 50% sky blocks: a full-width disc band (40%)
  fill(g, 0, 9, W - 1, 20, 0.18);
  fill(g, 18, 13, 21, 16, 0.6);                       // nucleus
  fill(g, 30, 2, 34, 6, 0.3);                         // 25-block interior blob (a satellite / companion)
  const m = galaxyBlockMask(g, W, H);
  assert.ok(has(m, 19, 14), 'galaxy chosen');
  assert.equal(m.blocks, 480);
});

test('galaxy cut by the frame edge but peaking inside is kept over a small interior blob', () => {
  const g = grid();
  fill(g, 0, 5, 20, 25, 0.2); fill(g, 8, 13, 10, 16, 0.5); // half-galaxy off the left edge, nucleus 8 blocks in
  fill(g, 30, 10, 34, 14, 0.3);                       // 25-block interior blob
  const m = galaxyBlockMask(g, W, H);
  assert.ok(has(m, 9, 14), 'cut galaxy chosen');
  assert.ok(!has(m, 32, 12));
});

test('edge glow is kept when no interior component is big enough (>= 20 blocks)', () => {
  const g = grid();
  for (let y = 0; y < H; y++) for (let x = 35; x < W; x++) set(g, x, y, 0.13 + 0.02 * (x - 35));
  fill(g, 15, 12, 17, 14, 0.3);                       // 9 blocks: too small to be a subject
  const m = galaxyBlockMask(g, W, H);
  assert.ok(has(m, 39, 10), 'falls back to the largest component');
  assert.equal(m.blocks, 150);
});
