// Tools for the star layer: take the stars out, stretch them, blend them back.
import { haloAwareStretchPjsr } from '../../ops/bright-star-halo.mjs';
import { measureStarField, getStats, measureComparableDetail, measureShellTexture } from '../../ops/index.mjs';
import { starFieldOpts, pjsrOrThrow, starsCurvedIn, statsLine } from './shared.mjs';
import { kindOf } from '../finish-goals.mjs';

/**
 * Star-stretch limits, enforced for EVERY class: the profile's stars.stretch_midtone is a floor and
 * stars.stretch_iterations a ceiling (defaults 0.25 / 4). Each MTF pass multiplies faint values by about
 * (1-m)/m, so 0.20 x 5 lifts a 0.1 % halo ~1000x: on M42 (2026-11-20) it grew iota Ori's real ~60 px glow
 * into a 228 px cyan disc; 0.25 x 4 gave 96 px. Galaxies were already capped (profiles set 0.22 / 5).
 */
export function resolveStarStretch(brief, input = {}) {
  const sp = brief?.processingProfile?.stars || {};
  const floorM = sp.stretch_midtone ?? 0.25, capI = sp.stretch_iterations ?? 4;
  let midtone = input.midtone ?? floorM, iterations = input.iterations ?? capI;
  const caps = [];
  if (midtone < floorM) { caps.push({ param: 'midtone', requested: midtone, applied: floorM, key: 'stars.stretch_midtone' }); midtone = floorM; }
  if (iterations > capI) { caps.push({ param: 'iterations', requested: iterations, applied: capI, key: 'stars.stretch_iterations' }); iterations = capI; }
  return { midtone, iterations, caps };
}

/**
 * Star reduction on the STRETCHED star layer before the blend (2026-11-25, IC1396 dense Milky Way field: the
 * critic flagged "small, uniform discs ... the dense field competes with the nebula"; fewer stretch passes and a
 * lower blend strength barely changed it). A luminance gamma L' = L^g, RGB scaled by L'/L (star colour kept): the
 * faint wings and the faint stars drop much more than the cores (g 1.5: 0.3 -> 0.16, 0.9 -> 0.85), so discs shrink
 * and the field thins out. No morphological erosion (artifacts, see CLAUDE.md).
 * input.reduction > profile stars.reduction_gamma > 1 (off); clamped to 1..2.5.
 */
export function resolveStarReduction(brief, input = {}) {
  const prof = brief?.processingProfile?.stars?.reduction_gamma;
  const raw = input.reduction ?? prof ?? 1;
  const gamma = Math.min(2.5, Math.max(1, Number(raw) || 1));
  return { gamma, source: input.reduction != null ? 'agent' : (prof != null ? 'profile' : 'default') };
}

const OVER_GAS = ['emission', 'remnant', 'reflection'], PLAIN_SCREEN = { screen_blend_strength: 1, core_threshold_low: 1.01, core_threshold_high: 1.02, min_strength_fraction: 1 };   // no luminance reaches 1.01

/** PixelMath channel expressions for the luminance-gamma star reduction (symbols L,k). */
export function starReductionExprs(gamma) {
  const pre = `L = max(1e-6, 0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]); k = exp(${gamma}*ln(L))/L; `;
  return [0, 1, 2].map(c => pre + `$T[${c}]*k`);
}

