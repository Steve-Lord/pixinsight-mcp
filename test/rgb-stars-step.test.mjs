// RGB stars on the finalists of a starless deliverable: the first call registers the RGB star layer, every later
// call (and the main export, through the same plan) reuses that registration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { addRgbStars, curveOf, makeFinalistStars, planRgbStars, starPrepArgs } from '../agents/llm/rgb-stars-step.mjs';

test('makeFinalistStars registers once and reuses after', async () => {
  const seen = [];
  const plan = { stars: { rgbConfig: '/c.json', ref: '/ha.xisf', reuseReg: null, peak: 0.88, satPasses: 2 } };
  const add = (p, starless, outBase) => { seen.push({ reuse: p.stars.reuseReg, starless, outBase }); return { xisf: `${outBase}.xisf`, jpg: `${outBase}.jpg` }; };
  const step = makeFinalistStars(plan, { addRgbStars: add, exists: (f) => f === '/out/R_finalist_A_stars_stretched_reg.xisf' });
  await step('/out/R_finalist_A_starless.xisf', '/out/R_finalist_A');
  await step('/out/R_finalist_B_starless.xisf', '/out/R_finalist_B');
  await step('/out/R_finalist_C_starless.xisf', '/out/R_finalist_C');
  assert.deepEqual(seen.map(s => s.reuse), [null, '/out/R_finalist_A_stars_stretched_reg.xisf', '/out/R_finalist_A_stars_stretched_reg.xisf']);
  assert.equal(plan.stars.reuseReg, '/out/R_finalist_A_stars_stretched_reg.xisf');   // the main export reuses it too
  assert.equal(step.registration(), '/out/R_finalist_A_stars_stretched_reg.xisf');
});

test('makeFinalistStars keeps a registration the config already set', async () => {
  const seen = [];
  const plan = { stars: { rgbConfig: '/c.json', ref: '/ha.xisf', reuseReg: '/given_reg.xisf' } };
  const step = makeFinalistStars(plan, { addRgbStars: (p) => { seen.push(p.stars.reuseReg); return { xisf: 'x' }; }, exists: () => true });
  await step('/a_starless.xisf', '/a');
  assert.deepEqual(seen, ['/given_reg.xisf']);
  assert.equal(step.registration(), '/given_reg.xisf');
});

test('how the stars are stretched: from the layer itself for a nebula in HOO, as before for other palettes and for layers that were made that way', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stars-')), f = n => { const p = path.join(dir, n); fs.writeFileSync(p, 'x'); return p; }, cfg = f('rgb.json'), ref = f('ha.xisf'), old = f('x_stars_stretched_reg.xisf'), own = f('x_stars_measured_reg.xisf');
  const plan = (workflow, more = {}, cls = 'emission_nebula') => planRgbStars({ files: { Ha: ref, stars: { rgbConfig: cfg, ...more } } }, { target: { classification: cls }, dataDescription: { starless: true, narrowband: true, workflow } }).stars;
  try {
    assert.deepEqual([plan('HOO'), plan('SHO'), plan('HOO', { curve: 'seti' }), plan('HOO', { reuseReg: old }), plan('SHO', { reuseReg: own }), plan('HOO', {}, 'planetary_nebula')].map(curveOf), ['measured', 'seti', 'seti', 'seti', 'measured', 'seti']);
    const args = p => { let seen; const out = path.join(dir, 'o'); f('o.xisf'); addRgbStars({ stars: p }, '/s.xisf', out, () => {}, (_b, a) => { seen = a; }); return seen; }; assert.ok(args(plan('HOO')).join(' ').includes('--curve measured')); assert.ok(!args(plan('SHO')).includes('--curve'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a layer stretched from its own levels is found again under its own name', async () => {
  const plan = { stars: { rgbConfig: '/c.json', ref: '/ha.xisf', reuseReg: null, curve: 'measured' } }, step = makeFinalistStars(plan, { addRgbStars: () => ({}), exists: f => f === '/out/A_stars_measured_reg.xisf' }); await step('/s.xisf', '/out/A');
  assert.equal(step.registration(), '/out/A_stars_measured_reg.xisf'); assert.equal(curveOf(plan.stars), 'measured');
});

test('the star layer is prepared from any folder, and never as a contest', () => {
  const [giga, ...rest] = starPrepArgs({ configPath: '/c/rgb.json' }); assert.ok(path.isAbsolute(giga) && fs.existsSync(giga)); assert.equal(path.basename(giga), 'giga-run.mjs');
  assert.deepEqual(rest, ['--config', '/c/rgb.json', '--prep-only', '--decision-mode', 'gates']);
  const script = fs.readFileSync(new URL('../scripts/add-rgb-stars.mjs', import.meta.url), 'utf8'); assert.match(script, /starPrepArgs\(/); assert.doesNotMatch(script, /'agents\/llm\/giga-run\.mjs'/);
});
