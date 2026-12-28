---
name: pixinsight-pipeline
description: |
  Automated deep sky astrophotography processing with PixInsight. Use when processing
  astronomical images (nebulae, galaxies, star clusters) through the full pipeline:
  channel combination, calibration, stretching, Ha/narrowband injection, star handling,
  and final adjustments. Covers HaRGB, HaLRGB, and LRGB workflows. Drives PixInsight's
  PJSR scripting engine via Node.js file-based IPC bridge.
---

# PixInsight Deep Sky Pipeline

## Overview

Linear masters go in, a finished picture comes out. Two commands do the work:

1. `astro-tools seestar-stack` turns the Seestar's subs into linear masters and a config (other cameras: WBPP by hand).
2. `giga-run` prepares the masters, then an agent finishes the picture. It costs tokens. `--prep-only` stops after the
   preparation, but costs tokens too: on colour data a small agent removes the gradient (unless its result is cached), and
   the critic compares the stretches.
   With **`--no-ai`** nothing costs tokens: fixed steps that measure the picture finish every stretch, and the user picks (see "Without AI").

Node sends PJSR commands to PixInsight through files in `~/.pixinsight-mcp/bridge/`.

There is also an older scripted process, `scripts/run-pipeline.mjs`: [Scripted process](reference/scripted-pipeline.md).
That file also lists abilities of the old code that today's tools do not have. What was archived: `docs/old-code.md`.

## Quick Start — New Target

