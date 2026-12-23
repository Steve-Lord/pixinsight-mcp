// Finalists (tournament export): A = agent finish, B = runner-up quick finish, C = bracket of A; the critic ranks them
// round robin and its pick is exported. PixInsight is replaced by fake ops that track open views and write files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFinalists, finalistsRecord, BRACKET_CURVES } from '../agents/llm/finalists.mjs';

function fakeOps({ throwOnCrop = null, blendThrows = false } = {}) {
  const views = new Map();   // id -> { src, curves: [] }
  const calls = [];
  const need = (id) => { if (!views.has(id)) throw new Error(`no view ${id}`); return views.get(id); };
  const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  return {
    calls,
    views,
    openIds: () => [...views.keys()].sort(),
    async open(_ctx, file, id) { if (!fs.existsSync(file)) throw new Error(`missing ${file}`); views.set(id, { src: fs.readFileSync(file, 'utf8'), curves: [] }); calls.push(['open', path.basename(file), id]); },
    async close(_ctx, id) { views.delete(id); },
    async dims(_ctx, id) { need(id); return { w: 2000, h: 3000 }; },
    async curves(_ctx, id, which) { need(id).curves.push(which); calls.push(['curves', id, which]); },
    async blend(_ctx, id, file, weight) { if (blendThrows) throw new Error('size mismatch'); need(id).curves.push(`between(${fs.readFileSync(file, 'utf8')},${weight})`); },
    async save(_ctx, id, file) { const v = need(id); write(file, `${v.src}${v.curves.length ? '+' + v.curves.join('+') : ''}`); },
    async overview(_ctx, id, file, maxDim) { need(id); write(file, `${id}@${maxDim}`); },
    async crop(_ctx, id, file, rect) { need(id); if (throwOnCrop && throwOnCrop.test(id)) throw new Error('crop failed'); write(file, `${id}:${rect.x0},${rect.y0}`); },
  };
}

function setup({ runnerUp = 'seti', bracket = 'bolder', starless = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalists-'));
  const mk = (rel, s) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
  const variant = mk('run/variants/variant_7.xisf', 'agent');
  const quick = { ghs3: mk('run/prep/recipes/ghs3/quick.xisf', 'quick-ghs3'), seti: mk('run/prep/recipes/seti/quick.xisf', 'quick-seti') };
  const brief = {
    decisionMode: 'tournament', tournament: { bracket }, target: { name: 'M33', classification: 'galaxy_spiral' },
    _inventory: { centre: [1000, 1500] },
    _tournament: { winner: 'ghs3', runnerUp, candidates: { ghs3: { quickXisf: quick.ghs3, applied: { starsBlended: !starless.includes('ghs3') } }, ...(runnerUp ? { seti: { quickXisf: quick.seti, applied: { starsBlended: !starless.includes('seti') } } } : {}) } },
  };
  return {
    dir,
    args: { store: { runId: 'run_2026-12-11_abcd1234', baseDir: path.join(dir, 'run') }, brief, finalSelection: { variant_id: 'variant_7', variant_path: variant },
      outputDir: path.join(dir, 'out'), targetName: 'M33', prefsDir: path.join(dir, 'prefs'), log: () => {} },
  };
}
const preferB = async (X, Y) => ({ winner: X.id === 'B' ? 'B' : Y.id === 'B' ? 'B' : 'tie', confidence: 'high', reasons: ['r'], flaws: {}, agreed: true });

test('three finalists, critic pick by round robin, JSON record', async () => {
  const ops = fakeOps(), { args } = setup();
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] });
  const rec = JSON.parse(fs.readFileSync(fin.finalistsJson, 'utf8'));
  assert.equal(fin.finalistsJson, path.join(args.outputDir, 'M33_abcd1234_finalists.json'));   // per run: a rerun never overwrites
  assert.deepEqual(rec.finalists.map(f => f.label), ['A', 'B', 'C']);
  assert.equal(fin.criticPick.label, 'B'); assert.equal(rec.criticPick, 'B');
  assert.equal(fin.criticPick.xisf, path.join(args.outputDir, 'M33_abcd1234_finalist_B.xisf'));
  assert.equal(rec.verdicts.length, 3);
  assert.equal(rec.finalists[0].how, 'agent finish (ghs3)');
  assert.match(rec.finalists[1].how, /^quick finish \(seti\)$/); assert.match(rec.finalists[2].how, /^bolder version of A$/);
  for (const f of rec.finalists) {
    for (const k of ['full', 'core', 'edge']) assert.ok(fs.existsSync(f.jpg[k]), `${f.label} ${k}`);
    assert.ok(fs.existsSync(f.xisf) && fs.existsSync(f.png) && fs.existsSync(f.thumb), f.label);
  }
  assert.equal(fs.readFileSync(rec.finalists[2].xisf, 'utf8'), 'agent+bolder');
  assert.equal(fs.readFileSync(rec.finalists[0].jpg.core, 'utf8'), 'M33_fin_A:600,1100');   // the run's subject-centred crop
  assert.equal(fs.readFileSync(rec.finalists[0].jpg.edge, 'utf8'), 'M33_fin_A:100,350');    // top-left quarter centre (500, 750)
  assert.equal(fs.readFileSync(rec.finalists[0].thumb, 'utf8'), 'M33_fin_A@800');
  assert.equal(rec.runId, 'run_2026-12-11_abcd1234'); assert.equal(rec.classification, 'galaxy_spiral');
  assert.deepEqual(ops.openIds(), []);
});

