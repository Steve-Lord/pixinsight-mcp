# Processing Knowledge & Lessons Learned

## User Equipment (for SPCC)
- Sensor QE: Sony IMX411/455/461/533/571
- Filters: Astronomik Deep Sky R, G, B
- White reference: Average Spiral Galaxy
- Narrowband filters mode: OFF

## Iterative Processing Approach
1. Process step by step, checking JPEG previews at key stages
2. Adjust parameters adaptively based on what we see
3. Key checkpoints: after gradient removal, after color calibration, after stretch, after curves
4. Document each iteration with `iteration_XX.md` summary
5. Name config iterations: "TargetName Workflow (Iteration N - brief description)"

## Lessons Learned (from 29 iterations on Bubble Nebula)

### Star Processing — Linear Seti Method (Recommended)
- **Linear Seti extraction is the best approach**: SXT on linear data (stars=true), clip background, Seti MTF stretch (5 iterations, midtone=0.20), strong saturation boost, simple addition at 100%
- Produces tight, point-like stars without bloating (validated on Bubble Nebula, iteration 30a)
- Inspired by [Seti Astro](https://www.setiastro.com) (Bill Blanshan)
- **Seti MTF formula**: `MTF(m, x) = (1-m)*x / ((1-2m)*x + m)` — applied N times via PixelMath
- **Saturation MUST be applied AFTER stretch** — the MTF desaturates stars significantly
- **Use very aggressive saturation curve**: `[[0,0],[0.10,0.55],[0.30,0.80],[0.55,0.95],[1,1]]` — moderate curves are not enough
- **Simple addition at 1.00 strength** (not screen blend) — matches natural star appearance
- **Do NOT use star erosion/threshold**: MorphologicalTransformation + threshold creates ugly ring artifacts. Learned iterations 26-28.
- **Non-linear extraction (legacy)**: SXT unscreen on stretched checkpoint. Works but produces slightly bloated stars compared to the Seti method. Not recommended.

### SXT Limitation on Galaxy Fields (M81/M82, 7 iterations)
- **SXT cannot cleanly separate stars from large spiral galaxies**: HII regions, OB associations, and spiral arm knots in galaxies like M81 look like point sources to SXT. These residuals end up in the star frame.
- **Seti stretch amplifies residuals exponentially**: The MTF is applied N times — small residuals become multicolored blobs. The effect compounds with both lower midtone values AND more iterations.
- **Safe limits for galaxy fields**: setiMidtone >= 0.20, setiIterations <= 7. Going to m=0.15/9 iterations was catastrophic (v5). Even m=0.18/8 iterations showed visible contamination (v6).
- **Screen blend is essential for galaxies**: `screenBlend: true` — straight addition makes SXT residual rims visible around galaxy structure.
- **Consider skipping star removal entirely** for targets dominated by large spiral galaxies — the user's manual processing (no SXT) produced dramatically better results than any SXT-based iteration.
- **Best v7 main image params** (ignoring star issues): GHS D=1.0+0.6, LHE amount=0.35/slopeLimit=1.5, LHE fine r=24/amount=0.25/slope=1.3, HDRMT 7 layers, LRGB lightness=0.45.

### Ha Injection
- Three-part injection (conditional R + lum boost + detail layer) gives richest results
- `injectionStrength=0.65` is a good balance — higher risks overwhelming the broadband signal
- `haThreshold=0.3` catches filaments without adding noise
- `detailLayer=0.55` adds filament structure without artifacts
- Always use nebula mask (Ha-derived) with clipLow=0.04, blur=8

### Local Contrast
- **LHE is powerful but dangerous**: amount > 0.5 starts looking artificial
- **One LHE pass is usually enough**: dual LHE (structural + micro) combined with HDRMT = over-processed "designed" look
- **slopeLimit 1.8** is a good balance; 2.0+ risks artifacts
- **Mask blur matters**: softer mask (blur=10) gives more natural transitions
- **HDRMT**: good in theory but combined with LHE it's too much. Use one or the other.

### Stretching
- HT auto-stretch (STF-based) is reliable and predictable
- GHS refinement after HT: 2 gentle passes with adaptive SP (= current median)
- `targetBg=0.15` gives good background level for emission nebulae
- Re-measure median after each GHS pass — image statistics change

### Color Calibration
- SPCC with custom filter curves can produce purple/magenta backgrounds
- Copy astrometry from R channel to RGB composite before SPCC
- SCNR at 35% is a safe default for green cast removal
- ImageSolver works through the watcher, which has it compiled in (agents/ops/plate-solve.mjs); copying the solution of a solved master is quicker where the geometry matches

### Pipeline Stability
- PixInsight crashes under memory pressure — close images aggressively
- Checkpoint system is essential for crash recovery
- Preview export at every step is invaluable for debugging
- Memory warning at 8GB, abort consideration at 15GB

### Over-Processing Signs
- "Designed rather than observed" look
- Transitions too clean between nebula and background
- Inner rim/core has "illustrated" appearance
- Loss of grain/texture in faint regions
- Solution: reduce LHE amount, disable HDRMT, use gentler curves

## Galaxy Processing (NGC 891 and similar)

### LRGB Workflow (No Ha)
- Set `files.Ha` to `""` — pipeline auto-detects `hasHa=false` and skips all Ha operations
- Disable all Ha branch steps + `ha_inject`
- Enable luminance branch: `l_stretch`, `l_nxt`, `l_bxt` (sharpen galaxy structure in L)
- Enable `lrgb_combine`:
  - Edge-on galaxies (NGC 891): `lightness: 0.35, saturation: 0.70` — lightness=0.50 washes out color
  - Face-on spirals (M81/M82): `lightness: 0.50, saturation: 0.70` — larger galaxies benefit from more L contribution
- V (Visual) filter maps to G channel — already handled by view identification regex
- **LinearFit L to RGB luminance BEFORE combine** — without this, L's different background level creates a "veil" effect. Config: `linearFitRejectHigh: 0.92`
- **Per-channel GC** (`perChannel: true`): apply BEFORE channel combination to equalize per-channel gradients

### Galaxy-Specific Settings
- **SPCC**: `whiteReferenceName: "Average Spiral Galaxy"` — matches galaxy spectral profile
- **Stretch targetBg**: 0.10 — standard for galaxies (darker than nebulae at 0.25)
- **L stretch targetBg**: 0.10 — match main stretch bg level
- **L BXT**: Enable with `sharpenNonstellar: 0.50` — galaxy luminance benefits from structure sharpening
- **SCNR**: 0.30 for edge-on, 0.35 for spirals — edge-on galaxies have more natural green component
- **BXT halo reduction**: Set `adjustStarHalos: 0.00` — negative values cause ringing artifacts visible BEFORE SXT, especially on galaxy fields. Clean star extraction handles halos better.
- **Star Reduction**: DISABLE — creates ring artifacts visible after recombination.
  - M81/M82: disabled from v2 onward after user spotted artifacts
  - NGC 891: disabled — screen blend + clean extraction is better
  - No exceptions for galaxy fields; dense star field cases are better handled with gentle screen blend

### Per-Channel Gradient Correction (CRITICAL for LRGB)
- **Always use `perChannel: true`** for multi-channel datasets. Different filters/nights produce different gradients per channel — combined-image GC cannot fix per-channel color gradients.
- Phase 0c applies GradientCorrection to R, G, B, L individually BEFORE channel combination.
- M81/M82: R had 5x worse gradient than G (0.000010 vs 0.000003). Per-channel GC equalized all channels to 0.000002.
- Has baseline guard: reverts if GC makes uniformity worse for any channel.
- Post-stretch GC (`gc_post`): unreliable — corner-sampling metric breaks on non-linear data. Leave disabled.

### HDR Headroom (Preventing Core Clipping)
- **L channel headroom: 0.10** (max pixel ~0.935) — gives HDRMT 5-7% working room in bright cores.
- **RGB headroom: 0.05** (max pixel ~0.968) — less aggressive, preserves color fidelity.
- **0.15 over-compresses**: creates a "uniform patch" on galaxy cores where structure should be visible.
- Config params: `hdrHeadroom` in `l_stretch` and `stretch` step params.
- HDRMT cannot recover already-clipped data. If cores are pure white after stretch, HDRMT creates ringing artifacts. Headroom prevents this.

### Mask Gamma for LHE/HDRMT (CRITICAL)
- Luminance masks for LHE and HDRMT **MUST use gamma compression** to protect bright galaxy cores.
- **Without gamma**: bright cores saturate to 1.0 in the mask, so LHE/HDRMT apply at full strength uniformly across the core, flattening detail into a featureless patch.
- **With gamma**: the bright end is compressed smoothly (e.g., 0.9 -> 0.81, 0.5 -> 0.25), preserving gradual mask falloff through the core.
- Formula (PJSR has no `pow()`): `exp(gamma * ln(max(rescaled, 0.00001)))`
- **LHE maskGamma: 2.0** — stronger compression because LHE is more destructive on cores.
- **HDRMT maskGamma: 1.5** — lighter compression because HDRMT has its own built-in luminance mask.

### Hue-Selective Saturation (hue_boost step)
- Replace blanket `galaxy_saturate` with targeted `hue_boost` step for natural galaxy color.
- Boosts blue spiral arms (blueBoost: 1.30) and pink HII regions (pinkBoost: 1.25) while leaving golden galactic bulge tones at 1.0.
- PixelMath formula: `lum + factor * (channel - lum)` where `factor` depends on hue classification.
- Hue classification uses R/G/B ratios to identify blue-dominant, pink/magenta-dominant, and neutral pixels.
- Produces more natural color than a blanket saturation curve, which over-saturates the already-warm galactic bulge.

### Shadow Darkening
- Use a lightness curve targeting only true background, with a gentle transition.
- Validated curve points: `[0.05, 0.003], [0.10, 0.015], [0.15, 0.05]`
- **Too aggressive darkening** (e.g., mapping 0.22 -> 0.10) crushes galaxy mid-tones and kills the core-to-arm luminosity gradient. Keep the transition gentle.

### Channel Color Boost
- Fine-tune residual color cast after SPCC and per-channel GC.
- M81/M82 (Astronomik R/G/B + IMX411): G x 0.94, B x 1.12 compensates for golden/green cast from filter transmission curves.
- Per-channel GC fixes actual spatial gradients; channel boost fixes global residual color cast.
- Apply via PixelMath on individual channels.

### Detail Enhancement for Galaxies
- **HDRMT**: Essential for recovering galaxy core detail. Uses luminance mask (auto-created from main image when no Ha available).
  - Edge-on galaxies (NGC 891): 6 layers, 1 iteration
  - Face-on spirals (M81/M82): L channel: 6 layers, 3 iterations, maskClipLow=0.20. Main RGB: 7 layers, 3 iterations, maskClipLow=0.10
  - `toLightness: true` for color images (preserves color, processes only L* in CIELab)
  - **Always use maskGamma** (see section above) to prevent core flattening
- **LHE structural** (radius=64):
  - Edge-on galaxies: `amount: 0.25, slopeLimit: 1.3` (very conservative)
  - Face-on spirals: `amount: 0.35, slopeLimit: 1.5` (can tolerate more)
  - **Always use maskGamma: 2.0** to protect bright cores
- **LHE fine**: Generally disable for galaxies unless specific micro-contrast needed
- **NXT Final**: Always enable after LHE/HDRMT — **denoise=0.30** (not 0.40). Higher values over-smooth the detail that LHE/HDRMT just recovered.
- **GHS passes**: Gentle — D=0.6 midtone boost + D=0.3 fine contrast (B=-1.0/-1.5)
- Edge-on galaxies (NGC 891): dust lane revealed via careful stretching + gentle HDRMT + subtle LHE
- Face-on spirals (M81): GHS D=1.0+0.6, LHE amount=0.35, HDRMT 7 layers

### Galaxy vs Nebula Key Differences
| Setting | Nebula | Galaxy (edge-on) | Galaxy (face-on spiral) |
|---------|--------|------------------|------------------------|
| targetBg | 0.25 | 0.10 | 0.10 |
| LRGB lightness | 0.50 | 0.35 | 0.50 |
| LRGB saturation | 0.50 | 0.70 | 0.70 |
| LHE amount | 0.50 | 0.25 | 0.35 |
| LHE slopeLimit | 1.5 | 1.3 | 1.5 |
| LHE maskGamma | n/a (Ha mask) | 2.0 | 2.0 |
| HDRMT layers | off or cautious | 6 layers / 1 iter | 6-7 layers / 3 iter |
| HDRMT maskGamma | n/a | 1.5 | 1.5 |
| L BXT | usually off | enabled | enabled |
| SCNR | 0.35 | 0.30 | 0.35 |
| GHS passes | more aggressive | gentle (D: 0.4-0.7) | moderate (D: 1.0+0.6) |
| BXT adjustStarHalos | 0.00/-0.25 | 0.00 | 0.00 |
| Star Reduce | off | off | off |
| NXT Final | off | 0.30 | 0.30 |
| Per-channel GC | optional | recommended | **critical** |
| HDR headroom (L) | 0 | 0.10 | 0.10 |
| HDR headroom (RGB) | 0 | 0.05 | 0.05 |
| Saturation method | curves | curves | hue_boost (selective) |

## Quality Assessment Checklist
1. **Background**: Clean, dark, no gradients or color casts?
2. **Stars**: Natural shapes, no halos, good color variety?
3. **Nebula structure**: Visible filaments, dust lanes, density variations?
4. **Tonal range**: Good separation between bright core and faint outer regions?
5. **Color**: Natural emission colors, no over-saturation?
6. **Noise**: Controlled without smearing detail?
7. **Overall feel**: "Observed" not "processed"?

## Star contract (WI-04, 2026-10-28)
- One source per class: `processing-profiles.json` `stars.*` (prominence, stretch_midtone/iterations, screen_blend_strength, core_threshold_low/high, min_strength_fraction). The classifier derives `starProminence`/`starPresence` from it; the giga prompt renders a single STAR CONTRACT block; the finish gate reads `STAR_CONTRAST[prominence]` from gate-contract.mjs.
- `star_protected_blend` resolves thresholds agent > profile > default (0.60/0.82/0.10) and reports the source; `screen_blend_strength` is a cap for ANY class that defines it (galaxy_spiral 0.95 now; the user asked for MORE prominent galaxy stars). Clamps print `PROFILE CAP (<class>): ...` and are traced as `profileCaps`.
- PNe defaults 0.75/0.95/0.50 (M27 1a3cc341, M97 e8834489); emission 0.55/0.75/0.10 (NGC7635 6d0b2048, bc93d9d1); reflection 0.55/0.70/0.0.
- Prep stars are LINEAR (stats.stars.median ~1e-5..1e-4). The agent must call stretch_stars first; non-linear input is refused.

## Core contrast gate: relC advisory for structured cores (WI-17)
- `measureCoreContrast`: low relContrast (< rel_contrast_hard) is only a warning when the core is demonstrably structured (coreStructFrac >= 0.80, haloFrac <= 0.03, not white-burnt). White burn always blocks. Profile-supplied `min_struct_frac`/`max_halo_frac` remain blocking (do not re-introduce the f3a5a44 starvation).
- Built-in 0.80/0.03 calibrated in 7ae7ef8 (pass: iter03 97.5/0.3, best-of-both 95.7/0.5; fail: flat-core 45.7/12.3, blown-halo 81.9/6.1).
- Caveat: struct uses an absolute grad>0.012 test and can count noise on a 60 MP galaxy bulge. galaxy_* `core_burn.rel_contrast_hard` 0.10 is PROVISIONAL until backtest-gates.mjs runs on approved galaxy images.

## Detail metric (WI-18): credible, star-rejected, baseline-relative
- `measure_subject_detail` samples ALL subject blocks (stratified, <=50), rejects star windows (3x3 max > blockMedian+0.25 or any pixel > 0.85) and star-dominated blocks, and measures a self-calibrated noise floor (Sobel energy of the darkest background blocks, same kernel/stride).
- Outputs: `detailRaw` (= legacy `detailScore`, hard gate 0.001 unchanged), `detailCredible` (mean of max(0, E_block - E_noise); optimise this), `detailWeber` (E / blockMedian^2; used for gain), `noiseDominated` (raw/credible > 2.5 = grain, not structure).
- Prep baseline: `brief._baselineDetail = {rgb, l, max}` + `prep-metrics.json` in the run dir (copied on `--base-run`). Finish compares gain = weber(final or pre-star-blend starless) / baseline (`max` for LRGB, `rgb` for RGB-only; ratio, 1.28 = +28%) with profile `detail.max_gain` - ADVISORY, all values PROVISIONAL (galaxy_spiral 1.6, edge_on 2.0, emission 3.0, reflection 2.0, cluster 1.5). Promote to blocking only after the back-test harness measures the confirmed NGC3628 approved image (+28% must pass) and PACMAN LIFT5; M81 v11 (+76%) implies galaxy_spiral needs >= 1.9.
- `check_sharpness` now delegates to this measurement (ROI supported); the ledger 'detail' dimension uses detailCredible*100 + contrast*0.1.
- Not yet validated against live PixInsight data (PI was unavailable).

## Ledger and cross-run learning (WI-19)
- Ledger key = classification for broadband, `classification@workflow` for narrowband (e.g. `emission_nebula@SHO`); `ledgerKey(brief)` in agents/ledger.mjs.
- `save_variant` takes `stage` (base, branch_detail, branch_ifn, branch_color, branch_stars, branch_palette, branch_core, composition, final) and `approach` (token array). Only composition/final variants count as "tried"; runs without a final-selection record nothing.
- Champions carry `scoreVersion` (CHAMPION_SCORE_VERSION=2); mismatched champions are ignored and replaced. ifn_visibility uses measured dust (coverage*2 + meanSat + 0.25*min(fieldP95,0.5)) when available; weights are PROVISIONAL until back-tested on NGC7023 iter03 / best-of-both vs the regressed 4bbeec17 output (needs PixInsight).
- Removed: updateProcessingProfile / `learned_overrides` and the "Winning Parameters from Previous Runs" prompt block (recall_memory returns the same buckets). A passing finish saves numeric params_summary keys as hierarchical-memory entries tagged `auto`,`finish_params` (not `winning_param`).

### Star-field metric (WI-16, ADVISORY, provisional)
- `measureStarField` (agents/ops/quality-gates.mjs; attached as `starField` on `check_star_quality`): ES5 scan, no StarDetector. Hill-climbs to the peak, skips saturated plateaus (>0.98), rejects nebula knots (neighbours at +/-8 px, or +/-FWHM for bloated stars, >= 0.6x peak above the 6-8 FWHM annulus background), local-background half-max walk up to 31 px (the old r<=10 walk silently dropped bloated stars), second-moment ellipticity (SNR>20, blends rejected), 3x3-mean colour diversity, centre/edge split (centre = 0.55 x half-diagonal, override `gates.stars.center_radius_px`), absolute prominence (peak - localBg).
- `star_protected_blend` records `brief._starPeaks` from the linear star layer; finish re-measures those coordinates on the final view.
- BLOCKING gates are unchanged: whole-image `medianPeak/bgMedian` contrast and median FWHM (old walk). Note the contrast gate structurally conflicts with the 0.65 rolloff knee at target_median >= 0.20. Ellipticity 0.25, dark ring 5% of prominence, FWHM advisory 8 px are provisional until `scripts/backtest-gates.mjs` confirms them; the galaxy FWHM exemption stays until NGC891/M81 champions pass with knot rejection.
- The ledger champion record stores the measured star field (`rawMetrics.stars.starField`).

## PNe HDRMT (prompt consistency pass, WI-09)
The old "global unmasked inverted HDRMT (4 layers)" mandate for planetary nebulae is gone. Validated option (a TRY in the branch phase): luminance mask (clip_low=0.10, blur=10, gamma=2.0) -> donut `$T*(1-$T)*4` -> apply_mask -> run_hdrmt (inverted, 5 layers, 1 iteration) -> remove_mask -> check_ringing (0 oscillations) + measure_subject_detail. 7 layers is rejected. Keep only if detail rises and the 2x contrast gate still passes (M97 +173%; the M27 v10 winner used no HDRMT). Five rules replace the old v7-v12 failure list: no clamp = core burn; one global clamp = halo loss; HDRMT through a small-blur core zone mask = rings; clamp-before-stars then screen blend re-burns (clamp after the blend or use star_protected_blend); discrete zone-mask clamping = dark rims (use continuous_clamp).

## compare_to_reference metrics (WI-21)
- `bg_cast_delta`: dE on a*b* between the two images' dark-cell median RGB (Lab converted directly). `color_emd` is a deprecated alias (bg_cast_delta/100); the old residual-then-Lab version was ~0 by construction and never discriminated, so it no longer blocks.
- `palette_l1` (0..2): L1 distance of hue-family fractions over subject pixels with HSV saturation >= 0.08 (`sat_frac_*` reports the saturated fraction). ADVISORY above 0.35.
- `lab_emd`: chroma-only sliced-Wasserstein (24x24 a*b* histogram over [-60,60], 8 angles, own dark-cell bg subtracted, <=50k subject pixels). L* excluded on purpose so a differently stretched user PNG does not dominate. ADVISORY above 12. PROVISIONAL: promote only after backtest (pacman_lift5 vs itself ~0, vs pacman_iter01 above thresholds, ngc7023_best_of_both vs ngc7023_iter03 passing).
- `ms_ssim`: both images resampled to ~1500 px wide (MitchellNetravali); skipped when aspect ratios differ >1% (then `lum_cdf_dist`, a 9-decile subject luminance distance, is the geometry-free structure proxy). Peak extra PI windows: 2 (reference + temp target duplicate), all closed in finally.
- Finish Gate 12 blocks only on `coverage_delta` > 0.30.

## Prep BXT sharpen / Seti HDR are profile-driven (WI-23)
- `deterministic-prep.mjs` reads `processingProfile.tools.BXT` ({correct_only, sharpen_nonstellar}); the sharpen step (RGB, L, Ha) runs only when `correct_only === false`, strength default 0.70. `stretch.hdr_amount`/`hdr_knee` (default 0.25/0.35) feed `setiStretch`.
- All 13 classes ship `correct_only:false, sharpen_nonstellar:0.70`, hdr 0.25/0.35 = the baseline every approved image was produced with. PSF study (2026-10-28) found correct-only most faithful; lower per-class values must be back-tested on the approved image before shipping (see `_bxt_calibration`).
- Prep records `result.applied` [{step, view, params}]; giga-run prints it as "Prep recipe already applied (do not repeat)". Running `run_bxt` with correct_only=false afterwards is a double-sharpen.

## WI-26 advisory metrics (2026-10-28, all ADVISORY until backtest-gates calibrates them)
- **Banding (finish Gate 13)**: `measure_color_gradient` now also returns `band {axis,index,amp,channel,stepMax}` (per column/row MEAN chroma over background cells, least-squares line removed: a ramp = gradient, amp~0; a localized step = band) plus `cornerLumDelta`/`cornerChroma` (4-corner medians). Needs >= `min_bg_cells` (12) background cells else `insufficientBg`. Profile `gradient:{warn:0.012, block:0.020, band_block:null, min_bg_cells:12, blocking:false}`; warnings unless `blocking:true`. Fix a band on the FINAL image: `mask_ops` outer-field mask (inverted) then `run_per_channel_abe` poly_degree=1 with `mask_view_id` (ABE ignores an applied mask; the tool blends back via PixelMath), or redo the last lift_dust/inject_l_ifn with a gentler taper. Never re-run the linear gradient stage. Calibration images: ngc7023_best_of_both (green band at left) vs ngc7023_iter03 (clean).
- **Chroma noise / mottle**: `measure_chroma_noise` (6x6 patches, clean/dust bands; Ca=R-L, Cb=B-L; chromaNoise, chromaToLumNoise, mottle16, mottle48; no sigma^2/64 correction because NXT correlates noise). Profile `noise:{max_chroma_to_lum:null,max_mottle48:null}` - warnings only when set. Remedy: chroma_smooth sigma 6-8 through the halo/dust mask or lift less upstream; never global desaturation.
- **Highlight-texture baseline**: prep stores `brief._roi` + `brief._baselineTexture {rgb,l,ha}` (+ `baseline-texture.json`); star_protected_blend stashes `brief._preBlendTexture` of the STARLESS input. Finish no longer opens any variant XISF; retention thresholds come from profile `highlight_texture.min_retention/warn_retention`; baseline-relative failures are warnings unless `highlight_texture.blocking:true`.
- **PSF field map**: `measure_psf_field` (LINEAR data; 2x binned detection + full-res moments, one temp window closed in finally) gives per-cell FWHM/ellipticity/orientation/skew, L/R and T/B asymmetry, verdict (uniform | radial coma | asymmetric - check tilt/backfocus at ratio >= 1.5) and a `crop_box` suggestion for the USER's crop (never crop the starless deliverable). Prep records before/after BXT-correct maps (`brief._psfPrep`). Not a gate. Until 2026-12-24 a fixed 24 px window also counted neighbours and nebula: Seestar stars of 3 px read 14-19 px and every run said "check tilt/backfocus". Now the window follows each star (3x its half-light radius; both the native and the PixInsight version, test/psf-field.test.mjs). Only light above 8 % of the peak counts, so it reads about a tenth below the true FWHM.


## Background-floor gate (2026-10-29, user-approved) and what the "crushed to black" measurements showed
- New finish gate `background_floor` (tool `check_background_floor`, metric `measureBackgroundFloor`: 64-px background blocks, sky level = median of their medians, black fraction = blocks < 0.015). Blocking where `processing-profiles.json` carries calibrated `background.min_level` / `max_black_fraction` (emission 0.050, galaxy 0.045, reflection 0.062, PNe 0.032; black <= 5%), advisory elsewhere.
- Measured facts: approved skies sit at 0.056-0.081 (M97 v8 0.106). The 2026-10-29 PACMAN rerun was genuinely darker (0.044) and fails the new gate; the galaxy reruns were NOT darker (NGC4490 v8 0.068, NGC3628 v8 0.079) — their "flat pale" look is LOW SATURATION (p90S 0.30 vs 0.46 for the accepted NGC4490 RGB), so a crushed-sky gate cannot catch it. Candidate next gate: a per-class saturation FLOOR (approved galaxies 0.37-0.46).
- `star_retention` (star density) stays ADVISORY: the detector threshold (bg + 5 MAD) adapts to each image's noise so counts are not comparable across processings, and `colorDiversity` reads 0 on the accepted NGC4490 RGB because its 30 brightest stars are saturated white. Fix the detector (fixed absolute threshold, exclude saturated stars) before calibrating.

## Borrowed / externally integrated masters (2026-10-29)
Config flags in `files`: `pixelScale` (arcsec/px seed for the plate-solve fallback; else derived from FOCALLEN/XPIXSZ), `forceAlign: true` (StarAlignment of every channel to R even when dimensions match — prep otherwise skips alignment and separately integrated channels keep red/cyan star fringes), `distortionCorrection: true` (StarAlignment distortion model). Prep's SPCC now runs with generateGraphs/StarMaps/TextFiles=false: the graph WebView failed on a 104 MP image and failed the whole process.

## Galaxy grain at 1:1 (2026-10-31, Abell2151 96508fc1)
- Run passed every gate yet the user rejected it: galaxy halos ~2x grainier than the approved v9 output when zoomed.
- Causes: noisy L injected repeatedly (lrgb_combine + inject_luminance 0.20-0.25) and LHE/MSE run after the last NXT. A post-hoc NXT only removed ~8% of it.
- Rules: NXT goes after every local-contrast/sharpening step; if L is used, denoise L first and inject at <=0.15.
- `compare_to_reference` reports `grain_halo_ratio` / `grain_sky_ratio` (both images resampled to the same width); gate with `referenceGates.max_grain_ratio` (1.25 was used).

## Prep signal inventory + data-anchored galaxy gates (2026-11-07, M74)
- **Prep signal inventory** (`measureSignalInventory`, deterministic-prep, after the detail baseline). It runs on the deepest starless view (prep L, else RGB). It records into `prep-metrics.json` `inventory` and `brief._inventory`:
  - the subject centre;
  - the detection radius `rDet`: the last 25 px annulus whose arm-scale structure (p90-p10 of the sigma-8 luminance) stands >= 3 sigma above the sky's own texture;
  - the zones: core 0-0.08 rDet, disc 0.35-0.55, outer 0.8-1.0, sky +150..+250;
  - the prep core/disc index;
  - a hard-stretched preview (`diagnostics/inventory/`), scaled so the outer zone's p90 lands near 0.45. The overview and centre crop are attached to the agent's first message, with an "inventory" block of text.
- **Subject component is edge-glow aware (2026-11-24, Crescent).** `galaxyBlockMask` (JS + native `zones.rs`, which `texture.rs` now calls) took the largest bright 24 px block component. On the Crescent (Canon 10D, 3079x2043) a broad Ha glow down the right edge beat the compact nebula: inventory centre (3036,228) instead of ~(1380,1070), "close to the frame edge", rDet 250, detail baseline 0, "subject covers 0.0%", and tonal presence 3.01x judged on the wrong place, in two runs. Rule now: if the largest component touches the frame edge AND its brightest block lies within max(2, 5% of the shorter grid side) blocks of the edge, the components NOT touching the edge are grouped across gaps of <= 2 blocks and the group with the most bright blocks wins if it has >= 20 (else keep the glow). The grouping matters: the Crescent shell splits into 12 + 12 + 8 blocks above sky + 0.02 (glow 105), so a single-component rule still picked the glow on the first live rerun (564cdb11); grouped it is 33 blocks centred (1500,996). Frame-filling or edge-cut galaxies (M31) peak at an interior nucleus and are kept. Tests: `test/subject-block-mask.test.mjs`, `cargo test block_mask`. Not covered: `locateSubjectROI` (baseline texture ROI) and `measureSubjectDetail` region finding are separate locators.
- **Detail baseline ROI fallback (2026-11-24, Crescent).** `measureSubjectDetail` counts a 32 px block as subject only above the whole-image median + 8 x 1.4826 MAD; the Crescent shell (0.02-0.06 above sky in a dense star field) cleared none, so the prep detail baseline was 0 and the detail-vs-prep advisory was silently off. Prep now runs the signal inventory BEFORE the baseline; `measureDetailBaseline(..., { inventory })` re-measures inside `inventoryROI(inv)` (centre +- rDet, clamped) only when the plain measurement has no usable blocks (`detailNeedsROI`), and records `baselineDetail.roi`. The finish detail-gain comparison, the pre-star-blend snapshot and the `measure_subject_detail` baseline line use `measureComparableDetail` (same ROI when set, else the plain result). Hard detail/brightness/contrast gates stay whole-frame; targets with a working baseline are unchanged (no ROI recorded). Narrowband prep has no inventory, so no fallback there. Crescent run: baseline weber 0.132 in box x1300 y796 400x400 (noise-dominated), finish gain x7.15 vs advisory max_gain 3 — matches the critic's "crunchy / over-sharpened" verdict. Tests: `test/detail-baseline-roi.test.mjs`.
- **Do not use the annulus median level for detection.** Averaged over thousands of pixels, any residual gradient reads as >5 sigma (M74: level said 1150 px, structure 750 px; the hand measurement on the linear master was about 750).
- **Finish gates** (galaxy_spiral profile):
  - `outer_arms.min_net_contrast` 0.04: outer-zone (p90-p10) minus sky-zone spread. M74 v3 0.018 (user: arms not visible), v4 0.080.
  - `core_preservation.min_ratio_vs_prep` 0.75: final core/disc index divided by the prep index. v3 0.86, v4 0.58 (whole disc lifted, flat and hazy).
  - Both are calibrated on M74 only, because the approved NGC4490/NGC3628 runs predate the inventory. Back-test when the next approved galaxy has a prep inventory.
- **The fine/blob and mottle gates now use the PREP disc radius** (`baselineDetail.scale.rDisc`). Lifting faint outskirts grows the final image's own radius and coarsens the bands. The change was small on M74 (v4 1.27 -> 1.24, still passing), so v4's softness is NOT captured by fine/blob. It shows up as a core/disc collapse.
- **Lesson:** a single "outer arms visible" gate makes the agent lift the whole disc. Pair it with a core-preservation gate.

## Operation -> metric impact matrix (2026-11-07, perturbation study)
- **Method:** one operation applied to M74 v3 final, with every metric measured. One image, one strength per operation: the signs are reliable, the magnitudes approximate. Script: session scratchpad `impact.mjs`.

| op | sat | fine/blob | mottle | core | outer | sky | separation | grain | chroma noise |
|---|---|---|---|---|---|---|---|---|---|
| K midtone lift | -9 | +4 | -9 | -12 | +33 | +37 | -4 | +35 | +34 |
| K S-curve | +20 | -2 | +9 | +15 | -15 | -22 | +18 | -19 | -14 |
| L masked outer lift | -17 | +5 | +2 | 0 | +230 | 0 | -9 | +2 | +12 |
| S or c saturation | +33 | 0 | 0 | -1 | 0 | 0 | 0 | 0 | +35 |
| NXT 0.30 | -1 | -2 | 0 | 0 | +1 | 0 | -1 | -10 | -31 |
| chroma smooth | -5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | -81 |
| USM | 0 | +9 | +3 | 0 | -1 | 0 | +7 | +50 | +4 |
| LHE r64 | -7 | +3 | +12 | -9 | +30 | +7 | -1 | +18 | +2 |
| HDRMT 5L | +11 | +5 | +57 | -24 | -4 | 0 | -12 | +14 | 0 |
| sky black point | +9 | 0 | 0 | 0 | +2 | -22 | +21 | +2 | +2 |

- **Order by blast radius:**
  1. global tone (7-8 metrics);
  2. local contrast (LHE/HDRMT, 5-6 metrics; HDRMT is the main source of mottle and core loss);
  3. masked outer lift (targeted, but it lowers saturation by 17%);
  4. sharpen and NR, as one stage (USM +50% grain);
  5. colour (S/c, chroma smooth, SCNR touch only saturation and chroma noise).
- **The saturation floor must be judged AFTER the tonal and local-contrast stages,** which move it by -17% to +20%. That explains v4's 9 UNDER-SATURATED failures.
- **Separation (tonal) is cheaply gamed by the sky black point** (+21%, sky -22%). Keep the sky-level gate next to it.

## Staged checkpoints + v5 loophole gates (2026-11-07)
- **`stage_checkpoint` tool** (tools/gate-measures.mjs `METRIC_STAGES`/`measureStage`), for tone -> local_contrast -> detail_noise -> colour:
  - It measures one stage's gates and records them in `brief._stageLocks`.
  - A finish failure on a gate that passed at its checkpoint gets a `[DRIFT: ...]` suffix naming the stage.
  - The order is advisory (agentic, not a hard-coded workflow). The prompt carries a STAGED METRIC ORDER section.
- **New galaxy_spiral gates.** Each was back-tested on the user references and the approved NGC4490/NGC3628:
  - `core_preservation.min_core_structure` 0.06: std(g1-g6)/level within 0.2 rDet. Refs 0.062-0.089, NGC4490 0.127, NGC3628 0.065, M74 v3 0.065; v5 0.053 (bright, featureless) fails.
  - `saturation.min_arm_p50` 0.10: arms = pixels above the 60th luminance percentile of their annulus. Refs 0.10-0.14, NGC4490 0.356, NGC3628 0.208. It replaces the subject-median floor when an inventory exists, because v5 met that floor by tinting the inter-arm gaps.
  - Inter-arm gap saturation in the refs is 0.06-0.13, so the bluish inter-arm haze is a HUE problem, not saturation. Not gated.
  - `texture_scale.min_ratio_vs_prep` 1.0: the final fine/blob must not fall below the prep L ratio. M74 v3 1.14, v4 0.96, v5 0.98.
  - The `max_fine_blob` 1.40 cap was removed. It came from Ha references, punished v3's knots (which the user liked), and pushed v4/v5 to soften.
- **Prompt size ratchet raised to 44100** (documented in the test).

## Envelope clip gate + gradient on stretched data (2026-11-08, M74 v6)
- **v6 (a47c7078) result:** core structure improved (0.072 vs v5 0.053) and detail is x1.04 of prep, but critic 6.3 (v5 7.0).
  - A one-sided "mask-like edge": the right sector of the outer glow is x0.004 of what prep L holds there. v4 had it at 0.11 and v5 at 0.06.
  - The HII knots are posterised flat periwinkle patches. The agent built a hand-made multi-scale LRGB PixelMath compositor with hard-coded sky constants and 100-250 px colour blurs.
- **Root cause of the edge:** the main agent ran `run_gradient_correction` on the STRETCHED L (`L_G`, `L_SG`) with the galaxy in frame, and the model absorbed the faint envelope on one side.
  - The agent did it because the stretch amplifies a 0.34% linear sky tilt (sector spread / sky on the linear L) into a visible ~5% gradient.
  - The gradient agent judged L "already flat" from absolute corner stddev (3.2e-5, about 1.3% of the 0.0025 linear sky).
  - ABE degree 1 on linear L barely changes the envelope but only partly removes the tilt.
- **New measurements:**
  - `measureEnvelopeSectors` (8 directions, glow excess in [0.9, 1.05] rDet over that sector's own sky ring) and `compareEnvelopeSectors`, final vs prep. The prep values are stored in `inventory.prepEnvelope`.
  - galaxy_spiral `envelope.min_sector_ratio` 0.3, evaluated only when the median glow is >= 0.005.
  - GC/ABE/per-channel-ABE on a stretched view now return an immediate envelope-by-direction verdict.
- **Not yet addressed:**
  - A relative (sky-normalised) L flatness criterion for the gradient agent.
  - A metric for posterised/flat knot colour.
  - The agent never calls `stage_checkpoint` (0 calls in v6).

### Linear L sky tilt must be judged in STRETCHED units (2026-11-08, M74 v4-v6 "brown one-sided edge")
- measure_color_gradient refuses mono views and measure_uniformity is an absolute 4-corner stddev: the M74
  linear L had a plane tilt of 1.8 % of sky across the full frame (corner stddev 3.2e-5 → "flat"), which the
  auto-stretch (target 0.10) turns into a 0.043 ramp (FLAT < 0.008, VISIBLE > 0.015).
- Consequence: the main agent saw the ramp after the stretch, ran GradientCorrection on the stretched L with the
  galaxy in frame, the model ate the envelope on one side; the RGB colour stayed there without luminance → muddy
  brown, "mask-like edge" (envelope_clip gate: right sector ×0.004 of prep).
- Fix: `measure_lum_tilt` (robust sky-plane fit on a 12x8 grid of cell medians, subject cells rejected as positive
  residuals, plane corners pushed through the auto-stretch MTF) and `subtract_sky_plane` (zero-mean 3-parameter
  plane, linear only; a plane cannot follow the subject). Gradient agent prompt v3 uses them for L. A pipeline
  safety net after the gradient agent subtracts the plane if ppStretched > 0.015 remains (trace event lum_tilt_autofix).
  On the cached M74 L: 0.0435 → 0.00006.

### Automatic stage checkpoints (2026-11-08)
- The agent never called stage_checkpoint (v6: 0 calls). Now the first main-agent call of a later-stage tool
  (LHE/HDRMT/MSE → local_contrast, NXT → detail_noise, S-curve/chroma_smooth/SCNR → colour, star blend → stars)
  on the working colour image measures every earlier unrecorded stage BEFORE the op and appends the report.
  ~35 s per stage; 108 s for three stages on M74 3000x2000.

### Cooked core and mask-shaped glow edge (2026-11-08, M74 v7; calibrated on 5 user reference JPEGs)
- Calibrate texture gates on the USER'S REFERENCE images (user: "work out on the jpegs, that's much better").
  Scales are fractions of rDet so JPEGs of any size compare; measureSignalInventory runs on a JPEG for centre/rDet
  (fails on multi-galaxy fields: the Leo Triplet picked a star).
- COOKED CORE = inverted core texture spectrum. measureCoreSpectrum: std(g_u-g_2u)/std(g_4u-g_8u), r<0.22 rDet,
  u=rDet/300. Natural cores have more structure at large scales: refs 0.68-0.86, NGC4490 0.68, v3 0.81, v5 1.03,
  v6 1.12; v7 1.69 (cells/worms). Gate core_cooked max 1.2. Blind metrics (all tried): trough depth p2/p5,
  coreWeber, structure-tensor coherence, kurtosis/sparsity, spot density, centre/ring concentration (the M74
  reference itself has a flat core, 1.12 vs v7 1.10), old ringing/detail-ratio/struct-halo checks.
- MASK-LIKE EDGE = the glow fades faster at its end than inside. edgeSteepening on measureSectorProfiles:
  sector-median profile, excess over far sky normalised at 0.6 rDet; log-slope 0.2->0.03 over 0.6->0.2.
  Refs 0.94-1.48, prep 0.46-0.53, v3 0.96, v5 1.50, v6 2.35, v7 4.59. Gate edge_softness max 2.5 (median of 8
  sectors must be a TRUE median: upper-middle element moved refs by up to +1.1). Fix = feather the outer lift
  past rDet (large mask blur / radial taper), never a plateau.
- The core_structure FLOOR (0.06) alone rewarded over-driving local contrast (v7 sat at 0.059 then cooked it);
  the spectrum cap now brackets it.

### Inter-arm haze = filled gaps, not hue; knot hue is Ha-limited (2026-11-08, M74; 5 user reference galaxies)
- Knot hue (bright compact disc features, sat > 0.10): our M74 versions are ~95 % BLUE (hue ~220°), 0-4 % violet:
  not lilac. Refs: 10-78 % pink-red, from their Ha masters. Pink knots need Ha data (user has none yet): NOT gated.
- Gap colour (p<=35 % of each annulus): our sat 0.04-0.08, slightly blue; refs 0.006-0.28 sat, neutral to bluer: inside range, NOT gated.
- Gap DEPTH separates: measureArmGapDepth median (p80-p20)/(p80-sky) over annuli 0.30-0.85 rDet (sigma 2u,
  star pixels skipped). Refs 0.38-0.88 (M74 ref 0.63), v3 0.45, v5 0.39, v6 0.33, v7 0.31 (each version filled the
  gaps more). Gate arm_gap_depth min 0.36 (tone stage).

### MultiscaleAdaptiveStretch A/B on M74 prep (2026-11-08)
- MAS (installed native process; ids targetBackground, aggressiveness, dynamicRangeCompression, contrastRecovery,
  scaleSeparation px 8-1024, contrastRecoveryIntensity, backgroundROI*, saturation*) runs from PJSR; prep option
  stretch.method "mas" (+ stretch.mas overrides), auto darkest-128px-block background ROI.
- At aggressiveness 0.7 / DRC 0.4 / contrast recovery 256 px vs SetiStretch: core structure L -34 %, RGB -28 %;
  core/disc index 2.32 vs 2.89 (flatter core); L gap depth 0.44 vs 0.47; edge/spectrum both natural. Visually the
  L core is flatter/hazier. DRC squeezes the galaxy core toward the disc: good for M42-type HDR, bad when the core
  must stay defined. Default stays Seti; untested: DRC 0.1-0.2, scaleSeparation 64.
- NXT frequency/colour separation ids (from the RC-Astro binary): enableFrequencySeparation, denoiseLf,
  frequencyScale, enableColorSeparation, denoiseColor, denoiseLfColor — exposed in run_nxt.

### M101 friend-data test (2026-11-08): what the M74-tuned pipeline missed
- EMPTY FOOTPRINT: drizzled L had zero corners. (1) the L tilt read 31 % of sky (corners = 0) and the post-gradient
  safety net subtracted a plane that CREATED a 14 % ramp, overriding a gradient agent that had correctly declined;
  (2) the signal inventory read sky = 0, so rDet = frame edge (2325 px instead of 1125) and the outer-zone / edge /
  arm-saturation gates measured empty sky. Fix: measureLumTilt drops empty cells (refuses < 60 % valid / < 12 sky);
  the net respects tool=none; all zone/sky/profile/gap measurements skip pixels within ~3 sigma of an empty pixel
  (EMPTY_PJSR helper); inventory sky blocks exclude zero blocks.
- FALSE REPAIR: check_saturation's static line "finish gate FAILS above 0.85" matched /FAIL/ -> every saturation
  check opened a repair; Ha injection was walked down 0.4 -> 0.3. Reworded + \bFAIL\b.
- HA KNOTS LOST: a global "cool hue shift" (chasing the reference's blue-violet palette) + chroma/brightness push
  turned the pink HII knots blue-white; the palette gate could not see it (tiny pixel share). New gate ha_knots:
  prep finds HII knots in the starless Ha (g1-g8 band-pass > max(p99.5, 6 sigma) within 1.1 rDet); finish measures
  the pink-red share (hue >= 290 or < 35, sat >= 0.10) at those pixels. Old results 0.079/0.107, variant_12 0.005,
  prep RGB without Ha 0.015 -> min 0.04. Armed only when Ha data exists.
- POST-GRADIENT TILT NET IS ADVISORY (2026-11-08): it auto-subtracted a sky plane twice against a correct gradient-agent
  decision (M101: zero corners; M81: the agent tried the plane, saw it follow IFN/halo structure at the bottom-right
  and widen the clean-corner spread, and reverted). It now only logs `lum_tilt_residual`. The agent owns the call.

### M81 HaLRGB full frame (run 8d9f420c, 2026-11-08)
- Inventory OK on a two-galaxy field: centre = M81 (brightest block), rDet 1450, M82 in the frame; Ha knots 10781 px.
  The hard-stretched L preview shows the IFN filaments clearly (data holds them).
- Result vs March (KEEP_SUPER, 30 March giga): M82 best of the three (crisp lanes, red Ha filaments, no posterised
  patches), arms crisp with pink-red knots on a clean dark sky; BUT the M81 nucleus is a flat white oval: the only
  failing finish gate (check_core_contrast relC 0.086 < 0.10). One finish call; the agent burned the rest of the
  540-turn budget on the core; the core specialist merge did not beat it -> best-variant fallback export.
- measureScaleBands used a pure-JS separable blur: with the M81+M82+IFN bright area the kernel reached ~240 px over
  16 MP and ran > 20 min single-threaded. Replaced by native Convolution (5 s; ratio 1.450 vs 1.482 on M74 v3).
- Next for bright cores: compress the core during the stretch (DRC) / large-scale contrast recovery, not more clamping.
- M81 run 2 (93ea1fea, core guard: prep core 0.2 % white instead of 14.4 %): passed ALL gates incl. core relC 0.170,
  but by COOKING the core (crunchy mottled bulge, near-black lanes; M82 lanes over-darkened); critic 5.2, worse
  than run 1. The core_cooked spectrum read 0.81 (inside the reference range): calibrated on M74-size cores, it does
  not transfer to a large bulge (rDet 1450, u = 4.8 px). LESSON (2nd time after M74 v7): a FLOOR on core contrast
  drives over-processing. Proposed: core relC gate advisory unless white-clipped; block white-clipping only;
  recalibrate the cooked-core metric on bulge-dominated galaxies.

### Core gates redesigned (2026-11-09 night, after M81 runs 1/2 — user: "this is deceptive")
- Calibration set (Python then PJSR): M74 prep + v3-v9, M81 run 1 (burnt white oval), run 2 (cooked bulge), KEEP_SUPER,
  30 March, 5 user refs, approved NGC4490. Candidate metrics that did NOT separate: peak brightness (refs 0.86-0.94),
  plateau area ratios, trough depth, core spectrum on a large bulge.
- WHAT SEPARATES:
  * cooked bulge = core fine-texture AMPLIFICATION vs prep (std of (g_s-g_4s)/(g_4s-sky), s = rDet/600, /300, r<0.22 rDet):
    M81 run 2 x9.3/x5.5; everything else x0.86-1.9 -> gate core_amp max 3.0 (measureCoreAmp; prep baseline stored in
    inventory.prepCoreAmp from the prep RGB).
  * burnt nucleus = WHITE nucleus: median HSV saturation of nucleus pixels > 0.9 x p99.9: refs 0.066-0.176, NGC4490 0.067,
    M74 0.11-0.21; M81 runs 0.014/0.019 -> gate nucleus_colour min 0.04 (measureNucleus).
  * M74 v7's cooked core = large flattened top; still caught by core_cooked (spectrum).
- core relC floor -> advisory for galaxy_spiral (core_burn.rel_contrast_blocking=false): it drove cooking twice.
- ROOT CAUSE IS PREP: M81's prep nucleus is already white (sat 0.010-0.024; M74 prep 0.061). MTF-type stretches bleach
  bright cores. Core guard ranks candidates by (no white clip) > (nucleus sat >= 0.04) > relC and now includes
  "colour core" candidates: Seti+HDR luminance, then the LINEAR R:G:B ratios rebuilt at that luminance where L > 0.35
  (full weight > 0.65) — ArcsinhStretch's colour-preservation principle applied only to the bright core.
- M81 run 3 (0bc9cb35) findings: (1) core_structure FLOOR 0.06 (M74-calibrated) unreachable on a smooth bulge (prep
  0.0028) without cooking (agent hit x10 core texture for 0.059, rejected it) -> floor = min(0.06, 3 x prep), M74
  unchanged (3 x 0.0195 = 0.059). Third time a floor drove cooking: every "minimum structure/contrast" gate must be
  relative to what the prep data holds. (2) PREP BUG: on a phase-1 cache hit, Ha was re-opened and centre-cropped
  WITHOUT registration (~150 px / 0.39 deg off -> false red blob by the nucleus, Ha-knot gate meaningless). Now
  StarAlignment onto the cached L/RGB; if it fails Ha is dropped. Earlier cached Ha runs (M81 2026-11-08 runs 1/2 used
  the cache) carried a misregistered Ha.
- Per-step metrics in action (run 3): the agent got 3 COOKED CORE warnings and backed off; composition held x0.98-1.14
  of prep core texture with nucleus saturation 0.24-0.26 (run 2 ended x9.3 / 0.019).
- Colour-core strength (2026-11-09 night): full colour preservation over-saturated the M81 nucleus (0.244 final / 0.253
  prep) AND turned M82's bright centre into an orange-red patch (the blend acts on every bright area, not just the
  subject nucleus) — runs 3/4. Core guard now tries strengths 0.5/0.3/1.0 and prefers the nucleus inside the refs' band
  0.06-0.18 closest to 0.12 (M81: 0.5 -> 0.140, 0.3 -> 0.090). Finish adds max_nucleus_sat 0.22.
- Run 4 (dff987b2, Ha aligned normally, relative core floor): finished with all gates (proper finish) but critic 5.2:
  orange nucleus, orange M82 centre, M81 inner disc HDR-flattened to featureless tan ("airbrushed"). The strong HDR
  knee (amount 0.5) trades inner-disc contrast for an unclipped nucleus; next lever: restrict the HDR knee / colour
  core to the nucleus zone instead of the whole bright range.

### M74 v10 (2026-11-10, run b505768f): fixed toolset, colour went wrong — critic 4.9 vs v9 6.2
- The fixed tools ran correctly; the agent misused them: `restrain_red_hue` 0.55 + SCNR 0.35 on LRGB data with NO Ha (stripped the warm tones),
  7 stacked saturation-raising S curves on the final view (lilac/magenta knots, 12% of the disc), and an arm mask made with
  `mask_ops` clip 0.44-0.56 after a 3 px blur (near-binary) blended at weight 1 (bright inner disc ending in a dark moat).
- Fixes: `restrain_red_hue` refused when the run has no Ha (and no narrowband); max 3 raising S curves per view (4th refused:
  go back to a checkpoint and apply ONE curve); `mask_ops` range windows < 0.3 are widened; new finish/colour-stage gate
  `palette_purity` (galaxy_spiral, no-Ha runs only): disc lilac (HSV 250-335°) <= 5%, teal (165-195°) <= 10% of disc pixels.
  Calibration M74 v3-v9 lilac <= 0.021, teal <= 0.046; v4 teal 0.148 (user: cyan haze); v10 lilac 0.120. PJSR ~1 s.

### M74 v10-v12 "brown dome" (2026-11-10): low-end saturation boost on the faint outer disc
- Traced variant by variant (run 91923ff9): the outer zone (0.6-1.0 rDet) was neutral at prep (warm 0.000) and after
  detail work (0.057); ONE S curve [[0.03,0.12],[0.06,0.2],[0.12,0.3]] (x4 on near-grey) took it to 0.505 warm, median
  saturation 0.022 -> 0.064. The faint outer disc has only noise-level chroma (R-B +0.002); boosting it creates false
  colour. The disc looked "cold" only by contrast with the brown around it (v9's disc is MORE cyan than v12's).
- Fixes: run_curves S caps the gain y/x at x2.5 for x < 0.06; new gate outer_zone (galaxy_spiral, native metric):
  outer warm share <= 0.15, outer/inner excess >= 0.04. Calibration: user refs warm 0.020-0.110, rel 0.021-0.128;
  v9 (user best) 0.005 / 0.064; v3/v5/v10/v11/v12 warm 0.31-0.51; v11/v12 rel 0.031-0.033.
- The existing edge_steepening gate did NOT see the "dome" (v11 0.92, v12 0.66): the dome was colour, not a profile cliff.

### M74 v16 violet-blue outer arm (2026-11-10)
- User: "the blue right hand outer arm is really terrible". Traced: sho_hue_saturation (an SHO palette tool) with
  magenta -0.8 / blue +0.3, then an "outer_blue" boost: outer blue p90 saturation 0.20 -> 0.375, vivid share 0 -> 5.5%.
- Fixes: palette-only tools hidden for broadband data (dataToolExcludes: no S/O -> no sho_*, no Ha either -> no
  continuum/dynamic/pseudo-OIII); gate outer_zone blue p90 S <= 0.30 and vivid (S > 0.35) <= 2% (refs 0.158-0.272 / <= 1.1%).

### M33 a5cd2001 grey final (2026-12-07, Seestar S50 IRCUT, ~86 min): lost bright state + galaxy-wide desaturation
- Lost state: variant_02 + run_curves K [[0,0],[0.3,0.3],[0.5,0.6],[0.7,0.78],[1,1]] (seq 55) was the brightest state; the agent
  stopped to report without saving, the unattended nudge resumed it and it reloaded variant_02. Fix: auto-checkpoint on a > 20 %
  tonal rise + the nudge names the newest checkpoint. The median-based separation would have missed this curve (2.51 -> 2.76x,
  +10 %; the curve lowered the sky 0.079 -> 0.065 and lifted the bright disc). The bright-subject contrast (p90 - sky)/sky rose
  2.77 -> 3.57 (+29 %) and catches it. Offline pixmetrics on variant_02 + the Akima-emulated curve (sky matched the trace).
- Colour: the outer-blue (p90 S 0.32-0.41) and lilac (19-21 %) gates led to an S curve [[0,0],[0.3,0.22],[0.6,0.45],[1,0.85]]
  over the galaxy except the core, which halved saturation everywhere. A manual rebuild with a lilac fix + blue-only trim (see SKILL.md
  `trim_disc_hue`) kept the disc colourful: blue p90 S 0.40 -> 0.28, overall p50 0.20 -> 0.15, luminance unchanged
  (`~/AstroWork/NGC598/agentic/iteration_02.md`).
- Cause of the lilac (pixmetrics on the saved variants): lilac was already 16.6 % at prep (variant_01, before SCNR). After
  SCNR 0.3 + lift_dust sat_boost 0.3 + one RGB curve it was 19.4 %. Average-neutral SCNR cannot create lilac (G stays >= (R+B)/2),
  so the lilac comes from the data/colour calibration. The same steps took outer blue p90 S 0.25 -> 0.51 (vivid 0.1 -> 11.6 %):
  lift_dust's saturation pass expands all chroma, blue included. Fix: lift_dust sat_boost capped at 0.1 on galaxies without Ha.
  SCNR is not refused.
- The palette_purity 5 % limit is calibrated on M74. M33 Seestar data starts at 16.6 %, so lilac_fix 0.5 alone (14 %) does not pass;
  0.8 does (4.3 %). If the pink NGC 604 region turns grey at 0.8, record a per-target exception rather than desaturating.

## Shooting the moon (OM-1 II + 100-400 + MC-14; gathered 2027-01-01 from the November and December sessions)
Measured on our own frames:
- **High Res off, plain raw bursts.** Tripod High Res composites came out much softer than single frames ("Recovered High Res set" below).
  If High Res is wanted anyway, check `Olympus:StackedImage` on a test frame: the camera recorded Tripod although Handheld was set.
- **f/8.8 to f/11, not f/22.** At f/22 diffraction alone blurs about 3.8 px at 560 mm; wide open about 1.5 px.
- **1/320 s at ISO 800, f/9** put the highlights at 80-90 % of the raw range, nothing clipped.
- **Low sun shows relief.** Near full moon the craters have no shadows, however sharp the frame.
- On a fixed tripod at 560 mm the moon drifts about 11 px/s. That helps the drizzle; re-centre between bursts (the disc crosses the
  frame in about 6 minutes). Frames near the edge are padded, not lost.
- Focus on the moon by hand gave no sharp frames in one set of 30; use full live-view magnification on the terminator.

Advice not yet tried here:
- Electronic shutter burst (SH2), hundreds of raws: then the best 5-10 % can be kept. With 28 frames, more of the same did not help.
- 1/640 s at ISO 1600 when the seeing boils; stabilisation off on a tripod; start with a remote or the 2 s timer.
- Let the lens cool outside for 30 minutes or more, refocus as it cools, do not shoot over roofs or pavement.
- Spread several bursts over the session, so that the ranking can pick the steady moments.

## Lunar (full-disc video stack) without RC-Astro (2026-11-19, validated)
Input: 1080x1920 RGB 16-bit stack (median 0, sky clipped to 0 by the stacker), disc ~630 px, peak 0.53.
- **Measure blur from the limb**: 10-90% edge width ~3 px => Gaussian sigma ~1.2-1.4 (edge 10-90% = 2.56 sigma).
- **Deconvolution**: RL, Parametric sigma 1.3 shape 2, `toLuminance=true`, deringing dark 0.05 / bright 0.02,
  wavelet regularization 2 layers. 40 iterations converged (60 = no gain). Edge 3 px -> 2 px, no halo.
- **MLT sharpening** (Starlet, toLuminance only, deringing 0.05/0.03): biases L1..L4 = 0.10/0.25/0.15/0.08 with NR
  on L1 (thr 3, amt 0.7) and L2 (thr 2, amt 0.4) = sweet spot. 0.15/0.40/0.25/0.10 is crunchy; 0.05/... produced an
  off-limb grey halo. MLT bias raises overall brightness ~10%.
- **Limb protection is essential**: MLT/LHE overshoot the disc-vs-black edge (0.37 -> 0.60). Build `LimbMask` =
  binarize lum>0.04, Gaussian sigma 6, remap (x-0.6)/0.35 clipped -> fades over outer ~10 px; blend
  `base*(1-mask)+processed*mask`.
- **LHE**: radius 128, slope 2.0, amount 0.25 (user's pick, +20% local contrast) vs radius 64/1.5/0.25 (+8%, safer).
- **Finish**: neutralise disc medians (R/B scaled to G), gain so p99.9 -> 0.90, soft shoulder above 0.8, gamma 0.9
  (`exp(0.9*ln(x))`), Curves S [[0,0],[0.05,0.08],[1,1]] (mild; 0.14 = strong mineral colour).
- Residual: noise speckles just off the dark-side edge are amplified by deconvolution - zero the sky outside the disc.


## Lunar from camera raws (2026-11-27, moon3, two Olympus ORFs)
- Open with `ImageWindow.open(path, '', 'raw cfa')`, Debayer RGGB VNG.
- The raw is not black-subtracted (pedestal ~0.0039 = 254/65535) and not white-balanced (G ~2x R and B). Subtract the per-channel corner-sky median, then WB on the disc medians (gains ~1.97), and only then normalise. Skipping either gave a grey sky and a green disc.
- Normalise by the brightest channel's p99.95, not luminance: luminance normalisation clipped the highlands.
- Hand-held/alt-az pairs rotate (-0.34 deg here): translation-only alignment left ~2 px quadrant disagreement (band-pass corr 0.23); affine Lucas-Kanade on blur1-blur6 detail inside the disc interior reached 0.904.
- Finish that worked: NXT 0.25/0.15, BXT non-stellar 0.5, tone (x/top)^0.85, gentle S-curve.
- The first `moon-stack` command was these steps. **Rebuilt 2027-01-01** on moon-lucky's steps (SKILL.md): lunar BXT at the measured limb
  blur instead of 0.5 in deep-sky mode, one Lanczos warp instead of a bilinear one, red and blue put on green, LHE through the limb mask.
  - Two raws of 2026-12-20 (`_C200562`, `_C200560`): frames 3.47 / 3.61 px limb FWHM, stack 3.64; red was 0.49-0.50 px off green, blue
    0.12-0.13, both within 0.01 px in the stack. Finished limb FWHM old 2.43, new 2.20 at BXT 0.7 (1.87 at 1.0).
  - At 1:1 the new one is crisper, and the ground along the terminator shows more. BXT 1.0 made the crater rims crunchy, so 0.7 is the default.
  - One raw works too (`_C200507.ORI`, f/22: 4.43 px).

## Lunar from a single DxO DNG + BXT lunar/planetary (2026-12-20, OM-1 II, 100-400 + MC-14 at 560 mm, f/22, 1/160 s)
- Input: DxO PureRAW 6 DeepPRIME 3 DNG, exported UNCOMPRESSED (the compressed export does not open, see pjsr-gotchas.md). Opened with
  `"no-clip-highlights"`: linear, as-shot WB, disc peak 0.11 (EV -1.3), twilight sky 0.0013/0.0019/0.0031. Disc R = 766 px (1.21"/px).
- **Measure the PSF on the LIT limb, not the terminator.** On a gibbous moon the bounding box edge on the dark side is the terminator: a circle
  fit there landed inside the disc (R 526 vs 766). Seed the circle from the bbox height and the lit side, refit on the max-gradient edge along rays.
- **Per-ray alignment:** even the refit circle missed by a median 3.5 px (topography, bright craters at the limb), which smeared the averaged edge
  to a 14 px "FWHM". Align each ray's normalised profile (sky 18-30 px out, plateau 8-14 px in) on its 50 % crossing before averaging
  (since 2026-12-21 the crossing is read from a copy blurred by 2 camera px; see "limbSharpness read sparse planes as sharp"):
  LSF FWHM 4.75 px (G), 4.5 (B), 20-80 % width 4.2 px. Expected: Airy FWHM at f/22 ≈ 3.8 px (3.3 µm pixels) plus ~2 px seeing ≈ 4.3 px.
  The ESF also has a long faint outer tail (scattered twilight light), so 10-90 % widths overstate the PSF.
- BXT lunar_planetary at diameter 4.5 / amount 0.70: limb 4.75 → 2.5 px, rim +3.5 %, terminator craters and the Tycho ray across
  Serenitatis clearly sharper (bracket in xterminator-tools.md). Amount 1.0 is crisper but starts to look crunchy.
- Comparison renders: one shared display (per-channel sky subtract, gain so the original's p99.95 → 0.92, gamma 1/1.8), 1:1 tile sheet of
  limb + terminator regions. Files in ~/Desktop/moon_2026-12-20/.
- Channel registration checked first (per-ray 50 % limb crossings per channel, least-squares shift): R−G (−0.11, +0.11), B−G (−0.20, −0.15) px,
  i.e. no visible dispersion/CA, so no realignment.
- **Finish (on the BXT linear result):** sky = median outside R+60 per channel (flat: the four corners agree within 1e-5), WB gains from the
  lit-disc medians minus sky → grey disc (R ×0.944, B ×1.095), divide by p99.95 of the max channel, toe 0.002 (black sky), ×0.98,
  gamma 1/1.5, CurvesTransformation K [[0,0],[0.30,0.27],[0.70,0.74],[1,1]].
- **LHE** on the finish through the limb mask (lum > 0.04 → Gaussian σ 6 → (x−0.6)/0.35): fine-scale local contrast (mean |L − blur σ8|
  inside the mask) no-BXT 17.1 → BXT 25.3 → LHE r64/s1.5/a0.25 28.2 → LHE r128/s2.0/a0.25 30.5; no limb halo, near-white 0.03 %.
  r128 gives the stronger maria/highland separation and the Copernicus/Tycho rays. ~3.5 s per LHE at 1832 px.
- The limit of this frame is capture, not processing: f/22 at 560 mm puts the Airy FWHM at ~3.8 px. Wide open (f/8.8) it would be
  ~1.5 px, and a burst of frames to stack would allow stronger sharpening.

## Lunar lucky-imaging stack from 28 DxO DNGs (2026-12-20, same rig at f/9, 1/320 s, ISO 800, 7:45 PM)
- Input: 28 DeepPRIME 3 DNGs made from the camera's .ORI files (5184 x 3888, the normal-resolution first frames of **Tripod** High Res
  shots; the 80 MP .ORF composites were never imported, see "Recovered High Res set" below), ~5.6 s apart. On the fixed tripod the moon drifted ~11 px/s. Opened with
  `"no-clip-highlights"`: disc p99.95 ~0.29, only 1-3 px per channel at the maximum (nothing clipped).
- **Crop** 1800 px squares centred on each frame's disc light centroid. Four frames had the disc within 25 px of the frame edge; a clamped
  crop started their alignment 110 px off. Pad outside the frame with that channel's sky median instead.
- **Global alignment** with `moonAlignCode` (affine LK on band-pass detail; the old PJSR version, removed 2027-01-01, now `affineLK`) to the sharpest frame: band-pass corr
  0.92-0.94, rotation up to 0.17 deg over 2.5 min, ~40 s per frame in PJSR.
- **Rank frames by limb FWHM**, not by a band-pass score: per-ray limb LSF FWHM ran 2.10 to 4.73 px across the 28 frames (seeing). A
  |blur1 - blur3| sharpness score only roughly agreed.
- **One Lanczos-3 resample per frame.** `moonAlignCode` writes a bilinear warp: the same frame read FWHM 2.22 / detail 12.3 after it and
  2.11 / 14.1 after a Lanczos warp. A second bilinear warp for local refinement cancelled the local gain completely (top 14: 3.16 -> 3.16).
  Final method: compose the affine with a per-tile shift field into one Lanczos-3 warp from the original crop. Field: LK translation on
  (blur1 - blur6) detail in 96 px tiles every 48 px, tiles >= 50 % on the disc with min/max structure-tensor eigenvalue >= 0.05, 3 x 3
  median outlier rejection (0.75 px), Gaussian smoothing over +-2 tiles, measured against the global Lanczos stack. Local shifts were
  0.26-0.52 px rms, max ~1 px. Re-measuring against the sharper local stack, or with 64 px tiles, gained nothing (detail 9.51 -> 9.57).
- Before BXT (limb FWHM px / fine detail / sky noise x1e5):

  | image | FWHM | detail | sky noise |
  |---|---|---|---|
  | best single frame | 2.10 | 15.0 | 5.5 |
  | top 14, bilinear global | 3.16 | 8.4 | 1.0 |
  | top 14, Lanczos global | 2.89 | 8.7 | 1.3 |
  | top 14, Lanczos + local | 2.69 | 8.9 | 1.3 |
  | top 10, Lanczos + local | 2.57 | 9.5 | 1.6 |
  | top 6, Lanczos + local | 2.44 | 10.3 | 2.0 |

  A stack cannot beat its best frame's PSF (it averages the frames' PSFs). What it buys is SNR, so BXT can push harder.
- BXT lunar_planetary, diameter = the measured FWHM: single at 0.70 -> 1.52 px; top 6 / top 10 at 0.70 -> 1.48 / 1.49; at 1.00 -> 1.39 /
  1.38. Then the single-frame finish (tone + LHE r128 through the limb mask). At 1:1 and 2x the single frame shows blotchy DeepPRIME
  texture that BXT and LHE amplify; the stacks are clean, with crisper Copernicus terraces and the Gassendi rim. Chosen: top 10, BXT 2.55 /
  1.00 (`~/Desktop/moon_2026-12-20/9_stack10_BXT_LHE_r128.png`), far sharper than the f/22 single frame.
- **Now a command:** `node scripts/astro-tools.mjs moon-lucky --in a.dng --in b.dng ... --out-dir D` (or `--dir F --match <regex>`),
  code `agents/ops/moon-lucky.mjs`. PixInsight only opens each frame and saves it as Float32 (and runs the finish); the crop, ranking,
  alignment (a Node port of the affine LK), field, warps and stack all run in Node. Rerun on the 28 saved crops (2026-12-20): 86 s
  from crops to PNG; it picked 9 of the same top 10 (559 instead of 569), rotation <= 0.19 deg, band-pass corr 0.92-0.94 after alignment,
  local shifts 0.27-0.51 px rms. Measured with the command's own limb function (whole lit limb, RANSAC circle): hand-made L10 FWHM
  2.63 / detail 13.1 / sky noise 1.47e-5, command 2.68 / 13.0 / 1.35e-5, best single frame 2.10 / 20.4 / 5.2e-5; at 1:1 the two finishes
  are indistinguishable. The whole-limb FWHM spans less than the old right-limb rays (2.12-3.63 vs 2.10-4.73 px over the 28 frames):
  it averages direction-dependent blur. BXT is then run at the stack's own measured FWHM (2.67 here; the hand run used 2.55).
- **Per-region (alignment-point) frame selection does not pay on 28 frames** (checked 2026-12-21, G channel of the same DNGs, affine-only
  stacks): scoring band-pass detail (blur1 - blur4 energy / tile mean^2) in 96 px tiles, each tile's own top 10 shared ~7 frames with the
  limb top 10, the best tile was only 1.17x the 10th best, and a frame's local over/under-performance correlated r 0.40 between the
  two halves of a tile, 0.30 with neighbours, ~0 beyond 300 px. So the seeing here was mostly whole-frame, plus small local patches
  the 28 frames cannot sample. Feathered per-tile top-10 stack vs limb top 10: FWHM 2.81 vs 2.80, detail 12.76 vs 12.71 (the +3.8 %
  detail energy measured on the selecting tiles was selection bias). Local selection needs hundreds of frames (video or burst).
- DxO DeepPRIME DNGs store the full image as LinearRaw, 16-bit RGB, tiled 144 x 160, lossless JPEG (compression 7); the pixels can be read
  without PixInsight with a small SOF3 decoder (1.5 s per 20 MP frame in Node; limb FWHM matched PixInsight's import, 2.13 px).
- **Raw Bayer drizzle from the camera's .ORI files beats the DNG stack at 2x** (2026-12-21, same 28 frames, top 10). Now
  `moon-lucky --drizzle 2` (see SKILL.md); the numbers below come from the first scratch run, and the command reproduced them
  (same top 10, stack limb FWHM 3.13 vs 3.12 camera px, 1:1 indistinguishable; 192 s for 28 raws, 46 s of it opening them):
  - Open with PixInsight's RAW module through a `.ORF`-named symlink (`.ORI` itself opens to an empty window list):
    `ImageWindow.open(f, '', 'raw cfa')` gives 5220 x 3912 (sensor margins kept; the DNG is 5184 x 3888), 16-bit, view property
    `PCL:CFASourcePattern` = RGGB, not black-subtracted (sky 0.0039 = 254/65535), 12-bit (moon max DN 3300-3800). PixInsight only opens
    and saves Float32 (~0.5 s per frame). Node crops 1800 px on the disc at an EVEN origin (RGGB stays at (0,0)), subtracts 254 DN and
    scales by 16 (the command subtracts each colour's sky median instead and levels the stack to G p99.95 = 0.6, gain ~17). Phase check: disc R/B 0.951 on the raw vs 0.949 on the DNG (DxO's LinearRaw is camera space, no white balance).
  - Single raw frames are much softer than DxO's DNGs: interpolated-G limb FWHM 3.64-5.34 px vs 2.10-3.57, and stack noise 5-10x
    (DeepPRIME demosaics, denoises and sharpens). The raw top 10 was a different set (562 565 559 569 567 560 545 547 555 544).
  - Method: moon-lucky's affine LK + tile shift field on bilinear-interpolated G. Then each raw pixel is mapped through the inverse
    transform (the affine exactly, the field by two fixed-point steps) and dropped into its own colour plane as a square of side
    pixfrac x scale, with area-overlap weights. Empty output pixels are filled by normalised convolution (sigma 1.5). At 2x pixfrac 0.6,
    10 frames leave 3 % of R/B pixels empty (20 frames: 0.08 %); 1.5x pixfrac 0.7 leaves 0.3 %. About 5 s per drizzle in Node.
  - `limbSharpness` fails on a 2x grid ("no usable limb rays": its +-1 px derivative and fixed windows assume native pixels), so
    every stack was measured at a common 2x with the windows scaled. Upsampling alone reads a little sharper (DNG stack 2.68 native,
    2.52 at 1.5x, 2.43 at 2x), so compare only at one scale. Limb FWHM in native px / sky noise x1e5, at 2x:

    | top 10 | before BXT | after BXT (+NXT) |
    |---|---|---|
    | DNG, Lanczos (moon-lucky) | 2.41 / 12.3 | 1.39 / 12.2 |
    | DNG, drizzle 2x pf 0.6 | 2.34 / 18.2 | 1.07 / 18.1 |
    | raw, bilinear debayer + Lanczos | 3.95 / 56.6 | - |
    | raw, Bayer drizzle 2x pf 0.6 | 3.12 / 147 | 1.20-1.22 / 117 |
    | raw, Bayer drizzle 2x, top 20 | 3.75 / 105 | - |

    The raw drizzle gains 0.8 px over the raw debayer stack but stays behind DxO's sharpened frames before BXT. After BXT (lunar mode,
    diameter = FWHM x scale: 6.24 px at 2x) the limb number mostly reflects the BXT diameter, so the 1:1 view decided.
  - At 1:1 on the 2x grid, the raw drizzle has the crispest, roundest small craters and no DeepPRIME texture. The DNG drizzle has crisp
    rims but blocky, streaky artefacts, and the DNG Lanczos stack is softer and blotchy. Downsampled to native, the raw drizzle still
    shows finer craterlets. The cost is grain. NXT 0.6 on linear data before or after BXT looked the same; a non-linear NXT 0.30 on
    the finish cleans the grain without losing detail (0.45 starts to soften). 1.5x pixfrac 0.7 is softer than 2x. Kept:
    `~/Desktop/moon_2026-12-20/10_raw_bayer_drizzle2x_top10_BXT_NXT30.png` (3600 px; BXT 6.24 / 1.0, LHE r256 0.25, NXT 0.30) and the
    command's `~/Desktop/moon_2026-12-20/lucky_drizzle/moon_final.png` (BXT 6.26).
  - Why it works: 3.3 um pixels at f/9 undersample (Nyquist ~2.5 um at 550 nm), and the Bayer grid samples R and B at 2x the pixel
    pitch. The moon's drift (~11 px/s) dithers the frames, which fills in what demosaicing interpolates. Drizzling the DNGs (already
    demosaiced) gains nothing at 1.5x (2.55 vs Lanczos 2.47) and little at 2x.
  - **Lateral colour fringe (found by the user, 2026-12-21): the raws keep the lens's lateral chromatic aberration, DxO's DNGs do
    not.** The first raw drizzles (hand-made and the command's first run) had a green-cyan rim on the upper-left limb (10-11 o'clock)
    and a magenta-red rim on the right limb, and red/cyan crater edges near the terminator; the DNG stack has none of it. Per frame,
    affine LK of interpolated R (and B) onto G, each scaled by its disc level: R sits 0.25-1.44 px off G, with scale -5.6e-4 to -9e-4,
    and the shift grows with the disc's distance from the frame centre (frame 42, disc 1800 px off centre: 1.44 px; frame 69, 900 px
    off: 0.25-0.52 px). That is magnification about the optical axis, not a Bayer phase error. B is within 0.37 px (scale ~-1e-4).
    Registering on G alone drops R and B where G was, so the stack kept R 0.7 camera px off G.
  - Fix (`colourAffines`, now default; `--no-colour-align` to compare): each frame's R and B affine to its own G goes into the drizzle
    mapping (raw colour pixel -> where G saw it -> registration), so nothing is resampled twice. A colour more than 3 px or 5e-3
    off, or poorly correlated, is left unaligned with a warning. Stack offset to G in 2x-grid px, scratch test on the command's
    crops: R (1.41, 0.36) -> (0.09, -0.10), B (0.61, 0.18) -> (0.23, 0.11); the cyan rim went, a faint violet edge at saturation x4
    stays (B residual / B's wider PSF, which no shift can fix). The command logs and reports the stack's remaining colour offset
    (`stack.colourOffset`, camera px, warning above 0.2).
  - Command rerun with it (201 s): per-frame R 0.52-1.27 px, B 0.03-0.37 px; stack offset to G R (0.015, -0.045), B (0.079, 0.04)
    camera px (was R ~0.7). At 1:1 the cyan rim at 11 o'clock and the red/cyan terminator crater edges are gone, the magenta right
    limb is much weaker; a thin violet edge shows only at saturation x3. Kept: `lucky_drizzle/moon_final.png`; the first run is in
    `lucky_drizzle/before_colour_align/`.
  - **Limb measure made steady (2026-12-21).** It read 3.07-3.26 camera px when the identical G plane of the 2x stack was moved by
    one pixel (194-248 rays), so the colour-aligned rerun, centred 1 px differently, read 3.25 vs 3.13 and gave BXT diameter 6.51
    instead of 6.26. The 20-80 % width moved as much (no derivative involved), and denser rays made it worse, so it was not noise
    in each ray but which stretch of limb was used. Cause: a ray counted only if every 1 deg bin within +-3 deg held a circle
    point, so each limb mountain or crater (an outlier to the circle) also dropped ~7 deg of good limb round it; which outliers fell
    in or out changed with a 1 px shift, and seeing varies along the limb. Fix in `limbSharpness`: the usable limb is the arcs of
    circle points joined across gaps under 3 deg (less 3 deg at each end), with rays every 0.1 deg (was 0.5). Spread under 1 px
    shifts: stack FWHM 0.245 -> 0.053 camera px (20-80 % 0.214 -> 0.020), raw frame 0.072 -> 0.023; ~1500 rays instead of 200-300;
    same time (0.2 s per raw frame, 0.8 s on the 3600 px stack). Single frames now read the whole lit limb, which moved them by up
    to +-0.5 px (frame 42 4.48 -> 4.97, 69 3.85 -> 4.18); the top 10 swapped 69 for 63. A smoothed LSF (sigma 0.25 grid px) only
    took the noise-raised peak down (+0.13 px) and was left out. Tests: synthetic gibbous disc with 12 limb mountains (rays kept,
    shift spread < 0.02 px). Command rerun (201 s): stack limb 3.14 camera px (6.29 grid = BXT diameter), colour offset R (0.03, -0.04)
    B (0.08, 0.05) camera px; at 1:1 as sharp as the first run and without its fringe. Kept: `lucky_drizzle/moon_final.png`.
- **Recovered High Res set (2026-12-21).** The card, erased in camera, held 60 Tripod High Res shots, `_C200510`-`_C200569`
  (19:39:49-19:47:26, all 560 mm f/9 1/320 ISO 800). 510-539 were focused by hand; 540-569 are the run the 28 DNGs came from,
  and 540/541 had never been imported. Each shot has a `.ORF` composite (RGGB Bayer, 10400 x 7792, 16-bit uncompressed, 63 MB, on
  a half-pixel grid), the `.ORI` first frame and a JPEG (8160 x 6120). They were restored from the exFAT folder entries of a `dd`
  image (the files were contiguous; the 28 recovered ORIs matched the imported ones byte for byte). The recovered
  files and both runs were trashed at the user's request on 2026-12-21; the sheets `cmp_recovered_{detail,disc}.png` in
  `~/Desktop/moon_2026-12-20/` were kept, and Lightroom still has the 28 imported ORIs.
  - **First frames, all 60** (`moon-lucky --drizzle 2 --top 10`, 199 s): limb FWHM 3.72-5.60 camera px.
    - The hand-focused set had the same median as the later set (4.24 vs 4.26) but no sharp tail: best 3.85 vs 3.72, quarter 4.15 vs 4.01.
    - Only 510 made the top 10 (510 540 541 544 555 560 562 563 565 567).
    - The stack read 3.15 camera px against 3.14 for the 28-frame top 10, and the two are indistinguishable at 1:1.
    - More frames from the same few minutes do not help when frames 11-20 are already 4.07-4.15 (compare the top-20 row in the
      table above).
  - **The composites lose badly** (`moon-lucky --drizzle 1 --raw-scale 2 --pixfrac 1 --size 3600 --top 10`, 316 s):
    - Per frame, limb FWHM ran 4.70-12.04 camera px (median about 5.9). Local field rms was 0.45-1.75 camera px (first frames:
      0.32-0.50).
    - The stack of 10 read 5.20 camera px (10.4 on its grid, so BXT stopped at its 8 px limit).
    - At 1:1 it is soft, with horizontal streaks and stepped limb edges.
    - Cause: Tripod High Res does not align its 8 sensor-shifted exposures, and the moon drifts about 11 px/s across a fixed tripod
      while they are taken.
    - For the moon, shoot raw bursts with High Res off. Handheld High Res, which aligns its frames, was tried on one shot only
      (see "Handheld High Res, 2026-11-25" below).
    - The user meant to shoot Handheld High Res (because the moon moves). Every moon ORF says otherwise: exiftool
      `Olympus:StackedImage` "Tripod high resolution" (raw `8 8`), 10400 x 7792, ImageStabilization Off. Real Handheld High Res
      shots (2026-11-25 `_B250469/471/474`) read "Hand-held high resolution" (`11 12`), 8180 x 6132 (50 MP), IS "On, S-IS Auto".
      The user is sure the High Res menu was set to Handheld. The same body (same serial) did shoot Handheld that afternoon:
      `_C200507/508` (16:40) were 39.45 MB composites, Handheld size, against 63 MB for Tripod. So the mode changed between 16:41
      and 19:39 without the user noticing. OM System's OM-3 manual: choosing tripod High Res sets S-IS Off and handheld sets S-IS
      Auto. Whether turning IS off switches High Res to tripod (the reverse) is unconfirmed; a custom mode recall is another
      candidate. Check the tag on a test frame before a session.
  - On the half-pixel composite the limb measure found no rays: its windows assume sensor pixels. Hence `--raw-scale`
    (`drizzleScales`).
  - Crops are now reused only when their `.json` sidecar names the same input, since crop numbers follow the input list.
- **`limbSharpness` read sparse planes as sharp; fixed 2026-12-21.**
  - It aligned each ray on that ray's own 50 % crossing. In a sparsely sampled plane (a drizzle of few frames, one sample
    per output pixel) the crossing lands on the large single-sample jumps at the edge, and the averaged edge comes out steep.
  - Before the fix, same 10 frames, Bayer drizzle 2x pf 0.6:
    - Half the G sites alone read 1.99 / 2.25 camera px; both halves together read 3.16.
    - A 3-frame drizzle of the 11-25 High Res raws read 0.86, which is impossible.
    - Added Gaussian noise (up to 20x the sky noise) moved the reading under 0.02: sample density, not noise.
  - **Fix:** each ray's 50 % crossing now comes from a copy blurred by 2 camera px (`gaussBlur(G, 2 x scale)`); the edge
    profile is still read from the plane itself. Test: a synthetic disc sampled once per pixel at +-1 px scatter against the
    same disc averaged over 16 samples per pixel (`limbSharpness: a sparsely sampled disc reads as wide...`). Before
    1.89 vs 3.99; with a 1 px blur 3.45 vs 4.00; with 2 px 3.74 vs 4.02 (3 px: 3.80 vs 4.03, so 2 px is close enough).
  - After the fix, 12-20, same 10 frames: half the G sites 3.86 / 3.92 against 3.82 for all G. The 3-frame 11-25 raw stack
    reads 3.49 camera px.
  - **Readings before 2026-12-21 run low:** about 0.2 camera px on single frames (12-20 best frame 3.72 -> 3.94) and up to
    0.7 on dense drizzles (12-20 top-10 stack 3.14 -> 3.82). Compare numbers only within one era. The ranking order did not
    change (the same 10 frames were picked). The top-20 row in the drizzle table was read with the old measure.
  - The finish takes BXT's diameter from this reading: the 12-20 drizzle now gets 7.65 grid px (was 6.29). At 1:1 the two
    finishes look the same (`~/Desktop/moon_2026-12-20/cmp_limbfix_{detail,limb}.png`, run in `limbfix/`).
- **Luminance drizzle from every raw pixel does not help on this rig (2026-12-21).**
  - `moon-lucky --luminance all` scales R and B to G per frame (`colourGains`: R 2.04, B 1.94), drizzles every raw pixel into
    one plane, and lays the Bayer drizzle's colour under it (`lumCombine`).
  - Limb FWHM (fixed measure) on the same 10 frames and registration, in camera px:

    | Pixels | Limb FWHM |
    |---|---|
    | All G | 3.82 |
    | G + B | 4.00 |
    | G + R | 4.15 |
    | All pixels | 4.18 |
    | Blue only | 4.26 |
    | Red only | 4.72 |

    Red is much softer than green and blue slightly, most likely focused differently through the 100-400 + 1.4x
    teleconverter (unverified). The per-frame affine colour alignment moves R and B onto G; it cannot sharpen them.
  - The grain did not drop either: sky noise 2.48e-4 against 2.30e-4 for G alone. R and B collect half G's light, so the gain
    of 2 doubles their noise.
  - At 1:1 (`~/Desktop/moon_2026-12-20/cmp_lum_{detail,limb}.png`) the variants are indistinguishable after the finish.
    BXT gets a larger diameter on the softer luminance and evens it out.
  - Keep the Bayer drizzle on this lens. `--luminance` stays for a lens with matched colour focus; `green` is its control.
- **Handheld High Res, 2026-11-25 (one shot, 400 mm, no teleconverter).** The three Handheld High Res `.ORF`s are RGGB raws
  of 8180 x 6132 (`--raw-scale 1.567`).
  - Single-frame limb FWHM, interpolated G, sensor px:

    | Shot | Settings | Limb FWHM |
    |---|---|---|
    | `_B250471` | f/8, ISO 3200 | 3.15 |
    | `_B250469` | f/8, ISO 8000 | 3.59 |
    | `_B250474` | f/22 | 4.46 (diffraction) |

    None of them clipped.
  - DxO's DeepPRIME DNG of `_B250471` (8160 x 6120) was finished by `moon-lucky --top 1 --size 2400 --lhe-radius 200` (BXT
    diameter 3.72 on its own grid with the fixed measure, 2.36 sensor px; 3.53 before). Output: `~/Desktop/moon_2026-11-25/hr_dng/`.
  - Fair limb FWHM in arcsec (3.34 um pixels):
    - this single shot: 4.34"
    - the 12-20 10-frame drizzle at 560 mm: 4.63"
    - The disc radii (16.27' and 16.40') confirm the plate scales.
  - A single Handheld High Res shot is as sharp as the 12-20 stack, but near full moon flat lighting hides crater relief.
    Tycho and Copernicus show rays, not the small craters the 12-20 terminator light reveals
    (`~/Desktop/moon_2026-11-25/cmp_{disc,craters}_matched.png`).
  - Two shots with one much softer are not worth stacking: the 3-frame raw drizzle reads 3.49 camera px with the fixed
    measure, softer than the single DxO DNG.