1. **Prepare data** — Seestar subs: one command makes the masters and starter configs (see "Seestar subs to masters"); then go to step 3 and run `giga-run` on the config. Other cameras: stack your subs in WBPP and place the linear masters (`.xisf`) in one folder.
2. **Check the config** — `seestar-stack` writes it. By hand: a JSON with `files` (masters, `outputDir`, `targetName`), then by kind of data:
   - **Mono filters**: `files.R`, `files.G`, `files.B`, and `files.L`, `files.Ha` if there are any.
   - **Colour master (OSC / DSLR, e.g. a WBPP master)**: set `files.RGB` (leave R/G/B empty; L/Ha optional, aligned to it). A top-level `"spcc"` block is REQUIRED (prep refuses to start without it, since equipment.json describes mono filters): `"spcc": { "filterSet": "Canon Full Spectrum" }` for the IR-modified Canon; QE defaults to `"Ideal QE curve"` (the camera curves in PI's database already include the sensor response). Use `"red"/"green"/"blue"` for sets not named `<set> R` (e.g. `Seestar-LP-R`), and `"sensorQE"` / `"whiteReference"` to override. Curves are read by name from `/Applications/PixInsight/library/filters.xspd` (`agents/ops/spcc-profile.mjs`); a wrong name fails at prep start and lists close matches. Give WBPP masters an astrometric solution (WBPP's solver), because headerless DSLR masters can't seed the fallback plate solve. **Seestar stacks** (alt-az field rotation leaves wide low-coverage wedges that WBPP's autocrop keeps): set `files.autoCropBorder: true` so prep trims the noisy low-coverage edges after SPCC (corner wedges are trimmed on every prep since 2026-12-15, autoCropBorder or not: blocks in each corner with ≥ 2 × the interior's pixel-difference noise, connected to the corner, trimmed on the side that loses less, at most 4 % per side (a deeper wedge is left with a log note; the 18 % corner window is only where it looks); a zone filling the corner window both ways is left with a log note; `prep.cornerWedge: false` turns it off). **Since 2026-12-15, after SPCC and before any crop** (spec 2026-12-15-sky-colour-and-coverage-design, `agents/ops/sky-coverage.mjs`): low-coverage zones are levelled when the stack's coverage map is found (`files.coverage`, else a `coverage_*.json` beside the RGB master whose grid matches the frame; skipped with `centerCrop`). Each separate piece of each zone loses the per-channel median step across its boundary (64 px strips either side), at full strength inside and blended ±32 px across the line. The same pass (levelling, then matching each low-coverage piece's sky colour to the full-coverage sky, then the tapered empty-sky neutralisation) runs again on every stretched starless image after its post-stretch NXT, recipes and classic stretch alike (`stretchedSkyPass`, about 80 s on IC1805): a linear step of 0.0001 becomes a visible band after the stretch. It refuses a frame that no longer matches the map (a crop after prep). The colour match measures the median colour (channel minus pixel mean) of each piece and of the full-coverage sky on the same luminance band (the full-coverage 2nd–25th percentile), adds the difference inside the piece (blended across its boundary), and fades it out from sky + 0.02 to sky + 0.17, so brightness and Hα are kept. Pieces down to 0.1 % of the frame count. Then the colour is neutralised on the EMPTY sky: the darkest tenth of the 64 px interior blocks at full coverage, each channel lifted to the highest reference. Whole-image BN and SPCC's own neutralisation take faint Hα for sky and leave empty sky teal. Opt out with `prep.coverageLevel: false` / `prep.skyNeutral: false`; Seestar LP (dual-band) masters use `"spcc": { "red": "Seestar-LP-R", "green": "Seestar-LP-G", "blue": "Seestar-LP-B" }`. Seestar IRCUT (broadband) masters: PI has no Seestar IR-cut set, so use `"spcc": { "red": "Sony Color Sensor R-UVIRcut", "green": "Sony Color Sensor G-UVIRcut", "blue": "Sony Color Sensor B-UVIRcut" }` (M33 2026-12-07: SPCC_OK).
   - **SHO / HOO narrowband** (mono S/H/O, false-color Hubble palette): set `files.S`, `files.Ha`, `files.O` (no R/G/B), `"palette": "SHO"`, `"starless": true`. A starless run must also set `files.stars = { "rgbConfig": "<R/G/B-only config>", "ref"?: "<NB master>", "reuseReg"?: "<registered stretched star layer>" }`: after export, giga-run adds the RGB stars with `scripts/add-rgb-stars.mjs` (ONE screen blend) and writes `<target>_giga_RGBstars.xisf/.jpg`; without it the run refuses to start (opt out explicitly with `"deliverStarless": true`). Exit code 3 = stars step failed (starless export only).
     The agentic pipeline detects the workflow and runs `narrowband-prep.mjs`: no SPCC, unlinked per-channel stretch, clean-up of what SXT leaves beside distorted stars (only where it is measured), and classic SHO + hue shift + SCNR.
     See [Narrowband SHO](reference/narrowband-sho.md).
3. **Open PixInsight** — Start PixInsight, then run `pjsr/pixinsight-mcp-watcher.js` from Script > Script Editor. The watcher runs on PJSR's V8 runtime (`#engine v8`, PI >= 1.9.5): the console banner must print `Engine: V8 ...` (and `~/.pixinsight-mcp/bridge/watcher-state.json` reports `engine: "v8"`). Never add `#engine sm`: the legacy SpiderMonkey runtime's GC aborts PI 1.9.5 on arm64. ES2025 is allowed inside the watcher file; the command snippets sent from Node still use ES5 style by convention (V8 runs them fine; `Process.prototype.CONST` is rewritten to `Process.CONST` by the watcher).
4. **Run** — `node agents/llm/giga-run.mjs --config path/to/config.json` (with an agent; ask the user first), or the same with `--no-ai` (free). After either, the user picks a picture on `/finalists`. Of a run with an agent, A is the agent's, **B is what the fixed steps make of the same stretch (what `--no-ai` gives)**, C is a bolder A.

## Target class

**Target class:** the agentic pipeline classifies the target from `files.targetName` (`KNOWN_OBJECTS` in `agents/classifier.mjs`);
an unrecognised name becomes `mixed_field`. Check `brief.json` in the run folder. Force it with a top-level `"classification"`
(one of `agents/target-taxonomy.json`'s categories, e.g. `"supernova_remnant"`; an unknown name is refused). It matters:
2026-12-03 "Veil_West" became mixed_field, so the agent ran SCNR 0.3 on the Veil's real OIII teal (refused for SNRs/PNe).
The class is keyed into the prep cache.

## Settings of a run

| What to adjust | Parameter | Range | Notes |
|----------------|-----------|-------|-------|
| Star reduction | `files.profileOverrides.stars.reduction_gamma` (agent: `star_protected_blend.reduction`) | 1.0-2.5 | Luminance gamma on a temporary copy of the stretched star layer before the blend (colour kept, no erosion). 1 = off. Alone it cannot beat a stronger star stretch: IC1396 used it WITH `stars.stretch_iterations: 3` + `screen_blend_strength: 0.80` and gamma 2.0 |
| HDR short-exposure master | `files.RGBShort` (+ optional `files.hdr` {rampLo, rampHi, fitLo, fitHi, maskBlur, out}) | — | giga-run merges a short-exposure colour master into `files.RGB` before prep (agents/ops/hdr-merge.mjs; standalone `scripts/hdr-merge.mjs --long --short`). Both masters must come from ONE WBPP run with the same registration reference and identical crop (same geometry; it refuses otherwise). Writes `<RGB>_hdr.xisf` + a sidecar json and reuses it while inputs/params are unchanged. A per-channel fit scatter > 25 % is reported as likely misalignment. Prep then tries the arcsinh core stretch (+ core-masked HDRMT) first and makes the finish relC check advisory (`prep.hdrCoreAdvisory: false` to opt out); white/desaturated/cooked-core gates stay blocking |
| BXT on a 2x enlarged copy | `prep.bxtEnlarged` | false | Both BXT passes of the preparation on a 2x copy, reduced afterwards. Less grain, no smaller stars; can leave a glow around bright stars in HOO. See xterminator-tools.md |
| Agentic stretch target | `files.profileOverrides.stretch.target_median` | 0.10-0.20 | Per-target override of the profile's prep stretch (keyed into the prep cache). Widefield_2 Aquila: 0.12 -> 0.18 only lifted the final median 0.070 -> 0.080, because the agent darkens with its own curves |
| Gate policy | top-level `gatePolicy: "defects"` (+ `critic: {minScore, maxRejections}`) | strict / defects | 2026-12-08 (branch feat/look-advisory-gates). Only defect gates block (clipping, grain, gradient, star bloat/erasure, garish saturation, mask edges, L unused); the 23 look gates in `gate-contract.LOOK_GATES` (sky band, disc lift, core whiteness/colour, palette shares, detail ratios, reference) become advice, and the export sky nudge is skipped. The critic then BLOCKS below 7.5 for the first 2 finish calls (`run_quality_gates` dry runs do not count). Removing the look gates alone does nothing: M33 trial 1 finished on its first try at nearly the old stretch; the agent drives toward passing gates |
| Decision mode | top-level `decisionMode` (default `"tournament"` since 2026-12-22) | tournament / gates | Side-by-side critic instead of absolute scores: prep stretches several ways and keeps the critic's pick, the agent has to beat picture B, the winning stretch with the fixed steps (sent back at most `maxFinishRejections` times, default 2), and the run ends with three finalists the user picks from. Forces `gatePolicy` defects. A non-narrowband starless deliverable, `--base-run` (steers by the agent too), `--core-specialist` and `--post-pass-only` run by gates and say so in one line; the last two are an error when the config names the tournament. A resumed run keeps the way it began with. Opus is the critic unless `models.critic` says otherwise |
| Tournament recipes | `tournament.recipes` (default `["seti","ghs3","mas"]`), `tournament.maxAgentComparisons` (6) | subset of seti / ghs3 / mas | Each recipe: clone, stretch, post-stretch NXT, save, quick finish (profile star treatment only), render. ghs3 = the user's three-pass GHS (D 4/1.5/0.75, b 7.5/4/2.5, HP 0.875/0.85/0.8), overridden by `stretch.ghs2`; with `tournament.ghsAdaptive` (default true) ghs3 is a round of three stretches worked out from the image, `ghs-calm`, `ghs-middle` and `ghs-bold`. Ties go to the profile's own stretch. A failing recipe is skipped; none left means the classic stretch |
| Tournament bracket | `tournament.bracket` | between (default for nebulae) / bolder (default for the rest) / gentler | Finalist C (`bracketOf`). between = halfway between A and B, a 50/50 blend; in narrowband, and where the run made no picture B, halfway between A and prep's quick finish of the winning recipe: B's HOO steps are nearly as strong as A, so a mix with B is no calmer (saturation P90 0.85 against A's 0.88; the C the user kept has 0.74) (gentler when the sizes differ or B has no stars, bolder when A is B). bolder/gentler = the finish through a global K + S curve; bolder falls back to gentler when it adds burn_clip or saturation failures. What the user picked: on IC1396 A, though too pink and too cut-out; on both December Rosettes the in-between C; on the Rosette c6b03385 B, because A was "too saturated to look realistic"; on M33 the bolder C |
| Profile limits (tournament) | `processingProfile.limits.{lhe_amount, lhe_min_radius, hdrmt_layers, min_sky}` and the `masked_galaxy` block | numbers | In tournament mode tools clamp or refuse beyond these and say so (`LIMITED (profile): ...` / `REFUSED (profile limit ...)`): masked_galaxy_finish passes/radius/amount/slope, multi_scale_enhance, run_hdrmt layers, adjust_levels predicted sky |
| Names and charts | top-level `names` | `false`, or `{max, add, skip}` | On by default, see "Names and star charts". `{"max": 6, "add": ["IC 135"], "skip": ["NGC 1975"]}` |
| Picking a finalist | editor `node editor/server.mjs` -> http://localhost:3847/finalists, or `node agents/llm/pick.mjs --run <id> --pick A|B|C [--note ...] [--approve]` | A / B / C | The pick replaces `<target>_giga.*` (the critic's pick stays as `_giga_critic.*`), adds one record per losing finalist to `~/.pixinsight-mcp/preferences/picks.jsonl` (the critic's future examples), `--approve` registers it. Thumbs of approved images: `node scripts/render-approved-thumbs.mjs` |
| Multi-pass GHS stretch | `files.profileOverrides.stretch: {method: "ghs2", ghs2: {D1,b1,HP1, D2,b2,HP2, D3,b3,HP3, sp2_offset, sp3_offset}}` | — | GHS on the STARLESS linear image (SXT runs first), SP1 = linear sky, SP2 = sky+0.04, optional pass 3 (D3 > 0) at sky+0.015 for the faintest arms; no core guard. M33 Seestar 4 h 40 min with the user's Siril numbers (D 4/1.5/0.75, b 7.5/4/2.5, HP 0.875/0.85/0.80): prep sky 0.236, final disc matched the user's hand stretch (iteration_04) where Seti + masked lifts plateaued at half. With ghs2 the agent reaches for masked_galaxy_finish and can trip edge_softness |

## Gradients: preparation and agent

> Two gradient phases: (1) GradientCorrection in the preparation; (2) the agentic gradient sub-agent (giga-run Phase 1.5) on LINEAR combined RGB/L: run_gradient_correction, then run_per_channel_abe poly_degree 1-2 (cap 2 on faint IFN/dust/halo fields), run_abe default 2; run_scnr is excluded for it (`AGENT_TOOL_EXCLUDES`). It ends with a `GRADIENT RESULT:` line, persisted to `<run>/gradient-result.md`. Cache hash is salted with `GRADIENT_PROMPT_VERSION` (now 8) and with GraXpert availability.
> Linear safety metric (2026-11-30): `measure_subject_detail` does not respond on linear data (Bubble read 0, M45 a constant 0.001118 through every step), so the gradient agent was correcting blind. `measure_faint_signal(view_id, reference_view_id)` (gradient agent only) compares the faint extended signal with the pre-correction clone (`measureExtendedSignal`, 32 px block medians, outer 15 % ignored) and returns HELD / DROPPED (any channel < 0.8x). Bubble raw -> GraXpert: DROPPED 0.95/0.61/0.68; M45 unfixed -> GraXpert: HELD. The GRADIENT RESULT field is now `faint_signal=held|dropped`.
> Edge glow bands (2026-11-30, `agents/ops/edge-bands.mjs`): amp glow / stray light along one edge (M45 Canon 10D: right edge R +10 %) is invisible to the colour-gradient score and its column/row band fit (they read the same on the unfixed and the hand-fixed master) and GC/ABE cannot follow it. `measureEdgeBands` compares the outer 64 px (4 px strips, 25th percentile, per third of each edge) with a strip ~420 px in, per channel in % of sky; a POSITIVE excess >= 4 % is a glow band (M45 unfixed +9.9; hand-fixed +1.0, GraXpert +1.6, Bubble +1.8; a darker edge never triggers). Phase 1.5a in giga-run (before the gradient agent, when GraXpert is available): on a band, apply GraXpert BGE automatically and keep it only if the band drops below 4 % (and halves) and no channel's extended signal (`measureExtendedSignal`: 32 px block medians over the 25th-percentile block, outer 15 % ignored) falls below 0.8x; otherwise undo. The agent is told what was done; `measure_color_gradient` (linear) prints the edge reading and the prompt has a hard EDGE GLOW BAND rule. Not a blanket default: on the Bubble (no band) GraXpert thinned the faint cloud (signal ratio G/B 0.61/0.68) while GC + per-channel ABE kept it.
> GraXpert AI background extraction (2026-11-30): `run_graxpert_bge` (agents/ops/graxpert.mjs) is offered to the gradient agent only when GraXpert and a cached BGE model are installed (`/Applications/GraXpert.app` or `$GRAXPERT_PATH`; models in `~/Library/Application Support/GraXpert/bge-ai-models`). It calls the GraXpert CLI on CPU (`-gpu false`; CoreML gave identical output, slower) with the newest LOCAL model pinned (never downloads), then copies the pixels back into the original window: GraXpert's output keeps the keywords but drops the astrometric solution. Linear only; also neutralises background colour. Prompt: try it from a clone of the GC result when GC + per-channel ABE leave an uneven residual. GraXpert DENOISE is deliberately not wrapped (its CoreML path fails on macOS without an unreleased fix; NXT covers it). Per-target override `config.gradient.maxPolyDegree` (1-4) lifts the faint-field degree-2 cap and is keyed into the cache hash: the Widefield_2 17 mm frame (72x45 deg) had a smooth yellow light dome 2.5x the sky in R that degree 2 left at ~10% of sky in one corner. A least-squares grid fit predicted ~3% at degree 3, but per-channel ABE at degree 3 only reached colour 0.028 (degree 2: 0.029): ABE most likely rejects the glowing corner's samples as signal, so a higher degree alone does not remove a light dome much brighter than the sky (unconfirmed; image abandoned).
> Patchy sky around a galaxy (2026-12-22, `agents/ops/galaxy-sky.mjs`): patches a few hundred pixels wide survive GradientCorrection and no other score shows them; once the sky is darkened they are a tenth of its brightness (M33). GraXpert follows them, ABE degree 4 digs a dark moat instead. `compareGalaxySky` decides from block medians: the sky far from the galaxy must get more even AND the light in rings around everything bright must keep 75 % of what GradientCorrection leaves (M33 0.84, M31 1.01; the moat 0.64 and less). Since 2026-12-27 colour counts too: blue and green against red may move by 10 % at most in every ring that is clear of the sky, or GraXpert is refused (it took up to 27 % of the blue out of M31's Seestar disc). Without AI this happens by itself for `galaxy*` targets when GraXpert is installed, from the untouched image; if refused, GradientCorrection stays. The gradient agent gets the rule in its prompt and the verdict (`GALAXY SKY: BETTER / NOT BETTER`) from `measure_faint_signal`. The gradient cache key of galaxies has `galaxySky`, so solutions stored before are not used again. Nebulae are left alone: GraXpert can take faint nebula for sky (Bubble).

## Without AI (`giga-run --no-ai`, 2026-12-22)

```bash
node agents/llm/giga-run.mjs --config <config.json> --no-ai
```

1. **Preparation** as always. The gradient: the result an agent stored for these same masters, else the edge-band check and plain GradientCorrection, for a galaxy GraXpert when it levels the sky better (not stored, so a later paid run still uses its gradient agent).
2. **All stretches**: up to three worked out from the image (`ghs-calm`, `ghs-middle`, `ghs-bold`), `seti`, `mas`. Nobody ranks them.
3. **Fixed steps** on each (`agents/llm/fixed-finish.mjs`), the agent's own tools. Nebulae: no amounts, every step measures the picture ("Steps that set themselves" below). Galaxies: tested amounts, then sky, colours and stars by measurement. `run/without-ai.mjs` does the rest.
4. **One bolder picture**, for a galaxy always, for the rest when `ghs-bold` gave none: the steps with goals once more on A without its stars, towards the bold look. A picture within 10 % of another one in its bright parts and its middle is not offered. Only where the target has fixed steps, so not for "anything else" in the table.
5. **Choice**: A, B, C, ... on `/finalists` or with `pick.mjs`. A is the stretch that suits the target; it is exported as `<target>_giga` at once, and what was there becomes `_giga_previous`.

| Kind (from class and data) | A | Steps | Numbers come from |
|---|---|---|---|
| galaxy, colour | `ghs-bold`; `ghs-middle` when the core stands more than 3 times higher than the bright disc in the raw data (M31) | `masked_galaxy_finish`, noise, sky down to 0.058 under an unchanged disc, `settle_colour`, a far core up to 0.92, `curve_stars` (stars 1.15 smaller) | the M33 the user picked; sky, colours and stars are measured |
| reflection nebula, colour | `ghs-middle` | the measured steps with `settle_colour`, `curve_stars` | the raw data of the target (since 2026-12-27; before, stretched only) |
| emission nebula, colour | `ghs-middle` | (Ha master into the linear picture, before the stretch), then the measured steps with `settle_colour`, stars by `curve_stars` | the raw data of the target |
| emission nebula, HOO | `ghs-bold` | the measured steps with `settle_colour`, here one mix of the two gases; RGB stars at the end (`add-rgb-stars --curve measured`) | raw data; Ha in the green, 8 % where it is faint up to 30 % where it is bright (a choice, provisional) |
| supernova remnant, colour | `ghs-middle` | the measured steps with `settle_red_teal`, `curve_stars` | raw data, red and teal too |
| supernova remnant, HOO | `ghs-middle` | the same without `curve_stars`; RGB stars at the end | raw data; red and teal by number (a choice, provisional) |
| Milky Way field (wider than 10 degrees, and the Gaia catalogue explains its glow) | `ghs-middle` | skyglow off by the catalogue, then `calm_noise`, `raise_detail`, `settle_tone`, `settle_field_colour`, `sharpen_fine`, `check_finish`, `curve_stars` | raw data and Gaia (since 2026-12-28) |
| star cluster, colour | `ghs-middle` | `even_cluster_sky`, `curve_stars` with more room for stars | the star layer, colours of clipped stars from Gaia (since 2026-12-28) |
| anything else | the profile's stretch | **stretched only**: stars, no finish. The label says so | none yet: add a list after the user's first pick |

- **Fixed is the wanted result, not the amount** (user rule 2026-12-23). Rims are looked for in the pixels (`spotLevel`: in every 50 px block the level that 3 % of its pixels pass, as the burn check counts), because medians of blocks miss them: the paid Rosette of 2026-12-24 had 12.7 % full red in one block.
- **Fine sharpening** (`sharpen_fine`, 2026-12-25; `agents/ops/fine-detail.mjs`): last on the object, for every stretch; the bolder picture has it from A. Detail 2-8 px across, only where it stands out from the grain of its place; detail that is strong already is left alone (else dark globules turn into black specks). The strength is half of what brings the richest tenth of the object to a detail of 0.042 (the user's choice between none, half and all), at most 1.1. Why these numbers: processing-knowledge.md, "Fine sharpening". The agent has the same tool, with `amount` (0.3-1.5) as a share of that strength; on picture B it is refused as done.
- **Steps that set themselves** (nebulae 2026-12-26, spec `docs/superpowers/specs/2026-12-26-measured-finish-design.md`; tools in `agents/llm/tools/measured.mjs`, wishes in `agents/llm/finish-goals.mjs`). The user's rule: better pictures from each target's own data, never the numbers of an earlier edit. Order: `even_sky`, `calm_noise`, `raise_detail`, `settle_colour` (remnants: `settle_red_teal`), `settle_tone`, `sharpen_fine`, `check_finish`, `curve_stars`. All work on the starless picture. The log line of each step says what was measured, wanted and reached.
  - Levels (`finishLevels`, stretch-plan.mjs): one power curve per target from raw light to picture. Its power is the mean of the one that puts the middle of the object at 0.30 and the one that puts the bright parts at 0.70, within 0.25 to 1.1; brightest 0.86 (calm and bold look lower and higher). Red areas without a core stay where the weakest channel is at most 0.2 above the sky, else they turn pink; a single narrowband channel without a core ends at 0.70. Where only the lower limit of the power holds the bright parts down (extreme core, M42), they keep what the stretch gave them, up to 0.70.
  - Colour: every place gets the strength its raw data show above the sky, made a little more vivid (`vivid`), hydrogen at most 0.75; pale star light stays pale. HOO nebulae: green = 70 % OIII + 30 % Ha everywhere (`mixGases`), nothing else; red comes out golden, OIII blue. Remnants: red and teal apart, from the raw data too. Hue: crimson turns to 5 degrees or more, at most 12 degrees from the raw hue (M8 became brown at a full turn) and only where red is 30 % of the body (M42 keeps its pink); the nebula's own reddest quarter turns whole, paler gas as much less as it is paler (NGC 281's core).
  - Noise: sky grain to 0.002; 30 % always stays, but no more than 0.003. Regions with more grain than usual at their brightness (fewer exposures at the edges of a mosaic or of two nights; they always reach the edge of the picture) are measured by themselves and calmed more, there also mottling 6 to 12 px wide. Colour differences are smoothed like brightness, by how much they differ from their surroundings: a plain blur took half of M42's red threads, which are no brighter than the blue gas beside them. Patches of colour 10 to 30 px wide that differ no more than the calm places do go out whole first (the detail and colour steps made stains of them: Horsehead, M8). Rims too thin for the blocks end below 0.93. Detail of 10 and 50 px: 40 to 120 % more contrast, what the curve took, in every channel by itself (threads often differ in colour alone); no place loses more than 25 % of its height above the sky, else dark rims appear beside bright edges and thin gas fades.
  - Faint gas (`settleTone`): the tone step never lifts doubtful gas, but gas that stands clear in the raw data (`clear`, `clearMiddle`: of the noise, or of the unevenness of the sky) keeps the height the stretch gave it. Where bright parts come down, the gas between them and the sky stays.
  - Stars: the curve hangs on the pixels of the linear star layer, and how crowded the field is decides how many show (`STAR.rich`): 3 to 4 % of the open sky in the Milky Way, below 1 % in a sparse field, 6 % at the most. A star has to outshine the gas around it. Its colour is the measured one; at 1.5 times bright blue stars looked like lamps.
- **Galaxies** (2026-12-27, spec `docs/superpowers/specs/2026-12-27-measured-galaxies-design.md`; tried on M31 and M33, Seestar and Canon). Goals for every level, as for nebulae, were built and turned down by the user: a lifted outer disc is grey fog, not fullness. So the tested list stays, and three things are measured:
  - Sky (`groundCurve`): down to 0.058 by a curve; from 0.12 above it on the disc is as bright as before. A black point would dim the outer arms as much as the sky.
  - Core (`raise_core`, `core-rise.mjs`), only where it stands more than 3 times higher than the bright disc in the raw data (M31): the stretch presses it flat (0.70 to 0.79 over 70 px, twentyfold in the raw data), so its centre goes up to a lightness L of 0.92, and everything below 85 % of its height stays. How far a place goes up is told by the light within 8 px around it, never by its own: a curve on every pixel made bright crumbs of the grain around the core of the Canon's M31. On L the colour keeps its strength, so the centre pales; no channel passes 0.975. The core is found by its size: M32's centre is brighter than M31's.
  - Colour (`settle_colour`, `agents/ops/galaxy-colour.mjs`): a broad green or pink cast, off the line of star light ln(G/R) = 0.49 ln(B/R) by more than 0.02, goes out at unchanged brightness; one gain brings the strength (90th percentile of the body) to 0.32. May run again. The M31 of the Canon had a cast of 0.08 (olive), M33 a strength of 0.23.
  - Stars by `curve_stars`: the older star steps made them all white. `masked_galaxy_finish` runs with `satellite_saturation: 0.5`, the same as `core_saturation`: at 0.3 M32 turned grey, at 1 yellower than the core of M31, though the raw data has it a little paler.
  - Stars of galaxies are shown 1.5 times as colourful as measured (`STAR.vivid`), those of all nebulae as measured.
  - Stars keep the colours SPCC gave them (`ownStarColour`), its white point included, where the warm stars of the field have at least as much green as midway between red and blue; nearly white stars get none of their own.
    With cameras that let infrared through, and dual-band filters, warm stars have less: there the average star is made white and green stays midway.
  - Of the measured tools an agent has only `settle_colour`, `curve_stars` and, with a far core, `raise_core` for a galaxy; the others refuse.
- **Reflection nebulae** (same date and spec; M45): the steps of the nebulae, with levels half way between the usual stretch and the full ones (`finishLevels`, `levels: 'reflection'`). Before the stretch only 30 or 45 % noise reduction (`LIGHT_CLEANING`), more turns threads into patches; `calm_noise` takes the rest out, and no more than 0.003 of grain stays. With more grain than that allows (over 0.010 at the start), the faint light of a reflection nebula, up to 3 grains above the sky, is also smoothed over 5 px, fading out until 6.4 grains, with a little of the finest grain left (`calmDust`, `dust: true`): grain of 0.003 alone still left M45's sky mottled 5 to 10 px wide. Never for other nebulae: a faint thread of the Veil would lose four fifths of its height. In its brighter dust lone clusters of grain, dark specks, are cut to what is usual around them; threads fill their surroundings evenly and stay. Strength of colour as in the raw data, one blue for the whole nebula (`likeStars`); larger detail raises all channels alike; the stars go on as a plain screen, the giants larger (`STAR.grand`). `settle_tone` leads the curve to the real top of the cloud, measured on the pixels, and never flat (`open`), so its brightest streaks keep their structure.
- **Milky Way fields** (2026-12-28, spec `docs/superpowers/specs/2026-12-28-measured-milky-way-design.md`; three Canon fields). Such a field has no empty sky, so every step that looks for it took the band for a gradient. When a field is wider than 10 degrees, giga-run asks Gaia for the light of all its stars and compares (`agents/ops/starlight.mjs`, about 2 minutes, kept in `gradient-cache`): what follows the stars is Milky Way, a smooth surface beside it is skyglow and comes off, with the darkening of the lens. Only where the stars explain at least a quarter of what a surface alone leaves (ratio 0.75 or less; the three fields 0.45 to 0.50, the finished mosaic and a field in Taurus 1.0) the kind becomes `milky_way`; `"classification": "milky_way"` in the config forces it.
  - From then on: no gradient agent, no neutralisation, no SPCC (a star like the Sun is white), no trimming of weak edges (it cut 478 px of star cloud off Aquila), star removal with `overlap` 0.5.
  - `milky-way.json` in the run folder holds what was found, a map of how clear each place is (`field-clear.mjs`: light against grain) and one of the colour of the clouds (`field-colour.mjs`). Unclear places are smoothed further and get no added detail.
  - Colour comes from the linear light WITH its stars, since star removal shifts it (Sagittarius 15 % too red). The yellow all clouds share shows 1.5 times as strong as measured, what sets one apart from another 2.6 times (Gaia's stars show the same differences), never beyond a strength of 0.5; a colour greener than any star's goes back to that of stars. Glowing hydrogen, red above what starlight of the same blue / green has, is shown as vivid as in a picture of a nebula: at the strength of the clouds the North America Nebula was pale, and the user missed the red. The limit that keeps red nebulae from turning pink does not count for the yellow light of a field. Its white is worked out from the light that is shown: sharpening turns blue light into single stars, and a white fitted before it made Aquila too red (red / green 1.32 for 1.21).
  - Half of the wide haze between the clouds is taken back in `raise_detail` (`lessHaze`, `GOALS.milkyWay.haze`), so that clouds and lanes stand apart: the light of such a field lies low and wide, and a single curve either leaves it dim and brown or makes the brightest cloud flat and pale. Pressing that cloud down place by place made it worse (tried and removed). Stars: `part` 0.03, `few` 0.0003 in `GOALS.milkyWay`; with the curve of the nebulae they took 2 % of the dark sky and the field looked empty.
- **Star clusters** (same spec; tried on the Double Cluster only, globular ones untested). `even_cluster_sky` (`agents/ops/cluster-sky.mjs`) makes the starless rest one neutral level, nebulosity that stands clear stays. `curve_stars` with `part` 0.05 and `few` 0.003; faint stars are held back everywhere alike, up to 6 % of the sky, and that lets the cluster stand out. Holding back only outside the cluster left a cut-out shape.
- **Stars that filled the camera** (clusters and Milky Way fields, `agents/ops/star-colour.mjs`): where a colour of the master is full, bright blue stars turn cream (Double Cluster: red / green 1.4 to 1.8 times too high from magnitude 6 to 10). Their hue comes from the catalogue, brightness and shape stay the picture's own. Off with `prep.clippedStars: false`.
- **Ha master** (emission nebulae and remnants in colour, `agents/ops/ha-master.mjs`): goes into the red of the linear starless picture before the stretch, each place weighted by the grain the two have there; broad light comes from the colour master alone. Whether the two show the same is judged place by place (the middle place of the object decides), so one bright blue star or reflection nebula does not rule the Ha out. So Ha makes a picture clearer, not redder. A galaxy still gets its Ha laid over the finished picture.
- **Supernova remnants** (2026-12-25; tools in `agents/llm/tools/remnant.mjs`, pixel work in `agents/ops/two-colours.mjs`). Their red (Ha) and teal (OIII) are two gases, so one `colour` for both cannot fit. `even_sky` takes slope, cast and colour blotches out of the sky; `settle_red_teal` measures each colour and brings it to its own strength, at most 1.6 times for red and 2 times for teal (more would colour the noise), and crimson towards orange-red; `color_stars` gives the stretched stars the colours of `prep/stars_linear.xisf`. When `color_stars` fails, the stars go on white and the label says so. Agents have both tools for remnants in true colour and in HOO, `even_sky` for every nebula with goals, `color_stars` in true colour only. In HOO the slope of the sky comes out first, as for every narrowband target with enough open sky (`ops/sky-surface.mjs`), and the three GHS versions follow the light in proportion (`goalOf`, `proportional`), so faint veils stay; see reference/narrowband-sho.md. A separate Ha master is not used for remnants (untested). Why: processing-knowledge.md, "Supernova remnants".
- **Every picture is measured before its stars go on**, and a nebula's stretch before its finishing steps too (burnt out there: not finished, since the steps would only pull the white core below the limit) (`agents/ops/picture-levels.mjs`, strongest channel of 16 px blocks). Not offered: burnt out (nebula: brightest above 0.93 or more than 0.3 % above 0.9; galaxy 0.97 / 1.5 %), sky below 0.04 or above 0.14, dark parts cut out in black (darkest 2 % below half the sky level), object too dim (bright parts below 0.25, galaxy 0.35). The log and `notOffered` in the finalists file say which and why; that is no failure of the run. When none is good, the least bad one is shown with its fault in the label.
- L is not used by the fixed steps; the label says `L not used`. Other labels: `failed: <step>`, `no stars`.
- `PIX_NO_AI=1` in the environment is the switch, so child programs have it too. Whatever starts a model calls `refuseAi()` (`agents/llm/no-ai.mjs`) first; a forgotten path ends the run with exit code 5. A stretch that gave no picture, or missing RGB stars, is named in the closing lines (`INCOMPLETE`, exit code 3; `leftOut` in the finalists file). **New code that starts a model must call it too.**
- Not possible together with `--resume-agent`, `--base-run`, `--steer-out`, `--core-specialist`, `--post-pass-only`, or for a starless picture from colour data. `--prep-only --no-ai` works. `giga-run` stops at an option it does not know, so a mistyped `--no-ai` never starts an agent.
- Steering such a picture afterwards works as usual, but steering uses AI.

## Recipe tournament (the default; `decisionMode: "tournament"`, 2026-12-10)

`--decision-mode gates` (or `tournament`) sets the way for one run without touching the config.

**Narrowband runs (2026-12-17, agents/llm/nb-recipes.mjs):** the narrowband prep runs the same recipe round after its classic chain. Each recipe opens every linear starless channel snapshot (`FILTER_<k>_linear_starless.xisf`), stretches each channel on its own to the same sky level (seti with the prep's settings; ghs3 with one adaptive GHS instance per channel, a variant that does not fit one channel is skipped for all; mas), runs the prep's per-channel post-stretch NXT and star-residual repair, saves the channels in `prep/recipes/<recipe>/FILTER_<k>.xisf`, and builds the palette composite exactly as prep does; the only postStretch is the empty-sky neutralisation. Never a linked stretch of the composite: it buries OIII under Ha. The winner's channels replace FILTER_Ha / FILTER_O / FILTER_S for the agent. A missing linear snapshot or a failing round keeps the classic seti composite. On a starless deliverable with `files.stars.rgbConfig` every finalist gets the RGB stars before it is rendered and judged (`<base>_starless.xisf` kept; first finalist registers the star layer, the rest and the main export reuse it; finalists.json `starsReg`); a finalist whose stars step fails is marked `no stars` and never exported. Steers of such a run work on `starless` only (`steerRules({ starlessDeliverable: true })`) and get the RGB stars at export (`image_starless.xisf` + `image.xisf`), reusing `starsReg`. A pick (`pick.mjs`) or a settled steer on such a run copies the chosen starred image to both `<target>_giga.*` and `<target>_giga_RGBstars.{xisf,jpg}`; the starless versions stay as the finalists' `_starless.xisf`. First live run and numbers: reference/narrowband-sho.md.

Order of a tournament run (agents/llm: tournament.mjs, recipe-stage.mjs, tournament-agent.mjs, finalists.mjs, pick.mjs):
1. Prep as usual up to the starless linear image and the linear stars.
2. **Recipe stage**: each recipe is stretched (+ post-stretch NXT) and quick-finished (stars only); the side-by-side critic compares every pair in both orders (disagreement = tie); round robin, ties to the profile's stretch. The winner replaces the linear target in place; L gets the same recipe. Output: `<run>/prep/recipes/<recipe>/{stretched,quick}.xisf` + `tournament.json`.
   - **GHS round** (`tournament.ghsAdaptive`, default true; `stretch-plan.mjs` plans, `planned-stretch.mjs` runs it, `agents/ops/stretch-sequence.mjs` does it in PixInsight; 2026-12-23): ghs3 becomes three versions, `ghs-calm`, `ghs-middle`, `ghs-bold`, each prepared like a recipe in `prep/recipes/<version>/`.
     - **Wanted result**: levels of the strongest colour channel for sky, bright (95 % of the object) and brightest parts (99.5 %), per version, for nebulae and galaxies (`WANTED`; the range of the user's own pictures). How bright faint (25 %) and middle parts (60 %) get comes from the data (`goalOf`): the place they have between sky and bright parts, to a power of 0.65 for an object that stands 31 times the noise above the sky or more, up to 1.6 at 4 times or less. No part gets more than `perNoise` for every unit of noise it stands above the sky (calm 0.02, middle 0.035, bold 0.045; the user's pictures 0.01-0.08): without this limit the bold M8 lifted green and orange patches out of the sky. They are measured on those same parts of the object as marked in the raw data, not on what stands out in the picture (else the body of the Rosette came out thinner than reported and the bold Bubble darker than the middle one). Measure against the noise, never against the sky level: a narrowband channel can sit on any base. The brightest parts go no further above the bright ones than a curve that flattens towards the top takes them (`FLATTER`, 0.45 of the steepness below): a shell without a core (Rosette, NGC7000) otherwise needs a curve that bends upwards, and its outer parts stay 20-25 % too dim.
     - **Search**: black point and one to three GHS passes (D, b, aim, HP), each aimed at its own brightness range, on 16 px block medians of the linear starless image. A second or third pass only when it brings the result clearly nearer. Too much grain for the wanted levels: NoiseXTerminator 0.6, then 0.9, before the stretch. The darkest 2 % keep about 80 % of the sky level, so dark lanes are not cut out in black. About 3 s a target for the planning, 3-5 s a version in PixInsight.
     - **Colour**: the curve goes on the brightness; the light above the sky keeps its colour, less near the sky level and in a real core of a nebula, and no channel passes 1. Whether there is a core say the raw data (`coreShare`): the brightest parts 2.2 times as high above the sky as the bright ones or more = half the colour at the top (M8, M17, IC1805, NGC281), up to 1.4 times = none lost (Rosette, NGC7000). Never decide this by how bright the picture is: it made the Rosette's inner shell pale and pink. It gets paler from the bright parts on and reaches that only at the very brightest spot; a fixed height (twice the bright parts) made the Bubble's whole body pink.
     - **Not made**: a version that would be burnt out, cut out in black, too dim, too grainy, without the right sky, or the same as another one (the middle one stays). `subRounds.ghs3` in `tournament.json` has the plans (black point, passes, levels, grain) and the reasons.
     - The critic judges the versions round robin (ties to `ghs-middle`); the winner competes as `ghs3`. L gets the same version, planned on its own levels. Narrowband: one plan per channel; burnt out, cut out in black or too grainy in one channel, or a reason in all of them, and the version is not made.
     - Older runs have `ghs-fixed`, `ghs-faint`, `ghs-body` (fixed numbers and an earlier planner). `ghsAdaptive: false` gives the plain three passes.
3. **Agent stage**: the agent gets its own short instructions (`prompts/tournament-agent.mjs`, see "The tournament agent's instructions") and starts in generate_candidates. **Picture B is made first** (`picture-b.mjs`, about half a minute, no tokens; `<run>/prep/picture_b/`): the agent's view holds B without its stars, the untouched stretch is open as `<view>_stretch`. Only defect gates block; at finish the critic compares the image with B (subject-centred 800 px crop + 1500 px overview). B itself, a tie and a win for B are sent back, at most twice (`tournamentFinishCheck`; what counts as the baseline: `finishBar`). Where the run can make no B (no fixed steps for the kind, no star layer, the steps broke) the baseline is prep's quick finish of the winner, and only a medium/high preference for it is sent back. `vision_aesthetic_critic compare_with="baseline"|<variant_id>` gives the agent 6 own comparisons.
4. **Finalists**: A agent finish, B the file made before the agent (its name says what is missing: a failed step, stars, L or Ha not used; "the same picture as A" when the agent did not get beyond it), C halfway between A and B for nebulae (narrowband: between A and the winner's quick finish), else a bolder curve of A (gentler when that clips or burns out; none when the gentler one is burnt out too); round robin; the critic's pick is exported. B is still the runner-up's quick finish for kinds without fixed steps and when the run has no saved star layer (`brief._tournament.starsFile`); `<target>_finalists.json` + JPEGs (full/core/edge) in the output folder; the run is indexed in `preferences/runs.jsonl`.
5. **Pick** (editor page or pick.mjs). The critic's rubric reads `preferences/taste.md`, the latest picks (notes) and up to two approved-image thumbs of the same class.
Cost: each comparison is two judge calls of ~26k input tokens (Opus); a run makes 3 (recipes) + up to 3 (GHS round) + up to 2 finish checks + up to 6 agent comparisons + 3 (finalists). Identical image pairs are cached in `<run>/critiques/pair-cache/`.

### Steering a run (2026-12-11, spec docs/superpowers/specs/2026-12-11-steering-design.md)
After a tournament run, the editor's /finalists page shows the whole set: the recipe stage (`R-seti`, `R-ghs3`, `R-mas`, prep's quick finishes; with the GHS round also the losing versions, e.g. `R-ghs-calm` / `R-ghs-bold`, and `R-ghs3` says which variant it is), the finalists A/B/C and steered images D, E, …. Under any image the user types how to carry on (optionally "with" a second image) and presses Steer; steers run one at a time in the editor's queue and each adds a new image to the set. The set lives in `<run>/steering.json` (agents/llm/steering-set.mjs).
- **Reading** (steer-read.mjs): Haiku turns the words into fixed adjustments, or routes them to the agent. Fixed adjustments (steer-adjust.mjs, one PJSR pixel pass on the starless image + stars): `stretch` amount ±0.3 (midtones transfer), `hue` ±20° (+ = warmer/orange, rotates R−Y/B−Y), `saturation` ±0.5, `stars` strength 0.3–1.5 (screen recombine `1-(1-s)(1-k*t)`), `detail_colour` (structure of one image, colour **as proportions of luminance** and sky level of another; an absolute R−Y/B−Y transfer washed a dim image's colour out on a bright one), `stop`.
- **Split**: each image is split into starless + stars with StarXTerminator (non-linear) on first use, cached in `<run>/steer/split/<label>/`.
- **Agent route** (steer-agent.mjs): giga-run `--base-run <run> --base-image <xisf> --base-starless/--base-stars <layers> --intent "<the user's words>" --steer-from "A (agent finish)" --max-turns 45 --steer-out <dir> --keep-runs 1000`: a warm start whose finish goes to the steer folder (no finalists, no export, no run index, no ledger record) and whose scratch run folder is deleted. The config is the one under ~/AstroWork whose `files.outputDir` matches the run. What the agent is told: "The instructions for changing a finished picture" below.
  - Since 2026-12-15 (spec 2026-12-15-steer-edges-design) the agent fixes each problem the words point at, in the place they name. It previews that area before and after, and says in its notes what it could not fix.
  - It alone sees `crop_edges` (trim px off each side, ≤ 6 % per side since 2026-12-15: thin strips only) and `level_coverage` (the coverage-map levelling on `starless`, from the map beside the RGB master; 2026-12-16; the instructions run it after every curve, then the sky neutralisation, then the star blend: on IC1805 bb3002bf steers D/E a curve after it brought the edge tint back, 16-sub gap B-R 0.009 -> 0.020). Steers never mask a low-coverage zone for its own curves: steer D drew a blue line across IC1805's top right that way and `region_mask` (feathered corner / side / rect / one side of a line through two points, for a diagonal seam). Tool-scope rule `steer_only`, `brief.steer`.
  - Since 2026-12-15 (IC1805 steer E) the agent gets the starting image's starless and star layers, which the steer already splits for the agent route: giga-run `--base-starless` / `--base-stars` open them as the views `starless` and `stars`. Every object change goes on `starless`, then `check_star_layer_integrity` + `star_protected_blend(target_id="starless", stars_id="stars")`, with strength < 1 and reduction 1.3–2.0 for smaller stars, and 1 / 1 when the words don't mention stars. Budget 45 turns (30 ran out on E).
  - An agent steer whose image is the same size and changes no 3 × 3 cell's per-channel mean |Δ| by ≥ 0.015 (about 4/255) fails with "no visible change from <label>: <agent notes>", and no card is added. IC1805 D vs A peaked at 0.012; C vs A at 0.027. Fixed adjustments are not checked.
- **Discard** (with a reason) deletes the image's XISF (JPEGs stay) and writes a `discard` record to picks.jsonl; refused for the final, an image a queued steer starts from, or an empty reason. **Pick as final** (settle) exports it as `<target>_giga.xisf` + `<target>_giga.jpg` (a finalist goes through the normal pick, skipping discarded finalists); an earlier `<target>_giga.*` moves to `_giga_previous.*` (timestamped if that exists); then every other working XISF of the run is deleted, the variants' and the recipe stage's included. steering.json is only ever changed under `steering.json.lock` (re-read, change, write), so the editor, a running steer and the command line cannot undo each other. Steers wait while an editor pipeline run is going, and the editor refuses a pipeline run while steers are queued.
- **Space**: start-up cleanup protects a run whose set is open and has at least one steer. Command line: `node agents/llm/steer.mjs --run <id> --from A[,B] --words "..."`, `node agents/llm/pick.mjs --run <id> --discard L --reason "..."` / `--settle L`.

## Final brightness from approved images (2026-11-30, `agents/ops/brightness.mjs`)
Agentic runs drift in brightness whatever the stretch target (same config: Bubble sky 0.084 then 0.073; M45 0.071 = the user's best, then 0.088 / 0.096 with "lifted, mottled dust"). No absolute value goes in the config:
- **Reference:** the newest APPROVED image of the same target in `agents/calibration/approved-images.json` (entry `target` field, or the id prefix) -> band = its sky level (`measureBackgroundFloor().bgLevel`) +-12 %, BLOCKING. Else approved images of the same class -> [min x0.88, max x1.12], advisory. Else nothing new (the `background.min_level` floor still applies).
- **Approve a reference:** `giga-run --approve` (a run's own export) or `node scripts/approve-image.mjs --image X.xisf --target NAME --class CLASS [--notes ..] [--run ID]` for any finished image (e.g. a post-processed lift). References today: M45 = run 82040106 (sky 0.071), NGC7635 = run 3 + masked lift (0.084).
- **Optional relative nudge** in the config: `"brightness": "+10%" | "-5%" | "brighter" | "darker"` (top level or in `files`). A bare number is refused.
- **Enforcement:** finish gate `sky_level` (blocks only when > 25 % outside a TARGET band; otherwise a warning) and an export nudge: one midtones transfer on all channels moves the sky a quarter of the way into the band, at most 25 %, on the exported copy only. Logged as "Sky level nudged a -> b" and as a `sky_nudge` trace event.

## Run window cleanup (2026-11-30)
giga-run records the PixInsight windows open at start and, after the summary, closes every window the run created (`agents/ops/run-windows.mjs`, `ctx.safeClose`, masks last); the user's own windows stay. `--keep-windows` skips it (debugging). Before this, ten working windows of the M45 run 76608838 (masks, star layer, tone/prestar variants) stayed open.

## Gate Calibration Harness (WI-01)
- Gate constants live in `agents/llm/gate-contract.mjs` (BURN_CLIP, NOISE_*_HARD, CONTRAST_GATE, ...); `gateThreshold(profile, key, default)` reads optional per-class overrides from `processing-profiles.json` and ignores any override whose enclosing object lacks a `_calibration` string. `buildGateTable(brief)` lists every gate with BLOCKING/WARNING/SKIPPED.
- The finish gate battery is `evaluateFinishGates(ctx, store, brief, viewId, agentName, opts)` in `agents/llm/tools/finish-gates.mjs`; the agent can call it read-only with the `run_quality_gates` tool (public in every state; aesthetic critic off by default).
- Gate 11 (aesthetic critic, RUBRIC_VERSION 2) is ADVISORY: the rubric is built per target by `buildCritiqueRubric(context)` (starless skips the STARS axis; narrowband judges palette balance, not natural colour; galaxies favour muted saturation). It blocks only if the profile sets `aesthetic_gate:{blocking:true,min_score,_calibration}` and the deliverable is neither starless nor narrowband; set that only after >=8 user-rated pairs per class. Every verdict is logged to `<run>/critiques/calibration.jsonl`; rate with `node agents/llm/rate-critique.mjs --run <id> --label <finish_variant_xx> --rate N` and check agreement with `--report` (Spearman rho per class).
- Registry of user-approved / rejected images: `agents/calibration/approved-images.json`. Run `node scripts/backtest-gates.mjs [--id a,b] [--class X] [--critic] [--dry]` BEFORE merging any threshold change; exit 1 = an approved image hit a blocking failure (the threshold is wrong), exit 2 = a rejected image passes every blocking gate. Output: `agents/calibration/last-backtest.json`.
- `giga-run.mjs --approve` copies the exported XISF to `~/.pixinsight-mcp/approved/<class>/` and appends an 'approved' registry entry (survives run pruning; ledger champions repoint to it).
- **Per-agent model flags (WI-08)**: `giga-run.mjs --model-<agent> <alias> --effort-<agent> <low|medium|high|xhigh|max>` with `<agent>` in `giga|gradient|core|critic`. Resolution: CLI > `config.models.<agent>` ({model,effort,fallbackModel,maxTurns}) > defaults in `agents/llm/agent-models.mjs` (giga/gradient/core = `inherit` + fallback sonnet; critic = `opus`). `inherit` omits `--model` (uses ~/.claude/settings.json). engine-max also passes `--effort`, `--fallback-model` and `--max-turns ceil(1.5*maxTurns)` (outer safety net). Requested vs actual models (`modelUsage`) are recorded in `manifest.json.agents.<name>`, in the `run_meta` first line of `trace.jsonl`, and on ledger champions; a WARNING is logged when the actual model family differs from the request (fallback fired). Example: `--dry-run --model-gradient sonnet` prints the resolved table.
- **Sensor-clipped core**: prep scans the input master(s) for a saturated plateau (largest clipped blob >= 1000 px, `agents/ops/clipped-core.mjs`). When it finds one, the finish core relContrast check is advisory for that run (`core_burn.rel_contrast_blocking=false` + `rel_advisory_reason` on the brief). White and cooked core gates still block. Opt out with `config.prep.clippedCoreCheck: false`.
- `npm test` runs `test/gate-contract.test.mjs`.
- Baseline 2026-10-28 (pacman_lift5, ngc7023_iter03, ngc7023_best_of_both): no blocking failures; iter03 median FWHM is exactly 12.0 (= the non-galaxy hard limit, zero margin).

## Natural-look intent and per-class `look` block (WI-03)
- `aestheticIntent.colorSaturation` is `'muted' | 'moderate' | 'vivid'`. Default: `moderate` for galaxies except `galaxy_cluster`, `vivid` otherwise; override with `config.aesthetic.colorSaturation` or `opts.colorSaturation`.
- `agents/processing-profiles.json` has a `look` block per class (`s_curve_midpoint`, `target_p90`, `max_p90`), all marked `_calibration: 'PROVISIONAL — back-test pending'` until `scripts/backtest-gates.mjs` confirms them on the approved images.
- Under `moderate`/`muted` the giga prompt renders Branch C as "NATURAL BROADBAND" (single S-curve bracket around `look.s_curve_midpoint`, P90 judged at composition); `vivid` text is unchanged (emission/SHO/PNe render is byte-identical).
- Gate 7 / `check_saturation`: warn above `look.target_p90`, FAIL above `look.max_p90` (classes without `look`: warn above `saturation.max_p90`, fail above +0.10). Helpers: `saturationThresholds(brief)`, `evaluateSaturationGate(p90S, brief)` in `agents/llm/tools/gate-measures.mjs`.
- Ledger `color_richness` for galaxy classes = `1-|P90-target|/target` (closeness to the profile target, not "more is better").
- Target-specific legacy memory was moved out of `universal` once, by a script archived since (`docs/old-code.md`).

## Frame-filling galaxies: two-pass GHS + `masked_galaxy_finish` (2026-11-21)
For a galaxy that fills the frame (M31 on a Seestar), opt in per run in the config:
```json
"files": { "profileOverrides": { "stretch": { "method": "ghs2" }, "masked_galaxy": { "enabled": true } } }
```
- **Prep** (`stretch.method: "ghs2"`): `ghsTwoPassStretch` in `agents/ops/galaxy-finish.mjs` replaces the Seti stretch +
  core guard on RGB. Pass 1 GHS D=4 b=8 HP=0.88, SP = linear sky luminance; pass 2 D=1.5 b=4 HP=0.85, SP = sky after
  pass 1 + 0.04 (outer disc edge). Override any of these with `stretch.ghs2: { D1, b1, HP1, D2, b2, HP2, sp2_offset,
  colour }`. `colour` defaults to `"luminance"`: the curve runs on luminance and RGB is scaled by the ratio, so the SPCC
  colour survives (warm bulge, bluer outer arms). `"channels"` (the curve per channel) bleaches the core and needs SCNR.
- **Agent tool `masked_galaxy_finish`** (category detail; generate_candidates + compose): on the stretched starless RGB,
  chroma blur sigma 4 (SCNR off by default; 0.3-0.4 only with the per-channel stretch), masks MGF_gal (sky+0.03..+0.08), MGF_disc (0.30..0.40),
  MGF_core (0.62..0.85 inside 1.5 core radii of the nucleus: satellites such as M32 are left out), HDRMT 8 through the
  core mask, LHE 80/0.30/1.8 + 180/0.12/1.5 through the disc mask, K curve + S curve [[0,0],[0.5,0.68],[1,1]] through
  the galaxy mask, then a luminance-neutral colour stage on C/L ratios: local colour contrast x2 (sigma 25), global x1.6
  vs the galaxy mean, core_saturation 0.45, lane_warmth 0.5 (brown tint by lane depth), satellite_saturation 0.3
  (MGF_sat: peaks outside the nucleus circle >= 0.20 above a 160 px ring, soft disc 2.5x half-width), halo-band SCNR
  0.8 (MGF_gal - MGF_disc). Defaults can be
  set per run in `profileOverrides.masked_galaxy`. The giga prompt's Branch A starts with it when enabled
  (`maskedGalaxyEnabled` in `prompts/giga-orchestrator.mjs`).
- **Guardrails in masked mode** (`agents/ops/galaxy-finish.mjs`): the tool caps LHE amount 0.42 / slope 2.0, colour
  contrast global 1.8 / local 2.5, lane_warmth 0.7 (reported as CAPPED); the giga agent does not get
  multi_scale_enhance, shell_detail_enhance, run_hdrmt, lift_dust, lift_outer_disc, continuous_clamp, blend_regions;
  run_nxt allows one pass per view at denoise <= 0.35; run_curves on non-star views refuses raising S curves and any
  curve through an active mask; the arm/subject saturation floors are advisory; MGF_* masks do not count toward the
  12-window limit; the star guards below apply here too. Run dfeb4a46 without them: critic 5.8, crunchy lanes, mottling,
  seam round the nucleus.
- **Star guards (every broadband giga run, `agents/ops/star-guards.mjs`)**: star-layer RGB/L curves may not cap the top
  below 0.92; star_protected_blend strength is raised to >= 0.8 (>= 0.6 for `stars.prominence: "subdued"` classes such as supernova_remnant; never above the class cap); core thresholds stay the
  agent's (galaxy runs lower them to keep star light off the core). Rolloff, only when integrity max >= 0.98:
  `iif($T > 0.8, 0.8 + ($T - 0.8) * 0.7, $T)` (top 0.94). The old knee-0.65 rolloff (top 0.81) plus 0.45-0.8 blends
  gave grey, dim stars on M33 1a1e827c, M17 21dc51c2 and Veil d95e5db4. The "reduced" star candidate thins the faint
  end with a toe curve instead of capping the cores. Narrowband/starless runs are exempt.
- **Reflection hue correction (prep, linear, right after SPCC; reflection_nebula only)** (`agents/ops/reflection-blue.mjs`):
  measures the bright bluish nebula (B largest, > sky + 10 sigma) and, if its hue is < 205 deg, scales the green EXCESS
  in bluish pixels (sky-subtracted weight) so the median lands on 212 deg (k capped 0.30). M45 04b4f815: SPCC left the
  Pleiades cyan (195-199 deg), filter curves moved it <= 1 deg; correction 199 -> 212 (boxes 195 -> 207, 201 -> 210).
  Opt out with `config.prep.reflectionBlue = false`.
- **Reflection lift (prep, emission_nebula, starless linear after SXT)** (`liftReflection` in reflection-blue.mjs): bluish
  nebula light x2 (sky-subtracted weight; red emission and sky untouched). M8/M20: Trifid blue lobe x1.7, red <= +3%.
  The weight and the added light come from a 3 px Gaussian-smoothed copy (`smoothSigma`), so grain is NOT doubled
  (2026-11-23: the per-pixel version doubled stretched grain in NGC 2023 / Alnitak's glow / the Trifid lobe; user: "grainy, overstretched").
  Opt out with `config.prep.reflectionLift = false`.
- **Bright-star halos** (`agents/ops/bright-star-halo.mjs`, 2026-11-23 NGC2024 Alnitak): prep fills the SXT ring left in the
  linear starless layer around the very biggest stars (keeps fine texture; opt out `config.prep.brightStarFill = false`; a
  sensor-clipped core bbox is excluded), and `stretch_stars` gives every extended-halo star's footprint a monotone log curve
  that compresses halo levels (`halo_aware: false` to opt out).
  Before blaming the pipeline for a blown star, measure the clipped plateau on the linear master.
- **Smooth light back from the star layer** (`agents/ops/star-smooth.mjs`, 2026-12-27): SXT takes smooth light of a bulge for stars, in tiles with straight edges (all three M31: up to 12 % of the red gone, a lilac spot).
  Right after SXT, before the next point, what is wider than 8 blocks and more than 3 times what the stars explain goes back, and so does the nucleus of a galaxy. Halos stay with their stars, also of stars the camera cut flat (M45). Runs for every target;
  the log names the places (`Smooth light in the star layer`).
- **Nebulae and small galaxies back from the star layer** (`agents/ops/star-catalogue.mjs`, `star-nebula.mjs`, 2026-12-23): SXT takes
  compact nebulae (M33: NGC 604, NGC 592, IC 133), star clouds and small galaxies for stars. Right after SXT (RGB, L, linear Ha) prep moves
  them back while both layers are linear. The Gaia catalogue decides: what its stars do not explain is no star. Prep asks for the stars after
  SPCC, before the crops drop the coordinates (`catalogue-stars.json` in the run folder: x, y, G, RA, Dec on the uncropped picture, down to G 17 or
  one star per 25 px, 1-3 s). Without a plate solution or catalogue the older rule by shape is used; the log says which, and why. Where the
  stars run together nothing is moved. Star clusters, glows and spikes of bright stars stay stars (2026-12-26).
  In a galaxy a small clear spot is enough (`CLEAR_IN_GALAXIES`, 2026-12-27: 25 px, 1.5 times the light of the faintest star Gaia lists, not listed): SXT had taken the bright points out of blue star clouds of M33.
  Opt out with `config.prep.starNebulae = false`; `config.prep.starNebulaeOptions = { catalogue: {...} | false, ...limits by shape }`.
  Narrowband preparation does it too (2026-12-24), by catalogue only: what one channel finds goes back in every channel, so its colour stays
  right (reference/narrowband-sho.md, "Nebulae back from the star layers").
- **Per-target tool scoping** (`agents/llm/tool-scope.mjs`, 2026-11-23): the giga agent only gets tools that can apply to the
  brief (no L -> no lrgb/L-injection/IFN-from-L tools; no Ha -> no Ha injection; non-galaxy -> no masked_galaxy_finish;
  broadband -> no palette-finish tools; starless -> no star tools). The prompt and repair guidance read the same list
  (`withheldTools`) and never name a withheld tool; `test/tool-scope.test.mjs` checks every config. Add a rule there when a
  new tool only applies to some data; a NEW lesson should prefer a tool refusal / gate message over prompt prose.
- **Tool description budget** (2026-11-23): definitions are re-sent every turn. A description says what the tool does,
  when to use it and its limits; run history, provenance ("validated on M31", "calibrated on NGC 7023 iter03") and
  parameter lists the schema already carries go in `reference/processing-knowledge.md`. `test/tool-definition-size.test.mjs`
  caps one description at 650 chars and the full giga set at 75k chars (82.8k -> 74.4k after the trim; descriptions 35.4k -> 27.0k).
- **Denoise before the stars**: `run_nxt` refuses any view with stars blended in (NXT smears star cores; Veil 928ea181). The final
  NXT goes on the starless composition right before `star_protected_blend`; later = restore the pre-star checkpoint, NXT, re-blend.
- **Sky colour on the empty sky**: `run_background_neutralization` takes its reference from the darkest interior blocks, not the whole image. On a stretched view the offsets fade out from sky + 0.02 to sky + 0.17, so the nebula keeps its colour. Steers use it on `starless` for a cast over the whole sky; it is allowed in the compose/finalize states since 2026-12-16 (a steer starts in compose and was refused it before).
- **Stars and object are processed apart** (user rule, 2026-12-15): object stretches never run on a view with the stars in it.
  `starStretchRefusal` (tools.mjs) refuses on such a view: the stretch tools, the detail lifts (`STAR_STRETCH_TOOLS`), a brightening
  RGB/L `run_curves`, and `adjust_levels` with midtones < 0.5 or highlights < 1. S, per-channel and darkening curves and a black
  point stay allowed. A warm start's `rgb` counts as starred (unless the deliverable is starless); `run_sxt` on a view clears the
  flag. Stretch the starless image, then `star_protected_blend` (strength / reduction for star size). IC1805 steer E lifted its
  combined image and star pixels rose 2.00 % -> 2.80 %; M33 d406e720 lifted its starred final with four RGB curves.
- **stretch_stars clips each channel by its own median**: `Image.median()` on a colour image returned the lowest
  channel (~0), leaving red/green pedestals (M8 0.0036/0.0008/0) under faint stars -> orange speckle (49% of faint stars
  orange/yellow, 11% white).
- **Sky-crush advisory** (`skyCrushNote` in `agents/llm/tools/tone.mjs`): adjust_levels with a shadows clip reports when
  the sky lands within 0.012 of the class floor (emission 0.05 -> 0.062; the toe-curve recipe measures 0.066) and suggests a toe curve instead. M17 6d2594ac:
  curve + shadows 0.03 left the sky at 0.048 and every critic called the background crushed; a toe curve holding ~0.07
  passed every gate (~0.08 fails tonal_presence on that small subject). The agent memory's M17 recipe now uses it.
- **Pre-star tonal reading** (`preStarTonalNote` in `agents/llm/tools/quality.mjs`): check_tonal_presence at 2.3-3x on a view
  that has not had star_protected_blend tells the agent to blend stars first and re-check; the blend adds 0.35-0.8x
  (M17 3.15 -> 3.94, 2.57 -> 3.09, 3.19 -> 3.54). Run 7ff34369 lifted at 2.4-2.6x pre-star and blew the core (critic 5.6).
- **Column pattern removal (prep, linear, after gradient correction)** (`agents/ops/column-pattern.mjs`): per channel,
  median of each column over sky pixels, high-passed with a 51-column running median, subtracted when column std /
  pixel noise > 0.10. Undithered Canon stacks all carry it (M17/Veil/NGC281/M42/NGC2024: 0.11-0.35 vs ~0.04 for
  noise); NGC2024 drizzle 0.23 -> 0.02, ~28 s. Opt out with `config.prep.columnPattern = false`. Dithering fixes it
  at capture.
- **SCNR refused on OIII classes** (`scnrRefusal` in `agents/llm/tools/linear.mjs`): run_scnr refuses on broadband
  supernova_remnant and planetary_nebula targets; their teal is OIII signal (Veil b775abd4: SCNR 0.3 dulled it).
  Narrowband palettes keep their SCNR touch; emission/reflection/galaxy classes are unchanged.
- Expect one final NXT ~0.30: M31 sky grain 0.026 -> 0.018 (gate 0.022), lane dip 0.092 (agentic before: 0.014; user
  reference 0.140), all blocking finish gates pass. The user's own m31_final fails 2 gates (bright regions, detail):
  the galaxy_spiral gates are not calibrated for frame-filling targets.

## Seestar subs to masters (`astro-tools seestar-stack`, 2026-12-22)
```bash
node scripts/astro-tools.mjs seestar-stack --lights <folder> [--lights <folder2>] --name Rosette --out-dir ~/AstroWork/NGC2239
node scripts/astro-tools.mjs seestar-stack --master <WBPP colour master.xisf> --name Rosette --out-dir ~/AstroWork/NGC2239   # stacked in WBPP by hand
node scripts/astro-tools.mjs dual-band     --in <LP colour master.xisf> --out-dir <folder>                                   # Ha + OIII only
```
- **What it does:** groups the subs by filter, runs PixInsight's own WBPP without its window (all exposures into one master, local normalisation, drizzle 1x, autocrop, plate solution), extracts Ha and OIII from LP data, writes `giga-run` configs and a report. It starts its own PixInsight and never changes the subs.
- **Files:** `<name>_<FILTER>_RGB.xisf` (cropped), `_RGB_full.xisf`, `_Ha.xisf`, `_OIII.xisf` (LP only), `_rgb.json`, `_hoo.json` (LP only), `_report.md`, `_wbpp.log`. Read the report: it lists the subs WBPP dropped and any warning.
- **Options:** `--dry-run` (groups, disk space, WBPP command), `--no-drizzle`, `--keep-work`, `--force` (replace earlier results). Needs 200 MB free per sub + 20 GB while it runs.
- **Close PixInsight first if you can.** A second PixInsight has no star database, so WBPP cannot plate-solve while another one is open. With the watcher running the command solves the masters there; without it, exit 3 (masters written, no plate solution).
- **Exit codes:** 0 done, 1 failed (the work folder `.seestar-work/` is kept and the failed step named), 3 no plate solution.
- **Not for Seestar mosaic mode:** WBPP cannot stack it; use `astro-tools mosaic`.
- Filters: `LP` and `IRCUT` have colour-calibration curves. Another filter gets a master but no config.
- **Time:** 760 subs took 42.5 min, 20 subs under a minute (M5 Pro). Quality against the December master: processing-knowledge.md "One-command Seestar stack".
- Code: `agents/ops/seestar-stack.mjs` (steps, report), `seestar-subs.mjs`, `wbpp.mjs`, `pi-launch.mjs`, `dual-band.mjs`, `seestar-configs.mjs`. WBPP's command line: pjsr-gotchas.md "WBPP without its window".

## Same-image check (`scripts/image-check.mjs`, 2026-12-22)

Run it after any change that should NOT change images (moving, renaming, simplifying code). It replays the recorded steps of
four saved runs (Rosette colour and HOO, M33, IC1805), prepares made-up LRGB+Ha and SHO channels, and runs every other
image and measuring tool once, then compares every pixel with the references. No agent, no tokens. The **rehearsal**
(`rehearsal:m33`) runs `giga-run` itself from the master to the export: a stand-in for the `claude` program replays the tool
calls and verdicts of the recorded run, and the check also compares what the models would have been asked, the tools' answers,
the log and the list of files.

```bash
node scripts/image-check.mjs                                # all of it (about 25 min, the rehearsal 9 of them); PixInsight must be closed
node scripts/image-check.mjs --only tools:run_abe,m33       # a group or a case; --list shows the names
node scripts/image-check.mjs --accept <item> --why "..."    # one intended change becomes the reference
```

- Exit 0: everything with a reference is the same. 1: something differs. 2: nothing differs, but not everything was checked.
- For a difference it names the stage, its size, and leaves reference | today | difference pictures in
  `~/.pixinsight-mcp/image-check/results/`. The first differing stage of a replay is the one to look at; later ones follow from it.
- It starts a PixInsight of its own, uses a throwaway settings folder and touches no run, master, ledger or taste file.
- A new image tool needs a case in `scripts/image-check/cases.mjs`; `npm test` fails until it has one. Record it with
  `--record --only tools:<name>`. `--record` never replaces a reference.
  A step whose goals come from the raw data needs `scenes: SCENES` in its case, or it has nothing to do (`--record` then says "it changed no image").
- All calls into the processing code sit in `scripts/image-check/stack.mjs`: a cleanup that moves a function changes only that file.
- Reference images (6.8 GB) live in `~/.pixinsight-mcp/image-check/references/`, the inputs beside them; git holds the
  recorded steps, the fingerprints and the reasons of accepted changes (`test/image-check/`).
- Images approved since then are left out of the replayed settings.
- The rehearsal's recorded numbers suit the stretch they were made on. When it takes three times as long and ends with picture B as the
  agent's own, a gate refused the recorded picture: read `finish:` in `answers` and adapt the number in `test/image-check/rehearsal-m33.json`.
- A changed prompt or tool text shows in the rehearsal's items `asked` and `answers`: accept them with a reason. While the screen is
  locked everything takes up to 8 times longer (pjsr-gotchas.md); the time limits allow for that.
- Not covered: IC1805's three stages with stars (its star layer needs the masters on the Photos volume), and the RGB
  preparation behind the HOO run's star layer (its gradient step was an agent's); the layer that run saved is used instead.
- **In a git worktree** build or copy the measuring program first (`npm run build:native`; git does not hold it). Without it PixInsight measures
  instead, and measurements and LHE differ slightly from the references although the code is the same (2026-12-27).
- **After a PixInsight, RC-Astro or GraXpert update** the check says that versions differ. If images differ then, it may be the
  update: go back to the last commit that passed, delete `test/image-check/references.json` and `references/`, run `--record`
  there with the new version, then check the current code against that.
- It sees changed prompts but not what an agent makes of them: that still needs a real run and the user's eye. `run_lhe` refuses on
  purpose and points to `multi_scale_enhance`.

## Widefield mosaic from panel masters (`astro-tools widefield`, 2026-12-22)
```bash
node scripts/astro-tools.mjs widefield --plan milkyway.json --draft                  # one picture of the layout per projection, sky area covered
node scripts/astro-tools.mjs widefield --plan milkyway.json                          # panels -> solved mosaic + config for a run
node scripts/astro-tools.mjs widefield --plan milkyway.json --finish <final .xisf>   # finishing chain on the picture that run left
```
Plan: `{ "name", "outDir", "projection": "plate-carree", "scale": 72, "reference": "AQL", "panels": [{ "id": "SGR", "master": "sgr.xisf",
"filterSet": "Canon EOS 60D", "denoise": { "amount": 0.75, "detail": 0.15 } }, …] }`. Paths are relative to the plan file.
- **Show the user the draft pictures before choosing a projection.** Default `plate-carree` (curved frame edges, the user's choice);
  `gnomonic` keeps frame edges straight and stretches long strips. **Away from the Milky Way use `gnomonic`:** `plate-carree`
  stretches sideways by 1/cos(galactic latitude) (IC1805 0 %, M31 8 %, M33 17 %, M81 32 %); the command warns from 3 % on. `scale` default: the coarsest panel's own, at two digits.
- **Panels** are finished, plate-solved colour masters (no solution: the command prints the `crop-solve` line). Each gets
  GradientCorrection, ABE 1 per channel, optional NXT, SPCC with its own `filterSet` or `red`/`green`/`blue`. `"prepared": true` skips
  all that. A shallow panel next to a deep one needs `denoise`, or its grain shows as a seam.
- **Matching** is per channel onto `reference` (default: the panel with the most overlaps); `"match": "common"` keeps a panel's own
  colour. Panels that do not touch the reference are matched through a neighbour; one that touches none is refused.
- **Output:** `<name>_linear`, `_filled` (empty outline filled with sky and noise; the run uses this one), `_coverage`, `_preview.png`,
  `_config.json`, `_report.json`. Unchanged panels are used again; an existing mosaic is replaced only with `--force`. Exit 3: no plate
  solution, so no config. It never starts a run.
- `--finish` = sky-fit, star-colour 1.5, lift 0.387 of the starless layer, stars back, outline. `--with-stars` lifts the stars too, as in
  the pictures approved in December 2026.

## Finishing steps on any stretched picture (`astro-tools`, 2026-12-22)
Each writes `<out>.xisf` and a 16-bit `<out>.png`, never over an input; the plate solution is kept.

| Command | Use it for |
|---|---|
| `sky-fit --in --out [--coverage]` | sky with a colour cast or tilt left over: degree-2 fit per channel, sky to neutral grey |
| `star-colour --in --linear --out [--strength 1.5]` | pale or mottled stars: colour from the linear master, which may be larger (crop offset found) |
| … `--clip L` / `--reduce 1.5` / `--measured-green` | clipped stars to white / smaller stars / **Seestar and unmodified cameras** (default evens out the full-spectrum 30D's infrared) |
| `white-cores --in --linear --from --span --out` | tinted clipped star cores; without `--from` it names the master's brightest levels |
| `green-cast --in --out [--amount 0.8]` | broad olive or green glow; brightness and red nebulae unchanged |
| `lift --in --out --target 0.09` or `--midtone` | a dim result: brighter with colours kept; **stars are left alone** unless `--with-stars` |
| `outline --in --coverage --out` | black outline back on a filled mosaic |

## Names and star charts (2026-12-23, spec docs/superpowers/specs/2026-12-23-star-chart-design.md)

Every run ends with a labelled copy of each picture and two charts. The pictures themselves are never touched, and an error costs only the copy.

| File | What it is |
|---|---|
| `<picture>_names.jpg` | full-size copy with a few well-chosen names, the main object in bold, and the picture's colour profile (copies made before 2026-12-26 have none and look slightly paler) |
| `<target>_<run>_chart.pdf`, `_where.pdf` | the field as a chart; where it lies in the sky |
| `<target>_giga_names.jpg`, `_chart.pdf`, `_where.pdf` | the same for the exported picture; a pick replaces them |

- For a finished picture: `node scripts/astro-tools.mjs names --in P.xisf [--master M.xisf] [--target M33] [--max 10] [--add "IC 135"] [--skip "NGC 1975"]`.
  `--master` when the picture has no plate solution (pictures of a run have none); both must have the same size.
- `/finalists` has a "Names" switch for the full view.
- **Which names** (`agents/ops/sky-names.mjs`, no PixInsight): Messier, NGC/IC and Caldwell, joined to one object with one name. The main object
  is the run's name, else a well-known object over the middle of the picture. 10 names, 25 in fields wider than 10 degrees; Messier first, then
  nicknames, NGC, IC, by brightness and size. In those wide fields a nebula with a nickname counts as much as a Messier object, and size counts
  three times as much (2026-12-23, the user's wish: on the Milky Way mosaic M69 had a name and the North America Nebula had none).
- **Where** they come from: the preparation notes the objects (`sky-objects.json` in the run's folder) while the picture has its coordinates,
  and moves them, and the field the charts show, with its crops. Names are placed once per run (`names.json`), so all its pictures and later steers carry the same ones.
- Drawing: `agents/ops/sky-names-draw.mjs`; charts: `agents/ops/star-chart.mjs`; in a run: `agents/llm/run-names.mjs`, after the export.
- Files made here carry a mark inside. A file of the user's with the same name is never replaced (the command: `--force`).

## Finishing and prep tools (`scripts/astro-tools.mjs`, 2026-11-29)
Recipes validated in sessions, promoted from scratch scripts (code: `agents/ops/finish-tools.mjs` and `agents/ops/mosaic.mjs`, tests: `test/finish-tools.test.mjs`, `test/mosaic.test.mjs`). Session scratchpads get cleared: promote any script worth keeping. The watcher must be running (not for `seestar-stack` and `dual-band`, which start their own PixInsight).
- `crop-solve --in M.xisf --out F.xisf --left L --top T [--right R --bottom B]`: Crop drops the plate solution; this re-solves with ImageSolver, hinting the crop centre and scale from the input's solution (or `--ra --dec --scale`); with neither, the solve is blind (Gaia astrometric index, see pjsr-gotchas.md). The input's solution is cleared before Crop (a spline solution otherwise raises a blocking dialog in PI 1.9.6). Exit 3 = saved but not solved.
- `star-split --in X.xisf --out-dir D [--linear]`: SXT into `D/starless.xisf` + `D/stars.xisf` (unscreen unless `--linear`).
- `masked-lift --in final.xisf --out final_lift`: masked Hα lift on the starless layer, stars screened back; also writes `_mask.png`. Splits first (cached in `<out>_layers/`), or pass `--starless/--stars`. Defaults are the NGC 7635 values (mid 0.30, sigma 12, k0 2, fr 0.5); see processing-knowledge.md "NGC 7635 Bubble + M52" for tuning (low k0 with narrow fr gives a halo).
  - Agent tool **`masked_ha_lift(view_id, mid, sigma, k0, fr, core_lo, core_hi)`** (2026-11-30): the same lift, in place, on the agent's stretched STARLESS RGB composition (shared core `liftCoreJs` in agents/ops/finish-tools.mjs, pixel-identical to the CLI on the Bubble). Offered only for true-colour emission_nebula / supernova_remnant / planetary_nebula (tool-scope rule `no_red_emission`); in generate_candidates, compose and finalize; refuses a view with stars blended in. Keeps the mask open as `<view_id>_lift_mask`. The tool lifts LUMINANCE (mtf on Rec.709 L, each channel scaled by L'/L, colour ratios kept); the CLI keeps the validated per-channel lift unless `--mode luminance`. Both report saturation inside the mask before -> after. Placement: the LAST tonal step on the finished starless composite (composition step 4b), no curve after it. Reports mask coverage vs the default recipe's on the same image and warns at 1.75x (Bubble: defaults 2.6 %, halo setting k0 1 / fr 0.2 5.2 %). The giga prompt's Branch B suggests it for these classes.
- `mosaic --work DIR [--raw LIGHTS] [--name M]`: Seestar mosaic mode (WBPP cannot stack it). Debayer -> `DIR/debayered`, plate-solve each sub -> `DIR/grids` (scale from XPIXSZ/FOCALLEN or `--sub-scale`, Seestar S50 = 2.247; subs with no RA/DEC or scale are solved blind), Node build -> `DIR/master/M.xisf` (TAN canvas `--scale 2.5`, overlap-matched sky planes unless `--no-match`, 3-sigma clipped mean, coverage map, STF preview), then crop to the largest rectangle with >= `--min-coverage 6` frames (or `--crop x0,x1,y0,y1`) and re-solve -> `M_crop_wcs.xisf`, ready as `files.RGB`. Finished steps are skipped; `--rebuild` forces the build. Needs ~75 bytes RAM per canvas px (IC 1805: 58 MP canvas, ~4.3 GB). Background in processing-knowledge.md "Seestar mosaic-mode stack".
- `moon-stack --raw a.ORF --raw b.ORF --out-dir D [--name moon] [--cfa RGGB] [--no-finish]`: camera raws -> debayer, disc crop, affine alignment to frame 1, average, black-level subtraction, white balance, max-channel normalisation (`<name>_stack.xisf`), then NXT/BXT/tone/curve (`<name>_final.xisf/png`). Intermediates in `<name>_work/`.
- `moon-lucky (--in a.dng --in b.dng ... | --dir D [--match '\.dng$']) --out-dir O [--name moon] [--top 10] [--size 1800] [--bxt-amount 1] [--no-finish]`: lunar lucky imaging from many short RGB frames (DxO DNGs open with `no-clip-highlights`; any RGB file PixInsight opens works). PixInsight crops each frame to a `--size` square on the disc's light centroid (sky-median padding past the frame edge; a crop in `<name>_work/` is reused only when its `.json` sidecar names the same input and it is newer than that input, since crops are numbered by their place in the list). Then Node ranks the frames by lit-limb FWHM (RANSAC circle, so any phase), aligns the best `--top` to the sharpest (affine LK), measures a per-tile shift field against their mean, and warps each frame once with Lanczos-3 (affine and field composed); a mean centred on the disc gives `<name>_stack.xisf`. PixInsight then finishes: BXT `lunar_planetary` at the stack's measured limb FWHM and `--bxt-amount`, tone, curve, LHE r128 through a limb mask -> `<name>_final.{xisf,png}` (+ `_final_linear.xisf`). `<name>_report.json` holds per-frame FWHM, affine, field and selection. Code `agents/ops/moon-lucky.mjs`, tests `test/moon-lucky.test.mjs`; method and numbers in processing-knowledge.md "Lunar lucky-imaging stack". Use moon-stack for a few CFA camera raws (ORF), moon-lucky for many frames where seeing varies.
  - `--drizzle 2 [--pixfrac 0.6]` (2026-12-21): the frames are camera raws instead (default `--match` ORF/ORI/CR2/CR3/NEF/ARW/RAF/RW2/PEF; `.ORI` is linked as `.ORF` in the work folder because PixInsight does not read it). PixInsight opens each as its CFA mosaic (`raw cfa`, pattern from `PCL:CFASourcePattern`); Node crops at an even origin (the pattern is kept), subtracts each colour's own sky median, ranks and registers on bilinear-interpolated G exactly as above, aligns each frame's R and B to its G (the lens's lateral colour error, which DxO removes from DNGs and raws keep: up to 1.4 px of R on the OM-1 II; `--no-colour-align` skips it), then Bayer-drizzles: every raw pixel goes into its own colour plane at its registered position on a grid `--drizzle` times finer, as a square of side pixfrac x scale (empty output pixels filled by normalised convolution). The stack is levelled to G p99.95 = 0.6 (+0.001 pedestal); the report's `stack.colourOffset` is the R/B offset to G left in it (camera px, warning above 0.2: a limb colour fringe). Finish: BXT at the stack's limb FWHM on its own grid (capped at BXT's 8 px), NXT 0.6 right after BXT and 0.3 on the finished image (`--linear-nxt` / `--final-nxt`), LHE radius x scale. On the 2026-12-20 moon the raw drizzle showed crisper small craters than the DxO DNG stack, with more grain.
  - `--raw-scale R` (2026-12-21, with `--drizzle`): raw pixels per sensor pixel, 2 for an OM System 80 MP Tripod High Res `.ORF` (RGGB Bayer on a half-pixel grid; use `--drizzle 1 --size 3600`). The limb windows, the colour-shift limit and the LHE radius scale with it, and every FWHM is reported in sensor (camera) px; without it the limb measure finds no rays on such a raw. Tripod High Res composites of the moon are not worth stacking: they came out much softer than the first frames (processing-knowledge.md "Recovered High Res set"). A 50 MP Handheld High Res `.ORF` is `--raw-scale 1.567`; for a single shot use its DxO DNG on the RGB path (`--top 1`, LHE radius x 1.57).
  - `--luminance all|green [--lum-pixfrac P]` (2026-12-21, with `--drizzle`): a second drizzle puts every raw pixel (R and B scaled to G per frame, `colourGains`) or only the G sites into one luminance plane, which gives the stack its detail; colour comes from the Bayer drizzle as blurred ratios (`lumCombine`). On the OM-1 II with the 100-400 + 1.4x it made things worse: red is much softer than green, so the luminance came out about 9 % broader (4.18 vs 3.82 camera px), with no less grain. Keep it off on that lens.
  - The limb FWHM (`limbSharpness`, which also sets BXT's diameter) takes each ray's 50 % crossing from a copy blurred by 2 camera px since 2026-12-21, so a sparse drizzle of few frames reads as wide as a dense one. Older readings run low (0.2 camera px on single frames, up to 0.7 on dense drizzles): compare numbers only within one era. Details in processing-knowledge.md "limbSharpness read sparse planes as sharp".

## Common Issues

- **Stars have halos**: Avoid star erosion/threshold — use clean non-linear extraction instead
- **Blown nebula core (M42-like)**: the prep core guard (all broadband classes) picks an HDR stretch; check its `[core-guard]` log lines. Don't force MAS via profileOverrides, which washed out M42's core after SPCC. See processing-knowledge.md "Core guard for nebulae"
- **Over-processed look**: Reduce LHE amount, disable LHE fine and HDRMT, use gentler curves
- **Blotchy sky around a galaxy**: the patches are in the stacked master; look for `Galaxy sky` in the log. Without GraXpert only GradientCorrection runs, which leaves a third of them.
- **Magenta/purple background**: SPCC issue — check sensor QE and filter profiles
- **Everything takes 5 times longer**: is the screen locked? See pjsr-gotchas.md, "slower while the screen is locked".
- **PixInsight crash**: Check memory (warn at 8GB). Close intermediate images aggressively.
- **"the ImageSolver library is not compiled into the watcher"**: run `node scripts/setup-watcher.mjs` (writes the paths of PixInsight's ImageSolver scripts) and restart PixInsight. All plate solving goes through `agents/ops/plate-solve.mjs`. SPCC needs no solve if the image has a WCS.

## Stars

- Agentic `stretch_stars`: midtone floor 0.25 and iteration ceiling 4 for EVERY class (profile `stars.stretch_midtone/iterations` override; galaxies 0.22/5). Each pass multiplies faint light by ~(1-m)/m, so 0.20x5 (~1000x) turns a real bright-star glow into a huge halo (M42 iota Ori: 228 px vs 96 px at 0.25x4).
- Do NOT use star erosion/threshold — creates artifacts. Clean extraction is sufficient.
- How the linear star stretch works: [Scripted process](reference/scripted-pipeline.md), "Star Method".

## Credits / Inspired By

| Technique | Source |
|-----------|--------|
| Star Stretch (Seti/MTF method) | [Seti Astro](https://www.setiastro.com) — Bill Blanshan |
| Generalized Hyperbolic Stretch | [GHS Script](https://ghsastro.co.uk) — Mike Cranfield & Mark Shelley. PI script at `src/scripts/GeneralisedHyperbolicStretch/` |
| Non-linear star extraction | PixInsight community technique |
| Screen blend recombination | Standard astrophotography: `1-(1-A)*(1-B)` |
| STF Auto-stretch | PixInsight built-in STF algorithm |
| Ha 3-part injection | Combination of community techniques for narrowband |

## Reference Files

- [PJSR Process Parameters](reference/pjsr-processes.md) — LHE, HDRMT, MorphologicalTransformation, LRGBCombination, Convolution, SCNR
- [Scripted process](reference/scripted-pipeline.md) — the AI-free `run-pipeline`, abilities nothing replaced, settings from archived trials
- [PJSR Gotchas](reference/pjsr-gotchas.md) — V8 runtime (#engine v8) + breaking-changes checklist, File I/O, eval quirks, crop masks, ES5-style convention for command snippets
- [Xterminator Tools](reference/xterminator-tools.md) — SXT, NXT, BXT parameter reference
- [GHS Stretch](reference/ghs-stretch.md) — GHS formula, PixelMath implementation, multi-pass strategy
- [Narrowband SHO/HOO](reference/narrowband-sho.md) — palettes, hue shift, leftovers beside distorted stars, chroma mottle, validated PACMAN recipe
- [Processing Knowledge](reference/processing-knowledge.md) — Equipment settings, quality assessment, lessons learned

## Agent engine hygiene (WI-07a)
- Turn budget is enforced MCP-side for every agent (argv[5] = maxTurns). At 0 turns remaining only a per-agent whitelist runs (giga: finish/save_variant/...; core: restore_from_clone; gradient: measurements) and others get `BUDGET EXHAUSTED`. Blocked calls (state/repair/budget) consume a turn (`recordBlockedCall`).
- `claude -p` is spawned with stdin ignored (no 3 s stall) and the system prompt via `--append-system-prompt-file` (saved under `<run>/prompts/`).
- MaxAgent result carries `timedOut`, `maxTurnsHit`, `exitCode`, `signal`. giga-run writes `run-summary.json` status: finished | recovered | timed_out | max_turns | crashed.
- No passing finish -> `getBestVariant()` (gate-PASS > ledger dimension score > latest) writes final-selection.json with `recovered:true, gates_passed:false` so export and the core post-pass still run. Treat such output as unverified.

## Auto-checkpoint and unattended nudge (2026-12-07)
- `run_curves` / `adjust_levels` / `lift_outer_disc` on the working image save a variant automatically (`params.autoCheckpoint`, approach `<tool>:auto`) when tonal separation, net subject brightness or the bright-subject contrast (p90 - sky)/sky rises > 20 % (`TONAL_CHECKPOINT_RISE`) over the newest variant with a tonal reading. `save_variant` stores that reading in `metrics.tonal` (working image only).
- The unattended nudge (`unattendedNudgeText`, resume-agent.mjs) names the newest checkpoint and tells the agent to continue from the live view or that variant, not an older one.

## Galaxy colour repair: `trim_disc_hue` (2026-12-07)
- For LILAC DISC / OVER-SATURATED OUTER BLUE: lilac fix (B>=G, R>G: G += f*(min(R,B)-G), default f 0.5) then blue-only chroma trim about Rec.709 Y (k = 1 - 0.35*w, w = clamp((B-max(R,G))/(0.04B))). Luminance kept. Never answer these gates with a galaxy-wide S cut (M33 went grey).
- M33 a5cd2001 starless (variant_03): f 0.5 -> lilac 21 -> 14 %, blue p90 S 0.41 -> 0.28; f 0.8 passes both gates (lilac 4.3 %, blue 0.28, vivid 0.6 %).
- `lift_dust` sat_boost is capped at 0.1 on galaxies without Ha (it saturates the outer blue too). Details: reference/processing-knowledge.md "M33 a5cd2001".

## Giga state machine (WI-05)
- States: assess -> generate_candidates -> compose -> finalize (+ repair, returns to the state it was entered from).
- Pure measurement tools (measure_dust_coverage, check_noise, measure_color_gradient, get_image_dimensions, measure_uniformity, list_open_images, save_memory, recall_memory, run_quality_gates) are public in every state.
- generate_candidates -> compose: call `begin_composition` (needs >=2 saved variants; required for starless SHO runs) or lrgb_combine / star_protected_blend. Branch coverage is ADVISORY only.
- A REJECTED `finish` keeps the agent in compose (masks, detail, HDRMT, L-IFN/dust tools remain available); only a PASSED finish enters finalize (terminal; finalize is a superset of compose).
- Blocked calls consume turn budget. `--base-run` warm starts begin directly in compose.

## L incorporation (WI-13)
- `inject_luminance {view_id, l_view_id=FILTER_L, weight 0.10-0.50 (0.20), mask_view_id?}` (category lrgb): CIE-Y ratio blend; returns the L/RGB median ratio, pre/post stats and p90S. Use when the ratio is > 2x (weight 0.20-0.30 for 2-3x, 0.15-0.20 for >3x); `lrgb_combine` prints an ADVISORY line above 2.0x. Galaxy weight cap 0.25 (profile `tools.LRGB.max_inject_weight`). Available in generate_candidates, compose and finalize.
- Finish Gate 10 (l_usage) is provenance-based: `brief._lUsage` gets {tool, viewId, seq} from lrgb_combine, inject_luminance, inject_l_ifn and from run_pixelmath referencing FILTER_L or a clone of it (`brief._lRoots`, recorded on clone_image). Both survive MCP restarts via the agent-state snapshot. trace.jsonl is a fallback only when `_lUsage` is undefined. An unrelated PixelMath plus get_image_stats(FILTER_L) no longer counts as L usage.

## Repair engine (WI-06)
- `finish` REJECTED results end with `GATES_JSON: {"viewId":..,"failedGates":[{gate,tool,failedMetrics,reason,verify,repairable,...}]}`. The MCP server parses it, engages the first repairable policy (`findRepairPolicy(g.tool, ...)`) on that view in ANY state, and appends the policy guidance.
- Active policy = forbids-only enforcement (`checkRepairForbids`: forbiddenTools + forbiddenPatterns, incl. `test(args, prov, ctx)` matchers). Blocked calls are traced as `repair_violation` and consume budget. Policies end on a verify-tool PASS, an accepted finish, or `maxRepairTurns` by seq.
- Provenance is `lastModifier` for every image-modifying tool (+ `lastComposition`, history of 5). Synthetic policy keys: `finish:core_contrast|noise|dust|palette|exposure|l_missing`.
- Trace entries carry `state`, `repair_policy`, `failedGates`; separate `event` lines (`repair_engaged|repair_violation|repair_cleared`); `analyzeTrace().reject_reasons` = {gate: count}.

## Masks, 1:1 crops and post-op metrics (WI-15)
- `mask_ops {mask_id, output_id?, invert, dilate_px, erode_px, blur_sigma, clip_low, clip_high, gamma, multiply_with}` (category masks, public in every state): shape a mono mask with PI processes only. `create_luminance_mask` gained `range:[lo,hi]` and `invert`; `create_zone_masks` gained `blur_sigma` (number or {core,shell,halo}) and is PixelMath-based (60 MP safe). Both report mean/coverage with EMPTY/FULL flags.
- `save_and_show_preview` accepts `region` (full | center | subject | corner_tl/tr/bl/br | {x,y,w,h}), `crop_size` (1024), `scale` (1.0): native-resolution crop saved as `<label>__<region>_1to1.jpg`, result gives the crop rect in full-image coordinates plus median/MAD inside the crop. Judge noise, star shape and mottle only on 1:1 crops (full frame is ~0.2x on 60 MP). Shared helper: `renderCropJpeg` in agents/llm/vision.mjs (also used by the aesthetic critic).
- Post-op lines (no opt-out): `run_nxt` -> bgNoise/dustNoise vs HARD 0.022/0.040 (skipped on linear data), `run_curves` S/RGB -> subject P90 saturation vs the finish thresholds, `run_bxt` (sharpen) -> medianFWHM/starsFound, `ha_inject_luminance` -> stats + R/G/B max with burn warning. A separate check is only needed after run_pixelmath or lrgb_combine.

## The tournament agent's instructions (2026-12-22)
`agents/llm/prompts/tournament-agent.mjs`, 6-8 thousand characters: the task, the user's taste (`taste.md`, `--intent`, earlier picks), the fixed steps, the limits, how to work, this target and its data, the end. It is built, not written: steps from `FIXED_FINISHES`, limits from `buildGateTable`, tools from `buildToolSet`. To change a number, change it there.
- A new hint goes into `target()` behind `f.has('<tool>')`; a new kind of target into `KIND`. `test/tournament-prompt.test.mjs` builds the text for every class x 8 kinds of data x 5 results: at most 12,000 characters, only tools and settings the agent has, each limit once, one value for the noise reduction.
- With picture B the text says what is already done in the agent's view, what is left (the stars) and that finish refuses B itself. **Finished steps are told as a record, without numbers and without how to do them**: "Sky to 0.095: measure it ..." read like an order, and the agent of the Rosette run c6b03385 did all five steps again on top of B. The tools refuse it as well (`fixedStepRefusal`): a picture that holds B is marked (`brief._holdsPictureB`), the mark follows copies, restores, new names, saved versions and a restarted tool server; detail, noise reduction, chroma smoothing and the same curves are refused there, on a copy of `<view>_stretch` they are open. Reason: in the first paid run with these instructions (M33 46eeb5e0, 2026-12-23) the agent did the fixed steps, was compared with the quick finish, won, and handed in B pixel for pixel. With the raised bar the agent did beat B on M33 (a8a9e2a2, 2026-12-23), with low confidence: one contrast curve and stronger stars. The critic's favourite was the bolder C, and the same curve on B without tokens looks almost the same.
- The first message (`run/first-message.mjs`) states facts only. The user's taste goes before every rule except the limits.
- Where each rule of the older instructions went: `docs/superpowers/specs/2026-12-22-giga-run-design.md`, last section.

## The instructions for changing a finished picture (2026-12-24)
`agents/llm/prompts/touch-up-agent.mjs`, at most 8,000 characters (before: 35-45 thousand of the older instructions, written for building a picture from its channels): for a steer and for `--base-run` by hand. Built like the tournament agent's and from the same parts (`tournament-agent.mjs` exports them): the task with the user's own words first, the order of work, the limits, how to work, this target, the user's taste, the end. `mainAgentPrompt` takes it whenever `brief.warmStart` is set. `test/touch-up-prompt.test.mjs` builds it for every class x 5 kinds of data x 3 ways to start.
- **Limits**: those of the run the picture came from (`gatePolicy: "defects"`): real faults count, looks are advice. The critic only advises, and L is not asked for (it is in the picture already).
- **`finish` in a steer refuses nothing** (`finishVerdict` in `gate-contract.mjs`): the user is the judge, as the steering design of 2026-12-11 says. Limits the picture breaks are named in the answer, in `final-selection.json` (`gates.broken`) and in the line under the picture ("breaks limits: burn_clip"). A run by hand is still refused, because its result is exported.
- **By hand too the stars are taken out first** (`layersOf` in `warmstart.mjs`, `<run>/prep/split/`): brightening the object is refused on a picture with its stars, and `run_sxt` is not allowed in the phase such a run begins in. Not for a starless picture.
- Its first message (`run/first-message.mjs`) states facts only: what is open, what it measures, where the picture comes from.
- **Its stars come back as they were** (`star_protected_blend` on a warm start: a plain screen, no cap, no protected core; measured on the Rosette and M33: mean difference 0.000002). Before, each change took 5 % off the stars, 20 % on a supernova remnant, once more with every further steer.
- `finish` asks once when the stars are not in the picture (`starsLeftOut`); a second call is taken, for a wish without stars.
- A steer of a starless picture with separate RGB stars ends well since 2026-12-24 (`missingStars` in `run/closing.mjs`); before, its picture was made and then lost with exit code 3. When the stars cannot be added, the line under the picture says so. `crop_edges` is not offered there: the stars that come later have the size of the whole picture.
- **Rehearse without tokens**: `stack.rehearse` with a stand-in, or `agentSteer` with a throwaway HOME whose only `claude` is `scripts/image-check/stand-in.mjs`. Found the three points above in one go.

## The older instructions (WI-09; only `decisionMode: "gates"` and starless pictures from colour data)
`agents/llm/prompts/giga-orchestrator.mjs` no longer has Phase 0-9 scaffolding. Sections: RUNTIME STATES (mirrors `STATE_TOOLS`; `finish` is a probe, a REJECTED finish stays in compose), one GATE TABLE rendered from `gate-contract.buildGateTable(brief)` (every threshold in the prose refers to it; aesthetic row shows the real ADVISORY status), missions (intake, branches A-D, critic pass, composition, ranking, gradient+SCNR, validation, finalization). Rules:
- Branch B is "FAINT STRUCTURE REVEAL"; the dust contract is rendered from `profile.ifn` (Gate 3e fails only when greyed AND crushed AND warm). Order: run_scnr -> inject_l_ifn (outer-field mask via create_luminance_mask + mask_ops) -> lift_dust -> run_nxt -> measure_dust_coverage + check_noise. `hasDustField = hasIFN || !!profile.ifn`; taxonomy `hasDust` is data only (no consumer yet).
- L incorporation is a ratio-routed decision (medL/medRGB <= 2 and LRGB not avoided -> lrgb_combine; else inject_luminance weight 0.15-0.30, galaxies <= 0.25; PNe may use the additive PixelMath form or SYNTH_L). Both routes satisfy the L-usage gate.
- PNe: continuous clamp is mandatory pre-star; HDRMT is an optional TRY through a donut mask in the branch phase (M97 +173%, M27 winner used none); never global, never through small-blur zone masks.
- Ranking: run_quality_gates -> compare_to_reference (top 3, sequential, only if a reference is registered) -> vision_aesthetic_critic (top 2, flaws are fix-or-rebut, score not used for ranking) -> metrics tie-break. Previews are a named-artifact veto only.
- Finish rationale starts with `KNOWN FLAWS:`; `finish` takes optional `remaining_flaws[]` and persists gates/critic/reference/warnings into final-selection.json; giga-run prints a "Critical summary" block first and appends it to trace-summary.md.
- Tests: `test/prompt-render.test.mjs` (all `*_agentic.json` renders, size ratchet 41600 chars, golden snapshots, banned phrases) and `test/prompt-state-consistency.test.mjs` (backticked tools exist, are not internal/hidden, are allowed in the mapped state; `tool(name=value)` keys match input_schema). Lower the ratchet when the prompt shrinks.

## New advisory tools (WI-26)
`measure_color_gradient` (now with band + corner fields; use on the final image too), `measure_chroma_noise`, `measure_psf_field` (linear data), `run_per_channel_abe` accepts `mask_view_id`. Finish Gate 13 (banding) and chroma-noise warnings are advisory. Details: reference/processing-knowledge.md "WI-26 advisory metrics".
