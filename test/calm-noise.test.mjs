// Grain and larger detail of a stretched starless nebula (agents/ops/calm-noise.mjs, agents/ops/larger-detail.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { calmNoise } from '../agents/ops/calm-noise.mjs';
import { raiseDetail } from '../agents/ops/larger-detail.mjs';
import { measureFinish } from '../agents/ops/finish-measure.mjs';
import { brightness, soft } from '../agents/ops/pixels.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const W = 640, H = 480, N = W * H, near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} instead of ${b}`);
/** `f(x, y)` = [R, G, B], with grain of its own in every channel. */
const picture = (f, grain, seed = 3) => { const rnd = random(seed), bell = () => { let s = -6; for (let i = 0; i < 12; i++) s += rnd(); return s; }, ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const c = f(k % W, (k / W) | 0); if (c) c.forEach((v, i) => { ch[i][k] = Math.max(1e-6, v + grain * bell()); }); } return { W, H, ch }; };
/** Sky at the left; a nebula at the right with ripples of 40 px and one thread, 3 px wide. */
const nebula = (x, y) => { if (x < 260) return [0.07, 0.07, 0.07]; const v = 0.35 + 0.05 * Math.sin(2 * Math.PI * x / 40) * Math.sin(2 * Math.PI * y / 40) + (Math.abs(x - 500) < 1.5 ? 0.15 : 0); return [1.3 * v, 0.9 * v, 0.8 * v]; };
const spread = (a, [x0, y0, x1, y1]) => { let s = 0, q = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = a[y * W + x]; s += v; q += v * v; n++; } return Math.sqrt(q / n - (s / n) ** 2); }, average = (a, [x0, y0, x1, y1]) => { let s = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += a[y * W + x]; return s / ((x1 - x0) * (y1 - y0)); };

test('too much grain comes down to its goal, little stays as it is', () => {
  const img = picture(nebula, 0.006), before = measureFinish(img).grain, goal = before / 3, r = calmNoise(img, { grain: goal }); near(r.before, before, 1e-6, 'before'); near(r.after, goal, 0.1 * goal, 'after'); near(measureFinish({ W, H, ch: r.ch }).grain, r.after, 1e-6, 'told'); assert.ok(r.share > 0 && r.share <= 1);
  const calm = calmNoise(img, { grain: 2 * before }); assert.equal(calm.share, 0); assert.equal(calm.ch, img.ch);
});

test('a thread of 3 px keeps its height, and colour that is really there its strength', () => {
  const img = picture(nebula, 0.004), r = calmNoise(img, { grain: 0.0008 }), height = ch => { const L = brightness({ ch }); return average(L, [499, 40, 502, 440]) - (average(L, [490, 40, 494, 440]) + average(L, [507, 40, 511, 440])) / 2; }; assert.ok(height(r.ch) > 0.9 * height(img.ch), `${height(r.ch)} of ${height(img.ch)}`);
  for (const c of [0, 1, 2]) near(average(r.ch[c], [300, 40, 480, 440]) / average(img.ch[c], [300, 40, 480, 440]), 1, 0.01, `colour ${c}`);
});

test('larger detail gains where it stands clear of the grain; grain alone gains nothing, nor does the sky', () => {
  const img = picture(nebula, 0.002), r = raiseDetail(img, { gain: 0.4, grain: 0.002 }), a = brightness(img), b = brightness(r), box = [300, 40, 480, 440]; const more = spread(b, box) / spread(a, box); assert.ok(more > 1.25 && more < 1.55, `gain ${more}`); near(average(b, box), average(a, box), 0.005, 'level');
  near(spread(b, [20, 20, 220, 460]) / spread(a, [20, 20, 220, 460]), 1, 0.03, 'sky'); near(average(b, [20, 20, 200, 460]), 0.07, 0.001, 'level of the sky');
  const plain = picture((x) => (x < 260 ? [0.07, 0.07, 0.07] : [0.5, 0.33, 0.3]), 0.01), p = raiseDetail(plain, { gain: 0.4, grain: 0.01 }), flat = [340, 40, 600, 440]; near(spread(brightness(p), flat) / spread(brightness(plain), flat), 1, 0.05, 'grain');
});

