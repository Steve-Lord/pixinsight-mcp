// Star clusters: an even sky, stars with room, and a field that leaves the cluster the picture (agents/ops/cluster-sky.mjs, star-curve.mjs).
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import { detailWanted, goalsFor, kindOf, steepestFor, stretchGoalsFor, wantedLevels } from '../agents/llm/finish-goals.mjs';
import { finishAfter, finishFor } from '../agents/llm/fixed-finish.mjs';
import { measuredHandlers } from '../agents/llm/tools/measured.mjs';
import { buildToolSet, fixedStepRefusal, markPictureB, markStarsBlended, TOOL_CATALOG } from '../agents/llm/tools.mjs';
import { withheldTools } from '../agents/llm/tool-scope.mjs';
import { evenClusterSky } from '../agents/ops/cluster-sky.mjs';
import { STAR, starCurve } from '../agents/ops/star-curve.mjs';

const RGB = { workflow: 'RGB', channels: {} }, brief = (classification, more = {}) => ({ target: { classification }, dataDescription: RGB, processingProfile: {}, ...more });
const near = (a, b, d, what) => assert.ok(Math.abs(a - b) <= d, `${what}: ${a}, not ${b}`), seeded = (s = 5) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, sd = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };

test('a cluster has its goals and its list: the sky, then its stars', () => {
  for (const c of ['star_cluster', 'star_cluster_open', 'star_cluster_globular']) assert.equal(kindOf(brief(c)), 'cluster', c); assert.equal(kindOf(brief('star_cluster_open', { dataDescription: { workflow: 'HOO', narrowband: true } })), null);
  const b = brief('star_cluster_open', { _tournament: { scenes: { rgb: { sky: 0.001, sigma: 1e-5, uneven: 2e-5, area: 0.4, parts: [0.0012, 0.0016, 0.004, 0.006], at: [0.001, 0.0012, 0.0016, 0.004, 0.006], colour: { all: { strength: 0.3 } } } } } }); assert.deepEqual([goalsFor(b).sky, goalsFor(b).stars], [0.075, 1.5]);
  assert.deepEqual([wantedLevels(b), stretchGoalsFor(b), steepestFor(b)], [null, null, null], 'stretched as before'); assert.equal(detailWanted(b), 0.4);
  const f = finishAfter(finishFor(b), 'ghs-middle'); assert.deepEqual([f.kind, f.first, f.measured], ['star cluster', 'ghs-middle', true]); assert.deepEqual(f.steps.map(s => s.tool), ['even_cluster_sky', 'curve_stars', 'check_star_layer_integrity', 'star_protected_blend']);
});

test('the agent gets these two steps for a cluster and none of the nebulae; the sky once, never with the stars in', async () => {
  const own = b => { const have = new Set(buildToolSet('giga_orchestrator', [], { brief: b }).definitions.map(d => d.name)), not = withheldTools('giga_orchestrator', b); return ['even_cluster_sky', 'curve_stars', 'calm_noise', 'raise_detail', 'settle_tone', 'settle_colour', 'settle_field_colour', 'check_finish', 'even_sky', 'raise_core'].filter(n => have.has(n) && !not.has(n)); };
  assert.deepEqual(own(brief('star_cluster_open')), ['even_cluster_sky', 'curve_stars']); assert.ok(!own(brief('emission_nebula')).includes('even_cluster_sky')); assert.ok(!own(brief('galaxy_spiral')).includes('even_cluster_sky'));
  const b = brief('star_cluster_open', { _tournament: { pictureB: { steps: [{ tool: 'even_cluster_sky', args: {} }] } } }); markPictureB(b, 'R', true); assert.ok(fixedStepRefusal('even_cluster_sky', { view_id: 'R' }, b)); markStarsBlended(b, 'V', true); assert.match((await TOOL_CATALOG.even_cluster_sky.handler({}, null, b, { view_id: 'V' }, 'giga_orchestrator')).text, /has the stars in it/);
});

const W = 480, H = 320, N = W * H;
/** A sky with grain, wide coloured blotches and, on request, a nebula. */
function skyOf(nebula = 0) { const r = seeded(), n = () => r() + r() + r() - 1.5, img = { W, H, ch: [0, 1, 2].map(() => new Float32Array(N)) }; for (let k = 0; k < N; k++) { const x = k % W, y = Math.floor(k / W), g = 0.02 * n(), blot = [Math.sin(x / 31) * Math.cos(y / 27), Math.sin(x / 29 + 1), Math.cos(y / 33 + 2)], gas = nebula * Math.exp(-(((x - 360) / 40) ** 2 + ((y - 100) / 40) ** 2)); for (let c = 0; c < 3; c++) img.ch[c][k] = 0.09 + 0.006 * blot[c] + g + gas * [1, 0.4, 0.5][c]; } return img; }
const mean = (img, c, x0, y0, s = 24) => { let t = 0; for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) t += img.ch[c][y * W + x]; return t / (s * s); };

