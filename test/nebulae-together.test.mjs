// Narrowband: nebulae in the star layers of several channels (2026-12-24). M33 split into two channels lost 11 parts in one and 40 in
// the other, often the same object in one only: put back there alone it would come back in the wrong colour.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findNebulaeTogether, STAR_CATALOGUE_DEFAULTS as D } from '../agents/ops/star-catalogue.mjs';
import { restoreNebulaeTogetherPjsr, restoreNebulaeTogetherReport, moveNebulae } from '../agents/ops/star-nebula.mjs';
import { repairStarResiduals } from '../agents/ops/sho-palette.mjs';
import { computeNbCacheKey, resolveNbOptions } from '../agents/llm/narrowband-prep.mjs';

const W = 600, H = 500, NOISE = 5e-5, at = (x, y) => y * W + x;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, G = pk => 10.5 - 2.5 * Math.log10(pk);
const spot = (a, x, y, pk, s) => { for (let j = -30; j <= 30; j++) for (let i = -30; i <= 30; i++) { const X = Math.round(x) + i, Y = Math.round(y) + j; if (X >= 0 && Y >= 0 && X < W && Y < H) a[at(X, Y)] += pk * Math.exp(-((X - x) ** 2 + (Y - y) ** 2) / (2 * s * s)); } };
/** The same 300 stars in two channels, the second at 60 % of their light; room left free around (300, 250). */
function field() {
  seed = 7; const h = new Float32Array(W * H), o = new Float32Array(W * H), cat = [];
  const star = (x, y, pk) => { spot(h, x, y, pk, 1.4); spot(o, x, y, 0.6 * pk, 1.4); cat.push([x, y, G(pk)]); };
  let k = 0;
  for (let gy = 0; gy < 17; gy++) for (let gx = 0; gx < 20; gx++) { const x = 15 + gx * 30 + rnd() * 6, y = 14 + gy * 29 + rnd() * 6; if (Math.hypot(x - 300, y - 250) >= 60) star(x, y, k++ % 11 === 0 ? 0.5 + 0.4 * rnd() : 0.004 * Math.pow(40, rnd())); }
  return { h, o, cat, star };
}
const both = (f, o = {}) => findNebulaeTogether([{ L: f.h, noise: NOISE }, { L: f.o, noise: NOISE }], W, H, f.cat, { ...D, ...o });

test('found in one channel, put back in both', () => {
  const f = field(); spot(f.h, 300, 250, 0.0011, 2.4); spot(f.o, 300, 250, 0.006, 4);
  const alone = findNebulaeTogether([{ L: f.h, noise: NOISE }], W, H, f.cat, D);
  assert.equal(alone.layers[0].parts.length, 0, 'too faint to be found in the first channel by itself');
  const r = both(f); assert.deepEqual(r.layers.map(l => l.parts.length), [0, 1]);
  const all = f.h[at(300, 250)], back = new Float32Array(W * H); moveNebulae(f.h, back, r.layers[0].weight);
  assert.ok(back[at(300, 250)] > 0.99 * all && f.h[at(300, 250)] < 1e-5);
  for (const [x, y] of f.cat) for (const l of r.layers) assert.equal(l.weight[at(Math.round(x), Math.round(y))], 0, 'stars stay stars');
});

test('a star on it stays a star in both channels', () => {
  const f = field(); spot(f.o, 300, 250, 0.006, 5); spot(f.h, 300, 250, 0.001, 5); f.star(303, 250, 0.05);
  const r = both(f); assert.ok(r.layers[0].weight && r.layers[1].weight);
  for (const [a, pk] of [[f.h, 0.05], [f.o, 0.03]]) { const L = a === f.h ? 0 : 1; moveNebulae(a, new Float32Array(W * H), r.layers[L].weight); assert.ok(a[at(303, 250)] > 0.9 * pk, `star in channel ${L}: ${a[at(303, 250)]}`); }
});

