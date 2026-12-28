// Bright stars that filled the camera: their colour comes from the Gaia catalogue (agents/ops/star-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { clippedStars, mendClipped, starColoursReport, starlightColour } from '../agents/ops/star-colour.mjs';
import { catalogueStarsPjsr } from '../agents/ops/star-catalogue.mjs';
import { lum } from '../agents/ops/pixels.mjs';
import { mayMendStars, mendsStars } from '../agents/llm/deterministic-prep.mjs';
import fs from 'node:fs';

const near = (a, b, d, what) => assert.ok(Math.abs(a - b) <= d, `${what}: ${a}, not ${b}`), W = 900, H = 600;
const seeded = (s = 7) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
/** 260 stars of magnitude 5 to 12.5 on a grid with some disorder: [x, y, G, ra, dec, BP, RP]. */
const STARS = (() => { const r = seeded(), out = []; for (let i = 0; i < 260; i++) { const G = 5 + 7.5 * Math.sqrt(i / 260), c = 0.2 + 2.2 * r(); out.push([25 + (i * 7 % 26) * 33 + 6 * r(), 25 + Math.floor((i * 7 % 260) / 26) * 58 + 6 * r(), G, 0, 0, G + 0.4 * c, G - 0.6 * c]); } return out; })();
/** Their picture; `ceiling`: no pixel is brighter. */
function picture(ceiling = Infinity, stars = STARS, light = 40) {
  const ch = [0, 1, 2].map(() => new Float32Array(W * H).fill(0.001)); for (const [x, y, G, , , bp, rp] of stars) { const c = starlightColour(bp - rp), l = lum(...c), f = light * 10 ** (-0.4 * G); for (let j = -14; j <= 14; j++) for (let i = -14; i <= 14; i++) { const px = Math.round(x) + i, py = Math.round(y) + j; if (px < 0 || py < 0 || px >= W || py >= H) continue; const v = f * (1 + ((px - x) ** 2 + (py - y) ** 2) / 4.5) ** -2.2; for (let k = 0; k < 3; k++) ch[k][py * W + px] += v * c[k] / l; } }
  return { W, H, ch: ch.map(a => a.map(v => Math.min(v, ceiling + 0.001))) };
}
const layerOf = img => ({ ...img, ch: img.ch.map(a => a.map(v => v - 0.001)) });

test('the colour of a star of a given BP - RP; one like the Sun is white', () => {
  for (const [c, r, b] of [[0.4, 0.91, 1.19], [0.8, 1, 1], [1.5, 1.17, 0.75], [3, 1.63, 0.4]]) { const s = starlightColour(c); near(s[0], r, 0.02, `red at ${c}`); assert.equal(s[1], 1); near(s[2], b, 0.02, `blue at ${c}`); }
});

test('a full camera shows in the peaks: they stop growing with the light of the star; peaks that keep growing are left alone', () => {
  const r = clippedStars(picture(0.05), STARS); for (const c of r.ceiling) near(c, 0.05, 0.004, 'ceiling'); const hit = new Set(r.list.filter(s => s.weight > 0.5).map(s => s.index)); STARS.forEach(([, , G], i) => { if (G < 6.5) assert.ok(hit.has(i), `magnitude ${G}`); if (G > 8.5) assert.ok(!hit.has(i), `magnitude ${G}`); });
  assert.deepEqual(clippedStars(picture(), STARS), { ceiling: [null, null, null], list: [] }); assert.deepEqual(clippedStars(picture(0.05), []), { ceiling: [null, null, null], list: [] });
});

test('one channel can be full alone', () => {
  const img = picture(); img.ch[1] = img.ch[1].map(v => Math.min(v, 0.051)); const r = clippedStars(img, STARS); assert.equal(r.ceiling[0], null); near(r.ceiling[1], 0.05, 0.004, 'green'); assert.equal(r.ceiling[2], null); assert.ok(r.list.length > 5);
});

