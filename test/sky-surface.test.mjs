// The sky of a linear image as a smooth surface (agents/ops/sky-surface.mjs): found beside a nebula, not made up where there is no sky.
import test from 'node:test';
import assert from 'node:assert/strict';
import { levelSky, skySurface } from '../agents/ops/sky-surface.mjs';

function random(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; }; }
const W = 1280, H = 960, B = 32, slope = (x, y) => { const u = 2 * x / W - 1, v = 2 * y / H - 1; return 0.043 + 3e-4 * u - 1e-4 * v + 8e-5 * v * v; };
/** Block medians of a filament (`size`: its width in px) on a sloping sky. */
function picture(size, height = 1.5e-3) {
  const r = random(11), out = []; for (let y = 0; y + B <= H; y += B) for (let x = 0; x + B <= W; x += B) { const cx = x + B / 2, cy = y + B / 2, d = cx - 500 - 0.3 * (cy - 480); out.push([cx, cy, slope(cx, cy) + height * Math.exp(-(d * d) / (2 * size * size)) + 6e-5 * r()]); }
  return out;
}

test('the slope of the sky is found beside a filament', () => {
  const s = skySurface(picture(50), W, H); assert.ok(s);
  for (const [x, y] of [[20, 20], [1260, 20], [640, 480], [20, 940], [1260, 940]]) assert.ok(Math.abs(s.at(x, y)[0] - slope(x, y)) < 2.5e-5, `${x},${y}: ${s.at(x, y)[0]} instead of ${slope(x, y)}`);
  assert.ok(Math.abs(s.slope[0] - 7.6e-4) < 8e-5, `slope ${s.slope[0]}`); assert.ok(s.noise[0] > 5e-6 && s.noise[0] < 6e-5, `noise ${s.noise[0]}`);
});
/** A nebula all over the frame. */
const cloudy = () => picture(50).map(([x, y, v]) => [x, y, v + 5e-4 * (1 + Math.sin(x / 90) * Math.cos(y / 70))]);
test('a nebula that fills the frame gives no surface: its own light would be taken for sky', () => {
  assert.equal(skySurface(cloudy(), W, H), null);
});
test('sky in one corner only gives no surface either', () => {
  const b = picture(50).map(([x, y, v]) => [x, y, x < 420 && y < 320 ? v : v + 1e-3 + 4e-4 * Math.sin(x / 90) * Math.cos(y / 70)]); assert.equal(skySurface(b, W, H), null);
});
test('an empty edge, as registering leaves it, does not bend the surface', () => {
  const whole = skySurface(picture(50), W, H), s = skySurface(picture(50).map(([x, y, v]) => [x, y, x < 100 ? 0 : v]), W, H); assert.ok(s);
  for (const [x, y] of [[140, 20], [1260, 20], [640, 480], [140, 940], [1260, 940]]) assert.ok(Math.abs(s.at(x, y)[0] - whole.at(x, y)[0]) < 2.5e-5, `${x},${y}`);
});
test('too few blocks give no surface', () => { assert.equal(skySurface(picture(50).slice(0, 20), W, H), null); });
test('every channel has its own surface', () => {
  const b = picture(50).map(([x, y, v]) => [x, y, v, 0.05 - (v - 0.043) * 0.5]), s = skySurface(b, W, H); assert.equal(s.at(640, 480).length, 2); assert.ok(s.at(20, 480)[1] > s.at(1260, 480)[1]);
});

