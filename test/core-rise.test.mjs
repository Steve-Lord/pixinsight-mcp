// A core far brighter than its disc comes out of the stretch pressed flat, and rises to its centre again (agents/ops/core-rise.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CORE, coreHeight, raiseCore } from '../agents/ops/core-rise.mjs';
import { brightness, soft } from '../agents/ops/pixels.mjs';

const W = 600, H = 480;
/** A galaxy with a wide core that hardly rises towards its centre, and a small companion that is brighter (M32 beside M31). */
function galaxy({ core = 0.79, companion = 0.86, colour = [1.12, 0.98, 0.83] } = {}) {
  const ch = [0, 1, 2].map(() => new Float32Array(W * H)); for (let k = 0; k < W * H; k++) {
    const x = k % W, y = (k / W) | 0, r = Math.hypot((x - 250) / 1.6, y - 220), v = Math.max(0.06, 0.45 * Math.exp(-((r / 90) ** 2)) + (core - 0.45) * Math.exp(-((r / 30) ** 2)), companion * Math.exp(-((Math.hypot(x - 520, y - 400) / 7) ** 2)));
    for (const c of [0, 1, 2]) ch[c][k] = v > 0.061 ? Math.min(1, v * colour[c]) : v; } return { W, H, ch };
}
test('the core is found by its size: a brighter small companion is not taken for it', () => {
  const h = coreHeight(galaxy()); assert.ok(Math.hypot(h.x - 250, h.y - 220) < 6, `${h.x}, ${h.y}`); assert.ok(h.centre > 0.78 && h.centre < 0.84, `lightness ${h.centre}`); assert.ok(h.sky < 0.06);
  const grey = coreHeight(galaxy({ colour: [1, 1, 1], core: 0.5, companion: 0.3 })); assert.ok(Math.abs(grey.centre - 0.534) < 0.02, `a grey of 0.5 has the lightness 0.534: ${grey.centre}`);
});

test('the centre goes up to its level and gets paler, what lies below the core stays, and a companion stays below white', () => {
  const img = galaxy(), r = raiseCore(img), at = (ch, x, y) => ch.map(a => a[y * W + x]), sat = ([a, , c]) => (a - c) / a; assert.equal(CORE, 0.92); assert.ok(r.before > 0.78 && r.before < 0.84); assert.ok(Math.abs(r.after - CORE) < 0.02, `centre ${r.after}`); assert.ok(Math.abs(coreHeight({ W, H, ch: r.ch }).centre - r.after) < 1e-3);
  for (const [x, y] of [[250, 400], [20, 20], [250, 300], [420, 220]]) at(r.ch, x, y).forEach((v, c) => assert.equal(v, img.ch[c][y * W + x], `${x}, ${y}`)); assert.ok(sat(at(r.ch, 250, 220)) < 0.95 * sat(at(img.ch, 250, 220)) && sat(at(r.ch, 250, 220)) > 0.05, 'warm still');
  assert.ok(Math.max(...r.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0))) < 1); const row = Array.from({ length: 80 }, (_, i) => brightness({ ch: at(r.ch, 250 + i, 220).map(v => [v]) })[0]); for (let i = 1; i < 80; i++) assert.ok(row[i] <= row[i - 1] + 1e-4, `nothing turns round at ${i}`);
});

// The Canon's M31, 2026-12-27: a curve on every pixel by itself made bright crumbs of the grain around the core, where the light is almost level.
test('the light around a place lifts it: grain and dust lanes in the core keep their contrast', () => {
  let s = 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; }, img = galaxy(), noise = Float32Array.from({ length: W * H }, () => 0.03 * rnd()); img.ch = img.ch.map(a => a.map((v, k) => Math.min(1, v + (v > 0.1 ? noise[k] : 0))));
  const fine = ch => { const L = brightness({ ch }), m = soft(L, W, H, 2); let q = 0, n = 0; for (let y = 200; y < 240; y++) for (let x = 215; x < 285; x++) { q += (L[y * W + x] - m[y * W + x]) ** 2; n++; } return Math.sqrt(q / n); }, r = raiseCore(img);
  assert.ok(r.after - r.before > 0.05, `${r.before} to ${r.after}`); assert.ok(fine(r.ch) < 1.15 * fine(img.ch), `grain ${fine(img.ch)} to ${fine(r.ch)}`);
});

test('a core that is bright enough stays, and a galaxy without a bright core gets no lamp', () => {
  const bright = galaxy({ core: 0.93, companion: 0.9 }), same = raiseCore(bright); assert.equal(same.ch, bright.ch); assert.equal(same.after, same.before); const black = { W, H, ch: [0, 1, 2].map(() => new Float32Array(W * H)) }; assert.equal(raiseCore(black).ch, black.ch);
  const low = raiseCore(galaxy({ core: 0.5, companion: 0.3 })); assert.ok(low.after <= 1.25 * low.before, `${low.before} to ${low.after}`);
});
