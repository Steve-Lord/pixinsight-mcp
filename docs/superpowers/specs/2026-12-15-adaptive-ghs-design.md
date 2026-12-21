# Adaptive GHS recipe — design

Branch: `feat/recipe-tournament`. Status: awaiting the user's approval.

## Why

The ghs3 recipe always runs three passes with the user's M33 numbers:

- D 4 / 1.5 / 0.75, b 7.5 / 4 / 2.5, HP 0.875 / 0.85 / 0.8.
- Pass 1 is aimed at the measured linear sky.
- Passes 2 and 3 are aimed at the sky plus fixed offsets (0.04, then 0.015). They are not aimed at anything in the scene.

`agents/ops/galaxy-finish.mjs` `ghsTwoPassStretch` does this. It won M33, where the numbers had been tuned by hand. On IC1805 (Canon 30D) the critic flagged it for noise and clipped highlights. The project notes already say that "the sky pass must follow the data's noise".

How the user works:

- They judge GHS by eye.
- They expect measurable noise to be the sign to back off.
- They say where to aim each pass depends on the image.

The goal is better stretches across different scenes. Each image decides where its passes are aimed and how many there are. The noise level is the brake, and the final choice stays a judgement by eye: the critic's, then the user's.

## Goals

- Measure the starless linear image and propose GHS variants whose aim points come from the scene. Aim points are the faint outer signal and the main body, not fixed offsets.
- Choose each variant's pass count and pass strengths (D) so that:
  - the sky lands at the same target brightness that seti and mas use;
  - the predicted sky noise stays under a limit.
- The critic picks the best GHS variant in a small round of its own. The winner goes into the existing recipe round against seti and mas as `ghs3`.
- No regression on targets where the fixed numbers work. The fixed recipe stays as one of the variants.

## Non-goals

- Changing seti or mas.
- Letting the user pick aim points on the image in the editor.
- Masked, region-by-region stretches.
- Renaming the `ghs3` recipe key. Steering labels (`R-ghs3`), the method mapping (`ghs3 -> ghs2`) and older runs depend on it.

## Anti-goals (a failure even if it runs)

- Sky grain visibly worse than the fixed recipe's on the same data.
- A big jump in run time or critic cost. The budget is 2 extra stretches and 3 extra critic calls per run.
- An adaptive variant that quietly copies the fixed one, so the sub-round compares near-identical images.

## Approaches considered

1. **Measure and follow rules, no critic.** Cheap and repeatable, but "what looks best" becomes hard-coded rules. The user says aim points depend on the image, so the rules would often guess wrong, and nothing would catch it.
2. **Many variants, critic chooses.** The comparisons grow quadratically: 6 recipes need 15 comparisons instead of 3. Each variant is also a PixInsight stretch plus NoiseXTerminator. Too costly.
3. **Measurements propose a few variants, the critic chooses (chosen by the user).** The measurements rule out what they can. The noise brake does what the user would do. A small sub-round of 3 comparisons makes the call by eye.

## Design

### 1. Measure (once, on the linear starless RGB image, luminance)

- **Sky level S and sky noise σ** come from the darkest blocks. These are the same "darkest 10 %" blocks that `subject_roi` falls back to, so a frame-filling nebula like IC1805 still gets a sky.
- **Signal pixels** are those whose smoothed luminance is above S + 3σ. Smoothing stops single noise pixels from counting.
- **Band levels** are percentiles of the signal pixels' linear luminance:
  - faint: 25th percentile;
  - body: 60th percentile;
  - bright: 99.5th percentile.
- If fewer than 1 % of pixels are signal, there are no bands. Only the fixed variant and the faint variant (aimed at S + 3σ) are made.

### 2. Plan the variants (pure JS, no PixInsight)

Every GHS curve is known in JS (`computeGHSCoefficients`), so a whole plan can be computed and checked before any pixel is touched.

The curves are monotonic, and luminance mode preserves luminance order. So a band's level after each pass is the curve applied to its level before the pass. No re-measurement is needed.

There are three variants:

- **fixed**: today's `ghs3Params(profileStretch)`, unchanged. It is the reference and guards against regressions.
- **faint**: pass 1 aimed at S, then passes aimed at the faint band.
- **body**: pass 1 aimed at S, then passes aimed at the body band.

For the adaptive variants:

- b and HP:
  - b follows the user's sequence by pass index: 7.5, 4, 2.5, then 2.5 for a fourth pass.
  - HP is set so the bright band stays at or below 0.90 after the pass, clamped to [0.75, 0.95].
- D for pass 1 is solved so the sky lands at 0.7 × the recipe's target sky (the same `rgbTarget` seti and mas get).
- Further passes are added one at a time while all of these hold:
  - the aimed band is below its goal (faint 0.25, body 0.45);
  - the predicted final sky is ≤ target + headroom;
  - the predicted sky noise is ≤ the noise limit.

  Each added pass gets the largest D in [0.2, 5] that keeps all three true. There are at most 4 passes. If a pass would need D below 0.2, stop.
