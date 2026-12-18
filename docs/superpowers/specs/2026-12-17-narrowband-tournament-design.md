# Recipe tournament for narrowband (HOO / SHO) runs

Status: design, 2026-12-17. Branch `feat/recipe-tournament`.

## Why

The user wants the Rosette (NGC2239) HOO version (Ha + leak-fitted OIII from the Seestar LP dual-band stack, true-colour
RGB stars added at the end) processed with the tournament: several stretches compete, the critic ranks three finalists,
the user picks one in the editor's picker and can steer it in words. The RGB-only tournament run of the same master
(run fac3fa8a, 2026-12-18) came out all Ha red: the OIII teal of the user's kept `agentic_rgb2/Rosette_final` cannot be
recovered from the RGB master alone, so the HOO route is the one that matters for this target.

Today a narrowband config (`files.Ha` / `files.O` / `files.S`) goes to `runNarrowbandPrep` (agents/llm/narrowband-prep.mjs),
which stretches each starless channel with seti only and never runs the recipe round. giga-run builds finalists only
when `brief._tournament.winner` exists, so a `decisionMode: "tournament"` HOO run ends in one agent finish with no
finalists, critic ranking or picker entry.

## Goals

- `decisionMode: "tournament"` works on narrowband configs (HOO and SHO): recipe round, three finalists, critic
  ranking, picker entry, steering.
- Each recipe stretches every channel on its own (unlinked, to the same sky level, as the prep does now), then builds the
  palette composite. The critic judges the composites.
