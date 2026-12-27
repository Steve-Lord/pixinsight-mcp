# Finishing steps that set themselves by measurement (part 2: galaxies and reflection nebulae)

Part 1 (nebulae): `2026-12-26-measured-finish-design.md`. Its rules hold here too: goals come from the raw data of the target, earlier pictures only
help to find faults, and the eye decides whether a picture is better.
**Status: approved by the user on 2026-12-27 ("Approve it"). Being built on branch `feat/measured-galaxies`.**

Said by the user:
- 2026-12-27, on whether small galaxies will come too: "Mostly large ones". So the steps are made for galaxies like M31 and M33; small ones must only not get worse.
- 2026-12-27: "In the m31 stars image there is a central spot where some galaxy color appears to be leaking through. This may in turn cause a discoloration in the final image." It does, see below.
- 2026-12-27, way chosen: "Own measured steps".
- 2026-12-27, while building: the M33 of the Canon 10D is very noisy and not worth using here. It is left out of the trial: seven data sets instead of eight.
- Earlier: for M33 four times the fuller, brighter disc; a level galaxy sky; stars and faint light not pushed down; saturation must look real.

## Why
Today a galaxy gets one step with about 20 fixed settings (`masked_galaxy_finish`), several of them tuned by eye on one M31. A reflection nebula gets no
finish at all: it is stretched and its stars go back on. Eight free runs of 2026-12-27 beside the `export2` pictures and older exports:

| | What is wrong today |
|---|---|
| M31, Seestar, Canon 30D and both together | olive disc, grey companions, few and white stars; false orange on the left edge (Seestar) |
| M33, Seestar | bright part of the disc small, outer arms dim, NGC 604 nearly white instead of pink |
| M33, Canon 30D / 10D | pale and slightly green / red haze round the galaxy and at the edges |
| M45, three nights | thin, grainy, faint dust lost, brown-red tint in the empty sky |
| M45, 2013 | good threads, faint dust weak |

`export2` is no goal either: its M31 has a grey disc with smeared dust, its M45 looks painted, and M33's inner disc is a little flat.

## Where M31 loses its colour
Followed in fixed rings of the galaxy through every step (blue against red, core = 1):

| Seestar M31 | core | inner disc | disc | outer disc |
|---|---|---|---|---|
| untouched | 1.00 | 1.05 | 1.08 | 1.15-1.21 |
| after the plain gradient correction | 1.00 | 1.06 | 1.08 | 1.16-1.27 |
| after GraXpert, which the program chose | 1.00 | 0.99 | 0.99 | 0.92 |

1. **Star removal.** StarXTerminator takes smooth light of the bulge into the star layer, in all three M31 data sets, with straight edges as from its tiles. On
   the Seestar such a place loses up to 12 % of its red and 5 % of its blue: a lilac spot. Part of M110's edge goes too. The rescue for compact nebulae
   (`star-nebula.mjs`) does not look for anything this wide.
2. **GraXpert.** The choice between it and the plain correction (`galaxy-sky.mjs`) looks at brightness alone. On the Canon M31 the two differ by 3 % in blue and 5 % in green,
   and its uneven sky is too strong to say how much of the difference is the galaxy's. M33 (Seestar) keeps its colour as far out as its light is clear.
3. **The finish.** `masked_galaxy_finish` takes about another fifth of the blue out of the disc (Seestar), a sixth on the Canon.

That the blue is real: both halves of the untouched Seestar disc show it, and published measurements find a disc that gets bluer outwards (Walterbos & Kennicutt 1988).

## Goals of this work
- A free run of a large galaxy or a reflection nebula gives a better picture than today's program, without a number set for that target.
- The preparation no longer changes a galaxy's colour, nor leaves its light in the star layer.
- The log says for each step what it measured, wanted and reached.

## Not part of it
- Milky Way fields and star clusters (part 3). Ha for galaxies and separate luminance: none of the data sets has them; they stay as they are.
- The nebula goals, the stretches of all targets, the critic, the tie rule, `taste.md`, the pictures in `export2`.
- Runs with an agent. Whether one is worth it is asked when the free pictures are judged.

## What would make it a failure
- M33 less full than the version the user chose, or its inner disc flat and burnt.
- Invented colour: blue or orange where the data are too weak to say. There a place goes to neutral.
- Dust lanes as black cuts, gas or disc like wax, stars pushed down, blotches in the sky.
- Stars harmed by the repair of the star layer: M45's real halos must stay with their stars.

