// What is starlight and what is skyglow in a wide field of the Milky Way (agents/ops/starlight.mjs), on made-up fields whose lens, colours and skyglow are known.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitStarlight, isWide, STARLIGHT, starlightSumsPjsr, takeOff } from '../agents/ops/starlight.mjs';

const W = 1280, H = 960, B = 32, CW = W / B, CH = H / B, EDGES = [-2, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], N = EDGES.length - 1, SCALE = 2e-3;
const HEIGHT = 12 * SCALE * 49 / (B * B);   // of the clouds
const RESPONSE = [[0.55, -0.02], [0, 0], [-0.45, 0.02]];   // ln(light) = a * colour + b * colour^2, per channel; colour = BP - RP
const lens = (x, y) => 1 - 0.35 * (((x / W) * 2 - 1) ** 2 + ((y / H) * 2 - 1) ** 2) / 2, SKY = [[4e-3, 9e-4, -5e-4], [5e-3, -7e-4, 6e-4], [4.5e-3, 5e-4, 8e-4]], skyglow = (c, x, y) => { const u = x / W * 2 - 1, v = y / H * 2 - 1; return SKY[c][0] + SKY[c][1] * u + SKY[c][2] * v + 4e-4 * u * v; };
const rng = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }, gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
/** Clouds with a dark lane across, in light of Gaia per cell (1 = a star of magnitude 10). */
const cloud = (i, j) => 3 + 9 * Math.exp(-(((i - 24) / 11) ** 2) - ((j - 13) / 8) ** 2) * (1 - 0.8 * Math.exp(-(((i + j - 36) / 2.5) ** 2))) + 4 * Math.exp(-(((i - 7) / 5) ** 2) - ((j - 22) / 5) ** 2);
const respond = (c, col) => Math.exp(RESPONSE[c][0] * col + RESPONSE[c][1] * col * col);

function field({ linked = true, town = 0, border = 0, red = false, noise = 6e-5, seed = 7 } = {}) {
  const r = rng(seed), cells = new Float64Array(CW * CH * N * 3), bright = [], ch = [0, 1, 2].map(() => new Float32Array(W * H)), at = (i, j) => (linked ? cloud(i, j) : 4 + 3 * Math.sin(i * 1.7) * Math.cos(j * 2.3)), col = (i, j) => 0.9 + 0.25 * Math.sin(i / 6) * Math.cos(j / 5);
  for (let j = 0; j < CH; j++) for (let i = 0; i < CW; i++) for (let b = 5; b < N; b++) { const g = at(i, j) / 5, k = ((j * CW + i) * N + b) * 3; cells[k] = g; cells[k + 1] = g * 10 ** (-0.4 * 0.35 * col(i, j)); cells[k + 2] = g * 10 ** (0.4 * 0.65 * col(i, j)); }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = x / B - 0.5, j = y / B - 0.5, l = lens(x + 0.5, y + 0.5), v = (linked ? cloud(i, j) : cloud(j, i)) * SCALE * l * 49 / (B * B), q = col(i, j), gas = red ? 2.5 * cloud(24, 13) * SCALE * 49 / (B * B) * Math.exp(-(((i - 10) / 5) ** 2) - ((j - 8) / 4) ** 2) : 0; for (let c = 0; c < 3; c++) ch[c][y * W + x] = skyglow(c, x + 0.5, y + 0.5) + town * HEIGHT * Math.sin(x / 70) * Math.cos(y / 60) + v * respond(c, q) + gas * [1, 0.25, 0.2][c] * l + noise * gauss(r); }
  for (let n = 0; n < 420; n++) {
    const x = 20 + r() * (W - 40), y = 20 + r() * (H - 40), G = 6 + 3.4 * Math.sqrt(r()), q = 0.2 + 1.6 * r(), f = 10 ** (-0.4 * (G - 10)) * SCALE * 49 * lens(x, y), bp = G + 0.35 * q, rp = G - 0.65 * q; bright.push([+(x - 0.5).toFixed(2), +(y - 0.5).toFixed(2), G, bp, rp]);
    const o = ((Math.floor(y / B) * CW + Math.floor(x / B)) * N + (G < 8 ? 0 : G < 9 ? 1 : 2)) * 3, light = m => 10 ** (-0.4 * (m - 10)); cells[o] += light(G); cells[o + 1] += light(bp); cells[o + 2] += light(rp);
    for (let v = -5; v <= 5; v++) for (let u = -5; u <= 5; u++) { const X = Math.floor(x) + u, Y = Math.floor(y) + v; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const d = ((X + 0.5 - x) ** 2 + (Y + 0.5 - y) ** 2) / 1.7; for (let c = 0; c < 3; c++) ch[c][Y * W + X] = Math.min(0.9, ch[c][Y * W + X] + f * respond(c, q) * Math.exp(-d / 2) / (2 * Math.PI * 1.7)); }
  }
  if (border) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < border || (y < 2 * border && x > W - 3 * border)) for (const a of ch) a[y * W + x] = 0;
  return { img: { W, H, ch }, sums: { W, H, B, CW, CH, edges: EDGES, cells, bright } };
}
const grid = f => { const out = []; for (let y = 48; y < H; y += 96) for (let x = 48; x < W; x += 96) out.push(f(x, y)); return out; }, worst = a => Math.max(...a.map(Math.abs)), mid = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const plain = field(), fitted = fitStarlight(plain.img, plain.sums);

