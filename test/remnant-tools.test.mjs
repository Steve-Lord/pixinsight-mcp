// The tools for one even sky, two gases and star colours (agents/llm/tools/remnant.mjs): who gets them, what they say, and when they refuse. The colour work
// itself is tested in two-colours.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_CATALOG as T, buildToolSet, markStarsBlended } from '../agents/llm/tools.mjs';
import { REMNANT_TOOLS, remnantHandlers } from '../agents/llm/tools/remnant.mjs';
import { withheldTools } from '../agents/llm/tool-scope.mjs';
import { REMNANT } from '../agents/ops/two-colours.mjs';

const NAMES = ['even_sky', 'settle_red_teal', 'color_stars'], brief = (classification, dataDescription = { workflow: 'RGB', channels: {} }) => ({ target: { classification }, dataDescription, processingProfile: {} });
const has = (b, agent = 'giga_orchestrator') => { const own = new Set(buildToolSet(agent, [], { brief: b }).definitions.map(d => d.name)), not = withheldTools(agent, b); return NAMES.filter(n => own.has(n) && !not.has(n)); };

test('who has them: one even sky for every nebula with goals, red and teal apart for remnants, star colours for remnants whose stars go on in the run', () => {
  assert.deepEqual(NAMES, Object.keys(REMNANT_TOOLS)); assert.deepEqual(has(brief('supernova_remnant')), NAMES);
  for (const b of [brief('galaxy_spiral'), brief('star_cluster_open'), brief('supernova_remnant', { workflow: 'SHO', narrowband: true, channels: {} })]) assert.deepEqual(has(b), [], b.target.classification);
  for (const c of ['emission_nebula', 'reflection_nebula']) assert.deepEqual(has(brief(c)), ['even_sky'], c); assert.deepEqual(has(brief('emission_nebula', { workflow: 'HOO', narrowband: true, starless: true, channels: {} })), ['even_sky']);
  for (const more of [{ workflow: 'RGB' }, { workflow: 'HOO', narrowband: true }]) assert.deepEqual(has(brief('supernova_remnant', { ...more, channels: {}, starless: true })), NAMES.slice(0, 2)); for (const a of ['core_specialist', 'gradient_agent', 'composition']) assert.deepEqual(has(brief('supernova_remnant'), a), [], a);
});

const colour = (strength, hue) => ({ strength, hue, blocks: 50 });
test('they pass their settings on, keep them within reason and say what they measured', async () => {
  const calls = [], h = remnantHandlers({ onPixels: async (_c, id, work) => { calls.push(id); return work({ W: 1, H: 1, ch: [] }); }, evenSky: (_i, v) => { calls.push(v); return { before: 0.0793, even: false }; }, settleTwoColours: (_i, w) => { calls.push(w); return { before: { red: colour(0.45, 2), teal: null }, after: { red: colour(0.58, 6), teal: null } }; }, ownStarColour: (l, _i, s) => { calls.push([l, s]); return { stars: 1870 }; }, readPicture: f => f });
  assert.match((await h.even_sky({}, null, {}, { view_id: 'V' })).text, /0\.079 to 0\.058.*only part of the picture/s); assert.deepEqual(calls.splice(0), ['V', REMNANT.sky]);
  assert.match((await h.settle_red_teal({}, null, {}, { view_id: 'V', teal: 2 })).text, /red 0\.45 to 0\.58 \(hue 2 to 6\).*no teal/s); assert.deepEqual(calls.splice(0), ['V', { ...REMNANT, teal: 0.8 }]);
  const b = { _tournament: { starsFile: '/r/stars_linear.xisf' } }; assert.match((await h.color_stars({}, null, b, { view_id: 'S' })).text, /1870 stars/); assert.deepEqual(calls.splice(0), ['S', ['/r/stars_linear.xisf', 1.5]]); await h.color_stars({}, null, { ...b, _starsLinear: '/own.xisf' }, { view_id: 'S', strength: 9 }); assert.deepEqual(calls.splice(0), ['S', ['/own.xisf', 2.5]]);
  assert.match((await h.color_stars({}, null, {}, { view_id: 'S' })).text, /^REFUSED/); assert.equal(calls.length, 0); const broken = remnantHandlers({ onPixels: async () => { throw new Error('no view V'); } }); for (const n of NAMES) assert.match((await broken[n]({}, null, b, { view_id: 'V' })).text, /^ERROR: .*no view V/);
});

test('without a level or a strength of its own a step takes the goals of the kind of target', async () => {
  const seen = [], h = remnantHandlers({ onPixels: async (_c, _id, work) => work({}), evenSky: (_i, v) => { seen.push(v); return { before: 0.09, even: true }; }, settleTwoColours: (_i, w) => { seen.push(w); return { before: {}, after: {} }; } }), hoo = brief('supernova_remnant', { workflow: 'HOO', narrowband: true, channels: {} });
  await h.even_sky({}, null, brief('emission_nebula'), { view_id: 'V' }); await h.even_sky({}, null, hoo, { view_id: 'V', level: 0.09 }); assert.deepEqual(seen.splice(0), [0.07, 0.09]);
  await h.settle_red_teal({}, null, hoo, { view_id: 'V' }); await h.settle_red_teal({}, null, hoo, { view_id: 'V', red: 0.5, hue: 90 }); assert.deepEqual(seen, [{ sky: 0.058, red: 0.59, teal: 0.47, hue: 6, tealHue: 178 }, { sky: 0.058, red: 0.5, teal: 0.47, hue: 10, tealHue: 178 }]);
});

test('on a picture with its stars in it the two object tools refuse', async () => {
  const b = brief('supernova_remnant'); markStarsBlended(b, 'V', true); for (const n of NAMES.slice(0, 2)) assert.match((await T[n].handler({}, null, b, { view_id: 'V' }, 'giga_orchestrator')).text, /^REFUSED: "V" has the stars in it/);
});
