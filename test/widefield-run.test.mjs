import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { panel, chain } from './widefield-sky.mjs';
import { readXisf, readXisfHeader, writeXisf } from '../agents/ops/mosaic.mjs';
import { readPlan, buildWidefield, draftWidefield, finishWidefield, runConfig, planFiles, coarsest, sidewaysStretch } from '../agents/ops/widefield-run.mjs';
import { readPicture } from '../agents/ops/finish-field.mjs';

const SOLVED = '<Property id="PCL:AstrometricSolution:ProjectionSystem" type="String">Gnomonic</Property>';
const save = (f, p, extra = SOLVED) => { fs.mkdirSync(path.dirname(f), { recursive: true }); writeXisf(f, p.W, p.H, 3, p.ch, extra); };
const made = []; test.after(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })));   // 27 MB of images each
/** A folder with panel masters, a plan, and stand-ins for everything PixInsight does. */
function bench({ panels = chain().slice(0, 3), plan = {}, more = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'widefield-')), out = path.join(dir, 'out'), calls = [], byId = Object.fromEntries(panels.map(p => [p.id, p]));
  made.push(dir);
  for (const p of panels) save(path.join(dir, `${p.id}.xisf`), p);
  const file = path.join(dir, 'plan.json'), set = (x = {}) => fs.writeFileSync(file, JSON.stringify({ name: 'Test_Mosaic', outDir: 'out', scale: 90, panels: panels.map(p => ({ id: p.id, master: `${p.id}.xisf`, filterSet: 'Set', ...(more[p.id] || {}) })), ...plan, ...x })); set();
  const idOf = f => path.basename(f, '.xisf').replace(/\.part$/, '');
  const tools = {
    prepare: async (_c, p, to) => { calls.push(`prepare ${p.id}`); fs.copyFileSync(p.master, to); },
    look: async (_c, f) => { calls.push(`look ${idOf(f)}`); const p = byId[idOf(f)]; return { W: p.W, H: p.H, edges: p.edges, scale: 90.2 }; },
    grid: async (_c, f, points) => { calls.push(`grid ${idOf(f)}`); return points.map(byId[idOf(f)].pixelOf); },
    solve: async (_c, { input, output }) => { calls.push('solve'); const i = readXisf(input), N = i.W * i.H; writeXisf(output, i.W, i.H, 3, [0, 1, 2].map(c => i.data.subarray(c * N, (c + 1) * N)), SOLVED); return { solved: true, centre: [290, 10], solvedScale: 90 }; },
    split: async (_c, { input, outDir }) => { calls.push('split'); const p = readPicture(input); fs.mkdirSync(outDir, { recursive: true }); const lim = p.ch.map(a => a.map(v => Math.min(v, 0.2))); writeXisf(path.join(outDir, 'starless.xisf'), p.W, p.H, 3, lim); writeXisf(path.join(outDir, 'stars.xisf'), p.W, p.H, 3, p.ch.map((a, c) => a.map((v, k) => 1 - (1 - v) / (1 - lim[c][k])))); },
  };
  let sessions = 0; const session = async (fn) => { sessions++; return fn({}); };
  return { dir, out, file, set, calls, tools, opts: { session, tools, curves: () => ({}), log: () => {} }, sessions: () => sessions, at: n => path.join(out, n) };
}
const curves = () => ({});

// ---------- the plan ----------
test('plan: defaults, paths beside the plan file', () => {
  const b = bench(), p = readPlan(b.file, { curves }); assert.equal(p.projection, 'plate-carree'); assert.equal(p.reference, null); assert.equal(p.outDir, b.out); assert.equal(p.panels[0].match, 'per-channel'); assert.equal(p.panels[0].master, path.join(b.dir, 'A.xisf')); assert.equal(p.panels[0].prepared, false); assert.equal(p.panels[0].denoise, null);
});

