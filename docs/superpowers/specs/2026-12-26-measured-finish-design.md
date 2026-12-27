# Finishing steps that set themselves by measurement (part 1: nebulae)

Direction from the user, 2026-12-26: "integrate the knowledge so we can generate better images from the image data and not from
pre-recorded constants ... another adaptation of the curves work", for colour and for Ha/OIII data. Way chosen: "Step by step".
**Status: approved by the user on 2026-12-26 ("Approve it"). Nothing is built yet.**

## Why
On 2026-12-26 the 22 pictures of `export2` were finished with throwaway Python (`~/AstroWork/export2_recipes/`), because the program's own
finishing steps gave weaker pictures of most nebulae. The user approved the set ("They're good"). But every script holds numbers set by
hand for one picture: curve points, a mix of stretches, colour amounts, detail amounts. A new target gets none of that.

The program already works the other way in five places: the stretches (`stretch-plan.mjs`), colour strength and brightest parts
(`picture-levels.mjs`), red and teal of remnants (`two-colours.mjs`), fine sharpening (`fine-detail.mjs`). Only the wanted result is fixed;
the step measures, acts, and measures again. This design does the same for the rest of the finish.

## What the approved pictures say
Measured on the finished JPEGs, stars included, so the numbers are a first guide (see "First: the goals").

| | Colour nebulae (11) | Dual-band pictures the user kept (3) |
|---|---|---|
| Sky, strongest channel | 0.055-0.082 | 0.055-0.082 |
| Darkest 2 % against the sky | 0.87 or more | 0.93 or more |
| Brightest parts (99.5 %) | 0.82-0.90; Rosette, no core: 0.69 | 0.57-0.72 |
| Colour strength | 0.57-0.70 where hydrogen leads; M42 and Crescent 0.45-0.49 | 0.76-0.91 |
| Hue of the red | 4-6 degrees in six; M42 -23, M8 -7, Rosette 11 | 6-22 |
| Middle of the body | 0.13-0.37 | 0.11-0.42 |

Grain in the open sky: middle half 0.0013-0.0029, older exports of the same targets 0.0065-0.011. The Veils read high (about 0.01).
Three things follow:
- **Sky, brightest parts, colour strength and grain can be goals.** They agree among the approved pictures.
- **Body and detail cannot.** They differ by a factor of 3 to 4 from target to target and have to come from the raw data.
- **Star light is relative.** It differs by a factor of 8 between fields. The old exports have about twice as much of it.

## Three kinds of data
- **Colour only:** most targets.
- **Colour with a Ha master:** IC 1805 (24 x 450 s taken 2008-10-03) and the Horsehead (10 x 450 s, same night, folder wrongly named `ic1405`), both
  Canon 30D, no OIII. The two `export2` pictures were finished **without** their Ha: the scripts used the plain colour layers.
- **Dual-band, Ha and OIII out of one Seestar exposure:** Rosette and Veil East.

What the Ha masters add, measured on the linear masters with the slope of the sky removed: against the grain the nebula stands out up to about 1.5
times as well as in the red of the colour master (0.9 to 2.1, depending on the size of the detail), with far fewer stars and clearer threads. Both
have a fault along the bottom edge, a falsely bright and rough strip. It must not get into a picture.

## Goals of this work
- A free run (`--no-ai`) of a nebula gives a picture as good as the `export2` one, without a number set for that target.
- The same for dual-band data, with goals of its own.
- A Ha master improves the picture without a set amount: it helps where it is better than the red and stays out where it is worse.
- Two dual-band pictures for `export2`: Rosette and Veil East, both Seestar, beside the colour versions.
- The log says for each step what it measured, what was wanted, how strongly it acted and what came out.

## Not part of it
- Galaxies and reflection nebulae (part 2), Milky Way fields and star clusters (part 3). Each gets its own design; they reuse the goals file
  and the last check. Hydrogen against dust and the skyglow fit belong to part 3.
- The preparation up to the linear starless images, the critic, the tie rule, `taste.md`, the 22 approved pictures.
- Planetary nebulae and three-gas (SHO) palettes: there are no pictures to take goals from. They stay as they are.
- Patches at fixed places. The two false nebula spots (M42, IC 1396) are cured by the star repair of the same day.
- Python. The steps are written in the project's own code.