test('the sky of a cluster: one neutral level with some of its own fine grain, without blotches', () => {
  const r = evenClusterSky(skyOf(), { sky: 0.075, grain: 0.004 }), out = { W, H, ch: r.ch }, places = []; for (let y = 10; y < 280; y += 45) for (let x = 10; x < 440; x += 45) for (let c = 0; c < 3; c++) places.push(mean(out, c, x, y)); near(Math.max(...places), 0.075, 0.0015, 'highest'); near(Math.min(...places), 0.075, 0.0015, 'lowest');
  near(sd(Array.from(r.ch[1]).filter((_, k) => k % 7 === 0)), 0.004, 0.0012, 'grain'); assert.ok(r.nebula < 0.01, `${r.nebula}`); assert.ok(r.blotches > 0.002);
});

test('nebulosity that stands clear of the blotches stays, with its colour', () => {
  const r = evenClusterSky(skyOf(0.1), { sky: 0.075, grain: 0.004 }), out = { W, H, ch: r.ch }; near(mean(out, 0, 348, 88), 0.075 + 0.094, 0.012, 'red'); near(mean(out, 1, 348, 88), 0.075 + 0.038, 0.012, 'green'); near(mean(out, 0, 100, 200), 0.075, 0.0015, 'sky'); assert.ok(r.nebula > 0.02 && r.nebula < 0.15, `${r.nebula}`);
});

/** Linear star layer and list: a field and, on request, a cluster of the same kind of stars in the middle. */
function starsOf(cluster = 0, field = 900) { const r = seeded(11), w = 900, h = 600, ch = [0, 1, 2].map(() => new Float32Array(w * h)), list = []; const put = (x, y, G) => { list.push([x, y, G]); const f = 0.8 * 10 ** (-0.4 * (G - 8)); for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) { const px = Math.round(x) + i, py = Math.round(y) + j; if (px >= 0 && py >= 0 && px < w && py < h) for (const a of ch) a[py * w + px] += f * (1 + ((px - x) ** 2 + (py - y) ** 2) / 3) ** -2.5; } }; const mag = () => 8 + 6 * Math.sqrt(r()); for (let i = 0; i < field; i++) put(900 * r(), 600 * r(), mag()); for (let i = 0; i < cluster; i++) { const a = 2 * Math.PI * r(), d = 75 * Math.sqrt(r()); put(450 + d * Math.cos(a), 300 + d * Math.sin(a), mag()); } return { layer: { W: w, H: h, ch }, list }; }

test('the curve with more room shows more stars with whiter cores; without the options it is the one of the nebulae, bit by bit', () => {
  const { layer } = starsOf(60), sky = { W: 900, H: 600, ch: [0, 1, 2].map(() => new Float32Array(900 * 600).fill(0.075)) }, usual = starCurve(layer, sky), same = starCurve(layer, sky, {}), roomy = starCurve(layer, sky, { part: 0.05, few: 0.003, cover: 1 }), count = (r, v) => r.ch[1].reduce((n, x) => n + (x > v), 0);
  assert.deepEqual(same.ch[1], usual.ch[1]); assert.ok(count(roomy, 0.1) > 1.5 * count(usual, 0.1), 'more stars'); assert.ok(count(roomy, 0.8) > 2 * count(usual, 0.8), 'white cores'); assert.equal(STAR.part, 0.01);
});

test('the faint stars are held back everywhere alike, by the usual share of the sky', () => { const { layer } = starsOf(60, 9000), sky = { W: 900, H: 600, ch: [0, 1, 2].map(() => new Float32Array(900 * 600).fill(0.075)) }, r = starCurve(layer, sky, { part: 0.05, few: 0.003 }); assert.ok(r.held > 0); near(r.cover, STAR.cover, 0.002, 'share of the sky under stars'); });

test('the steps say what they did', async () => {
  const seen = [], b = brief('star_cluster_open'), img = { W: 1, H: 1, ch: [[0], [0], [0]] };
  const h = measuredHandlers({ onPixels: async (_c, id, work) => work(img), pixelsOf: async () => img, evenClusterSky: (_i, g) => { seen.push(g.sky, g.grain); return { ch: img.ch, blotches: 0.004, grain: 0.02, nebula: 0 }; }, starCurve: (_i, _p, o) => { seen.push(o); return { ch: img.ch, stars: 5, faint: 1e-5, bright: 1e-3, held: 0.4, cover: 0.06 }; } });
  assert.match((await h.even_cluster_sky({}, null, b, { view_id: 'V' })).text, /blotches.*0\.004.*0\.075/s); assert.match((await h.curve_stars({}, null, b, { view_id: 'S', picture_id: 'V' })).text, /1\.5 times as strong as measured.*6\.0 % of the open sky; the faint ones were held back/s); assert.deepEqual(seen, [0.075, 0.004, { colour: 1.5, part: 0.05, few: 0.003 }]);
  assert.match((await h.even_cluster_sky({}, null, brief('emission_nebula'), { view_id: 'V' })).text, /^REFUSED/); for (const n of ['calm_noise', 'settle_tone', 'settle_colour', 'check_finish', 'raise_core']) assert.match((await h[n]({}, null, b, { view_id: 'V' })).text, /^REFUSED/, n);
});
