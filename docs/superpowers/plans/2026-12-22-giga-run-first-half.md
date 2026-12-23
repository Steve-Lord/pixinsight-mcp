# giga-run, first half: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the user
> works inline, without subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `giga-run --no-ai` goes from masters to finished pictures without an AI call, the known faults are repaired, and the two
biggest files are divided, with the same images as before.

**Architecture:** First a rehearsal: the real `giga-run` with a stand-in for the `claude` program that replays a recorded run. It
guards everything after it. Then repairs, then moves, then new files: one with the fixed finishing steps, one that builds the
pictures of a run without AI. The tournament stays opt-in until the second half.

**Tech Stack:** Node 22+ ES modules, `node --test`, PJSR (ES5 style) through the file bridge, `@modelcontextprotocol/sdk`.

**Spec:** `docs/superpowers/specs/2026-12-22-giga-run-design.md` (parts 1, 2, 3, 5, 6; part 4 is the second half)

## Global Constraints

- No AI call and no paid run in this half. Every check uses a stand-in and a throwaway home folder.
- Never write in `~/AstroWork`, `~/.pixinsight-mcp/runs` or `preferences` from a check. References in
  `~/.pixinsight-mcp/image-check/` are only added to, never replaced, except by `--accept` with a reason.
- Moves and changes never share a commit. Tool names, descriptions and order stay exactly the same (118 tools).
- The default stays `gates` in this half; `--decision-mode gates|tournament` wins over the config.
- Sky target of the fixed steps: 0.095. "Looks stretched" = median > 0.02 and MAD/median > 0.02.
- PixInsight must be closed before a check and is closed after it. One PixInsight job at a time; `npm test` may run beside it.
- After each task: `npm test`. After tasks 1, 2, 3, 4, 6: the rehearsal. At the end: the whole same-image check.

## Review Focus