const at = (img, [x, y], dx = 0) => img.ch.map(a => a[Math.round(y) * W + Math.round(x) + dx]), hue = ([r, g, b]) => [r / g, b / g];
test('a clipped star gets the colour of its light and keeps its brightness; the others keep their own', () => {
  const raw = picture(0.05), layer = layerOf(raw), { list } = clippedStars(raw, STARS), r = mendClipped(layer, STARS, list); assert.equal(r.count, list.length); let seen = 0;
  STARS.forEach((s, i) => { const [a, b] = [at(layer, s), at(r, s)]; if (s[2] < 6.2) { const c = starlightColour(s[5] - s[6]); near(hue(b)[0], c[0], 0.05 * c[0], 'red / green'); near(hue(b)[1], c[2], 0.05 * c[2], 'blue / green'); seen++; } near(lum(...b), lum(...a), 0.005 * lum(...a), 'brightness'); if (!list.some(l => l.index === i)) near(hue(b)[0], hue(a)[0], 0.03 * hue(a)[0], 'its own colour'); }); assert.ok(seen > 3);
});

test('the faint neighbour of a clipped star, 8 px away, keeps its colour', () => {
  const big = [450, 300, 5.5, 0, 0, 5.4, 5.55], small = [458, 300, 9, 0, 0, 10.2, 7.7], own = [...STARS.filter(s => Math.hypot(s[0] - 450, s[1] - 300) > 40), big, small], raw = picture(0.05, own), layer = layerOf(raw), { list } = clippedStars(raw, own), some = list.filter(l => own[l.index] !== small), r = mendClipped(layer, own, some);
  assert.ok(some.some(l => own[l.index] === big)); near(hue(at(r, small))[0], hue(at(layer, small))[0], 0.1 * hue(at(layer, small))[0], 'red / green');
});

test('the colours follow what the camera makes of the other stars', () => {
  const pale = v => v ** 0.6, raw = picture(0.05), layer = layerOf(raw), good = layerOf(picture()); layer.ch = [0, 1, 2].map(c => layer.ch[c].map((v, k) => (good.ch[1][k] > 0 ? Math.min(0.05, good.ch[1][k] * pale(good.ch[c][k] / good.ch[1][k]) * [1.1, 1, 1][c]) : v)));
  const { list } = clippedStars(raw, STARS), r = mendClipped(layer, STARS, list), s = STARS[0], c = starlightColour(s[5] - s[6]); near(hue(at(r, s))[0], 1.1 * pale(c[0]), 0.06, 'red / green'); near(hue(at(r, s))[1], pale(c[2]), 0.06, 'blue / green');
});

test('without BP and RP the colour of the light around it; without a clipped star nothing changes', () => {
  const s0 = [...STARS[0]], raw = picture(0.05), layer = layerOf(raw), { list } = clippedStars(raw, STARS), dark = STARS.map((s, i) => (i ? s : s.slice(0, 5))), r = mendClipped(layer, dark, list), ring = starlightColour(s0[5] - s0[6]); near(hue(at(r, s0))[0], ring[0], 0.08, 'red / green');
  assert.equal(mendClipped(layer, STARS, []).ch, layer.ch); assert.match(starColoursReport({ count: 0 }), /none/); assert.match(starColoursReport({ count: 12, ceiling: [0.05, null, 0.0511] }), /12 .*red 0\.05, blue 0\.051/);
});

test('the saved star list has BP and RP behind the position in the sky', () => { assert.match(catalogueStarsPjsr('V', '/f.json'), /toFixed\(5\), \+\(\+q\[6\]\)\.toFixed\(2\), \+\(\+q\[7\]\)\.toFixed\(2\)\]/); });

test('star clusters and fields of the Milky Way get it; the untouched picture is kept only where it may be needed', () => {
  const kind = (classification, more) => ({ target: { classification }, ...more }); for (const c of ['star_cluster', 'star_cluster_open', 'star_cluster_globular']) assert.ok(mendsStars(kind(c)) && mayMendStars(kind(c)), c);
  assert.ok(mendsStars(kind('milky_way', { _milkyWay: { file: 'f' } }))); assert.ok(!mendsStars(kind('milky_way'))); for (const c of ['mixed_field', 'dark_nebula', 'emission_nebula', 'milky_way']) assert.ok(mayMendStars(kind(c)) && !mendsStars(kind(c)), c); for (const c of ['galaxy_spiral', 'reflection_nebula', undefined]) assert.ok(!mayMendStars(kind(c)) && !mendsStars(kind(c)), c); assert.ok(!mayMendStars(undefined));
  const prep = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8'), order = ['mayMendStars(brief) &&', 'await opts.onAfterCombine(', 'await saveCatalogueStars(', '// SXT — extract stars', 'mendStarColours(ctx'].map(s => prep.indexOf(s)); assert.ok(order.every((v, i) => v > 0 && (!i || v > order[i - 1])), `${order}`);
});
