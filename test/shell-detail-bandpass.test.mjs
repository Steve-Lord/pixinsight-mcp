// shell_detail_enhance must boost a BAND (fine-smoothed minus coarse blur), not pixel-minus-blur: the
// high-pass version amplified pixel noise (NGC7000_2 c665eea5 faint dust: grain x2.1 at 1.5/0.8).
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { shellDetailEnhance } from '../agents/ops/compound-enhance.mjs';

function mockCtx() {
  const codes = [];
  return {
    codes,
    log: () => {},
    pjsr: async (code) => {
      codes.push(code);
      if (/isColor: w\.mainView\.image\.isColor/.test(code)) return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ isColor: true }) } };
      return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ before: { gradientEnergy: 1, shellLocalStdDev: 1 }, after: { gradientEnergy: 1.2, shellLocalStdDev: 1.1 }, improvement: 20, stddevImprovement: 10, maxAfter: 0.8, protectionEngaged: 0 }) } };
    },
  };
}

test('both scales add (fine-smoothed - blur), never ($T - blur)', async () => {
  const ctx = mockCtx();
  await shellDetailEnhance(ctx, 'V', { autoZone: false, mediumAmount: 1.5, largeAmount: 0.8 });
  const code = ctx.codes.find(c => /new PixelMath/.test(c));
  assert.ok(code, 'processing script sent');
  assert.doesNotMatch(code, /\(\$T - ' \+ blurId/, 'no pixel-minus-blur detail layer');
  assert.match(code, /'\$T \+ 1\.5 \* \(' \+ fineId1 \+ ' - ' \+ blurId1 \+ '\)/);
  assert.match(code, /'\$T \+ 0\.8 \* \(' \+ fineId2 \+ ' - ' \+ blurId2 \+ '\)/);
  assert.match(code, /convF1\.sigma = 1\.5;/);
  assert.match(code, /convF2\.sigma = 1\.5;/);
  assert.match(code, /fineW1\.forceClose\(\)/);
  assert.match(code, /fineW2\.forceClose\(\)/);
});

test('fine_sigma is configurable and reported', async () => {
  const ctx = mockCtx();
  const r = await shellDetailEnhance(ctx, 'V', { autoZone: false, fineSigma: 2 });
  assert.match(ctx.codes.find(c => /new PixelMath/.test(c)), /convF1\.sigma = 2;/);
  assert.equal(r.params.fineSigma, 2);
});

test('prompt no longer forces a 1.5/0.8 push or "keep whichever is stronger"', () => {
  const src = fs.readFileSync(new URL('../agents/llm/prompts/giga-orchestrator.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /keep whichever is stronger without artifacts/);
  assert.doesNotMatch(src, /Clone → push \(medium_amount=1\.5, large_amount=0\.8\)/);
  assert.match(src, /grain/i);
});
