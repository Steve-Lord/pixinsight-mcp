// The levels of a finished starless nebula, brought to wanted ones worked out from its raw data (agents/ops/tone.mjs, agents/llm/stretch-plan.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { brightGoal, easeTop, settleTone, levelsOf } from '../agents/ops/tone.mjs';
import { checkFinish } from '../agents/ops/finish-check.mjs';
import { FINISHED, finishLevels, goalOf, sceneOf, vivid, WANTED } from '../agents/llm/stretch-plan.mjs';
import { measureFinish } from '../agents/ops/finish-measure.mjs';
import { goalsFor, wantedLevels } from '../agents/llm/finish-goals.mjs';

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
// The Rosette in colour, 2026-12-27: its body was fuller than wanted, and with it the wisps round it lost half their height. They are what makes the nebula large.
// But only what is clear of the noise in the raw data: round the Crescent (0.8 times the noise) the same rule brought up the patches of the sky.
test('a body fuller than wanted comes down, the faint wisps round it stay where the stretch put them', () => {
  const img = lit({ top: 0.55, sky: 0.08 }), b = levelsOf(img, WISH.area), r = settleTone(img, { ...WISH, sky: b.sky, faint: b.sky + 0.4 * (b.faint - b.sky), middle: b.sky + 0.8 * (b.middle - b.sky), bright: b.bright, clear: 1 }), a = r.after, mean = (ch, x) => { let s = 0; for (let y = 0; y < H; y++) for (let i = -6; i <= 6; i++) s += ch[0][y * W + x + i]; return s / H / 13; };
  assert.ok(a.middle < b.middle - 0.02, `middle ${a.middle} from ${b.middle}`); near(a.faint - a.sky, b.faint - b.sky, 0.08, 'height of the faint parts');
  for (const x of [280, 300, 320]) near(mean(r.ch, x) - a.sky, mean(img.ch, x) - b.sky, 0.12, `wisp at ${x}`);
  let last = 0; for (let x = 260; x < 630; x += 10) { const v = mean(r.ch, x); assert.ok(v > last + 0.0015, `flat at ${x}: ${v} after ${last}`); last = v; }
  const noise = settleTone(img, { ...WISH, sky: b.sky, faint: b.sky + 0.4 * (b.faint - b.sky), middle: b.sky + 0.8 * (b.middle - b.sky), bright: b.bright, clear: 0 }).after; assert.ok(noise.faint - noise.sky < 0.6 * (b.faint - b.sky), `hardly above the noise: ${noise.faint} from ${b.faint}`);
  const at = part => { const s = raw({}), o = finishLevels({ ...s, parts: [s.sky + part * s.sigma, ...s.parts.slice(1)] }, SEE, GOAL); return o.clear; }; assert.deepEqual([at(0.8), at(3.2)], [0, 1]); assert.ok(at(2) > 0.3 && at(2) < 0.7, `${at(2)}`);
});

