// The colour of a galaxy: its own mean colour and how far its parts lie from it, both from the raw data (agents/ops/galaxy-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownOf, settleGalaxy } from '../agents/ops/galaxy-colour.mjs';
import { ownColour, wantedOwn } from '../agents/ops/own-colour.mjs';
import { checkFinish, settleGases } from '../agents/ops/finish-check.mjs';
import { rowsOf } from '../agents/ops/pixels.mjs';
import { sceneOf } from '../agents/llm/stretch-plan.mjs';

const W = 640, H = 480, N = W * H, SKY = 0.07, X = 320, Y = 240;
/** Yellow in the middle, less so outwards, as M31's raw data (B/R 0.76 to 0.86), stretched: every place keeps its raw colour. `green` = a cast on top; `cloud` = a red gas cloud; `grain` per channel. */
function galaxy({ core = [1, 0.88, 0.74], disc = [1, 0.93, 0.9], green = 0, cloud = false, grain = 0.002, power = 1 } = {}) {
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ch = [0, 1, 2].map(() => new Float32Array(N));
  for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, r = Math.hypot(x - X, y - Y), h = 0.75 * Math.exp(-r / 90) ** power, t = Math.min(1, r / 160), c = cloud && Math.hypot(x - 420, y - 240) < 12 ? [1, 0.4, 0.45] : core.map((v, i) => v + t * (disc[i] - v)); for (const i of [0, 1, 2]) ch[i][k] = SKY + h * (c[i] + (i === 1 ? green : 0)) + grain * (rnd() - 0.5); }
  return { W, H, ch };
}
const at = (ch, dx, r = 3) => { const s = [0, 0, 0]; let n = 0; for (let y = Y - r; y <= Y + r; y++) for (let x = X + dx - r; x <= X + dx + r; x++) { for (const c of [0, 1, 2]) s[c] += ch[c][y * W + x] - SKY; n++; } return s.map(v => v / n); }, blue = c => c[2] / c[0], light = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const raw = (img, part = 0.25) => ownOf(rowsOf(img), SKY, part), goals = (img, more = {}) => ({ sky: SKY, grain: 0.01, colour: null, hue: null, levels: 'galaxy', green: 0, own: { ...wantedOwn(raw(img)), part: 0.25 }, ...more });

test('own colour and spread: of the places, whatever their brightness, so raw data and picture can be compared', () => {
  const a = raw(galaxy()), b = raw(galaxy({ power: 0.8 }), 0.25); assert.ok(a.tint[1] < -0.12 && a.tint[1] > -0.3, String(a.tint)); assert.ok(a.spread > 0.02 && a.spread < 0.12, String(a.spread)); assert.ok(Math.abs(a.tint[1] - b.tint[1]) < 0.03);
  assert.equal(ownColour([[1, 1, 1]]), null, 'too few places'); const grey = ownColour(Array.from({ length: 50 }, () => [0.4, 0.4, 0.4])); assert.deepEqual(grey.tint, [0, 0]); assert.equal(grey.spread, 0);
});

test('what is wanted: the own colour as it is, as star light without a green cast, and the differences vivid', () => {
  const w = wantedOwn({ tint: [Math.log(0.91), Math.log(0.77)], spread: 0.08, part: 0.3 }), [g, b] = w.tint.map(Math.exp); assert.ok(b < 0.8 && b > 0.74, String(b)); assert.ok(Math.abs(Math.log(g) - 0.49 * Math.log(b)) < 0.02, 'star light'); assert.ok(w.spread > 0.19 && w.spread < 0.24, String(w.spread)); for (const [is, liked] of [[0.053, 0.167], [0.042, 0.126]]) { const s = wantedOwn({ tint: [0, 0], spread: is }).spread; assert.ok(s > 0.85 * liked && s < liked, `M33 and M31 as the user likes them, not beyond: ${s} of ${liked}`); } assert.equal(w.part, 0.3);
  const cool = wantedOwn({ tint: [0.02, 0.1], spread: 0.05 }); assert.ok(cool.tint[1] > 0.07 && cool.tint[0] > 0, 'a blue galaxy stays blue'); assert.equal(wantedOwn(null), null);
});

