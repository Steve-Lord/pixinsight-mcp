// Bright-star halos (NGC2024 97032a17: Alnitak a white disc r=38 px though the raws clip only r~17).
// stretch_stars blends a gentler stretch inside bright-star footprints; prep fills the SXT ring in the starless layer.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { mtfN, haloAwareValue, haloAwareStretchPjsr, fillBrightStarResidualsPjsr, BRIGHT_STAR_HALO_DEFAULTS, logCurveA, logCurve } from '../agents/ops/bright-star-halo.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';

test('halo-aware value: same white point, never brighter, unchanged where w=0', () => {
  for (const x of [0.001, 0.015, 0.078, 0.24, 0.52, 0.9]) {
    const full = mtfN(x, 0.25, 4);
    assert.equal(haloAwareValue(x, 0, 0.25, 4), full);
    assert.ok(haloAwareValue(x, 1, 0.25, 4) <= full + 1e-12, `x=${x}`);
  }
  assert.ok(Math.abs(haloAwareValue(1, 1, 0.25, 4) - 1) < 1e-12);
  // Alnitak's linear halo at r=30 (0.078): 4 passes 0.87 (white disc), footprint curve ~0.47
  assert.ok(mtfN(0.078, 0.25, 4) > 0.85);
  assert.ok(haloAwareValue(0.078, 1, 0.25, 4) < 0.5);
});

test('footprint curve is monotone and its faint end stays near the full stretch (no ring at the footprint edge)', () => {
  const a = logCurveA(0.25, 4);
  assert.ok(Math.abs(a / Math.log1p(a) - 81) < 1e-6, 'slope-matched a has slope ((1-m)/m)^n at 0');
  let prev = -1;
  for (let x = 0; x <= 1.0001; x += 0.001) { const v = haloAwareValue(x, 1, 0.25, 4); assert.ok(v >= prev); prev = v; }
  // where the footprint fades out (linear tail <= 0.0005) the two curves differ by < 0.03
  assert.ok(Math.abs(mtfN(0.0005, 0.25, 4) - logCurve(0.0005, a * BRIGHT_STAR_HALO_DEFAULTS.logAScale)) < 0.03);
});

test('stretch PJSR blends a log-curve copy through the weight map', () => {
  const code = haloAwareStretchPjsr('S', 0.25, 4);
  assert.match(code, /'\(1-S__bshw\)\*\$T \+ S__bshw\*S__bshg'/);
  assert.match(code, /PL\.expression = 'ln\(1\+100\.8\d+\*\$T\)\/4\.62\d+'/);
  assert.match(code, /__bshMtf\(ImageWindow\.windowById\('S'\)\.mainView, 4\)/);
  assert.match(code, /__bshCv\(25\);/);
  assert.match(code, /__R = Math\.max\(1, Math\.round\(60 \/ __bq\)\)/, 'circular dilation by 60 px');
  assert.match(code, /__bshGw\.forceClose\(\)/);
  assert.match(code, /__bshWw\.forceClose\(\)/);
});

function mockCtx() {
  const codes = [];
  return { codes, log: () => {}, pjsr: async (code) => { codes.push(code); return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ bgClip: 0, finalMedian: 0, finalMax: 0.99, halo: { applied: true, weightMax: 0.95, weightMean: 0.0017, logA: 100.8 } }) } }; } };
}

test('stretch_stars is halo-aware by default; halo_aware=false or the profile key restores one curve', async () => {
  const brief = { target: { classification: 'emission_nebula' }, processingProfile: {} };
  let ctx = mockCtx();
  const r = await TOOL_CATALOG.stretch_stars.handler(ctx, null, brief, { view_id: 'S' });
  assert.match(ctx.codes[0], /S__bshw/);
  assert.match(r.text, /Bright-star halo: footprint weight max 0\.95/);
  ctx = mockCtx();
  await TOOL_CATALOG.stretch_stars.handler(ctx, null, brief, { view_id: 'S', halo_aware: false });
  assert.doesNotMatch(ctx.codes[0], /__bshw/);
  ctx = mockCtx();
  await TOOL_CATALOG.stretch_stars.handler(ctx, null, { ...brief, processingProfile: { stars: { halo_aware: false } } }, { view_id: 'S' });
  assert.doesNotMatch(ctx.codes[0], /__bshw/);
});

test('starless fill: own stricter core, normalized convolution plus fine texture, exclusion boxes zeroed', () => {
  const code = fillBrightStarResidualsPjsr('T', 'T_stars', {}, [[1642, 923, 1925, 1209]]);
  assert.match(code, /'\$T\*\(1-T__bshf\) \+ T__bshf\*\(T__bshn\/max\(T__bshd,0\.02\) \+ ' \+ __tex \+ '\)'/);
  assert.match(code, /__pm\(hw\.mainView, 'T-\$T'\)/, 'texture = starless minus its 4 px blur');
  assert.match(code, /CH\.sigma = 4;/);
  assert.match(code, /0\.080000\) \/ \(0\.110000 - 0\.080000/, 'fill core 0.08-0.11 (only the biggest stars leave an SXT ring)');
  assert.match(code, /'T\*\(1-T__bshf\)'/);
  assert.match(code, /C\.sigma = 50;/);
  assert.match(code, /\[\[1642,923,1925,1209\]\]/);
  assert.match(code, /'0\.2126\*T_stars\[0\]/);
  assert.doesNotMatch(fillBrightStarResidualsPjsr('T', 'T_stars', { fillTexture: 0 }), /CH\.sigma/);
});

test('prep runs the fill on the linear starless image before the stretch, with an opt-out and clipped-core exclusion', () => {
  const src = fs.readFileSync(new URL('../agents/llm/deterministic-prep.mjs', import.meta.url), 'utf8');
  const i = src.indexOf('fillBrightStarResiduals(ctx, targetName');
  assert.ok(i > 0);
  assert.ok(i < src.indexOf('stretchWithCoreGuard(ctx, targetName'), 'fill runs before the RGB stretch');
  assert.match(src, /config\.prep\?\.brightStarFill !== false/);
  assert.match(src, /clippedCore\?\.clipped && clippedCore\.bbox/);
});
