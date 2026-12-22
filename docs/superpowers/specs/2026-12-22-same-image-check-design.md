# Same-image check: prove a cleanup did not change the images

Status: approved 2026-12-22. Step 1 of the processing-stack cleanup after `seestar-stack`.

## Why

The stack was tuned over many iterations on single images. The user wants it cleaned up without losing capabilities
(their words, 2026-12-22). The next steps move, archive and simplify a lot of code. Today nothing would notice if one of
them changed an image: there are about 830 unit tests and 6 pinned prompts, but no test runs the same input twice and
compares the pictures.

## Goals

- One command that says, stage by stage, whether today's code still makes the same images as before the cleanup.
- Real images first: the user's own Rosette, IC1805 and M33 runs, replayed without an agent.
- Every image tool runs at least once, including the ones no saved run used.
- A difference names the stage, says how large it is and shows both images.
- An intended change can be accepted, one case at a time, with a reason that stays in git.
- No tokens, ever.

## Non-goals

- Judging whether an image is good. The check only knows "same" or "different".
- Checking the agent's choices. Changed prompts still need a real run and the user's eye.
- Checking the rules on which tool the agent may call when. The unit tests cover those.
- Stacking (`seestar-stack`, WBPP) and the mosaic scripts. A full stack takes 42 minutes and has its own report.
- Running on another computer or on GitHub. It needs PixInsight, the RC-Astro plugins and the user's data.
- Fixing the faults listed under "Found on the way". The check records what the code does today, faults included.

## Anti-goals (a failure even if it works)

- Saying "all the same" when a case was skipped, refused or timed out.
- Touching the user's runs, masters, settings, taste file or an open PixInsight session.
- References that get re-recorded out of habit, so that the check always passes.

## Approaches

| Approach | Trade-off |
|---|---|
| Replay saved runs | Least work and real images, but the saved runs use only 25 of the 72 tools that work on images. |
| **Replay, plus every other tool once** | More to set up. The only one that covers capabilities no saved run used. |
| New full runs before and after | The agent chooses differently each time, so images never match. Costs tokens. |

The user picked **replay plus tools** on 2026-12-22.

## What the trials showed (2026-12-22)

Throwaway scripts, PixInsight 1.9.6, today's code, no agent. "Identical" means every pixel value is equal.

| Part | Compared with | Result | Time |
|---|---|---|---|
| Rosette colour: preparation, 5 recipes | December | identical | 1.9 min |
| Rosette colour: agent steps, 7 stages | December | identical | 0.5 min |
| Rosette colour: finalists A, B, C, their defects and the pick | December | identical | 0.2 min |
| Rosette HOO: preparation, 4 recipes, linear channels, star layers | December | identical | 1.9 min |
| Rosette HOO: agent steps, 7 stages | December | identical | 0.4 min |
| IC1805: agent steps that need no star layer, 4 stages | December | identical | 0.4 min |
| M33: preparation, 4 recipes, and agent steps, 5 stages | itself, run twice | identical | 2.1 and 1.0 min |
| L/R/G/B/Ha and S/H/O preparation on made-up channels | itself, run twice | identical | 1.2 and 0.7 min |
| The 47 image tools no saved run used, once each | itself, run twice | identical | about 1.5 min |
| 25 measuring tools and the gate battery | itself, run twice | identical | 0.4 min |
| Settings derived from the four run configs | December | same, except M33 defaults changed since | seconds |

A full check should therefore take about 12 minutes, and the tools alone about 2. (As built: 17 and 3.)

What the trials taught, and the design uses:

1. **Refused calls must not be replayed.** The HOO run sent a curve that was refused, then sent it again. Replaying both
   changed every later stage. After skipping refused calls all 7 stages matched.
2. **A dialog hangs everything.** Cropping a plate-solved image opened a question nobody could answer, and PixInsight
   waited. Every step needs a time limit.
3. **Saved runs do not last.** `giga-run` deletes all but the newest 3 runs unless they are protected, and M33's stage
   images are already gone. The check must own copies of its inputs.
4. **M33 cannot be compared with December.** Besides the missing images, its preparation changed on purpose on
   2026-12-15 (adaptive GHS, coverage levelling). References are therefore recorded from today's code.
5. **Settings must match before pixels are compared.** Preparation runs its own gradient correction when it is given no
   gradient step. Two M33 trials that differed only in that gave different images everywhere, which first looked like
   randomness.
6. **Preparation closes every open image** as its first step. The check must never run in a PixInsight the user opened.