// M45, 2026-12-27: its sky had been smoothed to no grain at all, the grain of the object counted as endlessly more, nothing stood clear of it, and the step said 40 % and did nothing.
test('a sky without any grain: the detail of the nebula grows all the same, its grain does not, in every colour and alike', () => {
  const img = picture((x, y) => (x < 260 ? [0.07, 0.07, 0.07] : nebula(x, y)), 0.004), ch = img.ch.map(a => a.map((v, k) => (k % W < 250 ? 0.07 : v))), ripple = p => { const L = soft(brightness({ ch: p }), W, H, 3); return spread(L, [300, 60, 460, 440]); };
  for (const alike of [false, true]) { const r = raiseDetail({ W, H, ch }, { gain: 0.4, grain: 0.002, alike }); const by = ripple(r.ch) / ripple(ch); assert.ok(by > 1.15 && by < 1.45, `${alike}: ${by}`); assert.ok(r.gain > 0.2); near(average(r.ch[0], [30, 60, 230, 440]), 0.07, 0.001, 'the sky'); }
});

test('detail never makes more grain in the object than it may have, and says so when it held back', () => {
  const img = picture(nebula, 0.004), m = measureFinish(img), r = raiseDetail(img, { gain: 3, grain: 0.001 }); assert.ok(measureFinish({ W, H, ch: r.ch }).objectGrain <= 1.11 * m.objectGrain); assert.ok(r.gain <= 3); assert.equal(r.held, r.gain < 3);
});

test('a nebula that fills the frame, a black border and bright cores', () => {
  const full = picture((x, y) => { const v = (0.12 + 0.4 * x / W) * (1 + 0.15 * Math.sin(x / 6) * Math.sin(y / 6)); return [1.3 * v, 0.9 * v, 0.8 * v]; }, 0.002), r = raiseDetail(full, { gain: 0.4, grain: 0.002 }); const box = [500, 40, 538, 440]; assert.ok(spread(brightness(r), box) > 1.15 * spread(brightness(full), box), `${spread(brightness(r), box)} from ${spread(brightness(full), box)}`);
  const cut = picture((x, y) => (y < 60 ? null : nebula(x, y)), 0.004); for (const o of [calmNoise(cut, { grain: 0.001 }), raiseDetail(cut, { gain: 0.4, grain: 0.004 })]) { for (const a of o.ch) assert.ok(a.subarray(0, 60 * W).every(v => v === 0)); near(average(brightness(o), [20, 61, 220, 70]), 0.07, 0.002, 'beside the border'); }
  const core = picture((x, y) => { const v = Math.hypot(x - 450, y - 240) < 60 ? 0.97 : 0.3; return [v, v, v]; }, 0.001), c = raiseDetail(core, { gain: 0.4, grain: 0.001 }); assert.ok(c.ch[0].every(v => v <= 1)); near(average(c.ch[0], [430, 220, 470, 260]), 0.97, 0.005, 'core');
});

// M42, 2026-12-26: its bright gas is structure everywhere, so the calmest third of it is structure too; taken for noise, the gas turned to wax.
test('gas that is full of fine structure everywhere keeps it: how noisy a brightness is, the very finest differences say', () => {
  const W = 480, H = 320, N = W * H; let s = 3; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }, bell = () => { let v = 0; for (let i = 0; i < 12; i++) v += rnd(); return v - 6; };
  const threads = (x, y) => 0.02 * Math.sin(x / 1.9 + 3 * Math.sin(y / 23)) * Math.sin(y / 2.3 + 2 * Math.sin(x / 31)), clean = Float32Array.from({ length: N }, (_, k) => { const x = k % W, y = (k / W) | 0; return x < 300 ? 0.07 : 0.5 + threads(x, y); }), noisy = clean.map(v => v + 0.005 * bell());
  const r = calmNoise({ W, H, ch: [noisy, noisy, noisy].map(a => Float32Array.from(a)) }, { grain: 0.002 }), kept = () => { let a = 0, b = 0; for (let y = 10; y < H - 10; y++) for (let x = 320; x < W - 10; x++) { const k = y * W + x, t = clean[k] - 0.5; a += (r.ch[0][k] - 0.5) * t; b += t * t; } return a / b; };
  assert.ok(kept() > 0.8, `${(100 * kept()).toFixed(0)} % of the threads are left`); assert.ok(r.after < 0.0025, `and the sky is calm: ${r.after}`);
});

