# Recipe tournament: design

Date: 2026-12-10. Source brief: `docs/fable-redesign-brief.md`. Status: draft, waiting for the user's approval.

## Why

The agentic pipeline gives the safest image that passes about 45 fixed checks, not the best image the data supports. The checks grew one bad image at a time (NGC4490's white core, M74's cooked bulge and brown dome) and now apply to every target of a class. The agent learns to back off until they pass, and stops as soon as nothing blocks.

The user judges by eye. They like vivid, high-contrast results, and they preferred the contrastier M33 results in `agentic_ghs3` and `agentic_ghs3d` to `agentic_ghs3b`, a soft copy of their own Siril stretch (folders under `~/AstroWork/NGC598/`). The pipeline has to work for any user using only their own images.

The evidence that shaped this design:
- **The stretch recipe decided the M33 result.** Seti with the core guard plus masked lifts topped out at about half the stretch the data supports. The user's three-pass GHS matched their hand-processed result in one go (`AstroWork/NGC598/agentic_ghs3/iteration_04.md`).
- **The critic names the right flaws, but its scores rank images wrongly.** The two under-stretched Seti runs (`agentic_defects/M33_trial1` and `M33_trial2`) scored 6.6 to 6.8. `agentic_ghs3d`, which the user accepted, scored 6.4. Every M33 score fell between 5.6 and 6.8, and the rubric itself says "most images score 5-7", so the 7.5 bar could never be met. All of these runs used Sonnet as the critic because the configs set it; the code's default is Opus.
- **The current critic rubric carries someone else's taste.** For galaxies it tells the judge "the owner prefers photographic restraint ... muted saturation is CORRECT". That was the original developer's taste, not this user's.
- **The profile values are only defaults.** In `agentic_ghs3d` the agent replaced the softer `masked_galaxy` settings with stronger ones (LHE 80 px / 0.36, HDRMT, black point 0.12).
- **Most of the shared pool of reference images is missing here.** 19 of the 33 entries in `agents/calibration/approved-images.json` exist on this machine, and all 19 are the user's own. The other 14 are the original developer's.

## What the user gets (agreed 2026-12-10)

- **A result without any input.** The run still exports one image, `<target>_giga.xisf/.png`: the critic's choice. Unattended runs keep working.
- **Three finalists that differ on purpose**, saved next to it as `<target>_finalist_A/B/C.png` (plus `.xisf`), each with a full frame and 1:1 crops.
- **A picker page** in the existing editor (`node editor/server.mjs`):
  ```
  M33 · run e0e7d0d0 · 3 finalists                    critic's pick: B
  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
  │      A       │ │     B ★      │ │      C       │
  │ gentler GHS  │ │ 3-pass GHS + │ │ bolder,      │
  │ plain finish │ │ masked finish│ │ more contrast│
  └──────────────┘ └──────────────┘ └──────────────┘
   [full] [1:1 core] [1:1 edge]   [flick between two]
   critic: B over A, "A's sky crushed"; B over C, "C's disc crunchy"
   Your pick: (A) (B) (C)   note: [______________]   [ ] also approve
  ```
- **What a pick does.**
  - It replaces the export if it differs from the critic's choice.
  - It is saved as preferences: one record for each finalist it was chosen over, with the user's note.
  - "Also approve" adds it to the user's approved images, the same way `--approve` does today.
- **How picks are used.** The critic sees past picks and approved images as examples in later runs, same class first. They are never turned into thresholds.

## Goals

1. Decide every fork by comparing images side by side: the stretch recipe, whether the agent's finish is better than doing nothing, and the ranking of the finalists.
2. Choose the stretch recipe for each image, not for each class.
3. Let only real defects block a finish.
4. Turn profile values into limits the agent cannot go past in this mode.
5. Build up the user's taste from their own picks and approvals. With no examples at all, the pipeline must still work.

## Non-goals (this version)

- **Narrowband workflows (SHO/HOO).** `narrowband-prep.mjs` has its own stretch. In this mode, narrowband configs log a warning and run the current way.
- **Changing the default mode.** It keeps the strict gates and its prompt.
- **Other parts of the pipeline:** the gradient agent, the core-specialist post-pass, warm-start touch-ups (`--base-run`) and mosaics.
- **Deleting gates.** In this mode the look gates are advice only. They stay in the code for the default mode.

## Anti-goals (failure even if it technically works)

