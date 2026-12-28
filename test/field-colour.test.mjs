// How clear each place of a Milky Way field is (agents/ops/field-clear.mjs), and the colour of its clouds (agents/ops/field-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { byClearness, clearMap, clearAt, packMap, softenUnclear, unpackMap } from '../agents/ops/field-clear.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloudColour, eyeOf, fieldMaps, liftOf, saveFieldMaps, settleFieldColour } from '../agents/ops/field-colour.mjs';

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
  const read = async (_c, v) => views[v], r = await saveFieldMaps({}, 'A', 'A_stars', file, { at: { x0: 40, y0: 8 }, read }); assert.equal(r.ratio, 0.47); assert.ok(r.clearPart > 0.95 && r.grain > 0.02 && r.grain < 0.06, JSON.stringify([r.clearPart, r.grain]));
  const m = fieldMaps({ _milkyWay: { file } }); assert.equal(m.W, W); assert.equal(m.H, H); assert.equal(m.clear.clear.length, m.clear.w * m.clear.h); assert.equal(m.colour.rgb.length, 3 * m.colour.w * m.colour.h); assert.deepEqual(m.wanted, [1.05, 1, 0.9]); assert.deepEqual(m.at, { x0: 40, y0: 8 }, 'where it was cut out, for the colours of the catalogue');
  assert.equal(fieldMaps({}), null); assert.equal(fieldMaps({ _milkyWay: { file: '/not/there.json' } }), null); assert.ok(fs.statSync(file).size < 1e6);
  // one star layer missing: the colour comes from the picture without them, said so
  const alone = await saveFieldMaps({}, 'A', null, file, { read }); assert.equal(alone.stars, false); assert.ok(fieldMaps({ _milkyWay: { file } }).colour);
});

// ---- glowing hydrogen among the star clouds ----
const RESPONSE = [[0.206, -0.145], [-0.110, -0.128], [-0.399, -0.132]];   // of the 30D
const lawAt = q => { const s = c => Math.exp(RESPONSE[c][0] * q + RESPONSE[c][1] * q * q), sun = c => Math.exp(RESPONSE[c][0] * 0.82 + RESPONSE[c][1] * 0.82 ** 2); return [0, 1, 2].map(c => s(c) / sun(c)); };
/** A map of 40 x 10 cells of 8 px in four parts: starlight of a blue and of a reddened cloud, hydrogen before a blue and before a reddened one. */
const QUARTERS = [lawAt(0.5), lawAt(1.9), lawAt(0.8).map((v, c) => v * [1.5, 1, 1][c]), lawAt(1.3).map((v, c) => v * [1.45, 1, 1][c])];
function gasMap() { const w = 40, h = 10, rgb = new Float32Array(w * h * 3); for (let o = 0; o < w * h; o++) { const v = QUARTERS[Math.floor((o % w) / 10)], l = lum(...v); for (let c = 0; c < 3; c++) rgb[o * 3 + c] = v[c] / l; } return { B: 8, w, h, rgb }; }
const grey = v => ({ W: 320, H: 80, ch: [0, 1, 2].map(() => new Float32Array(320 * 80).fill(v)) }), pixel = (r, quarter) => r.ch.map(a => a[40 * 320 + 40 + 80 * quarter]), strongAs = s => 0.9 * (1 - Math.exp(-2.3 * s / 0.9));

test('hydrogen is told from reddened starlight and shown as vivid as in a picture of a nebula, orange-red and never crimson', () => {
  const o = { strength: 0.9, sky: 0.07 }, gas = { response: RESPONSE, hue: 5, as: strongAs }, plain = settleFieldColour(grey(0.4), gasMap(), { ...o, response: RESPONSE }), r = settleFieldColour(grey(0.4), gasMap(), { ...o, gas });
  for (const quarter of [0, 1]) pixel(r, quarter).forEach((v, c) => assert.ok(Math.abs(v - pixel(plain, quarter)[c]) < 0.004, `starlight ${quarter} ${v} ${pixel(plain, quarter)[c]}`));
  for (const quarter of [2, 3]) {
    const [R, G, B] = pixel(r, quarter), raw = QUARTERS[quarter], want = strongAs(1 - Math.min(...raw) / Math.max(...raw)) * (1 - 0.07 / 0.4), hue = 60 * (G - B) / (R - B); assert.ok(Math.abs(1 - Math.min(G, B) / R - want) < 0.05, `${quarter}: ${1 - Math.min(G, B) / R} ${want}`);
    assert.ok(hue > 4 && hue < 20, `hue ${hue}`); assert.ok(R / G > 1.15 * pixel(plain, quarter)[0] / pixel(plain, quarter)[1]); assert.ok(Math.abs(lum(R, G, B) - 0.4) < 1e-4, 'brightness stays');
  }
});

