// The levels of a finished starless nebula, brought to wanted ones worked out from its raw data (agents/ops/tone.mjs, agents/llm/stretch-plan.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { settleTone, levelsOf } from '../agents/ops/tone.mjs';
import { finishLevels, goalOf, sceneOf, WANTED } from '../agents/llm/stretch-plan.mjs';
import { measureFinish } from '../agents/ops/finish-measure.mjs';
import { GOALS, goalsFor } from '../agents/llm/finish-goals.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const W = 640, H = 480, N = W * H, near = (a, b, part, what) => assert.ok(Math.abs(a - b) <= part * b, `${what}: ${a} instead of ${b}`);
/** Strongest channel over the picture: sky at the left, a slope up to `top` at the right, dark lanes in the sky at `lane` of it. */
const picture = ({ sky = 0.09, top = 0.6, lane = 0.9, border = 0, core = 0, seed = 5, colour = [1, 0.45, 0.4] } = {}) => { const rnd = random(seed), ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0; if (y < border) continue; const t = Math.max(0, (x - 240) / 400), v = t > 0 ? sky + (top - sky) * t ** 1.5 + (core && Math.hypot(x - 580, y - 240) < 40 ? core : 0) : sky * (x < 48 ? lane : 1), c = t > 0 ? colour : [1, 1, 1]; for (let i = 0; i < 3; i++) ch[i][k] = Math.max(1e-5, (t > 0 ? sky + (v - sky) * 1 : v) * (c[i] + (1 - c[i]) * Math.exp(-6 * t)) + 0.0015 * (rnd() - 0.5)); } return { W, H, ch }; };
const WISH = { sky: 0.07, faint: 0.13, middle: 0.27, bright: 0.64, brightest: 0.85, area: 0.6 }, PARTS = ['sky', 'faint', 'middle', 'bright', 'brightest'];

test('sky, bright and brightest parts end at the wanted levels, whichever way they have to go', () => {
  for (const o of [{ top: 0.5, core: 0.15 }, { top: 0.8, sky: 0.055, core: 0.15 }, { top: 0.6, core: 0.3 }]) { const img = picture(o), r = settleTone(img, WISH), l = levelsOf({ W, H, ch: r.ch }, WISH.area); for (const k of ['sky', 'bright', 'brightest']) near(l[k], WISH[k], 0.1, `${JSON.stringify(o)} ${k}`); assert.ok(r.rounds >= 1 && r.rounds <= 3); near(r.after.bright, l.bright, 1e-6, 'told'); assert.ok(l.dark >= 0.8); }
});

/** Red light on top of a grey sky, falling off softly to it. */
const lit = ({ sky, top }) => { const rnd = random(7), ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const t = Math.max(0, (k % W - 240) / 400), v = (top - sky) * t ** 1.5; [1, 0.45, 0.4].forEach((c, i) => { ch[i][k] = sky + v * c + 0.0015 * (rnd() - 0.5); }); } return { W, H, ch }; };
// The dual-band Rosette, 2026-12-26: its faint glow lifted from 0.13 to 0.18 over a sky that went down ended in a hard contour. In the kept ones it stands at 0.13 to 0.14, as the stretch made it.
test('the body rises on one gentle curve: the faint glow keeps its height above the sky, no contour appears round it', () => {
  const img = lit({ top: 0.55, sky: 0.08 }), b = levelsOf(img, WISH.area), r = settleTone(img, { ...WISH, faint: 0.3, middle: 0.5, bright: 0.62 }), a = r.after; near(a.faint - a.sky, b.faint - b.sky, 0.25, 'height of the faint parts');
  const up = (a.middle - a.sky) / (b.middle - b.sky), top = (a.bright - a.sky) / (b.bright - b.sky); assert.ok(up > 0.95 && up < top + 0.03, `${up} ${top}`);
  const h = [b.faint, b.middle, b.bright].map(v => Math.log(v - b.sky)), g = [a.faint, a.middle, a.bright].map(v => Math.log(v - a.sky)); for (const i of [1, 2]) { const steep = (g[i] - g[i - 1]) / (h[i] - h[i - 1]); assert.ok(steep > 0.6 && steep < 1.7, `steepness ${steep}`); }
  const full = settleTone(img, { ...WISH, faint: 0.085, middle: 0.12, bright: b.bright }).after, s = Math.log((full.bright - full.sky) / (full.middle - full.sky)) / Math.log((b.bright - b.sky) / (b.middle - b.sky)); assert.ok(full.middle < b.middle - 0.02, `a body fuller than wanted comes down: ${full.middle} from ${b.middle}`); assert.ok(s < 1.75, `but not so far that it is cut out: ${s}`);
});