- On a starless deliverable with `files.stars.rgbConfig` (the HOO Rosette), **every finalist gets the RGB stars**
  (user's choice, 2026-12-17), so the picker shows what the user would get.

## Non-goals

- No change to the RGB / LRGB tournament path.
- No new recipes; seti, ghs3 (with the adaptive GHS round) and mas, as on RGB.
- No change to the classic (non-tournament) narrowband run.
- No new palette logic: the composite is built the way prep builds it now (`shoCombine`, hue shift + SCNR for SHO).

## Anti-goals (a failure even if it works)

- A linked stretch of the composite: it buries the OIII under the Ha and gives back the all-red look.
- Stars blended into the nebula before or during a stretch (user rule: stars and object apart).
- Finalists in the picker without stars on a run whose deliverable has RGB stars.

## Approaches considered

1. **Each recipe stretches every channel, then builds the composite** (chosen). Fits the existing recipe round: the
   round clones the target view per recipe and calls a stretcher on the clone; for narrowband the stretcher fills the
   clone with that recipe's composite, built from the linear starless channel snapshots. Keeps the unlinked per-channel
   normalisation that keeps OIII visible.
2. Stretch the linear palette composite as one image with each recipe. Smallest change (the RGB code as is), but the
   shared stretch buries OIII. Rejected (anti-goal).
3. No recipe round, only finalists from the classic seti prep. Cheap, but nothing competes on the stretch, which is
   where the gains on IC1805 and the RGB Rosette came from. Rejected.

## Design

### Recipe round on the narrowband path (narrowband-prep.mjs)

- After the classic chain has built the initial composite (the `targetName` view, which the round clones), and only
  when the brief is a tournament, run `runRecipeStage` (agents/llm/recipe-stage.mjs) with narrowband stretchers:
  - for each channel (H, O, and S for SHO): open its linear starless snapshot (`result.narrowband.linearStarless[key]`).
    Today the snapshots are written to the run's prep folder only, so on an NB-cache hit they point into an earlier
    run's folder, which may be gone. The NB cache saves the snapshots too from now on; a tournament run whose cache
    entry lacks them treats the entry as a miss and runs the channel chain;
  - stretch it with the recipe:
    - seti: `setiStretch` with the prep's settings (target, hdr 0.25 / 0.35, headroom);
    - ghs3: per-channel adaptive GHS (one `createAdaptiveGhs` instance per channel, measured on that channel) with the
      ghs-fixed / ghs-faint / ghs-body sub-round, falling back to `ghsTwoPassStretch` with `ghs3Params` when adaptive is
      off or fails;
    - mas: `masStretch` with `targetBackground` = the prep's target;
  - the prep's per-channel post-stretch NXT (`nb.nxtPost[key]`), then star-residual repair when the config asks for it;
  - save the stretched channels in the recipe's folder (`prep/recipes/<recipe>/FILTER_<key>.xisf`);
  - build the composite exactly as prep does (`shoCombine` with the palette, gains, hoo O weight; hue shift + SCNR for
    SHO) and assign it into the round's clone; close every temporary view.
- `postStretch` for narrowband is the empty-sky neutralisation only (`neutralizeSky` taper 'auto' on the composite; no
  coverage map on these masters). NXT has already run per channel.
- The round's `noiseCheck` / retry for adaptive GHS work on the composite as on RGB.
- After the round: the winner's composite is already in `targetName` (existing behaviour); also reload the winner's
  saved channels into `FILTER_Ha` / `FILTER_O` / `FILTER_S`, recompute `result.stats` for them and the composite, and
  set `result.tournament` the way the RGB path does, so giga-run seeds `brief._tournament` and the finalists.
- Any failure in the round logs and keeps the classic seti composite (as on RGB).
- Quick finishes on narrowband are starless (no star view in the narrowband prep). On a starless deliverable that is by
  design, not a defect: the round records it so the finalists step does not mark them "no stars".

### Finalists on a starless deliverable (finalists.mjs, giga-run.mjs)

- When the run plans RGB stars (`planRgbStars` returned `{ stars }`): build A, B and C from the starless images as
  today, with no "no stars" defect and the "between" bracket allowed (A and the winner's quick finish are both
  starless).
- Before rendering each finalist: save the starless finalist as `<target>_<run>_finalist_<L>_starless.xisf`, run
  `addRgbStars` on it to `<target>_<run>_finalist_<L>`, and render the XISF, PNG, the three JPEGs and the thumb from
  the starred result. The first call registers the RGB star layer; the later calls (and the main export) reuse it with
  `reuseReg`, so only the first pays for RGB prep and registration.
- Defect gates run on the starless finalist (what the agent's gates measure); the critic ranks the starred finalists.
- If the stars step fails for a finalist, that finalist is exported starless and marked "no stars" (never the critic's
  pick while a starred one exists); the run does not stop.
- finalists.json records both files per finalist (`xisf` = starred, `starlessXisf`).

### Steering a narrowband finalist

- A steer from a narrowband finalist starts from its `starlessXisf` (giga-run already has `--base-starless`), works on
  the starless image only (the agent never blends stars on a starless deliverable), and its result gets the RGB stars
  with the reused registration before the steer's previews are rendered. The steer folder holds both versions.

## Constraints

- PJSR stays ES5-style in snippets; V8 runtime. No spaces in star-registration output paths (StarAlignment).
- Close every view the round and the finalists open; memory is tight with two or three channels per recipe.
- Tests run without PixInsight, through the existing `ops` seams in recipe-stage.mjs and finalists.mjs.
- The tool-definition size test is not affected (no new agent tools).

## Left to the builder

- Where the narrowband stretchers live (a new small module next to narrowband-prep.mjs is fine).
- The exact names of the saved channel files inside each recipe folder.

## How we will know it works

- Unit tests: narrowband stretchers build a composite per recipe and close their views; the round reloads the winner's
  channels; finalists on a starless deliverable call the stars step once with registration and then with reuse, render
  from the starred files, and fall back to a marked starless finalist when the stars step fails; a narrowband steer
  starts from the starless finalist.
- Live: the Rosette HOO tournament (config from `NGC2239_HOO_agentic.json` plus `decisionMode: "tournament"` and the
  Opus critic) produces three starred finalists in the picker, with the OIII teal centre visible, compared with the
  user's `agentic_rgb2/Rosette_final.xisf`.
