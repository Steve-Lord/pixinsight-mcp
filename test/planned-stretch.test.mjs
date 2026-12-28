// The GHS round worked out from the image: measuring, cleaning only when needed, applying, leaving versions out. No PixInsight.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK_ROWS, SPOT_LEVEL, colourExpressions, measureBlocks, applySequence, cleanLinear } from '../agents/ops/stretch-sequence.mjs';
import { createPlannedStretch, VariantSkipped, plannedInfo } from '../agents/llm/planned-stretch.mjs';
import { cleaningFor } from '../agents/llm/finish-goals.mjs';
import { LIGHT_CLEANING, LOOKS, colourShare, paler, whiteShare } from '../agents/llm/stretch-plan.mjs';
import { pictureLevels } from '../agents/ops/picture-levels.mjs';

const blockRows = new Function(`${BLOCK_ROWS}; return blockRows;`)();
/** An image from f(x, y, c), as the reader blockRows expects. */
const reader = (f) => (c, x0, y0, w, h) => { const a = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = f(x0 + x, y0 + y, c); return a; };

test('blocks: medians per colour, spread and grain; empty blocks left out; never more than asked', () => {
  const flat = blockRows(reader((x, y, c) => [0.3, 0.2, 0.1][c]), 64, 48, 3, 1000); assert.equal(flat.length, 12); assert.deepEqual(flat[0], [0.3, 0.2, 0.1, flat[0][3], flat[0][4]]); assert.ok(flat[0][3] < 1e-4 && flat[0][4] < 1e-6);
  const ramp = blockRows(reader(x => 0.1 + x * 0.001), 64, 16, 1, 1000); assert.equal(ramp[0].length, 3); assert.ok(Math.abs(ramp[1][0] - 0.1235) < 1e-6); assert.ok(ramp[0][1] > 0.004, 'a ramp spreads'); assert.ok(ramp[0][2] < 1e-6, 'but it is no grain');
  const rnd = (i => () => (i = (i * 16807) % 2147483647) / 2147483647)(7), g = () => (rnd() + rnd() + rnd() + rnd() - 2) * Math.sqrt(3), noisy = blockRows(reader(() => 0.2 + 0.01 * g()), 160, 160, 1, 1000), mean = k => noisy.reduce((s, r) => s + r[k], 0) / noisy.length;
  assert.ok(Math.abs(mean(1) - 0.01) < 0.001); assert.ok(Math.abs(mean(2) - 0.01) < 0.0015, `white noise: grain is its size (${mean(2)})`);
  assert.equal(blockRows(reader(x => (x === 20 ? 0 : 0.2)), 64, 16, 1, 1000).length, 3, 'a block with an empty pixel'); assert.ok(blockRows(reader(() => 0.2), 1600, 1600, 1, 900).length <= 900);
});

test('spot: the level 3 % of the pixels of the worst 50 px block lie above, by the strongest colour', () => {
  const spot = new Function(`${SPOT_LEVEL}; return spotLevel;`)(), rim = (n) => reader((x, y, c) => (y === 60 && x >= 100 && x < 100 + n ? [0.99, 0.5, 0.5][c] : [0.4, 0.2, 0.2][c]));
  assert.ok(Math.abs(spot(rim(50), 200, 150, 3) - 0.4) < 1e-6, '2 % of a block: a star or less'); const two = reader((x, y, c) => ((y === 60 || y === 61) && x >= 100 && x < 150 ? [0.99, 0.5, 0.5][c] : [0.4, 0.2, 0.2][c])); assert.ok(Math.abs(spot(two, 200, 150, 3) - 0.99) < 1e-6, '4 %: a rim');
  assert.ok(Math.abs(spot(reader(() => 0.3), 130, 70, 1) - 0.3) < 1e-6, 'one channel, edges cut short');
});