test('what sets the clouds apart is shown stronger than the yellow they share, and no cloud is greener than starlight can be', () => {
  const w = 40, h = 10, wanted = lawAt(1.3).map((v, c, a) => v / lum(...a)), four = [lawAt(1.3), lawAt(1.5), lawAt(1.2), lawAt(1.3).map((v, c) => v * [1, 1.06, 1][c])], rgb = new Float32Array(w * h * 3); for (let o = 0; o < w * h; o++) { const v = four[Math.floor((o % w) / 10)], l = lum(...v); for (let c = 0; c < 3; c++) rgb[o * 3 + c] = v[c] / l; }
  const r = settleFieldColour(grey(0.4), { B: 8, w, h, rgb }, { strength: 0.6, apart: 1.6, wanted, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } }), eye = eyeOf(RESPONSE), ratio = q => { const [R, G, B] = pixel(r, q); return [Math.log(R / G) * 2.2, Math.log(B / G) * 2.2]; }, own = v => { const e = eye(v.map(Math.log)); return [e[0] - e[1], e[2] - e[1]]; }, mean = own(wanted);
  for (const q of [0, 1, 2]) ratio(q).forEach((v, i) => { const want = 0.6 * mean[i] + 1.6 * (own(four[q])[i] - mean[i]); assert.ok(Math.abs(v - want) < 0.05, `${q} ${i}: ${v} ${want}`); });
  ratio(3).forEach((v, i) => assert.ok(Math.abs(v - ratio(0)[i]) < 0.1, `green stays: ${v} ${ratio(0)[i]}`));
  assert.deepEqual(settleFieldColour(grey(0.4), { B: 8, w, h, rgb }, { strength: 1.5, sky: 0.07 }).ch[0].length, 320 * 80, 'an older run without the average is shown as before');
});

test('starlight behind much dust stays golden: its colour goes on growing ever more slowly and never beyond half', () => {
  const w = 40, h = 10, rgb = new Float32Array(w * h * 3), dust = [1.0, 1.6, 2.4, 3.0].map(lawAt); for (let o = 0; o < w * h; o++) { const v = dust[Math.floor((o % w) / 10)], l = lum(...v); for (let c = 0; c < 3; c++) rgb[o * 3 + c] = v[c] / l; }
  const wanted = lawAt(1.6).map((v, c, a) => v / lum(...a)), r = settleFieldColour(grey(0.4), { B: 8, w, h, rgb }, { strength: 1.5, apart: 2.6, wanted, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } }), strong = [0, 1, 2, 3].map(q => { const v = pixel(r, q); return 1 - Math.min(...v) / Math.max(...v); });
  for (let q = 1; q < 4; q++) assert.ok(strong[q] > strong[q - 1], strong.join(' ')); assert.ok(strong[3] < 0.5 && strong[2] > 0.4 && strong[1] > 0.2, strong.join(' '));
});

test('where the red of the clouds fell short, as in the great cloud of Sagittarius, they come out in the colour of its stars in the catalogue', () => {
  const w = 40, h = 10, star = lawAt(1.67), seen = star.map((v, c) => v * [0.91, 1, 0.975][c]), l = lum(...seen), rgb = Float32Array.from({ length: w * h * 3 }, (_, i) => seen[i % 3] / l), wanted = star.map((v, c, a) => v / lum(...a)), o = { strength: 1.5, apart: 2.6, wanted, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } };
  const got = pixel(settleFieldColour(grey(0.4), { B: 8, w, h, rgb }, o), 0), want = pixel(settleFieldColour(grey(0.4), { B: 8, w, h, rgb: Float32Array.from(rgb, (_, i) => wanted[i % 3]) }, o), 0); got.forEach((v, c) => assert.ok(Math.abs(v / want[c] - 1) < 0.02, `${got} ${want}`));
});

