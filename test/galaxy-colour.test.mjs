// The colour of a galaxy: its own mean colour and how far its parts lie from it, both from the raw data (agents/ops/galaxy-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownOf, settleGalaxy } from '../agents/ops/galaxy-colour.mjs';
import { ownColour, wantedOwn } from '../agents/ops/own-colour.mjs';
import { checkFinish, settleGases } from '../agents/ops/finish-check.mjs';
import { rowsOf } from '../agents/ops/pixels.mjs';

const W = 640, H = 480, N = W * H, SKY = 0.07, X = 320, Y = 240;
/** Yellow in the middle, less so outwards, as M31's raw data (B/R 0.76 to 0.86), stretched: every place keeps its raw colour. `green` = a cast on top; `cloud` = a red gas cloud; `grain` per channel. */
function galaxy({ core = [1, 0.88, 0.74], disc = [1, 0.93, 0.9], green = 0, cloud = false, grain = 0.002, power = 1 } = {}) {
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ch = [0, 1, 2].map(() => new Float32Array(N));
  for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, r = Math.hypot(x - X, y - Y), h = 0.75 * Math.exp(-r / 90) ** power, t = Math.min(1, r / 160), c = cloud && Math.hypot(x - 420, y - 240) < 12 ? [1, 0.4, 0.45] : core.map((v, i) => v + t * (disc[i] - v)); for (const i of [0, 1, 2]) ch[i][k] = SKY + h * (c[i] + (i === 1 ? green : 0)) + grain * (rnd() - 0.5); }
  return { W, H, ch };
}
const at = (ch, dx, r = 3) => { const s = [0, 0, 0]; let n = 0; for (let y = Y - r; y <= Y + r; y++) for (let x = X + dx - r; x <= X + dx + r; x++) { for (const c of [0, 1, 2]) s[c] += ch[c][y * W + x] - SKY; n++; } return s.map(v => v / n); }, blue = c => c[2] / c[0], top = c => Math.max(...c);
const raw = (img, part = 0.25) => ownOf(rowsOf(img), SKY, part), goals = (img, more = {}) => ({ sky: SKY, grain: 0.01, colour: null, hue: null, levels: 'galaxy', green: 0, own: { ...wantedOwn(raw(img)), part: 0.25 }, ...more });

test('own colour and spread: of the places, whatever their brightness, so raw data and picture can be compared', () => {
  const a = raw(galaxy()), b = raw(galaxy({ power: 0.8 }), 0.25); assert.ok(a.tint[1] < -0.12 && a.tint[1] > -0.3, String(a.tint)); assert.ok(a.spread > 0.02 && a.spread < 0.12, String(a.spread)); assert.ok(Math.abs(a.tint[1] - b.tint[1]) < 0.03);
  assert.equal(ownColour([[1, 1, 1]]), null, 'too few places'); const grey = ownColour(Array.from({ length: 50 }, () => [0.4, 0.4, 0.4])); assert.deepEqual(grey.tint, [0, 0]); assert.equal(grey.spread, 0);
});

test('what is wanted: the own colour as it is, as star light without a green cast, and the differences vivid', () => {
  const w = wantedOwn({ tint: [Math.log(0.91), Math.log(0.77)], spread: 0.08, part: 0.3 }), [g, b] = w.tint.map(Math.exp); assert.ok(b < 0.8 && b > 0.74, String(b)); assert.ok(Math.abs(Math.log(g) - 0.49 * Math.log(b)) < 0.02, 'star light'); assert.ok(w.spread > 0.15 && w.spread < 0.184, String(w.spread)); assert.equal(w.part, 0.3);
  const cool = wantedOwn({ tint: [0.02, 0.1], spread: 0.05 }); assert.ok(cool.tint[1] > 0.07 && cool.tint[0] > 0, 'a blue galaxy stays blue'); assert.equal(wantedOwn(null), null);
});

