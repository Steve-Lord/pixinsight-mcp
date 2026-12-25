// Fine sharpening of a finished starless picture (agents/ops/fine-detail.mjs): what is measured, how strong it gets, and that
// PixInsight is asked for exactly that. How the pictures look was judged by eye (trials of 2026-12-24 and 2026-12-25).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DETAIL_ROWS, FINE, finePlan, fineExpressions, sharpenFine } from '../agents/ops/fine-detail.mjs';

const detailRows = new Function(`${DETAIL_ROWS}; return detailRows;`)();
/** Reads a picture given as a function of the pixel. */
const reader = f => (x, y, w, h) => { const a = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) a[j * w + i] = f(x + i, y + j); return a; };

test('rows: brightness and detail of each block, without the edge and what lies outside the picture', () => {
  const rows = detailRows(reader((x) => (x < 80 ? 0.1 : 0.4)), reader((x, y) => (x < 80 ? 0 : (x + y) % 2 ? 0.02 : -0.02)), 160, 112);
  assert.equal(rows.length, 6 * 3, 'of 10 x 7 blocks the two outermost on every side are left out');
  assert.deepEqual([...new Set(rows.map(r => r.join()))].sort(), ['0.1,0', '0.4,0.02']);
  const hole = detailRows(reader((x, y) => (x === 50 && y === 50 ? 0 : 0.1)), reader(() => 0.01), 160, 112); assert.equal(hole.length, 17, 'a block with an empty pixel is left out');
});

/** Blocks of a picture: `sky` empty ones, then an object of `n` blocks whose detail runs from the grain to `rich`. */
const blocks = ({ sky = 600, n = 400, level = 0.24, grain = 0.004, rich = 0.02 }) => [...Array.from({ length: sky }, (_, i) => [0.07 * (1 + 0.02 * ((i % 11) / 5 - 1)), 0.002]), ...Array.from({ length: n }, (_, i) => { const t = i / (n - 1); return [level * (0.7 + 0.6 * ((i * 0.618) % 1)), t < 0.15 ? grain : grain + (rich - grain) * (t - 0.15) / 0.75]; })];

test('the strength follows from the picture: the richest tenth of the object gets the wanted detail, up to a limit', () => {
  const rosette = finePlan(blocks({ rich: 0.0153 })), m33 = finePlan(blocks({ rich: 0.023, grain: 0.0032 }));
  assert.ok(Math.abs(rosette.detail - 0.0153) < 0.0005, String(rosette.detail)); assert.ok(Math.abs(rosette.grain - 0.004) < 1e-6);
  assert.ok(Math.abs(rosette.strength - 2.2) < 0.1, `the Rosette was good at 2.2: ${rosette.strength}`); assert.ok(Math.abs(m33.strength - 1.0) < 0.1, `M33 at 1.0: ${m33.strength}`);
  assert.equal(finePlan(blocks({ rich: 0.01 })).strength, FINE.most, 'weak detail is not forced'); assert.equal(finePlan(blocks({ rich: 0.05 })).strength, 0, 'crisp already');
  const half = finePlan(blocks({ rich: 0.0153 }), 0.5); assert.ok(Math.abs(half.strength - rosette.strength / 2) < 1e-9, 'a softer version is a share of it');
});

test('the brightness it works in runs from the sky to the middle of the object', () => {
  const p = finePlan(blocks({})); assert.ok(Math.abs(p.sky - 0.07) < 0.002, String(p.sky)); assert.ok(p.full > 0.22 && p.full < 0.28, String(p.full));
});

test('nothing to sharpen: no object, or nothing in it but grain', () => {
  assert.equal(finePlan(blocks({ n: 0 })), null); assert.equal(finePlan([]), null); assert.equal(finePlan(blocks({ n: 5 })), null);
  assert.equal(finePlan(blocks({ rich: 0.0045 })).strength, 0, 'detail no stronger than the grain is grain');
});

/** The PixelMath of the step, calculated here for one pixel. */
function pixel(plan, { rgb, d, energy, level = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] }) {
  const { expression, symbols } = fineExpressions(plan, { y: 'Y', d: 'D', e: 'E', s: 'S' });
  const js = expression.replace(/\$T\[(\d)\]/g, 'T[$1]').replace(/\$T/g, 'T[k]').split(';').map(x => x.trim()), last = js.pop();
  const f = new Function('T', 'k', 'Y', 'D', 'E', 'S', 'min', 'max', 'sqrt', 'iif', `var ${symbols}; ${js.join('; ')}; return ${last};`);
  return [0, 1, 2].map(k => f(rgb, k, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2], d, energy, level, Math.min, Math.max, Math.sqrt, (c, a, b) => (c ? a : b)));
}
const PLAN = { sky: 0.07, full: 0.24, grain: 0.004, detail: 0.015, strength: 2 };

