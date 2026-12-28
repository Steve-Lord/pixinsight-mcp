// Nebulae and small galaxies in the star layer, told from stars by the Gaia catalogue (user's idea, 2026-12-23):
// a spot is no star when the catalogue's stars on it do not explain its light.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { CLEAR_IN_GALAXIES, findNebulaeByCatalogue, catalogueStarsPjsr, saveCatalogueStars, skyAround, STAR_CATALOGUE_DEFAULTS as D } from '../agents/ops/star-catalogue.mjs';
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

test('stars alone: nothing', () => { const { a, cat } = field(); const r = find(a, cat); assert.deepEqual([r.parts.length, r.weight === null, r.reason], [0, true, undefined]); });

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
  assert.match(far.reason, /do not fit/); assert.ok(far.weight === null);
});

test('too few stars: not used; a burnt-out core is left alone', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4);
  assert.match(find(a, cat.slice(0, 40)).reason, /too few/);
  assert.match(find(a, []).reason, /too few/);
  assert.equal(find(a, cat, { exclude: [[250, 200, 350, 300]] }).parts.length, 0);
});

// ---- 2026-12-26: star halos, clusters and single stars that were taken for nebulae ----

test('a list far deeper than the picture is cut where the picture ends (Milky Way: 17 million stars for 11 million pixels)', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4);
  const deep = cat.slice(); for (let k = 0; k < 90000; k++) deep.push([rnd() * W, rnd() * H, 16.6 + 3.4 * rnd()]);
  const r = find(a, deep);
  assert.equal(r.reason, undefined); assert.equal(r.parts.length, 1); assert.ok(Math.abs(r.depth - 16.5) < 0.2, `depth ${r.depth}`);
});

test('listed stars outside the picture do not count (a mosaic with curved edges)', () => {
  const { a, cat } = field(); for (let y = 0; y < H; y++) for (let x = 400; x < W; x++) a[y * W + x] = 0;
  blob(a, 300, 250, 0.004, 4);
  const r = find(a, cat); assert.equal(r.reason, undefined); assert.equal(r.parts.length, 1);
});

test('nothing is taken at the rim of the picture inside the frame, where the lens smears the stars (Milky Way mosaic)', () => {
  const { a, cat, star } = field(); for (let y = 4; y < H; y += 8) for (let x = 4; x < W; x += 8) if (Math.hypot(x - 300, y - 250) > 16) a[Math.floor(y + 3 * rnd()) * W + Math.floor(x + 3 * rnd())] += 0.001;
  blob(a, 300, 250, 0.006, 5); const near = r => r.parts.filter(p => Math.hypot(p.x - 300, p.y - 250) < 6).length;
  assert.equal(near(find(a, cat)), 1, 'inside the picture');
  for (let y = 0; y < H; y++) for (let x = 318; x < W; x++) a[y * W + x] = 0;
  assert.equal(near(find(a, cat)), 0, 'beside its rim');
});

/** Light around a star that falls off like a star's own, with `part` of the star's light in it. */
const glow = (a, cx, cy, k, lumps = () => 1) => { for (let y = cy - 30; y <= cy + 30; y++) for (let x = cx - 30; x <= cx + 30; x++) { const r = Math.hypot(x - cx, y - cy); a[y * W + x] += k / (4 + r * r) * Math.exp(-r / 14) * lumps(x - cx, y - cy); } };

test('the glow around a star stays with its star, also when it is far brighter than a halo (M42: HD 36917)', () => {
  const { a, cat, star } = field(); star(300, 250, 0.6); glow(a, 300, 250, 0.5);
  const r = find(a, cat, { minOffset: 0 });
  assert.equal(r.parts.length, 1, 'by its light alone it would be a nebula'); assert.ok(r.parts[0].share > 0.1 && r.parts[0].share < 0.6, `share ${r.parts[0].share}`);
  assert.equal(find(a, cat).parts.length, 0);
});

test('a nebula around a brighter star is off its centre and goes back (IC 1805; the Lagoon Nebula in a wide field)', () => {
  const { a, cat, star } = field(); star(300, 250, 0.6); glow(a, 300, 250, 0.5, x => (x > 0 ? 1.5 : 0.5));
  assert.equal(find(a, cat).parts.length, 1);
});