// IC 1396, 2026-12-27: its faint gas lies at 1.3 to 2 times the noise of a single block but far above the unevenness of its sky, and lost a third of the height the stretch had given it ("faint gas is being suppressed").
test('gas that stands clear of the unevenness of the sky keeps the height the stretch gave it, also where a single block is hardly above the noise', () => {
  const s = raw({}), at = (part, patches) => { const o = finishLevels({ ...s, uneven: patches * s.sigma, parts: [s.sky + part * s.sigma, s.sky + part * s.sigma, ...s.parts.slice(2)] }, SEE, GOAL); return [o.clear, o.clearMiddle]; };
  assert.deepEqual(at(0.8, 0.4), [0, 0], 'patches of the sky'); assert.deepEqual(at(1.5, 0.25), [1, 1]); assert.deepEqual(at(3.2, 0), [1, 1], 'unevenness not known'); const [half] = at(1, 0.25); assert.ok(half > 0.3 && half < 0.7, `${half}`);
  const n = (s.parts[2] - s.sky) / 2.9, thin = finishLevels({ ...s, sigma: n, parts: [s.sky + 1.3 * n, s.sky + 1.9 * n, ...s.parts.slice(2)] }, SEE, GOAL); assert.ok(thin.body > thin.middle + 0.01, `${thin.body} ${thin.middle}`);
  const img = lit({ top: 0.55, sky: 0.08 }), b = levelsOf(img, WISH.area), low = { ...WISH, sky: b.sky, faint: b.sky + 0.4 * (b.faint - b.sky), middle: b.sky + 0.5 * (b.middle - b.sky), bright: b.bright, clear: 1 }, h = l => (l.middle - l.sky) / (b.middle - b.sky);
  const doubt = h(settleTone(img, { ...low, clearMiddle: 0 }).after), sure = h(settleTone(img, { ...low, clearMiddle: 1, body: 0.9 }).after), full = h(settleTone(img, { ...low, clearMiddle: 1, body: b.sky + 0.7 * (b.middle - b.sky) }).after);
  assert.ok(sure > 0.95, `clear gas ${sure}`); assert.ok(doubt < 0.8, `doubtful gas ${doubt}`); assert.ok(full > doubt && full > 0.78 && full < 0.92, `clear, but a body fuller than wanted comes half of the way: ${full}`);
  const up = settleTone(img, { ...low, bright: b.bright + 0.12, brightest: 0.9, clearMiddle: 1, body: 0.9 }).after; assert.ok(h(up) > 0.93 && h(up) < 1.05, `it keeps its height, it does not rise with the bright parts, or they no longer stand out: ${h(up)}`);
});
// The Eastern Veil, 2026-12-27: its bright threads came down from 0.79 to 0.62, and the red gas beside them lost as much of its height (59 to 70 % were left).
test('where bright parts come down, the gas between them and the sky keeps its height', () => {
  const img = lit({ top: 1.05, sky: 0.07 }); for (const a of img.ch) for (let k = 0; k < N; k++) a[k] = Math.min(a[k], 0.9); const b = levelsOf(img, 0.6), r = settleTone(img, { sky: b.sky, faint: b.faint, middle: b.middle, bright: 0.62, brightest: 0.85, area: 0.6, clear: 1, clearMiddle: 1, body: 0.9 });
  const mean = (ch, x) => { let s = 0; for (let y = 0; y < H; y++) for (let i = -3; i <= 3; i++) s += ch[0][y * W + x + i]; return s / H / 7; }; assert.ok(b.bright > 0.75, `bright ${b.bright}`); near(r.after.bright, 0.62, 0.06, 'bright');
  let last = 0; for (let x = 270; x < 630; x += 10) { const was = mean(img.ch, x) - b.sky, v = mean(r.ch, x) - r.after.sky; if (was > 0.03 && was < 0.2) assert.ok(v > 0.92 * was, `at ${x}: ${v} of ${was}`); if (was < 0.8) assert.ok(v > last, `rising at ${x}`); last = v; }
});

test('colour stays as it is, and what was brighter stays brighter', () => {
  const img = picture(), r = settleTone(img, WISH), a = measureFinish(img).hydrogen, b = measureFinish({ W, H, ch: r.ch }).hydrogen; assert.ok(Math.abs(a.hue - b.hue) < 1); for (let k = 40 * W; k < N; k += 997) { const s = i => { const c = i.map(x => x[k]); return (Math.max(...c) - Math.min(...c)) / Math.max(...c); }; assert.ok(Math.abs(s(img.ch) - s(r.ch)) < 0.001); }
  let last = 0; for (let x = 250; x < 640; x += 10) { let s = 0; for (let y = 60; y < 420; y++) s += r.ch[0][y * W + x]; assert.ok(s >= last, `at ${x}`); last = s; }
});

test('dark lanes are not cut out in black, a black border stays black', () => {
  const r = settleTone(picture({ lane: 0.6 }), WISH); assert.ok(r.before.dark < 0.7); assert.ok(r.after.dark >= 0.78, `darkest ${r.after.dark}`);
  const b = settleTone(picture({ border: 64 }), WISH); for (const a of b.ch) assert.ok(a.subarray(0, 64 * W).every(v => v === 0)); near(b.after.sky, WISH.sky, 0.1, 'sky'); assert.ok(b.ch[0].every(v => Number.isFinite(v) && v >= 0 && v <= 1));
});