test('of very much grain no more stays than a finished sky may show (M45, 2026-12-27)', () => {
  const r = calmNoise(picture(nebula, 0.02), { grain: 0.002 }); assert.ok(r.before > 0.012, String(r.before)); near(r.after, 0.003, 0.0004, 'after'); assert.ok(r.share < 1);
});

// M45 after a light cleaning, 2026-12-27: its grain of 0.020 came down to 0.003, and the sky was still mottled 5 to 10 px wide. The sky of the picture the user has is smooth.
const mottled = (f, fine, coarse, seed = 3) => { const a = picture(f, fine, seed), b = picture(() => [0.5, 0.5, 0.5], coarse, seed + 4); return { W, H, ch: a.ch.map((v, c) => { const s = soft(b.ch[c], W, H, 2); return v.map((x, k) => (x > 0 ? Math.max(1e-6, x + s[k] - 0.5) : 0)); }) }; };
/** How much a place varies at the size of such mottling, 5 to 10 px; what is broader may stay. */
const patches = (ch, where) => { const L = brightness({ ch }), a = soft(L, W, H, 2), b = soft(L, W, H, 5); return spread(a.map((v, k) => v - b[k]), where); };
/** The nebula, and in its sky a faint cloud 0.03 high and 100 px wide; a black border on top. */
const withFaint = (x, y) => { if (y < 6) return null; const v = x < 260 ? 0.03 * Math.exp(-((Math.hypot(x - 130, y - 300) / 50) ** 2)) : 0; return nebula(x, y).map(c => c + v); };

test('dust in a very noisy picture: nothing small stays where the light is no more than a few grains above the sky; faint clouds keep their height and the nebula its grain', () => {
  const img = mottled(withFaint, 0.024, 0.05), r = calmNoise(img, { grain: 0.002, dust: true }), SKY = [30, 30, 230, 200], IN = [300, 60, 480, 440]; assert.ok(r.before > 0.012, String(r.before));
  assert.ok(patches(r.ch, SKY) < 0.3 * patches(img.ch, SKY), `mottling ${patches(img.ch, SKY)} to ${patches(r.ch, SKY)}`); assert.ok(r.after > 0.001 && r.after < 0.0035, `a little fine grain stays: ${r.after}`);
  const height = ch => { const L = brightness({ ch }); return average(L, [115, 285, 145, 315]) - average(L, [30, 30, 230, 150]); }; near(height(r.ch) / height(img.ch), 1, 0.12, 'the faint cloud');
  const own = measureFinish({ W, H, ch: r.ch }).objectGrain; assert.ok(own > 0.0012 && own < 0.005, `grain of the nebula ${own}`); near(average(r.ch[0], IN) / average(img.ch[0], IN), 1, 0.01, 'its light');
  for (const c of [0, 1, 2]) for (let x = 0; x < W; x += 13) assert.equal(r.ch[c][3 * W + x], 0, 'the border stays black'); near(average(r.ch[0], [30, 7, 230, 12]), 0.07, 0.006, 'beside it nothing gets darker');
});

// M45, 2026-12-27: brighter dust kept lone dark specks 2 to 4 px wide, clusters of grain that vary by chance like structure. Around a thread everything varies, around a speck nothing does.
test('dust in a very noisy picture: no lone specks are left in it, and its threads keep their height', () => {
  const img = picture((x, y) => nebula(x, y).map(c => c * (x < 420 ? 0.6 : 1)), 0.024), ch = calmNoise(img, { grain: 0.002, dust: true }).ch, L = brightness({ ch }), near3 = soft(L, W, H, 2), wide = soft(L, W, H, 6), [x0, y0, x1, y1] = [300, 60, 390, 440]; let specks = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (Math.abs(L[y * W + x] - near3[y * W + x]) > 0.012) specks++;
  assert.ok(specks < 0.0025 * (x1 - x0) * (y1 - y0), `${specks} pixels stand out of calm dust`); assert.ok(Math.abs(average(wide, [300, 60, 400, 440]) - average(brightness(img), [300, 60, 400, 440])) < 0.003, 'its light stays');
  const height = p => average(p, [499, 60, 502, 440]) - average(p, [488, 60, 494, 440]); assert.ok(height(L) > 0.75 * height(brightness(img)), `thread ${height(L)} of ${height(brightness(img))}`);
});

