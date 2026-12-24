// What a finished picture measures, and which pictures are not worth showing. The numbers are those of the user's own pictures and
// of the test runs of 2026-12-23 (13 targets), measured the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureLevels, pictureFault, pictureColour, settleColour, settleTop } from '../agents/ops/picture-levels.mjs';

const block = v => [v, v * 0.6, v * 0.6, 0.004, 0.003], many = (n, v) => Array.from({ length: n }, (_, i) => block(v * (1 + 0.02 * ((i % 11) / 5 - 1))));

test('levels: the sky is the darkest fifth, the object what stands above it, by its strongest colour', () => {
  const l = pictureLevels([...many(600, 0.07), ...many(300, 0.2), ...many(90, 0.5), ...many(10, 0.95)]); assert.ok(Math.abs(l.sky - 0.07) < 0.003); assert.ok(Math.abs(l.area - 0.4) < 0.02); assert.ok(Math.abs(l.middle - 0.2) < 0.01); assert.ok(l.bright > 0.45 && l.bright < 0.55); assert.ok(l.brightest > 0.9); assert.ok(Math.abs(l.white - 0.01) < 0.002);
  assert.equal(pictureLevels(many(500, 0.07)).bright, null, 'nothing above the sky: nothing to say about the object'); assert.equal(pictureLevels([]), null);
});

const at = (sky, bright, brightest, white = 0) => ({ sky, area: 0.3, faint: 0.1, middle: 0.2, bright, brightest, white: white / 100 });
test('the pictures the user kept pass', () => {
  for (const [l, nebula] of [[at(0.047, 0.45, 0.7), true], [at(0.094, 0.33, 0.6), true], [at(0.07, 0.7, 0.85, 0.03), true], [at(0.06, 0.69, 0.95, 0.63), false], [at(0.094, 0.62, 0.78, 0.03), false], [at(0.133, 0.6, 0.69), false]]) assert.equal(pictureFault(l, { nebula }), null, JSON.stringify(l));
});

test('dark parts cut out in black are a fault; dark lanes as in the user\'s pictures are not', () => {
  const l = (v) => pictureLevels([...many(30, v), ...many(570, 0.07), ...many(300, 0.2), ...many(100, 0.6)]); assert.ok(Math.abs(l(0.028).dark - 0.4) < 0.05, String(l(0.028).dark));
  assert.match(pictureFault(l(0.028), { nebula: true }).text, /cut out in black/); assert.equal(pictureFault(l(0.055), { nebula: true }), null); assert.equal(pictureFault(l(0.045), { nebula: false }), null);
});

test('burnt out, sky gone, object lost in the dark: a fault with its name; how bad it is can be compared', () => {
  const f = (l, nebula = true) => pictureFault(l, { nebula })?.text;
  assert.match(f(at(0.06, 0.82, 0.98, 3.36)), /burnt out/); assert.match(f(at(0.06, 0.6, 0.95, 0.37)), /burnt out/); assert.match(f(at(0.07, 0.8, 0.99, 3), false), /burnt out/); assert.match(f(at(0.012, 0.46, 0.8)), /sky much too dark/); assert.match(f(at(0.17, 0.46, 0.8)), /sky much too bright/);
  assert.match(f(at(0.055, 0.2, 0.57)), /object much too dim/); assert.match(f(at(0.09, 0.26, 0.46), false), /object much too dim/); assert.equal(f({ sky: 0.07, area: 0, bright: null, brightest: null, white: 0 }), undefined); assert.equal(pictureFault(null, { nebula: true }), null);
  const by = (l) => pictureFault(l, { nebula: true }).by; assert.ok(by(at(0.012, 0.46, 0.8)) > by(at(0.035, 0.46, 0.8))); assert.ok(by(at(0.06, 0.8, 0.98, 8)) > by(at(0.06, 0.6, 0.94, 0.4)));
});

/** A PixInsight that knows one picture as blocks and applies curves to it: K to every channel, S to the colour. */
function picture(rows) {
  const at = (pts, x) => { const i = Math.max(1, pts.findIndex(p => p[0] >= x)), [a, b] = [pts[i - 1], pts[i]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); }, curves = [];
  return { curves, get rows() { return rows; }, measure: async () => rows, curve: async (_c, _id, channel, pts) => { curves.push([channel, pts]); rows = rows.map(r => { const c = r.slice(0, 3); if (channel === 'K') return [...c.map(x => at(pts, x)), r[3], r[4]]; const m = Math.max(...c), s = m ? (m - Math.min(...c)) / m : 0, f = s ? at(pts, s) / s : 1; return [...c.map(x => m - (m - x) * f), r[3], r[4]]; }); } };
}
const nebula = (sat, top = 0.7) => Array.from({ length: 2000 }, (_, i) => { const o = i % 5 < 2, x = o ? 0.2 + (top - 0.2) * ((i * 0.618) % 1) ** 2 : 0.07 * (1 + 0.02 * ((i * 0.755) % 1 - 0.5)), s = o ? sat : 0.02; return [x, x * (1 - s), x * (1 - s * 0.9), 0.003, 0.002]; });