/** A PixelMath expression as a JavaScript function of the pixel t and the values of other views. */
function pixelMath(expr, symbols) { const js = expr.replace(/\$T\[(\d)\]/g, 't[$1]').replace(/\b(abs|min|max)\(/g, 'Math.$1(').replace(/\bln\(/g, 'Math.log(').replace(/\biif\(/g, 'iif('), parts = js.split(';'); return new Function('t', 'Yv', `const iif=(c,a,b)=>c?a:b; let ${symbols}; ${parts.slice(0, -1).join(';')}; return ${parts.at(-1)};`); }

test('colour: brightness follows the curve, the light above the sky keeps its colour, less so near the sky and in pale cores', () => {
  const scene = { sky: 0.01, sigma: 0.0005, shift: [0.0004, -0.0001, 0.0002], uneven: 0.0002, parts: [0.012, 0.014, 0.016, 0.03] }, at = { skyOut: 0.07, slope: 9 };
  for (const nebula of [true, false]) {
    const { expressions, symbols } = colourExpressions(scene, at, { nebula, y: 'Yv' }), f = expressions.map(e => pixelMath(e, symbols)), run = (t, y) => f.map(g => g(t, y));
    const ease = c => c.map(v => v * whiteShare(Math.max(...c), nebula)), px = [0.03, 0.014, 0.012], L = 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2], y = 0.5, d = L - scene.sky, gain = (y - 0.07) / d * colourShare(d, scene.uneven) * (nebula ? paler(d / 0.006, 0.02 / 0.006) : 1), want = ease(px.map((v, k) => y + (v - scene.shift[k] - L) * gain)), got = run(px, y);
    if (Math.max(...want) <= 1 && Math.min(...want) >= 0) got.forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 1e-9, `${v} ${want[k]}`));
    if (nebula) { const shell = [0.021, 0.0135, 0.0125], l = 0.2126 * shell[0] + 0.7152 * shell[1] + 0.0722 * shell[2]; assert.ok(l - scene.sky < 0.006); const c = (v) => v[0] - v[2], [a, b] = [run(shell, 0.2), run(shell, 0.4)]; assert.ok(Math.abs(c(b) / c(a) - (0.4 - 0.07) / (0.2 - 0.07)) < 1e-6, 'a bright shell keeps its colour'); 
      const flat = { ...scene, parts: [0.012, 0.014, 0.016, 0.0184] }, e = colourExpressions(flat, at, { nebula, y: 'Yv' }), g = e.expressions.map(x => pixelMath(x, e.symbols)), top = g.map(h => h([0.026, 0.0165, 0.0155], 0.5)), l2 = 0.2126 * 0.026 + 0.7152 * 0.0165 + 0.0722 * 0.0155 - 0.01; assert.ok(l2 / 0.006 > 1.2, 'above the bright parts'); assert.ok(Math.abs((top[0] - top[2]) - (0.0105 - 0.0002) * (0.5 - 0.07) / l2) < 1e-6, 'without a core even the brightest parts keep their colour'); }
    const full = run([0.2, 0.02, 0.01], 0.8); assert.ok(Math.max(...full) <= 1 + 1e-9 && Math.min(...full) >= 0, 'never past white or below black'); assert.ok(full[0] > full[1] && full[1] > full[2], 'and still the same colour');
    if (!nebula) { const reds = [0.88, 0.92, 0.96, 1].map(b => run([0.0315, 0.0295, 0.0255], b)); reds.forEach((c, i) => { if (i) assert.ok(c[0] > reds[i - 1][0] + 0.004, `the core of a galaxy keeps rising to its middle: ${reds.map(v => v[0])}`); assert.ok(c[0] < 0.95); }); const share = c => (c[0] - c[2]) / c[0]; assert.ok(share(reds[3]) > 0.85 * share(reds[0]), 'and keeps its colour'); }
    const sky = run([0.01 + 0.0004, 0.01 - 0.0001, 0.01 + 0.0002], 0.07); assert.ok(Math.max(...sky) - Math.min(...sky) < 1e-6, 'the sky is neutral');
  }
});

