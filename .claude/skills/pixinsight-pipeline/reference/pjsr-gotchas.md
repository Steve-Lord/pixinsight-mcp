# PJSR Gotchas & Constraints

## PJSR runtime: V8 only (2026-10-29)
**Root cause of the 2026-10-28/29 crash series (10 PixInsight aborts, identical report: `EXC_BAD_ACCESS/SIGABRT`, fault `0xfff2000000000000`, stack `libmozjs-24.dylib FinalizeArenas -> _sigtramp -> __cxa_throw -> terminate`):** that stack is the garbage collector of the LEGACY SpiderMonkey 24 runtime. Since PI 1.9.4 PJSR runs on V8, but a script with no `#engine` directive still runs on the legacy engine (`#engine sm` default), which on macOS ARM64 is an obsolete interpreter-only build scheduled for removal (shipped docs: `/Applications/PixInsight/doc/docs/PJSR/PJSR.html`, sections 2.2 and 9). Our watcher had no directive, so EVERY bridge command ran on the legacy engine and any collection (explicit `gc()` or automatic) could abort PI. The earlier rules ("never gc()", warm-up, stride pixel loops) treated symptoms.

**Fix (pjsr/pixinsight-mcp-watcher.js, version `0.2.0-v8`):**
- Line 1 is `#engine v8`, then `CoreApplication.ensureMinimumVersion(1, 9, 5)`. Never add `#engine sm` anywhere; never remove the directive. The console banner must show `Engine: V8 <version> (JS 2025)` and `~/.pixinsight-mcp/bridge/watcher-state.json` reports `engine: "v8"` + `v8Version`. Launch procedure is unchanged (Script Editor, same file). The old file is archived (`docs/old-code.md`).
- Compat layer for command code sent from Node (ES5-style snippets keep working):
  - `v8CompatCode()` rewrites `/\b([A-Z]\w*)\.prototype\.([A-Z]\w*)/g` -> `$1.$2` before `eval`, because V8 moved process constants from `Process.prototype.X` to `Process.X` (116 such uses in agents/ and scripts/ keep working through this shim; new code should write `Process.CONST`).
  - Deprecated globals `processEvents`, `msleep`, `sleep`, `gc` are shadowed on `globalThis` by silent shims (`CoreApplication.processEvents()`, `System.msleep()`, `System.sleep()`, `gc` = no-op) so scripts do not spam deprecation warnings.
  - `searchDirectory(...)` -> `File.searchDirectory(...)`.
- Legacy `.jsh` includes were removed. The ImageSolver include chain sits behind `#define MCP_WITH_SOLVER` in the watcher (on; its paths come from `node scripts/setup-watcher.mjs`): that chain requires `SETTINGS_MODULE` (and `SOLVER_SETTINGS_MODULE`) to be `#define`d BEFORE the includes, otherwise the watcher fails to compile (that was the compile error seen when first porting).

**Verified live under V8 (2026-10-29):** smoke test (open 24 MP, stats, PixelMath with `.prototype.` constants, selectedRect block medians, `console.beginLog/endLog`, clone/close; `measureSubjectDetail` 509 ms vs ~1000 ms before) and the full gate back-test (`scripts/backtest-gates.mjs` on pacman_lift5 60 MP + ngc7023_best_of_both + ngc4490_giga_rejected) in ONE session, exit 0, no crash. That exact battery killed PI repeatedly on the legacy engine.

**V8 breaking-changes checklist for new PJSR code (from the shipped docs):**
- `gc()` is a deprecated no-op (shimmed).
- `Process.prototype.CONST` -> `Process.CONST` (rewritten by the watcher; write the new form). The rewrite works on the text, so a
  constant looked up by name, `Debayer.prototype[name]`, is not rewritten and is undefined ("signed integer value expected", 2027-01-01).
  Write the choices out: `{ RGGB: Debayer.prototype.RGGB, BGGR: ... }[name]`.
- `.jsh` header constants are enum statics now (`UndoFlag.NoSwapFile`, etc.).
- `VectorGraphics` removed. `ImageStatistics` removed: use `Image.median()`, `Image.MAD()`, `Image.stdDev()`, etc.
- `Image.forEachSample` / `Image.forEachPixel` removed: use `ImageIterator`.
- `ImageWindow.purge()` takes no boolean arguments.
- `View.viewById()` / `ImageWindow.previewById()` return `null` when missing; `View.window` / `View.image` are `null` for invalid views; `View.properties` is an empty array. (`ImageWindow.windowById()` still returns an object: check `.isNull`, see below.)
- `FileFormatInstance.open()` returns `[]` when no image.
- Constructor-function inheritance (`__base__`, prototype assignment) does not work: use ES classes (allowed inside the watcher file; command snippets stay ES5-style by convention, which V8 runs fine).
- Deprecated globals still work with warnings: `processEvents`, `msleep`, `sleep`, `coreVersion*`, `jsArguments`, `searchDirectory`, `getEnvironmentVariable`, `cpuId`, `physicalMemoryStatus`. Replacements live in `CoreApplication`, `System`, `File`, `Runtime`.
- `Math` statistical extensions (`Math.median` etc.) -> `Stat`.
- `Compression` / `Ephemeris` return shapes changed.

**Status of the older crash sections below** ("PixInsight 1.9.5 crash signature", "CAUGHT: explicit gc()", "Bisect result", memory rules about warm-up and stride): HISTORICAL. They describe the legacy-engine behaviour. Under V8 automatic GC is no longer dangerous and `gc()` is a no-op. Still keep JS pixel loops light (stride/bin, PI processes for heavy work) for SPEED, not for survival, and keep `w.purge()` + `processEvents()` + aggressive window closing for memory.

### run_spcc used the last prepared run's curves (found and fixed 2026-12-22)
The agent tool `run_spcc` read its camera curves from one file for the whole Mac (`/tmp/spcc-curves-prep.json`), which every
colour preparation overwrote. With `--resume-agent` it could so calibrate with another camera's curves (a Rosette crop with
M33's curves: all pixels change, by up to 0.028). Now preparation writes them to `<run>/prep/spcc-curves.json`, and the tool
reads those of its own run, or for a warm start those of the run it began from. A run from before that date has none: the tool
then uses SPCC's default curves and says "no camera curves in this run".

### SPCC "no valid astrometric solution" after the live gradient phase (2026-10-29, fixed)
On PI 1.9.5 the combined RGB keeps `hasAstrometricSolution=true` after the gradient agent's tools (GradientCorrection / per-channel ABE / clone-restore), yet SPCC fails with `*** Error: The image has no valid astrometric solution`. Runs that replayed a cached gradient snapshot (views reloaded from XISF) were fine; live gradient phases failed every time (NGC7023 run2, NGC4490, NGC3628). Fix in `deterministic-prep.mjs`: after `copyAstrometricSolution()` call `updateAstrometryMetadata()` + `regenerateAstrometricSolution()`, and if SPCC still returns false, regenerate on the target and retry once. Validated on M97 (f543876a): first attempt failed, retry succeeded. The PI console of the SPCC step is captured to `/tmp/spcc-prep-console.log` (last 25 lines are logged on failure).

### Closing an active MASK window crashes PixInsight 1.9.5 (2026-10-30)
First crash on the V8 watcher, after ~40 h clean: `close_image('HA_MASK')` while another image still had HA_MASK applied as its mask -> `__dynamic_cast` fault inside `QWidget::event` -> C++ throw -> abort (report PixInsight-2026-10-30-002555). Not the old GC signature. `closeImage()` (image-mgmt.mjs) and `ctx.safeClose()` now scan `ImageWindow.windows`, call `removeMask()` on any window whose mask is the one being closed, `processEvents()`, then `forceClose()`. Do the same in any ad-hoc close script. The queue's auto-relaunch brought PixInsight back in 18 s; the interrupted run can be continued with `giga-run --resume-agent <runId>`.