test('beside a bright star only the ground of the find is taken, not the halo of the star', () => {
  const f = field(); spot(f.o, 300, 250, 0.006, 3); f.star(318, 250, 0.9); spot(f.h, 318, 250, 0.0015, 9);   // the halo is in the first channel only
  const r = both(f), w = r.layers[0].weight; assert.equal(r.layers[1].parts.length, 1);
  assert.equal(w[at(318, 262)], 0); assert.equal(w[at(332, 250)], 0);
});

test('a listed star that is a part of the nebula in one channel is one in all (M33, 1497/2673: its core came back in OIII only)', () => {
  const f = field(); spot(f.o, 300, 250, 0.03, 4); spot(f.h, 300, 250, 0.006, 1.6); spot(f.h, 300, 250, 0.0008, 4); f.cat.push([300, 250, G(0.006)]);
  const r = both(f), all = f.h[at(300, 250)]; assert.equal(r.layers[1].parts.length, 1); assert.ok(r.layers[0].weight);
  const back = new Float32Array(W * H); moveNebulae(f.h, back, r.layers[0].weight); assert.ok(back[at(300, 250)] > 0.99 * all, `${back[at(300, 250)]} of ${all}`);
});

test('an object that touches the frame in one channel only comes back in both (M33, 528/3682)', () => {
  const f = field(); for (const [a, y] of [[f.h, 484], [f.o, 487]]) { for (let j = 440; j < H; j++) for (let i = 270; i < 330; i++) a[at(i, j)] = 0; spot(a, 300, y, 0.006, y === 484 ? 3 : 4.5); }
  f.cat = f.cat.filter(([x, y]) => !(x > 262 && x < 338 && y > 432));
  const alone = findNebulaeTogether([{ L: f.o, noise: NOISE }], W, H, f.cat, D); assert.equal(alone.layers[0].parts.length, 0, 'by itself it is left alone: it touches the frame');
  const r = both(f); assert.equal(r.layers[0].parts.length, 1); assert.ok(r.layers[1].weight?.[at(300, 486)] > 0.99);
});

test('nothing found: nothing is touched', () => { const r = both(field()); assert.deepEqual(r.layers.map(l => l.weight), [null, null]); assert.deepEqual(r.boxes, []); });

test('a channel with too few stars to compare with is left alone, the others are done', () => {
  const f = field(); spot(f.h, 300, 250, 0.006, 4); f.o.fill(0); spot(f.o, 300, 250, 0.006, 4);
  const r = both(f); assert.ok(r.layers[0].weight); assert.equal(r.layers[1].weight, null); assert.match(r.layers[1].reason, /fit|few/);
});

test('one box around each object, over all channels', () => {
  const f = field(); spot(f.h, 296, 250, 0.006, 3); spot(f.o, 304, 250, 0.006, 3);
  const { boxes } = both(f); assert.equal(boxes.length, 1); const [x0, y0, x1, y1] = boxes[0];
  assert.ok(x0 > 270 && x0 < 293 && x1 > 307 && x1 < 330 && y0 < 246 && y1 > 254, String(boxes[0]));
});

test('the PixInsight script is valid, holds what it needs and names every view', () => {
  const s = restoreNebulaeTogetherPjsr([['FILTER_Ha', 'sH'], ['FILTER_O', 'sO']], { exclude: [[1, 2, 3, 4]], catalogue: { maxPeak: 0.17 } }, { file: '/tmp/g.json', x0: 0, y0: 0 });
  assert.doesNotThrow(() => new Function(s)); assert.ok(!/\b(export|import)\b/.test(s));
  for (const p of ['function findNebulaeTogether', 'function findNebulaeByCatalogue', 'function layerNoise', 'function moveNebulae', 'FILTER_Ha', 'sO', '/tmp/g.json', '0.17', '[[1,2,3,4]]']) assert.ok(s.includes(p), p);
  assert.ok(!s.includes('findNebulaeInStars'), 'by shape alone a double star in the OIII of the Rosette counts as a nebula');
  assert.match(s, /\n\(function \(\) \{[\s\S]*\}\)\(\);\s*$/, 'pixel loops outside a function run 200 x slower in PixInsight');
});

