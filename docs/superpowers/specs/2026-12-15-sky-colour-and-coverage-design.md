# Empty-sky colour reference and low-coverage repair (2026-12-15)

Short design. Approved by the user ("Yes, build both") after the IC1805 30D steers E-G (run 1f63f975).

## Why

- **Teal sky.** Prep's BackgroundNeutralization, and SPCC's own background neutralisation (default on), take the
  whole image as "background". In a field full of faint Hα (IC1805), that background is faint nebula, so red is
  pulled down and the truly empty sky goes teal-blue. A's starless dark sky: G-R +0.017, B-R +0.021 at full
  coverage; the user's approved IC1805_30D has about half that. The linear stack before neutralisation is even
  (block ratios within 2 %). Masked curves in a steer cannot fix a cast that covers the whole sky.
- **Crops eat the nebula.** One IC1805 night is rotated ~12°, so the coverage map has a 26/62-sub triangle across
  the top right (up to ~580 px deep), a 26-sub strip down the right side, and 16-sub wedges. The user's version
  keeps 94 % of the frame: thin strips trimmed, the rest cleaned. This morning's corner-wedge prep trim keeps 82 %,
  and G after three steer crops keeps 78 %, which costs the Heart's right side and bottom.

## Decisions

1. **Empty-sky neutralisation, after SPCC, on the full frame** (before autocrop / corner wedges), RGB workflows only:
   - Use 64-px blocks, excluding a 6 % border. When a coverage map is known, also exclude blocks below full
     coverage.
   - Take the darkest 10 % of blocks by luminance median (at least 12 blocks) as the empty-sky reference. Per channel,
     the reference is the median of those blocks' medians.
   - Add a per-channel offset so all three references equal the highest one, which adds no clipping.
   - Opt out with `config.prep.skyNeutral = false`. The prep cache key gains `skyneutral:v1`.
   - BN before SPCC stays, because SPCC wants a roughly neutral start.
2. **`run_background_neutralization` tool** uses the same empty-sky reference instead of the whole image. On a
   non-linear image (median > 0.03), the offset tapers off above the sky: full weight up to sky + 0.02, zero by
   sky + 0.17. That way a steer can neutralise the sky of a finished image without tinting the nebula.
3. **Low-coverage levelling in prep**, right before 1, when a coverage map is found:
   - Source: `config.files.coverage`, else a `coverage_*.json` beside the RGB master whose grid matches the frame
     (w = ceil(W / factor), h = ceil(H / factor)). Skipped with `files.centerCrop`, because the offsets are unknown.
   - Each coverage level below the maximum that covers ≥ 0.5 % of the frame is a zone, processed from the highest
     coverage down.
   - Per channel, the zone's 20th-percentile level is moved to that of the higher-coverage pixels within 256 px of
     it. The offset is weighted 0 at the zone boundary, ramping to 1 at 128 px inside the zone (a feather inward
     only).
   - Opt out with `config.prep.coverageLevel = false`. The cache key gains `covlevel:v1`.
   - Not in scope (my call): denoising or desaturating single-night corners in prep. NXT and the finish handle noise.
4. **Smaller trims.**
   - The corner-wedge prep trim is capped at 4 % per side (`maxTrim`). A wedge deeper than that is left in place and
     noted.
   - `crop_edges` is capped at 6 % per side (was 25 %).
5. **Steer rules.**
   - Low-coverage zones are levelled, not cropped: region_mask plus per-channel curves, then crop_edges only for
     thin strips.
   - A colour cast over the whole sky gets run_background_neutralization on `starless`.

## Left to the builder

The block size, sample stride, and how the weights are interpolated inside PJSR.

## Changes after the first live run (2026-12-16, IC1805 run 00760a97)

- The levelling measures the median step on 64 px strips either side of each boundary (not a 20th percentile within 256 px).
- Each separate (4-connected) piece of a zone, at least 0.5 % of the frame, gets its own offset.
- The offset is full inside the zone and blended ±32 px across the boundary (a ramp from 0 at the boundary left the step at the line).
- The levelling and a tapered empty-sky neutralisation run again on each stretched starless image after its post-stretch NXT (`stretchedSkyPass`), because the stretch makes tiny linear steps visible. A frame that no longer matches the map is refused.
- Steers get `level_coverage` and must not mask a low-coverage zone for its own curves or colour.
- After the levelling, each low-coverage piece (down to 0.1 % of the frame) has its sky colour matched to the full-coverage sky, measured on the same luminance band and faded out from sky + 0.02 to sky + 0.17 (`matchEdgeColour`), before the neutralisation. Tried and dropped: a colour blur (no effect) and a desaturation weighted by sqrt(max/n) − 1 (over-corrected the 16-sub strip, left the 26/52-sub zones blue).
