# Finishing steps that set themselves by measurement (part 3: Milky Way fields and star clusters)

Part 1 (nebulae): `2026-12-26-measured-finish-design.md`. Part 2 (galaxies, reflection nebulae): `2026-12-27-measured-galaxies-design.md`. Their rules hold
here too: goals come from the raw data of the target, earlier pictures only help to find faults, and the eye decides whether a picture is better.
**Status: approved by the user on 2026-12-28. Plan: `docs/superpowers/plans/2026-12-28-measured-milky-way.md`.** Branch `feat/measured-milky-way`.

Built differently from this text: clipped stars are mended in the preparation, on the linear star layer, not in `curve_stars`. Fields have no `even_sky`. The white of the clouds is worked out after sharpening. A cluster has no step 3 and 5: the usual limit of
6 % of the sky under stars, held everywhere alike, makes it stand out; held back only outside the cluster, the stars showed a cut-out shape. Star curve: fields 0.03 / 0.0003, clusters 0.05 / 0.003 with the usual power.
The brightness of a field does not come from the steps for dust: it is one curve from the linear light, laid over the light smoothed over 40 px with the finer structure on top, made in the preparation (`agents/ops/field-tone.mjs`, `agents/llm/field-stretch.mjs`). `settle_tone` and `check_finish` only hold it.
Starlight is shown in the colours an eye sees, worked out from the place of a cloud on the camera's line of starlight.

Said by the user on 2026-12-28:
- "Going forwards the seestar will be the main image source. I may take some wide fields with the OM-1 at some point."
- "From the old canon data I just want the best results possible". Mosaics from the Seestar are likely, "but mostly those would not be wide field".
- "See what you can do with the mikyway fields and then the cluster."
- Way chosen: "Use the catalogue".

## Why
Today a Milky Way field and a star cluster are only stretched, without any finish. The pictures in `export2` were made by scripts with numbers typed in by
hand for each field. At full size their clouds are soft, and most of the Double Cluster's blue stars are white.

A Milky Way field has two difficulties no other target has:
- **There is no empty sky.** Every step that looks for some takes a part of the Milky Way for it. Sent through the steps of the reflection nebulae as they are,
  Aquila got a brownish and greenish sky.
- **It is too crowded for today's star removal.** StarXTerminator leaves square tiles of different brightness, texture and colour.

## What the trials showed (2026-12-28, scripts outside the project)
**The catalogue tells skyglow from Milky Way.** Most of the glow between the stars is the light of stars too faint to be seen one by one. Gaia lists them down
to magnitude 17. Their light, added up in cells of 32 px, times one factor, plus a smooth surface for the skyglow, explains the picture:

| Field | Likeness of glow and catalogue | Unexplained light, against a smooth surface alone |
|---|---|---|
| Aquila (30D) | 0.977 | 0.62 |
| Vulpecula/Cygnus (30D) | 0.989 | 0.63 |
| Sagittarius/Scutum (70D) | 0.982 | 0.58 |
| Perseid night 2007, Taurus (30D, 17 mm) | 0.867 | 0.88 |

This is measured on the picture *with* its stars. Without them the likeness is lower (0.955 to 0.969 in the first three fields), so the step belongs before star removal.

**Colour.** Stars that stand alone give the camera's response to star colour. By it the clouds of Aquila should have red/green 1.21 and blue/green 0.82; measured
after the skyglow was off: 1.21 and 0.84. In Sagittarius the starless picture was 15 % too red, the picture with its stars not at all (0.3 %): star removal shifts the colour.
Blue stayed 14 % too strong there, for a reason not found.

**Structure.** The steps for dust built for M45 give crisp clouds and lanes once the sky under them is level. Aquila is clearly better than `export2`.

**Sagittarius is not better yet.** It shows more real structure, but hard patches, colour blotches and a brown haze in the faint parts. Its grain is 0.19 to 0.35 of the height of its
clouds, that of Aquila 0.08 to 0.19, and it is worst at the bottom, where the darkening of the lens is made up for. One strength for the whole picture does not fit it.

**Star removal** with tiles that overlap by half, as used for large galaxies since part 2, left no squares in Vulpecula/Cygnus.

## Goals of this work
- A free run of a Milky Way field or a star cluster gives a better picture than `export2`, without a number set for that target.
- It holds for a wide field of another camera, such as the OM-1, without a change.
- The log says for each step what it measured, wanted and reached, and why the catalogue step was or was not used.

## Not part of it
- Narrow fields, so most of what the Seestar takes: it shows the stars of the catalogue one by one, and the kinds of parts 1 and 2 stay as they are.
- The meteors of 2007. That picture is one of a kind and is finished with the trial scripts; aligning frames of a fixed tripod and putting meteors back does not become a command.
- Making each panel of a mosaic level by the catalogue before joining. The joined mosaic is treated as one picture.
- The nebula and galaxy goals, the critic, the tie rule, `taste.md`, the pictures in `export2`, runs with an agent.

