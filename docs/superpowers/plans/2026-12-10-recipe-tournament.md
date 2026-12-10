# Recipe Tournament Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Behind `decisionMode: "tournament"`, choose the stretch recipe, judge the agent's finish and rank three finalists by side-by-side critic comparisons, and let the user pick the final image on an editor page. The picks are fed back to the critic as examples.

**Architecture:**
- **Pure decision code:** config, ranking, limits, the preference store and pick handling are small pure modules, unit-tested with `node --test`.
- **Side-by-side critic:** `agents/llm/pairwise-critic.mjs` spawns `claude -p` the way the existing critic does, runs every comparison in both orders, and caches by an order-independent key.
- **PixInsight work:** the recipe stage and the finalists are thin orchestration modules with injected stretch and critic functions, so they can be tested with a fake bridge.
- **Wiring:** the existing pipeline is wired in at three points: the prep stretch, gate 11 of the finish gates, and the export in `giga-run.mjs`.

**Tech Stack:** Node.js ESM (`.mjs`), `node:test`, PixInsight PJSR over the file bridge (V8, ES5-style snippets), `claude -p` for the critic, macOS `sips` for back-test renders, and the editor's raw `http` server.

**Spec:** `docs/superpowers/specs/2026-12-10-recipe-tournament-design.md`. Read it first. This plan argues from it.

## Global Constraints

- **Defaults unchanged.** With `decisionMode` absent or `"gates"`, behaviour stays identical: prompts (the existing goldens stay byte-identical), gates, prep and export.
- **The switch.** New behaviour only with `decisionMode: "tournament"`. The defaults are `recipes ["seti","ghs3","mas"]`, `finalists 3`, `bracket "bolder"`, `maxFinishRejections 2` and `maxAgentComparisons 6`.
- **Fallbacks.** Narrowband workflows, starless deliverables and `--base-run` warm starts fall back to `"gates"` with a printed warning.
- **Tournament mode implies `gatePolicy: "defects"`,** and the fixed-score critic gate never blocks in this mode (`criticPolicy` returns null).
- **The critic** runs as `claude -p` with `ANTHROPIC_API_KEY` stripped (Max subscription), using the model from `brief.models.critic` (default `opus`). Every comparison runs twice with the order swapped, and a disagreement is a tie.
- **PixInsight:** PJSR snippets are ES5 style (no `let`, `const`, arrows or template literals inside PJSR strings). Every PixInsight view a task creates is closed, including when an error occurs.
- **Preferences** live in `~/.pixinsight-mcp/preferences/`: `taste.md`, `picks.jsonl`, `runs.jsonl` and `thumbs/`.
- **Tests.** `npm test` passes. The baseline on 2026-12-10 is 445 tests, 443 passing, 2 skipped and 0 failing.
- **Tool-definition size.** `test/tool-definition-size.test.mjs` sits at 76489 of 76500 characters. Raise `MAX_GIGA_DEFINITIONS` only by the measured size of the `compare_with` addition, with a dated comment.
- **Cost.** No full pipeline run starts without the user's go-ahead in chat (Task 15).
- **Git.** Work on branch `feat/recipe-tournament`, commit after each task, and never push.

## Review Focus

1. **The critic fails mid-run.** This covers `claude` missing, a rate limit, a timeout or unparseable output. Expected: the run carries on. A failed comparison is a low-confidence tie with an `error` field, so the recipe stage falls back to the class default recipe, the finish check doesn't block, and the finalists rank with A first. Tests: Task 3 (`judge returns null`), Task 8 (`all ties -> default recipe`), Task 9 (`critic error never blocks finish`).
2. **One recipe's stretch throws.** For example GHS gets an implausible linear sky, or MAS isn't installed. Expected: that recipe is skipped and reported, and the others carry on. With one survivor there's no judging. With none, prep falls back to the classic single-stretch path. Test: Task 8.
3. **PixInsight windows leak when a step throws.** Expected: every clone the recipe stage or finalists created is closed. Tests: Task 8 and Task 10, with a fake bridge that records opened and closed view ids.
4. **The user picks twice, or picks the critic's choice after picking another.** Expected: `<target>_giga.*` always holds the latest pick, and `<target>_giga_critic.*` exists only while the pick differs from the critic's choice. Test: Task 11.
5. **The picker's image route is asked for a file not listed in a `finalists.json`.** This includes path traversal and unknown runs. Expected: a 404 and no file read. Test: Task 12.

---

### Task 0: Branch and commit the design

**Files:** `docs/superpowers/specs/2026-12-10-recipe-tournament-design.md`, `docs/superpowers/plans/2026-12-10-recipe-tournament.md`

- [ ] **Step 1:** `git checkout -b feat/recipe-tournament`
- [ ] **Step 2:** `git add docs/superpowers && git commit -m "Add the recipe tournament design and plan"`. Expected: one commit with two files. Leave `.claude/launch.json` uncommitted.

---

## Phase 1: the side-by-side critic (go/no-go before Phase 2)

### Task 1: Tournament config and ranking (pure)

**Files:**
- Create: `agents/llm/tournament.mjs`
- Test: `test/tournament.test.mjs`

**Interfaces:**
- Produces:
  - `RECIPE_NAMES = ['seti','ghs3','mas']`
  - `TOURNAMENT_DEFAULTS` (frozen; the values in Global Constraints)
  - `resolveDecisionMode(config, { narrowband=false, starless=false, warmStart=false } = {}) -> { mode: 'gates'|'tournament', tournament: object|null, warning: string|null }`. Throws `Error` for an unknown `decisionMode` value, an unknown recipe name, an empty recipe list, `finalists` other than 3, or a `bracket` other than `bolder`/`gentler`.
  - `rankRoundRobin(ids: string[], verdicts: {a:string,b:string,winner:string}[], tieBreakId: string) -> { ranking: string[], wins: Record<string,number>, winner: string }`. `winner` in a verdict is an id or `'tie'`.
  - `finishBlocked(verdict, baselineId) -> boolean`
  - `defaultRecipeFor(profileStretch) -> 'seti'|'ghs3'|'mas'`
  - `centreCropRect(w, h, { size=800, centre=null } = {}) -> { x0, y0, size }`

- [ ] **Step 1: Write the failing tests**

```js
test('absent or "gates" decisionMode keeps today', () => {
  assert.deepEqual(resolveDecisionMode({}), { mode: 'gates', tournament: null, warning: null });
  assert.equal(resolveDecisionMode({ decisionMode: 'gates' }).mode, 'gates');
});
test('tournament fills defaults and validates', () => {
  const r = resolveDecisionMode({ decisionMode: 'tournament' });
  assert.equal(r.mode, 'tournament');
  assert.deepEqual(r.tournament, { recipes: ['seti','ghs3','mas'], finalists: 3, bracket: 'bolder', maxFinishRejections: 2, maxAgentComparisons: 6 });
  assert.throws(() => resolveDecisionMode({ decisionMode: 'eye' }), /decisionMode/);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { recipes: ['ghs9'] } }), /recipe/);
  assert.throws(() => resolveDecisionMode({ decisionMode: 'tournament', tournament: { bracket: 'wild' } }), /bracket/);
});
test('narrowband, starless and warm start fall back with a warning', () => {
  for (const f of [{ narrowband: true }, { starless: true }, { warmStart: true }]) {
    const r = resolveDecisionMode({ decisionMode: 'tournament' }, f);
    assert.equal(r.mode, 'gates'); assert.match(r.warning, /tournament/);
  }
});
test('round robin: most wins, ties half, tieBreak then head-to-head', () => {
  const v = [{ a: 'seti', b: 'ghs3', winner: 'ghs3' }, { a: 'seti', b: 'mas', winner: 'tie' }, { a: 'ghs3', b: 'mas', winner: 'ghs3' }];
  assert.deepEqual(rankRoundRobin(['seti','ghs3','mas'], v, 'seti'), { ranking: ['ghs3','seti','mas'], wins: { seti: 0.5, ghs3: 2, mas: 0.5 }, winner: 'ghs3' });
  const allTie = [{ a: 'seti', b: 'ghs3', winner: 'tie' }, { a: 'seti', b: 'mas', winner: 'tie' }, { a: 'ghs3', b: 'mas', winner: 'tie' }];
  assert.equal(rankRoundRobin(['seti','ghs3','mas'], allTie, 'mas').winner, 'mas');
  assert.equal(rankRoundRobin(['seti'], [], 'seti').winner, 'seti');
});
test('finish blocks only when the baseline wins with medium or high confidence', () => {
  assert.equal(finishBlocked({ winner: 'baseline', confidence: 'high' }, 'baseline'), true);
  assert.equal(finishBlocked({ winner: 'baseline', confidence: 'low' }, 'baseline'), false);
  assert.equal(finishBlocked({ winner: 'tie', confidence: 'low', error: 'x' }, 'baseline'), false);
});
test('default recipe and crop rect', () => {
  assert.equal(defaultRecipeFor({ method: 'ghs2' }), 'ghs3'); assert.equal(defaultRecipeFor({ method: 'mas' }), 'mas'); assert.equal(defaultRecipeFor({}), 'seti');
  assert.deepEqual(centreCropRect(2062, 3690), { x0: 631, y0: 1445, size: 800 });
  assert.deepEqual(centreCropRect(2062, 3690, { centre: [2000, 10] }), { x0: 1262, y0: 0, size: 800 });
  assert.deepEqual(centreCropRect(500, 400), { x0: 50, y0: 0, size: 400 });
});
```