- Normalised Lanczos-3 is exact at whole- and half-pixel offsets but shifts by -0.020 px at a quarter pixel (first moment of the six
  weights): negligible for stacking, but it is why the warp tests use half-pixel shifts.

## SPCC curves for colour masters (2026-11-20)
- Deterministic prep loads SPCC filter / QE / white-reference curves BY NAME from PixInsight's databases (`library/filters.xspd`, `library/white-references.xspd`) via `agents/ops/spcc-profile.mjs`. The old bundled `scripts/spcc-curves.mjs` (Astronomik Deep Sky + IMX571) is only a fallback for that default mono profile when the database can't be read.
- Mono: equipment.json `spcc` (config `spcc` overrides). Colour master (`files.RGB`): config `spcc` is required. Use `Canon Full Spectrum` for IR-modified (full-spectrum) Canons and `Canon EOS <model>` for stock ones. QE is `Ideal QE curve` because DSLR/OSC curves already include the sensor.
- Prep writes the resolved curves + names to `<run>/prep/spcc-curves.json`; the agent's `run_spcc` tool reuses them, so a manual re-run matches the camera.

## Core guard for nebulae (2026-11-20)
- The prep RGB stretch runs `stretchWithCoreGuard` for EVERY broadband class (it used to be galaxies only). Non-galaxy classes (`coreGuardSettings`) skip the galaxy-nucleus colour candidates and use `core_burn.rel_contrast_hard`, defaulting to 0.22 (the finish core-contrast gate's default). The plain Seti stretch is kept when it passes; otherwise seti+hdr, seti+hdr strong, MAS drc 0.6/0.85 are tried, ranked by white-clip <= 5 %, then relContrast.
- Why: M42 (Canon 10D, emission_nebula) got a plain Seti stretch and the agent could only clamp a flat bright core. With the guard (BXT/NXT/SXT working): seti+hdr strong, white 0.0 % (plain 11.9 %), but relC only 0.044. The guard prevents clipping; it cannot create structure. (An earlier 0.154 was measured while SXT was silently failing, i.e. WITH the Trapezium stars inside the core, so ignore it.)
- M42 from 300 s DSLR subs: the central ~120 px is SATURATED in the data (G 51 %, B 59 % of pixels within 90 % of max; R 6 %), so it renders as a white/pink blob whatever the stretch; HDRMT (5-7 layers, lum mask 0.5) sharpens the surroundings only. Real fixes: short subs (10-30 s) blended into the core, or rebuild core luminance from R (not yet implemented).
- MAS after SPCC washes the M42 core (17-21 % white, pink-white haze); don't force `profileOverrides.stretch.method = "mas"` for bright nebula cores.
- A `recovered` run status (no passing finish) means the exported image is unverified: check the prep core-guard log lines first when a core looks blown.


## Sensor-clipped core: relC advisory (2026-11-23, M42 Canon 10D)
- The M42 rerun (c7aa4fea) never called finish: every core-guard stretch gives relC 0.018-0.044 against the 0.22 hard gate, so the agent spent its retry and stopped. Not a regression: prep from run-1-era code gives the same 0.044, and switching off the reflection lift changes nothing. The unclipped shoulder of the core is flat too (HDR compression), not just the clipped plateau. Run 1's 0.286 came from agent behaviour that later runs don't reproduce; the memory curve gives 0.04 on today's prep.
- `agents/ops/clipped-core.mjs`: at the start of broadband prep, scan the INPUT master(s) (files.RGB, else R/G/B). Use pixels >= 0.92 x the per-channel top-300 level (robust to hot pixels above the plateau) and take the largest 4-connected blob. If it is >= 1000 px, `applyClippedCoreToBrief` sets `core_burn.rel_contrast_blocking=false` plus `rel_advisory_reason` on a COPY of the brief's profile, and records `brief.sensorClippedCore`. giga-run re-saves brief.json and adds a "Sensor-clipped core" note to the agent's opening message.
- Scan the master, not the processed view: column-pattern removal, BXT, SPCC and NXT break the plateau up (M42 view just before SXT: 51 px; master: 3008 px).
- Calibration (largest blob in the linear master): M42 3008; Pleiades 171, NGC2024 169, M17 118, M31 72, Crescent 56, M8/M20 47 (saturated stars only).
- White-burn, desaturated, struct and halo core gates stay blocking. The JS and Rust gates print the reason instead of "structured core". Opt out with `config.prep.clippedCoreCheck: false`. `--base-run` warm starts skip prep, so they don't get the flag.

## Reflection lift must not lift noise (2026-11-23, NGC2024 Canon 10D)
- The user preferred the 21 Nov NGC2024 (made before the lift existed) to today's rerun: "more blue, but at the cost of considerable graininess which seems overstretched". Cause: `liftReflection` added (gain-1) x each pixel's OWN sky-subtracted value, with a weight computed from that same noisy pixel, so noise was doubled with the signal. In the final image, Alnitak's glow grain went 0.034 -> 0.056 (7x7 high-pass std of L); with the lift off it was 0.035.
- Fix: build a 3 px Gaussian-smoothed copy (`Convolution`, `smoothSigma`) and take both the weight and the added light from it. Prep-only A/B, stretched prep view, brightness / grain:

  | Region | Lift off | Old lift | New lift |
  |---|---|---|---|
  | NGC 2023 | 0.249 / 0.0075 | 0.327 / 0.0128 | 0.331 / 0.0062 |
  | Alnitak glow | 0.129 / 0.0052 | 0.143 / 0.0100 | 0.147 / 0.0050 |
  | Trifid blue lobe | 0.203 / 0.0063 | 0.247 / 0.0142 | 0.260 / 0.0059 |

  The new lift keeps the brightening at no grain cost.
- PJSR on V8: `UndoFlag_NoSwapFile` is undefined in the watcher. Clone with plain `beginProcess()` + `image.assign()` (see image-mgmt.mjs).

## shell_detail_enhance is band-pass; detail push is the boundary (2026-11-23, NGC7000_2 / NGC2024)
- Grain at each step of NGC7000_2 run c665eea5, faint dust (7x7 high-pass std of L): prep 0.0050 -> tone curve 0.0172 (x3.4: its slope is ~3 exactly at the dust level 0.15) -> shell_detail 1.0/0.5 0.0287 -> 1.5/0.8 0.0364 -> NXT 0.3 / colour 0.95 0.0305. NXT and its colour denoise REDUCED grain and blotching, so they are not the cause.
- Cause: the detail layer was ($T - blur(sigma)), which includes single-pixel noise. The prompt always asked for a 1.5/0.8 push and said "keep whichever is stronger". The tool's "gradient improvement" is pixel-scale Sobel energy, so noise raised it (+280%) and the push always looked best.
- Fix: detail = fine-smoothed(`fine_sigma`, default 1.5 px) - blur(sigma), at both scales. The prompt now treats the push as the boundary and picks the winner by structure vs grain at 1:1, and the tool output says the gradient % is not a target.
- Same input (variant_02), faint dust, grain / band structure (3x3 mean - 17x17 mean):

  | Version | Grain | Band structure |
  |---|---|---|
  | Input | 0.0172 | 0.0104 |
  | Old 1.0 | 0.0288 | 0.0176 |
  | Old 1.5 | 0.0365 | 0.0224 |
  | New 1.0 | 0.0187 | 0.0142 |
  | New 1.5 | 0.0197 | 0.0168 |

  The new push gives +62 % structure for +15 % grain; the old one gave +115 % for +112 %. Tool-reported gradient: old +141 % / +280 %, new +20 % / +35 %.
- Still open: steep tone curves amplify faint-dust noise (x3.4 here). The curve is the agent's per-image choice, made to pass tonal_presence >= 3.

## No denoise after the star blend (2026-11-23, Veil run 928ea181)
- The agent ran `run_nxt` three times on the starred composition: the brightest star's core (star layer 0.89) became a soft grey blob (0.61); critic "stars look pasted on, synthetic". NXT smears star cores.
- `run_nxt` now REFUSES a view that holds blended stars (`brief._starsBlended`, set by `star_protected_blend`; follows `clone_image`, `restore_from_clone`, `save_variant`/`load_variant` (`params.starsBlended`), cleared by `close_image` or restoring a pre-star clone). The prompt puts the final NXT on the STARLESS composition right before the blend; a late denoise = restore the pre-star checkpoint, NXT, re-blend. The masked-galaxy path (M31/M33) now denoises before stars too.
- Veil black point (same runs): `adjust_levels` shadows 0.10 / midtones 0.33 (memory from NGC6992) took the sky 0.125 -> 0.056 but the mid filaments 0.174 -> 0.152; the user's preferred Nov 21 version kept them at 0.178 ("lost a lot of brightness from nebula filaments"). Prefer shadows <= 0.09. A blocking filament floor (final vs prep in the [P93,P99.5] band; preferred 1.11, dim 0.89/0.93) was tried and dropped: the agent repaired it with steep masked lift curves and blew the filaments to white (ea74e3b3, critic 4.8). The agent memory entries were corrected instead.

## RC-Astro failures are no longer silent (2026-11-20)
- An unlicensed BXT/NXT/SXT prints "*** Error: A license is required to use this software" and `executeOn()` returns FALSE without throwing; prep used to continue with the step skipped.
- `agents/ops/rc-astro.mjs`: `checkRcAstro(ctx)` runs BXT/NXT/SXT on a 256 px synthetic star field at the start of `runDeterministicPrep` (both broadband and narrowband, ~2 s) and throws with each tool's console message; `rcExec(viewExpr, label)` is the checked execute used at every prep RC call site (throws "<tool> on <view> failed").
- Agent tools already used `execOrThrow` (tools/shared.mjs PJSR_PRELUDE) for run_bxt/run_nxt; `run_sxt` checks only the bridge status.


## Bright-star halos (2026-11-20, M42 Canon 10D)
- Cause: SXT puts a bright star's real diffuse glow (here ~60 px around iota Ori; full-spectrum camera, no IR/UV-cut, so blue/UV focuses off) into the star layer, and `stretch_stars` 0.20 x 5 lifted it ~1000x into a 228 px cyan disc.
- Measured on the linear M42 star layer (halo = radius with azimuthal-mean L > 0.05; faint = star pixels L 0.15-0.5): 0.20x5 228 px / 17804; 0.25x4 96 px / 3387; 0.25x3 64 px / 1504; 0.30x3 44 px / 801. User chose 0.25x4 as the default for all classes; `resolveStarStretch()` in tools.mjs enforces it (profile can override).
- Remaining: the halo colour is still cyan (optical, not stellar); desaturating low-luminance star-layer pixels is a possible follow-up.

### Halo-aware star stretch + starless ring fill (2026-11-23, NGC2024 Alnitak, run 97032a17)
- Check the raws first: the linear master clipped only Alnitak's core (flat top ~950 px, r ~17 px). The final showed L >= 0.8 out to r=38: the pipeline more than doubled it.
- Two causes, measured layer by layer: (1) `stretch_stars` 0.25 x 4 lifted the real optical halo (linear 0.078 of white at r=30, 0.015 at r=60) to 0.83 / 0.57; the star layer alone was white to r=34. (2) SXT left a ring in the STARLESS layer (bright annulus r 45-60, cyan rim); the agent's masked lifts turned it into a flat grey disc (0.54) of r ~65.
- Fix (`agents/ops/bright-star-halo.mjs`): weight from the linear star luminance blurred sigma 25 px relative to the brightest pixel (normal saturated star ~1%, Alnitak 18%, next star 3.3%), core ramp 0.025-0.10, spread sigma 40 x2. `stretch_stars` blends a 2-pass stretch through it (same white point, never brighter; `halo_aware:false` or profile `stars.halo_aware:false` to opt out). Prep fills the starless footprint (W ramp 0.15-0.40) from its surroundings by normalized convolution (sigma 50) while linear, skipping a sensor-clipped core bbox + 100 px (M42 Trapezium nebula); opt out `config.prep.brightStarFill:false`.
- A weight confined to the core (no spread) left a bright ring at r 45-60 where the full stretch took over again.
- Result with the same agent curves: r(L >= 0.8) 38 -> 5 px; stars > 250 px from Alnitak unchanged (max diff 0.0045); two faint stars inside the halo 6-11% dimmer.

### Refinement after the Pleiades (2026-11-23, M45 run 7ffae97f, critic: "flat, smooth halo discs ... artificial ring-fill")
- M45 has six medium-halo stars (blur score 0.05-0.11; Alcyone 0.113). The blur-spread weight diluted them to W 0.2-0.6, so their halos kept most of the 4-pass stretch -> bright glow discs from the STAR layer. Now: circular grey dilation (60 px, on a 4x-downsampled grid in script; MorphologicalTransformation ignores `structureSize` without a way table, grows 1 px per pass, max 10 passes) + sigma 20 soften.
- A 2-pass MTF inside a wider footprint left a dark moat at r 60-90 on Alnitak with the faint 4-pass tail brighter outside: any curve switch rings where the faint tail still differs. Inside the footprint the star layer now gets ln(1+a x)/ln(1+a), a = 0.2 x the value whose slope at 0 equals ((1-m)/m)^n (~100 for 0.25 x 4): monotone, faint end close to the full stretch, halo levels compressed.
- SXT leaves a ring only around the very biggest stars (Alnitak 0.18, Alcyone 0.113 clear ring; 0.076 faint smudge; Merope 0.058 clean nebula). The fill has its own core ramp 0.08-0.11 + 50 px dilation and keeps the starless high-pass below 4 px (flat fill looked plastic). Merope's nebula is no longer touched.

## Frame-filling galaxy: flat disc / missing dust lanes (2026-11-20, M31 Seestar S50 Pro)
- Agentic run 856cb982 delivered a flat M31: deepest dust-lane dip 0.014 vs 0.140 in the user's own `m31_final`
  (Workflow.pdf, made WITHOUT RC tools). Causes: (1) the prep Seti stretch (galaxy target 0.08 + core guard) put the
  whole disc at 0.10-0.30; (2) the agent's only multi_scale_enhance variant was discarded (ringing advisory / gates)
  and its HDRMT failed highlight texture, so the export had no local contrast; (3) finish never passed
  (core-burn vs outer-zone/arm-saturation gates pulled in opposite directions); recovered variant exported.
- Validated replica of the user's Workflow.pdf steps 6-7 on the prep's linear starless (scratch script m31-wf.mjs):
  GHS pass 1 D=4 b=8 HP=0.88 SP=linear sky lum; GHS pass 2 D=1.5 b=4 HP=0.85 SP=outer-disc lum (transect r~420 px);
  masks from starless lum: galaxy (sky+0.03..+0.08, conv 12), disc (0.30..0.40, conv 15), core (0.62..0.85, conv 22,
  M32 cut out); HDRMT 8 layers toLightness+preserveHue+lum mask via core mask; LHE 80/0.30/1.8 then 180/0.12/1.5
  (Bit12) via disc mask; K S-curve [[0,0],[0.45,0.42],[0.75,0.70],[1,1]] + S [[0,0],[0.5,0.7],[1,1]] via galaxy
  mask; stars MTF 0.25x4 screen; black point to sky 0.12. Result: lane dip 0.104, local contrast 0.025 (ref 0.023),
  core 0.77 with structure, more resolved detail than the reference (BXT/NXT). Colour still a little olive-grey vs
  the reference's cream/brown.
- Core mask too tight (0.82..0.92, mean 0.002) + HDRMT 7 left a visible ring around the nucleus — widen it to the
  bulge (mean ~0.02), as Workflow.pdf 7c warns.
- Colour fix for the olive cast (2026-11-21): the cast is already in the two-pass GHS output (outer/faint bands R/G ~0.98,
  B/G ~0.90, i.e. green excess) and the galaxy-mask saturation curve amplifies it plus the faint-band colour noise
  (chroma 0.58 vs ref 0.22). On the stretched starless, BEFORE masks: SCNR green AverageNeutral amount 0.4
  (preserveLightness) + chroma blur (RGB conv sigma 4, rescaled to the unblurred luminance: blur*Ls/Lb); then the
  galaxy-mask S curve [[0,0],[0.5,0.76],[1,1]]; star layer S curve [[0,0],[0.3,0.6],[1,1]] before the screen.
  Band ratios then match the reference (outer R/G 1.11 B/G 0.89 vs 1.09/0.95; disc 1.07/0.92 vs 1.09/0.93; lanes
  1.12/0.88 vs 1.17/0.94): cream disc, brown lanes, blue outer arms, neutral sky. SCNR 0.8 overshoots to magenta
  (faint R/G 1.17, B/G 1.05) because the halo is nearly grey.
- Built into the pipeline (2026-11-21, branch feat/masked-galaxy-finish): prep `stretch.method: "ghs2"` + agent tool
  `masked_galaxy_finish` (see SKILL.md "Frame-filling galaxies"). Generic replacements for the test's hard-coded
  geometry: pass-2 SP = sky after pass 1 + 0.04 (M31: 0.1783 vs the hand-placed transect point 0.1784); the M32 cut-out
  is a soft circle of 1.5 core radii around the nucleus (core radius = first azimuthal-mean radius below core_lo; M31
  288 px, core mask mean 0.018 vs 0.020 hand-cut). Live chain (ghs2 -> prep NXT 0.25 -> tool defaults -> stars MTF
  0.25x4 + S curve -> sky 0.12 -> NXT 0.30): 0 blocking finish-gate failures; without the final NXT bgNoise 0.026 fails
  the 0.022 gate (0.035 without the prep NXT either).
- First full agentic run with ghs2 + masked_galaxy_finish (run eb61588b, 2026-11-21, sonnet/medium): 50 turns, 505 s,
  finish passed first time (run 856cb982: rejected, recovered variant exported). Agent: tool defaults, then a push
  (LHE 80/0.42 + 180/0.17), black point 0.10, NXT 0.30, stars 0.25x4, star_protected_blend. Export: deepest lane dip
  0.119 (856cb982 0.014, user m31_final 0.140), local contrast 0.0220 (ref 0.0227), sky 0.124. One gate failure on
  the way: WHITE NUCLEUS (sat 0.029 < 0.04) — the GHS lift bleaches the nucleus; fixed by an S curve
  [[0,0],[0.05,0.15],[0.3,0.55],[1,1]] through MGF_core (now in the prompt). Colour a touch warmer/less blue than the
  reference (outer R/G 1.11 B/G 0.86 vs 1.09/0.95). Critic 7.0/10: core soft/flat, halo dark at the edge, M32/M110
  bright.
- True colour for M31 (2026-11-21): the SPCC'd linear data (Average Spiral Galaxy white ref, same as the user's
  workflow; sky from background-only pixels — the plain median includes the galaxy and turns the faint band green)
  gives R/G, B/G outer 1.035/0.903, disc 1.073/0.924, inner 1.103/0.888, core 1.108/0.881: the outer disc is a touch
  BLUER than the core. Both the per-channel-GHS pipeline (outer 0.86 vs core 0.98) and the user's m31_final (0.95 vs
  1.01) invert that: per-channel stretching bleaches the core; SCNR on yellow light removes part of it as "green" and
  turns the disc orange; the saturation curve amplifies the turn. Fix: GHS on luminance with RGB scaled by Lnew/Lold
  (ghs2.colour 'luminance', now default), SCNR 0, S curve [[0,0],[0.5,0.6],[1,1]] (0.76 over-saturated the bulge:
  inner 1.19/0.80). Result L2: outer 1.017/0.935, disc 1.056/0.920, core 1.096/0.890 — warm bulge, cream disc,
  blue-white outer arms; lane dip 0.090; 0 blocking finish-gate failures. Lanes read grey-brown rather than rust.
