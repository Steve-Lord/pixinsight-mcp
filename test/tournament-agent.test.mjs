// Tournament agent stage: the finish check against prep's quick finish, vision_aesthetic_critic compare_with,
// and the instructions of M33's agent. Renders and the critic are stubbed; no PixInsight, no claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'tournament-agent-'));
process.env.PIXINSIGHT_MCP_NO_AUTO_REFERENCE = '1';

const { tournamentFinishCheck, tournamentCompareWith } = await import('../agents/llm/tools.mjs');
const { TOURNAMENT_DEFAULTS, centreCropRect, applyDecisionMode, finishBar } = await import('../agents/llm/tournament.mjs');
const { buildTournamentPrompt } = await import('../agents/llm/prompts/tournament-agent.mjs');
const { generateBrief } = await import('../agents/classifier.mjs');

const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tournament-run-'));
const v3 = path.join(baseDir, 'v3.xisf'); fs.writeFileSync(v3, 'x');
const store = { baseDir, getVariantById: (_agent, id) => (id === 'variant_3' ? { xisfPath: v3 } : null) };

function fakeRender() {
  const calls = [];
  const out = (dir, id, rect) => ({ id, overview: path.join(dir, `${id}.jpg`), crop: path.join(dir, `${id}_crop.jpg`), rect });
  return {
    calls,
    view: async (_ctx, viewId, dir, id, { rect, centre } = {}) => { calls.push(['view', viewId]); return out(dir, id, rect || centreCropRect(2000, 3000, { centre })); },
    xisf: async (_ctx, file, dir, id, { rect } = {}) => { calls.push(['xisf', file]); return out(dir, id, rect); },
  };
}

function freshBrief(extra = {}) {
  return {
    decisionMode: 'tournament', gatePolicy: 'defects', tournament: { ...TOURNAMENT_DEFAULTS },
    _inventory: { centre: [1000, 1500] },
    _tournament: {
      winner: 'ghs3', runnerUp: 'seti', ranking: ['ghs3', 'seti', 'mas'], cropRect: { x0: 600, y0: 1100, size: 800 }, baselineId: 'baseline',
      verdicts: [{ a: 'seti', b: 'ghs3', winner: 'ghs3', confidence: 'high', reasons: ['brighter disc with stronger arms'] }],
      candidates: { ghs3: { quickXisf: '/runs/prep/recipes/ghs3/quick.xisf', overview: '/runs/ghs3.jpg', crop: '/runs/ghs3_crop.jpg' } },
    },
    ...extra,
  };
}
const verdict = (winner, confidence, extra = {}) => async () => ({ winner, confidence, reasons: ['disc crunchy'], flaws: { baseline: [], M33: ['grainy sky'] }, agreed: true, ...extra });

test('finish check blocks a medium/high baseline win only at finish and only twice', async () => {
  const brief = freshBrief(), render = fakeRender();
  const blocks = [];
  for (let i = 0; i < 3; i++) blocks.push(await tournamentFinishCheck({}, store, brief, 'M33', { finishCall: true, compare: verdict('baseline', 'high'), render }));
  assert.deepEqual(blocks.map(b => b.block), [true, true, false]);
  assert.equal(brief._tournamentRejections, 2);
  assert.match(blocks[0].message, /^TOURNAMENT: the critic prefers prep's quick finish \(ghs3\) to this image \(high\)\. Reasons: disc crunchy/);
  assert.match(blocks[0].message, /rejection 1 of 2\)/);
  assert.match(blocks[2].message, /advisory/i);
  const low = await tournamentFinishCheck({}, store, freshBrief(), 'M33', { finishCall: true, compare: verdict('baseline', 'low'), render });
  assert.equal(low.block, false);
  const won = await tournamentFinishCheck({}, store, freshBrief(), 'M33', { finishCall: true, compare: verdict('M33', 'high'), render });
  assert.equal(won.block, false); assert.match(won.message, /this image/);
});

