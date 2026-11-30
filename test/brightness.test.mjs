import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBrightnessNudge, findReferences, bandFromReferences, nudgeTarget, mtfBalanceFor, skyLevelVerdict, NUDGE_MAX } from '../agents/ops/brightness.mjs';
import { addApproval } from '../scripts/approve-image.mjs';

const mtf = (m, x) => ((m - 1) * x) / ((2 * m - 1) * x - m);

test('relative brightness setting only', () => {
  assert.equal(parseBrightnessNudge(undefined), 1);
  assert.equal(parseBrightnessNudge('brighter'), 1.1);
  assert.equal(parseBrightnessNudge('darker'), 0.9);
  assert.ok(Math.abs(parseBrightnessNudge('+15%') - 1.15) < 1e-12);
  assert.ok(Math.abs(parseBrightnessNudge('-5 %') - 0.95) < 1e-12);
  assert.throws(() => parseBrightnessNudge(0.08), /not a number/);   // an absolute level is refused, not misread
});

test('a bare absolute value is not accepted as a level', () => {
  assert.throws(() => parseBrightnessNudge('0.08'), /relative percentage/);
  assert.throws(() => parseBrightnessNudge('+80%'), /relative percentage/);
});

test('references: target by name (target field or legacy id), class for the rest', () => {
  const reg = { entries: [
    { id: 'M45_82040106', target: 'M45', classification: 'reflection_nebula', verdict: 'approved', path: '/a' },
    { id: 'NGC1333_x1', classification: 'reflection_nebula', verdict: 'approved', path: '/b' },
    { id: 'M45_old', classification: 'reflection_nebula', verdict: 'rejected', path: '/c' },
    { id: 'NGC7635_lift', target: 'NGC7635', classification: 'emission_nebula', verdict: 'approved', path: '/d' },
    { id: 'gone', target: 'M45', classification: 'reflection_nebula', verdict: 'approved', path: '/missing' },
  ] };
  const r = findReferences(reg, 'M 45', 'reflection_nebula', p => p !== '/missing');
  assert.deepEqual(r.target.map(e => e.id), ['M45_82040106']);
  assert.deepEqual(r.cls.map(e => e.id), ['NGC1333_x1']);
});

test('band: target reference blocks, class reference is advisory, nothing -> null', () => {
  const t = bandFromReferences({ targetSky: [0.0707] });
  assert.ok(Math.abs(t.lo - 0.0622) < 1e-4 && Math.abs(t.hi - 0.0792) < 1e-4 && t.blocking);
  const c = bandFromReferences({ classSky: [0.06, 0.08], factor: 1.1 });
  assert.equal(c.blocking, false); assert.ok(c.lo < 0.06 && c.hi > 0.08);
  assert.equal(bandFromReferences({}), null);
});

test('nudge: none inside, toward the band outside, capped at 25 %', () => {
  const band = { lo: 0.0622, hi: 0.0792 };
  assert.equal(nudgeTarget(0.07, band), null);
  const w = nudgeTarget(0.096, band);                       // M45 auto-GraXpert run
  assert.ok(w < 0.0792 && w >= 0.096 * (1 - NUDGE_MAX) - 1e-12, `${w}`);
  assert.ok(nudgeTarget(0.20, band) === 0.20 * (1 - NUDGE_MAX), 'capped');
  assert.ok(nudgeTarget(0.04, band) > 0.04);
});

test('mtf balance maps the sky exactly and keeps 0 and 1', () => {
  for (const [x, y] of [[0.096, 0.0749], [0.05, 0.065], [0.0738, 0.0779]]) {
    const m = mtfBalanceFor(x, y);
    assert.ok(Math.abs(mtf(m, x) - y) < 1e-12);
    assert.equal(mtf(m, 0), 0); assert.ok(Math.abs(mtf(m, 1) - 1) < 1e-12);
  }
});

test('gate verdict: within, nudgeable, beyond the nudge', () => {
  const band = { lo: 0.0622, hi: 0.0792 };
  assert.equal(skyLevelVerdict(0.07, band).ok, true);
  const a = skyLevelVerdict(0.088, band); assert.equal(a.ok, false); assert.equal(a.beyondNudge, false); assert.equal(a.direction, 'bright');
  assert.equal(skyLevelVerdict(0.11, band).beyondNudge, true);
  assert.equal(skyLevelVerdict(0.07, null), null);
});

test('approve-image registry entry carries the target and replaces the same path', () => {
  const r1 = addApproval({ entries: [{ id: 'x', path: '/p/M45_1.xisf' }] }, { dest: '/p/M45_1.xisf', target: 'M45', classification: 'reflection_nebula', source: 's' });
  assert.equal(r1.entries.length, 1); assert.equal(r1.entries[0].target, 'M45'); assert.equal(r1.entries[0].verdict, 'approved');
});