- Richer colour toward the user's Ha reference look (2026-11-21, ~/Desktop/M31.png: saturated, brown inner lanes,
  blue-lavender outer disc, pale-yellow bulge, near-white M32/M110; pink HII is Ha, not reproducible from RGB).
  Colour stage in masked_galaxy_finish, all on luminance-normalised ratios (luminance unchanged):
  * local colour contrast x2 (pixel ratio sigma 2 vs sigma 25): blue clouds and lane edges stand out;
  * global x1.6 vs the galaxy mean ratio (M31 [1.036, 0.997, 0.926]): bluer outer disc — but it also pushed the bulge
    orange (inner R/G 1.28) and the faint halo green, hence core_saturation 0.45 and halo-band SCNR 0.8;
  * lane_warmth 0.5: brown tint by lane depth (lanes measured R/G 1.03 vs disc 1.08 — contrast alone made them grey);
  * satellites: "brighter than a sigma-60 blur" caught the whole disc edge even before LHE (mask mean 0.11-0.13);
    peak detection (local max over +-88 px, >= 0.20 above a 160 px ring median: M32 0.47, M110 0.55, NGC 206 0.13
    excluded) gives mean 0.013; saturation 0.3 there turns M32 from orange-brown to neutral cream.
  K5 (defaults): outer B/G 0.922, inner 1.155/0.842, lane 1.105/0.874; lane dip 0.089; 0 blocking gate failures.