test('starlight is shown in the colours an eye would see, on a screen whose white is daylight: this camera takes in only half of what sets stars apart in blue', () => {
  // black bodies of the temperature of such stars, through the CIE curves of 1931 to the colours of a screen: ln(red / green), ln(blue / green)
  const eye = eyeOf(RESPONSE); for (const [q, rg, bg] of [[0.5, 0.031, 0.093], [0.82, 0.139, -0.085], [1.4, 0.325, -0.395], [2, 0.499, -0.7]]) { const v = eye(lawAt(q).map(Math.log)), l = lum(...v.map(Math.exp)); assert.ok(Math.abs(v[0] - v[1] - rg) < 0.02 && Math.abs(v[2] - v[1] - bg) < 0.02, `${q}: ${v[0] - v[1]} ${v[2] - v[1]}, wanted ${rg} ${bg}`); assert.ok(Math.abs(l - 1) < 1e-6, 'brightness 1'); }
  const gas = lawAt(0.8).map((v, c) => v * [1.5, 1, 1][c]), a = eye(gas.map(Math.log)), b = eye(lawAt(0.8).map(Math.log)); assert.ok(Math.abs(a[0] - a[1] - (b[0] - b[1]) - Math.log(1.5)) < 1e-6, 'red of hydrogen on top of that stays');
});

test('star clouds are gold, neither salmon nor khaki', () => {
  const w = 40, h = 10, wanted = lawAt(1.3).map((v, c, a) => v / lum(...a)), rgb = new Float32Array(w * h * 3); for (let o = 0; o < w * h; o++) { const v = lawAt([1.2, 1.4, 1.6, 1.8][Math.floor((o % w) / 10)]), l = lum(...v); for (let c = 0; c < 3; c++) rgb[o * 3 + c] = v[c] / l; }
  const r = settleFieldColour(grey(0.5), { B: 8, w, h, rgb }, { strength: 0.9, apart: 2.6, wanted, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } }); for (const q of [0, 1, 2, 3]) { const [R, G, B] = pixel(r, q), hue = 60 * (G - B) / (R - B); assert.ok(hue > 26 && hue < 38, `${q}: hue ${hue}`); }
});

test('starlight behind thick dust stays gold though a little more red than single stars; as much red on top before clear stars is hydrogen', () => {
  // measured: a star cloud of Vulpecula 0.12 above the line at BP - RP 1.97, shown as salmon; M17 0.15 at 1.2 and the glow around gamma Cygni 0.13 at 1.2 are hydrogen
  const w = 40, h = 10, wanted = lawAt(1.3).map((v, c, a) => v / lum(...a)), more = (q, s) => lawAt(q).map((v, c) => v * (c ? 1 : Math.exp(s))), rgb = new Float32Array(w * h * 3); for (let o = 0; o < w * h; o++) { const v = [more(1.97, 0.12), more(1.97, 0), more(1.2, 0.14), more(1.2, 0)][Math.floor((o % w) / 10)], l = lum(...v); for (let c = 0; c < 3; c++) rgb[o * 3 + c] = v[c] / l; }
  const r = settleFieldColour(grey(0.4), { B: 8, w, h, rgb }, { strength: 0.9, apart: 2.6, wanted, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } }), hue = q => { const [R, G, B] = pixel(r, q); return 60 * (G - B) / (R - B); };
  assert.ok(Math.abs(hue(0) - hue(1)) < 3, `dust ${hue(0)}, stars ${hue(1)}`); assert.ok(hue(2) < hue(3) - 8, `hydrogen ${hue(2)}, stars ${hue(3)}`);
});

test('how far a colour lifts the brightest channel is told to the curve, which has to hold it below the top', () => {
  const o = { strength: 0.9, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } }, lift = liftOf(gasMap(), o); for (const q of [0, 1, 2, 3]) { const v = pixel(settleFieldColour(grey(0.5), gasMap(), o), q); assert.ok(Math.abs(lift(40 + 80 * q, 40) - Math.max(...v) / 0.5) < 0.05, `${q}: ${lift(40 + 80 * q, 40)} ${Math.max(...v) / 0.5}`); }
  assert.ok(lift(200, 40) > 1.4 && lift(40, 40) < 1.2, `${lift(200, 40)} ${lift(40, 40)}`);
});