// The Western Veil came to this step with a grain of 0.0107, and its faint light is threads (user, 2026-12-27: "also faint gas is being suppressed?").
test('a faint thread in a very noisy picture keeps its height, unless the object is dust', () => {
  const img = picture((x, y) => { const v = x < 260 && Math.abs(x - 130) < 1.5 ? 0.04 : 0; return nebula(x, y).map(c => c + v); }, 0.024), height = o => { const L = brightness({ ch: o ? calmNoise(img, { grain: 0.002, ...o }).ch : img.ch }); return average(L, [129, 10, 132, 470]) - average(L, [60, 10, 110, 470]); }, was = height(null);
  assert.ok(height({}) > 0.45 * was, `${height({})} of ${was}`); assert.ok(height({ dust: true }) < 0.35 * was, `as dust ${height({ dust: true })} of ${was}`);
});

test('dust with the usual grain is calmed like every other picture: its sky keeps some', () => {
  const r = calmNoise(mottled(withFaint, 0.008, 0.02), { grain: 0.002, dust: true }); assert.ok(r.before < 0.01 && r.after > 0.0015, `${r.before} to ${r.after}`);
});

test('some grain always stays', () => {
  const W = 320, H = 240; let s = 5; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }, a = Float32Array.from({ length: W * H }, () => { let v = 0; for (let i = 0; i < 12; i++) v += rnd(); return 0.07 + 0.008 * (v - 6); });
  const r = calmNoise({ W, H, ch: [a, a, a].map(x => Float32Array.from(x)) }, { grain: 0.002 }); assert.ok(r.after > 0.25 * r.before && r.after < 0.36 * r.before, `${r.after} of ${r.before}`);
});

// Bubble, Crescent and Eastern Veil, 2026-12-26: 80 % more detail dug black rims into the faint glow beside their bright edges.
// 2026-12-27: at 40 % of its height the red gas beside the threads of the Eastern Veil still looked thinned out; a quarter is the most now.
test('more detail digs no dark rim beside a bright edge: the faint glow there stays well above the sky, a dark lane in the sky as it is', () => {
  const img = picture((x, y) => (x < 200 ? (y < 200 && x > 60 && x < 90 ? [0.06, 0.06, 0.06] : [0.07, 0.07, 0.07]) : x < 320 ? [0.13, 0.09, 0.09] : [0.7, 0.35, 0.33]), 0.001), r = raiseDetail(img, { gain: 0.8, grain: 0.002 }), b = brightness(r);
  const rim = average(b, [296, 40, 316, 440]), glow = average(brightness(img), [296, 40, 316, 440]); assert.ok(rim - 0.07 > 0.7 * (glow - 0.07), `the rim is at ${rim}, the glow was at ${glow}`); near(average(b, [65, 40, 85, 160]), 0.06, 0.002, 'dark lane'); assert.ok(average(b, [322, 40, 330, 440]) > average(brightness(img), [322, 40, 330, 440]) + 0.03, 'the bright side still gains');
});

// M42, 2026-12-26: its red threads are as bright as the blue-green gas around them; smoothed over 5 px they were gone, and the picture looked soft.
test('threads that differ in colour only are structure too, and coloured grain goes', () => {
  const W = 480, H = 320, N = W * H; let s = 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }, bell = () => { let v = 0; for (let i = 0; i < 12; i++) v += rnd(); return v - 6; }, red = (x, y) => (Math.abs(((x + 12 * Math.sin(y / 19)) % 24) - 12) < 1.6 ? 0.045 : 0);
  // red up, green down, so that the brightness stays the same
  const clean = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, d = x < 300 ? 0 : red(x, y), l = x < 300 ? 0.07 : 0.3; clean[0][k] = l + d; clean[1][k] = l - d * 0.2126 / 0.7152; clean[2][k] = l; }
  const img = { W, H, ch: clean.map(a => a.map(v => v + 0.006 * bell())) }, r = calmNoise(img, { grain: 0.002 }), tint = ch => { let a = 0, b = 0, m = 0, n = 0; for (let y = 10; y < H - 10; y++) for (let x = 320; x < W - 10; x++) { m += clean[0][y * W + x] - clean[1][y * W + x]; n++; } m /= n; for (let y = 10; y < H - 10; y++) for (let x = 320; x < W - 10; x++) { const k = y * W + x, t = clean[0][k] - clean[1][k] - m; a += (ch[0][k] - ch[1][k]) * t; b += t * t; } return a / b; };
  assert.ok(tint(r.ch) > 0.8, `${(100 * tint(r.ch)).toFixed(0)} % of the red threads are left`);
  const speckle = ch => { const v = []; for (let y = 10; y < H - 10; y++) for (let x = 10; x < 280; x++) v.push(ch[0][y * W + x] - ch[1][y * W + x]); const m = v.reduce((p, q) => p + q, 0) / v.length; return Math.sqrt(v.reduce((p, q) => p + (q - m) ** 2, 0) / v.length); }; assert.ok(speckle(r.ch) < 0.5 * speckle(img.ch), `coloured grain ${speckle(r.ch)} of ${speckle(img.ch)}`);
});