test('plan: every fault is named, in one message', () => {
  const b = bench(); save(path.join(b.dir, 'raw.xisf'), panel('R', 30, 0), ''); writeXisf(path.join(b.dir, 'mono.xisf'), 4, 4, 1, [new Float32Array(16)], SOLVED); let said;
  b.set({ projection: 'curved', scale: -3, reference: 'Z', name: 'bad name', colour: 1, panels: [{ id: 'A', master: 'A.xisf', filterSet: 'Set' }, { id: 'A', master: 'gone.xisf', filterSet: 'Set' }, { id: 'R', master: 'raw.xisf' }, { id: 'M', master: 'mono.xisf', filterSet: 'Nope', match: 'both', denoise: { amount: 7 } }] });
  try { readPlan(b.file, { curves: (p) => { if (p.filterSet === 'Nope') throw new Error('no curve Nope R'); return {}; } }); } catch (e) { said = e.message; }
  for (const w of [/projection/, /scale/, /reference Z/, /name "bad name"/, /"colour"/, /two panels.*A/, /gone\.xisf/, /R: .*crop-solve/, /R: .*filterSet/, /M: .*3 channels|M: .*colour/, /no curve Nope R/, /match/, /denoise/]) assert.match(said, w);
  assert.throws(() => readPlan(path.join(b.dir, 'nothing.json')), /no plan/); fs.writeFileSync(b.file, '{ "name": '); assert.throws(() => readPlan(b.file), /not valid JSON/);
  b.set({ panels: [{ id: 'A', master: 'A.xisf', filterSet: 'Set' }] }); assert.throws(() => readPlan(b.file, { curves }), /at least two panels/);
});

test('plan: a master that the command itself would write is refused', () => {
  const b = bench(); save(b.at('Test_Mosaic_linear.xisf'), panel('A', 30, 0)); b.set({ panels: [{ id: 'A', master: 'out/Test_Mosaic_linear.xisf', filterSet: 'Set' }, { id: 'B', master: 'B.xisf', filterSet: 'Set' }] });
  assert.throws(() => readPlan(b.file, { curves }), /own output/);
});

// ---------- the mosaic ----------
test('build: panels prepared, joined, solved, filled, config and report written', async () => {
  const b = bench(), r = await buildWidefield(b.file, b.opts); assert.equal(r.solved, true); assert.equal(r.reference, 'B'); assert.equal(b.sessions(), 1);
  assert.deepEqual(b.calls.filter(c => c.startsWith('prepare')), ['prepare A', 'prepare B', 'prepare C']); assert.equal(b.calls.at(-1), 'solve');
  const lin = readPicture(b.at('Test_Mosaic_linear.xisf')), full = readPicture(b.at('Test_Mosaic_filled.xisf')), cov = readXisf(b.at('Test_Mosaic_coverage.xisf')); assert.equal(cov.C, 1); assert.equal(lin.W, r.W);
  let empty = 0; for (let k = 0; k < cov.data.length; k++) if (cov.data[k]) assert.equal(full.ch[1][k], lin.ch[1][k]); else { empty++; assert.ok(full.ch[1][k] > 0); assert.equal(lin.ch[1][k], 0); } assert.ok(empty > 1000);
  for (const f of ['linear', 'filled']) assert.match(readXisfHeader(b.at(`Test_Mosaic_${f}.xisf`)), /PCL:AstrometricSolution/);
  assert.ok(fs.existsSync(b.at('Test_Mosaic_preview.png'))); const c = JSON.parse(fs.readFileSync(b.at('Test_Mosaic_config.json'))); assert.equal(c.files.RGB, b.at('Test_Mosaic_filled.xisf')); assert.equal(c.spcc.precalibrated, true);
  assert.equal(r.panels.find(p => p.id === 'A').to, 'B'); assert.match(r.next, /giga-run.*Test_Mosaic_config\.json/); assert.ok(!fs.readdirSync(b.out).some(f => f.includes('.part')));
});

test('build again: nothing changed, nothing done; a changed panel is prepared again, and only that one', async () => {
  const b = bench(); await buildWidefield(b.file, b.opts); b.calls.length = 0; const again = await buildWidefield(b.file, b.opts); assert.deepEqual(b.calls, []); assert.equal(again.reused, true); assert.equal(b.sessions(), 1);
  const m = path.join(b.dir, 'B.xisf'), was = fs.statSync(m), q = panel('B', 35.5, 0.6, { seed: 99, tilt: 8, gain: [0.7, 0.8, 0.9] }); save(m, q); fs.utimesSync(m, was.atime, was.mtime);   // same name, size and date
  const kept = fs.readFileSync(b.at('Test_Mosaic_linear.xisf')); await assert.rejects(buildWidefield(b.file, b.opts), /--force/); assert.ok(kept.equals(fs.readFileSync(b.at('Test_Mosaic_linear.xisf')))); assert.deepEqual(b.calls, []);
  await buildWidefield(b.file, { ...b.opts, force: true }); assert.deepEqual(b.calls.filter(c => c.startsWith('prepare')), ['prepare B']); assert.ok(!kept.equals(fs.readFileSync(b.at('Test_Mosaic_linear.xisf'))));
});

