# One command from Seestar subs to masters, with WBPP doing the stacking

Status: approved 2026-12-22. Part of the processing-stack cleanup.

## Why

The Seestar is the user's active camera. The Canon data was old images being reprocessed. Today a Seestar target takes
several manual steps before a processing run:

- WBPP is set up and run by hand.
- WBPP kept the Rosette's 30 s and 60 s subs apart, so a one-off script combined them.
- Ha and OIII came from PixelMath typed into PixInsight on 2026-12-09. The formula is only in the skill notes.
- The run configs were written by hand.

The user wants one command for this, with WBPP still an option (their words, 2026-12-22). They chose "WBPP inside": the
command runs WBPP itself.

## Goals

- One command turns one or more folders of Seestar subs into a colour master, plus Ha and OIII for dual-band (LP) data,
  plus starter configs for `giga-run`.
- Subs of different exposure lengths end up in one master.
- A master the user made in WBPP by hand can be used instead of a folder of subs. Everything after stacking is the same.
- The dual-band extraction is a tested tool, with the leak correction measured on the Rosette.
- The command works whether or not PixInsight is already open.

## Non-goals

- Canon preprocessing. It stays on `feat/colour-preprocessing`, unmerged.
- A stacker of our own. Mono stacking (`scripts/calibrate-integrate.mjs`) and Seestar mosaics (`astro-tools mosaic`) are
  unchanged.
- Drizzle above 1x. The user's masters are all drizzle 1x.
- Starting an agentic run. The command writes the configs and stops.
- The agent's own `extract_pseudo_oiii` tool (blue minus a quarter of red). It is handled in the `giga-run` step of the
  cleanup.

## Anti-goals (a failure even if it works)

- Reporting success when WBPP skipped or failed a step.
- Changing the user's subs, their hand-made masters, their saved WBPP settings, or stopping a PixInsight they opened.
- Filling the disk.

## What the trial showed (2026-12-22)

20 copied Rosette subs (10 x 30 s, 10 x 60 s), PixInsight 1.9.6, WBPP 3.2.2, launched with
`-n --automation-mode -r=WBPP.js,automationMode=true,... --force-exit`.

| Question | Result |
|---|---|
| Runs without its window? | Yes, 0.7 min for 20 subs. File names with spaces are fine. |
| Mixed exposures in one master? | Yes, with `lightExposureTolerancePost=60`. |
| Drizzle? | Yes, 1x. Not a documented setting; a small "pipeline builder" script turns it on. |
| Local normalisation, weighting, rejection, autocrop, plate solution? | Yes with PixInsight closed. 18 of 20 subs used; WBPP's weight limits dropped two. |
| Same colour response as the December master? | Yes. G/R 0.366 and B/R 0.294, against 0.366 and 0.284. |
| With another PixInsight open? | Stacks and drizzles, but the plate solution fails: the second copy has no star database set up. |
| Exit code? | **0 even when plate solving failed.** It cannot be trusted. |
| The user's settings? | All 4,209 entries in the core settings file were identical afterwards. The second copy created its own settings files, and one stray file landed in the folder it was launched from. |
| Disk? | About 185 MB of working files per sub, so about 140 GB for the 760-sub Rosette. |

Not tried yet: a full-size stack, several folders at once, and strongly rotated fields.

## Approaches considered

1. **WBPP inside** (chosen by the user). The command launches WBPP and does the rest. It uses the stacker behind the
   approved Rosette and adds the least code. It depends on WBPP's command-line mode, which a PixInsight update could
   change.
2. Both stackers, chosen per run. More control over rejection and cropping, but two stackers to maintain. Ours has no
   drizzle, and no sign was found that it has run on Seestar data.
3. Our stacker only, WBPP by hand. Independent of WBPP's command line, but the most new work.

## Design

### Commands

Two new commands in `scripts/astro-tools.mjs`, next to `mosaic` and `crop-solve`:

```
astro-tools seestar-stack --lights <folder> [--lights <folder>]... --name Rosette --out-dir ~/AstroWork/NGC2239
astro-tools seestar-stack --master <WBPP master.xisf> --name Rosette --out-dir ~/AstroWork/NGC2239
astro-tools dual-band     --in <colour master.xisf> --out-dir <folder> [--name Rosette] [--leak-g 0.36 --leak-b 0.28]
```

`seestar-stack` options: `--no-drizzle`, `--keep-work`, `--dry-run`, `--force`. It needs exactly one of `--lights` and
`--master`. It calls the same extraction as `dual-band`.

### What the user gets

```
~/AstroWork/NGC2239/
  Rosette_LP_RGB.xisf          colour master, drizzled and cropped
  Rosette_LP_RGB_full.xisf     the same before cropping
  Rosette_LP_Ha.xisf           LP data only
  Rosette_LP_OIII.xisf         LP data only
  Rosette_LP_rgb.json          giga-run config for the colour master
  Rosette_LP_hoo.json          giga-run config for Ha + OIII with RGB stars (LP data only)
  Rosette_LP_report.md         subs used and dropped, exposures, crop, leak check, warnings
  Rosette_LP_wbpp.log          WBPP's own log
```

