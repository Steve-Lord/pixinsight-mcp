// Nebulae and small galaxies in the star layer, told from stars by the Gaia catalogue (user's idea, 2026-12-23):
// a spot is no star when the catalogue's stars on it do not explain its light.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findNebulaeByCatalogue, catalogueStarsPjsr, saveCatalogueStars, STAR_CATALOGUE_DEFAULTS as D } from '../agents/ops/star-catalogue.mjs';
import { restoreNebulaePjsr, restoreNebulaeReport, moveNebulae } from '../agents/ops/star-nebula.mjs';

const W = 600, H = 500, NOISE = 5e-5;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const G = pk => 10.5 - 2.5 * Math.log10(pk);   // 0.004 = G 16.5, the faintest in the made catalogue

/** 300 stars on a jittered grid with their catalogue, room left free around (300, 250). */
function field() {
  seed = 7;
  const a = new Float32Array(W * H), cat = [];
  const star = (x, y, pk, listed = true, halo = 0) => {
    for (let j = -30; j <= 30; j++) for (let i = -30; i <= 30; i++) {
      const X = Math.round(x) + i, Y = Math.round(y) + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const r2 = (X - x) ** 2 + (Y - y) ** 2;
      a[Y * W + X] = Math.min(1, a[Y * W + X] + pk * Math.exp(-r2 / 3.92) + halo * Math.exp(-r2 / 128));
    }
    if (listed) cat.push([x, y, G(pk)]);
  };
  let k = 0;
  for (let gy = 0; gy < 17; gy++) for (let gx = 0; gx < 20; gx++) {
    const x = 15 + gx * 30 + rnd() * 6, y = 14 + gy * 29 + rnd() * 6;
    if (Math.hypot(x - 300, y - 250) < 60) continue;
    star(x, y, k++ % 11 === 0 ? 0.5 + 0.4 * rnd() : 0.004 * Math.pow(40, rnd()));
  }
  return { a, cat, star };
}
const blob = (a, cx, cy, pk, s) => { for (let y = cy - 30; y <= cy + 30; y++) for (let x = cx - 30; x <= cx + 30; x++) a[y * W + x] += pk * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s)); };
const find = (a, cat, o = {}) => findNebulaeByCatalogue(a, W, H, NOISE, cat, { ...D, ...o });

test('a spot without a catalogue star is found, all catalogue stars stay stars', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4);
  const r = find(a, cat);
  assert.equal(r.reason, undefined); assert.equal(r.parts.length, 1);
  assert.ok(Math.hypot(r.parts[0].x - 300, r.parts[0].y - 250) < 2);
  assert.equal(r.weight[250 * W + 300], 1);
  for (const [x, y] of cat) assert.equal(r.weight[Math.round(y) * W + Math.round(x)], 0);
});

test('stars alone: nothing', () => { const { a, cat } = field(); const r = find(a, cat); assert.deepEqual([r.parts.length, r.weight, r.reason], [0, null, undefined]); });

test('a small galaxy touching a star: the galaxy goes back, the star keeps its light', () => {
  const { a, cat, star } = field(); blob(a, 300, 250, 0.004, 3.2); star(307, 250, 0.03);
  const before = a.slice(), r = find(a, cat);
  assert.equal(r.parts.length, 1); assert.equal(r.parts[0].stars, 1);
  const less = new Float32Array(W * H); moveNebulae(a, less, r.weight);
  assert.ok(less[250 * W + 298] > 0.9 * before[250 * W + 298], 'galaxy');
  assert.ok(a[250 * W + 307] > 0.027, 'star');
});

test('a star in front of a nebula leaves no hole in it', () => {
  const { a, cat, star } = field(); blob(a, 300, 250, 0.006, 7); star(300, 250, 0.02);
  const r = find(a, cat), less = new Float32Array(W * H); moveNebulae(a, less, r.weight);
  assert.equal(r.parts.length, 1);
  assert.ok(less[250 * W + 300] > 0.6 * less[250 * W + 305], `under the star ${less[250 * W + 300]}, beside it ${less[250 * W + 305]}`);
  assert.ok(a[250 * W + 300] > 0.018);
});

test('a nebula centre that Gaia lists as a faint star goes back whole (IC 135)', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.03, 4); cat.push([300, 250, G(0.004)]);
  const r = find(a, cat), less = new Float32Array(W * H), all = a[250 * W + 300]; moveNebulae(a, less, r.weight);
  assert.equal(r.parts.length, 1);
  assert.ok(less[250 * W + 300] > 0.999 * all, `${less[250 * W + 300]} of ${all}`);
});

test('several listed stars close together inside a nebula leave no pieces of it behind (NGC 604)', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.03, 5);
  for (const [x, y] of [[300, 250], [304, 251], [298, 254], [301, 246]]) cat.push([x, y, G(0.004)]);
  const r = find(a, cat); moveNebulae(a, new Float32Array(W * H), r.weight);
  let top = 0; for (let y = 240; y <= 260; y++) for (let x = 290; x <= 310; x++) top = Math.max(top, a[y * W + x]);
  assert.ok(top < 1e-4, `brightest pixel left ${top}`);
});

test('the halo of a bright star is not taken: it is small against the star itself', () => {
  const { a, cat, star } = field(); star(300, 250, 60, true, 0.004);
  assert.equal(find(a, cat).parts.length, 0);
  assert.ok(find(a, cat, { minShare: 0 }).parts.length > 0, 'the share is what decides');
});