test('a changed panel setting prepares that panel again', async () => {
  const b = bench(); await buildWidefield(b.file, b.opts); b.calls.length = 0;
  b.set({ panels: ['A', 'B', 'C'].map(id => ({ id, master: `${id}.xisf`, filterSet: 'Set', ...(id === 'C' ? { denoise: { amount: 0.75 } } : {}) })) }); await buildWidefield(b.file, { ...b.opts, force: true }); assert.deepEqual(b.calls.filter(c => c.startsWith('prepare')), ['prepare C']);
});

test('prepared panels are used as they are', async () => { const b = bench({ more: { A: { prepared: true, filterSet: undefined } } }); await buildWidefield(b.file, b.opts); assert.deepEqual(b.calls.filter(c => c.startsWith('prepare')), ['prepare B', 'prepare C']); });

test('a panel that fails stops the command, by name, and leaves no mosaic', async () => {
  const b = bench(), bad = { ...b.tools, prepare: async (c, p, to) => { if (p.id === 'B') { fs.writeFileSync(to, 'half'); throw new Error('SPCC found no stars'); } return b.tools.prepare(c, p, to); } };
  await assert.rejects(buildWidefield(b.file, { ...b.opts, tools: bad }), /panel B: SPCC found no stars/); assert.ok(!fs.existsSync(b.at('Test_Mosaic_linear.xisf')));
  b.calls.length = 0; await buildWidefield(b.file, b.opts); assert.deepEqual(b.calls.filter(c => c.startsWith('prepare')), ['prepare B', 'prepare C'], 'A is kept, half of B is not');
});

test('a file of the same name that the command did not make is never replaced', async () => {
  const b = bench(); save(b.at('Test_Mosaic_filled.xisf'), panel('X', 1, 1)); for (const force of [false, true]) await assert.rejects(buildWidefield(b.file, { ...b.opts, force }), /was not made by this command/); assert.deepEqual(b.calls, []);
});

test('nothing that was in the output folder before is deleted or replaced', async () => {
  const mine = { 'work/notes.txt': 'mine', 'panels/A.xisf': 'my panel', 'Test_Mosaic_config.json': '{"mine":1}', 'finish/work/x.txt': 'mine too' };
  const b = bench(), put = (n) => { fs.mkdirSync(path.dirname(b.at(n)), { recursive: true }); fs.writeFileSync(b.at(n), mine[n]); }; Object.keys(mine).forEach(put); const intact = () => Object.keys(mine).filter(n => fs.existsSync(b.at(n))).forEach(n => assert.equal(fs.readFileSync(b.at(n), 'utf8'), mine[n], n));
  await draftWidefield(b.file, b.opts); intact(); await assert.rejects(buildWidefield(b.file, { ...b.opts, force: true }), /Test_Mosaic_config\.json was not made by this command/); fs.rmSync(b.at('Test_Mosaic_config.json')); await assert.rejects(buildWidefield(b.file, { ...b.opts, force: true }), /panels\/A\.xisf was not made by this command/); intact(); assert.deepEqual(b.calls.filter(c => c.startsWith('prepare')), []);
  fs.rmSync(b.at('panels/A.xisf')); await buildWidefield(b.file, b.opts); const f = path.join(b.dir, 'r.xisf'); fs.copyFileSync(b.at('Test_Mosaic_filled.xisf'), f); await finishWidefield(b.file, f, b.opts).catch(() => {}); assert.ok(fs.existsSync(b.at('work/notes.txt')) && fs.existsSync(b.at('finish/work/x.txt')));
  assert.deepEqual(fs.readdirSync(b.out).filter(n => /^\./.test(n)), [], 'no work folder is left');
});

test('a failed run leaves no work folder; paths with spaces are quoted in the next command', async () => {
  const b = bench({ plan: { outDir: 'my out' } }), at = path.join(b.dir, 'my out'); await assert.rejects(buildWidefield(b.file, { ...b.opts, tools: { ...b.tools, grid: async () => { throw new Error('gone'); } } }), /gone/); assert.deepEqual(fs.readdirSync(at), ['panels']); assert.match((await buildWidefield(b.file, b.opts)).next, /--config '.*my out\/Test_Mosaic_config\.json'/);
});

