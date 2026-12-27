# Narrowband SHO / HOO workflow (Hubble palette)

Mono SII / Ha / OIII masters rendered in a false-color palette. Implemented in
`agents/llm/narrowband-prep.mjs` (deterministic prep) and `agents/ops/sho-palette.mjs`
(palette ops, exposed to agents as `sho_combine`, `sho_hue_shift`, `sho_hue_saturation`,
`measure_palette_balance`, `suggest_narrowband_balance`).

## Config
```json
"files": {
  "S": "/path/FILTER-S.xisf", "Ha": "/path/FILTER-H.xisf", "O": "/path/FILTER-O.xisf",
  "palette": "SHO", "starless": true,
  "narrowband": { "palette": "foraxx", "gradientEdgeSigma": 1.5, "nxtLinear": {"H":0.25,"S":0.35,"O":0.35} },
  "outputDir": "...", "targetName": "NGC281"
}
```
No R/G/B keys means the workflow is detected as `SHO` (or `HOO` when there is no S). `files.H` works as an alias for `Ha`.
`starless` defaults to true for narrowband. When it is true, the finish star gates and the star-branch completeness rule are skipped.
Example config: `PACMAN_SHO_agentic.json`.

## Prep order (per channel, H = alignment reference)
1. Open the masters and close crop_mask windows. Run StarAlignment only when the geometry differs from H.
2. **Sky slope first, wherever open sky shows** (`narrowband.skySurface`, on for every class; false switches it off): a smooth surface
   through the sky blocks (`ops/sky-surface.mjs`, degree 2) is subtracted, whatever the noise of a pixel. It needs open sky in six of the
   nine ninths of the frame and sky blocks that stray from the surface at most 1.5 times as much as neighbours differ. Measured
   2026-12-26: accepted on the Seestar Veil East (1.2 and 1.1 times); refused, because nebula is everywhere, on the Rosette (Ha, OIII),
   IC1805 (Ha) and NGC 2024 (Ha). Until that day it was only on for supernova remnants, for want of tests on other targets.
   Seestar Veil East, 26 min: border spread 1.4σ, so the GC rule below skipped GC, yet the slope was 51 % (Ha) and 40 % (OIII) of the
   nebula's signal and tinted the sky red to teal. With GC forced 12 % and 17 % stayed, with the surface 2 %. The slope also spoiled the
   stretches: it counted as faint nebula, two of five came out burnt and with black holes.
   Colour (RGB) masters do not take this way: Bubble and M42 were accepted in some channels and refused in others, and levelling only
   some of them would tint the sky. It would have to decide for the three together.
   **Refused, but Ha shows empty places** (since 2026-12-26, `levelSky(..., { guide: 'FILTER_Ha' })`): after the stars are off, the surface of OIII and SII
   goes through the blocks in which Ha stands less than five waves of its own sky above it. Rosette OIII: slope 0.29 of its bright level, 25 times its noise; it
   had tinted the lower sky blue in every picture. The Veil is found level and stays. Read gas ratios only from levelled channels.
   **Where the surface is refused, the GC rule**: compute an 8×8 grid of cell medians in units of pixel σ. Apply GC only if the border-cell spread
   exceeds `gradientEdgeSigma` (1.5σ). NB backgrounds are often flat, and GC on an Ha field with a frame-wide faint halo
   eats real signal. (PACMAN: spread ≤ 0.3σ on all three channels, so GC was skipped.)
3. BXT correct → BXT sharpen (nonstellar 0.60, stars 0.25) → NXT linear (H 0.25, S/O 0.35).
4. SXT linear (`stars=true`, no unscreen). NB star layers are **saved linear to disk** (`stars_linear_<ch>.xisf`) and closed.
   Before that, nebulae and small galaxies SXT took for stars go back into all channels (see "Nebulae back from the star layers").
5. **Unlinked** Seti stretch of each channel to the same target median (profile overlay: 0.12). This is the first
   normalization step, since SII and OIII are 3–10× weaker than Ha.
6. Initial palette composite (`sho_combine`) → the target view. No SPCC and no BackgroundNeutralization, because a false-color palette has no white point.
7. Never crop or resample: the RGB stars are added later and must match the master geometry.

