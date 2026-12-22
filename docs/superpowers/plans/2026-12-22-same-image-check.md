# Same-image Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the
> user works without subagents). Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** One command that replays saved runs and every image tool through today's code and says, stage by stage, whether
the images are still the same as the recorded references.

**Architecture:** Pure modules read recorded runs, compare files and keep the reference list; they are unit-tested without
PixInsight. A session module owns one PixInsight, a throwaway settings folder and the time limits. A case runner turns each
case into named items (image or text). All imports from the processing code sit in `stack.mjs`.

**Tech Stack:** Node ESM, `node:test`, the existing file bridge, `readXisf` / `writePng` from `agents/ops/mosaic.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-22-same-image-check-design.md`

## Global Constraints

- No tolerance: same size, channels, every pixel value, and plate solution still present where the reference has one.
- No tokens: `PIX_CLAUDE_BIN` and `claude` on the path point to a stand-in that leaves a mark and fails; API keys removed.
- `HOME` is a throwaway folder before any `agents/` module loads. Only the bridge and GraXpert's models are linked in.
- Refuse to start when any PixInsight is open. Stop only the PixInsight the check started, by process id.
- 90 s per PixInsight command, 5 min per step. After a limit: restart, case "not checked", go on.
- Exit 0: everything with a reference ran and was identical. 1: any difference. 2: no difference, something not checked.
- References never overwritten by `--record`; `--accept` takes one item, needs `--why`, refuses when the code changed.
- Images in `~/.pixinsight-mcp/image-check/{inputs,references,results}/`. In git: `test/image-check/`.
- Never write to `~/.pixinsight-mcp/runs`, `~/AstroWork` or `preferences/`. Stop below 20 GB free.

## Review Focus

- A step that fails in both the reference and today (same error text): must show as its text, never as "same image".
- An item that is no longer produced, or a new one: a difference, not silence.
- A second run after an interrupted one: no leftover results, no leftover PixInsight, no leftover throwaway folder.
- `--only` with a misspelt name: an error that lists the names, not "all the same" with nothing run.
- A reference image missing on disk: the fingerprint in git still decides same or different; a difference is then told
  without its size and picture. (Changed while building; the first version said "not checked".)

---

### Task 1: Read a recorded run

**Files:** Create `scripts/image-check/record.mjs`; Test `test/image-check-record.test.mjs`

**Interfaces — Produces:**
- `readSteps(traceText, autosaves = []) -> [{ seq, tool, args } | { seq, save: n, stage, view }]`, where `autosaves` is
  `[{ n, view, ts }]`
- `planSteps(steps, views) -> [{ ...step, missing: string[] }]` (`missing` empty = runs)
- `recordedJudge(tournaments) -> async (X, Y) => verdict`
- `remap(value, pairs) -> value` (replaces path prefixes anywhere in a JSON value)

- [x] Failing tests: refused calls (`error` set) are dropped; `measure_*`, critics, `finish`, memory and list calls are
  dropped but `check_star_layer_integrity` stays; only `giga_orchestrator` rows count; a `save_variant` becomes
  `{ save: 7 }` from its result summary; an automatic save goes after the last step that started before its time stamp;
  without a star view the star blend and the saves built on its result are missing, and `restore_from_clone` from an intact
  clone makes the view usable again; the judge answers in either order and returns a low-confidence tie for a pair that was
  never judged.
- [x] Run `node --test test/image-check-record.test.mjs`; expected: fails, module not found.
- [x] Implement; run again; expected: pass. Commit.

### Task 2: Compare and picture

**Files:** Create `scripts/image-check/compare.mjs`; Test `test/image-check-compare.test.mjs`

**Interfaces — Produces:**
- `fingerprint(file) -> { sha, size: 'WxHxC', solved: boolean }` (pixel data only, so a new date in the header is no change)
- `comparePixels(refFile, nowFile) -> { same, reason?, max, mean, share, tiny }` (`tiny`: largest below 1/65535)
- `cleanText(text) -> string` (drops seconds, temporary paths and run folders; keeps every other number)
- `differencePicture(refFile, nowFile, png)` (reference | today | difference, at most 900 px high each)

- [x] Failing tests with small files from `writeXisf`: identical; one pixel off by 1e-7 is not the same and `tiny`; other
  size; other channel count; `cleanText` equal for "in 8.3 s" and "in 9.1 s" but not for medians 0.0342 and 0.0343; the
  picture is a PNG three panels wide.
- [x] Run, expect failure; implement; run, expect pass. Commit.

### Task 3: References, verdicts and exit code

**Files:** Create `scripts/image-check/references.mjs`; Test `test/image-check-references.test.mjs`

**Interfaces — Produces:**
- `judge(refs, caseId, produced, { files }) -> [{ id, verdict: 'same'|'different'|'not-checked'|'no-reference', ... }]`
- `exitCode(results) -> 0|1|2`, `reportLines(results) -> string[]`
- `recordItems(refs, caseId, produced, { commit, versions })` (skips items that have a reference)
- `acceptItem(refs, id, lastRun, { why, commit, dirty })` (throws with the reason when refused)
- `versionNote(refs, versions) -> string|null`