const fake = (blocks, fail = null) => { const sent = []; return { sent, ctx: { log() {}, pjsr: async (code) => { sent.push(code); if (fail && fail.test(code)) return { status: 'error', error: { message: 'boom' } }; return { status: 'ok', outputs: { consoleOutput: /PixelMath/.test(code) ? 'ok' : JSON.stringify({ W, H, blocks }) } }; } } }; };
test('levelSky takes the slope out and keeps the level', async () => {
  const f = fake(picture(50)), r = await levelSky(f.ctx, 'V'); assert.equal(r.applied, true); assert.equal(f.sent.length, 2);
  const e = f.sent[1].match(/P\.expression = '([^']+)'/)[1]; assert.doesNotMatch(e, /\de[-+]?\d/, 'PixelMath cannot read 1.5e-4+x');
  const value = (T, x, y) => new Function('$T', 'x', 'y', 'max', 'iif', `return ${e}`)(T, () => x, () => y, Math.max, (c, a, b) => (c ? a : b));
  const after = [[20, 20], [1260, 20], [640, 480], [20, 940], [1260, 940]].map(([x, y]) => value(slope(x + 0.5, y + 0.5), x, y));
  assert.ok(Math.max(...after) - Math.min(...after) < 5e-5, after.join(' ')); assert.ok(Math.abs(after[2] - 0.043) < 1e-4);
  assert.equal(value(0, 20, 20), 0, 'an empty edge stays empty');
});
test('levelSky changes nothing without a surface, or when the sky is level already', async () => {
  const full = fake(cloudy()), r = await levelSky(full.ctx, 'V'); assert.equal(r.applied, false); assert.match(r.reason, /sky/); assert.equal(full.sent.length, 1);
  const flat = fake(picture(50).map(([x, y, v]) => [x, y, v - slope(x, y) + 0.043])), q = await levelSky(flat.ctx, 'V'); assert.equal(q.applied, false); assert.match(q.reason, /level/); assert.equal(flat.sent.length, 1);
});
test('levelSky reports what PixInsight refused', async () => { await assert.rejects(levelSky(fake(picture(50), /PixelMath/).ctx, 'V'), /boom/); });

// Rosette OIII, 2026-12-26: the sky slopes by 0.3 of its brightest parts; the nebula fills the frame, so no surface was found, and the hollow and half the sky turned blue.
test('where a nebula leaves too little open sky, the empty places of the stronger gas show the sky of the weaker one', async () => {
  const gas = (x, y) => Math.max(0, Math.sin(x / 95) * Math.cos(y / 80) + 0.35) * (1 + 0.5 * Math.sin(x / 31)), weak = picture(0).map(([x, y]) => [x, y, slope(x, y) + 5e-4 * gas(x, y) + 1e-5 * Math.sin(x * 7 + y * 3)]), strong = weak.map(([x, y]) => [x, y, 0.03 + 3e-3 * gas(x, y) + 1e-5 * Math.cos(x * 5 + y * 11)]);
  const views = { O: weak, H: strong }, sent = [], ctx = { log() {}, pjsr: async code => { sent.push(code); return { status: 'ok', outputs: { consoleOutput: /PixelMath/.test(code) ? 'ok' : JSON.stringify({ W, H, blocks: views[code.match(/windowById\('(\w+)'\)/)[1]] }) } }; } };
  assert.equal((await levelSky(ctx, 'O')).applied, false, 'alone it cannot be done'); sent.length = 0;
  const r = await levelSky(ctx, 'O', { guide: 'H' }); assert.equal(r.applied, true, r.reason); assert.equal(sent.filter(c => /PixelMath/.test(c)).length, 1); assert.match(sent.at(-1), /windowById\('O'\)/, 'only the weaker one changes');
  const e = sent.at(-1).match(/P\.expression = '([^']+)'/)[1], value = (T, x, y) => new Function('$T', 'x', 'y', 'max', 'iif', `return ${e}`)(T, () => x, () => y, Math.max, (c, a, b) => (c ? a : b)), after = [[20, 20], [1260, 20], [20, 940], [1260, 940], [640, 480]].map(([x, y]) => value(slope(x + 0.5, y + 0.5), x, y));
  assert.ok(Math.max(...after) - Math.min(...after) < 8e-5, after.join(' '));
  views.H = strong.map(([x, y, v]) => [x, y, x < 640 && y < 520 ? 0.03 + 1e-5 * Math.cos(x * 5 + y * 11) : v + 2e-3]); assert.equal((await levelSky(ctx, 'O', { guide: 'H' })).applied, false, 'empty places in one corner only are not enough');
});
