import test from 'node:test';
import assert from 'node:assert/strict';
import { D, wrap, random, sky, panel, chain } from './widefield-sky.mjs';
import { toGalactic, toEquatorial, planGalacticCanvas, skyAt, gridPoints, makeGrid, pickReference, matchPanels, joinPanels, coverageOf, fillOutline } from '../agents/ops/widefield.mjs';

function lay(panels, { scale = 90, projection = 'plate-carree' } = {}) {
  const canvas = planGalacticCanvas(panels.map(p => p.edges), { scale, projection }), { points } = gridPoints(canvas);
  for (const p of panels) p.grid = makeGrid(canvas, points.map(p.pixelOf), p);
  return canvas;
}

test('galactic coordinates: known points, and back again', () => {
  const [l, b] = toGalactic(266.40500, -28.93617); assert.ok(Math.abs(wrap(l / D)) < 0.001 && Math.abs(b / D) < 0.001, 'the galactic centre');
  assert.ok(Math.abs(toGalactic(192.85948, 27.12825)[1] / D - 90) < 1e-6, 'the north galactic pole');
  for (const [ra, dec] of [[0.5, 10], [83.8, -5.4], [279.2, 38.8], [359.9, -60]]) { const [r2, d2] = toEquatorial(...toGalactic(ra, dec)); assert.ok(Math.abs(wrap(r2 - ra)) < 1e-9 && Math.abs(d2 - dec) < 1e-9); }
});

test('both projections: a canvas pixel names the same sky the panel sees there', () => {
  for (const projection of ['plate-carree', 'gnomonic']) {
    const p = [panel('A', 359, 2), panel('B', 5, -1)], c = lay(p, { projection });
    for (const [x, y] of [[c.W / 2, c.H / 2], [40, 60], [c.W - 50, c.H - 70]]) {
      const [ra, dec] = skyAt(c, x, y), [l, b] = toGalactic(ra, dec);
      if (projection === 'plate-carree') { assert.ok(Math.abs(wrap(l / D - (c.L0 / D + (c.CX - x) * 0.025))) < 1e-9); assert.ok(Math.abs(b / D - (c.B0 / D + (c.CY - y) * 0.025)) < 1e-9); }
      else { const dl = l - c.L0, cc = Math.sin(c.B0) * Math.sin(b) + Math.cos(c.B0) * Math.cos(b) * Math.cos(dl); assert.ok(Math.abs(Math.cos(b) * Math.sin(dl) / cc - (c.CX - x) * c.S) < 1e-9); }
    }
    assert.ok(c.W > 600 && c.W < 840 && c.H > 360 && c.H < 520, `${projection} ${c.W}x${c.H}`);   // about 16 x 11 degrees at 90 arcsec
  }
});

test('panels across galactic longitude 0 stay together', () => { const p = [panel('A', 356, 0), panel('B', 2, 0)]; assert.ok(lay(p).W < 800); });

test('the grid is empty where a panel is far away', () => {
  const p = chain(), c = lay(p), g = p[0].grid; let seen = 0; for (const v of g.gx) if (!Number.isNaN(v)) seen++;
  assert.ok(seen > 50 && seen < g.gx.length); assert.equal(g.gx.length, gridPoints(c).points.length);
});

test('three panels that all overlap: the one with the largest shared area is the reference', () => {
  const p = [panel('A', 30, 0), panel('B', 33, 0), panel('C', 36, 0)]; assert.equal(pickReference(lay(p), p), 'B');
});

test('the reference is the panel that overlaps the most others, the first one on a tie', () => {
  const p = chain().slice(0, 3); assert.equal(pickReference(lay(p), p), 'B'); const two = chain().slice(0, 2); assert.equal(pickReference(lay(two), two), 'A');
});

