// The brightness of a Milky Way field: one curve from the linear light, bent as far as the light of this field needs (agents/ops/field-tone.mjs), as the stretch of the preparation (agents/llm/field-stretch.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { FIELD_TONE, fieldTone, settleFieldTone } from '../agents/ops/field-tone.mjs';
import { createFieldStretch } from '../agents/llm/field-stretch.mjs';
import { saveFieldMaps } from '../agents/ops/field-colour.mjs';

const W = 900, H = 600, N = W * H, SKY = 1e-3, lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const spot = (x, y, a, b, r) => Math.exp(-(((x - a) ** 2 + (y - b) ** 2) / (2 * r * r)));
/** Dark ground at the left, a wide cloud of height 1 on the right, a small one `peak` times as high whose surface varies by 10 % either way; `more(x, y)` on top. In units of 1e-3 above the sky. */
const light = (peak, more = () => 0) => { const a = new Float32Array(N); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = SKY + 1e-3 * (Math.min(1, Math.max(0, (x - 350) / 250)) * (0.9 + 0.1 * Math.sin(y / 40)) + (peak * (1 + 0.1 * Math.sin(x / 5) * Math.sin(y / 5)) - 1) * Math.min(1, 1.6 * spot(x, y, 700, 300, 24)) + more(x, y)); return { W, H, ch: [a, a, a] }; };
const Y = (r, x, y) => lum(...r.ch.map(a => a[y * W + x])), mean = (r, x, y, n = 6) => { let s = 0; for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) s += Y(r, x + i, y + j); return s / (2 * n + 1) ** 2; };

test('the ground is dark, the clouds are bright, the top stays below white: alike for a field with little range and one with much', () => {
  const r = [1.6, 4].map(p => fieldTone(light(p), { sky: SKY, look: 'ghs-middle' })); for (const o of r) { assert.ok(Math.abs(mean(o, 100, 300) - 0.07) < 0.003, `ground ${mean(o, 100, 300)}`); assert.ok(o.ch[0].every(v => v < 0.96)); assert.ok(mean(o, 700, 300) > 0.6, `top ${mean(o, 700, 300)}`); }
  assert.ok(r[1].bend > 2 * r[0].bend, `${r[0].bend} ${r[1].bend}`); assert.ok(Math.abs(mean(r[0], 850, 520) - mean(r[1], 850, 520)) < 0.12, `${mean(r[0], 850, 520)} ${mean(r[1], 850, 520)}`);
});

test('the brightest cloud keeps its structure, five steps of 255 and more for 10 % of its light: no flat patch', () => {
  // the bright clouds of Cygnus stand at 0.63 of the highest light, those of Aquila and Sagittarius at 0.41
  for (const p of [1.4, 1.6, 2, 2.6]) { const o = fieldTone(light(p), { sky: SKY, look: 'ghs-middle' }), v = []; for (let y = 285; y < 316; y++) for (let x = 685; x < 716; x++) v.push(Y(o, x, y)); v.sort((a, b) => a - b); assert.ok(v[Math.floor(0.95 * v.length)] - v[Math.floor(0.05 * v.length)] > 0.02, `${p}: ${v[Math.floor(0.05 * v.length)]} to ${v[Math.floor(0.95 * v.length)]}`); }
});

test('structure of the wide clouds comes out a little stronger than in the light, the grain does not', () => {
  // waves of 48 px and a grid of single pixels, 5 % either way each, on the wide cloud (its light is 1 there, but for the slow wave)
  const waves = (x, y) => (x > 700 ? 0.05 * Math.sin(x / 7.6) : 0), grid = (x, y) => (x > 700 ? 0.05 * ((x + y) % 2 ? 1 : -1) : 0), plain = fieldTone(light(1.6), { sky: SKY, look: 'ghs-middle' }), part = (more, at) => { const o = fieldTone(light(1.6, more), { sky: SKY, look: 'ghs-middle' }), v = []; for (let x = 780; x < 860; x++) for (let y = 505; y < 509; y++) v.push(Math.abs(Y(o, x, y) - Y(plain, x, y)) / (Y(plain, x, y) - 0.07)); return v.reduce((a, b) => a + b, 0) / v.length / at; };
  const structure = part(waves, 0.05 * 2 / Math.PI), grain = part(grid, 0.05); assert.ok(structure > 1.1 && structure < 1.6, `structure ${structure}`); assert.ok(grain < 1.02, `grain ${grain}`);
});

test('a small nebula many times as bright as the clouds around it keeps its structure below white, a red one in its red too', () => {
  for (const lift of [1, 1.6]) {
    const o = fieldTone(light(1.6, (x, y) => 5 * spot(x, y, 800, 450, 12)), { sky: SKY, look: 'ghs-middle', lift: () => lift }), v = [0, 14, 20, 26].map(d => lift * Y(o, 800 + d, 450)); assert.ok(v[0] < 0.98, v.join(' ')); for (let i = 1; i < 4; i++) assert.ok(v[i - 1] - v[i] > 0.007, v.join(' '));
  }
});

test('a rest of a removed star does not count as the top of the clouds', () => {
  const plain = fieldTone(light(1.6), { sky: SKY, look: 'ghs-middle' }), rests = fieldTone(light(1.6, (x, y) => (x % 90 === 45 && y % 90 === 45 ? 30 : 0)), { sky: SKY, look: 'ghs-middle' }); assert.ok(Math.abs(mean(plain, 850, 520) - mean(rests, 850, 520)) < 0.03, `${mean(plain, 850, 520)} ${mean(rests, 850, 520)}`);
});

