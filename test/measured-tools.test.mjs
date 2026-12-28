// The finishing steps that work towards a wanted result (agents/llm/tools/measured.mjs): who gets them, which goals they pass on, what they
// say, and the last check. How each step works on pixels is tested beside it (tone, calm-noise, hydrogen-colour, star-curve).
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_CATALOG as T, buildToolSet, fixedStepRefusal, markPictureB, markStarsBlended } from '../agents/llm/tools.mjs';
import { MEASURED_TOOLS, measuredHandlers } from '../agents/llm/tools/measured.mjs';
import { detailWanted, goalsFor, wantedLevels } from '../agents/llm/finish-goals.mjs';
import { FINISHED } from '../agents/llm/stretch-plan.mjs';
import { sameLevels } from '../agents/llm/stretch-plan.mjs';
import { withheldTools } from '../agents/llm/tool-scope.mjs';
import { StateMachine } from '../agents/llm/state-machine.mjs';
import { checkFinish } from '../agents/ops/finish-check.mjs';
import { measureFinish, offGoal } from '../agents/ops/finish-measure.mjs';

const RGB = { workflow: 'RGB', channels: {} }, HOO = { workflow: 'HOO', narrowband: true, starless: true, channels: {} }, SHO = { ...HOO, workflow: 'SHO' };
const brief = (classification = 'emission_nebula', dataDescription = RGB, more = {}) => ({ target: { classification }, dataDescription, processingProfile: {}, ...more });
const NAMES = ['calm_noise', 'raise_detail', 'settle_tone', 'settle_colour', 'settle_field_colour', 'even_cluster_sky', 'raise_core', 'check_finish', 'curve_stars'], WATCHED = ['even_sky', ...NAMES, 'settle_red_teal', 'color_stars'];
/** Raw facts of the Seestar M31: its core stands five times higher than its bright disc. */
const FAR = brief('galaxy_spiral', RGB, { _tournament: { scenes: { rgb: { sky: 0.01, parts: [0.0103, 0.0108, 0.0119, 0.02] } } } });
const has = (b, agent = 'giga_orchestrator') => { const own = new Set(buildToolSet(agent, [], { brief: b }).definitions.map(d => d.name)), not = withheldTools(agent, b); return WATCHED.filter(n => own.has(n) && !not.has(n)); };

test('an agent has them for what they are made for: hydrogen or two gases, never both', () => {
  assert.deepEqual(Object.keys(MEASURED_TOOLS), NAMES); const all = ['even_sky', ...NAMES].filter(n => !['raise_core', 'settle_field_colour', 'even_cluster_sky'].includes(n)), two = all.filter(n => n !== 'settle_colour');
  assert.deepEqual(has(brief()), all); assert.deepEqual(has(brief('supernova_remnant')), [...two, 'settle_red_teal', 'color_stars']); assert.deepEqual(has(brief('emission_nebula', HOO)), all.filter(n => n !== 'curve_stars')); assert.deepEqual(has(brief('supernova_remnant', HOO)), [...two.filter(n => n !== 'curve_stars'), 'settle_red_teal']);
  assert.deepEqual(has(brief('reflection_nebula')), all); for (const c of ['galaxy_spiral', 'galaxy_edge_on']) assert.deepEqual(has(brief(c)), ['settle_colour', 'curve_stars'], c); assert.deepEqual(has(FAR), ['settle_colour', 'raise_core', 'curve_stars'], 'a core far above the disc'); assert.ok(!withheldTools('giga_orchestrator', brief('galaxy_spiral')).has('masked_galaxy_finish'), 'the galaxy step stays');
  for (const b of [brief('galaxy_spiral', HOO), brief('star_cluster_open', HOO), brief('dark_nebula'), brief('emission_nebula', SHO)]) assert.deepEqual(has(b), [], b.target.classification);
  const ha = { ...RGB, channels: { Ha: true } }, not = more => withheldTools('giga_orchestrator', brief('emission_nebula', ha, more)).has('ha_inject_red'); assert.deepEqual([not({}), not({ _haMixed: { used: true } }), not({ _haMixed: { used: false } })], [false, true, false], 'closed once the Ha master is in');
  for (const n of [...NAMES, 'settle_red_teal']) assert.ok(['generate_candidates', 'compose'].every(s => { const m = new StateMachine(300); m.state = s; return m.checkToolAccess(n).allowed; }), n);
});