for (const [name, order, reference] of [['in a row', [0, 1, 2, 3], 'A'], ['in any order', [3, 0, 2, 1], 'A'], ['from the middle', [0, 1, 2, 3], 'C']]) test(`four panels, ${name}: gains found, sky joined`, () => {
  const all = chain(), p = order.map(i => all[i]), c = lay(p), fits = matchPanels(c, p, { reference }), at = id => fits[p.findIndex(q => q.id === id)];
  const truth = { A: [[1, 1, 1], [0, 0, 0]], B: [[0.7, 0.8, 0.9], [0.004, -0.002, 0.003]], C: [[1.3, 1.1, 0.8], [-0.003, 0.005, 0]], D: [[0.9, 1.2, 1.4], [0.002, 0.002, -0.004]] };
  const [rg, ro] = truth[reference];   // everything is expressed in the reference panel's own numbers
  for (const id of 'ABCD') for (let k = 0; k < 3; k++) { const s = truth[id][0][k] / rg[k], o = (truth[id][1][k] - ro[k]) / rg[k]; assert.ok(Math.abs(at(id).fit[k].s / s - 1) < 0.02, `${id}${k} gain ${at(id).fit[k].s} for ${s}`); assert.ok(Math.abs(at(id).fit[k].o - o) < 1.2e-3, `${id}${k} offset ${at(id).fit[k].o} for ${o}`); }
  if (reference === 'A') { assert.equal(at('D').to, 'C'); assert.equal(at('B').to, 'A'); assert.equal(at('A').to, null); }
  const m = joinPanels(c, p, fits); let worst = 0, n = 0;
  for (let y = 0; y < c.H; y += 3) for (let x = 0; x < c.W; x += 3) { const k = y * c.W + x; if (!m.ch[1][k]) continue; n++; const [l, b] = toGalactic(...skyAt(c, x, y)); for (let q = 0; q < 3; q++) worst = Math.max(worst, Math.abs(m.ch[q][k] - (sky(l / D, b / D, q) - ro[q]) / rg[q])); }
  assert.ok(n > 20000); assert.ok(worst < 1.5e-3, `worst ${worst}`); assert.ok(m.coverage > 0.4 && m.coverage < 0.95);
});

test('a panel that shares no sky with the others is refused by name', () => {
  const p = [...chain().slice(0, 2), panel('FAR', 80, 0)]; assert.throws(() => matchPanels(lay(p), p, { reference: 'A' }), /panel FAR shares no sky with the others/);
});

test('an unknown reference is refused', () => { const p = chain().slice(0, 2); assert.throws(() => matchPanels(lay(p), p, { reference: 'Z' }), /reference Z/); });

test('match common: one gain for all three colours, offsets of their own', () => {
  const p = chain().slice(0, 2); p[1].match = 'common'; const [, f] = matchPanels(lay(p), p, { reference: 'A' });
  assert.equal(f.fit[0].s, f.fit[1].s); assert.equal(f.fit[1].s, f.fit[2].s); assert.equal(f.fit[0].s, f.common); assert.notEqual(f.fit[0].o, f.fit[1].o); assert.ok(f.perChannel[0] < f.perChannel[2]);
});

test('something bright in only one panel does not change the gain', () => {
  const plain = chain().slice(0, 2), odd = [panel('A', 30, 0, { seed: 1, blob: [60, 160, 28] }), plain[1]];   // left edge of A lies in the overlap
  const f = matchPanels(lay(plain), plain, { reference: 'A' })[1], g = matchPanels(lay(odd), odd, { reference: 'A' })[1];
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(g.fit[c].s / f.fit[c].s - 1) < 0.02, `${g.fit[c].s} / ${f.fit[c].s}`);
});

test('the noisier panel weighs less', () => {
  const p = [panel('A', 30, 0, { noise: 1e-4 }), panel('B', 35.5, 0, { noise: 8e-3, seed: 9 }), panel('C', 24.5, 0, { noise: 1e-4, seed: 5 })]; const f = matchPanels(lay(p), p, { reference: 'A' });
  assert.ok(f[1].weight < f[2].weight / 3); assert.ok(f.every(x => Number.isFinite(x.weight) && x.weight > 0));
});

test('fill: covered pixels untouched, sky level and noise outside, the same every time', () => {
  const W = 320, H = 256, rnd = random(3), g = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const ch = [0.02, 0.03, 0.04].map(v => { const a = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x > y / 4 && x < W - 40) a[y * W + x] = v + 0.001 * g(); return a; });
  const cov = coverageOf(ch), before = ch.map(a => a.slice()), r = fillOutline({ W, H, ch }, cov), again = fillOutline({ W, H, ch }, cov);
  assert.deepEqual(ch, before, 'the input is left alone'); assert.deepEqual(r.ch, again.ch);
  for (let c = 0; c < 3; c++) { let n = 0, sum = 0; for (let k = 0; k < W * H; k++) if (cov[k]) assert.equal(r.ch[c][k], ch[c][k]); else { n++; sum += r.ch[c][k]; } assert.ok(n > 10000); assert.ok(Math.abs(sum / n - [0.02, 0.03, 0.04][c]) < 2e-4, `${sum / n}`); assert.ok(Math.abs(r.noise[c] - 0.001) < 2e-4); }
});

test('fill refuses a mask of another size', () => assert.throws(() => fillOutline({ W: 4, H: 4, ch: [0, 1, 2].map(() => new Float32Array(16)) }, new Float32Array(9)), /coverage mask/));