## How it works for the user

```
node scripts/image-check.mjs                         run everything, compare with the references
node scripts/image-check.mjs --only tools            one group; or tools:run_abe, rosette-rgb, ...
node scripts/image-check.mjs --list                  the cases, what each covers, when it last passed
node scripts/image-check.mjs --record                make missing references (never overwrites one)
node scripts/image-check.mjs --accept m33:steps:stage-4-branch_detail --why "softer core on purpose"
```

What a run prints:

```
rosette-rgb:prep         21 same
rosette-hoo:steps        4 DIFFERENT, 26 same
    stage-4-branch_detail: DIFFERENT, largest 0.031, 12 % of pixels
    ... (the later ones follow from the first)
tools:run_abe            2 same
ic1805:steps             34 same, 12 without a reference
    stage-9-composition: no reference, needs IC1805_stars

DIFFERENT: 4 of 412 items. Pictures (reference | today | difference): ~/.pixinsight-mcp/image-check/results
```

The exit code is 0 when everything that has a reference ran and was identical, 1 for any difference, and 2 when nothing
differed but something with a reference could not be checked. Known gaps, such as IC1805's star steps, are printed every
time but do not fail the check: a check that always fails is soon ignored.

The picture shows reference, today and the difference made visible, side by side.

`--accept` takes the image from the last run. It refuses without a reason, when the code changed since that run, or when
asked for more than one item at a time.

## The cases

| Case | Input | What it covers |
|---|---|---|
| `rosette-rgb` | December LP master, run `fac3fa8a` | Colour-master preparation, all five recipes, the agent's steps, finalists |
| `rosette-hoo` | December Ha and OIII, run `04bd553a` | Two-channel narrowband preparation, its recipes, palette and finishing steps, finalists with RGB stars |
| `m33` | IRCUT master, run `8b431dc9` | Galaxy preparation, masked galaxy finish |
| `ic1805` | Run `bb3002bf`, from its first saved stage | Ha injection, masks, sky repair. The steps with stars wait for the Photos volume |
| `mono-lrgb`, `mono-sho` | Channels made from a 1200 px Rosette crop | The L/R/G/B/Ha and S/H/O preparation, and the older single stretch without a tournament |
| `tools` | The same crop, or a full frame where a tool needs dark sky | Every image tool that no replay uses, once each; `sho_combine` once per palette |
| `measure` | Saved finals and the crop | The measuring tools and the gate battery without the critic: their results must be equal, not only the images |

The mono channels are not real data. They prove that those paths still do what they do today, not that they do it well.

## How a case runs

- **Settings** are derived from the run config by today's code (`generateBrief`, `applyDecisionMode`) and compared with the
  reference as text. Preparation then uses these fresh settings. Without this, a cleanup of the profiles could change every
  future run while the replay, using old saved settings, stays green.
- **Preparation** runs `runDeterministicPrep` on the master, always from scratch: its cache starts empty. The gradient step
  is replayed: the recorded calls for the Rosette colour run, and preparation's own standard correction for M33, whose
  agent result was not kept (my call). Compared: each recipe's stretched and quick-finished image, the star layer, the
  prepared views, `prep-metrics`, and which recipes were made or skipped and why.
- **Agent steps** start from a saved copy of the first stage, not from the preparation just made. A fault in preparation
  then shows once instead of in every stage after it. The recorded calls run in order, straight on the tool handlers.
  Calls that were refused, only measured, or asked a model are left out, except `check_star_layer_integrity`: the star
  blend refuses without it. Each `save_variant` is a comparison point, and so is each automatic save. A step whose input is
  missing is skipped with everything built on it, and reported as not checked.
- **Finalists** are built with the recorded ranking instead of the judge.
- **The judge.** `runDeterministicPrep` gets an optional `compare` function, as the narrowband recipe stage already has.
  The check passes one that returns the recorded verdicts, to the narrowband stage too. This is the only change to the
  processing code, and a normal run behaves as before.
- **Same** means equal size, equal channel count, every pixel value equal, and the plate solution still present where the
  reference has one. There is no tolerance. The report adds whether a difference is too small to see in a 16-bit file, but
  it is still a difference until someone accepts it. Result texts are compared without the seconds some tools report.

## Keeping it safe

- **No tokens:** the agent program is removed from the check's search path and API keys from its environment. A step that
  tries to start an agent fails its case.
