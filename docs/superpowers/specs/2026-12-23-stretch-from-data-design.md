# Stretches worked out from the image itself

Approved by the user on 2026-12-23 ("Build it"), after a trial on 13 of their targets.

## Why
The GHS round of a run made three stretches: `ghs-fixed` (the numbers of one Siril session on the Seestar M33), `ghs-faint` and
`ghs-body` (aimed at the image, but stopped early by a noise brake). On ten Canon targets `ghs-fixed` was burnt out or harsh every
time, the other two mostly too dim. The user's rules:
- "There is no magic fixed measurement stretches which can work, there are only desirable results and the set of stretches to reach
  them is very much a function of the levels in the raw data itself."
- "The typical stretch was actually a sequence of them focusing on different ranges of the image."
- An "over stretched and blown out pink version" of a nebula "is never going to be acceptable": leave it out, do not label it.

## What is fixed: the wanted result
Levels of the STRONGEST colour channel in blocks without stars, the range of the user's own pictures: sky, bright (95 %) and
brightest (99.5 %) part of the object. Three versions, `calm`, `middle` and `bold`, for nebulae and for
galaxies. Sky and brightest count most: they are what the eye calls "too dark", "grey" and "burnt out". Brightness (luminance) is
not used for this: red burns out long before a red nebula is bright.

## What is worked out for each image
0. How bright the faint (25 %) and middle parts (60 %) get: the place they have between sky and bright parts in the raw data, to a power
   that depends on how far the object stands out from the noise (added while building: one fixed level made the Rosette thin). Not
   from the sky level, as first built: a narrowband channel sits on any base, and the Rosette lost its Ha shell. In the user's 13
   pictures the noise is also the better measure (correlation -0.89, sky -0.74).
1. Blocks of 16 px of the linear starless image: median per channel, fine grain. The object is marked once, in these raw data.
2. A search over black point and one to three GHS passes (the first aims between sky and faint, the second at the body, the third at
   the bright parts, each at the levels the pass before left). A further pass only when it brings the result clearly nearer.
   Dark lanes stay at 80 % of the sky level or more, as in the user's pictures (79 to 97 %); without this rule the bold IC 1396
   cut its dark clouds out in black (added after the first run through the real steps).
3. Noise: the grain the curve would show in every brightness range stays near that of the user's pictures. If not, the starless
   image is cleaned with NoiseXTerminator before the stretch: 60 or 90 %, the weakest that does about as well as the best. This is
   tried as soon as the grain reaches 60 % of the limit and the levels are missed (the bold Bubble had lost its body otherwise; at
   half the limit the bold M8 was cleaned for nothing and the patches in its sky were lifted).
4. Colour: the brightness follows the curve; the colour of the light ABOVE the sky is lifted with it, fades out near the sky level
   (there it is mostly uneven sky) and eases towards pale in a real core of a nebula (see the changes of 2026-12-24 below).

## What is offered
- `ghs-calm`, `ghs-middle`, `ghs-bold` take the place of `ghs-fixed`, `ghs-faint`, `ghs-body`, in runs with and without an agent and
  in narrowband (there per channel). `seti` and `mas` stay. `tournament.ghsAdaptive: false` still gives the plain fixed recipe.
- A version that equals another is not made; the middle one is worked out first, so it is the one that stays.
- A run without AI measures every finished picture. Burnt out, sky much too dark or too bright, object much too dim, dark parts cut
  out in black: not offered, named in the log and the record. If nothing passes, the best one is offered with the fault named.
- Runs with an agent: a burnt-out picture C falls back to the gentler curve, as it already does for clipping.
- Colour strength and brightest parts of a nebula are brought to a wanted level by the finishing steps, instead of a fixed saturation
  curve (added while building: the curve that suits the Rosette made the Bubble neon red).
- The Ha image is used without AI for emission nebulae, brought to the levels of the picture first.

