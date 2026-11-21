import test from 'node:test';
import assert from 'node:assert/strict';
import { rcExec, rcPreflightPjsr, parseRcPreflight } from '../agents/ops/rc-astro.mjs';

test('rcExec throws in PJSR when executeOn returns false, naming the step', () => {
  const s = rcExec("ImageWindow.windowById('M42').mainView", 'SXT on RGB');
  assert.match(s, /if\s*\(\s*!P\.executeOn\(ImageWindow\.windowById\('M42'\)\.mainView\)\s*\)/);
  assert.match(s, /throw new Error\('SXT on RGB failed/);
  assert.match(s, /licen/i);
});

test('rcExec escapes quotes in the label', () => {
  assert.doesNotThrow(() => new Function(rcExec('v', "BXT 'L'")));
});

test('preflight PJSR exercises all three tools and is valid JavaScript', () => {
  const s = rcPreflightPjsr();
  for (const p of ['BlurXTerminator', 'NoiseXTerminator', 'StarXTerminator']) assert.ok(s.includes(`new ${p}`), p);
  assert.doesNotThrow(() => new Function(s));
});

test('parseRcPreflight: all OK', () => {
  const r = parseRcPreflight('{"BXT":{"ok":true},"NXT":{"ok":true},"SXT":{"ok":true}}');
  assert.deepEqual(r.failed, []);
});

test('parseRcPreflight: lists failures with their console message', () => {
  const r = parseRcPreflight('{"BXT":{"ok":false,"msg":"*** Error: A license is required to use this software"},"NXT":{"ok":true},"SXT":{"ok":false,"msg":"not installed"}}');
  assert.deepEqual(r.failed.map(f => f.tool), ['BXT', 'SXT']);
  assert.match(r.message, /BXT: \*\*\* Error: A license is required/);
  assert.match(r.message, /activat/i);
});

test('parseRcPreflight: unreadable output is a failure, not a pass', () => {
  const r = parseRcPreflight('');
  assert.equal(r.failed.length, 3);
});