test('bolder bracket that clips falls back to gentler', async () => {
  const ops = fakeOps(), { args } = setup();
  const evaluateDefects = async (_ctx, id) => (ops.views.get(id)?.curves.includes('bolder') ? ['burn_clip'] : []);
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects });
  assert.equal(fin.finalists[2].how, 'gentler version of A');
  assert.equal(fs.readFileSync(fin.finalists[2].xisf, 'utf8'), 'agent+gentler');
  assert.deepEqual(fin.finalists[2].defects, []);
});

test('a defect A already had does not push C to gentler; defects are recorded, never removed', async () => {
  const ops = fakeOps(), { args } = setup();
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => ['saturation'] });
  assert.equal(fin.finalists[2].how, 'bolder version of A');
  assert.deepEqual(fin.finalists.map(f => f.defects), [['saturation'], ['saturation'], ['saturation']]);
});

test('no runner-up: B is the winner quick finish', async () => {
  const ops = fakeOps(), { args } = setup({ runnerUp: null });
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] });
  assert.equal(fin.finalists[1].how, 'quick finish (ghs3)');
  assert.equal(fs.readFileSync(fin.finalists[1].xisf, 'utf8'), 'quick-ghs3');
});

test('all ties: A is the pick', async () => {
  const ops = fakeOps(), { args } = setup();
  const tie = async () => ({ winner: 'tie', confidence: 'low', reasons: [], flaws: {}, agreed: false });
  assert.equal((await buildFinalists({}, { ...args, ops, compare: tie, evaluateDefects: async () => [] })).criticPick.label, 'A');
});

test('views closed when a render throws', async () => {
  const ops = fakeOps({ throwOnCrop: /_fin_B/ }), { args } = setup();
  await assert.rejects(buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] }), /crop failed/);
  assert.deepEqual(ops.openIds(), []);
});

test('finalistsRecord is the finalists.json content', () => {
  const f = { label: 'A', how: 'agent finish (seti)', xisf: '/a.xisf', png: '/a.png', jpg: { full: '1', core: '2', edge: '3' }, thumb: '/t.jpg', defects: [] };
  const rec = finalistsRecord({ runId: 'r', target: 'M33', classification: 'galaxy_spiral', finalists: [f], verdicts: [], ranking: ['A'] });
  assert.deepEqual(rec, { version: 1, runId: 'r', target: 'M33', classification: 'galaxy_spiral', criticPick: 'A', ranking: ['A'], verdicts: [], finalists: [f] });
  assert.deepEqual(Object.keys(BRACKET_CURVES), ['bolder', 'gentler']);
  assert.deepEqual(BRACKET_CURVES.bolder.S, [[0, 0], [0.5, 0.58], [1, 1]]);
});

test('between bracket: C is a 50/50 blend of A with the quick finish of the winning recipe', async () => {
  const ops = fakeOps(), { args } = setup({ bracket: 'between' });
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] });
  assert.equal(fin.finalists[2].how, 'halfway between A and the quick finish (ghs3)');
  assert.equal(fs.readFileSync(fin.finalists[2].xisf, 'utf8'), 'agent+between(quick-ghs3,0.5)');
  assert.deepEqual(ops.openIds(), []);
});

test('between bracket that cannot be blended (e.g. a cropped finish) falls back to gentler', async () => {
  const ops = fakeOps({ blendThrows: true }), { args } = setup({ bracket: 'between' });
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] });
  assert.equal(fin.finalists[2].how, 'gentler version of A');
  assert.equal(fs.readFileSync(fin.finalists[2].xisf, 'utf8'), 'agent+gentler');
  assert.deepEqual(ops.openIds(), []);
});

