// Running means over the pixels (agents/ops/pixels.mjs): fast, and to the last bit what the plain way of writing them gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { box, clamp, soft } from '../agents/ops/pixels.mjs';

/** The plain way: line by line, first along the rows, then along the columns. */
function plain(a, W, H, r) {
  const n = 2 * r + 1, one = (from, lines, length, at) => { const to = new Float32Array(from.length); for (let j = 0; j < lines; j++) { let s = 0; for (let i = -r; i <= r; i++) s += from[at(j, clamp(i, 0, length - 1))]; for (let i = 0; i < length; i++) { to[at(j, i)] = s / n; s += from[at(j, Math.min(length - 1, i + r + 1))] - from[at(j, Math.max(0, i - r))]; } } return to; };
  return one(one(a, H, W, (y, x) => y * W + x), W, H, (x, y) => y * W + x);
}
const noise = (W, H) => { let s = 7; return Float32Array.from({ length: W * H }, () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }); };

test('box and soft give the running means to the last bit, also when the square is larger than the picture', () => {
  for (const [W, H] of [[61, 37], [5, 40], [1, 1]]) { const a = noise(W, H), before = Float32Array.from(a);
    for (const r of [1, 2, 7, 50]) assert.deepEqual(box(a, W, H, r), plain(a, W, H, r), `${W}x${H} r ${r}`);
    for (const [sigma, r] of [[0.5, 1], [3, 3], [10, 10]]) assert.deepEqual(soft(a, W, H, sigma), [1, 2, 3].reduce(x => plain(x, W, H, r), a), `sigma ${sigma}`);
    assert.deepEqual(a, before, 'the input stays'); }
});
