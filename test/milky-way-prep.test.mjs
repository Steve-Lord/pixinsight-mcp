// The Milky Way in the preparation: skyglow by the catalogue in place of the gradient correction (agents/ops/starlight.mjs clearSkyglow, agents/llm/run/gradient.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { clearSkyglow, STARLIGHT, starlightSumsPjsr } from '../agents/ops/starlight.mjs';
import { correctGradient } from '../agents/llm/run/gradient.mjs';
import { generateBrief, profileFor } from '../agents/classifier.mjs';
import { starOverlapFor } from '../agents/ops/star-smooth.mjs';
import { cropBoxPjsr, skyStepsFor } from '../agents/llm/deterministic-prep.mjs';

const folder = name => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

test('the questions to Gaia: tile by tile, every star once, its light in the cell it stands in', () => {
  // a sky in which one pixel is 0.02 degrees; three stars, one of them in the overlap of two searches, one without colours
  const stars = [[10.0, 5.0, 0, 0, 0, 8.5, 8.9, 7.9], [5.2, 2.0, 0, 0, 0, 12, 12.4, 11.3], [1.0, 1.0, 0, 0, 0, 15, NaN, NaN]], files = {}, asked = [];
  const w = { isNull: false, hasAstrometricSolution: true, mainView: { image: { width: 600, height: 300 } }, imageToCelestial: p => ({ x: p.x * 0.02, y: p.y * 0.02 }), celestialToImage: p => ({ x: p.x / 0.02, y: p.y / 0.02 }) };
  class Gaia { executeGlobal() { asked.push(this.radius); this.sources = stars.filter(s => Math.hypot(s[0] - this.centerRA, s[1] - this.centerDec) < this.radius); return true; } } Gaia.DataRelease_3 = 3;
  const out = JSON.parse(vm.runInNewContext(starlightSumsPjsr('V', '/x.json'), { ImageWindow: { windowById: () => w }, Gaia, Point: class { constructor(x, y) { this.x = x; this.y = y; } }, File: { writeTextFile: (f, t) => { files[f] = JSON.parse(t); } }, processEvents() {}, Math, JSON, Float64Array }));
  const { cells, edges, CW, CH, B, bright, W, H } = files['/x.json'], steps = edges.length - 1, at = (x, y, G) => cells.slice(((Math.floor(y / B) * CW + Math.floor(x / B)) * steps + edges.findIndex((e, i) => G >= e && G < edges[i + 1])) * 3).slice(0, 3);
  assert.deepEqual([out.stars, W, H, CW, CH, B], [3, 600, 300, 19, 10, 32]); assert.equal(asked.length, 6); assert.ok(Math.max(...asked) < 4, 'small searches');
  at(500, 250, 8.5).forEach((v, i) => assert.ok(Math.abs(v - 10 ** (-0.4 * ([8.5, 8.9, 7.9][i] - 10))) < 1e-3)); assert.ok(Math.abs(at(260, 100, 12)[0] - 10 ** -0.8) < 1e-4); assert.ok(at(50, 50, 15).every(v => v > 0), 'a star without colours gets usual ones');
  assert.ok(Math.abs(cells.reduce((s, v) => s + v, 0) - [[8.5, 8.9, 7.9], [12, 12.4, 11.3], [15, 15.35, 14.4]].flat().reduce((s, m) => s + 10 ** (-0.4 * (m - 10)), 0)) < 0.01); assert.deepEqual(bright.map(b => b.slice(0, 3)), [[499.5, 249.5, 8.5], [259.5, 99.5, 12], [49.5, 49.5, 15]], 'the brightest first'); assert.deepEqual(bright[0].slice(3), [8.9, 7.9]);
});

const FOUND = { ok: true, ratio: 0.47, likeness: 0.98, stars: 900, from: 10, share: 0.94, shares: [0.9, 0.94, 1], wanted: [1, 1, 0.9], response: [[0, 0], [0, 0], [0, 0]], corners: [1, 1, 1, 1], starColours: { B: 32, w: 2, h: 1, q: Float32Array.from([1.23456, 0.8]) } };
const KEPT = { W: 100, H: 80, least: STARLIGHT.least, bright: [] };   // what Gaia said, as it is kept
async function clear({ probe = { W: 100, H: 80, color: true, solved: true, degrees: 60 }, solves = true, sums = true, fit = FOUND, ...input } = {}) {
  const did = [], dir = folder('clear'), cacheFile = path.join(dir, ...(input.cached ? [] : ['not', 'there', 'yet']), 'sums.json'); if (input.cached) fs.writeFileSync(cacheFile, JSON.stringify(input.cached === true ? KEPT : input.cached)); let solved = probe.solved;
  const parts = { probe: async () => ({ ...probe, solved, degrees: solved ? probe.degrees : null }), solve: async () => { did.push('solve'); solved = solves; return { solved: solves, error: 'no match' }; }, sums: async (_c, _v, f) => { did.push('gaia'); if (!sums) return { reason: 'the Gaia search failed' }; fs.writeFileSync(f, JSON.stringify(KEPT)); return { stars: 5 }; }, read: async () => ({ W: 100, H: 80, ch: [] }), fit: (_i, _s, o) => { did.push(o.forced ? 'fit forced' : 'fit'); return fit; }, takeOff: () => ({ ch: [], pedestal: 0.001 }), write: async () => { did.push('write'); } };
  return { r: await clearSkyglow({}, 'V', { cacheFile, ...input }, parts), did, cacheFile };
}

