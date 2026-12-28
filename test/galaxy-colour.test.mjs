// The colours of a galaxy: a broad cast that star light cannot have goes, and the whole gets the strength of the pictures the user chose (agents/ops/galaxy-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { castOf, colourStrength, GALAXY_COLOUR, settleGalaxy } from '../agents/ops/galaxy-colour.mjs';
import { settleGases } from '../agents/ops/finish-check.mjs';

const W = 640, H = 480, N = W * H, SKY = 0.07, X = 320, Y = 240, GOALS = { sky: SKY, strength: GALAXY_COLOUR.strength };
/** Yellow core, blue disc, both on the line of star light; `green` = a cast over all of it; `cloud` = a red gas cloud; `pale` = how much of the colour is there; `edge` = no data at the left. */
function galaxy({ green = 0, cloud = false, pale = 1, grain = 0.002, edge = false } = {}) {
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ch = [0, 1, 2].map(() => new Float32Array(N));
  for (let k = 0; k < N; k++) {
    const x = k % W, y = (k / W) | 0, r = Math.hypot(x - X, y - Y), h = 0.7 * Math.exp(-r / 90), blue = pale * (-1 + 1.7 * Math.min(1, r / 150)); if (edge && x < 40) continue;
    const c = cloud && Math.hypot(x - 420, y - 240) < 8 ? [1, 0.45, 0.5] : [1, Math.exp(0.49 * blue + green), Math.exp(blue)], top = Math.max(...c); for (const i of [0, 1, 2]) ch[i][k] = SKY + h * c[i] / top + grain * (rnd() - 0.5);
  }
  return { W, H, ch };
}
const at = (ch, dx, r = 3) => { const s = [0, 0, 0]; let n = 0; for (let y = Y - r; y <= Y + r; y++) for (let x = X + dx - r; x <= X + dx + r; x++) { for (const c of [0, 1, 2]) s[c] += ch[c][y * W + x]; n++; } return s.map(v => v / n); };
const light = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], bluer = c => (c[2] - SKY) / (c[0] - SKY);

test('a green cast over the whole galaxy goes, whatever else the colours do', () => {
  const img = galaxy({ green: 0.1 }), r = settleGalaxy(img, GOALS); assert.ok(castOf(img) > 0.07, `cast ${castOf(img)}`); assert.ok(Math.abs(castOf({ ...img, ch: r.ch })) < 0.035, `left ${castOf({ ...img, ch: r.ch })}`); assert.ok(r.before.cast > 0.07 && Math.abs(r.after.cast) < 0.035);
});

test('a pink cast goes as well, and star light stays as it is', () => {
  const pink = galaxy({ green: -0.1 }), clean = galaxy(); assert.ok(Math.abs(castOf({ ...pink, ch: settleGalaxy(pink, GOALS).ch })) < 0.035); assert.ok(Math.abs(castOf(clean)) < 0.02); assert.ok(Math.abs(castOf({ ...clean, ch: settleGalaxy(clean, GOALS).ch })) < 0.02);
});

test('pale colours grow to the wanted strength, the core yellower and the disc bluer; brightness and sky stay', () => {
  const img = galaxy({ pale: 0.6 }), r = settleGalaxy(img, GOALS), was = colourStrength(img), is = colourStrength({ ...img, ch: r.ch });
  assert.ok(was < 0.25, `was ${was}`); assert.ok(Math.abs(is - GOALS.strength) < 0.03, `is ${is}`); assert.ok(r.k > 1.1);
  assert.ok(bluer(at(r.ch, 0)) < bluer(at(img.ch, 0)) - 0.03); assert.ok(bluer(at(r.ch, 150)) > bluer(at(img.ch, 150)) + 0.03);
  for (const dx of [0, 60, 150]) assert.ok(Math.abs(light(at(r.ch, dx)) - light(at(img.ch, dx))) < 0.004, `light at ${dx}`);
  for (const c of [0, 1, 2]) assert.ok(Math.abs(at(r.ch, -300)[c] - at(img.ch, -300)[c]) < 0.004);
});

test('colours that are strong enough stay, and a second time changes nothing', () => {
  const strong = galaxy({ pale: 0.92 }), s = colourStrength(strong); assert.ok(Math.abs(s - GOALS.strength) < GALAXY_COLOUR.near, `strength ${s}`); assert.equal(settleGalaxy(strong, GOALS).k, 1);
  const img = galaxy({ pale: 0.6, green: 0.08 }), once = settleGalaxy(img, GOALS), twice = settleGalaxy({ ...img, ch: once.ch }, GOALS); assert.equal(twice.k, 1); for (const dx of [0, 60, 150]) for (const c of [0, 1, 2]) assert.ok(Math.abs(at(twice.ch, dx)[c] - at(once.ch, dx)[c]) < 0.012, `${dx} ${c}`);
});

test('colours too strong to look real come down', () => {
  const img = galaxy({ pale: 1.6 }), r = settleGalaxy(img, GOALS); assert.ok(colourStrength(img) > 0.42); assert.ok(r.k < 1); assert.ok(colourStrength({ ...img, ch: r.ch }) < 0.36);
});

test('a small cloud of hydrogen keeps its pink: only what is broad counts as a cast; no channel burns out or goes black', () => {
  const img = galaxy({ cloud: true, green: 0.08, pale: 0.6 }), r = settleGalaxy(img, GOALS), was = at(img.ch, 100, 2), is = at(r.ch, 100, 2);
  assert.ok((is[0] - is[1]) >= (was[0] - was[1]), 'still red'); assert.ok(is[0] > is[1] * 1.3); for (const a of r.ch) for (let k = 0; k < N; k += 11) assert.ok(a[k] >= 0 && a[k] <= 1);
  const bright = galaxy({ cloud: true, pale: 0.6 }); for (let c = 0; c < 3; c++) for (let k = 0; k < N; k++) bright.ch[c][k] = Math.min(1, bright.ch[c][k] * 1.25); const b = settleGalaxy(bright, GOALS); assert.ok(Math.max(...at(b.ch, 100, 2)) <= Math.max(0.981, ...at(bright.ch, 100, 2)));
});

test('grain in the colour is calmed, a knot of its own colour stays', () => {
  const speck = galaxy({ grain: 0.05, pale: 0.92 }), r = settleGalaxy(speck, GOALS), rough = ch => { let s = 0, n = 0; for (let y = Y - 20; y < Y + 20; y++) for (let x = X + 90; x < X + 130; x++) { const k = y * W + x, d = i => ch[0][i] - ch[2][i]; s += (d(k) - (d(k - 1) + d(k + 1)) / 2) ** 2; n++; } return Math.sqrt(s / n); };
  assert.ok(rough(r.ch) < 0.4 * rough(speck.ch), `${rough(r.ch)} of ${rough(speck.ch)}`);
});

test('no object, or no data at the edge: nothing breaks', () => {
  const empty = { W, H, ch: [0, 1, 2].map(() => new Float32Array(N).fill(SKY)) }, r = settleGalaxy(empty, GOALS); assert.equal(r.before, null); assert.equal(r.ch, empty.ch);
  const img = galaxy({ edge: true, pale: 0.6 }), e = settleGalaxy(img, GOALS); for (const c of [0, 1, 2]) assert.equal(e.ch[c][Y * W + 10], 0); assert.ok(e.k > 1.1);
});

test('the colour step of a galaxy is this one', () => {
  const img = galaxy({ green: 0.1 }), r = settleGases(img, { ...GOALS, galaxy: true }); assert.ok(Math.abs(castOf({ ...img, ch: r.ch })) < 0.035);
});