## What would make it a failure
- Pictures that reach the numbers and look worse. The eye decides, the numbers only explain.
- Blown-out pink nebulae, crimson, dark parts cut out in black, sky smoothed to plastic, everything looking alike.
- A constant for one target creeping back in under another name.

## Constraints
- Free runs only. Any run with an agent needs the user's yes.
- Memory: one picture at a time, no more than about 2 GB for the finish on top of PixInsight. Time: at most about a minute more per picture.
- A step that fails or cannot measure leaves the picture as it was and says so, as today.
- A target with an old kind of stretch, without stars, without enough open sky or without an object above the sky still gets a picture.

## Approaches
- **Each step measures and settles itself (chosen by the user).** Every step can be tested alone and shows its work in the log.
  The steps influence each other, so the last check has to be good.
- **One search over all settings on a small copy.** Nearer to the goals in theory. Noise, fine detail and stars cannot be judged on a
  small copy, and a search can reach good numbers with an ugly picture.
- **Reuse the settings of the most similar picture.** Dropped: still pre-recorded constants.

## The steps
All work on the starless picture until the stars go on, step 2 on the linear one. Order for nebulae:

| | Step | Measures | Wanted | Today |
|---|---|---|---|---|
| 1 | Sky | level, slope and colour of the open sky | one neutral level, about 0.07 | level only; slope for remnants only |
| 2 | Ha master, if there is one (before the stretch) | grain of the red and of the Ha at each place, how far the two agree | the better mix of both | after the stretch: matched to the red, then fixed 0.4 into the red and 0.25 into the brightness |
| 3 | Noise | grain at each brightness level, in the calmest places of that level | sky grain at the goal, never below half of it | NXT 0.25, always |
| 4 | Larger detail | strength of structure of about 10 and 50 px against the grain there | raised by a share of what is there, none where grain dominates | fixed 1.0 / 0.5 |
| 5 | Tone | sky, faint, middle, bright, brightest parts | sky and top from the goals, body from the raw data (`goalOf`) | nothing after a planned stretch |
| 6 | Colour | strength and hue where hydrogen leads; for dual-band red and teal apart | goals per kind | one strength 0.64, no hue; a fixed red-into-green mix for the Rosette |
| 7 | Fine sharpening | as built | as built, half strength | stays as it is |
| 8 | Last check | everything above | within tolerance | brightest parts only |
| 9 | Stars | faint and bright star level of the linear star layer, share of the open sky they cover | see below | midtone 0.25, 4 passes, always |

**Sky.** `evenSky` from the remnant steps, for every nebula. Where too little sky shows it only sets the level, as today.

**Ha master.** It is scaled to the red by a line through the places where both show nebula. Then the red becomes a weighted mean of the two,
the weights taken
from the grain each has at that place, so a rough strip counts for little. Broad light comes from the colour master alone, because
there the Ha has slopes of its own; from which size on is read from where the two stop agreeing. Blue and green stay, so dust and reflection
nebulae keep their colour. The brightness gains the same structure in proportion. Because this comes before the stretch, every later step is
worked out from the
better picture, and the colour goals still hold: Ha must make a picture clearer, not redder.

**Noise.** The method of `quiet()` in `export2_recipes/py/more.py`: variance per brightness level from the calmest places, then smoothing
only where a place is no livelier than
that. Threads and rims stand out from it and stay.

**Larger detail.** No level can be the goal here, so the wanted result is a gain: structure clear of the grain gets about 40 % more contrast (the
scripts used 25 to 55 % on every nebula). How much of that a place gets follows from how far its structure stands above the grain, and
the whole step is held back when the grain in the object would pass its goal.

**Tone.** A smooth rising curve through the measured levels to the wanted ones, applied to brightness, colour kept in proportion. It
belongs after the detail, which shifts the levels. The dark-lane rule of the stretches (0.8 of the sky level) holds here too. Since this
step works after any stretch, the separate lists for planned and other stretches (`level`, `planned`) go away.

**Colour.** Strength rises along `m (1 - exp(-k s / m))`, a soft ceiling, instead of a plain factor; `k` is found by measuring again. The hue
moves towards orange-red only as far as red dominates a place, and is measured with the same weight. So the pink of M42 and the violet
core of M8, where blue light is mixed in, stay. Dual-band pictures use `settleTwoColours` with nebula goals; this replaces the
fixed red-into-green mix.

