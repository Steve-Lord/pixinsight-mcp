import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lanczosWarp, affineLK, shiftField, limbSharpness, centreOnDisc, cropOnDisc, listInputs, luckyOpenCode, luckyFinishCode,
  cfaPhase, cfaInterpolate, cropCfaOnDisc, bayerDrizzle, rawLinkName, colourAffines, colourOffsets, reusableCrop, drizzleScales,
  colourGains, lumDrizzle, lumCombine } from '../agents/ops/moon-lucky.mjs';
import * as ML from '../agents/ops/moon-lucky.mjs';
import { readXisf, writeXisf } from '../agents/ops/mosaic.mjs';

const parses = code => { new vm.Script(code); return true; };

// erfc via Abramowitz-Stegun 7.1.26 (|error| < 1.5e-7): a Gaussian-blurred step edge is 0.5 * erfc(d / (sigma * sqrt 2)).
function erfc(z) { const s = z < 0 ? -1 : 1, x = Math.abs(z), t = 1 / (1 + 0.3275911 * x);
  const e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return 1 - s * e; }

// Image from an analytic function, sampled at pixel centres; 3 identical planes.
function render(n, f) { const P = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) P[y * n + x] = f(x, y); return P; }
const rgb = P => [P, P.slice(), P.slice()];
// Textured disc with a sharp-ish limb: enough detail for Lucas-Kanade at every scale the code uses.
const tex = (x, y) => 0.5 + 0.08 * Math.sin(0.31 * x + 0.17 * y) + 0.07 * Math.sin(-0.23 * x + 0.41 * y) + 0.06 * Math.cos(0.53 * x - 0.29 * y) + 0.05 * Math.sin(0.11 * x + 0.07 * y);
const disc = (cx, cy, R, s) => (x, y) => 0.5 * erfc((Math.hypot(x - cx, y - cy) - R) / (s * Math.SQRT2));
const moon = (n, R) => { const d = disc(n / 2, n / 2, R, 1); return (x, y) => 0.002 + d(x, y) * tex(x, y); };

test('lanczosWarp: integer shifts copy pixels exactly (output(x,y) = source(x+p0, y+p1))', () => {
  const n = 64, src = render(n, (x, y) => (x * 7 + y * 13) % 17 / 17);
  const [o] = lanczosWarp(rgb(src), n, [3, -2, 0, 0, 0, 0], null);
  assert.equal(o[30 * n + 20], src[28 * n + 23]);
  assert.equal(o[10 * n + 40], src[8 * n + 43]);
});

// Half-pixel offsets: the normalised Lanczos-3 weights are symmetric there (zero first moment), so a smooth
// image is reproduced to ~1e-7. At a quarter pixel the kernel itself is biased by -0.020 px, which is not tested.
test('lanczosWarp: half-pixel shift of a smooth image matches the function at the shifted point', () => {
  const n = 96, f = (x, y) => 0.5 + 0.3 * Math.sin(0.05 * x) * Math.cos(0.04 * y);
  const [o] = lanczosWarp(rgb(render(n, f)), n, [0.5, -0.5, 0, 0, 0, 0], null);
  for (const [x, y] of [[40, 40], [20, 60], [70, 30]]) assert.ok(Math.abs(o[y * n + x] - f(x + 0.5, y - 0.5)) < 1e-5, `at ${x},${y}`);
});

test('lanczosWarp: a constant shift field moves the image like the same translation', () => {
  const n = 128, f = (x, y) => 0.5 + 0.3 * Math.sin(0.05 * x) * Math.cos(0.04 * y);
  const T = 32, ST = 16, gxN = Math.floor((n - T) / ST) + 1, field = { T, ST, gxN, FX: new Array(gxN * gxN).fill(2), FY: new Array(gxN * gxN).fill(-1) };
  const [o] = lanczosWarp(rgb(render(n, f)), n, [0, 0, 0, 0, 0, 0], field);
  for (const [x, y] of [[50, 50], [80, 40]]) assert.ok(Math.abs(o[y * n + x] - f(x + 2, y - 1)) < 2e-4, `at ${x},${y}`);
});

test('lanczosWarp: the field is applied before the affine (output(x) = source(S(x + u)))', () => {
  const n = 128, c = n / 2, f = (x, y) => 0.5 + 0.2 * Math.sin(0.15 * x) + 0.2 * Math.sin(0.15 * y);
  const T = 32, ST = 16, gxN = Math.floor((n - T) / ST) + 1, field = { T, ST, gxN, FX: new Array(gxN * gxN).fill(6), FY: new Array(gxN * gxN).fill(0) };
  const p = [0.5, -0.5, 0, -0.1, 0.1, 0];   // S(x + u) and S(x) + u differ by 0.6 px in y
  const [o] = lanczosWarp(rgb(render(n, f)), n, p, field);
  for (const [x, y] of [[60, 60], [50, 70]]) {
    const x1 = x + 6, sx = x1 + p[0] + p[3] * (y - c), sy = y + p[1] + p[4] * (x1 - c);
    assert.ok(Math.abs(o[y * n + x] - f(sx, sy)) < 3e-3, `at ${x},${y}: got ${o[y * n + x]}, want ${f(sx, sy)}`);
  }
});

test('affineLK: recovers a translation plus rotation between two frames of a textured disc', () => {
  const n = 256, c = n / 2, f = moon(n, 100), t = [1.3, -0.7], th = 0.15 * Math.PI / 180, co = Math.cos(th), si = Math.sin(th);
  // frame g(u) = f(A^-1 u) with A(x) = c + R(th)(x - c) + t, so the warp that maps g onto f samples g at A(x)
  const g = (u, v) => { const X = u - c - t[0], Y = v - c - t[1]; return f(c + co * X + si * Y, c - si * X + co * Y); };
  const { p } = affineLK(render(n, f), render(n, g), n);
  for (const [x, y] of [[40, 40], [216, 40], [40, 216], [216, 216]]) {
    const ax = c + co * (x - c) - si * (y - c) + t[0], ay = c + si * (x - c) + co * (y - c) + t[1];
    const sx = x + p[0] + p[2] * (x - c) + p[3] * (y - c), sy = y + p[1] + p[4] * (x - c) + p[5] * (y - c);
    assert.ok(Math.hypot(sx - ax, sy - ay) < 0.05, `corner ${x},${y}: off by ${Math.hypot(sx - ax, sy - ay).toFixed(3)} px`);
  }
});