## What would make it a failure
- Light of the Milky Way taken away as skyglow, or glow painted in from the catalogue. For the clouds it decides what is taken away and what is white; no cloud is drawn from it.
- Hard patches, black cuts or colour blotches where the data are weak. There a place goes soft and neutral.
- A field that is no Milky Way field handled as one.
- Clouds as one flat pale patch, red gas lost, stars pushed down or all white.
- A cluster that drowns in its field stars, or soft stars.

## Approaches
- **Use the catalogue (chosen by the user).** Skyglow off by Gaia, structure from the dust steps, cloud colours balanced by the catalogue, a short list of steps for clusters. 2 to 3 minutes more per field.
- **Port the scripts of `export2`.** No catalogue, but softer clouds, and skyglow cannot be told from the Milky Way's own glow.
- **Smallest version.** Fields through the steps for dust as they are, plus the cluster steps. Quick, but with the brownish and greenish sky of the trial.

## When a picture is a Milky Way field
Two conditions, checked in the preparation:
1. The kind of target is `mixed_field`, `dark_nebula` or `emission_nebula`, and the longer side of the picture is wider than 10 degrees, the limit the names on pictures use for a wide field. A kind set in the
   config is never changed; `classification: "milky_way"` in the config chooses these steps.
2. The catalogue explains the glow: unexplained light at most 0.75 of what a surface alone leaves.

If the second fails, the picture goes on as today, with the reason in the log. The 2007 night (0.88) fails: its faint Milky Way is weak against the town's light. With the kind set in the config the step
runs all the same, and the factor of the starlight is held at the one the single stars give, which worked there. Changed while building: only when
the glow holds 0.5 to 2 times the starlight the single stars say (0.67 there). The finished mosaic, whose panels had been flattened before, holds 5.4 times, and forced through the steps it came out salmon and blue;
it is refused in either case.

## The steps
**1. Skyglow (preparation; new, in place of the gradient correction).**
- Gaia is asked in tiles of 256 px, so that never more than a few hundred thousand stars are held; 17 million stars took 97 to 115 seconds. Only the sums per cell are kept.
- Stars that stand alone give the darkening of the lens (surface of degree 4) and the colour response. The trial measured them in the star layer; here the stars are still in the picture, so each is
  measured against the glow right around it, and stars at the camera's ceiling are left out. That both ways agree is the first thing to show.
- Per colour: glow = lens darkening x (factor x starlight) + skyglow (surface of degree 5). Cells that stray, such as red nebulae and bright stars, are left out and fitted again.
  Degree 7 fitted a little better but began to eat the dark lane of Vulpecula.
- The skyglow is taken off, the lens darkening made up for, by a factor of 3 at most. A pedestal stays, so that no pixel falls to zero.
- This runs with and without AI. The gradient agent and the plain correction are skipped, since both would look for empty sky.

**2. Star removal** with an overlap of 0.5 for this kind. The search for squares made for the trial becomes a check that warns in the log.

**3. No step that looks for empty sky.** The neutralisation of empty sky, before and after the stretch, is left out. The ground is the darkest dust, the same grey in all three colours.

**4. A map of how clear each place is.** Made once from the linear picture: light above the ground against the grain at that place, lens correction included. The steps for noise,
larger detail, colour and tone all use it: a place that is not clear gets less lift, no added detail, and smooth, neutral light. This is what Sagittarius needs.

**5. Colour of the clouds.** The broad colour comes from the light with its stars (medians of 24 px), after the skyglow, where star removal cannot shift it. White: the bright half of the field has the
average colour that the catalogue's stars give through this camera. One factor per colour for the whole field; how colour changes from place to place is the picture's own.
Finer colour comes from the starless picture only where red gas stands clearly out of its surroundings.
Added after the first full pictures: haze too faint to show its own colour takes that of the catalogue's stars there; a small nebula (M16, M17) shows the colour of the light it adds to its surroundings; nothing pale yellow is ever shown blue.

**6. Structure and brightness.** The steps for dust (`even_sky` with the ground of step 3, `calm_noise`, `raise_detail`, `settle_tone`, `sharpen_fine`, `check_finish`) with goals of their own:

| Wish | Start value | Reason |
|---|---|---|
| Ground | 0.07 | as for nebulae |
| Bright clouds, 3 % of the picture is brighter | 0.42 (calm 0.36, bold 0.48); the broad light ends at 0.62, single places stay below 0.98 | the levels of dust, on top of the stretch of the nebulae, left the brightest clouds flat |
| Structure below 40 px | put on top of the curve in proportion, 1.3 times as strong as in the light; grain below 2 px not | one curve for every pixel took a third of the structure from the brightest clouds |
| Wide haze between the clouds | 45 % of it taken back (added after the first full pictures) | what darkens the haze in a curve darkens the clouds too |
| Strength of cloud colour | 0.9 times what an eye sees for the gold all clouds share, 2.6 times for what sets them apart, below 0.5 | one strength for both: Vulpecula and Cygnus grey, or Aquila one brown; Gaia's stars show the same differences. In the camera's own colours the gold was salmon |
| Glowing hydrogen | as vivid as in a picture of a nebula, told from starlight by its red above starlight of the same blue / green | the user missed the red of the North America Nebula and around Sadr |
| Places with much grain | smoothed until 0.05 of the height of the clouds is left (0.03 at first) | Sagittarius was softer than its grain asks for |
| Stars in front of the clouds | no place of 96 px covered for more than 4 % (added after the first full pictures) | in Cygnus' upper right corner the lens draws streaks; they took 16 % of it and hid the dark lane |
| Star colour | 1.5 times the measured | as beside galaxies; blue stars were too weak |