test('an unsolved mosaic is kept and reported, without a config; the next run tries again', async () => {
  const b = bench(), tools = { ...b.tools, solve: async (_c, { input, output }) => { b.calls.push('solve'); fs.copyFileSync(input, output); return { solved: false, error: 'no match' }; } }, r = await buildWidefield(b.file, { ...b.opts, tools });
  assert.equal(r.solved, false); assert.match(r.next, /crop-solve/); assert.ok(fs.existsSync(b.at('Test_Mosaic_linear.xisf'))); assert.ok(!fs.existsSync(b.at('Test_Mosaic_config.json'))); assert.equal(b.calls.filter(c => c === 'solve').length, 2, 'without hints, then with the known centre');
  assert.equal((await buildWidefield(b.file, b.opts)).solved, true); assert.ok(fs.existsSync(b.at('Test_Mosaic_config.json')));
});

test('scale: the coarsest panel, rounded, unless the plan says', async () => { const b = bench({ plan: { scale: undefined } }); assert.equal((await buildWidefield(b.file, b.opts)).scale, 90); assert.equal(coarsest([{ pixelScale: 1.2 }, { pixelScale: 2.37 }]), 2.4); });

test('the run config is the approved one, with these files', () => {
  const plan = { name: 'M', outDir: '/x', scale: 72, projection: 'plate-carree', panels: [{ id: 'A' }, { id: 'B' }] }, c = runConfig(plan, planFiles(plan));
  assert.deepEqual(Object.keys(c.files).sort(), ['RGB', 'autoCropBorder', 'outputDir', 'pixelScale', 'targetName']); assert.equal(c.files.autoCropBorder, false); assert.equal(c.files.pixelScale, 72); assert.equal(c.files.targetName, 'M'); assert.equal(c.decisionMode, undefined);
  assert.equal(c.spcc.precalibrated, true); assert.deepEqual(c.models.giga_orchestrator, { model: 'sonnet', effort: 'medium', fallbackModel: 'haiku', maxTurns: 100 }); assert.deepEqual(c.models.aesthetic_critic, { model: 'sonnet' });
});

test('what was matched is told in words, and a config that went missing is written again', async () => {
  const b = bench(), said = [], opts = { ...b.opts, log: m => said.push(m) }; await buildWidefield(b.file, opts); const t = said.join('\n'); assert.match(t, /A -> B: \d+ blocks, gain [\d.]+ [\d.]+ [\d.]+/); assert.match(t, /B: reference/);
  fs.rmSync(b.at('Test_Mosaic_config.json')); await buildWidefield(b.file, b.opts); assert.ok(fs.existsSync(b.at('Test_Mosaic_config.json')));
  said.length = 0; await draftWidefield(b.file, opts); assert.match(said.join('\n'), /square degrees: A \d+, B \d+, C \d+, all \d+; shared: A\+B \d+, B\+C \d+/);
});

test('plate carree away from the Milky Way: the sideways stretch is named, with the projection to use instead', async () => {
  assert.equal(sidewaysStretch({ projection: 'plate-carree', B0: 0.03 }), null); assert.equal(sidewaysStretch({ projection: 'gnomonic', B0: 0.7 }), null); assert.match(sidewaysStretch({ projection: 'plate-carree', B0: 40.9 * Math.PI / 180 }), /32 % .*41.*gnomonic/);
  const b = bench({ panels: [panel('A', 30, 41), panel('B', 35, 41, { seed: 2 })] }), said = [], r = await buildWidefield(b.file, { ...b.opts, log: m => said.push(m) }); assert.match(r.warning, /gnomonic/); assert.match(said.join('\n'), /sideways/);
  said.length = 0; await draftWidefield(b.file, { ...b.opts, log: m => said.push(m) }); assert.match(said.join('\n'), /sideways/);
});

// ---------- draft ----------
test('draft: both projections, no panel prepared, the shared sky measured', async () => {
  const b = bench(), r = await draftWidefield(b.file, b.opts); assert.deepEqual(b.calls.filter(c => /prepare|solve/.test(c)), []); assert.deepEqual(r.pictures.map(p => path.basename(p)), ['Test_Mosaic_draft_plate-carree.png', 'Test_Mosaic_draft_gnomonic.png']); r.pictures.forEach(p => assert.ok(fs.statSync(p).size > 1000));
  const area = Object.fromEntries(r.areas.map(a => [a.panels.join('+'), a.deg2])); assert.ok(Math.abs(area.A - 80) < 1.5, `${area.A}`); assert.ok(area['A+B'] > 25 && area['A+B'] < 45); assert.ok(!area['A+C']); assert.ok(area.all < area.A + area.B + area.C && area.all > 150);
});

