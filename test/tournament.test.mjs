// Recipe tournament: config resolution, round-robin ranking, finish blocking and the crop region (pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RECIPE_NAMES, TOURNAMENT_DEFAULTS, resolveDecisionMode, rankRoundRobin, finishBlocked, defaultRecipeFor, centreCropRect } from '../agents/llm/tournament.mjs';

test('recipe names and frozen defaults', () => {
  assert.deepEqual(RECIPE_NAMES, ['seti', 'ghs3', 'mas']);
  assert.ok(Object.isFrozen(TOURNAMENT_DEFAULTS));
});

test('the tournament is the default; "gates" is chosen by name', () => {
  assert.deepEqual(resolveDecisionMode({}), resolveDecisionMode({ decisionMode: 'tournament' })); assert.equal(resolveDecisionMode({}).mode, 'tournament');
  assert.equal(resolveDecisionMode({ tournament: { bracket: 'bolder' } }).tournament.bracket, 'bolder', 'its settings count without the mode too');
  assert.deepEqual(resolveDecisionMode({ decisionMode: 'gates' }), { mode: 'gates', tournament: null, warning: null });
});

test('what the tournament cannot do goes the older way, with the reason in one line', () => {
  for (const [f, why] of [[{ warmStart: true }, /warm start/], [{ starless: true }, /starless/], [{ coreSpecialist: true }, /core-specialist/]]) {
    const r = resolveDecisionMode({}, f); assert.equal(r.mode, 'gates'); assert.match(r.warning, why); assert.doesNotMatch(r.warning, /\n/);
  }
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament' }, { coreSpecialist: true }), /does not support --core-specialist/);
  assert.equal(resolveDecisionMode({ decisionMode: 'gates' }, { coreSpecialist: true }).warning, null);
});

test('tournament fills defaults and validates', () => {
  const r = resolveDecisionMode({ decisionMode: 'tournament' });
  assert.equal(r.mode, 'tournament');
  assert.deepEqual(r.tournament, { recipes: ['seti', 'ghs3', 'mas'], finalists: 3, bracket: 'bolder', maxFinishRejections: 2, maxAgentComparisons: 6, ghsAdaptive: true });
  assert.throws(() => resolveDecisionMode({ decisionMode: 'eye' }), /decisionMode/);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { recipes: ['ghs9'] } }), /recipe/);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { recipes: [] } }), /recipe/);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { finalists: 4 } }), /finalists/);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { bracket: 'wild' } }), /bracket/);
  assert.equal(resolveDecisionMode({ decisionMode: 'tournament', tournament: { bracket: 'gentler', recipes: ['ghs3', 'seti'] } }).tournament.bracket, 'gentler');
  assert.equal(resolveDecisionMode({ decisionMode: 'tournament', tournament: { bracket: 'bolder' } }).tournament.bracket, 'bolder');
});

test('picture C without a setting: halfway to B for every kind of nebula, bolder for the rest; a setting always wins', () => {
  const of = (classification, t = {}) => resolveDecisionMode({ tournament: t }, { classification }).tournament.bracket;
  for (const c of ['emission_nebula', 'planetary_nebula', 'reflection_nebula', 'dark_nebula', 'supernova_remnant']) { assert.equal(of(c), 'between', c); assert.equal(of(c, { bracket: 'bolder' }), 'bolder', c); }
  for (const c of ['galaxy_spiral', 'galaxy_cluster', 'star_cluster_open', 'mixed_field', undefined]) assert.equal(of(c), 'bolder', c);
});

test('ghsAdaptive defaults on and must be boolean', () => {
  assert.equal(resolveDecisionMode({ decisionMode: 'tournament' }).tournament.ghsAdaptive, true);
  assert.equal(resolveDecisionMode({ decisionMode: 'tournament', tournament: { ghsAdaptive: false } }).tournament.ghsAdaptive, false);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { ghsAdaptive: 'yes' } }), /ghsAdaptive must be true or false/);
});

test('a starless non-narrowband deliverable and a warm start fall back with a warning', () => {
  for (const f of [{ starless: true }, { warmStart: true }, { narrowband: true, starless: true, warmStart: true }]) {
    const r = resolveDecisionMode({ decisionMode: 'tournament' }, f);
    assert.equal(r.mode, 'gates'); assert.match(r.warning, /tournament/);
  }
});

