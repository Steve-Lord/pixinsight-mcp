// giga-run --no-ai: nothing starts an AI program, every stretch becomes a finished picture, the user chooses. PixInsight and
// the programs are replaced; the real run is checked with the marking stand-in for `claude`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { aiIsOff, checkNoAi, refuseAi, refusedCalls, switchAiOff, withoutAiCompare } from '../agents/llm/no-ai.mjs';
import { allStretches, buildFixedPictures, exportFirst, finishWithoutAi } from '../agents/llm/run/without-ai.mjs';
import { firstStretch } from '../agents/llm/fixed-finish.mjs';
import { correctGradient } from '../agents/llm/run/gradient.mjs';
import { cleanOldRuns } from '../agents/llm/disk-hygiene.mjs';
import { addRgbStars, starPrepArgs } from '../agents/llm/rgb-stars-step.mjs';
import { setAsidePrevious } from '../agents/llm/steering-set.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'no-ai-')); test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const folder = n => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d; };
const file = (f, text = path.basename(f)) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
/** Runs `fn` with AI switched off; the switch and the exit code are put back. */
async function off(fn) { const before = process.env.PIX_NO_AI; switchAiOff(); try { return await fn(); } finally { if (before === undefined) delete process.env.PIX_NO_AI; else process.env.PIX_NO_AI = before; process.exitCode = undefined; } }

// before the next test: a refused call would decide the exit code
test('a stretch that gave no picture is named in the closing lines and in the record, and the run says it is not complete', async () => {
  const r = run('gap'), f = fakes({ brokenOpen: /ghs-bold/ }), lines = [], before = process.exitCode, ctx = { listImages: async () => [], pjsr: async () => ({ status: 'ok', outputs: {} }) };
  await finishWithoutAi({ ctx, ...r, opts: { keepWindows: true }, configPath: '/c.json', first: 'ghs-middle', startWindowIds: [], startedAt: Date.now(), log: x => lines.push(x), parts: { evaluateDefects: f.evaluateDefects, ops: f.ops, levels: f.levels, finishWith: f.finishWith } });
  const code = process.exitCode; process.exitCode = before;
  assert.match(lines.slice(lines.findIndex(l => /Finished without AI/.test(l))).join('\n'), /INCOMPLETE.*ghs-bold: cannot open/); assert.equal(code, 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.outputDir, 'T_abcd1234_finalists.json'), 'utf8')).leftOut, ['ghs-bold: cannot open']);
});

test('with AI switched off neither the agent nor the judge starts, and a swallowed refusal still fails the run', async () => {
  const dir = folder('bin'), mark = path.join(dir, 'called'), bin = file(path.join(dir, 'claude'), `#!/bin/sh\necho x >> ${mark}\n`); fs.chmodSync(bin, 0o755);
  const kept = { PATH: process.env.PATH, PIX_CLAUDE_BIN: process.env.PIX_CLAUDE_BIN }; process.env.PATH = `${dir}:${kept.PATH}`; process.env.PIX_CLAUDE_BIN = bin;
  try {
    const { MaxAgent } = await import('../agents/llm/engine-max.mjs?no-ai'), { spawnJudgeText } = await import('../agents/llm/aesthetic-critic.mjs');
    await off(async () => {
      assert.equal(aiIsOff(), true); const n = refusedCalls().length;
      await assert.rejects(async () => new MaxAgent('x', { systemPrompt: 'x', agentName: 'gradient_agent', maxTurns: 1, brief: null }).run('hi'), /without AI/);
      await (async () => spawnJudgeText('p', 'r', {}))().catch(() => null);   // a caller that swallows it
      assert.equal(refusedCalls().length, n + 2); assert.equal(process.exitCode, 5); assert.equal(fs.existsSync(mark), false);
    });
    assert.equal(aiIsOff(), false); refuseAi('nothing happens while AI is allowed');
  } finally { process.env.PATH = kept.PATH; if (kept.PIX_CLAUDE_BIN === undefined) delete process.env.PIX_CLAUDE_BIN; else process.env.PIX_CLAUDE_BIN = kept.PIX_CLAUDE_BIN; }
});