**Last check.** Measures all goals once more. If tone or colour moved out of tolerance, both run once again, never noise or detail. What is
still off is named in the log. Tolerances: 10 % for the levels, 0.03 for colour strength, 2 degrees for the hue. Then the existing faults
(burnt, black, too dim) decide whether the picture is offered.

**Stars.** The curve is worked out from the star layer itself: a bright star ends just below white, a faint one just above the sky. If the
stars would cover more than about 3 % of the open sky, the faint ones are held back until they do not (approved pictures 0.2-3.6 %,
old exports up to 7.5 %). Colour comes from the linear ratios. Dual-band pictures get their RGB stars through the same step.
The starting point is `starlayer()` in `export2_recipes/py/stars.py`, whose bright and faint level already come from the data. This is the goal
I trust least, so it is the first to be compared by eye.

## Pictures offered
`ghs-calm`, `ghs-middle` and `ghs-bold` keep their three sets of goals. `seti` and `mas` are finished towards the middle goals, and are offered only
when they still look different from the others by the rule the stretches use. A run may therefore show fewer pictures than today.

## Where it goes
- `agents/llm/finish-goals.mjs`: all wanted results in one place, per kind, each with the pictures it comes from. `SKY`, 0.64, 0.86 and
  `REMNANT` move there.
- `agents/ops/`, one file per step: noise, larger detail, tone, colour, stars, last check. Each has a pure part (pixels or a table
  in, plan out) that is tested without PixInsight, like `two-colours.mjs`.
- `agents/llm/fixed-finish.mjs`: the lists for `emission`, `remnant`, `hoo`, `hooRemnant` use the new steps. The galaxy list stays unchanged.
- The steps are tools of the agent too, as `settle_red_teal` is: it can ask for a goal, not for an amount. Picture B uses the same list, so
  the agent has a stronger picture to beat.

## First: the goals
Before any step is built, the stars are taken off the approved nebula pictures (StarXTerminator, free) and the goals are read from those, by
the program's own measuring code. The numbers in this document are then replaced. The three dual-band pictures are few, so those goals stay
marked as provisional.

## How it is tested
1. Each step alone, with made-up images whose right answer is known, test first.
2. Free runs from the masters of the 11 colour nebulae, both Veils and the two dual-band sets. For each: today's program, the new one and the
   approved picture side by side.
3. Masters that had no part in the goals: older ones of the same objects (IC1396, M42, M42_2, NGC2024, NGC7000, Veil, Veil_2). Some share exposures
   with the approved pictures, and none shows an object the goals do not know. Real proof has to wait for the next new target. For dual-band
   data nothing can be kept back: Rosette and Veil East are all there is (the Seestar masters of IC1805 no longer exist).
4. IC 1805 and the Horsehead with and without their Ha, beside the approved pictures, with the bottom edge looked at closely.
5. All tests and the same-image check. The finishing cases of the nebulae and the stretches of IC 1805 (it has Ha) will change; every
   changed reference is named with its reason.
   Galaxy cases must not change.

## Done when
- On all 15 targets of point 2, sky, brightest parts, colour strength and grain are within the ranges of the goals, or the log says why not.
- No target looks worse than with today's program, and the user has seen the sheets.
- The two dual-band pictures are in `export2` with names and charts.
- `SKILL.md`, `processing-knowledge.md` and `narrowband-sho.md` describe the new steps. Merging is the user's decision.

## My calls, to be corrected by the user
- Fewer pictures per run, when `seti` or `mas` come out like another one.
- Remnants use the same steps with their own goals (`REMNANT`), also for larger detail, which the dual-band Veil gets none of today; the grain
  decides how much it can take.
- The dual-band pictures are called `Rosette_HOO` and `Veil_East_HOO`; their sky is brought to neutral instead of being blended in from the
  colour picture.
- IC 1805 and the Horsehead with Ha are shown beside the approved pictures. They go into `export2` only if the user prefers them.
- No separate black-and-white Ha pictures.
- No mixing of two stretches (the scripts did it for M8, M17 and M42 to keep the core). The tone step should make it unnecessary. If a core
  comes out flatter than in the approved picture, a mix is added, its share taken from the detail lost there.
- The size of the detail (10 and 50 px) stays the same for all cameras at first; the trial shows whether it has to follow the size of the object.
