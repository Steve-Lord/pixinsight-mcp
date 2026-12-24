// Steer edge tools (spec docs/superpowers/specs/2026-12-15-steer-edges-design.md): the steer agent could not reach a
// corner or a straight seam (IC1805 30D steer D: "top right" became the radial sky zone, 45 % of the frame).
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import { regionMaskSpec, regionMaskValue, regionMaskPixelMath, cropEdgesBox } from '../agents/ops/region-tools.mjs';
import { TOOL_CATALOG, buildToolSet } from '../agents/llm/tools.mjs';

const W = 1000, H = 800;
// evaluate the PixelMath expression in JS at (x, y): it uses only x(), y(), min, max, numbers and + - * /
const pm = (expr) => new Function('X', 'Y', `return ${expr.replace(/x\(\)/g, 'X').replace(/y\(\)/g, 'Y').replace(/\bmin\(/g, 'Math.min(').replace(/\bmax\(/g, 'Math.max(')};`);

test('corner_tr: 1 in the top-right corner, 0 away from it, 0.5 on the feathered inner edge, no fade at the frame edge', () => {
  const s = regionMaskSpec({ W, H, region: 'corner_tr', size: 0.3, feather: 20 });
  assert.equal(regionMaskValue(s, 995, 2), 1);
  assert.equal(regionMaskValue(s, 500, 400), 0);
  assert.ok(Math.abs(regionMaskValue(s, 700, 100) - 0.5) < 1e-9);   // x0 = 1000 - 0.3*1000
  assert.ok(Math.abs(regionMaskValue(s, 900, 240) - 0.5) < 1e-9);   // y1 = 0.3*800
});

test('sides and rect cover what they name', () => {
  const b = regionMaskSpec({ W, H, region: 'bottom', size: 0.25, feather: 10 });
  assert.equal(regionMaskValue(b, 10, 799), 1); assert.equal(regionMaskValue(b, 990, 790), 1); assert.equal(regionMaskValue(b, 500, 100), 0);
  const r = regionMaskSpec({ W, H, region: 'rect', rect: { x: 100, y: 200, w: 300, h: 100 }, feather: 10 });
  assert.equal(regionMaskValue(r, 250, 250), 1); assert.equal(regionMaskValue(r, 50, 250), 0); assert.equal(regionMaskValue(r, 250, 350), 0);
});

test('line: the side holding the keep point is 1, the other 0, the line itself 0.5 (a diagonal seam)', () => {
  // IC1805-like seam from (930, 680) to (900, 800); keep the wedge to its right
  const s = regionMaskSpec({ W, H, region: 'line', line: { x0: 930, y0: 680, x1: 900, y1: 800, keep: { x: 990, y: 790 } }, feather: 8 });
  assert.equal(regionMaskValue(s, 990, 790), 1);
  assert.equal(regionMaskValue(s, 800, 790), 0);
  assert.ok(Math.abs(regionMaskValue(s, 915, 740) - 0.5) < 1e-9);
  assert.throws(() => regionMaskSpec({ W, H, region: 'line', line: { x0: 1, y0: 1, x1: 1, y1: 1, keep: { x: 5, y: 5 } } }), /two different points/);
  assert.throws(() => regionMaskSpec({ W, H, region: 'line', line: { x0: 0, y0: 0, x1: 10, y1: 10, keep: { x: 5, y: 5 } } }), /keep point.*off the line/);
});

test('the PixelMath expression gives the same values as the spec', () => {
  for (const spec of [
    regionMaskSpec({ W, H, region: 'corner_bl', size: 0.2, feather: 15 }),
    regionMaskSpec({ W, H, region: 'rect', rect: { x: 100, y: 200, w: 300, h: 100 }, feather: 10 }),
    regionMaskSpec({ W, H, region: 'line', line: { x0: 930, y0: 680, x1: 900, y1: 800, keep: { x: 990, y: 790 } }, feather: 8 }),
  ]) {
    const f = pm(regionMaskPixelMath(spec));
    for (const [x, y] of [[0, 0], [100, 700], [150, 650], [195, 640], [250, 250], [915, 740], [990, 790], [500, 400]]) {
      assert.ok(Math.abs(f(x, y) - regionMaskValue(spec, x, y)) < 1e-9, `${spec.kind} at ${x},${y}`);
    }
  }
});

