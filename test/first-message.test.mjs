// The main agent's first message and which instructions it gets. PixInsight's measurements are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'first-message-'));
process.env.PIXINSIGHT_MCP_NO_AUTO_REFERENCE = '1';
const { firstMessage } = await import('../agents/llm/run/first-message.mjs');
const { mainAgentPrompt, mainAgentTurns } = await import('../agents/llm/run/agent.mjs');
const { buildGigaOrchestratorPrompt } = await import('../agents/llm/prompts/giga-orchestrator.mjs');
const { applyDecisionMode } = await import('../agents/llm/tournament.mjs');
const { generateBrief } = await import('../agents/classifier.mjs');

const measure = { uniformity: async () => ({ score: 0.0123 }), sky: async () => ({ bgLevel: 0.1417 }) };
const inventory = { view: 'M33', text: 'the disc reads 5 sigma out to 900 px', zones: { core: [0, 40], disc: [40, 500], outer: [500, 900], sky: [900, 1400] } };
const RGB = { views: { rgb: 'M33', stars: 'M33_stars' }, stats: { rgb: { median: 0.15, max: 0.98 }, stars: { median: 0.00004 } }, applied: [{ step: 'SXT linear', view: 'M33', params: { overlap: 0.2 } }, { step: 'Recipe tournament', view: 'M33', params: { ranking: ['ghs3', 'mas'], verdicts: [{ winner: 'tie' }] } }], inventory, baselineDetail: { rgb: { credible: 0.4, weber: 0.1 } } };
const HOO = { views: { rgb: 'Rosette', ha: 'FILTER_Ha', o: 'FILTER_O' }, stats: { rgb: { median: 0.12, max: 0.9 }, ha: { median: 0.12 }, o: { median: 0.12 } }, applied: [],
  narrowband: { workflow: 'HOO', palette: 'hoo', gains: { o: 3.8512 }, initialBalance: 'cool 24%', gradient: {}, starLayers: {} } };
const T = { winner: 'ghs3', runnerUp: 'mas', ranking: ['ghs3', 'mas'], failed: [{ recipe: 'seti', error: 'too noisy' }], candidates: { ghs3: { quickXisf: '/r/ghs3/quick.xisf', overview: '/r/ghs3.jpg', applied: { variant: 'ghs-middle' } } } };

