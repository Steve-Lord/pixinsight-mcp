// The finish of a Milky Way field: its goals, its list, and how its steps use the maps of the preparation (agents/llm/finish-goals.mjs, fixed-finish.mjs, tools/measured.mjs).
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { GOALS, detailWanted, goalsFor, kindOf, stretchGoalsFor, wantedLevels } from '../agents/llm/finish-goals.mjs';
import { FIELD_TONE } from '../agents/ops/field-tone.mjs';
import { FIXED_FINISHES, bolderSteps, finishAfter, finishFor } from '../agents/llm/fixed-finish.mjs';
import { measuredHandlers } from '../agents/llm/tools/measured.mjs';
import { buildToolSet, TOOL_CATALOG } from '../agents/llm/tools.mjs';
import { withheldTools } from '../agents/llm/tool-scope.mjs';
import { describeSteps } from '../agents/llm/prompts/tournament-agent.mjs';
import { packMap } from '../agents/ops/field-clear.mjs';

const RGB = { workflow: 'RGB', channels: {} }, W = 96, H = 72, RESPONSE = [[0.206, -0.145], [-0.110, -0.128], [-0.399, -0.132]];
/** The maps of a field of W x H: the left half clear, the right half not; clouds redder than grey. */
function mapsFile() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mw-')), 'milky-way.json'), half = (a, b) => Float32Array.from({ length: 12 }, (_, i) => (i % 4 < 2 ? a : b)), rgb = Float32Array.from({ length: 3 * 12 * 9 }, (_, i) => [1.3, 1, 0.8][i % 3] / (0.2126 * 1.3 + 0.7152 + 0.0722 * 0.8));
  fs.writeFileSync(file, JSON.stringify({ W, H, pedestal: 1e-3, wanted: [1, 1, 1], response: RESPONSE, clear: packMap({ B: 24, w: 4, h: 3, grain: half(0.05, 0.5), clear: half(1, 0), height: 1e-3 }), colour: packMap({ B: 8, w: 12, h: 9, rgb }) })); return file;
}
const field = (more = {}) => ({ target: { classification: 'milky_way' }, dataDescription: RGB, processingProfile: {}, _milkyWay: { file: mapsFile() }, ...more });
const SCENE = { sky: 0.001, sigma: 1e-5, uneven: 2e-5, area: 0.9, parts: [0.0012, 0.0016, 0.0026, 0.0034], at: [0.001, 0.0012, 0.0016, 0.0026, 0.0034], colour: { all: { strength: 0.3 }, red: { strength: 0.3, share: 0.6, hue: 20 }, teal: null } };

test('a Milky Way field has goals of its own once the catalogue took its skyglow off; without that it is only stretched, as before', () => {
  assert.equal(kindOf(field()), 'milkyWay'); assert.equal(kindOf(field({ _milkyWay: undefined })), null); assert.equal(kindOf(field({ dataDescription: { workflow: 'HOO', narrowband: true } })), null);
  const g = goalsFor(field({ _tournament: { scenes: { rgb: SCENE } } })); assert.deepEqual([g.sky, g.field, g.strength, g.apart, g.stars, g.haze], [0.07, true, 0.9, 2.6, 1.5, 0.45]); assert.ok(g.hue == null && g.colour == null && g.green == null, 'its colours come from the map');
  const w = wantedLevels(field({ _tournament: { scenes: { rgb: SCENE } } })); assert.deepEqual([w.open, w.noLift, w.bright, w.cloud, w.sky], [undefined, true, undefined, FIELD_TONE.bright['ghs-middle'], 0.07], 'its curve comes from the linear light; later steps only hold the ground, the top and the clouds');  assert.equal(detailWanted(field()), GOALS.milkyWay.detail); assert.equal(typeof stretchGoalsFor(field({ _tournament: { scenes: { rgb: SCENE } } })), 'function'); assert.equal(GOALS.milkyWay.levels, 'reflection');
});

test('its list: noise, detail, tone, the colour of the clouds, fine detail, the last check, its stars; no step that looks for empty sky', () => {
  const f = finishAfter(finishFor(field()), 'ghs-middle'), names = s => s.steps.map(x => x.tool); assert.equal(f.kind, 'Milky Way field'); assert.equal(f.first, 'ghs-middle'); assert.equal(f.measured, true);
  const rest = ['settle_field_colour', 'sharpen_fine', 'check_finish', 'curve_stars', 'check_star_layer_integrity', 'star_protected_blend'];
  assert.deepEqual(names(f), ['calm_noise', 'raise_detail', ...rest], 'its curve has set the brightness'); assert.deepEqual(names(finishAfter(finishFor(field()), 'mas')), ['calm_noise', 'raise_detail', 'settle_tone', ...rest], 'any other stretch has not');
  assert.deepEqual(names(bolderSteps(finishFor(field()))).slice(0, 3), ['settle_tone', 'settle_field_colour', 'check_finish'], 'the bolder copy gets its colours again after the new tone'); assert.ok(FIXED_FINISHES.milkyWay);
});