test('a wide field: Gaia is asked once, the sums are kept, the skyglow goes', async () => {
  const a = await clear(); assert.equal(a.r.applied, true); assert.deepEqual(a.did, ['gaia', 'fit', 'write']); assert.ok(fs.existsSync(a.cacheFile)); assert.equal(a.r.pedestal, 0.001);
  assert.deepEqual((await clear({ cached: true })).did, ['fit', 'write'], 'the second time from the file'); assert.deepEqual((await clear({ cached: { ...KEPT, least: undefined } })).did, ['gaia', 'fit', 'write'], 'a file from before with too few stars to measure: asked again'); assert.deepEqual((await clear({ forced: true })).did, ['gaia', 'fit forced', 'write']);
});

test('it steps back, and says why: a narrow picture, no solution, no Gaia, light that is not the stars\'', async () => {
  const narrow = await clear({ probe: { W: 100, H: 80, color: true, solved: true, degrees: 1.3 } }); assert.equal(narrow.r.applied, false); assert.equal(narrow.r.narrow, true); assert.deepEqual(narrow.did, []);
  const none = await clear({ probe: { W: 100, H: 80, color: true, solved: false }, solves: false, pixelScale: 700 }); assert.deepEqual(none.did, ['solve']); assert.match(none.r.reason, /plate solution/);
  const unknown = await clear({ probe: { W: 100, H: 80, color: true, solved: false } }); assert.deepEqual(unknown.did, [], 'size unknown: not solved ahead of its time'); assert.equal(unknown.r.applied, false);
  assert.deepEqual((await clear({ probe: { W: 100, H: 80, color: true, solved: false }, pixelScale: 3 })).did, [], 'narrow by its scale');
  assert.deepEqual((await clear({ probe: { W: 100, H: 80, color: true, solved: false, degrees: 60 }, pixelScale: 700 })).did, ['solve', 'gaia', 'fit', 'write']);
  const gaia = await clear({ sums: false }); assert.equal(gaia.r.applied, false); assert.match(gaia.r.reason, /Gaia/); assert.ok(!fs.existsSync(gaia.cacheFile));
  const other = await clear({ fit: { ok: false, reason: 'leaves 0.99', ratio: 0.99 } }); assert.equal(other.r.applied, false); assert.ok(!other.did.includes('write')); assert.match(other.r.reason, /0\.99/);
  assert.match((await clear({ probe: { W: 100, H: 80, color: false, solved: true, degrees: 60 } })).r.reason, /colour/);
});

async function gradient({ cls = 'mixed_field', config = {}, hasL = false, hasHa = false, result = { applied: true, pedestal: 0.001, found: FOUND } } = {}) {
  const did = [], baseDir = folder('grad'), brief = { target: { classification: cls }, processingProfile: { tools: { NXT: { denoise_linear: 0.18 } } } };
  const parts = { getStats: async () => ({}), gradientHash: () => 'hash0123456789', hasGradientSolution: () => true, replayGradientSolution: async () => { did.push('replay'); }, saveGradientSolution: async () => {}, graxpertAvailable: () => false, autoEdgeGraxpert: async () => ({}), runGC: async () => { did.push('plain'); }, levelGalaxySky: async () => ({}), clearSkyglow: async (_c, v, o) => { did.push(o.forced ? 'forced' : 'catalogue'); return result; } };
  const r = await correctGradient({ ctx: { listImages: async () => [] }, config: { files: {}, ...config }, brief, store: { baseDir }, models: {}, recordAgent: () => {} }, { targetName: 'T', hasL, hasHa }, parts); return { r, did, brief, file: path.join(baseDir, 'milky-way.json') };
}

test('in a run: the catalogue takes the place of the gradient correction, and the kind of target is a Milky Way field from then on', async () => {
  for (const cls of ['mixed_field', 'dark_nebula', 'emission_nebula']) {
    const { did, brief, file, r } = await gradient({ cls }); assert.deepEqual(did, ['catalogue'], cls); assert.equal(brief.target.classification, 'milky_way'); assert.equal(brief._milkyWay.file, file); assert.equal(r.milkyWay, true);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')); assert.equal(saved.ratio, 0.47); assert.deepEqual(saved.wanted, [1, 1, 0.9]); assert.equal(saved.pedestal, 0.001); assert.deepEqual(saved.starColours, { B: 32, w: 2, h: 1, q: [1.235, 0.8] }); assert.ok(!fs.readFileSync(path.join(path.dirname(file), 'trace.jsonl'), 'utf8').includes('starColours'), 'not in the trace'); assert.deepEqual(brief.processingProfile, profileFor('milky_way'));
  }
  const set = await gradient({ cls: 'milky_way', config: { classification: 'milky_way' } }); assert.deepEqual(set.did, ['forced']);
});