// Measured 2026-12-26: rims a few pixels wide, unseen by block medians, ended at 0.953 in IC 1805 and M42; above 0.95 counts as burnt. The gain
// follows the soft surroundings, so a thin rim in a lifted place went to 1 and was cut off flat.
test('thin rims brighter than every block stay below what counts as burnt and keep their order', () => {
  const rim = (img, y, v) => { for (let x = 500; x < 560; x++) for (let d = 0; d < 3; d++) img.ch.forEach((c, i) => { c[(y + d) * W + x] = v * [1, 0.45, 0.4][i]; }); };
  for (const brightest of [0.80, 0.86, 0.90]) {
    const img = picture({ top: 0.55 }); rim(img, 120, 1); rim(img, 300, 0.9); const r = settleTone(img, { ...WISH, brightest }), k = y => y * W + 530, [full, less] = [121, 301].map(y => r.ch[0][k(y)]), hue = y => r.ch[1][k(y)] / r.ch[0][k(y)];
    assert.ok(full <= 0.931, `${brightest}: ${full}`); assert.ok(full > 0.8 && less < full - 0.003, `${brightest}: ${less} ${full}`); near(hue(121), 0.45, 0.01, 'its colour');
    const again = settleTone({ ...img, ch: r.ch }, { ...WISH, brightest }); near(again.ch[0][k(121)], full, 0.03, 'a second time it stays'); assert.equal(easeTop(r.ch, brightest), r.ch, 'what was eased needs no more');
  }
});

// IC 1396, 2026-12-27: its bright bar came out as one flat red patch. The curve ended at the brightest 0.5 % and pressed everything above it together, although there was room up to 0.9.
test('the very brightest parts keep their structure where there is room for it', () => {
  const img = picture({ top: 0.5 }), at = (ch, y) => { let s = 0; for (let x = 570; x < 590; x++) s += ch[0][y * W + x]; return s / 20; }; for (let y = 180; y < 300; y++) for (let x = 560; x < 600; x++) img.ch.forEach((c, i) => { c[y * W + x] = (0.6 + 0.2 * (y - 180) / 120) * [1, 0.45, 0.4][i]; });
  const b = levelsOf(img, WISH.area), r = settleTone(img, { ...WISH, sky: b.sky, bright: b.bright + 0.1, brightest: b.brightest + 0.1 }), spread = ch => (at(ch, 292) - at(ch, 188)) / at(ch, 240); assert.ok(spread(r.ch) > 0.75 * spread(img.ch), `spread ${spread(r.ch)} from ${spread(img.ch)}`);
  assert.ok(r.ch[0].every(v => v < 0.935)); near(r.after.brightest, b.brightest + 0.1, 0.04, 'the level itself is reached');
});