test('the baseline is the recipe-stage render when the crop matches, else re-rendered once from quick.xisf', async () => {
  let brief = freshBrief(), render = fakeRender();
  let seen;
  const capture = async (X, Y) => { seen = { X, Y }; return { winner: 'tie', confidence: 'low', reasons: [], flaws: {}, agreed: false }; };
  await tournamentFinishCheck({}, store, brief, 'M33', { finishCall: true, compare: capture, render });
  assert.equal(seen.Y.id, 'baseline'); assert.equal(seen.Y.overview, '/runs/ghs3.jpg');
  assert.deepEqual(brief._tournament.agentCropRect, { x0: 600, y0: 1100, size: 800 });
  assert.equal(render.calls.filter(c => c[0] === 'xisf').length, 0);
  brief = freshBrief({ _inventory: { centre: [700, 900] } }); render = fakeRender();
  await tournamentFinishCheck({}, store, brief, 'M33', { finishCall: true, compare: capture, render });
  await tournamentFinishCheck({}, store, brief, 'M33', { finishCall: true, compare: capture, render });
  assert.deepEqual(render.calls.filter(c => c[0] === 'xisf'), [['xisf', '/runs/prep/recipes/ghs3/quick.xisf']]);
  assert.deepEqual(seen.Y.rect, { x0: 300, y0: 500, size: 800 });
});

test('dry run (run_quality_gates) never blocks or counts', async () => {
  const brief = freshBrief();
  const r = await tournamentFinishCheck({}, store, brief, 'M33', { finishCall: false, compare: verdict('baseline', 'high'), render: fakeRender() });
  assert.equal(r.block, false); assert.equal(brief._tournamentRejections ?? 0, 0);
});

test('critic error never blocks finish', async () => {
  let r = await tournamentFinishCheck({}, store, freshBrief(), 'M33', { finishCall: true, compare: verdict('tie', 'low', { error: 'claude exited' }), render: fakeRender() });
  assert.equal(r.block, false); assert.match(r.message, /advisory/i);
  r = await tournamentFinishCheck({}, store, freshBrief(), 'M33', { finishCall: true, compare: async () => { throw new Error('boom'); }, render: fakeRender() });
  assert.equal(r.block, false); assert.match(r.message, /advisory/i);
  const noStage = freshBrief({ _tournament: null });
  r = await tournamentFinishCheck({}, store, noStage, 'M33', { finishCall: true, compare: verdict('baseline', 'high'), render: fakeRender() });
  assert.equal(r.block, false); assert.match(r.message, /advisory/i);
});

