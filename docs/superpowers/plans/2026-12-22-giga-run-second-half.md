# giga-run, second half: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the user
> works inline, without subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tournament is the default, its agent gets short instructions without contradictions that know the user's taste, and
every run shows next to the agent's picture what the fixed steps make for free.

**Architecture:** A new file writes the tournament agent's instructions from the brief: the fixed steps, the table of limits, the
agent's own list of tools, the user's taste. `run/agent.mjs` picks the old or the new instructions. Picture B runs the fixed steps on
the winning stretch. The old instructions stay for `gates`, steers and warm starts.

**Tech Stack:** Node 22+ ES modules, `node --test`, PJSR through the file bridge.

**Spec:** `docs/superpowers/specs/2026-12-22-giga-run-design.md` (parts 1 and 4, "Proof", "Risks")

## Global Constraints

- No AI call without a separate yes from the user for that one run. Rehearsal and `--no-ai` are free.
- Instructions: at most 12,000 characters for every kind of object and data, not counting the user's own words (`taste.md`, pick notes).
- They name only tools from the agent's own list, and one value per limit. Limits come from `buildGateTable`, numbers of the steps from
  `FIXED_FINISHES`.
- The new instructions and the new default are separate commits, so either can be undone alone. Moves and changes never share one.
- `taste.md` is read, never written. No file of an earlier run is changed or deleted.
- PixInsight must be closed before a check and is closed after it. One PixInsight job at a time.

## Review Focus

1. A run that crashed and is resumed: it keeps the way of deciding and the instructions it was started with, also when its config
   names no mode and the run is older than the new default.
2. The contest gives no winner (every recipe failed): the instructions say so and ask for no comparison with a quick finish.
3. No star layer (SXT found no stars, or a run from before the layer was saved): B says "no stars" or stays the runner-up.
4. No `taste.md` and no picks (a fresh machine): the section is left out, no empty heading.
5. The fixed steps break on the winning stretch: B falls back to the runner-up, the run goes on.

---

### Task 1: The user's own words reach the critic

Today a discard or a settled steer in `picks.jsonl` becomes "chose undefined (undefined) over undefined (undefined)" and hides the
run's real pick note. The agent is about to read the same notes.

**Files:** Modify `agents/llm/preferences.mjs`. Test `test/preferences.test.mjs`.

**Interfaces:** `selectExamples({ dir, picks, approvedEntries, classification, maxImages, maxNotes })` → `{ images, notes }`, as before.

- [ ] **Step 1: Failing test** with one run that has a pick (two records, note "too dim"), later a discard (`kind: 'discard'`, label `E`,
  how `steer of A`, reason `too grainy`) and a `steer-final` (label `I`, words `stretch it more`). Expected notes, in this order:
  the pick once per beaten picture, `IC1396 (emission_nebula): rejected E (steer of A): too grainy`,
  `IC1396 (emission_nebula): kept I (…) after asking: stretch it more`. No note contains `undefined`. A later discard does not make the
  pick disappear. At most two notes of each sort per run.
- [ ] **Step 2:** `node --test test/preferences.test.mjs` → FAIL on `undefined`.
- [ ] **Step 3: Implement.** The newest *pick* of a run counts, the other records stand on their own.
- [ ] **Step 4:** the test passes, `npm test` passes. **Step 5: Commit.**

### Task 2: The new instructions

**Files:**
- Create: `agents/llm/prompts/tournament-agent.mjs`, `test/tournament-prompt.test.mjs`
- Modify: `agents/llm/run/agent.mjs`, `run/first-message.mjs`, `giga-run.mjs`, `agents/llm/state-machine.mjs`,
  `agents/llm/mcp-agent-tools.mjs`, `agents/llm/tools.mjs`, `agents/llm/prompts/giga-orchestrator.mjs` (its tournament section goes)
- Tests: `test/tournament-agent.test.mjs`, `test/tool-scope.test.mjs`, `test/fixtures/tool-list.json`, `test/golden/prompt-M33-tournament.txt`

**Interfaces:**
- `buildTournamentPrompt(brief, config, { taste = '', notes = [], maxTurns })` → string. Pure.
- `describeSteps(brief)` → string[]: the fixed steps of `finishFor(brief)` as `tool {settings}`; `IMG`/`STARS` replaced by "the picture"
  and "the star layer"; `sky` and `redIntoGreen` as the agent can do them; null where there is no list.
