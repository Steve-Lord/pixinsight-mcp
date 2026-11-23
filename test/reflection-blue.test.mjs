import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { hueOf, greenForHue, reflectionBlueK, reflectionBlueMeasurePjsr, reflectionBlueApplyPjsr, reflectionBlueReport } from '../agents/ops/reflection-blue.mjs';

test('hue and green-for-hue are consistent', () => {
  assert.equal(Math.round(hueOf([0.49, 0.86, 1])), 195);
  const g = greenForHue(0.49, 1, 212);
  assert.equal(Math.round(hueOf([0.49, g, 1])), 212);
});

test('k brings a cyan nebula to the target, leaves blue / red / green alone', () => {
  const c = reflectionBlueK([0.49, 0.86, 1]);
  assert.ok(c.k > 0.1 && c.k < 0.2, `k ${c.k}`);
  assert.equal(Math.round(c.hueAfter), 212);
  assert.equal(reflectionBlueK([0.5, 0.7, 1]).k, 0, 'already blue');
  assert.equal(reflectionBlueK([1, 0.6, 0.4]).k, 0, 'red');
  assert.equal(reflectionBlueK([0.3, 1, 0.8]).k, 0, 'green-dominant is not a blue reflection');
  assert.equal(reflectionBlueK([0.2, 0.99, 1], { maxK: 0.3 }).k, 0.3, 'capped');
});

test('PJSR is valid JS; weight uses sky-subtracted values', () => {
  assert.doesNotThrow(() => new Function(reflectionBlueMeasurePjsr('M45', 10)));
  const a = reflectionBlueApplyPjsr('M45', 0.15, [0.004, 0.005, 0.006]);
  assert.doesNotThrow(() => new Function(a));
  assert.match(a, /eb = max\(\$T\[2\]-0\.00600000, 0\)/);
  assert.match(a, /\$T\[1\] - 0\.1500\*w\*max\(0, \$T\[1\]-0\.00500000\)/);
});

test('report line and prep wiring (reflection class, after SPCC, opt-out, cache key)', () => {
  assert.match(reflectionBlueReport('M45', { applied: true, rgb: [0.46, 0.82, 1], hueBefore: 199, hueAfter: 212, k: 0.13, n: 14026 }), /hue 199 -> 212 deg/);
  assert.match(reflectionBlueReport('M45', { applied: false, reason: 'hue 216 deg already >= 205', rgb: [0.5, 0.7, 1] }), /-> left/);
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');
  const at = src.indexOf('correctReflectionBlue(ctx, targetName)');
  assert.ok(at > src.indexOf("noteApplied('SPCC'") && at < src.indexOf('NXT linear ('));
  assert.match(src, /classification === 'reflection_nebula' && config\.prep\?\.reflectionBlue !== false/);
  assert.match(src, /reflection-blue\.mjs'\), 'utf-8'\)/);
});

import { reflectionLiftPjsr, reflectionLiftReport } from '../agents/ops/reflection-blue.mjs';

test('reflection lift: valid PJSR, every channel lifted by the same weight, both from a smoothed copy (no grain gain)', () => {
  const p = reflectionLiftPjsr('M8', 2, [0.001, 0.002, 0.003]);
  assert.doesNotThrow(() => new Function(p));
  // 2026-11-23 NGC2024: lifting each pixel's own value doubled the noise in Alnitak's glow (grain 0.034 -> 0.056).
  // The added light and the weight now come from a Gaussian-smoothed copy, so only large-scale signal is lifted.
  assert.match(p, /new Convolution/);
  assert.match(p, /C\.sigma = 3\.00;/);
  assert.match(p, /eb = max\(M8__liftsm\[2\]-0\.00300000, 0\)/);
  for (const [ch, sky] of [['expression ', '0.00100000'], ['expression1', '0.00200000'], ['expression2', '0.00300000']])
    assert.ok(p.includes(`$T + 1.0000*w*max(0, M8__liftsm-${sky})`), ch);
  assert.match(p, /forceClose/);
  assert.match(reflectionLiftReport('M8', { applied: true, rgb: [0.64, 0.66, 1], n: 17959, gain: 2 }), /hue 237 deg, n=17959 -> x2/);
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');
  const at = src.indexOf('liftReflection(ctx, targetName)');
  assert.ok(at > src.indexOf("noteApplied('SXT linear', targetName") && at < src.indexOf('Seti stretch RGB'), 'after SXT, before the stretch');
  assert.match(src, /classification === 'emission_nebula' && config\.prep\?\.reflectionLift !== false/);
});

test('stretch_stars clips each colour channel by its own median', () => {
  const src = fs.readFileSync(new URL('../agents/llm/tools.mjs', import.meta.url), 'utf8');
  assert.match(src, /v\.image\.selectedChannel = ch; meds\.push\(v\.image\.median\(\)\)/);
  assert.match(src, /P\.expression = clipExpr\(meds\[0\]\); P\.expression1 = clipExpr\(meds\[1\]\); P\.expression2 = clipExpr\(meds\[2\]\)/);
});
