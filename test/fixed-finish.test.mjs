// The fixed finishing steps (agents/llm/fixed-finish.mjs): which list a target gets, and what happens when a step
// refuses. What the pictures look like is checked by the same-image check and by eye.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { FIXED_FINISHES, bolderSteps, doneSteps, finishAfter, finishFor, finishName, orderStretches, runFixedFinish, unusedChannels } from '../agents/llm/fixed-finish.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';

const brief = (classification, dataDescription = { workflow: 'RGB' }) => ({ target: { classification }, dataDescription, processingProfile: {} }), HOO = { workflow: 'HOO', narrowband: true, starless: true };

test('each kind of target has its list and the stretch that comes first', () => {
  assert.deepEqual([finishFor(brief('galaxy_spiral')), finishFor(brief('galaxy_edge_on')), finishFor(brief('reflection_nebula')), finishFor(brief('emission_nebula')), finishFor(brief('emission_nebula', HOO)), finishFor(brief('supernova_remnant')), finishFor(brief('supernova_remnant', HOO))].map(f => [f.kind, f.first]),
    [['galaxy', 'ghs-middle'], ['galaxy', 'ghs-middle'], ['reflection nebula', 'ghs-middle'], ['emission', 'ghs-middle'], ['hoo', 'ghs-bold'], ['remnant', 'ghs-middle'], ['hoo remnant', 'ghs-middle']]);
  for (const b of [brief('emission_nebula', { workflow: 'SHO', narrowband: true }), brief('reflection_nebula', HOO), brief('star_cluster'), brief('supernova_remnant', { workflow: 'SHO', narrowband: true }), brief('galaxy_spiral', HOO)]) assert.equal(finishFor(b), null);
});

const kinds = f => f.steps.map(s => s.tool);
const OBJECT = colour => ['even_sky', 'calm_noise', 'raise_detail', colour, 'settle_tone', 'sharpen_fine', 'check_finish'], STARS = ['curve_stars', 'check_star_layer_integrity', 'star_protected_blend'];
test('every step finds its strength in the picture; the list holds no amounts, only which look is wanted', () => {
  const lists = { galaxy: [...OBJECT('settle_colour'), ...STARS], reflection: [...OBJECT('settle_colour'), ...STARS], emission: [...OBJECT('settle_colour'), ...STARS], remnant: [...OBJECT('settle_red_teal'), ...STARS], hoo: OBJECT('settle_colour'), hooRemnant: OBJECT('settle_red_teal') };   // the RGB stars of HOO are added after it
  for (const [kind, steps] of Object.entries(lists)) for (const stretch of ['ghs-calm', 'ghs-middle', 'ghs-bold', 'seti', 'mas']) {
    const f = finishAfter(FIXED_FINISHES[kind], stretch); assert.deepEqual(kinds(f), steps, `${kind} ${stretch}`); const own = f.steps.slice(0, 7); assert.ok(own.every(s => Object.values(s.args).every(v => typeof v === 'string')), 'no number in it');
    assert.deepEqual(own.filter(s => s.args.look).map(s => [s.tool, s.args.look]), ['raise_detail', 'settle_tone', 'check_finish'].map(t => [t, stretch.startsWith('ghs-') ? stretch : 'ghs-middle']));
  }
  assert.equal(finishAfter(null, 'ghs-middle'), null); assert.deepEqual(doneSteps(finishAfter(FIXED_FINISHES.emission, 'ghs-bold')).map(s => s.tool), OBJECT('settle_colour'));
});

test('fine sharpening comes once, last on the object; only the check comes after it; the bolder copy has it already', () => {
  for (const f of Object.values(FIXED_FINISHES)) for (const stretch of ['ghs-middle', 'seti']) {
    const steps = finishAfter(f, stretch).steps, i = steps.findIndex(s => s.tool === 'sharpen_fine'), stars = steps.findIndex(s => Object.values(s.args || {}).includes('STARS'));
    assert.equal(steps.filter(s => s.tool === 'sharpen_fine').length, 1, f.kind); assert.equal(i, (stars < 0 ? steps.length : stars) - 2, f.kind); assert.deepEqual(steps[i].args, { view_id: 'IMG' }, 'no fixed strength');
    assert.ok(!bolderSteps(finishAfter(f, stretch)).steps.some(s => s.tool === 'sharpen_fine'));
  }
});