## Approaches
- **Own measured steps (chosen by the user).** The steps of the nebulae, each measuring and settling itself, with goals of their own for these two kinds. Most work;
  the fixed settings go, and M45 is covered.
- **Today's galaxy step with measured settings.** Less work and nearer to the known M33, but it still works in fixed zones of brightness and gives M45 nothing.
- **Both side by side on `/finalists`.** Always a way back, for longer runs, more pictures to look through and two methods to maintain.

## Repairs in the preparation (first, they change what everything else measures)
**Light back from the star layer.** Both layers are linear and add up to the original, so moving light from one to the other invents nothing.
- First it is tried whether a larger overlap of StarXTerminator's tiles avoids the fault. If so it is used, and the repair stays as a net.
- What a star leaves around itself is its light times one profile, the same for every star of the layer, and read from its brightest ones. Smooth light over at
  least 8 blocks of 16 px, clear of the noise and more than 3 times what the stars explain, is not theirs and goes back with a soft edge. The stars on it stay.
- Tried on eight star layers: it finds the patches beside the core of all three M31 (15 times what the stars explain, and more) and unresolved stars of M33 (8 times). Some
  small finds at 4 to 6 times lie at bright stars near the frame edge and may be halos.
- Where the camera cut a star flat, its light is unknown and its halo looks too strong (M45, seven places). So what falls off on all sides around such a star
  stays. In doubt nothing is moved.
- A bright point in the star layer on the very centre of a galaxy is its nucleus and goes back as well (seen on the blend of both M31: a turquoise dot is left).
- It runs for every kind of target, not for galaxies alone, because the fault is star removal's. Where it finds nothing, nothing changes.

**Colour in the choice of the sky.** GraXpert is kept only if, besides today's rules, blue against red and green against red stay within 10 % of the plain correction
in every ring of the galaxy whose light is more than 5 times the patches of the sky. Seestar M31 is up to 27 % off there and goes to the plain correction, which costs nothing: its sky is as
even (patches of 2.8 against 2.7). The Canon M31 (5 %) keeps GraXpert, and so does the Seestar M33, where the plain correction leaves patches more than three times as strong,
the blotchy sky the user did not want. What unevenness is left, step 1 of the finish takes.

## The steps of the finish
All existing steps, in the order of the nebulae. Only goals and the points named here are new.

| | Step | Galaxies | Reflection nebulae |
|---|---|---|---|
| 1 | Sky (`even_sky`) | one neutral level, 0.07; places too weak to have a colour count as sky | the same |
| 2 | Noise (`calm_noise`) | as for nebulae | as for nebulae; most needed here |
| 3 | Larger detail (`raise_detail`) | dust lanes and arms; the larger size no more than a tenth of the galaxy's width | threads |
| 4 | Colour (`settle_colour`) | each place its raw colour, more vivid; no turn of the hue | the same |
| 5 | Tone (`settle_tone`) | goals of its own, see below | as for nebulae, faint dust further up |
| 6 | Fine sharpening | as built, half strength | the same |
| 7 | Last check (`check_finish`) | levels, colour, green | the same |
| 8 | Stars (`curve_stars`) | as for nebulae: colour from the linear ratios | as for nebulae |

**Colour of galaxies.** The rule of the nebulae (`vivid`, each place its own strength) already gives sensible strengths from the raw data: M31 0.22 becomes 0.39, M33 0.06 becomes
0.13; the chosen M33 has 0.15. New:
- No wish for orange-red. Hydrogen clouds in a galaxy keep their pink, so NGC 604 comes out pink because it is.
- Companions are places like any other: they get their own colour and are no longer greyed.
- Starlight is never green. How much green stands above red and blue together in the raw core is this galaxy's own measure; more than that elsewhere is a cast and is
  taken down to it. This keeps the yellow, which plain green removal turns orange.
- A nucleus the camera cut flat takes the colour of the light beside it.

**Brightness of galaxies.** For nebulae one curve lies half way between the wish for the middle and the wish for the bright parts. For M33 that gives 0.63 for the bright parts, and 0.19 for
the middle, because that stands only 3.3 times the noise above the sky. The version the user chose shows 0.79 and 0.26. So for galaxies:
- The two wishes hold separately: bright parts to 0.80 (calm 0.70, bold 0.84), brightest to 0.88, middle to a quarter of the way from sky to top (0.27). The curve between the points rises smoothly.
- The curve may get no flatter than for nebulae (power 0.25; bold 0.20). So M33 gets 0.76 for its bright parts, and M31, whose core outshines its disc far more, 0.61.
- The bright inner disc loses contrast by this. The step for larger detail gives it back, and the last check compares the detail there with the stretch, so that it cannot come out flat.