// 2026-12-17 (narrowband tournament): HOO / SHO runs, starless deliverables with RGB stars included, are covered
test('narrowband runs, starless or not, stay in tournament mode', () => {
  for (const f of [{ narrowband: true }, { narrowband: true, starless: true }]) {
    const r = resolveDecisionMode({ decisionMode: 'tournament' }, f);
    assert.equal(r.mode, 'tournament'); assert.equal(r.warning, null);
  }
});

test('round robin: most wins, ties half, tieBreak then head-to-head', () => {
  const v = [{ a: 'seti', b: 'ghs3', winner: 'ghs3' }, { a: 'seti', b: 'mas', winner: 'tie' }, { a: 'ghs3', b: 'mas', winner: 'ghs3' }];
  assert.deepEqual(rankRoundRobin(['seti', 'ghs3', 'mas'], v, 'seti'), { ranking: ['ghs3', 'seti', 'mas'], wins: { seti: 0.5, ghs3: 2, mas: 0.5 }, winner: 'ghs3' });
  const allTie = [{ a: 'seti', b: 'ghs3', winner: 'tie' }, { a: 'seti', b: 'mas', winner: 'tie' }, { a: 'ghs3', b: 'mas', winner: 'tie' }];
  assert.equal(rankRoundRobin(['seti', 'ghs3', 'mas'], allTie, 'mas').winner, 'mas');
  assert.equal(rankRoundRobin(['seti'], [], 'seti').winner, 'seti');
});

test('round robin: head-to-head breaks a tie on wins, a cycle keeps input order', () => {
  // B and C both 2 wins, C beat B: C first although B comes first in the input. tieBreak 'X' is not a candidate.
  const v = [{ a: 'A', b: 'B', winner: 'B' }, { a: 'A', b: 'C', winner: 'tie' }, { a: 'A', b: 'D', winner: 'A' },
    { a: 'B', b: 'C', winner: 'C' }, { a: 'B', b: 'D', winner: 'B' }, { a: 'C', b: 'D', winner: 'tie' }];
  assert.deepEqual(rankRoundRobin(['A', 'B', 'C', 'D'], v, 'X').ranking, ['C', 'B', 'A', 'D']);
  // A beats B, B beats C, C beats A: no head-to-head order exists, so input order
  const cyc = [{ a: 'A', b: 'B', winner: 'A' }, { a: 'B', b: 'C', winner: 'B' }, { a: 'A', b: 'C', winner: 'C' }];
  assert.deepEqual(rankRoundRobin(['A', 'B', 'C'], cyc, 'X').ranking, ['A', 'B', 'C']);
});

test('finish blocks only when the baseline wins with medium or high confidence', () => {
  assert.equal(finishBlocked({ winner: 'baseline', confidence: 'high' }, 'baseline'), true);
  assert.equal(finishBlocked({ winner: 'baseline', confidence: 'medium' }, 'baseline'), true);
  assert.equal(finishBlocked({ winner: 'baseline', confidence: 'low' }, 'baseline'), false);
  assert.equal(finishBlocked({ winner: 'tie', confidence: 'low', error: 'x' }, 'baseline'), false);
  assert.equal(finishBlocked({ winner: 'variant_04', confidence: 'high' }, 'baseline'), false);
  assert.equal(finishBlocked(null, 'baseline'), false);
});

test('default recipe and crop rect', () => {
  assert.equal(defaultRecipeFor({ method: 'ghs2' }), 'ghs3'); assert.equal(defaultRecipeFor({ method: 'mas' }), 'mas'); assert.equal(defaultRecipeFor({}), 'seti');
  assert.equal(defaultRecipeFor(undefined), 'seti');
  assert.deepEqual(centreCropRect(2062, 3690), { x0: 631, y0: 1445, size: 800 });
  assert.deepEqual(centreCropRect(2062, 3690, { centre: [2000, 10] }), { x0: 1262, y0: 0, size: 800 });
  assert.deepEqual(centreCropRect(500, 400), { x0: 50, y0: 0, size: 400 });
});