test('a very bright star that Gaia does not list stays whole, also with a faint listed star on it (Altair, Deneb)', () => {
  const { a, cat, star } = field(); star(300, 250, 3, false, 0.02); cat.push([301, 250, 16], [312, 255, 16.2], [290, 243, 16.1]);
  const r = find(a, cat); assert.equal(r.parts.length, 0); assert.ok(r.weight === null);
});

test('the uneven glow of a very bright unlisted star is measured against that star, not against the faint listed one in it (Altair)', () => {
  const { a, cat, star } = field(); star(300, 250, 0.9, false); glow(a, 300, 250, 0.3, x => (x > 0 ? 1.5 : 0.5)); cat.push([300, 250, G(0.02)]);
  assert.equal(find(a, cat).parts.length, 0);
});

test('a nebula with more light than the star in its exact centre goes back (a planetary nebula)', () => {
  const { a, cat, star } = field(); blob(a, 300, 250, 0.01, 8); star(300, 250, 0.1);
  assert.equal(find(a, cat).parts.length, 1);
});

test('a diffraction spike of a bright star stays a star (M45); as long a streak that points at none goes back', () => {
  const spike = turn => { const { a, cat, star } = field(); star(262, 250, 0.9); for (let d = -30; d <= 30; d += 0.25) star(312 + d * Math.cos(turn), 250 + d * Math.sin(turn), 0.0008, false); return find(a, cat).parts; };
  assert.equal(spike(0.9).length, 1, 'at an angle to it'); assert.equal(spike(0).length, 0, 'along the line to the star');
});

test('single stars and pairs that the catalogue lacks stay stars (M31)', () => {
  const { a, cat, star } = field(); star(300, 250, 0.02, false); star(285, 215, 0.02, false); star(290, 218, 0.012, false);
  assert.equal(find(a, cat).parts.length, 0);
});

// M33, 2026-12-27: of two blue star clouds StarXTerminator took only the bright points (38 and 44 px); too small and too pointed for a find, they went dark in the picture.
test('in a galaxy a small spot that Gaia does not list is no star when it is clearly brighter than what Gaia still lists and stands well apart', () => {
  const at = (spots, o = { clear: CLEAR_IN_GALAXIES }) => { const { a, cat, star } = field(); for (const s of spots) star(...s); return find(a, cat, o); };
  const r = at([[300, 250, 0.012, false]]); assert.equal(r.parts.length, 1); assert.ok(Math.hypot(r.parts[0].x - 300, r.parts[0].y - 250) < 2); assert.equal(r.weight[250 * W + 300], 1); assert.equal(at([[300, 250, 0.012, false]], {}).parts.length, 0, 'elsewhere it stays a star'); assert.equal(at([[300, 250, 0.008, false]]).parts.length, 1, 'one and a half times is enough, a third blue cloud had 1.6');
  assert.equal(at([[300, 250, 0.012, true]]).parts.length, 0, 'a listed star'); assert.equal(at([[300, 250, 0.005, false]]).parts.length, 0, 'as faint as what Gaia may miss');
  const crowd = []; for (let i = -40; i <= 40; i += 9) for (let j = -40; j <= 40; j += 9) crowd.push([300 + i, 250 + j, 0.012, false]); assert.equal(at(crowd).parts.length, 0, 'a crowd of them');
  assert.equal(at([[300, 250, 0.9, false]]).parts.length, 0, 'a very bright star that Gaia lacks');
});

test('a group of faint stars is no find where such groups arise by chance, and one where they do not (IC 1396; NGC 592 in M33)', () => {
  const group = (star) => { for (const [x, y] of [[298, 247], [302, 249], [299, 252], [303, 254], [300, 257]]) star(x, y, 0.003, false); };
  const empty = field(); group(empty.star); assert.equal(find(empty.a, empty.cat).parts.length, 1);
  const full = field(); group(full.star);
  for (let k = 0; k < 1500; k++) { const x = rnd() * W, y = rnd() * H; if (Math.hypot(x - 300, y - 250) > 48) full.star(x, y, 0.003, false); }
  assert.equal(find(full.a, full.cat, { maxChance: 1e9 }).parts.filter(p => Math.hypot(p.x - 300, p.y - 252) < 5).length, 1, 'without this rule');
  assert.equal(find(full.a, full.cat).parts.filter(p => Math.hypot(p.x - 300, p.y - 252) < 5).length, 0);
});