- Finalists that look alike, which would make the user's pick meaningless.
- New thresholds learned from the user's picks.
- The critic's choice overriding the user's pick.
- A run that costs much more than today's. A current M33 run is the yardstick: about 100 Sonnet turns plus a handful of critic calls.
- Any change to what existing configs do.

## Constraints

- **Runtime.** PixInsight PJSR over the file bridge, on V8. The RC-Astro tools need PixInsight started with its module (`scripts/pi-relaunch.sh --kill`). Close images aggressively. The rules in `CLAUDE.md` apply.
- **Default unchanged.** Everything new sits behind `decisionMode: "tournament"`. `npm test` must pass.
- **The critic** runs as `claude -p` on the Max subscription, the same way `runJudge` in `agents/llm/aesthetic-critic.mjs` does today.
- **Cost.** Back-test against saved images before any run. Agree each full run with the user before launching it.

## Approaches considered

- **A. Same agent loop, new judge.** Prep runs one stretch recipe. The agent works as now, but its finish has to beat its best saved version side by side.
  - Smallest change.
  - Rejected: one recipe per class is still chosen at the start, so the main M33 finding goes unaddressed, and the finalists would be variations on one path.
- **B. Recipe tournament, then the agent finishes the winner.** The user chose this. Prep stretches the image several ways, the critic picks one by comparing them side by side, the agent finishes it, and the finalists span recipes and strengths.
  - Fixes the recipe problem.
  - Gives finalists that genuinely differ.
  - Still one agent session per run.
- **C. Recipe grid, no creative agent.** Code runs a few recipes at a few finish strengths, and the critic ranks the results.
  - Cheapest, and gives the same result every time.
  - Rejected: it loses the agent's target-specific fixes (lilac discs, HII knots, star halos in nebulae), so unusual targets would get stuck.
- **Dropped early:** tuning parameters against the critic's score (too many calls, and the score is the unreliable part), and learning thresholds from picks (the brief asks for examples).

## Design

### 0. The switch

A new top-level config key, `decisionMode`:
- `"gates"` (the default) keeps today's behaviour.
- `"tournament"` turns this design on.

```json
"decisionMode": "tournament",
"tournament": {
  "recipes": ["seti", "ghs3", "mas"],
  "finalists": 3,
  "bracket": "bolder",
  "maxFinishRejections": 2,
  "maxAgentComparisons": 6
}
```

The `tournament` block is optional, and every key has the default shown. `giga-run.mjs` validates `decisionMode` the same way it validates `gatePolicy` today. Tournament mode implies `gatePolicy: "defects"` (section 3). The critic model comes from `models.aesthetic_critic`. Opus stays the default, and the back-test decides whether Sonnet is good enough.

### 1. The side-by-side critic (build and back-test first)

**What it does.** A new `compareAesthetic(A, B, opts)` in `agents/llm/aesthetic-critic.mjs`, next to `critiqueAesthetic`, which stays for the default mode.
- **Input:** two candidates, each given as an overview (about 1500 px on the long side) and a 1:1 crop of the same region. The region is the subject centre from the prep signal inventory when there is one, otherwise the image centre.
- **Accepted forms:** a PixInsight view or a file on disk, so the back-test needs no PixInsight.
- **Output:** `{ winner: "A"|"B"|"tie", confidence: "low"|"medium"|"high", reasons: [...], flaws: { A: [...], B: [...] } }`.

**How the prompt is built.**
- **Taste:** the user's taste text first (section 6). In tournament mode it replaces the hard-coded class lines about the owner's taste, including the "muted saturation is CORRECT" galaxy line. The lines that describe the deliverable (starless, false-colour palette) stay.
- **Examples:** up to 2 of the user's approved images of the same class, as small thumbnails labelled "results this user approved", and up to 5 recent pick notes as text. Same class first, then any class. With none, the prompt says there are no examples.
- **What to weigh:** the eight axes of today's rubric (natural vs cooked, core, faint structure, stars, colour, noise, background, detail), asked as "which of these two is the better photograph and why".

**Position bias.**
- Every comparison runs twice, with the order swapped.
- If both calls agree, that's the verdict. If they disagree, it's a tie.
- The cache key is order-independent: both image hashes sorted, plus the prompt and the model.

**Records.** Every comparison is appended to `<run>/critiques/comparisons.jsonl`. Token use goes to the existing `usage.jsonl`.

