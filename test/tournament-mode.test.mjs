// decisionMode "tournament": brief fields, implied defects policy, the aesthetic row and the fallbacks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildGateTable, criticPolicy, gatePolicy, isTournament } from '../agents/llm/gate-contract.mjs';
import { applyDecisionMode, TOURNAMENT_DEFAULTS } from '../agents/llm/tournament.mjs';

const profiles = JSON.parse(fs.readFileSync(new URL('../agents/processing-profiles.json', import.meta.url)));
const brief = (extra = {}) => ({ target: { classification: 'galaxy_spiral' }, processingProfile: profiles.galaxy_spiral,
  brightness: { lo: 0.07, hi: 0.09, source: 'ref', blocking: true }, dataDescription: {}, ...extra });

test('tournament brief: defects policy, no score-based critic, aesthetic row is side by side', () => {
  const b = brief({ decisionMode: 'tournament', gatePolicy: 'defects', tournament: { ...TOURNAMENT_DEFAULTS } });
  assert.equal(criticPolicy(b), null);
  const row = buildGateTable(b).find(r => r.gate === 'aesthetic');
  assert.equal(row.status, 'BLOCKING'); assert.match(row.predicateText, /side by side/); assert.match(row.relaxation, /2 finishes/);
  assert.equal(isTournament(b), true); assert.equal(isTournament(brief()), false); assert.equal(isTournament(null), false);
});

test('applyDecisionMode: tournament sets the brief fields and implies defects', () => {
  const b = brief({ gatePolicy: 'strict' });
  const r = applyDecisionMode(b, { decisionMode: 'tournament', tournament: { maxFinishRejections: 1 } });
  assert.equal(b.decisionMode, 'tournament');
  assert.equal(b.gatePolicy, 'defects'); assert.equal(gatePolicy(b), 'defects');
  assert.deepEqual(b.tournament, { ...TOURNAMENT_DEFAULTS, recipes: ['seti', 'ghs3', 'mas'], maxFinishRejections: 1 });
  assert.equal(r.warning, null); assert.match(r.summary, /tournament \(recipes seti, ghs3, mas/);
  assert.match(buildGateTable(b).find(x => x.gate === 'aesthetic').relaxation, /1 finishes/);
});

test('applyDecisionMode: gates mode leaves the brief exactly as it was', () => {
  const b = brief(), before = JSON.stringify(b);
  assert.deepEqual(applyDecisionMode(b, {}), { mode: 'gates', warning: null, summary: null });
  assert.equal(JSON.stringify(b), before);
});

test('applyDecisionMode: narrowband, starless and warm start fall back to gates with a warning', () => {
  const nb = brief({ dataDescription: { narrowband: true } });
  const r = applyDecisionMode(nb, { decisionMode: 'tournament' });
  assert.equal(r.mode, 'gates'); assert.match(r.warning, /narrowband/); assert.equal(nb.decisionMode, undefined);
  assert.match(applyDecisionMode(brief({ dataDescription: { starless: true } }), { decisionMode: 'tournament' }).warning, /starless/);
  assert.match(applyDecisionMode(brief(), { decisionMode: 'tournament' }, { warmStart: true }).warning, /warm start/);
});

test('applyDecisionMode: the core specialist is refused in tournament mode, allowed after a fallback', () => {
  assert.throws(() => applyDecisionMode(brief(), { decisionMode: 'tournament' }, { coreSpecialist: true }), /core-specialist/);
  assert.equal(applyDecisionMode(brief({ dataDescription: { narrowband: true } }), { decisionMode: 'tournament' }, { coreSpecialist: true }).mode, 'gates');
});