// The field is smoothed with sigma = one tile step on purpose (seeing distortion is smooth; single tiles are noisy),
// so it follows distortions whose period is many steps: here 25 and 22 steps.
test('shiftField: measures a smooth sub-pixel distortion tile by tile', () => {
  const n = 256, f = moon(n, 110), d = (x, y) => [0.6 * Math.sin(2 * Math.PI * x / 400), 0.5 * Math.cos(2 * Math.PI * y / 360)];
  const g = (u, v) => { const [a, b] = d(u, v); return f(u - a, v - b); };
  const F = shiftField(render(n, f), render(n, g), n, { tile: 32, step: 16 });
  let err = 0, sig = 0, m = 0;
  for (let ty = 0; ty < F.gxN; ty++) for (let tx = 0; tx < F.gxN; tx++) {
    const k = ty * F.gxN + tx; if (!F.valid[k]) continue;
    const [a, b] = d(tx * F.ST + F.T / 2, ty * F.ST + F.T / 2);
    err += (F.FX[k] - a) ** 2 + (F.FY[k] - b) ** 2; sig += a * a + b * b; m++;
  }
  assert.ok(m > 40, `only ${m} tiles measured`);
  assert.ok(Math.sqrt(sig / m) > 0.3, 'the distortion must be large enough to matter');
  assert.ok(Math.sqrt(err / m) < 0.06, `field error ${Math.sqrt(err / m).toFixed(3)} px rms`);
});

test('limbSharpness: edge width tracks the blur and the circle is found', () => {
  const n = 400;
  const a = limbSharpness(render(n, disc(200, 210, 150, 1)), n, n), b = limbSharpness(render(n, disc(200, 210, 150, 2)), n, n);
  assert.ok(a.fwhm > 2.3 && a.fwhm < 2.7, `sigma 1 -> FWHM ${a.fwhm}`);   // 2.355 sigma, plus the ray sampling
  assert.ok(b.fwhm > 4.6 && b.fwhm < 5.0, `sigma 2 -> FWHM ${b.fwhm}`);
  assert.ok(Math.hypot(a.circle[0] - 200, a.circle[1] - 210) < 0.3 && Math.abs(a.circle[2] - 150) < 0.3, `circle ${a.circle}`);
});

test('limbSharpness: on a gibbous phase it fits the lit limb, wherever it is, and ignores the terminator', () => {
  const n = 400, cx = 200, cy = 200, R = 150;
  // lit where x' > -0.5 sqrt(R^2 - y'^2) along the sun direction; the terminator is a soft 8 px ramp
  const gib = ang => { const ca = Math.cos(ang), sa = Math.sin(ang), d = disc(cx, cy, R, 1.5);
    return (x, y) => { const X = (x - cx) * ca + (y - cy) * sa, Y = -(x - cx) * sa + (y - cy) * ca, tx = -0.5 * Math.sqrt(Math.max(0, R * R - Y * Y));
      return 0.002 + d(x, y) * 0.5 * erfc(-(X - tx) / (8 * Math.SQRT2)); }; };
  for (const ang of [0, 2.4]) {
    const r = limbSharpness(render(n, gib(ang)), n, n);
    assert.ok(Math.abs(r.circle[2] - R) < 0.5 && Math.hypot(r.circle[0] - cx, r.circle[1] - cy) < 0.5, `sun at ${ang} rad: circle ${r.circle}`);
    assert.ok(r.fwhm > 3.4 && r.fwhm < 3.9, `sun at ${ang} rad: FWHM ${r.fwhm}`);   // 2.355 * 1.5 = 3.53
  }
});

// A gibbous disc (sun at 0.4 rad, 8 px terminator ramp) whose limb has `bumps` mountains 3 px high and 0.6 deg wide,
// spread evenly round the disc, plus 2 % seeded noise; sampled from a slightly larger field so it can be shifted.
function bumpyGibbous(n, R, bumps) {
  const cx = n / 2, cy = n / 2 + 7, ca = Math.cos(0.4), sa = Math.sin(0.4), at = Array.from({ length: bumps }, (_, k) => 2 * Math.PI * (k + 0.37) / bumps);
  const rTh = th => R + 3 * at.reduce((s, b) => { let d = Math.abs(th - b) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; return s + Math.exp(-((d * 180 / Math.PI) ** 2) / 0.72); }, 0);
  const f = (x, y) => { const th = Math.atan2(y - cy, x - cx), sg = 1.5 + 0.7 * Math.sin(3 * th), d = 0.5 * erfc((Math.hypot(x - cx, y - cy) - rTh(th)) / (sg * Math.SQRT2));
    const X = (x - cx) * ca + (y - cy) * sa, Y = -(x - cx) * sa + (y - cy) * ca, tx = -0.5 * Math.sqrt(Math.max(0, R * R - Y * Y));
    return 0.002 + d * 0.5 * erfc(-(X - tx) / (8 * Math.SQRT2)); };
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, gauss = () => { let s = 0; for (let i = 0; i < 12; i++) s += rnd(); return s - 6; };
  const m = n + 8, B = new Float32Array(m * m); for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) B[y * m + x] = f(x - 4, y - 4) * (1 + 0.02 * gauss());
  return (dx = 0, dy = 0) => { const P = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) P[y * n + x] = B[(y + 4 - dy) * m + x + 4 - dx]; return P; };
}

// Limb mountains are outliers to the circle. A ray was used only when every 1 deg bin within +-3 deg held a circle
// point, so each mountain also threw away ~7 deg of good limb round it (real 2x stack: 194-248 rays, depending on
// a 1 px shift). The usable limb is the arcs of circle points, joined across gaps under 3 deg.
test('limbSharpness: a mountain on the limb drops only its own rays, not the limb round it', () => {
  const n = 600, plain = limbSharpness(bumpyGibbous(n, 250, 0)(), n, n), bumpy = limbSharpness(bumpyGibbous(n, 250, 12)(), n, n);
  assert.ok(bumpy.rays >= 0.9 * plain.rays, `12 mountains: ${bumpy.rays} rays vs ${plain.rays} on the plain limb`);
  assert.ok(Math.abs(bumpy.fwhm - plain.fwhm) < 0.1, `FWHM ${bumpy.fwhm} vs ${plain.fwhm}`);
});

test('limbSharpness: a 1 px shift of the same image moves the FWHM by under 0.02 px', () => {
  const n = 600, img = bumpyGibbous(n, 250, 12), f = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, -1], [2, -1]].map(([dx, dy]) => limbSharpness(img(dx, dy), n, n).fwhm);
  assert.ok(Math.max(...f) - Math.min(...f) < 0.02, `FWHM over shifts ${f.map(v => v.toFixed(3)).join(' ')}`);
});