const levels = { sky: 0.07, dark: 0.9, faint: 0.1, middle: 0.2, bright: 0.5, brightest: 0.7 }, img = { W: 1, H: 1, ch: [] };
/** Handlers with noted calls instead of pixel work. */
function bench(answers = {}) {
  const calls = [], step = (name, answer) => (_i, ...args) => { calls.push([name, ...args]); return answers[name] ?? answer; };
  return { calls, h: measuredHandlers({ onPixels: async (_c, id, work) => { calls.push(id); return work(img); }, pixelsOf: async (_c, id) => { calls.push(`read ${id}`); return img; },
    calmNoise: step('calm', { before: 0.0063, after: 0.001, share: 0.8 }), raiseDetail: step('detail', { gain: 0.4, held: false }), settleTone: step('tone', { before: levels, after: { ...levels, bright: 0.64 }, rounds: 2 }),
    settleGases: step('colour', { before: { strength: 0.3, hue: 1 }, after: { strength: 0.55, hue: 5 }, k: 1.6, warm: 0.7 }), checkFinish: step('check', { done: ['tone'], off: [{ what: 'bright', is: 0.5, wanted: 0.645 }], after: { ...levels, grain: 0.0009 } }), raiseCore: step('core', { before: 0.83, after: 0.915 }), starCurve: step('stars', { stars: 812, faint: 2e-5, bright: 0.004, held: 0.4, cover: 0.02 }) }) };
}

test('they take the goals of the kind of target and the look, and say what was measured, wanted and reached', async () => {
  const { calls, h } = bench(), b = brief('emission_nebula', RGB, { _tournament: { scenes: { rgb: { ...scene(0.004), colour: { all: { strength: 0.42 }, red: { strength: 0.42, share: 0.9 }, teal: null } } } } }), run = async (n, more = {}) => (await h[n]({}, null, b, { view_id: 'V', ...more })).text;
  assert.match(await run('calm_noise'), /0\.0063, wanted 0\.002 at most.*80 %.*0\.0010/s); assert.deepEqual(calls.splice(0), ['V', ['calm', { grain: 0.002 }]]);
  assert.match(await run('raise_detail', { gain: 3 }), /40 % more contrast, wanted 120 %/); assert.deepEqual(calls.splice(0), ['V', ['detail', { gain: 1.2, grain: 0.002, room: true }]]);
  await run('raise_detail'); assert.deepEqual(calls.splice(0), ['V', ['detail', { gain: detailWanted(b), grain: 0.002, room: true }]]);
  assert.match(await run('settle_tone', { look: 'ghs-bold' }), /0\.07 \/ 0\.10 \/ 0\.20 \/ 0\.50 \/ 0\.70, wanted 0\.07 .*After 2 curves: .*0\.64/s); assert.deepEqual(calls.splice(0), ['V', ['tone', wantedLevels(b, 'ghs-bold')]]);
  assert.match(await run('settle_colour'), /strength of V: 0\.30 to 0\.55, wanted 0\.59 \(raw data 0\.42\); hue of the hydrogen 1\.0 to 5\.0 degrees, wanted 5/); assert.deepEqual(calls.splice(0), ['V', ['colour', goalsFor(b)]]);
  assert.match(await run('check_finish'), /tone brought back once more: off are bright 0\.500 \(wanted 0\.645\)/); assert.deepEqual(b._offGoals.map(o => o.what), ['bright']); assert.deepEqual(calls.splice(0), ['V', ['check', goalsFor(b), wantedLevels(b, 'ghs-middle')]]);
  assert.match(await run('curve_stars', { view_id: 'S', picture_id: 'V' }), /812 stars.*2\.0 % of the open sky; the faint ones were held back/s); assert.deepEqual(calls.splice(0), ['read V', 'S', ['stars', img]]);
  assert.match(await run('curve_stars', { view_id: 'S', picture_id: 'V' }), /^REFUSED: curve_stars: S is stretched already/); assert.equal(calls.length, 0);
});

test('what cannot be done is said: no goals, two gases, no object, a view that is gone', async () => {
  const { h, calls } = bench({ colour: { before: null } }); for (const n of NAMES) assert.match((await h[n]({}, null, brief('dark_nebula'), { view_id: 'V' })).text, /^REFUSED: /, n); assert.equal(calls.length, 0);
  assert.match((await h.settle_colour({}, null, brief('supernova_remnant'), { view_id: 'V' })).text, /^REFUSED: .*settle_red_teal/); assert.match((await h.settle_colour({}, null, brief(), { view_id: 'V' })).text, /^No object above the sky/);
  const broken = measuredHandlers({ onPixels: async () => { throw new Error('no view V'); }, pixelsOf: async () => img }); for (const n of NAMES.filter(n => !['settle_field_colour', 'even_cluster_sky'].includes(n))) assert.match((await broken[n]({}, null, n === 'raise_core' ? FAR : brief(), { view_id: 'V' })).text, /^ERROR: .*no view V/, n);
});

