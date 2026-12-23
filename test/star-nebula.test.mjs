// Compact nebulae in the star layer (M33, 2026-12-23: StarXTerminator takes NGC 604 for a star, the star finish then
// shrinks it to a small white blob). Prep puts such objects back into the starless image.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findNebulaeInStars, moveNebulae, restoreNebulaePjsr, restoreNebulaeReport, STAR_NEBULA_DEFAULTS } from '../agents/ops/star-nebula.mjs';

const W = 600, H = 500, NOISE = 5e-5;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** 300 stars on a grid with jitter (30 of them bright), room left free around (300, 250). */
function field({ clip = 1, width = 1.4 } = {}) {
  seed = 7;
  const a = new Float32Array(W * H);
  const star = (x, y, pk, s = width, top = clip) => {
    for (let j = -12; j <= 12; j++) for (let i = -12; i <= 12; i++) {
      const X = Math.round(x) + i, Y = Math.round(y) + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const r2 = (X - x) ** 2 + (Y - y) ** 2;
      a[Y * W + X] = Math.min(top, a[Y * W + X] + pk * (Math.exp(-r2 / (2 * s * s)) + 0.01 * Math.exp(-r2 / 32)));
    }
  };
  let k = 0;
  for (let gy = 0; gy < 17; gy++) for (let gx = 0; gx < 20; gx++) {
    const x = 15 + gx * 30 + rnd() * 6, y = 14 + gy * 29 + rnd() * 6;
    if (Math.hypot(x - 300, y - 250) < 60) continue;
    star(x, y, k++ % 11 === 0 ? 0.5 + 0.4 * rnd() : 0.004 * Math.pow(40, rnd()));
  }
  return { a, star };
}
/** NGC 604 as the star layer has it: a faint wide glow with a few brighter knots, far below the bright stars. */
function nebula(a, cx, cy, scale = 1) {
  const knots = [[0, 0, 0.02], [5, -3, 0.016], [-5, 4, 0.014], [3, 6, 0.01]];
  for (let y = cy - 24; y <= cy + 24; y++) for (let x = cx - 24; x <= cx + 24; x++) {
    let v = 0.006 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * 49));
    for (const [i, j, p] of knots) v += p * Math.exp(-((x - cx - i) ** 2 + (y - cy - j) ** 2) / 4.5);
    a[y * W + x] += v * scale;
  }
}

test('a compact nebula among the stars is found, the stars are left alone', () => {
  const { a, star } = field(); nebula(a, 300, 250); star(328, 262, 0.6);
  const r = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  assert.equal(r.parts.length, 1);
  assert.ok(Math.hypot(r.parts[0].x - 300, r.parts[0].y - 250) < 3, JSON.stringify(r.parts[0]));
  assert.equal(r.weight[250 * W + 300], 1);
  assert.equal(r.weight[262 * W + 328], 0, 'the star beside it stays a star');
  let far = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - 300, y - 250) > 45) far += r.weight[y * W + x];
  assert.equal(far, 0, 'nothing is moved away from the nebula');
});

test('the footprint ends softly', () => {
  const { a } = field(); nebula(a, 300, 250);
  const { weight } = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  let steps = 0; for (let x = 300; x < 345; x++) { const d = weight[250 * W + x] - weight[250 * W + x + 1]; assert.ok(d >= 0 && d <= 0.3, `x=${x} ${d}`); if (d > 0) steps++; }
  assert.ok(steps >= 4);
});