- [ ] **Step 2:** Run `node --test test/tournament.test.mjs`. Expected: FAIL, because the module isn't found.
- [ ] **Step 3: Implement `agents/llm/tournament.mjs`.**
  - **Ranking order:** sort by wins (descending); then `tieBreakId` first among equals; then the head-to-head winner; then input order.
  - **Crop rect:** clamp it inside the frame, with `size = min(size, w, h)`.
- [ ] **Step 4:** Run `node --test test/tournament.test.mjs`. Expected: PASS.
- [ ] **Step 5:** `git add agents/llm/tournament.mjs test/tournament.test.mjs && git commit -m "Add tournament config and round-robin ranking"`

### Task 2: Preference store (pure file code)

**Files:**
- Create: `agents/llm/preferences.mjs`
- Test: `test/preferences.test.mjs`

**Interfaces:**
- Produces:
  - `preferencesDir(home = os.homedir()) -> string`: `process.env.PIXINSIGHT_PREFS_DIR` when set, otherwise `<home>/.pixinsight-mcp/preferences`.
  - `readTaste(dir) -> string`: the contents of `taste.md`, or `''`.
  - `appendPickRecords(dir, records: object[])` and `readPicks(dir) -> object[]`: `picks.jsonl`.
  - `appendRunIndex(dir, { runId, target, classification, finalistsJson, ts })` and `listTournamentRuns(dir) -> entries` (newest first, latest entry per runId): `runs.jsonl`.
  - `thumbPathFor(dir, imagePath) -> string`: `<dir>/thumbs/<basename without extension>.jpg`.
  - `selectExamples({ dir, picks, approvedEntries, classification, maxImages=2, maxNotes=5 }) -> { images: {path, target, classification}[], notes: string[] }`

- [ ] **Step 1: Write the failing tests.** They use a temp dir via `fs.mkdtempSync`.

```js
test('taste is empty when absent and verbatim when present', () => {
  assert.equal(readTaste(dir), ''); fs.writeFileSync(path.join(dir, 'taste.md'), 'vivid\n'); assert.equal(readTaste(dir), 'vivid\n');
});
test('picks and run index round-trip; run index keeps the latest per run, newest first', () => {
  appendPickRecords(dir, [{ runId: 'r1' }, { runId: 'r1' }]); assert.equal(readPicks(dir).length, 2);
  appendRunIndex(dir, { runId: 'r1', ts: 1, finalistsJson: '/a' }); appendRunIndex(dir, { runId: 'r2', ts: 2, finalistsJson: '/b' });
  appendRunIndex(dir, { runId: 'r1', ts: 3, finalistsJson: '/c' });
  assert.deepEqual(listTournamentRuns(dir).map(r => [r.runId, r.finalistsJson]), [['r1', '/c'], ['r2', '/b']]);
});
test('PIXINSIGHT_PREFS_DIR overrides the folder', () => { process.env.PIXINSIGHT_PREFS_DIR = dir; assert.equal(preferencesDir(), dir); delete process.env.PIXINSIGHT_PREFS_DIR; });
test('examples: same class first, newest first, only approved entries with a thumb, capped', () => {
  // approvedEntries: 3 galaxy_spiral (2 with thumbs), 1 emission_nebula with thumb, 1 'superseded' with thumb
  const ex = selectExamples({ dir, picks, approvedEntries, classification: 'galaxy_spiral' });
  assert.equal(ex.images.length, 2);
  assert.ok(ex.images.every(i => i.classification === 'galaxy_spiral'));
  // picks: 7 records over 3 runs; the latest pick per (runId, over.label) wins; notes formatted as
  // 'M33 (galaxy_spiral): chose B (3-pass GHS) over A (gentler): too soft' and same class first
  assert.equal(ex.notes.length, 5);
  assert.match(ex.notes[0], /^M33 \(galaxy_spiral\): chose B/);
});
test('examples fall back to other classes when the class has none', ...);
```

- [ ] **Step 2:** Run `node --test test/preferences.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `agents/llm/preferences.mjs`.**
  - **Note format:** `${target} (${classification}): chose ${chosen.label} (${chosen.how}) over ${over.label} (${over.how})${note ? ': ' + note : ''}`.
  - **Approved entries:** usable when `verdict === 'approved'` and `fs.existsSync(thumbPathFor(dir, entry.path))`.
- [ ] **Step 4:** Run `node --test test/preferences.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Add the local preference store (taste, picks, run index, examples)"`

### Task 3: The side-by-side critic

**Files:**
- Modify: `agents/llm/aesthetic-critic.mjs`. Extract the subprocess part of `runJudge` (lines `runJudge` … `resolve(extractVerdict(resultText))`) into `spawnJudgeText`. `runJudge` keeps its behaviour by calling it and then `extractVerdict`.
- Create: `agents/llm/pairwise-critic.mjs`
- Test: `test/pairwise-critic.test.mjs`. `test/aesthetic-critic.test.mjs` must still pass unchanged.

**Interfaces:**
- Consumes: `selectExamples` and `readTaste` from Task 2; `critiqueContextFromBrief` from `aesthetic-critic.mjs`.
- Produces:
  - `spawnJudgeText(promptText, rubricText, { model='opus', maxTurns=3, log, baseDir }) -> Promise<string|null>`, in `aesthetic-critic.mjs`. It returns the judge's `result` text, appends usage to `<baseDir>/critiques/usage.jsonl` as today, and resolves null on a spawn error, a non-zero exit or `error_max_turns`.
  - **A candidate** is `{ id: string, overview: string, crop: string, rect: {x0,y0,size}|null }` (JPEG paths).
  - `PAIR_RUBRIC_VERSION = 1`
  - `buildCompareRubric({ taste='', exampleNotes=[], exampleImages=[], context={} }) -> string`
  - `parsePairVerdict(text) -> { winner: 'A'|'B'|'tie', confidence: 'low'|'medium'|'high', reasons: string[], flaws: { A: string[], B: string[] } } | null`
  - `combineSwapped(first, second) -> { winner: 'A'|'B'|'tie', confidence, reasons, flaws: {A,B}, agreed: boolean }`. Here `first` judged (X as A, Y as B) and `second` judged (Y as A, X as B); the result is in `first`'s labels.
  - `pairCacheKey(hashA, hashB, rubricText, model) -> string` (16 hex characters, order-independent).
  - `compareCandidates(X, Y, { baseDir, model, rubricText, exampleImages=[], judge=spawnJudgeText, log, label }) -> Promise<{ winner: X.id|Y.id|'tie', confidence, reasons, flaws: {[X.id]: string[], [Y.id]: string[]}, agreed, cached, error? }>`
  - `createRunComparator(brief, { baseDir, prefsDir=preferencesDir(), registry, log }) -> (X, Y, { label }) => Promise<Verdict>`. It resolves the taste, examples (by `brief.target.classification`), model (`brief.models?.critic || 'opus'`, the same source gate 11 uses today) and rubric once.
  - `aesthetic-critic.mjs` re-exports `compareCandidates` as `compareAesthetic`, the name the spec uses. The code lives in its own file because `aesthetic-critic.mjs` is the default mode's critic.