- **The user's settings:** a throwaway settings folder is in place before any project code loads, so the ledger, taste
  file, memory and run list are never read or written. GraXpert's model folder is linked into it, or GraXpert would not be
  found.
- **Outside influences:** `/tmp/spcc-curves-prep.json` is set aside, removed before every case and put back at the end, also
  after an interrupted check. The registry of approved images is switched off, so approving an image is not a difference.
  (Both added while building, after an unchanged second run differed.)
- **PixInsight:** if one is already open the check stops and says so. Otherwise it starts its own and stops only that one,
  by its process id.
- **Time limits:** 90 s for one PixInsight command, 5 min for one case. When one passes, the report names the step, PixInsight is restarted
  and the next case runs. The case counts as not checked.
- **Disk:** about 7 GB in `~/.pixinsight-mcp/image-check/`. Results are kept only for differences and cleared at the next
  run. The check stops below 20 GB free, like preparation does.

## References

- Images live in `~/.pixinsight-mcp/image-check/{inputs,references}/`, outside git. Inputs are copies the check owns; on
  this disk a copy of an existing file takes no extra space.
- In git: `test/image-check/cases/*.json` (the recorded steps) and `test/image-check/references.json` (a fingerprint of
  every input and reference, the commit they came from, the PixInsight, RC-Astro and GraXpert versions, and each accepted
  change with its reason). An accepted change is therefore visible in the diff of the commit that caused it.
- **Recorded before any cleanup step**, from the commit that adds the check. Where December's images still exist and the
  code has not changed since, recording also compares with them, as the trials did.
- **After a PixInsight or plugin update** the versions no longer match. The check says so first, because a difference may
  come from the update. The way out is to record again from the last commit that passed, then check the new code. The
  steps go into the skill notes.

## Finding out that something is missing

A unit test (no PixInsight, part of `npm test`) lists every image tool in the catalogue and fails when one is in neither a
replay nor a tool case. A new tool cannot be forgotten, and a tool that a cleanup removes has to be removed from the list
by hand, in plain sight.

All calls into the processing code go through one file, `scripts/image-check/stack.mjs`. When a cleanup moves code, only
that file follows.

## Proving that the check works

- Two runs without a code change: everything identical.
- One number changed on purpose in one tool, in a separate worktree: that tool's case and exactly the stages that use the
  tool are reported.
- A step made to hang: the case is "not checked", the rest still runs, the exit code is 2.
- A PixInsight left open: the check refuses to start.
- An image tool whose case changes no image is not accepted as a reference unless the case says that is expected. (Added while
  building: five cases ran, were refused or had nothing to do, and would have pinned nothing.)
- Unit tests for reading a record (refused calls, missing layers), comparing, accepting and the exit code.

Results, 2026-12-22: `fineSigma` 1.5 -> 1.6 in `shell_detail_enhance` was reported in Rosette colour stages 3-6, 8 and 9, Rosette
HOO 4-7 and IC1805 6-8, exactly the stages that use it, and nowhere else. The hang, the open PixInsight, Ctrl-C and a check
that was killed (while PixInsight started, and during a case) were tried for real. The RGB stars on the HOO finalists equal
December's. IC1805's star steps are still untried: they need the Photos volume.

## Limits

- One setting per tool. A change that only shows at another setting can slip through.
- The replays cover what those four runs did, on data from the Seestar and one older camera.
- The RGB star layer of the HOO run is taken from December: preparing it again needs an agent for the gradient. Stretching,
  registering and blending that layer, and the finalists with their stars, are checked. (Found while building.)
- It is exact on this Mac only. Another machine may round differently.

## Found on the way, for the `giga-run` step

Not part of this work, and not fixed by it:

- `subtract_sky_plane` and `run_graxpert_bge` refuse any image with a median above 0.02 as "looks stretched". All three
  linear Seestar masters are above that (0.021, 0.034, 0.053), so the agent can never use these two tools on Seestar data.
- `run_lhe` is in the catalogue but always answers that it is disabled.
- `align_to_reference` leaves a colour target under the name stored in the file instead of the name it was given.
- `run_spcc` takes its camera curves from `/tmp/spcc-curves-prep.json`, which every colour preparation on this Mac overwrites:
  after preparing another target it calibrates with the wrong camera. The check found this by itself (second run, unchanged code).
- `add-rgb-stars.mjs` only works when started from the project folder.

## Left to the builder

File layout inside `scripts/image-check/`, the picture's layout, the exact arguments of each tool case, and whether the
cases share one PixInsight session, as long as a case's result does not depend on the cases before it.