// NGC 604 in M33, 2026-12-27: ten times as bright as its pink ring in the raw data, its blue middle came out darker than that, as a blue hole.
test('a strongly coloured knot is never darker than what it outshines: its colour gives way, that of the core stays', () => {
  const at = { skyOut: 0.07, slope: 9 }, scene = { sky: 0.01, sigma: 0.0005, shift: [0, 0, 0], uneven: 0.0002, parts: [0.012, 0.014, 0.016, 0.03], lead: 0.08 }, made = s => { const { expressions, symbols } = colourExpressions(s, at, { nebula: false, y: 'Yv' }), f = expressions.map(e => pixelMath(e, symbols)); return (c, h, y) => { const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return f.map(g => g(c.map(v => 0.01 + h * v / l), y)); }; }, run = made(scene), before = made({ ...scene, lead: undefined }), light = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const ring = [1, 0.75, 0.95], blue = [0.6, 0.72, 1], warm = [1, 0.92, 0.8], [r, b] = [run(ring, 0.05, 0.8), run(blue, 0.3, 0.87)]; assert.ok(light(before(blue, 0.3, 0.87)) < light(before(ring, 0.05, 0.8)) + 0.01, 'the fault'); assert.ok(light(b) > light(r) + 0.02, `${light(r)} ${light(b)}`); assert.ok(Math.max(...b) > Math.max(...r) && Math.max(...b) < 0.97 && b[2] > b[1] && b[1] > b[0], `still blue: ${b}`);
  for (const [h, y] of [[0.05, 0.6], [0.2, 0.8], [0.4, 0.9]]) run(warm, h, y).forEach((v, i) => assert.ok(Math.abs(v - before(warm, h, y)[i]) < 0.004, `the core: ${v} ${before(warm, h, y)[i]}`)); run(blue, 0.05, 0.5).forEach((v, i) => assert.ok(Math.abs(v - before(blue, 0.05, 0.5)[i]) < 1e-9, 'below the top nothing changes'));
  let last = 0; for (let y = 0.4; y < 0.98; y += 0.02) { const v = light(run(blue, 0.3, y)); assert.ok(v > last, `rises with the light: ${last} ${v}`); last = v; }
});

const rowsOf = (grain, dim = 1) => Array.from({ length: 3000 }, (_, i) => { const u = (i * 0.6180339887) % 1, w = ((i * 0.7548776662) % 1 - 0.5) * 0.018, obj = i < 1200 ? 0.0005 * (0.15 + 3 * dim * (0.02 * u + 0.3 * u ** 4 + 0.7 * u ** 20)) : 0, L = 0.0005 * (1 + w) + obj, c = obj / 2; return [L + c, L - c * 0.25, L - c * 0.47, 3e-5, grain * Math.sqrt(L / 0.0005)]; });
/** A PixInsight that keeps, per view, how much it was cleaned; the grain falls with the cleaning. */
function fakeOps(grain, more = {}) {
  const views = { M: 0 }, calls = []; return { views, calls,
    measure: async (_c, id) => { calls.push(`measure ${id}`); return rowsOf(grain * (1 - 0.95 * views[id])); }, clone: async (_c, a, b) => { calls.push(`clone ${b}`); views[b] = views[a]; }, close: async (_c, id) => { delete views[id]; },
    clean: async (_c, id, s) => { calls.push(`clean ${id} ${s}`); views[id] = s; }, apply: async (_c, id, plan, scene, o) => { calls.push(`apply ${id} ${plan.passes.length > 0} ${o.nebula}`); }, ...more };
}

