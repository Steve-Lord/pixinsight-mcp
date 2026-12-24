// Steering a finalist of a starless deliverable (narrowband with RGB stars, 2026-12-17): the agent works on the
// starless image only and never blends stars; the RGB stars go on at export, reusing the run's star registration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { steerStarsReuse } from '../agents/llm/steer-agent.mjs';

function runDir(reg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steer-starless-'));
  fs.writeFileSync(path.join(dir, 'Rosette_ab12cd34_finalists.json'), JSON.stringify({ runId: 'run_2026-12-18_ab12cd34', ...(reg ? { starsReg: reg } : {}) }));
  return dir;
}

test('steerStarsReuse finds the run registration', () => {
  const dir = runDir('/out/Rosette_ab12cd34_finalist_A_stars_stretched_reg.xisf');
  assert.equal(steerStarsReuse({ outputDir: dir, targetName: 'Rosette', baseRunId: 'run_2026-12-18_ab12cd34', exists: (f) => f.endsWith('_reg.xisf') || fs.existsSync(f) }),
    '/out/Rosette_ab12cd34_finalist_A_stars_stretched_reg.xisf');
});

test('steerStarsReuse falls back to null when the reg file is gone', () => {
  const dir = runDir('/out/gone_reg.xisf');
  assert.equal(steerStarsReuse({ outputDir: dir, targetName: 'Rosette', baseRunId: 'run_2026-12-18_ab12cd34' }), null);
  assert.equal(steerStarsReuse({ outputDir: dir, targetName: 'Rosette', baseRunId: 'run_2026-12-18_ffffffff' }), null);
});

// 2026-12-24, rehearsal: a steer of a narrowband picture with colour stars made its picture, stars and all, and then ended with "RUN
// INCOMPLETE: the RGB stars were not added", exit code 3: the steer failed and its picture was lost.
test('a steer of a starless picture ends well, and says so itself when its stars could not be added', async () => {
  const { missingStars } = await import('../agents/llm/run/closing.mjs'), { writeSteerResult } = await import('../agents/llm/run/final-picture.mjs'), plan = () => ({ stars: { rgbConfig: '/r' } });
  assert.equal(missingStars({ opts: { steerOut: '/o' }, starsPlan: plan(), starredPath: null }), null); assert.match(missingStars({ opts: {}, starsPlan: plan(), starredPath: null, starsError: 'why', pngPath: '/p.png' }), /INCOMPLETE.*why.*\/p\.png/);
  assert.equal(missingStars({ opts: {}, starsPlan: plan(), starredPath: '/s' }), null); assert.equal(missingStars({ opts: {}, starsPlan: null }), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steer-end-')), v = path.join(dir, 'v.xisf'); fs.writeFileSync(v, 'x');
  const write = (out, add) => { writeSteerResult({ store: { runId: 'r' }, opts: { steerOut: path.join(dir, out), baseRunId: 'b' }, finalSelection: { variant_id: 'v1', variant_path: v, notes: 'Darker sky.' }, starsPlan: plan(), outputDir: dir, targetName: 'T' }, add); return JSON.parse(fs.readFileSync(path.join(dir, out, 'steer-result.json'), 'utf8')).summary; };
  assert.equal(write('good', (_p, from, to) => fs.copyFileSync(from, `${to}.xisf`)), 'agent steer: Darker sky.'); assert.equal(write('bad', () => { throw new Error('no match'); }), 'agent steer: Darker sky. (without its colour stars: no match)'); assert.ok(fs.existsSync(path.join(dir, 'bad', 'image.xisf')));
  fs.rmSync(dir, { recursive: true });
});
