// The fixed finishing steps (agents/llm/fixed-finish.mjs): which list a target gets, the sky step, and what happens when a step
// refuses. What the pictures look like is checked by the same-image check and by eye.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { FIXED_FINISHES, SKY, bolderSteps, doneSteps, finishAfter, finishFor, haCalls, orderStretches, runFixedFinish, skyStep } from '../agents/llm/fixed-finish.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';
import { mtf } from '../agents/ops/stats.mjs';
import { mixRedIntoGreen } from '../agents/ops/sho-palette.mjs';
import { REMNANT } from '../agents/ops/two-colours.mjs';

const brief = (classification, dataDescription = { workflow: 'RGB' }) => ({ target: { classification }, dataDescription, processingProfile: {} }), HOO = { workflow: 'HOO', narrowband: true, starless: true };

test('each kind of target has its list and the stretch that comes first', () => {
  assert.deepEqual([finishFor(brief('galaxy_spiral')), finishFor(brief('galaxy_edge_on')), finishFor(brief('emission_nebula')), finishFor(brief('emission_nebula', HOO)), finishFor(brief('supernova_remnant')), finishFor(brief('supernova_remnant', HOO))].map(f => [f.kind, f.first]),
    [['galaxy', 'ghs-middle'], ['galaxy', 'ghs-middle'], ['emission', 'ghs-middle'], ['hoo', 'seti'], ['remnant', 'ghs-middle'], ['hoo remnant', 'ghs-middle']]);
  for (const b of [brief('emission_nebula', { workflow: 'SHO', narrowband: true }), brief('reflection_nebula'), brief('star_cluster'), brief('supernova_remnant', { workflow: 'SHO', narrowband: true }), brief('galaxy_spiral', HOO)]) assert.equal(finishFor(b), null);
});

test('a stretch worked out from the image has its brightness already: the steps that set it are left out', () => {
  const kinds = f => f.steps.map(s => s.tool || Object.keys(s).find(k => !['level', 'planned'].includes(k))), e = FIXED_FINISHES.emission, g = FIXED_FINISHES.galaxy, h = FIXED_FINISHES.hoo;
  for (const f of [e, g, h, FIXED_FINISHES.remnant, FIXED_FINISHES.hooRemnant]) { for (const old of ['seti', 'mas', 'ghs3', 'ghs-fixed']) { const o = finishAfter(f, old); assert.deepEqual(o.steps, f.steps.filter(s => !s.planned), 'the others keep every step'); assert.ok(!kinds(o).includes('top'), 'what a fixed stretch burnt out is not hidden'); } assert.ok(!kinds(finishAfter(f, 'ghs-bold')).includes('sky')); assert.equal(finishAfter(f, 'ghs-calm').kind, f.kind); }
  assert.deepEqual(kinds(finishAfter(e, 'ghs-middle')), ['ha', 'shell_detail_enhance', 'colour', 'top', 'run_nxt', 'sharpen_fine', 'stretch_stars', 'run_curves', 'check_star_layer_integrity', 'star_protected_blend']); assert.deepEqual(kinds(bolderSteps(finishAfter(e, 'ghs-middle'))), ['colour', 'top', 'stretch_stars', 'run_curves', 'check_star_layer_integrity', 'star_protected_blend']); assert.equal(bolderSteps(e).kind, 'emission stars'); assert.ok(kinds(finishAfter(h, 'ghs-middle')).indexOf('top') > kinds(finishAfter(h, 'ghs-middle')).indexOf('shell_detail_enhance'), 'narrowband: the limit comes after the step that sharpens');
  assert.equal(doneSteps(e).length, 4); assert.equal(doneSteps(finishAfter(e, 'ghs-middle')).length, 3); assert.equal(finishAfter(null, 'ghs-middle'), null);
  assert.deepEqual(doneSteps(finishAfter(e, 'ghs-middle'), [], true).slice(0, 2), [{ tool: 'ha_inject_red', args: { strength: 0.4, brightness_limit: 0.2, max_output: 0.85 } }, { tool: 'ha_inject_luminance', args: { strength: 0.25, max_output: 0.92 } }], 'an agent that starts from the picture does not put Ha in twice');
});

