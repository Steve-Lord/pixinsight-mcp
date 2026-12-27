// A Ha master made with a filter, mixed into the red of a linear colour picture (agents/ops/ha-master.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { haBeforeStretch, mixHa } from '../agents/ops/ha-master.mjs';
import { haComesFirst } from '../agents/llm/finish-goals.mjs';
import { readPicture } from '../agents/ops/finish-field.mjs';
import { writeXisf } from '../agents/ops/mosaic.mjs';
import { soft } from '../agents/ops/pixels.mjs';

function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const W = 512, H = 384, N = W * H, make = f => Float32Array.from({ length: N }, (_, k) => f(k % W, (k / W) | 0, k));
/** Linear hydrogen light: a broad cloud with threads of 5 to 20 px in it, sky at the left. */
const LIGHT = make((x, y) => { const c = Math.exp(-(((x - 310) / 120) ** 2) - ((y - 190) / 110) ** 2); return 0.004 * c * (1 + 0.5 * Math.sin(x / 3 + y / 7) * Math.sin(y / 5) + 0.4 * Math.sin((x + 2 * y) / 13)); });
const noisy = (a, by, seed, { gain = 1, base = 0 } = {}) => { const r = random(seed); return a.map(v => { let s = -6; for (let i = 0; i < 12; i++) s += r(); return base + gain * (v + by * s); }); };
const colour = (by = 3e-4, light = LIGHT) => ({ W, H, ch: [noisy(light, by, 1, { base: 0.001 }), noisy(light.map(v => 0.4 * v), by / 2, 2, { base: 0.001 }), noisy(light.map(v => 0.35 * v), by / 2, 3, { base: 0.001 })] });
const haOf = (by, o = {}) => ({ W, H, ch: [noisy(LIGHT, by, 9, { gain: 2.5, base: 0.0007, ...o })] });
/** Grain that is left at 2 to 8 px against the true light, in the cloud. */
const error = (a, truth, box = [200, 100, 420, 280]) => { const d = a.map((v, k) => v - truth[k]), p = soft(d, W, H, 1), q = soft(d, W, H, 4); let s = 0, n = 0; for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) { const k = y * W + x; s += (p[k] - q[k]) ** 2; n++; } return Math.sqrt(s / n); };
const mean = (a, [x0, y0, x1, y1]) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += a[y * W + x]; n++; } return s / n; }, OBJECT = [220, 100, 400, 280];

test('a cleaner Ha takes the grain out of the red and keeps its brightness', () => {
  const img = colour(), r = mixHa(img, haOf(1e-4)); assert.equal(r.used, true, r.reason); assert.ok(Math.abs(r.scale - 1 / 2.5) < 0.02, `scale ${r.scale}`); assert.ok(r.share > 0.6, `share ${r.share}`);
  const gain = error(img.ch[0], LIGHT) / error(r.ch[0], LIGHT); assert.ok(gain > 1.3, `gain ${gain}`); assert.ok(r.gain > 1.3, `told ${r.gain}`); assert.ok(Math.abs(mean(r.ch[0], OBJECT) / mean(img.ch[0], OBJECT) - 1) < 0.01);
});

test('a noisier Ha is hardly used and does no harm', () => {
  const img = colour(1e-4), r = mixHa(img, haOf(6e-4)); assert.ok(!r.used || r.share < 0.2, `share ${r.share}`); assert.ok(error((r.ch ?? img.ch)[0], LIGHT) <= 1.02 * error(img.ch[0], LIGHT));
});

test('a bright rough strip and black wedges in the Ha leave the red alone', () => {
  const img = colour(), ha = haOf(1e-4), rnd = random(4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x; if (y >= H - 40) ha.ch[0][k] += 0.004 + 0.004 * rnd(); if (x > W - 1 - (H - y) / 4) ha.ch[0][k] = 0; }
  const r = mixHa(img, ha); assert.equal(r.used, true, r.reason); for (const box of [[20, H - 36, 480, H - 2], [W - 50, 4, W - 2, 40], [W - 20, 100, W - 2, 160]]) for (const c of [0, 1, 2]) assert.ok(Math.abs(mean(r.ch[c], box) / mean(img.ch[c], box) - 1) < 0.02, `${box} channel ${c}`);
  assert.ok(error(img.ch[0], LIGHT) / error(r.ch[0], LIGHT) > 1.3, 'and the rest still gains');
});

test('light the Ha does not have stays: a blue patch and a slow slope of the sky', () => {
  const blue = make((x, y) => (Math.hypot(x - 90, y - 90) < 40 ? 0.002 : 0)), slope = make(x => 0.0006 * x / W), img = colour(); for (let k = 0; k < N; k++) { img.ch[0][k] += 0.5 * blue[k] + slope[k]; img.ch[1][k] += 0.8 * blue[k] + slope[k]; img.ch[2][k] += blue[k] + slope[k]; }
  const r = mixHa(img, haOf(1e-4)); for (const box of [[60, 60, 120, 120], [10, 300, 80, 370], [460, 300, 505, 370]]) for (const c of [0, 1, 2]) assert.ok(Math.abs(mean(r.ch[c], box) / mean(img.ch[c], box) - 1) < 0.03, `${box} channel ${c}: ${mean(r.ch[c], box)} from ${mean(img.ch[c], box)}`);
});