test('smooth data: no cleaning, three versions, each applied once with what it is meant to look like', async () => {
  const ops = fakeOps(1e-6), p = createPlannedStretch({ ctx: {}, nebula: true, log: () => {}, ops }); await p.measure('M');
  assert.deepEqual(ops.calls, ['measure M']); ops.views.A = 0; const info = await p.stretcher('ghs-bold')('A');
  assert.deepEqual(ops.calls.slice(1), ['apply A true true']); assert.equal(info.variant, 'ghs-bold'); assert.equal(info.clean, 0); assert.ok(info.levels.bright > 0.5 && info.levels.brightest < 0.88); assert.ok(info.passes.length >= 1 && info.blackPoint >= 0);
});

test('wanted levels can follow from the measured scene: a galaxy is stretched to what its finish wants', async () => {
  const asked = [], goals = (scene, look) => { asked.push([scene.parts.length, look]); return { sky: 0.07, faint: 0.2, middle: 0.36, bright: 0.7, brightest: 0.88 }; }, run = async o => { const p = createPlannedStretch({ ctx: {}, nebula: false, looks: ['ghs-middle'], log: () => {}, ops: fakeOps(1e-6), ...o }); await p.measure('M'); return p.plans['ghs-middle'].levels; };
  const own = await run({ goals }), usual = await run({}); assert.deepEqual(asked, [[4, 'ghs-middle']]); assert.ok(own.middle > usual.middle + 0.02, `${usual.middle} ${own.middle}`); assert.ok(Math.abs(own.sky - 0.07) < 0.01);
});

test('noisy data: tried on a copy, cleaned before the stretch only as far as needed', async () => {
  const ops = fakeOps(4.5e-5), p = createPlannedStretch({ ctx: {}, nebula: true, log: () => {}, ops }); await p.measure('M');
  assert.ok(ops.calls.includes('clean M__clean 0.6'), ops.calls.join()); assert.equal(ops.views.M, 0, 'the image itself is untouched'); assert.deepEqual(Object.keys(ops.views), ['M'], 'the copy is closed');
  ops.calls.length = 0; ops.views.A = 0; const info = await p.stretcher('ghs-bold')('A'); assert.ok(info.clean > 0); assert.deepEqual(ops.calls, [`clean A ${info.clean}`, 'apply A true true']);
});

test('a version that is not worth making is skipped with its reason; `always` makes it all the same', async () => {
  const ops = fakeOps(4e-4, { clean: async () => {} }), p = createPlannedStretch({ ctx: {}, nebula: true, log: () => {}, ops }); await p.measure('M'); ops.views.A = 0;
  const err = await p.stretcher('ghs-bold')('A').catch(e => e); assert.ok(err instanceof VariantSkipped); assert.match(err.message, /grain|dim|sky/); assert.equal((await p.stretcher('ghs-bold', { always: true })('A')).variant, 'ghs-bold');
});

test('beside the plan of a stronger gas a weak one is lifted further', async () => {
  const mono = (noise, spread) => Array.from({ length: 3000 }, (_, i) => { const u = (i * 0.6180339887) % 1, w = (i * 0.7548776662) % 1 - 0.5, obj = i < 1200 ? 0.0002 * (0.1 + u ** 2) : 0; return [0.02 + 1e-6 * w + obj, spread, noise]; }), views = { H: mono(1e-7, 4e-6), O: mono(1e-7, 3e-5) }, make = beside => createPlannedStretch({ ctx: {}, nebula: true, beside, looks: ['ghs-middle'], log: () => {}, ops: { ...fakeOps(0), measure: async (_c, id) => views[id] } });
  const h = make(); await h.measure('H'); const alone = make(), both = make(h); await alone.measure('O'); await both.measure('O'); const at = p => p.plans['ghs-middle'].levels; assert.ok(at(both).middle > at(alone).middle + 0.02, `${at(alone).middle} ${at(both).middle}`); assert.ok(Math.abs(at(both).bright - at(alone).bright) < 0.05);
});