test('the agent has the colour of the clouds for this kind only, and not the steps for one kind of light', () => {
  const has = b => { const own = new Set(buildToolSet('giga_orchestrator', [], { brief: b }).definitions.map(d => d.name)), not = withheldTools('giga_orchestrator', b); return n => own.has(n) && !not.has(n); }, mw = has(field());
  assert.deepEqual(['calm_noise', 'raise_detail', 'settle_tone', 'settle_field_colour', 'check_finish', 'curve_stars', 'even_sky', 'settle_colour', 'settle_red_teal', 'raise_core'].map(mw), [true, true, true, true, true, true, false, false, false, false]);
  for (const c of ['emission_nebula', 'reflection_nebula', 'galaxy_spiral', 'mixed_field']) assert.equal(has({ target: { classification: c }, dataDescription: RGB, processingProfile: {} })('settle_field_colour'), false, c); assert.ok(TOOL_CATALOG.settle_field_colour);
  assert.ok(describeSteps(field(), {}).some(s => s.includes('settle_field_colour')));
});

const N = W * H, flat = (r, g, b) => ({ W, H, ch: [r, g, b].map(v => new Float32Array(N).fill(v)) });
/** Handlers on a picture kept here; the steps named in `parts` are replaced. */
function bench(img, parts = {}) { const box = { img }; return { box, h: measuredHandlers({ onPixels: async (_c, _id, work) => { const r = work(box.img); box.img = { ...box.img, ch: r.ch }; return r; }, pixelsOf: async () => box.img, ...parts }) }; }
const left = 30 * W + 10, right = 30 * W + 86;

test('noise and detail follow the clearness of the place', async () => {
  const noisy = flat(0.3, 0.3, 0.3); for (const a of noisy.ch) for (let k = 0; k < N; k++) a[k] += (k % 2 ? 0.02 : -0.02) * (Math.floor(k / W) % 2 ? 1 : -1);
  const c = bench(noisy, { calmNoise: (i, o) => { assert.equal(o.dust, true); return { ch: i.ch, before: 0.02, after: 0.02, share: 1 }; } }), t = (await c.h.calm_noise({}, null, field(), { view_id: 'V' })).text; assert.match(t, /unclear places smoothed further/i); assert.ok(Math.abs(c.box.img.ch[1][left] - noisy.ch[1][left]) < 1e-4); assert.ok(Math.abs(c.box.img.ch[1][right] - 0.3) < 0.003);
  const d = bench(flat(0.3, 0.3, 0.3), { raiseDetail: (i, o) => { assert.equal(o.alike, true); return { ch: i.ch.map(a => a.map(() => 0.5)), gain: 0.4, held: false }; }, lessHaze: i => i }); await d.h.raise_detail({}, null, field(), { view_id: 'V' }); assert.ok(d.box.img.ch[0][left] > 0.49 && d.box.img.ch[0][right] < 0.31);
});

test('the colour of the clouds: from the map, brightness kept, said in words; the ground grey', async () => {
  const b = bench(flat(0.4, 0.42, 0.38)), before = 0.2126 * 0.4 + 0.7152 * 0.42 + 0.0722 * 0.38, t = (await b.h.settle_field_colour({}, null, field(), { view_id: 'V' })).text, [r, g, bl] = b.box.img.ch.map(a => a[left]); assert.ok(r / g > 1.15 && bl / g < 0.9, `${r} ${g} ${bl}`); assert.ok(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * bl - before) < 1e-4); assert.match(t, /red \/ green 0\.95 .*to 1\.\d\d/);
  const dark = bench(flat(0.066, 0.07, 0.068)); await dark.h.settle_field_colour({}, null, field(), { view_id: 'V' }); const d = dark.box.img.ch.map(a => a[left]); assert.ok(Math.max(...d) - Math.min(...d) < 1e-4);
});

test('hydrogen in the field gets the wishes of the nebulae: their strength and their hue', async () => {
  const seen = [], b = bench(flat(0.4, 0.42, 0.38), { settleFieldColour: (i, c, o) => { seen.push(o); return { ch: i.ch, before: { rg: 1, bg: 1 }, after: { rg: 1, bg: 1 } }; } }), t = (await b.h.settle_field_colour({}, null, field(), { view_id: 'V' })).text, { gas } = seen[0];
  assert.deepEqual(gas.response, RESPONSE); assert.deepEqual([seen[0].wanted, seen[0].apart], [[1, 1, 1], 2.6]); assert.equal(gas.hue, GOALS.emission.hue); assert.ok(Math.abs(gas.as(0.34) - 0.52) < 0.02 && gas.as(1) <= 0.75); assert.match(t, /hydrogen/i);
});

