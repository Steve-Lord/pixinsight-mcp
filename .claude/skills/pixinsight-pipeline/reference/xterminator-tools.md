# Xterminator Tools (RC Astro) — PJSR Reference

All three are **native process modules** (.dylib), NOT scripts.

## StarXTerminator (SXT)

### Parameters
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `stars` | bool | false | Create separate star image (**the** key parameter) |
| `unscreen` | bool | false | Use unscreen method for star extraction |
| `overlap` | float | 0.20 | Tile overlap (0.05-0.75) |

### Critical Rules
- **Linear data**: `P.stars = true` only (NO `P.unscreen`). Get starless + stars via subtraction.
- **Non-linear data**: `P.stars = true; P.unscreen = true`. Stars are screen-blend compatible.
- `P.starmask` does NOT exist. `P.linear` does NOT exist.
- Star image name: `<viewId>_stars` (detect by diffing image list before/after)
- **Milky Way fields need `overlap` 0.5** (2026-12-28): with 0.20 so crowded a field comes out in square tiles of different brightness and colour. It also shifts the colour of what it leaves (Sagittarius 15 % too red).
- **It takes smooth light of a galaxy's bulge for stars**, in patches with straight edges like its tiles (M31, Seestar and Canon: up to 12 % of the red, 5 % of the blue; left a lilac spot). With `overlap` 0.50 instead of 0.20 (used for
  galaxies, about two seconds more) the patch is gone on the Seestar and half as strong on the Canon; `agents/ops/star-smooth.mjs` gives the rest back while both layers are linear (2026-12-27).

### Star Image Detection
```javascript
// Snapshot before
var before = [];
var wins = ImageWindow.windows;
for (var i = 0; i < wins.length; i++) before.push(wins[i].mainView.id);

P.executeOn(view);

// Find new images
var after = ImageWindow.windows;
for (var i = 0; i < after.length; i++) {
    if (before.indexOf(after[i].mainView.id) < 0) {
        // This is the star image
    }
}
```

### Non-Linear Star Extraction (Best Practice)
Avoids halo bloating from stretching linear stars:
1. Save pre-SXT checkpoint
2. Run SXT on linear main image (stars=true, no unscreen) — close linear stars
3. Stretch main image (HT + GHS)
4. Load pre-SXT checkpoint, apply identical stretch
5. Run SXT with `unscreen=true` on stretched pre-SXT image
6. Result: display-range stars compatible with screen blend

### Screen Blend Recombination
```javascript
// PixelMath screen blend: ~(~starless * ~(strength * stars))
P.expression = '~(~$T * ~(' + strength + '*' + starsId + '))';
P.useSingleExpression = true;
P.executeOn(starlessView);
```

## NoiseXTerminator (NXT)

### Parameters
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `denoise` | float | 0.70 | Denoising strength (0-1) |
| `detail` | float | 0.15 | Detail preservation (0-1) |

> **2026-12-05, tested on RC-Astro 2.6.x:** `denoise` is used only when `enable_color_separation=false`. With colour
> separation on, `denoise_intensity` / `denoise_color` set the strength and `denoise` is ignored. New instances inherit
> the LAST RUN's settings (GUI or script), so always set `enable_color_separation=false`,
> `enable_frequency_separation=false` and `iterations` alongside `denoise`. `detail` showed no measurable effect.
> In pipeline code use `nxtSettings('P', { denoise, ... })` (agents/ops/rc-astro.mjs), never bare assignments.
> Details: pjsr-gotchas.md, "Process defects from pardovot/pixinsight-mcp".

### Recommended Strategy: Multiple Light Passes
Prefer multiple gentle applications over fewer heavy ones. Over-denoising causes:
plastic/waxy look, faint star loss, blurred edges, color smearing, reduced depth.

| Stage | Target | denoise | detail | Purpose |
|-------|--------|---------|--------|---------|
| Linear RGB | Before SXT | 0.25 | 0.15 | Clean noise before star separation |
| Post-stretch L | After L stretch | 0.25 | 0.15 | Clean stretched luminance |
| Post-stretch RGB | After main stretch | 0.25 | 0.15 | Clean stretched color |
| Final (optional) | After LHE/HDRMT | 0.15 | 0.15 | Light cleanup of amplified noise |

Each application should be a single run at low denoise — NOT high denoise values.

Linear and starless, before a planned stretch, the project cleans much harder (60-90 %), because the noise is measured first. Galaxies: only where the noise shows; bright parts keep their brightness (`cleanLinear` in
`agents/ops/stretch-sequence.mjs`), else the core turns into smooth patches (M33, 2026-12-27).

