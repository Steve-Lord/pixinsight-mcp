// The star layer of a nebula picture (agents/ops/star-curve.mjs): how bright its stars become follows from the layer itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { belowWhite, holdBack, starCurve } from '../agents/ops/star-curve.mjs';
import { BURN_CLIP } from '../agents/llm/gate-contract.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const W = 480, H = 400, N = W * H, lum = (ch, k) => 0.2126 * ch[0][k] + 0.7152 * ch[1][k] + 0.0722 * ch[2][k];
/** `count` stars, few bright and many faint ones, on black; each with a colour. `more` = [x, y, peak, colour] of stars put in by hand. */
function field(count, { scale = 1, seed = 7, more = [] } = {}) {
  const rnd = random(seed), ch = [0, 1, 2].map(() => new Float32Array(N)), put = (x, y, p, [r, g, b]) => { for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) { const X = Math.round(x) + i, Y = Math.round(y) + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const v = scale * p * Math.exp(-(i * i + j * j) / (2 * 1.7 * 1.7)); [r, g, b].forEach((c, k) => { ch[k][Y * W + X] += v * c; }); } };
  for (let i = 0; i < count; i++) put(10 + rnd() * (W - 20), 10 + rnd() * (H - 20), 0.0002 * Math.pow(1 / (0.001 + rnd()), 0.9), [[1.2, 1, 0.8], [0.8, 1, 1.25], [1, 1, 1]][i % 3]); for (const m of more) put(...m);
  for (const a of ch) for (let k = 0; k < N; k++) a[k] = Math.max(0, a[k] + scale * 4e-6 * (rnd() - 0.5)); return { W, H, ch };
}
const flat = v => ({ W, H, ch: [0, 1, 2].map(() => new Float32Array(N).fill(v)) }), sky = flat(0.07);
/** Sky at the left, nebula over the rest. */
const half = { W, H, ch: [0.5, 0.2, 0.2].map(v => Float32Array.from({ length: N }, (_, k) => (k % W < 200 ? 0.07 : v))) };

test('a layer 30 times brighter gives the same stars', () => {
  const a = starCurve(field(120), sky), b = starCurve(field(120, { scale: 30 }), sky); assert.ok(Math.abs(b.bright / a.bright - 30) < 0.5); let most = 0; for (let k = 0; k < N; k++) most = Math.max(most, Math.abs(lum(a.ch, k) - lum(b.ch, k))); assert.ok(most < 0.02, `differ by ${most}`);
});

test('a bright star ends just below white and keeps its colour; a faint one stays just above the sky', () => {
  const r = starCurve(field(120, { more: [[100, 100, 0.2, [1.3, 1, 0.7]], [300, 300, 0.2, [0.75, 1, 1.35]]] }), sky), at = (x, y) => r.ch.map(a => a[y * W + x]), red = at(103, 100), blue = at(303, 300);
  const top = Math.max(...r.ch.map(a => a.reduce((m, v) => Math.max(m, v), 0))); assert.ok(top >= 0.9 && top <= 0.98, `brightest ${top}`); assert.ok(red[0] > red[1] && red[1] > red[2], `red star ${red}`); assert.ok(blue[2] > blue[0], `blue star ${blue}`); assert.ok(r.faint < r.bright / 5);
});

// The Pleiades, 2026-12-27: a few giant stars fill the share of full pixels by themselves, and came out half as wide as before.
test('the stars that light a nebula may shine larger, faint stars stay as small as they are', () => {
  const giants = [[100, 100, 6, [1, 1, 1.1]], [200, 250, 4, [1, 1, 1.1]], [380, 120, 3, [1, 1, 1.1]]], f = field(120, { more: giants }), a = starCurve(f, sky), b = starCurve(f, sky, { grand: true }), wide = r => { let n = 0; for (let x = 100; x < 110; x++) if (lum(r.ch, 100 * W + x) > 0.6) n++; return n; };
  assert.ok(wide(b) > wide(a), `${wide(a)} to ${wide(b)} px`); assert.equal(b.faint, a.faint); assert.ok(b.cover < a.cover + 0.01, `${a.cover} to ${b.cover}`); assert.ok(Math.max(...b.ch.map(c => c.reduce((m, v) => Math.max(m, v), 0))) < 0.95);
});

test('where stars would crowd the open sky the faint ones are held back, a sparse field is left alone', () => {
  const few = starCurve(field(60), sky), many = starCurve(field(2600), sky); assert.equal(few.held, 0); assert.ok(few.cover < 0.02); assert.ok(many.held > 0); assert.ok(many.cover <= 0.061 || many.held === 1.5, `cover ${many.cover}, held ${many.held}`);
  assert.ok(starCurve(field(2600), sky, { cover: 0.5 }).held === 0);
});