test('the core gets warmer and the disc bluer, the brightness stays; the wanted values are met, and a second time nothing changes', () => {
  const img = galaxy(), g = goals(img), r = settleGalaxy(img, g), [c0, c1, d0, d1] = [at(img.ch, 0), at(r.ch, 0), at(img.ch, 150), at(r.ch, 150)]; assert.ok(blue(c1) < blue(c0) - 0.04, `${blue(c0)} ${blue(c1)}`); assert.ok(blue(d1) > blue(d0) + 0.01, `${blue(d0)} ${blue(d1)}`); assert.ok(blue(d1) - blue(c1) > 1.5 * (blue(d0) - blue(c0)), 'the difference between them grows'); for (const [a, b] of [[c0, c1], [d0, d1]]) assert.ok(Math.abs(light(a) - light(b)) < 0.012, `${light(a)} ${light(b)}`);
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

test('a hydrogen cloud far off the colours of stars gets pinker with the rest; pink as weak as the usual scatter does not', () => {
  const off = c => Math.log(c[1] / c[0]) - 0.49 * Math.log(c[2] / c[0]), img = galaxy(), put = (x0, c) => { for (let y = 226; y < 255; y++) for (let x = x0 - 14; x < x0 + 15; x++) if (Math.hypot(x - x0, y - 240) < 13) { const k = y * W + x, h = Math.max(...img.ch.map(a => a[k])) - SKY; img.ch.forEach((a, i) => { a[k] = SKY + h * c[i]; }); } };
  put(420, [1, 0.73, 0.8]); put(220, [1, 0.905, 0.87]); const r = settleGalaxy(img, goals(img)), [cloud, weak] = [100, -100].map(d => [off(at(img.ch, d)), off(at(r.ch, d))]); assert.ok(cloud[1] < 1.4 * cloud[0], `cloud ${cloud}`); assert.ok(Math.abs(weak[1] - weak[0]) < 0.02, `weak ${weak}`);
  const again = settleGalaxy({ W, H, ch: r.ch }, goals(img)); assert.ok(off(at(again.ch, 100)) > cloud[1] - 0.06, 'a second time changes little');
});

// The outskirts of M31 got violet and wine-red patches (2026-12-27).
test('next to the sky pink and green are the sky\'s: they fade, and the light of stars there stays', () => {
  const off = c => Math.log(c[1] / c[0]) - 0.49 * Math.log(c[2] / c[0]); for (const c of [[1, 0.84, 0.95], [1, 1.0, 0.8]]) { const img = galaxy({ grain: 0.001 }); for (let y = 200; y < 280; y++) for (let x = 520; x < 600; x++) { const k = y * W + x, h = Math.max(...img.ch.map(a => a[k])) - SKY; img.ch.forEach((a, i) => { a[k] = SKY + h * c[i]; }); }
    const r = settleGalaxy(img, goals(img)), [a, b] = [at(img.ch, 240, 12), at(r.ch, 240, 12)]; assert.ok(Math.abs(off(a)) > 0.09, String(off(a))); assert.ok(Math.abs(off(b)) < 0.45 * Math.abs(off(a)), `${c}: ${off(a)} to ${off(b)}`); assert.ok(Math.abs(light(a) - light(b)) < 0.006); }
});

// With the strongest channel kept, the grey between yellow and blue was brighter than both: pale rims around every blue star cloud in the core of M33 (2026-12-27).
test('no pale rim where yellow turns into blue, and nothing burns out', () => {
  const img = galaxy({ grain: 0.0005 }); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, r = Math.hypot(x - X, y - Y); if (r > 170) continue; const t = 0.5 + 0.5 * Math.cos(r / 170 * Math.PI), c = [0, 1, 2].map(i => [0.97, 0.97, 1][i] + t * ([1, 0.97, 0.93][i] - [0.97, 0.97, 1][i])), f = 0.62 / light(c) * (1 - 0.03 * r / 170); img.ch.forEach((a, i) => { a[k] = SKY + f * c[i]; }); }
  const r = settleGalaxy(img, { ...goals(img), own: { ...raw(img), spread: 0.2, part: 0.25 } }), ring = d => light(at(r.ch, d, 2)); assert.ok(blue(at(r.ch, 5)) < 0.9 && blue(at(r.ch, 160)) > 1.05, `${blue(at(r.ch, 5))} ${blue(at(r.ch, 160))}`);
  let last = 9; for (let d = 0; d < 160; d += 5) { const v = ring(d); assert.ok(v < last + 0.002, `brighter again at ${d}: ${last} ${v}`); last = v; } assert.ok(Math.max(...r.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0))) < 0.99);
});