test('two versions that come out alike: the middle one stays, whichever other it equals', async () => {
  const g = (bright, brightest) => ({ sky: 0.072, faint: 0.15, middle: 0.2, bright, brightest }), plans = async (goals) => { const p = createPlannedStretch({ ctx: {}, nebula: true, goals, log: () => {}, ops: fakeOps(2e-6) }); await p.measure('M'); return p.plans; };
  const a = await plans({ 'ghs-calm': g(0.54, 0.74), 'ghs-middle': g(0.54, 0.74), 'ghs-bold': g(0.66, 0.84) }); assert.equal(a['ghs-calm'].why?.kind, 'same'); assert.equal(a['ghs-middle'].why, null); assert.equal(a['ghs-bold'].why, null); assert.deepEqual(Object.keys(a), LOOKS, 'listed from calm to bold');
  const b = await plans({ 'ghs-calm': g(0.42, 0.64), 'ghs-middle': g(0.54, 0.74), 'ghs-bold': g(0.55, 0.74) }); assert.equal(b['ghs-bold'].why?.kind, 'same'); assert.equal(b['ghs-middle'].why, null); assert.equal(b['ghs-calm'].why, null);
});

test('the copy is closed when cleaning fails, and the plan without cleaning is used', async () => {
  const ops = fakeOps(4.5e-5, { clean: async () => { throw new Error('no licence'); } }), lines = [], p = createPlannedStretch({ ctx: {}, nebula: true, log: l => lines.push(l), ops }); await p.measure('M');
  assert.deepEqual(Object.keys(ops.views), ['M']); assert.match(lines.join('\n'), /no licence/); assert.equal(p.plans['ghs-middle'].clean, 0);
});

test('the scripts sent to PixInsight: working windows are closed, one channel goes through the curve alone', async () => {
  const run = async (scene) => { const codes = [], ctx = { log() {}, pjsr: async c => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: '0.07' } }; } }; await applySequence(ctx, 'V', { blackPoint: 0.001, passes: [{ D: 3, b: 2, SP: 0.01, HP: 0.9 }, { D: 1, b: 1, SP: 0.3, HP: 1 }] }, scene, { nebula: true }); return codes; };
  const colour = await run({ mono: false, sky: 0.01, sigma: 0.0005, shift: [0, 0, 0], uneven: 0.0002, parts: [0.012, 0.014, 0.016, 0.03] }), mono = await run({ mono: true, sky: 0.01, sigma: 0.0005, shift: [0], uneven: 0 });
  assert.match(colour.at(-1), /V__y'\)[\s\S]*forceClose/); assert.ok(colour.some(c => c.includes('GeneralizedHyperbolicStretch'))); assert.ok(!mono.join('').includes('V__y')); assert.equal(mono.length, 3, 'black point and two passes');
  const bad = { log() {}, pjsr: async c => (/expression1/.test(c) ? { status: 'error', error: { message: 'boom' } } : { status: 'ok', outputs: { consoleOutput: '0.07' } }) }, closed = []; const p = bad.pjsr; bad.pjsr = async c => { if (/forceClose/.test(c)) closed.push(c); return p(c); };
  await assert.rejects(applySequence(bad, 'V', { blackPoint: 0, passes: [{ D: 3, b: 2, SP: 0.01, HP: 0.9 }] }, { mono: false, sky: 0.01, sigma: 0.0005, shift: [0, 0, 0], uneven: 0.0002, parts: [0.012, 0.014, 0.016, 0.03] }, { nebula: true }), /boom/); assert.ok(closed.some(c => c.includes('V__y')), 'closed after a failure too');
  const seen = []; await measureBlocks({ pjsr: async c => { seen.push(c); return { status: 'ok', outputs: { consoleOutput: '[[1,2,3]]' } }; } }, 'V'); assert.match(seen[0], /getSamples/); await cleanLinear({ pjsr: async c => { seen.push(c); return { status: 'ok', outputs: {} }; } }, 'V', 0.6); assert.match(seen[1], /P\.denoise=0\.6;/);
});

