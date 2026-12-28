// The stretch planner: wanted levels in, black point and GHS passes out. Pure arithmetic on block tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { steepestFor } from '../agents/llm/finish-goals.mjs';
import { LOOKS, WANTED, goalOf, patchesBeside, GRAIN, sceneOf, tableOf, planStretch, chooseCleaning, needsCleaning, whyNot, curveOf, paler, steepness, STEEP, STEEP_DUST, STEEP_GALAXY } from '../agents/llm/stretch-plan.mjs';

/** Blocks of a made-up picture: [r, g, b, spread, grain] per block. `bright` scales the raw data, `red` colours the object. */
function field({ n = 3000, sky = 0.0005, bright = 1, noise = 0.06, share = 0.4, reach = 3, red = 0.5, mono = false, tint = [0, 0, 0] } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const u = (i * 0.6180339887) % 1, w = ((i * 0.7548776662) % 1 - 0.5) * 0.3 * noise, obj = i < n * share ? sky * (0.15 + reach * (0.02 * u + 0.3 * u ** 4 + 0.7 * u ** 20)) : 0;   // many faint blocks, few bright ones, as in a nebula
   
    const L = (sky * (1 + w) + obj) * bright, c = obj * bright * red, s = sky * noise * bright, g = 0.3 * s * Math.sqrt(L / (sky * bright));
    rows.push(mono ? [L, s, g] : [L + c + tint[0] * bright, L - c * 0.25 + tint[1] * bright, L - c * 0.47 + tint[2] * bright, s, g]);
  }
  return rows;
}
const made = (o, look = 'ghs-middle', kind = 'nebula') => { const rows = field(o), scene = sceneOf(rows); return { scene, plan: planStretch(scene, tableOf(rows, scene), goalOf(scene, look, { nebula: kind === 'nebula' }), { nebula: kind === 'nebula' }) }; };
const near = (a, b, f) => a > b / f && a < b * f;

test('raw data of very different brightness end at the same wanted levels', () => {
  for (const bright of [1, 6, 36]) {
    const { plan, scene } = made({ bright }), g = goalOf(scene, 'ghs-middle', { nebula: true });
    assert.ok(near(plan.levels.sky, g.sky, 1.12), `sky ${plan.levels.sky} at x${bright}`); assert.ok(near(plan.levels.bright, g.bright, 1.2), `bright ${plan.levels.bright} at x${bright}`); assert.ok(near(plan.levels.brightest, g.brightest, 1.2), `brightest ${plan.levels.brightest} at x${bright}`);
    assert.ok(plan.passes.length >= 1 && plan.passes.length <= 3); for (const p of plan.passes) assert.ok(p.HP > p.SP && p.SP > 0 && p.HP <= 1 && p.D > 0 && Number.isFinite(p.b));
  }
});

test('the three versions rise in brightness, in nebulae and galaxies', () => {
  assert.deepEqual(LOOKS, ['ghs-calm', 'ghs-middle', 'ghs-bold']);
  for (const kind of ['nebula', 'galaxy']) { const b = LOOKS.map(l => made({}, l, kind).plan.levels.bright); assert.ok(b[0] * 1.08 < b[1] && b[1] * 1.08 < b[2], `${kind} ${b}`); }
});

test('the strongest colour sets the level: a red nebula is not driven into full red', () => {
  const { scene, plan } = made({ red: 1.6 }, 'ghs-bold'), rows = field({ red: 1.6 }), y = curveOf(plan);
  assert.ok(plan.levels.brightest < 0.88); assert.ok(plan.full < 0.004);
  const top = Math.max(...rows.map(r => 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2])); assert.ok(y(top) < plan.levels.brightest, 'the brightness itself stays well below the red'); assert.ok(scene.area > 0.3);
});

