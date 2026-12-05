import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bxtSharpenPjsr, resolveBxtOptions, resolveHdrOptions } from '../agents/llm/deterministic-prep.mjs';
import { rcExec, bxtSettings } from '../agents/ops/rc-astro.mjs';

const profiles = JSON.parse(fs.readFileSync(new URL('../agents/processing-profiles.json', import.meta.url), 'utf8'));
const norm = (s) => s.replace(/\s+/g, ' ').trim();

// The pre-WI-23 hardcoded sharpen (RGB variant: nonstellar 0.70, halos 0); since 2026-11-20 the execute is checked
// (rcExec), and since 2026-12-05 every BXT parameter is set (bxtSettings) because BXT inherits the last run's
// settings: star sharpening is now an explicit 0.25 instead of whatever the previous run left.
const legacy = (id) => `
    var P=new BlurXTerminator;
    ${bxtSettings('P', { sharpenStars: '0.25', sharpenNonstellar: '0.70' })}
    ${rcExec(`ImageWindow.windowById('${id}').mainView`, `BXT on ${id}`)}
  `;

test('correct_only:true skips the sharpen step', () => {
  const bxt = resolveBxtOptions({ processingProfile: { tools: { BXT: { correct_only: true } } } });
  assert.equal(bxtSharpenPjsr('Target', bxt), null);
});

test('missing BXT profile also skips (no implicit sharpen)', () => {
  assert.equal(bxtSharpenPjsr('Target', resolveBxtOptions({})), null);
});

test('shipped profiles produce PJSR identical to the legacy hardcoded sharpen', () => {
  let n = 0;
  for (const [k, p] of Object.entries(profiles)) {
    if (!p.tools?.BXT) continue;
    n++;
    const out = bxtSharpenPjsr('Target', resolveBxtOptions({ processingProfile: p }));
    assert.equal(norm(out), norm(legacy('Target')), k);
    assert.equal(p.stretch.hdr_amount, 0.25, k);
    assert.equal(p.stretch.hdr_knee, 0.35, k);
    assert.deepEqual(resolveHdrOptions({ processingProfile: p }), { hdrAmount: 0.25, hdrKnee: 0.35 });
  }
  assert.equal(n, 13);
});

test('sharpen strength is interpolated; HDR falls back to 0.25/0.35', () => {
  const out = bxtSharpenPjsr('X', { correct_only: false, sharpen_nonstellar: 0.3 });
  assert.match(out, /sharpen_nonstellar=0\.30;/);
  assert.deepEqual(resolveHdrOptions({}), { hdrAmount: 0.25, hdrKnee: 0.35 });
});
