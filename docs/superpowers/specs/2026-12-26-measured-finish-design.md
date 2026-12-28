# Finishing steps that set themselves by measurement (part 1: nebulae)

Direction from the user, 2026-12-26: "integrate the knowledge so we can generate better images from the image data and not from
pre-recorded constants ... another adaptation of the curves work", for colour and for Ha/OIII data. Way chosen: "Step by step".
**Status: approved by the user on 2026-12-26 ("Approve it"), built on branch `feat/measured-finish`, merged into main and pushed on 2026-12-27 (4a7ee19).**

**Corrected the same day.** The first version read its goals from the pictures the user had approved. The user: "really this whole process is about
making the images we produce better, not automatically reaching the same goal as a prior edit did." So goals now come from the raw data of each
target. Earlier pictures only help to find faults. Whether a picture is better is judged by eye against today's program.

## Why
On 2026-12-26 the 22 pictures of `export2` were finished with throwaway Python (`~/AstroWork/export2_recipes/`), because the program's own
finishing steps gave weaker pictures of most nebulae. The user approved the set ("They're good"). But every script holds numbers set by
hand for one picture: curve points, a mix of stretches, colour amounts, detail amounts. A new target gets none of that.

The program already works the other way in five places: the stretches (`stretch-plan.mjs`), colour strength and brightest parts
(`picture-levels.mjs`), red and teal of remnants (`two-colours.mjs`), fine sharpening (`fine-detail.mjs`). Only the wanted result is fixed;
the step measures, acts, and measures again. This design does the same for the rest of the finish.

## What the approved pictures say (a help to find faults, not a goal)
Measured on the finished JPEGs, stars included.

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
- **Body and detail differ by a factor of 3 to 4** from target to target, so no fixed number can be right for them.
- **Brightest parts and colour follow the object:** a nebula without a core ends lower, one with blue light in it is paler.
- **Star light differs by a factor of 8** between fields. The old exports have about twice as much of it.

## Three kinds of data
- **Colour only:** most targets.
- **Colour with a Ha master:** IC 1805 (24 x 450 s taken 2008-10-03) and the Horsehead (10 x 450 s, same night, folder wrongly named `ic1405`), both
  Canon 30D, no OIII. The two `export2` pictures were finished **without** their Ha: the scripts used the plain colour layers.
- **Dual-band, Ha and OIII out of one Seestar exposure:** Rosette and Veil East.

What the Ha masters add, measured on the linear masters with the slope of the sky removed: against the grain the nebula stands out up to about 1.5
times as well as in the red of the colour master (0.9 to 2.1, depending on the size of the detail), with far fewer stars and clearer threads. Both
have a fault along the bottom edge, a falsely bright and rough strip. It must not get into a picture.

## Goals of this work
- A free run (`--no-ai`) of a nebula gives a better picture than today's program, without a number set for that target.
- The same for dual-band data.
- A Ha master improves the picture without a set amount: it helps where it is better than the red and stays out where it is worse.
- Two dual-band pictures for `export2`: Rosette and Veil East, both Seestar, beside the colour versions.
- The log says for each step what it measured, what was wanted, how strongly it acted and what came out.

## Not part of it
- Galaxies and reflection nebulae (part 2), Milky Way fields and star clusters (part 3). Each gets its own design; they reuse the goals file
  and the last check. Hydrogen against dust and the skyglow fit belong to part 3.
- The preparation up to the linear starless images, the critic, the tie rule, `taste.md`, the 22 approved pictures.
- Planetary nebulae and three-gas (SHO) palettes: the steps are not made for them. They stay as they are.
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
| 3 | Noise | grain at each brightness level, in the calmest places of that level and in the very finest differences | grain of the sky no longer visible (half a step of an 8-bit picture); 30 % of it always stays | NXT 0.25, always |
| 4 | Larger detail | strength of structure of about 10 and 50 px against the grain there | as much more as the stretch took, none where grain dominates | fixed 1.0 / 0.5 |
| 5 | Colour | strength of the whole body, hue where hydrogen leads; for dual-band red and teal apart | strength from the raw data, a little more vivid; hue at least orange-red | one strength 0.64, no hue; a fixed red-into-green mix for the Rosette |
| 6 | Tone | sky, faint, middle, bright, brightest parts | all from the raw data (`finishLevels`), only the sky is fixed | nothing after a planned stretch |
| 7 | Fine sharpening | as built | as built, half strength | stays as it is |
| 8 | Last check | everything above | within tolerance | brightest parts only |
| 9 | Stars | faint and bright star level of the linear star layer, share of the open sky they cover | see below | midtone 0.25, 4 passes, always |