test('in HOO settle_colour mixes the two gases into the green and says how', async () => {
  const { calls, h } = bench({ colour: { before: null, after: { red: { strength: 0.6, hue: 17 }, teal: null } } }), b = brief('emission_nebula', HOO); assert.match((await h.settle_colour({}, null, b, { view_id: 'V' })).text, /^Green of V: OIII with up to 30 % Ha.* red 0\.60 at 17 degrees, no teal/); assert.deepEqual(calls, ['V', ['colour', goalsFor(b)]]);
});

test('not on a picture with its stars in it; grain and detail not a second time on picture B, the steps with a goal any time', async () => {
  const b = brief(); markStarsBlended(b, 'V', true); for (const n of NAMES.slice(0, 6)) assert.match((await T[n].handler({}, null, b, { view_id: 'V' }, 'giga_orchestrator')).text, /^REFUSED: "V" has the stars in it/, n);
  const c = brief('emission_nebula', RGB, { _tournament: { pictureB: { steps: ['even_sky', ...NAMES].map(tool => ({ tool, args: {} })) } } }); markPictureB(c, 'R', true);
  assert.deepEqual(['even_sky', ...NAMES].filter(n => fixedStepRefusal(n, { view_id: 'R' }, c)), ['even_sky', 'calm_noise', 'raise_detail', 'even_cluster_sky']);
});

const scene = (bright) => ({ sky: 0.001, sigma: 1e-5, uneven: 2e-5, area: 0.4, parts: [0.0012, 0.0016, bright, bright * 1.6], at: [0.001, 0.0012, 0.0016, bright, bright * 1.6] });
test('levels follow from the raw data where the preparation measured them; of two channels the fuller one counts; without, only what is too bright moves', () => {
  const one = wantedLevels(brief('emission_nebula', RGB, { _tournament: { scenes: { rgb: scene(0.004) } } })); assert.deepEqual([one.sky, one.brightest, one.area], [0.07, FINISHED['ghs-middle'].brightest, 0.4]); assert.ok(one.brightest > one.bright); assert.ok(one.faint < one.middle && one.middle < one.bright);
  const hoo = s => wantedLevels(brief('emission_nebula', HOO, { _tournament: { scenes: s } })), a = hoo({ H: scene(0.004) }), o = hoo({ O: scene(0.0019) }), both = hoo({ H: scene(0.004), O: scene(0.0019) }); for (const k of ['faint', 'middle']) assert.equal(both[k], Math.max(a[k], o[k]), k);
  assert.deepEqual(wantedLevels(brief()), { sky: 0.07, brightest: 0.86, noLift: true }); assert.equal(wantedLevels(brief('star_cluster_open')), null);
});

const W = 320, H = 256, N = W * H, GOALS = goalsFor(brief());
/** Hydrogen on an even sky; `f` scales its brightness, `strength` is its colour. */
function nebula(f = 1, strength = 0.55) {
  const ch = [0, 1, 2].map(() => new Float32Array(N)); let s = 9; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = Math.hypot((x - 170) / 110, (y - 128) / 90), v = d < 1 ? f * 0.86 * (1 - d) ** 0.75 : 0, k = y * W + x, n = 0.0012 * rnd(), r = 0.07 + v; ch[0][k] = r + n; ch[1][k] = 0.07 + v * (1 - strength) + 0.04 * v * strength + n; ch[2][k] = 0.07 + v * (1 - strength) - 0.04 * v * strength + n; } return { W, H, ch };
}
test('the last check leaves a good picture alone, and brings back tone and colour that later steps moved', () => {
  const first = measureFinish(nebula()), wanted = { sky: 0.07, faint: first.faint, middle: first.middle, bright: first.bright, brightest: first.brightest }, goals = { ...GOALS, colour: first.hydrogen.strength, hue: first.hydrogen.hue };
  const good = checkFinish(nebula(), goals, wanted); assert.deepEqual([good.done, good.off], [[], []]);
  const dim = checkFinish(nebula(0.75), goals, wanted); assert.ok(dim.done.includes('tone')); assert.deepEqual(dim.off.map(o => o.what).filter(w => w !== 'dark'), []); assert.ok(Math.abs(dim.after.bright / first.bright - 1) < 0.1);
  const pale = checkFinish(nebula(1, 0.3), goals, wanted); assert.ok(pale.done.includes('colour')); assert.ok(Math.abs(pale.after.hydrogen.strength - goals.colour) < 0.03, String(pale.after.hydrogen.strength));
});