## Palettes (`sho_combine`, all on stretched starless mono)
Gains act above each channel's own background: `X' = bg + gain·(X − bg)`.
Auto-balance brings the S span (P99.5 − median) to 70% of the H span, and the O span to 85%.

| palette | mapping | character |
|---|---|---|
| `foraxx` | R = (O^~O)·S + ~(O^~O)·H; G = ((OH)^~(OH))·H + ~((OH)^~(OH))·O; B = O | dynamic SHO: gold/blue directly, little green. Best default. Credit: thecoldestnights (2020). |
| `sho` | R = S, G = H, B = O | classic. Ha reads green, so it needs `sho_hue_shift` |
| `hue_screen` | per-channel HSV tint (S 0°, H 35°, O 195°) screen-blended | method of Jürgen Bätz's *NarrowbandHueCombination* (Toolbox script, GUI-only, so reimplemented headless) |
| `hoo` | R = H, G = w·O + (1−w)·H, B = O | bicolor |

PixelMath has no `pow()`, so write `x^y` as `exp(y*ln(max(x,1e-5)))`.

## Color finish
- `sho_hue_shift`: CurvesTransformation **hue→hue** curve (`P.H`, `P.Ht=AkimaSubsplines`). It folds the green band (0.20–0.42)
  toward gold (0.12) and keeps red (0) and cyan (≥0.48) fixed. Prefer it over SCNR: SCNR greys the green, the hue shift re-hues it.
  PI hue scale: 0 red, 0.167 yellow, 0.333 green, 0.5 cyan, 0.667 blue, 0.833 magenta.
- `sho_hue_saturation`: ColorSaturation `HS` curve (hue → saturation delta). Typical settings: gold +0.15, cyan/blue +0.25, green −0.3.
- `measure_palette_balance`: hue-family fractions on subject pixels.
  The finish gate (Gate 1b) blocks when green > 10%, magenta > 8%, or cyan+blue < 5% (profile `narrowband_palette.palette`).

## Leftovers beside distorted stars (`repairStarResiduals`, `agents/ops/star-leftovers.mjs`)
On fast reducers with full-frame sensors (PACMAN: Starizona 0.63× on a 2300 mm SCT, ASI6200), the stars outside the corrected circle are comatic.
SXT removes the core but leaves the **wing 30–50 px beside the star**, at a spot where the star layer is ~0.
So a star-layer mask (even a dilated one) misses the wing, and a second SXT pass on stretched data doesn't help either.

**It measures first** (since 2026-12-24) and changes nothing unless the same spot shows up beside the stars again and again:
- **Stars:** the brightest 1 % of the star layers' pixels, joined into stars and sorted by light. The picture is divided into regions of 600 px or more.
- **Pattern:** the median of (picture blurred by sigma 3 − its 48× median ground) at each offset up to 60 px from the 40 brightest stars of a region.
  Once with fixed offsets (tilt) and once turned outwards from the picture's centre (coma). Nebula lies anywhere around stars and averages out.
- **Comparison:** the same around the same positions shifted by 150 px in 8 directions. That is what this region's nebula and noise give by chance.
- **Leftovers** exist only where the pattern is above 1/255 and 1.5× the strongest comparison, at 4 offsets or more. Then only the pattern is
  subtracted, fitted to each star; stars whose surroundings have another shape (correlation below 0.8) are left alone. Nebula texture stays.
- A region with fewer than 20 stars says nothing, so nothing is done there.

Checked on eight real fields (Rosette, a 1200 px piece of it, M33, NGC 281, NGC 7000, IC 1396, Veil, M8): none has leftovers, and not a pixel changes.
With leftovers added to the outer stars, strong ones (0.05) go down to about a third in most fields, to a half or more where fewer stars are bright (Rosette, M33),
faint ones (0.02) only in part. **The PACMAN data it was first made for was not at hand**, so real leftovers have not been cleaned with it yet.
A glow around a single star (NGC 281's OIII at two bright stars) is no pattern and stays; the old way dimmed it a little there.

**Why not the old way:** until 2026-12-24 everything that stood out within 40 px of a star and outside an "envelope" of the Hα was replaced by the smooth
background. In a rich field every pixel is that near to a star, and the envelope counted from the median of Hα, which is nebula when nebula fills the frame.
It filled a dark globule in IC 1396, dimmed the Veil and M8's rim, removed a small object beside NGC 281, and changed 13-21 % of the Rosette piece.
The inputs `protect_view`, `protect_above` and `keep` went with it.

## Nebulae back from the star layers (2026-12-24, `restoreNebulaeTogether` in `agents/ops/star-nebula.mjs`)
SXT takes compact nebulae and small galaxies for stars in narrowband too. The Gaia rule of the colour preparation decides
(processing-knowledge.md, "Compact nebulae and small galaxies in the star layer"), with two differences:
- **Found in one channel, put back in all.** M33 split into two channels: 11 finds in one, 40 in the other, often the same object. Put back
  only where it was found, an object would come back in the wrong colour. In the other channels just its ground is taken, never a star's halo.
  Two cases gave wrong colours at first: a listed star that is a part of the nebula in one channel must be one in all (else the core comes back
  teal), and an object that touches the frame in one channel only must come back there too (else it is red).
- **No fallback by shape.** In the OIII of the Rosette the shape rule took two stars side by side for a nebula. Without a plate solution on the
  Ha master nothing is looked for, and the log says so (`Gaia stars of the field: none (...)`).
- Clusters, glows, spikes and star points are kept out as in colour (2026-12-26), channel by channel.
- Options as for colour: `config.prep.starNebulae = false`, `config.prep.starNebulaeOptions.catalogue`. Both are in the cache key. The places are
  in `result.narrowband.nebulae` (`boxes`, `found` per channel; also in `nb-prep.json` and the cache).

## Palette lessons (PACMAN / NGC 281, 2026-10-26)
- **SII is the weakest channel by far:** span/noise was 4 for SII, 11 for OIII and 18 for Hα after the stretch.
  Run post-stretch NXT per channel *before* the palette gains (S 0.60, O 0.45, H 0.30); auto-gain hits the 4.0 clamp for S.
- **Foraxx** gave a red rim and cyan core: Hα lands in R, so there's no gold. Clean, but not the Hubble look.
- **Classic SHO** (h_gain 0.85) → `sho_hue_shift` (strength 1.0, target 0.10, cyan_keep 0.50) → **SCNR 0.6** (average-neutral, preserve lightness).
  This gave the Hubble look: green went from 35% to 9%, with gold 71% and cyan+blue 14%.
  The hue shift alone leaves an olive band where Hα and OIII overlap (hues 0.40–0.47).
- **hue_screen** must tint the signal *above background*. Screening three raw channels stacks their 0.12 backgrounds into a brown cast; fixed by using a neutral pedestal.
  Even then OIII is lost under gold where both channels are bright (cyan screened with gold turns whitish).
- **The hue shift also rotates greenish sky noise to gold**, which gives a warm/brown sky. Follow it with `neutralize_palette_background`.
  PI's BackgroundNeutralization and a "pixels below the luminance median" estimate are both biased here, because luminance is mostly G.
- The palette after an unlinked stretch to 0.12 is flat (nebula P99 only 0.41). A contrast curve fixed it: K curve through (0.12→0.075, 0.26→0.40, 0.45→0.72).
- Hue saturation for the finish: gold +0.30, red +0.15, green −0.45, **cyan/blue +0.10**. At +0.25 on blue, the OIII core clipped in B (median 0.93, max 1.0).
  The contrast curve also needs highlight headroom (0.65→0.86, 0.85→0.93, 1→0.97).
- **Chroma mottle**: weak SII gained ×4 shows up as orange/blue blotches 30–80 px across in the OIII core at 1:1.
  NXT color/frequency separation did nothing visible. `chroma_smooth` (CIE Lab a/b Gaussian σ8, lightness untouched) removed it.
- shellDetailEnhance at full strength (1.0/0.5) amplified grain (detail ×5.6, mostly noise). 0.6/0.4 + NXT 0.35 gave detail ×2 and stayed clean.
  LHE r160 was invisible at 1:1 and clipped.
- **Validated PACMAN finish** (`/Volumes/Extension/PACMAN/output/claude/final/finish_recipe.json`), in order:
  curve → residual hue fold (0.6) → hue saturation → neutralize sky → shell detail 0.6/0.4 → NXT 0.35 → chroma σ8 → neutralize sky.
  Result: green 3.9%, gold 79%, cool 10.7%, P90 sat 0.68, 0 burnt blocks.
- **Open flaws:** the outer Hα halo is crushed by the curve's toe (needs a masked shadow lift), and o_gain was not bracketed above 1.78.
- The finish gate's palette thresholds (green ≤10%, magenta ≤8%, cool ≥5%) pass on this result. They have not yet been back-tested on a user-approved SHO image.

## USER-APPROVED result: PACMAN LIFT5 ("really perfect", 2026-10-27)
After the palette finish, reveal the faint outer nebulosity. The stretch and contrast curve crush it, but it is real signal: Hα 0.13–0.15 vs sky 0.11.
1. **`lift_faint_halo`** (`liftFaintHalo`), on a clone.
   - Mask: pre-lift luminance σ20, ramp in sky+0.0035 → sky+0.0165, ramp out 0.13 → 0.19 (body excluded), × Hα guard, feather σ25.
   - Through it: lift curve, gold hue fold, hue saturation, LHE r250/0.35/slope 2.0, then NXT 0.25, then halo color (S curve + gold/red).
2. **`body_edge_contrast`**: LHE r120/0.28/slope 1.6 through BODY_EDGE (pre-lift luminance 0.11→0.16 in, 0.30→0.40 out).

What didn't work: a mask built from Hα alone overlapped the body (the body's Hα is 0.13–0.17), which made the body hazy and the halo olive (LIFT1–3).
Build the body exclusion from the *final image's luminance*, where halo ≤ 0.11 and body ≥ 0.21.

Result: subject coverage 14% → 25%, saturation P90 0.785, gold 87%, cool 6.9%, no burnt blocks.
Reference image: `/Volumes/Extension/PACMAN/output/claude/final/NGC281_SHO_starless_iteration_01_haloLift5.xisf` (`files.referencePath` in `PACMAN_SHO_agentic.json`).
**Taste:** for emission palettes the user prefers a rich, expansive look (strong warm halo OK), not the muted galaxy look.

**Gate back-test on the approved image:** all blocking gates pass after one calibration.
The core-contrast gate rejected the smooth OIII cavity (relContrast 0.055 < 0.22), so `narrowband_palette.core_burn.rel_contrast_hard` = 0.03.
Ringing (advisory) fires near the cluster; ignore.

## Profile overlay
`processing-profiles.json → narrowband_palette` is deep-merged over the class profile for SHO/HOO.
It sets stretch target 0.12, SPCC off, Ha-injection off, and saturation max_p90 0.85.

## HOO (bicolor, no SII) — WI-11
Example config: `NGC6888_HOO_agentic.json` (`files.Ha`, `files.O`, no `files.S`; the classifier picks workflow `HOO`, `starless: true`).
- `sho_combine` defaults to palette `hoo` for an HOO brief. A non-hoo palette without SII returns `palette X needs SII; this is an HOO dataset — use palette "hoo"`. `suggest_narrowband_balance` and `repair_star_residuals` skip `FILTER_S` for HOO.
- `files.narrowband.hooOWeight` (0-1) sets the PREP composite's G weight (default 0.65; 1.0 = classic G = B = OIII). The agent still brackets its own weights afterwards. To deliver a fixed mapping, set G = B on the agent's starless final (exact: R = H and B = O survive every channel-uniform step), then `add-rgb-stars --reuse-reg`.
- **HOO from an OSC dual-band colour stack** (Seestar LP, 2026-12-08 Rosette): `astro-tools seestar-stack` makes Ha, OIII and the HOO config from the subs; `astro-tools dual-band --in <linear colour master> --out-dir <folder>` makes only Ha and OIII from an existing master (identical to the approved Rosette files). `files.stars.rgbConfig` is the colour config for the stars. The stars lean cyan, because the LP filter cuts most continuum.
  - **The OIII must remove the full Ha leak.** On the Seestar LP the G and B pixels record Ha at about 0.36x and 0.28x of R (2026-12-09 Rosette).
  - Measure this on sky-subtracted 32 px block medians in the outer, Ha-only shell: take the 10th percentile of G/R and B/R over the brightest 20 % of R blocks.
  - The first formula, 0.5G + 0.5B - 0.15R, left the "OIII" about three-quarters Ha. Both HOO channels then carried the same structure, and the agent could only make a pale grey-blue wash (critic 6.8 twice).
  - Use **OIII = max(0, 0.7(G - 0.36R) + 0.3(B - 0.28R))**. G is weighted 0.7 because it has half the pixel noise of B.
  - This gives OIII in the inner bowl only, with an orange-red Ha halo (iteration 03; prep suggested o_gain 3.85).
  - A global least-squares fit of G on R (0.47 / 0.39) over-subtracts: the central OIII inflates it, and the bright Ha filaments turn dark.
  - The leak is the sensor + filter response, not processing. The raw CFA photosites of 60 s subs show the same ratios, and the drizzle and plain masters are identical.
  - `dual-band` measures the ratios the same way and warns when they differ by more than 25 % from the ones used; it never applies them by itself. The Rosette reads 0.35 / 0.27, the Veil East LP master (79 x 20 s) 0.40 / 0.32: the same leak, so the factors hold for the camera and filter. Until 2026-12-25 the Veil read 0.20 / 0.20, because the check took one sky level for the whole frame and that sky slopes from red to blue; it now fits a sky surface first.
  - For other cameras or filters refit the ratios and pass `--leak-g` / `--leak-b`. Watch the extra ringing and the background colour gradient that the high O gain brings out.
  - **HOO nebula on an RGB background and stars** (2026-12-09 Rosette). The HOO run's sky came out navy and its stars read cyan on the orange halo; the colour run's sky and stars are neutral. To combine them:
    1. Run the colour config too, then SXT (unscreen) its final.
    2. Build a soft nebula mask from the RGB starless R channel:
       - Take 16 px block medians.
       - Ramp with a smoothstep from sky + 3 sigma to sky + 0.35 x (p99 - sky).
       - Upsample, then apply a Gaussian with sigma 30 px.
    3. Blend `RGB x (1 - m) + (HOO + sky offset) x m`, then screen the RGB stars back on.
    - Use an offset only to match the sky. Scaling the HOO to match the faint-edge luminance (x1.79) blew out the shell.
    - No visible seam: at the faint edge both versions are Ha-red.
    - Steps and numbers: `AstroWork/NGC2239/agentic_rgb2/iteration_02.md`.
- Bracket `hoo_o_weight` 0.5 / 0.65 / 0.8 and `o_gain` (OIII is what makes the image). Optional `sho_hue_saturation` (red/orange, cyan/blue +0.10). There is no `sho_hue_shift` step: the hoo mapping cannot produce green or magenta.
- `measure_palette_balance` takes `palette: 'hoo'`; its notes then say only `cyan/blue X% — OIII not reading: raise o_gain or hoo_o_weight`. The finish palette gate thresholds are unchanged.
- `maxChannelImbalance` is `null` for SHO/HOO briefs, so the `channel_balanced` hard constraint returns pass ("false-color palette — skipped").

## Finish of dual-band (HOO) nebulae without an agent (2026-12-26)
No amounts are fixed: the steps measure the starless picture (SKILL.md, "Nebulae: steps that set themselves"). What is special here:
- Levels come from Ha and OIII apart, and the fuller channel counts, part by part. Without a bright core both end at the glow level (0.70 in the middle look):
  where Ha and OIII are both bright the picture is nearly white, and the ring of the Rosette glared.
- Colour is a choice, not in the data: `GOALS.hoo` and `GOALS.hooRemnant` hold strength and hue of red and teal, marked `provisional` (one object each).
- Stretch: Ha first; OIII then follows the curve of Ha as far as the patches of its own sky stay out of sight (`beside` in `goalOf`, `patchesBeside`): measured where Ha shows nothing. Before, its
  pixel noise held it back, though the cleaning before the stretch removes that: a brown hollow, 1 % of the Rosette blue. Remnants are stretched in proportion and need none of this.
- `ghs-calm/middle/bold` are combined with `o_gain` 1. The balance by percentiles in `shoCombine` (OIII to 85 % of the span of Ha) is for `seti`, `mas` and SHO; on top of planned curves it took a fifth of the OIII away.
- Colour (`settle_colour`, `mixGases`): green = OIII with 8 % Ha where the Ha is faint, up to 30 % in the bright parts; faint hydrogen stays red, since dark orange looks brown. The palette gate wants 5 % of the nebula cyan or blue: Rosette 1 % before, 10 % now.
- The RGB stars go through `curve_stars`' method as well: `add-rgb-stars --curve measured` (`star-curve.mjs`: curve before the alignment, `outshine` and `holdBack` after it).

## Recipe tournament on narrowband (2026-12-17)

In a tournament (the default) a HOO / SHO config runs the recipe round on its channels: every recipe (seti, the GHS round worked out from the image, mas) stretches each linear starless channel on its own, then the composite is built as in prep and the critic judges the composites. The winning recipe's channels are what the agent gets; RGB stars go on every finalist when `files.stars.rgbConfig` is set. Details: SKILL.md, Recipe tournament.

**First live run: Rosette HOO from the Seestar LP stack** (2026-12-18, `AstroWork/NGC2239/NGC2239_HOO_tournament.json`, run 04bd553a, Opus critic, Sonnet agent):
- Linear starless levels are very flat: Ha sky 0.0338, faint 0.0339, body 0.0343, bright 0.0353; OIII sky 0.0229, faint/body 0.0229, bright 0.0231. ghs-body was skipped on OIII (same as ghs-faint: levels within 15 %), so it was skipped for the recipe; ghs-faint beat ghs-fixed (high).
- seti won the round twice (first attempt seti > mas > ghs3, restart seti > ghs3 > mas; the ghs3/mas verdict was low confidence both times and flipped). Per-channel seti is the classic prep, so agent finish A came out close to the earlier non-tournament HOO (`agentic_hoo3`).
- Finalists C > A > B. C (50/50 of A and the seti quick finish) won on colour: A's Ha leaned "burnt orange and rust", C read deep crimson. B (ghs3 quick finish) was flat with a grey veil (high). The user kept C.
- One star registration served A, B, C and the export (register on A, `--reuse-reg` after); C's starless file holds 0.05 % star pixels vs 0.78 % starred, so the stars went on once.
- Measured (luminance; sat = mean saturation of pixels above p60 / below p30):

  | Image | p50 | p95 | sat nebula | sat sky | stars |
  |---|---|---|---|---|---|
  | kept hand blend `agentic_rgb2/Rosette_final` | 0.094 | 0.476 | 0.51 | 0.23 | 0.68 % |
  | earlier HOO `agentic_hoo3` | 0.096 | 0.471 | 0.53 | 0.18 | 0.87 % |
  | A agent finish | 0.095 | 0.463 | 0.51 | 0.17 | 0.87 % |
  | C kept | 0.115 | 0.371 | 0.42 | 0.20 | 0.78 % |
  | B | 0.170 | 0.281 | 0.27 | 0.14 | 0.71 % |
- C's lower sky is slightly teal; the RGB stars still lean cyan on the halo (see the HOO-on-RGB blend above for a neutral sky).

## Rendered prompt layout for narrowband (giga-orchestrator)
The broadband sections that do not apply are removed when `brief.dataDescription.narrowband` is true. Broadband renders are byte-identical to `test/golden/prompt-*.txt`.
- Header: "NARROWBAND <wf> MODE" (no photometric colour calibration, delivered channels only, `Stars: none (starless deliverable)` or the on-disk linear star layer paths, and the `begin_composition` entry rule).
- Practices: no star blend, no LRGB, no astrometric-solution lines. Star-quality section and pre/post-star clamp bullets are omitted when starless. Ha-injection lines are omitted (Ha is a palette channel).
- Branch C = the palette recipe (SHO steps 1-9 verbatim, luminance option is step 10; HOO variant above). Branch D is omitted when starless (a short star-layer note otherwise).
- Compositions: `COMP_palette_foraxx` / `COMP_palette_sho` (HOO: `COMP_palette_hoo`), `COMP_synthL` (Ha or 0.7 Ha + 0.3 O as L, lightness <= 0.5), `COMP_halo_lift`.
- Phase 7.5 is a palette background check: `measure_palette_balance`, `run_gradient_correction` on the mono `FILTER_*` view then rebuild with `sho_combine`, `neutralize_palette_background` last. No ABE/SCNR on the palette.
- Finish hints: DETAIL TOO LOW -> `shell_detail_enhance` (medium 0.6, large 0.4) through a body mask; TONAL SUBDUED -> luminance-mask `run_curves` lift then `lift_faint_halo`. `star_protected_blend` / `star_screen_blend` refuse on a starless brief.
- Memory: entries are stamped with `workflow` and `starless`; a narrowband recall excludes broadband-stamped universal/trait entries and starts with a "STARLESS NARROWBAND run" note.

## Narrowband prep cache, linear snapshots, warm start (WI-12)
**NB result cache** (`narrowband-prep.mjs`, dir `~/.pixinsight-mcp/prep-cache/<key>_nb/`):
- Key = sha256(narrowband-prep.mjs + ops/sho-palette.mjs + ops/star-nebula, star-catalogue, star-layer-parts, star-leftovers.mjs + fingerprints of S/Ha/O + `files.starless` + resolved stretch target/headroom + ONLY the channel-affecting options `nxtLinear, nxtPost, bxtNonstellar, gradientEdgeSigma, repairStarResiduals, forceAlign, stretchTarget, bxtEnlarged, starNebulae, starNebulaeOptions`). `computeNbCacheKey(F, nb, target, headroom)` (pure; unit-tested in `test/nb-prep-cache.test.mjs`). `palette / hGain / hueShift / scnr` are NOT in the key: they only drive the cheap initial composite, rebuilt on every hit.
- Invalidation: editing narrowband-prep.mjs or one of those ops files, changing a master (size/mtime/head/tail), the stretch profile, or the profile NXT values (`narrowband_palette.tools.NXT`) gives a new key. `nb.noCache` / `opts.noCache` forces a miss.
- Miss: chain runs (align, BXT, linear NXT, SXT, stretch, NXT post, residual repair), then the stretched starless FILTER_S/Ha/O are saved with meta.json (stats, starLayers, gradient, residualRepair, linear snapshot paths, prepSeconds). Star layers and linear snapshots are hard-linked into the cache dir (no extra disk). Log: `NB cache MISS (<key>)` then `channel chain took Ns` (this is the measured prep duration; the earlier "30+ min" figure was never measured).
- Hit: existing FILTER_*/target windows are force-closed, the XISFs reopened (crop_mask closed, renamed), stats/narrowband restored, files hard-linked into `<runDir>/prep/` so the run is self-contained. Log: `NB cache HIT`. A missing cached file is a miss. The palette tail (shoCombine, hue shift, SCNR, balance, detail baseline) always runs.

**Linear starless snapshots**: after SXT each channel is saved to `<runDir>/prep/FILTER_<H|S|O>_linear_starless.xisf` (~230 MB each). `result.narrowband.prepParams` records nxtLinear/nxtPost/stretchTarget/headroom/hueShift/scnr/hGain; they are printed in the giga initial message ("Prep applied: ..."). `<runDir>/prep/nb-prep.json` persists the narrowband block for warm start.
- Tool `reload_narrowband_channel {channel:'S'|'H'|'O', stretch_target?, nxt_post?}` (category narrowband): closes FILTER_<ch>, reopens the snapshot, Seti-stretches (default prep target), optional NXT (default none), returns stats; leaves exactly one window of that name.
- Tool `measure_background_grid {view_id}` (measurement, mono only): edgeSpread/edgeMin/edgeMax in sigma. The prep still applies GC deterministically when edgeSpread > 1.5 sigma (measured spread on the only real dataset was <= 0.3 sigma; a per-channel gradient sub-agent is poor value).

**NXT from the profile**: `narrowband_palette.tools.NXT` = `denoise_linear` (0.30) / `denoise_linear_per_channel {H .25, S .35, O .35}` / `denoise_post_stretch` (0.45) / `denoise_post_stretch_per_channel {H .30, S .60, O .45}`. Per-channel entries win over the scalar; `files.narrowband.nxtLinear` / `nxtPost` still override. Any NXT the agent applies is on top of the prep's post-NXT.

**Warm start** (`--base-run <run>` of a narrowband run): `warmstart.loadBaseRunAsPrep` reads the base brief; if `dataDescription.narrowband` it reopens FILTER_S/Ha/O from `<baseRun>/prep/` (fallback: recompute the NB cache key from the current config; else throws "rerun prep"), restores the narrowband block (prepParams, star layers, linear snapshots) so the NARROWBAND section and `lift_faint_halo`/`sho_combine` defaults resolve. `rgb` = base winner. Requirement: base run's `prep/` still present (runs are pruned to 3 by default; protect the base run) or the cache entry still exists.