// M42 again: today's program raised detail in every channel, so red stood out from blue; raised in the brightness alone the picture looked flat.
test('detail that shows in colour only gains as well, each channel where it stands clear of its own grain', () => {
  const wave = (x, y) => 0.05 * Math.sin(2 * Math.PI * x / 14) * Math.sin(2 * Math.PI * y / 40), img = picture((x, y) => { if (x < 260) return [0.07, 0.07, 0.07]; const d = wave(x, y); return [0.34 + d, 0.3 - d * 0.2126 / 0.7152, 0.3]; }, 0.002), r = raiseDetail(img, { gain: 0.4, grain: 0.002 });
  const tint = ch => { let a = 0, b = 0; for (let y = 40; y < 440; y++) for (let x = 300; x < 600; x++) { const k = y * W + x, t = wave(x, y); a += (ch[0][k] - ch[1][k]) * t; b += t * t; } return a / b; }; const more = tint(r.ch) / tint(img.ch); assert.ok(more > 1.25 && more < 1.55, `gain ${more}`);
  for (const c of [0, 1, 2]) near(average(r.ch[c], [300, 40, 600, 440]), average(img.ch[c], [300, 40, 600, 440]), 0.004, `level ${c}`); near(spread(r.ch[2], [460, 40, 600, 440]) / spread(img.ch[2], [460, 40, 600, 440]), 1, 0.05, 'a channel with nothing but grain');
});

test('broad patches of colour that are no more than unevenness go, whatever the brightness needs; a coloured band stays', () => {
  const rnd = random(11), size = 14, cols = Math.ceil(W / size) + 2, knots = Array.from({ length: cols * (Math.ceil(H / size) + 2) }, () => 2 * rnd() - 1), blend = (x, y) => { const i = Math.floor(x / size), j = Math.floor(y / size), u = x / size - i, v = y / size - j, at = (a, b) => knots[b * cols + a]; return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v; };
  const gas = (x, y) => { const v = x < 260 ? 0.07 : 0.2, d = 0.012 * blend(x, y) + (Math.abs(x - 540) < 12 ? 0.08 : 0); return [v + d, v, v - d]; }, img = picture(gas, 0.006), r = calmNoise(img, { grain: 0.0025 }), tint = ch => ch[0].map((v, k) => v - ch[2][k]), patches = ch => { const c = tint(ch), means = []; for (let y = 40; y < 440; y += 14) for (let x = 300; x < 480; x += 14) means.push(average(c, [x, y, x + 7, y + 7])); const m = means.reduce((a, b) => a + b) / means.length; return Math.sqrt(means.reduce((a, b) => a + (b - m) ** 2, 0) / means.length); };
  assert.ok(r.share < 0.9, `the brightness needs only ${r.share}`); assert.ok(patches(r.ch) < 0.65 * patches(img.ch), `${patches(r.ch)} of ${patches(img.ch)}`);
  const band = ch => average(tint(ch), [534, 40, 546, 440]) - average(tint(ch), [490, 40, 510, 440]); assert.ok(band(r.ch) > 0.9 * band(img.ch), `${band(r.ch)} of ${band(img.ch)}`);
});