test('a colour set right does not leave the brightness off: tone comes after it and keeps the colour', () => {
  const first = measureFinish(nebula()), wanted = { sky: 0.07, faint: first.faint, middle: first.middle, bright: first.bright, brightest: first.brightest }, r = checkFinish(nebula(1, 0.3), { ...GOALS, colour: first.hydrogen.strength, hue: first.hydrogen.hue }, wanted);
  assert.deepEqual(r.off, []); assert.ok(Math.abs(r.after.bright / first.bright - 1) < 0.05, String(r.after.bright)); assert.ok(Math.abs(r.after.hydrogen.strength - first.hydrogen.strength) < 0.03);
});

test('rims that sharpening lifted too far are eased back by the last check, the rest stays', () => {
  const img = nebula(), first = measureFinish(img), wanted = { sky: 0.07, faint: first.faint, middle: first.middle, bright: first.bright, brightest: first.brightest }, goals = { ...GOALS, colour: first.hydrogen.strength, hue: first.hydrogen.hue };
  for (let x = 150; x < 200; x++) for (let y = 100; y < 102; y++) img.ch.forEach((c, i) => { c[y * W + x] = [0.99, 0.5, 0.5][i]; }); const r = checkFinish(img, goals, wanted), k = 100 * W + 170;
  assert.ok(r.ch[0][k] <= 0.931 && r.ch[0][k] > 0.85, String(r.ch[0][k])); assert.deepEqual(r.done, ['bright rims']); assert.equal(img.ch[0][k], Math.fround(0.99), 'the picture it was given stays'); assert.ok(Math.abs(r.ch[0][60 * W + 60] - img.ch[0][60 * W + 60]) < 1e-6);
});

test('a repair of the last check that does not bring the picture nearer is not kept', () => {
  const img = nebula(), m = measureFinish(img), wanted = { sky: m.sky, faint: m.faint, middle: m.middle, bright: m.bright, brightest: m.brightest }, r = checkFinish(img, { ...GOALS, colour: m.hydrogen.strength + 0.2, hue: m.hydrogen.hue }, wanted, { settleGases: i => ({ ch: i.ch.map(a => a.map(v => v * 0.5)) }) });
  assert.deepEqual(r.done, []); assert.equal(r.ch, img.ch); assert.ok(r.off.some(o => o.what === 'colour'));
});

test('what stays off is named, and without levels from the raw data a dark picture is not lifted', () => {
  const r = checkFinish(nebula(0.5), GOALS, { sky: 0.07, brightest: 0.855, noLift: true }); assert.ok(!r.off.some(o => ['bright', 'brightest'].includes(o.what)), 'no wish for more light'); assert.ok(measureFinish({ W, H, ch: r.ch }).brightest < 0.6);
  assert.ok(offGoal(measureFinish(nebula(0.5)), { ...GOALS, bright: 0.6 }).some(o => o.what === 'bright'));
});

test('two pictures are the same when their bright parts and the middle of the object lie within a tenth', () => {
  assert.equal(sameLevels(levels, { ...levels, bright: 0.54, middle: 0.19 }), true); assert.equal(sameLevels(levels, { ...levels, bright: 0.56 }), false); assert.equal(sameLevels(levels, { ...levels, middle: 0.17 }), false); assert.equal(sameLevels(levels, null), false);
});

test('a star layer that curve_stars has stretched stays known as such when it is copied, and a linear copy put back in its place may be stretched', async () => {
  const b = { ...brief(), _starsCurved: { S: true } }, ctx = { log: () => {}, listImages: async () => [], pjsr: async () => ({ status: 'ok', outputs: { consoleOutput: '{"median":0.1,"mean":0.1,"max":0.9,"min":0,"stdDev":0.01}' } }) }, does = (tool, input) => T[tool].handler(ctx, null, b, input).catch(() => {});
  await does('clone_image', { source_id: 'S', clone_id: 'S2' }); assert.equal(b._starsCurved.S2, true);
  assert.match((await T.curve_stars.handler(ctx, null, b, { view_id: 'S2', picture_id: 'V' }, 'giga_orchestrator')).text, /^REFUSED: curve_stars: S2 is stretched already/);
  await does('restore_from_clone', { target_id: 'S', clone_id: 'LINEAR' }); assert.ok(!b._starsCurved.S, 'the linear layer is back');
  await does('close_image', { view_id: 'S2' }); assert.ok(!b._starsCurved.S2);
});