- [ ] **Step 1: Write the failing tests.** The judge is injected. No subprocess runs in tests.

```js
test('rubric: taste replaces owner-taste lines; deliverable lines kept', () => {
  const r = buildCompareRubric({ taste: 'Vivid, high contrast.', exampleNotes: ['M33 (galaxy_spiral): chose B over A: too soft'], context: { classification: 'galaxy_spiral', starless: false } });
  assert.match(r, /Vivid, high contrast\./); assert.match(r, /chose B over A/);
  assert.doesNotMatch(r, /photographic restraint|muted saturation is CORRECT/);
  assert.match(r, /"winner"/); assert.match(r, /"confidence"/);
  assert.match(buildCompareRubric({ context: { starless: true } }), /STARLESS/);
  assert.match(buildCompareRubric({}), /no examples/i);
});
test('parsePairVerdict accepts fenced JSON, rejects junk', () => {
  assert.deepEqual(parsePairVerdict('```json\n{"winner":"B","confidence":"high","reasons":["A sky crushed"],"flaws":{"A":["dark moat"],"B":[]}}\n```'),
    { winner: 'B', confidence: 'high', reasons: ['A sky crushed'], flaws: { A: ['dark moat'], B: [] } });
  assert.equal(parsePairVerdict('I prefer B'), null);
  assert.equal(parsePairVerdict('{"winner":"C","confidence":"high"}'), null);
});
test('swapped orders: agreement keeps the winner, disagreement is a tie', () => {
  const v = (winner, confidence = 'high') => ({ winner, confidence, reasons: [winner], flaws: { A: ['a'], B: ['b'] } });
  assert.equal(combineSwapped(v('A'), v('B')).winner, 'A');            // X won both times
  assert.equal(combineSwapped(v('A', 'high'), v('B', 'medium')).confidence, 'medium');
  const t = combineSwapped(v('A'), v('A'));                              // X then Y won: disagreement
  assert.equal(t.winner, 'tie'); assert.equal(t.agreed, false); assert.equal(t.confidence, 'low');
  assert.deepEqual(combineSwapped(v('A'), v('B')).flaws, { A: ['a', 'b'], B: ['b', 'a'] }); // flaws merged per candidate
});
test('cache key is order independent and model sensitive', () => {
  assert.equal(pairCacheKey('h1', 'h2', 'r', 'opus'), pairCacheKey('h2', 'h1', 'r', 'opus'));
  assert.notEqual(pairCacheKey('h1', 'h2', 'r', 'opus'), pairCacheKey('h1', 'h2', 'r', 'sonnet'));
});
test('compareCandidates runs the judge twice (swapped), caches, logs comparisons', async () => {
  // X/Y JPEGs written as small byte files in a temp baseDir; judge stub records image order and returns X-wins both times
  const r1 = await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge });
  assert.equal(r1.winner, X.id); assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].slice(0, 4), [X.overview, X.crop, Y.overview, Y.crop]);
  assert.deepEqual(calls[1].slice(0, 4), [Y.overview, Y.crop, X.overview, X.crop]);
  const r2 = await compareCandidates(Y, X, { baseDir, model: 'opus', rubricText: 'R', judge });
  assert.equal(r2.cached, true); assert.equal(r2.winner, X.id); assert.equal(calls.length, 2);
  assert.equal(readJsonl(path.join(baseDir, 'critiques', 'comparisons.jsonl')).length, 2);
});
test('judge returns null: low-confidence tie with error, never throws', async () => {
  const r = await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge: async () => null });
  assert.equal(r.winner, 'tie'); assert.equal(r.confidence, 'low'); assert.ok(r.error);
});
```

- [ ] **Step 2:** Run `node --test test/pairwise-critic.test.mjs test/aesthetic-critic.test.mjs`. Expected: the new file FAILs and the existing one passes.
- [ ] **Step 3: Implement `spawnJudgeText` (refactor only), then `agents/llm/pairwise-critic.mjs`.**
  - **Prompt text:** list the files in the order A overview, A 1:1 crop, B overview, B 1:1 crop, then `exampleImages` labelled "results this user approved". Ask the judge to Read each one.
  - **Rubric:** the eight axes of `buildCritiqueRubric` reworded as "which of the two is the better photograph". It asks for JSON `{"winner":"A"|"B"|"tie","confidence":"low"|"medium"|"high","reasons":[..],"flaws":{"A":[..],"B":[..]}}`. It keeps the lines that describe the deliverable: the starless line from `buildCritiqueRubric` when `context.starless` is set, the false-colour palette line when `context.narrowband` is set, and the classification line. It never includes the galaxy, reflection or owner-intent taste lines.
  - **Spawn:** `--max-turns 6` (6 reads).
  - **Cache:** `<baseDir>/critiques/pair-cache/<key>-v1.json`, where the key's image hashes are sha256 over `overview + crop` bytes.
  - **Comparison log:** each comparison, cached or not, is appended to `<baseDir>/critiques/comparisons.jsonl` as `{ ts, label, x: X.id, y: Y.id, model, ...verdict }`.
- [ ] **Step 4:** Run `node --test test/pairwise-critic.test.mjs test/aesthetic-critic.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Add the side-by-side critic with swapped-order judging"`

### Task 4: Rendering candidates

**Files:**
- Create: `agents/llm/candidate-render.mjs`
- Modify: `agents/llm/aesthetic-critic.mjs`. Export the existing `renderCritiqueJpeg` as `renderOverviewJpeg`, keeping the old internal name as an alias.
- Test: `test/candidate-render.test.mjs`

**Interfaces:**
- Consumes: `centreCropRect` (Task 1), `renderCropJpeg` (`vision.mjs`), `openXisfAs` (`prep-cache-util.mjs`).
- Produces:
  - `sipsOverviewArgs(input, out, maxDim) -> string[]` and `sipsCropArgs(input, out, rect) -> string[]` (pure).
  - `renderFromImageFile(file, outDir, id, { rect=null, maxDim=1500 }) -> Candidate`: reads the size with `sips -g pixelWidth -g pixelHeight`, and uses `centreCropRect` when `rect` is null.
  - `renderFromView(ctx, viewId, outDir, id, { rect=null, maxDim=1500 }) -> Promise<Candidate>`
  - `renderFromXisf(ctx, xisfPath, outDir, id, opts) -> Promise<Candidate>`: opens the file as a temporary view `__cand_<n>`, renders it, and closes it in `finally`.

- [ ] **Step 1: Write the failing tests.**

```js
test('sips args', () => {
  assert.deepEqual(sipsOverviewArgs('/i.png', '/o.jpg', 1500), ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1500', '/i.png', '--out', '/o.jpg']);
  assert.deepEqual(sipsCropArgs('/i.png', '/o.jpg', { x0: 631, y0: 1445, size: 800 }), ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-c', '800', '800', '--cropOffset', '1445', '631', '/i.png', '--out', '/o.jpg']);
});
test('renderFromXisf closes its temporary view even when rendering throws', async () => {
  // fake ctx: send('open_image') adds a view; pjsr throws on the render call; listImages/pjsr record forceClose of __cand_*
  await assert.rejects(renderFromXisf(fakeCtx, '/x.xisf', tmp, 'A'));
  assert.deepEqual(fakeCtx.openIds(), []);
});
test('renderFromImageFile on a real PNG (macOS only)', { skip: process.platform !== 'darwin' }, () => {
  // write a 64x48 PNG with sips from a generated BMP buffer; expect overview + crop JPEGs to exist, rect within bounds
});
```

- [ ] **Step 2:** Run `node --test test/candidate-render.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `agents/llm/candidate-render.mjs`.** Run sips with `execFileSync('sips', args)`. Before trusting the `-c ... --cropOffset` form, check it on this machine (`sips --help`).
- [ ] **Step 4:** Run `node --test test/candidate-render.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Render critic candidates from views, XISF files and image files"`

### Task 5: Back-test the critic, then STOP for the user

**Files:**
- Create: `agents/calibration/critic-pairs.json`, `scripts/backtest-critic.mjs`, `agents/llm/backtest-score.mjs`
- Test: `test/backtest-score.test.mjs`

