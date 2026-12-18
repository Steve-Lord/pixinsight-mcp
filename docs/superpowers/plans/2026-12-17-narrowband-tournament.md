# Narrowband Recipe Tournament Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `decisionMode: "tournament"` works on narrowband (HOO / SHO) configs: per-channel recipe round, three finalists with RGB stars on each, critic ranking, picker, steering.

**Architecture:** A new module `agents/llm/nb-recipes.mjs` builds narrowband stretchers that fill the recipe round's clone with a palette composite made from the linear starless channels, and runs the round from `runNarrowbandPrep`. `buildFinalists` takes an optional `addStars` step for starless deliverables. Steers on a starless deliverable work starless and get the RGB stars at export, reusing the run's star registration.

**Tech Stack:** Node 22 ESM, node:test, PixInsight PJSR over the file bridge (all PI calls behind `ops` seams in tests).

**Spec:** `docs/superpowers/specs/2026-12-17-narrowband-tournament-design.md`

## Global Constraints

- PJSR snippets ES5 style (var/function); V8 runtime.
- No spaces in star-registration output paths (StarAlignment).
- Close every view the round and the finalists open.
- Tests run without PixInsight, through `ops` seams.
- No change to the RGB / LRGB tournament path or to classic (non-tournament) narrowband runs.
- Recipes: seti, ghs3 (adaptive ghs-fixed / ghs-faint / ghs-body round), mas.
- Commit on `feat/recipe-tournament` only; never push or merge.
- Test command: `export PATH="/Users/aescaffre/.local/node-v22.13.1-darwin-arm64/bin:$PATH"; npm test`.

## Review Focus

1. NB cache hit with a channel's linear snapshot missing: the round is skipped with a log line and the classic composite stays (test in Task 2).
2. An adaptive GHS variant that throws `VariantSkipped` on one channel: the whole variant is skipped, the other variants still compete (test in Task 1).
3. SHO workflow: three channels, hue shift + SCNR applied to each recipe's composite (test in Task 1).
4. The RGB stars step failing on one finalist: that finalist is starless, marked "no stars", never the critic's pick while a starred one exists; the run carries on (test in Task 3).
5. A steer from a narrowband finalist when the run's star registration file is gone: the steer still exports, doing a full stars step instead of reuse (test in Task 4).

---

### Task 1: Narrowband stretchers

**Files:**
- Create: `agents/llm/nb-recipes.mjs`
- Test: `test/nb-recipes.test.mjs`

**Interfaces:**
- Consumes: `setiStretch(ctx, id, opts)` (agents/ops/stretch.mjs), `masStretch(ctx, id, { targetBackground })`, `ghsTwoPassStretch(ctx, id, params)` (agents/ops/galaxy-finish.mjs), `ghs3Params(profileStretch)` (recipe-stage.mjs), `createAdaptiveGhs`, `resolveAdaptiveCfg`, `VariantSkipped` (ghs-adaptive.mjs), `shoCombine(ctx, sId, hId, oId, opts)`, `shoHueShift`, `repairStarResiduals` (agents/ops/sho-palette.mjs), `runSCNR` (agents/ops/gradient.mjs), `neutralizeSky(ctx, id, { taper: 'auto' })` (agents/ops/sky-coverage.mjs).
- Produces:
  - `export const NB_CHANNEL_IDS = { H: 'FILTER_Ha', O: 'FILTER_O', S: 'FILTER_S' }`
  - `export function createNbStretchers({ ctx, channels, workflow, nb, target, headroom, profileStretch, outDir, starLayers = {}, log, ops = DEFAULT_NB_OPS })` → `{ stretchers, subRounds, prepareAdaptive(): Promise<void>, noiseRecorder: (name, value) => void, retryable: (name) => boolean, channelFiles(recipe): { [key]: string } }`
    - `channels`: `{ H: linearPath, O: linearPath, S?: linearPath }`.
    - each `stretchers[name](rId, { attempt })` opens every channel's linear snapshot as `__nb_<key>`, stretches it with the recipe, runs `nb.nxtPost[key]` NXT when set, runs star-residual repair when `nb.repairStarResiduals` and `starLayers` are set, saves each stretched channel to `<outDir>/<name>/FILTER_<key>.xisf`, builds the composite like prep (`shoCombine` with `palette: nb.palette`, `h_gain` for sho, `hoo_o_weight` for hoo, then `shoHueShift` + `runSCNR` for sho), assigns it into `rId`, closes every temporary view (also on error), returns `{ recipe: name, channels: { [key]: info } }`.
    - seti: `setiStretch` with `{ targetMedian: target, hdrAmount: 0.25, hdrKnee: 0.35, hdrHeadroom: headroom }`.
    - mas: `masStretch` with `{ targetBackground: target, ...(profileStretch.mas || {}) }`.
    - ghs variants (`ghs-fixed`, `ghs-faint`, `ghs-body`): one `createAdaptiveGhs` per channel (`fixedParams: ghs3Params(profileStretch)`), measured in `prepareAdaptive()` on that channel's linear snapshot; a channel throwing `VariantSkipped` skips the whole variant (rethrow as `VariantSkipped`).
    - `subRounds = { ghs3: { variants: ['ghs-fixed','ghs-faint','ghs-body'], defaultVariant: 'ghs-fixed' } }`, or `{}` with a plain `ghs3` stretcher (`ghsTwoPassStretch` per channel) when `prepareAdaptive` failed or `profileStretch.ghsAdaptive === false`.
    - `noiseRecorder(name, v)` forwards to every channel's adaptive instance; `retryable(name)` is true for ghs-faint / ghs-body.
  - `export const nbPostStretch = (ctx, ops) => async (id) => ops.neutralize(ctx, id)` (empty-sky neutralisation on the composite; NXT already ran per channel).