// NGC7000, IC1396, the Bubble with M52, 2026-12-27: every field got the same share of its sky in stars, and those in the Milky Way looked empty ("the new runs push down the stars a little too far").
test('a field rich in stars looks rich, a sparse one is not filled up', () => {
  const [few, some, many] = [120, 400, 1000].map(n => starCurve(field(n), sky)); assert.ok(few.cover < 0.01, `sparse ${few.cover}`); assert.ok(some.cover > 2.5 * few.cover, `${some.cover} after ${few.cover}`); assert.ok(many.cover > 1.6 * some.cover, `${many.cover} after ${some.cover}`); assert.ok(many.held === 0 && many.cover < 0.06, `${many.cover}`);
});

test('only the open sky counts for that; without any the stars are not held back', () => {
  const r = starCurve(field(2600), half); assert.ok(r.cover <= 0.061 || r.held === 1.5); const none = starCurve(field(2600), flat(0.3)); assert.equal(none.held, 0); assert.equal(none.cover, null);
});

test('a layer that is aligned with its picture later is curved first and held back afterwards, with the same result', () => {
  const layer = field(2600), whole = starCurve(layer, sky), first = starCurve(layer, null), then = holdBack({ W, H, ch: first.ch }, sky); assert.deepEqual([first.held, first.cover], [0, null]); assert.ok(then.held > 0 && Math.abs(then.held - whole.held) < 0.05, `${then.held} ${whole.held}`); let most = 0; for (let k = 0; k < N; k++) most = Math.max(most, Math.abs(lum(then.ch, k) - lum(whole.ch, k))); assert.ok(most < 0.03, `differ by ${most}`);
  const few = starCurve(field(60), null); assert.equal(holdBack({ W, H, ch: few.ch }, sky).ch, few.ch, 'nothing to hold back: untouched'); assert.throws(() => holdBack(layer, { W: 9, H: 9, ch: [] }), /size/);
});

test('nothing becomes negative, black stays black, and a layer without stars is refused', () => {
  const r = starCurve(field(120), sky); for (const a of r.ch) assert.ok(a.every(v => v >= 0 && v <= 1)); assert.ok(r.ch[0].filter(v => v < 0.02).length > 0.8 * N); assert.throws(() => starCurve(flat(0), sky), /no star/); assert.throws(() => starCurve(field(9), { W: 10, H: 10, ch: [] }), /size/);
});

// Horsehead and M42, 2026-12-26: in HDR data the faintest stars are 5000 times weaker than the bright ones; a curve hung on them lit the halos and turned bright stars into blue balls.
test('stars far below the grain of ordinary data do not make the bright ones swell', () => {
  const more = [[100, 100, 0.3, [0.8, 1, 1.3]], [360, 90, 0.2, [0.8, 1, 1.3]], [240, 300, 0.25, [1.2, 1, 0.8]]], wide = l => { for (const [x, y, p, c] of more) for (let j = -40; j <= 40; j++) for (let i = -40; i <= 40; i++) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const v = 0.002 * p * Math.exp(-(i * i + j * j) / (2 * 14 * 14)); c.forEach((f, k) => { l.ch[k][Y * W + X] += v * f; }); } return l; };
  const deep = field(500, { seed: 11 }); for (const a of deep.ch) for (let k = 0; k < N; k++) a[k] *= 0.01; const both = wide(field(90, { more })); for (let c = 0; c < 3; c++) for (let k = 0; k < N; k++) both.ch[c][k] += deep.ch[c][k];
  const lit = r => { let n = 0; for (let k = 0; k < N; k++) if (lum(r.ch, k) > 0.3) n++; return n / N; }, a = lit(starCurve(both, sky)); assert.ok(a < 0.012, `${(100 * a).toFixed(2)} % of the picture is bright star`); assert.ok(a > 0.001);
});

// M42, 2026-12-26: specks left over in the star layer of its glaring core were lifted like stars in the dark sky and stood there as greenish dots.
test('a star has to outshine the gas it stands in: leftovers in a glaring core stay unseen, bright stars there and all stars over dark sky stay', () => {
  const more = [[90, 100, 0.004, [1, 1, 1]], [300, 100, 0.004, [1, 1, 1]], [360, 300, 0.4, [1, 1, 1]], [90, 300, 0.4, [1, 1, 1]]], layer = field(120, { more }), core = { W, H, ch: [0, 1, 2].map(() => Float32Array.from({ length: N }, (_, k) => (k % W < 200 ? 0.07 : 0.85))) };
  const dark = starCurve(layer, sky), r = starCurve(layer, core), at = (s, x, y) => lum(s.ch, y * W + x); assert.ok(at(dark, 300, 100) > 0.3, 'over dark sky it is a star'); assert.ok(at(r, 300, 100) < 0.35 * at(dark, 300, 100), `in the core ${at(r, 300, 100)} of ${at(dark, 300, 100)}`);
  assert.ok(1 - (1 - at(r, 360, 300)) * (1 - 0.85) > 0.93, 'a bright star there still shines out of the core'); assert.ok(Math.abs(at(r, 90, 100) - at(dark, 90, 100)) < 0.02 && Math.abs(at(r, 90, 300) - at(dark, 90, 300)) < 0.02);
});