test('the core gets warmer and the disc bluer, the levels stay; the wanted values are met, and a second time nothing changes', () => {
  const img = galaxy(), g = goals(img), r = settleGalaxy(img, g), [c0, c1, d0, d1] = [at(img.ch, 0), at(r.ch, 0), at(img.ch, 150), at(r.ch, 150)]; assert.ok(blue(c1) < blue(c0) - 0.04, `${blue(c0)} ${blue(c1)}`); assert.ok(blue(d1) > blue(d0) + 0.01, `${blue(d0)} ${blue(d1)}`); assert.ok(blue(d1) - blue(c1) > 1.5 * (blue(d0) - blue(c0)), 'the difference between them grows'); for (const [a, b] of [[c0, c1], [d0, d1]]) assert.ok(Math.abs(top(a) - top(b)) < 0.012, `${top(a)} ${top(b)}`);
  assert.ok(Math.abs(r.after.spread - g.own.spread) < 0.2 * g.own.spread, `${r.after.spread} of ${g.own.spread}`); r.after.tint.forEach((v, i) => assert.ok(Math.abs(v - g.own.tint[i]) < 0.04, `${r.after.tint} of ${g.own.tint}`));
  const again = settleGalaxy({ W, H, ch: r.ch }, g); for (const d of [0, 60, 150]) assert.ok(Math.abs(blue(at(again.ch, d)) - blue(at(r.ch, d))) < 0.03, `${d}: ${blue(at(r.ch, d))} ${blue(at(again.ch, d))}`); const sky = c => c.ch.map(a => a[5 * W + 5]); sky(img).forEach((v, i) => assert.ok(Math.abs(v - r.ch[i][5 * W + 5]) < 0.004, 'sky'));
});

test('only differences star light can have grow, yellow to blue: a core that is a little pinker than its disc does not turn pink', () => {
  const img = galaxy({ core: [1, 0.86, 0.78], disc: [1, 0.95, 0.8] }), r = settleGalaxy(img, goals(img)), off = c => Math.log(c[1] / c[0]) - 0.49 * Math.log(c[2] / c[0]), gap = ch => off(at(ch, 150)) - off(at(ch, 0)); assert.ok(gap(img.ch) > 0.06, String(gap(img.ch))); assert.ok(gap(r.ch) < 1.15 * gap(img.ch), `${gap(img.ch)} ${gap(r.ch)}`);
});

test('no green cast is left, a red cloud stays red without glaring, and the grain does not grow', () => {
  const img = galaxy({ green: 0.05, cloud: true }), r = settleGalaxy(img, goals(img)); for (const d of [0, 40, 90, 150]) { const [x, y, z] = at(r.ch, d); assert.ok(y <= (x + z) / 2 + 0.012, `${d}: ${[x, y, z]}`); }
  const c = at(r.ch, 100), was = at(img.ch, 100), strength = v => 1 - Math.min(...v) / Math.max(...v); assert.ok(strength(c) > strength(was) - 0.02 && strength(c) < 0.86, `${strength(was)} ${strength(c)}`);
  const rough = ch => { let s = 0, n = 0; for (let k = 200 * W + 60; k < 200 * W + 160; k++) { const v = ch[2][k] - ch[2][k + 1]; s += v * v; n++; } return Math.sqrt(s / n); }; assert.ok(rough(r.ch) < 1.25 * rough(img.ch), `${rough(img.ch)} ${rough(r.ch)}`);
});

test('without raw data only the green goes; the colour step and the last check use it for galaxies', () => {
  const img = galaxy(), none = settleGalaxy(img, { sky: SKY, green: 0, levels: 'galaxy' }); assert.ok(Math.abs(blue(at(none.ch, 0)) - blue(at(img.ch, 0))) < 0.02);
  const g = goals(img), a = settleGases(img, g); assert.ok(blue(at(a.ch, 0)) < blue(at(img.ch, 0)) - 0.04); const wanted = { sky: SKY, bright: 0.5, glow: 0.9, brightest: 0.9, peak: true };
  const late = checkFinish(img, g, wanted); assert.ok(late.done.includes('colour'), String(late.done)); const fine = checkFinish({ W, H, ch: a.ch }, g, wanted); assert.ok(!fine.done.includes('colour'), String(fine.done)); assert.ok(!fine.off.some(o => /colour/.test(o.what)), JSON.stringify(fine.off));
});
