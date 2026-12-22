# Widefield mosaic: one command for the panels, and the finishing steps as commands of their own

Status: approved 2026-12-22. Step 2 of the processing-stack cleanup, after the same-image check.

## Why

The two approved Milky Way mosaics were made with scripts that live only in `~/AstroWork`. They are near-copies with
folder paths and panel names written in, they have no tests, and running an old one again overwrites the approved files.
The finishing steps beside them (sky, star colour, lift) also went into nine other approved pictures, and nine copies of
them exist. Some variants are only on the Photos volume. The user wants the stack cleaned up without losing capabilities.

## Goals

- One command that turns any number of finished panel masters into a solved mosaic, ready for a run.
- After the run, the same command finishes the picture the way the approved mosaics were finished.
- Each finishing step also works alone, on any picture, Seestar included.
- The approved three-panel mosaic can be rebuilt pixel for pixel.
- The maths runs in Node, so `npm test` covers it without PixInsight.

## Non-goals

- The Seestar mosaic mode (`astro-tools mosaic`: many short subs) stays as it is.
- Offering these steps to the agent inside `giga-run`. That belongs to the `giga-run` step of the cleanup.
- Choosing settings from the picture. Settings keep the values the approved pictures used, and can be changed.
- The M42 warm shift (`warm.mjs`), tuned to one nebula. Its recipe stays in `processing-knowledge.md`.
- Changing or deleting anything in `~/AstroWork`. The old scripts stay until the user says otherwise.

## Anti-goals (a failure even if it works)

- Overwriting an approved mosaic or a file the command did not make.
- A mosaic that looks fine but was joined with a panel that failed to calibrate or solve.
- Stretching the nebula or star clouds with the stars still in the picture, unless asked for by name.

## Approaches

| Approach | Trade-off |
|---|---|
| Move the scripts as they are | Least work. The near-copies stay, new panels mean editing code, no tests. |
| **One command, finishing steps as commands of their own** | More work. Every option stays and it can be proven. |
| One engine with the Seestar mosaic | One tool, but it puts a working one at risk: that one averages many subs on an equatorial canvas, this one joins a few finished panels along the galactic plane. |

The user picked **one command** on 2026-12-22.

## What the trials showed (2026-12-22)

Throwaway copies of the old scripts, today's PixInsight 1.9.6, results in a scratch folder. "Identical" means every pixel.

| Part | Compared with | Result | Time |
|---|---|---|---|
| 3 panels prepared from their masters | December | identical | 30 s |
| Three-panel mosaic, coverage and fill | December (approved) | identical | 4 s + 2 s |
| Two-panel mosaic, made with the three-panel script | December (approved) | differs by at most 0.00012 | 3 s |
| Joining in Node, coordinates from PixInsight | the same in PixInsight | identical, 2 and 3 panels | 1.5 s |
| Coverage and fill in Node | the same in PixInsight | identical | 1 s |
| Sky fit, star colour, lift in Node (Rosette) | the old scripts | identical | 1 + 3 + 2 s |

- The two-panel difference comes from the older two-panel script: it rounds the panel gains to 4 decimals and picks its
  noise blocks by green instead of brightness. The new command keeps the three-panel way.
- Star colour took 90 s in PixInsight and takes 3 s in Node.
- **The old lift brightens the stars too.** On the Rosette the share of star pixels went from 0.28 % to 0.33 %. Lifting
  only the starless layer and putting the stars back gave 0.26 %, with the same nebula.
- The image files that went into December's finishing steps are gone, and so is the straight-edged three-panel mosaic.

## How it works for the user

```
node scripts/astro-tools.mjs widefield --plan milkyway.json --draft      quick picture of the layout, both projections
node scripts/astro-tools.mjs widefield --plan milkyway.json              panels -> solved mosaic + config for a run
node agents/llm/giga-run.mjs --config <the config it wrote>                 (as today; costs tokens)
node scripts/astro-tools.mjs widefield --plan milkyway.json --finish <the run's final .xisf>
```

The plan names the panels:

```json
{
  "name": "MilkyWay_Sgr_Aql_Cyg_Mosaic", "outDir": "/path/to/folder",
  "projection": "plate-carree", "scale": 72, "reference": "AQL",
  "panels": [
    { "id": "CYG", "master": "/path/cyg.xisf", "filterSet": "Canon Full Spectrum" },
    { "id": "AQL", "master": "/path/aql.xisf", "filterSet": "Canon Full Spectrum" },
    { "id": "SGR", "master": "/path/sgr.xisf", "filterSet": "Canon EOS 60D", "denoise": { "amount": 0.75, "detail": 0.15 } }
  ]
}
```

