# Old code

Code from early 2026 that no command in use today reaches. Part of it stays in the project, because it can do things
nothing has replaced. The rest was archived on 2026-12-22. Reasons and history:
[design](superpowers/specs/2026-12-22-old-code-design.md).

## Still in the project

| Files | What for |
|---|---|
| `scripts/run-pipeline.mjs`, with the editor's start page and `editor/default-config.json` | The scripted process: a finished picture without any AI |
| `agents/orchestrator.mjs`, `agents/state-machine.mjs`, `agents/dossier.mjs`, `agents/critics/`, `agents/doers/` | An unfinished automatic tuner. Not a way to make pictures: it "produced junk" when it was run |
| `agents/legacy/llm/engine.mjs` | Runs an agent on Claude, Gemini or Mistral with an API key. Its packages (`@anthropic-ai/sdk`, `@google/generative-ai`, `@mistralai/mistralai`) are not installed, and nothing calls it |
| `scripts/pi-tool.mjs` | One processing step on an open image, from the command line |
| `scripts/channel-permutation-test.mjs` | The six ways to assign three mono masters to R, G and B, when filter names are in doubt |
| `measureSpot` in `agents/ops/stretch-sequence.mjs` | The level of the brightest thin rim or spot of an open image; the finishing steps limit such rims without it since 2026-12-26 |
| `scripts/clean-swap.mjs` | Deletes PixInsight's leftover swap files |
| `scripts/calibrate-integrate.mjs` | Calibrates and stacks mono subs without WBPP |
| `agents/llm/rate-critique.mjs` | Records your own ratings next to the AI critic's and reports how far they agree |

How the scripted process works, how far each ability was tried, and what today's tools do instead:
`.claude/skills/pixinsight-pipeline/reference/scripted-pipeline.md`.

## Archived

The tag `archive/old-code-2026-12-22` marks the last commit that holds these files. To bring one back:

```bash
git checkout archive/old-code-2026-12-22 -- scripts/test-l-branch.mjs
```

| File | What it did | Replaced by |
|---|---|---|
| `agents/legacy/llm/orchestrator.mjs` | First AI version (March 2026): eight agents one after the other | `agents/llm/giga-run.mjs` |
| `agents/legacy/llm/prompts/readiness.mjs` | Its instructions: open, align and combine the masters | preparation in `giga-run` |
| `agents/legacy/llm/prompts/rgb-cleanliness.mjs` | Its instructions: gradient, colour, noise | preparation in `giga-run` |
| `agents/legacy/llm/prompts/star-policy.mjs` | Its instructions: stars | `giga-run` |
| `agents/legacy/llm/prompts/ha-integration.mjs` | Its instructions: Hα | `giga-run` |
| `agents/legacy/llm/prompts/luminance-detail.mjs` | Its instructions: luminance and detail | `giga-run` |
| `agents/legacy/llm/prompts/composition.mjs` | Its instructions: final picture | `giga-run` |
| `agents/legacy/llm/prompts/aesthetic-critic.mjs` | Its instructions: judging the look | `agents/llm/aesthetic-critic.mjs` |
| `agents/legacy/llm/prompts/technical-critic.mjs` | Its instructions: judging the technique | the finish gates |
| `pjsr/pixinsight-mcp-watcher-sm-legacy.js` | Watcher for PixInsight's old script engine | `pjsr/pixinsight-mcp-watcher.js` |
| `pjsr/scpp.js` | Nothing, the file is empty | |
| `scripts/process-rosetta.mjs` | First Rosette script, L, R, V, B and Hα (February 2026) | `scripts/run-pipeline.mjs` |
| `scripts/process-rosetta-v2.mjs` | Its later version (v8) | `scripts/run-pipeline.mjs` |
| `scripts/process-interactive.mjs` | Commands to PixInsight by hand | `scripts/pi-tool.mjs`, `scripts/ping-watcher.mjs` |
| `scripts/relevel-legacy-universal.mjs` | Moved old notes in the agent's memory, once | done, no entry is left to move |
| `scripts/research-bubble.mjs` | Web search for one Bubble Nebula picture | |
| `scripts/research-debug.mjs` | Fault finding for that search | |
| `scripts/spcc-props.mjs` | Listed the settings of the colour calibration | the `describe_process` tool |
| `scripts/test-spcc.mjs` | Trial of the colour calibration | preparation in `giga-run` |
| `scripts/test-spcc2.mjs` | The same, smaller | preparation in `giga-run` |
| `scripts/test-channel-swap.mjs` | The six channel orders, for one M27 data set | `scripts/channel-permutation-test.mjs` |
| `scripts/test-l-branch.mjs` | Seven luminance recipes on M81/M82 | settings kept in `scripted-pipeline.md` |
| `scripts/test-ghs-l.mjs` | Three-pass GHS stretch, tuned pass by pass | settings kept in `scripted-pipeline.md` |