// Alnitak beside the Flame and the stars around M42, 2026-12-26: shown 1.5 times as colourful as measured they looked like blue lamps.
test('a star is no more colourful than it was measured', () => {
  const c = [0.8, 1, 1.25], r = starCurve(field(120, { more: [[100, 100, 0.05, c]] }), sky), at = r.ch.map(a => a[100 * W + 104]), share = v => (Math.max(...v) - Math.min(...v)) / Math.max(...v);
  assert.ok(Math.max(...at) < 0.9, `beside the white middle ${at}`); assert.ok(share(at) <= share(c) + 0.02, `colour strength ${share(at)}, measured ${share(c)}`); assert.ok(share(at) > 0.6 * share(c), `still blue: ${share(at)}`);
});

// M31 and M33, 2026-12-27: as measured, the user found the colours of their stars "still very muted".
test('stars can be asked to be more colourful than measured: the hue and the brightness stay', () => {
  const c = [1.25, 1, 0.75], f = field(120, { more: [[100, 100, 0.05, c]] }), at = o => starCurve(f, sky, o).ch.map(a => a[100 * W + 104]), a = at(), b = at({ colour: 1.5 }), share = v => (Math.max(...v) - Math.min(...v)) / Math.max(...v), y = v => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  assert.ok(share(b) > 1.25 * share(a), `${share(b)} against ${share(a)}`); assert.ok(Math.abs(y(b) - y(a)) < 0.01, 'brightness'); const hue = v => (v[1] - v[2]) / (v[0] - v[2]); assert.ok(Math.abs(hue(b) - hue(a)) < 0.06, `hue ${hue(b)} against ${hue(a)}`);
});

// Alnitak, 2026-12-27: its blue channel ended at 0.99 in the finished picture, and the check for burnt places (3 % of a 50 px block above 0.95) took the star for a burnt core.
test('star and picture together stay below the limit of the burn check, over dark sky and over bright gas, also in a layer aligned later', () => {
  const more = [[100, 100, 0.5, [0.75, 1, 1.35]], [300, 200, 0.5, [0.75, 1, 1.35]], [350, 330, 0.5, [1.3, 1, 0.7]]], layer = field(120, { more }), gas = { W, H, ch: [0.6, 0.3, 0.25].map(v => Float32Array.from({ length: N }, (_, k) => (k % W < 200 ? 0.07 : v))) }, top = ch => Math.max(...ch.map((a, c) => a.reduce((m, v, k) => Math.max(m, 1 - (1 - v) * (1 - gas.ch[c][k])), 0)));
  const r = starCurve(layer, gas), later = belowWhite({ W, H, ch: starCurve(layer, null).ch }, gas); for (const ch of [r.ch, later.ch]) assert.ok(top(ch) <= BURN_CLIP && top(ch) > 0.92, `${top(ch)}`);
});

test('a field of the Milky Way: no place is covered in stars, a cloud no more than the sky; where there are few of them they stay as they are', () => {
  // streaked by the lens, the stars in a corner of Cygnus took 16 % of it, and the clouds disappeared behind them
  const rnd = random(3), more = Array.from({ length: 2600 }, () => [250 + rnd() * 220, 10 + rnd() * (H - 20), 0.0002 * Math.pow(1 / (0.001 + rnd()), 0.9), [1, 1, 1]]), layer = field(60, { more }), gas = { W, H, ch: [0, 1, 2].map(() => Float32Array.from({ length: N }, (_, k) => (k % W < 230 ? 0.07 : 0.3))) };
  const usual = starCurve(layer, gas), r = starCurve(layer, gas, { everywhere: 0.05 }), covered = (x, from, to) => { let n = 0, a = 0; for (let y = 0; y < H; y++) for (let i = from; i < to; i++) { a++; if (lum(x.ch, y * W + i) > 0.1) n++; } return n / a; };
  assert.ok(covered(usual, 300, 460) > 0.09, `as it was ${covered(usual, 300, 460)}`); assert.ok(covered(r, 300, 460) < 0.06 && covered(r, 300, 460) > 0.03, `crowded ${covered(r, 300, 460)}`);
  assert.ok(Math.abs(covered(r, 0, 180) / covered(usual, 0, 180) - 1) < 0.05, `few ${covered(r, 0, 180)} ${covered(usual, 0, 180)}`); let top = 0, was = 0; for (let k = 0; k < N; k++) { top = Math.max(top, lum(r.ch, k)); was = Math.max(was, lum(usual.ch, k)); } assert.ok(top > 0.95 * was, 'bright stars stay bright');
  assert.ok(Math.abs(r.cover - covered(r, 0, W)) < 1e-6, `it says how much they cover in the end: ${r.cover} ${covered(r, 0, W)}`);
});