// 2026-12-15: three steer crops took IC1805 G to 78 % of the frame; a crop takes thin strips only (6 % per side)
test('cropEdgesBox: DynamicCrop fractions for the trims; refuses a side over 6 % or a negative trim', () => {
  const b = cropEdgesBox(3520, 2344, { left: 144, top: 0, right: 200, bottom: 120 });
  assert.equal(b.w, 3176); assert.equal(b.h, 2224);
  assert.ok(Math.abs(b.cx - (144 + 3176 / 2) / 3520) < 1e-12 && Math.abs(b.cy - 1112 / 2344) < 1e-12);
  assert.ok(Math.abs(b.fw - 3176 / 3520) < 1e-12);
  assert.throws(() => cropEdgesBox(1000, 800, { right: 61 }), /6 %/);
  assert.doesNotThrow(() => cropEdgesBox(1000, 800, { right: 60 }));
  assert.throws(() => cropEdgesBox(1000, 800, { left: -5 }), /negative/);
  assert.throws(() => cropEdgesBox(1000, 800, {}), /nothing to trim/);
});

test('crop_edges runs one DynamicCrop on the view and reports the new size', async () => {
  const codes = [];
  const ctx = { pjsr: async (c) => { codes.push(c); return { status: 'ok', outputs: { consoleOutput: /DynamicCrop/.test(c) ? '3088x2200' : '3520x2344' } }; } };
  const r = await TOOL_CATALOG.crop_edges.handler(ctx, null, { steer: true }, { view_id: 'rgb', left: 144, right: 200, bottom: 120 });
  const crop = codes.find(c => /DynamicCrop/.test(c));
  assert.ok(crop && /clearAstrometricSolution/.test(crop));
  assert.match(r.text, /3520x2344 -> 3088x2200/);
  assert.match(r.text, /masks/i);
});

test('the edge tools are shown to a steer only', () => {
  const brief = { dataDescription: { channels: { R: true, G: true, B: true } }, target: { classification: 'emission_nebula' } };
  const names = (b) => buildToolSet('giga_orchestrator', [], { brief: b }).definitions.map(d => d.name);
  assert.ok(!names(brief).includes('crop_edges') && !names(brief).includes('region_mask'));
  assert.ok(names({ ...brief, steer: true }).includes('crop_edges') && names({ ...brief, steer: true }).includes('region_mask'));
  const later = names({ ...brief, steer: true, dataDescription: { ...brief.dataDescription, starless: true } }); assert.ok(!later.includes('crop_edges') && later.includes('region_mask'), 'stars that come later have the size of the whole picture');
  assert.ok(!names(brief).includes('level_coverage') && names({ ...brief, steer: true }).includes('level_coverage'));
});

// 2026-12-16 steer D: a masked zone curve drew a blue boundary across IC1805's top right; the levelling pass did not
test('level_coverage finds the stack coverage map for the view and levels it (refused without one)', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lvc-'));
  const grid = []; for (let y = 0; y < 293; y++) for (let x = 0; x < 440; x++) grid.push(x > 400 ? 26 : 62);
  fs.writeFileSync(path.join(dir, 'coverage_x.json'), JSON.stringify({ w: 440, h: 293, factor: 8, grid }));
  const codes = [];
  const ctx = { pjsr: async (c) => { codes.push(c);
    if (/JSON\.stringify\(\{W:/.test(c)) return { status: 'ok', outputs: { consoleOutput: '{"W":3520,"H":2344}' } };
    if (/blocks:out/.test(c)) return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ W: 3520, H: 2344, median: 0.1, blocks: [[0, 0, 0.05, 0.06, 0.06]] }) } };
    if (/var role=/.test(c)) return { status: 'ok', outputs: { consoleOutput: '{"off":[0.001,0.002,0.003],"zp":[0,0,0],"gp":[0,0,0]}' } };
    return { status: 'ok', outputs: { consoleOutput: 'OK' } }; } };
  const brief = { steer: true, coverageSource: { rgbPath: path.join(dir, 'master_RGB.xisf'), explicit: null } };
  const r = await TOOL_CATALOG.level_coverage.handler(ctx, null, brief, { view_id: 'starless' });
  assert.ok(codes.some(c => /var role=/.test(c)), 'levelled');
  assert.match(r.text, /coverage 26/);
  const none = await TOOL_CATALOG.level_coverage.handler(ctx, null, { steer: true }, { view_id: 'starless' });
  assert.match(none.text, /no coverage map/i);
});
