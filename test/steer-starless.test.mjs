// Steering a finalist of a starless deliverable (narrowband with RGB stars, 2026-12-17): the agent works on the
// starless image only and never blends stars; the RGB stars go on at export, reusing the run's star registration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { steerRules, steerStarsReuse, STEER_RULES } from '../agents/llm/steer-agent.mjs';

test('steer rules for a starless deliverable never blend stars', () => {
  const r = steerRules({ starlessDeliverable: true });
  assert.match(r, /never blend stars/);
  assert.doesNotMatch(r, /star_protected_blend\(target_id/);
  assert.doesNotMatch(r, /then star_protected_blend/);
  assert.match(r, /run_background_neutralization/);
  assert.equal(steerRules({}), STEER_RULES);
  assert.match(STEER_RULES, /star_protected_blend\(target_id/);
});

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
