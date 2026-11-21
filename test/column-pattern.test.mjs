import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { columnPatternPjsr, columnPatternReport, COLUMN_PATTERN_DEFAULTS } from '../agents/ops/column-pattern.mjs';

test('column-pattern PJSR is valid JS and honours apply/threshold/window', () => {
  const on = columnPatternPjsr('NGC2024');
  assert.doesNotThrow(() => new Function(on));
  assert.match(on, /windowById\('NGC2024'\)/);
  assert.match(on, new RegExp(`worst > ${COLUMN_PATTERN_DEFAULTS.threshold}`));
  assert.match(on, /var applied = true &&/);
  const off = columnPatternPjsr('X', { apply: false, window: 31, threshold: 0.2 });
  assert.doesNotThrow(() => new Function(off));
  assert.match(off, /var applied = false &&/);
  assert.match(off, /x - 15/);
  assert.match(off, /worst > 0.2/);
});

test('report line names each channel ratio and the decision', () => {
  const res = { applied: true, threshold: 0.1, channels: [{ ratio: 0.231 }, { ratio: 0.19 }, { ratio: 0.153 }] };
  assert.equal(columnPatternReport('NGC2024', res), '  Column pattern NGC2024: col/noise 0.23/0.19/0.15 (threshold 0.1) -> REMOVED');
  assert.match(columnPatternReport('M17', { ...res, applied: false, worstRatio: 0.05 }), /left \(below threshold\)/);
  assert.match(columnPatternReport('M17', { ...res, applied: false, worstRatio: 0.17 }), /measured only/);
});

test('prep runs the step after gradient correction with an opt-out, and the cache key covers it', () => {
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');
  const step = src.indexOf('removeColumnPattern(ctx, v)');
  assert.ok(step > src.indexOf('Default gradient correction') && step < src.indexOf('Background neutralization...'));
  assert.match(src, /config\.prep\?\.columnPattern !== false/);
  assert.match(src, /column-pattern\.mjs'\), 'utf-8'\)/);
});
