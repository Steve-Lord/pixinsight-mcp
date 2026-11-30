import test from 'node:test';
import assert from 'node:assert/strict';
import { windowsToClose, closeRunWindows } from '../agents/ops/run-windows.mjs';
import { faintSignalVerdict } from '../agents/ops/edge-bands.mjs';
import { buildToolSet } from '../agents/llm/tools.mjs';
import { buildGradientAgentPrompt } from '../agents/llm/prompts/gradient-agent.mjs';

test('only windows created during the run are closed, masks last', async () => {
  assert.deepEqual(windowsToClose(['mine', 'M45'], ['mine', 'M45', 'M45_stars', 'NEB_MASK']), ['M45_stars', 'NEB_MASK']);
  assert.deepEqual(windowsToClose([], ['a']), ['a']);
  const closed = [];
  const ctx = { listImages: async () => ['user_img', 'NEB_MASK', 'M45_stars', 'r76_tone'].map(id => ({ id })), safeClose: async id => { closed.push(id); } };
  const r = await closeRunWindows(ctx, ['user_img']);
  assert.deepEqual(r, ['M45_stars', 'r76_tone', 'NEB_MASK']);
  assert.deepEqual(closed, r);
});

test('faint signal verdict: Bubble-like loss is DROPPED, M45 GraXpert HELD', () => {
  assert.equal(faintSignalVerdict([1, 1, 1], [0.95, 0.61, 0.68]).verdict, 'DROPPED');
  assert.equal(faintSignalVerdict([1, 1, 1], [1.23, 1.0, 1.0]).verdict, 'HELD');
  assert.equal(faintSignalVerdict([1, 1, 1], [0.88, 1.0, 0.99]).verdict, 'HELD');
});

test('gradient agent gets measure_faint_signal; the prompt uses it as the safety metric', () => {
  assert.ok(buildToolSet('gradient_agent').definitions.some(d => d.name === 'measure_faint_signal'));
  assert.ok(!buildToolSet('giga_orchestrator').definitions.some(d => d.name === 'measure_faint_signal'));
  const p = buildGradientAgentPrompt({ target: { name: 'T', classification: 'reflection_nebula', fieldCharacteristics: { hasDust: true } }, dataDescription: { workflow: 'RGB' }, aestheticIntent: {} });
  assert.match(p, /measure_faint_signal\` is your SAFETY metric/);
  assert.match(p, /faint_signal=held\|dropped/);
  assert.doesNotMatch(p, /subject_detail held/);
});