test('report', () => {
  assert.match(restoreNebulaeTogetherReport(['H', 'O'], { applied: true, boxes: [[10, 20, 30, 40]], layers: [{ parts: 0, matched: 900 }, { parts: 1, matched: 700 }] }), /1 put back in every channel.*20, 30.*found: H 0, O 1/);
  assert.match(restoreNebulaeTogetherReport(['H', 'O'], { applied: false, boxes: [], layers: [{ parts: 0, matched: 900 }, { parts: 0, reason: 'too few single stars to compare with (3)' }] }), /none.*O: too few single stars/);
  assert.match(restoreNebulaeTogetherReport(['H'], { reason: 'no plate solution' }), /not looked for \(no plate solution\)/);
});

test('the clean-up around stars leaves what was put back alone', async () => {
  let code; const ctx = { pjsr: async c => { code = c; return { status: 'ok', outputs: { consoleOutput: '[]' } }; } };
  await repairStarResiduals(ctx, ['FILTER_Ha'], ['/x/stars.xisf'], { keep: [[10, 20, 30, 40]] });
  assert.doesNotThrow(() => new Function(code)); assert.ok(code.includes('[[10,20,30,40]]'));
  assert.ok(code.indexOf('keepClear(near') > code.indexOf("pm('iif($T > 0.02, 1, $T/0.02)', near)") && code.indexOf('keepClear(near') < code.indexOf("'__sr_near * (1 - __sr_prot)"), 'after the zone around the stars is made, before it is used');
  await repairStarResiduals(ctx, ['FILTER_Ha'], ['/x/stars.xisf']); assert.ok(!code.includes('keepClear('), 'nothing to keep: the script as before');
});

test('the option and its limits are in the cache key, on by default', () => {
  const dir = fs.mkdtempSync('/tmp/nbk-'), F = { Ha: `${dir}/h`, O: `${dir}/o` }; fs.writeFileSync(F.Ha, 'h'); fs.writeFileSync(F.O, 'o');
  const key = prep => { const { nb, target, headroom } = resolveNbOptions(F, {}, 'HOO', prep); return computeNbCacheKey(F, nb, target, headroom); };
  try { assert.equal(resolveNbOptions(F, {}, 'HOO', {}).nb.starNebulae, true); assert.notEqual(key({ starNebulae: false }), key({})); assert.notEqual(key({ starNebulaeOptions: { catalogue: { minLight: 2 } } }), key({})); assert.equal(key({}), key(undefined)); }
  finally { fs.rmSync(dir, { recursive: true }); }
});

test('the narrowband preparation does it on the linear layers, before they are saved, and hands the places on', () => {
  const src = fs.readFileSync(new URL('../agents/llm/narrowband-prep.mjs', import.meta.url), 'utf8'), pos = s => { const i = src.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(pos('saveCatalogueStars(ctx') > pos('StarAlignment ${m.key}') && pos('saveCatalogueStars(ctx') < pos('BXT correct ${m.key}'), 'Gaia is asked while the picture has its coordinates');
  assert.ok(pos('restoreNebulaeTogether(ctx') > pos('SXT ${m.key}'));
  assert.ok(pos('restoreNebulaeTogether(ctx') < pos('stars_linear_${m.key}.xisf') && pos('restoreNebulaeTogether(ctx') < pos('linear snapshot ${m.key}'));
  assert.match(src, /protect_view: 'FILTER_Ha', keep: /); assert.match(src, /nbSave = \{[^\n]*nebulae: /);
  assert.match(fs.readFileSync(new URL('../agents/llm/nb-recipes.mjs', import.meta.url), 'utf8'), /protect_view: tmp\('H'\), keep/);
  assert.match(fs.readFileSync(new URL('../agents/llm/tools/narrowband.mjs', import.meta.url), 'utf8'), /protect_view: 'FILTER_Ha', keep: /);
});
