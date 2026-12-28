# PixInsight MCP — Project Instructions

## What This Project Is
Automated deep sky astrophotography processing for PixInsight. Node.js drives PixInsight's PJSR scripting
engine via file-based IPC. The main process is agentic: `giga-run` prepares linear masters, then an agent
finishes the picture (or, with `--no-ai`, fixed steps do). An older scripted process without AI (`run-pipeline`) is still there.

## Environment
- Node.js 22 or later on the PATH (this Mac: `/usr/local/bin/node`, v24). Run all commands from the project root
- PixInsight: `/Applications/PixInsight/`
- Bridge: `~/.pixinsight-mcp/bridge/` (file-based IPC)
- PJSR: runs on the V8 runtime (`#engine v8` at the top of `pjsr/pixinsight-mcp-watcher.js`, PI >= 1.9.5). ES5 style (var/function, no arrows) remains the convention for command snippets sent from Node; the watcher rewrites `Process.prototype.CONST` -> `Process.CONST`

## Key Commands
```bash
# Build
npm run build

# Masters -> finished picture (costs tokens: ask the user before every run. --prep-only skips the main agent,
# but the gradient agent and the tournament's critic still run in the preparation, so it costs tokens too).
# The user picks on /finalists: B = the fixed steps alone (made first, no tokens), A = the agent's, which has to beat B, C = a bolder A, for nebulae a calmer one
node agents/llm/giga-run.mjs --config /path/to/config.json

# The same without AI and without tokens: fixed steps that measure the picture finish every stretch; the user picks on /finalists
node agents/llm/giga-run.mjs --config /path/to/config.json --no-ai

# The older scripted process, from separate R/G/B masters (reference/scripted-pipeline.md; --restart-from stretch resumes)
node scripts/run-pipeline.mjs --config /path/to/config.json

# Seestar subs -> masters + configs (runs WBPP itself; PixInsight need not be open)
node scripts/astro-tools.mjs seestar-stack --lights <folder> --name <Target> --out-dir <folder>

# Widefield mosaic from plate-solved panel masters (plan file; --draft first, --finish <run's final> after the run)
node scripts/astro-tools.mjs widefield --plan <plan.json>

# Names of the objects on a copy of a finished picture + two PDF charts (every giga-run makes them itself)
node scripts/astro-tools.mjs names --in <picture.xisf> --master <its master.xisf> --target M33

# Same-image check: do cleaned-up tools and preparation still make the same images? (close PixInsight first; no tokens)
node scripts/image-check.mjs                    # everything; --only m33,tools:run_abe for a part, --list for the cases

# Start editor
node editor/server.mjs

# Native metrics (Rust, used by every quality gate; PixInsight fallback if absent)
npm run build:native && npm run test:native
node scripts/native-parity.mjs --image <view.xisf> --inv <run>/prep-metrics.json   # PJSR vs native
```

## Project Structure
```
agents/llm/giga-run.mjs    — Main process: preparation, then the agent (its parts: agents/llm/run/)
agents/llm/fixed-finish.mjs — The finishing steps per kind of target, used by --no-ai; they measure the picture and set themselves
agents/llm/finish-goals.mjs — What is wanted of a finished nebula, galaxy, Milky Way field or star cluster: a few fixed wishes, the rest from the raw data of the target
agents/ops/starlight.mjs   — Wide Milky Way fields: tells skyglow from starlight with the Gaia catalogue (field-tone, field-colour, field-clear finish such a field)
agents/llm/tools.mjs       — The agent's tools: which exist, who gets which. Each tool is in agents/llm/tools/, one file per subject
agents/ops/                — The processing steps themselves, one file per subject
scripts/astro-tools.mjs    — Commands for single jobs (Seestar stacking, mosaics, finishing steps)
scripts/run-pipeline.mjs   — The older scripted process without AI; editor/index.html and editor/default-config.json set it up
editor/server.mjs          — Local web server: /finalists to pick a result, / for the scripted process
docs/old-code.md           — Old code that stays although nothing uses it, and what was archived
src/                       — MCP server TypeScript source
scripts/image-check/       — Same-image check (cases, comparing, own PixInsight); recorded steps + fingerprints in test/image-check/
native/pixmetrics/         — Rust: XISF reader + all gate metrics (agents/ops/native-metrics.mjs bridges it)
                             + `process` ops: exact LHE port, adaptive zone masks (agents/ops/native-process.mjs)
```

## Skills
The `.claude/skills/pixinsight-pipeline/` directory contains comprehensive processing knowledge:
- **SKILL.md** — Overview, quick start, settings of a run
- **reference/scripted-pipeline.md** — The scripted process, its tuning guide, and abilities today's tools do not have
- **reference/pjsr-processes.md** — LHE, HDRMT, MorphologicalTransformation, LRGBCombination
- **reference/pjsr-gotchas.md** — V8 runtime + breaking changes, ES5-style convention, file I/O, crop masks, memory
- **reference/xterminator-tools.md** — SXT, NXT, BXT parameters and best practices
- **reference/ghs-stretch.md** — GHS formula, native process parameters, PixelMath fallback
- **reference/processing-knowledge.md** — Equipment settings, lessons learned, quality assessment

When processing a new target, read the SKILL.md first, then reference files as needed.

## Continuous Skill Improvement
Skills and memory must be kept up to date as the project evolves. After every session:
- **New technique discovered?** Add it to the relevant reference file or SKILL.md
- **Parameter tuned or validated?** Update "Settings of a run" in SKILL.md and processing-knowledge.md
- **Bug or gotcha found?** Document it in pjsr-gotchas.md or the "Common Issues" section
- **Pipeline code changed?** Keep SKILL.md in sync (for `run-pipeline`: reference/scripted-pipeline.md)
- **New process or tool used?** Add PJSR parameter reference to pjsr-processes.md

Do this proactively — don't wait to be asked. The goal is that skills always reflect the latest validated knowledge, so any new session starts with the best available information.

## Critical Rules
- PJSR must run on the V8 runtime (`#engine v8` in the watcher): the legacy SpiderMonkey runtime's GC aborts PI 1.9.5 on arm64. `gc()` is a no-op on V8; never add `#engine sm`. Use `w.purge()` + `processEvents()` for memory
- PixelMath has NO `pow()` — use `exp(exponent*ln(base))`
- SXT on linear: `stars=true` only (NO unscreen). On non-linear: `stars=true, unscreen=true`
- XISF files open with crop_mask windows — close them immediately
- No spaces in StarAlignment output paths
- Close images aggressively to manage PixInsight memory
- Do NOT use star erosion/threshold — creates artifacts. Non-linear extraction is clean.
- GHS: the native GeneralizedHyperbolicStretch process is installed (PI 1.9.6 build 1719). Per-channel GHS goes through `ghsApplyPjsr` (agents/ops/stretch.mjs): native when present, PixelMath fallback otherwise (identical within 6e-8). The luminance-preserving GHS stays PixelMath (native Colour mode is not Rec.709)