// The core of M33, 20 to 40 times above the noise, came out as smooth blobs after 90 % noise reduction, and with coloured specks after none (2026-12-27).
test('cleaning can spare what stands far above the noise: the bright parts keep their own texture, and only their colour is cleaned', async () => {
  const seen = [], ctx = { pjsr: async c => { seen.push(c); return { status: 'ok', outputs: { consoleOutput: '{"w":4,"h":4,"ch":3}' } }; } }; await cleanLinear(ctx, 'V', 0.9, { sky: 0.01, sigma: 0.0001 }); const all = seen.join('\n');
  assert.deepEqual(seen.filter(c => /denoise/.test(c)).map(c => [/windowById\('(\w+)'\)/.exec(c)[1], +/P\.denoise=([\d.]+)/.exec(c)[1]]), [['V__soft', 0.4], ['V', 0.9]]); for (const v of ['V__raw', 'V__soft']) { assert.ok(all.indexOf(v) < all.indexOf('P.denoise'), 'the copies come first'); assert.match(seen.at(-1), new RegExp(`${v}[^]*forceClose`)); }
  const e = /P\.expression = '([^']+)'/.exec(all)[1]; assert.ok(!/pow|\^/.test(e)); const parts = e.split(';');
  /** One pixel: [r, g, b] as it was, gently and strongly cleaned; what channel c becomes. */
  const mix = (raw, soft, clean) => [0, 1, 2].map(c => { const js = s => s.replace(/(\$T|V__raw|V__soft)\[(\d)\]/g, (_, v, n) => `${v.replace('$', '_')}[${n}]`).replace(/(\$T|V__raw|V__soft)(?!\[)/g, (_, v) => `${v.replace('$', '_')}[${c}]`); return new Function('min', 'max', '_T', 'V__raw', 'V__soft', `let k, y; ${parts.slice(0, -1).map(js).join(';')}; return ${js(parts.at(-1))};`)(Math.min, Math.max, clean, raw, soft); }), L = p => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
  const at = n => { const s = 0.01 + n * 1e-4; return mix([s + 9e-5, s - 3e-5, s + 6e-5], [s + 2e-5, s, s + 1e-5], [s, s, s]).map(v => v - s); }, bright = at(40), faint = at(3); assert.ok(faint.every(v => Math.abs(v) < 1e-9), `faint: cleaned ${faint}`);
  assert.ok(Math.abs(L(bright) - L([9e-5, -3e-5, 6e-5])) < 1e-6, 'bright: its brightness as it was'); assert.ok(Math.abs(bright[0] - bright[1] - 2e-5) < 2e-6 && Math.abs(bright[2] - bright[1] - 1e-5) < 2e-6, `its colour as the gently cleaned one ${bright}`);
  seen.length = 0; const bad = { pjsr: async c => { seen.push(c); return /denoise/.test(c) ? { status: 'error', error: { message: 'no licence' } } : { status: 'ok', outputs: { consoleOutput: '{"w":4,"h":4,"ch":3}' } }; } }; await assert.rejects(cleanLinear(bad, 'V', 0.9, { sky: 0.01, sigma: 0.0001 }), /no licence/); assert.match(seen.at(-1), /V__raw[^]*forceClose/, 'closed after a failure too');
});

test('a separate luminance has one channel: its bright parts stay as they were, and no other channel is asked for', async () => {
  const seen = [], ctx = { pjsr: async c => { seen.push(c); return { status: 'ok', outputs: { consoleOutput: '{"w":4,"h":4,"ch":1}' } }; } }; await cleanLinear(ctx, 'L', 0.9, { sky: 0.01, sigma: 0.0001, mono: true });
  const e = /P\.expression = '([^']+)'/.exec(seen.join('\n'))[1]; assert.ok(!/\[\d\]/.test(e), e); const parts = e.split(';').map(s => s.replaceAll('$T', '_T')), mix = new Function('min', 'max', '_T', 'L__raw', 'L__soft', `let k, y; ${parts.slice(0, -1).join(';')}; return ${parts.at(-1)};`);
  assert.ok(Math.abs(mix(Math.min, Math.max, 0.014, 0.01407, 0.01402) - 0.01407) < 1e-9, 'bright: as it was'); assert.equal(mix(Math.min, Math.max, 0.0103, 0.0105, 0.0104), 0.0103, 'faint: cleaned');
});