**Sky.** `evenSky` from the remnant steps, for every nebula. Where too little sky shows it only sets the level, as today.
Dual-band: a slope in the sky of the weak gas has to go before the stretch, or it counts as gas. Where the nebula leaves too little open sky, the places without Ha
show the sky of OIII (Rosette: slope 0.29 of its bright level). The weak gas then follows the curve of Ha as far as the
patches of its own sky, measured in the same places, stay out of sight; its pixel noise does not count, it is cleaned away. No second balance after that.

**Ha master.** It is scaled to the red by a line through the places where both show nebula. Then the red becomes a weighted mean of the two,
the weights taken
from the grain each has at that place, so a rough strip counts for little. Broad light comes from the colour master alone, because
there the Ha has slopes of its own; from which size on is read from where the two stop agreeing. How well they agree is measured place by place, and the middle
place of the object decides: a blue star's glow or a reflection nebula, bright in the red alone, must not cost the rest its Ha. Blue and green stay, so dust and reflection
nebulae keep their colour. The brightness gains the same structure in proportion. Because this comes before the stretch, every later step is
worked out from the
better picture, and the colour goals still hold: Ha must make a picture clearer, not redder.

**Noise.** The method of `quiet()` in `export2_recipes/py/more.py`: variance per brightness level from the calmest places, then smoothing
only where a place is no livelier than
that. Threads and rims stand out from it and stay, also those that differ in colour alone (M42). Bright gas can be structure everywhere (M42), so the very finest differences between neighbours set
a limit to what counts as noise. The first goal, 0.001, was read off earlier pictures and made gas look like wax.
A region where fewer exposures overlap has more grain at the same brightness, so how much counts as noise is measured per region too. There mottling 6 to 12 px wide goes as well, except what stands clear of the noise of that size;
after the fine grain is gone the detail step would take it for structure. Such a region always reaches the edge of the picture: an island of fine differences (the core of M42) is structure and stays.
Broad patches of colour (10 to 30 px) that differ no more than the calm places do go out whole, or the next two steps make stains of them.

**Larger detail.** The curve from raw light to picture presses bright cores together and takes contrast from the detail in them. The step gives that
back: 40 % more contrast for a nebula shown nearly in proportion, up to 120 % where a core was pressed hard, in every channel by itself. How much of
that a place gets follows from how far its structure stands above the grain, and
the whole step is held back when the grain in the object would pass its goal. No place loses more than 25 % of its height above the sky, or black
rims appear in the faint glow beside bright edges (Bubble, Crescent, Veil).

**Tone.** One power curve per target from height above the sky in the raw data to height in the picture. Its power is the mean of two: the one that brings
the middle of the object to where the eye sees it as an object (0.30), and the one that makes the bright parts glow (0.70); never below 0.25 (flat and
grey) or above 1.1 (dark lanes tear open). Faint and middle parts are held down where they hardly stand clear of the noise and of the unevenness of the sky. The brightest parts go to
0.86, but wide bright areas of a red nebula without a core stay below the level where their red would turn pink; the paler the red, the lower.
A single narrowband channel without a core ends at the glow
level: where Ha and OIII are both bright the picture is nearly white. An extreme core (M42: a thousand times brighter than its outer gas) runs into the lower
limit; the level of the bright parts is then what the curve allows and not what an eye wants, so what the stretch gave them stays, up to the 0.70. Above the brightest parts (99.5 %) the curve goes on as steeply up to the brightest 0.2 %, as far as there is
room below 0.89, so the brightest places keep their structure (IC 1396: its bar had become one flat patch). Rims and specks too thin for the blocks are pressed together
between 0.90 and 0.93; above 0.95 counts as burnt. A body fuller than wanted comes down half of the way, but faint gas round it stays as far as the raw data show it clear of the noise (from 1 to 3 times the noise of the sky) or of its
unevenness (3 to 5 times): these wisps make a nebula large. Where bright parts come down, the gas between them and the sky keeps its height; only the top is pressed (user, 2026-12-27: "faint gas is being suppressed"). The step brings the picture to these levels on a smooth rising curve, colour kept in proportion. It comes after detail and colour, which shift the levels. The dark-lane rule of the stretches (0.8 of the sky level) holds here too. Since this
step works after any stretch, the separate lists for planned and other stretches (`level`, `planned`) go away.

