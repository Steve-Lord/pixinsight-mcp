// The finish of a Milky Way field: its goals, its list, and how its steps use the maps of the preparation (agents/llm/finish-goals.mjs, fixed-finish.mjs, tools/measured.mjs, agents/ops/tone.mjs holdBright).
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { GOALS, goalsFor, kindOf, stretchGoalsFor, wantedLevels } from '../agents/llm/finish-goals.mjs';
import { FIXED_FINISHES, bolderSteps, finishAfter, finishFor } from '../agents/llm/fixed-finish.mjs';
import { measuredHandlers } from '../agents/llm/tools/measured.mjs';
import { buildToolSet, TOOL_CATALOG } from '../agents/llm/tools.mjs';
import { withheldTools } from '../agents/llm/tool-scope.mjs';
import { describeSteps } from '../agents/llm/prompts/tournament-agent.mjs';
import { packMap } from '../agents/ops/field-clear.mjs';
import { holdBright } from '../agents/ops/tone.mjs';

const RGB = { workflow: 'RGB', channels: {} }, W = 96, H = 72;
/** The maps of a field of W x H: the left half clear, the right half not; clouds redder than grey. */
function mapsFile() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mw-')), 'milky-way.json'), half = (a, b) => Float32Array.from({ length: 12 }, (_, i) => (i % 4 < 2 ? a : b)), rgb = Float32Array.from({ length: 3 * 12 * 9 }, (_, i) => [1.3, 1, 0.8][i % 3] / (0.2126 * 1.3 + 0.7152 + 0.0722 * 0.8));
  fs.writeFileSync(file, JSON.stringify({ W, H, pedestal: 1e-3, wanted: [1, 1, 1], clear: packMap({ B: 24, w: 4, h: 3, grain: half(0.05, 0.5), clear: half(1, 0), height: 1e-3 }), colour: packMap({ B: 8, w: 12, h: 9, rgb }) })); return file;
}
const field = (more = {}) => ({ target: { classification: 'milky_way' }, dataDescription: RGB, processingProfile: {}, _milkyWay: { file: mapsFile() }, ...more });
const SCENE = { sky: 0.001, sigma: 1e-5, uneven: 2e-5, area: 0.9, parts: [0.0012, 0.0016, 0.0026, 0.0034], at: [0.001, 0.0012, 0.0016, 0.0026, 0.0034], colour: { all: { strength: 0.3 }, red: { strength: 0.3, share: 0.6, hue: 20 }, teal: null } };

test('a Milky Way field has goals of its own once the catalogue took its skyglow off; without that it is only stretched, as before', () => {
  assert.equal(kindOf(field()), 'milkyWay'); assert.equal(kindOf(field({ _milkyWay: undefined })), null); assert.equal(kindOf(field({ dataDescription: { workflow: 'HOO', narrowband: true } })), null);
  const g = goalsFor(field({ _tournament: { scenes: { rgb: SCENE } } })); assert.deepEqual([g.sky, g.field, g.top, g.strength, g.stars], [0.07, true, 0.74, 1.9, 1.5]); assert.ok(g.hue == null && g.colour == null && g.green == null, 'its colours come from the map');
  const w = wantedLevels(field({ _tournament: { scenes: { rgb: SCENE } } })); assert.equal(w.open, true); assert.ok(w.faint < w.middle && w.middle < w.bright && w.bright < w.brightest); assert.equal(typeof stretchGoalsFor(field({ _tournament: { scenes: { rgb: SCENE } } })), 'function'); assert.equal(GOALS.milkyWay.levels, 'reflection');
});

test('its list: noise, detail, tone, the colour of the clouds, fine detail, the last check, its stars; no step that looks for empty sky', () => {
  const f = finishAfter(finishFor(field()), 'ghs-middle'), names = s => s.steps.map(x => x.tool); assert.equal(f.kind, 'Milky Way field'); assert.equal(f.first, 'ghs-middle'); assert.equal(f.measured, true);
  assert.deepEqual(names(f), ['calm_noise', 'raise_detail', 'settle_tone', 'settle_field_colour', 'sharpen_fine', 'check_finish', 'curve_stars', 'check_star_layer_integrity', 'star_protected_blend']);
  assert.deepEqual(names(bolderSteps(f)).slice(0, 3), ['settle_tone', 'settle_field_colour', 'check_finish'], 'the bolder copy gets its colours again after the new tone'); assert.ok(FIXED_FINISHES.milkyWay);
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
  const d = bench(flat(0.3, 0.3, 0.3), { raiseDetail: (i, o) => { assert.equal(o.alike, true); return { ch: i.ch.map(a => a.map(() => 0.5)), gain: 0.4, held: false }; } }); await d.h.raise_detail({}, null, field(), { view_id: 'V' }); assert.ok(d.box.img.ch[0][left] > 0.49 && d.box.img.ch[0][right] < 0.31);
});