1. A second `--no-ai` run into the same folder: an earlier `<target>_giga` (perhaps the user's pick) is kept as `_giga_previous`.
2. Masters with L or Hα: the fixed steps do not use them, so the label says "L not used" / "Ha not used".
3. No star layer (SXT found none, or the star steps refuse): the picture is shown without stars and says so.
4. Only one stretch survives: one picture A, and the page works with a single card.
5. A run made before this change is resumed or steered: no curves in its folder, so `run_spcc` says so instead of using others.

---

### Task 1: The rehearsal

**Files:**
- Create: `scripts/image-check/stand-in.mjs`, `test/image-check/rehearsal-m33.json`, `test/image-check-rehearsal.test.mjs`
- Modify: `scripts/image-check/cases.mjs`, `run-case.mjs`, `stack.mjs`, `check.mjs` (time limit per case), `scripts/image-check.mjs`

**Interfaces:**
- Produces: `standInAnswer({ args, script, call, note })` → `{ text, code }` (pure routing: `--help`, judge, agent);
  `pairFromPrompt(text)` → `{ a, b } | null` (ids from the image file names); `stack.rehearse({ config, home, script, dir, flags })`
  → `{ code, log }`, which spawns the real `agents/llm/giga-run.mjs`; case kind `rehearsal`, id `rehearsal:m33`, with `ms: 900000`.
- `rehearsal-m33.json`: `{ agents: { gradient_agent: [{tool,args}], giga_orchestrator: [{tool,args}] }, verdicts: [{a,b,winner,confidence}] }`

- [ ] **Step 1: Failing tests.** `pairFromPrompt` on a prompt with `…/recipes/seti/seti.jpg`, `…/seti_crop.jpg`, `…/ghs3.jpg`… gives
  `{a:'seti', b:'ghs3'}`; on `M33_1a2b3c4d_finalist_A_full.jpg` / `_finalist_C_full.jpg` gives `{a:'A', b:'C'}`. The judge answer for a
  recorded pair in swapped order names the same winner; an unknown pair is a low-confidence tie and is noted. An agent call replays the
  list in order through `call(tool, args)` and maps a recorded `variant_NN` to the id today's `save_variant` answered. Anything else
  (no `--mcp-config`, no pair) is noted and exits 1.
- [ ] **Step 2:** Run `node --test test/image-check-rehearsal.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the stand-in.** As a program it reads `PIX_STANDIN` (the script file) and `PIX_STANDIN_NOTES` (a JSONL file
  it appends to: every start with its arguments, system prompt text and first message; every tool answer's first line). For an agent it
  opens the `--mcp-config` server with the SDK's `StdioClientTransport`. It answers with the JSON shape of `claude -p --output-format json`.
- [ ] **Step 4: The recording.** Tool calls of run 8b431dc9 from its `trace.jsonl` without failed calls and without
  `vision_aesthetic_critic`; the verdicts from its `critiques/comparisons.jsonl`. That run took its gradient from the cache, so the
  gradient agent gets `measure_color_gradient` and `run_gradient_correction` on `M33`.
- [ ] **Step 5: The case.** Items: `export`, `finalist-A`, `-B`, `-C`, every `variant-NN` (images); `asked` (all prompts, tool lists and
  arguments the AI would have been given), `finalists`, `selection`, `answers` (first line of every tool answer), `files` (names in the
  run and output folders). Run ids, times and paths are replaced before comparing.
- [ ] **Step 6:** `node scripts/image-check.mjs --record --only rehearsal`, then once more without `--record`.
  Expected: first "recorded", then "The same". If an item differs between two runs of the same code, find the cause; leave out only
  what is truly a time or a random name.
- [ ] **Step 7:** `npm test`, commit.

### Task 2: Repairs

One commit each, each with a test that fails first.

**Files:** `agents/ops/stats.mjs`, `agents/llm/tools.mjs`, `agents/llm/deterministic-prep.mjs`, `scripts/add-rgb-stars.mjs`,
`agents/ledger.mjs`, `agents/processing-profiles.json`, `docs/old-code.md`, `scripts/image-check.mjs`, `scripts/image-check/run-case.mjs`

**Interfaces:**
- Produces: `looksStretched({ median, mad })` → boolean (stats.mjs); `spccCurvesFile(runDir)` → `<runDir>/prep/spcc-curves.json`
  (`agents/ops/spcc-profile.mjs`); `usableChampions(key)` → champions whose file exists (ledger.mjs).

- [ ] **Step 1: Linear or stretched.** Tests: median 0.034, MAD 0.00017 → false (Seestar master); 0.385 / 0.0206 → true; 0.0136 / 0.005
  → false; a missing or zero MAD → false below 0.02 and true above. Use it in `subtract_sky_plane`, `run_graxpert_bge`, `envelopeNote`.
  `run_nxt`'s own note is turned around: noise is measured unless the image looks linear, which is MAD/median ≤ 0.02 at any level.
- [ ] **Step 2: Curves per run.** Preparation writes `spccCurvesFile(runDir)`; `run_spcc` reads the run's own file, for a warm start the
  base run's (`brief.warmStart.baseRun`). No file: PixInsight's default curves, and the answer says "no camera curves in this run".
  Tests: two run folders with different curves; a folder without; precalibrated. Nothing reads or writes `/tmp/spcc-curves-prep.json`.
  The same-image check writes its curves into the case's own run folder and drops the set-aside of the `/tmp` file.
- [ ] **Step 3: Alignment name.** The aligned window is found by its file path, not by "aligned" in a mono view's id. Test with a fake
  `ctx` whose opened colour view is called `M33`. The check's `tools:align_to_reference` changes and is accepted with this reason.
- [ ] **Step 4: Stars from any folder.** `add-rgb-stars.mjs` starts `giga-run.mjs` by a path relative to its own file. Test: the source
  has no `'agents/llm/giga-run.mjs'` relative to the current folder, and `prepArgs({ configPath, noAi })` gives
  `['--config', cfg, '--prep-only', '--decision-mode', 'gates']`, plus `--no-ai` when asked.
- [ ] **Step 5: Old best pictures.** The old instructions and the first message list only `usableChampions`; none left: the section is
  not there. Test with one existing and one missing file.
- [ ] **Step 6: Settings nothing reads.** Remove the 17 keys from the profiles, list them with their values per class in
  `docs/old-code.md`. Test: none of the 17 paths exists in any profile. The four `settings` items are accepted later with that reason.
- [ ] **Step 7:** Comments in `giga-run.mjs` corrected. Rehearsal, `npm test`; accept what changed, with its reason.

### Task 3: Divide `tools.mjs`

**Files:** Create `agents/llm/tools/*.mjs`, `test/tool-list.test.mjs`, `test/fixtures/tool-list.json`, `test/tool-source.mjs`; modify
`agents/llm/tools.mjs` and the 9 tests that read its text.

**Interfaces:**
- Produces: `agents/llm/tools/finish-gates.mjs` (`evaluateFinishGates` and its helpers), `shared.mjs` (helpers used by several
  subjects), one file per subject exporting `const TOOLS = { name: { category, definition, handler } }`. `tools.mjs` exports what it
  exports today and `TOOL_CATALOG` in today's order.

- [ ] **Step 1:** Write `tool-list.json` from today's code: for every tool in order its name, category, flags and definition; for every
  agent and kind of data the list `buildToolSet` offers; and the names `tools.mjs` exports. The test compares. Expected: PASS before the move.
- [ ] **Step 2:** Move by script, cutting at entry borders, text unchanged except imports. No file over about 900 lines.
- [ ] **Step 3:** `test/tool-source.mjs` exports `toolSource()`, the joined text of `tools.mjs` and `tools/*.mjs`; the 9 tests use it.
- [ ] **Step 4:** `npm test`, rehearsal, `--only tools,measure`. Expected: list identical, 0 different. Commit.

### Task 4: Divide `giga-run.mjs`

**Files:** Create `agents/llm/run/{options,gradient,first-message,agent,core-pass,final-picture,closing}.mjs`; modify
`agents/llm/giga-run.mjs`; test `test/run-options.test.mjs`.

**Interfaces:**
- Produces: `parseRunOptions(argv)` → `opts` (options.mjs); `correctGradient({ ctx, config, brief, store, models, recordAgent }, { targetName, hasL })`;
  `firstMessage({ ctx, brief, config, opts, prepResult, baseSelection })`; `runMainAgent(…)`; `chooseFinal(…)`; `exportFinal(…)`; `closeRun(…)`.
- `main()` stays in `giga-run.mjs` and reads as the sequence of a run.

- [ ] **Step 1:** `parseRunOptions` test: every flag of today's file with its value, written before the move against a copy of the parser.
- [ ] **Step 2:** Move one part at a time; after each, `node --check` and `npm test`.
- [ ] **Step 3:** Rehearsal. Expected: the same, `asked` and `answers` included. Commit.

### Task 5: The fixed finishing steps

**Files:** Create `agents/llm/fixed-finish.mjs`, `test/fixed-finish.test.mjs`; modify `agents/llm/deterministic-prep.mjs` (star layer).

**Interfaces:**
- Produces:
  - `FIXED_FINISHES`: `{ galaxy, emission, hoo }`, each `{ first, steps: [{ tool, args } | { sky: 0.095 }] }`, with `IMG` and `STARS` as views
  - `finishFor(brief)` → `{ kind, first, steps } | null`: `galaxy*` → galaxy; `emission_nebula` in colour → emission;
    `emission_nebula` narrowband HOO → hoo; anything else null
  - `skyStep(sky, target)` → `{ shadows } | { midtones } | null`: shadows `(sky-target)/(1-target)` when brighter; when darker the
    midtones balance that maps sky to target; null within 0.003
  - `runFixedFinish(ctx, { finish, brief, store, view, starsFile, tools })` → `{ sky, failed: [tool], starsBlended }`
  - `orderStretches(names, first)`: `first`, then `ghs-fixed, ghs-faint, seti, mas, ghs-body`
- The preparation writes the untouched star layer to `<run>/prep/stars_linear.xisf` and `result.starsFile`.

- [ ] **Step 1: Failing tests.** The kinds above, including SHO → null, reflection nebula → null, supernova remnant → null; first =
  `ghs-fixed`, `ghs-faint`, `seti`; `skyStep(0.169, 0.095).shadows` = 0.0818 (4 digits); `skyStep(0.024, 0.095)` gives midtones m with
  mtf(m, 0.024) = 0.095; every tool in the lists exists in `TOOL_CATALOG` and its arguments match its definition; a refused step is
  listed in `failed` and the next step still runs; no stars file → `starsBlended: false`, no star step runs; `orderStretches` with a
  missing first.
- [ ] **Step 2:** Implement. Values: the steps of the trial (`free/finish.mjs`), which are those of the picked runs:
  galaxy with the pushed numbers of 8b431dc9, emission with those of fac3fa8a, HOO from 04bd553a (tuned in task 8).
- [ ] **Step 3:** `npm test`, commit.

### Task 6: `giga-run --no-ai`

**Files:** Create `agents/llm/no-ai.mjs`, `agents/llm/run/without-ai.mjs`, `test/no-ai.test.mjs`; modify `run/options.mjs`, `run/gradient.mjs`,
`giga-run.mjs`, `engine-max.mjs`, `aesthetic-critic.mjs`, `finalists.mjs`, `disk-hygiene.mjs`, `rgb-stars-step.mjs`, `add-rgb-stars.mjs`,
`steering-set.mjs`, `tournament.mjs`.

**Interfaces:**
- Consumes: task 5; `parseRunOptions`, `correctGradient` from task 4.
- Produces:
  - `switchAiOff()`, `aiIsOff()` (environment `PIX_NO_AI=1`, so child programs inherit it), `refuseAi(what)`: notes, prints, sets exit
    code 5 and throws; `refusedCalls()`
  - `checkNoAi(opts, config, brief)`: throws with the clashing switch by name
  - `withoutAiCompare(first)`: a `compare` for the recipe stage that lets `first` win and asks nobody
  - `saveFinalist(ctx, …)` exported from `finalists.mjs` (moved out of `buildFinalists`), used by both
  - `buildFixedPictures(ctx, { store, brief, prepResult, outputDir, targetName, prefsDir, addStars, evaluateDefects })` →
    `finalists.json` with `criticPick: null`, `noAi: true`, `verdicts: []`, `ranking: []`
  - `setAsidePrevious(base)` from `steering-set.mjs`, used by settling and by this export

- [ ] **Step 1: Failing tests.**
  - `MaxAgent.run()` and `spawnJudgeText()` throw when AI is off and start no program; the refusal survives a caller that swallows it.
  - Clashes: each of `--resume-agent`, `--base-run`, `--steer-out`, `--core-specialist`, `--post-pass-only` is named in the error; a
    starless picture from colour data is refused; `--no-ai --prep-only` is allowed.
  - Labels: `fixed finish (ghs-faint)`; plus `, L not used`, `, Ha not used`, `, no stars`, `, failed: run_nxt`, `, sky very dark`
    (below 0.03) or `, sky very bright` (above 0.16); no list for this kind → `stretched only (seti)`.
  - `cleanOldRuns` with 4 runs without AI and 4 with: the newest 3 of each stay (`brief.json` has `noAi: true`).
  - The gradient without AI: a stored solution is replayed; otherwise edge check, plain correction, and nothing is stored.
  - `addRgbStars` passes `--no-ai` on; `add-rgb-stars.mjs` passes it to `giga-run`.
  - Export: A becomes `<target>_giga`; an existing one becomes `_giga_previous`; with RGB stars also `_giga_RGBstars`.
- [ ] **Step 2:** Implement. No recipe left: the plain stretch in the working view is saved, finished and shown alone as A.
  The end of such a run writes `run-summary.json` with status `finished`, no ledger entry, and prints where the page is.
- [ ] **Step 3:** Run M33 through the real command with the throwaway home, the marking stand-in and `--no-ai`. Expected: exit 0, no AI
  call noted, A close to the kept picture. Rehearsal: the same. Commit.

### Task 7: Page, picking, steering

**Files:** Modify `editor/finalists.html`, `editor/steering-api.mjs`, `agents/llm/pick.mjs`, `agents/llm/steering-set.mjs`,
`agents/llm/preferences.mjs`, `editor/finalists-api.mjs`; tests `finalists-page`, `steering-api`, `steering-set`, `pick`, `preferences`.

- [ ] **Step 1: Failing tests.** `steeringView` has `noAi: true` and `criticPick: null`; the page says "made without AI" instead of
  "critic picked", shows no star, notes "Steering in words uses AI", and picks the flick pair from the cards that exist; a recipe card is
  left out when a finalist is that same unfinished picture; `pick.mjs` prints the run's own labels, not "A|B|C"; `selectExamples` takes at
  most 2 notes per run, so one choice among five does not crowd out the others (today's runs give 2, so nothing changes for them).
- [ ] **Step 2:** Implement; look at the page in the browser with the M33 result (its own preferences folder, not the user's).
- [ ] **Step 3:** `npm test`, commit.

### Task 8: HOO, and pictures for the user

- [ ] **Step 1:** Tune the HOO list on the recorded channels: palette from the kept run (`hoo_o_weight` 0.65, O gain 3.85, H gain 0.9) with
  gains taken from the measured levels, a softer curve, warmer red, grey-blue sky, stars. At most six rounds. Compare with the kept C.
- [ ] **Step 2:** Good enough next to the kept picture: it stays. Otherwise `finishFor` returns null for HOO ("stretched only") and the
  design's results say so.
- [ ] **Step 3:** All three targets through the real command into a new folder; side by side with the kept pictures for the user.

### Task 9: Notes and all checks

- [ ] `SKILL.md`, `CLAUDE.md`, `README.md`, `reference/pjsr-gotchas.md`, `processing-knowledge.md`: the command, the lists, the repairs, the new
  file layout. Results section in the design.
- [ ] `npm test`, `npm run test:native`, the whole same-image check: 0 different after the accepted items. Then a review of the whole branch.

## Decisions made while building

Where the plan left something open or did not fit. Each with its reason and what it costs if it was wrong.

Task 1

- the recording keeps `vision_aesthetic_critic` (plan: without) — the stand-in answers it, so more of the run is covered. If wrong: none, one more recorded answer.
- item `answers` holds the full tool answers, and there is one more item, `log` — a changed sentence in a tool's answer should show. If wrong: more items to accept after a wording change.
- time limit of the rehearsal 25 minutes instead of 15 — it takes 9 to 10 on this Mac. If wrong: a hanging run is noticed later.
- `standInAnswer` takes `connect` (opens the tool server) instead of `call`; `linkHome` in session.mjs is shared with `throwawayHome` — simpler to test. If wrong: none.
- memory and disk figures, their warning lines and the gradient hash are left out of the rehearsal's texts — two runs of the same code differed only there. If wrong: a changed low-memory warning goes unnoticed.
- the case number in paths and the cache key are left out of the rehearsal's texts as well — in the whole check the rehearsal ran under another number than when it was recorded. If wrong: a lost cache entry shows only in the time taken.

Task 2

- `run_nxt` leaves out its noise line only when the image does not look stretched (plan: turned around) — dark linear mono masters scatter by more than 2 %. If wrong: a noise line on a linear image, information only.
- step 5 (old best pictures) dropped — `getChampions` already leaves out champions whose file is gone; the design is corrected. If wrong: none.
- `align_to_reference` opens the file with `openXisfAs` instead of searching by file path — the existing helper does exactly that and also stops an unrelated mono image from being renamed. If wrong: none.
- `--decision-mode` comes already here (plan: task 6) — `add-rgb-stars.mjs` passes it. If wrong: none.
- star preparation's arguments live in `starPrepArgs` in rgb-stars-step.mjs, `--no-ai` follows in task 6 — the script itself runs on import. If wrong: none.

Task 3

- three more helper files than planned (`l-usage`, `gate-measures`, `gate-report`) — `shared.mjs` would have become a second big file. If wrong: none.
- the gate-contract test reads `finish-gates.mjs` itself — its source checks looked for text that moved. If wrong: none.

Task 4

- one more file than planned, `run/start.mjs` (disk space, clean-up, settling old choices, trace) — keeps `main()` readable as the sequence of a run. If wrong: none.

Task 5

- `saveView` moved to recipe-stage.mjs and shared with finalists.mjs — two copies of the same PJSR would drift. If wrong: none seen.
- for a kind without a list the profile's own stretch comes first (`firstStretch`) — the design names an order only for the three kinds. If wrong: A is a less fitting stretch, the others are still shown.

Task 6

- a kind without a list gets its stars on (`STARS_ONLY`) when prep made no starred picture — a starless "stretched only" would look broken. If wrong: default star strength may not suit.
- `<target>_giga` holds the picture with stars, as a pick does; an earlier export and an earlier `_giga_RGBstars` are set aside, never overwritten. If wrong: more files in the output folder.
- `final-selection.json` is written with agent `fixed_finish` — a later warm start reads it. If wrong: none seen.
- finalists.json carries `configPath`, so steering finds the config. If wrong: a moved config is not found, as before.
- switch clashes are checked before anything else runs — otherwise the first message was about something else. If wrong: none.
- runs without AI are counted apart in the clean-up — free runs must not push paid ones out. If wrong: more disk space used.
- tasks 6 and 7 are one commit — steering-set, pick and finalists serve both. If wrong: a coarser history.

Task 7

- finalists carry `stretch` and `finished`, so the set leaves out a recipe card that shows the same picture. If wrong: one card too few.
- A is exported as xisf and png only — a pick renews only these two, a jpg would go stale. If wrong: no jpg beside the export.
- in a run without AI the finished pictures stand above the unfinished stretches — they are what the user chooses from. If wrong: a different order than in runs with AI.

Task 8

- new fixed step `redIntoGreen` — `run_pixelmath` cannot treat the channels apart, and the kept orange came from 35 % Ha in green. If wrong: one unused step.
- the check's time limits wait up to eight times as long while macOS slows PixInsight down behind a locked screen — a slow step was taken for a hang and PixInsight ended. If wrong: a real hang behind a locked screen is noticed up to 8 times later.
- label "largely burnt out" above 1 % white — the gate name burn_clip says nothing to a user; the picture is still shown, as the design wants. If wrong: a needless label on a picture with a very large white core.

Task 9

- giga-run refuses options it does not know (before: ignored) — a mistyped --no-ai would have started a paid run. If wrong: an old command line with a leftover option has to be corrected.
- a stretch that gave no picture is named in the closing lines, exit code 3 — it was mentioned only in passing. If wrong: none.
- an agent's log records whole lines — chunks were cut at 300 characters, messages could get lost and equal runs had different logs. If wrong: longer logs.

Small things left as they are

- the "measured" labels on the page use the gates' technical names (burn_clip, palette).
- when the stretch that suits the target fails, A is the next one, but the page still says A "usually suits this kind of target".

The whole branch was reviewed by its author only, no second reviewer.