| Setting | Default | Other choices |
|---|---|---|
| `projection` | `plate-carree` (curved frame edges, the user's preferred look) | `gnomonic` (straight frame edges) |
| `scale` | the coarsest panel's own scale, at two digits (72.3 → 72, 2.37 → 2.4) | arcsec per pixel |
| `reference` | the panel that overlaps the most others; on a tie the largest shared area, then the first one | a panel id |
| `match` per panel | `per-channel` (approved) | `common`: one gain for all colours |
| colour curves per panel | `filterSet`, or `red`/`green`/`blue` names as in a run config | `"prepared": true`: the panel is already flat and calibrated |
| `denoise` per panel | none | NoiseXTerminator amount and detail, before calibration |
| `pixelScale` per panel | read from its plate solution | arcsec per pixel |

### What the command does

1. **Check the plan** before opening PixInsight: files exist, ids differ, the reference is one of them, curves are known.
   A master without a plate solution is refused with the `crop-solve` line that fixes it.
2. **Prepare each panel**: GradientCorrection, per-channel ABE degree 1, optional NoiseXTerminator, SPCC with that camera's
   curves. The curves go into the command's own work folder, never the shared `/tmp` file. A panel that fails stops the
   command and is named.
3. **Join**: PixInsight only supplies coordinates (panel edges, and a 16 px grid per panel). Node does the rest: galactic
   canvas, bilinear sampling, matching on 32 px overlap blocks (clipped least squares, offset from the darkest 30 %),
   700 px feather at 60"/px times inverse noise variance.
4. **More than three panels**: a panel that does not overlap the reference is matched through a neighbour that is already
   matched. A panel that touches no other is refused.
5. **Solve** the mosaic without hints (as `crop-solve` does), write the coverage mask, and fill the empty outline with sky
   level and seeded noise. The joined and the filled version carry the same plate solution. A mosaic that does not solve is
   kept and reported, without a run config.
6. **Write the run config**, with the settings of the approved three-panel run (`spcc.precalibrated`, no border crop, the
   same models). The recipe tournament is not switched on, because it is untried on these fields. It never starts a run.
7. **Report**: gains, offsets, overlap blocks, noise and coverage per panel, as JSON and as a short text.

`--draft` stops before step 2. It writes one picture per projection from the masters, with panel outlines, and the sky area
each combination of panels covers. The user picks the projection from pictures, not from names.

Finished parts are reused when their inputs and settings are unchanged, and made again when they are not. An existing
mosaic is replaced only with `--force`, and a file this command did not make is never replaced, with `--force` either. If PixInsight is open with the watcher it is used, and only windows the command
opened are closed. Otherwise the command starts its own PixInsight and closes it.

`--finish` runs the finishing steps below with the settings of the approved mosaics: sky fit without the outline (blocks
whose median is at least 0.01 once the outline is black, as in December), star split, star colour 1.5 from the joined linear
mosaic, lift of the starless layer (midtone 0.387), stars back, outline. `--with-stars` uses December's order instead:
stars back, outline, lift of everything.

### Finishing steps for any picture

| Command | What it does | From |
|---|---|---|
| `sky-fit` | degree-2 surface per channel through the darkest 30 % of 64 px blocks, sky to neutral grey | `bgmeasure`, `bgfit`, `post` |
| `star-colour` | star colour from the linear master, at `--strength 1.5`; finds the crop offset itself | `starcolour` |
| `star-colour --reduce 1.5` | smaller stars: brightness curve on the star layer, colour kept | Crescent `finish` |
| `white-cores` | clipped star cores to white, from the linear master | `coreclip` (M42, M45, Crescent, M8/M20) |
| `green-cast` | takes out a broad green excess, brightness unchanged | `deolive` |
| `lift` | brightens to a target median or a fixed midtone, colour ratios kept | `lift` |
| `outline` | puts the black outline back, 1 px soft edge | `mosaic-reblack` |

Each writes a new XISF and a 16-bit PNG and leaves its input alone. `star-split` exists already and is used for the split.

- **`lift` leaves the stars alone by default.** It takes the starless and star layers (or splits the picture itself), lifts
  only the starless one and puts the stars back. `--with-stars` repeats the old lift, for rebuilding an approved picture.
  **This changes the look of future pictures slightly: smaller stars than the December mosaics.**
- **`star-colour` for unmodified cameras.** The old script always sets green midway between red and blue, because the
  full-spectrum 30D leaks infrared and turns stars magenta. That stays the default, since every approved picture used it.
  `--measured-green` keeps the measured green instead, for Seestar and stock cameras.
- **`star-colour --clip <level>`** treats pixels above that level in the linear master as white, as for M45, the Crescent
  and M8/M20. `white-cores` takes `--from` and `--span` (M42 0.45 and 0.30; M8/M20 0.050 and 0.008). The clip level depends
  on the stack, so `white-cores` has no default and prints the master's brightest levels when `--from` is missing.
- Without `--clip`, the white balance uses stars whose red and blue are below 0.085 in the linear master, as in the
  approved widefields. `--max-level` changes that, for masters with a brighter sky.
- A picture smaller than its linear master is placed by its stars. If the best place does not stand out clearly, the step
  refuses instead of guessing.
- `star-colour` warns below 1,000 usable star pixels and refuses when there are none. The rejected common-gain mosaic had
  256, which gave weak colour. The approved one had 6,458.

## How it is built

| File | Holds |
|---|---|
| `agents/ops/widefield.mjs` | canvas, projections, grid lookup, matching, joining, coverage, fill (Node only) |
| `agents/ops/widefield-run.mjs` | the plan, the PixInsight steps, reuse of finished parts, config, report, `--finish` |
| `agents/ops/finish-field.mjs` | the finishing steps |
| `scripts/astro-tools.mjs` | the commands |

- Reused as they are: `readXisf`, `writeXisf`, `runGC`, `runPerChannelABE`, `nxtSettings`, `resolveSpccProfile`,
  `loadSpccCurves`, `cropSolve`, `starSplit`.
- Its own PixInsight with the watcher: as the same-image check starts it (`scripts/image-check/session.mjs`), moved to
  `agents/ops` if both need it.
- Stays in PixInsight because its own blur is part of the result: `green-cast` and the mask of `white-cores`.
- The order of the panels in the plan is the order they are added up, so the same plan gives the same pixels.

## How we know it still makes the same mosaics

1. Three-panel plan from the masters: panels, mosaic, coverage and fill identical to the approved files. The stored panel
   scales (72.3, 72.1, 40.8) are given in the plan, because December used them typed in.
2. Two-panel plan: at most 0.00013 from the approved file, for the reason above.
3. Straight-edged projection, and `common` gain: identical to the old script, run on the same panels.
4. `sky-fit`, `star-colour`, `lift --with-stars` and `green-cast`: identical to the old scripts on the Rosette. `outline`
   and the choice of sky blocks: identical on the three-panel mosaic. The crop offset: found on a cropped Rosette.
5. `white-cores`, `--reduce` and `--clip`: identical to December's code on the Rosette. That code was recovered from this
   project's session records of 2026-12-03 (`coreclip.mjs`, `finish.mjs`, the clip edit of `starcolour.mjs`). The files
   themselves are on the Photos volume; when it is connected they are compared once more.
6. The new plate solution is compared with the approved one, and both with the true positions the canvas geometry gives.
7. The same-image check gets a `widefield` group (join, fill and each finishing step on small inputs), and passes in full
   before and after. No existing case may change.
8. New unit tests: projections there and back, a made-up sky cut into four panels and joined again, a panel without
   overlap, clipped fits, refusals, and that nothing is overwritten without `--force`.

No tokens are used for any of this. A real agentic run on a mosaic is not part of it.

### Results (2026-12-22, PixInsight 1.9.6)

| Point | Result |
|---|---|
| 1 Three panels from the masters | Prepared panels, joined mosaic, filled mosaic and coverage: every pixel identical. 227 s, of which the solve about 170 |
| 2 Two panels (60"/px) | At most 0.000122 from the approved file; identical to the old three-panel script's version of it. 115 s |
| 3 Straight-edged, common gain | Identical to the old script |
| 4 Finishing steps on the Rosette | `sky-fit`, `star-colour`, `lift --with-stars`, `green-cast`: identical. December's whole chain, run unchanged on a stand-in for a run's picture of the three-panel mosaic, equals `--finish --with-stars` in every pixel |
| 5 `--clip`, `--reduce`, `white-cores` | Identical to December's recovered code. Not yet compared with the files on the Photos volume (not connected) |
| 6 Plate solution | Three panels: the same solution as the approved one. Two panels: 95 % of the covered area within 13.9 px of the true position, the approved one 16.3 px |
| 7 Same-image check | 12 new cases, 32 items. Full check on the branch: 384 items the same, none different (15 minutes). 10 star items of IC1805 still have no reference, because the Photos volume is not connected. The stretch warning came after it; the 12 cases were run again with it and are the same |
| 8 Unit tests | 63 new tests, and 3 for the same-image check |

Decisions made while building, beyond what the design says:

- On equal numbers of overlaps the reference is the panel that shares the most sky. Panels that share fewer than 20 blocks of
  32 px count as not overlapping.
- The default scale has two digits, so that a Seestar mosaic at 2.37"/px does not become 2"/px.
- `plate-carree` stretches a field sideways by 1/cos(galactic latitude): nothing on the Milky Way, 32 % at M81. The command
  warns from 3 % on and names `gnomonic`; the default stays as approved.
- A picture whose place in a larger linear master is unclear is refused. The old script took the best guess.
- Files the command did not make are never replaced: mosaic, config, prepared panels, star layers.
- `star-colour`, `lift` and `white-cores` write the finished picture, not the star layer alone.

## Documents

`SKILL.md` gets the commands. The lines in `processing-knowledge.md` that point at `~/AstroWork` and at the Photos volume
name the new commands instead, and keep the recipe values. `CLAUDE.md` gets one line under Key Commands.

## Left to the builder

File formats of the report, the exact wording of messages, how the draft is drawn, and test layout.