const colour = { dataDescription: {} };
test('a switch that needs an agent is named, and so is a picture that has no stretches to choose from', () => {
  for (const [opts, name] of [[{ resumeAgent: 'r' }, '--resume-agent'], [{ baseRun: 'r' }, '--base-run'], [{ steerOut: '/o' }, '--steer-out'], [{ coreSpecialist: true }, '--core-specialist'], [{ postPassOnly: 'r', coreSpecialist: true }, '--post-pass-only']])
    assert.throws(() => checkNoAi(opts), e => e.message.includes(`${name} needs an agent`), name);
  assert.throws(() => checkNoAi({}, { dataDescription: { starless: true } }), /starless picture from colour data/);
  for (const [opts, brief] of [[{ prepOnly: true }, colour], [{}, colour], [{}, { dataDescription: { starless: true, narrowband: true } }], [{ prepOnly: true }, { dataDescription: { starless: true } }]]) checkNoAi(opts, brief);
});

test('the stretch that suits the target wins its comparisons without anybody being asked', async () => {
  const c = withoutAiCompare('ghs-middle'), who = async (a, b) => (await c({ id: a }, { id: b })).winner;
  assert.deepEqual([await who('ghs-bold', 'ghs-middle'), await who('ghs-middle', 'ghs-calm'), await who('ghs-bold', 'ghs-calm'), await who('seti', 'ghs3'), await who('ghs3', 'mas'), await who('seti', 'mas')], ['ghs-middle', 'ghs-middle', 'tie', 'ghs3', 'ghs3', 'tie']);
  assert.equal((await withoutAiCompare('seti')({ id: 'seti' }, { id: 'ghs3' })).winner, 'seti');
  const b = (classification, method, dataDescription = {}) => ({ target: { classification }, dataDescription, processingProfile: { stretch: { method } } });
  assert.deepEqual([firstStretch(b('emission_nebula', 'seti')), firstStretch(b('reflection_nebula', 'ghs2')), firstStretch(b('planetary_nebula', 'mas')), firstStretch(b('dark_nebula'))], ['ghs-middle', 'ghs-middle', 'mas', 'seti']);
});