test('a bright star glow or reflection nebula in the red alone does not cost the rest its Ha', () => {
  const glow = make((x, y) => 0.06 * Math.exp(-(((x - 250) / 14) ** 2) - ((y - 130) / 14) ** 2) * (1 + 0.3 * Math.sin(x / 4))), img = colour(); for (let c = 0; c < 3; c++) for (let k = 0; k < N; k++) img.ch[c][k] += [0.6, 0.8, 1][c] * glow[k];
  const r = mixHa(img, haOf(1e-4)), far = [300, 150, 420, 280]; assert.equal(r.used, true, r.reason); assert.ok(r.share > 0.5, `share ${r.share}`); assert.ok(error(img.ch[0], LIGHT, far) / error(r.ch[0], LIGHT, far) > 1.3, 'the cloud gains');
  for (const c of [0, 1, 2]) assert.ok(Math.abs(mean(r.ch[c], [238, 118, 263, 143]) / mean(img.ch[c], [238, 118, 263, 143]) - 1) < 0.02, `the glow stays, channel ${c}`);
});

test('the colour of the object stays', () => {
  const img = colour(), r = mixHa(img, haOf(1e-4)), strength = i => { const m = i.ch.map(a => mean(a, OBJECT) - 0.001); return (Math.max(...m) - Math.min(...m)) / Math.max(...m); }; assert.ok(Math.abs(strength(r) - strength(img)) < 0.01); for (const a of r.ch) assert.ok(a.every(Number.isFinite));
});

test('a Ha of something else, or without an object, is not used', () => {
  const other = { W, H, ch: [noisy(make((x, y) => LIGHT[(H - 1 - y) * W + (W - 1 - x)]), 1e-4, 5, { gain: 2.5, base: 0.0007 })] }, a = mixHa(colour(), other); assert.equal(a.used, false); assert.ok(a.reason); assert.equal(a.ch, null);
  assert.equal(mixHa(colour(), { W, H, ch: [noisy(new Float32Array(N), 1e-4, 5, { base: 0.001 })] }).used, false); assert.throws(() => mixHa(colour(), { W: 5, H: 5, ch: [new Float32Array(25)] }), /size/);
});

test('hydrogen nebulae and remnants in colour get their Ha before the stretch, everything else as before', () => {
  const brief = (classification, dataDescription = {}) => ({ target: { classification }, dataDescription });
  assert.deepEqual([brief('emission_nebula'), brief('supernova_remnant'), brief('galaxy_spiral'), brief('reflection_nebula'), brief('emission_nebula', { narrowband: true, workflow: 'HOO' })].map(haComesFirst), [true, true, false, false, false]);
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8'), at = s => { const i = src.indexOf(s); assert.ok(i > 0, s); assert.equal(src.indexOf(s, i + 1), -1, `${s} once`); return i; };
  assert.ok(at('await liftReflection(ctx, targetName)') < at('await haBeforeStretch(ctx, targetName') && at('await haBeforeStretch(ctx, targetName') < at('await runRecipeStage(ctx') && at('await runRecipeStage(ctx') < at('if (!haFile) await prepareLinearHa();'));
});

test('the Ha goes into the open view through files; what cannot be mixed leaves the picture alone and says why', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-')), img = colour(), file = path.join(dir, 'ha.xisf'), calls = [], put = []; writeXisf(file, W, H, 1, haOf(1e-4).ch);
  const ops = { save: async (c, v, f) => { calls.push(`save ${v}`); writeXisf(f, W, H, 3, img.ch); }, open: async (c, f, id) => { put.push(readPicture(f)); calls.push(`open ${id}`); }, copy: async (c, v) => calls.push(`copy ${v}`), close: async () => {} }, log = [];
  const go = prepare => haBeforeStretch({}, 'IC1805', { prepare, ops, log: m => log.push(m) }), r = await go(async () => file); assert.equal(r.used, true); assert.equal(r.ch, undefined, 'only numbers go into the record'); assert.deepEqual(calls, ['save IC1805', 'open IC1805__px', 'copy IC1805']);
  assert.ok(error(put[0].ch[0], LIGHT) < error(img.ch[0], LIGHT) / 1.3); assert.match(log.join(), /Ha master: weight \d\.\d+ in the object, the light broader than \d+ px from the red, \d\.\d times less grain/);
  writeXisf(file, W, H, 1, [new Float32Array(N).fill(0.001)]); const no = await go(async () => file); assert.equal(no.used, false); assert.ok(no.reason); assert.equal(put.length, 1);
  assert.match((await go(async () => path.join(dir, 'none.xisf'))).reason, /none\.xisf/); await assert.rejects(go(async () => { throw new Error('no licence'); }), /no licence/, 'a tool that fails stops the run, as before'); fs.rmSync(dir, { recursive: true });
});
