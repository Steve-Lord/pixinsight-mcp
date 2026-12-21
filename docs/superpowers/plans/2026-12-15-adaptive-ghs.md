# Adaptive GHS Recipe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tournament's ghs3 recipe becomes a small GHS round: the fixed recipe plus scene-aimed "faint" and "body" variants. Each variant's pass count and strengths are planned from measurements of the image, with a sky-noise brake. The critic picks the best variant, and that variant then competes as `ghs3`.

**Architecture:**
- A pure JS planner (`agents/llm/ghs-adaptive.mjs`) works on a few scene numbers measured once on the linear starless image (sky, sky noise, band levels). It uses a JS evaluator of the GHS curve, so every pass's effect on the sky, the bands and the noise is predicted before any pixel changes.
- `runRecipeStage` gains a sub-round: for `ghs3` it prepares each variant like a recipe, measures the real `bgNoise` after the NXT, retries an adaptive variant once if it is noisy, judges the variants round robin, and hands the winner on as the `ghs3` candidate.
- The noise limit calibrates itself per image. The fixed variant runs first, and its measured bgNoise against its predicted noise gives the scale for the adaptive plans.

**Tech Stack:** Node 22 ESM, `node:test`, PixInsight PJSR (V8, ES5-style snippets) over the file bridge.

**Spec:** `docs/superpowers/specs/2026-12-15-adaptive-ghs-design.md`

## Global Constraints

- PJSR snippets are ES5 style (var/function, no arrows). PixelMath has no `pow()`; use `exp(e*ln(b))`.
- Luminance-mode GHS stays PixelMath (`ghsPassExpr(c, 'luminance')`). Channels mode goes through `ghsApplyPjsr`.
- Close every variant window as soon as it is saved.
- Tests run without PixInsight, using fake `ops`, as `test/recipe-stage.test.mjs` does.
- The recipe key stays `ghs3`. The variants are labelled `ghs-fixed`, `ghs-faint` and `ghs-body`.
- Defaults (all overridable under `processingProfile.stretch.ghs_adaptive`):
  - band percentiles 25 / 60 / 99.5;
  - signal above S + 3σ;
  - pass 1 sky at 0.7 × target;
  - band goals faint 0.25, body 0.45;
  - bright band ≤ 0.90;
  - at most 4 passes;
  - D in [0.2, 5];
  - b by pass 7.5 / 4 / 2.5 / 2.5;
  - HP in [0.75, 0.95];
  - fewer than 1 % signal blocks means no bands;
  - duplicate tolerance 15 %;
  - retry lowers the last pass's D by 30 %;
  - noise goal bgNoise 0.015.