Removed later, so not in the tag but in the git history (`git log -- <file>` finds the last commit that has it):

| File | What it did | Replaced by |
|---|---|---|
| `agents/llm/ghs-adaptive.mjs` | Planned the `ghs-faint` and `ghs-body` stretches (December 2026) | `agents/llm/stretch-plan.mjs` |
| `scripts/ghs-adaptive-smoke.mjs` | Tried them on one linear image | `agents/llm/planned-stretch.mjs`; its log line shows the plan |

**Updates from the original project** (`upstream`) may still change an archived file. The merge then reports a conflict
for it: keep it removed with `git rm <file>`, after a look at whether the change is something today's code needs.

## Settings removed on 2026-12-22

These settings stood in `agents/processing-profiles.json`, but no code and no instruction read them. Changing one did
nothing. Their values, in case one is worth connecting some day:

| Setting | Meant for | Values |
|---|---|---|
| `characteristics.typical_size` | Usual size in the picture | small: planetary_nebula, star_cluster_globular; large: galaxy_spiral, galaxy_cluster, emission_nebula, supernova_remnant, star_cluster_open; medium: galaxy_edge_on, galaxy_elliptical, reflection_nebula, dark_nebula, star_cluster, mixed_field |
| `characteristics.color_signature` | Where its colour comes from | emission: planetary_nebula, emission_nebula, supernova_remnant; broadband: galaxy_spiral, galaxy_edge_on, galaxy_elliptical, galaxy_cluster, star_cluster, star_cluster_globular, star_cluster_open, mixed_field; reflection: reflection_nebula; absorption: dark_nebula |
| `characteristics.star_density` | How many stars lie in front | moderate: planetary_nebula, galaxy_spiral, galaxy_edge_on, galaxy_elliptical, galaxy_cluster, dark_nebula, star_cluster_open, mixed_field; dense: emission_nebula, supernova_remnant, star_cluster; sparse: reflection_nebula; very_dense: star_cluster_globular |
| `tools.LHE.start_amount` | First amount to try for LHE | 0.35: planetary_nebula; 0.2: galaxy_spiral, galaxy_edge_on, mixed_field; 0.15: galaxy_elliptical, reflection_nebula, dark_nebula, star_cluster; 0.25: galaxy_cluster, emission_nebula, supernova_remnant; 0.1: star_cluster_globular |
| `tools.LHE.start_radius` | First radius to try for LHE | 64: planetary_nebula, galaxy_edge_on, galaxy_elliptical, reflection_nebula, supernova_remnant, mixed_field; 128: galaxy_spiral; 96: galaxy_cluster, emission_nebula, dark_nebula |
| `tools.LHE.mask_clipLow` | Dark end of the mask for LHE | 0.06: planetary_nebula, emission_nebula, supernova_remnant; 0.1: galaxy_spiral; 0.12: galaxy_edge_on, galaxy_elliptical; 0.08: galaxy_cluster |
| `saturation.hue_selective` | Raise saturation by hue instead of for all colours | yes: planetary_nebula, galaxy_spiral, galaxy_cluster, supernova_remnant, narrowband_palette; no: galaxy_edge_on, galaxy_elliptical, emission_nebula, reflection_nebula, dark_nebula, star_cluster, star_cluster_globular, star_cluster_open, mixed_field |
| `look.saturation_stages` | Number of saturation steps | 2: planetary_nebula, emission_nebula, supernova_remnant, narrowband_palette; 1: galaxy_spiral, galaxy_edge_on, galaxy_elliptical, galaxy_cluster |
| `look.detail_gain_target` | Detail gain to aim for | 0.28: galaxy_spiral, galaxy_edge_on, galaxy_elliptical, galaxy_cluster |
| `look.detail_gain_max` | Highest detail gain | 0.6: galaxy_spiral, galaxy_elliptical, galaxy_cluster; 0.8: galaxy_edge_on |
| `tools.HDRMT.mask_clipLow` | Dark end of the mask for HDRMT | 0.3: galaxy_spiral |
| `tools.HDRMT.median_transform` | HDRMT with the median transform | yes: galaxy_edge_on, galaxy_cluster |
| `stars.saturation_curves` | Number of saturation curves for the stars | 1: galaxy_spiral |
| `stars.rolloff_knee` | Where the rolloff of the stars begins | 0.65: galaxy_spiral |
| `stars.core_protected_blend` | Protect the core when stars are blended back | yes: reflection_nebula |
| `detail.preferred_tool` | Tool for fine detail | shell_detail_enhance: emission_nebula |
| `halo_lift.approved_reference` | Approved picture for the lifted halo | /Volumes/Extension/PACMAN/output/claude/final/NGC281_SHO_starless_iteration_01_haloLift5.xisf: narrowband_palette |