test('the core of a galaxy rises only where it stands far above the disc in the raw data; nebulae have none', async () => {
  const { calls, h } = bench(), run = async b => (await h.raise_core({}, null, b, { view_id: 'V' })).text; assert.match(await run(FAR), /^Core of V: lightness of its centre 0\.83 to 0\.92, wanted 0\.92\./); assert.deepEqual(calls.splice(0), ['V', ['core']]);
  for (const b of [brief('galaxy_spiral'), brief('galaxy_spiral', RGB, { _tournament: { scenes: { rgb: scene(0.004) } } })]) assert.match(await run(b), /^REFUSED: raise_core: .*not far above/); assert.match(await run(brief()), /^REFUSED: raise_core/); assert.deepEqual(calls, []);
  const up = bench({ core: { before: 0.93, after: 0.93 } }).h; assert.match((await up.raise_core({}, null, FAR, { view_id: 'V' })).text, /0\.93.*bright enough: left as it is/);
});

test('a galaxy: only its colours and its stars have a goal; the other steps refuse and leave the picture alone', async () => {
  const { calls, h } = bench({ colour: { before: { strength: 0.23, cast: 0.061 }, after: { strength: 0.32, cast: 0.014 }, k: 1.5 } }), b = brief('galaxy_spiral', RGB, { _tournament: { scenes: { rgb: scene(0.004) } } }), run = async (n, more = {}) => (await h[n]({}, null, b, { view_id: 'V', ...more })).text;
  assert.match(await run('settle_colour'), /^Colours of V: strength 0\.23 to 0\.32, wanted 0\.32; broad green .* 0\.061 to 0\.014\./); assert.deepEqual(calls.splice(0), ['V', ['colour', goalsFor(b)]]);
  for (const n of ['calm_noise', 'raise_detail', 'settle_tone', 'check_finish']) assert.match(await run(n), /^REFUSED: .*of a galaxy only its colours \(settle_colour\), a far core \(raise_core\) and its stars \(curve_stars\)/, n); assert.deepEqual(calls, []);
  assert.match(await run('curve_stars', { picture_id: 'P' }), /812 stars in V stretched/);
  const none = bench({ colour: { before: null, after: null, k: 1 } }).h; assert.match((await none.settle_colour({}, null, b, { view_id: 'V' })).text, /No galaxy above the sky in V/);
});

test('the faint light of a reflection nebula is dust, that of every other nebula may be threads', async () => {
  const { calls, h } = bench(), neb = brief('reflection_nebula', RGB, { _tournament: { scenes: { rgb: scene(0.004) } } }); await h.calm_noise({}, null, neb, { view_id: 'V' }); assert.deepEqual(calls[1], ['calm', { grain: 0.002, dust: true }]);
});

test('the larger detail of a reflection nebula grows alike in all channels', async () => {
  const { calls, h } = bench(), neb = brief('reflection_nebula', RGB, { _tournament: { scenes: { rgb: scene(0.004) } } }); await h.raise_detail({}, null, neb, { view_id: 'V' }); assert.deepEqual(calls[1], ['detail', { gain: detailWanted(neb), grain: 0.002, alike: true }]);
});

test('the bright stars of a reflection nebula may shine larger, stars beside galaxies are more colourful, and those of the Milky Way leave room for its clouds; those of other nebulae as before', async () => {
  for (const [cls, more] of [['reflection_nebula', { grand: true }], ['galaxy_spiral', { colour: 1.5 }], ['emission_nebula', undefined], ['milky_way', { colour: 1.5, part: 0.03, few: 0.0003, everywhere: 0.04 }]]) { const got = [], h = measuredHandlers({ onPixels: async (_c, _id, work) => work(img), pixelsOf: async () => img, starCurve: (_i, _p, o) => { got.push(o); return { ch: null, faint: 1e-4, bright: 0.1, held: 0, cover: 0.01, stars: 9 }; } }); await h.curve_stars({}, null, brief(cls, RGB, cls === 'milky_way' ? { _milkyWay: { file: '/maps' } } : {}), { view_id: 'S', picture_id: 'V' }).then(r => assert.match(JSON.stringify(r), cls === 'milky_way' ? /cover 1.0 % of the picture/ : /cover 1.0 % of the open sky/)); assert.deepEqual(got, [more], cls); }
});
