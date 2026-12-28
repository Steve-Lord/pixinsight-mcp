// How clear each place of a Milky Way field is (agents/ops/field-clear.mjs), and the colour of its clouds (agents/ops/field-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { byClearness, clearMap, clearAt, packMap, softenUnclear, unpackMap } from '../agents/ops/field-clear.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloudColour, fieldMaps, saveFieldMaps, settleFieldColour } from '../agents/ops/field-colour.mjs';

const W = 960, H = 640, N = W * H, PED = 1e-3, lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2832 * rnd());
const height = (x, y) => 0.12 + 0.88 * (0.5 + 0.5 * Math.sin(x / 120 + 0.4) * Math.cos(y / 95));   // clouds, 0.12 to 1
const RED = { x: 700, y: 180, r: 34 }, isRed = (x, y) => (x - RED.x) ** 2 + (y - RED.y) ** 2 < RED.r ** 2;
/** Clouds of a colour that changes from left to right (yellowish to bluish), a red patch of gas, grain that rises from `noise[0]` to `noise[1]` of the cloud height, stars. Linear; the clouds are 4e-3 high. */
const TINT = x => [1.25 - 0.3 * x / W, 1, 0.75 + 0.35 * x / W];
function field({ noise = [0.03, 0.03], gas = true } = {}) {
  const starless = [0, 1, 2].map(() => new Float32Array(N)), stars = [0, 1, 2].map(() => new Float32Array(N));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, t = TINT(x), h = height(x, y), s = noise[0] + (noise[1] - noise[0]) * x / W; for (let c = 0; c < 3; c++) starless[c][k] = PED + 4e-3 * (h * t[c] + (gas && c === 0 && isRed(x, y) ? 0.9 : 0) + s * gauss()); }
  for (let i = 0; i < 700; i++) { const x = 3 + Math.floor(rnd() * (W - 6)), y = 3 + Math.floor(rnd() * (H - 6)); for (let j = -2; j <= 2; j++) for (let i2 = -2; i2 <= 2; i2++) for (let c = 0; c < 3; c++) stars[c][(y + j) * W + x + i2] += 0.03 * Math.exp(-(i2 * i2 + j * j)); }
  return { starless: { W, H, ch: starless }, stars: { W, H, ch: stars } };
}
const total = f => ({ W, H, ch: f.starless.ch.map((a, c) => a.map((v, k) => v + f.stars.ch[c][k])) });
/** The stretched starless picture: brightness of the clouds on a ground of 0.07, with a green cast. */
const shown = f => { const ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const v = f.starless.ch.map(a => Math.max(0, (a[k] - PED) / 4e-3)), Y = 0.07 + 0.62 * Math.min(1.2, lum(...v)) ** 0.6; ch[0][k] = Y * 0.97; ch[1][k] = Y * 1.03; ch[2][k] = Y * 0.9; } return { W, H, ch }; };
const mean = (a, inside) => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) { s += a[y * W + x]; n++; } return s / n; };
const spreadIn = (a, inside) => { const m = mean(a, inside); return Math.sqrt(mean(a.map(v => (v - m) ** 2), inside)); };

test('the clearness falls where the grain grows, and does not follow the clouds', () => {
  const f = field({ noise: [0.05, 0.4], gas: false }), m = clearMap(f.starless, { pedestal: PED }), row = [0.05, 0.35, 0.65, 0.95].map(p => { let s = 0; for (let j = 0; j < m.h; j++) s += m.grain[j * m.w + Math.floor(p * m.w)]; return s / m.h; });
  assert.ok(row[0] < row[1] && row[1] < row[2] && row[2] < row[3], row.join(' ')); assert.ok(Math.abs(row[0] / 0.068 - 1) < 0.35 && Math.abs(row[3] / 0.38 - 1) < 0.35, row.join(' ')); assert.ok(clearAt(m, 60, 300) > 0.95); assert.ok(clearAt(m, 940, 300) < 0.15);
  const even = clearMap(field({ noise: [0.1, 0.1], gas: false }).starless, { pedestal: PED }), s = Float32Array.from(even.grain).sort(); assert.ok(s[Math.floor(0.95 * s.length)] / s[Math.floor(0.05 * s.length)] < 1.3, 'bright and dark clouds alike');
  const back = unpackMap(JSON.parse(JSON.stringify(packMap(m)))); assert.equal(back.w, m.w); assert.ok(m.clear.every((v, i) => Math.abs(v - back.clear[i]) < 1e-3));
});