test('grain: noisy data are not pulled up as far, and cleaned data reach further', () => {
  const rows = field({ noise: 0.2, reach: 1.5 }), scene = sceneOf(rows), clean = rows.map(r => [...r.slice(0, 4), r[4] * 0.15]), o = { nebula: true }, g = goalOf(scene, 'ghs-bold', o);
  const raw = planStretch(scene, tableOf(rows, scene), g, o), smooth = planStretch(scene, tableOf(clean, scene), g, o);
  assert.ok(raw.grain < GRAIN * 2, `grain ${raw.grain}`); assert.ok(smooth.cost < raw.cost); assert.ok(smooth.grain < GRAIN * 1.2);
});

// IC1396, 2026-12-23: the bold version cut its dark lanes out in black. In the user's 13 pictures the darkest 2 % keep 79-97 % of the sky level.
test('dark lanes stay dark sky, they are not cut out in black', () => {
  const rows = field({ reach: 0.45, noise: 0.03, red: 0.3 }).map((r, i) => (i % 20 === 19 ? [...r.slice(0, 3).map(x => x * 0.93), r[3], r[4]] : r)), scene = sceneOf(rows), table = tableOf(rows, scene), o = { nebula: true };
  for (const look of LOOKS) { const p = planStretch(scene, table, goalOf(scene, look, o), o); assert.ok(p.dark > 0.7, `${look}: ${p.dark}`); assert.ok(p.levels.bright > 0.36, `${look} still reaches ${p.levels.bright}`); }
});

test('the same data give the same plan', () => { assert.deepEqual(made({}).plan, made({}).plan); });

test('one channel (narrowband, L): no colour, the same wanted levels', () => {
  const { scene, plan } = made({ mono: true }); assert.equal(scene.mono, true); assert.deepEqual(scene.shift, [0]); assert.ok(near(plan.levels.bright, WANTED.nebula['ghs-middle'].bright, 1.2));
});

test('a coloured sky is evened out: the offsets keep the brightness', () => {
  const s = sceneOf(field({ tint: [0.0001, 0, -0.00004] })), t = s.shift; assert.ok(near(t[0] - t[1], 0.0001, 1.1), `${t}`); assert.ok(near(t[1] - t[2], 0.00004, 1.1));
  assert.ok(Math.abs(0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2]) < 1e-9);
});

test('cleaning: none when the wanted levels are reached, else the weakest that does about as well', () => {
  const t = (...c) => c.map((cost, i) => ({ clean: [0, 0.6, 0.9][i], cost }));
  assert.equal(chooseCleaning(t(0.015)).clean, 0); assert.equal(chooseCleaning(t(0.5, 0.1, 0.095)).clean, 0.6); assert.equal(chooseCleaning(t(0.5, 0.3, 0.1)).clean, 0.9); assert.equal(chooseCleaning(t(0.10, 0.09, 0.095)).clean, 0);
  assert.equal(chooseCleaning(t(0.297, 0.023, 0.013)).clean, 0.6, 'the Bubble: 0.023 is as good as reached; 90 % made it look like plastic');
  assert.deepEqual([needsCleaning({ cost: 0.01, grain: 0.02 }), needsCleaning({ cost: 0.3, grain: 0.018 }), needsCleaning({ cost: 0.3, grain: 0.014 }), needsCleaning({ cost: 0.3, grain: 0.004 })], [false, true, true, false], 'the search stops short of the grain limit: 0.014 is held back too (Bubble, bold version, 2026-12-23)');
  assert.equal(needsCleaning({ cost: 0.077, grain: 0.0092 }), false, 'M8, bold version, 2026-12-24: little grain; cleaned, the curve only lifted the patches in its sky');
});

