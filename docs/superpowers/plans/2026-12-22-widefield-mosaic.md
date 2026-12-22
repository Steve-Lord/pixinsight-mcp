# Widefield Mosaic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the
> user works without subagents). Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** `astro-tools widefield` turns finished panel masters into a solved mosaic with a run config, `--finish` finishes
the run's picture, and each finishing step is a command for any picture.

**Architecture:** Two pure Node modules (joining; finishing maths) work on `{ W, H, ch: [Float32Array x3] }`. A runner module
owns the plan file, the PixInsight steps and reuse of finished parts. PixInsight supplies panel preparation, coordinates,
plate solutions, the star split and two blurs; everything else is Node.

**Tech Stack:** Node ESM, `node:test`, the file bridge, `readXisf` / `writeXisf` from `agents/ops/mosaic.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-22-widefield-mosaic-design.md`

## Global Constraints

- Same numbers as the old scripts (`~/AstroWork/widefield_mosaic_aql_cyg/scripts/mosaic-three.mjs`, `mosaic-fill-*.mjs`,
  `mosaic-reblack.mjs`, `tiles.mjs`, `sgr-tile.mjs`, and `agentic_three_pc_v2/post/*`): order of operations and
  Float32 / Float64 steps are kept, because the proof is pixel for pixel.
- Nothing in `~/AstroWork` is written, except into an `outDir` the user names in a plan.
- An existing mosaic or finished picture is replaced only with `--force`. Inputs are never written.
- No agentic run, no model call. The command prints the `giga-run` line and stops.
- Default lift: starless layer only. `--with-stars` is December's order.
- Defaults: projection `plate-carree`, match `per-channel`, star colour 1.5, lift midtone 0.387 in `--finish`, fill seed
  12345, feather 700 px at 60"/px, grid step 16 px, blocks 32 px (matching, fill) and 64 px (sky fit), darkest 30 %.
- SPCC curves go to the command's work folder, never `/tmp/spcc-curves-prep.json`.

## Review Focus

- A master that was replaced under the same name between two runs: the panel must be prepared again, not reused.
- Panels that share sky with a neighbour but not with the reference, listed in any order: matched, not refused.
- A picture whose size differs from the coverage mask or the linear master: a clear refusal, no picture.
- One-channel or two-channel input to a colour step: refused by name of the file.
- A crash or Ctrl-C while a file is being written: the next run must not take half a file for a finished one.

---

### Task 1: Joining and filling

**Files:** Create `agents/ops/widefield.mjs`, test `test/widefield.test.mjs`.

**Interfaces, produces:**
- `toGalactic(ra, dec) -> [l, b]` rad, `toEquatorial(l, b) -> [ra, dec]` deg.
- `planGalacticCanvas(edgesPerPanel: [[ra,dec]..][], { scale, projection }) -> { W, H, projection, scale, L0, B0, S, CX, CY, x1, y1 }`
- `gridPoints(canvas) -> { gw, gh, points: [[ra,dec]..] }` (16 px steps); `skyAt(canvas, x, y) -> [ra, dec]`
- `makeGrid(canvas, xy: ([x,y]|null)[], panel) -> { gw, gx, gy }` (NaN outside the panel by more than 200 px)
- `matchPanels(canvas, panels, { reference }) -> fits[]` and `joinPanels(canvas, panels, fits) -> { ch, coverage }`; a panel is
  `{ id, W, H, ch, grid, pixelScale, match }`, a fit `{ to, blocks, perChannel, common, fit: [{s,o}x3], noise, weight }`
- `coverageOf(ch) -> Float32Array`, `fillOutline({ W, H, ch }, coverage) -> { ch, level, noise }`

- [x] Tests first: there-and-back of both projections and the galactic transform (< 1e-9 deg); a made-up sky cut into four
  overlapping panels with known gains (chain, reference first in the chain, plan order shuffled) joins to the sky within
  1e-3 and returns the gains within 1 %; a panel without overlap throws `panel D shares no sky with the others`; `common` gives
  one gain for three colours; a bright blob in one panel does not change the gain (clipping); fill leaves covered pixels
  alone, is the same twice, has the sky level within 1 sigma/10.
- [x] Run, see them fail for the missing module; implement; pass; `npm test`; commit.

### Task 2: Finishing maths

**Files:** Create `agents/ops/finish-field.mjs`, test `test/finish-field.test.mjs`. Modify `agents/ops/mosaic.mjs`: `writePng16`.