- **Predicted sky noise** = σ × the product of each curve's slope at the sky level. This is the noise brake.
- **The noise limit** calibrates itself on each image (changed while building it: no earlier run keeps its linear starless image, so offline calibration was not possible):
  - The fixed variant runs first, and its measured `bgNoise` after the post-stretch NXT is compared with its predicted noise.
  - The limit = 0.015 ÷ (measured ÷ predicted).
  - If the fixed variant fails or its noise can't be measured, the adaptive variants have no brake, and the measured check and retry still apply.
- **Changed while building it:**
  - A pass aimed above the sky darkens the sky, so pass 1's sky aim is searched over 0.3–1.5 × target. The kept plan's final sky lands in 0.8–1.2 × target.
  - The pipeline's `headroom` is highlight headroom, so the sky ceiling is 1.2 × target and the bright band ceiling is min(0.90, 1 − headroom).
- **Duplicate check:** if an adaptive plan's aim points and D values are within 15 % of another variant's, drop it. The faint and body bands sit close together on small or flat targets.

### 3. Stretch, check, retry once

- Each variant runs through the existing recipe path: clone → stretch → post-stretch NXT → save → quick finish → render.
- After the NXT, measure the real `bgNoise`. If it is above the goal (0.015):
  - lower the last pass's D by 30 % and redo the variant once;
  - if the noise is still above the goal, keep the variant as it is and record the noise. The critic sees it anyway.
- Log every plan (aim levels, D/b/HP per pass, predicted sky and noise, measured bgNoise) in the run log and in `tournament.json`.

### 4. The GHS sub-round

- The surviving GHS variants are compared round robin by the same side-by-side critic. That is 3 comparisons for 3 variants, 1 for 2, and none for 1.
- Ties go to `fixed`.
- The winner becomes the `ghs3` candidate in the main recipe round, and its plan is recorded in `applied.stretch`.
- The sub-round verdicts go into `tournament.json`.
- The losing variants stay on disk. They show in the editor's Recipe stage group as `R-ghs-faint`, `R-ghs-body` and `R-ghs-fixed`, so the user can look at them and steer from them.

### 5. Where the winner's plan is used again

- **LRGB:** when ghs3 wins, the L channel is now stretched with `ghs3Params` in channels mode (`deterministic-prep.mjs` around line 1394). It should instead get the same variant rule (fixed, faint or body), re-planned on L's own measurements.
- **Non-tournament runs** with `stretch.method: "ghs2"` keep working exactly as now. Adaptive planning only applies in the tournament.

## Constraints

- PJSR is ES5 style. PixelMath has no `pow()`. Luminance-mode GHS stays PixelMath, and channels mode goes through `ghsApplyPjsr`.
- Close the variant windows as soon as each one is saved (memory).
- Tests run without PixInsight, using fake `ops`, as the recipe stage tests do now. The planner is pure JS and gets unit tests directly.
- Any full pipeline run to validate this needs the user's yes first.

## My calls (the user should check these)

- **Variants:** fixed + faint + body, with the fixed one kept as the reference so M33 cannot regress.
- **Numbers:**
  - band percentiles 25 / 60 / 99.5;
  - signal threshold S + 3σ;
  - pass 1 sky at 0.7 × target;
  - band goals 0.25 / 0.45;
  - bright band ≤ 0.90;
  - at most 4 passes;
  - D in [0.2, 5].

  All of them are profile-overridable under `stretch.ghs_adaptive`.
- **Noise brake:** an analytic prediction while planning, then one measured check after the NXT with a single retry. Measuring after every trial pass would mean running NXT each time, which is too slow.
- **Names:** the recipe key stays `ghs3`; the variants are labelled `ghs-fixed`, `ghs-faint` and `ghs-body`.

## Left to the builder

- Measuring S, σ and the bands with PJSR grid sampling or with the native metrics, whichever reads the linear image without an extra save.
- The root-finding method for D (bisection is fine).
- Exactly how the editor's steering view lists the sub-round variants.

## Amendment: black point (2026-12-15, approved by the user after the live IC1805 30D prep)

On IC1805 (30D) the linear sky was 0.0157 and the nebula only 2 % above it. Stretching from 0 left the nebula on that raised background: ghs-faint came out clean but nearly blank.

The adaptive variants now set a black point first, at sky − 3σ: x → max(0, (x − bp) / (1 − bp)), on luminance with RGB scaled by L'/L, or per channel on mono. Planning works on the levels after it. The black point backs off (5, 8, 13, 20, 35, 60, 100σ, then none) when no plan lands the sky in range within the noise limit. ghs-fixed is unchanged.