```javascript
var P = new NoiseXTerminator;
P.denoise = 0.25;
P.detail = 0.15;
P.executeOn(view);
```

## BlurXTerminator (BXT)

> **2026-12-05:** the camelCase names in this table are NOT the PJSR names and are silently ignored (BXT then runs at
> the last run's settings). Real names: `correct_only`, `sharpen_stars` (0-0.7), `adjust_star_halos`, `sharpen_nonstellar`,
> `auto_nonstellar_psf`, `nonstellar_diameter`, `lunar_planetary`, `overlap`. In pipeline code use
> `bxtSettings('P', {...})` (agents/ops/rc-astro.mjs). The table and examples below keep the GUI labels for reference.

### Parameters
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `sharpenStars` | float | — | Star sharpening amount |
| `adjustStarHalos` | float | — | Halo adjustment (negative = reduce) |
| `sharpenNonstellar` | float | — | Extended feature sharpening |
| `correctOnly` | bool | false | Only aberration correction, no sharpening |
| `autoNonstellarPSF` | bool | true | Auto-detect PSF from stars |
| `nonstellarPSFDiameter` | float | — | Manual PSF diameter (0-8 px) |
| `luminanceOnly` | bool | false | Process luminance only |

### Two-Pass Best Practice
1. **Pass 1 (correctOnly)** — before color calibration:
   ```javascript
   P.correctOnly = true;
   P.sharpenStars = 0.50;
   P.sharpenNonstellar = 0.75;
   ```
2. **Pass 2 (sharpening)** — after color calibration:
   ```javascript
   P.correctOnly = false;
   P.sharpenStars = 0.25;
   P.sharpenNonstellar = 0.50;
   P.adjustStarHalos = -0.25;
   ```

### BXT on a 2x enlarged copy (`prep.bxtEnlarged: true`, an option, off by default, 2026-12-23)
`bxtPjsr(viewId, settings, { enlarged: true })` in `agents/ops/rc-astro.mjs`: copy, enlarge 2x, BXT, reduce, write the pixels back.
Half of a star's light lies within (px, green), BXT correct + NXT 0.30 + BXT sharpen:

| Data | 1x as always | both passes enlarged |
|---|---|---|
| one sharp night (425 x 30 s), centre | 1.82 | 1.49 |
| Rosette master 30 s + 60 s, centre | 1.77 | 1.62 |
| M33 master, centre | 2.06 | 1.90 |
| Rosette, star layer of the real preparation, whole field | 1.83 | 1.89 (better in the middle, worse at the ends) |
| M33, the same | 2.09 | 2.00 |

- **No gain for the stars in finished pictures** (giga-run `--no-ai`, M33, Rosette HOO and RGB): their width stays the same or grows a little.
- Fine grain is about halved, partly only from the resizing. Dust and globules look equally sharp.
- HOO: more OIII light is left around some bright stars after SXT, seen as a blue glow (cluster stars of the Rosette).
- M33: NGC 604 survives the star removal. At 1x SXT takes it for a star; prep now puts it back (`agents/ops/star-nebula.mjs`), so this is
  no longer a reason to enlarge.
- HOO stars do not change: they come from the RGB config through `run-pipeline`, which does not know the option.
- **How to reduce matters.** `Resample` lines up pixel centres: enlarging with Lanczos3 keeps every old pixel, and reducing with
  Mitchell-Netravali puts the stars back within 0.002 px. `IntegerResample` averages 2 x 2 and moves the image 0.22 px each time.
  Reducing with Catmull-Rom leaves stars 1.06 px wide, too few pixels for a round star.
- The image itself is never resized, so it keeps its plate solution and header. A full Seestar frame takes 10 s per pass.
- Judge star width by several measures. A Gaussian fit to stars this small overstated the gain.

### Lunar/planetary mode (tested 2026-12-20, PI 1.9.6, single OM-1 II DxO DNG of the gibbous moon)
```javascript
var P = new BlurXTerminator;
P.correct_only = false; P.lunar_planetary = true;
P.auto_nonstellar_psf = false;      // no stars to measure: the PSF must be given
P.nonstellar_diameter = 4.5;        // = measured limb LSF FWHM in px
P.sharpen_nonstellar = 0.70;
P.sharpen_stars = 0; P.adjust_star_halos = 0;
P.executeOn(view, false);
```
- Set `nonstellar_diameter` to the FWHM measured on the LIT limb (processing-knowledge.md "Lunar from a single DxO DNG").
- Applied to LINEAR data; 3.4 s on a 1832 px square RGB crop.
- Bracket, measured on the limb (LSF FWHM px / bright rim inside the limb, % of the plateau; original 4.75 / 1.9 %):

  | diameter | amount | FWHM | rim |
  |---|---|---|---|
  | 3.0 | 0.70 | 2.50 | 5.5 % |
  | **4.5** | **0.70** | **2.50** | **5.4 %** |
  | 6.0 | 0.70 | 2.50 | 8.5 % |
  | 7.5 | 0.70 | 2.50 | 14.1 % |
  | 4.5 | 0.40 | 3.50 | 3.6 % |
  | 4.5 | 1.00 | 2.25 | 10.4 % |

  A diameter above the measured FWHM only adds rim. The amount sets sharpness. No setting left a dark trench outside the limb, and sky noise
  was unchanged.

## BXT/NXT on terrestrial-foreground images (aurora/nightscape, tested 2026-12-04, PI 1.9.6)
- **Correction 2026-12-30: do not use BXT on these frames.** The recipe below was noted as clean, but the finished pictures have
  black pits where stars were, and the brightest star of `_5104399` is a cluster of black holes (also pits in `_B112979`).
  DxO's DNGs are already sharpened and the wide-angle stars are not round. Leave BXT and NXT out; DxO's noise reduction is enough.
  The notes below stay for the mask and parameter-name findings. See "Aurora from DxO DNGs" in processing-knowledge.md.
- Running BXT (stars 0.55) + NXT on a STRETCHED, LHE'd frame with trees/houses/blown lights gave: a faint dot turned into a
  black ring with magenta core, magenta/black blobs with red contours in clipped house lights, smeared foliage with dark halos,
  and a ~10 px bright strip along the frame edge.
- Fix that worked: run both on the LINEAR (matrix + WB applied) data, mirror-padded by 128 px (PixelMath createNewImage with
  newImageWidth/Height and `pixel(img,xs,ys,c)` with mirrored coords), crop back via `pixel(pad,x()+128,y()+128,c)`, and keep
  the result on the sky only through a per-frame foreground mask (dark absolute + dark relative to a sigma-30 blurred sky level
  + large bright/clipped blobs; star-sized blobs dropped). BXT sharpen_stars 0.55 / sharpen_nonstellar 0 / correct_only false, NXT denoise 0.6 detail 0.15.
  20 MP on M-series: BXT 18 s, NXT 13 s.
- MorphologicalTransformation.structureSize max is 25, and in a quick test setting only structureSize barely changed the mask
  mean (dilation 25 on a thin mask: 0.0786 -> 0.0830). Blur + threshold is a reliable dilation/erosion/closing substitute.
- BXT/NXT also BRIGHTEN the sky in broad patches (hundreds of px, ~+10% of the sky median) next to dark silhouettes like trees.
  Keeping their full output on the sky (even level-matched under the mask) left a pale band following the mask outline. What
  worked: keep only the fine-scale part of delta = out - in: `in + (1-fg)*(delta - (1-st)*lowpass)`, where lowpass is a
  normalised sky-weighted Gaussian (sigma 6) of delta with weight (1-fg)*(1-st). st is a star mask (luminance > 1.25x its
  sigma-8 blur, grown and feathered with sigma-4 blurs, ~0.7% coverage); stars keep the full delta, so BXT's star/halo work
  survives. Without st, the high-pass throws away BXT's halo shrink and stars get a strong coloured glow. Use
  adjust_star_halos -0.5 for bright stars.
- PJSR parameter names for the RC-Astro suite 2.6.x are snake_case: `correct_only`, `sharpen_stars`, `sharpen_nonstellar`,
  `adjust_star_halos` / `adjust_halos`, `auto_nonstellar_psf`, `nonstellar_diameter` (NOT `nonstellar_psf_diameter`, which does not exist; checked 2026-12-05); NXT `denoise`, `detail`, `iterations`,
  `enable_frequency_separation`. Assigning camelCase names (`B.sharpenStars=...`) just adds a JS property and is SILENTLY ignored:
  BXT then runs at its stored defaults (fresh instance here: correct_only=true, sharpen_stars 0.54, halos +0.29). List a fresh
  instance's properties with `for (k in new BlurXTerminator)` when in doubt. Found 2026-12-04 in the aurora helpers.
- Memory: suite 2.6.11 on macOS uses CoreML (mlpackage). Each BXT/NXT run keeps ~0.5 GB after the window closes; there is no
  documented setting to release it, so restart PixInsight every ~15-20 frames in batches.
  Reusing one BXT/NXT instance across frames does not help (2026-12-04, 10 full-res frames each way, fresh PixInsight):
  new instance per frame +0.33 GB/frame, one shared instance +0.35 GB/frame. The retention is per execution, not per instance.