// On a 2x grid the edge points scatter twice as far and the profile windows hold half as much limb: with noise the
// native-pixel tolerances drop most rays (56 of ~500 here). scale stretches every window and tolerance.
test('limbSharpness: on a 2x grid, { scale: 2 } keeps the rays and returns the FWHM in grid px', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const gauss = () => { let s = 0; for (let i = 0; i < 12; i++) s += rnd(); return s - 6; };
  const n = 800, d = disc(400, 420, 300, 6), P = render(n, (x, y) => 0.002 + d(x, y) * (1 + 0.02 * gauss()));
  const r = limbSharpness(P, n, n, { scale: 2 });
  assert.ok(r.rays > 300, `only ${r.rays} rays`);
  assert.ok(r.fwhm > 13.4 && r.fwhm < 14.6, `FWHM ${r.fwhm} grid px (2.355 * 6 = 14.1)`);
});

// A sparse drizzle pixel holds ONE sample taken somewhere within the drop around it; a dense one averages many. Same
// expected image, so the same limb width: aligning each ray on its own noisy crossing read the sparse disc as 2x sharper.
test('limbSharpness: a sparsely sampled disc reads as wide as a densely sampled one', () => {
  const n = 320, R = 120, J = 1, f = (x, y) => 0.002 + 0.5 * erfc((Math.hypot(x - n / 2, y - n / 2) - R) / (1.5 * Math.SQRT2)) * (0.5 + 0.05 * Math.sin(0.31 * x + 0.17 * y));
  let seed = 99; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sparse = render(n, (x, y) => f(x + J * (2 * rnd() - 1), y + J * (2 * rnd() - 1)));
  const dense = render(n, (x, y) => { let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += f(x + J * ((i + 0.5) / 2 - 1), y + J * ((j + 0.5) / 2 - 1)); return s / 16; });
  const a = limbSharpness(sparse, n, n).fwhm, b = limbSharpness(dense, n, n).fwhm;
  assert.ok(a / b > 0.9 && a / b < 1.1, `sparse ${a.toFixed(2)} vs dense ${b.toFixed(2)}`);
});

test('cfaPhase: maps each 2 x 2 Bayer pattern to R=0 G=1 B=2 and refuses anything else', () => {
  const at = pat => { const f = cfaPhase(pat); return [f(0, 0), f(1, 0), f(0, 1), f(1, 1), f(2, 2), f(3, 3)]; };
  assert.deepEqual(at('RGGB'), [0, 1, 1, 2, 0, 2]);
  assert.deepEqual(at('BGGR'), [2, 1, 1, 0, 2, 0]);
  assert.deepEqual(at('GRBG'), [1, 0, 2, 1, 1, 1]);
  assert.deepEqual(at('GBRG'), [1, 2, 0, 1, 1, 1]);
  assert.throws(() => cfaPhase('XTRANS'), /Bayer/);
  assert.throws(() => cfaPhase('RGBG'), /Bayer/);
});

test('cfaInterpolate: keeps a colour at its own sites and is exact for a linear ramp elsewhere', () => {
  const n = 16, ramp = (x, y) => 0.1 + 0.01 * x + 0.02 * y, C = render(n, ramp), ph = cfaPhase('RGGB');
  for (const ch of [0, 1, 2]) {
    const I = cfaInterpolate(C, n, 'RGGB', ch);
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) assert.ok(Math.abs(I[y * n + x] - ramp(x, y)) < 1e-6, `ch ${ch} at ${x},${y}`);
    assert.equal(I[2 * n + 2], ph(2, 2) === ch ? C[2 * n + 2] : I[2 * n + 2]);
  }
  C[5 * n + 6] = NaN;   // a G site off the frame: its neighbours ignore it
  const G = cfaInterpolate(C, n, 'RGGB', 1);
  assert.ok(Math.abs(G[5 * n + 5] - ramp(5, 5)) < 0.02 && G[5 * n + 5] === G[5 * n + 5], 'a missing neighbour is skipped, not spread');
});

test('cropCfaOnDisc: even origin keeps the pattern, each colour loses its own sky, off-frame pixels are NaN', () => {
  const W = 600, H = 500, n = 256, sky = [0.010, 0.020, 0.015], d = disc(301, 250, 60, 1), ph = cfaPhase('RGGB');
  const X = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) X[y * W + x] = sky[ph(x, y)] + 0.3 * d(x, y);
  const r = cropCfaOnDisc(X, W, H, n, 'RGGB');
  assert.equal(r.origin[0] % 2, 0); assert.equal(r.origin[1] % 2, 0);
  assert.ok(Math.abs(r.origin[0] + n / 2 - 301) <= 2 && Math.abs(r.origin[1] + n / 2 - 250) <= 2, `origin ${r.origin}`);
  assert.deepEqual(r.sky.map(v => +v.toFixed(4)), sky);
  for (const [x, y] of [[3, 3], [4, 3], [3, 4], [4, 4]]) assert.ok(Math.abs(r.C[y * n + x]) < 1e-6, `sky at ${x},${y} -> ${r.C[y * n + x]}`);
  assert.ok(Math.abs(r.C[100 * n + 100] - (X[(r.origin[1] + 100) * W + r.origin[0] + 100] - sky[ph(100, 100)])) < 1e-6, 'crop pixel = frame pixel - its colour sky');
  const edge = cropCfaOnDisc(X, W, H, 512, 'RGGB');   // 512 > H: rows off the frame
  assert.equal(edge.edge, true);
  assert.ok(Number.isNaN(edge.C[0]) || Number.isNaN(edge.C[511 * 512]), 'pixels off the frame are NaN');
  assert.throws(() => cropCfaOnDisc(X, W, H, 255, 'RGGB'), /size/);
});

