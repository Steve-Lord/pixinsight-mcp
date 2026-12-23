# Star charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every finished picture gets a labelled copy with a few well-chosen names, and every run a chart of its field and a "where in the sky" map.

**Architecture:** PixInsight turns its own object lists into pixel positions while the picture still has its coordinates
(`sky-objects.json` in the run folder). Node joins, chooses and places the names (pure, tested). PixInsight draws them on a
copy. In a run this is a step of its own after all pictures and the export are written (`agents/llm/run-names.mjs`), so an
error cannot touch a picture, for runs with and without AI alike.

**Tech Stack:** Node 22+ (ESM, `node --test`), PJSR on V8 through the bridge, PixInsight's SkyChartGenerator as a library.

**Spec:** `docs/superpowers/specs/2026-12-23-star-chart-design.md`

## Global Constraints

- At most 10 names on a picture, 25 when the field is wider than 10 degrees; the main object counts as one; `add` always gets in.
- A finished picture is never changed. Labelled copy: full-size JPEG `<picture>_names.jpg`. Charts: `<target>_<run>_chart.pdf`, `<target>_<run>_where.pdf`.
- After a pick: `<target>_giga_names.jpg`, `_giga_chart.pdf`, `_giga_where.pdf`; a copy that belongs to another version is removed.
- Config: `"names": false`, or `"names": { "max", "add", "skip" }`.
- Names never stop a run: one line in the log, the run ends normally.
- No tokens, no internet. PJSR snippets in ES5 style; pixel loops inside a function; strings through `JSON.stringify`.
- While the session "Speed up slow pixel loops" works: no PixInsight, nothing in the shared folder.

## Review Focus

- The agent cropped its picture (`crop_edges`): sizes no longer fit, so no names and a line that says so, never names at the wrong place. (Task 5)
- A run name that matches nothing, or an object that lies outside the picture: no main object, all names the same size. (Task 2)
- The same run picked twice, or a steered version without a labelled copy: the old copy must not stay. (Task 5)
- An older run on `/finalists` without labelled copies: the page works as before, the switch is off. (Task 6)
- `add` with an unknown name: the run says so and goes on. (Task 2)

---

### Task 1: One object, one name

**Files:** Create `agents/ops/sky-names.mjs`, `test/sky-names.test.mjs`, `test/fixtures/sky-names/{m33,rosette,m8,m31,m42,bubble,mosaic}.json`

**Interfaces — Produces:**
- `readEntries(sky)`; `sky = { width, height, scale, lists: { 'NGC-IC': { header, rows: [[line, x, y]] }, Messier, Caldwell } }`, scale in arcsec per pixel. Returns `[{ id, list, name, type, mag, d, x, y, refs }]`, `d` = diameter in pixels or 0, `mag` number or null.
- `joinEntries(entries, scale)` → `[{ no, name, ids, type, mag, d, x, y, messier }]`, `no` as shown (`M33`, `NGC 604`).