test('mixing by clearness: a step works in full where the picture is clear and not at all where it is not', () => {
  const m = clearMap(field({ noise: [0.05, 0.4], gas: false }).starless, { pedestal: PED }), a = [new Float32Array(N).fill(0.2)], b = [new Float32Array(N).fill(0.6)], [o] = byClearness({ W, H, ch: a }, { W, H, ch: b }, m); assert.ok(o[300 * W + 60] > 0.57); assert.ok(o[300 * W + 940] < 0.27);
});

test('an unclear place keeps its brightness and loses its grain; a clear one is left alone', () => {
  const f = field({ noise: [0.05, 0.4], gas: false }), img = shown(f), m = clearMap(f.starless, { pedestal: PED }), r = { W, H, ch: softenUnclear(img, m) }, left = (x, y) => x < 60 && y > 40 && y < 600, right = (x, y) => x > 860 && y > 40 && y < 600, fine = (i, inside) => spreadIn(i.ch[1].map((v, k) => (k % W > 2 ? v - i.ch[1][k - 3] : 0)), inside);
  assert.ok(Math.abs(mean(r.ch[1], right) / mean(img.ch[1], right) - 1) < 0.01); assert.ok(fine(r, right) < 0.35 * fine(img, right), `${fine(r, right)} of ${fine(img, right)}`); assert.ok(fine(r, left) > 0.85 * fine(img, left));
});

test('the clouds come back in the colour they have in the light with its stars, red gas stays red, and the green cast is gone', () => {
  const f = field(), t = total(f), m = clearMap(f.starless, { pedestal: PED }), c = cloudColour(t, f.starless, { pedestal: PED }, m), img = shown(f), { ch, before, after } = settleFieldColour(img, c, { strength: 2.2, sky: 0.07 });
  // strength 2.2 shows the linear ratios as they are
  for (const x0 of [120, 480, 860]) { const bright = (x, y) => Math.abs(x - x0) < 50 && height(x, y) > 0.7 && !((x - RED.x) ** 2 + (y - RED.y) ** 2 < 80 ** 2), [r, g, b] = ch.map(a => mean(a, bright)), w = TINT(x0); assert.ok(Math.abs(r / g - w[0]) < 0.02 && Math.abs(b / g - w[2]) < 0.02, `${x0}: ${r / g} ${b / g}, wanted ${w[0]} ${w[2]}`); }
  const inner = (x, y) => (x - RED.x) ** 2 + (y - RED.y) ** 2 < 20 ** 2, around = (x, y) => { const d = (x - RED.x) ** 2 + (y - RED.y) ** 2; return d > 80 ** 2 && d < 110 ** 2; }; const red = i => mean(i[0], inner) / mean(i[1], inner); assert.ok(red(ch) > 1.25 * mean(ch[0], around) / mean(ch[1], around), `red ${red(ch)}`);
  for (const inside of [(x, y) => height(x, y) > 0.8, (x, y) => height(x, y) < 0.3]) { const Y = i => mean(i[0].map((v, k) => lum(v, i[1][k], i[2][k])), inside); assert.ok(Math.abs(Y(ch) / Y(img.ch) - 1) < 0.005, 'brightness'); }
  assert.ok(before.rg < 1 && after.rg > 1.03 && after.rg < 1.2, JSON.stringify({ before, after }));
});

