// The tournament agent's instructions (agents/llm/prompts/tournament-agent.mjs), checked for every kind of target and data: short,
// only tools the agent has, one value per limit, no holes in the text. Pure: no PixInsight, no AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'tournament-prompt-'));
process.env.PIXINSIGHT_MCP_NO_AUTO_REFERENCE = '1';

const { buildTournamentPrompt, describeSteps, MAX_CHARS } = await import('../agents/llm/prompts/tournament-agent.mjs');
const { applyDecisionMode, TOURNAMENT_DEFAULTS } = await import('../agents/llm/tournament.mjs');
const { generateBrief } = await import('../agents/classifier.mjs');
const { buildToolSet, TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
const { buildGateTable } = await import('../agents/llm/gate-contract.mjs');
const { StateMachine } = await import('../agents/llm/state-machine.mjs');
const { FIXED_FINISHES, SKY, pictureBFinish } = await import('../agents/llm/fixed-finish.mjs');

const CLASSES = Object.keys(JSON.parse(fs.readFileSync(new URL('../agents/target-taxonomy.json', import.meta.url), 'utf8')).categories);

const RGB = { RGB: '/m/rgb.xisf' }, HOO = { Ha: '/m/ha.xisf', O: '/m/o.xisf' }, SHO = { ...HOO, S: '/m/s.xisf' }, OWN_STARS = { stars: { rgbConfig: '/m/rgb.json', ref: '/m/ha.xisf' } };
const DATA = {
  'colour': RGB, 'colour and L': { ...RGB, L: '/m/l.xisf' }, 'colour and Ha': { ...RGB, Ha: '/m/ha.xisf' }, 'colour, L and Ha': { ...RGB, L: '/m/l.xisf', Ha: '/m/ha.xisf' },
  'HOO, RGB stars': { ...HOO, starless: true, ...OWN_STARS }, 'HOO, its own stars': { ...HOO, starless: false }, 'SHO, starless': { ...SHO, starless: true, deliverStarless: true }, 'SHO, its own stars': { ...SHO, starless: false },
};
const RESULT = {
  'seti won': { winner: 'seti', runnerUp: 'mas' }, 'ghs3 won': { winner: 'ghs3', runnerUp: 'seti', variant: 'ghs-middle' }, 'mas won': { winner: 'mas', runnerUp: 'ghs3' }, 'one stretch only': { winner: 'seti', runnerUp: null }, 'no contest': null,
};

/** The brief as the run leaves it before the agent starts: settled, with the contest's result. */
function briefFor(cls, files, result = RESULT['ghs3 won'], extra = {}) {
  const ghs = { profileOverrides: { stretch: { method: 'ghs2' }, masked_galaxy: { enabled: cls.startsWith('galaxy') } } };   // as the Seestar configs have it
  const config = { classification: cls, files: { targetName: 'T', ...(result?.winner === 'ghs3' ? ghs : {}), ...files }, decisionMode: 'tournament' }, brief = generateBrief(config, { intent: extra.intent });
  applyDecisionMode(brief, config, {});
  brief.runLabel = 'abcd1234';
  if (result) {
    const names = [result.winner, result.runnerUp].filter(Boolean);
    brief._tournament = { ...result, ranking: names, baselineId: 'baseline', starsFile: brief.dataDescription.narrowband ? null : '/r/stars_linear.xisf', verdicts: names[1] ? [{ a: names[0], b: names[1], winner: names[0], confidence: 'high', reasons: ['brighter disc with stronger arms'] }] : [],
      candidates: Object.fromEntries(names.map(n => [n, { quickXisf: `/r/${n}/quick.xisf`, applied: n === result.winner && result.variant ? { variant: result.variant } : {} }])) };
    if (pictureBFinish(brief)) brief._tournament.pictureB = { how: 'fixed finish (ghs-middle)', xisf: '/r/picture_b/picture.xisf', starless: '/r/picture_b/starless.xisf', noStars: false, failed: [], sky: 0.0954 };   // as giga-run makes it
  }
  return { brief: Object.assign(brief, extra.brief), config };
}
const promptFor = (cls, data, result, extra = {}) => { const { brief, config } = briefFor(cls, DATA[data] || data, result, extra); return { brief, text: buildTournamentPrompt(brief, config, { maxTurns: 300, ...extra.options }) }; };

const CASES = [];
for (const cls of CLASSES) for (const data of Object.keys(DATA)) CASES.push([`${cls}, ${data}`, cls, data, RESULT['ghs3 won']]);
for (const [name, result] of Object.entries(RESULT)) for (const cls of ['galaxy_spiral', 'emission_nebula']) for (const data of ['colour', 'HOO, RGB stars']) CASES.push([`${cls}, ${data}, ${name}`, cls, data, result]);
CASES.push(['emission_nebula, a config that forgot to switch the galaxy recipe off', 'emission_nebula', { ...RGB, profileOverrides: { stretch: { method: 'ghs2' } } }, RESULT['seti won']]);
const extras = { 'clipped core': { sensorClippedCore: { largestBlobPx: 900, bbox: [10, 10, 40, 40] } }, 'merged short exposures': { hdrMergedCore: { short: '/m/short.xisf' } } };
for (const [name, brief] of Object.entries(extras)) CASES.push([`emission_nebula, colour, ${name}`, 'emission_nebula', 'colour', RESULT['ghs3 won'], { brief }]);

const named = text => Object.keys(TOOL_CATALOG).filter(t => new RegExp(`(^|[^A-Za-z_])${t}(?![A-Za-z_])`).test(text));
const allowed = (tool, state) => { const sm = new StateMachine(300); sm.state = state; return sm.checkToolAccess(tool).allowed; };

for (const [name, cls, data, result, extra] of CASES) test(`${name}: short, whole, only tools the agent has`, () => {
  const { brief, text } = promptFor(cls, data, result, extra);
  assert.ok(text.length <= MAX_CHARS, `${text.length} characters`);
  const own = new Set(buildToolSet('giga_orchestrator', [], { brief }).definitions.map(d => d.name));
  assert.deepEqual(named(text).filter(t => !own.has(t)), [], 'tools it does not have');
  assert.deepEqual(named(text).filter(t => !allowed(t, 'generate_candidates') && !allowed(t, 'compose')), [], 'tools no phase allows');
  assert.doesNotMatch(text, /undefined|null|NaN|\[object|\$\{|\(\)|``/);
  assert.doesNotMatch(text, /^(#+|-|\d+\.)\s*$/m, 'an empty line of a list');
  assert.doesNotMatch(text, /\n(#+ .*)\n+(#+ |$)/, 'a heading without text');
  assert.doesNotMatch(text, /dramatic|MANDATORY|champion|PixelMath|Branch [A-D]|bracket/i);
  const schema = tool => Object.keys(TOOL_CATALOG[tool].definition.input_schema.properties || {});   // settings the tool really has
  for (const [, tool, args] of text.matchAll(/`([a-z_]+)` \{([^}]*)\}/g)) for (const [, key] of args.replace(/\[[^{]*?\](?=,|$)/g, '0').matchAll(/(?:^|, )([a-z_]+):/g)) assert.ok(schema(tool).includes(key), `${tool} has no ${key}`);
  // One value for the last noise reduction, and the star strength only from the steps.
  assert.equal(new Set([...text.matchAll(/`?run_nxt`? \{denoise: ([\d.]+)/g)].map(m => m[1])).size, text.includes('`calm_noise`') || text.includes('`even_cluster_sky`') ? 0 : 1, 'one noise reduction; calm_noise and even_cluster_sky find their own strength');
  assert.ok((text.match(/strength: [\d.]+/g) || []).filter(s => /star_protected_blend/.test(text.slice(Math.max(0, text.indexOf(s) - 60), text.indexOf(s)))).length <= 1);
});

test('MAX_CHARS is the 12,000 of the design', () => assert.equal(MAX_CHARS, 12000));

test('the seven parts come in their order', () => {
  const { text } = promptFor('galaxy_spiral', 'colour', RESULT['ghs3 won'], { options: { taste: 'Vivid.' } });
  assert.deepEqual([...text.matchAll(/^## (.*)$/gm)].map(m => m[1]), ['The task', "The user's taste", 'The fixed steps', 'Limits', 'How you work', 'This target and its data', 'The end']);
});

test('limits: every row that can block is there with its number, once; what only advises has no number', () => {
  for (const [cls, data] of [['galaxy_spiral', 'colour'], ['emission_nebula', 'colour'], ['emission_nebula', 'HOO, RGB stars'], ['galaxy_spiral', 'colour, L and Ha']]) {
    const { brief, text } = promptFor(cls, data), part = text.slice(text.indexOf('## Limits'), text.indexOf('## How you work'));
    const rows = buildGateTable(brief), blocking = rows.filter(r => r.status === 'BLOCKING' && r.gate !== 'aesthetic');
    assert.ok(blocking.length >= 6);
    for (const r of blocking) assert.equal(part.split(`**${r.gate}**`).length, 2, `${cls} ${r.gate}`);
    for (const r of blocking.filter(b => typeof b.threshold === 'number' && b.gate !== 'exposure')) assert.ok(part.includes(String(r.threshold)), `${r.gate} ${r.threshold}`);
    const advice = part.slice(part.indexOf('Only advice'));
    assert.doesNotMatch(advice, /\d/, 'advice without numbers');
    for (const r of rows.filter(x => x.status === 'SKIPPED')) assert.doesNotMatch(part, new RegExp(`\\b${r.gate}\\b`), r.gate);
  }
});

/** Raw facts of the Seestar M31: its core stands five times higher than its bright disc. */
const FAR = { rgb: { sky: 0.01, parts: [0.0103, 0.0108, 0.0119, 0.02] } };
test('a galaxy whose core far outshines its disc: the agent has the step that lifts the core, in the list, in the record and for a copy of the stretch', () => {
  const { brief, config } = briefFor('galaxy_spiral', RGB, RESULT['seti won']); brief._tournament.scenes = FAR; const text = describeSteps(brief, { files: RGB }).join('\n');
  assert.match(text, /^`raise_core`$/m); assert.doesNotMatch(text, /undefined|NaN/); const whole = buildTournamentPrompt(brief, config, { maxTurns: 300 }); assert.equal(whole.match(/`raise_core`/g).length, 2, 'the record, and what it does'); assert.match(whole, /`raise_core` lifts a core/); assert.doesNotMatch(whole, /undefined|NaN/);
  assert.doesNotMatch(promptFor('galaxy_spiral', 'colour').text, /raise_core/);
});

test('the fixed steps are those of the run without AI, with their numbers', () => {
  const galaxy = describeSteps(briefFor('galaxy_spiral', RGB, RESULT['seti won']).brief, { files: RGB }), text = galaxy.join('\n');
  assert.equal(galaxy.length, FIXED_FINISHES.galaxy.steps.length - 1, 'the core of this one was not measured, so its step is not in the list');
  assert.match(text, /`masked_galaxy_finish` \{core_lo: 0\.5, disc_lo: 0\.24, disc_hi: 0\.36, lhe: \[\[80,0\.34,1\.9\],\[180,0\.12,1\.5\]\], core_saturation: 0\.5, satellite_saturation: 0\.5\}/);
  assert.match(text, /`run_nxt` \{denoise: 0\.3, detail: 0\.15\}/);
  assert.match(text, /`curve_stars` on the star layer/); assert.match(text, /`star_protected_blend` \{strength: 1, .*reduction: 1\.15\}/); assert.match(text, /Sky down to 0\.058 under an unchanged galaxy.*`run_curves`.*\(s, 0\.058\)/);
  assert.ok(text.includes(String(SKY)) && text.includes('`check_background_floor`') && text.includes('`adjust_levels`'));
  assert.doesNotMatch(text, /IMG|STARS|view_id/);
  const hoo = describeSteps(briefFor('emission_nebula', DATA['HOO, RGB stars'], RESULT['seti won']).brief, { files: HOO }).join('\n');
  assert.doesNotMatch(hoo, /star_protected_blend/);
  assert.match(hoo, /`settle_tone` \{look: "ghs-middle"\}/); assert.match(hoo, /`settle_colour`$/m); assert.doesNotMatch(hoo, /adjust_levels|run_curves|0\.\d/, 'a nebula: no amounts');
  assert.equal(describeSteps(briefFor('planetary_nebula', RGB).brief, { files: RGB }), null);
});

test('after a stretch worked out from the image the steps that set the brightness are not told, and the sky stays where it is', () => {
  for (const [cls, data] of [['galaxy_spiral', 'colour'], ['emission_nebula', 'colour'], ['emission_nebula', 'HOO, RGB stars']]) {
    const { text } = promptFor(cls, data), part = text.slice(text.indexOf('## The fixed steps'), text.indexOf('## Limits')); assert.doesNotMatch(part, /sky brought to|midtones = |0\.095/, `${cls} ${data}`); assert.match(part, cls === 'galaxy_spiral' ? /The stretch set the brightness\. Sky down to 0\.058 under an unchanged galaxy/ : /The stretch and `settle_tone` set the brightness, the sky included/);
  }
});

test('a separate Ha image: in the picture already, or still to be put in where the preparation could not', () => {
  const mixed = { brief: { _haMixed: { used: true } } }, inside = promptFor('emission_nebula', 'colour and Ha', undefined, mixed).text, open = promptFor('emission_nebula', 'colour and Ha').text;
  assert.match(inside, /went into the red before the stretch/); assert.doesNotMatch(inside, /ha_inject/); assert.match(open, /`ha_inject_red` \{strength: 0\.35\}/); assert.doesNotMatch(promptFor('emission_nebula', 'colour').text, /ha_inject|before the stretch\.$/m);
});

test('a nebula: the agent is told that the steps with a goal may run again, and what B still misses', () => {
  const { brief, config } = briefFor('emission_nebula', RGB), text = () => buildTournamentPrompt(brief, config, { maxTurns: 300 }); assert.match(text(), /`settle_tone`, `settle_colour` and `check_finish` measure the picture/); assert.match(text(), /on purpose they take back/); assert.doesNotMatch(text(), /still off its goal/); assert.match(text(), /`calm_noise`, `raise_detail` and `sharpen_fine` are refused/);
  brief._tournament.pictureB.off = [{ what: 'bright', is: 0.6012, wanted: 0.645 }]; assert.match(text(), /still off its goal: bright at 0\.601, wanted 0\.645/);
  assert.match(promptFor('supernova_remnant', 'colour').text, /`settle_tone`, `settle_red_teal` and `check_finish`/); const galaxy = promptFor('galaxy_spiral', 'colour').text; assert.doesNotMatch(galaxy, /settle_tone|check_finish/); assert.match(galaxy, /`settle_colour` measures the picture, .* It may run again/); assert.match(withoutB('galaxy_spiral', 'colour'), /`settle_colour` measures the picture/); assert.doesNotMatch(promptFor('emission_nebula', 'colour').text, /`settle_colour` measures the picture/); assert.match(promptFor('reflection_nebula', 'colour').text, /`settle_tone`, `settle_colour` and `check_finish` measure/); assert.match(withoutB('emission_nebula', 'colour', null), /measure the picture and bring brightness.*comes once, before the stars/s);
});

test('where the steps come from: a nebula is worked from its own data, not from pictures the user picked before', () => {
  for (const say of [promptFor('emission_nebula', 'colour').text, promptFor('supernova_remnant', 'colour').text, withoutB('emission_nebula', 'colour', null)]) { assert.doesNotMatch(say, /that the user picked/); assert.match(say, /worked out from the raw data of this target/); }
  const galaxy = promptFor('galaxy_spiral', 'colour').text; assert.match(galaxy, /They come from the pictures of this kind that the user picked\./); assert.doesNotMatch(galaxy, /worked out from the raw data/);
});

const withoutB = (cls, data, starsFile) => { const { brief, config } = briefFor(cls, DATA[data]); delete brief._tournament.pictureB; if (starsFile !== undefined) brief._tournament.starsFile = starsFile; return buildTournamentPrompt(brief, config, { maxTurns: 300 }); };

test('with picture B: the agent begins where the fixed steps end, and has to beat it', () => {
  for (const [cls, data] of [['galaxy_spiral', 'colour'], ['emission_nebula', 'colour'], ['emission_nebula', 'HOO, RGB stars']]) {
    const { text } = promptFor(cls, data), part = text.slice(text.indexOf('## The fixed steps'), text.indexOf('## Limits'));
    assert.match(text, /\*\*B\*\* exists already/); assert.match(text, /begins as B without its stars/); assert.match(text, /two or three things/); assert.doesNotMatch(text, /quick finish/);
    assert.match(part, /has been through these steps/); assert.match(part, /ends in `_stretch`/); assert.match(part, /refused/); assert.doesNotMatch(part, /starting point, not your task/);
    assert.match(text, /same as B, or when the critic does not prefer it/); assert.match(text, /at most 2 times/); assert.match(text, /not before it is better than B/);
  }
  const { brief, text } = promptFor('galaxy_spiral', 'colour'), left = text.indexOf('The stars are left');
  assert.ok(left > text.indexOf('`masked_galaxy_finish` {') && left < text.indexOf('`curve_stars` on the star layer'), 'done and left are told apart'); assert.match(text, /on a copy of the untouched stretch/);
  assert.doesNotMatch(promptFor('emission_nebula', 'HOO, RGB stars').text, /The stars are left/);
  brief._tournament.pictureB.failed = ['run_nxt', 'star_protected_blend']; assert.match(buildTournamentPrompt(brief, { files: RGB }, { maxTurns: 300 }), /has been through these steps[^\n]*, except `run_nxt`, which failed/);
});

// Rosette run c6b03385: "Sky to 0.095: measure it ... Below: midtones = ..." read like an order; the agent measured 0.058, which is
// what the contrast curve leaves, and worked its way down the list a second time.
test('with picture B the finished steps are a record, not a list to work through', () => {
  for (const [cls, data] of [['galaxy_spiral', 'colour'], ['emission_nebula', 'colour'], ['emission_nebula', 'HOO, RGB stars']]) {
    const { text } = promptFor(cls, data, RESULT['seti won']), part = text.slice(text.indexOf('## The fixed steps'), text.indexOf('## Limits')), split = part.indexOf('The stars are left'), record = part.slice(0, part.indexOf('To do one of these steps differently'));
    assert.match(record, /not a list of things to do/); assert.doesNotMatch(split > 0 ? record.slice(0, split) : record, /^\d+\. /m, 'no numbers on what is done');
    assert.doesNotMatch(record, /measure it with|midtones = |shadows = /, 'how to set the sky is told where a copy of the stretch is'); if (cls === 'galaxy_spiral') { assert.match(part.slice(record.length), /midtones = /); assert.match(record, /sky brought to 0\.095/); }
  }
  const { brief, config } = briefFor('galaxy_spiral', RGB, RESULT['seti won']); brief._tournament.pictureB.sky = 0.0579; const dark = buildTournamentPrompt(brief, config, { maxTurns: 300 }); assert.match(dark, /sky stands at 0\.058/); assert.match(dark, /do not bring it back to 0\.095/);
  assert.doesNotMatch(promptFor('galaxy_spiral', 'colour', RESULT['seti won']).text, /do not bring it back/, 'where the sky stayed there is nothing to say');
});

test('colour nebulae: how strong the red was in the pictures the user kept', () => {
  assert.match(promptFor('emission_nebula', 'colour').text, /0\.5 to 0\.65/); assert.match(promptFor('emission_nebula', 'colour').text, /`check_saturation`/);
  for (const [cls, data] of [['emission_nebula', 'HOO, RGB stars'], ['galaxy_spiral', 'colour']]) assert.doesNotMatch(promptFor(cls, data).text, /0\.5 to 0\.65/);
});

test('without picture B: what B is instead, and the steps are still to be done', () => {
  for (const text of [withoutB('reflection_nebula', 'colour'), withoutB('emission_nebula', 'HOO, its own stars'), withoutB('galaxy_spiral', 'colour', null), withoutB('galaxy_spiral', 'colour')]) {
    assert.match(text, /\*\*B\*\* is the runner-up stretch \(seti\), with nothing done to it/); assert.doesNotMatch(text, /_stretch`|better than B\.$/m); assert.match(text, /starting point, not your task/);
  }
  assert.match(withoutB('galaxy_spiral', 'colour'), /clearly prefers the quick finish/);
});

test('a comparison that never refuses a finish is not described as one that does', () => {
  const of = (cls, data, change) => { const { brief, config } = briefFor(cls, DATA[data]); change(brief._tournament); return buildTournamentPrompt(brief, config, { maxTurns: 300 }); };
  for (const text of [of('galaxy_spiral', 'colour', t => { delete t.pictureB; t.candidates.ghs3.applied.starsBlended = false; }), of('galaxy_spiral', 'colour', t => { t.pictureB.noStars = true; })]) { assert.match(text, /only reported/); assert.doesNotMatch(text, /at most 2 times/); }
  const sho = promptFor('emission_nebula', 'SHO, starless').text; assert.doesNotMatch(sho, /at most 2 times|makes the same comparison/); assert.match(sho, /compare_with/);
});

test('what the critic said is quoted in whole words, and picture C is described as this run makes it', () => {
  const { brief, config } = briefFor('galaxy_spiral', RGB); brief._tournament.verdicts[0].reasons = [`${'long '.repeat(60)}end`, 'second'];
  assert.match(buildTournamentPrompt(brief, config, { maxTurns: 300 }), /long …\)/);
  assert.match(buildTournamentPrompt(brief, config, { maxTurns: 300 }), /\*\*C\*\* is a bolder version of A\./);
  brief.tournament.bracket = 'between'; assert.match(buildTournamentPrompt(brief, config, { maxTurns: 300 }), /\*\*C\*\* lies halfway between A and B\./);
  assert.match(promptFor('emission_nebula', 'colour').text, /\*\*C\*\* lies halfway between A and B\./); for (const text of [withoutB('reflection_nebula', 'colour'), promptFor('emission_nebula', 'HOO, RGB stars').text]) assert.match(text, /\*\*C\*\* lies halfway between A and the winning stretch with nothing done to it\./);
});

test('stars: blended last, or the way to the end phase without them', () => {
  const colour = promptFor('emission_nebula', 'colour').text, starless = promptFor('emission_nebula', 'HOO, RGB stars').text;
  assert.match(colour, /`star_protected_blend`/); assert.match(colour, /never on a picture with its stars in it/i);
  assert.match(starless, /`begin_composition`/); assert.doesNotMatch(starless, /star_protected_blend|stretch_stars/); assert.match(starless, /adds the RGB stars/);
  assert.match(promptFor('emission_nebula', 'SHO, starless').text, /stays without stars/);
});

test('notes for this target only', () => {
  const t = (cls, data, result, extra) => promptFor(cls, data, result, extra).text;
  assert.match(t('emission_nebula', 'colour and Ha'), /`ha_inject_red`/);
  assert.match(t('reflection_nebula', 'colour'), /faint dust/i);
  for (const cls of ['galaxy_spiral', 'emission_nebula', 'star_cluster_open']) assert.doesNotMatch(t(cls, 'colour'), /faint dust/i, cls);
  assert.match(t('planetary_nebula', 'colour'), /outer halo/i); assert.doesNotMatch(t('emission_nebula', 'colour'), /outer halo/i);
  assert.match(t('emission_nebula', 'SHO, starless'), /`sho_hue_shift`/); assert.doesNotMatch(t('emission_nebula', 'HOO, RGB stars'), /sho_hue_shift/);
  assert.match(t('galaxy_spiral', 'colour and L'), /`lrgb_combine`/);
  assert.match(t('emission_nebula', 'colour', undefined, { brief: extras['clipped core'] }), /saturated in the single frames/);
  assert.match(t('emission_nebula', 'colour', undefined, { brief: extras['merged short exposures'] }), /short exposures/);
});

test('abilities the older instructions taught and the fixed steps do not use', () => {
  const t = (cls, data, result) => promptFor(cls, data, result).text;
  assert.match(t('planetary_nebula', 'colour and Ha'), /`extract_pseudo_oiii`.*`dynamic_narrowband_blend`/); assert.doesNotMatch(t('galaxy_spiral', 'colour and Ha'), /extract_pseudo_oiii/);
  assert.match(t('planetary_nebula', 'colour'), /`run_hdrmt` only through a ring mask.*`check_ringing`/);
  assert.match(t('emission_nebula', 'HOO, RGB stars'), /`suggest_narrowband_balance`/); assert.match(t('emission_nebula', 'HOO, RGB stars'), /`FILTER_Ha` as L/);
  assert.match(t('emission_nebula', 'colour'), /`run_gradient_correction` on your picture/); assert.match(t('emission_nebula', 'SHO, starless'), /`run_gradient_correction` on the channel/);
  assert.match(t('galaxy_spiral', 'colour'), /`trim_disc_hue`/);
  for (const cls of ['galaxy_spiral', 'emission_nebula', 'star_cluster_open']) assert.match(t(cls, 'colour'), /Stars too dim/, cls);
  assert.doesNotMatch(t('emission_nebula', 'SHO, starless'), /Stars too dim/);
  assert.match(t('reflection_nebula', 'colour'), /`lift_dust`.*`run_nxt`/, 'the lift brings out grain, so the noise reduction comes after it');
});

test('turns: the real number', () => {
  assert.match(promptFor('galaxy_spiral', 'colour').text, /300 turns/);
  assert.match(promptFor('galaxy_spiral', 'colour', RESULT['ghs3 won'], { options: { maxTurns: 120 } }).text, /120 turns/);
  assert.equal(TOURNAMENT_DEFAULTS.maxAgentComparisons, 6);
});

test('fine sharpening is named last before the stars, also for a target without a list of its own', () => {
  for (const [cls, data] of [['galaxy_spiral', 'colour'], ['emission_nebula', 'colour'], ['reflection_nebula', 'colour'], ['dark_nebula', 'colour']]) {
    const { text } = promptFor(cls, data, RESULT['ghs3 won']), i = text.indexOf('`sharpen_fine`'), own = /emission|reflection/.test(cls); assert.ok(i > 0, cls); assert.ok(i > text.indexOf(own ? '`calm_noise`' : '`run_nxt') && i < text.indexOf(own ? 'curve_stars' : 'stretch_stars', i), `${cls}: after the noise reduction, before the stars`);
  }
});