**Back-test** (`scripts/backtest-critic.mjs`, run before any other part is built):
- **Input:** a fixture file of image pairs with known preferences.
- **M33 preferences the user confirmed on 2026-12-10.** The files are `M33_giga.png` in each folder under `~/AstroWork/NGC598/`, except the two Seti runs:

  | Better | Worse |
  |---|---|
  | `agentic_ghs3d` (accepted) | `agentic_defects/M33_trial1.png` |
  | `agentic_ghs3d` | `agentic_defects/M33_trial2.png` |
  | `agentic_ghs3` | `agentic_defects/M33_trial1.png` |
  | `agentic_ghs3` | `agentic_defects/M33_trial2.png` |
  | `agentic_ghs3` | `agentic_ghs3b` |
  | `agentic_ghs3d` | `agentic_ghs3b` |
  | `agentic_ghs3` | `agentic_ghs3c` |
  | `agentic_ghs3d` | `agentic_ghs3c` |

  `agentic_ghs3` against `agentic_ghs3d` has no known answer. The user's Siril `M33.fit` is left out because it is unfinished (the user's decision).
- **Rosette has no clean preference.** For `~/AstroWork/NGC2239/agentic_rgb2/Rosette_final.jpg` against the five `nbn/Rosette_NBN_*_RGBstars.jpg` versions, the user leans halfway: they like the NBN versions' bluer inner band and gentler reds, and the final's overall look. These pairs are reported for information only, not pass or fail. What the back-test checks is whether the critic's reasons name those same differences.
- **Non-galaxy pass/fail** is therefore swap consistency only, measured on about 20 pairs of saved variants from the three Rosette runs in `~/.pixinsight-mcp/runs/`.
- **Veil West** (`approved/supernova_remnant/Veil_West_e68412aa` against `Veil_West_94ac6c8c`) is optional. It needs PixInsight to render, and the user has to confirm the preference first.
- **Rendering:** images come from the existing PNG and JPG files on disk, with crops and resizes done in plain code (macOS `sips`, or a small Node image library already in `node_modules`). No PixInsight needed.
- **Report, per model (Sonnet and Opus):**
  - agreement with the known pairs;
  - swap consistency, measured on those pairs and on about 20 pairs of saved variants from the M33 runs in `~/.pixinsight-mcp/runs/`;
  - calls and tokens used.
- **Pass bar** (proposal):
  - all 8 M33 pairs are right or a tie, and none is confidently wrong;
  - swap consistency is at least 80% on both the M33 and the Rosette sets.
- **If it fails:** adjust the prompt and examples and test again. If it still fails, stop and report to the user before building the rest.

### 2. The recipe stage in prep

**Where.** In `agents/llm/deterministic-prep.mjs`, the current single stretch becomes a contest, but only in tournament mode. It runs after SXT, the bright-star fill and the reflection lift, at the point where the single stretch runs today.

**For each recipe, one at a time, to keep memory down:**
1. Clone the linear starless RGB.
2. Stretch it with the recipe, then run the profile's post-stretch NXT.
3. Make a **quick fixed finish** for judging. This is the same for every recipe:
   - stretch the linear star layer the way `stretch_stars` does;
   - blend the stars with the profile's star settings (`reduction_gamma`, blend strength);
   - apply nothing else.
4. Save the stretched starless image and the quick finish to `prep/recipes/<name>/` (XISF plus JPEGs), then close both.

**Recipes in v1.** All of them are existing code:
- **`seti`:** today's Seti stretch with the core guard (`stretchWithCoreGuard`, using the profile `target_median`).
- **`ghs3`:** `ghsTwoPassStretch` with three passes. It uses the profile's `stretch.ghs2` values when set, otherwise the user's M33 recipe:
  - D 4 / 1.5 / 0.75
  - b 7.5 / 4 / 2.5
  - HP 0.875 / 0.85 / 0.80
  - luminance colour

  Its symmetry points sit relative to the sky, so it generalises beyond galaxies.
- **`mas`:** `masStretch` with the profile's `stretch.mas` values.

**Judging.**
- Every pair of quick finishes is compared: 3 pairs, 6 calls.
- The winner is the recipe with the most wins. A tie goes to the class's current default method, for continuity.
- The verdicts and reasons go to `prep/recipes/tournament.json`, and the prep summary prints them.

**After the contest.**
- The winner's stretched starless image is reopened under today's view name for RGB, so every tool works unchanged.
- The runner-up's quick finish stays on disk as a finalist.
- If the winner is `ghs3` on a galaxy, the masked galaxy recipe turns on, exactly as `ghs2` turns it on today. The accepted `agentic_ghs3d` used it.

**Other channels.**
- **L (LRGB):** gets the winning recipe, applied after the contest.
- **Ha:** unchanged.

