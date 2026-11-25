// Sensor-clipped linear core: prep flags it, and the finish relC check becomes advisory
// (white / desaturated / struct / halo gates stay blocking).
import test from 'node:test';
import assert from 'node:assert';
import { clippedCoreVerdict, applyClippedCoreToBrief, CLIPPED_CORE_MIN_BLOB_PX } from '../agents/ops/clipped-core.mjs';
import { measureCoreContrast } from '../agents/ops/subject-metrics.mjs';

// Measured 2026-11-23 on the linear masters (largest 4-connected blob >= 0.92 x top-300 level, any channel).
const M42 = { largestBlobPx: 3008, bbox: [1742, 1023, 1825, 1109], width: 3086, height: 2046 };
const PLEIADES = { largestBlobPx: 171, bbox: [1768, 227, 1785, 242], width: 3522, height: 2348 };

test('M42 Trapezium blob is flagged; the largest saturated star elsewhere is not', () => {
  assert.ok(CLIPPED_CORE_MIN_BLOB_PX > 171 * 3 && CLIPPED_CORE_MIN_BLOB_PX < 3008 / 2);
  assert.strictEqual(clippedCoreVerdict(M42).clipped, true);
  assert.strictEqual(clippedCoreVerdict(PLEIADES).clipped, false);
  assert.strictEqual(clippedCoreVerdict(null).clipped, false);
});

test('applyClippedCoreToBrief turns relC advisory without touching the shared profile', () => {
  const shared = { core_burn: { rel_contrast_hard: 0.22 } };
  const brief = { processingProfile: shared };
  const v = clippedCoreVerdict(M42);
  assert.strictEqual(applyClippedCoreToBrief(brief, v), true);
  assert.strictEqual(brief.processingProfile.core_burn.rel_contrast_blocking, false);
  assert.match(brief.processingProfile.core_burn.rel_advisory_reason, /sensor-clipped/);
  assert.strictEqual(brief.processingProfile.core_burn.rel_contrast_hard, 0.22);
  assert.strictEqual(shared.core_burn.rel_contrast_blocking, undefined, 'shared profile object must not be mutated');
  assert.strictEqual(brief.sensorClippedCore.largestBlobPx, 3008);

  const b2 = { processingProfile: { core_burn: {} } };
  assert.strictEqual(applyClippedCoreToBrief(b2, clippedCoreVerdict(PLEIADES)), false);
  assert.strictEqual(b2.processingProfile.core_burn.rel_contrast_blocking, undefined);
  assert.strictEqual(b2.sensorClippedCore, undefined);
});

const mk = (o) => ({ pjsr: async () => ({ status: 'ok', outputs: { consoleOutput: JSON.stringify(Object.assign({
  coreRelContrast: 0.044, shellRelContrast: 0.1, ratio: 0.4, coreLum: 0.8, coreSat: 0.3,
  coreWhiteFraction: 0.02, coreStructFrac: 0.45, haloFrac: 0.01, coreFraction: 0.02, peak: 0.95, bg: 0.1 }, o)) } }) });

test('finish core-contrast: flat clipped core passes as advisory and names the reason', async () => {
  const brief = { processingProfile: { core_burn: {} } };
  applyClippedCoreToBrief(brief, clippedCoreVerdict(M42));
  const cb = brief.processingProfile.core_burn;
  const r = await measureCoreContrast(mk({}), 'x', 'emission_nebula', cb);
  assert.ok(r.pass && r.relAdvisory, r.details);
  assert.match(r.details, /sensor-clipped/);
  assert.doesNotMatch(r.details, /structured core/);
  // without the flag the same measurement still fails
  assert.ok(!(await measureCoreContrast(mk({}), 'x', 'emission_nebula', {})).pass);
  // white burn still blocks
  assert.ok(!(await measureCoreContrast(mk({ coreWhiteFraction: 0.3 }), 'x', 'emission_nebula', cb)).pass);
});

test('HDR-merged master makes relC advisory without mutating the shared profile', async () => {
  const { applyHdrCoreToBrief } = await import('../agents/ops/clipped-core.mjs');
  const shared = { core_burn: { rel_contrast_hard: 0.22, white_hard: 0.15 } };
  const brief = { processingProfile: shared };
  assert.strictEqual(applyHdrCoreToBrief(brief, { short: 'm30s.xisf' }), true);
  assert.strictEqual(brief.processingProfile.core_burn.rel_contrast_blocking, false);
  assert.match(brief.processingProfile.core_burn.rel_advisory_reason, /HDR-merged/);
  assert.strictEqual(brief.processingProfile.core_burn.white_hard, 0.15, 'white gate untouched');
  assert.strictEqual(shared.core_burn.rel_contrast_blocking, undefined);
  assert.deepStrictEqual(brief.hdrMergedCore, { short: 'm30s.xisf' });
  // already advisory (sensor-clipped core): keeps that reason
  const b2 = { processingProfile: { core_burn: { rel_contrast_blocking: false, rel_advisory_reason: 'sensor-clipped' } } };
  assert.strictEqual(applyHdrCoreToBrief(b2), false);
  assert.strictEqual(b2.processingProfile.core_burn.rel_advisory_reason, 'sensor-clipped');
  assert.strictEqual(applyHdrCoreToBrief(null), false);
});