- [ ] **Step 1: Write the failing tests** (fake `ops` recording calls and open views, like `test/finalists.test.mjs`)
  - `'each recipe stretches every channel on its own and assigns the HOO composite'`: HOO, recipes seti and mas → per recipe: two `open` of the linear snapshots, two stretch calls with the recipe's function and the channel id, one combine with `palette: 'hoo'`, one `assign` into the clone id, channel files written to `<outDir>/<recipe>/FILTER_H.xisf` and `FILTER_O.xisf`; no view left open.
  - `'SHO composites get hue shift and SCNR'`: SHO with `nb.hueShift` and `nb.scnr` set → three channels opened, combine with `palette: 'sho'` and `h_gain`, then hueShift, then scnr, in that order.
  - `'per-channel NXT post and star-residual repair follow the config'`: `nb.nxtPost = { H: 0.4 }` → NXT only on H; `nb.repairStarResiduals: true` with `starLayers` → repair called once with both channel ids.
  - `'an adaptive variant skipped on one channel is skipped for the recipe'`: fake O-channel adaptive throws `VariantSkipped` for ghs-body → `stretchers['ghs-body']` rejects with `name === 'VariantSkipped'`; views closed.
  - `'without adaptive GHS the ghs3 recipe is the fixed two-pass per channel'`: `prepareAdaptive` measure throws → `subRounds` is `{}` and `stretchers.ghs3` calls the fixed stretch on each channel.
  - `'a stretch error closes every temporary view'`.

- [ ] **Step 2: Run them to see them fail**
  Run: `node --test test/nb-recipes.test.mjs`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `agents/llm/nb-recipes.mjs`** with `DEFAULT_NB_OPS` wrapping the real functions (open via `openXisfAs`, assign via PJSR `image.assign`, save via `saveAs`, close via `closeImage`, nxt via `rcExec`/`nxtSettings` as narrowband-prep does).