test('a starless quick finish is marked, never the critic pick, and never blended into C', async () => {
  const ops = fakeOps(), { args } = setup({ bracket: 'between', starless: ['seti', 'ghs3'] });
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] });
  assert.match(fin.finalists[1].how, /no stars/);
  assert.ok(fin.finalists[1].defects.includes('no stars'));
  assert.equal(fin.ranking[0], 'B');              // the critic's own ranking is kept
  assert.notEqual(fin.criticPick.label, 'B');     // but a starless image is not exported
  assert.equal(JSON.parse(fs.readFileSync(fin.finalistsJson, 'utf8')).criticPick, fin.criticPick.label);
  assert.equal(fin.finalists[2].how, 'gentler version of A');   // no 50/50 with a starless quick finish
});

// Starless deliverable (narrowband with RGB stars, 2026-12-17): every finalist gets the RGB stars before it is
// rendered and judged; a failed stars step leaves it starless, marked, and not exported while a starred one exists.
function starsDouble({ failFor = null } = {}) {
  const calls = [];
  const addStars = async (starless, outBase) => {
    calls.push([path.basename(starless), path.basename(outBase)]);
    if (failFor && outBase.endsWith(`_finalist_${failFor}`)) throw new Error('registration failed');
    fs.writeFileSync(`${outBase}.xisf`, `starred(${fs.readFileSync(starless, 'utf8')})`);
    return { xisf: `${outBase}.xisf` };
  };
  addStars.registration = () => '/reg/R_finalist_A_stars_stretched_reg.xisf';
  return { calls, addStars };
}

test('starless deliverable: every finalist gets the RGB stars, rendered from the starred file', async () => {
  const ops = fakeOps(), { args } = setup({ bracket: 'between', starless: ['seti', 'ghs3'] }), st = starsDouble();
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [], addStars: st.addStars });
  assert.deepEqual(st.calls, ['A', 'B', 'C'].map(L => [`M33_abcd1234_finalist_${L}_starless.xisf`, `M33_abcd1234_finalist_${L}`]));
  for (const f of fin.finalists) {
    assert.equal(f.starlessXisf, f.xisf.replace(/\.xisf$/, '_starless.xisf'));
    assert.match(fs.readFileSync(f.xisf, 'utf8'), /^starred\(/);
    assert.ok(!f.defects.includes('no stars'), `${f.label} ${f.defects}`);
    assert.ok(ops.calls.some(c => c[0] === 'open' && c[1] === path.basename(f.xisf)), `${f.label} rendered from the starred file`);
  }
  assert.match(fin.finalists[2].how, /halfway between/);
  assert.equal(fin.criticPick.label, 'B');
  assert.equal(JSON.parse(fs.readFileSync(fin.finalistsJson, 'utf8')).starsReg, '/reg/R_finalist_A_stars_stretched_reg.xisf');
  assert.equal(fin.criticPick.starlessXisf, fin.finalists[1].starlessXisf);   // the main export starts from it
  assert.deepEqual(ops.openIds(), []);
});

test('a failed stars step leaves that finalist starless, marked, and not the pick', async () => {
  const ops = fakeOps(), { args } = setup({ bracket: 'between', starless: ['seti', 'ghs3'] }), st = starsDouble({ failFor: 'B' });
  const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [], addStars: st.addStars });
  const B = fin.finalists[1];
  assert.ok(B.defects.includes('no stars'));
  assert.ok(fs.existsSync(B.xisf));
  assert.equal(fin.ranking[0], 'B');
  assert.notEqual(fin.criticPick.label, 'B');
  assert.match(fs.readFileSync(fin.finalists[0].xisf, 'utf8'), /^starred\(/);
  assert.match(fs.readFileSync(fin.finalists[2].xisf, 'utf8'), /^starred\(/);
  assert.deepEqual(ops.openIds(), []);
});