**Colour.** How strong the colours of a target are, its raw data say: strongest minus weakest channel, against the height above the sky. Shown one to
one this looks dusty, so all colours are made a little more vivid, weak ones most (`vivid`), and hydrogen stays below 0.75, because the user turned
down a Rosette as too saturated to look real. **Each place gets its own colour:** right after the stretch the strength of a place above the sky is still
that of its raw data (measured on the Crescent: 0.28 / 0.28, 0.42 / 0.43, 0.27 / 0.27). It rises along `m (1 - exp(-k s / m))`; `k` is found by measuring
again, ends near 2.3 on every target, as in `vivid`, and never passes 3. One gain for the whole picture turned nearly grey star clouds into purple and green stains. Places
that stand less than five times the unevenness of the sky above it do not count for the raw colour. The hue
moves towards orange-red, at most 12 degrees from its raw hue (M8 turned brown), and only as far as red dominates a place. How far that is comes from the nebula itself: its reddest quarter turns whole, paler gas by as much
less as it is paler. (With one fixed limit NGC 281's pale core turned tan and the slightly paler gas round its stars stood in it like a violet stain.) So the pink of M42 and the violet
core of M8, where blue light is mixed in, stay. Where red is less than 30 % of the body the hue is left alone altogether. Dual-band nebulae get one mix of the two
gases, the same rule for every place: green is OIII with some Ha, 8 % where the Ha is faint (5 degrees, orange-red) up to 30 % in the bright parts (golden), without edges. With 30 % everywhere the
faint outskirts came out brown, since dark orange looks brown. The picture shown first is the bold look: where both gases are bright it is nearly white, which keeps it further from the top. The share is a choice and not in the data, marked as
provisional. Dual-band remnants keep red and teal apart, with the goals of the kept Veil, provisional too.
Remnants in colour take red and teal, each on its own, from their raw data, made vivid in the same way. The Eastern Veil gets 0.59 and 0.47 by itself;
the picture the user chose has 0.58 and 0.47.

**Last check.** Measures all goals once more. If tone or colour moved out of tolerance, both run once again, never noise or detail. What is
still off is named in the log. Tolerances: 10 % for the levels, 0.03 for colour strength, 2 degrees for the hue towards crimson; further into orange is no fault. Then the existing faults
(burnt, black, too dim) decide whether the picture is offered. Burnt is asked of the stretch too, before the steps: they bring a white core below the
limit but not its structure back (the MAS stretch of M42), so such a stretch is not finished.

**Stars.** The curve is worked out from the star layer itself: a bright star ends just below white (star and picture together below 0.945, or the burn check takes it for a burnt core), a faint one just above the sky. A clipped core takes the colour of the light beside it. How
many faint ones show follows from how crowded the field is, so a Milky Way field looks rich and a sparse one stays sparse (user, 2026-12-27: the first version pushed the stars down too far). If they would cover more than 6 % of the
open sky, the faint ones are held back until they do not. A star also has to outshine the gas it stands in, so
the specks that star removal leaves in a glaring core stay unseen. Colour comes from the linear ratios, as measured. Dual-band pictures get their RGB stars through the same step.
The starting point is `starlayer()` in `export2_recipes/py/stars.py`, whose bright and faint level already come from the data. This is the goal
I trust least, so it is the first to be compared by eye.

## Pictures offered
`ghs-calm`, `ghs-middle` and `ghs-bold` keep their three sets of goals. `seti` and `mas` are finished towards the middle goals, and are offered only
when they still look different from the others by the rule the stretches use. A run may therefore show fewer pictures than today.

## Where it goes
- `agents/llm/finish-goals.mjs`: all fixed wishes in one place, each with its reason. `agents/llm/stretch-plan.mjs`: levels and colour from the raw data.
- `agents/ops/`, one file per step: noise, larger detail, tone, colour, stars, last check. Each has a pure part (pixels or a table
  in, plan out) that is tested without PixInsight, like `two-colours.mjs`.
- `agents/llm/fixed-finish.mjs`: the lists for `emission`, `remnant`, `hoo`, `hooRemnant` use the new steps. The galaxy list stays unchanged.
- The steps are tools of the agent too, as `settle_red_teal` is: it can ask for a goal, not for an amount. Picture B uses the same list, so
  the agent has a stronger picture to beat.

## What is still fixed, and why
| Wish | Value | Reason |
|---|---|---|
| Sky | 0.07, remnants 0.058 | dark but not black; the same on every target, so the object has the same ground to stand on |
| Middle, bright, brightest of the object | 0.30 / 0.70 / 0.86 in the middle look | where the eye sees an object, sees it glow, and still sees something in the core; the raw data decide how near a target gets |
| Red areas without a core | weakest channel at most 0.2 above the sky | the user: no blown-out pink nebulae |
| Hue of hydrogen | 5 degrees or more, at most 12 from the raw hue | the user prefers orange-red to crimson; a full turn of a pink with blue light in it ends in brown |
| Strength of hydrogen | at most 0.75 above the sky | the user: "too saturated to look realistic" |
| Grain of the sky | at most 0.002 | not visible |
| Thin rims | at most 0.93 | above 0.95 counts as burnt |
| Teal of remnants | hue 176 to 180 degrees | OIII shines in green and blue-green; a surplus of green is a cast |
| Dual-band pictures | red and teal by number | their colours are a choice, not in the data; one object each so far |

## How it is tested
1. Each step alone, with made-up images whose right answer is known, test first.
2. Free runs from the masters of the 11 colour nebulae, both Veils and the two dual-band sets. For each: today's program and the new one side by side.
3. Masters not used while the method was worked out: older ones of the same objects (IC1396, M42, M42_2, NGC2024, NGC7000, Veil, Veil_2). Some share exposures
   with the others, and none shows a new object. Real proof has to wait for the next new target. For dual-band
   data nothing can be kept back: Rosette and Veil East are all there is (the Seestar masters of IC1805 no longer exist).
4. IC 1805 and the Horsehead with and without their Ha, side by side, with the bottom edge looked at closely.
5. All tests and the same-image check. The finishing cases of the nebulae and the stretches of IC 1805 (it has Ha) will change; every
   changed reference is named with its reason.
   Galaxy cases must not change.

## Done when
- By eye, most of the 15 targets of point 2 look better than with today's program and none looks worse, and the user has seen the sheets.
- The log says for each what its raw data asked for and what came out.
- The two dual-band pictures are in `export2` with names and charts.
- `SKILL.md`, `processing-knowledge.md` and `narrowband-sho.md` describe the new steps. Merging is the user's decision.

## My calls, to be corrected by the user
- Fewer pictures per run, when `seti` or `mas` come out like another one.
- Remnants use the same steps with red and teal apart, also for larger detail, which the dual-band Veil gets none of today; the grain
  decides how much it can take.
- The dual-band pictures are called `Rosette_HOO` and `Veil_East_HOO`; their sky is brought to neutral instead of being blended in from the
  colour picture.
- IC 1805 and the Horsehead with Ha are shown beside the approved pictures. They go into `export2` only if the user prefers them.
- No separate black-and-white Ha pictures.
- No mixing of two stretches (the scripts did it for M8, M17 and M42 to keep the core). The tone step should make it unnecessary. If a core comes out
  flat, a mix is added, its share taken from the detail lost there.
- The size of the detail (10 and 50 px) stays the same for all cameras at first; the trial shows whether it has to follow the size of the object.