// ---- the colours of faint haze, where a small error of the level turns it blue or green ----
/** Starlight that reddens from left to right (BP - RP 0.8 to 1.6) in clouds with deep dark places; `off` = an error of the level per colour as a part of the height of the clouds, `blotches` one that comes and goes over the field, in blue,
 *  `cloud` = colour of the brightest cloud against its stars, `gas` = red light in a dim place. Linear, 4e-3 high. `shift`: the catalogue was asked about a larger picture, of which this one is cut out. */
const dim = (x, y) => 0.06 + 0.94 * (0.5 + 0.5 * Math.sin(x / 120 + 0.4) * Math.cos(y / 95)) ** 2, colourAt = x => 0.8 + 0.8 * x / W;
function haze({ off = [0, 0, 0], blotches = 0, cloud = [1, 1, 1], gas = 0, shift = { x0: 0, y0: 0 } } = {}) {
  const ch = [0, 1, 2].map(() => new Float32Array(N)), P = darkPlace, near = (x, y) => Math.exp(-((x - P.x) ** 2 + (y - P.y) ** 2) / 2 / 90 ** 2); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, t = lawAt(colourAt(x)), h = dim(x, y); for (let c = 0; c < 3; c++) ch[c][k] = PED + 4e-3 * (h * t[c] * (h > 0.7 ? cloud[c] : 1) + off[c] + (c === 2 ? blotches * Math.sin(x / 80 + 1) * Math.sin(y / 60) : 0) + (c === 0 ? gas * near(x, y) : 0) + 0.02 * gauss()); }
  const w = Math.ceil((W + shift.x0) / 32), h = Math.ceil((H + shift.y0) / 32), q = Float32Array.from({ length: w * h }, (_, o) => colourAt(((o % w) + 0.5) * 32 - shift.x0)); return { img: { W, H, ch }, own: { pedestal: PED, response: RESPONSE, wanted: null, starColours: { B: 32, w, h, q }, at: shift } };
}
/** The darkest place that is not at an edge. */
const darkPlace = (() => { let best = null; for (let y = 120; y < H - 120; y += 8) for (let x = 120; x < W - 120; x += 8) if (!best || dim(x, y) < best.h) best = { x, y, h: dim(x, y) }; return best; })();
/** Colour of the map against that of the stars there, ln(red / green) and ln(blue / green), and the middle of its distances over places of this brightness. */
const against = ({ img, own }, law = x => lawAt(colourAt(x))) => { const m = cloudColour(img, img, own, clearMap(img, { pedestal: PED })), at = (x, y) => { const o = Math.floor(y / m.B) * m.w + Math.floor(x / m.B), [r, g, b] = [0, 1, 2].map(c => m.rgb[o * 3 + c]), t = law(x); return [Math.log(r / g * t[1] / t[0]), Math.log(b / g * t[1] / t[2])]; }; return { at, over: (lo, hi, c) => { const v = []; for (let y = 40; y < H - 40; y += 8) for (let x = 40; x < W - 40; x += 8) if (dim(x, y) > lo && dim(x, y) < hi) v.push(at(x, y)[c]); return v.sort((a, b) => a - b); } }; };
const midOf = v => v[v.length >> 1];

test('a level a little too low in one colour does not turn the faint haze green: the stars of the catalogue tell it', () => {
  const f = haze({ off: [-0.025, 0, 0.012] }), without = against({ img: f.img, own: { ...f.own, starColours: undefined } }), r = against(f); assert.ok(midOf(without.over(0.06, 0.2, 0)) < -0.08, `as it was ${midOf(without.over(0.06, 0.2, 0))}`);
  for (const [lo, hi] of [[0.06, 0.2], [0.2, 0.5], [0.5, 1]]) for (const c of [0, 1]) assert.ok(Math.abs(midOf(r.over(lo, hi, c))) < 0.03, `light ${lo} to ${hi}, colour ${c}: ${midOf(r.over(lo, hi, c))}`);
});