// ---------- finish ----------
async function finished(more = {}) {
  const b = bench(); await buildWidefield(b.file, b.opts); const lin = readPicture(b.at('Test_Mosaic_linear.xisf')), full = readPicture(b.at('Test_Mosaic_filled.xisf')), N = lin.W * lin.H;
  // stars in the linear mosaic, and a stretched picture of it as a run would leave it
  const cov = readXisf(b.at('Test_Mosaic_coverage.xisf')).data, star = new Float32Array(N); for (let y = 20; y < lin.H - 20; y += 23) for (let x = 20; x < lin.W - 20; x += 29) if (cov[y * lin.W + x]) for (const [dx, dy, v] of [[0, 0, 1], [1, 0, 0.6], [-1, 0, 0.6], [0, 1, 0.6], [0, -1, 0.6]]) star[(y + dy) * lin.W + x + dx] = v;
  const starry = lin.ch.map((a, c) => a.map((v, k) => (cov[k] ? 0.001 + 0.0002 * ((k * 7919) % 13) / 13 + star[k] * [0.03, 0.025, 0.02][c] : 0))); save(b.at('Test_Mosaic_linear.xisf'), { W: lin.W, H: lin.H, ch: starry });
  const run = path.join(b.dir, 'run', 'Test_final.xisf'); save(run, { ...full, ch: full.ch.map((a, c) => a.map((v, k) => Math.min(1, v * 1.5 + 0.6 * star[k]))) }); b.calls.length = 0;
  return { b, run, cov, star, r: await finishWidefield(b.file, run, { ...b.opts, ...more }) };
}
test('finish: sky fit, split, star colour, lift without the stars, outline', async () => {
  const { b, run, cov, star, r } = await finished(); assert.deepEqual(b.calls, ['split']); const p = readPicture(r.picture); assert.equal(path.dirname(r.picture), path.join(b.out, 'finish')); assert.ok(fs.existsSync(r.picture.replace('.xisf', '.png')));
  for (let k = 0; k < cov.length; k += 11) if (!cov[k]) assert.equal(p.ch[0][k], 0); assert.equal(r.midtone, 0.387); assert.ok(r.starPixels > 0); assert.match(readXisfHeader(r.picture), /PCL:AstrometricSolution/);
  const old = await finished({ withStars: true }), q = readPicture(old.r.picture); let brighter = 0, n = 0; for (let k = 0; k < star.length; k++) if (star[k] === 1 && cov[k]) { n++; if (q.ch[1][k] > p.ch[1][k]) brighter++; } assert.ok(n > 20 && brighter > 0.9 * n, `${brighter} of ${n} stars brighter when they are lifted too`);
  await assert.rejects(finishWidefield(b.file, run, b.opts), /--force/); await finishWidefield(b.file, run, { ...b.opts, force: true });
});

test('finish: wants the mosaic first, and a picture of the same size', async () => {
  const b = bench(), f = path.join(b.dir, 'x.xisf'); save(f, panel('X', 0, 0)); await assert.rejects(finishWidefield(b.file, f, b.opts), /without --finish first/); await buildWidefield(b.file, b.opts); await assert.rejects(finishWidefield(b.file, f, b.opts), /400x320/); await assert.rejects(finishWidefield(b.file, path.join(b.dir, 'no.xisf'), b.opts), /not found/);
});
test('the log says when a panel was flattened by ABE alone', async () => {
  const b = bench(), said = [], tools = { ...b.tools, prepare: async (c, p, to) => { await b.tools.prepare(c, p, to); return p.id === 'B' ? 'by ABE alone, PixInsight refused GradientCorrection: too little data' : null; } };
  await buildWidefield(b.file, { ...b.opts, tools, log: m => said.push(String(m)) });
  assert.match(said.find(m => m.startsWith('panel B')), /flattened \(by ABE alone, PixInsight refused GradientCorrection: too little data\)/); assert.match(said.find(m => m.startsWith('panel A')), /flattened and calibrated/);
});