- Agentic run dfeb4a46 (2026-11-21, new colour defaults, 100 turns / 1219 s): the agent overrode the recipe (LHE
  80/0.55/2.2 + 180/0.22/1.7, colour_contrast_global 2.0) and stacked continuous_clamp, shell_detail_enhance, three
  run_nxt passes (incl. a masked 0.6) and a core graft via blend_regions. Gates passed after 9 batteries, but: lane dip
  0.151 (> reference 0.140), local contrast 0.032, inner R/G 1.21 B/G 0.79 (orange wash), chroma mottling, a seam
  round the nucleus; critic 5.8 (run eb61588b, which kept to the recipe: 7.0). Guardrails added (see SKILL.md).
- Agentic run 8241ad05 (2026-11-21, with guardrails): 61 turns / 911 s, caps applied (LHE 0.55 -> 0.42), no withheld
  tools, one NXT per view; fixed the DETAIL LOST VS PREP gate (1.430 < 1.450) by re-running masked_galaxy_finish with
  a gentler second LHE (180/0.08). Export: lane dip 0.109, local contrast 0.0219, inner R/G 1.16 B/G 0.84; critic 7.0
  (5.8 without guardrails). The agent still added a desaturating S curve [[0,0],[0.4,0.3],[1,0.6]] (not covered by the
  caps); the inner disc stays a little orange — next lever is core_saturation / saturation_curve defaults.
- M33 test (2026-11-21, Canon Full Spectrum DSLR, 3518x2344, galaxy ~1/3 of the width; no agent): prep ghs2 +
  masked_galaxy_finish defaults + stars + sky 0.12 + NXT 0.30. Old agentic M33_giga failed SUBJECT TOO DIM (0.202) and
  TONAL PRESENCE (2.46x). With the M31 ghs2 defaults (D1 4, b1 8) the galaxy is transformed (blue arms, pink HII incl.
  NGC 604, warm core) but sky grain fails the noise gate: bgNoise 0.041 at NXT 0.30, 0.037 at 0.35, 0.029 at 0.50 —
  denoise cannot fix it; the sky pass lifts this DSLR's noise floor too far. D1 3 b1 6: noise passes, separation 2.84x
  (< 3x); D1 2.5 b1 4: too dim + white core. D1 3 b1 6 + D2 2.5 (stronger disc pass): 0 blocking gate failures.
  Lesson: the sky pass (D1/b1) must follow the data's noise; set stretch.ghs2 per target (M33: {D1:3,b1:6,D2:2.5}).
  Masks are absolute: M33 disc mask mean 0.051, core 0.008 (core radius ~250 px) — still worked, but relative mask
  thresholds would carry over better.
- Agentic M33 run 158f2dc9 (2026-11-21, recipe on, ghs2 {D1 3, b1 6, D2 2.5}): 105 turns, no passing finish, recovered
  fallback exported — over-saturated cyan/orange arms, bloated stars (passes the backtest battery, but looks garish).
  The agent rebuilt the withheld lifts with run_curves through its own masks (outer-disc RGB lift: burnt core 26 -> 40
  blocks; S raise through MGF_gal), chased the UNDER-SATURATED ARMS floor (arm sat 0.071), and hit the 12-window limit
  because the tool's MGF_* masks counted. Fixed: masked-mode run_curves guard, saturation floors advisory in masked
  mode, MGF_* excluded from the window count. The no-agent chain (M33/masked-test) remained the better image.