**Caching.**
- The prep cache key includes `decisionMode` and the recipe list.
- The critic cache means a re-run does not judge again.
- `--prep-only` stops after the contest, so the recipe stage can be shown to the user without spending any agent tokens.

### 3. The agent's stage

It's the same giga agent with the same tools, starting from the winning stretch. Tournament mode changes four things.

- **Gates.**
  - Today's `defects` policy applies: the look gates in `LOOK_GATES` are advice, and so is the sky brightness band. The export's sky nudge is skipped.
  - Blocking stays for: clipping (`burn_clip`), grain (`noise_bg`, `noise_dust`), exposure, garish saturation, the stars (FWHM for non-galaxies, plus retention where calibrated), mask and gradient-model edges (`envelope_clip`) and unused L.
- **The finish check.**
  - The fixed-score critic gate is replaced by a side-by-side comparison: the agent's image against the winning recipe's quick finish, which is what prep alone gives.
  - If the critic prefers the quick finish with medium or high confidence, the finish is rejected with the critic's reasons.
  - At most `maxFinishRejections` rejections, counted only on real `finish` calls; after that, the finish is accepted. Nothing is lost, because the quick finish is also a finalist.
- **The agent's own checks.** `vision_aesthetic_critic` gains a `compare_with` argument (a variant id, or `"baseline"` for the quick finish) and returns the side-by-side verdict. It's limited to `maxAgentComparisons` calls per run, after which the tool refuses.
- **Limits.** In tournament mode, tool handlers clamp to the profile values (after `profileOverrides`) and say so in their result, the same way `capMaskedGalaxyParams` reports caps today:
  - **`masked_galaxy_finish`:** the profile `masked_galaxy` values become limits:
    - for each LHE pass, amount at most the profile's, radius at least the profile's, slope at most the profile's;
    - `hdrmt_layers` at most the profile's;
    - colour contrast and lane warmth at most the profile's.

    Parameters the profile doesn't set keep today's `MASKED_AGENT_CAPS`.
  - **`run_lhe` and `multi_scale_enhance`:** an optional `limits.lhe_amount` and `limits.lhe_min_radius`.
  - **`run_hdrmt`:** an optional `limits.hdrmt_layers`.
  - **`adjust_levels`:** an optional `limits.min_sky`, an absolute sky level the black point may not push below. It has no default, because the user often wants a darker sky than GHS gives. A dark moat like the one in `agentic_ghs3d` is left to the critic.
- **The prompt.** In tournament mode a short section replaces the "GATE POLICY: DEFECTS ONLY" block:
  - prep picked this stretch side by side from N recipes, and the agent has the verdicts;
  - the job is to beat the quick finish;
  - profile values are limits;
  - don't redo the global stretch unless the critic says the image is dim.

  The gate table shows the real statuses.

### 4. The finalists

These are made after the agent finishes, or after the existing fallback when it doesn't.