**Interfaces:**
- Consumes: `renderFromImageFile` (Task 4), `compareCandidates` and `buildCompareRubric` (Task 3), `readTaste` and `selectExamples` (Task 2).
- Produces:
  - `scoreBacktest({ known: {better, worse, verdict}[], consistency: {set, agreed}[] }) -> { right, ties, wrong, wrongConfident, consistency: Record<set, number>, pass: boolean }`
  - **Pass rule:** `wrong === 0`, `right >= 6`, and every consistency set is at least 0.80. Consistency is the share of comparisons where both orders gave the same answer, ties included. The `right >= 6` floor is this plan's addition, so that a critic answering "tie" every time cannot pass.

**The fixture `agents/calibration/critic-pairs.json`.** Paths start with `~` and are expanded at runtime.
- **`known`:** the 8 M33 pairs in the spec's table (`~/AstroWork/NGC598/<folder>/M33_giga.png`, and `agentic_defects/M33_trial1.png` / `M33_trial2.png`).
- **`info`:** `~/AstroWork/NGC2239/agentic_rgb2/Rosette_final.jpg` against each `nbn/Rosette_NBN_{N1,N2,N2R1,N2R2,N3}_RGBstars.jpg`, with `note: "user leans halfway: bluer inner band and gentler reds of NBN"`.
- **`consistencyRuns`:**
  - `m33`: `run_2026-12-09_ddc6a5af`, `a566c3e8`, `e0e7d0d0`, `9e130da3`, `d406e720`, `7f845034`
  - `rosette`: `run_2026-12-09_34503882`, `3d86a3ae`, `5a2ef7d3`

  Images are the `giga_orchestrator/variant_*/preview.jpg` files, which are full resolution. Pairs are drawn with seed 20261210, `--consistency-pairs 10` per set.

- [ ] **Step 1: Write the failing tests** for `scoreBacktest`.

```js
test('all right passes; one wrong fails; all ties fail the floor; low consistency fails', () => {
  const k = (w) => Array.from({ length: 8 }, (_, i) => ({ better: `b${i}`, worse: `w${i}`, verdict: { winner: w === 'tie' ? 'tie' : (w === 'right' ? `b${i}` : `w${i}`), confidence: 'high' } }));
  const c = (x) => Array.from({ length: 10 }, (_, i) => ({ set: 'm33', agreed: i < x }));
  assert.equal(scoreBacktest({ known: k('right'), consistency: c(8) }).pass, true);
  assert.equal(scoreBacktest({ known: k('tie'), consistency: c(10) }).pass, false);
  const oneWrong = k('right'); oneWrong[0].verdict.winner = 'w0';
  assert.equal(scoreBacktest({ known: oneWrong, consistency: c(10) }).pass, false);
  assert.equal(scoreBacktest({ known: k('right'), consistency: c(7) }).pass, false);
});
```

- [ ] **Step 2:** Run `node --test test/backtest-score.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `agents/llm/backtest-score.mjs` and `scripts/backtest-critic.mjs`.**
  - **Flags:** `--model <opus|sonnet>` (repeatable), `--consistency-pairs N`, `--out <dir>` (default `~/.pixinsight-mcp/backtest/<timestamp>/`), and `--dry-run` (renders and prints the planned call count, with no judge calls).
  - **Rubric:** built with the real taste file and examples, via `buildCompareRubric`.
  - **Report:** writes `report.json` and `report.md`. Per model: the pass/fail table, every known and info verdict with reasons, consistency per set, judge calls, and tokens read from `usage.jsonl`.
- [ ] **Step 4:** Run `node --test test/backtest-score.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Run `node scripts/backtest-critic.mjs --dry-run --model sonnet --model opus`. Expected: all 7 M33 images, all 6 Rosette images and 20 consistency pairs render. The planned calls are (8 known + 5 info + 20 consistency) × 2 orders × 2 models = 132.
- [ ] **Step 6:** Commit: `git commit -m "Add the critic back-test against the user's known M33 preferences"`
- [ ] **Step 7:** Run `node scripts/backtest-critic.mjs --model sonnet --model opus` in the background (it takes long). Expected: `report.md` for each model.
- [ ] **Step 8: STOP. Report to the user:**
  - pass or fail per model;
  - tokens per comparison;
  - the Rosette reasons, and whether they name the bluer inner band and the reds.

  Phase 2 starts only on the user's go-ahead.
  - **If neither model passes:** revise the rubric wording or examples, re-run, and report again. If it still fails after one revision, stop and discuss with the user.
  - **If Sonnet passes:** the user decides whether `models.aesthetic_critic` should be Sonnet for tournament runs.

---

## Phase 2: the pipeline (after the go-ahead)

### Task 6: Mode switch and gate policy