export const TOOLS = {

  stretch_stars: {
    category: 'stretch',
    definition: {
      name: 'stretch_stars',
      description: 'Stretch a LINEAR star image using the Seti method: clip background pedestal, then iterative MTF. Produces tight, point-like stars on a black background. DO NOT use seti_stretch on already-stretched star images — they amplify background noise.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Star image view ID (must be linear)' },
          midtone: { type: 'number', description: 'MTF midtone (default and minimum 0.25 unless the class profile sets stars.stretch_midtone). Lower = brighter faint stars but bloated halos around bright stars.' },
          iterations: { type: 'integer', description: 'Number of MTF iterations (default and maximum 4 unless the class profile sets stars.stretch_iterations). Each pass multiplies faint halo light by ~(1-m)/m.' },
          halo_aware: { type: 'boolean', description: 'Default true: inside the footprint of a star with an extended halo (Alnitak, Alcyone) a log curve with the same faint-end slope replaces the MTF passes, so the halo is not lifted into a white disc; all other stars are unchanged. false = one curve for every star.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const classification = brief?.target?.classification || '';
      const { midtone, iterations, caps: profileCaps } = resolveStarStretch(brief, input);
      const haloAware = input.halo_aware !== false && brief?.processingProfile?.stars?.halo_aware !== false;
      for (const c of profileCaps) process.stderr.write(`[stretch_stars] PROFILE CAP (${classification}): ${c.param} ${c.requested} -> ${c.applied}\n`);

      // Seti star stretch method (proven in scripted pipeline):
      // 1. Check linearity — refuse if already non-linear
      // 2. Clip background pedestal (subtract median, rescale)
      // 3. MTF iterations: progressively lift faint stars while constraining bright ones
      const r = await ctx.pjsr(`(function () {   // haloAwareStretchPjsr loops over every pixel
        var w = ImageWindow.windowById('${input.view_id}');
        if (w.isNull) throw new Error('View not found: ${input.view_id}');
        var v = w.mainView;

        // Linearity guard: if max is very high but median is near zero,
        // data is likely already stretched (non-linear). Stars on black background
        // have median ~0 even when stretched, so check the 99th percentile of
        // non-zero pixels instead.
        var maxVal = v.image.maximum();
        var med = v.image.median();
        // Sample non-zero pixels to estimate stretch state
        var nonzeroAbove05 = 0;
        var nonzeroTotal = 0;
        var step = 16;
        for (var y = 0; y < v.image.height; y += step) {
          for (var x = 0; x < v.image.width; x += step) {
            var val = v.image.isColor ? Math.max(v.image.sample(x,y,0), v.image.sample(x,y,1), v.image.sample(x,y,2)) : v.image.sample(x,y);
            if (val > 0.005) {
              nonzeroTotal++;
              if (val > 0.5) nonzeroAbove05++;
            }
          }
        }
        var highFraction = nonzeroTotal > 0 ? nonzeroAbove05 / nonzeroTotal : 0;

        // If >30% of star pixels are already above 0.5, data is non-linear
        if (highFraction > 0.30) {
          return JSON.stringify({ alreadyStretched: true, highFraction: highFraction, maxVal: maxVal, med: med });
        } else {

        // Step 1: Clip background pedestal
        // Per-channel background clip (M8 8e51e505): Image.median() on a colour image returned the LOWEST channel's
        // level (~0), so red/green pedestals (0.0036/0.0008 vs blue 0) stayed under every faint star and the MTF passes
        // turned them orange (49% of faint stars orange/yellow, 11% white). Each channel now loses its own median.
        var meds = [];
        if (v.image.isColor) {
          for (var ch = 0; ch < 3; ch++) { v.image.selectedChannel = ch; meds.push(v.image.median()); }
          v.image.resetSelections();
        } else meds.push(med);
        med = Math.max.apply(null, meds);
        if (med > 0.00001) {
          var P = new PixelMath;
          var clipExpr = function (m) { return 'max(0, ($T - ' + m + ') / (1 - ' + m + '))'; };
          if (meds.length === 3) {
            P.useSingleExpression = false;
            P.expression = clipExpr(meds[0]); P.expression1 = clipExpr(meds[1]); P.expression2 = clipExpr(meds[2]);
          } else { P.expression = clipExpr(meds[0]); P.useSingleExpression = true; }
          P.createNewImage = false;
          P.use64BitWorkingImage = true;
          P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
          P.executeOn(v);
        }

        // Step 2: Seti MTF stretch — N iterations, MTF(m, x) = (1-m)*x / ((1-2*m)*x + m).
        // Halo-aware (agents/ops/bright-star-halo.mjs): inside the footprint of a star with an extended halo
        // (Alnitak) the blend uses fewer passes, so its halo is not lifted into a white disc.
        var m = ${midtone};
        ${haloAware ? haloAwareStretchPjsr(input.view_id, midtone, iterations) : `
        var mtfExpr = '(' + (1 - m).toFixed(6) + '*$T)/((' + (1 - 2*m).toFixed(6) + ')*$T+' + m.toFixed(6) + ')';
        for (var i = 0; i < ${iterations}; i++) {
          var P2 = new PixelMath;
          P2.expression = mtfExpr;
          P2.useSingleExpression = true;
          P2.createNewImage = false;
          P2.use64BitWorkingImage = true;
          P2.truncate = true; P2.truncateLower = 0; P2.truncateUpper = 1;
          P2.executeOn(v);
          processEvents();
        }
        var __bsh = null;`}
        v = ImageWindow.windowById('${input.view_id}').mainView;
        var finalMed = v.image.median();
        var finalMax = v.image.maximum();
        return JSON.stringify({ bgClip: med, bgClipPerChannel: meds, midtone: m, iterations: ${iterations}, finalMedian: finalMed, finalMax: finalMax, halo: __bsh });

        } // end else (linearity guard)
      })();`);
      const result = JSON.parse(r.outputs?.consoleOutput || '{}');

      // Handle already-stretched guard
      if (result.alreadyStretched) {
        return { type: 'text', text: `REFUSED: Star layer appears already non-linear (${(result.highFraction * 100).toFixed(0)}% of star pixels > 0.5, max=${result.maxVal?.toFixed(4)}). stretch_stars is designed for LINEAR input only. Do not re-stretch it.` };
      }

      const capPrefix = profileCaps.length
        ? 'PROFILE CAP (' + classification + '): ' + profileCaps.map(c => `${c.param} requested ${c.requested} → applied ${c.applied}`).join('; ') + '\n'
        : '';
      return { type: 'text', profileCaps: profileCaps.length ? profileCaps : undefined, text: capPrefix + `Stars stretched (Seti method): bgClip=${result.bgClip?.toFixed(6)}, midtone=${midtone}, ${iterations} iterations. Final: median=${result.finalMedian?.toFixed(4)}, max=${result.finalMax?.toFixed(4)}` +
        (result.halo?.applied ? `\nBright-star halo: footprint weight max ${result.halo.weightMax.toFixed(2)} (${(result.halo.weightMean * 100).toFixed(2)}% of frame) got a slope-matched log curve (a=${result.halo.logA}) that compresses halo levels; other stars unchanged.` : '') };
    }
  },

  // --- Stars ---
  star_protected_blend: {
    category: 'stars',
    definition: {
      name: 'star_protected_blend',
      description: 'HYBRID color-preserving star reintegration. In dark areas: normal RGB screen blend (gorgeous stars). In bright areas: luminance-only injection that preserves the target color ratios (prevents core washout). Smooth transition between modes. PRECONDITION: check_star_layer_integrity must have been called first.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Starless image view ID' },
          stars_id: { type: 'string', description: 'Stars-only image view ID' },
          strength: { type: 'number', description: 'Star blend strength (0.5-1.2; default: class profile, else 0.95; capped by the screen_blend_strength profile key when defined)' },
          core_threshold_low: { type: 'number', description: 'Luminance below which pure screen blend applies (default: class profile, else 0.60)' },
          core_threshold_high: { type: 'number', description: 'Luminance above which pure color-preserving mode applies (default: class profile, else 0.82)' },
          min_strength_fraction: { type: 'number', description: 'Minimum star strength fraction in brightest cores (default: class profile, else 0.10)' },
          pre_star_id: { type: 'string', description: 'Optional: pre-star view ID for post-blend color restoration. If provided, bright-area color ratios are restored from this reference after blending.' },
          reduction: { type: 'number', description: 'Star reduction gamma applied to a temporary copy of the stretched star layer before blending (1 = off, 1.3-2.0 typical; default: profile stars.reduction_gamma, else 1). Shrinks discs and thins dense fields; the star layer itself is not modified.' }
        },
        required: ['target_id', 'stars_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      if (brief?.dataDescription?.starless) {
        return { type: 'text', text: 'REFUSED: starless deliverable — stars are added later by the user. Do not blend stars; call begin_composition to enter composition.' };
      }
      const starsId = input.stars_id;
      const targetId = input.target_id;

      // Check precondition: star integrity must have been checked
      const integrityRecord = brief?._starIntegrity?.[starsId];
      if (!integrityRecord) {
        return {
          type: 'text',
          text: `REFUSED: No star layer integrity check found for "${starsId}". ` +
            `Call check_star_layer_integrity on the star layer FIRST, then retry star_protected_blend.`
        };
      }
      if (integrityRecord.unstretched) {
        return {
          type: 'text',
          text: `REFUSED: Star layer "${starsId}" appears UNSTRETCHED (median=${integrityRecord.median?.toFixed(6)}, ` +
            `nonzero=${integrityRecord.nonzero_pixel_count}). Stars will be invisible after blend. ` +
            `Call stretch_stars on the star layer FIRST, then re-run check_star_layer_integrity.`
        };
      }
      if (integrityRecord.verdict === 'FAIL') {
        return {
          type: 'text',
          text: `REFUSED: Star layer "${starsId}" FAILED integrity check (max=${integrityRecord.max_value?.toFixed(4)}). ` +
            `Fix the star layer first: apply soft rolloff (e.g. min($T, 0.95) or smooth compression above 0.65), ` +
            `then re-run check_star_layer_integrity before blending.`
        };
      }
      if (integrityRecord.turnsAgo > 15) {
        // Warn but don't refuse — stale check
      }

      // WI-16: remember compact star peaks (read-only measurement of the LINEAR star layer) so finish
      // can re-measure the same coordinates on the final view. Advisory; failure is non-fatal.
      try {
        const sfl = await measureStarField(ctx, starsId, { centerRadiusPx: starFieldOpts(brief).centerRadiusPx });
        if (Array.isArray(sfl.compactPeaks) && sfl.compactPeaks.length) brief._starPeaks = sfl.compactPeaks;
      } catch (e) { process.stderr.write(`[star_protected_blend] star peak capture skipped: ${e.message}\n`); }

      // PROFILE ENFORCEMENT: cap blend strength for galaxies
      const classif = brief?.target?.classification || '';
      // The layers of a finished picture (a steer, --base-run) give it back exactly with a plain screen. The caps and the protected core belong to a
      // star layer that was stretched for a new picture: here they dimmed the stars once more with every change (2026-12-24).
      const starProf = brief?.warmStart ? PLAIN_SCREEN : { ...brief?.processingProfile?.stars, ...(starsCurvedIn(brief, starsId) && (OVER_GAS.includes(kindOf(brief)) ? PLAIN_SCREEN : { screen_blend_strength: 1 })) };   // curve_stars has set how bright they are, over bright gas too
      let str = input.strength ?? starProf.screen_blend_strength ?? 0.95;
      const profileCaps = [];
      if (starProf.screen_blend_strength != null) {
        const maxStr = starProf.screen_blend_strength;
        if (str > maxStr && !brief?.warmStart) {
          process.stderr.write(`[star_protected_blend] PROFILE CAP: strength ${str} → ${maxStr} (profile limit for ${classif})\n`);
          profileCaps.push({ param: 'strength', requested: str, applied: maxStr, key: 'stars.screen_blend_strength' });
          str = maxStr;
        }
      }
      const srcOf = (inp, prof) => inp != null ? 'agent' : (prof != null ? `profile:${classif}` : 'default');
      const low = input.core_threshold_low ?? starProf.core_threshold_low ?? 0.60;
      const high = input.core_threshold_high ?? starProf.core_threshold_high ?? 0.82;
      const minFrac = input.min_strength_fraction ?? starProf.min_strength_fraction ?? 0.10;
      const thresholdSources = `core_threshold_low=${low} (${srcOf(input.core_threshold_low, starProf.core_threshold_low)}), core_threshold_high=${high} (${srcOf(input.core_threshold_high, starProf.core_threshold_high)}), min_strength_fraction=${minFrac} (${srcOf(input.min_strength_fraction, starProf.min_strength_fraction)})`;
      const capPrefix = profileCaps.map(c => `PROFILE CAP (${classif}): blend requested ${c.requested} → applied ${c.applied}\n`).join('');

      // Get pre-blend stats for logging
      const preStat = await getStats(ctx, targetId);

      // Record the pre-blend STARLESS composition's detail for the finish detail-gain advisory
      // (the blend modifies targetId in place, so measure now). Best effort.
      try {
        // inside the baseline ROI when prep fell back to one (2026-11-24), so the gain compares like with like
        if (brief) brief._lastStarlessComposite = { starlessId: targetId, outputId: targetId, detail: await measureComparableDetail(ctx, targetId, brief) };
      } catch { /* advisory only */ }

      // WI-26 C: measure the STARLESS input's shell texture now (the blend modifies targetId in place)
      // so finish can use it without opening anything. Advisory; never throws.
      try {
        if (brief) {
          const tm = await measureShellTexture(ctx, targetId, { roi: brief._roi });
          brief._preBlendTexture = { outputId: targetId, metrics: tm };
        }
      } catch { /* advisory only */ }

      // ================================================================
      // HYBRID BLEND: screen in dark areas, color-preserving in bright
      // ================================================================
      // Per-channel PixelMath with symbols for intermediate values.
      // L = target luminance (average of 3 channels)
      // SL = star luminance
      // prot = protection ramp (1.0 in dark, minFrac in bright core)
      // k = strength * prot
      // rgb = normal screen blend result
      // Lrgb = luminance-only screen (preserves color ratios)
      // cp = color-preserving: target color scaled by Lrgb/L
      // w = blend weight (0 in dark = pure screen, 1 in bright = pure color-preserving)
      // final = rgb*(1-w) + cp*w

      if (brief) (brief._blendedViews ||= new Set()).add(targetId);
      const coreStart = low;    // where color-preserving mode begins
      const coreEnd = high;     // where it's fully active
      const invRange = (1 - minFrac).toFixed(6);
      const range = (coreEnd - coreStart).toFixed(6);

      // Build per-channel expressions (R=0, G=1, B=2)
      // Star reduction on a temporary copy (never in place, so repeated blends do not compound).
      const red = resolveStarReduction(brief, input);
      let blendStars = starsId;
      if (red.gamma > 1) {
        blendStars = `${starsId}__red`;
        const ex = starReductionExprs(red.gamma);
        await pjsrOrThrow(ctx, `
          var s = ImageWindow.windowById('${starsId}'), o = ImageWindow.windowById('${blendStars}'); if (!o.isNull) o.forceClose();
          var r = new ImageWindow(s.mainView.image.width, s.mainView.image.height, s.mainView.image.numberOfChannels, 32, true, s.mainView.image.isColor, '${blendStars}');
          r.mainView.beginProcess(); r.mainView.image.assign(s.mainView.image); r.mainView.endProcess();
          var P = new PixelMath; P.expression = ${JSON.stringify(ex[0])}; P.expression1 = ${JSON.stringify(ex[1])}; P.expression2 = ${JSON.stringify(ex[2])};
          P.symbols = 'L,k'; P.useSingleExpression = false; P.createNewImage = false; P.rescale = false; P.truncate = true;
          if (!P.executeOn(r.mainView)) throw new Error('star reduction PixelMath failed'); 'ok';`);
      }
      const channelExprs = [0, 1, 2].map(c => {
        // All expressions share the same symbols but produce channel-specific output
        return [
          // L = target luminance (simple average for robustness)
          `L = (${targetId}[0] + ${targetId}[1] + ${targetId}[2]) / 3`,
          // SL = star luminance
          `SL = (${blendStars}[0] + ${blendStars}[1] + ${blendStars}[2]) / 3`,
          // protection ramp
          `prot = iif(L < ${coreStart}, 1.0, iif(L > ${coreEnd}, ${minFrac}, 1.0 - ${invRange} * (L - ${coreStart}) / ${range}))`,
          // effective star strength
          `k = ${str} * prot`,
          // normal RGB screen blend for this channel
          `rgb = 1 - (1 - $T) * (1 - ${blendStars}[${c}] * k)`,
          // luminance-only screen (same brightness but preserves color ratios)
          `Lrgb = 1 - (1 - L) * (1 - SL * k)`,
          // color-preserving: scale original channel by lum ratio
          `cp = min(${targetId}[${c}] * Lrgb / max(L, 0.001), 0.98)`,
          // blend weight: 0 in dark (pure screen), 1 in bright (pure color-preserving)
          `w = iif(L < ${coreStart}, 0.0, iif(L > ${coreEnd}, 1.0, (L - ${coreStart}) / ${range}))`,
          // final output
          `rgb * (1 - w) + cp * w`,
        ].join('; ');
      });

      await pjsrOrThrow(ctx, `
        var P = new PixelMath;
        P.expression = "${channelExprs[0].replace(/"/g, '\\"')}";
        P.expression1 = "${channelExprs[1].replace(/"/g, '\\"')}";
        P.expression2 = "${channelExprs[2].replace(/"/g, '\\"')}";
        P.useSingleExpression = false;
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        P.symbols = 'L, SL, prot, k, rgb, Lrgb, cp, w';
        execOrThrow(P, ImageWindow.windowById('${targetId}').mainView, 'star_protected_blend');
      `, 'star_protected_blend');

      // ================================================================
      // OPTIONAL: Post-blend color restoration from pre-star reference
      // ================================================================
      let restorationNote = '';
      if (input.pre_star_id) {
        const preId = input.pre_star_id;
        const restoreStart = coreStart;
        const restoreEnd = coreEnd;
        const restRange = (restoreEnd - restoreStart).toFixed(6);

        const restoreExprs = [0, 1, 2].map(c => {
          return [
            `Lp = (${preId}[0] + ${preId}[1] + ${preId}[2]) / 3`,
            `Lb = ($T[0] + $T[1] + $T[2]) / 3`,
            `restored = min(${preId}[${c}] * Lb / max(Lp, 0.001), 0.98)`,
            `wr = iif(Lp < ${restoreStart}, 0.0, iif(Lp > ${restoreEnd}, 1.0, (Lp - ${restoreStart}) / ${restRange}))`,
            `$T * (1 - wr) + restored * wr`,
          ].join('; ');
        });

        await pjsrOrThrow(ctx, `
          var P = new PixelMath;
          P.expression = "${restoreExprs[0].replace(/"/g, '\\"')}";
          P.expression1 = "${restoreExprs[1].replace(/"/g, '\\"')}";
          P.expression2 = "${restoreExprs[2].replace(/"/g, '\\"')}";
          P.useSingleExpression = false;
          P.use64BitWorkingImage = true;
          P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
          P.createNewImage = false;
          P.symbols = 'Lp, Lb, restored, wr';
          execOrThrow(P, ImageWindow.windowById('${targetId}').mainView, 'star_protected_blend');
        `, 'star_protected_blend');
        restorationNote = ` + color restoration from ${preId}`;
      }

      if (blendStars !== starsId) await ctx.pjsr(`var o = ImageWindow.windowById('${blendStars}'); if (!o.isNull) o.forceClose(); 'ok';`).catch(() => {});
      const postStat = await getStats(ctx, targetId);
      const staleNote = integrityRecord.turnsAgo > 15
        ? ' (NOTE: star integrity check is stale — consider re-checking)'
        : '';
      return {
        type: 'text',
        profileCaps: profileCaps.length ? profileCaps : undefined,
        text: capPrefix + `Stars blended (${low > 1 ? `plain screen: the picture's own stars, strength=${str}` : `HYBRID color-preserving, strength=${str}, core=[${low},${high}], min_frac=${minFrac}`}${restorationNote}${red.gamma > 1 ? `, star reduction gamma ${red.gamma} (${red.source})` : ''}). ` +
          `Pre: median=${preStat.median.toFixed(4)}, max=${(preStat.max ?? 0).toFixed(4)} → ` +
          `Post: ${statsLine(postStat)}${staleNote}${low > 1 ? '' : `\nThreshold sources: ${thresholdSources}`}`
      };
    }
  },

  blend_regions: {
    category: 'stars',
    definition: {
      name: 'blend_regions',
      description: 'Region graft: blend donor_view into base_view (IN PLACE) weighted by a mono mask_view (1 = donor, 0 = base). Use to graft a recalled champion region (strong IFN, clean core) into your composition. All three views must have the same dimensions (refuses otherwise; resample/align first).',
      input_schema: {
        type: 'object',
        properties: {
          base_view: { type: 'string', description: 'View modified in place (your composition).' },
          donor_view: { type: 'string', description: 'Source of the grafted region (e.g. a champion).' },
          mask_view: { type: 'string', description: 'Grayscale [0..1] weight: 1 = full donor, 0 = keep base.' },
          strength: { type: 'number', description: 'Global donor-weight multiplier 0..1.5 (default 1.0).' }
        },
        required: ['base_view', 'donor_view', 'mask_view']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const b = input.base_view, d = input.donor_view, m = input.mask_view;
      const s = Math.max(0, Math.min(1.5, input.strength == null ? 1.0 : input.strength)).toFixed(4);
      const geomR = await ctx.pjsr(`
        var wb = ImageWindow.windowById('${b}'); var wd = ImageWindow.windowById('${d}'); var wm = ImageWindow.windowById('${m}');
        var out;
        if (wb.isNull || wd.isNull || wm.isNull) { out = JSON.stringify({ ok:false, reason:'missing_view', base:null, donor:null, mask:null, mono:false }); }
        else {
          var ib = wb.mainView.image, id = wd.mainView.image, im = wm.mainView.image;
          var match = (ib.width===id.width && ib.height===id.height && ib.width===im.width && ib.height===im.height);
          out = JSON.stringify({ ok:match, reason: match?'ok':'geometry_mismatch', base:[ib.width,ib.height], donor:[id.width,id.height], mask:[im.width,im.height], mono: ib.numberOfChannels < 3 });
        }
        out;
      `);
      let geom = {};
      try { geom = JSON.parse(geomR.outputs && geomR.outputs.consoleOutput); } catch (e) { /* */ }
      if (!geom.ok) {
        const dims = geom.reason === 'missing_view' ? 'one or more views not found' : `base=${JSON.stringify(geom.base)} donor=${JSON.stringify(geom.donor)} mask=${JSON.stringify(geom.mask)}`;
        return { type: 'text', text: `REFUSED blend_regions: ${geom.reason || 'unknown'}. ${dims}. Resample/align donor and mask to base geometry before blending.` };
      }
      const preStat = await getStats(ctx, b);
      // Per-channel: w = clamp(mask*strength,0,1); out = base[c]*(1-w) + donor[c]*w.
      // Mono base → single expression on the lone channel (no [1]/[2]).
      const chExpr = (c) => `w = max(0, min(1, ${m} * ${s})); ${b}[${c}] * (1 - w) + ${d}[${c}] * w`.replace(/"/g, '\\"');
      if (geom.mono) {
        const monoExpr = `w = max(0, min(1, ${m} * ${s})); ${b} * (1 - w) + ${d} * w`.replace(/"/g, '\\"');
        await pjsrOrThrow(ctx, `
          var P = new PixelMath;
          P.expression = "${monoExpr}";
          P.useSingleExpression = true;
          P.use64BitWorkingImage = true;
          P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
          P.createNewImage = false;
          P.symbols = 'w';
          execOrThrow(P, ImageWindow.windowById('${b}').mainView, 'blend_regions');
        `, 'blend_regions');
      } else {
        await pjsrOrThrow(ctx, `
          var P = new PixelMath;
          P.expression = "${chExpr(0)}";
          P.expression1 = "${chExpr(1)}";
          P.expression2 = "${chExpr(2)}";
          P.useSingleExpression = false;
          P.use64BitWorkingImage = true;
          P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
          P.createNewImage = false;
          P.symbols = 'w';
          execOrThrow(P, ImageWindow.windowById('${b}').mainView, 'blend_regions');
        `, 'blend_regions');
      }
      const postStat = await getStats(ctx, b);
      return { type: 'text', text: `Region-grafted ${d} into ${b} via mask ${m} (strength ${s}). Pre: median=${preStat.median.toFixed(4)}, max=${(preStat.max ?? 0).toFixed(4)} → Post: ${statsLine(postStat)}` };
    }
  },

  // Standalone color restoration tool (can be used independently after any star blend)
  restore_star_color: {
    category: 'stars',
    definition: {
      name: 'restore_star_color',
      description: 'Post-blend color restoration: restores pre-star color ratios in bright areas while keeping post-star luminance (and stars). Use when star blend washed out color in the bright core. Requires the pre-star image to still be open.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Post-star image to repair (modified in-place)' },
          pre_star_id: { type: 'string', description: 'Pre-star reference image (must still be open)' },
          restore_start: { type: 'number', description: 'Luminance below which no restoration applies (default 0.60)' },
          restore_end: { type: 'number', description: 'Luminance above which full restoration applies (default 0.82)' }
        },
        required: ['target_id', 'pre_star_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const targetId = input.target_id;
      const preId = input.pre_star_id;
      const restoreStart = input.restore_start ?? 0.60;
      const restoreEnd = input.restore_end ?? 0.82;
      const restRange = (restoreEnd - restoreStart).toFixed(6);

      const preStat = await getStats(ctx, targetId);

      const restoreExprs = [0, 1, 2].map(c => {
        return [
          `Lp = (${preId}[0] + ${preId}[1] + ${preId}[2]) / 3`,
          `Lb = ($T[0] + $T[1] + $T[2]) / 3`,
          `restored = min(${preId}[${c}] * Lb / max(Lp, 0.001), 0.98)`,
          `wr = iif(Lp < ${restoreStart}, 0.0, iif(Lp > ${restoreEnd}, 1.0, (Lp - ${restoreStart}) / ${restRange}))`,
          `$T * (1 - wr) + restored * wr`,
        ].join('; ');
      });

      await pjsrOrThrow(ctx, `
        var P = new PixelMath;
        P.expression = "${restoreExprs[0].replace(/"/g, '\\"')}";
        P.expression1 = "${restoreExprs[1].replace(/"/g, '\\"')}";
        P.expression2 = "${restoreExprs[2].replace(/"/g, '\\"')}";
        P.useSingleExpression = false;
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        P.symbols = 'Lp, Lb, restored, wr';
        execOrThrow(P, ImageWindow.windowById('${targetId}').mainView, 'restore_star_color');
      `, 'restore_star_color');

      const postStat = await getStats(ctx, targetId);
      return {
        type: 'text',
        text: `Color restoration applied (ref=${preId}, range=[${restoreStart},${restoreEnd}]). ` +
          `Pre: median=${preStat.median.toFixed(4)}, max=${(preStat.max ?? 0).toFixed(4)} → ` +
          `Post: ${statsLine(postStat)}`
      };
    }
  },

  // Backward compatibility alias
  star_screen_blend: {
    category: 'stars',
    hidden: true,
    definition: {
      name: 'star_screen_blend',
      description: '[DEPRECATED — use star_protected_blend instead] Redirects to star_protected_blend with default core protection. Call check_star_layer_integrity on the star layer first.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Starless image view ID' },
          stars_id: { type: 'string', description: 'Stars-only image view ID' },
          strength: { type: 'number', description: 'Star blend strength (0.5-1.2, default 0.85)' }
        },
        required: ['target_id', 'stars_id']
      }
    },
    handler: async (ctx, store, brief, input, agentName) => {
      // Redirect to star_protected_blend
      return TOOLS.star_protected_blend.handler(ctx, store, brief, input, agentName);
    }
  },

  // --- Star removal ---
  run_sxt: {
    category: 'star_removal',
    definition: {
      name: 'run_sxt',
      description: 'StarXTerminator. LINEAR data: stars=true, unscreen=false. NON-LINEAR data: stars=true, unscreen=true (screen-blend-compatible stars). Galaxies: SXT leaves residuals on HII regions and knots; consider skipping for large spirals.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to extract stars from (modified in-place to become starless)' },
          is_linear: { type: 'boolean', description: 'True if image is linear (pre-stretch). Determines unscreen mode.' },
          overlap: { type: 'number', description: 'Star overlap parameter (default 0.10)' }
        },
        required: ['view_id', 'is_linear']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const beforeIds = (await ctx.listImages()).map(i => i.id);
      const unscreen = input.is_linear ? 'false' : 'true';
      const r = await ctx.pjsr(`
        var P = new StarXTerminator;
        P.stars = true;
        P.unscreen = ${unscreen};
        P.overlap = ${input.overlap ?? 0.10};
        P.executeOn(ImageWindow.windowById('${input.view_id}').mainView);
        'OK';
      `);
      if (r.status === 'error') {
        return { type: 'text', text: `SXT failed: ${r.error?.message}` };
      }
      // Find the new stars image
      const afterImgs = await ctx.listImages();
      const newImgs = afterImgs.filter(i => !beforeIds.includes(i.id));
      const starsView = newImgs.find(i => i.id.includes('stars') || i.id.includes('star'));
      const starsId = starsView?.id || `${input.view_id}_stars`;
      return { type: 'text', text: `SXT complete. Starless: ${input.view_id}, Stars: ${starsId} (unscreen=${unscreen})` };
    }
  },
};
