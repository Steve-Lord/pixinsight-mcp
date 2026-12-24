// Scripts that go over every pixel keep their loops inside a function: outside one PixInsight runs them some 200x slower
// (pjsr-gotchas.md "Pixel loops belong inside a function"). Measured 2026-12-23: 5-25 s per call instead of 0.2-3 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { columnPatternPjsr } from '../agents/ops/column-pattern.mjs';
import { clippedCorePjsr } from '../agents/ops/clipped-core.mjs';
import { hdrMergePjsr } from '../agents/ops/hdr-merge.mjs';
import { fillBrightStarResidualsPjsr } from '../agents/ops/bright-star-halo.mjs';
import { reflectionBlueMeasurePjsr } from '../agents/ops/reflection-blue.mjs';
import { maskedLiftCode, maskedLiftViewCode } from '../agents/ops/finish-tools.mjs';
import { buildShapeMaskPjsr, measureMask } from '../agents/ops/masks.mjs';
import { buildZoneMasksPjsr, extractPseudoOIII, dynamicNarrowbandBlend, continuousClamp } from '../agents/ops/narrowband-enhance.mjs';
import { neutralizeSky, levelCoverage, matchEdgeColour } from '../agents/ops/sky-coverage.mjs';
import { pixelPassCode, passOptions } from '../agents/llm/steer-adjust.mjs';
import { measureBlocks, measureSpot } from '../agents/ops/stretch-sequence.mjs';
import { TOOLS as STAR_TOOLS } from '../agents/llm/tools/stars.mjs';

/** The loops of a script that are in no function. */
function looseLoops(code) {
  const sf = ts.createSourceFile('script.js', code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS), found = [];
  assert.equal(sf.parseDiagnostics.length, 0, 'the script parses');
  (function look(n) {
    if (ts.isFunctionLike(n)) return;
    if (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) found.push(n.getText(sf).slice(0, 80));
    ts.forEachChild(n, look);
  })(sf);
  return found;
}
/** The scripts `run` sends, whatever it makes of the empty answers. */
async function sent(run) {
  const codes = []; await Promise.resolve(run({ log() {}, pjsr: async c => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: '{}' } }; } })).catch(() => {});
  assert.ok(codes.length, 'a script was sent'); return codes;
}
const cov = () => { const w = 16, h = 16, grid = new Uint16Array(w * h).fill(100); for (let y = 0; y < h; y++) for (let x = 0; x < 5; x++) grid[y * w + x] = 20; return { w, h, factor: 8, grid }; };

test('the check itself tells a loose loop from one in a function', () => {
  assert.equal(looseLoops('for (var i = 0; i < 3; i++) i;').length, 1);
  assert.equal(looseLoops('(function () { for (var i = 0; i < 3; i++) i; return 1; })();').length, 0);
});

test('scripts that go over every pixel have no loop outside a function', async () => {
  const scripts = {
    columnPattern: [columnPatternPjsr('V')], clippedCore: [clippedCorePjsr('/a.xisf')], hdrMerge: [hdrMergePjsr('/l.xisf', '/s.xisf', '/o.xisf')],
    haloFill: [fillBrightStarResidualsPjsr('V', 'S')], reflection: [reflectionBlueMeasurePjsr('V', 5)],
    maskedLift: [maskedLiftCode({ starless: '/a.xisf', output: '/o.xisf' }), maskedLiftViewCode('V')],
    masks: [buildShapeMaskPjsr({ maskId: 'M' }), ...await sent(c => measureMask(c, 'M'))],
    zoneMasks: [buildZoneMasksPjsr('V', { coreClip: 0.4, shellClip: 0.15, haloClip: 0.04, sigma: { core: 8, shell: 12, halo: 20 } })],
    steering: [pixelPassCode({ starless: '/a', stars: '/b', detail: null, colour: null, outStarless: '/x', outStars: '/y', outImage: '/z', options: passOptions([]) })],
    pseudoOIII: await sent(c => extractPseudoOIII(c, 'V')), blend: await sent(c => dynamicNarrowbandBlend(c, 'V', 'H', 'O')), clamp: await sent(c => continuousClamp(c, 'V')),
    skyBlocks: await sent(c => neutralizeSky(c, 'V')), coverage: await sent(c => levelCoverage(c, 'V', cov())), edgeColour: await sent(c => matchEdgeColour(c, 'V', cov())),
    stretchBlocks: await sent(c => measureBlocks(c, 'V')), spot: await sent(c => measureSpot(c, 'V')),
    stretchStars: await sent(c => STAR_TOOLS.stretch_stars.handler(c, null, {}, { view_id: 'V' })),
  };
  for (const [name, codes] of Object.entries(scripts)) for (const code of codes) assert.deepEqual(looseLoops(code), [], name);
  const src = fs.readFileSync(new URL('../agents/ops/subject-metrics.mjs', import.meta.url), 'utf8');
  assert.match(src.slice(0, src.indexOf("true, false, 'INV_HARD')")).split('ctx.pjsr(`').pop(), /^\(function \(\) \{/, 'hard-stretch preview');
});