- Agentic M33 run 1a1e827c (with the curves guard): natural colour, no masked lifts (one refused), but grey/dim stars
  and no passing finish (DETAIL LOST VS PREP 1.617 < 1.782, 5 rejections; the final whole-image NXT smooths the
  0.7-3 px knots — sky-only NXT through inverted MGF_gal is the untested fix). Stars: rolloff [[0.65,0.65],[1,0.81]]
  (= the prompt's knee-0.65 formula) + star_protected_blend 0.40-0.45, lowered after a "CLIPPING max=0.98" warning.
  Re-screening an MTF 0.25x4 + S star layer at 0.8 onto the export: FWHM 9.0 -> 5.7 px, coloured stars, 0 blocking
  failures. Guard added: blend >= 0.8, star-layer top >= 0.92; verified through the wrapped handlers (refusal, 0.95
  rolloff passes integrity, 0.45 raised to 0.8, FWHM 5.6 px, 0 blocking failures).
- Same dim stars on emission/SNR runs (2026-11-21): M17 21dc51c2 rolloff [[0.65,0.65],[1,0.81]] + blend 0.7 with
  core 0.5/0.7, min_frac 0.05 (below the emission defaults 0.55/0.75/0.1); Veil d95e5db4 capped the "reduced" layer at
  0.70 and won with it. The starBgContrast gate passed both (10.7x, 9.4x): it measures ratio to the sky, not grey cores.
  Re-blending M17's own star layer (rolloff undone, top 0.95) at the profile defaults gave crisp white cores on the
  nebula and the field, no bloat. The cap and the weak strength are the cause; core thresholds are not floored (M33
  lowers them deliberately for the core gates). Guards generalised to every broadband run (agents/ops/star-guards.mjs) and the
  prompt's rolloff changed to knee 0.80 / slope 0.70 (top 0.94).
- Core-burn gate counted star cores (2026-11-21): measureCoreContrast takes the "core" as every pixel in the top 40%
  of the range, frame-wide. On M17 (subject 0.6% of the frame, ~260 stars/Mpx) 84% of those pixels were stars, so
  brighter star cores failed WHITE BURN / DESATURATED (re-blend 0.95: white 0.308, sat 0.080; 0.8/top 0.92: sat 0.096)
  — the reason the agent dimmed the stars. The colour clauses (coreSat, coreWhiteFraction) now skip compact pixels
  (< 3 of the 4 points at +-12 px above shellLo), in PJSR and native (`coreColourPixels` reported). M17 re-blends:
  sat 0.27-0.33, pass. Unchanged verdicts on M42 (sat 0.181 -> 0.195), NGC281, Veil, M33, M31 (77-93% extended).
  Registry backtest not run here (approved files are not on this machine).
- M17 rerun fe6a7319 with the guards: star layer top 0.94, blend 0.8 at the emission defaults (0.95 also tried),
  first finish passed all blocking gates incl. core texture; starBgContrast 10.7x -> 12.5x, FWHM 5.5 px unchanged.
  The agent still adds soft_glow 0.08 at the end, which softens the stars a little. Critic 5.8 (composition, dark sky).
- Veil rerun b775abd4 with the guards: star layer top 0.93, blend 0.8, starBgContrast 9.4x -> 12.3x, FWHM 9.3 -> 6.7 px,
  critic 5.8 -> 6.3. But the agent skipped LHE and the saturation curve, ran SCNR 0.3 (greyed the teal OIII) and three
  NXT passes for the noise gate: duller filaments than d95e5db4. Best image: d95e5db4 variant_07 (starless, LHE +
  S 0.3->0.55) + the rerun's star layer at 0.8 + NXT 0.3 x2 (bgNoise 0.019), 0 blocking failures
  (Veil/agentic/NGC6960_Veil_combined). SCNR is now refused on supernova_remnant / planetary_nebula.
- NGC2024 run 2046e669 (drizzle 1x master, critic 6.8): faint vertical streaks in the sky. Not drizzle: both masters
  carry the same fixed column pattern (column std / pixel noise R/G/B 0.30/0.23/0.21 plain, 0.22/0.18/0.16 drizzle in
  a sky patch; noise alone ~0.08 there). Undithered DSLR column pattern noise, stacked into the same columns. Prep now
  removes it (column-pattern.mjs); the other Canon masters measure 0.11-0.25 too.
- NGC2024 rerun 3c0cdcf9 with the removal: prep 0.23/0.19/0.15 -> REMOVED; in the FINAL sky patch the column ratio fell
  0.24/0.19/0.16 -> 0.10/0.10/0.09 (floor ~0.08), critic no longer flags streaks (6.8), all blocking gates pass.
  Very faint lines remain at 1:1 (pattern likely varies along the column; a single per-column offset cannot catch it).
- M17 crushed sky (6d2594ac): RGB curve [0.09->0.065] + adjust_levels shadows 0.03 took the sky 0.10 -> 0.048 (final p10
  0.040, median 0.059). Rebuilt from variant_03 with a toe curve [[0,0],[0.1,0.072],[0.25,0.30],[0.55,0.63],[0.85,0.88],[1,1]]
  and no clip, then the same saturation / stars 0.8 / glow / NXT: final p10 0.064, median 0.081, all blocking gates pass
  (M17/agentic/M17_giga_sky). Sky ~0.08 fails tonal_presence (2.85x); luminance masks barely cover this small nebula, so a
  masked subject lift does not buy more. Agent memory updated (type emission_nebula M17 recipe; universal black-point rule).
- M17 rerun 7ff34369 with the updated memory: toe curve applied verbatim, sky p10 0.063 / median 0.082 (= the rebuild).
  But check_tonal_presence read 2.38x pre-star and the agent lifted the nebula twice (core 0.61 -> 0.79) to 3.19x: core
  near-white, magenta cast, critic 5.6, 91 turns / 4.0M tokens. The star blend alone adds 0.35-0.8x; the tool and prompt
  now say to blend first at 2.3-3x.
- M17 rerun e55c7a51 with both fixes: toe curve, pre-star 2.38x -> blended stars first (no subject lift), dropped the
  soft glow when it cost separation (2.99x), finished 3.10x. Sky p10 0.062 / median 0.080, core 0.56 (7ff34369: 0.78),
  critic 6.0 (best agent M17), 44 turns / 1.9M tokens (7ff34369: 91 / 4.0M).
- M45 Pleiades 04b4f815 (Canon full-spectrum, FastIntegration master, reflection_nebula): passed, critic 6.0, but the
  nebula is cyan (linear after SPCC R:G:B 0.49:0.86:1.00, hue ~195 deg; Pleiades reflection is usually ~210-220 deg).
  It is set by prep/SPCC, not the agent (prep base 190 deg, final 194 deg). Multiplying the Canon Full Spectrum curves by
  a broadband filter (Optolong L-Pro, IDAS LPS-D2/P2, Baader Neodymium, generic UV/IR cut) changes the SPCC result by
  <= 1 deg: SPCC normalises on the stars, so the filter assumption is not the lever (PI's Canon Full Spectrum curves
  already stop near 690 nm). Fix used: in bluish pixels only, G -= 0.20 * w * max(0, G - sky), w = clamp(2*(B-R)/B)
  -> hue 212 deg, field stars unchanged, all gates pass (Pleiades/agentic/M45_giga_blue). Bottom-right corner glow =
  uncompensated amp glow (user).
  Automated in prep (reflection-blue.mjs, linear after SPCC): an image-wide 3-sigma median read 202 deg (faint outskirts);
  weighting to > 10 sigma reads the visible nebula (199). The first PixelMath weight used raw values and did almost
  nothing (linear sky pedestal dominates B and R): the weight must use sky-subtracted values.
- M45 corner glow = stray light, not amp glow: per calibrated light the bottom-right excess fell 103 -> 15 ADU over
  23:42-00:28 (darks subtracted unscaled; the master dark's amp glow is top-right). Likely moonset / eyepiece leak.
  ABE/GC cannot follow it (half-width ~300 px; degree capped for dust fields). Fix: template = mean(5 early debayered
  lights) - mean(4 late), x16 average + 7x7 median + blur + upsample; fitted to the master's BR-vs-other-corners profile
  per channel (s 0.85-0.97; a whole-frame plane+template fit gave negative G/B scales) and subtracted: 55 -> ~0 ADU.
  Rerun e38c58c5 on the fixed master: prep hue 194 -> 212, final 206 deg (agent SCNR 0.3 + saturation), glow gone,
  gates pass, critic 5.8 (over-saturated / crunchy nebula, dust shadow from flats remains).
- M45 #2 (2026-11-24, Canon 10D 543 mm Newtonian-style spikes, 19 x 300 s ISO400, drizzle 1x autocrop):
  - Diffraction spikes (4 arms at ~22/112 deg, up to ~250 px on the brightest stars) need no special handling: SXT puts
    them in the star layer, they come back intact, no step at the halo-aware footprint edge, no starless remnants. The
    split/parallel spike lines and rainbow fringing are in the master (spike angle varies between subs), not the pipeline.
  - Edge glow: the red-dominant right edge (R +10 %, G/B +4 % of sky, ~280 px wide, strongest at the corners) and a
    ~1 % warm left edge are invisible linear, but the stretch + saturation turned them into a brick-red band (run
    aadc0c4e, critic 5.8). The gradient agent's GC + sky plane cannot follow a band that narrow and its colour score
    blamed the nebula. Fix on the master (scratch m45-glowfix.mjs): 32 px blocks, 25th percentile per channel; exclude
    nebula blocks (B/med - R/med > 0.015, dilated 3) and stars as ISOLATED outliers vs the 5x5 block median (rejecting
    vs the smooth model also rejects the glow itself); normalized-convolution model sigma 3 blocks, sigma 12/30 fallback
    inside the masked nebula; subtract model - p5 pedestal. Edges flat to +-1 %, nebula blocks unchanged. Rerun
    14f2dd81: critic 7.2 (best M45), only a thin reddish sliver in the last ~70 px on the right (the block grid is
    too coarse for the steepest part of the ramp).
  - Second pass (scratch m45-edgefine.mjs) on the outer 192 px of the right edge only: 4 px columns x 64 px row
    bands, 25th percentile minus a reference strip 192-256 px in on the same rows, smoothed along y (and 3-tap across
    columns), subtract the positive excess with a 48 px taper. Residual R 2-3 % -> within +-0.3 %. Rerun 82040106:
    no red band at the edge, critic 7.0 (agent variance vs 7.2); the remaining critic points are look choices
    (near-black background with no brown dust, grey-blue nebula, streaky spikes from the data).
- M45 #2 without the hand fix (2026-11-30, GraXpert): on the UNFIXED master GraXpert BGE took the right-edge glow
  9.9 -> 1.6 % (R) with the nebula kept (G/B signal 0.99-1.01 of the hand-fixed master); GC + per-channel ABE left
  9.2 %. Offered as an agent tool only, the gradient agent never tried it (run e002aaa4: GC + sky plane, memory said
  ABE hurts M45; the colour score cannot see an edge band) -> red stripe back, critic 6.3. With Phase 1.5a (automatic
  GraXpert on a measured edge band, signal guard) run 76608838: stripe gone, finish colour score 0.0166 (e002aaa4
  0.0618), critic 6.3 for look choices (mottled reddish "dust", milky vivid blue, median 0.110) and a faint right-edge
  tint; the hand-fixed run 82040106 stays best (7.0). Every Canon 10D master with edge glow can skip the scratch
  m45-glowfix/edgefine passes now; check the edge reading in the log (Phase 1.5a).
  With the brightness band from the approved 82040106 (sky 0.0622-0.0791), run ee6c283a on the UNFIXED master:
  auto GraXpert 9.9 -> 1.6 %, agent finished at sky 0.0732 (inside the band, no nudge, the sky_level gate never
  fired; the band was in its gate table), critic 7.0 = the hand-fixed best with no manual steps. 9 run windows closed.
- NGC884/869 Double Cluster (2026-11-24, same Canon 10D 543 mm, 14 x 300 s ISO400, drizzle 1x autocrop, 3081 px wide):
  - The same right-edge amp glow, weaker (R +2 %, G/B +1 % of sky, wider ramp): m45-edgefine.mjs with EW 384 alone
    flattened it to +-0.4 %; no block-model pass (a dense star field / unresolved cluster light would bias a 96 px
    sky model). Check every Canon 10D master's edges before running (cheap: 4 px column strips vs an inner strip).
  - targetName "NGC884" -> star_cluster_open (no SXT, stars are the subject). Run 70605e3d: 103 s, all gates pass,
    critic 6.3 (crushed background median 0.060, faint stars slightly hard-edged, cluster tonal presence 3.14 / 3).
  - Post-fix that helped: soften faint stars by blending a sigma 0.8 px blur with weight 0.6*(1 - min(1, L/0.5)),
    then a shadow curves lift [[0,0],[0.04,0.06],[0.08,0.14],[0.20,0.32],[0.50,0.64],[1,1]] -> median 0.102; the
    faint Milky Way star field appears, bright members and red supergiants unchanged. The lifted sky reads warm.
  - Raw XISF readers: take width/offset from each master's header (autocrop widths differ: M45 3078, NGC884 3081);
    a wrong stride renders every star as a short colour-fringed diagonal streak.
- M8/M20 (8e51e505 -> da90f2b9, Canon drizzle): faint stars were 49% orange/yellow, 11% white (peak sat 0.35):
  stretch_stars clipped one background value (Image.median() = lowest channel) so R/G pedestals (0.0036/0.0008/0)
  were stretched into every faint star. Per-channel clip: 41% orange/yellow, 15% white, 19% blue, sat 0.29; the rest
  is largely real reddening toward Sagittarius. Trifid blue lobe was right in hue (206 deg) but faint (0.174 above
  sky vs red 0.298): prep now lifts bluish nebula x2 on the starless linear image for emission fields -> 0.341.
  Target name "M8" alone classifies as mixed_field; "M8_Lagoon_Nebula" gives emission_nebula.

## Seestar dual-band emission nebula: brown Heart (2026-11-22, IC1805 Seestar S50 Pro, LP filter)
- SPCC with PI's `Seestar-LP-R/G/B` curves works; the linear nebula is a clean Ha red (R:G:B ~1:0.45:0.35) but only
  20-55 ADU over a ~3400 ADU sky, so the stretched nebula sits just 0.03-0.06 above the sky.
- Low-coverage edges: WBPP's `_autocrop` master kept a ~135 px noisy band (right, top). Without `files.autoCropBorder`
  prep did not trim it; the edge noise (a) pushed subject P90 saturation to 0.97 so the agent abandoned RGB curves, and
  (b) was mistaken for 10k "bluish nebula" pixels by the reflection lift (x2). With the trim: 132/138 px removed, lift
  correctly skipped (10 px).
- Brown colour: the agent brightened with masked L (Lab lightness) curves, which hold chroma fixed, so the Heart went
  1:0.80:0.75. It was steered there by the step-metric line "nucleus saturation 0.233 (band 0.04-0.22)", which printed
  the galaxy nucleus band for every class. Fixed: the band is printed only for classes with `core_preservation`
  nucleus limits (`nucleusSatPart`), and a raising L curve gets an advisory to lift colour subjects with RGB curves
  (`lightnessCurveNote`).

### Provenance moved out of tool descriptions (2026-11-23)
- Dust gate (`measure_dust_coverage`): calibrated on NGC 7023 iter03 (good) vs the giga output (bad).
- `masked_galaxy_finish`: validated on M31 (lane depth x7, colour matched to the user reference).
- `lift_faint_halo`: user-approved on PACMAN ("really perfect"). `compress_outer_haze`: user-approved on the NGC6992 Veil ("haze75"; the lifted fog was "way too much").
- `measure_psf_field`: a full-resolution scan aborted PixInsight on a 60 MP channel, hence stride 2 above 30 MP and never automatic in prep.
- `check_tonal_presence`: the star blend adds ~0.35-0.8x separation (measured on M17).
- `dynamic_narrowband_blend`: weights green by f=(OIII*Ha)^(1-OIII*Ha).

## Two-panel DSLR widefield mosaic from linear masters (2026-11-24, Sgr/Sct 70D 21 mm + Aquila 30D 17 mm)
The command is `astro-tools widefield` (2026-12-22, SKILL.md "Widefield mosaic"); it matches per channel, as approved on 2026-12-05.
- **Tiles:** each linear master (plate-solved) gets GradientCorrection + per-channel ABE degree 1 first (lum tilt Sgr 0.117 -> 0.001, Aquila 0.152 -> 0.012).
- **Reprojection:** one gnomonic canvas at 60"/px, centred on the union of the footprints and aligned to the galactic plane (l increases left), 5671x3732; per-pixel source coordinates from a 16 px grid of `celestialToImage`, bilinear sampling. ImageSolver re-solves the result first try (centre within 0.03 deg of the projection centre).
- **Matching:** per-channel least squares on 32 px block medians in the overlap (3-sigma clipped), Sgr mapped onto the deeper Aquila; slopes R 5.5 / G 2.8 / B 2.3, the two cameras' colour response differs a lot. The offset from the darkest 30% overlap blocks was the same as the all-block one here.
- **The seam came from noise, not level:** v1 (feather 150 px, inverse-variance weights 13:1 in Aquila's favour) showed a hard grain/brightness seam where Aquila ends (critic 4.0). v2: NXT 0.75 on the shallow linear Sgr tile first (block noise ratio 1.04, weights 1.09:1) and a 700 px feather -> seam invisible on the linear STF and the final.
- **Irregular outline:** 35% of the canvas is empty. Zeros would skew the gradient fit, sky medians, noise gates and the background-floor gate, and `autoCropBorder` only trims whole empty rows/columns. Fill the empty area with per-channel sky level (25th pct of covered block medians) + matched Gaussian noise, run with `autoCropBorder: false`, then multiply the final by the saved coverage mask (1 px soft edge). The prep/agent made magenta/black blobs and a red spot INSIDE the fill (gone after re-blacking); the critic and the agent judge the filled image, so their border/blob flaws there are not real.
- Largest fully covered rectangle options (keeping the galactic centre costs height: 4341x2232 without it, 5237x854 with it) were offered; the user chose the full outline.

## HDR merge of a short-exposure master (2026-11-24, M42_2 Canon 10D: 30 x 300 s + 10 x 30 s ISO400)
- Calibrate both exposure groups in ONE WBPP run: darks per exposure (300 s and 30 s), shared flats/bias, a manual registration reference (one 300 s frame) and the same crop for both; the two `_autocrop` masters then share geometry (3071x2034) and the WCS centre.
- `files.RGBShort` -> `ensureHdrMaster` (agents/ops/hdr-merge.mjs) before prep: per channel, robust fit long = a*short + b on pixels from sky + 5 % of (clip - sky) up to 70 % of the long master's clip level (clip = top-300 level); weight = smoothstep 0.70..0.90 of max_c(long_c/clip_c) on a sigma 1.5 px blurred copy (one weight for all channels, so the core colour stays consistent); merge, then divide by the merged top-300 level. The long window is edited in place, so the astrometric solution survives.
- M42_2 result: a = 10.18 / 10.95 / 11.20 (exposure ratio 10), fit scatter 4-6 %, 7503 px (0.12 %) taken from the 30 s master, merged max 0.614 of the old scale -> 1.0. On the same relative log stretch the 300 s core is a white blob, the HDR core shows the Trapezium stars and the surrounding structure.
- Order: amp-glow edge fix on the LONG master first (the 30 s data only enters the core), then the merge. M42_2's right edge: R +8-10 %, G/B +3-4 % at the edge, still ~4 % at 160 px; m45-edgefine.mjs with EW 448 (reference strip 448-512 px in, outside the nebula) flattened top/bottom rows to +-0.5 %; the mid rows are left at the reference level because faint nebula sits in the reference strip.
- HDR core stretch: an HDR-merged master divides by the merged maximum, so the sky sits ~3000x below the core and every Seti/MAS candidate maps the core back to white (M42_2 prep: relC 0.013-0.036, white 9.9-39.4 %; agent run 9b031633 then failed white-burn 15.8-22.1 %, desaturated core, relC <= 0.105). New core-guard candidates when `files.RGBShort` is set (tried first): `asinhStretch` (luminance arcsinh, k solved so the sky median hits the target, RGB scaled by y(L)/L) at 1.0 / 0.7 x target, then 0.7 x + `maskedCoreHdrmt` (HDRMT through a 0.45-0.70 luminance core mask, layers 5x2 / 6x3 / 7x2).
- Measured on the M42_2 starless prep view: asinh white 0.0 % (relC 0.031 / 0.034), + HDRMT relC 0.038-0.039. relContrast is pixel-gradient / luminance in the top 40 % of the starless view, and the asinh-compressed core is smooth there; on the raw merged master WITH stars, asinh alone reads 0.20 (stars carry the gradient), so the 0.22 gate cannot be reached by any prep stretch of this core.
- Agent run 3727c605 on the asinh prep: the Trapezium and the surrounding core structure are visible for the first time (no white blob); still no passing finish: best relC 0.106 and burnt 50 px blocks at the Trapezium STARS after the star blend. The core renders as a saturated teal patch.
- M42_2 colour vs the old M42: the cyan look is in the DATA, not the agent. Nebula R:G:B in the raw linear masters (sky-subtracted, 600 px box around the core): old M42 (10 Nov 2005, ISO800, no flats, blue sky) 0.41-0.47 : 0.83 : 1; M42_2 (8 Oct, ISO400, flats) 0.34-0.38 : 0.79 : 1. SPCC multiplies R ~2, which puts the old data just on the red side of neutral and M42_2 just on the blue side; the prep base_rgb previews already show pink vs cyan. The reflection lift made it worse (121663 "bluish" px lifted x2 vs 9717 on the old M42); `prep.reflectionLift: false` changed little visibly. Finals: old R/B 1.4-2.0, M42_2 0.48-0.67.
- User-chosen M42_2 final (M42_2_final, from run 62bf445e, lift off): masked colour lift on the final, R x1.5, G x1.04, B x1.22 (B lift = pinker, R alone gave crimson; x2.0 R was too strong). Mask = blurred-L (sigma 6) nebula ramp (sky+0.02..+0.12) x (1 - bright core above 0.55..0.75) x (1 - star mask); star mask = high-pass L - blur6 L over 0.02..0.06, grown by a sigma 2.5 blur x3 (1.7 % of the frame). Without the star mask the brighter field stars turned orange-pink.
- HDR core advisory (2026-11-25, user decision): with `files.RGBShort` prep calls `applyHdrCoreToBrief` (clipped-core.mjs): `core_burn.rel_contrast_blocking=false` with an HDR reason, `brief.hdrMergedCore`, and an "HDR-merged core" note in the agent's opening message. Same treatment as a sensor-clipped core; white-burn / desaturated / cooked-core gates stay blocking. Opt out: `prep.hdrCoreAdvisory: false`.

## IC1396 Elephant's Trunk: crop, re-solve and star reduction (2026-11-25, Canon 30D, NP-101 547 mm, 30 x 302 s ISO1600)
- WBPP registration failed for every frame: the manual registration reference was still the M42 frame set for the M42_2 HDR calibration (WBPP keeps it between runs). Set it back to auto per target.
- The master was not plate-solved; ImageSolver with the known centre (RA 324.7459, Dec 57.4698) and 2.423"/px solved first try: 2.424"/px, centre 323.80 / 57.99 (this stack is framed ~0.7 deg from the original). No Canon 30D edge glow (+-2 %).
- Bottom-right violet glow removed by cropping the linear master (x 300-3200, y 0-1990) and re-solving: Crop drops the astrometric solution, so solve again with the old solution's celestial position of the new centre as the hint. HD 206267 moved by exactly the crop offset.
- Star reduction (feat: `star_protected_blend` `reduction` / profile `stars.reduction_gamma`): L' = L^g on a temporary copy of the stretched star layer, RGB x L'/L. Star prominence on the 2900x1990 finals (3x3 peaks above the local background by > 0.4 / pixels with L > 0.5):
  | Run | Star settings | peaks > 0.4 | px L > 0.5 | critic |
  |---|---|---|---|---|
  | 2 (1307f524) | 3 passes, blend 0.80 | 14837 | 43792 | 6.3 |
  | 3 (e8a7e48c) | 4 passes, blend 0.95, gamma 1.5 | 20338 | 70345 | 6.3 |
  | 4 (2432f0a7) | 3 passes, blend 0.80, gamma 2.0 | 6630 | 17231 | 6.4 |
  Gamma 1.5 alone lost to the stronger 4-pass stretch; combined with the gentler stretch/blend, gamma 2.0 cut bright-star pixels by 60 % vs run 2 and the nebula reads clearly. Remaining critic points: grain in the faint red, monochrome red palette, background close to black.

## Seestar mosaic-mode stack (2026-11-25, IC1805 Heart + Fishhead, Seestar S50 Pro, LP dual-band, 125 x 30 s)
- WBPP cannot stack a Seestar mosaic: it registers onto one auto-picked sub (2160x3840 canvas). The pointings spanned ~3.3 x 3.5 deg (49 positions, 1-4 subs each); 34/125 subs failed StarAlignment ("Unable to find an initial linear transformation") because they barely overlap the reference, and the master was mostly empty sky east of the Heart. Those 34 were NOT bad data: all 125 have 316-478 stars and FWHM 3.0-3.3 px, and all plate-solve. Seestar header RA/DEC is JNow (~0.5 deg off J2000 in RA here); fine as an ImageSolver hint.
- Custom mosaic (now `node scripts/astro-tools.mjs mosaic`, agents/ops/mosaic.mjs; the original scratch scripts were lost in a scratchpad cleanup on 2026-11-30 and recovered from the session transcript): Debayer the raw CFA subs (Auto = GRBG, VNG, no darks/flats, 11 s for 125); ImageSolver per sub (2.247"/px, header hint, ~2.5 s each, 125/125) and export a pixel->sky grid every 60 px; in Node, one TAN canvas (north up, east left, 2.5"/px, 6744x8563), a cubic canvas->frame polynomial per sub (fit rms <= 0.19 px), bilinear sampling, 12 px frame margin, two-pass 3-sigma clipped mean (~4.5 min).
- Sky normalisation: subtracting each sub's own median removes the nebula (a sub inside the Heart has sky + nebula as its median), so v1 showed almost no Heart. Overlap matching instead: per-sub sky plane in canvas coordinates fitted to (64 px block median - consensus over all overlapping subs), 15 rounds, mean plane re-centred to 0. Frames then agree to ~28 ADU16 per block and the seams vanish; the large-scale sky gradient (bright top, dark bottom) stays for the gradient agent.
- The faint dual-band Heart is invisible on a plain STF of the gradient-laden mosaic; an Ha-excess map R - (G+B)/2 (immune to neutral gradient) shows the Heart, Melotte 15, the Fishhead and the Soul's edge clearly.
- Crop: largest rectangle with >= 6 subs everywhere that holds the Heart + Fishhead: canvas x 1640-5000, y 2180-6030 (3360x3850, 2.33 x 2.67 deg, median ~40 subs). ImageSolver needs DATE-OBS on the Node-written XISF ("Missing observation time metadata"); with it, solved first try at 2.499"/px, centre within 0.0002 deg of the projection.

## NGC 7635 Bubble + M52 (2026-11-26, Canon EOS 30D, 546 mm, 2.42"/px, 6 x 300 s ISO1600, 2006)
- Config `~/AstroWork/bubble/bubble_agentic.json` (Canon Full Spectrum SPCC, sonnet agents). Framed crop of the WBPP autocrop master (left 650 px, top 120 px -> 2870x2223) to centre the Bubble + M52; trimming bottom/right would have pushed both further off-centre.
- PixInsight `Crop` DROPS the astrometric solution (hasAstrometricSolution false after cropping and on reopen). Re-solve: take the new centre from the original solution (`imageToCelestial`) as the ImageSolver hint, rewrite RA/DEC keywords, seed resolution 2.424"/px; solved first try.
- `profileOverrides.stretch.target_median` barely moved the delivered brightness: runs at 0.10 / 0.16 / 0.13 all exported at sky median 0.084-0.086, because the agent's later steps decide the final level. Run 2 (0.16) showed the whole Ha cloud only because that agent chose to lift it, and it overcooked (blown core, blotchy texture, magenta corners, critic 5.3, 120 turns / 9.4M tokens). Run 3 (0.13, headroom 0.12, hdr_amount 0.4, knee 0.30) kept the shell structure but the cloud was dark again (critic 6.0). Don't chase faint signal through the stretch target; finish deterministically.
- Masked Ha lift on the final (now `astro-tools.mjs masked-lift`): SXT on the non-linear final (stars + unscreen) -> starless + stars; mask = Gaussian-blurred (sigma 12) Ha excess R-(G+B)/2 of the starless, smoothstep from median+2 sd to +0.5 x (p99.5 - e0), times core protection 1 - smoothstep(0.45, 0.75, L); starless += mask x (mtf(0.30, x) - x); stars screened back. Brought the cloud back cleanly (mask > 0.5 on 2.6 % of the frame, sky median unchanged). Loosening the mask (k 0.8, sigma 20, narrow ramp) reached the faint outer filaments but painted a flat hazy "bag" around the complex: with 6 subs those filaments sit at the noise floor.
- Bridge gotchas: `File.directoryExists` is false for a path with a trailing slash, so `createDirectory` then throws "File exists"; `ImageWindow.open` on a missing file blocks the watcher behind a modal dialog (the user has to dismiss it). Check inputs exist in Node before sending the script.

## Masked Ha lift as an agent tool (2026-11-30)
- `masked_ha_lift` runs the validated NGC 7635 lift on an open starless view. On the Bubble starless layer it matches the file CLI exactly (max pixel difference 0).
- Mask coverage (% of frame above half weight) on the Bubble: defaults (k0 2, fr 0.5) 2.6 %; k0 1.5 / fr 0.3 4.0 %; k0 1 / fr 0.2 5.2 % (the halo-prone setting); k0 3 / fr 0.5 2.5 %. The default lift moves the sky medians by under 0.001.
- Coverage depends on how much of the frame the nebula fills, so the halo warning compares with the default recipe's coverage on the same image (1.75x), not a fixed percentage. Provisional: one image.
- Not yet tried by the agent in a full run.
- First agent run with the tool (Bubble, run ac0fa49e, sonnet/medium): the agent called it once with the defaults, early in generate_candidates (straight after shell_detail_enhance, before any colour work), then answered a TONAL PRESENCE gate failure with a midtone curve (0.20->0.30, 0.35->0.50). Result: the cloud around the Bubble became a pale, flat salmon blob, far stronger than the approved lift. Already right after the lift (before the curve) the region was a pale wash: on the dark, weakly red prep image, a per-channel mtf on faint pixels lifts all three channels and desaturates them. The user's approved lift was run on the FINISHED starless layer. Sky 0.082 (in band), critic 6.0 (it did not flag the wash).
- Fixes (2026-11-30): (1) placement: tool description and giga prompt make it the last tonal step on the finished starless composite (composition step 4b, after tone/saturation curves, before final NXT and stars, no curve after it); (2) the tool now lifts luminance and keeps colour ratios. Mean saturation inside the mask (S = (max-min)/max), defaults: agent's pre-lift image 0.374 -> 0.334 per-channel vs 0.374 -> 0.374 luminance; approved run-3 starless 0.439 -> 0.396 vs 0.439 -> 0.439. Channel medians identical between modes. The per-channel lift also desaturated the approved image by 10 %; the user approved that version, so the CLI default stays per-channel.
- Rerun with both fixes (Bubble, run cdf099b5, sonnet/medium): the agent ran the lift in compose after the tone and saturation curves, then NXT 0.28, then stars; only levels shadows 0.005-0.006 after it. Saturation inside the mask 0.457 -> 0.457, coverage 2.75 %. The cloud stays red and close to the approved lift (a little more saturated), no pale blob. Sky 0.078 (in band), critic 6.3 (5.8 and 6.0 for the two earlier runs today).

## measure_subject_detail read 0 on flat or noisy data (2026-11-30, IC1805 Seestar)
- Second IC1805 master (Seestar S50, LP, 30 s, WBPP drizzle 1x; run 9213693d) came out pale and dark (critic 6.3, faint outer Heart lost). The agent's first subject check read brightness 0.000 and contrast 0.0x ("SUBJECTS TOO DIM", hard fail), and it answered with a steep toe curve that crushed everything below ~0.1 into the sky; the curve took saturation P90 to 0.854 (> 0.85), so it then lowered saturation globally, and two NXT colour-separation passes cut the brightest-region saturation 0.53 -> 0.39.
- Cause: the strong-subject threshold is background median + 8 x 1.4826 x PIXEL MAD, compared with 32 px BLOCK medians, which average the noise away. Prep: median 0.100, pixel MAD 0.0074 -> threshold 0.188, brightest block 0.140, 0 of 7371 blocks over. After the curve the pixel MAD rose to 0.018 (the curve amplifies noise) and the threshold to 0.293 (brightest block 0.251): the bar rose with the stretch.
- Fix (PJSR + native texture.rs, identical, parity checked): when no block passes and there is no ROI, the threshold moves to the block scale: sky = darkest 10 % of block medians, block noise = 1.2533 x 1.4826 x pixel MAD / 32, subject = blocks > sky + 8 block-noise units (`subjectFallback: true`, NOTE in the text). IC1805 prep: 32 % of the frame is subject, brightness 0.103, contrast 1.05x (a first try, the brightest 10 % of blocks, only picked the knots). Images that read non-zero are unchanged (IC1805 final 0.369 / 5.3x, Bubble final 0.287 / 3.7x).
- With the fallback the subject_brightness and subject_contrast gates WARN instead of blocking (gate-contract `subjectGatesAdvisory(detail)`), and the tool text says ADVISORY, "do not crush the sky", instead of WILL FAIL GATE. Measured per image on purpose: the brief's subjectScale is a class default (every emission nebula and mixed field is 'field_filling', the Bubble and M42 included), and the block-scale subject share does not separate compact from frame-filling targets either (finals: Bubble 76 %, IC1396 75 %, NGC 7000 60 %, Veil 59 %, M45 53 %, Crescent 52 %, NGC 2024 52 %, M42 43 %). Even the user's preferred Nov 22 IC1805 reads 0.110 / 1.8x on the whole nebula, so the 0.25 / 3x gates are compact-subject gates.
- tonal_presence for emission nebulae is now 2.5x (profile `emission_nebula.tonal.min_separation`, PROVISIONAL, one approved image). Separation on the finals (2026-11-30): approved Bubble lift 2.70; agent finals IC1805 rerun 3.02, Bubble 3.02, IC1396 3.12, Crescent 3.13, IC1805 Nov 22 3.17, NGC 7000 3.26, NGC 2024 3.30, M42 3.32, Veil 3.78; M45 (reflection, approved) 4.39. Seven of nine emission/SNR finals sat just past 3.0: the agent pushed each run until it cleared the gate. The measurement and `check_tonal_presence` now take the class limit (`minSeparation`, JS and native), so the tool's SUBDUED verdict agrees with the finish gate (it said "need >3x" while the gate was configurable).
- IC1805 rerun with the subject fix (run f995434b): redder, more outer shell, critic 6.8 (from 6.3), but still darker than Nov 22 (sky 0.059, nudged to 0.074); the agent still opened with a steep toe curve (0.13 -> 0.25, 0.17 -> 0.45) and measured tonal 2.60x mid-run.

## Multi-night Canon 30D IC 1805 HaRGB (2026-11-30, batch preprocessing branch feat/colour-preprocessing)
- 3 colour nights (62 x 300 s) + 1 Hα night (22 x 450 s, CFA red), all NP-101 / 30D. A per-night footprint overlay (one plate-solved frame per night, drawn on the Seestar mosaic's Hα-excess map) showed the field loss came from the 2007 night being **rotated ~12°**, not from pointing offsets.
- The coverage crop's "% of max" is relative to the total frame count, so choosing the biggest night as the registration reference makes the whole reference field pass a 50 % rule. Pick the reference for framing, then set the threshold to the coverage you accept (0.2 = the full 2008 frame: 81 % at all 62 subs, 6 % at 2008 only).
- Full frame vs the 50 % crop: background noise 0.0185 -> 0.0129, critic 6.6 -> 6.8. The 2008-only edge strip (~60-100 px) is grainier with a purple tinge: trim it in the final framing.
- Hα injection 0.4 -> 0.3 barely changed the near-monochrome red palette: on full-spectrum Canon emission data the colour master is already Hα-dominated. Hue separation needs OIII data (e.g. Seestar dual-band G/B), not less Hα.
- Seestar S50 data as extra signal for a 30D/NP-101 stack is not worth it: fitted to the 30D master its noise is 8-15x higher (weights 0.5-2 %, < 1 % noise gain). Its dual-band "OIII" (G+B) on IC 1805 is mostly the Hβ echo of Hα (OIII/Hα ~0.23 on bright Hα); real OIII excess only on the Melotte 15 core, ~2 % of the 30D R signal. Boosting it x26 into the linear master (iteration 03) made a blue-white blown core with hard edges (critic 6.8 -> 6.0).
- Edge cleanup of a multi-night stack (finished image): build a feathered mask from the stacking coverage map, apply NXT + chroma smoothing through it, then level the low-coverage strips locally against the adjacent full-coverage sky (block medians, narrow feather) and desaturate single-night corners. Large-scale colour blobs in single-night corners do not respond to denoise: desaturate or trim them.

## M42 two-night Canon 10D (stock) + HDR core (2026-12-03, approved as target M42, run 1cb6d2dd + post)
Full 2005-11-09 frame with 2005-10-07 feathered in (the nights are rotated ~15 deg, common area only 60 %), 9 x 30 s
short master aligned to the blend for `files.RGBShort`; SPCC `Canon EOS 10D` curves (stock camera). Scripts in
`_reprocessing_output/m42/agentic_v02/post/`.
- **Clipped star cores get tinted.** The Trapezium is near-clipped even after the HDR merge (linear G,B ~0.95, R 0.77);
  colour calibration + saturation turned its core into a red/orange dot (critic flagged it in both runs; the agent
  could not fix it). Fix after the run: mask from the LINEAR master's max channel (0.45 -> 0.75, blurred 2.5 px,
  doubled), set each masked pixel to its max channel (white), 949 px. Now `astro-tools white-cores --from 0.45 --span 0.30`.
- **Stock-10D M42 reads cyan.** Weak Hα response leaves the outer glow cyan/teal (OIII + Hβ + reflection), which the
  critic called synthetic. Lowering `profileOverrides.saturation.max_p90` 0.75 -> 0.60 calmed it (p90 0.63 -> 0.55,
  critic 6.3 -> 6.8) but did not change the hue. Masked, luminance-preserving warm shift on the starless image
  (`warm.mjs`): mask = nebula (L 0.10-0.18) x not-core (L < 0.45-0.70) x cyan-ness, d = A*mask*(G-R): R += d,
  G -= 0.55d, B -= 0.10d, rescaled to the original Rec.709 L; A 0.8 chosen (0.6 lavender-grey, 1.0 magenta).
  **Exclude the Running Man** (NGC 1977, blue reflection) spatially: its B/G (1.15-1.23) overlaps M42's halo (1.08-1.12).
- `profileOverrides.stars.reduction_gamma: 1.0` does NOT stop the agent (its `reduction` input wins); the post
  re-split (SXT unscreen + star colour from the linear master) restores a natural star layer either way.
- sips previews of 16-bit PixInsight PNGs render darker than the earlier giga PNG previews (profile tagging): compare
  variants only through the same conversion, and check region medians before blaming a step.

## M45 three-night Canon 10D (2026-12-03, approved as target M45, run c7dc9482 + post)
2005-10-07 x18 (reference, landscape) + 2005-09-30 x11 (the Pleiades frames misfiled as M33 #42-52) + 2005-10-27 x16 (portrait,
rotated 90 deg): all three share 57 % of a frame, so the 3-night stack was feathered into a 2-landscape-night stack (M42/IC1396 recipe).
Scripts in `_reprocessing_output/m45/` (solve/, m45_blend.mjs, agentic_v02/post/).
- **Agent variance is large:** run 1 (critic 3.8) stacked HDRMT/LHE to a detail gain x6.8 (advisory max 2): posterised core, cut-out
  blocks. Run 2 with an IDENTICAL config scored 6.6. When a run overcooks a clean master, rerun before changing anything.
- **Clip level depends on the stack's scaling.** This blend's clipped star cores sit at ~0.037-0.043 linear, not near 1. Star colour from
  the linear master white-balances raw R=G=B clipped cores into ORANGE (R x2.35 for the 10D). Measure the clip level (probe the
  brightest star) and treat any pixel above it as white in both the star-colour chroma and the clipped-core mask: `astro-tools star-colour --clip <level>`
  and `white-cores --from 0.030 --span 0.006`.
- **Dust lift on old 10D data: don't.** A smoothed, soft-start lift of the faint signal (K e^2/(e+E1) on a sigma-10 blur) showed
  the reflection halo, but the user judged it a mess of the background; a hard-threshold version drew a contour ring and turned
  residual corner glow into red blotches. The brown IFN is at the noise floor in 18-45 x 300 s 10D stacks.

## NGC 6888 Crescent two-night Canon 10D (2026-12-03, approved as target NGC6888, run 2919728e + post)
2005-09-26 x16 ISO1600 + 2006-07-05 x12 ISO400 share 88 % of a frame (both portrait-mounted, ~175 deg apart): a plain shared-area stack
(coverageFraction 0.9) was enough. 2005-09-26's own ISO1600 bias is the 2005/Calibration/09_27_05 set that broke the M33 master flat; the
plan points that night's bias at 2005-09-30's. Even the stock 10D records the Hα shell and the OIII skin. Scripts in
`_reprocessing_output/crescent/agentic_v01/post/`; the steps are now `astro-tools star-colour --clip … --reduce 1.5` and
`white-cores --from 0.050 --span 0.008`.
- Critic 5.6 for a tiny subject in a dense Cygnus field; the fixes were post-run: sky neutralised (maroon cast R-G +0.007..+0.026),
  star colour from the linear master, **star reduction gamma 1.5 on the star layer** (luminance gamma, colour kept), and a centred
  3:2 crop (1500x1000). User picked the reduced version.
- Multi-night stacks normalised from different ISOs have no sharp clipped-core plateau (top 0.01 % from ~0.06 here); set the white-core
  threshold just below the 99.99th percentile.

## M8 + M20 single-night Canon 30D (2026-12-03, approved as target M8_M20, run 93340464 + post)
- Data: one 30D (full spectrum) night, 301 s subs, WBPP drizzle 1x autocrop master; spcc "Canon Full Spectrum", pixelScale 2.425, classification emission_nebula. The 2006 Canon 10D night (x8, ISO200, stock, no Ha, 68 % overlap) was left out: adding stock-camera frames to a full-spectrum stack would dilute the Ha.
- Agent run scored 7.0. Its flags (yellow/orange star mottling, mild colour gradient, crushed background) were all handled by the standard post recipe with no new tools: degree-2 sky fit (583 blocks, grey 0.0782), star colour 1.5, white cores (now `astro-tools sky-fit`, `star-colour`, `white-cores`).
- Clip level as for the Crescent (p9999 ~0.06): `star-colour --clip 0.055`, `white-cores --from 0.050 --span 0.008` (2 493 core px whitened).
- Composition: the nebulae sit at opposite edges of the APS-C frame; any crop loses one, so the full frame was approved.

## M31 multi-night Canon + Seestar (2026-12-03, approved as target M31, hand-finished, registry M31_2026-12-03)
- Stack: Canon 10D 2005-08-14 x39 ISO400 + 30D 2007-07-19 x4 ISO800 + 30D 2013-10-12 x21 ISO1600 (300 s), full 2013 frame. The Canon master showed banding: FourierDeband 2.1 (core, lineSigma 8, adaptive) on the master fixed it; per-sub deband did not help. LinearFit-blended with the user's Seestar WBPP master where it covers (`m31/masterRGB_m31_full_blend_fd_crop.xisf`).
- Agent runs (v01-v03) never passed the galaxy finish gates (all fallbacks), so the user hand-processed the stretch (`/Users/slord/m31.xisf`).
- Finish on top of the user's file: bulge/outer-disc colour matched to the Seestar export's ratios plus gentle L contrast (`m31/scripts/m31_colour.mjs`), then a light pink HII injection in the arms (`m31_ha30`). HDRMT on the bulge made a grey hole: use a masked bulge curve instead.
- The approved version is the HII one. For frame-filling galaxies with mixed-camera data, expect to finish by hand rather than through the agent.

## Veil West rerun as supernova_remnant (2026-12-03, approved, run 94ac6c8c + post; replaces e68412aa)
- Run e68412aa was auto-classified mixed_field ("Veil_West" was not in the classifier's name list) and applied SCNR 0.3 twice, leaving the OIII a pale blue-grey. Rerun with `"classification": "supernova_remnant"` (6e23ec3): no SCNR, critic 7.0 (was 6.8), teal clearly stronger, Ha deeper; the user preferred it.
- Without SCNR the agent's sky came out cyan (R-G down to -0.013, B-G up to +0.019, bluest at one edge); the degree-2 per-channel sky fit (`astro-tools sky-fit`) neutralised it to grey 0.0413. Expect a sky colour fix whenever SCNR is refused on full-spectrum DSLR data.
- Check for a run classified by name fallback: grep the brief for `"classification": "mixed_field"` on a named object, or `run_scnr` in trace.jsonl on an SNR/PN.

## Fast large-radius LHE (validated 2026-12-04, aurora 20 MP)
LHE r220 at full resolution took 58 s (Low Power Mode). Running LHE on a 1/4-size copy (radius/4, same bins/slope/amount), taking
the luminance gain (after/before) and resampling it back to full size, then multiplying, took 2.8 s. Difference vs the full LHE:
mean |diff| 0.0036, p99 0.017, visually identical in a 100% crop. Implemented as the default in the aurora helpers (o.lheFull for exact).

### Aurora from DxO DNGs: second method (2026-12-30, 35 frames of 10 May + 5 others, not yet judged by the user)
Replaces the December recipe below on the sample frames. Scripts and README: `~/Desktop/aurora_compare/new_method_2026-12-30/scripts/`
(Python + numpy; PixInsight only unpacks the DNG). Why December looked bad: BXT damaged stars, a blue white-balance lean plus
clipping towards grey made colours pastel/lavender, and the skyglow was never subtracted (the darkest sky is 24-56% of the brightest
aurora's level).
- One fixed white balance (4600 K through the DNG matrices) for all nights, not the camera's per-frame as-shot value.
- Find open sky, then subtract 0.82 x the skyglow per channel, measured in the darkest 0.5-4% of the sky. If aurora fills the frame,
  the darkest sky is aurora too and subtracting its colour turns the picture one hue: use 65% of the night's skyglow colour (done for
  10 May only). Foreground keeps a dim copy of itself, limited to where the sky map says it is near, or dark sky gets grey patches.
- Contrast comes from the frame's own median and 98th percentile; colour gain from its own 90th-percentile chroma, limited to 1-1.6.
- **Set the green/magenta tint BEFORE subtracting skyglow** (35 frames of 10 May): scale green so that the least green 10% of open-sky blocks has
  G/((R+B)/2) = 0.93, only ever taking green away, then a little blue back (gain^-0.25). Without it two thirds of the night went all green;
  doing it after the subtraction leaves dark sky green and bright rays yellow. Frames with magenta aurora are untouched. Skyglow factor now 0.82.
- User hint, not built yet: clouds in the shot are grey and show the natural tone. Careful: low clouds here are lit orange by the town.
- Level frames with houses by minus the `RollAngle` in the camera's ORF (exact on 10 May, up to 6.9 deg). No ground in the frame: leave the angle alone.
- Skip shots whose stars are blobs or streaks (user). `screen.py` scores star shape, colour and structure on the 3200 px preview inside each
  ORF (450 frames in under a minute, 8 at once); `stars.py` measures at full size. A frame where very few stars are found is usually out of focus
  (`_B113111`: discs 25 px wide), so look at it at 1:1. Only 37 of 198 frames of 2025-11-11 passed.
- Stars turned very blue (user saw it): 4600 K suits the aurora, not stars, and the colour gain made it worse. In a star mask the typical star's
  colour is subtracted, 40% of each star's own colour kept, and no colour gain applied.
- Lamps the sensor clipped go to warm white, otherwise they turn magenta.
- Open: `_5104362` keeps teal/blue edges; house walls can show dark red contour lines at 1:1; levelling costs houses that sit at the very bottom.

### Nightscape highlight shoulder and sky-only black point (aurora, 2026-12-04)
- A luminance-only stretch (scale RGB by one factor per pixel) keeps brightness in range but lets a saturated channel exceed 1;
  later saturation/LHE steps that truncate then flatten bright coloured glows (horizon aurora + light pollution) into a flat
  yellow-orange patch (9% of pixels >0.97 on one frame). Fix: keep the intermediate steps untruncated and apply a final
  max-channel shoulder `m=max(R,G,B); u=(m-k)/(1-k); y=k+(1-k)*u/(1+u)` for m>k (k=0.75), scaling RGB by y/m (hue kept) -> 0.2%.
- Black point / median from whole-frame percentiles is dragged down by dark foreground (trees, houses): the sky stays lifted and
  pale. Compute percentiles on sky pixels only (foreground mask pixels pushed to the top bin and dropped from the total).
  Cap b at ~0.75 x sky p10; 0.95 with a lower midtone target crushed the dark side of corona frames to black.
- Strongly saturated red (storm-level 630 nm aurora): a mean-luminance stretch puts pure red at ~3x its luminance, deep into
  the shoulder, so red curtains go flat with hard edges (3% of pixels >0.95). Use max-channel luminance for the stretch factor
  and the percentiles (mean*(1-mx)+max*mx, mx=1) -> 0%. Red still dominated and hid ray structure, so add a red-only tame after
  the stretch, before saturation/LHE: r=(R-max(G,B))/R, scale RGB by 1-0.45r and pull toward grey by 0.25r. Greens, orange and
  dark sky are untouched. Approved for 2025-11-11 with sat 1.15 and black-point cap 0.5 x sky p10.

## Milky Way Sgr/Sct widefield, stock Canon 70D (2026-12-05, approved, run fe38a5a9 + post)
- The 70D is STOCK. Run 1 used `Canon Full Spectrum` SPCC curves and came out with an overall brown cast. PI has no 70D curves; `"spcc": {"filterSet": "Canon EOS 60D"}` (same sensor generation) gave neutral star clouds with only the core and dust warm.
- The agent finished dim (median 0.063, critic 6.3 "dim, muted"). Post: degree-2 sky fit (sky blue at the top, B-G +0.022 -> grey 0.0455), blackbody star colour 1.5 from the linear gradient-cache master (`~/.pixinsight-mcp/gradient-cache/<hash>.xisf` = flattened linear, pre-SPCC: starcolour white-balances on stars so the pre-SPCC cast does not matter), then a hue-preserving lift: MTF on luminance to median 0.09 (m 0.387), RGB scaled by Lnew/L, pixels over 1 pulled back by scaling (`astro-tools lift --midtone 0.387 --with-stars`; without `--with-stars` the stars stay as they are). The user chose 0.09 over 0.075.
- These post steps are commands since 2026-12-22 (`astro-tools sky-fit`, `star-colour`, `lift`, `outline`, `green-cast`, `white-cores`; same pixels as the scripts they replace). `star-colour` finds the crop offset itself when the linear is larger than the processed image (brightest star-layer peaks vs linear G; Aquila found x=249 for a 247-250 px prep trim).
- Aquila (30D full spectrum, run 884e8889, approved 2026-12-05 after sky fit + star colour 1.5, no lift): Phase 1.5a flagged a left-edge glow (+4.7 %); GraXpert cut it to 1.8 % but dropped the extended signal to 0.23-0.30x and was undone. On 70-degree fields GraXpert treats the Milky Way as background: do not use it there.
- Vulpecula/Cygnus (30D full spectrum, 2011-08-26 first pointing, run a2678d80, approved 2026-12-05): stacked with the colour preprocessing tool (lens sets are excluded by its planner, so the one-set plan was written by hand; sets without flats needed a fix to skip the master flat). Blind plate solve (`astro-tools crop-solve`, no hints) took 20 s on the 72-degree field and measured 72.3"/px (the inventory's 77.9 is nominal). Same settings as the approved Aquila run; no edge glow, so GraXpert stayed off. Post = sky fit (sky was blue-teal), star colour 1.5, lift to 0.09, then olive removal.
- Olive/green cast in the diffuse glow off the Milky Way band (not in the darkest sky, so the sky fit misses it): `astro-tools green-cast` takes E = f*max(0, Gb-(Rb+Bb)/2) from a Gaussian-blurred copy (sigma 16) and applies G -0.285E, R/B +0.715E: Rec.709 luminance unchanged, red nebulae untouched (no green excess), and no magenta bias in the grain because the excess is measured on the blurred copy, not per pixel. f 0.8 cut blocks > 8 % green from 452 to 0 of 1590.
- Aquila + Cygnus mosaic (both 30D, same night, approved 2026-12-05, run 9effd00f plate carree; now `astro-tools widefield`): tiles = GC + per-channel ABE 1 + SPCC per tile. Even with ONE camera the two SPCC runs disagreed by ~20 % in blue (overlap slopes 0.66/0.66/0.81), so for same-camera tiles match per channel onto one tile instead of the cross-camera common gain. Blind solve works on the reprojected canvas (gnomonic and plate carree). Built in both projections. NAMING TRAP: the user's preferred curved-edge look is PLATE CARREE (galactic l,b -> x,y); GNOMONIC keeps a rectilinear lens frame's edges straight. The user first picked "gnomonic" thinking it was the curved one, then switched: plate carree version (run 9effd00f) is the approved one, gnomonic marked superseded. Show a picture of each projection when offering the choice, and default to plate carree for long strips (gnomonic stretches the ends ~1.7x at 112 deg). Same post as v3 (sky fit on covered blocks only, star colour 1.5, re-black, lift m 0.387).
- Three-panel Sgr/Sct (70D) + Aquila + Cygnus (30D) mosaic, approved 2026-12-05 (run 9504d532, plate carree 72"/px, 5324x2791; `astro-tools widefield` rebuilds it pixel for pixel from the three masters: panels CYG, AQL, SGR in that order, scale 72, reference AQL, pixelScale 72.3 / 72.1 / 40.8, SGR `Canon EOS 60D` with denoise 0.75 / 0.15): with the 70D on a common gain (v3 approach) its blue stayed ~25 % high (per-channel slopes 0.90/0.82/0.64) and the Sgr panel went violet with a sky step at the join; matching Sgr PER CHANNEL onto Aquila fixed both, and the user approved that. So for these widefield mosaics match every tile per channel onto one reference, cross-camera too: a consistent strip beats keeping each camera's SPCC. The common-gain build's star colour found only 256 star pixels (vs 6458 matched). Plate carree canvases solve blind; at 112 deg wide gnomonic was 7641x4052 vs plate carree 5324x2791.

## The critic: compare side by side, never score (2026-12-10, back-test, branch feat/recipe-tournament)
- Absolute scores ranked the user's M33 versions wrongly: the 0-10 critic gave close scores to versions the user clearly ranked apart, and the gates + score loop drove runs toward the safest image (see the agentic-galaxy notes above). Asking "which of these two looks better" matches the user.
- Rules that made it reliable: show both images (1500 px overview + an 800 px 1:1 crop at the same place, subject centre when prep measured one), judge every pair twice with the order swapped and call it a tie when the two orders disagree, keep the lower confidence when they agree, and ask for reasons without the letters A/B ("the chosen version", "the other version") so swapped answers merge.
- Back-test (`scripts/backtest-critic.mjs`, fixture `agents/calibration/critic-pairs.json`, report `~/.pixinsight-mcp/backtest/2026-12-10-run1/report.md`): the user's 8 known M33 preferences: Sonnet 8/8, Opus 8/8. Swap consistency over 10 random within-run pairs per set: Sonnet 94% M33 / 80% Rosette, Opus 100% / 93%. About 26k input and 800-870 output tokens per judge call; 66 calls took 3.9 min (Sonnet) and 4.7 min (Opus). Opus preferred the approved Rosette over 4 of 5 NBN versions (1 tie), naming the blue inner shell and NBN's gold/cyan palette and chroma noise.
- Caveat: `taste.md` was seeded from the same M33 preferences, so the 8 known pairs are not fully independent of the rubric; the consistency numbers are.

## Recipe tournament demos (2026-12-11, Opus critic, Sonnet agent)
- **M33** (Seestar, `~/AstroWork/NGC598/NGC598_tournament.json`, run 8b431dc9): prep ranked ghs3 > mas > seti (all medium; seti and mas leave M33 a dim smudge on black). Agent 29 turns; the finish check preferred its image to the quick finish (high). Finalists ranked C bolder > A > B; the user also picked C. Seen by eye: near-black sky (darker than the 0.15-0.18 the user chose before), a much thinner star field, a slightly painterly disc at 1:1.
- **IC1396** (Canon 30D, run 9beeeed0): prep ranked ghs3 > mas > seti but every verdict was LOW confidence (low wins still count); the quick finishes had heavy chroma grain. Agent 68 turns. Bolder C added burn_clip, so C fell back to gentler. Critic ranked A > C > B; the user picked A but found A and C "too far into the pink" with nebula/sky contrast that "looks really artificial", while showing far more structure than the approved IC1396 (42e5ccec). Takeaway: the data holds much more detail than earlier runs kept, and the tournament with a "vivid, high-contrast" taste overshoots on emission nebulae. Changes: the default C became "between" (50/50 of A and the winner's quick finish) and taste.md gained the user's emission-nebula line (deep crimson Hα, natural contrast).
- First prep runs found two bugs, both fixed: the quick-finish star layer failed the clipped-stars check (needs the documented soft roll-off) and a greedy JSON parser lost 2 of 6 Opus verdicts (unreadable answers now land in `critiques/unparsed/`).
- Start-up run pruning deletes old run folders; the 2026-12-09 M33 runs used by the critic back-test's consistency part were deleted by the first tournament run.

## Steering IC1396 (2026-12-11, run 235bd6ed, first live steers)
- "move slightly more towards orange and shrink the stars a bit" from A -> hue +5°, stars 70% (D, 18 s). Fainter stars, slightly warmer red.
- "keep all this detail but with A's colour" (R-ghs3 with A): an absolute colour-difference transfer (E) kept R-ghs3's grey sky and washed-out pink, because A is dim. Taking A's colour as proportions of its luminance and moving R-ghs3's sky median to A's (F) gives R-ghs3's structure in A's crimson on A's dark sky, but grainy: R-ghs3's quick-finish luminance itself is noisy. Smoothing A's colour (7x7 mean, H) changes little; the grain is in the detail image.
- "this is right but too dim, stretch it more" from A -> stretch +0.15 (I): A brighter and still smooth; the most useful of the night.
- "reduce the grain in the faint areas and the sky without softening the nebula's edges" from F -> agent route (G, 23 tool calls, ~10 min, Sonnet). The nebula is brighter and filled in, but there is still grain, and green chroma blotches appeared in the dark lanes; the finish never passed the gates. A noise steer needs a starting image that is not already noise-limited.

## Adaptive GHS round (2026-12-15 to 2026-12-23; replaced by "Stretches from the data" below)

The planner described here is gone (git history: `agents/llm/ghs-adaptive.mjs`); what it taught still holds.

Why: the fixed ghs3 numbers (the user's M33 D/b/HP, with SP2 and SP3 at the sky + 0.04 and + 0.015) won on M33 but were flagged for noise and clipped highlights on IC1805 (Canon 30D). The user judges GHS by eye, says the aim points depend on the image, and backs off when noise shows. So the tournament's ghs3 is now a round of the fixed recipe plus scene-aimed `ghs-faint` / `ghs-body` variants, with a noise brake, judged by the critic (SKILL.md "GHS round").

Lessons from building it:
- A GHS pass aimed above the sky darkens the sky (it trades shadow for contrast at SP): on an M33-like scene a body-aimed second pass took the sky from 0.07 to 0.047. Plan the passes together, and pick pass 1's sky aim so the FINAL sky lands at the target.
- The prep `headroom` (0.05 default, IC1805 0.12) is highlight headroom (seti keeps the top free), not a sky allowance.
- The noise brake needs a scale: σ × the product of the curves' slopes at the sky predicts the sky grain only up to a factor (the post-stretch NXT and the bgNoise metric's own scale). The fixed variant's measured bgNoise calibrates it per image. No earlier run keeps its linear starless image (the prep cache holds the combined RGB before gradient removal, SPCC and SXT), so offline calibration was not possible.
- Measuring noise as the MAD of the darkest 20 % of block means underestimates it about 2× (a cut-off tail), so use the median spread inside those blocks.
- Smoke check on the cached IC1805 combined RGB (gradient and stars still in): sky 0.0047, σ 4.7e-5, faint/body only 3 % above the sky, 85 % of blocks "signal". The bands only separate on the flattened starless image, so judge the round on a live run.
- **Live IC1805 30D prep (run 64d77ecc, 2026-12-15; stopped in prep because the `claude` CLI login had expired, so every critic call failed with "this login reached its time limit"; run `claude auth login`).**
  - The linear starless sky was 0.0157 with σ 2.1e-4, and the faint/body/bright levels only 2 / 3 / 25 % above it: a faint nebula on a raised background.
  - ghs-fixed: bgNoise 0.0379 (2.5 × the goal), all the structure but on a bright, grainy grey sky.
  - ghs-faint, without a black point: one pass, bgNoise 0.0013, the nebula almost invisible.
  - mas: bgNoise 0.0112, deep red on a dark sky, still the best by eye. seti: bgNoise 0.0044.
  - Lesson: GHS from 0 cannot separate a nebula that sits 2 % above the background level. Set a black point first, as seti does with its 5σ black point and a GHS user does with the shadow clip.
  - With the black point added (sky − 3σ, backing off as needed), the IC1805 plan under the calibrated brake ends with the nebula band at 0.136 over a 0.10 sky (was 0.107 over 0.105), at a predicted bgNoise of about 0.015.
  - Smoke check on the cached IC1805 RGB: the black-pointed plan matched the measured sky within 1.4 % and the faint level within 6 %.
  - `ghsApplyPasses` reports the IMAGE median after each pass, not the planner's darkest-20 % sky. Compare plans with `measureGhsScene` on the result instead.
- **IC1805 30D rerun with the black point (run 1f63f975, 2026-12-15, completed).**
  - Black point 0.0146 (the 5σ back-off).
  - ghs-faint: planned noise 0.0251, but measured bgNoise 0.0191 against a 0.015 goal. One retry softened the last pass (D 0.35 → 0.24) and gave 0.0167.
  - ghs-body: measured 0.0193, retried, gave 0.0170.
  - The planner's noise prediction ran about 25 % low on this data.
  - GHS round: ghs-faint > ghs-body > ghs-fixed. Both adaptive variants beat the fixed one (medium confidence). faint vs body was a low-confidence tie, and they look almost identical.
  - The adaptive variants show the whole Heart on a dark sky. Next to mas, the nebula is duller and the outer loop sits lower against the sky.
  - Main round: mas > seti > ghs3 (high confidence). Finalists A > C > B; A is the agent finish on mas.
- **Steer D on IC1805 30D came out the same as A (run 1f63f975, 2026-12-15).**
  - The user wrote: "Top right definitely has issues, edge line coming in diagonally in bottom right. Not sure if bottom left is nebulosity of noise." D lowered blue by about 1 % in the radial `sky` zone (45 % of the frame) and fixed nothing else.
  - **Causes.** The agent had no crop tool and no mask for a corner or a straight line. Its rules asked for the smallest change. Prep's strip-walk autocrop can't see a corner wedge, and it was off for IC1805 anyway (no `autoCropBorder`).
  - **Corner noise.** A block MAD flags whole nebula corners, because it measures the nebula's structure as well as noise. The median |L(x+1,y) − L(x,y)| does not.
    - Cached preps: M33 and IC1396 corners sit at 0.8–1.6 × the interior. IC1805 30D has low-coverage strips at 2–3.6 ×: left about 140 px, right about 240–290 px (the diagonal wedge), bottom left about 140 px.
    - IC1805's top right is low-coverage across the whole checked area, and the user saw it ("top right has issues"). Too big to trim, so the prep logs it.
  - **Fixes** (spec 2026-12-15-steer-edges-design): every prep now trims corner wedges; steers get `crop_edges` and `region_mask` and new rules; a steer with no visible change is refused.
- **Steer E on IC1805 30D, toward the user's approved IC1805_30D (run 1f63f975, 2026-12-15).**
  - Compared with the approved export (`~/AstroWork/export/IC1805_30D.png`), finalist A had the same sky (p20 0.082 vs 0.078) but a much dimmer upper nebula (p95 0.220 vs 0.335). Its nebula saturation was lower and its sky saturation higher (0.42 / 0.35 vs 0.59 / 0.26), and it had more star pixels (2.00 % vs 1.38 %).
  - The fixed steer adjustments are global: "stretch more" would have lifted the sky p20 from 0.08 to about 0.14, and "more saturation" reddens the sky. Hence the steer words were written to take the agent route.
  - E (agent): wedges cropped, p95 0.316, sky saturation 0.26 (neutral), but the median rose 0.101 -> 0.130 and star pixels rose to 2.80 %. Its RGB curve lift ran on the combined image. The agent noted "Stars not reduced", and ran out of turns at 30 after a burn-gate repair.
  - **Causes:** the steer rules said to keep the stars as they were; the agent had only the combined image, although the steer had already split A into starless and star layers; and the turn budget was too small.
  - **Fix:** the agent gets the layers, all object work goes on `starless`, and the stars are blended back with `star_protected_blend`. The budget is now 45 turns. Object stretches on any starred view are refused (user rule: stars and object take different processing).

- **Steers F and G, and why the sky stayed teal (run 1f63f975, 2026-12-15).**
  - F (agent working on the starless layer, stars blended back): sky p20 0.079, p80 0.172, star pixels 0.99 %, nebula saturation 0.49, p95 0.263. G (from F): p50 0.101, p95 0.303, nebula saturation 0.57, sky saturation 0.25, star pixels 1.29 %, but cropped to 3000 x 2134 (78 % of the frame against the user's 94 %), and a teal band was left at the top.
  - **The teal is prep's background neutralisation.** BN and SPCC's own neutralisation take the whole image as background. In this Hα-filled field that is faint nebula, so red is pulled down and all empty sky goes teal: A's starless full-coverage dark sky had G-R +0.017 and B-R +0.021, about twice the user's. The linear stack before neutralisation is even (block colour ratios within 2 %). The hard-stretched prep background view (`diagnostics/prep/bg_stretch.jpg`) shows teal wherever there is no Hα. Masked curves on the top band cannot fix a cast that covers the whole sky.
  - **The top band is also low coverage.** One night is rotated about 12° (`ic1805/coverage_ic1805.json`): a 26/62-sub triangle across the top right (up to about 580 px deep), a 26-sub strip down the right side, and 16-sub wedges. Cropping it all away costs the Heart's right side and bottom.
  - **Levelling a zone:** match medians across the boundary on narrow strips (64 px either side). A 256 px ring took in brighter Hα and lifted the emptier zone into a grey band. A 20th-percentile match over-corrects too: the zone is noisier, and a noisier strip has a lower p20 at the same level. On the raw linear stack (before gradient correction) the boundary step is zero; on the stretched starless image it is about +0.002/+0.011/+0.014 (26 subs) and +0.009/+0.017/+0.024 (16 subs). Whether the prep-stage pass (after gradient correction and SPCC) removes it needs a live run.
  - Tried on A's starless image (levelling, then a tapered empty-sky neutralisation): full-coverage dark sky G-R +0.017 -> -0.008, B-R +0.021 -> -0.005 (the faintest Hα is slightly red, as it should be). The top band blends in with no edge. The thin 16-sub strips stay a little purple, which is what the 4 % trim is for.
- **IC1805 run 00760a97 (2026-12-16, the new prep) and steers D, E from its A.**
  - Prep kept the full 3520 x 2344 frame (no wedge within the 4 % cap) and the full-coverage sky came out neutral (G-R -0.009, B-R -0.003); nebula saturation 0.61 against the user's 0.59. The linear levelling found steps of only ~0.0001.
  - Steer D (brighter, smaller stars, wedges) overshot: p95 0.349, star pixels 0.77 %, 2.6 % of blocks above 0.80 (finish gate failed). It masked the top-right band for its own curves and drew a **very noticeable blue boundary** there (the user). Masked curves on a low-coverage zone are now forbidden in the steer rules.
  - Steer E (gentle, global curves, no masks) passed: p95 0.245, star pixels 1.39 % (user 1.38 %), but the blue band was still there: it is in A already.
  - **Why the band survived:** (1) stretching turns a 0.0001 linear step into ~0.02; (2) the zone weight ramped up from 0 at the boundary, which leaves the step at the line itself; (3) one offset per coverage level averaged separate pieces (the 16-sub level is the top strip, the left edge and the bottom-left corner). Fixed: the pass runs again after the stretch, full weight inside a zone blended ±32 px across the line, one offset per piece. On the mas recipe image the top strip's median step against the zone below went from about 0.017 to near 0.
  - Not in the coverage map, so not levelled: the darker top-right corner, a step inside the 16-sub strip at y ~120 px, and the black wedge at the bottom right inside the 26-sub strip.
- **IC1805 run 273d1eca (2026-12-16) and its steer D.** With the pass after the stretch, the top-right 16/26 line nearly went (blue step 0.03 -> ~0.005). Steer D (gentle, level_coverage, one global curve, passed): p20 0.065, p50 0.100, p80 0.165, p95 0.267, stars 1.27 %, the closest yet to the user's. The low-coverage edges still had a broad blue-purple cast (darkest-pixel B-R +0.020 at 16 subs vs -0.014 at full). A Gaussian colour blur of the edges changed nothing (a cast, not speckle). Coverage-weighted desaturation, faded out above the sky, took the 16-sub edges to B-R 0.000 and the 26-sub ones to +0.003 on A's starless image; it is now part of the pass after the stretch.
- **IC1805 run 13522fa2 (2026-12-16): desaturation by the noise excess was the wrong model.** It greyed the 16-sub strip but left the 26/52-sub zones blue (B-R 0.000/+0.006 vs -0.015 at full coverage), so a grey/blue line showed at the top right. The cast is about the same in every lower-coverage zone, not in proportion to the noise. Replaced by a per-piece colour match to the full-coverage sky. Two lessons from trying it on the 273d1eca mas image: (1) measure both sides on the same absolute luminance band; a darkest-10-40 % band of each side took in faint Hα on the full-coverage side and turned the edges red (16 subs: G-R -0.021 vs -0.009); (2) with the shared band (full-coverage 2nd-25th percentile) the gaps went from 0.025 (16), 0.018 (26) and 0.013 (52) in B-R to -0.003, 0.010 and 0.006.

## Rosette NGC 2237/2239 tournaments (2026-12-18, Seestar S50 Pro, LP dual-band, 462 x 30 s + 297 x 60 s, WBPP drizzle 1x)
- **RGB master tournament** (`AstroWork/NGC2239/NGC2239_tournament.json`, run fac3fa8a): recipe round ghs3 > seti > mas. Critic A > C > B. Opus chose A over C (low) for "deeper, more saturated crimson" and called C "muted salmon-pink"; **the user kept C**, the first time they overruled the critic on a Rosette.
  - A against the kept hand blend `agentic_rgb2/Rosette_final` (HOO nebula on the RGB background): same sky level, p50 0.104 vs 0.094, a dimmer core (p95 0.356 vs 0.476), a neutral sky (saturation 0.06 vs 0.23), smaller stars (0.43 vs 0.68 % of pixels).
  - A is all Ha red. The RGB master cannot show the teal OIII centre: on the LP filter G and B carry Ha at 0.36 and 0.28 of R (reference/narrowband-sho.md, HOO from an OSC dual-band stack). Use the HOO config for colour separation.
- **HOO tournament** from the leak-fitted Ha / OIII extracted from the same master (run 04bd553a): seti won the recipe round, C won the finalists on colour (crimson Ha against A's burnt orange), **the user kept C**. Details and numbers: reference/narrowband-sho.md, Recipe tournament on narrowband.
- On both runs the user picked C, the 50/50 "between" bracket: the agent's finish with half of its push taken back. This matches the IC1396 feedback (A "too far into the pink", contrast "really artificial") that made "between" the default. The critic leans to the more saturated, higher-contrast image; with one overrule so far, that is a watch item for taste.md, not yet a rule (ask the user before writing taste.md).
- **How strong the red may be (2026-12-23, run c6b03385, the same master).** The user picked B, the fixed steps alone, over the agent's A: "A is too saturated to look realistic". The critic had it the other way round (A > C > B) and called A's red crimson. Saturation of the object (90th percentile): kept pictures 0.53 (fac3fa8a C), 0.64 (this B), 0.60 (IC1396); turned down 0.74 (this A). The hard limit for this kind is 0.85, so the agent is told 0.5 to 0.65 instead. The second Rosette on which the user took a calmer picture than the critic.
- Two bugs only a live run showed, both fixed with tests: GHS luminance mode on mono channels (reference/ghs-stretch.md) and `saveAs` into a missing folder (reference/pjsr-gotchas.md). When a recipe round fails, stop the run before the agent: the fallback composite gets no finalists, so the agent's tokens buy nothing the tournament wanted.

## One-command Seestar stack against the December Rosette master (2026-12-22)
- Same 760 LP subs (462 x 30 s + 298 x 60 s) through `astro-tools seestar-stack`: 756 used, plate-solved, 42.5 min. Local normalisation took 14.8 min, registration 10, integration 9.7, debayering 2.6, drizzle 0.9.
- Measured at the same sky positions on each master's own pixels (no resampling; noise = MAD in the 16 darkest 48 px cells, relative to the nebula signal):
  | | New | December |
  |---|---|---|
  | Signal-to-noise R / G / B | 26.1 / 20.8 / 9.7 | 22.0 / 19.5 / 8.4 |
  | Star FWHM (SubframeSelector) | 2.70 px | 2.85 px |
  | Stars found | 6873 | 6064 |
- So 6-16 % less noise and 5 % smaller stars. Likely reason (not tested apart): in December WBPP switched the 298 x 60 s subs to fast integration, and the two exposures were combined afterwards. The new run integrates all subs together, with local normalisation.
- Leak check on the new master: 0.36 / 0.28, as measured in December.
- Resampling a master hides its grain: a first side-by-side picture with the December master interpolated made it look smoother than it is. Compare 1:1 crops with untouched pixels.

## Finishing without AI: what the trials showed (2026-12-22, `giga-run --no-ai`)
Fixed steps copied from the runs behind the user's picks (`agents/llm/fixed-finish.mjs`), next to those picks:
(With the stretches of that day; since 2026-12-23 see "Stretches from the data".)
- **M33 (galaxy):** only the `ghs-fixed` stretch gets the galaxy bright enough. `ghs-faint`, `seti` and `mas` end pale with the same steps.
- **Rosette in colour:** `ghs-faint` is on par with the pick. `ghs-body` ends white (9 % of the picture above 0.9 in all channels).
- **Rosette HOO:** the kept orange comes from Ha in the green channel (`hoo_o_weight` 0.65, so 35 %); the stretches use pure OIII there and
  come out red. Mixing 30 % red into green afterwards (since 2026-12-26 `mixGases`, part of `settle_colour`) gives nearly the same colour. With a harder
  contrast curve 35 % turned yellow and 25 % stayed too red. All four stretches work with it.
- **The bolder curve on A** (last picture of a run without AI, 2026-12-23): good on M33 and the Rosette in HOO. On the Rosette in colour the
  background gets very dark (a third below 0.045), because that list darkens the shadows already.
- **One sky level (0.095) before the contrast curve** makes the same curve fit every stretch. HOO needs it a second time at the end:
  the neutral-sky step and NXT darken the sky to about 0.07.
- **Blotchy sky (M33, the user's remark):** the patches are in the Seestar master. GradientCorrection takes them from ±7.5 to ±2.5
  (1e-5, linear), and the darkening from 0.23 to 0.095 triples their contrast: 11.7 % of the sky in the finished picture. GraXpert
  (smoothing 0.1) on the untouched master brings that to 3.0 %, with the arms kept; 0.5 gives the same. ABE degree 4 digs a dark ring
  around the galaxy. M31, which fills the frame, keeps its glow with GraXpert too.
- **M31 (Canon master) with the galaxy's fixed steps:** the disc is good, but the sky ends almost black and the outer glow stops
  abruptly. The numbers come from M33 and do not suit a frame that is mostly galaxy.

## Compact nebulae and small galaxies in the star layer (2026-12-23, M33; `agents/ops/star-catalogue.mjs`, `star-nebula.mjs`)
- **Ask Gaia, not the shape** (idea of the user). The catalogue's stars are cut out where they stand; what is left is judged. The layer's own
  single stars say how much light and ground a star of a given G has (scatter 9 % in M33, 11-28 % in ten other fields), so no limit depends
  on camera or exposure.
- A find has 40+ px, 1.3x the light of the faintest catalogue star, and ground covered 3x as densely as around it. Beside a star it also
  needs 10 % of that star's light: halos of bright stars reach 1.5 %, nebulae and galaxies have 14 % and more.
- Finds in the first 12 real layers: M33 48 (NGC 604, 592, IC 133, 135, 143, star clouds, small galaxies), M31 3, NGC 281 2 small galaxies, M42 1 (a
  wisp), M8 1 (a strip of its rim), none in Rosette, NGC 7000, IC 1396, Crescent, Veil, M17, Bubble. The 24 weakest were looked at: no star among them.
  Each limit moved by 15-50 % either way leaves the seven empty fields empty, but for one or two finds in the Veil.
- **What is starlight all the same** (2026-12-26, found while 22 pictures were reworked: M22, M23, clusters in Aquila and a glow in M42 had
  been moved into the starless picture as white blobs, and M8 in a wide field had not):
  - *Wide fields:* Gaia lists 17 million stars where the picture shows those to G 10-11.5, so no spot held exactly one listed star, and the
    shape decided. Now the list is cut where fewer than half of its stars stand on light, and it is fetched magnitude by magnitude only
    until there is one star per 25 px (17 million of them had also ended in `Invalid string length`). Too crowded even then: nothing is moved.
  - *Clusters:* Gaia is asked once more, only around the find, for the stars below the picture's depth. In M22 they add up to 176 % of the
    light (19 % around it), in M55 105 % (5 %), in M8 17 % (18 %): from half the light on it is a cluster.
  - *Glow of a bright star:* centred on the star (0.08 of its radius off in M42); a nebula around a star is not (0.27-0.42). A very bright
    star Gaia lacks (Altair, Deneb) counts with the light it has in the picture.
  - *Points with nothing between them* (less than 1.5x the light of stars with those peaks): one or two are stars Gaia lacks (M31); more are a
    find only where chance does not make such groups (NGC 592 in M33 yes, five stars in IC 1396 no).
  - *Diffraction spikes:* over 10x as long as wide and in line with a very bright star (M45 16x; the longest real find 6x).
  - *Mosaics with curved edges:* stars listed outside the picture do not count, and nothing is taken at its rim, where the lens smears stars.
- Under a cut star the nebula goes on at its level around the star. A listed star with more than 2x the light
  of its magnitude is a part of the nebula (NGC 604's knots, IC 135's centre) and goes back whole; single stars reach 1.9x.
- The Gaia file installed here (gdr3 01) ends near G 17, and only stars to G 17 are asked for. Fainter stars form chains in crowded fields (in
  NGC 7000 and the Veil 1 % of the spots are fainter than G 18), but the comparison with the surroundings leaves those out, so more
  files are not needed. Before raising `CATALOGUE_MAX_G`, try all fields again: M33's own bright stars and knots begin there.
- PixInsight's `celestialToImage` counts from the edge of a pixel: subtract 0.5 for the centre (median offset 0.53 px over 5 fields).

- In the finished M33 picture (`--no-ai`, run 36dad08e) 0.1 % of the pixels change by more than 10/255, all of them at the finds. All six small
  galaxies that were missing are there. The whole step takes about 1.5 s, looking up the stars included.

### By shape: the fallback without a plate solution or catalogue
- Measured on 30 linear star layers: 12 saved from the real preparation right before this step (M33, Rosette, M31, M42, IC 1396, Bubble,
  Crescent, M17, M8/M20, NGC 281, NGC 7000, Veil) and 18 made with fewer steps. Only the real ones showed the last two mistakes.
- **More light than a star of the same peak, on more ground**: score = light / that star's light x sqrt(area), at least 30. Finds in the
  real layers have 34-361; with the other conditions met nothing else passes 29. NGC 592 has 37, and 31 with the noise taken 25 % too high.
- **A star in front of a nebula is cut out, not a reason to skip the nebula.** NGC 592 has one (Gaia G 14.4, 10 mas a year). The rest is
  judged alone, the star stays in the star layer, and the nebula goes on under it at the level around it, so there is no hole.
  - A bright point at least 1.3x as wide as a star's is the nebula's own centre and is not cut out (IC 135 1.4x; stars 0.7-1.2x).
  - What is left needs 4x a star's light or 6 knots. Else it is a few stars close together (a group of four in the Rosette).
- **Look at several limits** (4, 5.6 and 8 x the noise). At 8 IC 133 is three pieces, each too small. At 3-4 a nebula can grow together with
  a bright star beside it.
- **Crowded Milky Way fields need a comparison with the surroundings.** Chains of ordinary stars look just like a group of knots (NGC 7000:
  8 false finds without it, scoring up to 74). The ground around them is as full of stars, though: covered 1.7-3.9x as densely inside as
  around, against 5.2x and more for real finds. The limit is 5. It costs two star clouds in M33's arms.
- **Bright stars look too wide and even** because the camera cuts them flat. They peak at 0.79-1.24 of the bright stars' level, stars beside
  M42's burnt-out core at 0.24-0.29, real finds at 0.18 or less; the limit is 0.2. Around a burnt-out core nothing is looked for.
- Finds in the real layers: M33 13 (among them two small background galaxies), M42 1 (a wisp), all ten others none.
- The first version (the same morning: at least 4x a star's area, evenly bright) missed NGC 592 and IC 133, and would have moved ordinary
  stars into the starless image: M17 11 finds, Veil 5, NGC 7000 2, M8/M20 1. Trying a rule only on the fields it was set on hides this.
- To save both layers right before this step from a real preparation, wrap `ctx.pjsr` and stop at the call that contains
  `star-layer nebulae: view not found` (1-3 minutes a field, no tokens).
- Real runs (`--no-ai`): M33 puts five objects back. The finished picture A changes only there (0.03 % of its pixels by more than 10/255);
  NGC 604 is a pink nebula with saturation 0.31 (median). Rosette RGB: nothing found, pictures A and B identical.
- The core protection of the Seti stretch measures contrast over all bright parts of the galaxy, so NGC 604 now counts there (0.111 ->
  0.119). For M33 its candidates are near ties, and plain Seti won instead of `seti+hdr knee0.8`. The finished core did not change.

## Seestar at 2x: do not stack at 2x (2026-12-23, Rosette)
- 425 x 30 s of one night, one WBPP run, drizzled several ways from its files, BXT with the preparation's settings. The subs' offsets
  cover all quarter-pixel positions evenly, so a 2x drizzle had its chance.
- Star width (FWHM, green, 1x pixels) before -> after BXT: 1x 2.63 -> 1.60; 1x with half-size drops 2.55 -> 1.61; 2x with 0.7 drops
  2.48 -> 1.41; **the 1x master enlarged 2x before BXT 2.62 -> 1.25**; the sharper half of the subs at 2x 2.38 -> 1.33.
- Two independent halves of the subs agree equally well at 1x and 2x on every scale of the nebula. The blur in the subs (6-7") is the
  limit, not the 2.25" pixels. The 2x data adds nothing.
- Enlarging before BXT gained on this one sharp night only. In the real preparation it did not make the stars smaller: see
  "BXT on a 2x enlarged copy" in xterminator-tools.md. It stays an option (`prep.bxtEnlarged`).
- **M33 lost NGC 604 to the star removal** (found and repaired 2026-12-23): in all 13 Seestar M33 pictures compared, a small white blob was
  left of it. SXT puts nearly all of its light into the star layer, and the star finish shrinks it. See "Compact nebulae in the star layer".
- **WBPP's "Drizzle Integration (1x) Fast"** is only the look-up table for the drop overlaps (`useLUT`), not fast integration (which
  skips local normalisation and drizzle). Against the exact way: 1-2 % of the noise, at most 0.2 % of a pixel. `seestar-stack` now
  sets it off (`g.setDrizzleFast( false )`), which costs 5-8 s.

## What decides sharpness on Seestar data (2026-12-24, 1,477 subs of M33 and the Rosette)
- **Focus first.** Star size (green, px) top / middle / bottom of the frame, 10 subs before and after a refocus with a break under 2 min:
  1020 -> 1001 at the same 5 C: 2.98/3.38/4.36 -> 3.00/3.02/3.25. 1013 -> 1028: 3.53/3.65/3.99 -> 3.95/4.36/5.29, worse for the next
  79 subs. Left alone while it cools from 10 to 6 C, the bottom goes from 3.99 to 4.40. Headers: `FOCUSPOS`, `CCD-TEMP`.
- The bottom third is softer than the top in every group: about 10 % at a good focus position, up to 45 % at a bad one.
- **BXT `sharpen_nonstellar` hardly matters**: 0.40, 0.70 and 0.90 look the same on both targets and carry the same detail (checked
  between two independent nights of the Rosette). `sharpen_stars` does: width 2.88 -> 2.37 (correct only) -> 1.73 (0.25) -> 1.31 (0.50) on M33,
  without dark rings.
- A hand-set nebula width (`auto_nonstellar_psf` off, `nonstellar_diameter` 3 or 4.5 px) shows no visible difference either.
- **`sharpen_stars` 0.50 costs small nebulae in a galaxy**: StarXTerminator then takes more of M33's compact knots for stars (44 instead of 48
  regions put back; one blue knot shrinks to a faint dot, one pink nebula loses its core). On the Rosette it only makes the stars smaller
  (bright quarter of the stars in the finished picture 2.23 -> 1.77 px). Default stays 0.25.
- **Leaving out the worst subs is not worth it**: M33 from its sharpest 478 of 717 subs has stars only 3 % smaller (3.19 -> 3.10 px) with
  17 % more noise. WBPP already gives poor subs less weight.
- **Fine sharpening after the stretch is what adds visible detail** (built in the next day, see "Fine sharpening"). The trial: MultiscaleLinearTransform on the finished
  picture without its stars, brightness only, layers 2-4 (2/4/8 px), masked by brightness so the sky keeps its grain. Biases .07/.07/.05 suit
  M33 (detail +50 %), .15/.15/.10 the Rosette (+55 to 85 %). `reference/pjsr-processes.md` has the two traps: bias is not a percentage, and
  deringing must be off. It raises contrast that is already there, grain in the bright parts included (Rosette +68 %).

## Fine sharpening (2026-12-25, `sharpen_fine`, `agents/ops/fine-detail.mjs`; looked at on 13 finished starless pictures)
- **What it raises**: detail 2-8 px across in the brightness, D = G(1) - 0.3 G(4.583) - 0.7 G(9.22) (blurs by that sigma; wavelet layers 2, 3 and
  0.7 of 4). All channels are scaled alike, so colour stays. It takes about 1 s, last on the object, before the stars.
- **The strength comes from the picture.** The trial's two settings chosen by eye differ by a factor of two (M33 1.0, Rosette 2.2), but both bring
  the richest tenth of the object to the same detail, 0.042 (rms of D in 16 px blocks). So that is the fixed result: strength = (0.042 / detail - 1) / 0.8,
  at most 2.2, the strongest that was looked at and good. **Half of that is used** (`part` 0.5): the user's choice of 2026-12-25 between none, half and all.
  M33 and the Bubble get 0.4, most nebulae and M31 1.1.
- **Strong detail is left alone** (`limit` 0.07). With one factor for the whole picture, dark globules and dust lanes (Rosette, M31, NGC281, Crescent,
  IC1396, M8) turned into black specks with bright rims. Now the gain falls as the detail around a pixel gets stronger and is none from 0.07 on. Between
  0.05 and 0.07 there is little to see in nebulae; M33 is closer to the trial's picture at 0.07.
- **Grain is measured on the spot.** One grain level per picture (the smoothest tenth of the object) is wrong in both directions: NGC7000 has more grain in the
  nebula than in the sky and got gritty, the Rosette has less and got too little. In pure grain, D is a fixed share of the finest layer (Y - G(0.7)), the same in
  the sky and in the smooth parts of the object within 15 % (0.6-1.0 by data set). So the share is measured in the darkest fifth, and detail counts from
  1.5 times that share of the finest layer around it. Smooth parts and sky keep their grain exactly.
- **Ends**: the gain fades out between 0.70 and 0.95 of the strongest channel, and nothing falls below the sky level.
- A target that is all detail near its grain (M17, short) gains little. That is right: raising it would raise the grain.
- **Measured on the 13, at full strength**: detail of the richest tenth x1.1 (Bubble) to x2.4 (M31), M33 x1.3-1.4, Rosette x2.2; smoothest tenth and sky x1.00; mean
  brightness within 0.5 %; no new pixels above 0.95. Whole runs with `--no-ai` on M33 and the Rosette: same finalists as the day before, brightness and colour unchanged.
- **Small dark spots stay dark spots** (found by the image check of the narrowband Rosette, 2026-12-25). `limit` looks at the surroundings, so a small dot in a smooth place
  still got the full gain: at half strength single dots fell to 0.42 of their brightness (RGB Rosette), and dark red spots of the Ha/OIII picture turned black. There the
  brightness is nearly all green and the red up to 3 times that (RGB nebulae: 1.5, 99 % below 2.3), so scaling all channels by the brightness halves the red. Now darker goes
  by the factor that lighter would get (1/(1+x) instead of 1-x), and the strongest channel changes at most twice as much as the brightness (`colour`). Darkest dot 0.63;
  added detail 1-5 % less; ordinary pictures change by more than 0.01 in under 0.1 % of their pixels.
- **Whole runs at half strength** (`--no-ai`): strength M33 A 0.54, B 0.40, C 0.52, D 1.10; Rosette 0.95-1.10. Same finalists, mean brightness within 0.0002, colour
  unchanged, burnt pixels M33 D 0.038 -> 0.040 %, all others 0; on rings around 798 stars and knots of M33 A no change above 0.005.
- **Beside a bright knot the gain is held back too** (`beside`): without it the knots of M33 got a faint dark ring (0.029 deep in the rehearsal picture, 0.004 now).
- **Is the detail real? Mostly yes. Is its contrast natural? At full strength no** (2026-12-25, the user found it "a little over done"). Hubble's M33 (heic1901a,
  4000 px, 0.30"/px) laid on the Seestar grid within 0.1 px, places with stars left out. The contrast the step added matches Hubble at 0.51 (0.02 with Hubble shifted
  aside); the picture itself 0.8, before and after. Strength of 2-8 px detail relative to structures of 16-40 px, Hubble = 1, the raw Canon stack as independent
  witness: raw stack 0.9 (2-3 px 0.5: blurred), finished without the step 1.1-1.2, half 1.2-1.4, full 1.3-1.5. To the eye Hubble is smoother than all of them.
- Rosette, two nights: one night fully treated matches the other night's raw stack as well as raw matches raw (0.58-0.60, 0.58), so BXT and NXT made up nothing
  measurable. The same strength, night 1 raw = 1: without the step 1.3, half 1.65, full 1.8.
- **Do not match tones with a rising step table when two pictures differ in colour**: it flattened parts of Hubble's M33 and made our contrast look twice as strong as
  Hubble's. Compare sizes within each picture (fine against large structures at the same brightness) and look at the matched picture.
- Small dark dots that a starless picture already has (Rosette: a few round ones in the bright rim) become a little more visible too.

## Stretches from the data (2026-12-23, 13 targets: 4 galaxy stacks, 9 nebulae; Seestar and Canon)
- **What went wrong before.** Run with the fixed finishing steps on 11 targets, the fixed GHS numbers burnt out 7 of 9 nebulae (up to 28 % of the
  picture above 0.9), and `ghs-body` burnt out more. The user: "there is no magic fixed measurement stretches which can work, there are only
  desirable results and the set of stretches to reach them is very much a function of the levels in the raw data itself", and "the typical
  stretch was actually a sequence of them focusing on different ranges of the image".
- **Measure the strongest colour channel, not the luminance.** Red nebulae burn out in red while the luminance still reads 0.5.
- **The user's own pictures** (strongest channel, 16 px blocks): sky 0.047-0.094; nebulae bright parts 0.33-0.70, brightest 0.60-0.85;
  galaxies 0.60-0.80 and 0.69-0.95; grain 0.003-0.022; share above 0.9 at most 0.03 % in nebulae.
- **How full the body is comes from the data.** Its place between sky and bright parts, raw against finished, follows a power that falls with
  the height of the bright parts above the noise: 0.64-0.85 at 27-31 times the noise (Rosette, M31), 0.7-1.2 at 9-12 times (IC1805, M17,
  NGC7000, NGC281), 1.6-2.3 at 3 times (IC1396, Crescent, Bubble). One fixed level for all made the Rosette thin.
- **Measure against the noise, never against the sky level.** The Ha channel of the narrowband Rosette sits on a base of 0.034, 30 times the
  height of the nebula; measured against that it looked weak, and its red outer shell stayed dark. It stands 25 times the noise above the
  sky, like the colour picture (27). The correlation with the user's 13 pictures is -0.89 with the noise, -0.74 with the sky level.
- **Ha matched to the red is far brighter than the luminance of a red nebula**, so `ha_inject_luminance` pushed the red past 1 in the small
  bright nebula of IC1805. Its `max_output` makes the added light shrink near the limit, always rising, so no flat patch.
- **Dark lanes must stay dark sky.** A steep curve with the black point close to the sky reached every wanted level on IC1396 and still looked torn:
  its darkest 2 % were at 38 % of the sky level. In the user's 13 pictures they are at 79-97 %. This one number tells the two apart.
- **Noise reduction before the stretch, only as far as needed.** Deep stretches of faint Canon data are limited by grain: NXT 0.6 or 0.9 on the
  linear image lets the same levels be reached with a third of it.
- **Fixed amounts in the finishing steps are the same mistake.** The saturation curve that suits the Rosette took the Bubble's core to 0.82
  ((max - min) / max); the user's nebulae measure 0.58-0.75. Colour strength and brightest parts are now brought to a wanted level.
- **The disc mask of `masked_galaxy_finish` stays at 0.24-0.36 on purpose.** That was the sky level of the old M33 stretch (mask on 97 % of
  the galaxy); now it covers 28 %. Trial 2026-12-24 with sky + 0.02 to sky + 0.10 on four galaxies: local contrast x1.14-1.19 instead of
  x1.06-1.11, but M31's halo turned green on both cameras, because `halo_scnr` works between galaxy mask and disc mask. Not better.
- PixInsight side: a mono copy carries the curve, three PixelMath expressions carry the colour; a fresh window made with `UndoFlag_NoSwapFile`
  came out black (the flag does not exist on V8): use `cloneImage`.

## Supernova remnants: finishing steps of their own (2026-12-25, `fixed-finish.mjs` list `remnant`, `agents/ops/two-colours.mjs`)
- **Why not the emission nebula's steps**: on the Eastern Veil one saturation step for all colour left the teal at half its strength
  while the red was nearly right. Measured on the average colour ((max - min) / max): approved East red 0.57, teal 0.46; approved West
  0.54 and 0.34; the richer East the user chose 0.58 and 0.48, red at a hue of 6-7 degrees (orange-red; from about 12 it looked like rust).
- **Teal has a limit.** The Western Veil's teal is weak (0.22-0.25 after the stretch) and stops at 0.37-0.39 with the factor 2. The approved
  West has 0.34, so this is enough; more only coloured the noise.
- **Red must lead both other channels.** With "red ahead of green" alone the yellowish glow of unresolved stars below the Western Veil
  was coloured as if it were Ha.
- **Calm the sky's colour once, in the sky step.** Doing it inside the colour step as well faded faint wisps and soft edges twice.
- **Star colours** come from the run's own linear star layer: it agrees with the master (correlation of red against blue 0.94), while the
  stretched layer is nearly white (spread 0.025). 1.5 times the measured colour looked natural there (`color_stars`); on Alnitak and beside M42
  it made blue lamps, so `curve_stars` takes 1 (2026-12-26).
- **Stars, reduction 2.5** instead of 2: starlight East 7.8 (approved and chosen pictures 7.2-8.9), West 11.1 (approved 7.9; 13.6 with 2).
- **Whole runs with `--no-ai` on both** (2026-12-25, six pictures each, no failed step): East A is close to the picture the user chose (red 0.583
  against 0.58, teal 0.505 against 0.479, sky 0.055 against 0.060). West A is brighter and more vivid than the approved one (brightest parts
  0.56 against 0.34, red 0.577 against 0.536, sky 0.058 against 0.039); its picture E (mas) comes nearest to the approved look.
- **Not tried**: a separate Ha master; an agent run with the three tools.
- In HOO: next section.

## Supernova remnants in HOO (2026-12-25, list `hooRemnant`, tried on a Seestar Veil East: 79 x 20 s with the LP filter)
- **The sky came first.** A slope half as high as the nebula was the cause of nearly every fault: red to teal sky, the red filaments one hard
  flat colour, black holes, two stretches burnt. See narrowband-sho.md, prep step 2. Try the sky before touching a curve.
- **Then the curve.** The planner holds faint parts back near the noise (power 1.6, tuned on nebulae that fill the frame). On thin filaments
  that left bright threads on black. In proportion to their light (`goalOf`, `proportional`) the veils between them stay.
- **No shell detail**: the detail measures 0.059 (calm) and 0.070 (middle) from the stretch alone, the wanted level is 0.042.
- **Whole run with `--no-ai`** (93d47c93, 3 min, no failed step): middle, bold, calm, mas and a bolder A offered, seti too dim (its nebula stays at
  0.15). Red 0.60, teal 0.50, hue 6, sky 0.056, as in the colour pictures. The RGB stars (starlight 5.2) needed no reduction.
- 26 minutes are enough to judge the steps, hardly for a picture to keep: the faint parts lean on 60-90 % noise reduction.
- **Not tried**: SHO remnants (stretched only, but with the level sky and the proportional curve), an agent run, the user's pick.

## Finishing from the plain starless layers (2026-12-26, 22 pictures reworked without tokens)
`giga-run --no-ai --keep-runs N` leaves the starless `prep/recipes/{ghs-calm,ghs-middle,ghs-bold,seti,mas}/stretched.xisf` and
`prep/stars_linear.xisf`. Where the fixed steps' finalists were weak (Crescent, M31, most Canon nebulae), a finish worked out from
these layers was better every time. Supernova remnants are the exception: there the remnant steps' finalist won.
- **Nebulae:** start from `ghs-middle` (M8, M17: mixed with `mas`). Colour strength with a soft ceiling, `s' = m (1 - exp(-k s / m))` with
  m about 0.85, never a plain factor. Hydrogen towards orange-red by taking a little blue out where red dominates, brightness kept.
  Hue of the red parts in the finished set: 2 to 5 degrees (Rosette 10); below 0 it looks crimson beside the others.
- **Stars:** own layer from `stars_linear`, own colour, screened on last.
- **Milky Way fields:** start from the gentle layers (`mas`, `seti`), not from GHS. Take off the skyglow (low-order surface through the
  darkest parts), smooth colour broadly and brightness by signal, black at 0 to 0.05 of white: higher cuts the clouds into islands.
  Balance the sky to neutral and the bright clouds to a warm white; the outer clouds then stay cooler by themselves, which is real.
- **Hydrogen or dust in a Milky Way field:** dust reddens all colours in a fixed proportion, hydrogen adds red only. Fit
  `ln(R/G) = k ln(G/B)` over the bright clouds; what lies more than 2 scatters above the line is hydrogen. It found exactly
  the North America Nebula, Gamma Cygni and M8; limits on R/G alone painted dust lanes and cloud edges pink.
- **Star cluster alone (Double Cluster):** the starless layer holds only camera blotches: star layer on a neutral sky.
- **Names on a cut-out of a mosaic:** `Crop` drops the coordinates of a plate-carree master. Shift the whole picture's `sky-objects.json`
  instead (as `followCrop` does) and take the field from `fieldOf`.

## Nebula finish measured from the data (2026-12-26, 15 nebula sets, free runs; `agents/llm/finish-goals.mjs`)
Which steps and numbers: SKILL.md, "Steps that set themselves". What was learned on the way:
- **Earlier edits are no goal.** The first version took levels, grain and colour from the approved pictures. The sky grain of those (0.001) made gas look like wax and thinned the Rosette's
  dust lanes; one colour strength for all made M42 brown. Now the raw data of the target decide; old pictures only help to find faults (user rule).
- **Measure colour above the sky.** (strongest - weakest) / strongest falls with the sky under it, so faint places look paler than they are. Against the height above the sky, raw data and
  picture can be compared: right after the stretch they agree place by place (Crescent 0.28 / 0.28, 0.42 / 0.43). So the colour step makes each place's
  own colour more vivid. One gain that brings the average to a goal exaggerates pale places most: the star clouds round the Crescent (0.06-0.28) became
  purple, green and blue stains (0.4-1.1). An uneven sky fakes colour in faint raw data (Crescent 0.49 instead of about 0.3). Pure hydrogen is then 0.72-0.83 on almost every target; the average body 0.3 (M42) to 0.7 (IC 1805).
- **Colours shown one to one look dusty** (IC 1396 worst), hence `vivid`: weak ones gain most.
- **Too steep a stretch cuts the object out.** Crescent 9.1, hard-edged Veils 2-3, good pictures 1.0-1.7. `stretch-plan.mjs` keeps it at 2 or below (`STEEP`) for nebulae with goals, at 1.5 for galaxies (`STEEP_GALAXY`; `steepestFor`: star fields and clusters keep their stretches); no later step can repair it. Galaxies: good ones 0.5-1.45, the Canon's M33 speckled at 1.52 and white with a torn edge at 2.25.
- **Do not end a tone curve at the 99.5 % level.** What lies above it is pressed into one flat patch (bright bar of IC 1396, 2026-12-27: contrast inside it 0.24 -> 0.15; with one more point at the brightest 0.2 %, below 0.89: 0.20).
- **Order:** colour before tone, since colour moves the strongest channel by up to 10 %, while tone scales the three alike.
- **Bright gas can be structure everywhere** (M42): its calmest third is no noise. The very finest differences between neighbours, scaled to the sky, set the limit.
- **Detail raised by 80 % digs black rims** into the faint glow beside bright edges (Bubble, Crescent, Veil). Limiting the loss to 40 % of the height above the sky cured it; 25 % since 2026-12-27, for thin gas (below).
- **Threads that run together at 1:1** (M42) were not lost in the noise step but never got their contrast back: the limit of 80 % for the larger detail was too low for a core
  pressed that hard. At 120 % they are as clear as with the old steps; at 200 % the core glares. Look at 1:1, not only at the whole frame.
- **Faint patches of colour 10 to 30 px wide** in the stretched picture (Horsehead, M8, M42) pass a noise step that works on 3 to 7 px; detail then colour multiply them into red, blue and violet stains.
  They go out in one broad round (33 px squares) on the smoothed colour. On the unsmoothed colour that round took 57 % of thin coloured threads with it.
- **Two colours that lie close together must stay close together.** A limit with a short way from "nothing happens" to "all of it happens" turns a slight difference into a stain: in NGC 281 the pale
  pink core became tan and the slightly paler gas round its stars stayed violet (3.9 times the difference). `leadOf` (hydrogen-colour.mjs) rises evenly up to the lead of the nebula's own reddest quarter.
- **Where fewer exposures overlap** there is more grain at the same brightness (IC 1805: up to 27 times in variance at two edges; IC 1396: a third of the frame). Measured per brightness only, it
  counts as structure, stays, and gets coloured: red and blue speckle. `roughness` (calm-noise.mjs) compares the finest differences of 48 px blocks with what is usual at their brightness.
  Two traps (2026-12-27): (1) with only the fine grain gone, mottling some 10 px wide stays and raising detail multiplies it, so it has to go in the noise step, where the region can still be recognised (9 to 12 times the usual variance before, about 1 after);
  (2) the fine structure of a bright core looks like such a region: in a test only 27 % of it survived. Count a region only when it is joined to the edge of the picture.
- **Clipped star cores still have a colour, right beside the core.** 500 to 3000 stars of a field are clipped, and those are the ones one sees. Taken as "no colour" they all came out white; one of M52's
  orange giants has 0.127 / 0.078 / 0.042 at 4 px from its core. `ownStarColour` gives a clipped core the colour of the light around it.
- **Star layers of HDR data** have stars 5000 times weaker than the bright ones; a curve hung on the stars found swells the bright ones to blue balls. Shares of all pixels work for every target.
- **Thin rims** escape block medians. A gain worked out from the soft surroundings drove rims 3-6 px wide to 1 and cut them off flat (`easeTop`, tone.mjs).
- **Threads that differ in colour alone** (M42's red ones, no brighter than the blue gas): a 5 px blur of the colour kept 45 % of them, detail raised in brightness only passed them by. Both steps now work on
  the channels. More colour must come from the smoothed picture; multiplied pixel by pixel it raised the grain to speckles.
- **Dual-band:** each gas has its own stretch curve, so the mix of a place in the picture is not that of the raw data; a slope in the sky of the weak gas counts as gas (Rosette OIII, 0.29 of its bright level).
- **Dual-band, weak OIII:** "OIII not reading" on the Rosette had two causes. Curves from the data were followed by a balance by percentiles (x 0.78); and OIII was held back by its pixel noise (13 % of
  its bright parts), which is cleaned away before the stretch, instead of by the patches of its sky, which stay (2 %). See narrowband-sho.md.
- **Dark orange looks brown.** With 30 % Ha in the green everywhere, the wide faint outskirts of the dual-band Rosette came out brown (14 degrees, strength 0.9). Now the share grows with the height of the Ha, from 5 to 18
  degrees: deep red outside, golden inside. From 0 degrees on, the hollow turned violet; a lower limit for the blue turned the gold salmon.
- **Dual-band, colour of a nebula:** one mix for every place (green = OIII with up to 0.3 Ha) beats strengths of their own for red and teal: those turned the Rosette's gold salmon and doubled its faint blue in
  patches with hard edges. Also tried: both gases on the curve of Ha (the hollow turns blue, but the weak OIII comes out as blue blotches all over the sky), 20 % (redder), 40 % (brownish yellow). Remnants keep `settle_red_teal`: thin threads, two clear colours.
- **Faint gas round a full nebula stays** (2026-12-27, `bodyOf` in `agents/ops/tone.mjs`): the Rosette's body was fuller than its raw data want; bringing it down took half the height of the faint
  petals and wisps with it. Now only the middle comes down there. How much the faint parts are held depends on how clear they stand in the raw data (`clear` in `finishLevels`: 0 at the noise of the
  sky, 1 from three times that): Rosette 3.2, NGC 7000 2.7, but Crescent 0.8 and Bubble 0.7, where holding them brought up patches of the sky. Holding only a narrow edge drew a contour.
- **Every amount needs its own measurement** (2026-12-27, `settleTwoColours`): the share of green taken out of the teal was worked out once and never checked. In the Western Veil half of the teal is blue already and
  stays, so 178 degrees went to 183 instead of 180 and every look was reported as off its goals. Now it is measured again like the other amounts.
- **Known weak spots of the new steps** (seen in the free runs of 2026-12-27, tried and left):
  (1) Horsehead: mottling with vertical streaks in the faint blue-green gas gets louder with the larger detail. Nothing measured in the one picture tells it from gas: at 10 px it stands 2-3 times
  above the calm sky, the real veil behind the horse only 1.5-2.2; likeness of the channels and fine grain overlap as well. Would need half stacks or more exposures.
  (2) IC 1396: the brightest bar keeps about two thirds of the contrast it had. More detail does not help (0.145 at 40 %, 0.133 at 120 %), since the brightest places share the short range below "burnt".
  (3) Horsehead: levelling the sky takes a smooth slope over the whole frame away, and half of the faintest glow with it. One picture cannot tell that slope from wide gas.
  (4) A fault of the master shows more: M42's violet-blue ring round the core is in its long exposure stack.
- **Faint gas and stars were pushed down too far** (user, 2026-12-27: "push down the stars a little too far", "faint gas is being suppressed"). Measured in classes of brightness against the old program's pictures:
  - *Tone step, IC 1396:* a third of the height of the faint gas went. Its limit for doubtful gas asked only for the noise of one block (1.3 times), but a wide glow has to be told from the **unevenness** of
    the sky, and there it stands at 4.4 times. Now either is enough. Bubble, Crescent and NGC 281 (0.7-0.8 times the noise, 3.1-3.8 times the unevenness) stay held at the faint end. IC 1396: 0.65-0.75 -> 0.86-1.0.
    Clear gas keeps its height but does not rise with the bright parts: when it did, the bright bar no longer stood out of the cloud.
  - *Eastern Veil:* bright threads that had to come down took the gas beside them along on one even slope. Now the curve keeps its slope up to a knee and only the top is pressed (at least 0.6 steep): 0.59-0.70 -> 0.74-0.98.
    Larger detail took part of it as well (loss limit 40 % -> 25 %).
  - *Stars:* a curve that puts 1 % of the pixels above a level gives **every field the same share of stars**. NGC 7000, IC 1396, M17 and the Bubble had 1.8-2.0 % of the open sky in stars instead of 6-7 %; the 2 % limit was not the cause.
    Bright / faint of the star layer says how crowded a field is (45-70 in the Milky Way, 350 and more in a sparse one); below 600 the faint level goes down by the root of the rest. Bright stars stay small.
- **Controls:** M33 and a Milky Way field in Cygnus come out identical pixel by pixel in all versions. Repeat both after any change to `stretch-plan.mjs`: a limit meant for nebulae had changed the field.

## Galaxies and reflection nebulae: what the measured finish taught (2026-12-27, M31, M33 and M45, seven sets from Seestar and Canon, free runs)
Which steps: SKILL.md, "Galaxies" and "Reflection nebulae". Reasons and numbers: `docs/superpowers/specs/2026-12-27-measured-galaxies-design.md`.
- **A full disc is not a lifted disc.** Goals for every level (middle 0.28, bright 0.77) made the outer disc of M33 a flat grey plateau with hard edges; the user found nothing of it as good as the picture they
  had. What they like as full: bright inner disc, outer arms falling off softly, and a dark sky under them. The older tested stretch and list do that; the measuring went into sky, colours and stars.
- **Lay every new picture beside the best one the user has kept, at full size, before showing it.** Beside today's automatic picture alone the new ones looked like progress for hours.
- **A core has to rise to its centre.** M31's core came out of the stretch as a flat tan disc (0.70 to 0.79; in the kept picture 0.71 to 0.90) and the whole bulge looked dull. Measure the profile from the centre outwards, not
  the brightest value: that belonged to M32. And lift it by the light around each place: a curve that is steep where the light is nearly level multiplies the grain there (bright crumbs in the
  Canon's M31, seen only at 1:1).
- **Fullness is height above the sky.** M33's outer arms were as bright as in the kept picture (0.13 against 0.12) and still looked thin, because the sky was at 0.075 instead of 0.054.
- **What makes a galaxy look wrong is a broad cast.** Star light lies on a line: a cooler star or dust changes ln(G/R) by 0.49 of ln(B/R). The two kept pictures lie on it within 0.02; the olive M31 was 0.06 to 0.08 off.
- **Strength of colour: 0.30 (M33) and 0.33 (M31) at the 90th percentile in the kept pictures.** One gain for the whole galaxy is enough. Colour made vivid around the galaxy's own middle colour gave brown and blue patches.
- **Follow a galaxy's colour in rings through every step** (blue against red, core = 1). M31's blue disc was lost in star removal (up to 12 % of the bulge's red), in GraXpert (up to 27 % of the blue outside)
  and in the old finish (a fifth). Brightness alone shows none of it.
- **Stars and companions belong to the picture.** The four MTF passes plus reduction 2.5 made every star white; `curve_stars` gives M31 the orange and blue stars of the kept picture. `satellite_saturation` 0.3, tuned on one M31, greyed M32; at 1 it came out yellower than the core (0.34 against 0.26), though it is
  paler in the raw data (red/green 1.06 against 1.10). A companion gets what the core gets.
- **Green midway between red and blue makes every warm star the same orange, hue 30°, which looks brown when it is small and dim.** The raw M31 has 28 to 43°. It was meant for cameras that let infrared through (warm stars turn
  magenta there). The field itself tells which it is: warm stars with an IR-cut filter have 1.02 to 1.05 of midway, full-spectrum Canon and dual-band fields 0.74 to 0.96.
- **SPCC runs on the linear picture before the stars are taken out, so the star layer is calibrated: do not balance it again.** Making the average star white moved the warm stars of M31 towards red; with the white point
  of SPCC and their own green their hue is off by 0° instead of 5°, that of the blue ones by less than 1°. Only a layer whose average star is more than 10 % from white was not calibrated and is balanced.
- **As measured, stars look muted beside a galaxy** (user, 2026-12-27): there they are 1.5 times as colourful (M31 finished: 0.41 instead of 0.35; export2 has 0.40). Beside nebulae 1.5 made blue lamps of the brightest: Alnitak, and the glow around M45's stars (0.48; as measured 0.41, export2 0.40).
- **A stretch of faint dust may climb no more than in proportion** (`STEEP_DUST`, 1.0): M45's calm version at 1.33 had ragged, grainy scraps in its brightest cloud, at 1.14 still, at 1.0 it was smooth with the same levels. Neither stronger noise reduction nor the galaxies' limit of 1.5 helped.
- **The brightest cloud of a nebula reaches higher than block levels say** (`open` in `settleTone`, dust only): below Merope the brightest 0.2 % of the blocks lay at 0.88, but the blue of the cloud went on to 0.97 in streaks finer than a block. The tone curve pressed all of that into 0.86 to 0.93, and the user saw a completely flat patch: 0.25 and 0.11 of the raw contrast were left in the two brightest steps (12 to 50 px). Now the top is taken from the pixels (all but the brightest 0.01 %), and above the brightest parts the curve stays at least 0.85 steep, ending at 0.9: 0.49 and 0.41 left (the export2 picture has 0.34 and 0.40). One even slope from the bright parts to the top kept more (0.59 and 0.49), but in M45_2013, whose top lies at Maia, it dimmed the cloud below Merope. More larger detail on top of it brought little there and roughened the dark dust, so it stays at once. To judge such a place, put the raw data, stretched for that place alone, beside the picture.
- **Is a dark patch in the sky or on the sensor?** Take the single frames before alignment and follow the patch and the stars beside it from frame to frame: what goes with the stars is real, what stays is dust. The patch at the bottom right of M45_2013 follows the stars by -0.21 +- 0.21 while they drift 13 px; the untouched camera files show the full shadow, and calibration left a bright and a dark edge because the shadow in the flats lies slightly beside it. A star on the edge of the patch spoils the measurement; follow the dark edge alone.
- **Noise reduction at 90 % makes a map out of a bright core** (M33, 20 to 40 times above the noise). Best was: brightness as it was, colour cleaned gently; NXT works on a copy, the two are mixed by brightness.
- **Threads near the noise want light cleaning.** M45's lie 4 to 10 times above it: at 30 % before the stretch they stay threads, at 60 % and more they become broad patches. The grain that is left goes in `calm_noise`,
  which tells threads from noise; with 30 % of so much grain kept the sky was mottled, hence at most 0.003. Clusters of grain that vary by chance like structure stayed as dark specks, seen only at 1:1.
  Smoothing them away took the faint threads along; cutting what stands out far above the usual around it did not.
- **Never smooth a sky to no grain at all.** `raise_detail` measures the grain of the sky; at 0 nothing stood clear of it, it changed nothing and still reported "40 % more contrast" (M45). A step's report
  is no proof: compare the pictures before and after.
- **Two cameras blended: look at the nucleus.** In the M31 made of the Seestar's and the Canon's master it was green out to 10 px, turquoise in the finished picture. `mendCore` (core-colour.mjs) mends any
  colour no star light has, pink or green, when it fills the middle 6 px.
- **M45:** the strength of the raw colour is right; `vivid` made it cobalt. Its full levels gave plateaus with hard edges, the usual stretch a thin nebula: half way between is right. Raise detail in all channels alike,
  or blue meets its limit first and bright places turn yellow. Blend its stars as a plain screen.
- **One pixel must not steer a curve,** and a step that pushes grain down to exactly 0 makes the next ones take it for the border (`rowsOf`): keep pixels at 1e-4 or more.
- **Small galaxies:** no data.
- **Script for PixInsight:** `UndoFlag_NoSwapFile` does not exist there; copy a view with `cloneImage` (`agents/ops/image-mgmt.mjs`).

## Milky Way fields and star clusters from the data (2026-12-28)
Spec `docs/superpowers/specs/2026-12-28-measured-milky-way-design.md`. Three Canon fields (Aquila and Vulpecula/Cygnus 30D, Sagittarius/Scutum 70D) and the Double Cluster (10D).
- **Skyglow and Milky Way told apart.** The glow between the stars is mostly the light of stars too faint to be seen singly, and Gaia lists them down to magnitude 17. Their light in cells of 32 px, seen through the lens and in the colours of the camera (both from single stars), plus a smooth surface of degree 5: the surface is the skyglow. Likeness 0.98 on the three fields. Refused: fields the stars do not explain, e.g. a mosaic whose panels were flattened before they were joined (ratio 1.0).
- Gaia down to magnitude 17 has 17 million stars in a field of 70 degrees; asked in tiles of 256 px it takes about two minutes and is kept.
- **The star images carry the colour.** After sharpening more of the blue light sits in single stars, so the glow turns redder: a white fitted before it is wrong after it. Work the white out from the picture it is used on.
- **Dark specks on the star clouds are real**: at their places there is a third less star light than usual in the star layer, and at the places of removed stars the starless picture is 1 to 3 % brighter, not darker.
- **Weak edges**: the edge check of the preparation (strips brighter or noisier than the middle) cuts star clouds off; it is left out for this kind.
- **Ceiling of the camera** (untouched masters, height above the sky): Double Cluster 0.052 in every colour (green and blue full from magnitude 11, red from 9.5), Sagittarius 0.195, Vulpecula 0.06, Aquila 0.65. The ceiling is found from peaks that stop growing with the magnitude.
- **Do not stretch a star field twice.** After the strong stretch made for nebulae the clouds of Cygnus lay between 0.75 and 0.84; the tone step then lifted "the brightest" from 0.65 to 0.86 and squeezed everything above 0.69 into 0.89 to 0.93, with hard edges. No goal for the levels repairs that. One curve from the linear light keeps the clouds as they are; a field has little range (bright clouds at 0.41 to 0.63 of the highest light).
- **One curve per pixel still flattens the brightest clouds**, since they stand where it is flattest: the great cloud of Cygnus showed 6.5 % contrast at 4 to 10 px, the kept picture 10 %. Curve on the light smoothed over 40 px, finer structure on top in proportion: 9 %. The broad light has to end well below the top (0.62), or nothing fits on top of it: at 0.78 the Scutum cloud was a plateau.
- **The limit at the top belongs to the brightest channel, and into the curve.** Cut off in the colour step, M8 was a flat pink disc; eased there as well, the golden clouds went flat.
- **Try a setting for fields on all of them at once.** What was right for Cygnus (fixed bend of 2.2) left the middle clouds of Aquila and Sagittarius dim; the bend has to follow from the field. A bend below 2 gave Cygnus a hard top.
- **Haze:** 45 % of the light even the darkest fifth of the places within some 200 px have, taken off, sets the clouds apart.
- **A camera does not see star colours as an eye does.** Between a blue and a red star the 30D shows the right difference in red, but only 0.54 of the one in blue. In camera colours gold is salmon, blue is grey. `eyeOf` looks the light up on the line of starlight and gives the colour of a black body of that temperature on a screen. White has to be daylight (D65): with the Sun as white the clouds were khaki. A colour greener than starlight has to go back to the line completely; a quarter left there was khaki again.
- **Check cloud colours against Gaia, cell by cell** (light in BP and RP through the camera's response): they go together with 0.79 to 0.91, so differences between clouds are real and may be shown 2.6 times as strong; the blue of the star clouds in earlier hand-made versions was not.
- **Hydrogen among star clouds**: dust reddens starlight along one line in ln(R/G) against ln(B/G), hydrogen adds red alone and lies above it (North America, Pelican, Sadr: R/G 1.4 to 1.7 in the raw light). Shown at the strength of the clouds it is pale; the user saw it at once. Thick dust also reddens a little beyond the line (0.12 at BP - RP 1.97 in Vulpecula, which came out salmon), so the limit rises from 0.05 at 1.4 to 0.15 at 1.9.
- **A small nebula: look at the light it adds.** M16 and M17 stand among so many stars that all the light there is hardly redder than starlight. What they add to their surroundings (6 px against 34 px) lies 0.51 above the line, as M8 0.28 and M20 0.65, and is 0.65 to 0.78 of the light there. Star clouds add 0.2 at most, so the share tells them apart; the redness alone does not (M24 0.27), nor does it in weak places, where noise gives any value.
- **Colour of the faintest haze**: at the dimmest tenth of the places an error of the level of 0.015 to 0.022 of the height of the clouds is a colour error of 14 to 24 %. Against Gaia's stars, place by place: Cygnus red / green 14 % too low before, 1 % after; Sagittarius 7 to 8 % scatter before, 2 to 3 % after.
- **Stars in front of the clouds** need a limit of their own, per place. A gentler curve for all (`part` 0.015, 0.008 for 0.03) hardly changed anything, because in a rich field the curve hangs on other pixels. With 4 % per place the grain of the stars came near that of the kept pictures (Cygnus 30 to 35 against 19 to 34, before 32 to 47), and dark lanes hidden by streaks showed again.
- **Coma and trailing in wide fields** (17 mm, 16 s on a fixed tripod): BlurXTerminator with `correct_only` on a copy enlarged twice (`bxtPjsr(..., { correctOnly: true }, { enlarged: true })`) made stars round to the corners: length against width 1.49 in the middle and 1.79 in the corners before, 1.07 and 1.06 after. At normal size it only came to 1.2, the stars are too small for it. Not for every field: in Cygnus (30D, `prep.bxtEnlarged`) the streaks got shorter (1.83 to 1.62 px) but bright stars became square, with dark points beside them.
- **Star clusters**: part 0.05 with the usual power 1.3 and few 0.003 gives crisp stars with white cores and coloured rims; power 0.85 gave soft, grey ones.
- Without the Rust program (`npm run build:native`) one measurement of zones takes about 3 minutes on such a field instead of a second. A new worktree has none: link `native/pixmetrics/target`.

## Bright gas pressed flat, stars over it lost (2026-12-28, the Crescent)
The user saw it in the finished picture: the pink rim without any structure. Every step alone was harmless; together they were not. How it was found, and what to look for next time:
- **Change one step at a time on the saved mid-way pictures**, do not guess. The first two explanations (the detail step alone, the colour step) were wrong: without more detail the rim was even flatter.
- The stretch left the rim at 0.80 to 0.99. `raise_detail` cut a quarter of its pixels off at 1 (0.7 % before), and `settle_tone` pressed the flat band it was given into 0.86 to 0.90. The repair sits in `raise_detail` alone (`room`); a different curve in `settle_tone` as well added nothing the eye could see.
- **Try it on every nebula, at full size and as a whole.** Six versions measured well on the Crescent and failed elsewhere: the whole picture taken down dimmed the bar of M17; each colour by itself turned the Crescent's rim green; all colours alike and nothing more made M17's bar dull; the old limit near white (no more detail above 0.85) left the hot spot of the Bubble behind its surroundings, a grey hole; red held back more than the others tinted it blue-grey; half of the lost light given back to each colour left grey blotches in the core of M42, where the colours lie close together and some caught up with the strongest.
- **What works: a place that comes down gets paler by the same part, all its colours in proportion.** It glows, its hue stays, and no colour can overtake another.
- **A place must not come down by how much too much it was.** That was the first repair, and all its tests passed: the brightest gas came down furthest, ended level with the gas around it, and the crest of the Crescent was a smooth plateau again. Seen only at four times the size in the real run. What comes down now is the mean of the bright gas around a place, along one curve for the whole picture, so the order stays.
- **Then threads need their height back.** Taken down in proportion, they are pressed once more by `settle_tone`. Given back three times what was taken, bright gas gains about as much structure as the rest of the nebula; with five to eight times M17 looked like leather. Not at the edges of bright gas: there the boost draws a dark outline.
- **How to judge structure:** the spread of 1 to 8 px detail in Lab (brightness and colour together), after the finish divided by before, in steps of brightness. The curve should be level. More is not better. Do not count the old picture as the goal where it was cut off: the hard edges of a cut-off patch count as structure.
- **The stretch was suspected and left alone.** Red is at full scale in a third of the Crescent's ridge in `ghs-middle`, but its brightness still carries the threads. Easing red off below white, as galaxies do, gave the Crescent a little more colour and cost M17 and the Bubble structure; keeping the colour turned the Bubble's knot red and M42's Trapezium orange, keeping the brightness changed next to nothing (six versions tried).
- **Colour that comes from cutting off:** M17's bar looked white because red was cut off while green and blue still rose (light pink in the plain stretch); a hard-edged patch in the core of M42 was cyan-green because blue was cut off (light blue in the plain stretch).
- **Compare structure by its height above the sky, not by the plain spread:** a rim cut off at the top next to dark gaps reads as MORE contrast than one whose threads are there.
- **Stars:** `curve_stars` keeps a star from shining through bright gas too strongly; `star_protected_blend` with a protected core did it a second time. Count the stars over gas brighter than 0.5 that rise by less than 0.06.

## A star's own glow taken for nebula (2026-12-28, Alnitak beside the Horsehead)
A free run of the Horsehead had a blue patch of 16 px squares around Alnitak; the picture made two hours before `star-smooth.mjs` was built did not. Saving the layers after each step of the preparation showed the step at once.
- **Cause:** the step scaled one glow profile to every star. Alnitak's glow is broader than that: at 100 to 130 px its weaker sides show 2 to 3 times the scaled profile, its stronger ones just over the limit of 3. The fill around bright stars and the reflection lift then made more of it.
- **Repair:** the brightest 25 stars are judged by the glow they show, ring by ring: no less than on their weaker sides, no more than on the strongest. A glow falls ever more gently outwards; a patch of nebula ends at an edge. That tells the two apart without a fixed number.
- **Second case, seen only in the real run:** a blue spot at the top edge was the glow of a star just outside the picture. No star, no glow to measure. But star removal leaves most of a nebula where it is and takes starlight whole: of seven real patches 1 to 31 % had been taken, of two stars at an edge 74 and 100 %, of a small cluster of faint stars beside the Bubble 57 %. So light goes back only where more of it stayed than was taken.
- **Measured, light moved before and after both:** Horsehead 175 to 2.2, Canon M31 33.17 to 33.12, M42 6.2 to 5.8, Bubble 27.8 to 18.2 (the cluster stays with the stars). The Seestar M31 has nothing to move with tiles that overlap by half.
- **M33 changes in one place, without harm:** a star cloud right below a bright star, at (1283, 2413) of the Seestar master, is no longer moved. It is made of single faint stars and so fails the test for smooth light; before, the glow of the star beside it had counted as smooth and carried it over. 82 % of its light never left the galaxy, and at four times the size both versions look alike. Making the least size of a patch looser did not bring it back and was dropped: the size was not the reason. M45 has nothing to move, before or after.
- **Measure the dark sky on block medians, not on pixels:** the darkest tenth of the pixels is noise, and made the cluster look like nebula.
- **A star with real nebula around it still gives it back:** one in M42 at (2028, 933) glows 9 to 14 times as strongly as equally bright stars of the same picture. Compare with those before calling a haze a fault.
- **Test star layers on a field with a very bright star.** The step had been tried on M31, M45 and Milky Way fields, none with a star this far above the others.

## Black right-hand corners of Canon 30D stacks: over-subtracted amplifier glow (2026-12-29, a Cygnus field of 2007, 36 x 300 s)

- The deficit is the same absolute amount in red, green and blue (about 0.001 of full scale at the very corner), so it is additive and not lens darkening: the darks hold more of the glow than the lights.
- Repair on the linear stack: the master dark, smoothed over 14 px, minus its own row medians from the left half (or its row pattern comes back as a dark band), divided by the flat, raised to a power fitted per corner
  (the deficit falls off faster than the glow: 1.0 above, 1.5 below), times one height for all three channels, added.
- What is left (5 % of the glow) still became a blue cloud in the finished picture. Hydrogen hardly shows in blue, so the blue channel tells what is left in the corners; it is taken off all three channels.
- Leftover slopes of the sky in green and blue made the same gas orange in one place and pink in another. Over more than about 110 px, green and blue were held to a fixed share of the red gas, measured on the field (0.29 and 0.15).
- The trimming of weak edges (`autoCropBorder`) cut 294 px off the bright right side of this field. Set it to false when the stack's edges are clean.

## A star cloud through a telescope: M24 (2026-12-29, 9 x 300 s, Canon 10D, 2.4 x 1.6 degrees)

- A field of telescope size has too few stars above magnitude 9.5 to measure lens and colours by; now at least its 3,000 brightest are taken (`STARLIGHT.least`). M24 then has 1,572 usable ones.
- **Being let in is not enough.** At this scale the cloud is made of single stars: the starless layer had grain of 108 % of the height of its clouds and no clear places, and all five finishes were blotchy, empty or overdone.
  The light per cell with its stars follows Gaia's starlight 12 times above what is left over, for every surface from degree 1 to 5.
- What worked, outside the project's steps: skyglow off with a surface of degree 2 beside Gaia's starlight; stars and glow stretched apart; the light of the faint stars, spread over 20 px, laid under them;
  red gas and blue nebulae at their own strength only where their colour stands clearly above the grain, with a soft limit (a hard one made a false red blob in IC 1284).