test('small dark specks where stars were removed are filled for the larger part, dust lanes stay', () => {
  const at = [800, 150], o = fieldTone(light(1.6, (x, y) => -0.5 * spot(x, y, ...at, 1.2) - 0.5 * spot(x, y, 800, 450, 25)), { sky: SKY, look: 'ghs-middle' }), whole = fieldTone(light(1.6), { sky: SKY, look: 'ghs-middle' });
  const speck = Y(whole, ...at) - Y(o, ...at), lane = Y(whole, 800, 450) - Y(o, 800, 450); assert.ok(lane > 0.12, `lane ${lane}`); assert.ok(speck < 0.55 * lane, `speck ${speck}, lane ${lane}`);
});

test('the three looks differ in how bright the clouds are, a black border stays black', () => {
  // also in a field with so little range that the least bend decides, as in Cygnus
  for (const peak of [4, 1.3]) { const img = light(peak), [c, m, b] = ['ghs-calm', 'ghs-middle', 'ghs-bold'].map(look => mean(fieldTone(img, { sky: SKY, look }), 850, 520)); assert.ok(m - c > 0.02 && b - m > 0.02, `${peak}: ${c} ${m} ${b}`); }
  const edge = light(1.6); edge.ch = edge.ch.map(a => a.map((v, k) => (k % W < 30 ? 0 : v))); const o = fieldTone(edge, { sky: SKY, look: 'ghs-middle' }); assert.equal(Y(o, 10, 300), 0); assert.ok(Math.abs(mean(o, 45, 300) - 0.07) < 0.004);
});

test('later the clouds go back to the brightness of their look, and only when they are clearly off it; colours, ground and top stay', () => {
  const o = fieldTone(light(4), { sky: SKY, look: 'ghs-middle' }), img = { W, H, ch: [1.1, 1, 0.8].map((t, c) => o.ch[c].map(v => Math.min(1, v * t))) }, same = settleFieldTone(img, { sky: 0.07, cloud: FIELD_TONE.bright['ghs-middle'] }); assert.equal(same.ch, img.ch, 'already there');
  const up = settleFieldTone(img, { sky: 0.07, cloud: FIELD_TONE.bright['ghs-middle'] + 0.12 }); assert.ok(mean(up, 850, 520) > mean(img, 850, 520) + 0.05); assert.ok(Math.abs(mean(up, 100, 300) - mean(img, 100, 300)) < 0.01); const k = 520 * W + 850; assert.ok(Math.abs(up.ch[0][k] / up.ch[2][k] - 1.1 / 0.8) < 1e-3);
  assert.ok(Math.abs(up.after - FIELD_TONE.bright['ghs-middle'] - 0.12) < 0.02, `${up.after}`); const down = settleFieldTone(img, { sky: 0.07, cloud: 0.3 }); assert.ok(Math.abs(down.after - 0.3) < 0.02, `${down.after}`);
});

test('as the stretch of the preparation: measured once, every look on its own copy, in the colours of the clouds; without the maps it says so', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'field-')), 'milky-way.json'), one = light(1.6), tint = [1.25, 1, 0.75], linear = { W, H, ch: tint.map(t => one.ch[0].map(v => SKY + (v - SKY) * t)) }; fs.writeFileSync(file, JSON.stringify({ pedestal: SKY, wanted: tint.map(t => t / lum(...tint)), response: [[0.206, -0.145], [-0.110, -0.128], [-0.399, -0.132]] })); await saveFieldMaps({}, 'A', null, file, { read: async () => linear });
  const brief = { target: { classification: 'milky_way' }, dataDescription: { workflow: 'RGB', channels: {} }, _milkyWay: { file } }, lines = [], views = { A: linear, A_middle: linear }, rows = []; for (let j = 0; j < 300; j++) { const h = j / 300; rows.push([...tint.map(t => SKY + 1e-3 * h * t), 1e-5, 1e-5]); }
  const s = createFieldStretch({ ctx: {}, brief, log: l => lines.push(l), ops: { measure: async () => rows, pixelsOf: async (_c, id) => views[id], onPixels: async (_c, id, work) => { const r = work(views[id]); views[id] = { W, H, ch: r.ch }; return r; } } }); await s.measure('A'); assert.ok(s.scene.sky > 0 && s.scene.parts.length === 4); assert.equal(views.A, linear); assert.ok(s.scene.clouds['ghs-calm'] < s.scene.clouds['ghs-middle'] && s.scene.clouds['ghs-middle'] < s.scene.clouds['ghs-bold'], 'the levels the curves give are noted for the later steps');
  const info = await s.stretcher('ghs-middle')('A_middle'); assert.equal(info.variant, 'ghs-middle'); assert.ok(Math.abs(info.levels.bright - s.scene.clouds['ghs-middle']) < 1e-6 && info.bend >= FIELD_TONE.least['ghs-middle'] && info.levels.sky > 0); const [r, g, b] = views.A_middle.ch.map(a => a[520 * W + 850]); assert.ok(r > g && g > b, `${r} ${g} ${b}`); assert.ok(lines.some(l => /ghs-middle/.test(l)));
  await assert.rejects(createFieldStretch({ ctx: {}, brief: { ...brief, _milkyWay: { file: '/not/there.json' } }, ops: { measure: async () => rows } }).measure('A'), /maps/);
});
