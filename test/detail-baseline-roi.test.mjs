// Detail baseline ROI fallback (2026-11-24, Crescent): measureSubjectDetail only counts 32 px blocks 8 sigma above
// the whole-image median, so a faint shell in a dense star field gives 0 subject blocks and a 0 baseline, which
// disables the detail-vs-prep comparison. Prep now measures the signal inventory first; when the plain baseline has
// no usable blocks it re-measures inside the inventory box (centre +- rDet) and records that ROI, and the finish-time
// comparison measures inside the same ROI. Targets whose plain baseline works are unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'detail-roi-'));
process.env.PIXINSIGHT_MCP_NATIVE = '0';
const { inventoryROI, detailNeedsROI, measureDetailBaseline, measureComparableDetail } = await import('../agents/ops/subject-metrics.mjs');

const detailJson = (used, weber) => JSON.stringify({ subjectBrightness: 0.3, detailScore: 0.002, detailRaw: 0.002, detailCredible: used ? 0.001 : 0,
  detailWeber: weber, noiseEnergy: 0, noiseDominated: false, blocksUsed: used, contrastRatio: 3, subjectCount: used, backgroundMedian: 0.1 });
// Fake bridge: measureSubjectDetail code carries `var roi = null;` or `var roi = {...};`
function fakeCtx({ plainUsed, roiUsed = 12, plainWeber = 0.05, roiWeber = 0.08 }) {
  const calls = [];
  return { calls, pjsr: async (code) => {
    const m = /var roi = (null|\{[^;]*\});/.exec(code);
    if (!m) return { status: 'ok', outputs: { consoleOutput: '{}' } };   // scale bands etc.
    const roi = m[1] === 'null' ? null : JSON.parse(m[1]); calls.push(roi);
    return { status: 'ok', outputs: { consoleOutput: roi ? detailJson(roiUsed, roiWeber) : detailJson(plainUsed, plainUsed ? plainWeber : 0) } };
  } };
}
const inv = { centre: [1500, 996], rDet: 200, frameW: 3079, frameH: 2043 };

test('inventoryROI is centre +- rDet clamped to the frame', () => {
  assert.deepEqual(inventoryROI(inv), { x: 1300, y: 796, w: 400, h: 400 });
  assert.deepEqual(inventoryROI({ centre: [3036, 228], rDet: 250, frameW: 3079, frameH: 2043 }), { x: 2786, y: 0, w: 293, h: 478 });
  assert.equal(inventoryROI(null), null);
  assert.equal(inventoryROI({ centre: [10, 10], rDet: 0, frameW: 100, frameH: 100 }), null);
});

test('detailNeedsROI only when the plain measurement has no usable blocks', () => {
  assert.equal(detailNeedsROI({ detailWeber: 0, raw: { blocksUsed: 0 } }), true);
  assert.equal(detailNeedsROI({ detailWeber: 0.05, raw: { blocksUsed: 30 } }), false);
  assert.equal(detailNeedsROI(null), true);
});

test('baseline falls back to the inventory ROI when no subject blocks are found', async () => {
  const ctx = fakeCtx({ plainUsed: 0 });
  const b = await measureDetailBaseline(ctx, { rgb: 'V' }, { inventory: inv, log: () => {} });
  assert.deepEqual(b.roi, { x: 1300, y: 796, w: 400, h: 400 });
  assert.equal(b.rgb.weber, 0.08);
  assert.equal(ctx.calls.length, 2);
});

test('a working baseline is unchanged and records no ROI', async () => {
  const ctx = fakeCtx({ plainUsed: 30 });
  const b = await measureDetailBaseline(ctx, { rgb: 'V' }, { inventory: inv, log: () => {} });
  assert.equal(b.roi, undefined);
  assert.equal(b.rgb.weber, 0.05);
  assert.equal(ctx.calls.length, 1);
});

test('no inventory: the zero baseline stays as before', async () => {
  const ctx = fakeCtx({ plainUsed: 0 });
  const b = await measureDetailBaseline(ctx, { rgb: 'V' }, { log: () => {} });
  assert.equal(b.roi, undefined);
  assert.equal(b.rgb.weber, 0);
});

test('finish comparison measures inside the baseline ROI, else reuses the plain result', async () => {
  const ctx = fakeCtx({ plainUsed: 0 });
  const withRoi = await measureComparableDetail(ctx, 'F', { _baselineDetail: { roi: { x: 1300, y: 796, w: 400, h: 400 } } }, { detailWeber: 0 });
  assert.equal(withRoi.weber, 0.08);
  assert.deepEqual(ctx.calls, [{ x: 1300, y: 796, w: 400, h: 400 }]);
  const plain = { detailWeber: 0.04, detailCredible: 0.01, detailRaw: 0.02 };
  const noRoi = await measureComparableDetail(ctx, 'F', { _baselineDetail: {} }, plain);
  assert.equal(noRoi.weber, 0.04);
  assert.equal(ctx.calls.length, 1);
});
