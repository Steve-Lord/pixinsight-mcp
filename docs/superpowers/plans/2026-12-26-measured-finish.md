# Measured finish, part 1 (nebulae): implementation plan

> **For agentic workers:** worked through inline with superpowers:executing-plans (the user's standing choice: no subagents). Steps use
> checkbox (`- [ ]`) syntax. The final review is a self-review and is reported as one.

**Goal:** the finishing steps of a nebula work out their own strength from the picture, for colour, colour with a Ha master and dual-band data.

**Architecture:** one pure function per step (`{ W, H, ch: [R, G, B] }` in, new channels and what was measured out), put on an open view by
`onPixels`. All wanted results sit in one goals file. The steps are tools, so the run without AI, picture B and the agent use the same ones.

**Tech stack:** Node ESM, `node:test`, PixInsight through the file bridge, StarXTerminator for the goals only.

**Spec:** `docs/superpowers/specs/2026-12-26-measured-finish-design.md`

> **Changed on 2026-12-26, while building.** Goals no longer come from the approved pictures (Task 2 as written below is overtaken): brightness, colour and detail
> follow from the raw data of each target, see "What is still fixed" in the design. Colour runs before tone. The sheets compare today's program and the new
> one; earlier pictures only help to find faults.

## Global constraints
- Free runs only. Any run with an agent needs the user's yes. No merge, no push without the user's word.
- One picture at a time, at most about 2 GB for the finish on top of PixInsight, at most about a minute more per picture.
- A step that fails or cannot measure leaves the picture as it was and says so.
- No number set for one target. What the trial may change are the goals and the numbers of a method, for all targets at once.
- Never stretch a nebula on an image with its stars in it. Half-strength fine sharpening stays.
- The galaxy list and everything a galaxy run does stay as they are, bit by bit.
- Tolerances: 10 % for the levels, 0.03 for colour strength, 2 degrees for the hue. Dark-lane rule: darkest 2 % at 0.8 of the sky or more.
- No personal details and no paths of this Mac in the repository.

## Review focus (each has a test in the task named)
1. A Ha master with black wedges at its edges, or a rough bright strip: neither shows in the result (task 4).
2. Black borders in the picture itself: they stay black and count in no measurement (task 1).
3. A nebula that fills the frame, no open sky: only the level of the sky is set, stars and grain still work (tasks 3, 5).
4. An emission nebula without red in it: the colour step changes nothing and says so (task 7).
5. A run from before this work, without the saved scene: the tone step sets sky and brightest parts only (task 6).

## Files
| New | Holds |
|---|---|
| `agents/ops/pixels.mjs` | `lum clamp ramp soft median onPixels` out of `two-colours.mjs`, and `rowsOf` |
| `agents/llm/finish-goals.mjs` | kinds of target, all wanted results, tolerances |
| `agents/ops/finish-measure.mjs` | what a finished starless picture measures, what is off its goals |
| `agents/ops/star-curve.mjs`, `ha-master.mjs`, `calm-noise.mjs`, `larger-detail.mjs`, `tone.mjs`, `hydrogen-colour.mjs` | one step each |
| `agents/llm/tools/measured.mjs` | the tools `curve_stars calm_noise raise_detail settle_tone settle_colour check_finish` |
| `scripts/finish-levels.mjs` | prints the measurements of finished pictures (goals, trial) |

Changed: `fixed-finish.mjs`, `tools.mjs`, `tool-scope.mjs`, `state-machine.mjs`, `repair-policies.mjs`, `prompts/tournament-agent.mjs`, `run/without-ai.mjs`,
`deterministic-prep.mjs`, `nb-recipes.mjs`, `stretch-plan.mjs`, `rgb-stars-step.mjs`, `scripts/add-rgb-stars.mjs`, image-check cases, skill and docs.

---

### Task 1: Pixels and measuring
**Produces:** `rowsOf(img)` = the rows of `BLOCK_ROWS`, made in Node. `measureFinish(img)` -> `{ sky, tint, dark, faint, middle, bright, brightest, grain,
objectGrain, hydrogen: { strength, hue, share } | null, red, teal }`. `tint` = largest difference between the sky's channels; `grain` = median grain of
the darkest fifth; `hydrogen` = means weighted by `redLead(r, g, b) = ramp((r - max(g, b)) / r, 0.05, 0.25)` over the object; `red`, `teal` from
`measureTwoColours`. `offGoal(measured, goals)` -> `[{ what, is, wanted }]`, empty when all is within tolerance.
- [ ] Tests `test/finish-measure.test.mjs`: a made-up picture (sky 0.07, patches of known level, colour and grain) gives each number within 3 %;
  the same picture with a 100 px black border gives the same numbers; no red patch gives `hydrogen: null`; `offGoal` names only what is out.
- [ ] See them fail; move the helpers out of `two-colours.mjs` (no change in what they do), write the module, see them pass.
- [ ] `test/two-colours.test.mjs` still passes unchanged except for the import of `onPixels`. Commit.

### Task 2: Goals from the approved pictures
**Produces:** `kindOf(brief)` -> `'emission' | 'remnant' | 'hoo' | 'hooRemnant' | 'galaxy' | null` (the rule of today's `finishFor`). `goalsFor(brief, look)` ->
`{ sky, bright, brightest, grain, colour, hue, red, teal, provisional }`, with `bright`/`brightest` per look. `TOLERANCE`.
- [ ] `scripts/finish-levels.mjs <file>...` prints `measureFinish` per file (`.xisf` starless; `--stars` takes the stars off first in PixInsight).
- [ ] Run it on the 11 colour nebulae and both Veils in `export2_originals`, and on the three kept dual-band starless pictures. Keep the table in the spec.
- [ ] Set the goals: median per kind; `ghs-calm` and `ghs-bold` get the lower and upper quarter of `bright` and `brightest`. Dual-band: `provisional: true`.
- [ ] Tests: every kind has every goal; `kindOf` agrees with the cases in `fixed-finish.test.mjs`; no goal breaks a limit of `pictureFault`. Commit.

### Task 3: Stars (first by eye)
**Produces:** `starCurve(linear, starless, { cover = 0.03 })` -> `{ ch, faint, bright, held, cover }`.
Peaks as in `ownStarColour`. `bright` = 98th, `faint` = 30th percentile of the peaks above 5 times the layer's grain. Brightness
`0.95 * (asinh(L / faint) / asinh(bright / faint)) ^ (1 + held)`; `held` rises from 0 (at most 1.5) until stars cover no more than `cover` of the open
sky (pixels brighter than 0.10). Colour: `ownStarColour(linear, stars, 1.5)`.
- [ ] Tests: the same field 30 times brighter gives the same layer; a crowded field ends at 3 % cover or less, a sparse one keeps `held = 0`; a bright star
  peaks at 0.90-0.97 and keeps its colour order; without open sky `held = 0` and no error; an empty layer throws.
- [ ] Implement; make the star layers of five targets (crowded, sparse, dual-band) on the approved starless pictures and look at them beside the approved ones at 1:1.
- [ ] `add-rgb-stars.mjs --curve measured` uses it before the registration, without the peak and saturation passes; `rgb-stars-step.mjs` passes the flag
  for HOO only. A layer given by `files.stars.reuseReg` keeps the old way. Commit.

### Task 4: Ha master
**Produces:** `mixHa(img, ha)` on linear starless data -> `{ ch, used, reason, scale, cut, share, gain }`.
1. Line `red = scale * ha + base` through the 16 px blocks where both stand 5 times their noise above their sky.
2. `cut` = the largest of 4, 8 ... 128 px at which the two still agree (correlation 0.6 or more between the layers of that size, in the object).
   Broader light comes from the red: `h = scale * ha + base + soft(red - scale * ha - base, cut)`.
3. Weight `w = gr^2 / (gr^2 + gh^2)`, `gr`/`gh` = local grain at 2-8 px (finer hides the grain of a colour sensor); 0 where the Ha has no data; falls to 0 where
   the two differ by more than 5 times their grain.
4. `red += w * (h - red)`. Green and blue get the same change times their slope against the red in the object, so brightness gains the structure and colour stays.
- [ ] Tests: a cleaner Ha raises signal over grain by 1.3 or more; a noisier one gets a weight under 0.2; a bright rough strip and black wedges leave
  the result within 2 % of the red there; a blue reflection patch stays; the mean colour of the object moves by less than 0.01; no agreement -> `used: false`.
- [ ] Implement. In `deterministic-prep.mjs` take the linear half of step 6 out as `prepareLinearHa()`; call it before the stretches when `kindOf` is `emission` or `remnant`, mix, and set
  `result.haMixed` and `brief._haMixed`. Every other kind runs step 6 where it is today.
- [ ] Test on the prep's order with stand-in operations: nebula = Ha before the stretch, galaxy = after. Commit.

### Task 5: Noise and larger detail
**Produces:** `calmNoise(img, { grain })` -> `{ ch, before, after, share }`; `raiseDetail(img, { gain = 0.4, grain })` -> `{ ch, gain, held }`.
- `calmNoise`: local mean and variance (radius 2, then 1); noise per brightness level = 1.5 x the 30th percentile of the variance there (40 levels); only variance
  above it stays. The result is blended with the input so that the sky's grain ends at the goal. Colour is smoothed (5 px) except where it stands out by 0.05-0.13.
- `raiseDetail`: layers of 10 and 50 px, each at most +-0.10, weighted by how far their local strength stands above the grain (1.5 to 4 times), by the object, and
  fading from 0.85 to 0.95. The whole step is reduced until `objectGrain` keeps its goal.
- [ ] Tests: grain three times the goal comes down to it (+-10 %), below the goal nothing changes; a thread 3 px wide keeps 90 % of its height; structure
  clear of the grain gains 30-50 %, pure grain gains nothing; sky and black borders stay; a frame-filling nebula works. Implement. Commit.

### Task 6: Tone
**Produces:** `settleTone(img, wanted)` -> `{ ch, before, after, rounds }`, `wanted` = `{ sky, faint, middle, bright, brightest }`, the middle three may be missing.
`finishLevels(scene, look, goals, { proportional })` in `stretch-plan.mjs` = `goalOf` with `bright`, `brightest` and `sky` from the goals.
The curve rises without overshoot (monotone cubic) through measured -> wanted, acts on the strongest channel softened by 1.5 px, and scales all three
channels alike. Below the sky it is proportional, flatter where the 0.8 rule asks for it. A part is lifted 2.5 times at most. Up to three rounds.
- [ ] The preparation saves the scene: `tournament.scenes = { rgb }`, for narrowband `{ Ha, O }` (wanted levels = the higher of both, part by part).
- [ ] Tests: levels within 10 % after it; colour strength and hue the same to 0.01 and 1 degree; order of brightness kept; darkest 2 % at 0.8 or more; a nebula without
  a core is not forced up to `brightest`; without a scene only sky and top move. Implement. Commit.

### Task 7: Colour
**Produces:** `settleHydrogen(img, { colour, hue })` -> `{ ch, before, after, k, warm }`.
Strength per pixel `m (1 - exp(-k s / m))` with `m = 0.86`, the strongest channel unchanged, on the object; bright pale places keep a third of the change back. Hue: blue above 0.92 x green goes
down where `redLead` says so, then at most 0.12 of the red into the green; towards orange only. Green above the mean of red and blue loses 0.6 of the excess unless the
picture has teal. `k` and the hue step come from measuring again, up to five times. Dual-band: `settleTwoColours` with the goals of the kind.
- [ ] Tests: strength within 0.03 and hue within 2 degrees from below and from above; a hue past the goal is not turned back to crimson; a pink patch (blue mixed in) turns by
  less than a third of what a red one does; brightness within 0.01; no hydrogen -> unchanged; a second time changes nothing. Implement. Commit.

### Task 8: The lists and the last check
**Consumes:** all steps. **Produces:** tools with goals, not amounts, as arguments (`settle_tone` takes `look`).
- [ ] New lists: `emission` = `even_sky calm_noise raise_detail settle_tone settle_colour sharpen_fine check_finish` + `curve_stars check_star_layer_integrity
  star_protected_blend` (strength 1, reduction 1, today's core thresholds: the brightness of the stars is the curve's business);
  `remnant` the same with `settle_red_teal`; `hoo`, `hooRemnant` as `remnant` without star steps. `first` = `ghs-middle` for all. `SKY` and the steps `sky`, `level` stay for the galaxy
  list only; `ha`, `colour`, `top`, `redIntoGreen`, `planned` go.
- [ ] Every tool answers in one line for the log: measured, wanted, how strongly it acted, what came out.
- [ ] `check_finish`: measures, runs tone and colour once more when they are off, names what is still off.
- [ ] Runs without AI: `seti` and `mas` are finished towards `ghs-middle`; a picture as alike as `whyNot` calls it (bright and middle within 10 %) is not offered; the bolder copy
  only when no `ghs-bold` was made. A nebula without open sky still gives a picture.
- [ ] Agent: scope by `kindOf`; `calm_noise`, `raise_detail`, `curve_stars` in `ONCE_ON_B`; Ha injection refused when `_haMixed`; the prompt names the new steps from the list.
- [ ] Update `fixed-finish`, `picture-b-steps`, `tournament-prompt`, `without-ai` tests; galaxy assertions unchanged. Whole suite green. Commit.

### Task 9: Trial
- [ ] Free runs one after another: 11 colour nebulae, both Veils, both dual-band sets; IC 1805 and the Horsehead also without their Ha. The prepared files are kept, so a changed step
  only repeats the finish. The two colour Veils get a config from their masters. Memory and extra time per picture are written down.
- [ ] Per target a sheet: today's program, new, approved; the measurements beside the goals. Look at every one at full frame and 1:1, bottom edge of the Ha ones included.
- [ ] Change goals or methods for all targets together, never for one; note every change in the spec. Then, once, the kept-back masters (IC1396, M42, M42_2, NGC2024, NGC7000, Veil, Veil_2).

### Task 10: Check, documents, result
- [ ] Whole suite, native tests, same-image check; tool cases for the new tools; every changed reference named with its reason; galaxy cases unchanged.
- [ ] `SKILL.md`, `processing-knowledge.md`, `narrowband-sho.md`, `CLAUDE.md` where the lists are described. Self-review of the whole branch.
- [ ] Show the user the sheets. After their yes: `Rosette_HOO` and `Veil_East_HOO` into `export2` with names and charts. Merging is a separate question.
