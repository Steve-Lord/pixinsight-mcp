// What a finished picture measures, and which pictures are not worth showing. The numbers are those of the user's own pictures and
// of the test runs of 2026-12-23 (13 targets), measured the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureLevels, pictureFault } from '../agents/ops/picture-levels.mjs';

const block = v => [v, v * 0.6, v * 0.6, 0.004, 0.003], many = (n, v) => Array.from({ length: n }, (_, i) => block(v * (1 + 0.02 * ((i % 11) / 5 - 1))));

test('levels: the sky is the darkest fifth, the object what stands above it, by its strongest colour', () => {
  const l = pictureLevels([...many(600, 0.07), ...many(300, 0.2), ...many(90, 0.5), ...many(10, 0.95)]); assert.ok(Math.abs(l.sky - 0.07) < 0.003); assert.ok(Math.abs(l.area - 0.4) < 0.02); assert.ok(Math.abs(l.middle - 0.2) < 0.01); assert.ok(l.bright > 0.45 && l.bright < 0.55); assert.ok(l.brightest > 0.9); assert.ok(Math.abs(l.white - 0.01) < 0.002);
  assert.equal(pictureLevels(many(500, 0.07)).bright, null, 'nothing above the sky: nothing to say about the object'); assert.equal(pictureLevels([]), null);
});

const at = (sky, bright, brightest, white = 0) => ({ sky, area: 0.3, faint: 0.1, middle: 0.2, bright, brightest, white: white / 100 });
test('the pictures the user kept pass', () => {
  for (const [l, nebula] of [[at(0.047, 0.45, 0.7), true], [at(0.094, 0.33, 0.6), true], [at(0.07, 0.7, 0.85, 0.03), true], [at(0.06, 0.69, 0.95, 0.63), false], [at(0.094, 0.62, 0.78, 0.03), false], [at(0.133, 0.6, 0.69), false]]) assert.equal(pictureFault(l, { nebula }), null, JSON.stringify(l));
});

test('dark parts cut out in black are a fault; dark lanes as in the user\'s pictures are not', () => {
  const l = (v) => pictureLevels([...many(30, v), ...many(570, 0.07), ...many(300, 0.2), ...many(100, 0.6)]); assert.ok(Math.abs(l(0.028).dark - 0.4) < 0.05, String(l(0.028).dark));
  assert.match(pictureFault(l(0.028), { nebula: true }).text, /cut out in black/); assert.equal(pictureFault(l(0.055), { nebula: true }), null); assert.equal(pictureFault(l(0.045), { nebula: false }), null);
});

test('burnt out, sky gone, object lost in the dark: a fault with its name; how bad it is can be compared', () => {
  const f = (l, nebula = true) => pictureFault(l, { nebula })?.text;
  assert.match(f(at(0.06, 0.82, 0.98, 3.36)), /burnt out/); assert.match(f(at(0.06, 0.6, 0.95, 0.37)), /burnt out/); assert.match(f(at(0.07, 0.8, 0.99, 3), false), /burnt out/); assert.match(f(at(0.012, 0.46, 0.8)), /sky much too dark/); assert.match(f(at(0.17, 0.46, 0.8)), /sky much too bright/);
  assert.match(f(at(0.055, 0.2, 0.57)), /object much too dim/); assert.match(f(at(0.09, 0.26, 0.46), false), /object much too dim/); assert.equal(f({ sky: 0.07, area: 0, bright: null, brightest: null, white: 0 }), undefined); assert.equal(pictureFault(null, { nebula: true }), null);
  const by = (l) => pictureFault(l, { nebula: true }).by; assert.ok(by(at(0.012, 0.46, 0.8)) > by(at(0.035, 0.46, 0.8))); assert.ok(by(at(0.06, 0.8, 0.98, 8)) > by(at(0.06, 0.6, 0.94, 0.4)));
});