test('a bright star missing in the catalogue stays a star', () => {
  const { a, cat, star } = field(); star(300, 250, 0.9, false);
  assert.equal(find(a, cat).parts.length, 0);
});

test('chains of stars fainter than the catalogue stay stars in a crowded field', () => {
  const { a, cat, star } = field();
  const chain = (x, y) => { for (let k = 0; k < 5; k++) star(x + k * 3.4, y + (k % 2) * 2, 0.0025, false); };
  chain(293, 250);
  assert.equal(find(a, cat).parts.length, 1, 'alone in an empty field it is no chance group');
  for (let y = 205; y < 300; y += 12) for (let x = 250; x < 350; x += 22) if (Math.hypot(x - 300, y - 250) > 14) chain(x, y);
  assert.equal(find(a, cat).parts.length, 0);
});

test('positions a few pixels off are lined up; far off, the catalogue is not used', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4);
  const near = find(a, cat.map(([x, y, m]) => [x + 3, y - 2, m]));
  assert.equal(near.parts.length, 1); assert.deepEqual(near.offset, [3, -2]);
  const far = find(a, cat.map(([x, y, m]) => [x + 13, y - 12, m]));
  assert.match(far.reason, /do not fit/); assert.equal(far.weight, null);
});

test('too few stars: not used; a burnt-out core is left alone', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4);
  assert.match(find(a, cat.slice(0, 40)).reason, /too few/);
  assert.match(find(a, []).reason, /too few/);
  assert.equal(find(a, cat, { exclude: [[250, 200, 350, 300]] }).parts.length, 0);
});

test('the PixInsight script holds both rules; the catalogue comes from a file, shifted by the crops', () => {
  const s = restoreNebulaePjsr('M33', 'M33_stars', {}, { file: "/tmp/it's.json", x0: 12, y0: 7 });
  assert.doesNotThrow(() => new Function(s)); assert.ok(!/\b(export|import)\b/.test(s));
  for (const p of ['function findNebulaeByCatalogue', 'function findNebulaeInStars', 'function connectedParts', '- 12', '- 7', '"/tmp/it\'s.json"']) assert.ok(s.includes(p), p);
  assert.match(s, /\n\(function \(\) \{\nvar __bw[\s\S]*return JSON\.stringify\(__o\);\n\}\)\(\);\s*$/, 'pixel loops outside a function run 200 x slower in PixInsight (9 s here)');
  const plain = restoreNebulaePjsr('M33', 'M33_stars');
  assert.doesNotThrow(() => new Function(plain)); assert.match(plain, /__file = null/);
  assert.match(restoreNebulaePjsr('A', 'B', { catalogue: { minArea: 47 } }, { file: 'f', x0: 0, y0: 0 }), /"minArea":47/);
});

test('fetching: the list is read once, to a fixed magnitude, and every obstacle is named', async () => {
  const s = catalogueStarsPjsr('M33', '/tmp/c.json');
  assert.doesNotThrow(() => new Function(s));
  assert.equal(s.match(/\.sources\b/g).length, 1, 'the getter copies the whole list at every access');
  assert.match(s, /p\.x - 0\.5\).*p\.y - 0\.5\)/, 'PixInsight counts from the edge of a pixel, we from its centre');
  assert.match(s, /magnitudeHigh = 17;/); assert.match(s, /no plate solution/);
  assert.deepEqual(await saveCatalogueStars({ pjsr: async () => ({ status: 'success', outputs: { consoleOutput: '{"stars":2835}' } }) }, 'M33', '/tmp/c.json'), { stars: 2835, file: '/tmp/c.json', x0: 0, y0: 0 });
  assert.deepEqual(await saveCatalogueStars({ pjsr: async () => ({ status: 'success', outputs: { consoleOutput: '{"reason":"no plate solution"}' } }) }, 'M33', '/tmp/c.json'), { reason: 'no plate solution' });
  assert.deepEqual(await saveCatalogueStars({ pjsr: async () => ({ status: 'error', error: { message: 'Gaia is not defined' } }) }, 'M33', '/tmp/c.json'), { reason: 'Gaia is not defined' });
});

test('the report says which rule was used', () => {
  const part = { x: 964, y: 1727, area: 642 };
  assert.match(restoreNebulaeReport('M33', { applied: true, parts: [part], by: 'catalogue', matched: 2471 }), /compared with 2471 Gaia stars/);
  assert.match(restoreNebulaeReport('M33', { applied: true, parts: [part], by: 'shape', catalogueReason: 'no plate solution' }), /by shape: no plate solution/);
});

test('prep fetches the stars while the picture still has its coordinates and follows both crops', () => {
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');
  const at = s => { const i = src.indexOf(s); assert.ok(i >= 0, s); return i; };
  const fetch = at('await saveCatalogueStars('), auto = at('cropped(await autoCropViews('), wedge = at('cropped(await cornerWedgeCrop('), use = at('restoreNebulaeFromStars(ctx, viewId, starsId,');
  assert.ok(at('SPCC (${spccProfile.red}') < fetch && fetch < auto && auto < wedge && wedge < use);
  assert.match(src, /return \{ x0: left, y0: top \}/);
});
