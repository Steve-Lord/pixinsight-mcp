# Measured finish, part 3 (Milky Way fields and star clusters): implementation plan

> **For agentic workers:** worked through inline with superpowers:executing-plans (the user's standing choice: no subagents). Steps use
> checkbox (`- [ ]`) syntax. The final review is a self-review and is reported as one.

**Goal:** a free run of a Milky Way field or a star cluster finishes itself by measurement and looks better than its `export2` picture.

**Architecture:** in the preparation the Gaia catalogue tells skyglow from starlight, takes the place of the gradient correction and sets the white point. Two maps made from the linear
picture (how clear each place is, the broad colour of the clouds) go to the finishing steps, which are those for dust with goals of their own. Clusters get a short list of their own.

**Tech stack:** Node ESM, `node:test`, PixInsight through the file bridge.

**Spec:** `docs/superpowers/specs/2026-12-28-measured-milky-way-design.md`

## Global constraints
- Free runs only. Any run with an agent needs the user's yes. No merge, no push without the user's word.
- PixInsight one job at a time. A step that fails or cannot measure leaves the picture as it was and says so.
- No number set for one target. What a trial may change are goals and numbers of a method, for all targets at once.
- Never stretch clouds on an image with its stars in it. Half-strength fine sharpening stays.
- Nebulae and galaxies: goals, lists and results stay as they are, bit by bit.
- Values: wide = longer side over 10 degrees; unexplained light at most 0.75 of a surface alone; cells 32 px; lens surface degree 4, skyglow degree 5; lens made up for by 3 at most; Gaia tiles 256 px;
  overlap 0.5; colour cells 24 px; ground 0.07; brightest cloud 0.74, held back over some 45 px; cloud colour 1.9; stars 1.5; cluster sky 0.075, `part` 0.05, `power` 0.85, colour 1.5 to 1.7.
- No personal details and no paths of this Mac in the repository.

## Review focus (each has a test in the task named)
1. A picture with black borders or the empty corners of a mosaic: they stay black and do not bend the surfaces (task 1).
2. A large red nebula in the field (North America Nebula at 50 mm): its light is not taken for skyglow (task 1).
3. No plate solution, no catalogue files, or Gaia does not answer: the run goes on as today and says why (task 2).
4. A wide picture whose kind is set in the config to something else: untouched (task 2).
5. A cluster without clipped stars, or with nebulosity: no colour is replaced, the nebulosity stays (tasks 6, 7).

## Files
| New | Holds |
|---|---|
| `agents/ops/starlight.mjs` | cells of starlight, lens, colour response, skyglow, the test with 0.75; the questions to Gaia; taking the skyglow off an open view |
| `agents/ops/field-clear.mjs` | how clear each place is; mixing by it |
| `agents/ops/field-colour.mjs` | broad colour of the clouds, and putting it on a stretched picture |
| `agents/ops/star-colour.mjs` | which stars the camera clipped, and their colour from the catalogue |
| `agents/ops/cluster-sky.mjs` | even sky of a cluster with its own fine grain; field stars held back |

Changed: `agents/llm/run/gradient.mjs`, `deterministic-prep.mjs`, `finish-goals.mjs`, `fixed-finish.mjs`, `tools/measured.mjs`, `tools.mjs`, `tool-scope.mjs`, `state-machine.mjs`, `agents/ops/star-smooth.mjs`,
`star-catalogue.mjs`, `star-curve.mjs`, `tone.mjs`, the target lists (`target-taxonomy.json`, `processing-profiles.json`, `scoring.mjs`); their tests; the docs.

### Task 1: what is starlight, what is skyglow (pure)
**Interfaces.** Produces `fitStarlight({ W, H, ch }, sums, { forced = false })` -> `{ ok, reason, ratio, likeness, lens: [3 surfaces], response: [3 x [a, b]], sky: [3 surfaces], white: [r, g, b], share, from }`;
`sums = { B, CW, CH, edges, cells, bright: [[x, y, G, bp, rp]] }`; `takeOff({ W, H, ch }, fit)` -> `{ ch, pedestal }`; `isWide(W, H, arcsecPerPixel)`.

- [ ] Tests on a made-up field (known lens, response, skyglow of degree 2, clouds from made-up stars): skyglow found to 3 % of the cloud height; response to 0.03; corners after `takeOff` as bright as the middle to 3 %.
      Black border: stays 0, result the same to 1 %. A red cloud over a tenth of the field: red left in it 90 % or more. No link between glow and stars: `ok` false, reason names the ratio. `forced`: `ok` true, share 1.
- [ ] Run, see them fail (`fitStarlight` missing). Build. Stars are measured against the glow in a ring around them; those near the camera's ceiling are left out. See them pass.
- [ ] Compare with the trial on the four saved fields and the mosaic, from the pictures with their stars: surfaces differ by less than 10 % of the cloud height, colours of the clouds by less than 3 %. Ledger. Commit.

### Task 2: in the preparation, in place of the gradient correction
**Interfaces.** `starlightSumsPjsr(viewId, file)`, `clearSkyglow(ctx, viewId, { forced, cacheFile })` -> `{ applied, reason, fit, pedestal }`. `correctGradient` returns `{ milkyWay }` or nothing; on success
`brief.target.classification = 'milky_way'`, `brief._milkyWay = { file }` (`<run>/milky-way.json`).

- [ ] Tests with injected parts: a wide `mixed_field` that passes -> neither GraXpert, plain correction nor the agent is called, the kind changes; ratio 0.88 -> today's way, reason logged; narrow, or another kind set in the config -> the
      catalogue is not asked; no solution / Gaia fails -> today's way; `classification: 'milky_way'` -> forced; a luminance or Ha master beside the colours -> today's way, said so.
- [ ] Fail, build, pass. The cache keeps the sums (two minutes of questions), not the corrected picture: the fit takes seconds. The view is plate-solved first where it is not yet.
- [ ] `milky_way` in the taxonomy, the profiles (noise reduction as for dust) and the scoring weights. Prove it on Aquila with `--prep-only`-like own script. Commit.

### Task 3: star removal and sky for this kind
- [ ] Tests: `starOverlapFor` 0.5 for `milky_way`; `squaresIn(starless, fit)` finds a made-up 10 % step along a tile line and stays quiet without one; the preparation for this kind calls neither BackgroundNeutralization, SPCC nor
      `skyAndCoverage` / `stretchedSkyPass` (list of steps from an injected context), and writes the marker that makes `run_spcc` refuse.
- [ ] Fail, build, pass, commit. White comes from the catalogue (task 1): a star like the Sun.

### Task 4: how clear each place is, and the colour of the clouds
**Interfaces.** `clearMap(total, starless, { B: 24 })` -> `{ B, w, h, clear: Float32Array 0..1 }`; `byClearness(before, after, map)` mixes; `cloudColour(total, starless, fit)` -> `{ B, w, h, rgb }`;
`settleFieldColour(img, colour, map, { strength })` -> `{ ch, before, after }`. Both maps go into `milky-way.json` right after star removal, in the frame of the finished picture.

- [ ] Tests: noise that doubles from left to right -> `clear` falls; an unclear place keeps its brightness and loses its grain and tint; clouds of a known colour come back within 0.02; a patch of red gas stays red; green cast of the stretch gone; brightness unchanged to 0.5 %.
- [ ] Fail, build, pass. Look at the maps of Aquila and Sagittarius by eye. Commit.

### Task 5: goals, tools and list for Milky Way fields
**Interfaces.** `GOALS.milkyWay = { sky: 0.07, grain: GRAIN, levels: 'reflection', field: true, top: 0.74, strength: 1.9, stars: 1.5 }`; `kindOf` -> `'milkyWay'` for `milky_way`; tool `settle_field_colour`; `FIXED_FINISHES.milkyWay`.

- [ ] Tests: goals and list for the kind; `even_sky` for it only brings the darkest dust to one grey and takes no slope out; `calm_noise`, `raise_detail`, `settle_tone` use the map; the brightest cloud ends at 0.74 with its texture (contrast at 10 px 80 % or
      more of what it had); without the maps the tools refuse; the agent sees the tool, picture B uses the list.
- [ ] Fail, build, pass. Free run of Aquila, look at it at full size beside `export2` and the trial. Then Sagittarius, the hard one. Commit.

### Task 6: colour of clipped stars
**Interfaces.** `clippedStars(raw, stars)` -> `{ ceiling: [3], list }` (`raw` = the combined picture before any correction); `starlightColour(bp - rp)` -> `[r, g, b]`, a star like the Sun `[1, 1, 1]`;
`mendClipped(layer, stars, list)` -> `{ ch, count }`. The saved star list gets BP and RP as 6th and 7th value.

- [ ] Tests: colours for BP-RP 0.4 / 0.8 / 1.5 / 3.0 = 0.91 / 1.00 / 1.17 / 1.63 in red and 1.19 / 1.00 / 0.75 / 0.40 in blue, to 0.02; peaks that level off -> found, peaks that keep rising -> none; a mended star keeps its brightness to 0.5 % and gets the hue, its unclipped
      neighbour 8 px away keeps its own; no BP or RP -> the colour of its ring; no clipped star -> the same arrays back.
- [ ] Fail, build, pass. In the preparation, right after star removal, for `milky_way` and clusters. The numbers of the Double Cluster again (red off by less than 5 % at magnitude 9). Commit.

### Task 7: star clusters
**Interfaces.** `GOALS.cluster = { cluster: true, sky: 0.075, colour: 1.6 }`; `kindOf` -> `'cluster'` for `star_cluster*`; `evenClusterSky(img, { sky, grain })`; `starCurve` takes `part` and `power`; `holdField(stars, list, ...)`; `FIXED_FINISHES.cluster`.

- [ ] Tests: blotches of the camera gone, fine grain there, a nebula 5 times above the noise stays; the curve with `part` 0.05 / `power` 0.85 shows more stars than the usual one, nebulae get today's curve bit by bit; field stars are held back until the density of stars seen inside the
      cluster is twice that outside, those inside are not touched; no cluster to be found -> nothing held back.
- [ ] Fail, build, pass. Cores as crisp as in the linear picture: compare star widths at full size. Free run of the Double Cluster beside `export2`. Commit.

### Task 8: all five pictures, all checks
- [ ] Free runs: Aquila, Vulpecula/Cygnus, Sagittarius/Scutum, mosaic, Double Cluster; at full size beside `export2`. What is worse is named.
- [ ] The catalogue step on what it must refuse by condition 2: Rosette, Veil East, M33, M31 (Seestar), M45 (Canon).
- [ ] `npm test`; same-image check: no case of nebulae or galaxies changes.
- [ ] `SKILL.md`, `processing-knowledge.md`, `xterminator-tools.md`, `CLAUDE.md`, the status line of the design. Self-review of the whole branch, fixes in one pass, each with a failing test first.
