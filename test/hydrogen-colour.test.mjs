// The colour of glowing hydrogen in a stretched starless nebula, brought to a wanted strength and hue (agents/ops/hydrogen-colour.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { settleHydrogen } from '../agents/ops/hydrogen-colour.mjs';
import { hueOf, measureFinish } from '../agents/ops/finish-measure.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const W = 640, H = 480, N = W * H, GOAL = { colour: 0.6, hue: 5 };
/** Sky at the left, hydrogen of colour `red` (strongest channel = 1) at the right in many brightnesses, with a patch of `other`. */
const nebula = (red, { other = null, level = null, seed = 5, grain = 0.002 } = {}) => { const rnd = random(seed), ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) { const x = k % W, y = (k / W) | 0, patch = other && x > 400 && x < 500 && y > 160 && y < 320, v = patch && level ? level : 0.15 + 0.6 * ((x - 240) / 400) * (0.7 + 0.3 * Math.sin(y / 40)), c = x < 240 ? [0.07, 0.07, 0.07] : (patch ? other : red).map(a => a * v); for (let i = 0; i < 3; i++) ch[i][k] = c[i] + grain * (rnd() - 0.5); } return { W, H, ch }; };
const mean = (ch, [x0, y0, x1, y1]) => ch.map(a => { let s = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += a[y * W + x]; return s / ((x1 - x0) * (y1 - y0)); }), PATCH = [410, 170, 490, 310], strength = c => (Math.max(...c) - Math.min(...c)) / Math.max(...c);

test('strength and hue end at their goals, from pale crimson and from too strong a red', () => {
  for (const red of [[1, 0.72, 0.8], [1, 0.62, 0.7], [1, 0.3, 0.35], [1, 0.55, 0.55]]) { const img = nebula(red), r = settleHydrogen(img, GOAL), m = measureFinish({ W, H, ch: r.ch }); assert.ok(Math.abs(m.colour - 0.6) <= 0.03, `${red}: strength ${m.colour}`); assert.ok(Math.abs(m.hydrogen.hue - 5) <= 2, `${red}: hue ${m.hydrogen.hue}`); assert.ok(Math.abs(r.after.hue - m.hydrogen.hue) < 1e-6); assert.ok(r.before.strength > 0); }
});

test('an orange past the goal is not turned back towards crimson', () => { const img = nebula([1, 0.62, 0.45]), r = settleHydrogen(img, GOAL); assert.ok(r.before.hue > 12); assert.ok(r.after.hue > r.before.hue - 1.5, `${r.after.hue} from ${r.before.hue}`); assert.equal(r.warm, 0); });

test('pink with blue light in it turns far less than hydrogen, a blue patch not at all', () => {
  const turn = (other) => { const img = nebula([1, 0.6, 0.72], { other }), r = settleHydrogen(img, GOAL); return hueOf(...mean(r.ch, PATCH)) - hueOf(...mean(img.ch, PATCH)); }, red = turn([1, 0.6, 0.72]), pink = turn([1, 0.72, 0.95]); assert.ok(red > 8); assert.ok(Math.abs(pink) < red / 3, `pink turned ${pink}, red ${red}`); assert.ok(Math.abs(turn([0.6, 0.8, 1])) < 1);
});

test('brightness stays, the sky stays, bright pale places keep part of their paleness', () => {
  const img = nebula([1, 0.7, 0.78], { other: [1, 0.92, 0.9] }), r = settleHydrogen(img, GOAL); for (const box of [[260, 40, 380, 440], [520, 40, 630, 440], PATCH]) assert.ok(Math.abs(Math.max(...mean(r.ch, box)) - Math.max(...mean(img.ch, box))) < 0.01); const s = mean(r.ch, [20, 20, 200, 460]); for (const v of s) assert.ok(Math.abs(v - 0.07) < 0.001, `sky ${s}`);
  const more = level => { const i = nebula([1, 0.7, 0.78], { other: [1, 0.92, 0.9], level }); return strength(mean(settleHydrogen(i, GOAL).ch, PATCH)) / strength(mean(i.ch, PATCH)) - 1; }, core = more(0.88), dim = more(0.35); assert.ok(core > 0 && core < 0.85 * dim, `a pale core gains ${core}, a dim pale place ${dim}`); for (const a of r.ch) assert.ok(a.every(v => v >= 0 && v <= 1));
});

test('a blue nebula gets its strength too, its hue stays; without an object, or a wish, nothing changes; a second time nothing either', () => {
  const blue = nebula([0.6, 0.8, 1]), b = settleHydrogen(blue, GOAL); assert.equal(b.before.hue, null); assert.ok(Math.abs(b.after.strength - 0.6) <= 0.03, `${b.after.strength}`); assert.ok(Math.abs(hueOf(...mean(b.ch, PATCH)) - hueOf(...mean(blue.ch, PATCH))) < 2);
  const own = settleHydrogen(blue, { colour: null, hue: null }); assert.equal(own.k, 1); assert.equal(own.before.strength, own.after.strength); const flat = { W, H, ch: [0, 1, 2].map(() => new Float32Array(N).fill(0.07)) }, none = settleHydrogen(flat, GOAL); assert.equal(none.ch, flat.ch); assert.equal(none.before, null);
  const once = settleHydrogen(nebula([1, 0.7, 0.8]), GOAL), again = settleHydrogen({ W, H, ch: once.ch }, GOAL); let most = 0; for (const c of [0, 1, 2]) for (let k = 0; k < N; k += 7) most = Math.max(most, Math.abs(again.ch[c][k] - once.ch[c][k])); assert.ok(most < 0.003, `moved ${most}`);
});