test('detail grows, light and dark alike, and keeps its colour; grain and sky stay as they are', () => {
  const rgb = [0.5, 0.25, 0.2], Y = 0.2126 * 0.5 + 0.7152 * 0.25 + 0.0722 * 0.2, rich = { energy: 0.03 ** 2 };
  const up = pixel(PLAN, { rgb, d: 0.02, ...rich }), down = pixel(PLAN, { rgb, d: -0.02, ...rich }), of = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  assert.ok(of(up) > Y + 0.03 && of(up) < Y + 0.04, String(of(up) - Y)); assert.ok(Math.abs((of(up) - Y) + (of(down) - Y)) < 1e-9, 'evenly'); for (const c of [up, down]) assert.ok(Math.abs(c[0] / c[1] - 2) < 1e-9 && Math.abs(c[0] / c[2] - 2.5) < 1e-9, 'same colour');
  assert.deepEqual(pixel(PLAN, { rgb, d: 0.004, energy: 0.004 ** 2 }), rgb, 'grain'); assert.deepEqual(pixel(PLAN, { rgb: [0.07, 0.07, 0.07], d: 0.01, ...rich }).map(x => +x.toFixed(9)), [0.07, 0.07, 0.07], 'sky');
});

test('bright parts do not burn out, and dark lanes do not fall below the sky', () => {
  const rich = { energy: 0.1 ** 2 }; let before = 0;
  for (const v of [0.7, 0.8, 0.9, 0.94]) { const [r] = pixel(PLAN, { rgb: [v, v * 0.9, v * 0.9], d: 0.08, ...rich }); assert.ok(r >= v && r <= 0.95 + 1e-9, `${v} -> ${r}`); assert.ok(r > before, 'order of brightness stays'); before = r; }
  assert.deepEqual(pixel(PLAN, { rgb: [0.97, 0.96, 0.96], d: 0.05, ...rich }), [0.97, 0.96, 0.96], 'what was there already is left alone');
  const dark = pixel(PLAN, { rgb: [0.12, 0.12, 0.12], d: -0.09, ...rich, level: 0.3 }); assert.ok(Math.abs(dark[0] - 0.07) < 1e-9, String(dark[0])); assert.deepEqual(pixel(PLAN, { rgb: [0.05, 0.05, 0.05], d: -0.09, ...rich, level: 0.3 }).map(x => +x.toFixed(9)), [0.05, 0.05, 0.05], 'one darker than the sky before stays as it was');
});

const bench = (rows) => { const calls = []; return { calls, ops: { measure: async (_c, id) => { calls.push(['measure', id]); return rows; }, apply: async (_c, id, plan) => { calls.push(['apply', id, plan.strength]); }, close: async (_c, id) => { calls.push(['close', id]); } } }; };
test('the step measures, applies what the picture asks for, and always closes its helpers', async () => {
  const a = bench(blocks({ rich: 0.0153 })), r = await sharpenFine({}, 'V', { ops: a.ops }); assert.deepEqual(a.calls.map(c => c[0]), ['measure', 'apply', 'close']); assert.equal(r.strength, a.calls[1][2]);
  const crisp = bench(blocks({ rich: 0.06 })); assert.equal((await sharpenFine({}, 'V', { ops: crisp.ops })).strength, 0); assert.deepEqual(crisp.calls.map(c => c[0]), ['measure', 'close'], 'nothing to do');
  const none = bench([]); assert.equal(await sharpenFine({}, 'V', { ops: none.ops }), null); assert.deepEqual(none.calls.map(c => c[0]), ['measure', 'close']);
  const bad = bench(blocks({})); bad.ops.apply = async () => { throw new Error('PixelMath failed'); }; await assert.rejects(sharpenFine({}, 'V', { ops: bad.ops }), /PixelMath failed/); assert.equal(bad.calls.at(-1)[0], 'close');
});

test('the agents have it as a tool: named strength, amount within limits, refused on a picture with its stars', async () => {
  const { TOOL_CATALOG, buildToolSet } = await import('../agents/llm/tools.mjs'), t = TOOL_CATALOG.sharpen_fine; assert.deepEqual(t.definition.input_schema.required, ['view_id']);
  assert.ok(buildToolSet('giga_orchestrator').definitions.some(d => d.name === 'sharpen_fine'));
  const sent = [], ctx = { pjsr: async (code) => { sent.push(code); return { outputs: { consoleOutput: /detailRows\(read/.test(code) ? JSON.stringify(blocks({ rich: 0.0153 })) : 'ok' } }; }, listImages: async () => [] };
  const { text } = await t.handler(ctx, null, {}, { view_id: 'V' }); assert.match(text, /strength 2\.\d+/); assert.match(text, /0\.015\d.*0\.042/); assert.ok(sent.some(c => c.includes("win('V')") && /\$T\*q/.test(c)));
  const half = (await t.handler(ctx, null, {}, { view_id: 'V', amount: 0.5 })).text; assert.match(half, /strength 1\.\d+/); assert.match((await t.handler(ctx, null, {}, { view_id: 'V', amount: 9 })).text, /strength 3\.\d+/, 'at most one and a half times what the picture asks for');
  const flat = { ...ctx, pjsr: async () => ({ outputs: { consoleOutput: '[]' } }) }; assert.match((await t.handler(flat, null, {}, { view_id: 'V' })).text, /nothing changed/i);
  const broken = { ...ctx, pjsr: async (c) => (/detailRows/.test(c) ? { status: 'error', error: { message: 'no view V' } } : { outputs: { consoleOutput: 'ok' } }) }; assert.match((await t.handler(broken, null, {}, { view_id: 'V' })).text, /^ERROR.*no view V/);
});