test('colour: one wanted strength, reached from below and from above; what fits is left alone; weak colour is not forced', async () => {
  assert.ok(Math.abs(pictureColour(nebula(0.8)) - 0.8) < 0.01); assert.equal(pictureColour(many(500, 0.07)), null);
  for (const from of [0.85, 0.52]) { const p = picture(nebula(from)), r = await settleColour({}, 'V', 0.64, { ops: p }); assert.ok(Math.abs(pictureColour(p.rows) - 0.64) < 0.02, `${from} -> ${pictureColour(p.rows)}`); assert.ok(p.curves.every(c => c[0] === 'S')); assert.ok(Math.abs(r.after - 0.64) < 0.035 && Math.abs(r.before - from) < 0.01); }
  const nearly = picture(nebula(0.612)); await settleColour({}, 'V', 0.64, { ops: nearly }); assert.ok(pictureColour(nearly.rows) > 0.625, `the paid Rosette stopped at 0.61: ${pictureColour(nearly.rows)}`);
  const fits = picture(nebula(0.63)); await settleColour({}, 'V', 0.64, { ops: fits }); assert.deepEqual(fits.curves, []);
  const weak = picture(nebula(0.2)); await settleColour({}, 'V', 0.64, { ops: weak }); assert.ok(pictureColour(weak.rows) < 0.3, 'colour that is hardly there stays weak'); const none = picture(many(500, 0.07)); await settleColour({}, 'V', 0.64, { ops: none }); assert.deepEqual(none.curves, []);
});

test('the brightest parts are eased back only when they went past the limit, and the rest of the picture stays', async () => {
  const p = picture(nebula(0.5, 0.99)), before = pictureLevels(p.rows); await settleTop({}, 'V', 0.86, { ops: p }); const l = pictureLevels(p.rows); assert.ok(before.brightest > 0.95); assert.ok(l.brightest <= 0.865 && l.brightest > 0.8, String(l.brightest)); assert.ok(Math.abs(l.middle - before.middle) < 0.01); assert.equal(p.curves.length, 1);
  const pts = p.curves[0][1]; assert.ok(pts.every((q, i) => !i || (q[0] > pts[i - 1][0] && q[1] > pts[i - 1][1])), 'always rising: structure stays');
  const fine = picture(nebula(0.5, 0.8)); await settleTop({}, 'V', 0.86, { ops: fine }); assert.deepEqual(fine.curves, []);
});

// IC1805 with Ha, 2026-12-24: the small bright nebula at its edge was full while 99.5 % of the object stayed below the limit.
test('a small spot that is full is eased back too', async () => {
  const p = picture([...nebula(0.5, 0.8), ...Array.from({ length: 3 }, () => [0.99, 0.5, 0.5, 0.003, 0.002])]); assert.ok(pictureLevels(p.rows).brightest < 0.86); assert.ok(pictureLevels(p.rows).peak > 0.98);
  await settleTop({}, 'V', 0.86, { ops: p }); const l = pictureLevels(p.rows); assert.ok(l.peak <= 0.915, String(l.peak)); assert.ok(l.brightest > 0.7, String(l.brightest));
});

// Rosette, 2026-12-24 (paid run aba957f6): rims a few pixels wide were full in 12.6 % of a 50 px block, which no block median shows.
test('a thin rim that is full is eased back, and only what is brighter than the rest of the object', async () => {
  const p = picture(nebula(0.5, 0.78)), before = pictureLevels(p.rows); await settleTop({}, 'V', 0.86, { ops: { ...p, spot: async () => 1 } }); assert.equal(p.curves.length, 1); const pts = p.curves[0][1], y = x => { const i = Math.max(1, pts.findIndex(q => q[0] >= x)), [a, b] = [pts[i - 1], pts[i]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); };
  assert.ok(y(1) <= 0.92 && y(1) > 0.88, `the rim: ${y(1)}`); assert.ok(Math.abs(y(before.brightest) - before.brightest) < 0.01, 'the object stays as bright as it was');
  assert.ok(pts.every((q, i) => !i || (q[0] - pts[i - 1][0] >= 0.02 && q[1] > pts[i - 1][1])), JSON.stringify(pts)); const slope = pts.slice(1).map((q, i) => (q[1] - pts[i][1]) / (q[0] - pts[i][0])); assert.ok(slope.every((s, i) => !i || s <= slope[i - 1] + 1e-3), `no kink upwards: ${slope}`);
  const fine = picture(nebula(0.5, 0.78)); await settleTop({}, 'V', 0.86, { ops: { ...fine, spot: async () => 0.91 } }); assert.deepEqual(fine.curves, []);
  const all = picture(nebula(0.5, 0.99)); await settleTop({}, 'V', 0.86, { ops: { ...all, spot: async () => 1 } }); const l = pictureLevels(all.rows); assert.ok(l.brightest <= 0.865 && l.peak <= 0.915, `${l.brightest} ${l.peak}`);
});