**Files:**
- Modify: `agents/llm/gate-contract.mjs` (`criticPolicy`, `buildGateTable`'s aesthetic row)
- Modify: `agents/llm/giga-run.mjs`, at the `config.gatePolicy` block (currently lines 248-251). It must run before the brightness band (line ~263), so the band becomes advice and the export's sky nudge is skipped, as under `defects` today.
- Test: `test/tournament-mode.test.mjs`. `test/gate-policy.test.mjs` must still pass.

**Interfaces:**
- Consumes: `resolveDecisionMode` (Task 1).
- Produces, as brief fields used by later tasks:
  - `brief.decisionMode`: `'gates'|'tournament'`
  - `brief.tournament`: the resolved config
  - `brief.gatePolicy = 'defects'` whenever the mode is `tournament`
  - `isTournament(brief) -> boolean`, exported from `gate-contract.mjs`

- [ ] **Step 1: Write the failing tests.**

```js
test('tournament brief: defects policy, no score-based critic, aesthetic row is side by side', () => {
  const b = brief({ decisionMode: 'tournament', gatePolicy: 'defects', tournament: TOURNAMENT_DEFAULTS });
  assert.equal(criticPolicy(b), null);
  const row = buildGateTable(b).find(r => r.gate === 'aesthetic');
  assert.equal(row.status, 'BLOCKING'); assert.match(row.predicateText, /side by side/); assert.match(row.relaxation, /2 finishes/);
  assert.equal(isTournament(b), true); assert.equal(isTournament(brief()), false);
});
```

- [ ] **Step 2:** Run `node --test test/tournament-mode.test.mjs test/gate-policy.test.mjs`. Expected: the new test FAILs.
- [ ] **Step 3: Implement the mode switch.**
  - **`gate-contract.mjs`:**
    - `isTournament(brief)`;
    - `criticPolicy` returns null when `isTournament`;
    - the aesthetic row in tournament mode reads `independent critic prefers this finish to prep's quick finish of the same recipe (side by side)` and `Tournament: blocks the first ${maxFinishRejections} finishes, then advice.`
  - **`giga-run.mjs`:**
    - call `resolveDecisionMode(config, { narrowband: !!brief.dataDescription?.narrowband, starless: !!brief.dataDescription?.starless, warmStart: !!opts.baseRun })`;
    - print the warning;
    - set the three brief fields before `store.saveBrief(brief)`;
    - print `Decision mode: tournament (recipes ...)`.
  - **Validation:** an invalid config exits with `CONFIG ERROR`, the same way `parseBrightnessNudge` does. So does `--core-specialist` (or `--post-pass-only`) in tournament mode: the spec leaves that combination out of v1.
- [ ] **Step 4:** Run `node --test test/tournament-mode.test.mjs test/gate-policy.test.mjs`, then `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Add decisionMode tournament: defects gates, side-by-side aesthetic row"`

### Task 7: Profile values as limits

**Files:**
- Create: `agents/llm/limits.mjs`
- Modify: `agents/ops/galaxy-finish.mjs`. `maskedGalaxyFinish(ctx, viewId, input, profileBlock, { capped, limits })`: when `limits` is set, apply `limitMaskedGalaxyParams` after `resolveMaskedGalaxyParams` and before `capMaskedGalaxyParams`, and return `limited` next to `capped`.
- Modify: `agents/llm/tools.mjs`, in the handlers for `masked_galaxy_finish` (pass `{ limits: isTournament(brief) }`), `multi_scale_enhance`, `run_hdrmt` and `adjust_levels`. In tournament mode only, apply the limit and prefix the result with `LIMITED (profile): ...`.
- Modify: `maskedGalaxyReportText` to print `limited` the same way it prints `capped`.
- Test: `test/limits.test.mjs`

**Interfaces:**
- Produces:
  - `resolveLimits(brief) -> { maskedGalaxy: object|null, lhe_amount: number|null, lhe_min_radius: number|null, hdrmt_layers: number|null, min_sky: number|null }`. It reads `brief.processingProfile.masked_galaxy` (after `profileOverrides`) and `brief.processingProfile.limits.{lhe_amount,lhe_min_radius,hdrmt_layers,min_sky}`.
  - `limitMaskedGalaxyParams(params, profileBlock) -> { params, limited: string[] }`
  - `limitMultiScale(input, limits) -> { input, limited }`
  - `limitHdrmt(input, limits) -> { input, limited }`
  - `predictLevelsSky(sky, shadows, midtones, highlights) -> number`
  - `levelsSkyRefusal(sky, input, limits) -> string|null`

**The limit rules** (only for values the profile sets):
- **LHE in `masked_galaxy_finish`:** at most as many passes as the profile lists. For pass i: amount ≤ the profile's, radius ≥ the profile's, slope ≤ the profile's.
- **`masked_galaxy_finish` numbers:** `hdrmt_layers`, `colour_contrast_local`, `colour_contrast_global` and `lane_warmth` each ≤ the profile's value.
- **`multi_scale_enhance`:** each `lhe_*_amount` ≤ `lhe_amount`. A scale whose radius is below `lhe_min_radius` gets amount 0. `hdrmt_layers` ≤ the limit.
- **`run_lhe`** (hidden and deprecated, but still callable): `amount` ≤ `lhe_amount`; a `radius` below `lhe_min_radius` is refused.
- **`run_hdrmt`:** `layers` ≤ the limit.
- **`adjust_levels`:** refuse when the predicted sky is below `min_sky`. The prediction is HT shadows, then highlights, then MTF midtones, applied to the measured sky.

- [ ] **Step 1: Write the failing tests.**

```js
const M33 = { gal_lo: 0.01, gal_hi: 0.1, gal_blur: 40, lhe: [[128, 0.2, 1.5], [256, 0.1, 1.4]] };
test('agentic_ghs3d override is limited to the profile', () => {
  const p = resolveMaskedGalaxyParams({ lhe: [[80, 0.36, 1.8], [180, 0.2, 1.5], [300, 0.1, 1.2]], hdrmt_layers: 8 }, M33);
  const { params, limited } = limitMaskedGalaxyParams(p, M33);
  assert.deepEqual(params.lhe, [[128, 0.2, 1.5], [256, 0.1, 1.4]]);
  assert.equal(params.hdrmt_layers, 8);                 // profile does not set it: unchanged (today's caps still apply later)
  assert.ok(limited.some(s => /lhe\[0\] radius 80->128/.test(s)));
});
test('no profile value, no limit', () => { assert.deepEqual(limitMaskedGalaxyParams(resolveMaskedGalaxyParams({}, {}), {}).limited, []); });
test('multi_scale and hdrmt limits', () => {
  const { input } = limitMultiScale({ lhe_fine_radius: 24, lhe_fine_amount: 0.3, lhe_large_radius: 100, lhe_large_amount: 0.4, hdrmt_layers: 7 }, { lhe_amount: 0.25, lhe_min_radius: 96, hdrmt_layers: 5 });
  assert.equal(input.lhe_fine_amount, 0); assert.equal(input.lhe_large_amount, 0.25); assert.equal(input.hdrmt_layers, 5);
});
test('levels sky prediction and refusal', () => {
  assert.ok(Math.abs(predictLevelsSky(0.2, 0.1, 0.5, 1) - 0.1111) < 1e-3);
  assert.match(levelsSkyRefusal(0.2, { shadows: 0.12 }, { min_sky: 0.12 }), /REFUSED/);
  assert.equal(levelsSkyRefusal(0.2, { shadows: 0.12 }, { min_sky: null }), null);
});
```

- [ ] **Step 2:** Run `node --test test/limits.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `limits.mjs` and the handler hooks.** In gates mode the handlers stay byte-for-byte unchanged in behaviour (guard with `isTournament(brief)`).
- [ ] **Step 4:** Run `node --test test/limits.test.mjs test/galaxy-finish.test.mjs`, then `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Treat profile values as limits in tournament mode"`

### Task 8: The recipe stage in prep

**Files:**
- Create: `agents/llm/recipe-stage.mjs`
- Modify: `agents/llm/deterministic-prep.mjs`:
  - **The stretch block** (`if (profileStretch.method !== 'ghs2' ...` through the core-guard `else`, currently lines 1250-1274): in tournament mode, call `runRecipeStage` instead.
  - **NXT post-stretch** (lines 1276-1283): skip it when `result.tournament` is set, because each candidate already had it.
  - **The L stretch** (lines 1350-1364): use the winning recipe (rules below).
- Test: `test/recipe-stage.test.mjs`

**Interfaces:**
- Consumes: `rankRoundRobin`, `defaultRecipeFor` and `centreCropRect` (Task 1); `createRunComparator` (Task 3); `renderFromView` (Task 4); `TOOL_CATALOG.stretch_stars / check_star_layer_integrity / star_protected_blend` (`tools.mjs`); `ghsTwoPassStretch` and `GHS2_DEFAULTS` (`galaxy-finish.mjs`).
- Produces:
  - `GHS3_RECIPE_DEFAULTS = { D1: 4, b1: 7.5, HP1: 0.875, D2: 1.5, b2: 4, HP2: 0.85, D3: 0.75, b3: 2.5, HP3: 0.8, colour: 'luminance' }`
  - `ghs3Params(profileStretch) -> object`: `GHS3_RECIPE_DEFAULTS` overlaid by `profileStretch.ghs2`.
  - `runRecipeStage(ctx, { targetName, starsId, brief, recipes, outDir, stretchers: Record<name, (viewId) => Promise<object>>, postStretch: (viewId) => Promise<void>, compare: (X, Y, {label}) => Promise<Verdict>, defaultRecipe, log }) -> Promise<TournamentPrep>`
  - **`TournamentPrep`:** `{ winner, runnerUp|null, ranking, verdicts: {a,b,winner,confidence,reasons}[], failed: {recipe, error}[], cropRect, candidates: Record<name, { stretchedXisf, quickXisf, overview, crop, applied }> }`. When `runnerUp` is null, `candidates[winner]` is the only entry.
  - **`brief._tournament`** (set in Task 9 from `prepResult.tournament`): the same object plus `baselineId: 'baseline'`.

**The stage, in order:**
1. **Stars, once.** Clone `starsId` to `<t>__qs`, run `stretch_stars` and then `check_star_layer_integrity` on it, using a shallow copy of `brief`.
2. **Each recipe, in turn:**
   1. Clone `targetName` to `<t>__r_<name>` and run `stretchers[name]`, then `postStretch`.
   2. Save it to `<outDir>/<name>/stretched.xisf`.
   3. Clone that to `<t>__q_<name>` and run `star_protected_blend { target_id, stars_id: '<t>__qs', reduction: profile.stars.reduction_gamma }`. If the blend refuses, the quick finish stays starless and `applied.starsBlended = false`.
   4. Save it to `quick.xisf` and render the candidate with `renderFromView` using the run's `cropRect`. That's the image centre here, because the signal inventory that holds the subject centre is measured after the stretch.
   5. Close both views in `finally`. A stretcher that throws records `failed` and skips the recipe.
3. **Judging.**
   - With two or more survivors: compare every pair, label `recipe_<a>_<b>`.
   - `rankRoundRobin(survivors, verdicts, defaultRecipe)`.
   - With none: throw `RecipeStageEmpty` so prep falls back to the classic stretch.
4. **Hand-over.** Close `<t>__qs` and the linear `targetName`, open `candidates[winner].stretchedXisf` as `targetName`, and write `<outDir>/tournament.json`.

**The prep wiring:**
- **Stretchers:**
  - `seti`: `stretchWithCoreGuard` with today's arguments;
  - `ghs3`: `ghsTwoPassStretch(ctx, v, ghs3Params(profileStretch))`;
  - `mas`: `masStretch(ctx, v, { targetBackground: rgbTarget, ...(profileStretch.mas || {}) })`.
- **`postStretch`:** today's NXT post-stretch PJSR on the given view.
- **After the stage:** set `brief.processingProfile.stretch.method` to `'ghs2'` when `ghs3` won (and to `'seti'`/`'mas'` otherwise), so `maskedGalaxyEnabled` and the prompt behave as today. When `ghs3` wins on a class that isn't a galaxy and `masked_galaxy.enabled` isn't `true`, set `brief.processingProfile.masked_galaxy = { ...(it || {}), enabled: false }`.
- **L:** the winning recipe:
  - `ghs3` uses `ghsTwoPassStretch(ctx, 'FILTER_L', { ...ghs3Params(profileStretch), colour: 'channels' })`;
  - `mas` and `seti` use today's branches.
- **`noteApplied`:** `('Recipe tournament', targetName, { winner, ranking, failed })`.
- **The prep cache needs no change.** This departs from the spec, which asks for `decisionMode` and the recipes in the key. Only phase 1 (combine) is cached, so the stretch always runs fresh, and the critic cache prevents re-judging.

- [ ] **Step 1: Write the failing tests** with a fake bridge (records views; `pjsr` interprets clone/save/close/open markers), stub stretchers and a stub `compare`.

```js
test('ranks survivors with the default recipe as tie-break and hands the winner over', async () => {
  const r = await runRecipeStage(fake, { ...base, compare: preferGhs3 });
  assert.equal(r.winner, 'ghs3'); assert.equal(r.runnerUp, 'seti');
  assert.equal(r.verdicts.length, 3);
  assert.deepEqual(fake.openIds(), ['M33', 'M33_stars']);     // only the winner (as M33) and the linear stars remain
  assert.ok(fs.existsSync(path.join(outDir, 'tournament.json')));
});
test('all ties -> default recipe', async () => { assert.equal((await runRecipeStage(fake, { ...base, compare: allTie, defaultRecipe: 'mas' })).winner, 'mas'); });
test('a stretcher that throws is skipped and its clone closed', async () => {
  const r = await runRecipeStage(fake, { ...base, stretchers: { ...ok, mas: async () => { throw new Error('MAS not installed'); } } });
  assert.deepEqual(r.failed.map(f => f.recipe), ['mas']); assert.equal(fake.openIds().some(id => /__r_mas|__q_mas/.test(id)), false);
});
test('one survivor: no judging; none: RecipeStageEmpty', async () => {
  const one = await runRecipeStage(fake, { ...base, recipes: ['ghs3'], compare: mustNotBeCalled });
  assert.equal(one.winner, 'ghs3'); assert.equal(one.runnerUp, null); assert.deepEqual(one.verdicts, []);
  await assert.rejects(runRecipeStage(fake2, { ...base, stretchers: allThrow }), { name: 'RecipeStageEmpty' });
  assert.deepEqual(fake2.openIds(), ['M33', 'M33_stars']);   // linear views untouched, so the classic stretch can run
});
test('ghs3Params: user recipe defaults, profile ghs2 wins', () => {
  assert.equal(ghs3Params({}).D3, 0.75); assert.equal(ghs3Params({ ghs2: { D1: 3 } }).D1, 3);
});
```

- [ ] **Step 2:** Run `node --test test/recipe-stage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `recipe-stage.mjs` and the prep wiring.** Gates mode must keep taking exactly today's path. Check this with `git diff` on the stretch block: the old code moves inside the `else` unchanged.
- [ ] **Step 4:** Run `node --test test/recipe-stage.test.mjs`, then `npm test`. Expected: PASS, with the goldens unchanged.
- [ ] **Step 5:** Commit: `git commit -m "Recipe stage: stretch several ways in prep and keep the critic's pick"`

### Task 9: The agent stage (finish check, compare tool, prompt)

**Files:**
- Modify: `agents/llm/tools.mjs`:
  - **Gate 11** (currently lines 1234-1270): a tournament branch.
  - **`vision_aesthetic_critic`** (lines 1637-1663): a `compare_with` argument.
- Modify: `agents/llm/prompts/giga-orchestrator.mjs`. In tournament mode, `tournamentSection(brief)` replaces the `GATE POLICY: DEFECTS ONLY` block (line 302).
- Modify: `agents/llm/giga-run.mjs`:
  - after prep, `brief._tournament = { ...prepResult.tournament, baselineId: 'baseline' }` and `store.saveBrief(brief)`;
  - add the tournament summary to `initialText`;
  - print the stage result in `--prep-only`.
- Modify: `test/tool-definition-size.test.mjs`. Raise `MAX_GIGA_DEFINITIONS` by the measured increase, with a comment `+compare_with 2026-12-10`.
- Test: `test/tournament-agent.test.mjs`; `test/prompt-render.test.mjs` (a new golden).

**Interfaces:**
- Consumes: `createRunComparator` (Task 3), `renderFromView` and `renderFromXisf` (Task 4), `finishBlocked` (Task 1), `brief._tournament` (Task 8).
- Produces:
  - `tournamentFinishCheck(ctx, store, brief, viewId, { finishCall, compare }) -> Promise<{ verdict, block: boolean, message: string }>`, exported from `tools.mjs`.
  - `brief._tournamentRejections: number`
  - `brief._tournamentComparisons: number`

**The rules:**
- **The crop region.** From the agent stage on, every render uses `cropRect = centreCropRect(w, h, { centre: brief._inventory?.centre })`: the subject centre when prep measured one, otherwise the image centre (the spec's region rule). Store it as `brief._tournament.agentCropRect`. Finalists use the same rect for their core crop.
- **The finish check.**
  - **Baseline:** the candidate rendered from the view, compared with the `baseline`, which is `candidates[winner]`'s quick finish (re-rendered from `quickXisf` when its `rect` differs from the view's).
  - **When it blocks:** only when `finishCall` is set, `finishBlocked(verdict, 'baseline')` holds and `_tournamentRejections < maxFinishRejections`. Each block increments the counter.
  - **Wording of a block:** `TOURNAMENT: the critic prefers prep's quick finish (<recipe>) to this image (<confidence>). Reasons: ... Fix these, re-save, finish again (rejection n of max).`
  - **Otherwise:** a warning with the verdict.
  - **Errors:** a critic error is a warning. `run_quality_gates` dry runs never block or count.
- **`compare_with`** takes `'baseline'` or a `variant_id` (rendered with `renderFromXisf` from its `xisfPath`).
  - **Outside tournament mode:** the error `compare_with needs decisionMode tournament`.
  - **Over the cap:** `REFUSED: ${max} comparisons used`.
  - **Output:** `SIDE BY SIDE: <winner> (<confidence>)`, the reasons and the flaws of each side.
- **`tournamentSection(brief)`:** exactly this text, with the bracketed parts filled in:

```
### DECISION MODE: TOURNAMENT (this run)
Prep stretched this image ${n} ways (${recipes}) and an independent critic compared them side by side: ${winner} won (${verdict lines, one per pair, with the main reason}). You start from the ${winner} stretch.
- Your job is to beat prep's quick finish of this stretch (the same image with only noise reduction and the stars). At finish the critic compares your image with it side by side; if it prefers the quick finish it rejects your finish with its reasons (at most ${maxFinishRejections} times).
- Only defect gates block (clipping, grain, gradients, bloated or erased stars, garish saturation, mask edges). Look gates are advice.
- Profile values are LIMITS in this mode: tools refuse or clamp settings beyond them and say so. Do not fight a limit; change the approach.
- Do not redo the global stretch unless the critic says the image is dim or flat.
- Check yourself with vision_aesthetic_critic compare_with="baseline" (or a variant_id); you have ${maxAgentComparisons} comparisons.
- Your finish is one of three finalists the user chooses from, with the runner-up recipe (${runnerUp}) and a ${bracket} version of your image, so commit to a clear look rather than a compromise.
```

- [ ] **Step 1: Write the failing tests** (stub `compare`, fake bridge).

```js
test('finish check blocks a medium/high baseline win only at finish and only twice', async () => {
  const compare = async (X, Y) => ({ winner: 'baseline', confidence: 'high', reasons: ['disc crunchy'], flaws: {} });
  const blocks = [];
  for (let i = 0; i < 3; i++) blocks.push((await tournamentFinishCheck(fake, store, brief, 'M33', { finishCall: true, compare })).block);
  assert.deepEqual(blocks, [true, true, false]); assert.equal(brief._tournamentRejections, 2);
  const low = await tournamentFinishCheck(fake, store, freshBrief(), 'M33', { finishCall: true, compare: async () => ({ winner: 'baseline', confidence: 'low', reasons: [], flaws: {} }) });
  assert.equal(low.block, false);
});
test('dry run (run_quality_gates) never blocks or counts', async () => { ... assert.equal(brief._tournamentRejections ?? 0, 0); });
test('critic error never blocks finish', async () => { ... assert.equal(r.block, false); assert.match(r.message, /advisory/i); });
test('compare_with outside tournament mode errors; over the cap refuses', async () => { ... });
test('tournament prompt section replaces the defects block; gates prompts unchanged', () => {
  const sp = buildGigaOrchestratorPrompt(tBrief, cfg);
  assert.match(sp, /DECISION MODE: TOURNAMENT/); assert.doesNotMatch(sp, /GATE POLICY: DEFECTS ONLY/);
});
```

  Add a golden `test/golden/prompt-M33-tournament.txt`, written on the first run and regenerated deliberately with `UPDATE_GOLDEN=1`. It follows the pattern of the PACMAN golden in `test/prompt-render.test.mjs`, and its brief is built from `NGC598_ghs3d.json`'s profile overrides with `decisionMode: 'tournament'`.
- [ ] **Step 2:** Run `node --test test/tournament-agent.test.mjs test/prompt-render.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement it.** Keep the `compare_with` description under 120 characters, then measure the tool-definition size and raise the ceiling by exactly that.
- [ ] **Step 4:** `npm test`. Expected: PASS, with the existing goldens byte-identical.
- [ ] **Step 5:** Commit: `git commit -m "Tournament finish check, compare_with and prompt section"`

### Task 10: Finalists and the export

**Files:**
- Create: `agents/llm/finalists.mjs`
- Modify: `agents/llm/giga-run.mjs`:
  - **Before the export `try`** (currently line ~786): in tournament mode, call `buildFinalists`.
  - **The export:** open `exportPath = fin?.criticPick.xisf ?? finalSelection.variant_path`.
  - **After the export:** `appendRunIndex(preferencesDir(), { runId, target, classification, finalistsJson, ts })`.
- Test: `test/finalists.test.mjs`

**Interfaces:**
- Consumes: `rankRoundRobin` (Task 1), `thumbPathFor` (Task 2), `renderFromXisf` (Task 4), `evaluateFinishGates` with `{ mode: 'run', aesthetic: false, reference: false }`, and `brief._tournament` (Task 8).
- Produces:
  - `BRACKET_CURVES = { bolder: { K: [[0,0],[0.25,0.22],[0.5,0.5],[0.75,0.79],[1,1]], S: [[0,0],[0.5,0.58],[1,1]] }, gentler: { K: [[0,0],[0.25,0.28],[0.5,0.5],[0.75,0.72],[1,1]], S: [[0,0],[0.5,0.44],[1,1]] } }`
  - `buildFinalists(ctx, { store, brief, finalSelection, outputDir, targetName, compare, evaluateDefects, prefsDir, log }) -> Promise<{ finalistsJson, criticPick: { label, xisf, png }, finalists }>`
  - `finalistsRecord({ runId, target, classification, finalists, verdicts, ranking }) -> object` (pure): the `finalists.json` content.
  - **Each finalist:** `{ label: 'A'|'B'|'C', how: string, xisf, png, jpg: { full, core, edge }, thumb, defects: string[] }`

**The rules:**
- **The three finalists:**
  - A = `finalSelection.variant_path`, `how: 'agent finish (<recipe>)'`.
  - B = the runner-up's `quickXisf`, `how: 'quick finish (<runnerUp>)'`. When there's no runner-up, B is the winner's quick finish.
  - C = A with `BRACKET_CURVES[bracket]` applied (K, then S) in PJSR on a clone. If `evaluateDefects` reports `burn_clip` or `saturation` failures for the bolder version, use `gentler` instead. `how` is `'bolder version of A'` or `'gentler version of A'`.
- **Defects:** run on every finalist and record them, without removing any.
- **Ranking:** compare the 3 pairs (label `finalist_<x>_<y>`), then `rankRoundRobin(['A','B','C'], verdicts, 'A')`.
- **Files written to `outputDir`:**
  - `<target>_finalist_<L>.xisf` and `.png`;
  - the JPEGs `<target>_finalist_<L>_{full,core,edge}.jpg` (full at 1500 px; core at the run's crop rect; edge as an 800 px crop at the frame's top-left quarter centre);
  - the thumb at `thumbPathFor(prefsDir, xisf)` (800 px);
  - `<target>_finalists.json`.
- **Clean-up:** every opened view is closed in `finally`.

- [ ] **Step 1: Write the failing tests** (fake bridge, stub compare and evaluateDefects).

```js
test('three finalists, critic pick by round robin, JSON record', async () => {
  const fin = await buildFinalists(fake, { ...base, compare: preferB, evaluateDefects: async () => [] });
  const rec = JSON.parse(fs.readFileSync(fin.finalistsJson, 'utf8'));
  assert.deepEqual(rec.finalists.map(f => f.label), ['A','B','C']); assert.equal(fin.criticPick.label, 'B');
  assert.equal(rec.verdicts.length, 3); assert.equal(rec.criticPick, 'B');
  assert.match(rec.finalists[1].how, /^quick finish \(seti\)$/); assert.match(rec.finalists[2].how, /^bolder version of A$/);
  for (const f of rec.finalists) for (const k of ['full', 'core', 'edge']) assert.ok(fs.existsSync(f.jpg[k]), `${f.label} ${k}`);
});
test('bolder bracket that clips falls back to gentler', async () => { ... assert.equal(fin.finalists[2].how, 'gentler version of A'); });
test('no runner-up: B is the winner quick finish', async () => { ... });
test('views closed when a render throws', async () => { ... assert.deepEqual(fake.openIds(), []); });
```

- [ ] **Step 2:** Run `node --test test/finalists.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `finalists.mjs` and the `giga-run` wiring.** In gates mode the export code path is unchanged.
- [ ] **Step 4:** Run `node --test test/finalists.test.mjs`, then `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Build three finalists and export the critic's pick"`

### Task 11: Approve and pick

**Files:**
- Create: `agents/llm/approve.mjs`. Move the body of `approveExport` from `giga-run.mjs` (currently lines 998-1028) here. `approveExport` becomes a thin wrapper that calls `approveImage` and then `repointChampions`.
- Create: `agents/llm/pick.mjs` (`applyPick` plus the command line)
- Test: `test/pick.test.mjs`

**Interfaces:**
- Consumes: `appendPickRecords` and `thumbPathFor` (Task 2); `finalistsRecord`'s shape (Task 10).
- Produces:
  - `approveImage({ classification, targetName, runId, xisfPath, variantPath, narrowband, starless, registryPath, approvedDir, thumbSrc=null, prefsDir }) -> { dest, entry }`: the registry entry has the same fields as today, and `thumbSrc` is copied to `thumbPathFor(prefsDir, dest)`.
  - `applyPick({ finalistsJson, pick, note='', approve=false, prefsDir, registryPath, approvedDir, now=new Date() }) -> { exported: string, criticCopy: string|null, records: number, approved: string|null }`
  - **Command line:** `node agents/llm/pick.mjs --run <runId> --pick <A|B|C> [--note "..."] [--approve]`. It finds `finalistsJson` through `listTournamentRuns`.

**The rules:**
- **Validation:** the pick must be one of the labels in the record.
- **Records:** one per other finalist, `{ ts, runId, target, classification, chosen: {label, how, path: xisf}, over: {label, how, path: xisf}, note, criticPick }`.
- **The export:** `<target>_giga.{xisf,png}` = a copy of the chosen finalist's files. When `pick !== criticPick`, write `<target>_giga_critic.{xisf,png}` (copies of the critic's finalist). When they're equal, remove any `_giga_critic.*`.
- **Write-back:** `userPick: { label, note, ts }` is written into `finalists.json`.
- **Approval:** `approve` calls `approveImage` with the chosen finalist's XISF and its thumb.