test('bayerDrizzle: identity at scale 1 and pixfrac 1 puts every raw pixel back in its own colour plane', () => {
  const n = 64, C = render(n, (x, y) => ((x * 7 + y * 13) % 17) / 17), ph = cfaPhase('RGGB');
  const r = bayerDrizzle([{ C, p: [0, 0, 0, 0, 0, 0], field: null }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB' });
  assert.equal(r.N, n);
  for (const [x, y] of [[10, 10], [11, 10], [10, 11], [11, 11], [30, 41]]) assert.ok(Math.abs(r.planes[ph(x, y)][y * n + x] - C[y * n + x]) < 1e-6, `at ${x},${y}`);
  assert.ok(r.planes.every(P => P.every(v => v === v)), 'empty pixels are filled');
  assert.ok(r.empty[0] > 0.7 && r.empty[1] > 0.45 && r.empty[1] < 0.55, `empty fractions ${r.empty}`);
});

test('bayerDrizzle: follows the lanczosWarp convention for the affine and the field', () => {
  const n = 64, C = render(n, (x, y) => ((x * 7 + y * 13) % 17) / 17), ph = cfaPhase('RGGB'), T = 32, ST = 16, gxN = Math.floor((n - T) / ST) + 1;
  // output(x) = source(x + 3, y - 2): the source pixel (X, Y) lands on output (X - 3, Y + 2)
  const a = bayerDrizzle([{ C, p: [3, -2, 0, 0, 0, 0], field: null }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB' });
  for (const [X, Y] of [[20, 20], [21, 20], [21, 21]]) assert.ok(Math.abs(a.planes[ph(X, Y)][(Y + 2) * n + X - 3] - C[Y * n + X]) < 1e-6, `affine, source ${X},${Y}`);
  const field = { T, ST, gxN, FX: new Array(gxN * gxN).fill(2), FY: new Array(gxN * gxN).fill(1) };
  const b = bayerDrizzle([{ C, p: [0, 0, 0, 0, 0, 0], field }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB' });
  for (const [X, Y] of [[30, 30], [31, 30]]) assert.ok(Math.abs(b.planes[ph(X, Y)][(Y - 1) * n + X - 2] - C[Y * n + X]) < 1e-6, `field, source ${X},${Y}`);
});

test('bayerDrizzle: a frame\'s colour affine moves only that colour\'s pixels, before the registration', () => {
  const n = 64, C = render(n, (x, y) => ((x * 7 + y * 13) % 17) / 17), ph = cfaPhase('RGGB');
  // R seen at x + (2, -1) relative to G: the R pixel (X, Y) belongs at (X - 2, Y + 1), then the affine moves it by (-3, +2)
  const r = bayerDrizzle([{ C, p: [3, -2, 0, 0, 0, 0], field: null, colour: [[2, -1, 0, 0, 0, 0], null, null] }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB' });
  for (const [X, Y] of [[20, 20], [30, 40]]) { assert.equal(ph(X, Y), 0);
    assert.ok(Math.abs(r.planes[0][(Y + 1 + 2) * n + X - 2 - 3] - C[Y * n + X]) < 1e-6, `R source ${X},${Y}`); }
  for (const [X, Y] of [[21, 20], [21, 21]]) assert.ok(Math.abs(r.planes[ph(X, Y)][(Y + 2) * n + X - 3] - C[Y * n + X]) < 1e-6, `G/B source ${X},${Y} unmoved`);
});

// Lateral chromatic aberration: each colour is the same scene slightly shifted and scaled. A plane that sees
// f(x - d) aligns with p = +d; one magnified by (1 + k) about the crop centre with p = [0, 0, k, 0, 0, k].
test('colourAffines: measures R and B against G on a CFA mosaic, whatever their brightness', () => {
  const n = 256, c = n / 2, f = moon(n, 100), ph = cfaPhase('RGGB'), d = [0.8, -0.4], k = 2e-3;
  const plane = [(x, y) => 0.5 * f(x - d[0], y - d[1]), f, (x, y) => 0.7 * f(c + (x - c) / (1 + k), c + (y - c) / (1 + k))];
  const C = render(n, (x, y) => plane[ph(x, y)](x, y));
  const a = colourAffines(C, n, 'RGGB');
  assert.equal(a[1], null);
  assert.ok(Math.abs(a[0][0] - d[0]) < 0.05 && Math.abs(a[0][1] - d[1]) < 0.05, `R shift ${a[0].slice(0, 2)}`);
  assert.ok([2, 3, 4, 5].every(i => Math.abs(a[0][i]) < 3e-4), `R linear terms ${a[0].slice(2)}`);
  assert.ok(Math.abs(a[2][2] - k) < 3e-4 && Math.abs(a[2][5] - k) < 3e-4, `B scale ${a[2][2]} ${a[2][5]}`);
  assert.ok(Math.abs(a[2][0]) < 0.05 && Math.abs(a[2][1]) < 0.05, `B shift ${a[2].slice(0, 2)}`);
});

test('colourOffsets: R and B of an RGB image measured against its G, each at its own brightness', () => {
  const n = 256, f = moon(n, 100);
  const r = colourOffsets([render(n, (x, y) => 0.4 * f(x + 0.6, y)), render(n, f), render(n, (x, y) => 1.3 * f(x, y - 0.3))], n);
  assert.equal(r[1], null);
  assert.ok(Math.abs(r[0].p[0] + 0.6) < 0.05 && Math.abs(r[0].p[1]) < 0.05, `R ${r[0].p.slice(0, 2)}`);
  assert.ok(Math.abs(r[2].p[0]) < 0.05 && Math.abs(r[2].p[1] - 0.3) < 0.05, `B ${r[2].p.slice(0, 2)}`);
  assert.ok(r[0].corrAffine > 0.99, `corr ${r[0].corrAffine}`);
});

test('colourAffines: a colour far off its green (not lens colour error) is left alone (null)', () => {
  const n = 256, f = moon(n, 100), ph = cfaPhase('RGGB');
  const plane = [(x, y) => f(x - 9, y + 7), f, f];
  const a = colourAffines(render(n, (x, y) => plane[ph(x, y)](x, y)), n, 'RGGB');
  assert.equal(a[0], null);
  assert.ok(a[2] && Math.hypot(a[2][0], a[2][1]) < 0.05, 'B (aligned) is still measured');
});

// A frame that sees f(x + d) aligns with p = -d (output(x) = frame(x + p) = f(x)). Offsets every 0.5 px over two
// pixels put R and B samples (every 2nd pixel) at every half pixel too, so the 2x grid is covered symmetrically.
test('bayerDrizzle: half-pixel dithered frames rebuild a smooth image on a 2x grid', () => {
  const n = 96, f = (x, y) => 0.4 + 0.2 * Math.sin(0.09 * x) * Math.cos(0.07 * y) + 0.1 * (x + y) / n, offs = [0, 0.5, 1, 1.5];
  const frames = offs.flatMap(dx => offs.map(dy => ({ C: render(n, (x, y) => f(x + dx, y + dy)), p: [-dx, -dy, 0, 0, 0, 0], field: null })));
  const r = bayerDrizzle(frames, n, { scale: 2, pixfrac: 0.6, pattern: 'RGGB' });
  assert.equal(r.N, 2 * n);
  for (const ch of [0, 1, 2]) for (const [X, Y] of [[60, 60], [101, 80], [130, 140]]) {
    const v = r.planes[ch][Y * r.N + X], want = f((X + 0.5) / 2 - 0.5, (Y + 0.5) / 2 - 0.5);
    assert.ok(Math.abs(v - want) < 2e-3, `ch ${ch} at ${X},${Y}: ${v} vs ${want}`);
  }
  assert.throws(() => bayerDrizzle(frames, n, { scale: 2, pixfrac: 0, pattern: 'RGGB' }), /pixfrac/);
});

// Luminance drizzle: the moon is nearly grey, so once R and B are scaled to G's level every raw pixel is a
// brightness sample. A CFA of a grey scene seen through colour responses kR, 1, kB has gains 1/kR, 1, 1/kB.
test('colourGains: scales R and B to G on the disc, whatever the sky does', () => {
  const n = 256, f = moon(n, 100), ph = cfaPhase('RGGB'), k = [0.5, 1, 0.7];
  const g = colourGains(render(n, (x, y) => k[ph(x, y)] * f(x, y)), n, 'RGGB');
  assert.equal(g[1], 1);
  assert.ok(Math.abs(g[0] - 2) < 0.01 && Math.abs(g[2] - 1 / 0.7) < 0.01, `gains ${g}`);
});

test('lumDrizzle: identity at scale 1 puts every gained raw pixel into one plane ("all"), or only the G sites ("green")', () => {
  const n = 64, C = render(n, (x, y) => ((x * 7 + y * 13) % 17) / 17 + 0.1), ph = cfaPhase('RGGB'), gains = [2, 1, 1.5];
  const a = lumDrizzle([{ C, p: [0, 0, 0, 0, 0, 0], field: null, gains }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB', use: 'all' });
  assert.equal(a.N, n); assert.equal(a.empty, 0);
  for (const [x, y] of [[10, 10], [11, 10], [10, 11], [11, 11], [30, 41]]) assert.ok(Math.abs(a.plane[y * n + x] - gains[ph(x, y)] * C[y * n + x]) < 1e-6, `all at ${x},${y}`);
  const g = lumDrizzle([{ C, p: [0, 0, 0, 0, 0, 0], field: null, gains }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB', use: 'green' });
  assert.ok(g.empty > 0.45 && g.empty < 0.55, `green empty ${g.empty}`);
  for (const [x, y] of [[11, 10], [10, 11]]) assert.ok(Math.abs(g.plane[y * n + x] - C[y * n + x]) < 1e-6, `green at ${x},${y}`);
  assert.ok(g.plane.every(v => v === v), 'empty pixels are filled');
  assert.throws(() => lumDrizzle([{ C, p: [0, 0, 0, 0, 0, 0], field: null }], n, { use: 'blue' }), /use/);
});

test('lumDrizzle: a colour pixel follows its colour affine, then the registration, like bayerDrizzle', () => {
  // one plane: isolated source pixels (the rest NaN, i.e. skipped), so no two land on the same output pixel
  const n = 64, ph = cfaPhase('RGGB'), src = [[20, 20], [21, 20], [21, 21], [30, 40]], C = new Float32Array(n * n).fill(NaN);
  src.forEach(([X, Y], k) => { C[Y * n + X] = 0.1 * (k + 1); });
  const L = lumDrizzle([{ C, p: [3, -2, 0, 0, 0, 0], field: null, colour: [[2, -1, 0, 0, 0, 0], null, null] }], n, { scale: 1, pixfrac: 1, pattern: 'RGGB', use: 'all' });
  for (const [X, Y] of src) { const red = ph(X, Y) === 0, i = (Y + (red ? 3 : 2)) * n + X - (red ? 5 : 3);
    assert.ok(Math.abs(L.plane[i] - C[Y * n + X]) < 1e-6, `source ${X},${Y}: ${L.plane[i]}`); }
});

test('lumDrizzle: dithered frames of a grey scene rebuild it on a 2x grid, with fewer empty pixels than G alone', () => {
  const n = 96, f = (x, y) => 0.4 + 0.2 * Math.sin(0.09 * x) * Math.cos(0.07 * y) + 0.1 * (x + y) / n, k = [0.5, 1, 0.7], ph = cfaPhase('RGGB');
  const frames = [[0, 0], [0.5, 0.5]].map(([dx, dy]) => ({ C: render(n, (x, y) => k[ph(x, y)] * f(x + dx, y + dy)), p: [-dx, -dy, 0, 0, 0, 0], field: null, gains: [2, 1, 1 / 0.7] }));
  const L = lumDrizzle(frames, n, { scale: 2, pixfrac: 0.6, pattern: 'RGGB', use: 'all' }), B = bayerDrizzle(frames, n, { scale: 2, pixfrac: 0.6, pattern: 'RGGB' });
  assert.ok(L.empty < B.empty[1] / 2, `empty L ${L.empty} vs G ${B.empty[1]}`);
  for (const [X, Y] of [[60, 60], [101, 80], [130, 140]]) { const v = L.plane[Y * L.N + X], want = f((X + 0.5) / 2 - 0.5, (Y + 0.5) / 2 - 0.5);
    assert.ok(Math.abs(v - want) < 0.01, `at ${X},${Y}: ${v} vs ${want}`); }
});

test('lumCombine: keeps the colour stack\'s colour and takes its detail from the luminance', () => {
  const N = 128, base = (x, y) => 0.3 + 0.2 * Math.sin(0.05 * x) * Math.cos(0.04 * y), det = (x, y) => 1 + 0.2 * ((x + y) % 2 ? 1 : -1);
  const col = [0.6, 1, 0.8], gains = [2, 1, 1.5];   // raw R = 0.6 base / 2 etc.: gained, every colour is col x base
  const planes = [0, 1, 2].map(c => render(N, (x, y) => col[c] * base(x, y) / gains[c]));
  const Y = (col[0] + 2 * col[1] + col[2]) / 4, L = render(N, (x, y) => Y * base(x, y) * det(x, y));
  const out = lumCombine(planes, L, N, { gains, use: 'all' });
  for (const [x, y] of [[40, 40], [41, 40], [70, 90]]) for (const c of [0, 1, 2]) {
    const want = col[c] * base(x, y) * det(x, y) / gains[c], v = out[c][y * N + x];
    assert.ok(Math.abs(v - want) / want < 0.02, `ch ${c} at ${x},${y}: ${v} vs ${want}`); }
  const g = lumCombine(planes, render(N, (x, y) => col[1] * base(x, y) * det(x, y)), N, { gains, use: 'green' });
  assert.ok(Math.abs(g[1][40 * N + 41] - col[1] * base(41, 40) * det(41, 40)) < 0.01, 'green: G is the luminance');
});

test('rawLinkName: extensions PixInsight does not read get a twin it does, others are left alone', () => {
  assert.equal(rawLinkName('/v/_C200562.ORI', 3), 'raw_003.ORF');
  assert.equal(rawLinkName('/v/_C200562.ori', 12), 'raw_012.ORF');
  assert.equal(rawLinkName('/v/IMG_1.CR2', 1), null);
});

test('centreOnDisc: moves the lit disc to the centre and fills the new border with each channel sky', () => {
  const n = 256, sky = [0.01, 0.02, 0.03], d = disc(80, 100, 50, 1);
  const P = [0, 1, 2].map(c => render(n, (x, y) => sky[c] + 0.4 * d(x, y)));
  const r = centreOnDisc(P, n);
  assert.equal(r.dx, 48); assert.equal(r.dy, 28);
  assert.deepEqual([0, 1, 2].map(c => +r.planes[c][5 * n + 5].toFixed(4)), sky);   // a pixel from outside the old frame
  assert.ok(Math.abs(r.planes[0][128 * n + 128] - (0.01 + 0.4)) < 1e-3, 'the disc centre lands on the image centre');
});

test('cropOnDisc: square crop centred on the disc, sky-median padding past the frame edge, clipped pixels counted', () => {
  const W = 500, H = 400, n = 256, sky = [0.01, 0.02, 0.03], d = disc(60, 200, 40, 1);
  const planes = [0, 1, 2].map(c => { const X = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) X[y * W + x] = sky[c] + 0.4 * d(x, y) * tex(x, y); return X; });
  for (let y = 198; y < 202; y++) for (let x = 58; x < 62; x++) planes[0][y * W + x] = 0.9;   // a 4 x 4 saturated patch in R
  const r = cropOnDisc(planes, W, H, n);
  assert.ok(Math.hypot(r.centroid[0] - 60, r.centroid[1] - 200) < 0.5, `centroid ${r.centroid}`);
  assert.equal(r.edge, true);
  assert.deepEqual([0, 1, 2].map(c => +r.planes[c][128 * n + 5].toFixed(4)), sky);   // x = 60 - 128 + 5 < 0: off the frame
  assert.equal(r.planes[1][128 * n + 128], planes[1][200 * W + 60], 'the disc centre lands on the crop centre');
  assert.equal(r.clipPx[0], 16);
  assert.throws(() => cropOnDisc(planes, W, H, 255), /size/);
});

test('listInputs: matching files in name order, and an error when none match', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-'));
  for (const f of ['_C200569-DxO.dng', '_C200542-DxO.dng', '_C200542.ORI', 'notes.txt']) fs.writeFileSync(path.join(dir, f), '');
  assert.deepEqual(listInputs(dir, '\\.dng$').map(p => path.basename(p)), ['_C200542-DxO.dng', '_C200569-DxO.dng']);
  assert.throws(() => listInputs(dir, '\\.tif$'), /no files/);
});

test('reusableCrop: a crop is reused only for the input its sidecar names, and only while it is newer than that input', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-')), a = path.join(dir, 'a.ORI'), b = path.join(dir, 'b.ORI'), crop = path.join(dir, 'cfa_001.xisf');
  fs.writeFileSync(a, ''); fs.writeFileSync(b, '');
  const past = new Date(Date.now() - 60000); fs.utimesSync(a, past, past); fs.utimesSync(b, past, past);
  fs.writeFileSync(crop, '');
  assert.equal(reusableCrop(crop, a), null, 'no sidecar: not reused');
  fs.writeFileSync(crop + '.json', JSON.stringify({ input: a, pattern: 'RGGB' }));
  assert.deepEqual(reusableCrop(crop, a), { input: a, pattern: 'RGGB' });
  assert.equal(reusableCrop(crop, b), null, 'the same frame number with another input in the list');
  fs.utimesSync(a, new Date(), new Date(Date.now() + 60000));
  assert.equal(reusableCrop(crop, a), null, 'input changed after the crop');
});

test('PJSR snippets parse, pass the BXT settings and refuse bad ones', () => {
  const open = luckyOpenCode({ input: '/r/a b.dng', output: '/w/full.xisf' });
  assert.ok(parses(open));
  assert.match(open, /ImageWindow\.open\("\/r\/a b\.dng", '', "no-clip-highlights"\)/);
  assert.match(open, /setSampleFormat\(32, true\)/);
  assert.doesNotMatch(luckyOpenCode({ input: '/r/a.xisf', output: '/w/full.xisf' }), /no-clip-highlights/);
  const raw = luckyOpenCode({ input: '/w/raw_001.ORF', output: '/w/full.xisf', cfa: true });
  assert.ok(parses(raw));
  assert.match(raw, /ImageWindow\.open\("\/w\/raw_001\.ORF", '', "raw cfa"\)/);
  assert.match(raw, /numberOfChannels !== 1/);
  assert.match(raw, /PCL:CFASourcePattern/);
  assert.doesNotMatch(luckyFinishCode({ input: '/w/stack.xisf', outputBase: '/o/moon', diameter: 2.55, amount: 1 }), /NoiseXTerminator/);
  const nx = luckyFinishCode({ input: '/w/stack.xisf', outputBase: '/o/moon', diameter: 6.2, amount: 1, linearNxt: 0.6, finalNxt: 0.3 });
  assert.ok(parses(nx));
  const bxt = nx.indexOf('B.executeOn'), lin = nx.indexOf('denoise=0.6;'), tone = nx.indexOf("P.newImageId = 'MLF_TONE'"), lhe = nx.indexOf('LH.executeOn'), last = nx.indexOf('denoise=0.3;'), save = nx.indexOf("__save(tw,");
  assert.ok(bxt > 0 && lin > bxt && tone > lin, 'linear NXT runs after BXT, before the tone');
  assert.ok(last > lhe && save > last, 'final NXT runs after LHE, before the save');
  const fin = luckyFinishCode({ input: '/w/stack.xisf', outputBase: '/o/moon', diameter: 2.55, amount: 1 });
  assert.ok(parses(fin));
  assert.match(fin, /nonstellar_diameter ?= ?2\.55;/);
  assert.match(fin, /sharpen_nonstellar ?= ?1;/);
  assert.match(fin, /lunar_planetary ?= ?true;/);
  assert.match(fin, /sharpen_stars ?= ?0;/);
  assert.throws(() => luckyFinishCode({ input: 'i', outputBase: 'o', diameter: 0, amount: 1 }), /diameter/);
  assert.throws(() => luckyFinishCode({ input: 'i', outputBase: 'o', diameter: 2, amount: 1.5 }), /amount/);
});

test('moon-lucky CLI: frames from --in or --dir, numbers parsed, bad values refused', async () => {
  const { parseArgs, moonLuckyOptions } = await import('../scripts/astro-tools.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-')); for (const f of ['b.dng', 'a.dng', 'a.ORI']) fs.writeFileSync(path.join(dir, f), '');
  const o = moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--top', '6', '--bxt-amount', '0.8', '--no-finish']));
  assert.deepEqual(o.inputs, [path.join(dir, 'a.dng'), path.join(dir, 'b.dng')]);
  assert.equal(o.outDir, '/o'); assert.equal(o.top, 6); assert.equal(o.amount, 0.8); assert.equal(o.finish, false); assert.equal(o.name, 'moon');
  const one = moonLuckyOptions(parseArgs(['moon-lucky', '--in', '/x/one.dng', '--out-dir', '/o']));
  assert.deepEqual(one.inputs, ['/x/one.dng']); assert.equal(one.top, 10); assert.equal(one.finish, true);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--out-dir', '/o'])), /--in or --dir/);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--top', '0'])), /top/);
  assert.equal(o.drizzle, null);
  const dz = moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2']));
  assert.deepEqual(dz.inputs, [path.join(dir, 'a.ORI')]);   // --drizzle reads camera raws by default
  assert.equal(dz.drizzle, 2); assert.equal(dz.pixfrac, 0.6); assert.equal(dz.linearNxt, 0.6); assert.equal(dz.finalNxt, 0.3);
  const dz2 = moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '1.5', '--pixfrac', '0.7', '--final-nxt', '0']));
  assert.equal(dz2.drizzle, 1.5); assert.equal(dz2.pixfrac, 0.7); assert.equal(dz2.finalNxt, 0);
  assert.equal(o.linearNxt, 0); assert.equal(o.finalNxt, 0);
  assert.equal(dz.colourAlign, true); assert.equal(dz2.colourAlign, true);
  assert.equal(moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2', '--no-colour-align'])).colourAlign, false);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '5'])), /drizzle/);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2', '--pixfrac', '1.5'])), /pixfrac/);
  assert.equal(dz.rawScale, 1);
  assert.equal(moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '1', '--raw-scale', '2'])).rawScale, 2);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '1', '--raw-scale', '0.5'])), /raw-scale/);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--raw-scale', '2'])), /raw-scale.*--drizzle/);
  assert.equal(dz.luminance, null); assert.equal(dz.lumPixfrac, 0.6);
  const lu = moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2', '--luminance', 'all', '--lum-pixfrac', '0.4']));
  assert.equal(lu.luminance, 'all'); assert.equal(lu.lumPixfrac, 0.4);
  assert.equal(moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2', '--luminance', 'green'])).lumPixfrac, 0.6);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2', '--luminance', 'red'])), /luminance/);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--luminance', 'all'])), /luminance.*--drizzle/);
  assert.throws(() => moonLuckyOptions(parseArgs(['moon-lucky', '--dir', dir, '--out-dir', '/o', '--drizzle', '2', '--luminance', 'all', '--lum-pixfrac', '0'])), /lum-pixfrac/);
});