function make(files, { mode = 'tournament', t = T, cls = 'galaxy_spiral' } = {}) {
  const config = { classification: cls, files: { targetName: 'M33', ...files }, decisionMode: mode }, brief = generateBrief(config, {});
  applyDecisionMode(brief, config, {}); if (mode === 'tournament') brief._tournament = t; return { config, brief };
}
const message = (brief, prepResult, opts = {}) => firstMessage({ ctx: {}, brief, opts, prepResult, baseSelection: null, measure });
const { buildToolSet, TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
const named = text => Object.keys(TOOL_CATALOG).filter(t => new RegExp(`\\b${t}\\b`).test(text)), has = brief => new Set(buildToolSet('giga_orchestrator', [], { brief }).definitions.map(d => d.name));
const OLD_WAY = /branch|ledger|champion|recall_memory|bracket|Dust gate|TOOL POLICY|mission|reject/i;

test('tournament: facts only, with the sky level the first step needs', async () => {
  const { brief } = make({ RGB: '/m.xisf' }), text = await message(brief, RGB);
  assert.deepEqual(named(text).filter(t => !has(brief).has(t)), []);
  assert.doesNotMatch(text, OLD_WAY); assert.doesNotMatch(text, /undefined|null|NaN|\[object/);
  for (const part of ['`M33`', '`M33_stars`', '0.1417', 'linear', 'ghs-middle', '/r/ghs3/quick.xisf', 'seti (too noisy)', 'SXT linear', '5 sigma out to 900 px']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /Recipe tournament|verdicts/, 'the contest has its own section');
});

test('tournament with picture B: what the views are, where B is, nothing about a quick finish', async () => {
  const B = { how: 'fixed finish (ghs-middle), failed: run_nxt', xisf: '/r/picture_b/picture.xisf', starless: '/r/picture_b/starless.xisf', overview: '/r/picture_b/picture_b.jpg', crop: '/r/picture_b/picture_b_crop.jpg', noStars: false, failed: ['run_nxt'] };
  const { brief } = make({ RGB: '/m.xisf' }, { t: { ...T, pictureB: B } }), text = await message(brief, { ...RGB, views: { ...RGB.views, stretch: 'M33_stretch' }, stats: { ...RGB.stats, stretch: { median: 0.21 } } });
  for (const part of ['`M33`: your picture: B without its stars', '`M33_stretch`: ', '0.2100', B.xisf, B.overview, B.crop, B.how]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /quick finish/i); assert.doesNotMatch(text, OLD_WAY); assert.doesNotMatch(text, /undefined|null|NaN|\[object/); assert.deepEqual(named(text).filter(t => !has(brief).has(t)), []);
});

test('tournament on narrowband data: the mono channels, their gains, no star layer that is not there', async () => {
  const { brief } = make({ Ha: '/h.xisf', O: '/o.xisf', starless: true }, { cls: 'emission_nebula' }), text = await message(brief, HOO);
  assert.deepEqual(named(text).filter(t => !has(brief).has(t)), []);
  assert.doesNotMatch(text, OLD_WAY); assert.doesNotMatch(text, /undefined|null|NaN|star layer/i);
  for (const part of ['`FILTER_Ha`', '`FILTER_O`', '3.85', 'cool 24%']) assert.ok(text.includes(part), part);
});

test('the older way keeps its message', async () => {
  const text = await message(make({ RGB: '/m.xisf' }, { mode: 'gates' }).brief, RGB);
  assert.match(text, /^## DETERMINISTIC PREP COMPLETE/); assert.match(text, /branch generation mission/);
});

test('which instructions: the short ones in a tournament, with the taste, the choices and the real turns; else the old ones', () => {
  const prefsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-')), models = { giga_orchestrator: { maxTurns: 250 } };
  fs.writeFileSync(path.join(prefsDir, 'taste.md'), '# My taste\n- Vivid, please.\n');
  fs.writeFileSync(path.join(prefsDir, 'picks.jsonl'), `${JSON.stringify({ runId: 'r', ts: 1, target: 'M31', classification: 'galaxy_spiral', chosen: { label: 'A', how: 'x' }, over: { label: 'B', how: 'y' }, note: 'more arms' })}\n`);
  assert.equal(mainAgentTurns(models, {}), 300); assert.equal(mainAgentTurns(models, { maxTurns: 40 }), 40);
  const t = make({ RGB: '/m.xisf' }), text = mainAgentPrompt(t.brief, t.config, { models, opts: { maxTurns: 40 }, prefsDir });
  assert.match(text, /^## The task/); assert.match(text, /Vivid, please\./); assert.match(text, /more arms/); assert.match(text, /40 turns/);
  const g = make({ RGB: '/m.xisf' }, { mode: 'gates' });
  assert.equal(mainAgentPrompt(g.brief, g.config, { models, opts: {}, prefsDir }), buildGigaOrchestratorPrompt(g.brief, g.config));
});

// ---- A finished picture to change: a steer, or a run started by hand from an earlier one ----
const { buildTouchUpPrompt } = await import('../agents/llm/prompts/touch-up-agent.mjs');
const LAYERS = { views: { rgb: 'rgb', starless: 'starless', stars: 'stars' }, stats: { rgb: { median: 0.1031, max: 0.97 } }, inventory, baseRun: 'run_x', baselineDetail: { rgb: { credible: 0.0123, weber: 0.2 } } };
function touchUp(files, { steer = true, mode, cls = 'emission_nebula', view = 'starless' } = {}) {
  const config = { classification: cls, files: { targetName: 'M33', ...files }, ...(mode ? { decisionMode: mode } : {}) }, brief = generateBrief(config, { intent: 'Darker sky, please.' });
  if (steer) brief.steer = true; brief.warmStart = { baseRun: 'run_x', intent: 'Darker sky, please.', from: steer ? 'A (agent finish)' : null, view }; applyDecisionMode(brief, config, { warmStart: true }); return { config, brief };
}
const touched = (brief, prepResult, notes = null) => firstMessage({ ctx: {}, brief, opts: { baseRun: 'run_x' }, prepResult, baseSelection: { variant_id: 'variant_03', variant_path: '/r/variant_03/image.xisf', notes }, measure });

test('a finished picture to change: facts only, for a steer and by hand, whatever the config says about the decision', async () => {
  for (const how of [{}, { steer: false }, { mode: 'gates' }]) {
    const { brief } = touchUp({ RGB: '/m.xisf' }, how), text = await touched(brief, LAYERS, 'soft curve, reduced stars');
    assert.deepEqual(named(text).filter(t => !has(brief).has(t)), []); assert.doesNotMatch(text, OLD_WAY); assert.doesNotMatch(text, /undefined|null|NaN|\[object|Preparation is done/);
    for (const part of ['`rgb`', '`starless`', '`stars`', '0.1031', '0.1417', '/r/variant_03/image.xisf', 'soft curve, reduced stars']) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /Darker sky/, 'the request is in the instructions, once'); assert.doesNotMatch(text, /linear|RULES|WARM-START/);
  }
});

test('a finished narrowband picture to change: its channels are open too, and only the views that are there are named', async () => {
  const { brief } = touchUp({ Ha: '/h.xisf', O: '/o.xisf', starless: true }), text = await touched(brief, { ...LAYERS, views: { ...LAYERS.views, ha: 'FILTER_Ha', o: 'FILTER_O' }, narrowband: { workflow: 'HOO', palette: 'hoo', gains: { o: 3.85 }, starLayers: {}, warmStart: true } });
  assert.match(text, /`FILTER_Ha`/); assert.doesNotMatch(text, OLD_WAY); assert.doesNotMatch(text, /undefined|null|NaN/);
  const bare = touchUp({ RGB: '/m.xisf', starless: true }, { steer: false, view: 'rgb' }), only = await touched(bare.brief, { views: { rgb: 'rgb' }, stats: { rgb: { median: 0.1 } } });
  assert.doesNotMatch(only, /`starless`|`stars`|with its stars/);
});

test('which instructions for a finished picture: always the ones for changing it', () => {
  const prefsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-')), models = { giga_orchestrator: { maxTurns: 250 } }; fs.writeFileSync(path.join(prefsDir, 'taste.md'), '# My taste\n- Vivid, please.\n');
  for (const how of [{}, { steer: false }, { mode: 'gates' }]) {
    const { brief, config } = touchUp({ RGB: '/m.xisf' }, how), text = mainAgentPrompt(brief, config, { models, opts: { maxTurns: 45 }, prefsDir });
    assert.equal(text, buildTouchUpPrompt(brief, config, { taste: '# My taste\n- Vivid, please.\n', notes: [], maxTurns: 45 })); assert.match(text, /Darker sky, please\./);
  }
});

test('a finished picture to change: pictures of the raw data are named when they are listed', async () => {
  const ask = async inventory => firstMessage({ ctx: {}, brief: { warmStart: { baseRun: 'r', view: 'starless' } }, prepResult: { views: { rgb: 'rgb', starless: 'starless', stars: 'stars' }, stats: {}, inventory }, baseSelection: {}, measure: { sky: async () => null, uniformity: async () => null } });
  assert.match(await ask({ preview: ['/a.jpg', '/b.jpg'] }), /after them the raw data/); assert.doesNotMatch(await ask(null), /raw data/); assert.doesNotMatch(await ask({ preview: [] }), /raw data/);
});
