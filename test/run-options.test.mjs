// The options of giga-run on the command line: every one with the value it gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseRunOptions } from '../agents/llm/run/options.mjs';

const CASES = [
  [['--config', 'c.json'], { configPath: 'c.json' }], [['--intent', 'soft'], { intent: 'soft' }], [['--base-run', 'r1'], { baseRun: 'r1' }], [['--keep-runs', '7'], { keepRuns: 7 }],
  [['--base-image', 'b.xisf'], { baseImage: 'b.xisf' }], [['--max-turns', '40'], { maxTurns: 40 }], [['--base-starless', 's.xisf'], { baseStarless: 's.xisf' }], [['--base-stars', 't.xisf'], { baseStars: 't.xisf' }],
  [['--steer-out', '/o'], { steerOut: '/o' }], [['--steer-from', 'A (soft)'], { steerFrom: 'A (soft)' }], [['--core-specialist'], { coreSpecialist: true }], [['--post-pass-only', 'r2'], { postPassOnly: 'r2', coreSpecialist: true }], [['--decision-mode', 'gates'], { decisionMode: 'gates' }],
  [['--no-ai'], { noAi: true }], [['--dry-run'], { dryRun: true }], [['--keep-windows'], { keepWindows: true }], [['--prep-only'], { prepOnly: true }], [['--resume-agent', 'r3'], { resumeAgent: 'r3' }],
  [['--approve'], { approve: true }], [['--approve', 'r4'], { approve: true, approveRunId: 'r4' }], [['--approve', '--dry-run'], { approve: true, dryRun: true }],
];

test('each option gives its value', () => { for (const [args, want] of CASES) assert.deepEqual(parseRunOptions(args), want, args.join(' ')); });

test('options add up in any order', () => {
  assert.deepEqual(parseRunOptions(['--prep-only', '--config', 'c.json', '--keep-windows']), { prepOnly: true, configPath: 'c.json', keepWindows: true }); assert.deepEqual(parseRunOptions([]), {});
});

test('what nothing understands is named: a mistyped --no-ai must not start a run that costs tokens', () => {
  assert.deepEqual(parseRunOptions(['--config', 'c.json', '--noai']), { configPath: 'c.json', unknown: ['--noai'] });
  assert.deepEqual(parseRunOptions(['--intent', 'push', 'hard']), { intent: 'push', unknown: ['hard'] });
  for (const flag of ['--config', '--steer-out', '--resume-agent', '--decision-mode']) assert.deepEqual(parseRunOptions([flag]), { unknown: [flag] }, `${flag} without its value`);
  assert.deepEqual(parseRunOptions(['--model-giga', 'opus', '--effort-critic', 'low', '--dry-run']), { dryRun: true }, 'read by agent-models.mjs');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../agents/llm/giga-run.mjs', import.meta.url)), '--config', '/nowhere.json', '--noai'], { encoding: 'utf8' });
  assert.equal(r.status, 1); assert.match(r.stderr, /Unknown option: --noai/); assert.doesNotMatch(r.stdout + r.stderr, /FATAL|GIGA Pipeline/);
});