// The core of M33: blue islands in orange, where the picture the user chose is bright and pale.
test('bright places gain less colour than the disc', () => {
  const img = galaxy({ core: [1, 0.96, 0.92], disc: [1, 0.96, 0.92] }), dent = [0, 1, 2].map(i => [1, 0.99, 0.98][i] / [1, 0.96, 0.92][i]); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x / 40) | 0) % 2) { const k = y * W + x; img.ch.forEach((a, i) => { a[k] = SKY + (a[k] - SKY) * dent[i]; }); }
  img.ch.forEach(a => { for (let k = 0; k < N; k++) a[k] = SKY + (a[k] - SKY) * 1.15; }); const r = settleGalaxy(img, { ...goals(img), own: { ...raw(img), spread: 0.08, part: 0.25 } }), gain = (ch, d) => Math.log(blue(at(ch, d, 6)) / blue(at(ch, d + 40, 6))), more = d => gain(r.ch, d) / gain(img.ch, d); assert.ok(more(140) > 1.8, `disc ${more(140)}`); assert.ok(more(-20) < 1 + 0.75 * (more(140) - 1), `core ${more(-20)}, disc ${more(140)}`);
});

test('without raw data only the green goes; the colour step and the last check use it for galaxies', () => {
  const img = galaxy(), none = settleGalaxy(img, { sky: SKY, green: 0, levels: 'galaxy' }); assert.ok(Math.abs(blue(at(none.ch, 0)) - blue(at(img.ch, 0))) < 0.02);
  const g = goals(img), a = settleGases(img, g); assert.ok(blue(at(a.ch, 0)) < blue(at(img.ch, 0)) - 0.04); const wanted = { sky: SKY, bright: 0.5, glow: 0.9, brightest: 0.9, peak: true };
  const late = checkFinish(img, g, wanted); assert.ok(late.done.includes('colour'), String(late.done)); const fine = checkFinish({ W, H, ch: a.ch }, g, wanted); assert.ok(!fine.done.includes('colour'), String(fine.done)); assert.ok(!fine.off.some(o => /colour/.test(o.what)), JSON.stringify(fine.off));
});

