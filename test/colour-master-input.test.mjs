import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { detectWorkflow, generateBrief } from '../agents/classifier.mjs';
import { detectNarrowbandWorkflow } from '../agents/llm/narrowband-prep.mjs';
import { colourMasterPath, referenceMasterPath, computeCacheKey, prepMasters } from '../agents/llm/deterministic-prep.mjs';
import { buildGigaOrchestratorPrompt } from '../agents/llm/prompts/giga-orchestrator.mjs';

const cfg = files => ({ files });

test('detectWorkflow recognises a single colour master', () => {
  assert.equal(detectWorkflow(cfg({ RGB: '/m/rgb.xisf' })), 'RGB');
  assert.equal(detectWorkflow(cfg({ RGB: '/m/rgb.xisf', Ha: '/m/ha.xisf' })), 'HaRGB');
});

test('detectWorkflow is unchanged for R/G/B and narrowband configs', () => {
  assert.equal(detectWorkflow(cfg({ R: 'r', G: 'g', B: 'b' })), 'RGB');
  assert.equal(detectWorkflow(cfg({ R: 'r', G: 'g', B: 'b', Ha: 'h' })), 'HaRGB');
  assert.equal(detectWorkflow(cfg({ Ha: 'h', O: 'o' })), 'HOO');
});

test('detectNarrowbandWorkflow stays null for a colour master with Ha', () => {
  assert.equal(detectNarrowbandWorkflow({ RGB: 'x', Ha: 'y' }), null);
});

test('colourMasterPath and referenceMasterPath precedence', () => {
  assert.equal(colourMasterPath({ RGB: ' /m/rgb.xisf ' }), '/m/rgb.xisf');
  assert.equal(colourMasterPath({ R: 'r' }), null);
  assert.equal(referenceMasterPath({ R: 'r', RGB: 'c', L: 'l' }), 'r');
  assert.equal(referenceMasterPath({ RGB: 'c', L: 'l' }), 'c');
  assert.equal(referenceMasterPath({ L: 'l' }), 'l');
});

test('prepMasters puts the colour master in the reference slot and skips G/B', () => {
  const m = prepMasters({ RGB: '/m/rgb.xisf', Ha: '/m/ha.xisf' });
  assert.deepEqual(m.map(x => [x.key, x.path, x.id]), [['R', '/m/rgb.xisf', 'FILTER_R'], ['Ha', '/m/ha.xisf', 'FILTER_Ha']]);
  const mono = prepMasters({ R: 'r', G: 'g', B: 'b' });
  assert.deepEqual(mono.map(x => x.id), ['FILTER_R', 'FILTER_G', 'FILTER_B']);
});

test('computeCacheKey changes when only the colour master changes', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-'));
  const a = path.join(d, 'a.xisf'), b = path.join(d, 'b.xisf');
  fs.writeFileSync(a, 'aaaa'); fs.writeFileSync(b, 'bbbbbb');
  assert.notEqual(computeCacheKey(cfg({ RGB: a }), null), computeCacheKey(cfg({ RGB: b }), null));
});

test('orchestrator prompt lists the colour master', () => {
  const config = { files: { RGB: '/m/rgb.xisf', Ha: '/m/ha.xisf', targetName: 'IC1805' } };
  const brief = generateBrief(config);
  assert.equal(brief.dataDescription.workflow, 'HaRGB');
  assert.equal(brief.dataDescription.channels.RGB, true);
  const p = buildGigaOrchestratorPrompt(brief, config);
  assert.match(p, /RGB: `\/m\/rgb\.xisf`/);
});
