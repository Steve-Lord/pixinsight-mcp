# Measured finish, part 2 (galaxies and reflection nebulae): implementation plan

> **For agentic workers:** worked through inline with superpowers:executing-plans (the user's standing choice: no subagents). Steps use
> checkbox (`- [ ]`) syntax. The final review is a self-review and is reported as one.

**Goal:** a free run of a large galaxy or a reflection nebula finishes itself by measurement, and the preparation no longer changes a galaxy's colour.

**Architecture:** two repairs on the linear data (smooth light out of the star layer, colour in the choice of the sky), then the pure steps of part 1
with goals of their own for the two new kinds. All wanted results stay in `finish-goals.mjs`; the run without AI, picture B and the agent use the same tools.

**Tech stack:** Node ESM, `node:test`, PixInsight through the file bridge.

**Spec:** `docs/superpowers/specs/2026-12-27-measured-galaxies-design.md`

## Global constraints
- Free runs only. Any run with an agent needs the user's yes. No merge, no push without the user's word.
- PixInsight one job at a time. A step that fails or cannot measure leaves the picture as it was and says so.
- No number set for one target. What the trial may change are the goals and the numbers of a method, for all targets at once.
- Never stretch an object on an image with its stars in it. Half-strength fine sharpening stays.
- Nebulae: goals, lists and results stay as they are, bit by bit, except where light goes back from their star layer. Stretches of all targets stay.
- `masked_galaxy_finish` stays a tool of the agent.
- Values: sky 0.07; galaxy middle 0.27, bright 0.70 / 0.80 / 0.84 (calm / middle / bold), top 0.84 / 0.88 / 0.90, power at least 0.25 (bold 0.20); colour limit of the
  sky 10 %, in rings with light above 5 times the patches; smooth light: 8 blocks of 16 px, 3 times the halo.
- No personal details and no paths of this Mac in the repository.

## Review focus (each has a test in the task named)
1. A bright, camera-clipped star with a wide halo in M45: its halo stays with it (task 1).
2. A crowded star field or star cluster, where block medians are never dark: nothing is moved (task 1).
3. A galaxy that fills the frame, or a mono luminance: the colour rule says it could not judge and today's rules decide alone (task 2).
4. A galaxy without measured raw data (an old run): only sky and top are set (task 3).
5. A pale or colourless galaxy, and one with a green cast all over: no colour is invented, the cast goes (task 4).

## Files
| New | Holds |
|---|---|
| `agents/ops/star-smooth.mjs` | smooth light in the star layer: find it, move it, report |
| `test/star-smooth.test.mjs`, `test/larger-detail.test.mjs` | tests |

Changed: `agents/ops/galaxy-sky.mjs`, `hydrogen-colour.mjs`, `tone.mjs`, `larger-detail.mjs`, `finish-check.mjs`; `agents/llm/finish-goals.mjs`, `stretch-plan.mjs`, `fixed-finish.mjs`,
`deterministic-prep.mjs`, `tools/measured.mjs`, `tool-scope.mjs`, the agent's instructions for galaxies; their tests; the docs.

### Task 1: smooth light goes back from the star layer
**Interfaces.** Produces `findSmoothLight(stars, { nucleus = null })` -> `{ patches: [{ x, y, blocks, light, halo }], weight: Float32Array | null, level: [3 x Float32Array], reason }`;
`moveSmoothLight(stars, starless, found)` -> `{ stars: ch, starless: ch, moved }`, the sum of both exactly as before; `restoreSmoothLight(ctx, starlessId, starsId, { galaxy })`; `smoothLightReport(id, r)`.

- [ ] Save the linear pictures before star removal for the eight data sets; run StarXTerminator with overlap 0.20 and 0.50 on the three M31 and compare the patches. Ledger the result; a larger overlap is taken only if the patches go and the time stays sensible.
- [ ] Tests, on made-up layers: (a) a square of smooth light beside a core is found and moved, the sum is unchanged to 1e-7, the star standing on it keeps its light within 5 %; (b) stars with halos of one profile: nothing; (c) a clipped star with a halo 6 times too bright that falls off on all sides: nothing; (d) a crowded field: nothing; (e) an empty layer: nothing and a reason; (f) `galaxy`: a point on the brightest place of the galaxy goes back, a star beside it does not.
- [ ] Run them, see them fail, build, see them pass.
- [ ] Call it in `deterministic-prep.mjs` right after star removal, before the compact nebulae, and in `narrowband-prep.mjs`; off with `config.prep.smoothLight = false`; part of the preparation's cache key.
- [ ] Prove it on the eight star layers and on the nebula data at hand; look at the maps by eye. Commit.

### Task 2: the sky correction keeps the colour
**Interfaces.** `skyBlocksFrom` also gives `c: [[...], [...], [...]]` for a colour image; `compareGalaxySky(ref, now)` also gives `colour` (largest change of blue or green against red, 0.27 = 27 %, null when not judged) and is not `better` above `KEEP_COLOUR = 0.10`.

- [ ] Tests: a galaxy whose outer blue drops 20 % -> not better, reason names the colour; 5 % -> better as today; a ring at 3 times the patches does not count; the same factor on one channel everywhere (calibration comes later) does not count; mono -> `colour: null`, today's result.
- [ ] Fail, build, pass. Seestar and Canon M31 and M33 through the preparation: which correction is taken, rings before and after. Commit.

### Task 3: goals and levels for the two kinds
**Interfaces.** `GOALS.galaxy = { sky: 0.07, grain: GRAIN, hue: null, levels: 'galaxy' }`, `GOALS.reflection = { sky: 0.07, grain: GRAIN, hue: null, levels: 'reflection' }`; `kindOf` gives `'reflection'` for `reflection_nebula`. `finishLevels(scene, look, goals, { proportional })` reads `goals.levels`.
`scene.colour.core = { green }`: how far green stands above the mean of red and blue at the brightest parts, against their height.

- [ ] Tests with the raw facts of the real runs: M33 Seestar gives bright 0.76 +- 0.01, middle 0.27 +- 0.02, top 0.88; M31 Seestar bright 0.61 +- 0.01; M45 middle above 0.25 with bright 0.61; every nebula fixture exactly as before; `steepestFor` null for both kinds; no scenes -> `{ sky, brightest, noLift }`; `hue` null.
- [ ] Fail, build, pass. Commit.

### Task 4: colour, tone and detail
**Interfaces.** `settleHydrogen(img, { colour, hue, green })`: `green` a number = share allowed above the mean of red and blue, `'own'` = green stays, absent = as today. `raiseDetail(img, { gain, grain, size })`: `size` = width of the object in px, the larger detail no wider than a tenth. `innerDetail(img)` -> relative contrast of the bright parts; `checkFinish(img, goals, wanted, steps, { inner })` raises the detail again when it fell below `inner`.

- [ ] Tests: a yellow core with blue arms and a green cast all over -> cast gone, hues of core and arms within 5 degrees of the uncast picture; a pink cloud in a galaxy keeps its hue; a grey galaxy stays grey; `'own'` leaves a blue nebula's green; object 200 px wide -> no gain at 50 px; bright parts that lost half of their contrast get it back; without the new arguments the results are the same numbers as today.
- [ ] A nucleus cut flat by the camera: colour of the ring beside it, only where the preparation reports a clipped core. Test: white disc in a yellow core turns yellow, a real pale core stays.
- [ ] Fail, build, pass. Commit.

### Task 5: lists, tools and the agent
- [ ] Tests: `finishFor` gives measured lists for both kinds, in the order of the design; `finishAfter` puts the look in; bolder copy works; tools no longer refuse galaxies; picture B uses the new list; `masked_galaxy_finish` still offered to the agent; M45's `burn_clip` comes from the object and not from its stars (first find out which pixels it is).
- [ ] Fail, build, pass; the agent's instructions for galaxies name the measured steps. Whole suite. Commit.

### Task 6: free runs, by eye
- [ ] The seven data sets (the user, 2026-12-27: without the noisy M33 of the Canon 10D), sheets today / new / export2, and M33 beside the chosen version in full and at the core; M31 and M33 shrunk to a quarter.
- [ ] Every fault seen gets a cause before a change; goals and method numbers may change for all targets at once. Ledger each round.

### Task 7: proof and docs
- [ ] Whole suite; same-image check, every changed reference named with its reason; nebula runs with moved light looked at.
- [ ] `SKILL.md`, `processing-knowledge.md`, `xterminator-tools.md`, `CLAUDE.md`. Self-review of the whole branch. Sheets to the user. Merge only on the user's word.