- [ ] **Step 1: Write the failing tests** (temp dirs, fake files).

```js
test('picking a non-critic finalist replaces the export and keeps the critic copy', () => {
  // finalists.json with criticPick 'B'; files A/B/C hold the bytes 'a'/'b'/'c'; <out>/M33_giga.* holds 'b'
  const r = applyPick({ finalistsJson, pick: 'A', note: 'B too soft', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'a'); assert.equal(read(`${out}/M33_giga_critic.xisf`), 'b');
  assert.equal(r.records, 2); assert.equal(JSON.parse(read(finalistsJson)).userPick.label, 'A');
});
test('picking twice: latest pick wins; picking the critic choice removes the critic copy', () => {
  applyPick({ finalistsJson, pick: 'C', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'c');
  applyPick({ finalistsJson, pick: 'B', prefsDir, registryPath, approvedDir });
  assert.equal(read(`${out}/M33_giga.xisf`), 'b'); assert.equal(fs.existsSync(`${out}/M33_giga_critic.xisf`), false);
});
test('records one preference per losing finalist with the note', () => { ... assert.equal(readPicks(prefsDir).length, 2); });
test('approve registers the pick and copies its thumb', () => { ... });
test('unknown label throws, nothing written', () => { ... });
test('approveExport behaviour unchanged (same registry entry fields as before the move)', () => { ... });
```