test('drizzleScales: a raw finer than the sensor (High Res composite) widens the limb windows, the colour limit and the LHE radius', () => {
  assert.deepEqual(drizzleScales({ drizzle: 2, rawScale: 1, lheRadius: 128 }), { rank: 1, stack: 2, colourMaxShift: 3, lheRadius: 256 });
  assert.deepEqual(drizzleScales({ drizzle: 1, rawScale: 2, lheRadius: 128 }), { rank: 2, stack: 2, colourMaxShift: 6, lheRadius: 256 });
  assert.deepEqual(drizzleScales({ drizzle: 1.5, rawScale: 2, lheRadius: 100 }), { rank: 2, stack: 3, colourMaxShift: 6, lheRadius: 300 });
});

// ---------- moon-stack: a few camera raws, debayered, through the same steps (2027-01-01) ----------

test('composeAffine: outer after inner, in the lanczosWarp convention', () => {
  const n = 256, c = n / 2, at = (p, x, y) => [x + p[0] + p[2] * (x - c) + p[3] * (y - c), y + p[1] + p[4] * (x - c) + p[5] * (y - c)];
  const outer = [0.8, -0.3, 2e-3, 1e-3, -1e-3, 3e-3], inner = [12, -7, 1e-3, -6e-3, 6e-3, -2e-3], p = ML.composeAffine(outer, inner);
  for (const [x, y] of [[0, 0], [200, 40], [128, 128]]) {
    const [ix, iy] = at(inner, x, y), want = at(outer, ix, iy), got = at(p, x, y);
    assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 1e-9, `at ${x},${y}: ${got} vs ${want}`);
  }
});