**The three finalists:**
- **A: the agent's final image.**
- **B: the runner-up recipe's quick finish,** so a second recipe is always on offer.
- **C: a bracket of the agent's final,** made in plain code with no agent turns:
  - `bolder` (the default, given the user's taste) adds one global S curve and a saturation step;
  - `gentler` does the reverse.

  If the bolder version fails a defect gate (clipping or garish saturation), C becomes the gentler version.

**Defect checks.** Every finalist goes through the defect gates. A failure doesn't remove a finalist: the failure is shown on the picker page and in `finalists.json`.

**Ranking.**
- Every pair of finalists is compared: 3 pairs, 6 calls.
- The critic's choice is the finalist with the most wins. A tie goes to A.

**Output.**
- The critic's choice goes through today's export path as `<target>_giga.*`, including the RGB-stars step for starless deliverables.
- The finalists are written as `<target>_finalist_A/B/C.png` and `.xisf`.
- Pre-rendered JPEGs (full frame, 1:1 core, 1:1 edge) are saved for the picker.
- `<target>_finalists.json` records the run id, target, class, and for each finalist its label, how it was made, its paths, its gate results and the critic's verdicts and reasons.

### 5. The picker

**Routes in `editor/server.mjs`:**
- `GET /finalists`: the page.
- `GET /api/finalists`: the recent tournament runs and their `finalists.json`. It finds them through a small index, `~/.pixinsight-mcp/preferences/runs.jsonl`, which each tournament run appends to.
- `GET /api/finalists/image?run=&id=`: serves only files listed in a `finalists.json`, never an arbitrary path.
- `POST /api/finalists/pick` with `{ run, pick, note, approve }`.

**What a pick does:**
- **Preferences.** One record per losing finalist is appended to `~/.pixinsight-mcp/preferences/picks.jsonl`:
  `{ ts, runId, target, classification, chosen: {label, how, path}, over: {label, how, path}, note, criticPick }`.
- **The export.** If the pick differs from the critic's choice, the critic's export is renamed to `<target>_giga_critic.*` and the pick is copied to `<target>_giga.*`. Starless deliverables get the RGB stars re-added.
- **Approval.** With "also approve", the pick is copied and registered in the user's approved images. That logic is moved out of `approveExport` in `giga-run.mjs` into a shared function.

**A command-line version** does the same thing: `node agents/llm/pick.mjs --run <id> --pick B [--note "..."] [--approve]`.

### 6. Taste and examples

- **Taste text.** An optional file the user writes, `~/.pixinsight-mcp/preferences/taste.md`, is passed to the critic word for word. It's seeded once, with the user's OK, from what they have said so far:
  - vivid, high-contrast results;
  - for galaxies, the contrastier `agentic_ghs3` and `agentic_ghs3d` look over a soft, pale copy of the stretch;
  - for HOO-style emission nebulae, more blue in the inner shell and gentler reds than a pure Ha-red rendering (from the Rosette, 2026-12-10).
- **Thumbnails.**
  - Finalists get theirs when they're rendered.
  - New approvals get theirs when they're approved.
  - A one-off script, `scripts/render-approved-thumbs.mjs`, renders the 19 existing approved images. It needs PixInsight, because those are XISF files.
  - Thumbnails live in `~/.pixinsight-mcp/preferences/thumbs/`. An approved image without one is described in text only.
- **Choosing examples.** Same class first, newest first, at most 2 images and 5 notes, so every comparison stays a fixed size.

### 7. Cost

Critic calls per run, roughly:

| Stage | Calls |
|---|---|
| Recipes | 6 |
| Finish checks | up to 6 |
| The agent's own comparisons | up to 12 (6 comparisons) |
| Finalists | 6 |
| **Total** | **up to 30** |

Each call carries 4 images plus up to 2 thumbnails. The run summary prints the critic's calls and tokens next to the agent's. The back-test's token figures give the real cost per call before any run.

### 8. Tests (pure code, `node --test`)

- **Ranking:**
  - most wins wins;
  - tie-breaks;
  - a swapped-order disagreement counts as a tie;
  - the cache key doesn't depend on order.
- **Parsing:** the verdict JSON, including bad output from the critic.
- **Config:** `decisionMode` and `tournament` checks (bad recipe names, a narrowband config falling back to the default mode).
- **Limits:** clamping and the report wording for each tool.
- **Finalists:** the `finalists.json` writer, the bolder-to-gentler fallback, and the pick handler (preference records, export replacement, approval).
- **Examples:** choosing them, same class first, within the caps.
- **The prompt:** a golden test for the tournament prompt section, next to the existing ones in `test/golden/`.
- **Everything else:** the existing tests still pass, and default-mode prompts and goldens are unchanged.

### 9. Rollout and how it is shown

1. **Critic and back-test.** No runs. Report the results to the user, who decides whether to go on.
2. **Recipe stage on M33** with `--prep-only`: show the three quick finishes and the verdicts. This costs critic calls only.
3. **A full M33 run** with a tournament config based on `NGC598_ghs3d.json`. Agree with the user before launching.
4. **A full non-galaxy run.** The target is to be agreed with the user before launching.
5. **Documentation:**
   - rows in the tuning table in `.claude/skills/pixinsight-pipeline/SKILL.md` for `decisionMode`, recipes, finalists and the picker;
   - lessons in `processing-knowledge.md`;
   - a section in `docs/architecture.md`.

## Later, not in v1

- **Picking "halfway between" two finalists.** On the Rosette, the user leaned halfway between two images. A blend slider on the picker would need the blend made in PixInsight from the XISFs, so it waits until the basic picker has been used.

## Left to the builder

- The exact wording of the comparison prompt.
- Render sizes and how crops are placed.
- Where the quick finish's star code ends up (a refactor out of the `stretch_stars` and `star_protected_blend` handlers is fine).
- The look of the picker page.
- Fixture formats.
- Whether the back-test renders with `sips` or a Node library.
- How `--core-specialist` combines with tournament mode. It may simply be refused in this mode in v1.