- [ ] **Step 2:** Run `node --test test/pick.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run `node --test test/pick.test.mjs`, then `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Record the user's pick, swap the export, approve from finalists"`

### Task 12: The picker page

**Files:**
- Create: `editor/finalists-api.mjs` (pure route logic), `editor/finalists.html`
- Modify: `editor/server.mjs`. Add the routes before the 404 fallback: `GET /finalists`, `GET /api/finalists`, `GET /api/finalists/image`, `POST /api/finalists/pick`.
- Test: `test/finalists-api.test.mjs`

**Interfaces:**
- Consumes: `listTournamentRuns` (Task 2), `applyPick` (Task 11).
- Produces:
  - `listRuns(prefsDir) -> { runId, target, classification, ts, finalists: [{label, how, defects}], criticPick, userPick, reasons }[]`
  - `resolveImage(prefsDir, runId, label, kind) -> string|null`. `kind` is one of `full|core|edge`, and the result is only a path listed in that run's `finalists.json`.
  - `submitPick(prefsDir, body, deps) -> { status, json }`

**The page** (as sketched in the spec):
- the run selector (newest first) and the critic's pick marked with a star;
- three cards, each with its `how` text and defect warnings;
- buttons for full / 1:1 core / 1:1 edge;
- a flick between two chosen finalists (click or space bar);
- the critic's verdict lines;
- the pick radio, the note field, the "also approve" checkbox and a Submit button. Submitting shows what changed.