Fixtures hold the real rows of the fields (from the masters' plate solutions) and a small brightness grid of the finished picture.

- [x] Failing tests: M33 joins to 14 + 1 objects with `no: 'M33', name: 'Triangulum Galaxy'`; Rosette to a single object `NGC 2237`, `Rosette Nebula`, with all of NGC 2237/2238/2239/2244 in `ids`; M8 field: NGC 6523 and NGC 6533 are M8, NGC 6530 stays its own; M31, M32 and M110 stay three; the mosaic keeps the two Veil halves apart, `East Veil Nebula` and `West Veil Nebula`.
- [x] Implement; rules in the spec's "Choosing the names" 1–2. A nickname comes from Messier, then Caldwell, then NGC/IC, and ends at the first comma.
- [x] Tests pass; commit.

### Task 2: Which names

**Interfaces — Consumes:** `joinEntries`. **Produces:**
- `mainObject(objects, runName, { width, height })` → object or null.
- `chooseNames(objects, { runName, width, height, scale, options = {}, level })` → `{ main, chosen, unknown }`; `chosen` in order of importance, main first; `options = { max, add, skip }`; `level(x, y)` = brightness 0..1, exactly 0 outside a mosaic's picture; `unknown` = names from `add` not found in the field.

- [x] Failing tests: main object for the run names M33, Rosette, M8_Lagoon_Nebula, M31, M42, NGC7635; none for MilkyWay_Sgr_Aql_Cyg_Mosaic; M33: 10 names, first M33, NGC 604/595/592/588 among them; Rosette: 1; M31: M31, M110, M32, NGC 206; mosaic: at most 25, no main, M8 M16 M17 M20 M27 M57 among the chosen, none where `level` is 0; `max: 6`, `skip: ['IC 142']`, `add: ['IC 135']` (also written `IC135`), `add: ['M99']` in M33 → `unknown: ['M99']`.
- [x] Implement; order in the spec 3–6. Importance = Messier, then nickname, then NGC, then 2 per magnitude brighter than 14 and 8 per factor ten in size (the sketch's weights).
- [x] Tests pass; commit.

### Task 3: Where the names go

**Interfaces — Produces:** `placeNames({ main, chosen }, { width, height, measure, level })` → `{ labels, left }`;
label = `{ no, name, main, box: [x0, y0, x1, y1], lines: [{ text, size, bold, x, y }], ring: { x, y, r } | null, line: [x0, y0, x1, y1] | null }`,
`left` = numbers without a place; `measure(text, size, bold)` → width in pixels.

- [x] Failing tests on all seven fixtures: every chosen name placed (`left` empty, so M20 is on the mosaic); no two boxes overlap, no box touches another object's ring or leaves the picture; main box not within a tenth of the shorter side of the object's centre; rings only for objects smaller than 4.4 % of the shorter side; a line whenever there is no ring and the object is not the main one, and whenever the name was moved away; the same input gives the same places.
- [x] Implement: candidates near the object first (8 directions), then rings of positions further out up to a quarter of the shorter side; cost = brightness and unrest under the box + distance.
- [x] A throwaway picture from the placements in Python beside the sketches, looked at; commit.

### Task 4: Drawing, and the command

**Files:** Create `agents/ops/sky-names-draw.mjs`, `test/sky-names-draw.test.mjs`; modify `scripts/astro-tools.mjs`

**Interfaces — Produces:**
- `saveSkyObjects(ctx, viewId, file)` → `{ file, objects } | { reason }`; the file is `sky` of Task 1. When the three lists
  have nothing in the picture: rows of Sharpless, vdB, Barnard from ExtendedSources.
- `followCrop(ctx, viewId, file, box)` moves the objects by `box.x0, box.y0` and notes the new size; `skyFor(file, { width, height })` → sky, or `{ reason }`.
- `makePlan(ctx, { xisf, sky, runName, options })` → `{ width, height, labels, left, unknown, main }`: opens the picture, has PixInsight measure
  a coarse brightness grid and the letters' widths, then Tasks 1–3. `drawNames(ctx, { xisf, plan, jpg })` opens, draws on a bitmap, saves the JPEG, closes.
- `namesOptions(a)` in astro-tools; command `names --in --master --target --max --add --skip --force`.

- [ ] Failing tests with a stand-in ctx: a crop moves every object and drops those outside; sizes that do not fit give a reason and draw
  nothing; an error in PixInsight still closes the picture; options refuse a missing file, and an existing output without `--force`.
- [ ] Implement; with PixInsight: M33 command run, positions of NGC 604/588/592 within 5 px of the sketch; the picture's own file unchanged (fingerprint); commit.

### Task 5: In every run

**Files:** Create `agents/llm/run-names.mjs`, `test/run-names.test.mjs`; modify `agents/llm/deterministic-prep.mjs` (beside the Gaia stars),
`agents/llm/giga-run.mjs`, `agents/llm/run/without-ai.mjs`, `agents/llm/pick.mjs`, `agents/llm/steering-set.mjs`, `agents/llm/steer.mjs`

The names are a step of their own after the pictures are written (not inside `saveFinalist`): an error there cannot touch a picture.

**Interfaces — Produces:** `nameRun({ ctx, runDir, config, targetName, finalistsJson, exported, log, parts })`: names every finalist
(`jpg.names` in finalists.json), keeps the plan as `<runDir>/names.json`, makes the charts (`charts: { chart, where }`), and calls
`exportNames(base, { names, charts })`, which copies, and removes a labelled copy that belongs to another version.
`nameSteered({ ctx, runDir, xisf, jpg, log })` → file or null.

- [ ] Failing tests: names and charts in the record; an error leaves the record and the run whole; a pick copies, a pick without a copy removes the
  old one; settle on a steered version; `setAsidePrevious` takes the names along; `names: false`; a picture the agent cropped gets none.
- [ ] Implement; full suite green; commit.

### Task 6: The switch on the page

**Files:** Modify `editor/finalists.html`, `editor/steering-api.mjs`, `editor/finalists-api.mjs`; tests beside the existing ones

- [ ] Failing tests: `kinds` lists `names` only when the file exists; the image route serves it; the page has the switch, disabled when no picture has names.
- [ ] Implement; look at it in the browser with a real run; commit.

### Task 7: The charts

**Files:** Create `pjsr/star-chart.js`, `agents/ops/star-chart.mjs`, `test/star-chart.test.mjs`

**Interfaces — Produces:** `makeCharts({ master, title, faintest, base })` → `{ chart, where } | { reason }`.

- [ ] Find out with PixInsight first: does the chart tool work in a second instance while the run's own is open, and does it find the Gaia stars there? Else the charts are drawn before or after in the one that is open.
- [ ] Implement, title from the main object, faint limit from the faintest named object (IC 133 on M33's chart); commit.

### Task 8: Proof

- [ ] Same-image check: a tool case for the labelled copy; all other cases of the touched parts unchanged.
- [ ] A free `--no-ai` run on M33 and on one cropped target; the table's pictures made again with the command, looked at.
- [ ] Docs: SKILL.md, pjsr-gotchas.md, CLAUDE.md key commands; review of the whole branch; notes.