test('versions that are not made, and why', () => {
  const g = { ...WANTED.nebula['ghs-bold'], faint: 0.17, middle: 0.32 }, ok = { levels: { sky: 0.074, faint: 0.17, middle: 0.3, bright: 0.63, brightest: 0.8 }, grain: 0.01, full: 0 }, w = (more, o = {}) => whyNot({ ...ok, ...more, levels: { ...ok.levels, ...more.levels } }, g, { nebula: true, ...o });
  const is = (r, kind, text) => { assert.equal(r?.kind, kind); assert.match(r.text, text); };
  assert.equal(w({}), null); is(w({ levels: { sky: 0.12 } }), 'sky', /0\.120/); is(w({ levels: { bright: 0.3 } }), 'dim', /too dim/); is(w({ grain: 0.05 }), 'grain', /grain/);
  is(w({ levels: { brightest: 0.93 } }), 'burnt', /burnt out/); is(w({ full: 0.01 }), 'burnt', /burnt out/); assert.equal(w({ levels: { brightest: 0.93 } }, { nebula: false }), null, 'a galaxy core may be bright');
  is(w({ dark: 0.4 }), 'cut', /cut out in black/); assert.equal(w({ dark: 0.8 }), null);
  const like = (bright, middle) => ({ others: [{ ...ok.levels, bright, middle }] });
  is(w({}, like(0.6, 0.29)), 'same', /same as/); assert.equal(w({}, like(0.5, 0.29)), null); assert.equal(w({}, like(0.6, 0.22)), null, 'the body may differ while the bright parts are the same');
});

test('data without an object, or empty data, are refused with a reason', () => {
  assert.throws(() => sceneOf([]), /no usable blocks/); assert.throws(() => sceneOf(field({ share: 0 })), /no object/);
});

// The user's own pictures against their raw data (13 targets, 2026-12-23): the body sits where it sits between sky and bright parts in
// the data, lifted where the object stands out strongly, held back where it hardly does. One number for all left the Rosette thin.
test('how bright the body gets comes from the data', () => {
  const scene = (noise, faint, middle, bright) => ({ sky: 0.001, sigma: 0.001 * (bright - 1) / noise, parts: [faint, middle, bright, bright * 1.4].map(x => 0.001 * x) }), at = (s, look = 'ghs-middle', nebula = true) => { const g = goalOf(s, look, { nebula }); return [(g.faint - g.sky) / (g.bright - g.sky), (g.middle - g.sky) / (g.bright - g.sky)]; };
  const rosette = scene(27, 1.23, 1.80, 2.93), crescent = scene(3, 1.04, 1.05, 1.13), ngc281 = scene(9, 1.03, 1.05, 1.45), m33 = scene(21, 1.08, 1.20, 2.30);
  assert.ok(Math.abs(at(rosette)[1] - 0.547) < 0.05, `Rosette ${at(rosette)[1]}`); assert.ok(at(crescent)[1] < 0.15 && at(crescent)[1] > 0.05, 'the user shows it at 0.05'); assert.ok(at(ngc281)[1] < 0.15); assert.ok(Math.abs(at(m33, 'ghs-middle', false)[1] - 0.189) < 0.04);
  for (const s of [rosette, crescent, ngc281, m33]) { const [c, m, b] = LOOKS.map(l => { const g = goalOf(s, l, { nebula: true }); return g.middle - g.sky; }); assert.ok(c * 1.15 < m && m * 1.15 < b, 'bolder: fuller'); const g = goalOf(s, 'ghs-middle', { nebula: true }); assert.ok(g.sky < g.faint && g.faint < g.middle && g.middle < g.bright && g.bright < g.brightest); assert.equal(g.bright, WANTED.nebula['ghs-middle'].bright); }
  const flat = goalOf(scene(3, 1, 1, 1.02), 'ghs-middle', { nebula: true }); assert.ok(flat.faint > flat.sky && flat.middle >= flat.faint && Number.isFinite(flat.middle), 'a body no brighter than the sky still gives usable levels');
});