No external assets.

- [ ] **Step 1: Write the failing tests.**

```js
test('image route serves only files listed in finalists.json', () => {
  assert.equal(resolveImage(prefsDir, 'run_x', 'A', 'full'), fin.finalists[0].jpg.full);
  assert.equal(resolveImage(prefsDir, 'run_x', 'A', '../../etc/passwd'), null);
  assert.equal(resolveImage(prefsDir, 'run_nope', 'A', 'full'), null);
  assert.equal(resolveImage(prefsDir, 'run_x', 'Z', 'full'), null);
});
test('submitPick validates and calls applyPick', () => { ... assert.equal(r.status, 400) for a bad label; 200 and applyPick called once for a good one });
```

- [ ] **Step 2:** Run `node --test test/finalists-api.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement the API, the routes and the page.
- [ ] **Step 4:** Run `node --test test/finalists-api.test.mjs`, then `npm test`. Expected: PASS.
- [ ] **Step 5: Verify in the browser pane.**
  1. Add a `.claude/launch.json` entry `editor` (`node editor/server.mjs`, port 3847).
  2. Write a fixture `finalists.json` plus JPEGs into a temp `prefsDir`, using the three M33 PNGs from `agentic_ghs3`, `agentic_ghs3b` and `agentic_ghs3d`. Start the editor with `PIXINSIGHT_PREFS_DIR` pointing at it (the API reads that environment variable first, else `preferencesDir()`).
  3. Open `/finalists`, click through full, core, edge and flick, and submit a pick.
  4. Check that `picks.jsonl` gains 2 records. Take a screenshot for the user.
- [ ] **Step 6:** Commit: `git commit -m "Add the finalists picker page to the editor"`

### Task 13: Thumbnails for approved images and the taste file

**Files:**
- Create: `scripts/render-approved-thumbs.mjs`
- Modify: none in the code paths. The taste file is written outside the repo.

- [ ] **Step 1: Write `scripts/render-approved-thumbs.mjs`.**
  - It renders an 800 px JPEG with `renderFromXisf` for each `verdict: 'approved'` registry entry whose file exists and whose `thumbPathFor` file is missing. It needs PixInsight.
  - `--dry-run` lists what it would render.
  - Expected from `--dry-run`: 19 or fewer entries listed (the approved ones that exist locally).
- [ ] **Step 2:** With PixInsight running (`scripts/pi-relaunch.sh --kill` if the RC-Astro module is needed elsewhere; it isn't needed here), run it. Expected: one thumb per listed entry in `~/.pixinsight-mcp/preferences/thumbs/`.
- [ ] **Step 3:** Write `~/.pixinsight-mcp/preferences/taste.md` with the three seed lines from the spec's section 6. The user approved them with the design.
- [ ] **Step 4:** Commit the script: `git commit -m "Render thumbnails of approved images for critic examples"`

### Task 14: Documentation

**Files:**
- Modify: `.claude/skills/pixinsight-pipeline/SKILL.md`. Add rows to the tuning table for `decisionMode`, `tournament.recipes`, `tournament.bracket`, limits (`profile.limits.*`) and the picker (`node editor/server.mjs` → `/finalists`, or `agents/llm/pick.mjs`), plus a short "Recipe tournament" section on the order of the run.
- Modify: `.claude/skills/pixinsight-pipeline/reference/processing-knowledge.md`. Add the critic findings: absolute scores rank wrongly; side-by-side and swap rules; the back-test results from Task 5.
- Modify: `docs/architecture.md`. Add a "Decision modes" section: gates vs tournament, the data flow from prep recipes to the agent, the finalists, the pick and the preferences.

- [ ] **Step 1:** Write the three updates with the real numbers from Task 5 and Task 15.
- [ ] **Step 2:** `npm test`. Expected: PASS.
- [ ] **Step 3:** Commit: `git commit -m "Document the recipe tournament"`

### Task 15: Show it on M33 and a non-galaxy target (each run needs the user's go-ahead)

Every step that launches PixInsight work below is announced to the user first, with the expected critic calls, and starts only after the user says yes.

- [ ] **Step 1:** Write `~/AstroWork/NGC598/NGC598_tournament.json`.
  - **Base:** a copy of `NGC598_ghs3d.json` with `"decisionMode": "tournament"` and `outputDir` set to `~/AstroWork/NGC598/agentic_tournament`.
  - **`models.aesthetic_critic.model`:** `"opus"`, unless the user chose Sonnet after Task 5.
- [ ] **Step 2: Prep only (the user's go-ahead first).**
  - Run `node agents/llm/giga-run.mjs --config ~/AstroWork/NGC598/NGC598_tournament.json --prep-only` (PixInsight with the RC-Astro module: `scripts/pi-relaunch.sh --kill`).
  - Expected: three quick finishes in `<run>/prep/recipes/`, plus `tournament.json`.
  - Show the user the three quick finishes and the verdicts.
- [ ] **Step 3: The full M33 run (the user's go-ahead first),** with the same command without `--prep-only`, run in the background.
  - Expected: `M33_giga.*`, three `M33_finalist_*` files and `M33_finalists.json` in `agentic_tournament/`.
  - Open `/finalists` for the user to pick from.
  - Measure the ring brightness profile the way `iteration_04.md` does, and add an "iteration_05" note in the run's output folder.
- [ ] **Step 4: The non-galaxy target.** Ask the user which target (an emission nebula with an approved result, for example IC1805, is a natural choice), write its tournament config the same way, then do steps 2 and 3 for it.
- [ ] **Step 5:** `npm test`. Expected: PASS. Then update `processing-knowledge.md` and `SKILL.md` with what the runs showed (Task 14 files), and commit.
- [ ] **Step 6:** Use superpowers:finishing-a-development-branch to decide how to land `feat/recipe-tournament`.