test('compare_with outside tournament mode errors; over the cap refuses; a variant renders from its XISF', async () => {
  const render = fakeRender();
  let r = await tournamentCompareWith({}, store, { decisionMode: 'gates' }, { view_id: 'M33', compare_with: 'baseline' }, 'giga_orchestrator', { compare: verdict('M33', 'high'), render });
  assert.match(r.text, /compare_with needs decisionMode tournament/);
  const brief = freshBrief();
  brief.tournament.maxAgentComparisons = 2;
  r = await tournamentCompareWith({}, store, brief, { view_id: 'M33', compare_with: 'variant_3' }, 'giga_orchestrator', { compare: verdict('variant_3', 'medium'), render });
  assert.match(r.text, /^SIDE BY SIDE: variant_3 \(medium\)/);
  assert.match(r.text, /grainy sky/);
  assert.deepEqual(render.calls.at(-1), ['xisf', v3]);
  r = await tournamentCompareWith({}, store, brief, { view_id: 'M33', compare_with: 'variant_9' }, 'giga_orchestrator', { compare: verdict('M33', 'high'), render });
  assert.match(r.text, /variant_9 not found/);
  r = await tournamentCompareWith({}, store, brief, { view_id: 'M33', compare_with: 'baseline' }, 'giga_orchestrator', { compare: verdict('M33', 'high'), render });
  assert.match(r.text, /^SIDE BY SIDE with prep's quick finish \(ghs3\): M33 \(high\)/);
  r = await tournamentCompareWith({}, store, brief, { view_id: 'M33', compare_with: 'baseline' }, 'giga_orchestrator', { compare: verdict('M33', 'high'), render });
  assert.equal(r.text, 'REFUSED: 2 comparisons used');
  assert.equal(brief._tournamentComparisons, 2);
});

// ---- picture B is the bar (2026-12-23) ----
const jpegs = (name, text) => Object.fromEntries(['overview', 'crop'].map(k => { const f = path.join(baseDir, `${name}_${k}.jpg`); fs.writeFileSync(f, `${text} ${k}`); return [k, f]; }));
const AT = { x0: 600, y0: 1100, size: 800 };
function withB(extra = {}, more = {}) {
  const b = freshBrief(more); b._tournament.pictureB = { how: 'fixed finish (ghs-middle)', xisf: '/runs/prep/picture_b/picture.xisf', noStars: false, failed: [], rect: AT, ...jpegs('b', 'picture B'), ...extra }; return b;
}
/** Shows the agent's view as the given JPEGs; `text` 'picture B' makes it the same picture as B. */
const showing = text => { const f = fakeRender(); return { ...f, view: async (...a) => ({ ...(await f.view(...a)), ...jpegs('agent', text) }) }; };
const check = (brief, compare, { text = 'agent', finishCall = true, render = showing(text) } = {}) => tournamentFinishCheck({}, store, brief, 'M33', { finishCall, compare, render });

test('with picture B the agent is compared with B', async () => {
  let seen; const brief = withB(); await check(brief, async (X, Y) => { seen = Y; return verdict('M33', 'high')(); });
  assert.equal(seen.id, 'baseline'); assert.equal(seen.overview, brief._tournament.pictureB.overview);
  const moved = withB({ rect: { x0: 0, y0: 0, size: 800 } }), render = showing('agent'); await check(moved, verdict('M33', 'high'), { render });
  assert.deepEqual(render.calls.filter(c => c[0] === 'xisf'), [['xisf', '/runs/prep/picture_b/picture.xisf']], 'another part of the picture is cut from the file of B');
});

test('only a picture the critic prefers to B gets through; a tie and a hesitant vote for B do not', async () => {
  for (const [winner, confidence, block] of [['M33', 'high', false], ['M33', 'low', false], ['tie', 'low', true], ['baseline', 'low', true], ['baseline', 'high', true]]) {
    const r = await check(withB(), verdict(winner, confidence)); assert.equal(r.block, block, `${winner} ${confidence}`);
    if (block) { assert.match(r.message, /^TOURNAMENT: the critic does not prefer this picture to picture B/); assert.match(r.message, /disc crunchy/); assert.match(r.message, /grainy sky/); assert.match(r.message, /1 of 2/); }
    else assert.match(r.message, /this image preferred/);
  }
});

test('B itself is sent back whatever the critic says, with the flaws the critic sees', async () => {
  for (const compare of [verdict('M33', 'high'), verdict('tie', 'low'), verdict('tie', 'low', { error: 'claude exited' }), async () => { throw new Error('boom'); }]) {
    const r = await check(withB(), compare, { text: 'picture B' }); assert.equal(r.block, true); assert.match(r.message, /^TOURNAMENT: this is picture B itself/);
  }
  assert.match((await check(withB(), verdict('tie', 'low'), { text: 'picture B' })).message, /grainy sky/);
});

test('at most twice, never in a rehearsal of the gates, never against a B without its stars', async () => {
  const brief = withB(), blocks = []; for (let i = 0; i < 3; i++) blocks.push((await check(brief, verdict('tie', 'low'))).block);
  assert.deepEqual(blocks, [true, true, false]); assert.equal(brief._tournamentRejections, 2);
  const dry = withB(); assert.equal((await check(dry, verdict('tie', 'low'), { finishCall: false })).block, false); assert.equal(dry._tournamentRejections, undefined);
  const r = await check(withB({ noStars: true }), verdict('baseline', 'high')); assert.equal(r.block, false); assert.match(r.message, /no stars/);
});

test("the agent's own comparison names B, and says when the picture is B itself", async () => {
  const ask = (text) => tournamentCompareWith({}, store, withB(), { view_id: 'M33', compare_with: 'baseline' }, 'giga_orchestrator', { compare: verdict('tie', 'low'), render: showing(text) });
  assert.match((await ask('agent')).text, /^SIDE BY SIDE with picture B: tie \(low\)/); assert.doesNotMatch((await ask('agent')).text, /B itself/);
  const same = (await ask('picture B')).text; assert.match(same, /this is picture B itself/i); assert.match(same, /grainy sky/);
});

test('what a finish is compared with, whether it is checked and whether it can be refused', () => {
  const of = b => { const { name, checked, refuses } = finishBar(b); return [name, checked, refuses]; }, nb = { dataDescription: { narrowband: true, starless: true } };
  assert.deepEqual(of(withB()), ['picture B', true, true]); assert.deepEqual(of(withB({}, nb)), ['picture B', true, true], 'an HOO picture too: both are without stars');
  assert.deepEqual(of(withB({ noStars: true })), ['picture B', true, false]);
  assert.deepEqual(of(freshBrief()), ["prep's quick finish (ghs3)", true, true]); assert.deepEqual(of(freshBrief(nb)), ["prep's quick finish (ghs3)", false, false], 'as before');
  assert.equal(finishBar(freshBrief({ _tournament: null })), null);
});

// ---- prompt ----
const M33 = {
  files: { RGB: 'm33.xisf', targetName: 'M33', pixelScale: 2.25,
    profileOverrides: { stretch: { method: 'ghs2', ghs2: { D1: 4, b1: 7.5, HP1: 0.875, D2: 1.5, b2: 4, HP2: 0.85, D3: 0.75, b3: 2.5, HP3: 0.8 } },
      stars: { reduction_gamma: 1.8 }, masked_galaxy: { gal_lo: 0.01, gal_hi: 0.1, gal_blur: 40, lhe: [[128, 0.2, 1.5], [256, 0.1, 1.4]] } } },
  decisionMode: 'tournament',
};
function m33Brief() {
  const brief = generateBrief(M33, {});
  applyDecisionMode(brief, M33, {});
  brief._tournament = { ...freshBrief()._tournament, starsFile: '/runs/prep/stars_linear.xisf', pictureB: { how: 'fixed finish (ghs-middle)', xisf: '/runs/prep/picture_b/picture.xisf', noStars: false, failed: [] }, verdicts: [
    { a: 'seti', b: 'ghs3', winner: 'ghs3', confidence: 'high', reasons: ['brighter disc with stronger arms'] },
    { a: 'seti', b: 'mas', winner: 'seti', confidence: 'medium', reasons: ['cleaner sky'] },
    { a: 'ghs3', b: 'mas', winner: 'tie', confidence: 'low', reasons: [] }] };
  return brief;
}

test('M33 tournament render equals its golden snapshot (regenerate deliberately with UPDATE_GOLDEN=1)', () => {
  const g = path.resolve('test/golden/prompt-M33-tournament.txt');
  const sp = buildTournamentPrompt(m33Brief(), M33, { taste: '- Vivid.', notes: ['M33 (galaxy_spiral): chose C'], maxTurns: 300 });
  if (process.env.UPDATE_GOLDEN || !fs.existsSync(g)) fs.writeFileSync(g, sp);
  assert.equal(sp, fs.readFileSync(g, 'utf-8'));
});

test('a starless baseline never blocks the finish', async () => {
  const brief = freshBrief(); brief._tournament.candidates.ghs3.applied = { starsBlended: false };
  const r = await tournamentFinishCheck({}, store, brief, 'M33', { finishCall: true, compare: verdict('baseline', 'high'), render: fakeRender() });
  assert.equal(r.block, false); assert.match(r.message, /no stars/); assert.equal(brief._tournamentRejections ?? 0, 0);
});