// Below Merope, 2026-12-27: the blocks put the top of the picture at 0.88, but the blue of its brightest cloud went on to 0.96. Everything above the top was pressed into what was left up to 0.93, and the streaks of the cloud became one flat patch.
test('dust: up to its real top, streaks finer than the blocks included, the brightest cloud keeps its structure', () => {
  const blue = [0.45, 0.7, 1], img = picture({ top: 0.8, colour: blue }); for (let y = 180; y < 268; y++) for (let x = 540; x < 604; x++) { const inside = y >= 200 && y < 248 && x >= 560 && x < 584, v = inside ? 0.9 + 0.06 * Math.sin((x - 560) / 4 * Math.PI) : 0.84; blue.forEach((c, i) => { img.ch[i][y * W + x] = v * c; }); }
  const b = levelsOf(img, WISH.area), aim = { ...WISH, sky: b.sky, faint: b.faint, middle: b.middle, bright: b.bright - 0.05, brightest: 0.86, clear: 1, clearMiddle: 1, body: 0.9 }, of = (ch, x) => { let s = 0; for (let y = 206; y < 242; y++) s += ch[2][y * W + x]; return s / 36; };
  const spread = ch => 1 - of(ch, 574) / of(ch, 570), r = settleTone(img, { ...aim, open: true }), plain = settleTone(img, aim);
  assert.ok(b.top < 0.93, `the blocks do not see the streaks: ${b.top}`); assert.ok(spread(plain.ch) < 0.65 * spread(img.ch), `the fault: ${spread(plain.ch)}`); assert.ok(spread(r.ch) > 0.85 * spread(img.ch), `spread ${spread(r.ch)} from ${spread(img.ch)}`);
  assert.ok(r.after.brightest <= 0.87 && r.after.brightest > r.after.bright + 0.06, `${r.after.bright} ${r.after.brightest}`); near(r.after.bright, aim.bright, 0.04, 'bright'); assert.ok(r.ch[2].every(v => v < 0.935));
  const c = checkFinish({ W, H, ch: r.ch }, goalsFor({ target: { classification: 'reflection_nebula' } }), { ...aim, open: true }); assert.ok(!c.off.some(o => o.what === 'brightest') && !c.done.includes('tone'), JSON.stringify([c.off, c.done])); assert.ok(spread(c.ch) > 0.95 * spread(r.ch), 'the last check leaves it');
});
// M45 of 2013, the same day: its very top lies at Maia. One even slope up to there took the light of the cloud below Merope, which lies lower; so the curve is steeper below the brightest parts, but above them never flat.
test('dust: the brightest parts give up no more light than the structure above them needs', () => {
  const blue = [0.45, 0.7, 1], img = picture({ top: 0.8, colour: blue }); for (let y = 180; y < 268; y++) for (let x = 540; x < 604; x++) blue.forEach((c, i) => { img.ch[i][y * W + x] = 0.84 * c; }); for (let y = 215; y < 231; y++) for (let x = 565; x < 581; x++) blue.forEach((c, i) => { img.ch[i][y * W + x] = 0.95 * c; });
  const b = levelsOf(img, WISH.area), a = settleTone(img, { ...WISH, sky: b.sky, faint: b.faint, middle: b.middle, bright: b.bright - 0.12, brightest: 0.86, clear: 1, clearMiddle: 1, body: 0.9, open: true }).after, straight = a.bright + (0.9 - a.bright) * (b.brightest - b.bright) / (0.95 - b.bright);
  assert.ok(a.brightest > straight + 0.03, `${a.brightest}, on one even slope ${straight}`); assert.ok(a.brightest < 0.83, `room for what lies above: ${a.brightest}`);
});
test('dust whose top is low is not lifted to white: no steeper above its bright parts than up to the wanted brightest', () => {
  const img = picture({ top: 0.5, colour: [0.45, 0.7, 1] }), b = levelsOf(img, WISH.area), r = settleTone(img, { ...WISH, sky: b.sky, bright: b.bright, brightest: b.brightest, clear: 1, clearMiddle: 1, body: 0.9, open: true }); near(r.after.brightest, b.brightest, 0.03, 'brightest'); near(r.after.top, b.top, 0.04, 'top');
});
// The rim of the Crescent, 2026-12-28: hydrogen has threads finer than the blocks as well. The curve ended below them and pressed 42 % of the rim into 0.84 to 0.93.
test('the curve goes on to the real top of every nebula whose levels are worked out; a Milky Way field has its own', () => {
  const s = raw({ power: 1.6 }), of = (classification, more = {}) => wantedLevels({ target: { classification }, dataDescription: { workflow: 'RGB', channels: {} }, processingProfile: {}, _tournament: { scenes: { rgb: s } }, ...more }); for (const c of ['reflection_nebula', 'emission_nebula', 'supernova_remnant']) assert.equal(of(c).open, true, c);
  assert.ok(!('open' in of('emission_nebula', { _tournament: {} })), 'nothing measured'); assert.ok(!('open' in of('milky_way', { _milkyWay: { file: '/maps' } })));
});
test('a picture that comes in with pixels at full scale still gets its levels', () => {
  const img = picture({ top: 0.7, core: 0.15 }); for (let y = 200; y < 216; y++) for (let x = 560; x < 576; x++) for (const c of img.ch) c[y * W + x] = 1; const b = levelsOf(img, WISH.area), r = settleTone(img, { ...WISH, sky: b.sky, bright: b.bright - 0.15, brightest: b.brightest - 0.12, clear: 1, clearMiddle: 1, body: 0.9, open: true });
  assert.ok(r.rounds >= 1, 'no curve at all'); near(r.after.bright, b.bright - 0.15, 0.05, 'bright'); assert.ok(r.ch.every(c => c.every(v => Number.isFinite(v) && v <= 0.95)));
});