test('stars alone: nothing found', () => {
  const r = findNebulaeInStars(field().a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  assert.equal(r.parts.length, 0); assert.equal(r.weight, null); assert.ok(r.stars > 200);
});

test('stars the camera cut flat, and blends of them, stay stars (Bubble, Horsehead, M31)', () => {
  const { a, star } = field({ clip: 0.1 });
  star(290, 240, 30, 2.5); star(296, 244, 20, 2.2); star(312, 262, 25, 2.5); star(318, 256, 9, 2); star(302, 252, 3, 2);
  assert.equal(findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 0);
});

test('a bright star with a halo and a close pair stay stars', () => {
  const { a, star } = field(); star(285, 250, 0.9, 1.6); star(285, 250, 0.03, 7); star(315, 250, 0.3); star(320, 252, 0.25);
  assert.equal(findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 0);
});

test('a nebula with a real star on it: the nebula goes back, the star stays a star, no hole under it (NGC 592)', () => {
  const { a, star } = field(), only = new Float32Array(W * H); nebula(only, 300, 250); nebula(a, 300, 250); star(307, 254, 0.09);
  const r = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS), at = 254 * W + 307, less = new Float32Array(W * H), before = a[at];
  assert.equal(r.parts.length, 1); assert.deepEqual(r.parts[0].star, [307, 254]);
  moveNebulae(a, less, r.weight);
  assert.ok(a[at] > 0.9 * before, `the star keeps its light: ${a[at]} of ${before}`);
  let worst = 0; for (let y = 244; y <= 264; y++) for (let x = 297; x <= 317; x++) worst = Math.max(worst, less[y * W + x]);
  assert.ok(worst < 1.3 * only.reduce((m, v) => Math.max(m, v)), `nothing star-like in the starless image: ${worst}`);
  assert.ok(less[at] > 0.3 * only[at], `no hole where the star was: ${less[at]} of ${only[at]}`);
  assert.ok(less[250 * W + 295] > 0.9 * only[250 * W + 295], 'the nebula beside the star goes back whole');
});

test('a faint nebula of small knots is one object, not pieces too small to count (IC 133)', () => {
  const { a } = field({ width: 0.8 });   // stars as BXT leaves them
  const knots = [[0, -16, 4], [3, -12, 3], [-2, -9, 5], [2, -5, 4], [-3, -1, 3], [1, 2, 6], [-1, 7, 4], [2, 11, 10], [0, 15, 3]];
  for (let y = 220; y <= 280; y++) for (let x = 280; x <= 320; x++) {
    let v = 3.3e-4 * Math.exp(-((x - 300) ** 2) / 50 - ((y - 250) ** 2) / 500);
    for (const [i, j, p] of knots) v += p * 1e-3 * Math.exp(-((x - 300 - i) ** 2 + (y - 250 - j) ** 2) / 2);
    a[y * W + x] += v;
  }
  const r = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  assert.equal(r.parts.length, 1); assert.ok(r.parts[0].area > 150, `${r.parts[0].area} px`);
  assert.equal(r.parts[0].star, null);
});

test('a row of ordinary stars and a pair with its own glow stay stars (Bubble, Rosette)', () => {
  const { a, star } = field({ width: 0.8 });
  for (const [i, p] of [0.03, 0.022, 0.04, 0.026].entries()) star(278 + 4 * i, 235 + (i % 2) * 2, p);
  star(300, 275, 0.12, 1); star(300, 275, 0.0015, 4); star(306, 278, 0.05);
  assert.equal(findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 0);
});

test('four stars close together stay stars, also when what is left without the brightest is large (Rosette)', () => {
  const { a, star } = field();
  for (const [x, y, p] of [[300, 250, 0.05], [291, 246, 0.0485], [290, 253, 0.048], [283, 260, 0.03]]) star(x, y, p);
  assert.equal(findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 0);
});

test('a small nebula with a soft bright centre: the centre is not taken for a star and cut out (IC 135)', () => {
  const { a } = field({ width: 0.8 });
  for (let y = 235; y <= 265; y++) for (let x = 285; x <= 315; x++) {
    const g = (i, j, s) => Math.exp(-((x - 300 - i) ** 2 + (y - 250 - j) ** 2) / (2 * s * s));
    a[y * W + x] += 4e-3 * g(0, 0, 1.7) + 1.2e-3 * g(1, 5, 1.2) + 1.5e-3 * g(3, 8, 0.9) + 8e-4 * g(-3, -4, 1.5);
  }
  const r = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  assert.equal(r.parts.length, 1); assert.equal(r.parts[0].star, null);
});

test('a small background galaxy, one soft spot without knots, is no star', () => {
  for (const p of [3.6e-3, 3.8e-3, 5e-3]) {   // 3.9, 4.1 and more x a star's light: a brighter one must not drop out
    const { a } = field({ width: 0.8 });
    for (let y = 235; y <= 265; y++) for (let x = 285; x <= 315; x++) a[y * W + x] += p * Math.exp(-((x - 300) ** 2) / 4 - ((y - 250) ** 2) / 16);
    assert.equal(findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 1, `peak ${p}`);
  }
});