test('dim places that came out blue here and yellow there take the colour of their stars; a bright cloud keeps its own', () => {
  const f = haze({ blotches: 0.05, cloud: [0.95, 1, 1.12] }), was = against({ img: f.img, own: { ...f.own, starColours: undefined } }), r = against(f), strays = a => { const v = a.over(0.06, 0.15, 1).map(Math.abs).sort((x, y) => x - y); return v[Math.floor(0.8 * v.length)]; }; assert.ok(strays(was) > 0.07, `as it was ${strays(was)}`); assert.ok(strays(r) < 0.5 * strays(was), `${strays(r)} of ${strays(was)}`);
  const bright = midOf(r.over(0.8, 1, 1)), own = midOf(was.over(0.8, 1, 1)); assert.ok(bright > 0.07 && Math.abs(bright - own) < 0.03, `the cloud ${bright}, its own ${own}`);
});

test('red gas in a dim place stays red, and the place in the catalogue is found after a crop too', () => {
  const P = darkPlace, f = haze({ gas: 0.08 }), r = against(f), was = against({ img: f.img, own: { ...f.own, starColours: undefined } }); assert.ok(r.at(P.x, P.y)[0] > 0.9 * was.at(P.x, P.y)[0] && r.at(P.x, P.y)[0] > 0.12, `red ${r.at(P.x, P.y)[0]} of ${was.at(P.x, P.y)[0]}`);
  const cut = haze({ off: [-0.025, 0, 0], shift: { x0: 192, y0: 64 } }); assert.ok(Math.abs(midOf(against(cut).over(0.06, 0.2, 0))) < 0.03); assert.ok(Math.abs(midOf(against({ ...cut, own: { ...cut.own, at: undefined } }).over(0.06, 0.2, 1))) > 0.03, 'the shift matters');
});

test('starlight that is pale yellow to the eye is never shown blue, however golden the field is; light that is blue stays so', () => {
  // lower left of Sagittarius: stars of BP - RP 1.2 in a field of 1.87; shown 2.6 times as far apart they were a blue patch
  const w = 40, h = 10, wanted = lawAt(1.87).map((v, c, a) => v / lum(...a)), rgb = new Float32Array(w * h * 3); for (let o = 0; o < w * h; o++) { const v = lawAt([1.2, 1.5, 1.87, 0.1][Math.floor((o % w) / 10)]), l = lum(...v); for (let c = 0; c < 3; c++) rgb[o * 3 + c] = v[c] / l; }
  const r = settleFieldColour(grey(0.4), { B: 8, w, h, rgb }, { strength: 0.9, apart: 2.6, wanted, sky: 0.07, gas: { response: RESPONSE, hue: 5, as: strongAs } }), at = [0, 1, 2, 3].map(q => pixel(r, q)), warm = at.map(([R, , B]) => Math.log(R / B));
  assert.ok(warm[0] > 0 && warm[0] < 0.1, `pale ${warm}`); assert.ok(warm[1] > warm[0] + 0.05 && warm[2] > warm[1] + 0.05, `the order stays ${warm}`); assert.ok(warm[3] < -0.1, `blue ${warm}`);
});

test('a small nebula among the stars, like M16 and M17, is as red as its own light; a knot of the clouds and a spot of noise are not', () => {
  // round, 20 px across, on clouds of starlight: the nebula two thirds of the light there, its red 0.5 (as a logarithm) above starlight; a knot as bright in the colour of its stars; a red spot a tenth as high
  const at = [[200, 250, 1.2, 0.5], [500, 420, 1.2, 0], [760, 200, 0.1, 0.8]], f = haze(); for (const [x0, y0, high, red] of at) for (let y = y0 - 40; y <= y0 + 40; y++) for (let x = x0 - 40; x <= x0 + 40; x++) { const t = lawAt(colourAt(x)), g = high * Math.exp(-((x - x0) ** 2 + (y - y0) ** 2) / 2 / 9 ** 2); for (let c = 0; c < 3; c++) f.img.ch[c][y * W + x] += 4e-3 * g * t[c] * (c ? 1 : Math.exp(red)); }
  const r = against(f), [nebula, knot, spot] = at.map(([x, y]) => r.at(x, y)[0]); assert.ok(nebula > 0.35 && nebula < 0.6, `nebula ${nebula}`); assert.ok(Math.abs(knot) < 0.06, `knot ${knot}`); assert.ok(spot < 0.25, `spot ${spot}`);
});
