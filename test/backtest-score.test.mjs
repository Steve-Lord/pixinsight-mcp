// Critic back-test scoring and pair drawing (pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreBacktest, drawWithinRunPairs, plannedCalls } from '../agents/llm/backtest-score.mjs';

const known = (kind) => Array.from({ length: 8 }, (_, i) => ({
  better: `b${i}`, worse: `w${i}`,
  verdict: { winner: kind === 'tie' ? 'tie' : kind === 'right' ? `b${i}` : `w${i}`, confidence: 'high' },
}));
const cons = (agreedCount, set = 'm33', n = 10) => Array.from({ length: n }, (_, i) => ({ set, agreed: i < agreedCount }));

test('all right passes; one wrong fails; all ties fail the floor; low consistency fails', () => {
  const ok = scoreBacktest({ known: known('right'), consistency: [...cons(8), ...cons(9, 'rosette')] });
  assert.equal(ok.pass, true);
  assert.equal(ok.right, 8); assert.equal(ok.wrong, 0);
  assert.deepEqual(ok.consistency, { m33: 0.8, rosette: 0.9 });
  assert.equal(scoreBacktest({ known: known('tie'), consistency: cons(10) }).pass, false);
  const oneWrong = known('right'); oneWrong[0].verdict = { winner: 'w0', confidence: 'low' };
  const s = scoreBacktest({ known: oneWrong, consistency: cons(10) });
  assert.equal(s.pass, false); assert.equal(s.wrong, 1); assert.equal(s.wrongConfident, 0);
  assert.equal(scoreBacktest({ known: known('right'), consistency: cons(7) }).pass, false);
});

test('six right and two ties passes; judge errors are not inconsistency but fail the run', () => {
  const k = known('right'); k[6].verdict = { winner: 'tie', confidence: 'low' }; k[7].verdict = { winner: 'tie', confidence: 'low' };
  assert.equal(scoreBacktest({ known: k, consistency: cons(10) }).pass, true);
  const c = [...cons(8), { set: 'm33', agreed: false, error: 'judge failed' }];
  const s = scoreBacktest({ known: known('right'), consistency: c });
  assert.equal(s.consistency.m33, 0.8); assert.equal(s.errors, 1); assert.equal(s.pass, false);
});

test('within-run pairs: seeded, no repeats, never across runs, skips identical files', () => {
  const runs = { r1: ['a1', 'a2', 'a3'], r2: ['b1', 'b2'] };
  const p1 = drawWithinRunPairs(runs, 3, 20261210);
  const p2 = drawWithinRunPairs(runs, 3, 20261210);
  assert.deepEqual(p1, p2);
  assert.equal(p1.length, 3);
  for (const [x, y] of p1) assert.equal(x[0], y[0]);   // same run prefix
  assert.equal(new Set(p1.map(p => p.join('|'))).size, 3);
  assert.equal(drawWithinRunPairs(runs, 99, 1).length, 4);   // 3 + 1 possible pairs
  assert.deepEqual(drawWithinRunPairs({ r: ['x', 'y'] }, 5, 1, { same: () => true }), []);
});

test('planned calls: (known + info + consistency) x 2 orders x models', () => {
  assert.equal(plannedCalls({ known: 8, info: 5, consistency: 40, models: 2 }), 212);
});
