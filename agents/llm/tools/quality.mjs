// Tools that run the finish checks one by one, or all together.
import { evaluateFinishGates } from './finish-gates.mjs';
import { summarizeGateMetrics } from './gate-report.mjs';
import { starMinContrast, gateThreshold, FWHM_HARD, BURN_CLIP, BRIGHT_BLOCK_LEVEL, LOOK_GATE_NOTE, TONAL } from '../gate-contract.mjs';
import {
  checkStarQuality, checkRinging, checkSharpness, scanBurntRegions, checkSaturation, checkTonalPresence, checkStarLayerIntegrity,
  getStats, checkBrightChroma, checkHighlightTexture,
} from '../../ops/index.mjs';
import { starFieldOpts } from './shared.mjs';
import { saturationThresholds, measureStage, METRIC_STAGES } from './gate-measures.mjs';
import { starRolloffExpr } from '../../ops/star-guards.mjs';

/**
 * run_scnr is refused on broadband supernova remnants and planetary nebulae: their teal/green is real OIII signal,
 * not a cast (Veil run b775abd4: SCNR 0.3 dulled the OIII filaments the previous run kept). Narrowband palettes keep
 * their own SCNR touch. Returns null when allowed, else the refusal text.
 */
/**
 * Advisory after a black-point clip: the sky sits within SKY_CRUSH_MARGIN of the class floor. M17 6d2594ac:
 * levels shadows 0.03 after a toe-lowering curve left the sky at 0.048 before stars (final p10 0.040); the critic
 * flagged a crushed background on every M17/NGC2024 run. A toe curve holding the sky ~0.07 still passed every gate.
 */
/**
 * check_tonal_presence on a view that has not had star_protected_blend yet. The finish gate measures the composite
 * WITH stars, and the blend lifts the subject more than the sky: M17 6d2594ac 3.15 -> 3.94, rebuild 2.57 -> 3.09,
 * 7ff34369 3.19 -> 3.54. Run 7ff34369 read 2.38-2.63 before stars, lifted the nebula with two curves and blew the core
 * (critic 5.6). Returns guidance replacing the lift instruction when the pre-star reading is >= PRE_STAR_MIN_SEP.
 */
export const PRE_STAR_MIN_SEP = 2.3; // 7ff34369 first read 2.38x; +0.35-0.8x from stars reaches ~2.7-3.2x
export function preStarTonalNote(brief, viewId, separation) {
  if (!brief || brief.dataDescription?.starless || brief.processingProfile?.stars?.prominence === 'none_if_starless') return '';
  if (brief._blendedViews?.has?.(viewId) || /star/i.test(String(viewId || ''))) return '';
  if (typeof separation !== 'number' || separation < PRE_STAR_MIN_SEP || separation >= 3) return '';
  return `\n\nPRE-STAR READING (${separation.toFixed(2)}x): ${viewId} has no stars blended yet, and the finish gate measures the ` +
    `composite WITH stars, which typically adds 0.35-0.8x (M17: 2.57 -> 3.09, 3.15 -> 3.94). Do NOT lift the subject yet: blend the ` +
    `stars on a clone and re-check that composite. Lift the subject (one masked midtone lift) only if the composite is still < 3x. ` +
    `M17 run 7ff34369 lifted at 2.4-2.6x before stars and blew the core to white.`;
}