test('in a run: everything else goes on as before', async () => {
  const no = { applied: false, reason: 'leaves 0.99' }; const back = await gradient({ result: no }); assert.deepEqual(back.did, ['catalogue', 'replay']); assert.equal(back.brief.target.classification, 'mixed_field'); assert.ok(!fs.existsSync(back.file)); assert.equal(back.brief._milkyWay, undefined);
  for (const cls of ['galaxy_spiral', 'reflection_nebula', 'supernova_remnant', 'star_cluster_open']) assert.deepEqual((await gradient({ cls })).did, ['replay'], cls);
  assert.deepEqual((await gradient({ cls: 'emission_nebula', config: { classification: 'emission_nebula' } })).did, ['replay'], 'a kind set in the config stays');
  assert.deepEqual((await gradient({ config: { prep: { starlight: false } } })).did, ['replay'], 'switched off'); assert.deepEqual((await gradient({ hasL: true })).did, ['replay'], 'a luminance beside it'); assert.deepEqual((await gradient({ hasHa: true })).did, ['replay']);
  const failed = await gradient({ cls: 'milky_way', config: { classification: 'milky_way' }, result: no }); assert.deepEqual(failed.did, ['forced', 'replay']); assert.equal(failed.brief._milkyWay, undefined);
});

test('the kind can be set in the config, and has the gentle noise reduction of dust', () => {
  assert.equal(generateBrief({ files: { targetName: 'X' }, classification: 'milky_way' }).target.classification, 'milky_way'); const nxt = c => profileFor(c).tools.NXT; assert.deepEqual([nxt('milky_way').denoise_linear, nxt('milky_way').denoise_post_stretch], [nxt('reflection_nebula').denoise_linear, nxt('reflection_nebula').denoise_post_stretch]);
});

test('a Milky Way field: tiles overlap by half, and nothing looks for empty sky', () => {
  assert.equal(starOverlapFor({ target: { classification: 'milky_way' } }), 0.5);
  const on = { neutralize: true, spcc: true, emptySky: true, afterStretch: true }, off = { neutralize: false, spcc: false, emptySky: false, afterStretch: false };
  assert.deepEqual(skyStepsFor({ target: { classification: 'milky_way' }, _milkyWay: { file: '/r/milky-way.json' } }, {}), off);
  assert.deepEqual(skyStepsFor({ target: { classification: 'milky_way' } }, {}), on, 'the kind alone, when the catalogue could not be asked: as before'); assert.deepEqual(skyStepsFor({ target: { classification: 'mixed_field' } }, {}), on); assert.deepEqual(skyStepsFor(undefined, {}), on);
  assert.equal(skyStepsFor(undefined, { prep: { coverageLevel: false, skyNeutral: false } }).afterStretch, false); assert.equal(skyStepsFor(undefined, { prep: { coverageLevel: false } }).afterStretch, true);
  const prep = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');   // the long function itself cannot run here: that it asks, and only through this one
  for (const s of ['if (skySteps.neutralize)', '!skySteps.spcc', 'skySteps.emptySky ?', 'skySteps.afterStretch ?']) assert.ok(prep.includes(s), s); assert.equal(prep.match(/new BackgroundNeutralization/g).length, 1);
});

test('a star cloud at the edge of a Milky Way field is not cut off; its empty border is, and the weak edge of any other picture', () => {
  const W = 400, H = 300, at = (x, y) => (x < 8 ? 0 : 0.01 + (x < 60 ? 0.002 : 0) + 2e-5 * ((x * 7 + y * 13) % 5)); let rect = null;   // 8 px empty, then a bright cloud up to x = 60
  const ImageWindow = { windowById: () => ({ mainView: { image: { width: W, height: H, isColor: false, sample: at, set selectedRect(r) { rect = r; }, resetRectSelection() {}, maximum() { let m = 0; for (let y = rect[1]; y < rect[3]; y++) for (let x = rect[0]; x < rect[2]; x++) m = Math.max(m, at(x, y)); return m; } } } }) };
  const left = weak => JSON.parse(new Function('ImageWindow', 'Rect', `return eval(${JSON.stringify(cropBoxPjsr('V', weak))});`)(ImageWindow, function (...r) { return r; })).left;
  assert.equal(left(false), 8); assert.ok(left(true) >= 60); assert.equal(left(undefined), left(true));
});
