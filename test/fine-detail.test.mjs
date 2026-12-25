// Fine sharpening of a finished starless picture (agents/ops/fine-detail.mjs): what is measured, how strong it gets, and that
// PixInsight is asked for exactly that. How the pictures look was judged by eye (trials of 2026-12-24 and 2026-12-25).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DETAIL_ROWS, FINE, finePlan, fineExpressions, sharpenFine } from '../agents/ops/fine-detail.mjs';

const detailRows = new Function(`${DETAIL_ROWS}; return detailRows;`)();
/** Reads a picture given as a function of the pixel. */
const reader = f => (x, y, w, h) => { const a = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) a[j * w + i] = f(x + i, y + j); return a; };

test('rows: brightness, detail and finest layer of each block, without the edge and what lies outside the picture', () => {
  const Y = reader(x => (x < 80 ? 0.1 : 0.4)), D = reader((x, y) => (x < 80 ? 0 : (x + y) % 2 ? 0.02 : -0.02)), F = reader((x, y) => ((x + y) % 2 ? 0.01 : -0.01)), rows = detailRows(Y, D, F, 160, 112);
  assert.equal(rows.length, 6 * 3, 'of 10 x 7 blocks the two outermost on every side are left out');
  assert.deepEqual([...new Set(rows.map(r => r.join()))].sort(), ['0.1,0,0.01', '0.4,0.02,0.01']);
  const hole = detailRows(reader((x, y) => (x === 50 && y === 50 ? 0 : 0.1)), D, F, 160, 112); assert.equal(hole.length, 17, 'a block with an empty pixel is left out');
  const some = detailRows(Y, D, F, 1600, 1600, 100).length; assert.ok(some > 60 && some <= 100, `a big picture is sampled: ${some}`);
});

/** Blocks of a picture: `sky` empty ones, then an object of `n` blocks. Grain in the detail layer is 0.3 of the finest layer everywhere; detail runs from the grain to `rich`. */
const blocks = ({ sky = 600, n = 400, level = 0.24, finest = 0.01, rich = 0.02 }) => [...Array.from({ length: sky }, (_, i) => [0.07 * (1 + 0.02 * ((i % 11) / 5 - 1)), 0.003 * (1 + 0.1 * ((i % 7) / 3 - 1)), 0.01]), ...Array.from({ length: n }, (_, i) => { const t = i / (n - 1), g = 0.3 * finest; return [level * (0.7 + 0.6 * ((i * 0.618) % 1)), t < 0.15 ? g : g + (rich - g) * (t - 0.15) / 0.75, finest]; })];

test('the strength follows from the picture: half of what would bring the richest tenth of the object to the crispest detail that looked good', () => {
  const rosette = finePlan(blocks({ rich: 0.0153 })), m33 = finePlan(blocks({ rich: 0.023 }));
  assert.ok(Math.abs(rosette.detail - 0.0153) < 0.0005, String(rosette.detail)); assert.ok(Math.abs(rosette.grain - 0.3) < 0.01, `grain in the detail for every bit in the finest layer: ${rosette.grain}`);
  assert.ok(Math.abs(rosette.strength - 1.1) < 0.05, `the user chose half of the Rosette's 2.2: ${rosette.strength}`); assert.ok(Math.abs(m33.strength - 0.5) < 0.05, `and of M33's 1.0: ${m33.strength}`);
  assert.equal(finePlan(blocks({ rich: 0.01 })).strength, FINE.most / 2, 'weak detail is not forced'); assert.equal(finePlan(blocks({ rich: 0.05 })).strength, 0, 'crisp already');
  const half = finePlan(blocks({ rich: 0.0153 }), 0.5); assert.ok(Math.abs(half.strength - rosette.strength / 2) < 1e-9, 'a softer version is a share of it');
});

test('the brightness it works in runs from the sky to the middle of the object', () => {
  const p = finePlan(blocks({})); assert.ok(Math.abs(p.sky - 0.07) < 0.002, String(p.sky)); assert.ok(p.full > 0.22 && p.full < 0.28, String(p.full));
});