test('planeColourAffines: finds a red plane shifted off green, leaves one too far off alone', () => {
  const n = 256, f = moon(n, 100), G = render(n, f), B = render(n, (x, y) => 0.5 * f(x, y));
  const [r, g, b] = ML.planeColourAffines([render(n, (x, y) => 0.5 * f(x - 0.8, y + 0.4)), G, B], n);
  assert.ok(Math.hypot(r[0] - 0.8, r[1] + 0.4) < 0.05, `R ${r}`);
  assert.equal(g, null);
  assert.ok(Math.hypot(b[0], b[1]) < 0.02, `B ${b}`);
  assert.equal(ML.planeColourAffines([render(n, (x, y) => 0.5 * f(x - 4.5, y)), G, B], n)[0], null, '4.5 px is not a lens colour error');
});

test('levelStack: green p99.95 to 0.6 over a 0.001 sky, colour ratios kept', () => {
  const n = 256, f = moon(n, 100), P = [0.5, 1, 0.6].map(k => render(n, (x, y) => 0.05 * k * (f(x, y) - 0.002)));
  const r = ML.levelStack(P), s = Array.from(r.planes[1]).sort((a, b) => a - b), i = 128 * n + 128;
  assert.ok(Math.abs(s[Math.floor(s.length * 0.9995)] - 0.601) < 0.005, `p99.95 ${s[Math.floor(s.length * 0.9995)]}`);
  assert.ok(Math.abs(r.planes[1][0] - 0.001) < 1e-4);
  assert.ok(Math.abs((r.planes[0][i] - 0.001) / (r.planes[1][i] - 0.001) - 0.5) < 1e-3);
});

