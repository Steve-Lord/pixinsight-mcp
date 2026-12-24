import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { SOLVE_FN, SOLVER_MISSING, HEADER_FACTORS, solveView } from '../agents/ops/plate-solve.mjs';
import { cropSolveCode } from '../agents/ops/finish-tools.mjs';
import { solveGridCode, solveMosaicCode } from '../agents/ops/mosaic.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';

// A stand-in for PixInsight: the generated script really runs. `solves(P, n)` decides whether attempt n finds a match.
// Its solver behaves like ImageSolver 6.6.1: initialize() brings back the last run's centre and scale unless told not to.
const REMEMBERED = { ra: 350.58, dec: 61.53, resolution: 2.42 / 3600, useFocal: true };
function pixinsight({ solves = () => true, image = {}, keywords = {}, files = {}, library = true, older = false, dot = '' } = {}) {
  const seen = [], opened = [], closed = [], saved = [];
  const win = (name, kw, solved = false) => ({
    name, isNull: false, hasAstrometricSolution: solved, keywords: Object.entries(kw).map(([n, value]) => ({ name: n, value: String(value) })),
    mainView: { id: name, image: { width: 1000, height: 800 } }, forceClose() { closed.push(name); }, clearAstrometricSolution() { this.hasAstrometricSolution = false; },
    imageToCelestial: p => ({ x: 10 + p.x / 1e4, y: 20 + p.y / 1e4 }), astrometricSolutionSummary: () => 'Resolution ...... 2.400 arcsec/px', saveAs(p) { saved.push(p); return true; } });
  const view = win('V', keywords, !!image.solved);
  class ImageSolver {
    constructor() { this.metadata = {}; this.solverCfg = { sensitivity: 0.5, generateDistortModel: false }; if (!older) { this.useDefaultSettings = false; this.interactive = true; } }
    initialize() {
      this.seedFromImage = { coordinates: image.ra != null, scale: image.scale != null }; this.userSeed = { coordinates: false, scale: false };
      this.metadata = this.useDefaultSettings && !older ? { ra: null, dec: null, resolution: null, useFocal: false } : { ...REMEMBERED };
      if (!this.useDefaultSettings || older) this.solverCfg.sensitivity = 0.01;
      if (image.ra != null) Object.assign(this.metadata, { ra: image.ra, dec: image.dec }); if (image.scale != null) this.metadata.resolution = image.scale / 3600;
    }
    solveImage(w) {
      const m = this.metadata; seen.push({ ra: m.ra, dec: m.dec, scale: m.resolution == null ? null : +(m.resolution * 3600).toFixed(4), trusted: { ...this.userSeed }, cfg: { ...this.solverCfg }, interactive: this.interactive });
      if (!solves(this, seen.length)) throw new Error(dot + 'no match ' + seen.length + dot);
      w.hasAstrometricSolution = true;
    }
  }
  const sandbox = { w: view, JSON, Math, String, isFinite, parseFloat, Point: function (x, y) { this.x = x; this.y = y; }, FITSKeyword: function (name, value) { this.name = name; this.value = value; },
    Crop: Object.assign(function () { this.executeOn = () => {}; }, { prototype: { AbsolutePixels: 1 } }), File: Object.assign(function () { this.createForWriting = () => {}; this.outText = t => saved.push(t); this.close = () => {}; }, { exists: f => f in files, remove() {} }),
    ImageWindow: { windowById: id => (id === 'V' ? view : { isNull: true }), open: f => { opened.push(f); return [f in files ? win(f, files[f]) : view, win('crop_mask', {})]; } } };
  if (library) sandbox.ImageSolver = ImageSolver;
  const run = code => vm.runInNewContext(code, sandbox);
  return { seen, opened, closed, saved, view, run, solve: (hint, factors) => JSON.parse(run(`${SOLVE_FN} JSON.stringify(__solve(w, ${JSON.stringify(hint)}, ${JSON.stringify(factors)}));`)),
    ctx: { pjsr: async code => { try { return { status: 'ok', outputs: { consoleOutput: String(run(code)) } }; } catch (e) { return { status: 'error', error: { message: e.message } }; } } } };
}
const NONE = { ra: null, dec: null, scale: null };
const seeds = pi => pi.seen.map(s => [s.ra, s.dec, s.scale]);

test('hints are used and trusted, one attempt when it fits', () => {
  const pi = pixinsight(), r = pi.solve({ ra: 56.8, dec: 24.1, scale: 2.8 }, [2, 0.5]);
  assert.deepEqual([r.solved, r.tried, r.error], [true, [2.8], '']);
  assert.deepEqual(seeds(pi), [[56.8, 24.1, 2.8]]);
  assert.deepEqual(pi.seen[0].trusted, { coordinates: true, scale: true });
});