/** A run folder with the stretches of a contest. */
function run(name, { stretches = ['seti', 'mas', 'ghs-bold', 'ghs-middle'], cls = 'emission_nebula', data = {}, starsBlended = true, stars = true } = {}) {
  const dir = folder(name), c = n => ({ stretchedXisf: file(path.join(dir, 'run/prep/recipes', n, 'stretched.xisf'), `stretched-${n}`), quickXisf: file(path.join(dir, 'run/prep/recipes', n, 'quick.xisf'), `quick-${n}`), applied: { starsBlended } });
  const plain = stretches.filter(n => !n.startsWith('ghs-')), ghs = stretches.filter(n => n.startsWith('ghs-')), all = Object.fromEntries(stretches.map(n => [n, c(n)]));
  const tournament = stretches.length ? { candidates: { ...Object.fromEntries(plain.map(n => [n, all[n]])), ...(ghs.length ? { ghs3: all[ghs[0]] } : {}) }, ...(ghs.length ? { subRounds: { ghs3: { candidates: Object.fromEntries(ghs.map(n => [n, all[n]])) } } } : {}) } : undefined;
  const store = { runId: 'run_2026-12-22_abcd1234', baseDir: path.join(dir, 'run'), finals: [], writeFinalSelection(s) { this.finals.push(s); return s; }, finalize() {}, manifest: {} };
  return { dir, store, outputDir: path.join(dir, 'out'), prefsDir: path.join(dir, 'prefs'), targetName: 'T', brief: { target: { classification: cls }, dataDescription: data, processingProfile: {}, _inventory: { centre: [100, 100] } },
    prepResult: { tournament, views: { rgb: 'T' }, ...(stars ? { starsFile: file(path.join(dir, 'run/prep/stars_linear.xisf')) } : {}) } };
}
/** What a good picture measures, each stretch a little different; `levels` of fakes() changes it, for every picture or by what the view holds. */
const GOOD = { sky: 0.07, area: 0.3, faint: 0.12, middle: 0.2, bright: 0.5, brightest: 0.74, white: 0 }, OWN = { 'ghs-middle': 0.5, 'ghs-bold': 0.6, 'ghs-calm': 0.32, seti: 0.43, mas: 0.37 }, own = v => ({ bright: (OWN[Object.keys(OWN).find(n => String(v).includes(n))] ?? 0.5) * (/bold look|\+bolder/.test(v) ? 1.25 : 1) });
function fakes({ levels = {}, failed = [], off = [], starsBlended = true, brokenOpen = null, brokenCurve = false } = {}) {
  const views = new Map(), finished = [];
  return { views, finished, evaluateDefects: async () => [], levels: async (_c, id) => { if (levels === 'broken') throw new Error('no scan'); return { ...GOOD, ...own(views.get(id)), ...(typeof levels === 'function' ? levels(views.get(id)) : levels) }; }, finishWith: async (_c, o) => { finished.push([o.finish.kind, o.view, o.starsFile && path.basename(o.starsFile)]); const add = x => views.set(o.view, `${views.get(o.view)}+${x}`), starsOnly = / stars$/.test(o.finish.kind);
    if (!starsOnly) add(o.finish.kind); else if (o.finish.measured) add('bold look'); await o.onStarless?.(); if (starsOnly && o.finish.steps.length) add('stars'); return { failed, starsBlended: starsBlended && !!o.starsFile, off }; },
    ops: { open: async (_c, f, id) => { if (brokenOpen?.test(f)) throw new Error('cannot open'); views.set(id, fs.readFileSync(f, 'utf8')); }, close: async (_c, id) => { views.delete(id); }, curves: async (_c, id, which) => { if (brokenCurve) throw new Error('curve failed'); views.set(id, `${views.get(id)}+${which}`); }, dims: async () => ({ w: 2000, h: 1500 }), save: async (_c, id, f) => { file(f, views.get(id) ?? `view ${id}`); }, overview: async (_c, id, f) => { file(f, id); }, crop: async (_c, id, f) => { file(f, id); } } };
}
const build = (r, f, more = {}) => buildFixedPictures({}, { ...r, first: 'ghs-middle', configPath: '/c.json', evaluateDefects: f.evaluateDefects, ops: f.ops, levels: f.levels, finishWith: f.finishWith, ...more });

test('every stretch becomes a finished picture, the one that suits the target first, and nobody ranks them', async () => {
  const r = run('all'), f = fakes(), out = await build(r, f), rec = JSON.parse(fs.readFileSync(out.finalistsJson, 'utf8'));
  assert.deepEqual(rec.finalists.map(x => [x.label, x.how]), [['A', 'fixed finish (ghs-middle)'], ['B', 'fixed finish (ghs-bold)'], ['C', 'fixed finish (seti)'], ['D', 'fixed finish (mas)']], 'the bold stretch is there: no bolder copy');
  assert.deepEqual([rec.criticPick, rec.noAi, rec.verdicts, rec.ranking, rec.runId, rec.configPath], [null, true, [], [], r.store.runId, '/c.json']); assert.equal(fs.readFileSync(rec.finalists[0].xisf, 'utf8'), 'stretched-ghs-middle+emission');
  assert.deepEqual(rec.finalists.map(x => [x.stretch, x.finished])[0], ['ghs-middle', true]);
  for (const x of rec.finalists) for (const p of [x.xisf, x.png, x.jpg.full, x.jpg.core, x.jpg.edge, x.thumb]) assert.ok(fs.existsSync(p), p); assert.equal(f.views.size, 0); assert.deepEqual(new Set(f.finished.map(x => x[2])), new Set(['stars_linear.xisf']));
  assert.deepEqual(Object.keys(allStretches(r.prepResult.tournament)).sort(), ['ghs-bold', 'ghs-middle', 'mas', 'seti']); assert.deepEqual(Object.keys(allStretches({ candidates: { ghs3: {}, seti: {} } })), ['ghs3', 'seti']);
});