// Crescent, 2026-12-26: star clouds, nearly grey in the raw data (0.06 to 0.28 above the sky), became purple, green and blue stains of 0.4 to 1.1.
test('pale star light stays pale where the gas is strong in colour: each place gets its own colour made vivid, not one gain for all', () => {
  const above = c => (Math.max(...c) - Math.min(...c)) / (Math.max(...c) - 0.07), cloud = [0.975, 0.93, 1];
  for (const red of [[1, 0.6, 0.6], [1, 0.82, 0.82]]) { const img = nebula(red, { other: cloud, level: 0.27 }), r = settleHydrogen(img, GOAL), was = above(mean(img.ch, PATCH)), is = above(mean(r.ch, PATCH)); assert.ok(was < 0.12, `${was}`); assert.ok(is < 0.32, `${red}: the cloud goes from ${was} to ${is}`); }
  const img = nebula([1, 0.6, 0.6], { other: [0.6, 0.99, 1.02], level: 0.115 }), r = settleHydrogen(img, GOAL); assert.ok(Math.min(...mean(r.ch, PATCH)) > 0.066, `no colour goes below the sky: ${mean(r.ch, PATCH)}`);
});

test('a green cast goes, real teal stays', () => {
  const cast = nebula([1, 0.6, 0.7], { other: [0.5, 0.7, 0.5] }), r = settleHydrogen(cast, GOAL, { teal: false }), g = mean(r.ch, PATCH); assert.ok(g[1] <= 1.03 * (g[0] + g[2]) / 2, `green ${g}`); const t = nebula([1, 0.6, 0.7], { other: [0.4, 0.75, 0.7] }), kept = settleHydrogen(t, GOAL, { teal: true }); assert.ok(Math.abs(mean(kept.ch, PATCH)[1] / mean(t.ch, PATCH)[1] - 1) < 0.02);
});

// M42, 2026-12-26: purple gas, where red and blue are equally strong, broke into red and blue speckle: the grain was multiplied with the colour.
test('stronger colour multiplies the colour of a place, not its grain', () => {
  const img = nebula([1, 0.72, 0.8], { other: [1, 0.86, 0.995], level: 0.4, grain: 0.006 }), r = settleHydrogen(img, GOAL), [x0, y0, x1, y1] = [420, 180, 480, 300];
  const speckle = ch => { const v = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const k = y * W + x; v.push(ch[0][k] - ch[2][k]); } const m = v.reduce((p, q) => p + q, 0) / v.length; return Math.sqrt(v.reduce((p, q) => p + (q - m) ** 2, 0) / v.length); };
  const was = strength(mean(img.ch, PATCH)), is = strength(mean(r.ch, PATCH)); assert.ok(is > 1.4 * was, `colour ${was} to ${is}`); assert.ok(speckle(r.ch) < 1.2 * speckle(img.ch), `speckle ${speckle(img.ch)} to ${speckle(r.ch)}`);
});

// NGC 281, 2026-12-27: the pale pink core turned tan, the slightly paler gas around its stars stayed pink and looked like a violet stain. The two colours are measured there. It was 3.9 times the difference then;
// the stronger colour alone makes it nearly 2.
test('two pale pinks that lie close together stay close together', () => {
  const pale = [0.566, 0.413, 0.428].map(v => v / 0.566), paler = [0.577, 0.473, 0.506].map(v => v / 0.577), done = other => { const img = nebula([1, 0.42, 0.44], { other, level: 0.57 }), r = settleHydrogen(img, { colour: 0.72, hue: 5 }); return mean(r.ch, PATCH); };
  const bluer = ([r, g, b]) => (b - g) / r, was = bluer(paler) - bluer(pale), now = bluer(done(paler)) - bluer(done(pale)); assert.ok(now < 3 * was, `${now} apart, before ${was}`); assert.ok(now > 0.5 * was);
});

// ---- Galaxies (2026-12-27): M31 came out olive. Star light is never green, so green may stand above red and blue no further than in the galaxy's own core.
const galaxy = (cast = 1, { arms = [0.86, 0.93, 1], core = [1, 0.86, 0.7], cloud = [1, 0.62, 0.8] } = {}) => {
  const rnd = random(11), ch = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) {
    const x = k % W, y = (k / W) | 0, r = Math.hypot((x - 330) / 1.6, y - 240), h = 0.75 * Math.exp(-r / 75), c = Math.hypot(x - 520, y - 240) < 26 ? cloud : r < 55 ? core : r < 170 ? arms : [1, 1, 1], v = Math.hypot(x - 520, y - 240) < 26 ? 0.3 : h;
    for (const i of [0, 1, 2]) ch[i][k] = 0.07 + v * c[i] * (i === 1 && v > 0.02 ? cast : 1) + 0.002 * (rnd() - 0.5); } return { W, H, ch }; };
