import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { SEED_FN, scaleSeeds } from '../agents/ops/solver-seed.mjs';
import { cropSolveCode } from '../agents/ops/finish-tools.mjs';
import { solveGridCode, solveMosaicCode } from '../agents/ops/mosaic.mjs';

const parses = code => { new vm.Script(code); return true; };
const seedFn = vm.runInNewContext(SEED_FN + '; __seedSolver');
// A solver as initialize() leaves it: remembered centre/scale from the last run in metadata.
const solver = (fromImg = { coordinates: false, scale: false }) => ({
  metadata: { ra: 350.58, dec: 61.53, resolution: 2.42 / 3600, useFocal: true }, seedFromImage: fromImg, userSeed: { coordinates: false, scale: false } });

test('seed helper: hints become trusted user seeds', () => {
  const P = solver(); seedFn(P, 56.8, 24.1, 2.8);
  assert.deepEqual([P.metadata.ra, P.metadata.dec, P.metadata.resolution * 3600, P.metadata.useFocal], [56.8, 24.1, 2.8, false]);
  assert.deepEqual(P.userSeed, { coordinates: true, scale: true });
});

test('seed helper: no hint and nothing from the image clears the remembered seed (blind)', () => {
  const P = solver(); seedFn(P, null, null, null);
  assert.deepEqual([P.metadata.ra, P.metadata.dec, P.metadata.resolution], [null, null, null]);
  assert.deepEqual(P.userSeed, { coordinates: false, scale: false });
  const Q = solver(); seedFn(Q, null, null, 2.5);
  assert.equal(Q.metadata.ra, null); assert.equal(Q.metadata.resolution * 3600, 2.5);
});

test('seed helper: values the image provided are kept', () => {
  const P = solver({ coordinates: true, scale: true }); seedFn(P, null, null, null);
  assert.deepEqual([P.metadata.ra, P.metadata.dec, P.metadata.resolution * 3600], [350.58, 61.53, 2.42]);
  const Q = solver(); seedFn(Q, NaN, 10, 0);
  assert.equal(Q.metadata.ra, null, 'a non-finite hint is no hint');
});

test('scale seeds: brackets with a scale, one blind attempt without', () => {
  assert.deepEqual(scaleSeeds(2, [1.5, 0.5]), [2, 3, 1]);
  assert.deepEqual(scaleSeeds(0, [1.5]), [null]);
  assert.deepEqual(scaleSeeds(null, [1.5]), [null]);
});

test('crop-solve and mosaic solves accept missing hints', () => {
  const c = cropSolveCode({ input: '/i.xisf', output: '/o.xisf', left: 10 });
  assert.ok(parses(c));
  assert.doesNotMatch(c, /pass ra, dec and scale/);
  assert.ok(c.indexOf('clearAstrometricSolution()') > 0 && c.indexOf('clearAstrometricSolution()') < c.indexOf('new Crop'), 'solution cleared before Crop (PI 1.9.6 dialog)');
  assert.match(c, /__seedSolver\(P, cc \? cc\.x : null, cc \? cc\.y : null, seeds\[k\]\)/);
  assert.match(cropSolveCode({ input: '/i', output: '/o', ra: 10, dec: 20, scale: 2 }), /var cc = \{ x: 10, y: 20 \}, sc = 2;/);
  const g = solveGridCode({ file: '/s.xisf', out: '/g.json', ra: null, dec: null, scale: null });
  assert.ok(parses(g));
  assert.match(g, /var seeds = \[null\]/);
  assert.match(g, /__seedSolver\(P, null, null, seeds\[k\]\)/);
  const h = solveGridCode({ file: '/s.xisf', out: '/g.json', ra: 40.1, dec: 61.2, scale: 2.247 });
  assert.match(h, /__seedSolver\(P, 40\.1, 61\.2, seeds\[k\]\)/);
  assert.match(h, /var seeds = \[2\.247,/);
  assert.ok(parses(solveMosaicCode({ file: '/m.xisf', out: '/o.xisf', ra: '40.1', dec: '61.2', scale: 2.5, keywords: [] })));
});