test('nothing to sharpen: no object, or nothing in it but grain, however strong that is', () => {
  assert.equal(finePlan(blocks({ n: 0 })), null); assert.equal(finePlan([]), null); assert.equal(finePlan(blocks({ n: 5 })), null);
  const flat = finePlan(blocks({ rich: 0.0035 })); assert.equal(flat.strength, 0); assert.equal(flat.share, 0);
  assert.equal(finePlan(blocks({ finest: 0.04, rich: 0.0125 })).strength, 0, 'a grainy object: its grain is not taken for detail'); assert.ok(finePlan(blocks({ rich: 0.0153 })).share > 0.7);
});

/** The PixelMath of the step, calculated here for one pixel. `detail`, `finest` = strength of both layers around it, `wide` = of the detail in a wider surrounding. */
function pixel(plan, { rgb, d, detail, finest = 0.01, wide = 0, mono = false, level }) {
  const Y = mono ? rgb[0] : 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2], { expression, symbols } = fineExpressions(plan, { y: 'Y', d: 'D', e: 'E', w: 'W', s: 'S', f: 'F' }, { mono });
  const js = expression.replace(/\$T\[(\d)\]/g, 'T[$1]').replace(/\$T/g, 'T[k]').split(';').map(x => x.trim()), last = js.pop();
  const f = new Function('T', 'k', 'Y', 'D', 'E', 'W', 'S', 'F', 'min', 'max', 'sqrt', 'abs', 'iif', `var ${symbols}; ${js.join('; ')}; return ${last};`);
  return rgb.map((_, k) => f(rgb, k, Y, d, detail ** 2, wide ** 2, level ?? Y, finest ** 2, Math.min, Math.max, Math.sqrt, Math.abs, (c, a, b) => (c ? a : b)));
}
const PLAN = { sky: 0.07, full: 0.24, grain: 0.3, detail: 0.015, strength: 1 }, of = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], same = (a, b, why) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${why}: ${a}`));

test('detail grows, light and dark alike, and keeps its colour; grain and sky stay as they are', () => {
  const rgb = [0.5, 0.25, 0.2], up = pixel(PLAN, { rgb, d: 0.02, detail: 0.02 }), down = pixel(PLAN, { rgb, d: -0.02, detail: 0.02 });
  assert.ok(of(up) - of(rgb) > 0.017 && of(up) - of(rgb) < 0.02, String(of(up) - of(rgb))); assert.ok(Math.abs(of(up) * of(down) - of(rgb) ** 2) < 1e-9, 'by the same factor'); for (const c of [up, down]) assert.ok(Math.abs(c[0] / c[1] - 2) < 1e-9 && Math.abs(c[0] / c[2] - 2.5) < 1e-9, 'same colour');
  same(pixel(PLAN, { rgb, d: 0.004, detail: 0.004 }), rgb, 'grain'); same(pixel(PLAN, { rgb, d: 0.02, detail: 0.02, finest: 0.05 }), rgb, 'as strong, but in a grainy place'); same(pixel(PLAN, { rgb: [0.07, 0.07, 0.07], d: 0.01, detail: 0.03 }), [0.07, 0.07, 0.07], 'sky');
  assert.ok(pixel(PLAN, { rgb: [0.25], d: 0.02, detail: 0.02, mono: true })[0] > 0.265, 'one channel');
});

test('detail that is strong already is left alone: dark globules do not turn into black holes', () => {
  const gain = (detail) => (pixel({ ...PLAN, strength: 2.2 }, { rgb: [0.4, 0.4, 0.4], d: -0.01, detail })[0] - 0.4) / -0.01, g = [0.012, 0.02, 0.035, 0.05, 0.07, 0.1].map(gain);
  assert.ok(g[1] > 1.5, `weak detail gets its share: ${g}`); assert.ok(g[2] < g[1] && g[3] < g[2], `less and less: ${g}`); assert.ok(g[3] < 0.6 && g[3] > 0.3, `still a little at 0.05: ${g}`); assert.ok(Math.abs(g[4]) < 1e-9 && Math.abs(g[5]) < 1e-9, `none: ${g}`);
});

test('small dark spots do not turn into black specks, nor do dark red ones of a narrowband picture', () => {
  const spot = pixel(PLAN, { rgb: [0.2, 0.2, 0.2], d: -0.1, detail: 0.02, level: 0.3 })[0]; assert.ok(spot > 0.13 && spot < 0.15, `a deep dip gets a third darker, not half: ${spot}`);
  const rgb = [0.457, 0.054, 0], red = pixel(PLAN, { rgb, d: -0.07, detail: 0.02, level: 0.25 }); assert.ok(red[0] > 0.34 && red[0] < 0.38, `its brightness is nearly all green, its red is three times that: ${red}`); assert.ok(Math.abs(red[0] / red[1] - rgb[0] / rgb[1]) < 1e-9, 'same colour');
  const nebula = pixel(PLAN, { rgb: [0.4, 0.2, 0.2], d: -0.02, detail: 0.02 }), Y = of([0.4, 0.2, 0.2]); assert.ok(Math.abs(of(nebula) - Y / (1 + 0.0191 / Y)) < 0.0005, `the red of an ordinary picture is not held back: ${of(nebula)}`);
});

test('no dark ring around a bright knot: next to strong detail the gain is held back as well', () => {
  const ring = wide => 0.14 - pixel({ ...PLAN, strength: 1.5 }, { rgb: [0.14, 0.14, 0.14], d: -0.02, detail: 0.02, wide })[0];
  assert.ok(ring(0.01) > 0.01, 'ordinary surroundings'); assert.ok(Math.abs(ring(0.01) - ring(0.0)) < 1e-9, 'they change nothing'); assert.ok(Math.abs(ring(0.05)) < 1e-9, `beside a knot: ${ring(0.05)}`);
  const grainy = pixel(PLAN, { rgb: [0.3, 0.3, 0.3], d: 0.005, detail: 0.004, wide: 0.02 }); assert.ok(Math.abs(grainy[0] - 0.3) < 1e-9, 'grain near detail is still grain');
});

test('bright parts do not burn out, and dark lanes do not fall below the sky', () => {
  let before = 0; const strong = { ...PLAN, strength: 2.2 };
  for (const v of [0.7, 0.8, 0.9, 0.94]) { const [r] = pixel(strong, { rgb: [v, v * 0.9, v * 0.9], d: 0.08, detail: 0.018 }); assert.ok(r >= v && r <= 0.95 + 1e-9, `${v} -> ${r}`); assert.ok(r > before, 'order of brightness stays'); before = r; }
  same(pixel(strong, { rgb: [0.97, 0.96, 0.96], d: 0.05, detail: 0.018 }), [0.97, 0.96, 0.96], 'what was there already is left alone');
  const red = pixel(strong, { rgb: [0.9, 0.1, 0.1], d: 0.08, detail: 0.018 }); assert.ok(Math.abs(red[0] - 0.95) < 1e-9 && Math.abs(red[0] / red[1] - 9) < 1e-6, `a red nebula is stopped by its red, in its own colour: ${red}`);
  same(pixel(strong, { rgb: [0.12, 0.12, 0.12], d: -0.09, detail: 0.018, level: 0.3 }), [0.07, 0.07, 0.07], 'down to the sky'); same(pixel(strong, { rgb: [0.05, 0.05, 0.05], d: -0.09, detail: 0.018, level: 0.3 }), [0.05, 0.05, 0.05], 'one darker than the sky before stays as it was');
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
  const { text } = await t.handler(ctx, null, {}, { view_id: 'V' }); assert.match(text, /strength 1\.[01]\d/); assert.match(text, /0\.015\d.*0\.042/); assert.ok(sent.some(c => c.includes("win('V')") && /\$T\*q/.test(c)));
  const half = (await t.handler(ctx, null, {}, { view_id: 'V', amount: 0.5 })).text; assert.match(half, /strength 0\.5\d/); assert.match((await t.handler(ctx, null, {}, { view_id: 'V', amount: 9 })).text, /strength 1\.6\d/, 'at most one and a half times what the picture asks for');
  const flat = { ...ctx, pjsr: async () => ({ outputs: { consoleOutput: '[]' } }) }; assert.match((await t.handler(flat, null, {}, { view_id: 'V' })).text, /nothing changed/i);
  const broken = { ...ctx, pjsr: async (c) => (/detailRows/.test(c) ? { status: 'error', error: { message: 'no view V' } } : { outputs: { consoleOutput: 'ok' } }) }; assert.match((await t.handler(broken, null, {}, { view_id: 'V' })).text, /^ERROR.*no view V/);
});