test('a scale that does not fit is tried larger and smaller, in the order given', () => {
  const pi = pixinsight({ solves: (P, n) => n === 3 }), r = pi.solve({ ra: 1, dec: 2, scale: 2 }, [2, 0.5, 4]);
  assert.deepEqual([r.solved, r.tried], [true, [2, 4, 1]]);
  const none = pixinsight({ solves: () => false }), f = none.solve({ ra: 1, dec: 2, scale: 2 }, [2, 0.5]);
  assert.deepEqual([f.solved, f.tried, f.error], [false, [2, 4, 1], 'Error: no match 3']);
});

test('without hints the last picture\'s centre and scale never leak in, also with an older solver', () => {
  for (const older of [false, true]) {
    const pi = pixinsight({ older }), r = pi.solve(NONE, [2, 0.5]);
    assert.deepEqual([r.solved, r.tried], [true, [null]], 'one attempt, blind');
    assert.deepEqual(seeds(pi), [[null, null, null]]);
    assert.deepEqual(pi.seen[0].trusted, { coordinates: false, scale: false });
  }
  const half = pixinsight(); half.solve({ ra: null, dec: 24, scale: 0 }, [2]);
  assert.deepEqual(seeds(half), [[null, null, null]], 'half a centre and a scale of 0 are no hints');
});

test('what the image itself says is kept', () => {
  const pi = pixinsight({ image: { ra: 83.6, dec: 22, scale: 1.5 } }); pi.solve(NONE, []);
  assert.deepEqual(seeds(pi), [[83.6, 22, 1.5]]);
});

test('settings are our own, not those last used in the ImageSolver window, and nothing opens a window', () => {
  const pi = pixinsight(); pi.solve(NONE, []);
  const { cfg, interactive } = pi.seen[0];
  assert.equal(cfg.sensitivity, 0.5);
  assert.equal(interactive, false);
  assert.deepEqual([cfg.catalogMode, cfg.autoMagnitude, cfg.tryExhaustiveInitialAlignment, cfg.distortionCorrection], [2, true, true, true]);
  for (const k of ['showStars', 'showStarMatches', 'showSimplifiedSurfaces', 'showDistortion', 'generateErrorImg', 'generateDistortModel']) assert.equal(cfg[k], false, k);
});

test('an image that was solved before is solved again, and a failure is not hidden by the old solution', () => {
  const again = pixinsight({ image: { solved: true } }); assert.equal(again.solve(NONE, []).solved, true); assert.equal(again.seen.length, 1);
  const r = pixinsight({ image: { solved: true }, solves: () => false }).solve(NONE, []);
  assert.deepEqual([r.solved, r.error], [false, 'Error: no match 1']);
});

test('without the solver library: a plain reason instead of a script error', () => {
  const r = pixinsight({ library: false }).solve(NONE, []);
  assert.deepEqual(r, { solved: false, missing: true, tried: [], error: SOLVER_MISSING });
});

test('solveView: hints from the view\'s keywords, what is missing from the master, which is closed again', async () => {
  const kw = { RA: 23.5, DEC: "'30.7'", FOCALLEN: 266, XPIXSZ: 2.9 }, scale = +(206.265 * 2.9 / 266).toFixed(4);
  const own = pixinsight({ keywords: kw, files: { '/m.xisf': {} } });
  assert.equal((await solveView(own.ctx, { view: 'V', hintFile: '/m.xisf' })).solved, true);
  assert.deepEqual([seeds(own), own.opened], [[[23.5, 30.7, scale]], []]);
  const m = pixinsight({ files: { '/m.xisf': kw } }), r = await solveView(m.ctx, { view: 'V', hintFile: '/m.xisf' });
  assert.deepEqual([seeds(m), m.closed], [[[23.5, 30.7, scale]], ['/m.xisf', 'crop_mask']]);
  assert.deepEqual([r.hint.ra, r.hint.dec], [23.5, 30.7]);
  const given = pixinsight({ files: { '/m.xisf': kw } }); await solveView(given.ctx, { view: 'V', hintFile: '/m.xisf', scale: 1.1 });
  assert.deepEqual(seeds(given), [[23.5, 30.7, 1.1]], 'a scale from the config wins over the header');
  const gone = pixinsight(); await solveView(gone.ctx, { view: 'V', hintFile: '/nowhere.xisf' });
  assert.deepEqual([seeds(gone), gone.opened], [[[null, null, null]], []]);
});

