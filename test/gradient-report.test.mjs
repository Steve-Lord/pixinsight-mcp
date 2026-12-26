// A gradient step that PixInsight refuses must not count as done (agents/ops/gradient.mjs). executeOn() then answers false without an
// error; the reason stands only in PixInsight's console (2026-12-26: "Insufficient data to sample gradient" was reported as "applied").
import test from 'node:test';
import assert from 'node:assert/strict';
import { runABE, runGC, runPerChannelABE } from '../agents/ops/gradient.mjs';
import { flattenPanel } from '../agents/ops/widefield-run.mjs';
import { TOOLS } from '../agents/llm/tools/linear.mjs';

const SAID = '<b>x</b>Computing gradient model:  52%\n<end>*** Error: Insufficient data to sample gradient, channel 0\nReading swap files...\n';
/** Runs the code a step sends in a small stand-in for PixInsight, where the gradient steps answer `ok`. */
function pixInsight({ ok = true, abe = ok, said = SAID } = {}) {
  const logs = [], done = [], windows = new Map(), win = id => ({ isNull: false, mainView: { id, image: { width: 9, height: 9, numberOfChannels: 3, isColor: true } }, forceClose() { windows.delete(id); } });
  windows.set('V', win('V'));
  const step = (name, works = ok) => function () { this.executeOn = (v) => { done.push(`${name} ${v.id}`); return works; }; };
  const world = {
    GradientCorrection: step('GC'), AutomaticBackgroundExtractor: step('ABE', abe), processEvents() {}, console: { beginLog() {}, endLog: () => (ok ? 'done\n' : said) },
    ImageWindow: { windowById: id => windows.get(id) || { isNull: true } }, PixelMath: step('PixelMath'),
    ChannelExtraction: Object.assign(function () { this.executeOn = () => { for (const [, id] of this.channels) windows.set(id, win(id)); return true; }; }, { prototype: {} }),
    ChannelCombination: Object.assign(function () { this.executeOn = (v) => { done.push(`combined into ${v.id}`); return true; }; }, { prototype: {} }),
  };
  const pjsr = async (code) => { try { const value = new Function('world', 'code', 'with (world) { return eval(code); }')(world, code); return { status: 'ok', outputs: { consoleOutput: value === undefined ? '' : String(value) } }; } catch (e) { return { status: 'error', error: { message: e.message } }; } };
  return { logs, done, windows, ctx: { log: m => logs.push(String(m)), pjsr, listImages: async () => [...windows.keys()].map(id => ({ id })), detectNewImages: async before => [...windows.keys()].filter(id => !before.includes(id)).map(id => ({ id })) } };
}

test('a correction that worked says so and warns of nothing', async () => {
  const pi = pixInsight(); assert.deepEqual(await runGC(pi.ctx, 'V'), { applied: true }); assert.deepEqual(pi.done, ['GC V']); assert.deepEqual(pi.logs, []);
});
test('a correction PixInsight refused is not applied, and its reason is passed on', async () => {
  const pi = pixInsight({ ok: false }), r = await runGC(pi.ctx, 'V');
  assert.deepEqual(r, { applied: false, refused: true, reason: 'Insufficient data to sample gradient, channel 0' });
  assert.match(pi.logs.join('\n'), /WARN: GradientCorrection changed nothing on V: Insufficient data to sample gradient/,);
});
test('a refusal without a word of explanation is still a refusal', async () => {
  const r = await runGC(pixInsight({ ok: false, said: '' }).ctx, 'V'); assert.equal(r.applied, false); assert.match(r.reason, /no reason/);
});
test('a script error is not applied either', async () => {
  const pi = pixInsight(); const r = await runGC({ ...pi.ctx, pjsr: async () => ({ status: 'error', error: { message: 'boom' } }) }, 'V'); assert.deepEqual(r, { applied: false, reason: 'boom' }); assert.match(pi.logs.join('\n'), /WARN: .*boom/);
});
test('ABE that PixInsight refused is an error, as a script error already was', async () => {
  await runABE(pixInsight().ctx, 'V'); await assert.rejects(runABE(pixInsight({ ok: false, said: "*** Error: Insufficient background samples\n" }).ctx, 'V'), /ABE failed: .*Insufficient background samples/);
});
test('ABE per channel: when one channel is refused, none is put back', async () => {
  const good = pixInsight(); assert.equal((await runPerChannelABE(good.ctx, 'V')).status, 'ok'); assert.ok(good.done.includes('combined into V'));
  const bad = pixInsight({ ok: false }), r = await runPerChannelABE(bad.ctx, 'V'); assert.equal(r.status, 'error'); assert.match(r.error.message, /Insufficient data/);
  assert.ok(!bad.done.includes('combined into V'), 'levelling some channels only would tint the sky'); assert.deepEqual([...bad.windows.keys()], ['V'], 'the channel windows are closed'); assert.match(bad.logs.join('\n'), /WARN/);
});
test('the agent hears that nothing happened', async () => {
  const pi = pixInsight({ ok: false }), text = (await TOOLS.run_gradient_correction.handler(pi.ctx, null, {}, { view_id: 'V' })).text;
  assert.match(text, /changed NOTHING/); assert.match(text, /Insufficient data to sample gradient/); assert.doesNotMatch(text, /complete/i);
});
test('a mosaic panel PixInsight refuses is flattened by ABE alone, and that is said; without ABE the mosaic stops', async () => {
  const good = pixInsight(); assert.equal(await flattenPanel(good.ctx, 'V'), null); assert.ok(good.done.includes('combined into V'));
  const one = pixInsight({ ok: false, abe: true }), note = await flattenPanel(one.ctx, 'V'); assert.match(note, /ABE alone/); assert.match(note, /Insufficient data to sample gradient/); assert.ok(one.done.includes('combined into V'));
  await assert.rejects(flattenPanel(pixInsight({ ok: false }).ctx, 'V'), /^Error: ABE: .*Insufficient data/);
  await assert.rejects(flattenPanel({ ...pixInsight().ctx, pjsr: async () => ({ status: 'error', error: { message: 'boom' } }) }, 'V'), /GradientCorrection: boom/, 'a fault in the script is no refusal');
});
