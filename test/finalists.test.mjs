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

// The user, 2026-12-23: a blown-out nebula "is never going to be acceptable" - left out, not labelled.
const burntWhen = (ops, re) => async (_ctx, id) => { const v = ops.views.get(id); return re.test([v?.src, ...(v?.curves || [])].join('+')) ? { sky: 0.07, area: 0.3, bright: 0.8, brightest: 0.99, white: 0.03 } : { sky: 0.07, area: 0.3, bright: 0.5, brightest: 0.8, white: 0 }; };
test('a burnt-out C becomes gentler, whatever A measures; when that is burnt out too, there is no C', async () => {
  const one = fakeOps(), a = setup(); one.levels = burntWhen(one, /bolder/);
  const fin = await buildFinalists({}, { ...a.args, ops: one, compare: preferB, evaluateDefects: async () => [] }); assert.equal(fin.finalists[2].how, 'gentler version of A');
  const two = fakeOps(), b = setup(), lines = []; two.levels = burntWhen(two, /bolder|gentler/);
  const none = await buildFinalists({}, { ...b.args, ops: two, compare: preferB, evaluateDefects: async () => [], log: l => lines.push(l) }), rec = JSON.parse(fs.readFileSync(none.finalistsJson, 'utf8'));
  assert.deepEqual([none.finalists.map(f => f.label), none.ranking, none.verdicts.length, none.criticPick.label], [['A', 'B'], ['B', 'A'], 1, 'B']); assert.match(rec.notOffered[0], /^C: burnt out/); assert.ok(lines.some(l => /C not offered: burnt out/.test(l))); assert.deepEqual(two.openIds(), []);
});

