// The steps for supernova remnants (agents/ops/two-colours.mjs): one grey sky, red and teal each brought to a wanted strength, and the
// colour of the stars from the run's own linear star layer. The wanted values are those of the Eastern Veil the user chose, 2026-12-25.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { REMNANT, evenSky, measureTwoColours, mixGases, ownStarColour, settleTwoColours } from '../agents/ops/two-colours.mjs';
import { onPixels } from '../agents/ops/pixels.mjs';
import { writePicture, readPicture } from '../agents/ops/finish-field.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const picture = (W, H, f) => { const ch = [0, 1, 2].map(() => new Float32Array(W * H)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f(x, y).forEach((v, c) => { ch[c][y * W + x] = v; }); return { W, H, ch }; };
const lum = (ch, k) => 0.2126 * ch[0][k] + 0.7152 * ch[1][k] + 0.0722 * ch[2][k], W = 640, H = 448;
const mean = (img, [x0, y0, x1, y1]) => { const s = [0, 0, 0]; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.ch.forEach((a, c) => { s[c] += a[y * W + x]; }); return s.map(v => v / ((x1 - x0) * (y1 - y0))); };
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a} instead of ${b}`);
const RED = [96, 96, 224, 352], TEAL = [384, 96, 512, 352], SKY = [256, 32, 352, 416], inside = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1;
/** A noisy sky with a red and a teal patch, each as [r, g, b]; without one, sky. */
const nebula = ({ red = [0.36, 0.2, 0.205], teal = [0.21, 0.3, 0.29], sky = () => [0.058, 0.058, 0.058], seed = 3 } = {}) => { const rnd = random(seed); return picture(W, H, (x, y) => { const g = () => 0.006 * (rnd() - 0.5), c = red && inside(x, y, RED) ? red : teal && inside(x, y, TEAL) ? teal : sky(x, y); return c.map(v => v + g()); }); };

test('the sky becomes one grey of the wanted level; the nebula keeps its brightness, and nothing turns black', () => {
  const img = nebula({ sky: (x, y) => [0.075 + 1.5e-5 * x, 0.07 + 1e-5 * y, 0.08 - 1e-5 * x] }), out = { W, H, ch: evenSky(img, REMNANT.sky).ch };
  for (const where of [[16, 16, 80, 80], [540, 16, 620, 80], [16, 360, 80, 430], [540, 360, 620, 430], SKY]) for (const v of mean(out, where)) near(v, REMNANT.sky, 0.002, `sky at ${where}`);
  const before = mean(img, RED), after = mean(out, RED); near(0.2126 * after[0] + 0.7152 * after[1] + 0.0722 * after[2], 0.2126 * before[0] + 0.7152 * before[1] + 0.0722 * before[2], 0.02, 'brightness of the red patch');
  assert.ok(Math.min(...out.ch.map(a => a.reduce((s, v) => Math.min(s, v), 1))) > 0.03);
});

// a galaxy on a noisy sky: 1 % of the pixels fell to 0, the later steps took them for the border and measured 163 blocks of 7360 (2026-12-27)
test('the darkest grain of a noisy sky never becomes empty like the border', () => {
  const rnd = random(5), g = () => 0.03 * Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd()), img = picture(W, H, (x, y) => { const n = g(), base = inside(x, y, RED) ? 0.4 : 0.09; return x < 48 ? [0, 0, 0] : [base + n, base + n, base + n].map(v => Math.max(v, 0)); }), out = evenSky(img, REMNANT.sky).ch;
  let empty = 0, border = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!(out[0][y * W + x] > 0 || out[1][y * W + x] > 0 || out[2][y * W + x] > 0)) { if (x < 48) border++; else empty++; } assert.equal(empty, 0); assert.equal(border, 48 * H);
});

test('a black border round the picture stays black and is not taken for sky', () => {
  const inner = nebula({ sky: () => [0.09, 0.085, 0.08] }), img = picture(W, H, (x, y) => (x < 80 || y < 64 ? [0, 0, 0] : inner.ch.map(a => a[y * W + x]))), out = { W, H, ch: evenSky(img, REMNANT.sky).ch };
  assert.deepEqual(mean(out, [0, 0, 80, 448]), [0, 0, 0]); near(mean(out, SKY.map((v, i) => (i === 1 ? 96 : v)))[1], REMNANT.sky, 0.003, 'sky');
});

test('a sky that is seen in one corner only gives no slope for the rest of the picture', () => {
  const rnd = random(9), img = picture(W, H, (x, y) => { const t = Math.hypot(x, y) / 780, g = 0.004 * (rnd() - 0.5); return x < 200 && y < 200 ? [0.07 + 1e-4 * x + g, 0.07 + g, 0.07 + g] : [0.25 + 0.2 * t + g, 0.2 + g, 0.2 + g]; });
  const r = evenSky(img, REMNANT.sky), out = { W, H, ch: r.ch }; assert.equal(r.even, false); near(mean(out, [560, 380, 620, 430])[0], mean(img, [560, 380, 620, 430])[0], 0.03, 'far corner'); near(mean(out, [40, 40, 160, 160])[1], REMNANT.sky, 0.004, 'the sky itself');
});

test('blotches of colour in the empty sky are calmed, a faint wisp keeps its colour', () => {
  const rnd = random(21), blot = Array.from({ length: 70 }, () => [rnd() * W, rnd() * H, 0.0025 * (rnd() < 0.5 ? -1 : 1)]), wisp = [300, 180, 620, 230], img = picture(W, H, (x, y) => { let t = 0; for (const [a, b, s] of blot) { const d = ((x - a) ** 2 + (y - b) ** 2) / 450; if (d < 8) t += s * Math.exp(-d); } const g = 0.008 * (rnd() - 0.5), n = () => 0.006 * (rnd() - 0.5), w = inside(x, y, wisp) ? 0.012 : 0; return [0.07 + g + t + w + n(), 0.07 + g + n(), 0.07 + g - t + n()]; });
  const out = { W, H, ch: evenSky(img, REMNANT.sky).ch }, spread = i => { const v = []; for (let y = 256; y + 16 <= H; y += 16) for (let x = 0; x + 16 <= W; x += 16) { const m = mean(i, [x, y, x + 16, y + 16]); v.push(m[0] - m[2]); } const a = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / v.length); }, redder = i => { const a = mean(i, wisp), b = mean(i, [300, 260, 620, 420]); return a[0] - a[1] - (b[0] - b[1]); };
  assert.ok(spread(out) < 0.75 * spread(img), `${spread(out)} of ${spread(img)}`); assert.ok(redder(out) > 0.85 * redder(img), `wisp ${redder(out)} of ${redder(img)}`);
});

test('red and teal are each brought to their strength, the red to orange-red; brightness and sky stay', () => {
  const img = nebula(), was = measureTwoColours(img); near(was.teal.strength, 0.3, 0.02); near(was.red.strength, 0.444, 0.02); assert.ok(was.red.hue < 0);
  const r = settleTwoColours(img, REMNANT), out = { W, H, ch: r.ch }, now = measureTwoColours(out); near(now.teal.strength, REMNANT.teal, 0.03, 'teal'); near(now.red.strength, REMNANT.red, 0.03, 'red'); near(now.red.hue, REMNANT.hue, 1.5, 'hue');
  assert.deepEqual([r.before.teal.strength, r.after.teal.strength].map(v => v.toFixed(3)), [was.teal.strength, now.teal.strength].map(v => v.toFixed(3)), 'it says what it did');
  for (const p of [RED, TEAL]) { const l = m => 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; near(l(mean(out, p)), l(mean(img, p)), 0.002, 'brightness'); }
  const s = mean(out, SKY); near(Math.max(...s) - Math.min(...s), 0, 0.001, 'the sky gets no colour'); near(s[1], 0.058, 0.001);
});

// Dual-band Rosette, 2026-12-26: while a wide, weak teal was taken back, its palest parts fell out of the measured ones, the rest measured as strong as before, and the glow ended grey.
test('a weak teal glow is not driven to grey: the same places are measured before and after', () => {
  const img = picture(W, H, (x, y) => { const k = inside(x, y, TEAL) ? (x % 32) / 31 : 0; return inside(x, y, RED) ? [0.36, 0.2, 0.205] : inside(x, y, TEAL) ? [0.3 - 0.08 * k, 0.3, 0.3] : [0.058, 0.058, 0.058]; });
  const was = measureTwoColours(img).teal.strength, r = settleTwoColours(img, { ...REMNANT, tealHue: 180, teal: was - 0.04 }); assert.ok(r.teal > 0.6, `factor ${r.teal}`);
});
// The Western Veil, 2026-12-27: teal of 178 degrees went to 183 instead of 180, since green was taken out where green led, and blue places stayed as they were.
test('teal ends at its wanted hue also where half of it is green and half is blue', () => {
  const img = nebula({ teal: null, sky: (x, y) => (!inside(x, y, TEAL) ? [0.058, 0.058, 0.058] : y < 224 ? [0.2, 0.31, 0.275] : [0.2, 0.285, 0.31]) }), was = measureTwoColours(img).teal; assert.ok(was.hue > 176 && was.hue < 180, `before ${was.hue}`);
  const r = settleTwoColours(img, { ...REMNANT, tealHue: 180 }); near(r.after.teal.hue, 180, 1, 'hue'); near(r.after.teal.strength, REMNANT.teal, 0.03, 'strength');
});

test('a yellowish glow of unresolved stars is no red nebula: its colour stays', () => {
  const GLOW = [0, 384, 640, 448], img = nebula({ sky: (x, y) => (y >= 384 ? [0.1, 0.094, 0.075] : [0.058, 0.058, 0.058]) }), r = settleTwoColours(img, REMNANT), was = mean(img, GLOW), now = mean({ W, H, ch: r.ch }, GLOW); assert.ok(r.red > 1.2);
  was.forEach((v, c) => near(now[c], v, 0.002, 'glow'));
});

test('colours that are too strong come down; the step done again changes nothing more', () => {
  const r = settleTwoColours(nebula({ red: [0.5, 0.1, 0.12], teal: [0.08, 0.36, 0.33] }), REMNANT); near(r.after.red.strength, REMNANT.red, 0.03); near(r.after.teal.strength, REMNANT.teal, 0.03);
  const again = settleTwoColours({ W, H, ch: r.ch }, REMNANT); let most = 0; r.ch.forEach((a, c) => a.forEach((v, k) => { most = Math.max(most, Math.abs(v - again.ch[c][k])); })); assert.ok(most < 0.02, `changed by ${most}`);
});

test('a colour the nebula does not have is not made up, and an empty sky stays as it is', () => {
  const only = settleTwoColours(nebula({ teal: null }), REMNANT); assert.equal(only.before.teal, null); assert.equal(only.after.teal, null); near(only.after.red.strength, REMNANT.red, 0.03);
  const m = mean({ W, H, ch: only.ch }, TEAL); near(Math.max(...m) - Math.min(...m), 0, 0.001); const empty = nebula({ red: null, teal: null }), e = settleTwoColours(empty, REMNANT); assert.deepEqual([e.before.red, e.before.teal], [null, null]); assert.equal(e.ch, empty.ch);
});

test('a nearly grey nebula is raised only so far: more would colour the noise', () => {
  const img = nebula({ red: [0.3, 0.215, 0.215], teal: null }), was = measureTwoColours(img).red.strength, r = settleTwoColours(img, REMNANT); assert.ok(was < 0.3); assert.ok(r.after.red.strength > was + 0.05 && r.after.red.strength < REMNANT.red - 0.05, String(r.after.red.strength));
});

test('no channel passes white or falls to black, however strong the colour', () => {
  const r = settleTwoColours(nebula({ red: [0.97, 0.5, 0.55], teal: [0.02, 0.16, 0.15] }), { ...REMNANT, red: 0.9, teal: 0.95 }); for (const a of r.ch) { let lo = 1, hi = 0; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } assert.ok(lo > 0 && hi <= 1, `${lo} ${hi}`); }
});

test('the stars take their colour from the linear star layer; brightness stays, a clipped core takes the colour beside it', () => {
  const w = 200, h = 160, spots = [[40, 40, [0.05, 0.03, 0.015]], [100, 40, [0.015, 0.03, 0.05]], [160, 40, [0.03, 0.03, 0.03]], [40, 110, [8, 5, 2.5]], [100, 110, [0.03, 0.03, 0.03]], [160, 110, [0.035, 0.03, 0.025]], [70, 75, [6, 6, 6]]];
  const make = f => { const ch = [0, 1, 2].map(() => new Float32Array(w * h)); for (const [x, y, c] of spots) for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) f(c, Math.exp(-(i * i + j * j) / 6)).forEach((v, k) => { ch[k][(y + j) * w + x + i] = v; }); return { W: w, H: h, ch }; };
  const linear = make((c, g) => c.map(v => Math.min(0.99, v * g))), white = make((c, g) => [0.7 * g, 0.7 * g, 0.7 * g]), { ch, stars } = ownStarColour(linear, white, 1.5), at = (x, y) => ch.map(a => a[y * w + x]);
  assert.ok(at(40, 40)[0] > 1.3 * at(40, 40)[2], 'red star'); assert.ok(at(100, 40)[2] > 1.3 * at(100, 40)[0], 'blue star'); const n = at(100, 110); near(n[0] / n[2], 1, 0.12, 'white star'); // 500 to 3000 stars a field are clipped, the ones one sees (M52, 2026-12-27): they came out white, though the light round the core still has the colour
  const c = at(40, 110), pale = at(70, 75); assert.ok(c[0] > 1.3 * c[2], `clipped orange star ${c}`); near(pale[0] / pale[2], 1, 0.12, 'clipped white star');
  assert.equal(stars, 5, 'the clipped ones do not count for the balance'); for (const [x, y] of spots) near(lum(ch, y * w + x), 0.7, 0.03, 'brightness'); assert.ok(ch.every(a => a[0] === 0), 'no light where there is no star');
});

// M31, 2026-12-27: green was always midway between red and blue, so yellow and orange stars all got the same hue, 30 degrees, and looked brown. Field of stars whose green follows from their red-to-blue, plus some of their own.
const starField = (greenOf, own = [], tint = [1, 1, 1]) => {
  const w = 480, h = 360, ch = [0, 1, 2].map(() => new Float32Array(w * h)), stars = []; let n = 0; for (let y = 15; y < h - 10; y += 20) for (let x = 15; x < w - 10; x += 20) stars.push([x, y, -0.4 + 0.8 * ((n++ * 37) % 100) / 100]); stars.splice(0, own.length, ...own.map((o, i) => [stars[i][0], stars[i][1], ...o]));
  for (const [x, y, t, green = greenOf(t) + 0.06 * Math.sin(x * 12.9 + y * 78.2)] of stars) for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { const v = (x + y > w + h - 60 ? 0.3 : 0.05) * Math.exp(-(i * i + j * j) / 4.5), k = (y + j) * w + x + i; [1 + t, green, 1 - t].forEach((c, a) => { ch[a][k] += v * c * tint[a]; }); }
  const L = ch[0].map((v, k) => Math.min(0.7, 10 * lum(ch, k))), shown = ownStarColour({ W: w, H: h, ch }, { W: w, H: h, ch: [L, L, L] }, 1), hue = i => { const [x, y] = stars[i], [r, g, b] = shown.ch.map(a => a[y * w + x]); return 60 * (g - b) / (r - b); };
  return { hue, at: i => shown.ch.map(a => a[stars[i][1] * w + stars[i][0]]), shown, L, w, h };
};
test('stars keep the green they have: a yellow one stays yellower than an orange one, and brightness stays', () => {
  const f = starField(t => 1 + 0.12 * t, [[0.3, 1.07], [0.3, 1.0], [0.3, 1.4], [0.3, 0.6]]); assert.ok(f.hue(0) > 35.5, `yellow: ${f.hue(0)}`); assert.ok(f.hue(1) > 28.5 && f.hue(1) < 32.5, `orange: ${f.hue(1)}`);
  assert.ok(f.hue(2) < 41, `green comes from noise, stars have none: ${f.hue(2)}`); assert.ok(f.hue(3) > 27, `nor are they crimson: ${f.hue(3)}`); for (let k = 0; k < f.L.length; k += 7) if (f.L[k] > 0.1) near(lum(f.shown.ch, k), f.L[k], 0.002, 'brightness');
});
// SPCC has set the white point already; making the average star white once more moved the warm stars of M31 5 degrees towards red (the user's question about SPCC, 2026-12-27).
test('calibrated stars keep the white point they have; a layer far from white was not calibrated, and its average star becomes white', () => {
  const kept = starField(t => 1 + 0.12 * t, [[0.3, 1.04]], [0.94, 1, 1.02]), real = 60 * (1.04 - 0.7 * 1.02) / (1.3 * 0.94 - 0.7 * 1.02); near(kept.hue(0), real, 1, 'hue as calibrated');
  const plain = starField(t => 1 + 0.12 * t, [[0.3, 1.04]]), raw = starField(t => 1 + 0.12 * t, [[0.3, 1.04]], [0.6, 1, 0.8]); near(raw.hue(0), plain.hue(0), 1, 'uncalibrated');
});
test('no star looks green: nearly white ones stay neutral, though the calibrated field has a little too much green', () => {
  const f = starField(t => 1.04 + 0.12 * t, [[0.02, 1.045], [-0.03, 1.04], [0.3, 1.09]]), at = i => f.at(i); for (const i of [0, 1]) { const [r, g, b] = at(i); assert.ok(g <= 1.012 * Math.max(r, b), `${r} ${g} ${b}`); } assert.ok(f.hue(2) > 37, `a yellow one keeps its green: ${f.hue(2)}`);
});
test('a camera that lets infrared through: its warm stars lack green, so it stays midway, or they turn magenta', () => {
  const f = starField(t => 1 - 0.35 * Math.max(0, t), [[0.3, 0.9], [0.3, 1.05]]); near(f.hue(0), 30, 0.6, 'hue'); near(f.hue(1), 30, 0.6, 'hue');
});

test('a step on the pixels of a view goes through a file and leaves nothing behind', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'px-')), codes = [], img = nebula(); let copied = null;
  const ops = { save: async (_c, id, f) => { codes.push(['save', id]); writePicture(f, img, { png: false }); }, open: async (_c, f, id) => { codes.push(['open', id]); copied = readPicture(f); copied.ch = copied.ch.map(a => a.slice()); }, copy: async (_c, to, from) => { codes.push(['copy', to, from]); }, close: async (_c, id) => { codes.push(['close', id]); } };
  const said = await onPixels({}, 'V', i => ({ ch: i.ch.map(a => a.map(v => v / 2)), note: 'halved' }), { ops, dir }); assert.equal(said.note, 'halved'); const [, , [, to, from]] = codes; assert.equal(to, 'V'); assert.notEqual(from, 'V');
  assert.deepEqual(codes.map(c => c[0]), ['save', 'open', 'copy', 'close']); near(copied.ch[0][5000], img.ch[0][5000] / 2, 1e-6); assert.deepEqual(fs.readdirSync(dir), []);
  const same = await onPixels({}, 'V', i => ({ ch: i.ch, note: 'nothing to do' }), { ops, dir }); assert.equal(same.note, 'nothing to do'); assert.equal(codes.filter(c => c[0] === 'copy').length, 1, 'an unchanged picture is not copied back');
  await assert.rejects(onPixels({}, 'V', () => { throw new Error('no sky'); }, { ops, dir }), /no sky/); assert.deepEqual(fs.readdirSync(dir), []); fs.rmSync(dir, { recursive: true });
});

test('a sky of pure black gives no invalid pixels', () => {
  const r = settleTwoColours(picture(W, H, (x, y) => (inside(x, y, RED) ? [0.36, 0.2, 0.205] : [0, 0, 0])), REMNANT); assert.ok(r.before.red && !r.before.teal); assert.ok(r.ch.every(a => a.every(Number.isFinite)));
});

// Dual-band Rosette, 2026-12-26: brought to strengths of their own, its gold turned salmon and its faint blue came out in patches with hard edges. One rule for every place has neither.
// With one share everywhere its wide faint outskirts came out brown, since dark orange looks brown (2026-12-27): the fainter the hydrogen, the redder it stays.
test('mixGases: bright hydrogen turns golden, faint hydrogen stays red but never crimson, and a second time changes nothing', () => {
  const FAINT = [96, 32, 224, 90], img = picture(W, H, (x, y) => (inside(x, y, RED) ? [0.5, 0.07, 0.07] : inside(x, y, FAINT) ? [0.16, 0.07, 0.07] : inside(x, y, TEAL) ? [0.07, 0.4, 0.4] : [0.07, 0.07, 0.07])), r = mixGases(img, 0.3), out = { W, H, ch: r.ch }; assert.equal(out.ch[0], img.ch[0]); assert.equal(out.ch[2], img.ch[2]);
  const hue = where => { const [red, green, blue] = mean(out, where); assert.ok(red > green && green >= blue); return 60 * (green - blue) / (red - blue); }; near(hue(RED), 18, 1, 'golden'); assert.ok(hue(FAINT) >= 5 && hue(FAINT) < 9, `faint hydrogen at ${hue(FAINT)} degrees`);
  const t = mean(out, TEAL); near(t[1], 0.4, 0.03, 'OIII alone nearly keeps its colour'); const again = mixGases(out, 0.3); assert.ok(again.ch[1].every((v, k) => Math.abs(v - out.ch[1][k]) < 1e-6)); assert.deepEqual(mean(out, SKY), mean(img, SKY), 'a grey sky stays grey');
});