// M42, 2026-12-27: its core is a thousand times brighter than its outer gas, so the curve ran into its limit and asked for less light than the stretch
// had given without harm. All gas came down with it, and the bold picture became a copy of the middle one. A limit is not a wish.
test('where only the limit of the curve keeps the bright parts from what an eye wants, what the stretch gave them stays', () => {
  const usual = finishLevels(raw({ power: 1.6 }), SEE, GOAL), extreme = finishLevels(raw({ core: 0.9 }), SEE, GOAL); assert.equal(usual.glow, usual.bright); near(extreme.glow, GOAL.sky + (extreme.brightest - GOAL.sky) * FINISHED[SEE].glow, 0.01, 'the wish'); assert.ok(extreme.bright < extreme.glow - 0.1, `${extreme.bright} ${extreme.glow}`);
  const img = picture({ top: 0.7, core: 0.1 }), b = levelsOf(img, WISH.area), of = o => settleTone(img, { ...WISH, sky: b.sky, bright: b.bright - 0.1, ...o }).after; near(of({ glow: b.bright + 0.05 }).bright, b.bright, 0.03, 'stays'); near(of({ glow: b.bright - 0.04 }).bright, b.bright - 0.04, 0.03, 'no more than the wish'); near(of({}).bright, b.bright - 0.1, 0.03, 'without a wish the level holds');
  near(settleTone(img, { ...WISH, bright: b.bright + 0.06, glow: b.bright + 0.12 }).after.bright, b.bright + 0.06, 0.03, 'what is darker rises to the level, not to the wish'); assert.equal(brightGoal(0.6, { bright: 0.5, glow: 0.7 }), 0.6); assert.equal(brightGoal(0.6, { sky: 0.07 }), undefined);
  const wanted = { ...WISH, sky: b.sky, bright: b.bright - 0.12, brightest: b.brightest }, off = w => checkFinish(img, GOAL, w).off.map(o => o.what); assert.ok(!off({ ...wanted, glow: b.bright + 0.05 }).includes('bright')); near(checkFinish(img, GOAL, { ...wanted, glow: b.bright + 0.05 }).after.bright, b.bright, 0.03, 'the last check leaves it too');
});

test('no part is lifted more than two and a half times, and without a wish for the body only sky and top move', () => {
  const dim = settleTone(picture({ top: 0.2 }), WISH); assert.ok(dim.after.brightest <= 2.55 * dim.before.brightest); assert.ok(dim.after.brightest > dim.before.brightest);
  const img = picture({ top: 0.99, core: 0.01 }), r = settleTone(img, { sky: 0.07, brightest: 0.85 }); near(r.after.sky, 0.07, 0.1, 'sky'); near(r.after.brightest, 0.85, 0.1, 'top'); assert.ok(r.after.middle > r.after.faint && r.after.bright > r.after.middle);
  const flat = { W, H, ch: [0, 1, 2].map(() => new Float32Array(N).fill(0.08)) }, f = settleTone(flat, WISH); near(f.after.sky, 0.07, 0.1, 'sky without an object');
});

/** Raw blocks: 40 % sky, then light rising to `top` as a power, a core on the last ones; `c` the colour, noise small. */
const raw = ({ power = 2, core = 0, c = [1.4, 1, 0.9], noise = 3e-6 } = {}) => sceneOf(Array.from({ length: 2400 }, (_, i) => { const t = Math.max(0, i / 2400 - 0.4) / 0.6, v = 0.004 * t ** power + (i > 2370 ? core : 0); return [...c.map(x => 0.001 + v * x), noise, noise]; })), GOAL = goalsFor({ target: { classification: 'emission_nebula' } }), SEE = 'ghs-middle';

test('the wanted levels come from the raw data: a shell without a core stays nearly in proportion, a glaring core is pressed together', () => {
  const shell = raw({ power: 1.6 }), l = finishLevels(shell, SEE, GOAL), core = finishLevels(raw({ core: 0.06 }), SEE, GOAL); assert.ok(l.power > 0.8 && core.power < 0.5, `${l.power} ${core.power}`); assert.equal(finishLevels(raw({ core: 0.9 }), 'ghs-bold', GOAL).power, 0.25, 'an extreme core: no fuller than this'); assert.equal(l.sky, GOAL.sky); assert.equal(l.area, shell.area);
  for (const s of [l, core]) assert.ok(s.sky < s.faint && s.faint < s.middle && s.middle < s.bright && s.bright < s.brightest); const share = (shell.parts[2] - shell.sky) / (shell.parts[3] - shell.sky), now = (l.bright - l.sky) / (l.brightest - l.sky); assert.ok(Math.abs(now - share) < 0.12, 'bright parts keep their place');
  const [calm, , bold] = ['ghs-calm', SEE, 'ghs-bold'].map(k => finishLevels(raw({ core: 0.02 }), k, GOAL)); assert.ok(bold.middle > calm.middle && bold.bright > calm.bright && bold.brightest > calm.brightest);
});