`refs` is `{ versions, commit, items: { '<case>:<item>': { kind, sha, size?, solved?, sameAsRun?, accepted?: [{ why, date, from }] } } }`.

- [x] Failing tests: each verdict; an item missing from today's run is `different` ("no longer made"); an item nobody
  recorded is `different` ("new") once its case has references; exit codes, including a difference together with something
  unchecked (1) and only known gaps (0); recording twice changes nothing; accept refuses without a reason, after a code
  change, and for an id that did not differ; the note names the version that changed; the report never says "same" for a
  case that did not run.
- [x] Run, expect failure; implement; run, expect pass. Commit.

### Task 4: The cases, and proof that no tool is forgotten

**Files:** Create `scripts/image-check/cases.mjs`, `test/image-check/cases/{rosette-rgb,rosette-hoo,m33,ic1805}.json`;
Test `test/image-check-cases.test.mjs`

**Interfaces — Produces:** `REPLAYS`, `MONO`, `TOOL_CASES`, `MEASURE_CASES`, `NOT_REPLAYED` (`{ tool: reason }`),
`uncovered(catalogueNames, replaySteps) -> string[]`, `selectCases(only) -> [...]` (throws on an unknown name).

- [x] Failing tests: `uncovered(Object.keys(TOOL_CATALOG), steps)` is empty; a made-up tool name is reported; every tool
  case names a tool that exists and gives its required arguments; the recorded step files contain no absolute paths;
  `selectCases('tools:run_abe')` gives one, `selectCases('tols')` throws and lists the names.
- [x] Write the step files from the copied runs with `readSteps`. Tool arguments come from the trial of 2026-12-22.
- [x] Run, expect pass. Commit.

### Task 5: A PixInsight of our own

**Files:** Create `scripts/image-check/session.mjs`, `scripts/image-check/stack.mjs`; Test `test/image-check-session.test.mjs`

**Interfaces — Produces:**
- `throwawayHome(realHome) -> { dir, env, agentWasCalled(), remove() }`
- `limited(ctx, { commandMs = 90000, onHang }) -> ctx` (every `pjsr` and `send` is limited; after a hang all calls fail at once)
- `openSession({ start, stop, isOpen, limits }) -> { ctx, step(fn), restart(), close() }`
- `stack.mjs` exports `loadStack()`: the tool catalogue, preparation, finalists, gates, brief and bridge functions

- [x] Failing tests with stand-in start/stop functions: refuses when a PixInsight is open; a command that never answers
  ends in `StepTimeout` naming the command and stops only the process id it started; a handler that swallows the time-out
  still marks the case as hung; the next case gets a fresh session; the stand-in agent leaves its mark; `close()` runs after
  an error; the throwaway folder holds no copy of the user's ledger.
- [x] Run, expect failure; implement; run, expect pass. Commit.

### Task 6: The judge can be replaced in preparation

**Files:** Modify `agents/llm/deterministic-prep.mjs` (recipe stage call), `agents/llm/narrowband-prep.mjs:418`; Test
`test/image-check-session.test.mjs` or the existing narrowband recipe test

**Interfaces — Produces:** `runDeterministicPrep(ctx, config, { ..., compare })`, handed on as
`runNbTournament(..., { deps: { compare } })`. Without it nothing changes.

- [x] Failing test: `runNarrowbandPrep`'s call hands `opts.compare` on (source-level check, as other prep tests do).
- [x] Implement; `npm test`; expected: all pass. Commit.

### Task 7: Run the cases, record and report

**Files:** Create `scripts/image-check/run-case.mjs`, `scripts/image-check/fixtures.mjs`, `scripts/image-check.mjs`

**Interfaces:** `runCase(session, stack, case, dirs) -> { items: [{ id, kind, file?, text? }], notChecked: [{ id, why }] }`

- [x] `fixtures.mjs` makes the crop, star layer, mask and mono channels once and never again; their fingerprints are kept.
- [x] Replays: settings, preparation, agent steps from saved start views, finalists. The star layer for the agent steps is
  the one preparation makes, copied to the inputs when the references are recorded.
- [x] Smoke test: `node scripts/image-check.mjs --record --only tools:run_abe,tools:run_curves` then the same without
  `--record`; expected: recorded, then "same", exit 0. Commit.

### Task 8: Record the references

- [x] `--record` for every case, compared with December's images where they exist. Expected: the matches listed in the spec.
- [x] A second full run. Expected: everything the same, exit 0. Anything else is investigated, not accepted.
- [x] Commit `test/image-check/references.json`.

### Task 9: Prove that it catches things

- [x] In a separate worktree, change one number in `shell_detail_enhance`. Expected: exactly the stages from its first use
  onward differ, in the runs that use it, and nothing else. Discard the worktree.
- [x] Make a step hang on purpose. Expected: that case "not checked", the next one runs, exit 2.
- [x] Open PixInsight by hand first. Expected: refuses, that PixInsight untouched.

### Task 10: Docs and review

- [x] `CLAUDE.md` key commands, `SKILL.md`, `reference/processing-knowledge.md` (when to run it, what to do after a
  PixInsight update), spec status. `npm test`. Self-review of the whole branch against the spec. Commit.
