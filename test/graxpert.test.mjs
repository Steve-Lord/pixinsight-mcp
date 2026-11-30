import test from 'node:test';
import assert from 'node:assert/strict';
import { graxpertBgeArgs, graxpertPath, localBgeVersions, BGE_DEFAULTS } from '../agents/ops/graxpert.mjs';
import { buildGradientAgentPrompt } from '../agents/llm/prompts/gradient-agent.mjs';

test('BGE arguments: pinned model, CPU by default, validated options', () => {
  const a = graxpertBgeArgs({ input: '/t/in.xisf', output: '/t/out', aiVersion: '1.0.1' });
  assert.deepEqual(a, ['-cli', '-cmd', 'background-extraction', '/t/in.xisf', '-output', '/t/out', '-ai_version', '1.0.1',
    '-correction', 'Subtraction', '-smoothing', '0.1', '-gpu', 'false']);
  assert.equal(BGE_DEFAULTS.gpu, false);
  assert.ok(graxpertBgeArgs({ input: 'i', output: 'o', aiVersion: '1', correction: 'Division', smoothing: 0.5, gpu: true, background: true }).join(' ')
    .endsWith('-correction Division -smoothing 0.5 -gpu true -bg'));
  assert.throws(() => graxpertBgeArgs({ input: 'i', output: 'o', aiVersion: '1', correction: 'Multiply' }), /correction/);
  assert.throws(() => graxpertBgeArgs({ input: 'i', output: 'o', aiVersion: '1', smoothing: 2 }), /smoothing/);
  assert.throws(() => graxpertBgeArgs({ input: 'i', output: 'o' }), /aiVersion/);
});

test('executable lookup honours GRAXPERT_PATH', () => {
  assert.equal(graxpertPath({ GRAXPERT_PATH: '/opt/gx' }, p => p === '/opt/gx'), '/opt/gx');
  assert.equal(graxpertPath({ GRAXPERT_PATH: '/opt/gx' }, () => false), null);
  assert.equal(graxpertPath({}, () => false), null);
});

test('local model versions: only dirs holding model.onnx, newest first', () => {
  const files = new Set(['/m', '/m/1.0.1/model.onnx', '/m/1.2.0/model.onnx', '/m/1.10.0/model.onnx']);
  const v = localBgeVersions('/m', p => files.has(p), () => ['1.0.1', '1.2.0', '1.10.0', '2.0.0', 'tmp']);
  assert.deepEqual(v, ['1.10.0', '1.2.0', '1.0.1']);
  assert.deepEqual(localBgeVersions('/none', () => false, () => []), []);
});

test('gradient prompt offers run_graxpert_bge only when GraXpert is available', () => {
  const b = { target: { name: 'T', classification: 'emission_nebula', fieldCharacteristics: {} }, dataDescription: { workflow: 'RGB' }, aestheticIntent: {} };
  assert.doesNotMatch(buildGradientAgentPrompt(b), /run_graxpert_bge/);
  const p = buildGradientAgentPrompt(b, { graxpert: true });
  assert.match(p, /4\. `run_graxpert_bge`/);
  assert.match(p, /clone of the GC result, try `run_graxpert_bge`/);
});