test('wide bright areas of pale red are not driven into pink; strong red and a real core may go to the top', () => {
  const pale = finishLevels(raw({ power: 1, c: [1, 0.6, 0.6] }), SEE, GOAL), strong = finishLevels(raw({ power: 1, c: [1, 0.15, 0.15] }), SEE, GOAL), core = finishLevels(raw({ core: 0.06, c: [1, 0.6, 0.6] }), SEE, GOAL);
  assert.ok(pale.brightest < 0.65, `${pale.brightest}`); assert.ok(strong.brightest > pale.brightest + 0.1); assert.equal(core.brightest, FINISHED[SEE].brightest);
});

// Dual-band Rosette, 2026-12-26: Ha and OIII are both bright round its cavity; at the top level the wide ring glared nearly white.
test('in a single narrowband channel wide bright areas without a core end where bright parts glow, a core at the top', () => {
  const mono = o => sceneOf(Array.from({ length: 2400 }, (_, i) => { const t = Math.max(0, i / 2400 - 0.4) / 0.6; return [0.001 + 0.004 * t ** 1.2 + (i > 2370 ? o : 0), 3e-6, 3e-6]; })); for (const look of ['ghs-calm', SEE, 'ghs-bold']) assert.ok(Math.abs(finishLevels(mono(0), look, GOAL).brightest - FINISHED[look].glow) < 0.03, `${look} ${finishLevels(mono(0), look, GOAL).brightest}`);
  assert.equal(finishLevels(mono(0.06), SEE, GOAL).brightest, FINISHED[SEE].brightest);
});

test('what hardly stands out from the noise is not lifted like a real glow, in thin filaments it is', () => {
  const quiet = finishLevels(raw({}), SEE, GOAL), noisy = finishLevels(raw({ noise: 7e-4 }), SEE, GOAL); assert.ok(noisy.middle < quiet.middle - 0.02, `${noisy.middle} ${quiet.middle}`); assert.ok(finishLevels(raw({ noise: 7e-4 }), SEE, GOAL, { proportional: true }).middle > noisy.middle);
});

test('the raw data say how strong the colours are: hydrogen, teal, and the whole body', () => {
  const red = raw({ c: [1, 0.4, 0.35] }).colour, blue = raw({ c: [0.4, 0.8, 1] }).colour; assert.ok(Math.abs(red.red.strength - 0.65) < 0.02 && red.red.share > 0.95, JSON.stringify(red)); assert.equal(red.teal, null); assert.ok(Math.abs(red.all.strength - 0.65) < 0.02);
  assert.equal(blue.red, null); assert.ok(Math.abs(blue.teal.strength - 0.6) < 0.02); assert.ok(vivid(0.3) / 0.3 > vivid(0.7) / 0.7 && vivid(0.7) > vivid(0.3));
  const cored = raw({ core: 0.02 }); assert.equal(goalOf(cored, SEE, { nebula: true }).bright, WANTED.nebula[SEE].bright, 'the stretch itself aims where it did');
});

test('where the sky is uneven, faint places do not count for the colour of the raw data: their colour is that of the sky', () => {
  const stains = [[1, -0.297, 0], [-1, 0.297, 0], [0, -0.101, 1], [0, 0.101, -1]];   // coloured, but no brighter or darker
  const scene = much => sceneOf(Array.from({ length: 2400 }, (_, i) => { const t = Math.max(0, i / 2400 - 0.4) / 0.6, v = 0.004 * t ** 2; return [...[1, 0.7, 0.7].map((c, k) => 0.001 + v * c + much * stains[i % 4][k]), 3e-6, 1e-6]; })).colour.all.strength;
  const even = scene(0), uneven = scene(3e-4); assert.ok(Math.abs(even - 0.3) < 0.02, `${even}`); assert.ok(uneven < even + 0.15, `${uneven} instead of ${even}`);
});