test('a glow that the fainter stars of the catalogue add up to is a cluster (M22, M55); one they do not explain is a nebula', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4);
  let light = 0; for (let y = 235; y <= 265; y++) for (let x = 285; x <= 315; x++) light += a[y * W + x];
  const flux = light / (0.004 * 2 * Math.PI * 1.96), many = Array.from({ length: 400 }, (_, k) => [300 + 5 * Math.cos(k) * (k % 20) / 20, 250 + 5 * Math.sin(k) * (k % 20) / 20, 16.5 - 2.5 * Math.log10(flux / 400)]);
  const boxes = [], ask = list => (x0, y0, x1, y1) => { boxes.push([x0, y0, x1, y1]); return list.filter(s => s[0] >= x0 && s[0] <= x1 && s[1] >= y0 && s[1] <= y1); };
  const run = list => findNebulaeByCatalogue(a, W, H, NOISE, cat, { ...D, listG: 16.5 }, ask(list));
  assert.equal(run(many).parts.length, 0, 'cluster');
  assert.equal(boxes.length, 1, 'asked for the find only'); assert.ok(boxes[0][0] < 290 && boxes[0][2] > 310);
  const evenly = []; for (let y = 150; y < 350; y += 2) for (let x = 200; x < 400; x += 2) evenly.push([x, y, 16.5 - 2.5 * Math.log10(flux / 40)]);
  assert.equal(run(evenly).parts.length, 1, 'as many stars all around: they are not its light');
  assert.equal(run([]).parts.length, 1);
  assert.equal(findNebulaeByCatalogue(a, W, H, NOISE, cat, { ...D }, () => { throw new Error('the list goes to the end already'); }).parts.length, 1);
});

test('the sky position of a pixel comes from the listed stars around it, both ways', () => {
  const rd = Math.PI / 180, list = []; seed = 3;
  const px = (ra, dec) => { const d0 = -24 * rd, d = dec * rd, e = (ra - 280) * rd, c = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(e); return [1500 - 120 / rd * Math.cos(d) * Math.sin(e) / c * 0.9, 900 + 120 / rd * (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(e)) / c]; };
  for (let k = 0; k < 4000; k++) { const ra = 270 + 20 * rnd(), dec = -31 + 14 * rnd(); list.push([...px(ra, dec), 9, ra, dec]); }
  const [X, Y] = px(276.3, -26.1), s = skyAround(list, X, Y);
  assert.ok(Math.hypot((s.ra - 276.3) * Math.cos(26.1 * rd), s.dec + 26.1) * 3600 < 10, JSON.stringify([s.ra, s.dec]));
  assert.ok(Math.abs(s.degrees * 120 - 1) < 0.15, `degrees per pixel ${s.degrees}`);
  const [x, y] = px(276.5, -26.0), p = s.toPixel(276.5, -26.0); assert.ok(Math.hypot(p[0] - x, p[1] - y) < 0.3, JSON.stringify([p, x, y]));
  assert.equal(skyAround(list.map(q => q.slice(0, 3)), X, Y), null, 'an older list without sky positions');
});

test('the PixInsight script holds both rules; the catalogue comes from a file, shifted by the crops', () => {
  const s = restoreNebulaePjsr('M33', 'M33_stars', {}, { file: "/tmp/it's.json", x0: 12, y0: 7 });
  assert.doesNotThrow(() => new Function(s)); assert.ok(!/\b(export|import)\b/.test(s));
  for (const p of ['function findNebulaeByCatalogue', 'function findNebulaeInStars', 'function connectedParts', '"/tmp/it\'s.json"']) assert.ok(s.includes(p), p);
  assert.match(s, /\n\(function \(\) \{\nvar __bw[\s\S]*return JSON\.stringify\(__o\);\n\}\)\(\);\s*$/, 'pixel loops outside a function run 200 x slower in PixInsight (9 s here)');
  const plain = restoreNebulaePjsr('M33', 'M33_stars');
  assert.doesNotThrow(() => new Function(plain)); assert.match(plain, /__file = null/);
  assert.match(restoreNebulaePjsr('A', 'B', { catalogue: { minArea: 47 } }, { file: 'f', x0: 0, y0: 0 }), /"minArea":47/);
});