These are starting values, to be judged by eye.

## Star clusters
The stars are the picture here. In the trial the star curve of the nebulae made them too small and few; with more room (`STAR.part` 0.05 instead of 0.01, `power` 0.85 instead of 1.3) they beat
`export2` in colour and richness. Two faults are left: at full size the stars are softer than in `export2`, and so many faint field stars show that the clusters stand out less.

**Colour of clipped stars.** In the untouched master of this data set (300 s) green and blue reach the camera's ceiling at about magnitude 11, red only at about 9.5. In between red goes on rising
alone, and bright bluish stars turn cream: at magnitude 9 the core ends twice as red as it should be (2392 stars that stand alone, against the catalogue). The ring around the core, 3 to 8 px out, is still 15 to 20 % too red. So:
- The preparation notes which stars reach the ceiling of the master in any colour. Their colour comes from the catalogue: the hue of starlight of that temperature, white = a star like the Sun. Taken from the
  camera's own response instead, blue stars came out turquoise.
- All other stars keep the colour the camera measured. Without the catalogue, clipped stars take the colour of their ring.
- The same is used for the stars of Milky Way fields. This is the one place where something shown comes from the catalogue, because the camera has lost it. Brightness and shape stay the picture's own.

| | Step | What it does |
|---|---|---|
| 1 | Sky | one even neutral level, 0.075, with a little of its own fine grain and none of the camera's blotches; nebulosity that stands clear of the noise stays |
| 2 | Stars | `curve_stars` with more room; cores nearly white and as crisp as in the linear picture |
| 3 | Field | faint stars outside the cluster are held back until the cluster stands out; how far follows from the number of stars inside and outside, by the catalogue |
| 4 | Colour | as above, 1.5 to 1.7 times the measured strength |
| 5 | Last check | sky level, share of the sky under stars, burnt places, colours of the bright stars against the catalogue |

Open and globular clusters share the list; for a globular one the core must show single stars. There are no data of one, so that part stays untested and says so in `SKILL.md`.

## Where it goes
- `agents/ops/starlight.mjs` (new): the pure part (cells, lens darkening, colour response, skyglow, the test with 0.75), tested without PixInsight, and the questions to Gaia.
- `agents/llm/run/gradient.mjs`: calls it before anything else for a field that meets condition 1; the result goes into the gradient cache, with its own key.
- `agents/ops/star-smooth.mjs` (`starOverlapFor`), `agents/llm/deterministic-prep.mjs` (no empty-sky steps for this kind).
- `agents/ops/star-catalogue.mjs`: the saved star list also gets the two colours Gaia gives (BP, RP). `agents/ops/star-colour.mjs` (new): colour of clipped stars; `curve_stars` calls it for these two kinds.
- `agents/ops/field-clear.mjs` (new): the map of step 4. `agents/ops/field-colour.mjs` (new): step 5, as a measured tool `settle_field_colour`.
- `agents/llm/finish-goals.mjs`: goals and `kindOf` for `milky_way` and clusters. `agents/llm/fixed-finish.mjs`: their lists.
- The agent gets the measured steps for these kinds, and picture B uses the new lists. `finishWidefield` and the single commands stay as they are.

## How it is tested
1. Each new part alone, test first, with made-up fields whose skyglow, lens and stars are known.
2. The skyglow step on the four fields above, compared with the trial, and on pictures it must refuse: Rosette, Veil East, M33 and M31 from the Seestar, M45 (Canon). None of them is a Milky Way field by
   condition 1; the test here is that condition 2 refuses them too.
3. Free runs of Aquila, Vulpecula/Cygnus, Sagittarius/Scutum, the three-panel mosaic and the Double Cluster beside `export2`, at full size. About 5 minutes each, no tokens.
4. All tests and the same-image check. No case of nebulae or galaxies may change.
5. There are no OM-1 or wide Seestar data to try. The first such picture needs a careful look.

## Done when
- By eye each of the five looks better than its `export2` picture, or the user has been told which does not and why. The user has seen them at full size.
- `SKILL.md`, `processing-knowledge.md`, `xterminator-tools.md` and `CLAUDE.md` describe the new steps.
- Merging, pushing and new pictures in `export2` are the user's decision.

## My calls, to be corrected by the user
- The colour of clipped stars is mended only for Milky Way fields and clusters. Nebulae and galaxies most likely have the same fault; that would change pictures the user has just approved, so it is a question for later.
- A wide field of an emission nebula, such as the North America Nebula at 50 mm, counts as a Milky Way field when no kind is set.
- When the catalogue files are missing or Gaia does not answer, the run goes on as today and says so.
- If Sagittarius still loses to `export2` after step 4, its `export2` picture stays the kept one, and no special setting is added for it.
