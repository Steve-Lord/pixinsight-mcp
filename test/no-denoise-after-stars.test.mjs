// Veil 928ea181: run_nxt x3 on the starred composition turned the brightest star's core (star layer 0.89) into a soft
// grey blob (0.61). run_nxt is refused on any view holding blended stars; the flag follows clones/restores/variants.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { TOOL_CATALOG, starsBlendedIn } from '../agents/llm/tools.mjs';

const T = TOOL_CATALOG;
function ctx() {
  return { log: () => {}, codes: [], pjsr: async function (c) { this.codes.push(c); return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ median: 0.1, mean: 0.1, max: 0.9, min: 0, stdDev: 0.01 }) } }; } };
}
const brief = () => ({ target: { classification: 'supernova_remnant' }, processingProfile: {}, _starIntegrity: { S: { maxVal: 0.9 } } });

test('run_nxt is refused after the star blend and allowed before it', async () => {
  const b = brief();
  b._starsBlended = { C: true };
  const c = ctx();
  const r = await T.run_nxt.handler(c, null, b, { view_id: 'C', denoise: 0.3 });
  assert.match(r.text, /^REFUSED: "C" already has the stars blended in/);
  assert.equal(c.codes.length, 0, 'NXT never ran');
  assert.ok(starsBlendedIn(b, 'C'));
  assert.ok(!starsBlendedIn(b, 'P'));
});

test('the flag follows clone_image, restore_from_clone and close_image', async () => {
  const b = brief();
  b._starsBlended = { C: true };
  const c = ctx();
  c.listImages = async () => [];
  await T.clone_image.handler(c, null, b, { source_id: 'C', clone_id: 'C2' }).catch(() => {});
  assert.ok(starsBlendedIn(b, 'C2'), 'clone of a starred view is starred');
  await T.clone_image.handler(c, null, b, { source_id: 'P', clone_id: 'P2' }).catch(() => {});
  assert.ok(!starsBlendedIn(b, 'P2'));
  await T.restore_from_clone.handler(c, null, b, { target_id: 'C', clone_id: 'P2' });
  assert.ok(!starsBlendedIn(b, 'C'), 'restoring the pre-star checkpoint clears the flag');
  await T.restore_from_clone.handler(c, null, b, { target_id: 'P', clone_id: 'C2' });
  assert.ok(starsBlendedIn(b, 'P'));
  await T.close_image.handler(c, null, b, { view_id: 'P' }).catch(() => {});
  assert.ok(!starsBlendedIn(b, 'P'));
});

test('save_variant records starsBlended and load_variant restores it on the loaded view', async () => {
  const b = brief();
  b._starsBlended = { C: true };
  let saved;
  const store = {
    saveVariant: async (_c, _a, viewId, params) => { saved = params; return { artifactId: 'run/giga/variant_07' }; },
    loadVariant: async () => ({ viewId: 'C', loadedViewId: 'rv60', params: saved }),
  };
  const c = ctx();
  c.listImages = async () => [];
  await T.save_variant.handler(c, store, b, { view_id: 'C', stage: 'composition' }).catch(e => { if (!saved) throw e; });
  assert.equal(saved.starsBlended, true);
  await T.load_variant.handler(c, store, b, { artifact_id: 'variant_07', view_id: 'rv60' }).catch(() => {});
  assert.ok(starsBlendedIn(b, 'rv60'));
});

test('star_protected_blend marks its target; a refused blend does not', async () => {
  const b = brief();
  const r = await T.star_protected_blend.handler(ctx(), null, b, { target_id: 'X', stars_id: 'NOCHECK' });
  assert.match(r.text, /^REFUSED/);
  assert.ok(!starsBlendedIn(b, 'X'));
  const src = fs.readFileSync(new URL('../agents/llm/tools.mjs', import.meta.url), 'utf8');
  assert.match(src, /wrapHandler\('star_protected_blend', \(b, i\) => markStarsBlended\(b, i\.target_id, true\)\)/);
});

test('prompt puts the final run_nxt before the star blend', () => {
  const src = fs.readFileSync(new URL('../agents/llm/prompts/giga-orchestrator.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("on the STARLESS composition, ${has('star_protected_blend') ? 'right before \\`star_protected_blend\\` (run_nxt refuses starred views"), 'final NXT goes right before the star blend');
  assert.doesNotMatch(src, /denoise=0\.30, detail=0\.10 on the composition before finish/);
  assert.match(src, /4\. Expect ONE final run_nxt .* on the STARLESS composition, before/);
});