test('colour stays as it is, and what was brighter stays brighter', () => {
  const img = picture(), r = settleTone(img, WISH), a = measureFinish(img).hydrogen, b = measureFinish({ W, H, ch: r.ch }).hydrogen; assert.ok(Math.abs(a.hue - b.hue) < 1); for (let k = 40 * W; k < N; k += 997) { const s = i => { const c = i.map(x => x[k]); return (Math.max(...c) - Math.min(...c)) / Math.max(...c); }; assert.ok(Math.abs(s(img.ch) - s(r.ch)) < 0.001); }
  let last = 0; for (let x = 250; x < 640; x += 10) { let s = 0; for (let y = 60; y < 420; y++) s += r.ch[0][y * W + x]; assert.ok(s >= last, `at ${x}`); last = s; }
});

test('dark lanes are not cut out in black, a black border stays black', () => {
  const r = settleTone(picture({ lane: 0.6 }), WISH); assert.ok(r.before.dark < 0.7); assert.ok(r.after.dark >= 0.78, `darkest ${r.after.dark}`);
  const b = settleTone(picture({ border: 64 }), WISH); for (const a of b.ch) assert.ok(a.subarray(0, 64 * W).every(v => v === 0)); near(b.after.sky, WISH.sky, 0.1, 'sky'); assert.ok(b.ch[0].every(v => Number.isFinite(v) && v >= 0 && v <= 1));
});

test('no part is lifted more than two and a half times, and without a wish for the body only sky and top move', () => {
  const dim = settleTone(picture({ top: 0.2 }), WISH); assert.ok(dim.after.brightest <= 2.55 * dim.before.brightest); assert.ok(dim.after.brightest > dim.before.brightest);
  const img = picture({ top: 0.99, core: 0.01 }), r = settleTone(img, { sky: 0.07, brightest: 0.85 }); near(r.after.sky, 0.07, 0.1, 'sky'); near(r.after.brightest, 0.85, 0.1, 'top'); assert.ok(r.after.middle > r.after.faint && r.after.bright > r.after.middle);
  const flat = { W, H, ch: [0, 1, 2].map(() => new Float32Array(N).fill(0.08)) }, f = settleTone(flat, WISH); near(f.after.sky, 0.07, 0.1, 'sky without an object');
});

test('the wanted levels: sky, bright and brightest from the goals, the body from the raw data', () => {
  const raw = (top, core) => sceneOf(Array.from({ length: 2400 }, (_, i) => { const t = Math.max(0, i / 2400 - 0.4) / 0.6, v = 0.001 + 0.004 * top * t ** 2 + (i > 2370 ? core : 0); return [1.4 * v, v, 0.9 * v, 3e-5, 3e-5]; })), goals = goalsFor({ target: { classification: 'emission_nebula' } }, 'ghs-middle');
  const cored = raw(1, 0.02), l = finishLevels(cored, 'ghs-middle', goals); assert.deepEqual([l.sky, l.bright, l.brightest], [goals.sky, goals.bright, goals.brightest]); assert.equal(l.area, cored.area); assert.ok(l.sky < l.faint && l.faint < l.middle && l.middle < l.bright);
  const shell = finishLevels(raw(1, 0), 'ghs-middle', goals); assert.ok(shell.brightest < goals.brightest - 0.04, `a nebula without a core is not forced up: ${shell.brightest}`); assert.ok(finishLevels(cored, 'ghs-bold', goalsFor({ target: { classification: 'emission_nebula' } }, 'ghs-bold')).bright > l.bright);
  assert.deepEqual(goalOf(cored, 'ghs-middle', { nebula: true }).bright, WANTED.nebula['ghs-middle'].bright, 'the stretch itself aims where it did'); assert.ok(GOALS.remnant);
});