export const TOOLS = {

  // --- Quality Gates (automated, code-based — cannot be bypassed) ---
  run_quality_gates: {
    category: 'quality_gate',
    definition: {
      name: 'run_quality_gates',
      description: 'Run the full finish gate battery on a view WITHOUT finishing (read-only). Returns [GATE BATTERY: PASS|FAIL] with the exact texts finish would produce, plus one metric line per dimension: every blocking problem at once. The aesthetic critic is skipped unless include_aesthetic=true. With variant_id the result is stored on that variant.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to evaluate (must be open in PixInsight)' },
          include_aesthetic: { type: 'boolean', description: 'Also run the independent aesthetic critic (slow; default false)' },
          include_reference: { type: 'boolean', description: 'Compare to the registered reference image when one exists (default true)' },
          variant_id: { type: 'string', description: 'Optional: persist the gate result into this variant\'s metadata' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, store, brief, input, agentName) => {
      const res = await evaluateFinishGates(ctx, store, brief, input.view_id, agentName, {
        mode: 'run',
        aesthetic: !!input.include_aesthetic,
        reference: input.include_reference !== false,
        variantId: input.variant_id,
      });
      const { failures, warnings, metrics, stats } = res;
      const f = (v, d = 3) => (typeof v === 'number' && isFinite(v) ? v.toFixed(d) : '?');
      const lines = [];
      const m = metrics;
      if (m.stars) lines.push(`stars: contrast=${f(m.stars.starBgContrast, 1)}x FWHM=${f(m.stars.medianFWHM, 1)}px count=${m.stars.starsFound ?? '?'}`);
      if (m.core) lines.push(`core: relContrast=${f(m.core.coreRelContrast)} ratio=${f(m.core.ratio, 2)} coreFraction=${f(m.core.coreFraction)}`);
      if (m.detail) lines.push(`detail: brightness=${f(m.detail.subjectBrightness)} contrast=${f(m.detail.contrastRatio, 1)}x detail=${f(m.detail.detailScore, 6)}`);
      if (m.saturation) lines.push(`saturation: P90=${f(m.saturation.p90S)} subjectPixels=${m.saturation.subjectPixelCount ?? '?'}`);
      if (m.dust) lines.push(`dust: ${m.dust.pass ? 'pass' : 'FAIL'} ${m.dust.details || ''}`.trim());
      if (m.noise) lines.push(`noise: bg=${f(m.noise.bgNoise, 4)} dust=${f(m.noise.dustNoise, 4)}`);
      if (m.tonal) lines.push(`tonal: separation=${f(m.tonal.separation, 2)}x roi=${m.tonal.roi_confidence ?? '?'}`);
      if (m.texture) lines.push(`texture: verdict=${m.texture.verdict ?? '?'}`);
      if (m.palette) lines.push(`palette: ${m.palette.summary || ''}`);
      lines.push(`image: median=${f(stats.median, 6)} max=${f(stats.max ?? 0, 4)}`);
      if (input.variant_id && store && typeof store.saveVariantMetrics === 'function') {
        try {
          store.saveVariantMetrics(agentName, input.variant_id, {
            pass: failures.length === 0, failures: failures.length, warnings: warnings.length,
            failedGates: res.failedGates.map(g => g.gate), metrics: summarizeGateMetrics(metrics),
          });
        } catch (e) { lines.push(`(could not persist to ${input.variant_id}: ${e.message})`); }
      }
      return {
        type: 'text',
        text: `[GATE BATTERY: ${failures.length ? 'FAIL' : 'PASS'}] ${failures.length} failures / ${warnings.length} warnings\n` +
          (failures.length ? `Failures:\n${failures.map(x => '  - ' + x).join('\n')}\n` : '') +
          (warnings.length ? `Warnings:\n${warnings.map(x => '  - ' + x).join('\n')}\n` : '') +
          `Metrics:\n${lines.map(x => '  ' + x).join('\n')}`
      };
    }
  },

  check_star_quality: {
    category: 'quality_gate',
    definition: {
      name: 'check_star_quality',
      description: 'Star gate: PASS when median FWHM is within the contract limit (advisory for galaxies), colour diversity > 0.05 and star/background contrast is above the profile minimum. FAIL = bloated or colourless stars. Run on the final composite with stars.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID of the final image (must include stars)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      // Per-profile brightness threshold (single source: gate-contract)
      const prominence = brief?.processingProfile?.stars?.prominence || 'balanced';
      const minContrast = starMinContrast(brief?.processingProfile);
      const fwhmLimit = gateThreshold(brief?.processingProfile, 'stars.fwhm_hard', FWHM_HARD);
      const isGalaxyQ = (brief?.target?.classification || '').startsWith('galaxy');
      const result = await checkStarQuality(ctx, input.view_id, { minContrast, fwhmHard: fwhmLimit, ...starFieldOpts(brief) });
      const brightnessOk = (result.starBgContrast || 0) >= minContrast;
      const overallPass = result.pass && brightnessOk;
      const status = overallPass ? 'PASS' : 'FAIL';
      let text = `[STAR QUALITY GATE: ${status}] ${result.details}\n` +
        `  Median FWHM: ${result.medianFWHM?.toFixed(2) || 'N/A'}px (limit: ${fwhmLimit}px${isGalaxyQ ? '; advisory for galaxies' : ''})\n` +
        `  Color diversity: ${result.colorDiversity?.toFixed(3) || 'N/A'} (limit: 0.05)\n` +
        `  Stars found: ${result.starsFound || 0}, measured: ${result.starsMeasured || 0}\n` +
        `  Star brightness: median peak=${result.medianPeak?.toFixed(3) || 'N/A'}, ` +
        `contrast=${result.starBgContrast?.toFixed(1) || 'N/A'}× vs bg=${result.bgMedian?.toFixed(4) || 'N/A'} ` +
        `(limit: ${minContrast}× for ${prominence} stars)`;
      // WI-16: advisory star-field block (compact-peak detection, local-bg FWHM, ellipticity, centre/edge, abs prominence)
      if (result.starField && result.starField.text) {
        const sf = result.starField;
        text += `\n  ${sf.text}` +
          `\n  (advisory only/PROVISIONAL; blocking metric stays contrast=${result.starBgContrast?.toFixed(1) || 'N/A'}x. Median FWHM here is local-background, uncapped walk, knots rejected; centre zone r=${Math.round(sf.centerRadiusPx || 0)}px)`;
      } else if (result.starField && result.starField.error) {
        text += `\n  star field metric unavailable: ${result.starField.error}`;
      }
      if (!brightnessOk) {
        text += `\n  FIX: Stars are too dim. Increase star_protected_blend strength, use brighter stretch_stars (lower setiMidtone or more iterations), or boost star layer brightness with curves before blending.`;
      }
      return { type: 'text', text };
    }
  },

  check_ringing: {
    category: 'quality_gate',
    definition: {
      name: 'check_ringing',
      description: 'Automated quality gate: detects concentric ring artifacts (HDRMT ringing) around the brightest region. Computes radial brightness profile (150 radii x 36 angles) and counts derivative oscillations. PASS: <= 1 oscillation. FAIL: >= 3 oscillations with amplitude > 0.01.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to check for ringing artifacts' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await checkRinging(ctx, input.view_id);
      const category = brief?.target?.classification || 'unknown';

      // Category-aware interpretation: edge-on galaxies have natural radial oscillations
      const morphologyConflict = ['galaxy_edge_on', 'galaxy_spiral'].includes(category);
      const blocking = !morphologyConflict; // only blocking for non-galaxy targets

      let status, interpretation;
      if (result.pass) {
        status = 'PASS';
        interpretation = '';
      } else if (morphologyConflict) {
        status = 'ADVISORY';
        interpretation = `\n  NOTE: ${category} targets have natural radial brightness oscillations (disk + dust lane). ` +
          `High oscillation count likely reflects STRUCTURE, not processing artifacts. ` +
          `This is NOT blocking for ${category}. Focus on edge overshoot and halo artifacts instead.`;
      } else {
        status = 'FAIL';
        interpretation = `\n  This indicates likely HDRMT or sharpening artifacts. Revert and reduce enhancement.`;
      }

      return {
        type: 'text',
        text: `[RINGING GATE: ${status}${morphologyConflict ? ' — morphology conflict' : ''}] ${result.details}\n` +
          `  Oscillations: ${result.oscillations} (limit: 1)\n` +
          `  Max amplitude: ${result.maxAmplitude?.toFixed(4) || 'N/A'}\n` +
          `  Brightest region center: [${result.center || 'N/A'}]` +
          `  Blocking: ${blocking}` +
          interpretation
      };
    }
  },

  check_sharpness: {
    category: 'quality_gate',
    definition: {
      name: 'check_sharpness',
      description: 'Measure sharpness as CREDIBLE detail (star-rejected Sobel energy minus the image\'s own noise floor) over the subject blocks, optionally restricted to a ROI. Returns detailCredible (the score), plus detailRaw/detailWeber and a noise-dominated flag. Use this to compare candidates — it is a RELATIVE metric, not pass/fail.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to measure' },
          roi_x: { type: 'number', description: 'ROI x offset (optional, defaults to center 50%)' },
          roi_y: { type: 'number', description: 'ROI y offset' },
          roi_w: { type: 'number', description: 'ROI width' },
          roi_h: { type: 'number', description: 'ROI height' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const roi = (input.roi_x != null && input.roi_w != null)
        ? { x: input.roi_x, y: input.roi_y, w: input.roi_w, h: input.roi_h }
        : undefined;
      const result = await checkSharpness(ctx, input.view_id, roi);
      return {
        type: 'text',
        text: `[SHARPNESS] ${result.details}`
      };
    }
  },

  scan_burnt_regions: {
    category: 'quality_gate',
    definition: {
      name: 'scan_burnt_regions',
      description: `Global burn scan in 50x50 blocks: a block is burnt when > 3% of its pixels exceed ${BURN_CLIP} (PASS = zero burnt blocks; the finish burn_clip gate). Also reports the fraction of blocks above ${BRIGHT_BLOCK_LEVEL} (bright_blocks gate, default limit 3%), per-channel exceedance and the white fraction in bright blocks, so you can preview both gates before finish.`,
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to scan' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await scanBurntRegions(ctx, input.view_id);
      const status = result.pass ? 'PASS' : 'FAIL';
      return {
        type: 'text',
        text: `[BURN SCAN: ${status}] ${result.details}\n` +
          `  Clip blocks (>${BURN_CLIP}): ${result.burntBlockCount || 0}/${result.totalBlocks || 0} (limit: 0)\n` +
          `  Bright blocks (>${BRIGHT_BLOCK_LEVEL}): ${result.brightBlocks || 0}/${result.totalBlocks || 0} (${((result.brightFraction || 0) * 100).toFixed(1)}%, profile limit default 3%)\n` +
          (result.perChannelExceedance ? `  Per-channel >${BURN_CLIP}: R ${(result.perChannelExceedance.R * 100).toFixed(2)}% G ${(result.perChannelExceedance.G * 100).toFixed(2)}% B ${(result.perChannelExceedance.B * 100).toFixed(2)}%; white fraction in bright blocks ${((result.coreWhiteFraction || 0) * 100).toFixed(0)}%` : '')
      };
    }
  },

  check_saturation: {
    category: 'quality_gate',
    definition: {
      name: 'check_saturation',
      description: 'Automated quality gate: measures HSV saturation in subject pixels (above background). Returns median, P90, P99 saturation. Use AFTER every saturation boost, curves, Ha injection, hue_boost — ideally on starless composite BEFORE star blend. Compare P90 against processing profile max_p90 limit. Over-saturation makes images look synthetic.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to measure saturation on' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      try {
        const result = await checkSaturation(ctx, input.view_id);
        const { maxP90, warnAt, failAt, targetP90 } = saturationThresholds(brief);
        let text = result.details;
        text += `\n\nProfile thresholds: P90 target/warn above ${warnAt.toFixed(2)}${targetP90 !== undefined ? ' (look.target_p90)' : ''}; finish gate limit: P90 above ${failAt.toFixed(2)} is rejected.`;

        // Add repair policy if saturation exceeds limit
        if (result.p90S > warnAt) {
          const provRec = brief?._provenance?.get(input.view_id);
          const provenance = provRec?.lastComposition || provRec;   // WI-06: composition provenance
          if (provenance && provenance.tool === 'lrgb_combine') {
            const origSat = provenance.params?.saturation ?? 0.80;
            const suggestedSat1 = Math.max(0.20, origSat - 0.20);
            const suggestedSat2 = Math.max(0.20, origSat - 0.30);
            text += `\n\n** REPAIR POLICY — UPSTREAM FIX REQUIRED **` +
              `\nSuspected source: lrgb_combine (saturation=${origSat})` +
              `\nP90=${result.p90S.toFixed(3)} exceeds limit ${maxP90.toFixed(2)}. LRGB combine amplified saturation.` +
              `\nREQUIRED ACTION: restore_from_clone → lrgb_combine with lower saturation param.` +
              `\n  Try: saturation=${suggestedSat1.toFixed(2)}, then saturation=${suggestedSat2.toFixed(2)}` +
              `\nPROHIBITED: Do NOT apply S-curve desaturation or downstream color correction.` +
              `\nPost-hoc desaturation destroys channel color gradients. Adjust the blend param instead.`;
          } else if (result.p90S > failAt) {
            text += `\n\nWARNING: P90=${result.p90S.toFixed(3)} exceeds hard limit ${failAt.toFixed(2)}. Reduce saturation at the source — curves, LRGB params, or Ha injection strength.`;
          }
        }

        return { type: 'text', text };
      } catch (e) {
        return { type: 'text', text: `Saturation check error: ${e.message}` };
      }
    }
  },

  stage_checkpoint: {
    category: 'quality_gate',
    definition: {
      name: 'stage_checkpoint',
      description: 'Record the metrics of ONE processing stage on a view (cheap, partial finish check). Order: tone -> local_contrast -> detail_noise (sharpen and denoise judged together) -> colour -> stars. Call it when you finish a stage; if a later finish gate fails on a metric that passed here, the failure names the stage that drifted.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' }, stage: { type: 'string', enum: ['tone', 'local_contrast', 'detail_noise', 'colour'] } }, required: ['view_id', 'stage'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const rows = await measureStage(ctx, brief, input.view_id, input.stage);
      if (brief) { brief._stageLocks = brief._stageLocks || {}; brief._stageLocks[input.stage] = { view: input.view_id, rows }; }
      const def = METRIC_STAGES.find(x => x.stage === input.stage);
      const lines = rows.map(r => `- ${r.pass ? 'PASS' : (r.advisory ? 'ADVICE' : 'FAIL')} ${r.gate}: ${r.metric} = ${r.value} (${r.limit})${r.note ? ` — ${r.note}` : ''}${!r.pass && r.advisory ? ` [${LOOK_GATE_NOTE}]` : ''}`);
      const allPass = rows.every(r => r.pass || r.advisory);
      return { type: 'text', text: `[STAGE ${input.stage.toUpperCase()}: ${allPass ? 'PASS' : 'FAIL'}] on ${input.view_id}\n${lines.join('\n') || '- (no gates configured for this stage)'}\nStage tools: ${def?.tools}.\n${allPass ? 'Recorded. Later stages should not move these; finish will attribute any drift to this stage.' : 'Fix this stage before moving on: later stages cannot repair it without side effects.'}` };
    }
  },

  check_tonal_presence: {
    category: 'quality_gate',
    definition: {
      name: 'check_tonal_presence',
      description: 'Tonal critic: subject-to-background separation. Verdict: subdued (below the class limit: 3x, emission 2.5x), balanced (to 8x), aggressive (> 8x). The finish gate measures the composite WITH stars, and the star blend adds ~0.35-0.8x, so a starless 2.5-3x is not a reason to lift the subject. Subdued = HARD FAIL when ROI confidence is high/medium.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to check (ideally starless composition)' },
          category: { type: 'string', description: 'Target classification (e.g. galaxy_spiral, planetary_nebula)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const category = input.category || brief?.target?.classification || 'unknown';
      const minSep = gateThreshold(brief?.processingProfile, 'tonal.min_separation', TONAL);
      const result = await checkTonalPresence(ctx, input.view_id, category, minSep);
      const status = result.pass ? (result.tonal_verdict === 'subdued' ? 'ADVISORY' : 'PASS') : 'FAIL';

      let guidance = '';
      const preStar = preStarTonalNote(brief, input.view_id, result.separation);
      if (preStar && result.tonal_verdict === 'subdued' && result.roi_confidence !== 'low') {
        guidance = preStar;
      } else if (result.tonal_verdict === 'subdued' && result.roi_confidence !== 'low') {
        guidance = '\n\nACTION REQUIRED: Subject is too dim relative to background.\n' +
          '  1. Restore pre-star checkpoint\n' +
          '  2. Apply ONE subject-masked midtone lift (run_curves through luminance mask)\n' +
          '  3. Re-blend stars after lifting\n' +
          '  Do NOT apply blind global brightness boost.';
      } else if (result.tonal_verdict === 'aggressive') {
        guidance = '\n\nNOTE: Very high separation — check for burns in subject bright areas with scan_burnt_regions.';
      }

      return {
        type: 'text',
        text: `[TONAL PRESENCE: ${status} — ${result.tonal_verdict.toUpperCase()}] ${result.details}\n` +
          `  Separation: ${result.separation?.toFixed(2)}× (subdued: <${minSep}, balanced: ${minSep}-8, aggressive: >8)\n` +
          `  Subject median: ${result.subject_median?.toFixed(4)}, Background median: ${result.background_median?.toFixed(4)}\n` +
          `  Core brightness: ${result.core_brightness?.toFixed(4)}, Faint visibility: ${result.faint_structure_visibility?.toFixed(3)}\n` +
          `  ROI confidence: ${result.roi_confidence}, mode: ${result.roi_mode}, subject pixels: ${result.subjectPixelCount}` +
          (result.category_metrics?.core_to_disk != null ? `\n  Core-to-disk ratio: ${result.category_metrics.core_to_disk.toFixed(2)}` : '') +
          guidance
      };
    }
  },

  check_star_layer_integrity: {
    category: 'quality_gate',
    definition: {
      name: 'check_star_layer_integrity',
      description: 'Pre-blend star layer validation: checks for clipping, color loss, and quality issues in the star layer. PRECONDITION for star_protected_blend — must be called before blending stars. FAIL: max >= 0.98 or any pixel > 0.995. WARN: >1% near-clipped or low color diversity.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Star layer view ID to validate' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await checkStarLayerIntegrity(ctx, input.view_id);

      // Detect unstretched star layer: median near zero AND most non-zero pixels are faint
      // A properly stretched star layer has bright star peaks spread across the range.
      // An unstretched one has median ~0 and only a handful of pixels above 0.1
      const stats = await getStats(ctx, input.view_id);
      // 2026-11-08 (M74 v8): the old absolute "< 20000 sampled pixels above 0.005" was set on full frames
      // (~3.8M samples, i.e. 0.5 %); a stretched 3000x2000 crop has only 375k samples and failed at 12k (3.3 %),
      // which stalled the run. Use the FRACTION of samples (same 0.5 % at full frame).
      const nzFrac = result.sampled_pixel_count > 0 ? result.nonzero_pixel_count / result.sampled_pixel_count : null;
      const isUnstretched = (stats.median < 0.001) && (result.max_value > 0.1) &&
        (nzFrac != null ? nzFrac < 0.005 : result.nonzero_pixel_count < 20000); // linear star layers have very few detectable pixels

      // Store result in brief for star_protected_blend precondition check
      if (brief) {
        if (!brief._starIntegrity) brief._starIntegrity = {};
        brief._starIntegrity[input.view_id] = {
          verdict: result.verdict,
          pass: result.pass,
          max_value: result.max_value,
          median: stats.median,
          nonzero_pixel_count: result.nonzero_pixel_count,
          unstretched: isUnstretched,
          seq: brief._budget?.turnsUsed || 0,
          turnsAgo: 0,
        };
      }

      let guidance = '';
      if (result.verdict === 'FAIL') {
        guidance = '\n\nFIX REQUIRED before star blend:\n' +
          '  Apply soft rolloff to star layer: run_pixelmath with expression:\n' +
          '    "' + starRolloffExpr() + '" (compresses 0.80-1.0 → 0.80-0.94; keeps bright star cores white)\n' +
          '  Then call check_star_layer_integrity again to verify.';
      }
      if (isUnstretched) {
        guidance += '\n\nWARNING: Star layer appears UNSTRETCHED (median=' + stats.median.toFixed(6) +
          '). Stars will be invisible after blend.\n' +
          '  You MUST call stretch_stars on this layer before blending.\n' +
          '  star_protected_blend will REFUSE an unstretched star layer.';
      }

      return {
        type: 'text',
        text: `[STAR INTEGRITY: ${result.verdict}${isUnstretched ? ' — UNSTRETCHED' : ''}] ${result.details}\n` +
          `  Max value: ${result.max_value?.toFixed(4) || 'N/A'} (limit: <0.98)\n` +
          `  Median: ${stats.median?.toFixed(6) || 'N/A'} ${isUnstretched ? '⚠️ NEAR ZERO — unstretched!' : ''}\n` +
          `  Clipped >0.98: ${((result.clipped_fraction_98 || 0) * 100).toFixed(2)}%\n` +
          `  Clipped >0.995: ${((result.clipped_fraction_995 || 0) * 100).toFixed(2)}%\n` +
          `  Color diversity: ${result.color_diversity?.toFixed(4) || 'N/A'} (min: 0.05)\n` +
          `  Bright star chroma: ${result.bright_star_chroma?.toFixed(4) || 'N/A'}\n` +
          `  Non-zero pixels: ${result.nonzero_pixel_count || 0}` +
          guidance
      };
    }
  },

  check_bright_chroma: {
    category: 'quality_gate',
    definition: {
      name: 'check_bright_chroma',
      description: 'Measures color differentiation in bright subject pixels. Detects chroma collapse (core washout) that burn scans miss. Run BEFORE and AFTER star blend — if median chroma drops significantly, the blend washed out the core. Fix with restore_star_color or re-blend with tighter parameters.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to check' },
          brightness_threshold: { type: 'number', description: 'Luminance above which to measure chroma (default 0.50)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await checkBrightChroma(ctx, input.view_id, input.brightness_threshold ?? 0.50);
      const warn = result.medianChroma < 0.05 && result.brightPixelCount > 100;
      return {
        type: 'text',
        text: `[BRIGHT CHROMA${warn ? ' — WARNING: CHROMA COLLAPSE' : ''}] ${result.details}` +
          (warn ? '\n  Bright areas have near-zero color differentiation — core is visually washed out.' +
            '\n  Fix: use restore_star_color with the pre-star reference, or re-blend with tighter core protection.' : '')
      };
    }
  },

  // --- Highlight texture / shell-nebula tools ---

  check_highlight_texture: {
    category: 'quality_gate',
    definition: {
      name: 'check_highlight_texture',
      description: 'Detect perceptual burn — bright subject zones where internal tonal variation has collapsed into a featureless plateau. PRIMARY signal: relative texture retention vs a reference checkpoint (blocking). WITHOUT reference: advisory-only absolute heuristics. Clone BEFORE the operation, then call this AFTER with reference_id pointing to the clone.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Current image to assess' },
          reference_id: { type: 'string', description: 'Pre-operation clone/view for comparison. REQUIRED for blocking verdict. Without it, results are advisory only.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await checkHighlightTexture(ctx, input.view_id, {
        referenceId: input.reference_id,
        roi: brief?._roi
      });
      const status = result.pass ? (result.verdict === 'preserved' ? 'PASS' : 'ADVISORY') : 'FAIL';
      let text = `[HIGHLIGHT TEXTURE: ${status}] ${result.details}\n`;
      if (result.current) {
        text += `  Current: localStdDev=${result.current.shellLocalStdDev?.toFixed(4)}, tonalSpan=${result.current.shellTonalSpan?.toFixed(3)}, gradient=${result.current.shellGradientEnergy?.toFixed(6)}\n`;
      }
      if (result.reference) {
        text += `  Reference: localStdDev=${result.reference.shellLocalStdDev?.toFixed(4)}, tonalSpan=${result.reference.shellTonalSpan?.toFixed(3)}, gradient=${result.reference.shellGradientEnergy?.toFixed(6)}\n`;
        text += `  Retention: texture=${((result.textureRetention ?? 1) * 100).toFixed(0)}%, span=${((result.spanRetention ?? 1) * 100).toFixed(0)}%, gradient=${((result.gradientRetention ?? 1) * 100).toFixed(0)}%`;
      }
      if (!result.pass) {
        text += `\n  FIX: Restore pre-operation checkpoint. If after clamp: raise knee, increase headroom, or skip clamp. If after detail tool: reduce amount or switch to shell_detail_enhance. If after Ha: reduce strength or max_output. Do NOT clamp harder.`;
      }
      return { type: 'text', text };
    }
  },
};