**Produces (all return new planes):**
- `skyBlocks(img, { min }) `, `fitSky(blocks, W, H) -> { coef, T, blocks, cast }`, `subtractSky(img, fit)`
- `starColour(linear, stars, { strength, clip, maxLevel, measuredGreen, reduce }) -> { ch, off, wb, starPixels, bg, sd }`
- `screen(base, stars)`, `lift(img, { target, midtone, coverage }) -> { ch, midtone, before, after }`, `outline(img, coverage)`
- `writePng16(file, W, H, ch)`

- [x] Tests first: a tilted coloured sky with a bright nebula becomes flat grey; blocks below `min` are left out; crop offset
  [5, 3] is found; stars keep their luminance while red and blue ones differ; `measuredGreen` keeps a green star green;
  `clip` makes a clipped star white; `reduce` lowers luminance and keeps ratios; no usable star throws; `lift` reaches its
  target, keeps ratios, never exceeds 1; `outline` is 0 outside and 1 px soft; PNG values read back are the 16-bit rounding;
  sizes that differ throw.
- [x] Fail, implement, pass, `npm test`, commit.

### Task 3: The plan, the PixInsight steps and `--finish`

**Files:** Create `agents/ops/widefield-run.mjs`, test `test/widefield-run.test.mjs`. Modify `agents/ops/finish-field.mjs`
(`whiteCoresCode`, `greenCastCode`). Move the parts of `scripts/image-check/session.mjs` that start, find and stop
PixInsight to `agents/ops/pi-own.mjs` and re-export them there.

**Produces:**
- `readPlan(file | object, { exists, header }) -> plan` with defaults filled in, all faults listed in one error
- `withPixInsight(fn, { isOpen, start, stop, answers })`: the open one when its watcher answers, else its own, closed again
- `preparePanel(ctx, panel, dirs)`, `readEdges(ctx, file)`, `readGrid(ctx, file, points)`, `solveAndFill(ctx, ...)`
- `reuse(file, made)`: true when `<file>.json` holds the same settings and input fingerprints (size, mtime, first MB hash)
- `buildWidefield(planFile, opts) -> report`, `draftWidefield`, `finishWidefield`
- `runConfig(plan, files) -> object`

- [x] Tests first, PixInsight replaced by a stand-in `ctx`: every plan fault named in one error; defaults; reference = most
  overlaps; a changed master or setting is prepared again, an unchanged one is not; a failing panel stops with its id and no
  mosaic; an existing mosaic needs `--force`; no config when unsolved; config equals the approved one except for paths and
  names; `--finish` order with and without `--with-stars`; own PixInsight closed after an error, an open one left open.
- [x] Fail, implement, pass, `npm test`, commit.

### Task 4: Commands

**Files:** Modify `scripts/astro-tools.mjs`; test `test/widefield-cli.test.mjs`.

- [x] Option parsing first in tests: `widefield` (`--plan`, `--draft`, `--finish`, `--with-stars`, `--force`), `sky-fit`,
  `star-colour` (`--linear`, `--strength`, `--clip`, `--max-level`, `--measured-green`, `--reduce`), `white-cores` (`--linear`,
  `--from`, `--span`), `green-cast` (`--amount 0.8`, `--sigma 16`), `lift` (`--target` | `--midtone`, `--with-stars`), `outline`
  (`--coverage`). Output that exists is refused without `--force`; output equal to the input is always refused.
- [x] Fail, implement, pass, `npm test`, commit.

### Task 5: Same-image check

**Files:** Modify `scripts/image-check/{cases,run-case,stack,fixtures}.mjs`, tests in `test/image-check-*.test.mjs`, references.

- [x] Group `widefield`: `prepare`, `join` (both projections, common gain), `fill`, `sky-fit`, `star-colour` (plain; clip +
  reduce), `white-cores`, `green-cast`, `lift` (both ways), `outline`. Panels: three pieces cut from the solved Rosette master.
- [x] `--only widefield` twice: the second run identical. Full check before recording: no existing case differs. Commit.

### Task 6: Proofs (spec, "How we know"), points 1 to 6

- [x] Scratch plan files, results in the scratch folder, old scripts run on the same inputs. Any difference is a bug in the
  new code until shown otherwise. Results go into the spec.

### Task 7: Documents and review

- [x] SKILL.md, processing-knowledge.md, CLAUDE.md; self-review of the whole branch; full same-image check; `npm test`.