/** Runs a PixInsight script with stand-ins for what it uses. sky = [[ra, dec, G], ...]; views = { id: Float32Array } of W x H. */
function pi({ sky = [], views = {}, files = {}, size = [W, H], searches = [], solved = true }) {
  const [w, h] = size, scale = 0.01;   // degrees per pixel
  class Gaia { static DataRelease_3 = 3; executeGlobal() {
    const near = sky.filter(s => s[2] >= this.magnitudeLow && s[2] <= this.magnitudeHigh && Math.hypot((s[0] - this.centerRA) * Math.cos(this.centerDec * Math.PI / 180), s[1] - this.centerDec) <= this.radius);
    searches.push({ low: this.magnitudeLow, high: this.magnitudeHigh, radius: this.radius, found: near.length }); this.excessCount = Math.max(0, near.length - this.sourceLimit); this.list = near.slice(0, this.sourceLimit); return true; }
    get sources() { return this.list.map(s => [s[0], s[1], 0, 0, 0, s[2]]); } }
  const image = a => ({ width: w, height: h, numberOfChannels: 1, getSamples: (to) => to.set(a), setSamples: (from) => a.set(from) });
  const view = id => ({ isNull: !views[id], hasAstrometricSolution: solved, mainView: { image: views[id] && image(views[id]), beginProcess() {}, endProcess() {} },
    imageToCelestial: p => ({ x: 180 - (p.x - w / 2) * scale, y: (p.y - h / 2) * scale }), celestialToImage: p => ({ x: w / 2 - (p.x - 180) / scale, y: h / 2 + p.y / scale }) });
  return script => JSON.parse(vm.runInNewContext(script, { Gaia, ImageWindow: { windowById: view }, Point: function (x, y) { this.x = x; this.y = y; }, Rect: function () {}, File: { readTextFile: p => files[p], writeTextFile: (p, s) => { files[p] = s; } } }));
}
const skyOf = (x, y, m) => [180 - (x + 0.5 - W / 2) * 0.01, (y + 0.5 - H / 2) * 0.01, m];

test('fetching goes on magnitude by magnitude and ends where the stars would run together', () => {
  const sky = []; for (let k = 0; k < 40000; k++) sky.push(skyOf(rnd() * W, rnd() * H, 6 + 11 * Math.pow(rnd(), 0.2)));
  const files = {}, searches = [], o = pi({ sky, views: { A: new Float32Array(1) }, files, searches })(catalogueStarsPjsr('A', 'c.json')), saved = JSON.parse(files['c.json']);
  assert.ok(o.stars <= W * H / 25 && o.stars > W * H / 100, `${o.stars} stars`); assert.equal(saved.stars.length, o.stars); assert.equal(saved.maxG, o.maxG);
  assert.equal(o.maxG, searches.at(-1).high - 1, 'the last search was too much'); assert.ok(o.maxG < 17);
  assert.equal(saved.stars.filter(s => s[2] <= o.maxG).length, sky.filter(s => s[2] <= o.maxG).length, 'complete down to there');
  const [x, y, m, ra, dec] = saved.stars[5], back = skyOf(x, y, m); assert.ok(Math.abs(back[0] - ra) < 1e-3 && Math.abs(back[1] - dec) < 1e-3, 'place on the picture and in the sky');
  const few = pi({ sky: sky.slice(0, 3000), views: { A: new Float32Array(1) }, files })(catalogueStarsPjsr('A', 'c.json')); assert.deepEqual([few.stars, few.maxG], [3000, 17]);
});