- `run/agent.mjs`: `mainAgentTurns(models, opts)` → number; `mainAgentPrompt(brief, config, { models, opts, prefsDir })` → the new
  instructions in a tournament, else `buildGigaOrchestratorPrompt(brief, config)`. `giga-run.mjs` uses it in the dry run, for a resume and
  for the run.
- `firstMessage(...)` keeps its signature. In a tournament it gives facts only: what preparation did, open views, sky level, signal,
  detail, L, narrowband, clipped core, pictures. Nothing about branches, ledger, champions or memory.
- `createStateMachine(maxTurns, { warmStart, working })`: `working: true` starts in `generate_candidates`; the tool server passes
  `isTournament(brief)`.
- The tournament agent also gets `check_background_floor` (the fixed steps bring the sky to 0.095; without it the agent cannot read it).

**The seven parts**, in this order: task · the user's taste · fixed steps · limits · working rules · notes for this object and data · ending.

- [ ] **Step 1: Failing tests** over a table of briefs made by `generateBrief`: every classification in `processing-profiles.json` in
  RGB; galaxy, emission and planetary with L, with Hα, with both; HOO and SHO, starless with RGB stars and with their own stars; galaxy with each recipe as
  winner; no winner; clipped core; HDR core. For each:
  - length ≤ 12,000 with empty taste and notes;
  - every name of `TOOL_CATALOG` in the text is in `buildToolSet('giga_orchestrator', [], { brief })`, and is allowed in the working or the
    composing state;
  - no `undefined`, `null`, `NaN`, `[object`, `${`, empty heading or empty list item;
  - every blocking row of `buildGateTable` is there, each once; no advisory row has a number;
  - exactly one value for the last `run_nxt` denoise; the star strength only from the fixed steps;
  - none of: `dramatic`, `MANDATORY`, `champion`, `PixelMath`, `Branch A`–`D`, `recall_memory first`, `bracket`.
  Further: M33 names `masked_galaxy_finish` with the numbers of `FIXED_FINISHES.galaxy`; the taste text appears word for word; without taste and
  picks the heading is gone; "300" turns when the budget is 300; a starless deliverable is told about `begin_composition` and not about blending stars;
  only a profile with `ifn`, or a wish for it, mentions faint dust.
- [ ] **Step 2:** FAIL, module not found.
- [ ] **Step 3: Write the file.** While writing, list every rule of the old instructions with where it went (Task 6 puts it in the design).
- [ ] **Step 4: Wiring**, each with its failing test first: state machine starts working; first message for a tournament has none of the old
  words and has the sky level; `mainAgentPrompt` picks by `brief.decisionMode`; the tool list fixture changes only by `check_background_floor` in the
  tournament row (`node test/tool-list.mjs --write`, diff read).
- [ ] **Step 5:** Take `tournamentSection` and its uses out of the old file; the golden text of M33 becomes the new instructions.
  A test that the old instructions for `gates` are byte-identical to before (golden texts of the other targets unchanged).
- [ ] **Step 6:** `npm test`. **Step 7: Commit** (one commit, without the default).

### Task 3: The tournament is the default

**Files:** Modify `agents/llm/tournament.mjs`, `run/start.mjs`, `giga-run.mjs`, `editor/finalists.html` (text). Tests `test/tournament.test.mjs`,
`test/tournament-mode.test.mjs`, `test/run-options.test.mjs` or a new `test/default-mode.test.mjs`.

**Interfaces:** `resolveDecisionMode(config, { narrowband, starless, warmStart, coreSpecialist })` → `{ mode, tournament, warning }`;
`applyDecisionMode(brief, config, { warmStart, coreSpecialist })` as before; `settleDecisions({ brief, config, opts })` leaves a resumed run's brief alone.

- [ ] **Step 1: Failing tests:** `{}` → tournament with the defaults; `gates` by name → gates, no warning; warm start and starless colour
  without a mode → gates with a one-line reason; core specialist without a mode → gates with a reason, with the tournament by name → error as today;
  `--post-pass-only` the same; `--decision-mode gates` wins over the config; a resumed run whose brief has no mode stays with `gates`, one
  with the tournament keeps it and its limits.
