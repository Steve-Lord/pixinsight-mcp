import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lanczosWarp, affineLK, shiftField, limbSharpness, centreOnDisc, cropOnDisc, listInputs, luckyOpenCode, luckyFinishCode } from '../agents/ops/moon-lucky.mjs';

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

test('PJSR snippets parse, pass the BXT settings and refuse bad ones', () => {
  const open = luckyOpenCode({ input: '/r/a b.dng', output: '/w/full.xisf' });
  assert.ok(parses(open));
  assert.match(open, /ImageWindow\.open\("\/r\/a b\.dng", '', "no-clip-highlights"\)/);
  assert.match(open, /setSampleFormat\(32, true\)/);
  assert.doesNotMatch(luckyOpenCode({ input: '/r/a.xisf', output: '/w/full.xisf' }), /no-clip-highlights/);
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
});
