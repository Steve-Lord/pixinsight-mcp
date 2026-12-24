// decisionMode "tournament": brief fields, implied defects policy, the aesthetic row and the fallbacks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildGateTable, criticPolicy, gatePolicy, isTournament } from '../agents/llm/gate-contract.mjs';
import { applyDecisionMode, TOURNAMENT_DEFAULTS } from '../agents/llm/tournament.mjs';
import { settleDecisions } from '../agents/llm/run/start.mjs';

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

test('the gate table says what the finish is compared with, also for an HOO picture that has a picture B', () => {
  const candidates = { ghs3: { quickXisf: '/q.xisf', applied: {} } }, t = extra => ({ decisionMode: 'tournament', gatePolicy: 'defects', tournament: { ...TOURNAMENT_DEFAULTS }, _tournament: { winner: 'ghs3', candidates, ...extra } });
  const row = b => buildGateTable(b).find(r => r.gate === 'aesthetic'), hoo = { dataDescription: { narrowband: true, starless: true } }, B = { pictureB: { xisf: '/b.xisf', noStars: false } };
  assert.match(row(brief(t(B))).predicateText, /picture B/); assert.match(row(brief(t({}))).predicateText, /quick finish/);
  assert.equal(row(brief({ ...t(B), ...hoo })).status, 'BLOCKING'); assert.match(row(brief({ ...t(B), ...hoo })).predicateText, /picture B/); assert.doesNotMatch(row(brief({ ...t({}), ...hoo })).predicateText, /side by side/);
  assert.equal(row(brief(t({ pictureB: { xisf: '/b.xisf', noStars: true } }))).status, 'WARNING');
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
  assert.deepEqual(applyDecisionMode(b, { decisionMode: 'gates' }), { mode: 'gates', warning: null, summary: null });
  assert.equal(JSON.stringify(b), before);
});

test('applyDecisionMode: a non-narrowband starless deliverable and a warm start fall back to gates; narrowband stays a tournament', () => {
  const nb = brief({ dataDescription: { narrowband: true, starless: true } });
  const r = applyDecisionMode(nb, { decisionMode: 'tournament' });
  assert.equal(r.mode, 'tournament'); assert.equal(r.warning, null); assert.equal(nb.decisionMode, 'tournament');   // 2026-12-17
  const sl = brief({ dataDescription: { starless: true } });
  assert.match(applyDecisionMode(sl, { decisionMode: 'tournament' }).warning, /starless/); assert.equal(sl.decisionMode, undefined);
  assert.match(applyDecisionMode(brief(), { decisionMode: 'tournament' }, { warmStart: true }).warning, /warm start/);
});

test('a config without a mode gives a tournament; the core specialist without a mode goes the older way', () => {
  const b = brief(); assert.equal(applyDecisionMode(b, {}).mode, 'tournament'); assert.equal(b.decisionMode, 'tournament'); assert.equal(b.gatePolicy, 'defects');
  const c = brief(), before = JSON.stringify(c), r = applyDecisionMode(c, {}, { coreSpecialist: true });
  assert.equal(r.mode, 'gates'); assert.match(r.warning, /core-specialist/); assert.equal(JSON.stringify(c), before);
});

test('settleDecisions: a resumed run keeps the way it began with', () => {
  const quiet = f => { const log = console.log; console.log = () => {}; try { f(); } finally { console.log = log; } };
  const old = brief(), before = JSON.stringify(old);
  quiet(() => settleDecisions({ brief: old, config: {}, opts: { resumeAgent: 'r1' } })); assert.equal(JSON.stringify(old), before, 'begun before the default changed: still "gates"');
  const own = brief({ decisionMode: 'tournament', gatePolicy: 'defects', tournament: { ...TOURNAMENT_DEFAULTS, maxFinishRejections: 1 } }), saved = JSON.stringify(own);
  quiet(() => settleDecisions({ brief: own, config: { decisionMode: 'gates' }, opts: { resumeAgent: 'r1' } })); assert.equal(JSON.stringify(own), saved);
  const fresh = brief(); quiet(() => settleDecisions({ brief: fresh, config: {}, opts: {} })); assert.equal(fresh.decisionMode, 'tournament');
});

test('applyDecisionMode: the core specialist is refused in tournament mode, allowed after a fallback', () => {
  assert.throws(() => applyDecisionMode(brief(), { decisionMode: 'tournament' }, { coreSpecialist: true }), /core-specialist/);
  assert.equal(applyDecisionMode(brief({ dataDescription: { starless: true } }), { decisionMode: 'tournament' }, { coreSpecialist: true }).mode, 'gates');
});

test('a finished picture to change is measured like the run it comes from: real faults count, looks are advice', () => {
  for (const config of [{}, { decisionMode: 'tournament' }]) { const b = brief(); applyDecisionMode(b, config, { warmStart: true }); assert.equal(gatePolicy(b), 'defects'); assert.equal(isTournament(b), false); }
  const g = brief(); applyDecisionMode(g, { decisionMode: 'gates' }, { warmStart: true }); assert.equal(gatePolicy(g), 'strict', 'a config that asks for the older way keeps its limits');
});