test('moonCropSize: the disc plus half its diameter on each side, whatever the frame around it', () => {
  const W = 900, H = 700, d = disc(300, 320, 150, 1), X = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) X[y * W + x] = 0.004 + 0.05 * d(x, y);
  const n = ML.moonCropSize([X, X, X], W, H);
  assert.equal(n % 2, 0);
  assert.ok(Math.abs(n - 600) <= 6, `got ${n}`);
  assert.throws(() => ML.moonCropSize([X, X, X].map(P => P.map(() => 0.004)), W, H), /no lunar disc/);
});

test('bxtDiameter: the limb FWHM, held at the 8 px BlurXTerminator accepts', () => {
  const said = [], log = m => said.push(m);
  assert.equal(ML.bxtDiameter(4.237, log), 4.24);
  assert.equal(said.length, 0);
  assert.equal(ML.bxtDiameter(10.4, log), 8);
  assert.match(said[0], /8 px/);
});

test('luckyOpenCode with debayer: raw CFA in, VNG colour out, pattern from the file unless given', () => {
  const c = luckyOpenCode({ input: '/w/raw_001.ORF', output: '/w/full.xisf', debayer: true });
  assert.ok(parses(c));
  assert.match(c, /"raw cfa"/);
  assert.match(c, /PCL:CFASourcePattern/);
  assert.match(c, /Debayer\.prototype\.VNG/);
  // the watcher turns Debayer.prototype.RGGB, written out, into V8's Debayer.RGGB; prototype[name] stays and is undefined there
  assert.doesNotMatch(c, /Debayer\.prototype\[/);
  assert.match(c, /GBRG: Debayer\.prototype\.GBRG/);
  assert.ok(c.indexOf('does not know the pattern') < c.indexOf('D.cfaPattern ='), 'an unknown pattern closes the window before Debayer can throw');
  assert.ok(c.indexOf('D.executeOn') < c.indexOf('saveAs'), 'debayered before it is saved');
  assert.match(luckyOpenCode({ input: 'a', output: 'b', debayer: true, pattern: 'BGGR' }), /"BGGR"/);
  assert.throws(() => luckyOpenCode({ input: 'a', output: 'b', debayer: true, pattern: 'XTRANS' }), /Bayer/);
});

// PixInsight is the one thing not here: this stand-in writes the debayered frame it would have saved.
function standInPixInsight(frames) {
  const opened = [];
  return { opened, pjsr: async code => {
    const input = JSON.parse(code.match(/ImageWindow\.open\(("[^"]+")/)[1]), output = JSON.parse(code.match(/var p = ("[^"]+")/)[1]);
    opened.push(path.basename(input)); const f = frames[path.basename(input)];
    writeXisf(output, f.W, f.H, 3, f.planes);
    return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ input, width: f.W, height: f.H, bits: 16, pattern: 'RGGB' }) } };
  } };
}