The name carries the filter because one target can have both LP and IRCUT subs. WBPP named the trial's mixed 30 s + 60 s
master "60.00s", so the real exposures go in the report and the config name.

With `--master`, the master is left where it is and the configs point to it. No `_RGB` copy, `_full` or log is written.

### Steps

1. **Read the subs.** Take `.fit` / `.fits` files only and read their headers. Group them by filter; each filter becomes
   its own master. Stop if a group mixes image sizes, has fewer than 3 subs, or is not from a Seestar (`CREATOR` starts
   with "ZWO Seestar").
2. **Check before starting.** Stop if free disk space is under 200 MB per sub plus 20 GB, if an output exists (unless
   `--force`), or if the work path contains a space. `--dry-run` prints the groups, the disk estimate and the WBPP
   command, then stops.
3. **Run WBPP** once per filter group, from its own work folder under the output folder. Fixed settings: combine
   exposures, fast integration off (WBPP otherwise switches it on at 200 subs), drizzle 1x, local normalisation and
   autocrop on. The subs are only read. A time limit scaled to the number of subs stops the PixInsight that the command
   started, and no other.
4. **Judge the result from WBPP's log and files, never its exit code.** A missing master (drizzled, unless `--no-drizzle`) or
   a failed stacking step is a failure: keep the work folder, name the step, exit 1.
5. **Plate solution.** If the master has none and the watcher is running, solve it there with the existing solver. If
   that is not possible, keep the masters, say so plainly, and exit 3 (as `crop-solve` does now).
6. **Dual-band extraction** for LP data (below).
7. **Write the configs and the report**, then delete the work folder unless `--keep-work` was given.

WBPP does not reuse finished steps between unattended runs, so an interrupted run starts again. The December WBPP run of
760 subs took 14.5 minutes, with fast integration on for the 60 s subs; combining the two exposures took about 6 more.

### Dual-band extraction

From the linear colour master, with no rescaling:

- Ha = R
- OIII = max(0, 0.7 (G - 0.36 R) + 0.3 (B - 0.28 R))

This matches the user's December OIII file to 1.5e-8. It runs in PixInsight through the same launcher, so the plate
solution and header values are carried over.

The leak factors stay fixed at 0.36 and 0.28 unless overridden. The command also measures them (10th percentile of G/R
and B/R over the brightest 20 % of R blocks) and reports the result, but never applies it by itself. The check reads
0.37 / 0.28 on the Rosette and **0.19 / 0.22 on the user's Veil East master**. Whether that is noise (79 x 20 s) or a
real difference is not known, so a reading more than 25 % away from the factors in use gives a warning in the report.

### Configs

- Colour: `files.RGB`, pixel scale from the header, `decisionMode: "tournament"`, and the model block of the user's
  Rosette tournament config. Colour calibration by filter: LP uses `Seestar-LP-R/G/B`; IRCUT uses
  `Sony Color Sensor R/G/B-UVIRcut`, as in the user's M31 and M33 configs.
- HOO: `files.Ha` and `files.O`, starless, `hooOWeight` 1.0, stars from the colour config, as in the user's Rosette HOO
  config.
- An unknown filter still gets a master, but no config. The report says why.

### Docs to correct

- `scripts/calibrate-integrate.mjs` says WBPP cannot be run headless. That is no longer true.
- The skill gets a short "Seestar subs to masters" section. `narrowband-sho.md` points to `dual-band` in place of the
  typed PixelMath.

## How we will know it works

- Unit tests: grouping by header, the pre-start checks, the WBPP arguments, reading outcomes from WBPP logs, the formula,
  and the configs. Two real logs are needed as samples, one clean and one with the failed plate solution. The second
  trial's log was not kept, so both come from repeating the 20-sub trial (under a minute each).
- `dual-band` on the December Rosette master matches the December Ha and OIII files to 1e-6.
- The 20-sub trial through the real command, with PixInsight closed and with it open.
- One full run on the 760 Rosette subs, compared with the December master: background noise and star size within 5 %.
  This takes roughly 20 minutes and about 140 GB of temporary disk, and uses no agent tokens.
- The user looks at the new and the December master side by side before relying on the command.

## Left to the builder

- Module layout and names, and how the log is parsed.
- How subs reach WBPP: a folder of links, or a file list. Commas separate WBPP's arguments, so a path with a comma must
  be handled or refused.
- The time limit formula.
- Whether to port `scripts/compare-masters.mjs` from `feat/colour-preprocessing` for the full-run comparison.

## Calls made here that the user can overrule

- One master per filter; LP and IRCUT subs are never mixed.
- Working files are deleted after a good run.
- Leak factors are fixed, with a warning when the check disagrees.
- The uncropped master is kept, because field rotation can make WBPP's crop severe.
- New configs use tournament mode.