- [ ] **Step 2:** FAIL. **Step 3: Implement.** **Step 4:** `npm test`; `giga-run --dry-run` on an old config (no mode) and on one with
  `gates`: the printed instructions are the new and the old ones. **Step 5: Commit.**

### Task 4: Picture B from the fixed steps

**Files:** Modify `agents/llm/finalists.mjs`, `run/final-picture.mjs`, `giga-run.mjs`. Test `test/finalists.test.mjs`.

**Interfaces:** `brief._tournament.starsFile` (path or null) is saved with the brief, so a resumed run has it. `buildFinalists(ctx, { …,
finishWith = runFixedFinish })`; B's `how` is `fixed finish (<stretch>)`, with `, failed: …` and `, no stars` as in a run without AI.

- [ ] **Step 1: Failing tests:** galaxy: B is made from the winner's `stretchedXisf` with the run's star layer, `how` = `fixed finish
  (ghs-fixed)` when the winner is a GHS variant; a kind without a list, and an older run without `starsFile`, keep the runner-up's quick finish; a
  star step that refuses gives the defect `no stars` and B is never exported by itself; fixed steps that throw fall back to the quick finish; HOO gets
  its RGB stars after the steps; every view is closed.
- [ ] **Step 2:** FAIL. **Step 3: Implement.** **Step 4:** `npm test`. **Step 5: Commit.**

### Task 5: Rehearsal and same-image check