These are starting values, to be judged by eye.

**How far faint light is lifted (both kinds).** Today every part is held down by its height above the pixel noise. An outer arm or a sheet of dust is wide, though, and is told from the sky by the sky's unevenness:
the middle of M33 stands 15 times above that, and M45's is clear of it too. As the noise has been calmed before, the middle and faint parts may go as far as they are clear by that measure (`clear`, `clearMiddle`).
For M45 the middle goes from 0.15 to at most 0.32; its other levels fit as they are (0.61 for the bright parts, 0.86 at the top). Where the grain would show again, the last check takes it back.

**Sky beside faint dust.** The field of M45 has real brown dust. Whether a faint tint is dust or sky cannot be read from one picture, so what is not clear of the unevenness goes to
neutral, and what is clear keeps its colour.

## Pictures offered
As for nebulae: up to three looks, the others only when they look different. For galaxies the middle look comes first; it is already a full one by the goals above. The bolder copy of A stays.
M45's three stretches are marked `burn_clip` today, most likely because of its very bright stars; that is looked at first. A stretch may only be left out as burnt if its nebula is, not its stars.

## Where it goes
- `agents/llm/finish-goals.mjs`: `GOALS.galaxy` and `GOALS.reflection`; `kindOf` knows `reflection_nebula`. Without raw facts of the picture only sky and top are set, as for nebulae.
  `steepestFor` must go on giving null for galaxies and reflection nebulae, so that their stretches stay as they are.
- `agents/llm/stretch-plan.mjs`: `finishLevels` with the two separate wishes for galaxies and the wider clearness; `sceneOf` also notes the colour of the core. The widths of rings and
  detail follow from the measured object, not from a catalogue.
- `agents/llm/fixed-finish.mjs`: lists `galaxy` and `reflection` from `towards('settle_colour')` and `OWN_STARS`.
- `agents/ops/star-smooth.mjs` (new): the smooth light in the star layer; pure part on blocks, tested without PixInsight. Called right after star removal, before the compact nebulae.
- `agents/ops/galaxy-sky.mjs`: colour in rings. `hydrogen-colour.mjs`: green as a cast, no turn. `larger-detail.mjs`: the size of the object.
- `masked_galaxy_finish` stays as a tool of the agent, for a look by hand. The agent gets the measured steps for these kinds too, and picture B uses the new list. Its instructions
  for galaxies are changed where they call the old step the way to go, no more.

## What the trial changed
Where this section and the text above differ, this one holds. Each point was found on the free runs and has a test.

**Colour of galaxies** (`own-colour.mjs`, `galaxy-colour.mjs`). `vivid`, the rule of the nebulae, made every colour stronger away from grey; all of M31 then turned orange with brown arms.
- A galaxy has one colour of its own: the middle colour of its bright places in the raw data. That stays as it is. What grows is how far the parts lie from it, three times as far as in the raw data;
  the M31 and M33 the user chose have 3.0 and 3.2 times. The spread is measured again in the picture, so a second pass changes nothing.
- Only differences star light can have grow (a cooler star or dust changes green half as much as blue). What lies across that line is the camera's or hydrogen; pink far off it, and clear of the sky, is hydrogen and grows too.
- Green goes down to the mean of red and blue, not to the raw core's own share. That share was a cast of the camera.
- Differences grow only where a place stands 10 to 30 times the unevenness of the sky above it, all of one brightness alike. M31's outer light is a little redder in the data, hardly more than that
  unevenness; three times as red it became brown patches. Judged by the size of each difference instead, M33 fell apart into grey with coloured islands.
- A place keeps its brightness to the eye when its colour turns. With the strongest channel kept, a pale rim ran round every blue cloud.

**Brightness of galaxies.** Tops of 0.88 / 0.92 / 0.94 (calm, middle, bold), as in the pictures the user chose; bright parts at 0.78 / 0.82 / 0.87 of that height, middle at 0.21 / 0.25 / 0.31. The stretch
aims at the same levels as the finish (`stretchGoalsFor`), since what a flat stretch has lost no later curve brings back.
- The top of a galaxy is a core, not a thin rim: it is pressed so that it keeps falling off from its middle, and by its smooth top, not by its brightest pixel. A bit of a star at the edge of the frame had dimmed all of M33's core.