test('the label says what is missing or went wrong', async () => {
  const how = async (name, r, f) => (await build(run(name, { stretches: ['ghs-middle'], ...r }), fakes(f))).finalists[0].how, views = async v => { const r = run('views', { stretches: ['ghs-middle'] }); Object.assign(r.prepResult.views, v); return (await build(r, fakes())).finalists[0].how; };
  assert.equal(await views({ l: 'L', ha: 'H' }), 'fixed finish (ghs-middle), L not used, Ha not used');
  const h = run('ha', { stretches: ['ghs-middle'] }), hf = fakes(); h.prepResult.views.ha = 'H'; h.brief._haMixed = { used: true }; assert.deepEqual((await build(h, hf)).finalists.map(x => x.how), ['fixed finish (ghs-middle)', 'bolder version of A'], 'used: nothing to say'); assert.equal(await how('l1', { stars: false }), 'fixed finish (ghs-middle), no stars');
  assert.equal(await how('l2', {}, { failed: ['run_nxt'] }), 'fixed finish (ghs-middle), failed: run_nxt'); assert.equal(await how('l7', {}, { levels: 'broken' }), 'fixed finish (ghs-middle)', 'a picture that cannot be measured is shown');
});

test('burnt-out and failed pictures are not offered; the log and the record say which and why', async () => {
  const f = fakes({ levels: v => (/bold look/.test(v) ? {} : /ghs-bold/.test(v) ? { white: 0.03, brightest: 0.98 } : /mas/.test(v) ? { sky: 0.01 } : {}) }), out = await build(run('bad'), f), rec = JSON.parse(fs.readFileSync(out.finalistsJson, 'utf8'));
  assert.deepEqual(rec.finalists.map(x => [x.label, x.how]), [['A', 'fixed finish (ghs-middle)'], ['B', 'fixed finish (seti)'], ['C', 'bolder version of A']]); assert.equal(rec.notOffered.length, 2); assert.match(rec.notOffered[0], /^ghs-bold: burnt out/); assert.match(rec.notOffered[1], /^mas: sky much too dark/); assert.equal(rec.leftOut, undefined, 'nothing went wrong'); assert.equal(f.views.size, 0);
});

test('when the first one is burnt out, A comes from the next', async () => {
  const out = await build(run('bad2'), fakes({ levels: v => (/ghs-middle/.test(v) ? { white: 0.03 } : {}) })); assert.deepEqual(out.finalists.map(x => x.how), ['fixed finish (ghs-bold)', 'fixed finish (seti)', 'fixed finish (mas)']);
  const over = await build(run('bad3', { stretches: ['ghs-middle', 'seti'] }), fakes({ levels: v => (/bold look/.test(v) ? { white: 0.03 } : {}) })); assert.equal(over.finalists.length, 2); assert.match(over.notOffered[0], /^bolder version of A: burnt out/);
});