test('the skyglow is told from the light of the Milky Way', () => {
  assert.equal(fitted.ok, true, fitted.reason); assert.ok(fitted.ratio < 0.5, `unexplained ${fitted.ratio}`); assert.ok(fitted.likeness > 0.98, `likeness ${fitted.likeness}`);
  for (let c = 0; c < 3; c++) { const off = grid((x, y) => fitted.skyAt(c, x, y) - skyglow(c, x, y)), base = mid(off); assert.ok(worst(off.map(v => v - base)) < 0.03 * HEIGHT && Math.abs(base) < 0.05 * HEIGHT, `channel ${c}: shape off by ${(worst(off.map(v => v - base)) / HEIGHT).toFixed(3)}, level by ${(base / HEIGHT).toFixed(3)} of the clouds`); }
});

test('single stars give the colours the camera sees, and how dark the lens makes the corners', () => {
  for (let c = 0; c < 3; c++) for (const q of [0.3, 0.8, 1.6]) { const is = fitted.response[c][0] * q + fitted.response[c][1] * q * q, was = RESPONSE[c][0] * q + RESPONSE[c][1] * q * q, at1 = fitted.response[1][0] * q + fitted.response[1][1] * q * q; assert.ok(Math.abs(is - at1 - was) < 0.03, `channel ${c} colour ${q}: ${is - at1} for ${was}`); }
  const off = grid((x, y) => fitted.lensAt(1, x, y) / fitted.lensAt(1, W / 2, H / 2) - lens(x, y) / lens(W / 2, H / 2)); assert.ok(worst(off) < 0.03, `lens off by ${worst(off)}`);
});

test('taken off, the clouds keep their light and colour everywhere, and a star like the Sun is white', () => {
  const { ch, pedestal } = takeOff(plain.img, fitted), sun = 0.82, off = [[], [], []];
  for (let j = 1; j < CH - 1; j++) for (let i = 1; i < CW - 1; i++) for (let c = 0; c < 3; c++) { const v = []; for (let y = j * B; y < j * B + B; y += 2) for (let x = i * B; x < i * B + B; x += 2) v.push(ch[c][y * W + x]); const q = 0.9 + 0.25 * Math.sin(i / 6) * Math.cos(j / 5); off[c].push(mid(v) - pedestal - cloud(i, j) * SCALE * lens(W / 2, H / 2) * 49 / (B * B) * respond(c, q) / respond(c, sun)); }
  for (const [c, a] of off.entries()) { const s = a.map(Math.abs).sort((x, y) => x - y); assert.ok(s[Math.floor(0.95 * s.length)] < 0.06 * HEIGHT, `channel ${c}: 95 of 100 places within ${(s[Math.floor(0.95 * s.length)] / HEIGHT).toFixed(3)} of the height`); }
});

test('the average colour the clouds should have comes from the stars of the catalogue, through this camera, a star like the Sun white', () => {
  const [r, g, b] = fitted.wanted, want = c => respond(c, 0.9) / respond(c, 0.82); assert.ok(Math.abs(r / g - want(0) / want(1)) < 0.06 && Math.abs(b / g - want(2) / want(1)) < 0.06, `${r / g} ${b / g}`); assert.ok(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * b - 1) < 0.02);
});

test('the colour of the stars of every place is kept, for the haze too faint to show its own', () => {
  const { B: b, w, h, q } = fitted.starColours; assert.deepEqual([b, w, h, q.length], [B, CW, CH, CW * CH]); for (const [i, j] of [[5, 5], [20, 13], [33, 24]]) assert.ok(Math.abs(q[j * CW + i] - (0.9 + 0.25 * Math.sin(i / 6) * Math.cos(j / 5))) < 0.06, `${q[j * CW + i]}`);
});

