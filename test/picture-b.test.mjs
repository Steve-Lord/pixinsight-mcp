// Picture B of a run with an agent: made before the agent starts, and what the agent starts from. PixInsight is a set of named windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makePictureB, startFromPictureB } from '../agents/llm/picture-b.mjs';

const read = f => fs.readFileSync(f, 'utf8'), write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };

/** Windows by name with their content; `finish` stands for the fixed steps and leaves a mask window open, as the galaxy tool does. */
function bench({ data = {}, stars = true, cls = 'galaxy_spiral', result = {}, error = null, copyFails = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picture-b-')), win = new Map([['M33', 'stretch'], ['M33_stars', 'linear stars'], ['FILTER_Ha', 'ha']]), calls = [];
  const starsFile = write(path.join(dir, 'prep/stars_linear.xisf'), 'stars'), need = id => { if (!win.has(id)) throw new Error(`no view ${id}`); return win.get(id); };
  const brief = { target: { classification: cls }, dataDescription: { channels: {}, ...data }, _inventory: { centre: [10, 20] }, processingProfile: {},
    _tournament: { winner: 'ghs3', starsFile: stars ? starsFile : null, candidates: { ghs3: { stretchedXisf: write(path.join(dir, 'prep/recipes/ghs3/stretched.xisf'), 'stretch'), quickXisf: '/q.xisf', applied: { variant: 'ghs-middle' } } } } };
  const saved = [], store = { baseDir: dir, saveBrief: b => saved.push(JSON.parse(JSON.stringify(b))) };
  const ops = {
    open: async (_c, f, id) => { win.set(id, read(f)); }, close: async (_c, id) => { win.delete(id); }, save: async (_c, id, f) => { write(f, need(id)); }, list: async () => [...win.keys()],
    clone: async (_c, from, to) => { win.set(to, need(from)); }, copy: async (_c, to, from) => { need(to); if (copyFails) throw new Error('copy failed'); win.set(to, need(from)); }, stats: async (_c, id) => ({ median: need(id).length }),
    render: async (_c, id, d, name, o) => { calls.push(['render', need(id), o.centre]); return { overview: path.join(d, `${name}.jpg`), crop: path.join(d, `${name}_crop.jpg`), rect: { x0: 1, y0: 2, size: 800 } }; },
  };
  const finishWith = async (_c, o) => {
    calls.push(['finish', o.finish.kind, need(o.view), o.starsFile]); win.set('MGF_gal', 'mask'); if (error) throw new Error(error);
    win.set(o.view, `${need(o.view)}+steps`); await o.onStarless(); const starsBlended = !!o.starsFile; if (starsBlended) win.set(o.view, `${need(o.view)}+stars`);
    return { sky: 0.095, failed: [], starsBlended, ...result };
  };
  return { dir, win, calls, brief, store, saved, ops, args: { store, brief, ops, finishWith, log: () => {} }, prepResult: { views: { rgb: 'M33', stars: 'M33_stars' }, stats: { rgb: { median: 1 }, stars: { median: 2 } }, tournament: {} } };
}
const HOO = { cls: 'emission_nebula', data: { narrowband: true, starless: true, workflow: 'HOO' }, stars: false };

test('B is the winning stretch with the fixed steps; the run keeps it with and without its stars, and what the critic is shown', async () => {
  const b = bench(), B = await makePictureB({}, b.args);
  assert.deepEqual(b.calls[0], ['finish', 'galaxy', 'stretch', b.brief._tournament.starsFile]);
  assert.equal(read(B.xisf), 'stretch+steps+stars'); assert.equal(read(B.starless), 'stretch+steps'); assert.ok(B.xisf.startsWith(path.join(b.dir, 'prep')));
  assert.equal(B.how, 'fixed finish (ghs-middle)'); assert.equal(B.noStars, false); assert.deepEqual(B.failed, []); assert.equal(B.sky, 0.095);
  assert.deepEqual(b.calls[1], ['render', 'stretch+steps+stars', [10, 20]]); assert.ok(B.overview && B.crop); assert.deepEqual(B.rect, { x0: 1, y0: 2, size: 800 });
  assert.deepEqual([...b.win.keys()], ['M33', 'M33_stars', 'FILTER_Ha'], 'nothing is left open, no mask either'); assert.equal(b.win.get('M33'), 'stretch');
});

test('an HOO picture gets its stars later: one file, and that is not called missing stars', async () => {
  const b = bench(HOO), B = await makePictureB({}, b.args);
  assert.equal(read(B.xisf), 'stretch+steps'); assert.equal(B.starless, B.xisf); assert.equal(B.noStars, false); assert.equal(B.how, 'fixed finish (ghs-middle)');
});

test('B says what is missing', async () => {
  let b = bench({ data: { channels: { L: true, Ha: true } }, result: { failed: ['run_nxt'] } }), B = await makePictureB({}, b.args);
  assert.equal(B.how, 'fixed finish (ghs-middle), L not used, Ha not used, failed: run_nxt'); assert.deepEqual(B.failed, ['run_nxt']);
  b = bench({ result: { failed: ['check_star_layer_integrity'], starsBlended: false } }); B = await makePictureB({}, b.args);
  assert.equal(B.how, 'fixed finish (ghs-middle), no stars, failed: check_star_layer_integrity'); assert.equal(B.noStars, true);
});

test('no B where no fixed steps fit, without a star layer, and when the steps break: nothing is left open', async () => {
  for (const o of [{ cls: 'dark_nebula' }, { stars: false }, { error: 'PixInsight said no' }]) {
    const b = bench(o); assert.equal(await makePictureB({}, b.args), null); assert.deepEqual([...b.win.keys()], ['M33', 'M33_stars', 'FILTER_Ha']); assert.equal(b.win.get('M33'), 'stretch');
  }
  const b = bench(); delete b.brief._tournament.candidates.ghs3.stretchedXisf; assert.equal(await makePictureB({}, b.args), null);
});

test('the agent starts from B without its stars; the stretch before the steps stays open beside it', async () => {
  const b = bench(); await startFromPictureB({}, { ...b.args, prepResult: b.prepResult });
  assert.equal(b.win.get('M33'), 'stretch+steps'); assert.equal(b.win.get('M33_stretch'), 'stretch'); assert.equal(b.win.get('M33_stars'), 'linear stars'); assert.equal(b.win.size, 4);
  assert.deepEqual(b.prepResult.views, { rgb: 'M33', stars: 'M33_stars', stretch: 'M33_stretch' });
  assert.equal(b.prepResult.stats.rgb.median, 'stretch+steps'.length, 'measured again'); assert.equal(b.prepResult.stats.stretch.median, 'stretch'.length); assert.equal(b.prepResult.stats.stars.median, 2);
  const kept = b.saved.at(-1); assert.equal(kept._tournament.pictureB.how, 'fixed finish (ghs-middle)', 'the tool server and a resumed run read it from the saved brief');
  assert.deepEqual(kept._holdsPictureB, { M33: true }, 'its steps are done: the tools refuse them a second time'); assert.deepEqual(kept._tournament.pictureB.steps.map(s => s.tool), ['even_sky', 'calm_noise', 'raise_detail', 'settle_colour', 'settle_tone', 'sharpen_fine', 'check_finish']);
  assert.equal(kept._maskedNxt, undefined, 'the stretch put back into this view may have its one noise reduction');
});

test('without B, or when it cannot be put in place, the agent starts from the stretch as before', async () => {
  for (const o of [{ cls: 'dark_nebula' }, { copyFails: true }]) {
    const b = bench(o); await startFromPictureB({}, { ...b.args, prepResult: b.prepResult });
    assert.deepEqual([...b.win.entries()], [['M33', 'stretch'], ['M33_stars', 'linear stars'], ['FILTER_Ha', 'ha']]); assert.deepEqual(b.prepResult.views, { rgb: 'M33', stars: 'M33_stars' });
    assert.ok(!b.brief._tournament.pictureB); assert.equal(b.brief._holdsPictureB, undefined);
  }
});