test('A and B stay even when they measure burnt out, and a picture that cannot be measured is shown', async () => {
  const ops = fakeOps(), { args } = setup(); ops.levels = burntWhen(ops, /^(agent|quick-seti)$/); const fin = await buildFinalists({}, { ...args, ops, compare: preferB, evaluateDefects: async () => [] });
  assert.equal(fin.finalists.length, 3); assert.deepEqual(fin.finalists.map(f => f.defects), [['burnt out'], ['burnt out'], []]);
  const bad = fakeOps(), s = setup(); bad.levels = async () => { throw new Error('no scan'); }; assert.equal((await buildFinalists({}, { ...s.args, ops: bad, compare: preferB, evaluateDefects: async () => [] })).finalists[2].how, 'bolder version of A');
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

// B since 2026-12-23: the picture the run made before the agent started (agents/llm/picture-b.mjs).
function withPictureB({ bracket = 'bolder', content = 'fixed steps', noStars = false, ...rest } = {}) {
  const s = setup({ bracket, ...rest }), xisf = path.join(s.dir, 'run/prep/picture_b/picture.xisf'); fs.mkdirSync(path.dirname(xisf), { recursive: true }); fs.writeFileSync(xisf, content);
  s.args.brief._tournament.pictureB = { how: `fixed finish (ghs-middle)${noStars ? ', no stars' : ''}`, xisf, starless: xisf, noStars, failed: [] }; return { ...s, xisf };
}
const build = (s, ops, more = {}) => buildFinalists({}, { ...s.args, ops, compare: preferB, evaluateDefects: async () => [], ...more });

test('B is the picture the run made before the agent started', async () => {
  const ops = fakeOps(), s = withPictureB(), fin = await build(s, ops), B = fin.finalists[1];
  assert.equal(B.how, 'fixed finish (ghs-middle)'); assert.equal(fs.readFileSync(B.xisf, 'utf8'), 'fixed steps'); assert.deepEqual(B.defects, []); assert.equal(fin.criticPick.label, 'B');
  assert.equal(fin.finalists[0].how, 'agent finish (ghs3)'); assert.equal(fs.readFileSync(fin.finalists[2].xisf, 'utf8'), 'agent+bolder'); assert.deepEqual(ops.openIds(), []);
});

test('a B without its stars says so and is not exported', async () => {
  const fin = await build(withPictureB({ noStars: true }), fakeOps()), B = fin.finalists[1];
  assert.equal(B.how, 'fixed finish (ghs-middle), no stars'); assert.ok(B.defects.includes('no stars')); assert.equal(fin.ranking[0], 'B'); assert.notEqual(fin.criticPick.label, 'B');
});

test('B is the runner-up\'s quick finish where the run made none', async () => {
  const fin = await build(setup(), fakeOps()); assert.equal(fin.finalists[1].how, 'quick finish (seti)'); assert.equal(fs.readFileSync(fin.finalists[1].xisf, 'utf8'), 'quick-seti');
});

test('B of an HOO picture gets its RGB stars like the others', async () => {
  const s = withPictureB(), st = starsDouble(), B = (await build(s, fakeOps(), { addStars: st.addStars })).finalists[1];
  assert.equal(B.how, 'fixed finish (ghs-middle)'); assert.deepEqual(B.defects, []); assert.equal(fs.readFileSync(B.xisf, 'utf8'), 'starred(fixed steps)');
});

test('an agent that ends with B itself is not sold as two pictures', async () => {
  const same = { overview: async (_c, id, f) => fs.writeFileSync(f, /_[AB]$/.test(id) ? 'same' : id), crop: async (_c, id, f) => fs.writeFileSync(f, /_[AB]$/.test(id) ? 'same' : id) };
  const fin = await build(withPictureB(), { ...fakeOps(), ...same }); assert.equal(fin.finalists[1].how, 'fixed finish (ghs-middle), the same picture as A');
  assert.doesNotMatch((await build(withPictureB(), fakeOps())).finalists[1].how, /same picture/);
});

// Rosette run c6b03385 (2026-12-23): the user picked B; A was too saturated for them, and C was only a gentler A.
test('between: C is halfway between A and B, made from the file of B', async () => {
  const s = withPictureB({ bracket: 'between' }), ops = fakeOps(), C = (await build(s, ops)).finalists[2];
  assert.equal(C.how, 'halfway between A and B'); assert.equal(fs.readFileSync(C.xisf, 'utf8'), 'agent+between(fixed steps,0.5)'); assert.deepEqual(ops.openIds(), []);
});

// Seen on the December HOO Rosette: B's steps are nearly as strong there as A, so a mix with B is no calmer picture (saturation 0.85, A 0.88).
// The one the user kept (0.74) was mixed with the stretch.
test('between with a narrowband picture: mixed with the untouched stretch, then the RGB stars', async () => {
  const s = withPictureB({ bracket: 'between' }), st = starsDouble(); s.args.brief.dataDescription = { narrowband: true, starless: true }; const C = (await build(s, fakeOps(), { addStars: st.addStars })).finalists[2];
  assert.equal(C.how, 'halfway between A and the quick finish (ghs3)'); assert.equal(fs.readFileSync(C.xisf, 'utf8'), 'starred(agent+between(quick-ghs3,0.5))');
});

test('between is not possible with a B without stars, and pointless when A is B', async () => {
  assert.equal((await build(withPictureB({ bracket: 'between', noStars: true }), fakeOps())).finalists[2].how, 'gentler version of A');
  const same = { overview: async (_c, id, f) => fs.writeFileSync(f, /_[AB]$/.test(id) ? 'same' : id), crop: async (_c, id, f) => fs.writeFileSync(f, /_[AB]$/.test(id) ? 'same' : id) };
  assert.equal((await build(withPictureB({ bracket: 'between' }), { ...fakeOps(), ...same })).finalists[2].how, 'bolder version of A');
});

test('without a setting C goes by the kind of target: halfway for nebulae, bolder for the rest', async () => {
  for (const [cls, how] of [['galaxy_spiral', 'bolder version of A'], ['star_cluster_open', 'bolder version of A'], ['emission_nebula', 'halfway between A and B']]) {
    const s = withPictureB(); delete s.args.brief.tournament.bracket; s.args.brief.target.classification = cls; assert.equal((await build(s, fakeOps())).finalists[2].how, how, cls);
  }
});
