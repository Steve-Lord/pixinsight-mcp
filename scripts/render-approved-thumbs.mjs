#!/usr/bin/env node
// Thumbnails (800 px JPEG) of the approved images in agents/calibration/approved-images.json, written to
// <preferences>/thumbs/ so the tournament critic can show the user's own approved images as examples
// (agents/llm/preferences.mjs selectExamples only uses approved entries that have a thumb). Needs PixInsight.
//   node scripts/render-approved-thumbs.mjs [--dry-run] [--registry <path>]
import fs from 'node:fs';
import path from 'node:path';
import { REGISTRY_PATH } from '../agents/llm/approve.mjs';
import { preferencesDir, thumbPathFor } from '../agents/llm/preferences.mjs';

const argv = process.argv.slice(2);
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const registry = arg('--registry') || REGISTRY_PATH;
const prefsDir = preferencesDir();
const entries = JSON.parse(fs.readFileSync(registry, 'utf8')).entries || [];
const todo = entries.filter(e => e.verdict === 'approved' && e.path && fs.existsSync(e.path) && !fs.existsSync(thumbPathFor(prefsDir, e.path)));
const missing = entries.filter(e => e.verdict === 'approved' && e.path && !fs.existsSync(e.path)).length;

console.log(`${todo.length} thumb(s) to render (${entries.filter(e => e.verdict === 'approved').length} approved; ${missing} not on this disk) -> ${path.join(prefsDir, 'thumbs')}`);
for (const e of todo) console.log(`  ${e.classification}  ${e.path}`);
if (argv.includes('--dry-run') || !todo.length) process.exit(0);

const { createBridgeContext } = await import('../agents/ops/bridge.mjs');
const { openXisfAs } = await import('../agents/llm/prep-cache-util.mjs');
const { renderOverviewJpeg } = await import('../agents/llm/aesthetic-critic.mjs');
const ctx = await createBridgeContext();
fs.mkdirSync(path.join(prefsDir, 'thumbs'), { recursive: true });
let ok = 0;
for (const e of todo) {
  const id = '__thumb', out = thumbPathFor(prefsDir, e.path);
  try {
    if (/\.xisf$/i.test(e.path)) {
      await openXisfAs(ctx, e.path, id);
      await renderOverviewJpeg(ctx, id, out, 800);
    } else {
      const { execFileSync } = await import('node:child_process');
      const { sipsOverviewArgs } = await import('../agents/llm/candidate-render.mjs');
      execFileSync('sips', sipsOverviewArgs(e.path, out, 800), { stdio: 'ignore' });
    }
    if (!fs.existsSync(out)) throw new Error('thumb not written');
    ok++; console.log(`  ok   ${out}`);
  } catch (err) {
    console.log(`  FAIL ${e.path}: ${err.message}`);
  } finally {
    await ctx.pjsr(`var w=ImageWindow.windowById('${id}');if(!w.isNull)w.forceClose();'ok';`).catch(() => {});
  }
}
console.log(`${ok} of ${todo.length} thumb(s) written.`);
process.exit(ok === todo.length ? 0 : 1);