test('the colour of the clouds: from the map, brightness kept, said in words; the ground grey', async () => {
  const b = bench(flat(0.4, 0.42, 0.38)), before = 0.2126 * 0.4 + 0.7152 * 0.42 + 0.0722 * 0.38, t = (await b.h.settle_field_colour({}, null, field(), { view_id: 'V' })).text, [r, g, bl] = b.box.img.ch.map(a => a[left]); assert.ok(r / g > 1.15 && bl / g < 0.9, `${r} ${g} ${bl}`); assert.ok(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * bl - before) < 1e-4); assert.match(t, /red \/ green 0\.95 .*to 1\.\d\d/);
  const dark = bench(flat(0.066, 0.07, 0.068)); await dark.h.settle_field_colour({}, null, field(), { view_id: 'V' }); const d = dark.box.img.ch.map(a => a[left]); assert.ok(Math.max(...d) - Math.min(...d) < 1e-4);
});

test('without the maps, for another kind, or for a picture of another size nothing is done, and why is said', async () => {
  const { h, box } = bench(flat(0.4, 0.42, 0.38)), one = box.img, gone = field({ _milkyWay: { file: '/not/there.json' } }); for (const n of ['calm_noise', 'raise_detail', 'settle_field_colour']) assert.match((await h[n]({}, null, gone, { view_id: 'V' })).text, /^REFUSED: .*maps/, n);
  assert.match((await h.settle_field_colour({}, null, { target: { classification: 'emission_nebula' }, dataDescription: RGB }, { view_id: 'V' })).text, /^REFUSED/); assert.match((await h.settle_colour({}, null, field(), { view_id: 'V' })).text, /^REFUSED: .*settle_field_colour/); assert.equal(box.img, one);
  const small = bench({ W: 48, H: 72, ch: [0, 1, 2].map(() => new Float32Array(48 * 72).fill(0.3)) }); assert.match((await small.h.settle_field_colour({}, null, field(), { view_id: 'V' })).text, /^ERROR: .*96 x 72/);
});

test('the brightest cloud ends at the wanted level and keeps its texture', () => {
  const w = 480, h = 360, img = { W: w, H: h, ch: [0, 1, 2].map(c => Float32Array.from({ length: w * h }, (_, k) => { const x = k % w, y = Math.floor(k / w), cloud = 0.07 + 0.85 * Math.exp(-(((x - 240) / 110) ** 2 + ((y - 180) / 90) ** 2)); return cloud * (1 + 0.05 * Math.sin(x / 3.2) * Math.sin(y / 3.2)) * [1, 0.95, 0.85][c]; })) };
  const r = holdBright(img, 0.74), at = (i, x, y) => i[0][y * w + x], mean = i => { let s = 0; for (let y = 160; y < 200; y++) for (let x = 220; x < 260; x++) s += at(i, x, y); return s / 1600; }, rough = i => { const m = mean(i); let s = 0; for (let y = 160; y < 200; y++) for (let x = 220; x < 260; x++) s += (at(i, x, y) - m) ** 2; return Math.sqrt(s / 1600) / m; };
  assert.ok(mean(r.ch) < 0.76 && mean(r.ch) > 0.69, `${mean(r.ch)}`); assert.ok(rough(r.ch) > 0.85 * rough(img.ch), `${rough(r.ch)} ${rough(img.ch)}`); assert.ok(Math.abs(at(r.ch, 20, 20) - at(img.ch, 20, 20)) < 1e-6, 'the ground stays'); assert.ok(Math.abs(r.ch[2][180 * w + 240] / r.ch[0][180 * w + 240] - 0.85) < 1e-3, 'and the colour');
  const again = holdBright({ ...img, ch: r.ch }, 0.74); assert.ok(Math.abs(mean(again.ch) - mean(r.ch)) < 0.01, 'a second time changes hardly anything'); const low = flat(0.5, 0.5, 0.5); assert.equal(holdBright(low, 0.74).ch, low.ch, 'nothing above it: untouched');
});

test('the last check does not lift the brightest cloud above its level again', async () => {
  const seen = [], bright = flat(0.9, 0.9, 0.9), b = bench(bright, { checkFinish: (i, g, w) => { seen.push(w.brightest); return { ch: i.ch, before: null, after: null, done: [], off: [] }; } }), brief = field({ _tournament: { scenes: { rgb: { ...SCENE, parts: [0.0013, 0.002, 0.005, 0.009], at: [0.001, 0.0013, 0.002, 0.005, 0.009] } } } }); assert.ok(wantedLevels(brief, 'ghs-bold').brightest > 0.74, 'the stretch alone would go higher');
  await b.h.check_finish({}, null, brief, { view_id: 'V', look: 'ghs-bold' }); assert.deepEqual(seen, [0.74]); assert.ok(Math.abs(b.box.img.ch[1][left] - 0.74) < 0.02, `${b.box.img.ch[1][left]}`);
});

test('the stars of the field: a rich carpet, their colours as strong as wanted', async () => {
  const seen = [], { h } = bench(flat(0.3, 0.3, 0.3), { starCurve: (_i, _p, o) => { seen.push(o); return { ch: [0, 1, 2].map(() => new Float32Array(N)), stars: 9, faint: 1e-5, bright: 1e-3, held: 0, cover: 0.02 }; } }); await h.curve_stars({}, null, field(), { view_id: 'S', picture_id: 'V' }); assert.deepEqual(seen, [{ colour: 1.5, part: 0.03, few: 0.0003 }]);
});