// Narrowband Rosette, 2026-12-24: its Ha channel sits on a base of 0.034, 30 times the height of the nebula. Measured against that
// base the nebula looked weak, and its whole outer shell stayed dark, though it stands as far above the noise as in the colour picture.
test('a constant added to the raw data changes nothing about how full the body gets', () => {
  const s = { sky: 0.001, sigma: 0.0001, parts: [0.0012, 0.0018, 0.0029, 0.0036] }, on = { ...s, sky: s.sky + 0.033, parts: s.parts.map(x => x + 0.033) };
  const a = goalOf(s, 'ghs-middle', { nebula: true }), b = goalOf(on, 'ghs-middle', { nebula: true }); for (const k of Object.keys(a)) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k} ${a[k]} ${b[k]}`);
  const weak = goalOf({ ...s, sigma: 0.0006 }, 'ghs-middle', { nebula: true }); assert.ok(weak.middle < a.middle * 0.8, 'close to the noise: held back');
});

// Rosette, 2026-12-24 (paid run aba957f6): its brightest parts stand only 1.4 times as far above the sky as its bright ones, yet were
// wanted 1.4 times as far in the picture too. The curve had to bend upwards for that, and the outer shell came out 20-25 % too dim.
test('how far the brightest parts stand out comes from the data too: the curve flattens towards the top', () => {
  const scene = (noise, ...parts) => ({ sky: 0.001, sigma: 0.001 / noise, parts: parts.map(x => 0.001 + 0.001 * x) }), over = (s, look = 'ghs-middle') => { const g = goalOf(s, look, { nebula: true }); return (g.brightest - g.sky) / (g.bright - g.sky); };
  const rosette = scene(27, 0.118, 0.415, 1, 1.403), ngc7000 = scene(10, 0.262, 0.498, 1, 1.308), m8 = scene(26, 0.043, 0.093, 1, 2.74);   // the user's pictures: 1.10, 1.25, 1.30
  assert.ok(over(rosette) > 1.08 && over(rosette) < 1.2, `Rosette ${over(rosette)}`); assert.ok(over(ngc7000) > 1.08 && over(ngc7000) < 1.27, `NGC 7000 ${over(ngc7000)}`); assert.equal(goalOf(m8, 'ghs-middle', { nebula: true }).brightest, WANTED.nebula['ghs-middle'].brightest, 'a real core may use all the room');
  for (const s of [rosette, ngc7000, m8]) for (const nebula of [true, false]) { const b = LOOKS.map(l => goalOf(s, l, { nebula })); assert.ok(b.every(g => g.brightest > g.bright)); assert.ok(b[0].brightest < b[1].brightest && b[1].brightest < b[2].brightest); }
  assert.ok(goalOf(scene(10, 0.3, 1, 1, 1), 'ghs-middle', { nebula: true }).brightest >= 0.54, 'no top at all: still usable');
});

test('a shell without a brighter core: the curve through its body does not bend upwards', () => {
  const rows = Array.from({ length: 6000 }, (_, i) => { const u = (i * 0.6180339887) % 1, w = ((i * 0.7548776662) % 1 - 0.5) * 0.02, o = i < 3600 ? 0.0009 * (0.03 + 0.1 * u + 0.95 * u ** 2.2) * (u > 0.97 ? 1 + 6 * (u - 0.97) : 1) : 0, L = 0.0005 * (1 + w) + o; return [L + o * 0.9, L - o * 0.2, L - o * 0.67, 3.3e-5, 4e-6]; });
  const s = sceneOf(rows), plan = planStretch(s, tableOf(rows, s), goalOf(s, 'ghs-middle', { nebula: true }), { nebula: true }), f = curveOf(plan), span = s.parts[2] - s.sky, y = (h) => f(s.sky + h * span), slope = [0.3, 0.45, 0.6, 0.75, 0.9, 1.05].map(h => (y(h + 0.07) - y(h - 0.07)) / 0.14);
  assert.ok(slope.every((v, i) => !i || v < slope[i - 1] * 1.05), `slopes ${slope.map(v => v.toFixed(3))}`);
});

// By rank of brightness the user's M8, M17, IC1805 and NGC281 lose about half their colour in the core; its top stands 2.2-4.4 times as
// high as the bright parts. In Rosette (1.4) and NGC7000 (1.3) nothing stands out like that, and they keep their colour to the very top.
test('only a real core eases towards pale: by its height in the data, not by how bright the picture is', () => {
  const m8 = 2.74, rosette = 1.40, ic1396 = 1.49;
  assert.equal(paler(0.3, m8), 1); assert.equal(paler(1, m8), 1); assert.ok(paler(1.2, m8) > 0.82); assert.ok(paler(1.8, m8) < 0.75 && paler(1.8, m8) > 0.6); assert.ok(Math.abs(paler(m8, m8) - 0.5) < 1e-9); assert.equal(paler(m8, m8), paler(5, m8));
  for (const top of [3.05, 4.44]) assert.ok(paler(2, top) > 0.67 && Math.abs(paler(top, top) - 0.5) < 1e-9, 'only the brightest spot turns pale, not the whole bright body (Bubble, M17)');
  assert.equal(paler(1.4, rosette), 1, 'the bright inner shell of the Rosette keeps its colour'); assert.equal(paler(3, 1.31), 1); assert.ok(paler(1.49, ic1396) > 0.93 && paler(1.49, ic1396) < 1, 'and it sets in gradually'); assert.ok(paler(1.8, 1.8) > paler(1.8, 2.2));
});

// Wanted on 25 and 60 % of the object in the raw data, but measured on 25 and 60 % of what stood out in the picture. Of a nebula with wide,
// very faint outer parts less stands out (Rosette), and the body came out at 0.17 where 0.30 was wanted and reported. 2026-12-24.
test('faint and middle parts are measured on the parts they are wanted for, however much stands out in the picture', () => {
  for (const [share, low, noise] of [[0.6, 0.35, 0.02], [0.6, 0.35, 0.01], [0.8, 0.5, 0.01]]) {
    const rows = Array.from({ length: 4000 }, (_, i) => { const u = (i * 0.6180339887) % 1, w = ((i * 0.7548776662) % 1 - 0.5) * noise, h = i < 4000 * share ? (u < low ? 0.01 + 0.05 * u / low : 0.06 + 1.2 * ((u - low) / (1 - low)) ** 1.5) : 0; return [0.0005 * (1 + w) + 0.001 * h, 4e-5, 4e-6]; });
    const scene = sceneOf(rows), goal = goalOf(scene, 'ghs-middle', { nebula: true }), plan = planStretch(scene, tableOf(rows, scene), goal, { nebula: true }), f = curveOf(plan);
    for (const [k, x] of [['faint', scene.parts[0]], ['middle', scene.parts[1]]]) assert.ok(near(plan.levels[k], f(x), 1.05), `${share} ${low} ${noise} ${k}: says ${plan.levels[k]}, is ${f(x)}`);
    assert.ok(near(f(scene.parts[1]), goal.middle, 1.15), `middle parts ${f(scene.parts[1])}, wanted ${goal.middle}`);
  }
});

// In the user's own pictures a part gets 0.01-0.08 of brightness for every unit of noise it stands above the sky (middle of 13 targets: 0.03),
// wherever it lies in the object. M8's wide outer parts stand 1.1 times the noise above the sky: without this limit the bold version gave
// them as much as the Rosette's (3.2 times) and lifted green and orange patches out of the sky. 2026-12-24.
test('parts that hardly stand out from the noise are not lifted far above the sky', () => {
  const scene = (noise, ...parts) => ({ sky: 0.001, sigma: 0.001 / noise, parts: parts.map(x => 0.001 + 0.001 * x) }), m8 = scene(26, 0.043, 0.093, 1, 2.74), rosette = scene(27, 0.118, 0.415, 1, 1.403), noisy = scene(3, 0.29, 0.40, 1, 1.6);
  for (const s of [m8, rosette, noisy]) for (const nebula of [true, false]) {
    const g = LOOKS.map(l => goalOf(s, l, { nebula })), per = g.map(x => (x.faint - x.sky) / ((s.parts[0] - s.sky) / s.sigma)); assert.ok(per[0] <= 0.021 && per[1] <= 0.036 && per[2] <= 0.046, `${per}`);
    assert.ok(g.every(x => x.sky + 0.01 < x.faint && x.faint < x.middle && x.middle < x.bright)); assert.ok(g[0].faint < g[1].faint && g[1].faint < g[2].faint && g[0].middle < g[1].middle && g[1].middle < g[2].middle);
  }
  assert.ok(goalOf(m8, 'ghs-bold', { nebula: true }).faint < 0.13, 'with 0.14 the patches still showed'); assert.ok(goalOf(rosette, 'ghs-middle', { nebula: true }).faint > 0.165, 'a body well above the noise is not held back');
  const none = goalOf(scene(3, 0, 0, 1, 1.2), 'ghs-middle', { nebula: true }); assert.ok(none.faint > none.sky && none.middle > none.faint, 'faint parts no brighter than the sky: still usable');
});

test('proportional: thin filaments get the brightness their own light gives them, nothing is held back near the noise', () => {
  // the Seestar Veil East, Ha: parts 18, 38, 142 and 221 above a sky with noise 22 (all 1e-5)
  const s = { sky: 0.0428, sigma: 22.3e-5, parts: [18, 38, 142, 221].map(x => 0.0428 + x * 1e-5) };
  for (const look of LOOKS) {
    const held = goalOf(s, look, { nebula: true }), g = goalOf(s, look, { nebula: true, proportional: true }), part = i => (s.parts[i] - s.sky) / (s.parts[2] - s.sky);
    assert.deepEqual([g.sky, g.bright], [held.sky, held.bright]); for (const [k, i] of [['faint', 0], ['middle', 1]]) { assert.ok(Math.abs((g[k] - g.sky) / (g.bright - g.sky) - part(i)) < 1e-9, `${look} ${k}`); assert.ok(g[k] > held[k]); }
    assert.ok(g.brightest > g.bright && g.brightest <= WANTED.nebula[look].brightest);
  }
  assert.deepEqual(goalOf(s, 'ghs-middle', { nebula: true, proportional: false }), goalOf(s, 'ghs-middle', { nebula: true }));
});

// Crescent, 2026-12-26: a wide, very faint glow and one small bright nebula in it. The middle version put a step between the two (steepness 9): the shell came out as torn white scraps.
// The pictures the user kept lie at 1.0 to 1.7; dual-band Veils with hard edges at 2 to 3.
test('a small bright nebula in a wide faint glow is not cut out: the curve never climbs like a step', () => {
  const rows = field({ share: 0.3, reach: 0.25, noise: 0.05 }).map((r, i) => { if (i >= 180) return r; const o = 0.0005 * (0.2 + 5 * ((i * 0.6180339887) % 1) ** 2); return [r[0] + 1.4 * o, r[1] + 0.9 * o, r[2] + 0.9 * o, r[3] * 3, r[4] * 1.5]; }), scene = sceneOf(rows), t = tableOf(rows, scene), o = { nebula: true, steepest: STEEP };
  for (const look of LOOKS) { const p = planStretch(scene, t, goalOf(scene, look, o), o); assert.ok(p.steep <= STEEP * 1.1, `${look}: ${p.steep}`); assert.ok(p.levels.sky > 0.055 && p.levels.sky < 0.095, `${look}: sky ${p.levels.sky}`); assert.ok(p.levels.bright > 0.3, `${look}: bright ${p.levels.bright}`); }
});

// Cygnus_Field_2028_44, a Milky Way field, 2026-12-27: the limit was meant for nebulae with goals only, but every target was planned with it, and the field lost its bold version.
test('the limit on steepness holds only where it is asked for: star fields are planned as before', () => {
  const rows = Array.from({ length: 3000 }, (_, i) => { const u = (i * 0.6180339887) % 1, w = ((i * 0.7548776662) % 1 - 0.5) * 0.05, o = i < 150 ? 0.00015 * (0.1 + 4 * u ** 6) : 0, L = 0.0005 * (1 + w) + o; return [L + 0.6 * o, L - 0.2 * o, L - 0.3 * o, 3e-5, 6e-5]; }), scene = sceneOf(rows), t = tableOf(rows, scene), g = goalOf(scene, 'ghs-middle', { nebula: true });
  const free = planStretch(scene, t, g, { nebula: true }), held = planStretch(scene, t, g, { nebula: true, steepest: STEEP }); assert.ok(free.steep > 1.25 * STEEP, `a little faint light in noise needs a steep curve: ${free.steep}`); assert.ok(held.steep <= 1.05 * STEEP, `${held.steep}`); assert.ok(free.cost < held.cost, 'free of the limit it comes nearer to its levels');
  assert.equal(whyNot(free, g, { nebula: true })?.kind === 'cut', false); assert.equal(whyNot(free, g, { nebula: true, steepest: STEEP }).kind, 'cut');
  const of = (classification, dataDescription = {}) => steepestFor({ target: { classification }, dataDescription }); assert.deepEqual([of('emission_nebula'), of('supernova_remnant'), of('emission_nebula', { narrowband: true, workflow: 'HOO' })], [STEEP, STEEP, STEEP]); assert.deepEqual([of('mixed_field'), of('star_cluster')], [null, null]);
});

// 2026-12-27, the Canon's M33: the bold stretch, the one a galaxy shows first, ended in a step, and the disc came out white with a torn, speckled edge. The same look of the Seestar's M33 is the user's favourite.
test('the disc of a galaxy is not torn: its limit lies above every good stretch and below the torn one', () => {
  const canon = { sky: 0.00406, parts: [0.00438, 0.004986, 0.009896, 0.015993] }, seestar = { sky: 0.0009605, parts: [0.0010383, 0.0011569, 0.0022218, 0.003389] }, limit = steepestFor({ target: { classification: 'galaxy_spiral' }, dataDescription: {} });
  const torn = steepness({ blackPoint: 0, passes: [{ D: 7.4066, b: 2.4439, SP: 0.00406, HP: 1 }, { D: 2.3493, b: 14.8797, SP: 0.82562, HP: 0.92149 }] }, canon), good = steepness({ blackPoint: 0.0007651, passes: [{ D: 7.6325, b: 0.61504, SP: 0.00026896, HP: 0.97958 }, { D: 0.64641, b: 4.36656, SP: 0.7167, HP: 0.7667 }] }, seestar);
  assert.ok(limit === STEEP_GALAXY && good < 0.9 * limit && torn > 1.25 * limit, `good ${good}, limit ${limit}, torn ${torn}`); assert.equal(steepestFor({ target: { classification: 'galaxy_edge_on' }, dataDescription: {} }), limit); assert.ok(limit < STEEP);
});

// 2026-12-27, M45 over three nights: the calm stretch pulled the sky down and the cloud up, and the grain of the cloud came out as ragged scraps. The middle one of the same data is smooth.
test('the dust of a reflection nebula is not torn: its limit lies at the smooth stretch, well below the torn one, and the calm version keeps its levels under it', () => {
  const m45 = { sky: 0.0020326, parts: [0.0021452, 0.0022944, 0.0029799, 0.0039061] }, limit = steepestFor({ target: { classification: 'reflection_nebula' }, dataDescription: {} });
  const torn = steepness({ blackPoint: 0, passes: [{ D: 6.19088, b: 0.871936, SP: 0.00211787, HP: 1 }, { D: 1.22652, b: 2.18341, SP: 0.351402, HP: 0.55 }, { D: 1.91882, b: 1.84452, SP: 0.714542, HP: 0.926342 }] }, m45), smooth = steepness({ blackPoint: 0.00186854, passes: [{ D: 6.20243, b: 0.22313, SP: 0.000193124, HP: 1 }] }, m45);
  assert.ok(limit === STEEP_DUST && smooth < 1.03 * limit && torn > 1.25 * limit, `smooth ${smooth}, limit ${limit}, torn ${torn}`); assert.ok(limit < STEEP_GALAXY);
});

test('steepness: 1 for a plain stretch, about the power for a held-back one, many times that for a step', () => {
  const scene = { sky: 0.001, parts: [0.002, 0.004, 0.02, 0.05] }, one = { D: 5, b: 0.5, HP: 1 };
  const plain = steepness({ blackPoint: 0.0005, passes: [{ ...one, SP: 0.0005 }] }, scene), step = steepness({ blackPoint: 0.0005, passes: [{ ...one, D: 1, SP: 0.0005 }, { D: 6.4, b: 14.9, SP: 0.012, HP: 0.6 }] }, scene);
  assert.ok(plain < 1.3, `plain ${plain}`); assert.ok(step > 3 * STEEP, `step ${step}`);
});

// Dual-band Rosette, 2026-12-26: the pixel noise of its OIII is large and is cleaned away before the stretch, its sky is smooth. Held back by that noise the OIII hardly showed: a brown hollow, 1 % of the nebula blue.
test('a weak gas beside a strong one follows the curve of the strong one, as far as the patches of its own sky stay out of sight', () => {
  const gas = (noise, ...parts) => ({ sky: 0.02, sigma: 0.0002 / noise, parts: parts.map(x => 0.02 + 0.0002 * x) }), ha = gas(25, 0.12, 0.43, 1, 1.4), oiii = gas(7.5, 0.28, 0.49, 1, 1.5), o = { nebula: true }, by = (patches, look = 'ghs-middle') => goalOf(oiii, look, { ...o, beside: { scene: ha, patches: 0.0002 * patches } });
  for (const look of LOOKS) { const own = goalOf(oiii, look, o), g = by(0.02, look); assert.ok(g.middle > own.middle + 0.015 && g.faint > own.faint, `${look} ${own.middle} ${g.middle}`); assert.equal(g.bright, own.bright); assert.equal(g.sky, own.sky); }
  const most = by(0.0001).middle; assert.ok(by(0.02).middle < most, 'patches hold it'); assert.ok(Math.abs((most - 0.072) / (WANTED.nebula['ghs-middle'].bright - 0.072) - 0.49 ** (2.2 - 0.45 * Math.log(25))) < 1e-6, 'the curve of the strong gas'); assert.deepEqual(by(1), goalOf(oiii, 'ghs-middle', o), 'a patchy sky: as without it');
  assert.deepEqual(goalOf(oiii, 'ghs-middle', { ...o, beside: { scene: ha, patches: null } }), goalOf(oiii, 'ghs-middle', o));
});

test('the patches of a gas are measured where the other one shows nothing', () => {
  const guide = [], rows = []; for (let i = 0; i < 1000; i++) { const wave = ((i * 0.6180339887) % 1 - 0.5); guide.push([0.03 + (i < 500 ? 0.001 * (1 + i / 500) : 0.00001 * wave), 1e-4, 1e-4]); rows.push([0.02 + (i < 500 ? 0.0005 : 0.00004 * ((i * 0.7548776662) % 1 - 0.5)), 1e-4, 1e-4]); }
  const p = patchesBeside(rows, guide); assert.ok(p > 0.00001 && p < 0.00002, `${p}`); assert.equal(patchesBeside(rows.slice(1), guide), null, 'other blocks'); assert.ok(patchesBeside(rows.map((r, i) => [0.02 + 1e-6 * i, 1e-4, 1e-4]), guide.map((r, i) => [0.03 + 1e-5 * i, 1e-4, 1e-4])) > 4 * p, 'gas all over the frame counts as patches');
});

test('how far the strongest channel leads in the brightest parts is measured, for a coloured picture', () => {
  assert.ok(Math.abs(sceneOf(field({ red: 0.2 })).lead - 0.2) < 0.03, String(sceneOf(field({ red: 0.2 })).lead)); assert.ok(Math.abs(sceneOf(field({ red: 0.2, tint: [0.0001, 0, -0.0001] })).lead - 0.2) < 0.03, 'without the colour of the sky'); assert.equal(sceneOf(field({ mono: true })).lead, undefined);
});