// M42, 2026-12-27: the core of its MAS stretch was burnt white; the tone step pulled it under the limit and the check after it found nothing, but white and flat it stayed.
test('a nebula whose stretch is burnt out already is not finished: the steps would only pull it below the limit', async () => {
  const raw = more => v => (/^stretched-mas$/.test(v) ? { white: 0.004, brightest: 0.94, ...more } : {}), f = fakes({ levels: raw() }), out = await build(run('raw1'), f); assert.deepEqual(out.finalists.map(x => x.how), ['fixed finish (ghs-middle)', 'fixed finish (ghs-bold)', 'fixed finish (seti)']); assert.match(out.notOffered[0], /^mas: burnt out/); assert.equal(f.finished.length, 3, 'no time spent on it'); assert.equal(f.views.size, 0);
  assert.match((await build(run('raw2'), fakes({ levels: raw({ sky: 0.3 }) }))).notOffered[0], /^mas: burnt out/, 'also behind a sky that is further off'); assert.equal((await build(run('raw3'), fakes({ levels: v => (/^stretched-mas$/.test(v) ? { sky: 0.3, bright: 0.2 } : {}) }))).finalists.length, 4, 'sky and dim parts are what the steps repair');
  const all = await build(run('raw4', { stretches: ['ghs-middle'] }), fakes({ levels: v => (/^stretched-ghs-middle$/.test(v) ? { white: 0.02 } : {}) })); assert.match(all.finalists[0].how, /^fixed finish \(ghs-middle\), burnt out/, 'when there is nothing else it is shown and says so');
  assert.equal((await build(run('raw5', { cls: 'galaxy_spiral' }), fakes({ levels: v => (/^stretched-mas$/.test(v) ? { white: 0.4, brightest: 0.99 } : {}) }))).finalists.length, 5, 'a galaxy is judged after its finish, as before');
});

test('when none is good, the least bad one is shown with its fault, so nobody ends without a picture', async () => {
  const sky = { 'ghs-middle': 0.02, 'ghs-bold': 0.005, seti: 0.036, mas: 0.01 }, out = await build(run('bad4'), fakes({ levels: v => (/bold look/.test(v) ? { sky: 0.03 } : { sky: Object.entries(sky).find(([n]) => v.includes(n))[1] }) }));
  assert.deepEqual(out.finalists.map(x => x.how), ['fixed finish (seti), sky much too dark']); assert.equal(out.notOffered.length, 4);
});

test('a kind without a list is only stretched, and its label says so', async () => {
  const r = run('kind', { cls: 'planetary_nebula', stretches: ['seti', 'mas'] }), f = fakes(), out = await build(r, f, { first: 'seti' });
  assert.deepEqual(out.finalists.map(x => x.how), ['stretched only (seti)', 'stretched only (mas)']); assert.equal(fs.readFileSync(out.finalists[0].xisf, 'utf8'), 'quick-seti'); assert.deepEqual(f.finished, []);
  assert.equal((await build(run('kind2', { cls: 'planetary_nebula', stretches: ['seti'], starsBlended: false }), fakes(), { first: 'seti' })).finalists[0].how, 'stretched only (seti), no stars');
});

test('without any stretch from the contest the plain one is finished and shown alone', async () => {
  const r = run('plain', { stretches: [] }), f = fakes(), out = await build(r, f); assert.deepEqual(out.finalists.map(x => [x.label, x.how]), [['A', 'fixed finish (plain stretch)'], ['B', 'bolder version of A']]); assert.equal(fs.readFileSync(out.finalists[0].xisf, 'utf8'), 'view T+emission');
  const g = fakes(), o = await build(run('plain2', { stretches: [], cls: 'dark_nebula' }), g); assert.equal(o.finalists[0].how, 'stretched only (plain stretch)'); assert.equal(g.finished[0][2], 'stars_linear.xisf');
});

test('a picture that cannot be made is left out; when none can, the run fails', async () => {
  const out = await build(run('broken'), fakes({ brokenOpen: /ghs-middle/ })); assert.deepEqual(out.finalists.map(x => [x.label, x.how]), [['A', 'fixed finish (ghs-bold)'], ['B', 'fixed finish (seti)'], ['C', 'fixed finish (mas)']]);
  const f = fakes({ brokenOpen: /./ }); await assert.rejects(build(run('broken2'), f), /no picture could be made.*cannot open/); assert.equal(f.views.size, 0);
});