test('a chain of stars in a crowded field stays stars; the same chain standing alone does not (North America Nebula)', () => {
  const chain = (a, star) => { for (let k = 0; k < 9; k++) star(286 + 3.2 * k, 246 + 4 * Math.sin(k), 0.012 + 0.002 * (k % 3)); return a; };
  const alone = field({ width: 0.8 }), crowded = field({ width: 0.8 });
  chain(alone.a, alone.star); chain(crowded.a, crowded.star);
  for (let y = 200; y < 300; y += 7) for (let x = 250; x < 352; x += 7) if (Math.hypot(x - 300, y - 248) > 19) crowded.star(x + 2 * rnd(), y + 2 * rnd(), 0.004 + 0.01 * rnd());
  assert.equal(findNebulaeInStars(alone.a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 1);
  assert.equal(findNebulaeInStars(crowded.a, W, H, NOISE, STAR_NEBULA_DEFAULTS).parts.length, 0);
});

test('nothing is taken from around a burnt-out core (M42: the stars at the Trapezium)', () => {
  const { a } = field(); nebula(a, 300, 250);
  assert.equal(findNebulaeInStars(a, W, H, NOISE, { ...STAR_NEBULA_DEFAULTS, exclude: [[250, 200, 350, 300]] }).parts.length, 0);
  assert.equal(findNebulaeInStars(a, W, H, NOISE, { ...STAR_NEBULA_DEFAULTS, exclude: [[0, 0, 200, 200]] }).parts.length, 1);
});

test('too few stars to compare with: nothing is done', () => {
  const a = new Float32Array(W * H); nebula(a, 300, 250);
  const r = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  assert.equal(r.parts.length, 0); assert.match(r.reason, /few stars/);
});

test('moving keeps the sum of both layers and never goes below zero', () => {
  const { a } = field(); nebula(a, 300, 250);
  const less = new Float32Array(W * H).fill(0.01), sum = a.map((v, i) => v + less[i]), before = a.slice();
  const { weight } = findNebulaeInStars(a, W, H, NOISE, STAR_NEBULA_DEFAULTS);
  moveNebulae(a, less, weight);
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] + less[i] - sum[i]) > 1e-7 || a[i] < 0) assert.fail(`pixel ${i}`);
    if (!weight[i] && (a[i] !== before[i] || less[i] !== Math.fround(0.01))) assert.fail(`changed outside: ${i}`);
  }
  assert.ok(a[250 * W + 300] < 1e-6 && less[250 * W + 300] > 0.03);
});

test('the PixInsight script holds the same functions, is valid and names both views', () => {
  const s = restoreNebulaePjsr('M33', 'M33_stars');
  assert.doesNotThrow(() => new Function(s));
  assert.ok(!/\bexport\b/.test(s));
  for (const p of ['function findNebulaeInStars', 'function moveNebulae', "'M33'", "'M33_stars'"]) assert.ok(s.includes(p), p);
  assert.ok(restoreNebulaePjsr('A', 'B', { maxPeak: 0.17 }).includes('0.17'));
});

test('report line', () => {
  assert.match(restoreNebulaeReport('M33', { applied: true, parts: [{ x: 964, y: 1727, area: 642, peak: 0.033 }], moved: 2 }), /M33: 1 .*964, 1727/);
  assert.match(restoreNebulaeReport('M33', { applied: false, parts: [] }), /none/);
});

test('prep does it right after the star removal on RGB, L and linear Ha, with an off switch', () => {
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');
  const at = (s, from = 0) => { const i = src.indexOf(s, from); assert.ok(i >= 0, s); return i; };
  assert.ok(at('restoreNebulae(targetName, starView.id)') < at('fillBrightStarResiduals(ctx, targetName'), 'before the bright-star fill');
  assert.ok(at("restoreNebulae('FILTER_L', lStars.id)") < at('Seti stretch L'));
  assert.ok(at("restoreNebulae('FILTER_Ha', haStars.id)") > at('SXT on Ha (linear)'));
  assert.match(src, /starNebulae === false\) return/);
  assert.ok(STAR_NEBULA_DEFAULTS.maxPeak > 0.18 && STAR_NEBULA_DEFAULTS.maxPeak < 0.24, 'between the true finds (0.18 and less) and the false ones (0.24 and more)');
  assert.match(src, /restoreNebulaeFromStars\(ctx, viewId, starsId, \{ exclude: coreBox, /, 'the box around a burnt-out core is handed over');
});