test('black borders stay black and do not bend the surfaces', () => {
  const f = field({ border: 60 }), r = fitStarlight(f.img, f.sums), { ch } = takeOff(f.img, r); assert.equal(r.ok, true, r.reason);
  assert.ok(worst(grid((x, y) => r.skyAt(1, x, y) - fitted.skyAt(1, x, y))) < 0.05 * HEIGHT); for (let c = 0; c < 3; c++) assert.equal(ch[c][500 * W + 20], 0);
});

test('a large red nebula is not taken for skyglow', () => {
  const f = field({ red: true }), r = fitStarlight(f.img, f.sums), x = 10.5 * B, y = 8.5 * B, gas = 2.5 * cloud(24, 13) * SCALE * 49 / (B * B); assert.equal(r.ok, true, r.reason);
  assert.ok(r.skyAt(0, x, y) - skyglow(0, x, y) < 0.1 * gas, `${((r.skyAt(0, x, y) - skyglow(0, x, y)) / gas).toFixed(2)} of its red counted as skyglow`);
});

test('a faint Milky Way among other light is refused; with the kind set in the config it is taken, and the single stars set the measure', () => {
  const f = field({ town: 0.3 }), r = fitStarlight(f.img, f.sums), forced = fitStarlight(f.img, f.sums, { forced: true }); assert.equal(r.ok, false); assert.match(r.reason, /0\.\d\d|1\.\d\d/); assert.equal(forced.ok, true, forced.reason); assert.equal(forced.share, 1);
});

test('glow that has nothing to do with the stars, as in a mosaic of panels flattened before, is refused even with the kind set in the config', () => {
  const f = field({ linked: false }); for (const forced of [false, true]) { const r = fitStarlight(f.img, f.sums, { forced }); assert.equal(r.ok, false); assert.match(r.reason, forced ? /flattened/ : /\d\.\d\d/); }
});

test('too few single stars: refused, also when asked for', () => { const { img, sums } = plain, few = { ...sums, bright: sums.bright.slice(0, 20) }; for (const forced of [false, true]) { const r = fitStarlight(img, few, { forced }); assert.equal(r.ok, false); assert.match(r.reason, /stars/); } });

test('wide is more than ten degrees on the longer side', () => { assert.equal(isWide(3522, 2348, 72.1), true); assert.equal(isWide(3088, 2056, 2.8), false); assert.equal(isWide(1000, 3601, 10), true); assert.equal(isWide(3000, 2000, null), false); });

/** Runs the PixInsight snippet on a flat sky of its own: 1 px = `scale` degrees, `stars` = [ra, dec, G]. Returns what it wrote. */
function sumsOf(stars, { W = 512, H = 256, scale = 0.001 } = {}) {
  let written = null; const w = { mainView: { image: { width: W, height: H } }, imageToCelestial: p => ({ x: p.x * scale, y: p.y * scale }), celestialToImage: p => ({ x: p.x / scale, y: p.y / scale }) };
  class Gaia { static DataRelease_3 = 3; executeGlobal() { this.sources = stars.filter(([x, y]) => Math.hypot(x - this.centerRA, y - this.centerDec) <= this.radius).map(([x, y, G]) => [x, y, 0, 0, 0, G, G + 0.3, G - 0.5]); return true; } } Gaia.DataRelease = { DataRelease_3: 3 };
  const said = JSON.parse(new Function('ImageWindow', 'Point', 'Gaia', 'File', 'processEvents', `return ${starlightSumsPjsr('v', '/f').trim().replace(/;$/, '')};`)({ windowById: () => w }, class { constructor(x, y) { this.x = x; this.y = y; } }, Gaia, { writeTextFile: (_, t) => { written = JSON.parse(t); } }, () => {}));
  return { said, ...written };
}
const strewn = (n, G, seed) => { const r = rng(seed); return Array.from({ length: n }, () => [r() * 0.512, r() * 0.256, G(r())]); };

test('a telescope field has few stars above the usual limit: its own brightest ones are measured instead', () => {
  const stars = [...strewn(12, r => 6 + 3 * r, 1), ...strewn(9000, r => 10 + 6 * Math.sqrt(r), 2)], { bright, said } = sumsOf(stars), G = bright.map(s => s[2]), all = stars.map(s => s[2]).sort((a, b) => a - b);
  assert.equal(said.stars, stars.length); assert.equal(bright.length, STARLIGHT.least); assert.equal(Math.max(...G), all[STARLIGHT.least - 1]); assert.equal(G.filter(g => g < 9.5).length, 12);
});

test('a wide field has enough of them: nothing changes there', () => {
  const { bright } = sumsOf([...strewn(STARLIGHT.least + 500, r => 6 + 3.4 * r, 3), ...strewn(3000, r => 10 + 4 * r, 4)]); assert.equal(bright.length, STARLIGHT.least + 500); assert.ok(bright.every(s => s[2] < 9.5));
});