const CORE = [310, 225, 350, 255], ARM = [200, 200, 230, 280], CLOUD = [508, 228, 532, 252], sky = c => c.map(v => v - 0.07), turned = (a, b) => Math.abs((hueOf(...sky(a)) - hueOf(...sky(b)) + 540) % 360 - 180), greener = c => (([r, g, b]) => (g - (r + b) / 2) / Math.max(r, g, b))(sky(c));

test('a green cast over a whole galaxy goes, its yellow core and blue arms keep their hue', () => {
  const clean = galaxy(), img = galaxy(1.09), was = greener(mean(img.ch, ARM)); const { ch } = settleHydrogen(img, { colour: 0.3, hue: null, green: 0.01 }); for (const box of [CORE, ARM]) assert.ok(turned(mean(ch, box), mean(clean.ch, box)) < 9, `${box}: ${turned(mean(ch, box), mean(clean.ch, box))}`); assert.ok(was > 0.05); assert.ok(greener(mean(ch, ARM)) < 0.03 && greener(mean(ch, CORE)) < 0.03, `${greener(mean(ch, ARM))} ${greener(mean(ch, CORE))}`);
});

test('how much green may stay is up to the goal: with some allowed a lemon yellow stays, without it turns to the yellow of stars', () => {
  const img = galaxy(1, { core: [1, 0.9, 0.6] }), of = green => hueOf(...sky(mean(settleHydrogen(img, { colour: 0.3, hue: null, green }).ch, CORE))), own = hueOf(...sky(mean(img.ch, CORE))); assert.ok(Math.abs(of(0.1) - own) < 2, `${of(0.1)} ${own}`); assert.ok(of(0) < own - 5);
});

test('a pink cloud in a galaxy stays pink and a grey galaxy stays grey', () => {
  const img = galaxy(), { ch } = settleHydrogen(img, { colour: 0.35, hue: null, green: 0 }); assert.ok(turned(mean(ch, CLOUD), mean(img.ch, CLOUD)) < 5); assert.ok(strength(sky(mean(ch, CLOUD))) > strength(sky(mean(img.ch, CLOUD))));
  const grey = galaxy(1, { arms: [1, 1, 1], core: [1, 1, 1], cloud: [1, 1, 1] }), g = settleHydrogen(grey, { colour: 0.02, hue: null, green: 0 }); for (const box of [CORE, ARM]) assert.ok(strength(sky(mean(g.ch, box))) < 0.05, `${strength(sky(mean(g.ch, box)))}`);
});

// The lens leaves violet around the bright stars of the Pleiades; dust reflects the light of its stars, and that differs only from yellow to blue (2026-12-27).
test('in a reflection nebula violet and greenish places get the blue of the rest; red gas in it stays', () => {
  const goal = { colour: 0.58, hue: null, green: 'own' }, off = c => Math.log(c[1] / c[0]) / Math.log(c[2] / c[0]), BOX = [430, 200, 470, 280], REST = [530, 200, 600, 280], at = other => { const img = nebula([0.42, 0.72, 1], { other, level: 0.5 }), r = settleHydrogen(img, goal, { teal: false }), [c, rest, w, was] = [[r.ch, BOX], [r.ch, REST], [img.ch, BOX], [img.ch, REST]].map(([ch, box]) => sky(mean(ch, box))); return { c, w, is: off(c) - off(rest), was: off(w) - off(was) }; };
  for (const other of [[0.55, 0.6, 1], [0.42, 0.9, 1]]) { const p = at(other); assert.ok(Math.abs(p.was) > 0.15, `${other}: ${p.was}`); assert.ok(Math.abs(p.is) < 0.05, `${other}: ${p.was} to ${p.is}`); assert.ok(Math.abs(p.c[2] - p.w[2]) < 0.01, 'the blue stays'); }
  const red = at([1, 0.45, 0.6]); assert.ok(Math.abs(turned(red.c.map(v => v + 0.07), red.w.map(v => v + 0.07))) < 6, 'red gas keeps its hue');
});

test('a reflection nebula keeps its green, whatever is taken for teal; without the wish all is as before', () => {
  const blue = nebula([0.45, 0.8, 1]), own = settleHydrogen(blue, { colour: 0.6, hue: null, green: 'own' }, { teal: false }); assert.ok(turned(mean(own.ch, PATCH), mean(blue.ch, PATCH)) < 3); assert.ok(turned(mean(settleHydrogen(blue, { colour: 0.6, hue: null }, { teal: false }).ch, PATCH), mean(blue.ch, PATCH)) > 5);
  const a = settleHydrogen(nebula([1, 0.7, 0.8]), GOAL), b = settleHydrogen(nebula([1, 0.7, 0.8]), { ...GOAL, green: undefined }); assert.deepEqual(a.ch[1].slice(0, 5000), b.ch[1].slice(0, 5000));
});
