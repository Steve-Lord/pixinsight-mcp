// The wide haze between the clouds of a Milky Way field, half of which is taken back so that clouds and dust lanes stand apart (agents/ops/field-clear.mjs, lessHaze).
import test from 'node:test';
import assert from 'node:assert/strict';
import { lessHaze } from '../agents/ops/field-clear.mjs';

const W = 960, H = 720, SKY = 0.07, TINT = [1.2, 0.95, 0.8];
/** Ground at the left, haze 0.12 above it from the middle on; clouds 0.3 above the haze and dark lanes down to the ground in both halves of it; `border` px of black all round. */
function field(border = 0) {
  const h = (x, y) => { const haze = 0.12 * Math.min(1, Math.max(0, (x - 300) / 150)), cloud = 0.3 * Math.exp(-(((x - 640) / 40) ** 2 + ((y - 240) / 40) ** 2)), lane = 1 - Math.exp(-(((x - 760) / 30) ** 2 + ((y - 480) / 30) ** 2)); return SKY + (haze + cloud) * lane + 0.002 * ((x * 7 + y * 13) % 5 - 2) / 2; };
  return { W, H, ch: TINT.map(t => Float32Array.from({ length: W * H }, (_, k) => { const x = k % W, y = Math.floor(k / W); return x < border || y < border || x >= W - border || y >= H - border ? 0 : h(x, y) * t; })) };
}
const at = (img, c, x, y) => { let s = 0; for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) s += img.ch[c][(y + j) * W + x + i]; return s / 81 / TINT[c]; };

test('half of the haze goes, the clouds stand as high above it as before, lanes and ground stay', () => {
  const a = field(), b = lessHaze(a, { part: 0.5 }), haze = [880, 600], cloud = [640, 240], lane = [760, 480], ground = [100, 400];
  assert.ok(Math.abs(at(b, 1, ...haze) - SKY - 0.06) < 0.008, `${at(b, 1, ...haze)}`); assert.ok(Math.abs((at(b, 1, ...cloud) - at(b, 1, 640, 420)) - (at(a, 1, ...cloud) - at(a, 1, 640, 420))) < 0.012); assert.ok(Math.abs(at(b, 1, ...lane) - at(a, 1, ...lane)) < 0.01); assert.ok(Math.abs(at(b, 1, ...ground) - SKY) < 0.004);
});

test('colours stay, and nothing falls below the ground', () => {
  const a = field(), b = lessHaze(a, { part: 0.5 }), k = 240 * W + 640; assert.ok(Math.abs(b.ch[0][k] / b.ch[2][k] - TINT[0] / TINT[2]) < 1e-4); for (let i = 0; i < W * H; i += 37) assert.ok(b.ch[1][i] >= Math.min(a.ch[1][i], SKY * TINT[1] * 0.97) - 1e-6 && b.ch[1][i] <= a.ch[1][i] + 1e-6);
});

test('beside a black border the haze goes just as far, and the border stays black', () => {
  const b = lessHaze(field(60), { part: 0.5 }), whole = lessHaze(field(), { part: 0.5 }); assert.equal(b.ch[1][30 * W + 30], 0); assert.ok(Math.abs(at(b, 1, 885, 600) - at(whole, 1, 885, 600)) < 0.01, `${at(b, 1, 885, 600)} ${at(whole, 1, 885, 600)}`);
});

test('a picture without haze is left alone', () => { const a = field(), dark = { W, H, ch: TINT.map(t => new Float32Array(W * H).fill(SKY * t)) }; assert.ok(lessHaze(dark, { part: 0.5 }).ch[1].every((v, k) => Math.abs(v - dark.ch[1][k]) < 1e-6)); assert.ok(lessHaze(a, { part: 0 }).ch[1].every((v, k) => Math.abs(v - a.ch[1][k]) < 1e-6)); });