- [ ] **Step 1:** `node scripts/image-check.mjs --only rehearsal`. Expected: the agent's picture, `finalist-A`, `finalist-C`, preparation and export the
  same; different are only what is meant to be: `asked` (new instructions and first message), `log`, `finalists`, `finalist-B`. Look at B; compare it with
  `~/AstroWork/no-ai-trial-2026-12-22/` in kind (the rehearsal's gradient is another one). The stand-in must know the verdicts for the new B.
- [ ] **Step 2:** the whole check in a clone; accept each intended item with its reason; copy `references.json` back. **Step 3: Commit.**

### Task 6: Notes and review

- [ ] `SKILL.md` (default, picture B, instructions), `CLAUDE.md`, `README.md`, `docs/architecture.md`; the design's Results: the list of old rules with
  where each went, length before and after. Own review of the whole branch against the design. `npm test`, native tests. Commit.

### Task 7: Two paid runs, each after its own yes

- [x] M33 with the first version of the instructions: A was picture B, which led to Task 8 (`46eeb5e0`, 11 minutes, 369,000 new tokens)
- [x] M33 with the raised bar: A preferred over B with low confidence, C over both (`a8a9e2a2`, 10 minutes, 381,000 new tokens; the design has the details)
- [x] The Rosette in colour: A preferred over C and B with medium confidence, but the agent did the fixed steps twice (`c6b03385`, 9 minutes, 375,000 new tokens; the design has the details). For every run of this task: copies of the configs with a new `outputDir`, `--keep-runs` high enough that no older run goes. Before each, the
  user is told what it will use and is asked. After each: pictures next to the kept ones, calls, tokens and time against December. The user decides.
- [x] Then the question about merging: merged into local main 2026-12-23 (`1dcf534`).

### Task 8: Raise the bar (added 2026-12-23, after the paid M33 run)

Design: "Raising the bar: picture B first". Files: new `agents/llm/picture-b.mjs`; `fixed-finish.mjs`, `finalists.mjs`, `tournament.mjs`,
`tournament-agent.mjs`, `gate-contract.mjs`, `tools/finish-gates.mjs`, `giga-run.mjs`, `run/first-message.mjs`, `prompts/tournament-agent.mjs`.

- [x] `runFixedFinish(…, { onStarless })`: called once, when only the star steps are left
- [x] `makePictureB(ctx, { store, brief })` -> `{ how, xisf, starless, noStars, failed, sky, overview, crop, rect }` or null; `startFromPictureB(ctx, { store, brief, prepResult })`
      puts it into the agent's view, opens the stretch as `<view>_stretch`, writes `brief._tournament.pictureB`; `buildFinalists` uses that file
- [x] `finishBar(brief)`: what a finish is compared with, whether it is checked, whether it can refuse; used by the check, the gate table and the instructions
- [x] `tournamentFinishCheck`: the same picture, a tie or B preferred is sent back, at most twice
- [x] `TOURNAMENT_DEFAULTS.bracket` "bolder"
- [x] instructions and first message around beating B; golden text renewed; 12,000 characters as before
- [x] rehearsal: the stand-in first finishes with B itself and is sent back, then with its own picture; image check; notes

### Task 9: The bolder picture without AI (added 2026-12-23, after the second paid M33 run)

- [x] `buildFixedPictures`: the last picture is a bolder version of A, from A's starless picture; `starSteps(finish)` puts the stars back after the curve
- [x] trial with the real command on M33 and both Rosettes; rehearsal and finalists of the image check; notes

### Task 10: B's steps only once, and a calmer C for nebulae (added 2026-12-23, after the paid Rosette run)

The user: "fix it first, I lean towards B over A. A is too saturated to look realistic.", then picked B on the page. Design: end of "Raising the bar".

- [x] `fixedStepRefusal` (`tools.mjs`), the mark `_holdsPictureB` and its way through copies, restores, new names, saved versions and a restarted tool server
- [x] instructions: the finished steps as a record; how saturated the kept colour nebulae were
- [x] C for nebulae halfway between A and B (`bracketOf`, `mixesWithB`); narrowband stays with the untouched stretch, a mix with B was hardly calmer than A
- [x] rehearsal with an agent that tries three of B's steps again: refused on B and on a copy, open on the untouched stretch; all pictures of the rehearsal
  and of both Rosettes' finalists the same; seven texts and settings changed as intended, accepted

## Decisions made while building

- **The critic also hears what the user discarded and what they kept after a steer** (Task 1): these records were read before, but came out as
  "chose undefined over undefined". At most two of them per run, so one long steering session does not drown the rest.
- **The instructions are built, not written** (Task 2): steps, limits and tool names come from the code that uses them. A test renders every kind of target
  with every kind of data, so a tool the agent does not have cannot be named. The design asked for shorter; it came out at 6-8 thousand characters
  instead of 32-46 thousand. Where each old rule went is in the design.
- **A tournament's agent starts at work** (Task 2): the state machine no longer sends it through the branches of the older way, and the tool server no longer
  reminds it of branches it was never asked for. It also got `check_background_floor`, which the older way kept for later.
- **What the tournament does not cover runs by gates and says so in one line** (Task 3): a warm start, a starless picture from colour data, and the
  core specialist. Only a config that names the tournament *and* the core specialist is an error. A resumed run keeps the way it began with.
- **B falls back to the runner-up's quick finish** (Task 4) for a kind of target without fixed steps, for colour data without a saved star layer (runs from
  before this change), and when the fixed steps break. The name on the page always says which one it is, and the agent's instructions say the same.
- **The runner-up is not lost** (Task 4): it stays on the page as one of the preparation's cards.
- Raise the bar: B is saved with and without its stars, so the agent's start needs no second star removal. Its view keeps its name; the
  untouched stretch is a copy named `<view>_stretch`. The masks the fixed steps leave open are closed again (12 windows are the limit).
- "The same picture" is decided from the two JPEGs the critic gets, byte for byte. It holds even when the critic does not answer.
- The critic is still asked about B itself: its flaws are what the agent needs to go on.
- Narrowband without a B keeps its old end (no comparison). The instructions said otherwise and are corrected.
- C's curve runs on A with its stars in it, as it did for the C the user picked in December. That is the one place left where a curve touches
  stars. Measured in the rehearsal on 709 sky stars: width 2.26 px in A, B and C alike, so it does not make them grow.
- The counts of refusals and own comparisons are kept with the agent's state: an agent that is told to go on gets a new tool server, which
  started at 0 again and allowed two more refusals each time.
- The rehearsal's contest is won by ghs-fixed now, as in run 46eeb5e0. With December's verdicts mas won, and the recorded steps, which begin on
  the GHS stretch, gave a black picture.
- Whole image check at 8cabde5: 410 of 415 items the same. Four are the settings of the four saved targets (bracket "bolder", the new
  default), accepted. The fifth was the gap after a duration in the rehearsal's log (one digit more or less); the check ignores it now.