test('white: the bright half of the field gets the average colour of the catalogue, whatever cast the light has by now; the strength makes it more colourful', () => {
  const f = field({ gas: false }), m = clearMap(f.starless, { pedestal: PED }), cast = [1.08, 1, 0.85], turned = { starless: { W, H, ch: f.starless.ch.map((a, c) => a.map(v => PED + (v - PED) * cast[c])) }, stars: { W, H, ch: f.stars.ch.map((a, c) => a.map(v => v * cast[c])) } };
  const at = (g, wanted, strength = 2.2) => settleFieldColour(shown(f), cloudColour(total(g), g.starless, { pedestal: PED, wanted }, m), { strength, sky: 0.07 }).after, a = at(f, [1.2, 1, 0.8]), b = at(turned, [1.2, 1, 0.8]), other = at(f, [1.1, 1, 0.9]), weak = at(f, [1.2, 1, 0.8], 1.1);
  assert.ok(Math.abs(a.rg - 1.2) < 0.03 && Math.abs(a.bg - 0.8) < 0.03, JSON.stringify(a)); assert.ok(Math.abs(b.rg - a.rg) < 0.01 && Math.abs(b.bg - a.bg) < 0.01, `with a cast ${JSON.stringify(b)}`); assert.ok(Math.abs(other.rg / a.rg - 1.1 / 1.2) < 0.02); assert.ok(Math.abs(Math.log(weak.bg) / Math.log(a.bg) - 0.5) < 0.12, `${weak.bg} ${a.bg}`);
});

test('without grain-free data: no tint in unclear places, and the dark ground is one grey', () => {
  const f = field({ noise: [0.05, 0.5], gas: false }), m = clearMap(f.starless, { pedestal: PED }), c = cloudColour(total(f), f.starless, { pedestal: PED }, m), { ch } = settleFieldColour(shown(f), c, { strength: 2.2, sky: 0.07 });
  // patches of colour: how much the ratio red / green varies from one block of 24 px to the next where the data are weak
  const v = []; for (let y = 60; y < 580; y += 24) { const q = (x, yy) => x >= 900 && x < 924 && yy >= y && yy < y + 24; v.push(mean(ch[0], q) / mean(ch[1], q)); } const mid = [...v].sort((x, y) => x - y)[v.length >> 1]; assert.ok(Math.max(...v.map(x => Math.abs(x - mid))) < 0.06, v.map(x => x.toFixed(2)).join(' '));
  const flat = { W, H, ch: [0.068, 0.072, 0.066].map(q => new Float32Array(N).fill(q)) }, g = settleFieldColour(flat, c, { strength: 2.2, sky: 0.07 }).ch.map(a => a[5]); assert.ok(Math.max(...g) - Math.min(...g) < 1e-3, g.join(' '));
  const black = shown(f); for (const a of black.ch) a.fill(0, 0, 5 * W); assert.ok(settleFieldColour(black, c, { strength: 1.9, sky: 0.07 }).ch.every(a => a[0] === 0), 'black borders stay black');
});

test('in the preparation: both maps go into the file of the run, beside what the catalogue said, and come back from there', async () => {
  const f = field({ gas: false }), file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'maps-')), 'milky-way.json'), views = { A: f.starless, A_stars: f.stars }; fs.writeFileSync(file, JSON.stringify({ ratio: 0.47, pedestal: PED, wanted: [1.05, 1, 0.9] }));
  const read = async (_c, v) => views[v], r = await saveFieldMaps({}, 'A', 'A_stars', file, { read }); assert.equal(r.ratio, 0.47); assert.ok(r.clearPart > 0.95 && r.grain > 0.02 && r.grain < 0.06, JSON.stringify([r.clearPart, r.grain]));
  const m = fieldMaps({ _milkyWay: { file } }); assert.equal(m.W, W); assert.equal(m.H, H); assert.equal(m.clear.clear.length, m.clear.w * m.clear.h); assert.equal(m.colour.rgb.length, 3 * m.colour.w * m.colour.h); assert.deepEqual(m.wanted, [1.05, 1, 0.9]);
  assert.equal(fieldMaps({}), null); assert.equal(fieldMaps({ _milkyWay: { file: '/not/there.json' } }), null); assert.ok(fs.statSync(file).size < 1e6);
  // one star layer missing: the colour comes from the picture without them, said so
  const alone = await saveFieldMaps({}, 'A', null, file, { read }); assert.equal(alone.stars, false); assert.ok(fieldMaps({ _milkyWay: { file } }).colour);
});
