# Steering a run: design

Date: 2026-12-11. Builds on the recipe tournament (`docs/superpowers/specs/2026-12-10-recipe-tournament-design.md`, branch `feat/recipe-tournament`). Status: approved by delegation. On 2026-12-11 the user agreed the behaviour and the approach, then said "go ahead on your own, you are running unattended until morning"; the calls below are mine and marked as such.

## Why

The tournament ends with three finalists, and all the user can do is pick one. On IC1396 that was a dead end both ways:
- The first run (`run_2026-12-11_9beeeed0`) found far more structure than the user's approved IC1396, but the colour was salmon pink and the contrast between nebula and sky looked cut out.
- The rerun with the user's taste line (`run_2026-12-11_235bd6ed`) got the deep crimson colour right, but it was much dimmer and lost most of that structure.

What the user wanted lay between the two, and nothing let them ask for it. The data holds more than the runs keep. Inside the rerun, the ghs3 quick finish from the recipe stage (bright pink, grainy) showed every dark lane and filament, and the critic put it last with low confidence, so the agent never worked from it.

Disk space is also becoming a problem. `~/.pixinsight-mcp/runs/` holds 5.7 GB in 8 runs, about 750 MB each (recipe images about 400 MB, the agent's saved versions about 340 MB). Dead ends should be discardable and their space reclaimed.

## What the user gets (agreed 2026-12-11)

**A set of images to judge, all comparable.** After a run, the picker shows every recipe's quick finish alongside the finalists. Each has stars and the same quick finish, so it can be compared with the others; starless working images are not shown. The agent's intermediate curves steps are not shown as images.

**Steering in words, unattended.** The user starts a run, leaves it, and comes back later; a run never pauses for input. On any image in the set they can type how to carry on. Their own examples:
- "this one's detail, but a less glaring colour" (detail from one image, colour from another)
- "move slightly more towards orange from the final colours"
- "shrink the stars a bit"
- "stop" / "stretch more"

Each steer runs in the background and adds a new image to the set, labelled with what was done (for example `D: from A, hue +8° towards orange, stars at 70%`). The user comes back later to judge it. A steered image can be steered again.

**Discard with a reason.** The user marks any image in the set as a dead end and says why. The reason is recorded as a preference (the critic and taste notes learn from it), and the image's files are deleted.

**Settle.** When the user picks a final for a run, it is exported as today (`<target>_giga.*`). The run's remaining working files are then deleted, keeping only what a later look needs: the final, each image's JPEGs and the run's records.

**Safe from cleanup.** Start-up cleanup never deletes a run the user is still steering (picked from but not settled). Settling makes it ordinary again.

## Goals

- Steer from any image in the set, in the user's own words.
- Common requests (colour, saturation, stretch, star size, detail from one and colour from another) finish in about a minute, with no agent and only a cheap model call.
- Requests the fixed adjustments cannot cover go to a short agent session.
- Every new image says exactly how the words were read, so a misreading is visible at once.
- Discarding or settling frees the disk space immediately.

## Non-goals

- Pausing a run for input, or live steering while the agent works.
- Showing the agent's curves steps as images.
- A slider interface. The words are the interface; the fixed adjustments sit behind them.

## Anti-goals (a failure even if it works)

- A steer that silently does something other than what was asked: the reading must always be shown.
- Steering that costs an agent session for a simple colour or star change.
- Steering that destroys the original: every steer writes a new image and never changes the one it started from.
- Cleanup that deletes a run the user is still working on, or keeps dead ends forever.

## Constraints

- Defaults and existing behaviour stay unchanged, and `npm test` must pass. Gates mode is untouched; the feature applies to tournament runs.
- PixInsight is one instance driven over the file bridge. Steering jobs run one at a time and never while a pipeline run is using PixInsight. When PixInsight is not running, a job waits in the queue and the picker says so.
- PJSR snippets stay ES5-style, and paths are quoted safely, as elsewhere.
- Cost: the word-reading call uses a cheap model; agent sessions are capped in turns.
- The existing star rules apply: no star erosion or thresholding. Smaller stars come from blending the separate stretched star layer back in more weakly.

## Approaches

1. **Every steer goes to the agent.** Each request starts a short agent session from that image's working files. It understands anything, but every steer costs minutes and tokens, and the results vary.
2. **Fixed adjustments only, no agent.** Deterministic adjustments in PixInsight, in seconds. Cheap and repeatable, but nothing outside the set; the words would only be recorded as reasons.
3. **Words, with both routes (chosen).** A cheap model turns the words into fixed adjustments when they fit, and hands anything else to an agent session. Picked because the user naturally describes changes in words, and most of what they described is quick, cheap work. The agent route's minutes don't matter to someone who comes back later anyway.

Build order: the fixed adjustments first (they cover all of the user's examples), then the agent route.

## How it works

### What each image keeps

Every image in the set (recipe quick finishes, finalists, steered images) is a **candidate**. It needs only:
- one composite XISF, the image the user sees, with stars;
- its JPEGs: full frame, 1:1 core and 1:1 edge for finalists and steered images. Recipe quick finishes already have a full frame and a core crop from the recipe stage; they show no edge view.

It also has a record of where it came from: its parent candidate(s), the steer's words and their reading, and who made it (prep, agent, adjustment, agent steer).

**Starless and stars on demand.** The first time a candidate is steered, `steer.mjs` splits its composite with StarXTerminator in non-linear mode (`stars=true, unscreen=true`, as the project rules require for non-linear images). That gives `starless.xisf` and `stars.xisf` next to it, kept for later steers. Recombining is a screen blend, `1-(1-starless)*(1-k*stars)` with `k` the star strength (1 = unchanged), which matches the unscreen extraction. This needs no change to the recipe stage or the agent's finish, and runs made before this feature (both IC1396 runs, the M33 run) are steerable too.

### The steering set

One `steering.json` per run, kept in the run folder (`~/.pixinsight-mcp/runs/<runId>/steering.json`), created on first use from the run's `finalists.json` (found through `runs.jsonl`) and the recipe stage's `tournament.json`. It lists the candidates (label, files, origin, status `live` / `discarded` / `final`), the steering queue, and the run's state (`open` or `settled`). It extends today's finalists record rather than replacing it: A, B and C keep their labels; recipe quick finishes are added as `R-seti`, `R-ghs3`, `R-mas`; steered images take the next letters (D, E, …).

### Reading the words

A cheap model (Haiku through `claude -p`, as the critic is called today) gets:
- the user's words;
- the candidate they start from;
- the set's labels and what each is;
- the list of fixed adjustments with their parameter ranges.

It returns either a list of adjustments with values, or "needs the agent" with a one-line reason. Its reading is stored with the new candidate and shown on its card.

### Fixed adjustments (deterministic, in PixInsight)

| Adjustment | What it does | Built on |
|---|---|---|
| Stretch more / less | a gentle midtones move on the starless image | the existing curves |
| Hue shift | rotate hue towards warmer or cooler by a small angle | CurvesTransformation H channel |
| Saturation | more or less colour | the existing S curve |
| Star size | recombine the star layer at a lower or higher strength `k` | screen blend matching the unscreen split |
| Detail from X, colour from Y | the lightness of X's starless image with the colour (chrominance) of Y's starless image, then Y's stars | a CIE L*a*b* swap in PixelMath or ChannelCombination; X and Y must be the same size, otherwise the steer fails with that reason |
| Stop | no-op; records that this image is final as far as stretch goes | — |

Adjustments apply to `starless.xisf` and `stars.xisf`, never to the composite, so colour and star changes stay independent. Several adjustments in one request apply in a fixed order (stretch, colour, detail/colour combination, stars) and produce one new candidate.

### Agent steers

Built after the fixed adjustments. The agent starts from the candidate's starless image and star layer, with:
- the user's words;
- the run's brief;
- a turn cap (my proposal: 30, against 26–68 turns for a whole run).

It does not resume the earlier conversation. It ends with `finish` as usual, and its finish becomes a new candidate. Finish gates and the critic's side-by-side check do not block it: the user is the judge here.

### Where it runs

- A new CLI, `agents/llm/steer.mjs`, takes a run id, a candidate label and the words, and does one steer.
- The editor server queues steering requests and runs them one at a time with `steer.mjs`, the same way it already runs the pipeline. Each job's state is written to the run's `steering.json`, so after an editor restart, jobs still marked queued are queued again.
- A job checks that the PixInsight watcher answers; if not, it fails with "PixInsight is not running" and the user can retry. Steering views use their own `__steer_` ids, so they cannot collide with a pipeline's views; running a steer while a pipeline is also running is not prevented, only discouraged by a warning on the page.
- The picker shows each image's state: queued, working, done, or failed with the reason. When the user comes back, new candidates are simply there.

### Picker changes

- Cards for every live candidate, grouped: recipe stage, finalists, steered.
- Each card has a text box ("how to carry on from here…") and a "Discard" button that asks for a reason.
- "Pick as final" settles the run.
- Discarded candidates disappear, leaving one line each (label, reason) at the bottom.
- The existing full / 1:1 core / 1:1 edge views and flick-between-two stay.
- `pick.mjs` gains the same commands (steer, discard, settle) for use without the editor.

### Space

- **Discard** deletes the candidate's XISF files and keeps its JPEGs and record, so the decision stays visible. The deletion is immediate (no Trash); the user agreed to this.
- **Settle** deletes every working XISF in the run except the final's, plus the agent's saved versions and the recipe `stretched`/`quick` files, keeping JPEGs and records.
- **Cleanup** at start-up treats a run whose `steering.json` says `open` as protected, like an approved run. Settled runs fall back to the usual keep-the-newest-3 rule.

### Preferences

- A discard writes a preference record ("X rejected: <reason>") next to today's pick records, so the critic's examples include it.
- A pick of a steered image records the words that led to it.
- `taste.md` stays the user's file: nothing is written to it automatically.

## Decided by the user

- Words as the interface, with both routes (fixed adjustments first, the agent for the rest).
- Unattended: runs never pause; steering happens after.
- The set shows comparable images only: recipe quick finishes plus finalists plus steered images, all with stars and the same finish.
- Discard needs a reason and frees the space at once.

## My calls (correct any)

- Starless image and star layer are split from the composite with StarXTerminator on first steer and kept, so colour and star changes are independent and old runs are steerable.
- The reading model is Haiku; agent steers are capped at 30 turns (45 since 2026-12-15) and are not blocked by the finish gates (built only on 2026-12-24: until then `finish` refused them).
- An agent steer starts fresh from the candidate's files with the run's brief, not by resuming the earlier agent conversation: simpler, and the old session may be gone.
- Settling keeps only the final's XISF plus JPEGs and records.
- The picker image route serves only files listed in a `steering.json` (or `finalists.json`), as today.
- The feature lives on `feat/recipe-tournament`, since it extends unmerged work.

## Left to the builder

- File layout inside the run folder, and the exact `steering.json` fields.
- The adjustments' parameter ranges and step sizes (for example what "a bit" smaller stars means), calibrated on the IC1396 and M33 runs.
- The prompt for the reading model.
- How the queue is persisted across editor restarts.