- [ ] **Step 4: Run them to see them pass**
  Run: `node --test test/nb-recipes.test.mjs`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add agents/llm/nb-recipes.mjs test/nb-recipes.test.mjs && git commit` ("Narrowband recipe stretchers: per-channel stretch, palette composite per recipe")

### Task 2: Run the round from the narrowband prep

**Files:**
- Modify: `agents/llm/nb-recipes.mjs` (add `runNbTournament`)
- Modify: `agents/llm/narrowband-prep.mjs` (call it after the initial composite, before the baselines)
- Modify: `docs/superpowers/specs/2026-12-17-narrowband-tournament-design.md` (the cache already keeps the linear snapshots)
- Test: `test/nb-recipes.test.mjs`

**Interfaces:**
- Consumes: Task 1's `createNbStretchers`, `nbPostStretch`; `runRecipeStage` (recipe-stage.mjs); `isTournament` (gate-contract.mjs); `defaultRecipeFor` (tournament.mjs); `createRunComparator` (pairwise-critic.mjs); `measureBackgroundNoise` (the module deterministic-prep.mjs imports it from).
- Produces: `export async function runNbTournament(ctx, { brief, result, targetName, workflow, nb, target, headroom, runDir, log, deps = {} })` → the `runRecipeStage` result, or `null` when skipped or failed. On success it reloads the winner's channel files into `FILTER_Ha` / `FILTER_O` / `FILTER_S` (assign into the open views), refreshes `result.stats.ha|o|s` and `result.stats.rgb`, sets `result.tournament`, and records `brief.processingProfile.stretch.method` as the RGB path does. `deps` overrides `runRecipeStage`, `createNbStretchers`, `compare`, `reloadChannel` and `stats` for tests.

- [ ] **Step 1: Write the failing tests**
  - `'runNbTournament runs the round and reloads the winner channels'`: fake `runRecipeStage` returns `{ winner: 'mas', ranking: ['mas','seti'], candidates: {...} }` → `reloadChannel` called for H and O with `<runDir>/prep/recipes/mas/FILTER_H.xisf` / `FILTER_O.xisf`; `result.tournament.winner === 'mas'`; `brief.processingProfile.stretch.method === 'mas'`.
  - `'a missing linear snapshot skips the round'`: `result.narrowband.linearStarless` without O → returns `null`, logs a line containing `linear snapshot`, `runRecipeStage` not called.
  - `'not a tournament: nothing runs'`.
  - `'a failing round leaves the classic composite'`: fake `runRecipeStage` throws → returns `null`, logs `Recipe tournament failed`, no reload.

- [ ] **Step 2: Run them to see them fail**
  Run: `node --test test/nb-recipes.test.mjs`
  Expected: FAIL (`runNbTournament` not exported).

- [ ] **Step 3: Implement `runNbTournament` and call it in `runNarrowbandPrep`** right after `result.stats.rgb` is set (before `base_palette.jpg`), passing `opts.runDir || outputDir`. Call `runRecipeStage` with `starsId: null`, `recipes: brief.tournament.recipes`, `outDir: <runDir>/prep/recipes`, `postStretch: nbPostStretch`, `defaultRecipe: defaultRecipeFor(profileStretch)`, `subRounds`, `noiseCheck` (bgNoise of the composite, recorded with `noiseRecorder`), `noiseGoal: resolveAdaptiveCfg(profileStretch).noiseGoal`, `retryable`. Correct the spec: the NB cache already saves and reloads the linear snapshots (`saveNbCache` / `loadNbCache`), so the only case left is a snapshot file missing on disk, handled by the skip.

- [ ] **Step 4: Run them to see them pass**
  Run: `node --test test/nb-recipes.test.mjs test/nb-prep-cache.test.mjs`
  Expected: PASS.

- [ ] **Step 5: Commit** ("Run the recipe round on narrowband prep, winner channels for the agent")

### Task 3: RGB stars on every finalist of a starless deliverable

**Files:**
- Modify: `agents/llm/finalists.mjs`
- Modify: `agents/llm/giga-run.mjs` (pass `addStars`; main export reuses the registration)
- Test: `test/finalists.test.mjs`

**Interfaces:**
- Consumes: `addRgbStars(plan, starlessXisf, outBase)` → `{ xisf, jpg }` (rgb-stars-step.mjs; first call writes `<outBase>_stars_stretched_reg.xisf`).
- Produces:
  - `buildFinalists(ctx, { ..., addStars = null })`, `addStars: async (starlessXisf, outBase) => { xisf }`. With `addStars`: quick finishes are not "no stars" defects and the between bracket is allowed; each finalist's view is saved as `<base>_starless.xisf`, defects measured on it, `addStars(<base>_starless.xisf, <base>)` called, the view replaced by the starred file, then XISF (starred result already at `<base>.xisf`), PNG, JPEGs and thumb rendered from it. A failing `addStars` keeps the starless image as `<base>.xisf`, adds defect `'no stars'`, logs, and goes on. Each finalist record gains `starlessXisf`.
  - The critic's pick skips finalists with `'no stars'` while a starred one exists (extend the existing starless rule).
  - giga-run: `export function makeFinalistStars(plan, { addRgbStars: add = addRgbStars, exists = fs.existsSync } = {})` → `async (starless, outBase) => {...}`: the first call runs without `reuseReg` (unless the config set one) and, when `<outBase>_stars_stretched_reg.xisf` exists afterwards, sets `plan.stars.reuseReg` to it for every later call and the main export. finalists.json records `starsReg` (that path) for steers.

- [ ] **Step 1: Write the failing tests** (extend `fakeOps` with nothing new: `addStars` is a test double writing `<outBase>.xisf`)
  - `'starless deliverable: every finalist gets the RGB stars, rendered from the starred file'`: setup with all quick finishes starless and `addStars` → called three times with `..._finalist_A_starless.xisf` → `..._finalist_A` etc.; each record has `starlessXisf`; no `'no stars'` defect; C is the between blend.
  - `'a failed stars step leaves that finalist starless, marked, and not the pick'`: `addStars` throws for B → B defects include `'no stars'`, B never `criticPick` even when it wins every verdict; A and C starred.
  - `'makeFinalistStars registers once and reuses after'`: fake `addRgbStars` + `exists` → first call plan without reuseReg, second and third with `reuseReg === '<outBaseA>_stars_stretched_reg.xisf'`.

- [ ] **Step 2: Run them to see them fail**
  Run: `node --test test/finalists.test.mjs`
  Expected: FAIL.

- [ ] **Step 3: Implement** in finalists.mjs and giga-run.mjs (pass `addStars: starsPlan?.stars ? makeFinalistStars(starsPlan) : null` to `buildFinalists`; the existing main-export `addRgbStars` call then reuses the registration through the same plan object; write `starsReg` into the finalists record).

- [ ] **Step 4: Run them to see them pass**
  Run: `node --test test/finalists.test.mjs`
  Expected: PASS.

- [ ] **Step 5: Commit** ("RGB stars on every finalist of a starless deliverable, one star registration")

### Task 4: Steering a narrowband finalist

**Files:**
- Modify: `agents/llm/steer-agent.mjs` (`STEER_RULES` becomes `steerRules({ starlessDeliverable })`; keep `STEER_RULES` exported as `steerRules({})`)
- Modify: `agents/llm/giga-run.mjs` (use `steerRules`; on a steer of a starless deliverable, export the agent's starless result as `image_starless.xisf` and the starred one as `image.xisf`)
- Test: `test/steer-agent.test.mjs`, `test/steer-tools.test.mjs` or a new `test/steer-starless.test.mjs`

**Interfaces:**
- Produces:
  - `export function steerRules({ starlessDeliverable = false } = {})`: with `starlessDeliverable`, the stars lines are replaced by: "Starless deliverable: work on `starless` only and never blend stars; the RGB stars are added after the finish. save_variant and finish on `starless`." and the order line ends at run_background_neutralization.
  - `export function steerStarsReuse({ outputDir, targetName, baseRunId, exists = fs.existsSync })` → the `starsReg` path from `<outputDir>/<targetName>_<shortId>_finalists.json` when that file exists and the reg file exists, else `null`.

- [ ] **Step 1: Write the failing tests**
  - `'steer rules for a starless deliverable never blend stars'`: `steerRules({ starlessDeliverable: true })` contains `never blend stars` and not `star_protected_blend(target_id`; `steerRules({})` equals `STEER_RULES` and still contains `star_protected_blend`.
  - `'steerStarsReuse finds the run registration'` and `'steerStarsReuse falls back to null when the reg file is gone'`.

- [ ] **Step 2: Run them to see them fail**
  Run: `node --test test/steer-agent.test.mjs test/steer-starless.test.mjs`
  Expected: FAIL.

- [ ] **Step 3: Implement**; in giga-run's steer export, when `starsPlan?.stars`: copy the agent's result to `image_starless.xisf`, set `starsPlan.stars.reuseReg` from `steerStarsReuse` (keep the full step when `null`), run `addRgbStars` to `<steerOut>/image`, and on failure keep the starless image as `image.xisf` with a log line.

- [ ] **Step 4: Run them to see them pass**, then the whole suite
  Run: `npm test`
  Expected: all pass (2 skipped as before).

- [ ] **Step 5: Docs and commit**: SKILL.md (tournament section: narrowband runs, RGB stars on finalists, steering) and narrowband-sho.md one paragraph; commit ("Steer narrowband finalists starless, RGB stars at export").

### After the tasks (not code)

- Write `/Users/slord/AstroWork/NGC2239/NGC2239_HOO_tournament.json` = `NGC2239_HOO_agentic.json` with `outputDir` `/Users/slord/AstroWork/NGC2239/agentic_hoo_tournament`, `aesthetic_critic` `opus`, `decisionMode` `"tournament"`.
- Run it (the user already said yes, 2026-12-17) and compare with `agentic_rgb2/Rosette_final.xisf` and run fac3fa8a.