test('fetching: the list is read once per search, and every obstacle is named', async () => {
  const s = catalogueStarsPjsr('M33', '/tmp/c.json');
  assert.equal(s.match(/\.sources\b/g).length, 1, 'the getter copies the whole list at every access');
  assert.deepEqual(pi({ views: { M33: new Float32Array(1) }, solved: false })(s), { reason: 'no plate solution' }); assert.match(pi({})(s).reason, /not found/);
  assert.deepEqual(await saveCatalogueStars({ pjsr: async () => ({ status: 'success', outputs: { consoleOutput: '{"stars":2835,"maxG":17}' } }) }, 'M33', '/tmp/c.json'), { stars: 2835, maxG: 17, file: '/tmp/c.json', x0: 0, y0: 0 });
  assert.deepEqual(await saveCatalogueStars({ pjsr: async () => ({ status: 'success', outputs: { consoleOutput: '{"reason":"no plate solution"}' } }) }, 'M33', '/tmp/c.json'), { reason: 'no plate solution' });
  assert.deepEqual(await saveCatalogueStars({ pjsr: async () => ({ status: 'error', error: { message: 'Gaia is not defined' } }) }, 'M33', '/tmp/c.json'), { reason: 'Gaia is not defined' });
});

/** The made field as PixInsight has it, moved by a crop of 12, 7: star layer, starless layer with noise, saved list. */
function layers(a, cat, maxG = 17) {
  const less = new Float32Array(W * H).map(() => 0.01 + NOISE * 0.8 * (rnd() + rnd() - 1)), stars = cat.map(([x, y, m]) => { const s = skyOf(x, y, m); return [x + 12, y + 7, m, s[0], s[1]]; });
  return { views: { N: less, N_stars: a }, files: { 'c.json': JSON.stringify({ maxG, stars }) }, catalogue: { file: 'c.json', maxG, x0: 12, y0: 7 } };
}

test('in PixInsight: a nebula goes back, a cluster does not; the fainter stars are asked for around the find only', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.004, 4); const sum = a[250 * W + 300];
  const { views, files, catalogue } = layers(a.slice(), cat, 16.5), searches = [], script = restoreNebulaePjsr('N', 'N_stars', {}, catalogue);
  const r = pi({ views, files, searches })(script); assert.equal(r.by, 'catalogue'); assert.equal(r.parts.length, 1); assert.ok(views.N[250 * W + 300] > 0.9 * sum + 0.01);
  assert.equal(searches.length, 1); assert.equal(searches[0].low, 16.5); assert.ok(searches[0].radius < 0.6, `${searches[0].radius} degrees, the picture has 7.8`);
  const members = Array.from({ length: 300 }, (_, k) => skyOf(300 + 5 * Math.cos(k) * (k % 20) / 20, 250 + 5 * Math.sin(k) * (k % 20) / 20, 16.51 + 0.4 * rnd()));
  const two = layers(a.slice(), cat, 16.5), c = pi({ views: two.views, files: two.files, sky: members })(script); assert.deepEqual([c.by, c.applied, c.parts.length], ['catalogue', false, 0]);
});

test('in PixInsight: where the stars run together nothing is moved; the rule by shape would take clusters for nebulae', () => {
  const { a, cat } = field(); blob(a, 300, 250, 0.006, 7);
  const three = cat.flatMap(([x, y, m]) => [[x, y, m], [x + 1, y, m], [x, y + 1, m]]), { views, files, catalogue } = layers(a, three);
  const r = pi({ views, files })(restoreNebulaePjsr('N', 'N_stars', {}, catalogue)); assert.equal(r.applied, false); assert.match(r.reason, /too few single stars/); assert.equal(r.by, 'catalogue');
  assert.match(restoreNebulaeReport('N', r), /none.*too few single stars/);
  const none = pi({ views: layers(a, cat).views })(restoreNebulaePjsr('N', 'N_stars', {}, { reason: 'no plate solution' })); assert.deepEqual([none.by, none.catalogueReason], ['shape', 'no plate solution'], 'without a list the shape has to do');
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
  assert.match(src, /return \{ x0: left, y0: top \}/); assert.match(src, /galaxy && .*clear: CLEAR_IN_GALAXIES/);
});