test('without the maps, for another kind, or for a picture of another size nothing is done, and why is said', async () => {
  const { h, box } = bench(flat(0.4, 0.42, 0.38)), one = box.img, gone = field({ _milkyWay: { file: '/not/there.json' } }); for (const n of ['calm_noise', 'raise_detail', 'settle_field_colour']) assert.match((await h[n]({}, null, gone, { view_id: 'V' })).text, /^REFUSED: .*maps/, n);
  assert.match((await h.settle_field_colour({}, null, { target: { classification: 'emission_nebula' }, dataDescription: RGB }, { view_id: 'V' })).text, /^REFUSED/); assert.match((await h.settle_colour({}, null, field(), { view_id: 'V' })).text, /^REFUSED: .*settle_field_colour/); assert.equal(box.img, one);
  const small = bench({ W: 48, H: 72, ch: [0, 1, 2].map(() => new Float32Array(48 * 72).fill(0.3)) }); assert.match((await small.h.settle_field_colour({}, null, field(), { view_id: 'V' })).text, /^ERROR: .*96 x 72/);
});

test('tone and last check leave the brightest cloud where the curve of the stretch puts it: nothing is pressed place by place', async () => {
  const bright = flat(0.88, 0.9, 0.86), same = i => ({ ch: i.ch, before: null, after: null, done: [], off: [], rounds: 1 }), wants = [], b = bench(bright, { settleTone: (i, w) => { wants.push(w.brightest); return same(i); }, settleFieldTone: (i, w) => { wants.push(w.cloud); return { ch: i.ch, before: 0.5, after: 0.5 }; }, checkFinish: (i, g, w) => { wants.push(w.brightest); return same(i); } }), brief = field({ _tournament: { scenes: { rgb: { ...SCENE, parts: [0.0013, 0.002, 0.005, 0.009], at: [0.001, 0.0013, 0.002, 0.005, 0.009] } } } }), want = wantedLevels(brief, 'ghs-bold').brightest; assert.ok(want > 0.74);
  for (const t of ['settle_tone', 'check_finish']) await b.h[t]({}, null, brief, { view_id: 'V', look: 'ghs-bold' }); assert.deepEqual(wants, [want, FIELD_TONE.bright['ghs-bold'], want]); assert.deepEqual([...b.box.img.ch[1].slice(0, 5)], [...bright.ch[1].slice(0, 5)]);
});

test('the larger detail of a field: half of the wide haze goes once, and is said; a nebula keeps its glow', async () => {
  const same = { raiseDetail: i => ({ ch: i.ch, gain: 0.4, held: false }), lessHaze: (i, o) => { assert.deepEqual(o, { part: 0.45 }); return { ...i, ch: i.ch.map(a => a.map(v => v / 2)) }; } }, b = bench(flat(0.3, 0.3, 0.3), same), t = (await b.h.raise_detail({}, null, field(), { view_id: 'V' })).text;
  assert.ok(Math.abs(b.box.img.ch[1][left] - 0.15) < 1e-6); assert.match(t, /haze/); const n = bench(flat(0.3, 0.3, 0.3), same), nt = (await n.h.raise_detail({}, null, { target: { classification: 'emission_nebula' }, dataDescription: RGB }, { view_id: 'V' })).text; assert.ok(Math.abs(n.box.img.ch[1][left] - 0.3) < 1e-6); assert.doesNotMatch(nt, /haze/);
});

test('the level of the bright clouds is the one the curve of this field gives, where the preparation noted it', () => {
  const b = field({ _tournament: { scenes: { rgb: { ...SCENE, clouds: { 'ghs-calm': 0.55, 'ghs-middle': 0.57, 'ghs-bold': 0.6 } } } } }); assert.deepEqual(['ghs-calm', 'ghs-middle', 'ghs-bold'].map(l => wantedLevels(b, l).cloud), [0.55, 0.57, 0.6]);
});

test('dust lit by stars keeps its open top; a field has none, whatever its scene says', () => {
  const scenes = { rgb: { sky: 1e-3, sigma: 4e-5, uneven: 2e-5, area: 0.6, parts: [0.22, 0.31, 0.7, 1].map(h => 1e-3 + 4e-3 * h), colour: { red: null } } }, open = b => wantedLevels({ ...b, _tournament: { scenes } }, 'ghs-middle').open ?? false;
  assert.equal(open(field()), false); assert.equal(open({ target: { classification: 'reflection_nebula' }, dataDescription: RGB }), true);
});

test('a picture that came another way (mas, seti, an agent) gets its bright clouds to the level of its look; one that is there already is left alone', async () => {
  const w = [], step = (i, o) => { w.push(o.cloud); return { ch: i.ch, before: 0.3, after: 0.49 }; }, b = bench(flat(0.3, 0.3, 0.3), { settleTone: i => ({ ch: i.ch, rounds: 1 }), settleFieldTone: step }), t = (await b.h.settle_tone({}, null, field(), { view_id: 'V' })).text;
  assert.deepEqual(w, [FIELD_TONE.bright['ghs-middle']]); assert.match(t, new RegExp(`0\\.30, wanted ${FIELD_TONE.bright['ghs-middle'].toFixed(2)}; now 0\\.49`)); const same = bench(flat(0.3, 0.3, 0.3), { settleTone: i => ({ ch: i.ch, rounds: 1 }), settleFieldTone: i => ({ ch: i.ch, before: 0.5, after: 0.5 }) }); assert.match((await same.h.settle_tone({}, null, field(), { view_id: 'V' })).text, /left as they are/);
});