test('the planner cleans galaxies that way, for the trial and for the picture; others as before', async () => {
  for (const spare of [true, false]) { const got = [], base = fakeOps(4.5e-5), ops = { ...base, clean: async (c, id, s, keep) => { got.push(keep); return base.clean(c, id, s); } }, p = createPlannedStretch({ ctx: {}, nebula: !spare, spare, log: () => {}, ops }); await p.measure('M'); base.views.A = 0; await p.stretcher('ghs-bold', { always: true })('A');
    assert.ok(got.length >= 2); for (const k of got) { if (spare) assert.deepEqual(k, { sky: p.scene.sky, sigma: p.scene.sigma, mono: p.scene.mono }); else assert.equal(k, null); } }
});

test('one line that says what a version is', () => {
  const s = plannedInfo({ clean: 0.6, passes: [{}, {}], levels: { sky: 0.071, bright: 0.54, brightest: 0.735 } }); assert.match(s, /2 passes/); assert.match(s, /60 %/); assert.match(s, /0\.071/); assert.match(s, /0\.54/); assert.match(s, /0\.73|0\.74/);
});

test('proportional reaches the goal', async () => {
  const levels = async o => { const p = createPlannedStretch({ ctx: {}, nebula: true, log: () => {}, ops: fakeOps(4.5e-5), looks: ['ghs-middle'], ...o }); await p.measure('M'); return p.plans['ghs-middle'].levels.middle; };
  assert.ok(Math.abs(await levels({ proportional: true }) - await levels({})) > 0.005);
});

// M45, 2026-12-27: 60 to 90 % turned its fine parallel threads, 4 to 10 times above the noise, into broad patches, and the grain of its sky into clouds.
test('where threads lie near the noise the planner cleans lightly and leaves more grain to the finish, no more than that can take', async () => {
  const run = async (grain, cleaning) => { const tried = [], base = fakeOps(grain), ops = { ...base, clean: async (c, id, s) => { tried.push(s); return base.clean(c, id, s); } }, p = createPlannedStretch({ ctx: {}, nebula: true, looks: ['ghs-middle'], cleaning, log: () => {}, ops }); await p.measure('M'); return { tried, ...p.plans['ghs-middle'] }; };
  const light = LIGHT_CLEANING, usual = await run(9e-5), soft = await run(9e-5, light), much = await run(2e-4, light); assert.deepEqual(usual.tried, [0.6, 0.9]); assert.ok(usual.grain <= 0.0185);
  assert.equal(soft.tried[0], 0.3); assert.ok(soft.clean > 0 && soft.clean <= 0.45, String(soft.clean)); assert.ok(soft.grain > 0.019 && soft.grain < 0.033, String(soft.grain)); assert.ok(Math.abs(soft.levels.middle / usual.levels.middle - 1) < 0.25, `${usual.levels.middle} ${soft.levels.middle}`); assert.ok(much.clean >= 0.6, 'very noisy data are cleaned as much as they need'); assert.ok(much.grain < 0.033, String(much.grain));
});

test('light cleaning is for reflection nebulae', () => { const of = c => cleaningFor({ target: { classification: c }, processingProfile: {}, dataDescription: { channels: ['R', 'G', 'B'] } }); assert.equal(of('reflection_nebula'), LIGHT_CLEANING); for (const c of ['galaxy_spiral', 'emission_nebula', 'open_cluster']) assert.equal(of(c), undefined, c); });