// IC 1805 and IC 1396, 2026-12-27: where fewer exposures overlap there is more grain at the same brightness. It counted as structure, stayed, and the colour step made red and blue speckle of it.
test('a region with three times the grain of the rest ends as calm as the rest, and a thread in it stays', () => {
  const part = x => x > 420, clean = (x, y) => { const v = x < 200 ? 0.07 : 0.2 + (Math.abs(x - 540) < 1.5 ? 0.12 : 0); return [1.2 * v, v, 0.9 * v]; }, quiet = picture(clean, 0.004), rough = picture(clean, 0.012, 9), img = { W, H, ch: quiet.ch.map((a, c) => a.map((v, k) => (part(k % W) ? rough.ch[c][k] : v))) }, r = calmNoise(img, { grain: 0.0015 }), L = brightness(r);
  const calm = spread(L, [230, 40, 390, 440]), there = Math.max(spread(L, [460, 40, 520, 440]), spread(L, [560, 40, 620, 440])); assert.ok(there < 1.6 * calm, `${there} beside ${calm}`);
  const height = a => average(a, [539, 40, 542, 440]) - (average(a, [526, 40, 532, 440]) + average(a, [550, 40, 556, 440])) / 2; assert.ok(height(L) > 0.8 * height(brightness(img)), `thread ${height(L)} of ${height(brightness(img))}`);
});

// IC 1805, 2026-12-27: the fine grain went there, but mottling some 10 px wide stayed, and raise_detail took it for structure: its edges looked worse than with the older steps.
test('where fewer exposures overlap the coarse mottling goes too; elsewhere it is left alone, and a broad band keeps its height and its edges', () => {
  const part = x => x > 420, clean = x => 0.14 + (Math.abs(x - 540) < 14 ? 0.05 : 0), grain = (much, seed) => { const rnd = random(seed), white = new Float32Array(W * H).map(() => rnd() + rnd() + rnd() - 1.5), broad = soft(white, W, H, 3), most = spread(broad, [0, 0, W, H]), own = spread(white, [0, 0, W, H]); return white.map((v, k) => much * (v / own + 0.35 * broad[k] / most)); };
  const made = much => { const g = [1, 2, 3].map(i => [grain(0.004, i), grain(much, i + 3)]); return { W, H, ch: g.map(([a, b]) => a.map((v, k) => clean(k % W) + (part(k % W) ? b[k] : v))) }; }, img = made(0.012), r = calmNoise(img, { grain: 0.0015 }), L = brightness(img), M = brightness(r), wide = a => soft(a, W, H, 4);
  const mottle = (a, x0, x1) => spread(wide(a), [x0, 40, x1, 440]); assert.ok(mottle(M, 450, 500) < 0.75 * mottle(L, 450, 500), `mottling ${mottle(M, 450, 500)} of ${mottle(L, 450, 500)}`); assert.ok(mottle(M, 500, 520) < 1.1 * mottle(L, 500, 520), `the band smears: ${mottle(M, 500, 520)} from ${mottle(L, 500, 520)}`); near(mottle(M, 60, 380), mottle(L, 60, 380), 0.35 * mottle(L, 60, 380), 'where all overlap');
  const band = a => average(a, [532, 40, 548, 440]) - (average(a, [505, 40, 515, 440]) + average(a, [565, 40, 575, 440])) / 2; assert.ok(band(M) > 0.9 * band(L), `band ${band(M)} of ${band(L)}`);
});

// M42, 2026-12-27: the fine structure of its core looked like the grain of a region with few exposures and was smoothed. Such regions lie at the edge of the picture, never as an island in it.
test('a finely structured place in the middle of the picture is no region with few exposures', () => {
  const fine = (x, y) => 0.03 * Math.sin(2 * Math.PI * x / 5) * Math.sin(2 * Math.PI * y / 5), inside = (x, y) => x > 380 && x < 530 && y > 160 && y < 310, img = picture((x, y) => { const v = x < 200 ? 0.07 : 0.3 + (inside(x, y) ? fine(x, y) : 0); return [1.1 * v, v, 0.9 * v]; }, 0.004), r = calmNoise(img, { grain: 0.0015 });
  const kept = a => { let s = 0, q = 0; for (let y = 180; y < 290; y++) for (let x = 400; x < 510; x++) { const t = fine(x, y); s += a[y * W + x] * t; q += t * t; } return s / q; }, L = brightness(img), M = brightness(r); assert.ok(kept(M) > 0.85 * kept(L), `${kept(M)} of ${kept(L)}`);
});