test('moonStack: every raw goes in, black level off, red put back on green, cropped to twice the disc', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-')), W = 640, H = 560, R = 110;
  const frame = (cx, cy) => { const d = disc(cx, cy, R, 1.2), f = (x, y) => d(x, y) * tex(x - cx, y - cy);
    const make = (k, dx, dy) => { const X = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) X[y * W + x] = 0.0039 + 0.05 * k * f(x - dx, y - dy); return X; };
    return { W, H, planes: [make(0.5, 0.9, -0.3), make(1, 0, 0), make(0.52, 0, 0)] }; };   // the lens puts red 0.95 px off green
  const frames = { 'a.ORF': frame(300, 280), 'b.ORF': frame(321.4, 271.7), 'c.ORF': frame(290.3, 288.2) }, raws = Object.keys(frames).map(f => path.join(dir, f));
  const past = new Date(Date.now() - 60000); for (const f of raws) { fs.writeFileSync(f, ''); fs.utimesSync(f, past, past); }
  const pi = standInPixInsight(frames), r = await ML.moonStack(pi, { raws, outDir: path.join(dir, 'out'), finish: false });
  assert.deepEqual(pi.opened, ['a.ORF', 'b.ORF', 'c.ORF']);
  assert.equal(r.stack.frames, 3, 'a few raws: all of them, however the limb ranks them');
  const s = readXisf(r.stack.file);
  assert.ok(Math.abs(s.W - 4 * R) <= 8 && s.W === s.H && s.C === 3, `${s.W} x ${s.H}`);
  assert.ok(Math.abs(s.data[s.W * s.H + 5] - 0.001) < 1e-4, `black sky, got ${s.data[s.W * s.H + 5]}`);
  assert.ok(Math.hypot(...r.stack.colourOffset.R) < 0.1, `red left ${r.stack.colourOffset.R} px off green`);
  assert.ok(r.stack.fwhm < 1.15 * r.frames[0].fwhm, `stack ${r.stack.fwhm} vs frame ${r.frames[0].fwhm}`);
  await assert.rejects(ML.moonStack(pi, { raws: [path.join(dir, 'gone.ORF')], outDir: dir, finish: false }), /missing input/);
});

test('moon-stack CLI: raws collected, sharpening and noise options passed on, old defaults gone', async () => {
  const AT = await import('../scripts/astro-tools.mjs'), { parseArgs } = AT;
  const o = AT.moonStackOptions(parseArgs(['moon-stack', '--raw', '/r/a.ORF', '--raw=/r/b.ORF', '--out-dir', '/o', '--no-finish']));
  assert.deepEqual(o.raws, ['/r/a.ORF', '/r/b.ORF']); assert.equal(o.finish, false); assert.equal(o.name, 'moon');
  assert.equal(o.amount, 0.7, 'a few frames: full strength turns crater rims crunchy'); assert.equal(o.linearNxt, 0.6); assert.equal(o.finalNxt, 0.3); assert.equal(o.size, null); assert.equal(o.pattern, null); assert.equal(o.colourAlign, true);
  const p = AT.moonStackOptions(parseArgs(['moon-stack', '--raw', '/r/a.ORF', '--out-dir', '/o', '--cfa', 'GRBG', '--bxt-amount', '0.5', '--size', '2000', '--final-nxt', '0', '--no-colour-align']));
  assert.equal(p.pattern, 'GRBG'); assert.equal(p.amount, 0.5); assert.equal(p.size, 2000); assert.equal(p.finalNxt, 0); assert.equal(p.colourAlign, false);
  assert.throws(() => AT.moonStackOptions(parseArgs(['moon-stack', '--out-dir', '/o'])), /--raw/);
});