test('the last picture of a galaxy is a bolder version of A: the curve goes on A without its stars, which come back after it', async () => {
  const r = run('bolder', { cls: 'galaxy_spiral' }), f = fakes(), out = await build(r, f), last = out.finalists.at(-1); assert.equal(out.finalists.length, 5, 'also beside the bold stretch');
  assert.equal(fs.readFileSync(last.xisf, 'utf8'), 'stretched-ghs-middle+galaxy+bolder+stars'); assert.deepEqual(f.finished.at(-1), ['galaxy stars', 'T_fin_E', 'stars_linear.xisf']);
  assert.deepEqual([last.stretch, last.finished], ['ghs-middle', true]); assert.deepEqual([out.leftOut, f.views.size], [[], 0]);
  const bare = await build(run('bolder3', { stretches: ['ghs-middle'], stars: false }), fakes()); assert.equal(bare.finalists[1].how, 'bolder version of A, no stars');
  const bad = fakes({ brokenCurve: true }), o = await build(run('bolder4', { cls: 'galaxy_spiral', stretches: ['ghs-middle'] }), bad); assert.deepEqual([o.finalists.map(x => x.label), o.leftOut, bad.views.size], [['A'], ['bolder version of A: curve failed'], 0]);
});

test('a nebula gets a bolder copy only when the bold stretch gave no picture: its own steps, towards the bold look, without a curve', async () => {
  const f = fakes({ brokenCurve: true }), out = await build(run('bold1', { stretches: ['ghs-middle', 'seti'] }), f), last = out.finalists.at(-1); assert.deepEqual(out.finalists.map(x => x.how), ['fixed finish (ghs-middle)', 'fixed finish (seti)', 'bolder version of A']); assert.equal(fs.readFileSync(last.xisf, 'utf8'), 'stretched-ghs-middle+emission+bold look+stars');
  const burnt = await build(run('bold2'), fakes({ levels: v => (/ghs-bold/.test(v) ? { white: 0.03 } : {}) })); assert.equal(burnt.finalists.at(-1).how, 'bolder version of A', 'the bold stretch was made, but is no good');
});

test('a nebula as good as the same as another is not offered, and what is still off its goals is told', async () => {
  const f = fakes({ levels: v => (/seti|mas/.test(v) ? { bright: 0.52 } : {}), off: [{ what: 'grain', is: 0.002, wanted: 0.001 }] }), out = await build(run('twins'), f); assert.deepEqual(out.finalists.map(x => x.how), ['fixed finish (ghs-middle)', 'fixed finish (ghs-bold)']); assert.deepEqual(out.notOffered, ['seti: as good as the same as A', 'mas: as good as the same as A']);
  assert.deepEqual(out.finalists[0].offGoals, ['grain']); assert.equal(out.finalists[0].levels, undefined, 'the levels stay out of the record'); const g = await build(run('twins2', { cls: 'galaxy_spiral' }), fakes({ levels: { bright: 0.5 } })); assert.equal(g.finalists.length, 5, 'a galaxy keeps all its pictures');
});

test('a starless narrowband picture gets the RGB stars at the end, each on its own starless file', async () => {
  const put = [], addStars = async (starless, base) => { put.push(path.basename(starless)); file(`${base}.xisf`, `${fs.readFileSync(starless, 'utf8')}+stars`); return {}; }; addStars.registration = () => '/reg.xisf';
  const r = run('hoo', { stretches: ['seti', 'mas'], data: { narrowband: true, starless: true, workflow: 'HOO' }, starsBlended: false, stars: false }); r.prepResult.views.ha = 'FILTER_Ha';
  const out = await build(r, fakes({ starsBlended: false }), { first: 'seti', addStars }), rec = JSON.parse(fs.readFileSync(out.finalistsJson, 'utf8'));
  assert.deepEqual(rec.finalists.map(x => x.how), ['fixed finish (seti)', 'fixed finish (mas)', 'bolder version of A']); assert.equal(fs.readFileSync(rec.finalists[0].xisf, 'utf8'), 'stretched-seti+hoo+stars'); assert.equal(fs.readFileSync(rec.finalists[2].xisf, 'utf8'), 'stretched-seti+hoo+bold look+stars+stars');
  assert.deepEqual(put, ['A', 'B', 'C'].map(l => `T_abcd1234_finalist_${l}_starless.xisf`)); assert.equal(rec.starsReg, '/reg.xisf');
});