// M31, 2026-12-27: its outer light is a little redder in the raw data (B/R 0.67 against 0.76), hardly more than the unevenness of the sky there; made three times stronger it became brown patches.
test('a difference in colour grows only as far as it is surer than the unevenness of the sky', () => {
  const img = galaxy(), outer = k => { const x = k % W, y = (k / W) | 0; return Math.hypot(x - X, y - Y) > 170 && x < X; }; for (let k = 0; k < N; k++) if (outer(k)) { const h = img.ch[0][k] - SKY; img.ch[1][k] = SKY + 0.86 * h; img.ch[2][k] = SKY + 0.72 * h; }
  const levels = rowsOf(img).map(r => Math.max(r[0], r[1], r[2])).sort((a, b) => b - a), steady = f => [0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map(p => [p, (levels[Math.floor(p * levels.length)] - SKY) * f]), g = goals(img), run = f => settleGalaxy(img, { ...g, own: { ...g.own, steady: steady(f) } }).ch;
  const b = (ch, d) => blue(at(ch, d)), sure = run(4000), unsure = run(150); assert.ok(b(img.ch, -190) - b(sure, -190) > 0.05, `as sure as the core it grows: ${b(img.ch, -190)} ${b(sure, -190)}`); assert.ok(Math.abs(b(unsure, -190) - b(img.ch, -190)) < 0.035, `else it stays: ${b(img.ch, -190)} ${b(unsure, -190)}`);
  assert.ok(b(unsure, 0) < b(img.ch, 0) - 0.04, 'the core, far above the sky, gains all the same');
  // small and large differences of one brightness grow alike: with only the large ones growing, M33 fell apart into grey with blue and orange islands
  const pic = galaxy({ core: [1, 0.95, 0.9], disc: [1, 0.95, 0.9], grain: 0 }), spot = (dy, b) => { for (let k = 0; k < N; k++) if (Math.hypot(k % W - X - 60, ((k / W) | 0) - Y - dy) < 24) { const h = pic.ch[0][k] - SKY; pic.ch[1][k] = SKY + (1 + 0.49 * (b - 1)) * h; pic.ch[2][k] = SKY + b * h; } }; spot(-60, 0.96); spot(60, 1.08);
  const lv = rowsOf(pic).map(r => Math.max(r[0], r[1], r[2])).sort((p, q) => q - p), st = [0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map(p => [p, (lv[Math.floor(p * lv.length)] - SKY) * 60]), out = settleGalaxy(pic, { sky: SKY, green: 0, own: { ...wantedOwn(raw(pic)), spread: 0.12, part: 0.25, steady: st } }).ch, c = (ch, dy) => { const s = [0, 0]; for (let y = Y + dy - 4; y <= Y + dy + 4; y++) for (let x = X + 56; x <= X + 64; x++) { s[0] += ch[0][y * W + x] - SKY; s[1] += ch[2][y * W + x] - SKY; } return Math.log(s[1] / s[0]); };
  const grew = dy => (c(out, dy) - c(out, 0)) / (c(pic.ch, dy) - c(pic.ch, 0)); assert.ok(Math.abs(grew(-60) / grew(60) - 1) < 0.25, `small ${grew(-60)}, large ${grew(60)}`);
});

test('the raw data say how far each step of brightness stands above the unevenness of the sky', () => {
  let s = 3; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, rows = Array.from({ length: 2400 }, (_, i) => { const t = Math.max(0, i / 2400 - 0.4) / 0.6, v = 0.004 * t ** 2; return [...[1, 0.9, 0.8].map(c => 0.001 + v * c + 1e-5 * (rnd() - 0.5)), 3e-6, 1e-6]; });
  const scene = sceneOf(rows), own = scene.colour.own, times = own.steady.map(x => x[1]); assert.deepEqual(own.steady.map(x => x[0]).slice(0, 4), [0.02, 0.05, 0.1, 0.2]); assert.ok(times.every((v, i) => !i || v < times[i - 1]), String(times)); assert.ok(Math.abs(times[2] * scene.uneven / (0.91 * 0.004 * (0.5 / 0.6) ** 2) - 1) < 0.1, String(times[2])); assert.deepEqual(wantedOwn(own).steady, own.steady);
});

// NGC 604 in M33, 2026-12-27: its blue middle, close to white already, lost a sixth of its brightness when its colour grew.
test('close to white the colour grows only as far as the brightness can stay', () => {
  const img = galaxy({ grain: 0.0005 }); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const h = 0.82 * Math.exp(-((Math.hypot(x - 420, y - 240) / 22) ** 4)), k = y * W + x; if (h > 0.02) img.ch.forEach((a, i) => { a[k] = Math.max(a[k], SKY + h * [0.6, 0.6, 1][i]); }); }
  const r = settleGalaxy(img, goals(img)), [a, b] = [at(img.ch, 100), at(r.ch, 100)]; assert.ok(light(b) > light(a) - 0.01, `${light(a)} to ${light(b)}`); assert.ok(Math.max(...b) < 0.93 && b[2] > 1.2 * b[0], `still blue: ${b}`);
});