### Modal dialogs block the watcher (2026-10-29, V8)
`ImageWindow.open()` on a path that does not exist pops a modal "file not found" box on the V8 runtime (the legacy engine threw). The watcher thread is blocked until someone clicks it: every queued command waits, Node callers time out after 20 min, and an unattended run stalls (NGC3628 lost 30 min that way from an ad-hoc diagnostic). Rules: never `ImageWindow.open()` a path you have not checked with `File.exists()` first (the watcher's open_image handler already does; ad-hoc scripts must too); keep diagnostics off the bridge while a run is in progress; after a stall, the stuck command's result file appears in `~/.pixinsight-mcp/bridge/results/` once the dialog is dismissed. Forensics: `executing.json` names the blocked command.
**Guarded since 2026-11-29:** `ctx.pjsr()` (agents/ops/bridge.mjs, `missingOpenPaths`) refuses to send code whose literal `ImageWindow.open('...')` path is missing, and the watcher rewrites `ImageWindow.open(` in command code to `__mcpOpen(`, which throws "file not found" instead (covers paths built at runtime). `ImageWindow.open` itself is a read-only, non-configurable property: assigning a wrapper fails silently, so text rewriting (like the `Process.prototype` fix) is the only hook. The rule above still applies to code sent by other means.

### Plate-solve fallback status (2026-10-29)
- The V8 ImageSolver library (MCP_WITH_SOLVER in the watcher) compiles and runs: `new ImageSolver; P.initialize(w); P.solveImage(w)`; `P.metadata.{ra,dec,focal,xpixsz,resolution}` are read from keywords (M101 drizzle set: XPIXSZ 1.88 um, focal 1520 mm -> 0.255"/px; `metadata.resolution` came out 2x too coarse, set `P.metadata.useFocal=false; P.metadata.resolution=arcsec/3600` explicitly).
- `CatalogMode`: 0 LocalText, 1 Online (VizieR), 2 Automatic (local XPSD), 3 LocalXPSDServer. The June note "catalogMode=2 = VizieR" was wrong for V8.
- CORRECTION (same day): the local Gaia database is fine. `ImageSolver.initialize()` loads the user's LAST ImageSolver settings (own scope, 1520 mm) over the file's FOCALLEN/XPIXSZ, so a borrowed 459 mm / 1.88 um (drizzle 2x) dataset was seeded at 0.255"/px instead of 0.845"/px, the catalog window was 4x too small (160 stars) and alignment failed. With the keyword-derived seed the solve locks in 14 s against the LOCAL catalog (1063 stars, 850 matches, RMS 0.9 px). deterministic-prep now seeds from FOCALLEN/XPIXSZ (or `config.files.pixelScale` in arcsec/px) and brackets x2/x0.5/x4/x0.25.
- Online mode: vizier.cds.unistra.fr was unreachable from this Mac (connect timeout) and the solver then opened a MODAL dialog that blocked the watcher. Never use CatalogMode.Online unattended.
- `config.files.distortionCorrection: true` switches StarAlignment distortion correction on in prep (borrowed/drizzled sets with channel fringing).
- `--automation-mode` does NOT suppress the `ImageWindow.open()` file-not-found dialog (tested): dialogs must be avoided by guards, not by flags. The relaunch script therefore does not use it.

### Headless (re)launch of PixInsight with modules + watcher (2026-10-29, validated)
`scripts/pi-relaunch.sh [--kill]` kills a stalled/crashed instance, deletes orphan `~PI~*` swap files, clears the bridge queue and runs
`open -a PixInsight --args -m=/Applications/PixInsight/bin/RCAstroSuite-pxm.dylib -r=<repo>/pjsr/pixinsight-mcp-watcher.js --no-startup-check-updates`.
`-m=` installs the RC-Astro suite for the session (after an unclean exit PI forgets third-party modules; this replaces the manual Process > Modules > Install Modules > Search > Install), `-r=` runs the watcher right after startup. watcher-state.json appeared 12 s after launch; BXT/NXT/SXT/SPCC were `function`. Other useful flags (`PixInsight --help`): `-x=<script>` sends a script to a running instance by IPC, `--terminate=<slot>`, `-e` enumerates instances, `--automation-mode` (unattended: no informative/warning messages, preferences not saved) — not yet tried with the pipeline.

### PixInsight is 5 to 8 times slower while the screen is locked (measured 2026-12-22, macOS, 18 cores)
macOS puts an app nobody can see into App Nap: `ps -o pri -p <pid>` shows 4 instead of 46, and PixInsight gets about 6 cores
instead of 18. LocalHistogramEqualization r = 80 on M33 (7.6 MP) took 6.9 s awake and more than 45 s napping; one
`masked_galaxy_finish` took 215 s instead of 53 s. The images are the same, only later. No effect: `taskpolicy -B`, bringing PixInsight to the
front. PixInsight refuses the start option `-NSAppSleepDisabled YES`. Starting the program file directly instead of with
`open` helps for about 35 s only. The lasting way is a macOS setting for PixInsight, which is the user's decision (not set,
not tested): `defaults write com.pixinsight.PixInsight NSAppSleepDisabled -bool YES`, then restart PixInsight.
It starts only after a while: a check of 13 s keeps priority 46 with the screen locked, the M33 rehearsal takes 862 s instead of 266 s (2026-12-23). So
compare times only with the same lock state, and with runs of the same length.
A time limit must not take this for a hang: `scripts/image-check/session.mjs` looks at the priority first and then waits up to 8 times as long.

## Language: ECMAScript 5 style (V8 runtime since 2026-10-29)
PJSR now runs on V8 (ES2025) via `#engine v8` in the watcher, so modern syntax works. By CONVENTION the command snippets sent from Node still use ES5 style for compatibility with existing code and docs:
- `let`, `const` — prefer `var`
- Arrow functions `() => {}` — prefer `function() {}`
- Template literals `` `${x}` `` — prefer `'text' + x + 'text'` (Node-side template literals are used to inject values BEFORE sending; avoid confusion)
- Destructuring, spread, `class`, `for...of`, `Promise` — allowed by V8 but unused in snippets

## File I/O
```javascript
// Reading
var lines = File.readLines(path);       // returns array of strings
var text = lines.join('\n');

// Writing
File.writeTextFile(path, text);         // static method, no instance needed

// Checks
File.exists(path);
File.directoryExists(path);
File.createDirectory(path, true);       // recursive mkdir

// Listing
File.searchDirectory(dir + '/*.json'); // glob-like listing (V8; bare searchDirectory is deprecated, rewritten by the watcher)
```

**Do NOT use** `DataType_ByteArray` — it's not defined.

## XISF Crop Masks
XISF files from WBPP contain embedded crop masks. Opening creates MULTIPLE windows:
```javascript
// After opening XISF, close crop masks:
var wins = ImageWindow.windows;
for (var i = 0; i < wins.length; i++) {
    if (wins[i].mainView.id.indexOf('crop_mask') >= 0) {
        wins[i].forceClose();
    }
}
```

## PixelMath in Global Context
`createNewImage = true` with `executeGlobal()` requires ALL of:
- `newImageWidth`, `newImageHeight`
- `newImageColorSpace` (`PixelMath.RGB` or `.Gray`; `.prototype.` spelling is rewritten by the watcher under V8)
- `newImageSampleFormat` (`PixelMath.f32`)

Without these: "Cannot execute instance in the global context" error.

## PixelMath Limitations
- A number in exponent notation right before a sign is not read: `1.5e-4+$T` and `1.5e-4-$T` make `executeOn()` return false, while `1.5e-4*$T`, `(1.5e-4)+$T` and `1.5e-4 + $T` work (checked 2026-12-25, PI 1.9.6). In generated formulas write `toFixed(12)`
- A minus sign binds tighter than `^`: `exp(-(a)^2)` is read as `exp((-a)^2)` and shoots up. Write `exp(0-(a)^2)` (2026-12-25)
- **No `pow()` function** — use `exp(exponent * ln(base))` instead
- **`^` operator** works for fractional/negative exponents
- Negative numbers must be wrapped: `(-1.859)` not `-1.859` in some contexts
- `P.use64BitWorkingImage = true; P.truncate = true` for precision

## StarAlignment
- Output directory path must have **NO SPACES** — PJSR silently fails
- Use `/tmp/aligned/` or `~/.pixinsight-mcp/aligned/` instead
- `targets` format: `[[enabled, drizzle, filepath]]`

## eval() Context
- `#include` directives don't work inside eval — they're compile-time
- Code goes through JSON.stringify → JSON.parse → eval (beware escaping)
- Single quotes in PJSR code work fine
- Write long scripts to `/tmp/` files to avoid escaping issues

## Process Module Availability
- Not all PI processes are installed as `.dylib` modules
- Check: `/Applications/PixInsight/bin/<ProcessName>-pxm.dylib`
- GHS: native process installed since 2026-11-30 (PI 1.9.6); see ghs-stretch.md. Code still falls back to PixelMath when the module is absent
- SXT/NXT/BXT ARE native modules
- Runtime check: `try { new ProcessName; } catch(e) { /* not available */ }`
- **A PixInsight reinstall/upgrade drops the RC-Astro modules** (seen 2026-10-25, PI 1.9.5): `BlurXTerminator is not defined`.
  The user must reinstall them via Resources > Updates (RC-Astro repositories), restart PI and relaunch the watcher.
  `narrowband-prep.mjs` checks for BXT/NXT/SXT up front and fails with a clear message. StarNet2 is not installed either, so there is no fallback star remover.
- **ChannelExtraction / ChannelCombination (PI 1.9.x)**: use `P.channels = [[true,'id'], ...]`.
  The old `channelEnabled`/`channelId` names are silently ignored, so the extracted views get default ids (`<view>_R`/`_L`…).
  This was the cause of the broken `runPerChannelABE` (fixed 2026-10-26).
- **RC-Astro "not defined" after a PI restart (2026-10-27/28):** RC-Astro ships as ONE module, `bin/RCAstroSuite-pxm.dylib` (not separate BXT/NXT/SXT dylibs).
  PI persists its installed-module list only on a CLEAN exit, so after a crash the suite isn't loaded at the next start.
  - Fix for the session: Process > Modules > Install Modules > Search > Install.
  - Permanent fix: then quit PI cleanly once.
  - Don't search bin/ for the separate per-tool files: that was a false "files deleted" diagnosis.
- After any PI restart the watcher is gone: `ping-watcher.mjs` times out even though the PixInsight process is alive.

## UI Responsiveness
- Under V8 `processEvents()`/`msleep()` are deprecated globals shimmed by the watcher (`CoreApplication.processEvents()`, `System.msleep()`); new watcher-side code should call the replacements.
- `processEvents()` is CRITICAL in any loop to prevent freeze
- `msleep(ms)` blocks completely — no UI events during sleep
- Pattern: alternate `msleep(50)` with `processEvents()` in idle loops
- During `P.executeOn(view)`, UI is blocked — unavoidable

## Memory Management
- PixInsight accumulates undo history — each operation adds ~300MB per 6000x4000 RGB image
- **Purge undo history** with `w.purge()` after mask-heavy steps (LHE, HDRMT) and merge points
- **Close images when done**: L_work after LRGB combine, stars after star addition, masks after use
- Check OS-level memory between heavy steps (BXT, NXT, SXT, SPCC)
- Close crop masks, ABE models, alignment outputs immediately
- Each 5972x3920 f32 RGB image ≈ 280MB RAM (plus undo = 280MB per operation)
- Thresholds: warn=4GB (auto-purge), abort=8GB (auto-checkpoint + exit)
- Without purging: 44GB observed. With purging: peak 1.3GB for same pipeline.
- After pipeline crash: relaunch PixInsight, resume from checkpoint with `--restart-from`

## ImageWindow Constructor — Dimension Bug
PJSR `Image.width` / `Image.height` properties don't pass cleanly as arguments to
`new ImageWindow(width, height, ...)`. The constructor throws "invalid dimension(s)"
even though the values appear correct.

**Workaround: Two-call pattern**
1. First PJSR call: query dimensions as JSON
```javascript
var img = srcW.mainView.image;
JSON.stringify({ w: Math.round(img.width), h: Math.round(img.height) });
```
2. Second PJSR call: use JS template literals to inject literal numbers
```javascript
var mw = new ImageWindow(${dims.w}, ${dims.h}, 1, 32, true, false, 'maskId');
```

The key is that `${dims.w}` gets interpolated by JavaScript (Node.js) into a literal
number like `5972` BEFORE the PJSR code is sent to PixInsight. This avoids passing
PJSR Image property values directly to the constructor.

Also use `floatSample=true` (5th arg) for mask windows — `false` creates integer images
which behave differently for PixelMath operations.

## ImageWindow.windowById() Never Returns Null
`ImageWindow.windowById('someId')` **always** returns an ImageWindow object, even if no
window with that ID exists. The returned object has `.isNull === true` when not found.

**WRONG:**
```javascript
var w = ImageWindow.windowById('myView');
if (!w) throw new Error('not found');  // NEVER throws — w is always truthy!
if (w ? 'yes' : 'no')  // ALWAYS 'yes'!
```

**CORRECT:**
```javascript
var w = ImageWindow.windowById('myView');
if (w.isNull) throw new Error('not found');  // Properly checks
w.isNull ? 'no' : 'yes';  // Correct boolean check
```

This is a critical PJSR gotcha — caused mask creation to silently fail for 4 iterations
because the Ha_work existence check always returned 'yes'.
Note (V8): `View.viewById()` and `ImageWindow.previewById()` DO return `null` when missing — the two APIs differ.

## Astrometry Transfer
```javascript
// Copy WCS solution from source to destination
dstWindow.copyAstrometricSolution(srcWindow);
```
Essential after creating PixelMath composites — SPCC needs WCS data.

## Error propagation in agent tools (WI-14)
- `bridge.pjsr()` never throws (ops modules rely on that). In `agents/llm/tools/` use `pjsrOrThrow(ctx, code, label)` from `shared.mjs`: it throws when the PJSR run errors, and prepends `execOrThrow(P, view, label)`.
- Process `executeOn()` returns `false` (bridge status still 'ok') on PixelMath parse failures (pow(), undeclared symbols, `$T.R`). Use `execOrThrow(P, view, label)` in PJSR so the failure surfaces as `Error:` to the agent.
- `run_pixelmath` pre-validates: refuses `pow(`; refuses `;` without `symbols`.
- `lrgb_combine` steps 1-3 throw; the handler closes `lrgb_lum_ref` and `<rgb>_R/G/B/L` in its catch.

## PI swap files: safe orphan rule (WI-24, verified 2026-10-28 on PI 1.9.5)
- Each `~PI~*.swp` file has its OWN random 16-char prefix (68 files / 68 prefixes) — there is NO per-session prefix. The old "keep the active session prefix, rm the rest" rule would delete the live session's other windows. Never use it.
- Never use mtime-based "stale" deletion either (idle windows' swap is not rewritten).
- Safe orphan test: swap entry creation time (birthtime) EARLIER than the live PixInsight process start (`ps -o lstart= -p $(pgrep -x PixInsight)`, parsed with `LC_ALL=C`; on a non-English locale the month names break Date.parse). PI not running => all `~PI~*` are orphans. If PI runs but its start time is unreadable, delete nothing.
- Implemented in `agents/llm/disk-hygiene.mjs` (`cleanOrphanSwap`), run once at giga-run startup and via `node scripts/clean-swap.mjs [--dry-run]`.
- giga-run also prunes old `runs/` (keep 3, protecting current/base run, ledger champions, approved registry; `--keep-runs N`) and caps prep-cache/gradient-cache to the 4 newest keys (no age pruning). Disk check: warn <20 GB, abort <10 GB.

## PI crash recovery and window pressure (WI-07b)
- Crash sentinel: bridge `send()` sets `ctx.crashed` and calls `opts.onCrash`; the MCP server writes `<run>/CRASH.json`, every later tool call returns `FATAL: PixInsight crashed ...`, and engine-max SIGTERMs the CLI within ~10 s. giga-run prints the resume command.
- Resume: restart PixInsight + watcher, then `node agents/llm/giga-run.mjs --config <cfg> --resume-agent <runId>`. It resumes the recorded Claude session (`agents/giga_orchestrator.json`, same cwd) with `PIX_RESUME=1`; MCP state is restored from `agent-state-giga_orchestrator.json` (turnsUsed reset; an `assess` snapshot resumes in `generate_candidates` so load_variant is allowed).
- `load_variant` accepts short ids (`variant_05`), takes `view_id` / `replace_existing`, and refuses (never auto-suffixes) when the target view is open. Variant numbering comes from disk.
- `list_open_images` reports estMB per window + PixInsight RSS and warns above 6000 MB; clone/open/load/recall refuse at 12+ non-mask windows. Keep <=6 full-res windows: save_variant then close_image for long-lived references.

## PixInsight 1.9.5 crash signature (2026-10-28)
> SUPERSEDED 2026-10-29 by the V8 runtime section at the top of this file (legacy SpiderMonkey GC was the cause; kept as history).
Three crashes in one day had the SAME crash report: `EXC_BAD_ACCESS (SIGABRT)`, `KERN_INVALID_ADDRESS at 0xfff2000000000000 (possible pointer authentication failure)`, faulting thread `__cxa_throw -> std::terminate -> abort` inside the PixInsight binary. It is NOT a macOS memory kill (no jetsam/memorystatus event, RSS < 1 GB at the time): an uncaught C++ exception inside PixInsight during scripted work on 60 MP images (PSF blob count, gate battery on the 5th opened image, gate battery with the critic).
- After any crash the RC-Astro suite is unloaded at the next start (module list only persists on a clean exit): Process > Modules > Install Modules > Search > Install, then quit cleanly once.
- The bridge now writes `~/.pixinsight-mcp/bridge/last-command.json` before every command; read it after a crash to identify the culprit call.
- Mitigation until the culprit is found: keep PI sessions short (one back-test image or one run per session), ≤4 full-res windows, purge undo (`w.purge()`), and never leave the gate battery's temp windows open.
- 4th crash (07:33) came right after `compare_to_reference` closed its 60 MP reference window and a second heavy call followed immediately. Pattern across all four: force-close of a 60 MP window followed at once by another heavy open/measure. Mitigation in code: `ctx.safeClose(viewId)` in bridge.mjs (purge → processEvents → forceClose → msleep 1500 → gc) used by backtest-gates.mjs, and the same sequence inside `compareToReference`'s finally. Use `ctx.safeClose` for any large window instead of a bare `forceClose()`; never chain two 60 MP compares without it.
- 5th crash (08:44): FIRST `compare_to_reference` call in a fresh session, one 60 MP window open, ~1 s after `open_image` → the gentle close is not the whole story. Common factor of all five crashes: **60 MP images** (PACMAN 9481×6261, NGC3628) with heavy PJSR scripts; the 24 MP NGC7023/NGC4490 batteries never crashed. `compareToReference` now writes stage markers to `~/.pixinsight-mcp/bridge/last-stage.txt` (opened reference / pixel sampling / detail loop / ms-ssim resample / closing) — read it with last-command.json after the next crash to bisect. Until the culprit stage is known: do not run compare_to_reference, the PSF blob count or the full gate battery on 60 MP images in a session that must survive; run them last.
- 6th crash (08:51): NO heavy script at all. Sequence: open_image (60 MP LIFT5) → script `rename; processEvents(); msleep(3000); gc()` → PI died 3 s in. Crash stack: `PixInsight → _sigtramp → PixInsight → __cxa_throw → terminate`: a SIGNAL (bad access at 0xfff2000000000000, which looks like a NaN-boxed JS value used as a pointer) is converted by PixInsight into a C++ exception inside the signal handler → abort. So the trigger is inside the PJSR engine/GC a few seconds after opening a 60 MP image, not our measurement code. Suspects: explicit `gc()` / `msleep()` in scripts, large JS heaps. Bisect script ready: scratchpad `bisect2.mjs` (stages S1..S8 with Node-side sleeps; progress file names the stage).
- **Stale command replay:** command files in `~/.pixinsight-mcp/bridge/commands/` survive a crash and the next watcher executes them at startup (a compare script from a dead session re-ran 7 min later). `createBridgeContext` now deletes commands/results older than 5 min; after a crash also `rm ~/.pixinsight-mcp/bridge/commands/*.json` before relaunching the watcher.

## CAUGHT (2026-10-29): explicit `gc()` in PJSR kills PixInsight 1.9.5 with a 60 MP image open
> SUPERSEDED 2026-10-29 by the V8 runtime section at the top of this file (legacy SpiderMonkey GC was the cause; kept as history).
Bisect on LIFT5 (9481×6261 RGB f32): open → idle 15 s → trivial script → `msleep(3000)` all fine; `gc()` alone → PixInsight aborts 3 s later (signal inside the JS engine → C++ throw in the signal handler → terminate). All six 2026-10-28 crashes had a `gc()` nearby: the swap-guard purge in mcp-agent-tools.mjs (ran periodically in every agent run), `checkMemory`, `safeClose`, `compareToReference`'s finally, scratch scripts.
**Rule: never call `gc()` from PJSR.** Removed everywhere (agents/, scripts/). `w.purge()` + `processEvents()` are fine. 24 MP images tolerated it; 60 MP did not.
- 2026-10-29 follow-up: the stale `gc()` command from the bisect was replayed by every new watcher start → "PixInsight crashes each time I start the MCP bridge". Fixed twice over: the watcher now discards all pre-existing command files at startup and skips any command older than 5 min; the Node bridge also deletes stale commands/results when a context is created. Manual recovery if ever needed: `rm ~/.pixinsight-mcp/bridge/commands/*.json` before launching the watcher.
- `node --check pjsr/pixinsight-mcp-watcher.js` fails on the `#include/#define` lines: check a copy with `grep -v '^\s*#'` instead.
- 2026-10-29 00:21, 7th crash, SAME signature, on a 24 MP image (NGC7023 cached prep) during `stretch_stars` after SXT + Seti stretch, with NO gc() anywhere → explicit gc() was only the fastest trigger. Working theory: a GC (explicit or automatic) finalising JS wrappers of large PI images/views crashes the PJSR engine. Bisect prepared: scratchpad `gcbisect.mjs T1..T5` (one scenario per fresh session: gc() without image access / after image access / after close / 24 MP / automatic GC by allocation). Forensics: watcher now writes `~/.pixinsight-mcp/bridge/executing.json` before each command (survives the crash) and the bridge keeps `command-log.jsonl` (last 30) so a post-crash `list_open_images` no longer hides the fatal call.

## Bisect result (2026-10-29): the crash needs a FRESH watcher session
> SUPERSEDED 2026-10-29 by the V8 runtime section at the top of this file (legacy SpiderMonkey GC was the cause; kept as history).
Scenarios on a fresh PI+watcher: T1 (open 60 MP via open_image, idle, gc()) → CRASH. In a session where a gc() had already run with nothing open (T0) → T4 (24 MP), T6/T7 (60 MP opened from a script, pinned or not), T8 (show()), T9 (view.image), and T1 itself all SURVIVED. So: the first garbage collection of a watcher session while a 60 MP image is open aborts PixInsight; after one collection with nothing open, the same sequences are fine (first-GC engine initialisation vs a 700 MB live object, presumably). Mitigation: the watcher now runs `gc(); processEvents();` once at startup before accepting commands ("GC warm-up done" in the console). Command scripts must still never call gc(). Scratch scripts: scratchpad `gcbisect.mjs T0..T9`.
- 2026-10-29 00:38: a `gc()` placed at the very START of the watcher script crashed PixInsight 39 s after launch, with nothing open. So the fatal condition is "a garbage collection too early in a fresh PixInsight/PJSR session" (first GC + big live heap at worst), not only "60 MP open". Final design: the watcher runs the warm-up gc() from its idle loop only after 45 s of polling with no image open, then writes `~/.pixinsight-mcp/bridge/watcher-state.json` {warmedUp:true}; `createBridgeContext().send()` waits (≤150 s) for that state before the first non-ping command. Start the watcher, wait for "[MCP Watcher] GC warm-up done" in the console, then run anything.
- 2026-10-29 00:41: the DEFERRED warm-up gc() itself crashed PI once (45 s after watcher start, PI uptime 167 s, nothing open); the retry in the next session succeeded, and the warmed session then survived the original crasher. So `gc()` in a fresh PJSR session is NON-DETERMINISTIC (a race), with or without images; the warm-up just takes that coin flip while nothing is open so a crash costs only a restart. **Protocol:** start PixInsight → launch the watcher → wait for "[MCP Watcher] GC warm-up done" in the console; if PixInsight dies before that line, restart both and wait again; only then run anything. The bridge enforces the wait.
- 2026-10-29 01:13 (8th crash): a GC-WARMED session still died 7 s into `measure_psf_field` on a 60 MP channel (`buildPsfFieldPjsr`: JS loop over every pixel of the 2× binned image, 15 M `sample()` calls + candidate arrays). So the warm-up removes the fresh-session trigger only; an AUTOMATIC collection during a JS-heavy pixel loop on 60 MP data still aborts. Rule: PJSR scripts must not iterate >~2 M pixels in JS on 60 MP images (stride ≥ 4 or bin ≥ 4, cap candidate arrays); prefer PI processes (StarDetector, PixelMath, statistics with selectedRect) over JS pixel loops.
- 2026-10-29 01:18 (9th crash): the deferred warm-up gc() crashed PI again (2 of 3 sessions, always exactly 45 s after watcher start, nothing open). Verdict: an EXPLICIT `gc()` is a coin flip in PI 1.9.5 regardless of state; automatic collections only crashed under the 15 M-pixel JS loop. **Final policy: no `gc()` anywhere, no warm-up** (WARMUP_ENABLED=false in the watcher; watcher-state.json is written warmedUp:true immediately so the bridge does not wait). Keep scripts light: stride/caps on pixel loops, PI processes for heavy work, ≤3 big windows, purge()+processEvents() only.

## ABE enum constants in PI 1.9.x (2026-10-29)
- **V8 update (2026-10-29):** under V8 process constants are `Process.CONST` (e.g. `AutomaticBackgroundExtractor.Subtract` if exposed); the watcher rewrites `.prototype.` spelling, so the undefined-constant failure below was a legacy-engine symptom. The numeric `P.targetCorrection = 1` (Subtraction) in `agents/ops/gradient.mjs` and `scripts/run-pipeline.mjs` stays valid under V8 and was validated live: per-channel ABE deg 1 moved the color-gradient score 0.0133 -> 0.0093; ABE on L changed uniformity x7. Keep the numeric form.
- `AutomaticBackgroundExtractor.prototype.Subtract`, `.f32`, `.SameAsTarget` are **undefined** in PI 1.9.5 → "invalid argument type: unsigned integer value expected". Module strings expose `Subtraction` / `Division` / `None`; do NOT set the sample-format params (defaults are f32 / SameAsTarget). `agents/ops/gradient.mjs` runABE used to swallow this as a WARN → silent no-op (memory claims of "run_abe deg=1 converged 0.0133→0.0093" are suspect). Now it throws. (Validated live under V8 on 2026-10-29: run_abe is no longer a no-op.)
- **NEVER enumerate a process prototype with `for (k in Process.prototype)` in PJSR** — doing it on AutomaticBackgroundExtractor killed PixInsight instantly (no crash log). Probe individual constants with `typeof` instead.

## Bridge latency (2026-11-10)
- A bare `ctx.pjsr('1+1')` round trip took 3.5-4 s although the script executed in 3 ms: the watcher's idle loop
  was 25 x (msleep 20 + processEvents) and processEvents is slow with large images open; the Node side polled
  every 500 ms. Fixed with wall-clock-boxed loops (re-check every ~100 ms, 120 ms yield after a command) and a
  100 ms Node poll: round trip ~105 ms. Restart the watcher (scripts/pi-relaunch.sh --kill) after editing it.

## PixInsight conventions needed to reproduce measurements outside PI (verified 2026-11-10)
- `Convolution` Parametric Gaussian: kernel truncated at 1% of the peak (radius round(3.035 sigma)), reflected
  borders (d c b a | a b c d). Matches scipy `gaussian_filter(mode='reflect', truncate=sqrt(2 ln 100))` to 1e-6.
- `Image.median()` with no channel selected pools all channels; even counts average the two middle values.
  `Image.MAD()` is the raw (unscaled) median absolute deviation.
- `FileFormatInstance.writeImage(img)` without a description wrote a Float32 view as UInt16 — to export a float
  copy, assign into a 32-bit `ImageWindow` and `saveAs(path, false, false, false, false)`.
- Process constants (2026-11-30, PR #8 by Az0te): the MCP tool `describe_process` lists the real constants and default parameters of an installed process (V8: constants on the constructor, `IntegerResample.Average`). Use it instead of guessing enum names. Verified on PI 1.9.5 (macOS) and 1.9.6 (Windows), no crash.
- MCP `run_pixelmath` (PR #7 by Az0te) now errors when an in-place PixelMath leaves the image unchanged (undeclared symbol, `pow()`, identity) or `executeOn()` returns false; pass `allowNoChange: true` when that is intended. The agent pipeline's own PixelMath tools do not go through this handler.
- Watcher pause (PR #6 by Az0te): a `pause` file in the bridge folder holds queued commands until it is removed (scripts/windows/mcp-pause.bat / mcp-resume.bat); a stale pause is cleared at watcher start.
- XISF sub-blocks: PixInsight 1.9.6 compresses blocks > 4 MiB as independent sub-blocks (`subblocks="c,u:..."`); 1.9.5 on macOS writes one block. pixmetrics decodes both (fixed 2026-11-30, issue #5).

## Hidden windows, Image.apply op codes, Deconvolution params (2026-11-19, PI 1.9.x V8)
- `new ImageWindow(...)` is HIDDEN until `w.show()` - the user can't see script-made windows otherwise.
  Also: while the watcher runs, PI disables most GUI process controls (a script is executing), so give the
  user exported same-stretch PNGs for comparisons.
- `ImageOp_Mov` / `UndoFlag_NoSwapFile` globals are undefined on V8; use `ImageOp.Mov` (=1) and plain `beginProcess()`.
- `File.directoryExists("dir/")` with a trailing slash returned false for a new dir and `File.createDirectory`
  then threw "File exists" although it had created it - drop the trailing slash. (Not reproducible on 2026-11-29: a fresh dir with a trailing slash returned true; the Bubble failure was createDirectory on an existing dir.)
- Deconvolution in 1.9.x: `psfMode = Deconvolution.Parametric`, `psfSigma`, `psfShape`, `numberOfIterations`,
  `toLuminance`, `deringing*`. Unknown property names on a process object are silently ignored (no error), so a
  typo'd parameter just runs with the default. Until 2026-11-19 the `deconvolve` MCP tool set `psfGaussianSigma`
  and an `iterations` table and so always ran sigma 2.0 / 10 iterations; it now uses the names above and exposes
  psfShape, toLuminance and deringing. Check a process's real names with `new X().toSource("JavaScript","P",0)`.


## executeOn() returning false is a FAILURE, not an exception
- Unlicensed RC-Astro tools (and rejected PixelMath) make `P.executeOn(view)` return false with the bridge status still 'ok'. Always check it: `rcExec()` (agents/ops/rc-astro.mjs) in prep snippets, `execOrThrow()` (tools.mjs prelude) in agent tools.
- GradientCorrection and ABE do it too, with the reason only in the console: "Insufficient data to sample gradient" (GC on 1200 px pieces, 2026-12-26), "Insufficient background samples" (ABE on an empty image). `runGC` (agents/ops/gradient.mjs) returns `{ applied, reason }` and logs a WARN; `runABE` throws; `runPerChannelABE` puts nothing back when one channel is refused; the mosaic command goes on with ABE alone where GC is refused and says so. The text comes from `console.beginLog()` / `String(console.endLog())` without a file name.
- `UndoFlag_NoSwapFile` is not defined on the V8 runtime; call `view.beginProcess()` without a flag.

## saveAs() into a missing folder returns false, no exception (2026-12-18, PI 1.9.6)
- `ImageWindow.saveAs(path, ...)` into a folder that does not exist writes nothing and returns false; the bridge status stays 'ok'. The first Rosette HOO tournament (run f66887d3) lost every recipe channel file this way: the channels were saved before the recipe stage created `prep/recipes/<recipe>/`, and the error only showed when the winner's channels were reopened.
- Make the folder in Node first (`fs.mkdirSync(dir, { recursive: true })`) and check the return value: `if (!w.saveAs(p,false,false,false,false)) throw new Error('saveAs failed: ' + p);`.


## Image.median() on colour images
`img.median()` on an RGB image does NOT return a per-channel or luminance median: it returned the lowest channel's value
(M8 star layer: R/G/B medians 0.0036/0.0008/0.0000, `median()` 0.0000). For per-channel statistics set
`img.selectedChannel = c` before each call and `img.resetSelections()` afterwards.

## Blind (hintless) plate solving, PI 1.9.6 (tested 2026-11-30)
- The watcher loads ImageSolver v6.6.1 (`src/scripts/ImageSolver/`, via mcp-solver-paths.jsh). Its blind solver (`solverCfg.blindSolver`: 0 Automatic default, 1 Always, 2 Disabled) finds centre and scale from the stars alone, BUT only with a local astrometric index file (`gdr3-idx-1.0.0-g17.xpsd` standard, fields >= ~0.25 deg; `-g19` deep, >= ~0.07 deg) selected in the Gaia process preferences. The Gaia DR3 star databases alone are not enough. Check with `G = new Gaia; G.command = 'get-info'; G.executeGlobal(); G.astrometricIndexFilePath`.
- Index installed 2026-11-30: `/Users/slord/Astro/PixInsight/Databases/Gaia/gdr3-idx-1.0.0-g17.xpsd`, set in Gaia > database files > Astrometric Index File. Before that the path was empty. With the seed cleared, `solveImage` fails at once: "no valid initial center coordinates and image scale, and no blind solution is available".
- TRAP: `initialize(w)` loads the remembered centre/scale of the last ImageSolver run into `P.metadata`. On an image without coordinates and with no index, Automatic mode then solves from that stale seed: a test copy of the Bubble with no keywords "solved" only because the last solve was the Bubble. A different target would fail at alignment. Clear `P.metadata.ra/dec/resolution = null` (or set them explicitly) after `initialize()`.
- Once an index is configured, Automatic mode treats a seed that did not come from the image as untrusted and solves blindly anyway: values written into `P.metadata` after `initialize()` count as untrusted unless `initialize(w, true)` (prioritizeSettings) is used.
- Blind results with the g17 index (seed cleared, pixels copied into a fresh window with no keywords or solution), all in Automatic mode:
  | Image | Time | Result | Check |
  |---|---|---|---|
  | Bubble framed master (linear) | 9.6 s | 350.6500, +61.3053, 2.424"/px | 0.03" from its existing solution |
  | Bubble agent final PNG (stretched, starred) | 12.6 s | 2.424"/px | 0.2" from the master's centre |
  | M45 agent final (stretched) | 1.5 s | 56.80, +24.21, 2.805"/px | config pixelScale 2.80 |
  | Aquila widefield final (~61 deg wide) | 23.2 s | 286.35, +10.78, 72.93"/px | config pixelScale 72.1 |
  | Sgr/Sct widefield final (~40 deg) | 19.4 s | 277.75, -15.10, 40.78"/px | M17 region, plausible |
  Giving only the scale changes nothing (same answer, same time).
- Plate solving has ONE place since 2026-12-24: agents/ops/plate-solve.mjs. `SOLVE_FN` gives PJSR scripts `__solve(w, { ra, dec, scale }, factors)` -> `{ solved, tried, error }` (crop-solve, mosaic subs, finished mosaic); `solveView(ctx, { view, ... , hintFile })` does it for an open view (`run_plate_solve`, the prep fallback, which reads missing hints from the reference master). Never write `new ImageSolver` anywhere else (a test checks it).
  - Hints become trusted `P.userSeed` (standard solve; ImageSolver itself goes on blindly when that finds no match); no hint and nothing from the image clears the remembered seed (blind). `factors` are further scales to try, which matters only without an astrometric index.
  - `P.useDefaultSettings = true` (6.6.1): settings last used in the ImageSolver window no longer count; `P.interactive = false`: no dialogs.
  - `solved` is about this attempt. Before, a failed re-solve of an image that already had a solution was reported as success.
  - Checked when the five copies became one: 14 cases (M33 master, widefield, two Seestar subs; hinted, blind, centre 7 deg off, scale 4x off) give exactly the same positions as before. M33 1.4-1.7 s, wrong hints 5.5 s, widefield 7 s.
- CROP DIALOG (PI 1.9.6): Crop/DynamicCrop transform a LINEAR astrometric solution, but a spline (distortion-corrected) solution cannot be transformed, and the Geometry module then opens a modal "The following items will be deleted ... Proceed?" dialog. From the bridge this blocks until someone clicks (crop-solve on the Bubble master waited 857 s). Two ways to avoid it, both checked on the spline-solved Bubble master (0.7 s each, no dialog, solution gone afterwards): `w.clearAstrometricSolution()` before the crop, or `P.noGUIMessages = true` on the Crop/DynamicCrop (drops the solution silently). Prep's three DynamicCrops (autocrop, center crop, Ha size match) clear the solution first (`WCS_CLEAR`); prep's corner-wedge crop and the steer tool `crop_edges` (2026-12-15) clear it and set noGUIMessages; crop-solve clears it and sets noGUIMessages; run-pipeline.mjs (Ha/L size-match crops; its edge crop already had it) sets noGUIMessages. calibrate-integrate.mjs crops freshly integrated, unsolved masters. Any new geometric step on a possibly solved image needs one of the two.

## Linear DNG (e.g. DxO PureRAW output) import, PI 1.9.6 (tested 2026-12-03)
- DxO PureRAW DNGs are `PhotometricInterpretation = Linear Raw`, 3 channels, already demosaiced, lossy-JPEG tiled. PI's RAW module
  opens them as **16-bit integer**, applies the **as-shot white balance only** (R gain = 1/AsShotNeutral[R], e.g. 2.304 for an OM-1 at 5850 K)
  and does **not** apply the DNG ColorMatrix → colours are desaturated and hue-shifted vs Lightroom / the camera JPEG.
- With default hints the WB-scaled red channel **clips at 1.0**. Open with hint `"no-clip-highlights"` (same channel ratios, divided by the max WB gain).
  The hints `"raw-rgb"` / `"no-wb"` are ignored for these files.
- Correct colour: build camera(WB'd) → linear sRGB from the DNG tags (ColorMatrix1/2 interpolated by the as-shot CCT, CameraCalibration,
  AsShotNeutral; rows normalised to sum 1), apply with PixelMath, then gamut-clip negatives toward the pixel mean.
- **PixelMath `createNewImage` copies the target's sample format.** On a 16-bit integer source, any value >1 or <0 (matrix output, stretch overshoot)
  **wraps around** → cyan/blue blotches. Always set `newImageSampleFormat = PixelMath.prototype.f32` when the source is integer.
- **DxO PureRAW 6 "compressed" DNGs do not open (2026-12-20).** `ImageWindow.open()` returns an EMPTY array with no error, and
  `FileFormatInstance.open()` returns false (OM-1 II frame: compressed 7.9 MB vs 48 MB uncompressed; the file was deleted before its codec
  could be read, so the exact compression is unknown). The 2024 lossy-JPEG-tiled DxO DNGs above opened fine. Fix: re-export from DxO
  with compression off. Always check `ws.length` after `ImageWindow.open()`.

## Undo swap and memory, measured (2026-12-04, PI 1.9.6, 20 MP RGB f32, M5 Pro 48 GB)
- `ProcessInstance.executeOn(view, false)` skips the undo swap copy for that step (documented signature
  `executeOn(View view[, Boolean swapFile = true])`; `ImageWindow.purge()` frees existing history). On a ~30-step frame
  (PixelMath, Convolution, BXT, NXT, LHE) it cut swap-file writes from ~3.0 GB to ~0.7 GB per frame. Time and RAM were unchanged,
  so use it in batch scripts that never undo.
- Fresh PixInsight peaks at ~3.7 GB footprint for one frame and drops to ~2 GB idle. After ~40 frames in one session it sat at
  12-15 GB footprint while idle with no windows open (memory not returned), so restart PixInsight every ~30-40 frames in batches.
- Battery + Low Power Mode (`pmset -g` shows `powermode 1`) roughly doubles PJSR times (50 s -> 106 s a frame). Check before
  timing anything or blaming PixInsight.
- Where the retained memory comes from: 20 create/blur/close cycles (PixelMath createNewImage + Convolution + forceClose) left
  only +0.14 GB. JS references to `view.image` do not keep pixels alive after `forceClose()` (10 x 240 MB held: +0 GB), so V8 GC
  is not the cause. BXT + NXT on a 20 MP frame peak at ~4 GB footprint and keep ~0.5 GB EACH RUN after the window is closed
  (1.55 -> 2.66 GB after two runs). That matches 12-15 GB after ~30-40 frames. Restart PixInsight every ~15-20 BXT/NXT frames.

## Per-pixel JS loops: run them in Node, not PJSR (measured 2026-12-20, PI 1.9.6 V8)
- The same Lanczos-3 warp of an 1800 x 1800 RGB f32 image (6 x 6 taps x 3 channels) took **220 s** as a PJSR script and **0.8 s**
  in Node. A per-tile Lucas-Kanade shift field on the same image: 78 s in PJSR, 1.3 s in Node. The cause was not investigated.
- So keep PJSR for processes (BXT, NXT, LHE, Convolution, PixelMath, file formats) and do custom pixel loops in Node: read and write
  uncompressed Float32 XISF with `readXisf` / `writeXisf` from `agents/ops/mosaic.mjs` (planar: channel c at `data[c*W*H ..]`).
  `saveAs` of a window made with `new ImageWindow(w, h, 3, 32, true, true, id)` wrote Float32 uncompressed XISF that `readXisf` reads.
- Bilinear resampling is a low-pass filter (at a half-pixel shift it averages two pixels): use Lanczos-3 for any warp you stack.
- Even "simple" loops count: a disc-centroid crop of one 1800 x 1800 RGB image (max per channel, sky padding, clip count) took 15 s in
  PJSR. `moon-lucky` now has PixInsight only open the frame, `setSampleFormat(32, true)` and `saveAs` it (Float32 uncompressed), and
  crops in Node: 0.35 s per frame.
- **OM System `.ORI` files do not open** (checked 2026-12-21, PI 1.9.6): `ImageWindow.open('x.ORI', '', 'raw cfa')` returns an empty
  array, no error. They are ORF inside (the base frames kept with Handheld High Res shots): a symlink named `.ORF` opens fine.
  `moon-lucky --drizzle` makes the link in its work folder (`rawLinkName`). With the `raw cfa` hint a raw opens as ONE channel, the
  undebayered mosaic, with the Bayer pattern in the view property `PCL:CFASourcePattern` (e.g. "RGGB"), not black-subtracted.


## Process defects from pardovot/pixinsight-mcp, checked against our install (2026-12-05, PI 1.9.6, RC-Astro 2.6.x)
Source: `src/facts/facts.ts` in github.com/pardovot/pixinsight-mcp (verified there on PI 1.9.4, July 2026), where
`run_process` refuses or warns on these calls. Entries we already had (SXT `starmask`/`linear`, MorphologicalTransformation
`structureWayTable`, HDRMT `invertedIterations` must be boolean, ABE default `targetCorrection` = None, SPCC needs a WCS
that PixelMath composites lose) are in pjsr-processes.md, xterminator-tools.md and "Astrometry Transfer" above.
- **RC-Astro processes inherit the last EXECUTED settings (TESTED here).** `new NoiseXTerminator` / `BlurXTerminator` /
  `StarXTerminator` start from the settings of the last run, whether it came from the GUI or from a script, not from factory
  defaults. On 2026-12-05 a fresh `new NoiseXTerminator` had `enable_color_separation=true, iterations=2` left from an earlier
  run; after a script run with `false`/`1` the next fresh instance had `false`/`1`. `describe_process` and `toSource()` on a
  fresh instance therefore show the last run, not defaults. Set every parameter that matters in every call.
- **NXT `denoise` is ignored when `enable_color_separation=true` (TESTED here).** With colour separation off, `denoise` 0.1
  vs 0.9 changed the output strongly (mean |diff| 0.025 on a synthetic noisy frame). With it on, `denoise` 0.1 vs 0.9 gave
  byte-identical output and `denoise_intensity` / `denoise_color` set the strength instead (with frequency separation on,
  the `*_high_freq` / `*_low_freq` dials). pardovot calls `denoise` a dead alias outright; on 2.6.x it is live only with
  colour separation off. Combined with the inherited settings above, a call that sets only `denoise` and `detail` can run
  at the inherited intensity 0.9 instead. Always set `enable_color_separation=false`, `enable_frequency_separation=false`
  and `iterations` with `denoise`. **In code, always configure NXT with `nxtSettings(varName, {...})` from
  agents/ops/rc-astro.mjs**: it sets both switches, every dial (routed to the live ones for the chosen mode),
  `iterations` (default 1), `detail` and `overlap`. test/nxt-settings.test.mjs fails if any `new NoiseXTerminator`
  in agents/, scripts/ or src/ skips it, or if camelCase NXT names reappear (the agent tool `run_nxt` used
  `enableColorSeparation`, `denoiseLf`, ... until 2026-12-05, so its colour/frequency separation never applied).
  Which dial is live, measured 2026-12-05: no separation -> `denoise`; colour -> `denoise_intensity` +
  `denoise_color`; frequency -> `denoise_high_freq` + `denoise_low_freq`; both -> `denoise_intensity_high_freq`,
  `denoise_intensity_low_freq`, `denoise_color_high_freq`, `denoise_color_low_freq`. `frequency_scale` 2 vs 12 made
  no difference on a 256 px synthetic frame.
- **NXT `detail` had no measurable effect (TESTED here):** 0.15 vs 0.9 at denoise 0.9 gave byte-identical output.
- **BXT parameter names on 2.6.x** (from `describe_process`): `correct_only, sharpen_stars, adjust_star_halos,
  nonstellar_diameter, auto_nonstellar_psf, sharpen_nonstellar, lunar_planetary, overlap`. pardovot lists
  `auto_nonstellar_psf` / `nonstellar_psf_diameter` as dead aliases of `auto_nonstellar_radius` / `nonstellar_diameter`. Here
  `auto_nonstellar_psf` is the real name and `auto_nonstellar_radius` does not exist. `nonstellar_psf_diameter` does not exist
  either: the manual PSF diameter is `nonstellar_diameter` (FWHM px, used when auto is off).
  **Effect-tested 2026-12-05** (256 px synthetic star field, each parameter low vs high): `sharpen_stars`,
  `adjust_star_halos`, `sharpen_nonstellar`, `correct_only`, `auto_nonstellar_psf` and `nonstellar_diameter` change the
  output; `adjust_halos` is a working alias of `adjust_star_halos` (identical result). `sharpen_stellar` and camelCase
  `sharpenStars` left it byte-identical; `correctOnly`, `adjustStarHalos`, `sharpenNonstellar`, `nonstellar_then_stellar`,
  `AI`, `AI_file`, `device` are not parameters either. `sharpen_stars` max is **0.7** (0.9 is a PJSR range error).
  BXT inherits the last run's settings like NXT: run-pipeline.mjs and scripts archived since (`docs/old-code.md`) used the
  camelCase names, and the agent tool `run_bxt` and the moon finish used `sharpen_stellar`, so until 2026-12-05 they ran
  at whatever the previous BXT run left (a camelCase call asking for sharpen 0 ran at the inherited 0.55 / halos -0.5).
  **In code, always configure BXT with `bxtSettings(varName, {...})` from agents/ops/rc-astro.mjs** (sets all eight
  parameters, throws on sharpen_stars > 0.7); test/nxt-settings.test.mjs enforces it and rejects the ignored names.
- **SPCC `narrowbandMode=true` deadlocks PixInsight on OSC data** (pardovot, not tested here: the session is lost). Use
  broadband mode with duoband filter curves. Filter curves can be sliced from `<PixInsight>/library/filters.xspd`. Pair the
  "Sony Color Sensor R/G/B" curves only with "Ideal QE curve", since they already include CFA and QE. Our prep sets
  `narrowbandMode=false`.
- **PixelMath `newImageColorSpace=0` (SameAsTarget) under a GLOBAL run throws**, because there is no target to copy from,
  and through the bridge it surfaces only as "Script error: undefined" with no line number (pardovot). With
  `createNewImage` and no view, name the colour space (`PixelMath.RGB` / `.Gray`).
- **Headless MultiscaleGradientCorrection with an empty `marsDatabaseFiles` list does nothing and reports success**
  (pardovot). GUI configuration does not carry over to scripts. Pass `useMARSDatabase=true` and
  `marsDatabaseFiles=[[true,"<absolute path to .xmars>"]]`; the .xmars files have no default location.
- **SCNR `colorToRemove=0` is RED, not green** (0 red, 1 green, 2 blue). Removing red from a warm target flattens it and
  makes green look worse. Use `SCNR.prototype.Green` or 1 (our code does).
- **Judge NXT with an MRS noise estimate, not stdDev:** stdDev is dominated by signal and can rise after a good denoise.

## WBPP without its window (2026-12-22, WBPP 3.2.2, PI 1.9.6; code: agents/ops/wbpp.mjs, pi-launch.mjs)
- Start: `PixInsight -n --automation-mode "-r=<BatchPreprocessing/WBPP.js>,automationMode=true,outputDirectory=...,dir=<subs>,<setting>=<value>" --force-exit`. Arguments are split at commas, so no value may contain one. `dir=` includes subfolders.
- It starts from WBPP's defaults and neither reads nor saves the user's WBPP settings. There is no resume: an interrupted run starts again.
- **The exit code is 0 even when a step failed.** Read the "Execution summary" in `<out>/logs/*.log` (`*** Failed: <step>`) and check that the master exists.
- Settings with a name: `lightExposureTolerancePost=60` puts 10-60 s subs into one master. `autoIntegrationMode=false` stops WBPP from switching to fast integration (no local normalisation, no drizzle) at 200 subs per group.
- Drizzle has no setting name. `usePipelineBuilderScript=true,pipelineBuilderScriptFile=<js>` runs a script that calls `g.enableDrizzle()` / `g.enableFastIntegration( false, true )` per post-calibration group and then `engine.pipelineManager.buildPipelineForLight()`. If that script fails, WBPP carries on with its defaults, so ours prints a marker line that the verdict requires.
- WBPP's fast drizzle is on by default: `g.setDrizzleFast( false )` in the builder script gives `DI.useLUT = false` in the log. `UndoFlag_NoSwapFile` is not defined on V8; use plain `beginProcess()`.
- A second PixInsight instance uses its own settings file (`core-002-pxi.settings`): no Gaia database, so plate solving fails, while stacking works.
- PixInsight writes stray files into the folder it is started from: always start it from a work folder.
- A master of mixed exposures is named after one of them (`EXPOSURE-60.00s` or `-30.00s`, same `EXPTIME`); trust the report for the real exposures.
- Large stacks have XISF headers of up to 4 MB, because WBPP lists every sub: read the length from bytes 8-11.

## Pixel loops belong inside a function (2026-12-23, PI 1.9.6)
- A loop written directly in a script sent to PixInsight runs about 200x slower than the same loop in a function: 50 million steps take 7.3 s
  against 0.04 s (variables of a script are looked up as globals each time). Copying the channels of one M33 layer took 9 s of a 9.4 s step.
- Wrap the body: `(function () { ...; return JSON.stringify(o); })();` as the last expression. Every branch of an `if/else` at the end needs its
  own `return`. The watcher runs each script with `eval` inside a function, so no later script sees its variables: wrapping cannot break one.
- Done where it saves about 0.3 s or more per call, with identical pixels and values: `restoreNebulaePjsr` (9-10 s -> 0.4 s), HDR merge
  (24.6 -> 3.2 s), `removeColumnPattern` (15.8 -> 1.8), steering pass (15.4 -> 0.9), masked lift (10.2 -> 2.5 on files, 8.9 -> 1.2 on a view),
  `stretch_stars` with a bright-star halo (8.5 -> 0.7), clipped core (6.7 -> 1.7), the signal inventory's preview (5.4 -> 0.2), sky coverage,
  masks, narrowband blends and zone masks. `test/pjsr-loops.test.mjs` fails when one of the scripts it lists gets a loop outside a function.
- Code that is only a part of a script (`haloWeightPjsr`, `haloAwareStretchPjsr`, `liftCoreJs`) has no function of its own: the caller adds it.
- About 120 scripts in `agents/` still have a loop outside a function. Left on purpose: small loops, fallbacks of the native metrics (they hardly
  ever run), and `sampleMono` (0.05 s per call, and changing `sho-palette.mjs` makes every saved narrowband preparation rebuild).
- Measure before wrapping: the watcher returns `duration_ms` per script. Where the time is PixInsight's own processes (`shoCombine`,
  `chromaSmooth`, `masStretch`, `maskedGalaxyFinish`), wrapping saves nothing.
- Whole image check (2805 scripts): 680 s in PixInsight before, 580 s after; about 89 s of that comes from the wrapped scripts, the rest is normal variation.

## Star charts and annotation without their windows (trial 2026-12-23, PI 1.9.6; SkyChartGenerator 1.0.1, AnnotateImage 2.4.0)
- `new Script(path)` throws and `Script.filePath` is read-only, so one script cannot start another. Use both tools as a library instead:
  `#define SETTINGS_MODULE "<own name>"`, `#define USE_SKYCHART_LIBRARY`, `#include ".../SkyChartGenerator/SkyChartGenerator.js"`. That one
  include also brings `AnnotationEngine` and the layers. Run it with `runPixInsight` (pi-launch.mjs). About 7 s for two overlays and two charts.
- Without `SETTINGS_MODULE` the script ends silently (exit code 0, nothing written). The library has no `Parameters`: set the engine's fields.
- Overlay: `e.Init(window)`, then `e.layers = [...]`, `e.applySTF = false` for a finished picture, `e.Render()` gives a new window.
  Chart: `e.window = w; e.SetDefaults(); e.CopyFromImage(w, {...}); e.Render()`; it writes `svgPath` / `pdfPath`.
- Finished pictures have no plate solution. `picture.copyAstrometricSolution(master)` works while both have the same size in pixels: on
  M33, 83 Gaia stars to G 11.5 land on the picture's stars with a median offset of 0.13 px.
- Drawing on a `Bitmap`: the class is `Graphics` (there is no `VectorGraphics`), and the multiply code is `ImageOp.Mul`.
- `Bitmap.save()` writes **no colour profile**, while `ImageWindow.saveAs()` embeds the window's (Display P3 here), so the same pixels look paler
  in the bitmap's file. `w.iccProfile` (ByteArray, core >= 1.9.6.1717; `isEmpty` when the file had none) gives the profile, and `addProfile`
  in `agents/ops/sky-names-draw.mjs` puts it into a JPEG without touching the pixels (2026-12-26).
- A chart needs no picture: set `centerRA`, `centerDec`, `rotation`, `mirrored`, `fieldWidth`, `fieldOutline` ({ra, dec} points) by number after
  `new SkyChartEngine; SetDefaults()`. `autoDSOLimit = false` with `dsoLimitMagnitude` keeps faint objects (IC 133) on it.
- Beside an open PixInsight the chart script has no Gaia stars (own settings). It can borrow the files: `g.command = 'configure'` with the
  `databaseFilePaths` that `get-info` returned in the open one, and an empty list at the end (`chartsCode` in agents/ops/star-chart.mjs).
- **Read `Gaia.sources` once.** `g.sources[i]` in a loop over some 30 000 stars had not ended after 7 minutes; with
  `var S = g.sources;` before the loop, search and pixel positions of a whole field (77 000 stars) take 1.5 s.
