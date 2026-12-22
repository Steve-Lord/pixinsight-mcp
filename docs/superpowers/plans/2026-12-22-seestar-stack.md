# Seestar Stack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command turns Seestar subs (or a hand-made WBPP master) into a colour master, Ha and OIII for LP data, and starter `giga-run` configs.

**Architecture:** `astro-tools seestar-stack` reads the subs' headers, launches PixInsight's own WBPP unattended in a work folder, judges the result from WBPP's log and files, then extracts Ha/OIII and writes configs and a report. Everything except the launch is plain Node with unit tests. `astro-tools dual-band` runs the extraction alone.

**Tech Stack:** Node ESM, `node --test`, PixInsight 1.9.6 (PJSR V8), WBPP 3.2.2. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-22-seestar-stack-design.md`

## Global Constraints

- Leak model: Ha = R; OIII = max(0, 0.7 (G - 0.36 R) + 0.3 (B - 0.28 R)). No rescaling.
- WBPP settings: `lightExposureTolerancePost=60`, `autoIntegrationMode=false`, drizzle 1x through a pipeline builder script.
- WBPP's exit code is never evidence of success.
- Exit codes: 0 done, 1 failed, 3 masters written but not plate-solved.
- Subs and `--master` files are only read. Only a PixInsight process this command started may be stopped.
- PixInsight is launched with its working folder set to the work folder.
- Free space needed: 200 MB per sub + 20 GB. No spaces in the output path.
- Test samples taken from real logs have personal paths replaced by `/data`.
- Work on branch `feat/seestar-stack`. No push.

## Review Focus

1. The same sub in two `--lights` folders: counted once (Task 1).
2. A truncated or unreadable `.fit`: skipped and named in the report, not a crash (Task 1).
3. Ctrl-C during the stack: the PixInsight we started is stopped (Task 2).
4. A `--master` with no `FILTER` header: a report that says why there is no config or extraction (Task 5).
5. A mono or already split master given to `dual-band`: a clear error, no output files (Task 4).

---

### Task 1: Read and group the subs

**Files:** Create `agents/ops/seestar-subs.mjs`; Test `test/seestar-subs.test.mjs`

**Interfaces — Produces:**
- `readFitsHeader(file) -> object` (port from `feat/colour-preprocessing:agents/preprocess/inventory.mjs`)
- `readSubs(folders: string[]) -> { subs: Sub[], skipped: {file, reason}[] }`, `Sub = { file, filter, exposure, width, height, ra, dec, creator, date }`
- `groupSubs(subs) -> { filter, subs, exposures: {seconds, count}[] }[]`, sorted by filter; throws on a bad group
- `needGB(n) -> number`; `linkSubs(subs, dir) -> Map<linkName, file>`

- [ ] **Step 1: Failing tests** (small FITS headers written to a temp folder by a helper)
  - `'groups by filter and counts exposures'`: 3 LP 30 s + 2 LP 60 s + 3 IRCUT -> 2 groups; LP exposures `[{seconds:30,count:3},{seconds:60,count:2}]`
  - `'the same sub in two folders counts once'`: same file name and `DATE-OBS` in two folders -> 1 sub, 1 skipped with reason `duplicate`
  - `'an unreadable sub is skipped and named'`: a 100-byte `.fit` -> in `skipped`, others kept
  - `'ignores files that are not .fit or .fits'`
  - `'refuses mixed sizes, fewer than 3 subs, and other cameras'`: three `assert.throws` with `/image size/`, `/at least 3/`, `/Seestar/`
  - `'needGB'`: `needGB(760) === 172`
  - `'links have no spaces or commas and point at the subs'`: source `Light_NGC 2244, a_30.0s.fit` -> link name matches `/^[\w.-]+$/`, `fs.realpathSync` equals the source
- [ ] **Step 2:** `node --test test/seestar-subs.test.mjs` -> FAIL (module not found)
- [ ] **Step 3: Implement.** Seestar means `CREATOR` starts with `ZWO Seestar`. Missing `FILTER` groups as `UNKNOWN`. Links are symlinks named `<4-digit index>_<cleaned name>`.
- [ ] **Step 4:** same command -> PASS
- [ ] **Step 5:** Commit `seestar-stack: read and group subs`

### Task 2: Launch PixInsight unattended

**Files:** Create `agents/ops/pi-launch.mjs`; Test `test/pi-launch.test.mjs`

**Interfaces — Produces:**
- `piArgs(script, params = {}) -> string[]`
- `runPixInsight({ script, params, cwd, limitMin, bin }) -> Promise<{ code, signal, timedOut, minutes, log }>`; `log` is `<cwd>/pixinsight-stdout.log`

- [ ] **Step 1: Failing tests** (`bin` is a small shell script in a temp folder)
  - `'builds the unattended command line'`: `piArgs('/a/W.js', {automationMode: true, dir: '/x y'})` deepEquals `['-n', '--automation-mode', '-r=/a/W.js,automationMode=true,dir=/x y', '--force-exit']`
  - `'refuses a comma in a value'`: throws `/comma/`
  - `'runs in the given folder and returns the exit code'`: the script prints `$PWD`; the log holds the real path of `cwd`
  - `'stops only its own process at the time limit'`: script `exec sleep 30`, `limitMin: 0.005` -> `timedOut === true` within 5 s
  - `'Ctrl-C stops the process it started'`: a child Node process calls `runPixInsight` on `exec sleep 30`; SIGINT to it; the sleep's pid is gone within 5 s
- [ ] **Step 2:** run -> FAIL
- [ ] **Step 3: Implement** with `spawn`; SIGTERM, then SIGKILL after 10 s; SIGINT/SIGTERM handlers removed when the child exits. Default `bin` is `/Applications/PixInsight/PixInsight.app/Contents/MacOS/PixInsight`, or `PIXINSIGHT_BIN`.
- [ ] **Step 4:** run -> PASS
- [ ] **Step 5:** Commit `seestar-stack: unattended PixInsight launcher`

### Task 3: WBPP settings and verdict

**Files:** Create `agents/ops/wbpp.mjs`, `test/fixtures/wbpp-clean.log` (trimmed from the 2026-12-22 trial); Test `test/wbpp.test.mjs`

**Interfaces — Consumes:** `runPixInsight`. **Produces:**
- `wbppParams({ subsDir, outDir, builder }) -> object`; `builderScript({ drizzle }) -> string`; `limitMinutes(n) -> number`
- `readWbppLog(text) -> { finished, notStarted, failed: string[], excluded: {file, reason}[], minutes }`
- `wbppVerdict({ log, masterDir, drizzle }) -> { ok, solved, reason, cropped, full }`
- `runWbpp({ subsDir, workDir, n, drizzle }) -> Promise<verdict & { log, logFile }>`

- [ ] **Step 1: Failing tests**
  - `'params carry the fixed settings'`: the values in Global Constraints, plus `usePipelineBuilderScript=true`
  - `'builder script turns drizzle on and fast integration off'`: parses under `vm.Script`; contains `enableDrizzle()` and `enableFastIntegration( false, true )`; with `drizzle: false` contains `disableDrizzle()`; always ends by calling `buildPipelineForLight()`
  - `'clean log'`: fixture -> `finished`, `failed` empty, 2 `excluded` with reasons matching `/weight below the minimum/` and `/excluded from the integration/`
  - `'failed plate solution is ok but not solved'`: fixture plus the line `*** Failed: Astrometric solution [Light frames, 2160x3840, LP]: 4 failed` -> `ok: true, solved: false`
  - `'any other failed step fails the run'`: `*** Failed: Drizzle integration [...]: 1 failed` -> `ok: false`, reason names the step
  - `'a missing drizzled master fails the run'`; `'a log with no execution summary fails the run'`; `'a run WBPP refused to start gives its reason'`
  - `'uses the full master when WBPP wrote no cropped one'`
  - `'limitMinutes'`: `limitMinutes(20) === 17`, `limitMinutes(760) === 91`
- [ ] **Step 2:** run -> FAIL
- [ ] **Step 3: Implement.** `limitMinutes(n) = 15 + 0.1 n`. Strip the leading `[timestamp] ` from log lines.
- [ ] **Step 4:** run -> PASS
- [ ] **Step 5:** Commit `seestar-stack: run WBPP and judge its result`

### Task 4: Dual-band extraction and the `dual-band` command

**Files:** Create `agents/ops/dual-band.mjs`; Modify `scripts/astro-tools.mjs` (usage, `case 'dual-band'`); Test `test/dual-band.test.mjs`

**Interfaces — Consumes:** `runPixInsight`, `readXisf` (mosaic.mjs). **Produces:**
- `LEAK = { g: 0.36, b: 0.28 }`; `oiiiExpression(leak) -> string`; `dualBandCode({ input, ha, oiii, leak, resultFile }) -> string`
- `measureLeak(img: {W,H,C,data}) -> { g, b } | null`; `leakWarning(measured, used) -> string | null`
- `dualBand({ input, outDir, name, leak, workDir }) -> Promise<{ ha, oiii, leak, measured, warning, solved }>`

- [ ] **Step 1: Failing tests**
  - `'expression is the documented formula'`: evaluated in JS for R 0.05, G 0.04, B 0.03 equals `0.7*(0.04-0.36*0.05)+0.3*(0.03-0.28*0.05)` to 1e-12, and 0 when that is negative
  - `'measures the leak on a synthetic Ha-only nebula'`: G = sky + 0.36 Ha, B = sky + 0.28 Ha -> within 0.01 of both
  - `'warns only beyond 25 %'`: `{g:0.37,b:0.28}` -> null; `{g:0.19,b:0.22}` -> string naming both channels' numbers
  - `'the PixInsight script refuses a mono image before writing'`: the code parses, and the colour check comes before the first save
- [ ] **Step 2:** run -> FAIL
- [ ] **Step 3: Implement.** The script opens the master, closes extra windows, uses PixelMath with `rescale = false`, copies keywords and the plate solution, saves 32-bit XISF, and writes a result file. No result file is an error. Leak check: 32 px block medians, sky = 5th percentile per channel, then the 10th percentile of G/R and B/R over the brightest 20 % of R blocks. A master Node cannot read (compressed) gives `measured: null`.
- [ ] **Step 4:** run -> PASS
- [ ] **Step 5: Real check.** Run `dual-band` on the December Rosette master into the scratchpad; compare with the December Ha and leak-fit OIII. Expected: max difference < 1e-6 for both, plate solution present.
- [ ] **Step 6:** Commit `astro-tools dual-band: Ha and OIII from a Seestar LP master`

### Task 5: Configs, report and the `seestar-stack` command

**Files:** Create `agents/ops/seestar-configs.mjs`, `agents/ops/seestar-stack.mjs`; Modify `scripts/astro-tools.mjs`; Test `test/seestar-stack.test.mjs`

**Interfaces — Consumes:** everything above, `cropSolve` (finish-tools.mjs). **Produces:**
- `rgbConfig({ name, filter, master, outDir, pixelScale, subsText }) -> object | null`; `hooConfig({ ..., ha, oiii, rgbConfigPath }) -> object`
- `seestarStack(opts, deps) -> Promise<{ groups: [...], exitCode }>`; `deps` = `{ runWbpp, dualBand, solve, freeGB, readMaster, log }` so tests run without PixInsight

- [ ] **Step 1: Failing tests** (fake `deps`)
  - `'LP configs match the December Rosette ones'`: `spcc` is `Seestar-LP-R/G/B`; HOO has `palette 'HOO'`, `starless true`, `narrowband {palette:'hoo', hooOWeight:1.0}`, `stars {rgbConfig, ref: ha}`; both `decisionMode 'tournament'`; `pixelScale` 2.25 for 2.9 um at 266.1 mm
  - `'IRCUT config uses the UVIRcut curves and has no HOO'`; `'an unknown filter gets a master but no config'`
  - `'writes the documented file set'`: LP run -> exactly the eight names in the spec
  - `'refuses existing outputs, low disk space, spaces in the path, and both or neither input'`; `'--force replaces existing outputs'`
  - `'dry run launches nothing and writes nothing'`
  - `'a failed stack keeps the work folder and exits 1'`; `'a good stack removes it; --keep-work keeps it'`
  - `'an unsolved master is solved through the watcher; if that fails, exit 3 with masters kept'`
  - `'--master leaves the file untouched and writes no RGB copy, full master or log'`
  - `'--master without FILTER: report says why, no config, no extraction'`
  - `'the report lists used, dropped and skipped subs by their original names'`
- [ ] **Step 2:** run -> FAIL
- [ ] **Step 3: Implement.** Work folder `<out>/.seestar-work/<filter>`; it is removed only if this run created it. Names are cleaned to `[A-Za-z0-9_-]`. The watcher is pinged with `list_open_images` (10 s), and an unanswered ping file is removed. The models block is the one in `NGC2239_tournament.json`.
- [ ] **Step 4:** run -> PASS; then `npm test` -> no failures
- [ ] **Step 5:** Commit `astro-tools seestar-stack: subs to masters and configs`

### Task 6: Trials on real data

- [ ] **Step 1:** 20 copied subs, PixInsight closed -> exit 0, eight files, plate solution present, stray files only in the work folder
- [ ] **Step 2:** the same with another PixInsight open but no watcher -> exit 3, masters present. Save the trimmed log as `test/fixtures/wbpp-unsolved.log` and point the matching Task 3 test at it.
- [ ] **Step 3:** the same with the watcher running -> solved there, exit 0
- [ ] **Step 4:** All 760 Rosette subs into a new folder under `~/AstroWork/NGC2239/` -> compare with the December master over the shared area: background noise relative to signal and star FWHM within 5 %. Make a side-by-side picture for the user.
- [ ] **Step 5:** Commit the sample log and any fixes, each with a test

### Task 7: Docs

**Files:** Modify `.claude/skills/pixinsight-pipeline/SKILL.md` (tool list, "Seestar subs to masters"), `reference/narrowband-sho.md`, `reference/pjsr-gotchas.md` (WBPP unattended), `scripts/calibrate-integrate.mjs:4` (outdated comment)

- [ ] **Step 1:** Write them with the measured results from Task 6; `narrowband-sho.md` keeps the reasoning and points to `dual-band` for the recipe
- [ ] **Step 2:** `npm test` -> no failures; commit `Docs: Seestar subs to masters`