**Noise before the stretch.** In galaxies, places 8 to 25 times the noise above the sky keep their brightness untouched, and only their colour is cleaned, gently. All of it cleaned, M33's core was a map of smooth patches.
Reflection nebulae are cleaned lightly instead (`LIGHT_CLEANING`: 30 or 45 %, more only for data that need it, and the stretch may leave more grain): the threads of M45 lie 4 to 10 times above the noise and became broad patches at 60 to 90 %, and the grain of its sky became clouds.
`calm_noise` takes the rest out after the stretch and knows threads from noise.

**Bright knots of a strong colour.** Close to white there is room for the brightness or for the colour, not for both. A galaxy's core keeps its colour and eases off. A place with more colour than the core (`scene.lead`,
measured in the brightest parts) gets as bright as the core would there, and its colour gives way, in the stretch and again in `settle_colour`. Before, NGC 604, ten times as bright as its pink ring in the raw data, came out as a dark blue hole in it.

**Larger detail.** The galaxy's own shape, brighter towards its middle, is no detail, and neither is a companion: M32 had become a white disc with a ring. Added contrast stays below white and keeps the colour of the place.

**Core cut flat by the camera** (`core-colour.mjs`). It is mended in the linear picture, where shape and colour of the light around it are known, not in the finished one.

**Reflection nebulae.** The strength of colour is that of the raw data, not `vivid`: M45 became cobalt. One nebula has one blue, that of its stars: the green of its places is put on the line from white through the nebula's own colour.
- Larger detail raises all three channels by the same factor there. One by one, blue reached its limit first, and the brightest gas beside Maia looked yellow.
- The stars go on in full, also over the brightest gas, which lies right beside the star that lights it; the protection of bright cores had taken Maia away. Its giants may shine larger (`STAR.grand`): five of them
  fill the share of full pixels by themselves and came out half as wide as before.

**Sky.** `even_sky` never makes a pixel empty. The steps after it took the darkest grain of a noisy sky for the black border and measured 163 blocks of 7360.

## What is still fixed, and why
| Wish | Value | Reason |
|---|---|---|
| Sky | 0.07 | the same ground as for nebulae; today's 0.095 dates from before the planned stretches and is no longer used after them |
| Middle, bright, brightest of a galaxy | 0.28 / 0.77 / 0.92 for M33 | the user chose the fuller M33 four times; above 0.95 counts as burnt |
| Growth of colour differences | 3 times | the M31 and M33 the user chose |
| Colour limit in the choice of the sky | 10 % | between the 5 % of the Canon M31 and the 27 % that take the blue out of the Seestar's disc |
| Smooth light in the star layer | 3 times the halo | the patches in the galaxies have 8 and more |
| Green | none above the mean of red and blue | stars do not shine green |

## How it is tested
1. Each new part alone, with made-up images whose right answer is known, test first.
2. The two repairs before anything else: the star layers of all eight data sets and of the nebula data at hand, and M31's rings through the preparation once more.
3. Free runs of the seven data sets: M33 (Seestar, 30D), M31 (Seestar, 30D, both), M45 (three nights, 2013), today's program beside the new one. About 40 minutes a round, no tokens.
4. M33 (Seestar) beside the version the user chose, in full and at the core.
5. Small galaxies: there are no data of one. As a stand-in M31 and M33 are shrunk to a quarter and laid into empty sky of the same picture, old steps against new.
   This tests the finish only, not star removal or sharpening.
6. All tests and the same-image check. The galaxy cases will change, and nebula cases where light goes back from the star layer; every changed reference is named with its reason.

## Done when
- By eye none of the seven looks worse than today and most look better, M33 holds its own against the chosen version, and the user has seen the sheets.
- M31's rings keep their colour through the preparation, and no patch is left in the star layers.
- `SKILL.md`, `processing-knowledge.md`, `xterminator-tools.md` and `CLAUDE.md` describe the new steps.
- Merging, pushing and new pictures in `export2` are the user's decision.

## My calls, to be corrected by the user
- The repair of the star layer runs for all targets, not only for galaxies.
- Faint outer arms and dust may come up further than nebulae's faint gas does today, because they are judged by the unevenness of the sky and not by the pixel noise.
- Edge-on and elliptical galaxies and galaxy clusters use the new steps as well, though there are no data to try them on.
- M45 has been tried with Canon data only. A Seestar picture of it may need another look.
- If the inner disc of M33 comes out flat all the same, its bright goal is lowered; no extra picture is added for it.
