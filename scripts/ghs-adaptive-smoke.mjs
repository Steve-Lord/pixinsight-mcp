#!/usr/bin/env node
// Smoke check of the adaptive GHS plumbing in PixInsight (no pipeline run, no LLM): open an image, measure its
// scene, print the fixed/faint/body plans, apply the faint plan to a clone, print the skies, close everything.
//   node scripts/ghs-adaptive-smoke.mjs --image <linear.xisf> [--target 0.10] [--headroom 0.12]
import { createBridgeContext } from '../agents/ops/bridge.mjs';
import { openXisfAs } from '../agents/llm/prep-cache-util.mjs';
import { cloneImage, closeImage } from '../agents/ops/image-mgmt.mjs';
import { createAdaptiveGhs, resolveAdaptiveCfg, measureGhsScene } from '../agents/llm/ghs-adaptive.mjs';
import { GHS3_RECIPE_DEFAULTS } from '../agents/llm/recipe-stage.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const image = arg('image');
if (!image) { console.error('usage: --image <linear.xisf> [--target 0.10] [--headroom 0.12]'); process.exit(2); }
const targetSky = +arg('target', 0.10), headroom = +arg('headroom', 0.12);

const ctx = createBridgeContext({ log: m => process.stderr.write(m + '\n') });
const SRC = 'GHS_SMOKE', CL = 'GHS_SMOKE_faint';
const fmt = (p) => `${p.passes.map(q => `[D ${q.D.toFixed(2)} b ${q.b} SP ${q.SP.toPrecision(3)} HP ${q.HP.toFixed(3)}]`).join(' ')} -> sky ${p.predicted.sky.toFixed(4)}${p.predicted.band != null ? ` band ${p.predicted.band.toFixed(3)}` : ''} bright ${p.predicted.bright.toFixed(3)} noise ${p.predicted.noise.toPrecision(3)} (${p.stop})`;
try {
  await openXisfAs(ctx, image, SRC);
  const cfg = resolveAdaptiveCfg({});
  const ga = createAdaptiveGhs({ ctx, targetSky, headroom, cfg, fixedParams: GHS3_RECIPE_DEFAULTS, log: m => console.log(m) });
  const scene = await ga.measure(SRC);
  console.log('scene', JSON.stringify(scene));
  for (const v of ['ghs-fixed', 'ghs-faint', 'ghs-body']) {
    try { console.log(v.padEnd(10), fmt(ga.planFor(v, scene))); } catch (e) { console.log(v.padEnd(10), `not planned: ${e.message}`); }
  }
  await cloneImage(ctx, SRC, CL);
  const info = await ga.stretcher('ghs-faint')(CL, { attempt: 0 });
  // compare like with like: re-measure the stretched clone the way the planner measures (darkest-20 % sky, bands)
  const after = await measureGhsScene(ctx, CL, cfg);
  const pr = info.plan.predicted;
  console.log(`faint applied: measured sky ${after.sky.toFixed(4)} (planned ${pr.sky.toFixed(4)}), measured faint level ${after.faint?.toFixed(3)} (planned band ${pr.band.toFixed(3)}), image medians after each pass ${JSON.stringify(info.skies)}`);
} finally {
  for (const id of [CL, SRC]) { try { await closeImage(ctx, id); } catch { /* not open */ } }
}