test('every step is a tool that exists, with arguments the tool knows', () => {
  for (const [kind, { steps }] of Object.entries(FIXED_FINISHES)) for (const s of steps) {
    const def = TOOL_CATALOG[s.tool]?.definition.input_schema; assert.ok(def, `${kind}: ${s.tool}`);
    for (const a of Object.keys(s.args)) assert.ok(def.properties[a], `${kind}: ${s.tool} has no ${a}`); for (const r of def.required || []) assert.ok(r in s.args, `${kind}: ${s.tool} needs ${r}`);
  }
});

test('the stretch that suits the target comes first; without it, the next in a fixed order', () => {
  assert.deepEqual(orderStretches(['seti', 'mas', 'ghs-bold', 'ghs-middle', 'ghs-calm'], 'ghs-middle'), ['ghs-middle', 'ghs-bold', 'ghs-calm', 'seti', 'mas']);
  assert.deepEqual(orderStretches(['mas', 'seti'], 'ghs-bold'), ['seti', 'mas']); assert.deepEqual(orderStretches(['ghs3', 'seti'], 'ghs-middle'), ['seti', 'ghs3']); assert.deepEqual(orderStretches([], 'seti'), []);
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fixed-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const starsFile = path.join(dir, 'stars.xisf'); fs.writeFileSync(starsFile, 'x');
/** Tools that only note their calls; `answers` gives a tool's text, or an Error it throws. */
function bench(answers = {}) {
  const calls = [], opened = [], closed = [], one = name => ({ handler: async (_c, _s, b, args) => { calls.push([name, args]); b._touched = true; const a = answers[name]; if (a instanceof Error) throw a; return { type: 'text', text: a || 'done' }; } });
  return { calls, opened, closed, tools: new Proxy({}, { get: (_t, n) => one(n) }), ops: { open: async (_c, f, id) => { opened.push([f, id]); }, close: async (_c, id) => { closed.push(id); }, sky: async () => 0.07 } };
}
const go = (b, kind, more = {}) => runFixedFinish({}, { finish: FIXED_FINISHES[kind], brief: brief('galaxy_spiral'), store: null, view: 'V', starsFile, tools: b.tools, ops: b.ops, ...more });

test('the steps run in order on the given view, the stars from their file, and the brief stays as it was', async () => {
  const b = bench(), own = brief('galaxy_spiral'), out = await go(b, 'galaxy', { brief: own });
  assert.deepEqual(b.calls.map(c => c[0]), [...OBJECT('settle_colour'), ...STARS]);
  assert.equal(b.calls[0][1].view_id, 'V'); const [[file, id]] = b.opened; assert.equal(file, starsFile);
  assert.deepEqual(b.calls[7][1], { view_id: id, picture_id: 'V' }); assert.equal(b.calls[9][1].target_id, 'V'); assert.equal(b.calls[9][1].stars_id, id); assert.deepEqual(b.closed, [id]);
  assert.deepEqual(out, { sky: 0.07, failed: [], starsBlended: true, off: [] }); assert.equal(own._touched, undefined); assert.ok(!JSON.stringify(FIXED_FINISHES).includes('"V"'));
});

test('a nebula: the steps in order, the stars for this picture, and what the last check still finds off is handed on', async () => {
  const b = bench(), tools = new Proxy(b.tools, { get: (t, n) => ({ handler: async (c, s, own, a) => { if (n === 'check_finish') own._offGoals = [{ what: 'bright', is: 0.5, wanted: 0.645 }]; return t[n].handler(c, s, own, a); } }) }), own = brief('emission_nebula'), out = await go(b, 'emission', { finish: finishAfter(FIXED_FINISHES.emission, 'ghs-bold'), brief: own, tools });
  assert.deepEqual(b.calls.map(c => c[0]), [...OBJECT('settle_colour'), ...STARS]); assert.deepEqual([out.failed, out.starsBlended, out.off.map(o => o.what)], [[], true, ['bright']]); assert.equal(own._offGoals, undefined);
  const at = n => b.calls.find(c => c[0] === n)[1]; assert.deepEqual(at('settle_tone'), { view_id: 'V', look: 'ghs-bold' }); assert.deepEqual(at('curve_stars'), { view_id: 'V_stars', picture_id: 'V' }); assert.deepEqual(at('star_protected_blend'), { target_id: 'V', stars_id: 'V_stars', strength: 1, core_threshold_low: 0.55, core_threshold_high: 0.75, reduction: 1 });
  const h = bench(), r = await go(h, 'hooRemnant', { finish: finishAfter(FIXED_FINISHES.hooRemnant, 'ghs-middle'), starsFile: null }); assert.deepEqual(h.calls.map(c => c[0]), OBJECT('settle_red_teal')); assert.deepEqual([r.failed, r.starsBlended], [[], false]);
});

test('the name of a picture says what the run had and did not use', () => {
  const colour = more => ({ ...brief('emission_nebula'), ...more }), result = { failed: [], starsBlended: true }; assert.deepEqual(unusedChannels(colour(), { L: 'L', Ha: 'H' }), ['L', 'Ha']); assert.deepEqual(unusedChannels(colour({ _haMixed: { used: true } }), { Ha: 'H' }), [], 'Ha went into the red before the stretch'); assert.deepEqual(unusedChannels(colour({ _haMixed: { used: false } }), { Ha: 'H' }), ['Ha']); assert.deepEqual(unusedChannels(brief('emission_nebula', HOO), { Ha: 'H' }), []);
  assert.equal(finishName('ghs-middle', { unused: ['Ha'], result }), 'fixed finish (ghs-middle), Ha not used');
});

test('a step that refuses or breaks is named, and the next one still runs', async () => {
  const b = bench({ calm_noise: 'REFUSED: no', even_sky: new Error('no view') }), out = await go(b, 'galaxy');
  assert.deepEqual(out.failed, ['even_sky', 'calm_noise']); assert.equal(out.starsBlended, true); assert.equal(b.calls.at(-1)[0], 'star_protected_blend');
});

test('the picture without its stars is handed out once: before the first star step, or at the end where there is none', async () => {
  for (const [kind, more] of [['galaxy', {}], ['hoo', {}], ['emission', { starsFile: null }]]) {
    const b = bench(); await go(b, kind, { ...more, onStarless: async () => { b.calls.push(['HANDED OUT']); } });
    const at = b.calls.findIndex(c => c[0] === 'HANDED OUT'); assert.equal(b.calls.filter(c => c[0] === 'HANDED OUT').length, 1, kind); assert.equal(b.calls[at - 1][0], 'check_finish', kind);
    assert.ok(!b.calls.slice(0, at).some(c => /star/.test(c[0])), kind); if (kind === 'galaxy') assert.equal(b.calls[at + 1][0], 'curve_stars');
  }
});

test('the bolder copy: goals of the bold look, then its stars; it is handed out between the two', async () => {
  const b = bench(), out = await go(b, 'galaxy', { finish: bolderSteps(FIXED_FINISHES.galaxy), onStarless: async () => { b.calls.push(['HANDED OUT']); } });
  assert.deepEqual(b.calls.map(c => c[0]), ['settle_colour', 'settle_tone', 'check_finish', 'HANDED OUT', ...STARS]); assert.equal(b.calls[1][1].look, 'ghs-bold'); assert.deepEqual([out.starsBlended, out.failed], [true, []]);
  assert.deepEqual(b.calls.at(-1)[1], { target_id: 'V', stars_id: b.opened[0][1], strength: 1, core_threshold_low: 0.55, core_threshold_high: 0.75, reduction: 1 });
});

test('without a star layer no star step runs; a refused star layer is closed and the picture has no stars', async () => {
  for (const f of [null, path.join(dir, 'gone.xisf')]) { const b = bench(), out = await go(b, 'emission', { starsFile: f }); assert.equal(out.starsBlended, false); assert.deepEqual(out.failed, []); assert.ok(!b.calls.some(c => /star/.test(c[0]))); assert.deepEqual(b.opened, []); }
  const b = bench({ curve_stars: 'ERROR: curve_stars: no stars in the star layer' }), out = await go(b, 'emission'); assert.equal(out.starsBlended, false); assert.deepEqual(out.failed, ['curve_stars']); assert.equal(b.closed.length, 1); assert.ok(!b.calls.some(c => c[0] === 'star_protected_blend'));
});

test('the narrowband list has no star step: the RGB stars come later', async () => {
  const b = bench(), out = await go(b, 'hoo', { starsFile: null }); assert.ok(!b.calls.some(c => /_stars$|blend/.test(c[0]))); assert.equal(out.starsBlended, false); assert.deepEqual(out.failed, []);
});

test('preparation leaves the untouched star layer in the run, before anything stretches it', async () => {
  const { saveView } = await import('../agents/llm/recipe-stage.mjs'), sent = [], ctx = { pjsr: async code => { sent.push(code); return { status: 'ok' }; } }, file = path.join(dir, 'prep', "o'neill", 'stars_linear.xisf');
  await saveView(ctx, 'M33_stars', file); assert.ok(fs.existsSync(path.dirname(file))); assert.match(sent[0], /windowById\('M33_stars'\)/); assert.ok(sent[0].includes("o\\'neill/stars_linear.xisf")); assert.match(sent[0], /mainView\.id = 'M33_stars'/);
  await assert.rejects(saveView({ pjsr: async () => ({ status: 'error', error: { message: 'disk full' } }) }, 'X', file), /save X: disk full/);
  const prep = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8'); assert.match(prep, /await saveView\(ctx, result\.views\.stars, starsFile\); result\.starsFile = starsFile;/);
});

test('the bolder copy of a nebula works towards the bold look: tone, colour and check again, no second sky, grain or detail step', () => {
  for (const [kind, colour] of [['emission', 'settle_colour'], ['remnant', 'settle_red_teal'], ['hoo', 'settle_colour'], ['hooRemnant', 'settle_red_teal']]) {
    const f = bolderSteps(finishAfter(FIXED_FINISHES[kind], 'ghs-middle')); assert.deepEqual(kinds(f), [colour, 'settle_tone', 'check_finish', ...(kind.startsWith('hoo') ? [] : STARS)]); assert.deepEqual(f.steps.filter(s => s.args.look).map(s => s.args.look), ['ghs-bold', 'ghs-bold']); assert.equal(f.kind, `${FIXED_FINISHES[kind].kind} stars`);
  }
});

test('a list knows nothing of star layers stretched before it: a second picture with the same view name gets its stars too', async () => {
  const b = bench(), seen = [], before = { V_stars: true }; const tools = new Proxy({}, { get: (_t, n) => (n !== 'curve_stars' ? b.tools[n] : { handler: async (_c, _s, own) => { seen.push({ ...own._starsCurved }); own._starsCurved.V_stars = true; return { type: 'text', text: 'ok' }; } }) });
  const r = await go(b, 'emission', { tools, brief: { ...brief('emission_nebula'), _starsCurved: before } }); assert.ok(r.starsBlended); assert.deepEqual(seen, [{}]); assert.deepEqual(before, { V_stars: true });
});

// Maia, 2026-12-27: the protection of bright cores took the light of a star away where the gas is brightest, and that is right beside the star that lights it.
test('the stars of a reflection nebula go on in full, also over the bright gas they light; elsewhere bright cores stay protected', () => {
  const blend = kind => FIXED_FINISHES[kind].steps.find(s => s.tool === 'star_protected_blend').args; assert.ok(blend('reflection').core_threshold_low > 1, 'a plain screen'); for (const k of ['galaxy', 'emission', 'remnant']) assert.equal(blend(k).core_threshold_low, 0.55, k);
});