## Changes of 2026-12-24, after the paid Rosette run (aba957f6)
Against the two Rosettes the user kept, the outer shell was 20 to 25 % too dim, the inner shell too pale and pink, and small rims stood
at full brightness. What was changed, each with a test that failed first:
- **Faint and middle parts are measured where they are wanted.** The goals were set for parts of the object as marked in the raw data,
  but checked on what stood out in the finished curve. With the wrong parts measured, a bold version could come out darker than the middle one.
- **A core turns pale only at its brightest spot, and only where there is one.** Whether there is one say the raw data (brightest parts
  against bright parts: up to 1.4 none, from 2.2 a full one). The Rosette has none and keeps its colour. The first version halved
  the colour at a fixed height; the Bubble's whole body turned pink, seen only on a close-up.
- **The brightest parts flatten only as far as the data say**: 0.45 of the slope below them.
- **Small burnt spots count.** Next to the medians of 16 px blocks a rim value is measured; the finishing steps ease it back to 0.92.
- **No part is lifted far above the sky when it hardly stands out from the noise**: at most 0.02 / 0.035 / 0.045 (calm, middle, bold)
  per unit of noise. In the user's pictures it is 0.01 to 0.08, middle 0.03. The bold M8 had lifted green and orange patches.
- **Noise reduction before the stretch**: the weaker setting wins when it does about as well (the Bubble got 90 % for a difference of 0.003
  and looked like plastic).

Result on all 13 targets (real finishing steps, main version against this one):
- Rosette, middle version: outer shell 0.45 at the top and 0.29 on the right (was 0.38 and 0.22; the kept pictures 0.47 and 0.27-0.30),
  inner shell warm again, worst burnt block 0.2 % (was 12.7 %).
- Worst burnt block of any nebula 4 % (M17), was up to 28 %.
- Distance of the middle version from the user's pictures, calculated on the saved blocks: factor 1.32, was 1.40 (1 = equal).
- The bold M8 has a quiet sky, the bold Canon M31 hardly any green halo, the bold Canon M33 with its red edges equals the middle one
  and is not offered.
Weaker than before or than the user's pictures: IC 1805's arc a little thinner, the middle of the Bubble paler, core of M8 still
pinker, M17's olive sky and the greenish outer disc of the Canon M31 as before (uneven Canon skies).

## Approaches considered
- Repairing the numbers of `ghs-fixed` per camera: the raw sky differs by a factor of 36 between targets; rejected by the user.
- A formula from the raw levels: brightness in the user's pictures relates only loosely to the raw data; hence three versions.
- One pass: missed the levels on most images; two or three passes hit them. Chosen: the sequence.

## First result of the 13 targets (2026-12-24, before the changes above)
Four pictures each (middle, bold, calm, bolder version of the middle one), none burnt out, no black patches, none left out. Two
targets also as complete runs from the masters (`giga-run --no-ai`):
- Rosette in narrowband: the red shell of the middle version is as bright as in the kept picture (red channel, middle of the object:
  0.33 against 0.32). It was almost lost while the body was measured against the sky level.
- IC 1805 with its Ha image: fuller, no flat red spots. The check left out the `mas` picture (object much too dim).

Weaker than the user's own pictures: the core of M8 is pinker and the cores of IC 1805 redder, M17 has an olive sky on the left, the
outer disc of the Canon M31 is greenish in the bolder versions and shows a dust spot near the lower right corner, the Canon M33 has
red edges (uneven skies).

Tried and dropped: `masked_galaxy_finish` starts its disc mask at 0.24, the sky level of the old M33 stretch, so on the new ones it
covers 28 % of the galaxy instead of 97 %. With a mask from the measured sky the arms gain a little contrast, but the halo of M31 turns
green (the step that takes green out of the halo works outside the disc mask). The numbers stay.

## Not part of this
Agent instructions beyond the names of the stretches, uneven skies (Canon M33, M17), `run-pipeline`.

## Done when
All tests and the same-image check pass (changed references named with the reason), and all 13 targets have been through the real
steps without tokens and compared with the user's pictures. Merging is the user's decision.