test('solveView: no such view, and an error of the bridge', async () => {
  assert.deepEqual(await solveView(pixinsight().ctx, { view: 'X' }).then(r => [r.solved, r.noView]), [false, true]);
  const r = await solveView({ pjsr: async () => ({ status: 'error', error: { message: 'timed out' } }) }, { view: 'V' });
  assert.deepEqual([r.solved, r.error], [false, 'timed out']);
});

test('the agent\'s tool: hints passed on, plain answers', async () => {
  const say = async (pi, input = {}) => (await TOOL_CATALOG.run_plate_solve.handler(pi.ctx, null, {}, { view_id: 'V', ...input })).text;
  const pi = pixinsight(); assert.equal(await say(pi, { center_ra: 98, center_dec: 5, pixel_scale: 2.37 }), 'Plate solve complete. Astrometric solution added to image.');
  assert.deepEqual(seeds(pi), [[98, 5, 2.37]]);
  assert.match(await say(pixinsight(), { view_id: 'X' }), /^Plate solve failed: .*View not found/);
  assert.match(await say(pixinsight({ library: false })), /^Plate solve failed: .*Use copy_astrometric_solution/);
  assert.match(await say(pixinsight({ solves: () => false })), /^Plate solve failed: Error: no match 1\. The image may need initial coordinates/);
  assert.match(await say(pixinsight({ solves: () => false, dot: '.' })), /no match 1\. The image may/);
  assert.match(await say(pixinsight({ solves: () => false, image: { solved: true } })), /^Plate solve failed: .*It still has the solution it had before/);
});

test('crop-solve: centre and scale from the solution, the options or nothing', () => {
  const c = cropSolveCode({ input: '/i.xisf', output: '/o.xisf', left: 10 });
  assert.ok(c.indexOf('clearAstrometricSolution()') > 0 && c.indexOf('clearAstrometricSolution()') < c.indexOf('new Crop'), 'solution cleared before Crop (PI 1.9.6 dialog)');
  assert.match(cropSolveCode({ input: '/i', output: '/o', ra: 10, dec: 20, scale: 2 }), /var cc = \{ x: 10, y: 20 \}, sc = 2;/);
  const blind = pixinsight(), b = JSON.parse(blind.run(c)); assert.deepEqual([b.solved, b.blind, seeds(blind)], [true, true, [[null, null, null]]]);
  const hinted = pixinsight({ solves: (P, n) => n === 2 }); hinted.run(cropSolveCode({ input: '/i', output: '/o', ra: 10, dec: 20, scale: 2 }));
  assert.deepEqual(seeds(hinted), [[10, 20, 2], [10, 20, 2.04]]);
  const none = JSON.parse(pixinsight({ library: false }).run(c)); assert.deepEqual([none.solved, none.error], [false, SOLVER_MISSING]);
});

test('mosaic: a sub and the finished mosaic', () => {
  const sub = o => solveGridCode({ file: '/s.xisf', out: '/g.json', ...o });
  const blind = pixinsight(); assert.match(blind.run(sub({})), /^SOLVED /); assert.deepEqual(seeds(blind), [[null, null, null]]);
  const five = pixinsight({ solves: () => false }); assert.equal(five.run(sub({ ra: 40, dec: 61, scale: 2 })), 'FAILED Error: no match 5');
  assert.deepEqual(five.seen.map(s => s.scale), [2, 2.06, 1.94, 2.12, 1.88]);
  const has = pixinsight({ image: { solved: true } }); assert.match(has.run(sub({})), /^SOLVED /); assert.equal(has.seen.length, 0, 'a solved sub is taken as it is');
  const end = pixinsight({ solves: () => false }), r = JSON.parse(end.run(solveMosaicCode({ file: '/m.xisf', out: '/o.xisf', ra: '40.1', dec: '61.2', scale: 2.5, keywords: [] })));
  assert.deepEqual([r.solved, r.error, seeds(end)], [false, 'Error: no match 3', [[40.1, 61.2, 2.5], [40.1, 61.2, 2.55], [40.1, 61.2, 2.45]]]);
});

test('ImageSolver is called in one place only', () => {
  const files = ['agents', 'scripts'].flatMap(d => fs.readdirSync(d, { recursive: true }).map(f => `${d}/${f}`)).filter(f => f.endsWith('.mjs'));
  assert.deepEqual(files.filter(f => /new ImageSolver|\.solveImage\(/.test(fs.readFileSync(f, 'utf8'))), ['agents/ops/plate-solve.mjs']);
  assert.deepEqual(HEADER_FACTORS, [2, 0.5, 4, 0.25]);
});