test('fine sharpening is the last thing done to the object, once, before its stars; the bolder copy has it already', () => {
  for (const f of Object.values(FIXED_FINISHES)) for (const stretch of ['ghs-middle', 'seti']) {
    const steps = finishAfter(f, stretch).steps, i = steps.findIndex(s => s.tool === 'sharpen_fine'), stars = steps.findIndex(s => Object.values(s.args || {}).includes('STARS'));
    assert.equal(steps.filter(s => s.tool === 'sharpen_fine').length, 1, f.kind); assert.equal(i, (stars < 0 ? steps.length : stars) - 1, `${f.kind}: right before the stars`); assert.deepEqual(steps[i].args, { view_id: 'IMG' }, 'no fixed strength');
    assert.ok(!bolderSteps(finishAfter(f, stretch)).steps.some(s => s.tool === 'sharpen_fine'));
  }
});

test('the sky goes to one level, from above by the black point, from below by the midtones', () => {
  assert.equal(SKY, 0.095); assert.deepEqual(skyStep(0.169), { shadows: 0.0818 }); assert.equal(skyStep(0.0975), null);
  const { midtones, shadows } = skyStep(0.024); assert.equal(shadows, undefined); assert.ok(Math.abs(mtf(midtones, 0.024) - 0.095) < 1e-3, String(midtones)); assert.equal(skyStep(NaN), null); assert.equal(skyStep(0), null);
});