- Ties in the GHS round go to `ghs-fixed`.
- Non-tournament `stretch.method: "ghs2"` runs are unchanged.
- No full pipeline run without the user's yes.
- **Ruling (deviates from the spec's "calibrated once and offline"):** no linear starless image of any earlier run is on disk. Run folders keep only the stretched outputs, and the prep cache holds the combined RGB before gradient removal, colour calibration and star removal. So the noise limit is calibrated per image from the fixed variant, which runs first:

  `k = measured bgNoise / predicted noise`, then `limit = 0.015 / k`.

  If the fixed variant fails or its noise can't be measured, the adaptive variants are planned without the noise brake and rely on the measured check and retry. Cost if wrong: on an image where the fixed variant's NXT behaves very differently from an adaptive variant's, the brake is mis-scaled. The measured check after the NXT still catches it.

## Review Focus

1. **Frame-filling nebula (IC1805):** the darkest 20 % of blocks are nebula, so S and σ come out high. The planner must still return valid plans: every SP < HP, D within [0.2, 5], sky ≤ target + headroom. (Test in Task 2.)
2. **Faint and body bands nearly equal** (a small galaxy, flat data): the second variant is dropped as a duplicate and logged, not judged. (Tests in Tasks 2 and 3.)
3. **The noise measurement fails** (native missing and the PJSR fallback errors, or `bgNoise` is 0 with an `error`): treat it as unknown, never as zero noise. Plans are made with `noiseLimit: null`. (Test in Task 3.)
4. **Older runs:** a `tournament.json` without `subRounds` still builds the steering set exactly as before. (Test in Task 5.)
5. **Every GHS variant fails or is skipped:** `ghs3` is recorded as failed, and seti and mas still compete. (Test in Task 4.)

---

### Task 1: GHS curve evaluator in JS

**Files:**
- Modify: `agents/ops/stretch.mjs` (next to `buildGHSExpr`, about line 271)
- Test: `test/ghs-curve.test.mjs` (create)

**Interfaces:**
- Produces:
  - `ghsValue(c, x): number`. `c` is the object returned by `computeGHSCoefficients(D, b, SP, LP, HP)`. It evaluates exactly the piecewise expression `buildGHSExpr(c)` builds, for x in [0, 1].
  - `ghsSlope(c, x): number`. A central difference with h = 1e-6, clamped to [0, 1].

- [ ] **Step 1: Write the failing tests** in `test/ghs-curve.test.mjs`. Cover the three coefficient families: b = 7.5 (`pow`), b = 0 (`exp`) and b = −1 (`log`). Use SP = 0.002, LP = 0, HP = 0.85, D = 4.
  - `ghsValue fixes 0 and 1`: |ghsValue(c,0)| < 1e-9 and |ghsValue(c,1) − 1| < 1e-9.
  - `ghsValue is continuous at SP and HP`: |v(SP−1e-9) − v(SP+1e-9)| < 1e-6, and the same at HP.
  - `ghsValue increases`: strictly increasing over 200 points in [0, 1].
  - `ghsSlope is largest near SP`: slope(SP) > slope(10·SP) and slope(SP) > slope(0.5).
- [ ] **Step 2: Run** `node --test test/ghs-curve.test.mjs`. Expected: FAIL (`ghsValue` is not exported).
- [ ] **Step 3: Implement** `ghsValue` and `ghsSlope` in `agents/ops/stretch.mjs`. Mirror the branch order of `buildGHSExpr`: below LP use e1, below SP use e2, below HP use e3, else e4. Use `Math.log`/`Math.exp` for each `type`.
- [ ] **Step 4: Run** `node --test test/ghs-curve.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "GHS curve evaluator in JS (ghsValue, ghsSlope)".

### Task 2: The planner (pure)

**Files:**
- Create: `agents/llm/ghs-adaptive.mjs`
- Test: `test/ghs-adaptive.test.mjs` (create)

**Interfaces:**
- Consumes: `ghsValue` and `ghsSlope` (Task 1), and `computeGHSCoefficients` from `agents/ops/stretch.mjs`.
- Produces:
  - `GHS_ADAPTIVE_DEFAULTS` (frozen):
    ```js
    { faintPct: 25, bodyPct: 60, brightPct: 99.5, signalK: 3, skyFracPass1: 0.7,
      faintGoal: 0.25, bodyGoal: 0.45, brightMax: 0.90, maxPasses: 4, dMin: 0.2, dMax: 5,
      bSeq: [7.5, 4, 2.5, 2.5], hpMin: 0.75, hpMax: 0.95, minSignalFrac: 0.01,
      dupTol: 0.15, retryFactor: 0.7, noiseGoal: 0.015 }
    ```
  - `resolveAdaptiveCfg(profileStretch): cfg`. Merges `profileStretch.ghs_adaptive` over the defaults. Non-finite numbers fall back to the defaults.
  - A scene is `{ sky, sigma, faint, body, bright, signalFrac }`, all linear luminance. `faint` and `body` are `null` when `signalFrac < cfg.minSignalFrac`.
  - A plan is:
    ```js
    { kind: 'faint'|'body'|'fixed', passes: [{ D, b, SP, HP }],
      predicted: { sky, noise, band, bright }, stop: 'goal'|'noise'|'sky'|'bright'|'maxPasses'|'dMin' }
    ```
  - `planVariant(scene, kind, { targetSky, headroom, noiseLimit, cfg }): plan`. `noiseLimit` may be `null`, meaning no brake.
  - `predictFixed(scene, ghs3Params): plan`. Predicts today's fixed recipe:
    - SP1 = sky;
    - SP2 = level after pass 1 + `sp2_offset` (default 0.04);
    - SP3 = level after pass 2 + `sp3_offset` (default 0.015), only when D3 > 0.
  - `samePlan(p, q, tol): boolean`. True when both have the same number of passes and every pass's SP and D are within `tol`, relative.
  - `softenPlan(plan, factor): plan`. Returns a copy with the last pass's D × factor (not below `dMin`). Its predictions are recomputed.
  - `noiseLimitFrom(measured, predicted, goal): number|null`. Returns `goal / (measured / predicted)`. It returns null unless both are finite and > 0.

**The planning algorithm** (the tests don't fully determine it):

```
levels L = { sky, band: scene[kind], bright }; noise = sigma
pass 1: SP = sky, b = bSeq[0], HP = clamp(bright, hpMin, hpMax)
        D = bisection on [dMin, dMax] so T(sky) = skyFracPass1 * targetSky (clamp to the ends if out of reach)
        apply: every level -> T(level); noise *= slope(sky before the pass)
        if noiseLimit != null and noise > noiseLimit: stop = 'noise' (pass 1 is kept)
loop while passes < maxPasses and band < goal and no stop:
        SP = band, b = bSeq[i], HP = clamp(bright, hpMin, hpMax); if HP <= SP + 0.02: stop = 'bright'
        D = the largest in [dMin, dMax] (bisection) with, after the pass:
            band <= goal, sky <= targetSky + headroom, bright <= brightMax, noise <= noiseLimit (when set)
        no D >= dMin satisfies them: stop = the first constraint that fails at dMin; break
        apply the pass; if band >= 0.98 * goal: stop = 'goal'
```

- If the band is `null` (low signal), `faint` aims at `sky + signalK * sigma` and `body` throws `Error('no signal bands')`.
- The goal is `faintGoal` or `bodyGoal` by kind.

- [ ] **Step 1: Write the failing tests** in `test/ghs-adaptive.test.mjs`. Use the scenes M33-like `{ sky: 0.0021, sigma: 0.0002, faint: 0.0040, body: 0.0090, bright: 0.060, signalFrac: 0.3 }` and `cfg = resolveAdaptiveCfg({})`.
  - `pass 1 puts the sky at 0.7 x target`: `planVariant(s,'faint',{targetSky:0.10,headroom:0.12,noiseLimit:null,cfg})`. passes[0].SP === s.sky, and |ghsValue(coef(passes[0]), s.sky) − 0.07| < 0.002.
  - `faint reaches its goal without the brake`: plan.predicted.band ≥ 0.98·0.25, plan.stop === 'goal', and passes.length ≥ 2.
  - `body aims higher than faint`: body.passes[1].SP > faint.passes[1].SP.
  - `the noise brake cuts passes`: the same scene with `noiseLimit` = 1.05 × the noise predicted after pass 1 gives stop === 'noise' and fewer passes than without the brake, and predicted.noise ≤ the limit.
  - `every plan is valid on a frame-filling nebula` (Review Focus 1): the scene `{ sky: 0.03, sigma: 0.004, faint: 0.045, body: 0.06, bright: 0.2, signalFrac: 0.85 }` with targetSky 0.10 and headroom 0.12. For both kinds: each pass SP < HP and D ∈ [0.2, 5], and predicted.sky ≤ 0.22.
  - `low signal: faint aims at S + 3σ, body refuses`: with signalFrac 0.005, faint/body null, faint.passes[1].SP is close to the stretched level of 0.0021 + 3·0.0002, and body throws /no signal bands/.
  - `predictFixed matches today's SP rule`: `predictFixed(s, GHS3_RECIPE_DEFAULTS)` has 3 passes, SP1 = sky, and SP2 = T1(sky) + 0.04 within 1e-9.
  - `samePlan and softenPlan`: a plan is the same as itself, and not the same once one D moves 20 %. `softenPlan(p, 0.7)` has last D = 0.7 × the original, and predicted.noise below the original's.
  - `noiseLimitFrom`: `(0.02, 0.01, 0.015)` → 0.0075; `(0, 0.01, 0.015)` → null; `(0.02, NaN, 0.015)` → null.
- [ ] **Step 2: Run** `node --test test/ghs-adaptive.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the exports above in `agents/llm/ghs-adaptive.mjs`.
- [ ] **Step 4: Run** `node --test test/ghs-adaptive.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Adaptive GHS planner: scene-aimed passes, noise brake, fixed-recipe prediction".

### Task 3: Measuring, applying and the per-run session

**Files:**
- Modify: `agents/llm/ghs-adaptive.mjs`
- Modify: `agents/ops/galaxy-finish.mjs` (add `ghsApplyPasses` next to `ghsTwoPassStretch`)
- Test: `test/ghs-adaptive.test.mjs`

**Interfaces:**
- Consumes: Task 2's planner, and `ghsTwoPassStretch` and `ghsPassExpr` from `agents/ops/galaxy-finish.mjs`.
- Produces:
  - `measureGhsScene(ctx, viewId, cfg): Promise<scene>`. PJSR, works on mono and colour.
    - Block means of the Rec.709 luminance (mono: the single channel) over 16 px blocks, sampled every 4 px.
    - Sky blocks are the darkest 20 % of blocks. S = their median; σ = 1.4826 × MAD of their means.
    - Signal blocks are those with mean > S + signalK·σ.
    - faint / body / bright are the faintPct / bodyPct / brightPct percentiles of the signal block means. `signalFrac` = signal blocks / all blocks.
    - Everything is computed in PJSR; the result is a small JSON object.
  - `ghsApplyPasses(ctx, viewId, passes, colour): Promise<{ skies: number[] }>`. Applies the passes in order, exactly like `ghsTwoPassStretch`'s `pass()`, and measures the sky luminance after each pass.
  - `class VariantSkipped extends Error`, with `name = 'VariantSkipped'`.
  - `createAdaptiveGhs({ ctx, targetSky, headroom, cfg, fixedParams, log, ops })`. `ops` defaults to `{ measure: measureGhsScene, apply: ghsApplyPasses, applyFixed: ghsTwoPassStretch }`. Returns:
    - `measure(viewId): Promise<scene>`: run once on the linear starless target before the recipe stage. It also stores `predictFixed(scene, fixedParams)`.
    - `stretcher(variant): (viewId, { attempt }) => Promise<info>` for `'ghs-fixed' | 'ghs-faint' | 'ghs-body'`.
      - `ghs-fixed` calls `applyFixed(ctx, viewId, fixedParams)`.
      - Adaptive variants plan lazily on their first call, with `noiseLimit` from the fixed variant's recorded noise. If the plan `samePlan`s an already planned variant (fixed included), they throw `VariantSkipped('same as ghs-x')`.
      - `attempt: 1` applies `softenPlan(plan, cfg.retryFactor)`.
      - `info = { variant, plan, scene, noiseLimit, skies }`.
    - `recordNoise(variant, bgNoise)`: stores it. For `ghs-fixed` it sets `noiseLimit = noiseLimitFrom(bgNoise, fixedPrediction.predicted.noise, cfg.noiseGoal)`.
    - `retryable(variant): boolean`: true for the adaptive variants only.
    - `planFor(variant, scene): plan`: plans a variant on another scene (used for L in Task 5) with the same `noiseLimit`.

- [ ] **Step 1: Write the failing tests** using fake `ops` (`measure` returns the M33-like scene, `apply` records the passes, `applyFixed` records its call):
  - `fixed runs today's recipe untouched`: `stretcher('ghs-fixed')` calls `applyFixed` with `fixedParams` deep-equal.
  - `the fixed variant's noise sets the brake`: after `recordNoise('ghs-fixed', 0.03)`, the `ghs-faint` info.noiseLimit equals `noiseLimitFrom(0.03, predictFixed(...).predicted.noise, 0.015)`.
  - `no fixed noise: plans without the brake` (Review Focus 3): with no `recordNoise`, or `recordNoise('ghs-fixed', null)`, `ghs-faint` info.noiseLimit is null and a plan is still applied.
  - `a duplicate variant is skipped` (Review Focus 2): with a scene where faint = body (0.005), the second adaptive stretcher rejects with `VariantSkipped` and `apply` is not called for it.
  - `attempt 1 softens the last pass`: the passes applied on attempt 1 equal `softenPlan(plan, 0.7).passes`.
  - `retryable`: false for ghs-fixed, true for the other two.
- [ ] **Step 2: Run** `node --test test/ghs-adaptive.test.mjs`. Expected: FAIL (`createAdaptiveGhs` missing).
- [ ] **Step 3: Implement** `measureGhsScene`, `ghsApplyPasses`, `VariantSkipped` and `createAdaptiveGhs`.
- [ ] **Step 4: Run** `node --test test/ghs-adaptive.test.mjs`. Expected: PASS.
- [ ] **Step 5: PixInsight smoke check (no pipeline run, no tokens).**
  - Write `scripts/ghs-adaptive-smoke.mjs --image <xisf>`. It opens the image (closing any crop_mask windows), runs `measureGhsScene`, prints the scene and the three plans, applies the faint plan to a clone, prints the skies, and closes everything.
  - Run it on `~/.pixinsight-mcp/prep-cache/9db4fa2ca90b89089f30483f_p1/IC1805.xisf`. Expected:
    - 0 < sky < 0.5 and signalFrac in (0, 1];
    - each printed plan has SP < HP;
    - the applied skies[0] is within 20 % of 0.7 × 0.10.

  The cached image still has its gradient and stars, so only the plumbing is being checked here.
- [ ] **Step 6: Commit** with the message "Adaptive GHS: scene measurement, multi-pass apply, per-run session with self-calibrated noise brake".

### Task 4: GHS sub-round in the recipe stage

**Files:**
- Modify: `agents/llm/recipe-stage.mjs` (`runRecipeStage`)
- Test: `test/recipe-stage.test.mjs`

**Interfaces:**
- Consumes: `VariantSkipped` (Task 3). Stretchers are now called as `stretcher(viewId, { attempt })`; older stretchers ignore the second argument.
- Produces: `runRecipeStage` accepts three new options.
  - `subRounds = {}`, e.g. `{ ghs3: { variants: ['ghs-fixed','ghs-faint','ghs-body'], defaultVariant: 'ghs-fixed' } }`. The variants' stretchers live in `stretchers` under the variant names.
  - `noiseCheck = null`: `async (viewId, name) => number|null`, run after `postStretch`; `name` is the recipe or variant being prepared.
  - `noiseGoal = 0.015`: the retry threshold.
  - `retryable = () => false`: `(name) => boolean`.
- Changes to the output:
  - `candidates[name].applied.noise` is set when measured.
  - For a sub-round recipe, `candidates[name]` is the winning variant's candidate (its paths in `outDir/<variant>/`), plus `applied.variant`.
  - `out.subRounds[name] = { winner, ranking, wins, verdicts, failed, skipped: [{ variant, reason }], candidates }`.
  - `tournament.json` includes `subRounds`.
- How it works:
  - Factor the existing per-recipe body (clone → stretch → postStretch → save → quick finish → render) into one internal `prepareCandidate(name, stretcher)`. Use it for plain recipes and for each variant, with directory `outDir/<variant>`.
  - After `postStretch`, if `noiseCheck` is given, measure. If noise > `noiseGoal` and `retryable(name)` and this was attempt 0: close the clone, re-clone from the linear target, and run again with `{ attempt: 1 }`. Record `applied.noise`, `applied.attempt` and (on a retry) `applied.firstNoise`.
  - `VariantSkipped` goes to `skipped`, not `failed`.
  - Round robin over the surviving variants, with compare label `ghs_${a}_${b}`, using `rankRoundRobin(survivors, verdicts, defaultVariant if it survived, else survivors[0])`.
  - When no variant survives, the recipe goes to `failed` with the error `'no GHS variant survived'`.

- [ ] **Step 1: Write the failing tests** (extend `fakeOps`; the variant stretchers are fakes):
  - `the GHS round picks a variant and hands it on as ghs3`: a compare that prefers `ghs-faint` in the sub-round and `ghs3` in the main round. Expect:
    - `out.subRounds.ghs3.winner === 'ghs-faint'`;
    - `out.candidates.ghs3.quickXisf` ends with `ghs-faint/quick.xisf`;
    - `out.candidates.ghs3.applied.variant === 'ghs-faint'`;
    - the main round's verdicts include `ghs3`;
    - all clones are closed (`openIds()` is `['M33','M33_stars']`).
  - `GHS round ties go to ghs-fixed`: with `allTie`, `out.subRounds.ghs3.winner === 'ghs-fixed'`.
  - `a skipped variant is listed, not judged`: the ghs-body stretcher throws `VariantSkipped('same as ghs-faint')`. Expect `skipped` to have it, `failed` to be empty, and no verdict to mention ghs-body.
  - `a noisy adaptive variant is retried once`: `noiseCheck` returns 0.02, then 0.012, for ghs-faint; `retryable` is true for it. Expect the stretcher to be called with `{attempt:0}` then `{attempt:1}`, `applied.noise` 0.012 and `applied.firstNoise` 0.02. A noisy ghs-fixed (not retryable) is stretched once.
  - `every GHS variant failing leaves seti and mas` (Review Focus 5): all three variant stretchers throw. Expect `failed` to contain `{ recipe: 'ghs3' }`, the ranking to be seti and mas only, and `subRounds.ghs3.failed` to have 3 entries.
  - The existing tests pass unchanged (no `subRounds`, no `noiseCheck`).
- [ ] **Step 2: Run** `node --test test/recipe-stage.test.mjs`. Expected: the new tests FAIL and the old ones pass.
- [ ] **Step 3: Implement** the sub-round in `runRecipeStage`.
- [ ] **Step 4: Run** `node --test test/recipe-stage.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Recipe stage: GHS sub-round, measured noise check with one retry".

### Task 5: Wiring, steering listing, config switch, docs

**Files:**
- Modify: `agents/llm/tournament.mjs`: `TOURNAMENT_DEFAULTS.ghsAdaptive: true`, resolved as a boolean.
- Modify: `agents/llm/deterministic-prep.mjs` (tournament block about lines 1254-1275; L stretch about line 1394)
- Modify: `agents/llm/steering-set.mjs` (`buildSet`, about lines 33-41)
- Test: `test/tournament.test.mjs` and `test/steering-set.test.mjs`
- Docs: `.claude/skills/pixinsight-pipeline/SKILL.md`, `.claude/skills/pixinsight-pipeline/reference/processing-knowledge.md`, and the spec (replace its "calibrated once and offline" paragraph with the ruling from Global Constraints).

**Interfaces:**
- Consumes: `createAdaptiveGhs` (Task 3), and the `runRecipeStage` options `subRounds`, `noiseCheck`, `noiseGoal` and `retryable` (Task 4).
- Produces: `resolveDecisionMode(...).tournament.ghsAdaptive: boolean`. A non-boolean throws `tournament.ghsAdaptive must be true or false`.

The prep wiring, when `brief.tournament.ghsAdaptive`:

```
const ga = createAdaptiveGhs({ ctx, targetSky: rgbTarget, headroom, cfg: resolveAdaptiveCfg(profileStretch), fixedParams: ghs3Params(profileStretch), log });
const scene = await ga.measure(targetName); log the scene
stretchers['ghs-fixed'|'ghs-faint'|'ghs-body'] = ga.stretcher(...)
subRounds = { ghs3: { variants: ['ghs-fixed','ghs-faint','ghs-body'], defaultVariant: 'ghs-fixed' } }
noiseCheck = async (v, name) => { const r = await measureBackgroundNoise(ctx, v, { profile: brief.processingProfile });
                                  const n = r.error || !(r.bgNoise > 0) ? null : r.bgNoise; ga.recordNoise(name, n); return n }
noiseGoal = cfg.noiseGoal
retryable = (n) => ga.retryable(n)
```

- If `measure` throws, log it and run the plain `ghs3` recipe as today (no sub-round).
- Variant order matters: `ghs-fixed` is first, so its noise is recorded before the adaptive variants are planned.
- Log every plan: kind, passes (D/b/SP/HP), predicted sky/noise/band, stop reason, measured noise.
- The L channel (when `tWin === 'ghs3'`): read `result.tournament.subRounds?.ghs3?.winner`.
  - `ghs-fixed` or missing: today's code.
  - Adaptive: `const sL = await measureGhsScene(ctx, 'FILTER_L', cfg); const p = ga.planFor(winner, sL);` (not `ga.measure`, which would replace the RGB scene and the fixed prediction); await ghsApplyPasses(ctx, 'FILTER_L', p.passes, 'channels')`. Note it applied, with the plan.
- Steering set (`buildSet`):
  - For each recipe in `ranking`, take `quickXisf`, `overview` and `crop` from `tournament.json`'s `candidates[r]` when present. Otherwise use today's folder convention.
  - `how` for `R-ghs3`: `prep's quick finish (ghs3: ghs-faint)` when it has a variant.
  - Then, for each `subRounds.ghs3.ranking` entry other than the winner, add `R-<variant>` (`kind: 'recipe'`, how `prep's quick finish (<variant>, lost the GHS round to <winner>)`), skipping any whose `quickXisf` is missing.

- [ ] **Step 1: Write the failing tests:**
  - `tournament.test.mjs`, `ghsAdaptive defaults on and must be boolean`: resolving with no setting gives true; `{ghsAdaptive:false}` gives false; `{ghsAdaptive:'yes'}` throws /ghsAdaptive must be true or false/.
  - `steering-set.test.mjs`, `lists the GHS round's variants and takes recipe paths from tournament.json`: write a tournament.json whose `candidates.ghs3.quickXisf` points into `recipes/ghs-faint/`, with `subRounds.ghs3.ranking = ['ghs-faint','ghs-fixed','ghs-body']`. Expect labels R-mas, R-ghs3, R-seti, R-ghs-fixed and R-ghs-body; R-ghs3's xisf in `ghs-faint/`; and R-ghs3's how containing `ghs-faint`.
  - `steering-set.test.mjs`, `an older tournament.json without subRounds builds as before` (Review Focus 4): recipe labels and paths are identical to the existing "builds the set" test.
- [ ] **Step 2: Run** `node --test test/tournament.test.mjs test/steering-set.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the config switch, the steering listing and the prep wiring (the prep wiring is exercised by Task 3's smoke script and the later live run, not by unit tests).
- [ ] **Step 4: Run** `npm test > .superpowers/sdd/adaptive-ghs-test.log 2>&1; tail -5 .superpowers/sdd/adaptive-ghs-test.log`. Expected: `fail 0`.
- [ ] **Step 5: Update the docs:**
  - **SKILL.md, tournament section:** the GHS round, its variants and labels, `ghsAdaptive`, `stretch.ghs_adaptive` keys.
  - **processing-knowledge.md:** the planning rule and the self-calibrated brake.
  - **The spec:** the calibration ruling.
- [ ] **Step 6: Commit** with the message "Wire the adaptive GHS round into tournament prep, L stretch and the steering set; docs".

After Task 5: the whole-branch review, then ask the user for a yes before any validation pipeline run (IC1805 30D and M33 are the obvious pair).
