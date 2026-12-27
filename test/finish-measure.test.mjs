// What a finished starless picture measures (agents/ops/finish-measure.mjs) and what of it is off the goals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { measureFinish, offGoal, redLead, bodyFrom, hydrogenOf } from '../agents/ops/finish-measure.mjs';
import { rowsOf } from '../agents/ops/pixels.mjs';

export function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
/** Close to a bell curve, spread 1. */
const bell = rnd => { let s = 0; for (let i = 0; i < 12; i++) s += rnd(); return s - 6; };
const picture = (W, H, f) => { const ch = [0, 1, 2].map(() => new Float32Array(W * H)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f(x, y).forEach((v, c) => { ch[c][y * W + x] = v; }); return { W, H, ch }; };
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what} ${a} instead of ${b}`);
const W = 640, H = 480, RED = [0.5, 0.2, 0.18], BRIGHT = [0.86, 0.36, 0.32], TEAL = [0.15, 0.3, 0.28];
/** Sky 0.07 with grain, a red patch, a small bright one in it, on request a teal one. */
const nebula = ({ red = RED, bright = BRIGHT, teal = null, grain = 0.002, sky = [0.07, 0.07, 0.07], border = 0, seed = 5 } = {}) => {
  const rnd = random(seed); return picture(W + 2 * border, H + 2 * border, (X, Y) => {
    const x = X - border, y = Y - border; if (x < 0 || y < 0 || x >= W || y >= H) return [0, 0, 0];
    const c = x >= 320 && x < 352 && y >= 160 && y < 192 ? bright : x >= 160 && x < 480 && y >= 96 && y < 256 ? red : teal && x >= 160 && x < 480 && y >= 320 && y < 416 ? teal : sky, g = grain * bell(rnd); return c.map(v => v + g);
  });
};

test('levels, grain and colour of a made-up nebula come out as they were put in', () => {
  const m = measureFinish(nebula({ sky: [0.072, 0.07, 0.069] }));
  near(m.sky, 0.072, 0.002, 'sky'); near(m.tint, 0.003, 0.0005, 'tint'); near(m.middle, 0.5, 0.01, 'middle'); near(m.brightest, 0.86, 0.02, 'brightest'); near(m.dark, 1, 0.03, 'dark');
  near(m.grain, 0.002, 0.0002, 'grain'); near(m.objectGrain, 0.002, 0.0002, 'grain of the object');
  near(m.hydrogen.strength, 0.64, 0.02, 'strength'); near(m.hydrogen.hue, 60 * 0.02 / 0.32, 1, 'hue'); assert.ok(m.hydrogen.share > 0.95); assert.equal(m.teal, null);
});

test('a black border counts in no measurement', () => {
  const a = measureFinish(nebula({ teal: TEAL })), b = measureFinish(nebula({ teal: TEAL, border: 96 }));
  for (const k of ['sky', 'tint', 'dark', 'middle', 'bright', 'brightest', 'grain']) near(b[k], a[k], 0.03 * Math.abs(a[k]) + 0.0003, k);
  near(b.hydrogen.strength, a.hydrogen.strength, 0.01, 'strength'); near(b.teal.strength, a.teal.strength, 0.01, 'teal'); near(b.red.strength, a.red.strength, 0.01, 'red');
});

test('hydrogen is measured where red leads: pink counts little, blue not at all, and without red there is none', () => {
  assert.equal(redLead(0.5, 0.2, 0.2), 1); assert.equal(redLead(0.2, 0.3, 0.5), 0); assert.ok(redLead(0.5, 0.2, 0.44) < 0.4); assert.equal(redLead(0, 0, 0), 0);
  assert.equal(measureFinish(nebula({ red: [0.2, 0.3, 0.5], bright: [0.4, 0.5, 0.8] })).hydrogen, null);
  const empty = measureFinish(nebula({ red: [0.07, 0.07, 0.07], bright: [0.07, 0.07, 0.07] })); assert.equal(empty.hydrogen, null); assert.equal(empty.bright, null); near(empty.sky, 0.07, 0.002, 'sky');
});

test('only what is out of its tolerance is named', () => {
  const goals = { sky: 0.07, bright: 0.5, brightest: 0.86, grain: 0.002, colour: 0.64, hue: 5 }, m = { sky: 0.074, dark: 0.95, bright: 0.47, brightest: 0.7, grain: 0.0015, hydrogen: { strength: 0.6, hue: 3.5 } };
  assert.deepEqual(offGoal(m, goals).map(o => o.what), ['brightest', 'colour']); assert.deepEqual(offGoal(m, goals)[0], { what: 'brightest', is: 0.7, wanted: 0.86 });
  assert.deepEqual(offGoal({ ...m, brightest: 0.86, hydrogen: null, grain: 0.004, dark: 0.6 }, goals).map(o => o.what), ['dark', 'grain'], 'less grain than wanted is no fault, a colour that is not there neither');
  const two = { sky: 0.058, red: { strength: 0.58, hue: 6 }, teal: { strength: 0.47, hue: 176 } }; assert.deepEqual(offGoal({ sky: 0.058, dark: 1, red: { strength: 0.58, hue: -2 }, teal: { strength: 0.3, hue: 176 } }, two).map(o => o.what), ['red hue', 'teal']);
});

test('the blocks are those PixInsight measures', () => { const r = rowsOf(nebula()); assert.equal(r.length, (W / 16) * (H / 16)); assert.equal(r[0].length, 5); });

test('colour is measured in the body: a wide faint glow round a nebula does not make it count as paler', () => {
  const row = (v, s) => [v, v * (1 - s), v * (1 - s), 0.001, 0.001], body = Array.from({ length: 200 }, () => row(0.5, 0.6)), glow = n => Array.from({ length: n }, () => row(0.13, 0.3)), l = { sky: 0.07, bright: 0.5 };
  const small = hydrogenOf([...body, ...glow(50)], 0.08, bodyFrom(l)), wide = hydrogenOf([...body, ...glow(2000)], 0.08, bodyFrom(l)); assert.ok(Math.abs(small.strength - 0.6) < 0.01 && Math.abs(wide.strength - 0.6) < 0.01, `${small.strength} ${wide.strength}`);
  assert.ok(hydrogenOf([...body, ...glow(2000)], 0.08).strength < 0.4, 'over everything it does'); assert.ok(hydrogenOf(glow(400), 0.08, bodyFrom(l)).strength > 0.25, 'without a body the glow is what there is');
});

test('a nebula with little hydrogen is not called off its colour goal', () => {
  const m = { sky: 0.07, dark: 0.95, bright: 0.6, brightest: 0.8, grain: 0.001, hydrogen: { strength: 0.35, hue: -20, share: 0.1 } }, goals = { colour: 0.55, hue: 5 }; assert.deepEqual(offGoal(m, goals), []); m.hydrogen.share = 0.9; assert.deepEqual(offGoal(m, goals).map(o => o.what), ['colour', 'hue']);
});
