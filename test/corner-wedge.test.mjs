// Corner wedges (spec docs/superpowers/specs/2026-12-15-steer-edges-design.md): a low-coverage stacking wedge in one
// corner (IC1805 30D: ~230 x 240 px bottom right of 3520 x 2344, noise 2x the interior) never trips the strip walk.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { cornerWedgeTrims } = await import(path.join(ROOT, 'agents/llm/deterministic-prep.mjs'));

// flags[j][i]: block i columns in from the corner's side edge, j rows in from its top/bottom edge
const grid = (nx, ny, on) => Array.from({ length: ny }, (_, j) => Array.from({ length: nx }, (_, i) => on(i, j)));
const none = grid(13, 8, () => false);
// maxTrim 0.18 keeps these the wedge-finding tests; the 4 % default is pinned below (spec 2026-12-15-sky-colour-and-coverage-design)
const base = { W: 3520, H: 2344, bw: 48, bh: 48, maxTrim: 0.18, corners: { tl: none, tr: none, bl: none, br: none } };

test('no flagged corner block: no trim', () => {
  assert.deepEqual(cornerWedgeTrims(base).trim, { left: 0, top: 0, right: 0, bottom: 0 });
});

test('IC1805-like bottom-right wedge (5 x 5 blocks) is trimmed on the right, the side that loses less', () => {
  const br = grid(13, 8, (i, j) => i + j <= 5);          // a triangle into the corner
  const r = cornerWedgeTrims({ ...base, corners: { ...base.corners, br } });
  assert.deepEqual(r.trim, { left: 0, top: 0, right: 6 * 48, bottom: 0 });
  assert.equal(r.wedges.length, 1);
  assert.equal(r.wedges[0].corner, 'br');
  assert.equal(r.wedges[0].side, 'right');
});

test('a wedge much taller than wide on a wide frame still trims the cheaper side', () => {
  const tl = grid(13, 8, (i, j) => i < 2 && j < 7);       // 96 px wide, 336 px tall: left 96*H < top 336*W
  assert.deepEqual(cornerWedgeTrims({ ...base, corners: { ...base.corners, tl } }).trim, { left: 96, top: 0, right: 0, bottom: 0 });
  const tl2 = grid(13, 8, (i, j) => i < 12 && j < 1);     // 576 px wide, 48 px tall: top
  assert.deepEqual(cornerWedgeTrims({ ...base, corners: { ...base.corners, tl: tl2 } }).trim, { left: 0, top: 48, right: 0, bottom: 0 });
});

test('flagged blocks not connected to the corner are ignored (a star or nebula knot, not a wedge)', () => {
  const tr = grid(13, 8, (i, j) => (i >= 3 && i <= 5 && j >= 2 && j <= 4));
  assert.deepEqual(cornerWedgeTrims({ ...base, corners: { ...base.corners, tr } }).trim, { left: 0, top: 0, right: 0, bottom: 0 });
});

test('fewer than 3 connected blocks is noise, not a wedge', () => {
  const bl = grid(13, 8, (i, j) => (i === 0 && j <= 1));
  assert.deepEqual(cornerWedgeTrims({ ...base, corners: { ...base.corners, bl } }).trim, { left: 0, top: 0, right: 0, bottom: 0 });
});

test('a wedge whose cheaper trim passes the 18 % cap is left, with a note', () => {
  const br = grid(13, 8, (i, j) => i < 12 && j < 7);    // 576 x 336 px, inside the window
  const r = cornerWedgeTrims({ ...base, W: 2000, H: 1500, corners: { ...base.corners, br } });
  // right 576 > 0.18*2000 = 360 and bottom 336 > 0.18*1500 = 270: neither fits
  assert.deepEqual(r.trim, { left: 0, top: 0, right: 0, bottom: 0 });
  assert.match(r.notes.join(' '), /br.*trim cap/);
});

test('a low-coverage zone filling the corner window both ways is too big to judge: left, with a note', () => {
  // IC1805 30D top right: noise 2-3.6x the interior across the whole 624 x 384 window
  const tr = grid(13, 8, () => true);
  const r = cornerWedgeTrims({ ...base, corners: { ...base.corners, tr } });
  assert.deepEqual(r.trim, { left: 0, top: 0, right: 0, bottom: 0 });
  assert.match(r.notes.join(' '), /tr.*corner window/);
});

test('a strip reaching the window edge one way is trimmed on the side whose extent is known', () => {
  // IC1805 30D bottom right: 5 columns wide, the full window height (its height is unknown) -> right 240
  const br = grid(13, 8, (i) => i < 5);
  const r = cornerWedgeTrims({ ...base, corners: { ...base.corners, br } });
  assert.deepEqual(r.trim, { left: 0, top: 0, right: 240, bottom: 0 });
  // and even when trimming the unknown side looks cheaper (bottom 384 x 2000 < right 240 x 4000), it is not chosen
  assert.deepEqual(cornerWedgeTrims({ ...base, W: 2000, H: 4000, corners: { ...base.corners, br } }).trim, { left: 0, top: 0, right: 240, bottom: 0 });
});

test('two corners on the same side take the larger trim', () => {
  const tr = grid(13, 8, (i, j) => i < 3 && j < 6), br = grid(13, 8, (i, j) => i < 5 && j < 6);
  assert.deepEqual(cornerWedgeTrims({ ...base, corners: { ...base.corners, tr, br } }).trim, { left: 0, top: 0, right: 240, bottom: 0 });
});

// 2026-12-15: trims of 144/288/144 px kept 82 % of IC1805 (the user's version 94 %); low-coverage zones are levelled in
// prep now, so a trim takes only a thin strip, at most 4 % per side.
test('by default a trim is at most 4 % of the frame per side; a deeper wedge is left with a note', () => {
  const { maxTrim, ...def } = base;
  const thin = grid(13, 8, (i, j) => i < 2 && j < 4);    // 96 px wide <= 0.04 x 3520 = 140.8
  assert.deepEqual(cornerWedgeTrims({ ...def, corners: { ...def.corners, bl: thin } }).trim, { left: 96, top: 0, right: 0, bottom: 0 });
  const br = grid(13, 8, (i) => i < 5);                  // 240 px wide > 140.8
  const r = cornerWedgeTrims({ ...def, corners: { ...def.corners, br } });
  assert.deepEqual(r.trim, { left: 0, top: 0, right: 0, bottom: 0 });
  assert.match(r.notes.join(' '), /br.*4 %/);
});