// B since 2026-12-22: the winning stretch finished with the fixed steps, which is what the user gets without AI.
function fixedSetup({ data = {}, stars = true, cls = 'galaxy_spiral', variant = 'ghs-fixed', ...rest } = {}) {
  const s = setup({ bracket: 'between', ...rest }), b = s.args.brief, w = b._tournament.candidates.ghs3, stretched = path.join(s.dir, 'run/prep/recipes/ghs3/stretched.xisf'), starsFile = path.join(s.dir, 'run/prep/stars_linear.xisf');
  fs.writeFileSync(stretched, 'stretched-ghs3'); fs.writeFileSync(starsFile, 'stars');
  w.stretchedXisf = stretched; if (variant) w.applied.variant = variant;
  b.target.classification = cls; b.dataDescription = { channels: {}, ...data }; b._tournament.starsFile = stars ? starsFile : null;
  return { ...s, starsFile };
}
const finishDouble = (ops, { failed = [], starsBlended = true, error = null } = {}) => {
  const calls = [];
  return { calls, finishWith: async (_ctx, o) => { calls.push({ kind: o.finish.kind, view: o.view, src: ops.views.get(o.view).src, starsFile: o.starsFile }); if (error) throw new Error(error); ops.views.get(o.view).curves.push('fixed'); return { sky: 0.095, failed, starsBlended }; } };
};
const build = (s, ops, f, more = {}) => buildFinalists({}, { ...s.args, ops, compare: preferB, evaluateDefects: async () => [], finishWith: f.finishWith, ...more });

test('B is the winning stretch with the fixed steps and the run\'s star layer', async () => {
  const ops = fakeOps(), s = fixedSetup(), f = finishDouble(ops), fin = await build(s, ops, f), B = fin.finalists[1];
  assert.deepEqual(f.calls, [{ kind: 'galaxy', view: 'M33_fin_B', src: 'stretched-ghs3', starsFile: s.starsFile }]);
  assert.equal(B.how, 'fixed finish (ghs-fixed)'); assert.equal(fs.readFileSync(B.xisf, 'utf8'), 'stretched-ghs3+fixed'); assert.deepEqual(B.defects, []);
  assert.equal(fin.finalists[0].how, 'agent finish (ghs3)'); assert.equal(fs.readFileSync(fin.finalists[2].xisf, 'utf8'), 'agent+between(quick-ghs3,0.5)', 'C as before'); assert.deepEqual(ops.openIds(), []);
});

test('B says what is missing: a step that failed, stars, channels the fixed steps leave out', async () => {
  let ops = fakeOps(), s = fixedSetup({ variant: null, data: { channels: { L: true, Ha: true } } }), fin = await build(s, ops, finishDouble(ops, { failed: ['run_nxt'] }));
  assert.equal(fin.finalists[1].how, 'fixed finish (ghs3), L not used, Ha not used, failed: run_nxt');
  ops = fakeOps(); s = fixedSetup(); fin = await build(s, ops, finishDouble(ops, { failed: ['check_star_layer_integrity'], starsBlended: false }));
  assert.equal(fin.finalists[1].how, 'fixed finish (ghs-fixed), no stars, failed: check_star_layer_integrity'); assert.ok(fin.finalists[1].defects.includes('no stars'));
  assert.equal(fin.ranking[0], 'B'); assert.notEqual(fin.criticPick.label, 'B', 'a picture without its stars is not exported');
});

test('B is the runner-up\'s quick finish where no fixed steps fit, and when they break', async () => {
  for (const o of [{ cls: 'reflection_nebula' }, { stars: false }]) {
    const ops = fakeOps(), s = fixedSetup(o), f = finishDouble(ops), fin = await build(s, ops, f);
    assert.deepEqual(f.calls, []); assert.equal(fin.finalists[1].how, 'quick finish (seti)');
  }
  const ops = fakeOps(), s = fixedSetup(), fin = await build(s, ops, finishDouble(ops, { error: 'PixInsight said no' }));
  assert.equal(fin.finalists[1].how, 'quick finish (seti)'); assert.equal(fs.readFileSync(fin.finalists[1].xisf, 'utf8'), 'quick-seti'); assert.deepEqual(ops.openIds(), []);
});

test('B of an HOO picture: the fixed steps, then its RGB stars', async () => {
  const ops = fakeOps(), s = fixedSetup({ cls: 'emission_nebula', data: { narrowband: true, starless: true, workflow: 'HOO' }, stars: false, variant: null }), f = finishDouble(ops, { starsBlended: false }), st = starsDouble();
  const fin = await build(s, ops, f, { addStars: st.addStars }), B = fin.finalists[1];
  assert.equal(f.calls[0].kind, 'hoo'); assert.equal(f.calls[0].starsFile, null); assert.equal(B.how, 'fixed finish (ghs3)'); assert.deepEqual(B.defects, []);
  assert.equal(fs.readFileSync(B.xisf, 'utf8'), 'starred(stretched-ghs3+fixed)');
});