test('every step is a tool that exists, with arguments the tool knows', () => {
  for (const [kind, { steps }] of Object.entries(FIXED_FINISHES)) for (const s of steps) {
    if ('sky' in s) { assert.equal(s.sky, SKY); continue; } if ('ha' in s) { assert.equal(kind, 'emission'); assert.deepEqual(s.ha, { strength: 0.4, brightness_limit: 0.2, max_output: 0.85, luminance: { strength: 0.25, max_output: 0.92 } }); for (const { tool, args } of haCalls(s.ha)) for (const a of Object.keys(args)) assert.ok(TOOL_CATALOG[tool].definition.input_schema.properties[a], `${tool} has no ${a}`); continue; } if ('colour' in s || 'top' in s) { assert.ok(kind === 'emission' || (['hoo', 'remnant', 'hooRemnant'].includes(kind) && 'top' in s)); assert.ok((s.colour ?? s.top) > 0.5 && (s.colour ?? s.top) < 0.9); continue; } if ('redIntoGreen' in s) { assert.ok(kind === 'hoo' && s.redIntoGreen > 0 && s.redIntoGreen < 0.5); continue; }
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
function bench(answers = {}, sky = [0.169, 0.095]) {
  const calls = [], opened = [], closed = [], one = name => ({ handler: async (_c, _s, b, args) => { calls.push([name, args]); b._touched = true; const a = answers[name]; if (a instanceof Error) throw a; return { type: 'text', text: a || 'done' }; } });
  return { calls, opened, closed, tools: new Proxy({}, { get: (_t, n) => one(n) }), ops: { open: async (_c, f, id) => { opened.push([f, id]); }, close: async (_c, id) => { closed.push(id); }, sky: async () => sky.length > 1 ? sky.shift() : sky[0], mix: async (_c, id, share) => { calls.push(['mix', { id, share }]); }, matchHa: async (_c, ha, view) => { calls.push(['match', { ha, view }]); }, colour: async (_c, id, v) => { calls.push(['colour', { id, v }]); }, top: async (_c, id, v) => { calls.push(['top', { id, v }]); } } };
}
const go = (b, kind, more = {}) => runFixedFinish({}, { finish: FIXED_FINISHES[kind], brief: brief('galaxy_spiral'), store: null, view: 'V', starsFile, tools: b.tools, ops: b.ops, ...more });

test('the steps run in order on the given view, the stars from their file, and the brief stays as it was', async () => {
  const b = bench(), own = brief('galaxy_spiral'), out = await go(b, 'galaxy', { brief: own });
  assert.deepEqual(b.calls.map(c => c[0]), ['masked_galaxy_finish', 'adjust_levels', 'run_nxt', 'run_curves', 'sharpen_fine', 'stretch_stars', 'run_curves', 'check_star_layer_integrity', 'star_protected_blend']);
  assert.equal(b.calls[0][1].view_id, 'V'); assert.deepEqual(b.calls[1][1], { view_id: 'V', shadows: 0.0818 }); const [[file, id]] = b.opened; assert.equal(file, starsFile);
  assert.equal(b.calls[5][1].view_id, id); assert.equal(b.calls[8][1].target_id, 'V'); assert.equal(b.calls[8][1].stars_id, id); assert.deepEqual(b.closed, [id]);
  assert.deepEqual(out, { sky: 0.095, failed: [], starsBlended: true, haUsed: false }); assert.equal(own._touched, undefined); assert.ok(!JSON.stringify(FIXED_FINISHES).includes('"V"'));
});

test('the Ha image is brought to the picture and goes into it before the other steps; without the file, or when it fails, the rest runs', async () => {
  const haFile = path.join(dir, 'ha.xisf'); fs.writeFileSync(haFile, 'x'); const b = bench(), out = await go(b, 'emission', { haFile, starsFile: null });
  assert.deepEqual(b.calls.slice(0, 4).map(c => c[0]), ['match', 'ha_inject_red', 'ha_inject_luminance', 'adjust_levels']); const id = b.opened[0][1]; assert.deepEqual(b.opened, [[haFile, id]]); assert.deepEqual(b.calls[0][1], { ha: id, view: 'V' });
  assert.deepEqual(b.calls[1][1], { target_id: 'V', ha_id: id, strength: 0.4, brightness_limit: 0.2, max_output: 0.85 }); assert.deepEqual(b.calls[2][1], { target_id: 'V', ha_id: id, strength: 0.25, max_output: 0.92 }); assert.deepEqual(b.closed, [id]); assert.equal(out.haUsed, true); assert.deepEqual(out.failed, []);
  const none = bench(), n = await go(none, 'emission', { starsFile: null }); assert.equal(none.calls[0][0], 'adjust_levels'); assert.equal(n.haUsed, false); assert.deepEqual(n.failed, []);
  const bad = bench(); bad.ops.matchHa = async () => { throw new Error('no object above the sky'); }; const f = await go(bad, 'emission', { haFile, starsFile: null }); assert.deepEqual([f.failed, f.haUsed, bad.closed.length], [['Ha'], false, 1]); assert.equal(bad.calls[0][0], 'adjust_levels');
  const refuses = bench({ ha_inject_red: 'REFUSED: no' }), g = await go(refuses, 'emission', { haFile, starsFile: null }); assert.deepEqual([g.failed, g.haUsed], [['ha_inject_red'], false]);
});

test('colour and brightest parts are brought to their limits on the picture; when that breaks it is named', async () => {
  const b = bench(), f = finishAfter(FIXED_FINISHES.emission, 'ghs-middle'), run = (x) => runFixedFinish({}, { finish: f, brief: brief('emission_nebula'), store: null, view: 'V', tools: x.tools, ops: x.ops }); assert.deepEqual((await run(b)).failed, []);
  assert.deepEqual(b.calls.map(c => c[0]), ['shell_detail_enhance', 'colour', 'top', 'run_nxt', 'sharpen_fine']); assert.deepEqual(b.calls[1][1], { id: 'V', v: 0.64 }); const bad = bench(); bad.ops.colour = async () => { throw new Error('no scan'); }; assert.deepEqual((await run(bad)).failed, ['colour']); assert.equal(bad.calls.at(-1)[0], 'sharpen_fine');
});

test('a step that refuses or breaks is named, and the next one still runs', async () => {
  const b = bench({ run_nxt: 'REFUSED: no', masked_galaxy_finish: new Error('no view') }), out = await go(b, 'galaxy');
  assert.deepEqual(out.failed, ['masked_galaxy_finish', 'run_nxt']); assert.equal(out.starsBlended, true); assert.equal(b.calls.at(-1)[0], 'star_protected_blend');
});

test('the picture without its stars is handed out once: before the first star step, or at the end where there is none', async () => {
  for (const [kind, more] of [['galaxy', {}], ['hoo', {}], ['emission', { starsFile: null }]]) {
    const b = bench(); await go(b, kind, { ...more, onStarless: async () => { b.calls.push(['HANDED OUT']); } });
    const at = b.calls.findIndex(c => c[0] === 'HANDED OUT'); assert.equal(b.calls.filter(c => c[0] === 'HANDED OUT').length, 1, kind); assert.equal(b.calls[at - 1][0], 'sharpen_fine', kind);
    assert.ok(!b.calls.slice(0, at).some(c => /star/.test(c[0])), kind); if (kind === 'galaxy') assert.equal(b.calls[at + 1][0], 'stretch_stars');
  }
});

test('the star steps alone put the stars on a picture that has the other steps already; what it is handed out for comes first', async () => {
  const b = bench(), out = await go(b, 'galaxy', { finish: bolderSteps(FIXED_FINISHES.galaxy), onStarless: async () => { b.calls.push(['HANDED OUT']); } });
  assert.deepEqual(b.calls.map(c => c[0]), ['HANDED OUT', 'stretch_stars', 'run_curves', 'check_star_layer_integrity', 'star_protected_blend']); assert.deepEqual([out.starsBlended, out.failed], [true, []]);
  assert.deepEqual(b.calls.at(-1)[1], { target_id: 'V', stars_id: b.opened[0][1], strength: 0.85, reduction: 2.5 });
  const h = bench(); await go(h, 'hoo', { finish: bolderSteps(finishAfter(FIXED_FINISHES.hoo, 'seti')), starsFile: null, onStarless: async () => { h.calls.push(['HANDED OUT']); } }); assert.deepEqual(h.calls, [['HANDED OUT']]); assert.deepEqual(bolderSteps(finishAfter(FIXED_FINISHES.hoo, 'ghs-bold')).steps, [{ top: 0.86, planned: true }]);
});

test('without a star layer no star step runs; a refused star layer is closed and the picture has no stars', async () => {
  for (const f of [null, path.join(dir, 'gone.xisf')]) { const b = bench(), out = await go(b, 'emission', { starsFile: f }); assert.equal(out.starsBlended, false); assert.deepEqual(out.failed, []); assert.ok(!b.calls.some(c => /star/.test(c[0]))); assert.deepEqual(b.opened, []); }
  const b = bench({ stretch_stars: 'REFUSED: already non-linear' }), out = await go(b, 'emission'); assert.equal(out.starsBlended, false); assert.deepEqual(out.failed, ['stretch_stars']); assert.equal(b.closed.length, 1); assert.ok(!b.calls.some(c => c[0] === 'star_protected_blend'));
});

test('the narrowband list has no star step: the RGB stars come later', async () => {
  const b = bench(), out = await go(b, 'hoo', { starsFile: null }); assert.ok(!b.calls.some(c => /^stretch_stars|blend/.test(c[0]))); assert.equal(out.starsBlended, false); assert.deepEqual(out.failed, []);
});

test('HOO turns orange by a share of the red in the green; when that fails the picture says so', async () => {
  const steps = [{ redIntoGreen: 0.35 }, { tool: 'run_nxt', args: { view_id: 'IMG' } }], b = bench(); await go(b, 'hoo', { finish: { steps }, starsFile: null }); assert.deepEqual(b.calls[0], ['mix', { id: 'V', share: 0.35 }]);
  const c = bench(); c.ops.mix = async () => { throw new Error('gone'); }; const out = await go(c, 'hoo', { finish: { steps }, starsFile: null }); assert.deepEqual(out.failed, ['colour mix']); assert.equal(c.calls[0][0], 'run_nxt');
  const sent = [], ctx = { pjsr: async code => { sent.push(code); return { status: 'ok' }; } }; await mixRedIntoGreen(ctx, 'V', 0.35);
  assert.match(sent[0], /useSingleExpression = false/); assert.match(sent[0], /expression = '\$T\[0\]'/); assert.match(sent[0], /expression1 = '0\.65\*\$T\[1\] \+ 0\.35\*\$T\[0\]'/); assert.match(sent[0], /expression2 = '\$T\[2\]'/);
  await assert.rejects(mixRedIntoGreen({ pjsr: async () => ({ status: 'error', error: { message: 'no view' } }) }, 'V', 0.35), /colour mix: no view/);
});

test('preparation leaves the untouched star layer in the run, before anything stretches it', async () => {
  const { saveView } = await import('../agents/llm/recipe-stage.mjs'), sent = [], ctx = { pjsr: async code => { sent.push(code); return { status: 'ok' }; } }, file = path.join(dir, 'prep', "o'neill", 'stars_linear.xisf');
  await saveView(ctx, 'M33_stars', file); assert.ok(fs.existsSync(path.dirname(file))); assert.match(sent[0], /windowById\('M33_stars'\)/); assert.ok(sent[0].includes("o\\'neill/stars_linear.xisf")); assert.match(sent[0], /mainView\.id = 'M33_stars'/);
  await assert.rejects(saveView({ pjsr: async () => ({ status: 'error', error: { message: 'disk full' } }) }, 'X', file), /save X: disk full/);
  const prep = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8'); assert.match(prep, /await saveView\(ctx, result\.views\.stars, starsFile\); result\.starsFile = starsFile;/);
});

test('a supernova remnant: one sky, then red and teal each to their strength, and stars in their own colour before they go on', async () => {
  const f = finishAfter(FIXED_FINISHES.remnant, 'ghs-middle'), b = bench(), out = await go(b, 'remnant', { finish: f, brief: brief('supernova_remnant') }), at = n => b.calls.find(c => c[0] === n)[1];
  assert.deepEqual(b.calls.map(c => c[0]), ['shell_detail_enhance', 'run_nxt', 'even_sky', 'settle_red_teal', 'top', 'sharpen_fine', 'stretch_stars', 'run_curves', 'check_star_layer_integrity', 'color_stars', 'star_protected_blend']); assert.deepEqual([out.failed, out.starsBlended], [[], true]);
  assert.deepEqual(at('even_sky'), { view_id: 'V', level: REMNANT.sky }); assert.deepEqual(at('settle_red_teal'), { view_id: 'V', red: REMNANT.red, teal: REMNANT.teal, hue: REMNANT.hue }); assert.deepEqual(at('color_stars'), { view_id: 'V_stars', strength: 1.5 });
});

test('the star colours come from the linear star layer of the run; without them the stars still go on, white', async () => {
  let seen; const b = bench({ color_stars: 'ERROR: color_stars: no star with a colour' }), tools = new Proxy(b.tools, { get: (t, n) => ({ handler: async (c, s, own, a) => { if (n === 'color_stars') seen = own._starsLinear; return t[n].handler(c, s, own, a); } }) });
  const out = await go(b, 'remnant', { finish: finishAfter(FIXED_FINISHES.remnant, 'ghs-middle'), brief: brief('supernova_remnant'), tools }); assert.equal(seen, starsFile); assert.deepEqual([out.failed, out.starsBlended], [['color_stars'], true]); assert.equal(b.calls.at(-1)[0], 'star_protected_blend');
});

test('the bolder copy of a remnant gets its two colours back to their strength, and no second detail or sky step', () => {
  assert.deepEqual(bolderSteps(finishAfter(FIXED_FINISHES.remnant, 'ghs-middle')).steps.map(s => s.tool || Object.keys(s)[0]), ['settle_red_teal', 'top', 'stretch_stars', 'run_curves', 'check_star_layer_integrity', 'color_stars', 'star_protected_blend']);
});

test('a dual-band remnant: the same colours, no shell detail (it is crisp from the stretch), no star step (the RGB stars go on afterwards)', async () => {
  const f = finishAfter(FIXED_FINISHES.hooRemnant, 'ghs-middle'), b = bench(), out = await go(b, 'hoo remnant', { finish: f, brief: brief('supernova_remnant', HOO), starsFile: null }), at = n => b.calls.find(c => c[0] === n)[1];
  assert.deepEqual(b.calls.map(c => c[0]), ['run_nxt', 'even_sky', 'settle_red_teal', 'top', 'sharpen_fine']); assert.deepEqual([out.failed, out.starsBlended], [[], false]);
  assert.deepEqual(at('even_sky'), { view_id: 'V', level: REMNANT.sky }); assert.deepEqual(at('settle_red_teal'), { view_id: 'V', red: REMNANT.red, teal: REMNANT.teal, hue: REMNANT.hue });
  assert.deepEqual(bolderSteps(f).steps.map(s => s.tool || Object.keys(s)[0]), ['settle_red_teal', 'top']);
  const old = finishAfter(FIXED_FINISHES.hooRemnant, 'seti').steps.map(s => s.tool || Object.keys(s)[0]); assert.deepEqual(old, ['sky', 'run_curves', 'run_nxt', 'even_sky', 'settle_red_teal', 'sharpen_fine']);
});
