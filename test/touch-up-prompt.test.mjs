// The instructions for changing a finished picture (agents/llm/prompts/touch-up-agent.mjs): a steer in the user's words, or a run started by
// hand from an earlier one. Checked for every kind of target and data: short, only tools the agent has there, no holes. Pure: no PixInsight, no AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'touch-up-prompt-'));
process.env.PIXINSIGHT_MCP_NO_AUTO_REFERENCE = '1';

const { buildTouchUpPrompt, MAX_CHARS } = await import('../agents/llm/prompts/touch-up-agent.mjs');
const { applyDecisionMode } = await import('../agents/llm/tournament.mjs');
const { generateBrief } = await import('../agents/classifier.mjs');
const { buildToolSet, TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
const { buildGateTable } = await import('../agents/llm/gate-contract.mjs');
const { createStateMachine } = await import('../agents/llm/state-machine.mjs');

const CLASSES = Object.keys(JSON.parse(fs.readFileSync(new URL('../agents/target-taxonomy.json', import.meta.url), 'utf8')).categories);
const RGB = { RGB: '/m/rgb.xisf' }, HOO = { Ha: '/m/ha.xisf', O: '/m/o.xisf' };
const DATA = {
  'colour': RGB, 'colour, L and Ha': { ...RGB, L: '/m/l.xisf', Ha: '/m/ha.xisf' }, 'colour, starless': { ...RGB, starless: true },
  'HOO, RGB stars': { ...HOO, starless: true, stars: { rgbConfig: '/m/rgb.json', ref: '/m/ha.xisf' } }, 'SHO, its own stars': { ...HOO, S: '/m/s.xisf', starless: false },
};
const WORDS = "The sky leans red: make it neutral grey. Brighten the nebula from about 0.23 to about 0.29, but keep A's detail.";

/** The brief as giga-run leaves it before the agent starts. */
function briefFor(cls, files, { steer = true, words = WORDS, mode, view } = {}) {
  const config = { classification: cls, files: { targetName: 'T', ...files }, ...(mode ? { decisionMode: mode } : {}) }, brief = generateBrief(config, { intent: words });
  if (steer) brief.steer = true;
  brief.warmStart = { baseRun: 'run_x', intent: words || null, from: steer ? 'A (agent finish)' : null, view: view || (steer || !files.starless ? 'starless' : 'rgb') };
  applyDecisionMode(brief, config, { warmStart: true });
  return { brief, config };
}
const promptFor = (cls, data, how = {}, options = {}) => { const { brief, config } = briefFor(cls, DATA[data], how); return { brief, text: buildTouchUpPrompt(brief, config, { maxTurns: 45, ...options }) }; };
const HOW = { 'a steer': {}, 'by hand': { steer: false }, 'by hand, nothing asked': { steer: false, words: '' } };

const named = text => Object.keys(TOOL_CATALOG).filter(t => new RegExp(`(^|[^A-Za-z_])${t}(?![A-Za-z_])`).test(text));
const allowed = tool => createStateMachine(45, { warmStart: true }).checkToolAccess(tool).allowed;

for (const cls of CLASSES) for (const data of Object.keys(DATA)) for (const [name, how] of Object.entries(HOW)) test(`${cls}, ${data}, ${name}: short, whole, only tools the agent has there`, () => {
  const { brief, text } = promptFor(cls, data, how), own = new Set(buildToolSet('giga_orchestrator', [], { brief }).definitions.map(d => d.name));
  assert.ok(text.length <= MAX_CHARS, `${text.length} characters`);
  assert.deepEqual(named(text).filter(t => !own.has(t)), [], 'tools it does not have');
  assert.deepEqual(named(text).filter(t => !allowed(t)), [], 'tools its phase refuses');
  assert.doesNotMatch(text, /undefined|null|NaN|\[object|\$\{|\(\)|``/);
  assert.doesNotMatch(text, /^(#+|-|\d+\.)\s*$/m, 'an empty line of a list');
  assert.doesNotMatch(text, /\n(#+ .*)\n+(#+ |$)/, 'a heading without text');
  assert.doesNotMatch(text, /dramatic|MANDATORY|champion|PixelMath|Branch [A-D]|bracket|ledger|USER STEER|picture B\b/i);
  const schema = tool => Object.keys(TOOL_CATALOG[tool].definition.input_schema.properties || {});
  for (const [, tool, args] of text.matchAll(/`([a-z_]+)` \{([^}]*)\}/g)) for (const [, key] of args.replace(/\[[^{]*?\](?=,|$)/g, '0').matchAll(/(?:^|, )([a-z_]+):/g)) assert.ok(schema(tool).includes(key), `${tool} has no ${key}`);
});

test('half as long as the instructions of a whole run at most', () => assert.equal(MAX_CHARS, 8000));

test('the parts come in their order', () => {
  const { text } = promptFor('emission_nebula', 'colour', {}, { taste: 'Vivid.' });
  assert.deepEqual([...text.matchAll(/^## (.*)$/gm)].map(m => m[1]), ['The task', 'How to go about it', 'Limits', 'How you work', 'This target', "The user's taste", 'The end']);
});

test("the user's words: whole, once, before everything else, with the picture they are about", () => {
  const { text } = promptFor('emission_nebula', 'colour', {}, { taste: '# My taste\n\n- Vivid.\n', notes: ['M33: chose C over A'] });
  assert.equal(text.split(WORDS).length, 2); assert.ok(text.indexOf(WORDS) < text.indexOf('## How to go about it'));
  assert.match(text, /A \(agent finish\)/); assert.match(text, /45 turns/); assert.match(text, /- Vivid\./); assert.match(text, /chose C over A/);
  assert.match(text, /describe a problem/i); assert.match(text, /leave .*alone/i);
  assert.doesNotMatch(promptFor('emission_nebula', 'colour').text, /The user's taste/);
  const lines = promptFor('emission_nebula', 'colour', { words: 'Darker sky.\n\nSmaller stars.' }).text; assert.match(lines, /^> Darker sky\.$/m); assert.match(lines, /^> Smaller stars\.$/m);
});

test('nothing asked: one thing, chosen by the agent', () => {
  const { text } = promptFor('emission_nebula', 'colour', HOW['by hand, nothing asked']);
  assert.match(text, /one thing/); assert.doesNotMatch(text, /their words|the words/i);
});

// IC1805 run bb3002bf, steers D to F: a curve after the sky was levelled brought the tint at the edge back; steer F levelled after the stars were in.
test('the order: curves, then the sky, then the stars', () => {
  const { text } = promptFor('emission_nebula', 'colour'), at = s => { const i = text.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('`run_curves`') < at('`level_coverage`')); assert.ok(at('`level_coverage`') < at('`run_background_neutralization`')); assert.ok(at('`run_background_neutralization`') < at('`check_star_layer_integrity`')); assert.ok(at('`check_star_layer_integrity`') < at('`star_protected_blend`'));
  assert.match(text, /after the last curve/); assert.match(text, /never .*mask/i); assert.match(text, /region_mask/);
  assert.match(text, /`star_protected_blend` \{target_id: "starless", stars_id: "stars", strength: 1, reduction: 1\}/); assert.match(text, /reduction 1\.3 to 2/);
  assert.match(text, /`check_star_quality`/, 'how much smaller the stars became can be measured');
});

test('the views: where to work, what is only there to compare with', () => {
  for (const how of [HOW['a steer'], HOW['by hand']]) { const { text } = promptFor('galaxy_spiral', 'colour', how); assert.match(text, /`starless`/); assert.match(text, /`stars`/); assert.match(text, /`rgb`[^\n]*compar/); }
  const later = promptFor('emission_nebula', 'HOO, RGB stars').text; assert.match(later, /`starless`/); assert.doesNotMatch(later, /`stars`|star_protected_blend|stretch_stars/); assert.match(later, /stars afterwards/); assert.doesNotMatch(later, /crop_edges/, 'the stars that are put on afterwards have the size of the whole picture'); assert.match(later, /wish about the stars[^\n]*`remaining_flaws`/);
  const none = promptFor('emission_nebula', 'colour, starless', HOW['by hand']).text; assert.doesNotMatch(none, /`starless`|`stars`/); assert.match(none, /`rgb`/); assert.match(none, /no stars/);
  const kept = promptFor('emission_nebula', 'colour, starless', HOW['a steer']).text; assert.doesNotMatch(kept, /stars afterwards/); assert.match(kept, /`starless`/);
});

test('tools for a part of the frame only where the agent has them', () => {
  assert.match(promptFor('emission_nebula', 'colour').text, /crop_edges/);
  assert.doesNotMatch(promptFor('emission_nebula', 'colour', HOW['by hand']).text, /crop_edges|region_mask|level_coverage/);
});

test('limits: a steer is told that the user judges, a run by hand that finish refuses; every limit once, with its number', () => {
  for (const how of [HOW['a steer'], HOW['by hand']]) {
    const { brief, text } = promptFor('emission_nebula', 'colour', how), part = text.slice(text.indexOf('## Limits'), text.indexOf('## How you work'));
    const blocking = buildGateTable(brief).filter(r => r.status === 'BLOCKING' && r.gate !== 'aesthetic'); assert.ok(blocking.length >= 5);
    for (const r of blocking) assert.equal(part.split(`**${r.gate}**`).length, 2, r.gate);
    if (how.steer === false) { assert.match(part, /`finish` refuses a picture/); assert.doesNotMatch(part, /refuses nothing/); }
    else { assert.match(part, /refuses nothing/); assert.match(part, /by eye/); assert.doesNotMatch(part, /`finish` refuses a picture/); }
  }
});

test('numbers in the words: what a tool can measure is measured before and after', () => {
  const { text } = promptFor('emission_nebula', 'colour');
  for (const tool of ['get_image_stats', 'check_saturation', 'check_background_floor']) assert.ok(text.includes(`\`${tool}\``), tool);
  assert.match(text, /point \[0\.23, 0\.29\]/); assert.match(text, /could not measure/);
});

test('narrowband: the palette is not made again from the channels', () => {
  assert.match(promptFor('emission_nebula', 'HOO, RGB stars').text, /`sho_hue_saturation`/);
  assert.doesNotMatch(promptFor('emission_nebula', 'colour').text, /sho_|FILTER_/);
});