test('A is exported; what was there before is kept', () => {
  const out = folder('export'), base = path.join(out, 'T_giga'), first = { xisf: file(path.join(out, 'a.xisf')), png: file(path.join(out, 'a.png')), jpg: { full: file(path.join(out, 'a_full.jpg')) } };
  file(`${base}.xisf`, 'old'); file(`${base}.png`, 'old'); file(`${base}_RGBstars.xisf`, 'old stars'); const r = exportFirst({ outputDir: out, targetName: 'T', first });
  assert.equal(r.xisf, `${base}.xisf`); assert.equal(fs.readFileSync(`${base}.xisf`, 'utf8'), 'a.xisf'); assert.equal(fs.readFileSync(`${base}.png`, 'utf8'), 'a.png'); assert.equal(fs.existsSync(`${base}.jpg`), false);   // a later pick renews only these two
  assert.equal(fs.readFileSync(`${base}_previous.xisf`, 'utf8'), 'old');
  assert.equal(fs.readFileSync(`${base}_RGBstars_previous.xisf`, 'utf8'), 'old stars'); assert.equal(fs.existsSync(`${base}_RGBstars.xisf`), false);
  exportFirst({ outputDir: out, targetName: 'T', first: { ...first, starlessXisf: file(path.join(out, 'a_starless.xisf')) } }); assert.equal(fs.readFileSync(`${base}_RGBstars.xisf`, 'utf8'), 'a.xisf'); assert.equal(fs.readFileSync(`${base}_RGBstars.jpg`, 'utf8'), 'a_full.jpg');
  assert.equal(fs.readFileSync(`${base}_previous.xisf`, 'utf8'), 'old'); assert.equal(fs.readdirSync(out).filter(f => /^T_giga_previous.*\.xisf$/.test(f)).length, 2); assert.equal(setAsidePrevious(path.join(out, 'none')), null);
});

test('the end of such a run: a summary, the page knows it, no entry among the agents', async () => {
  const r = run('end', { stretches: ['ghs-middle'] }), f = fakes(), lines = [], ctx = { listImages: async () => [], pjsr: async () => ({ status: 'ok', outputs: {} }) };
  await finishWithoutAi({ ctx, ...r, opts: { keepWindows: true }, configPath: '/c.json', first: 'ghs-middle', startWindowIds: [], startedAt: Date.now() - 5000, log: x => lines.push(x), parts: { evaluateDefects: f.evaluateDefects, ops: f.ops, levels: f.levels, finishWith: f.finishWith } });
  const s = JSON.parse(fs.readFileSync(path.join(r.store.baseDir, 'run-summary.json'), 'utf8')); assert.deepEqual([s.status, s.agentRuns, s.finalVariant], ['finished', [], 'A']); assert.ok(s.elapsedMs >= 5000);
  const index = fs.readFileSync(path.join(r.prefsDir, 'runs.jsonl'), 'utf8'); assert.match(index, /run_2026-12-22_abcd1234/); assert.equal(r.store.finals[0].variant_id, 'A'); assert.ok(fs.existsSync(path.join(r.outputDir, 'T_giga.xisf')));
  assert.ok(lines.some(l => l.includes('localhost:3847/finalists'))); assert.ok(lines.some(l => l.includes(`--run ${r.store.runId} --pick A`)));
  assert.doesNotMatch(fs.readFileSync(new URL('../agents/llm/run/without-ai.mjs', import.meta.url), 'utf8'), /recordOutcomes|appendPickRecords/);
});

