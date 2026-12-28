// Tool definitions are re-sent on every agent turn (~2/3 of the fixed per-turn context before 2026-11-23).
// Ratchet, like the prompt-size one in prompt-render.test.mjs: a description says what the tool does, when to use it
// and its limits. Run history, provenance and parameter lists the schema already carries belong in
// reference/processing-knowledge.md. Lower the ceilings when definitions shrink; raise them only deliberately.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-size-'));
process.env.PIXINSIGHT_MCP_NATIVE = '0';
const { buildToolSet } = await import('../agents/llm/tools.mjs');

const MAX_DESCRIPTION = 650;          // chars, any single tool
const MAX_GIGA_DEFINITIONS = 84098;   // chars, JSON of the full (unscoped) giga tool set; +settle_field_colour/even_cluster_sky 2026-12-28 (+635, scoped out unless the target is a Milky Way field or a star cluster); +raise_core 2026-12-27 (+313, scoped out unless a galaxy has a far core); +calm_noise/raise_detail/settle_tone/settle_colour/check_finish/curve_stars 2026-12-26 (+2500, scoped out unless a nebula with goals); +even_sky/settle_red_teal/color_stars 2026-12-25 (+1389, scoped out unless a supernova remnant); +sharpen_fine 2026-12-25 (+391); +level_coverage 2026-12-16 (+331, scoped out unless a steer); +crop_edges/region_mask 2026-12-15 (+1860, scoped out unless a steer); 82806 before the trim; +compare_with 2026-12-10 (+142); +masked_ha_lift 2026-11-30 (scoped out unless emission/SNR/PN); +trim_disc_hue 2026-12-07 (~720, partly offset by trimming lift_dust / star_protected_blend)

test('no tool description exceeds the per-tool cap', () => {
  const long = buildToolSet('giga_orchestrator').definitions
    .filter(d => d.description.length > MAX_DESCRIPTION)
    .map(d => `${d.name}: ${d.description.length}`);
  assert.deepEqual(long, [], `trim these descriptions to <= ${MAX_DESCRIPTION} chars`);
});

test('giga tool definitions stay under the size ceiling', () => {
  const size = JSON.stringify(buildToolSet('giga_orchestrator').definitions).length;
  assert.ok(size <= MAX_GIGA_DEFINITIONS, `giga tool definitions are ${size} chars (ceiling ${MAX_GIGA_DEFINITIONS})`);
});
