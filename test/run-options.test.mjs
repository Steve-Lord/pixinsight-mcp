// The options of giga-run on the command line: every one with the value it gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRunOptions } from '../agents/llm/run/options.mjs';

const CASES = [
  [['--config', 'c.json'], { configPath: 'c.json' }], [['--intent', 'soft'], { intent: 'soft' }], [['--base-run', 'r1'], { baseRun: 'r1' }], [['--keep-runs', '7'], { keepRuns: 7 }],
  [['--base-image', 'b.xisf'], { baseImage: 'b.xisf' }], [['--max-turns', '40'], { maxTurns: 40 }], [['--base-starless', 's.xisf'], { baseStarless: 's.xisf' }], [['--base-stars', 't.xisf'], { baseStars: 't.xisf' }],
  [['--steer-out', '/o'], { steerOut: '/o' }], [['--core-specialist'], { coreSpecialist: true }], [['--post-pass-only', 'r2'], { postPassOnly: 'r2', coreSpecialist: true }], [['--decision-mode', 'gates'], { decisionMode: 'gates' }],
  [['--no-ai'], { noAi: true }], [['--dry-run'], { dryRun: true }], [['--keep-windows'], { keepWindows: true }], [['--prep-only'], { prepOnly: true }], [['--resume-agent', 'r3'], { resumeAgent: 'r3' }],
  [['--approve'], { approve: true }], [['--approve', 'r4'], { approve: true, approveRunId: 'r4' }], [['--approve', '--dry-run'], { approve: true, dryRun: true }],
];

test('each option gives its value', () => { for (const [args, want] of CASES) assert.deepEqual(parseRunOptions(args), want, args.join(' ')); });

test('options add up in any order; one without its value or an unknown one is left out', () => {
  assert.deepEqual(parseRunOptions(['--prep-only', '--config', 'c.json', '--keep-windows']), { prepOnly: true, configPath: 'c.json', keepWindows: true });
  for (const flag of ['--config', '--steer-out', '--resume-agent', '--decision-mode', '--unknown']) assert.deepEqual(parseRunOptions([flag]), {}, flag); assert.deepEqual(parseRunOptions([]), {});
});