test('runs with and without AI are counted apart when old ones are removed', () => {
  const runsDir = folder('runs'), names = [];
  for (let i = 0; i < 8; i++) { const n = `run_2026-01-0${i + 1}_${i % 2 ? 'free' : 'paid'}${i}`; names.push(n); file(path.join(runsDir, n, 'brief.json'), JSON.stringify(i % 2 ? { noAi: true } : {})); fs.utimesSync(path.join(runsDir, n), new Date(2026, 0, i + 1), new Date(2026, 0, i + 1)); }
  assert.deepEqual(cleanOldRuns({ runsDir, keep: 3, log: () => {} }).map(d => d.name).sort(), [names[0], names[1]]);
});

test('the gradient without AI: the stored solution, else the edge check and a correction that is not stored', async () => {
  const go = async ({ has = false, cls, graxpert = true, edge = false } = {}) => { const did = [], asked = []; await off(() => correctGradient({ ctx: { listImages: async () => [] }, config: { files: {} }, brief: cls ? { target: { classification: cls } } : {}, store: { baseDir: folder('grad') }, models: {}, recordAgent: () => { throw new Error('no agent here'); } }, { targetName: 'T', hasL: true },
    { getStats: async () => ({}), gradientHash: (_f, _s, o) => { asked.push(o); return 'hash0123456789'; }, hasGradientSolution: () => has, replayGradientSolution: async () => { did.push('replay'); }, saveGradientSolution: async () => { did.push('save'); }, graxpertAvailable: () => graxpert, autoEdgeGraxpert: async (_c, v) => { did.push(`edge ${v}`); return { viewId: v, applied: edge }; }, runGC: async (_c, v) => { did.push(`plain ${v}`); }, levelGalaxySky: async (_c, v) => { did.push(`level ${v}`); return { viewId: v, applied: true }; } })); return { did, asked: asked[0] }; };
  const edges = ['edge T', 'edge FILTER_L'], plain = ['plain T', 'plain FILTER_L'];
  assert.deepEqual((await go({ has: true })).did, ['replay']); assert.deepEqual((await go()).did, [...edges, ...plain]);
  assert.deepEqual((await go({ cls: 'galaxy_spiral' })).did, [...edges, 'level T', 'level FILTER_L'], 'a galaxy: its sky is levelled');
  assert.deepEqual((await go({ cls: 'emission_nebula' })).did, [...edges, ...plain], 'a nebula stays as it is');
  assert.deepEqual((await go({ cls: 'galaxy_spiral', graxpert: false })).did, plain, 'no GraXpert');
  assert.deepEqual((await go({ cls: 'galaxy_spiral', edge: true })).did, [...edges, ...plain], 'GraXpert was already used against an edge band');
  // a solution an agent stored for a galaxy before it knew about patchy skies is not used again; everything else keeps its key
  assert.deepEqual((await go({ cls: 'galaxy_spiral' })).asked, { graxpert: true, galaxySky: true }); assert.deepEqual((await go({ cls: 'emission_nebula' })).asked, { graxpert: true }); assert.equal((await go({ cls: 'galaxy_spiral', graxpert: false })).asked, null);
});

test('the switch goes on to the preparation of the RGB stars', () => {
  assert.ok(starPrepArgs({ configPath: 'c', noAi: true }).includes('--no-ai')); assert.ok(!starPrepArgs({ configPath: 'c' }).includes('--no-ai'));
  const seen = [], out = path.join(folder('st'), 'x'), plan = noAi => ({ stars: { rgbConfig: '/c.json', ref: '/ha.xisf', peak: 0.88, satPasses: 2, noAi } }), start = (_bin, args) => { seen.push(args); file(`${out}.xisf`); };
  addRgbStars(plan(true), '/s.xisf', out, () => {}, start); addRgbStars(plan(false), '/s.xisf', out, () => {}, start); assert.deepEqual(seen.map(a => a.includes('--no-ai')), [true, false]);
  assert.match(fs.readFileSync(new URL('../scripts/add-rgb-stars.mjs', import.meta.url), 'utf8'), /starPrepArgs\(\{ configPath: cfgPath, noAi: args\.includes\('--no-ai'\) \}\)/);
});
