// Tools that measure an image and change nothing.
import fs from 'fs';
import {
  evaluateDetailGain, summarizeDetail, getStats, compareToReference, measureUniformity, closeImage, cloneImage, autoStretch,
  measureColorGradient, measureLumTilt, measureSubjectDetail, measureComparableDetail, measureCoreContrast, measurePsfField,
  measureChromaNoise, measureBackgroundFloor, measureBackgroundNoise, measureDustCoverage,
} from '../../ops/index.mjs';
import { measureEdgeBands, edgeBandsText, hasEdgeBand, measureExtendedSignal, faintSignalVerdict, SIGNAL_KEEP_RATIO } from '../../ops/edge-bands.mjs';
import { measureSkyBlocks, compareGalaxySky, galaxySkyText } from '../../ops/galaxy-sky.mjs';
import { checkHardConstraints, statsToScores, computeAggregate } from '../../scoring.mjs';
import { backgroundGrid } from '../narrowband-prep.mjs';
import { gateThreshold } from '../gate-contract.mjs';

/** One-line prep-baseline comparison for measure_subject_detail output ('' when no baseline). */
function detailBaselineLine(brief, result, comparable = null) {
  const b = brief?._baselineDetail;
  if (!b) return '';
  const hasL = !!brief?._hasL;
  const ev = evaluateDetailGain(comparable || summarizeDetail(result), b, hasL, brief?.processingProfile);
  const base = hasL ? (b.max || b.rgb) : b.rgb;
  if (ev.gain == null) return '';
  return `  Detail gain vs prep baseline (${hasL ? 'max(RGB,L)' : 'RGB'}${b.roi ? `, inside the prep ROI x${b.roi.x} y${b.roi.y} ${b.roi.w}x${b.roi.h}` : ''}, weber ${base.weber?.toExponential?.(3)}): x${ev.gain.toFixed(2)}${ev.maxGain != null ? ` (profile detail.max_gain ${ev.maxGain}, ADVISORY${ev.exceeded ? ' - EXCEEDED' : ''})` : ''}\n`;
}

export const TOOLS = {

  // --- Measurement ---
  get_image_stats: {
    category: 'measurement',
    definition: {
      name: 'get_image_stats',
      description: 'Get image statistics: median, MAD, min, max, per-channel medians. Use this to understand the current state of the image before and after operations.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'PixInsight view ID' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: JSON.stringify(stats, null, 2) };
    }
  },

  compare_to_reference: {
    category: 'measurement',
    definition: {
      name: 'compare_to_reference',
      description: 'Compare a view against a user-supplied reference image (read-only). Returns bg_cast_delta (dE between background colours; lower = closer), palette_l1 (0..2; >0.35 = palette differs), lab_emd (subject chroma distance, L* ignored; >12 = chroma differs), lum_cdf_dist (subject luminance decile distance), ms_ssim (structure similarity 0..1; null if aspect ratios differ) and coverage_delta (reference faint-signal fraction minus yours; >0.30 = you are under-stretched or over-denoised). palette_l1 and lab_emd are advisory. Use to steer toward the reference palette and faint-structure depth.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View to evaluate.' },
          reference_path: { type: 'string', description: 'Absolute path to reference image (XISF/TIFF/PNG). If omitted, uses brief.reference_path.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, store, brief, input) => {
      const refPath = (input.reference_path || brief?.reference_path || '').trim();
      if (!refPath) return { type: 'text', text: 'compare_to_reference: no reference_path provided and brief.reference_path is unset.' };
      if (!fs.existsSync(refPath)) return { type: 'text', text: `compare_to_reference: reference file not found: ${refPath}` };
      const res = await compareToReference(ctx, input.view_id, refPath);
      if (res.error) return { type: 'text', text: `compare_to_reference: ${res.error}` };
      return { type: 'text', text: `Reference comparison: ${res.details}` };
    }
  },

  measure_uniformity: {
    category: 'measurement',
    definition: {
      name: 'measure_uniformity',
      description: 'Measure background uniformity via 4-corner median stddev. Lower score = more uniform. Score < 0.002 is excellent, > 0.005 is problematic.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'PixInsight view ID' },
          sample_size: { type: 'integer', description: 'Corner sample size in pixels (default 200)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const uni = await measureUniformity(ctx, input.view_id, input.sample_size || 200);
      return { type: 'text', text: JSON.stringify(uni, null, 2) };
    }
  },

  measure_color_gradient: {
    category: 'measurement',
    definition: {
      name: 'measure_color_gradient',
      description: 'Measure the residual COLOUR gradient across the background (measure_uniformity only sees luminance at 4 corners): grids the frame, rejects subject cells, reports chrominance peak-to-peak plus the worst cell and its cast. Use it to drive gradient-correction scale (correct, re-measure, adjust), watching measure_subject_detail so faint signal is not over-corrected. On LINEAR data set linear=true. Verdict: < 0.008 FLAT, 0.008-0.015 MILD, > 0.015 VISIBLE (keep correcting).',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'PixInsight view ID' },
          linear: { type: 'boolean', description: 'Set true if the image is still linear (un-stretched). Measures on a temporary auto-stretched clone so the metric is meaningful. Default false.' },
          cols: { type: 'integer', description: 'Grid columns (default 8)' },
          rows: { type: 'integer', description: 'Grid rows (default 6)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      let measureId = input.view_id;
      const tempId = '__cg_eval';
      let cg;
      try {
        if (input.linear) {
          // Chrominance is invisible on un-stretched linear data — measure on an STF-stretched clone.
          // Close any leftover temp from a prior call that errored before cleanup (avoids id collision).
          await closeImage(ctx, tempId).catch(() => {});
          await cloneImage(ctx, input.view_id, tempId);
          await autoStretch(ctx, tempId, 0.10);
          measureId = tempId;
        }
        cg = await measureColorGradient(ctx, measureId, { cols: input.cols, rows: input.rows });
      } finally {
        if (input.linear) await closeImage(ctx, tempId).catch(() => {});
      }
      // Edge glow bands (2026-11-30, M45): invisible to the score and the column/row band fit; measured on the linear view.
      let edgeLine = '';
      if (input.linear) {
        try { const eb = await measureEdgeBands(ctx, input.view_id); edgeLine = `  Edges: ${edgeBandsText(eb)}${hasEdgeBand(eb) ? ' — GC/ABE cannot follow an edge band: use run_graxpert_bge (from a clone).' : ''}\n`; }
        catch (e) { edgeLine = `  Edges: measurement failed (${e.message})\n`; }
      }
      if (!cg || typeof cg.score !== 'number') {
        return { type: 'text', text: `[COLOR GRADIENT: measurement failed] ${cg?.error || 'no result'} — retry, or check the view is open.` };
      }
      const s = cg.score ?? 999;
      const verdict = s < 0.008 ? 'FLAT (pass)' : s <= 0.015 ? 'MILD — optional further correction' : 'VISIBLE COLOR GRADIENT — keep correcting';
      const w = cg.worst ? ` Worst cell (grid ${cg.worst.gx},${cg.worst.gy}): ${cg.worst.dominant} cast, amp=${cg.worst.amp?.toFixed(4)}.` : '';
      const text = `[COLOR GRADIENT: ${verdict}] score=${s.toFixed(4)} (chroma peak-to-peak across ${cg.bgCells}/${cg.totalCells} background cells).${w}\n` +
        `  Per-channel chroma PP: R=${cg.chromaPP?.R?.toFixed(4)} G=${cg.chromaPP?.G?.toFixed(4)} B=${cg.chromaPP?.B?.toFixed(4)} | lum PP=${cg.lumPP?.toFixed(4)}\n` +
        (cg.band?.insufficientBg ? `  Banding: insufficient background cells (${cg.band.bgCells}) - skipped.\n`
          : cg.band?.axis ? `  Banding (localized step, not a ramp): strongest ${cg.band.axis} ${cg.band.index} channel ${cg.band.channel} amp=${cg.band.amp.toFixed(4)} stepMax=${(cg.band.stepMax || 0).toFixed(4)}. A ramp scores amp~0; amp well above the colour score = a band.\n` : '') +
        (cg.cornerLumDelta != null ? `  Corners: lumDelta=${cg.cornerLumDelta.toFixed(4)} chromaSpread=${(cg.cornerChroma ?? 0).toFixed(4)} (4-corner medians)\n` : '') +
        edgeLine +
        JSON.stringify(cg);
      return { type: 'text', text };
    }
  },

  compute_scores: {
    category: 'measurement',
    hidden: true, visibleTo: ['aesthetic_critic','technical_critic'],
    definition: {
      name: 'compute_scores',
      description: 'Compute quality scores (0-100 per dimension) and weighted aggregate from current image stats. Also checks hard constraints.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'PixInsight view ID' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const stats = await getStats(ctx, input.view_id);
      const uni = await measureUniformity(ctx, input.view_id);
      const constraints = checkHardConstraints(stats, brief);
      const scores = statsToScores(stats, uni, brief);
      const agg = computeAggregate(scores, brief?.target?.classification);
      return {
        type: 'text',
        text: JSON.stringify({ constraints, scores, aggregate: agg.aggregate, stats, uniformity: uni }, null, 2)
      };
    }
  },

  check_constraints: {
    category: 'measurement',
    hidden: true, visibleTo: ['aesthetic_critic','technical_critic'],
    definition: {
      name: 'check_constraints',
      description: 'Check hard constraints only (clipping, black crush, background range, channel balance). Returns pass/fail with violation details.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'PixInsight view ID' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const stats = await getStats(ctx, input.view_id);
      const result = checkHardConstraints(stats, brief);
      return { type: 'text', text: JSON.stringify({ ...result, stats }, null, 2) };
    }
  },

  measure_lum_tilt: {
    category: 'measurement',
    definition: {
      name: 'measure_lum_tilt',
      description: 'Measure the large-scale LUMINANCE tilt (mono L or colour) by a sky-plane fit over cell medians, judged in auto-stretched units because the stretch amplifies a tilt ~10-20x. Verdict: < 0.008 FLAT, 0.008-0.015 MILD, > 0.015 VISIBLE. Use this instead of measure_uniformity on L. Pass stretched=true on non-linear data.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' }, stretched: { type: 'boolean', description: 'View is already non-linear (default false)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const t = await measureLumTilt(ctx, input.view_id, { stretched: !!input.stretched });
      if (t.error) return { type: 'text', text: `[LUM TILT: measurement failed] ${t.error}` };
      return { type: 'text', text: `[LUM TILT: ${t.verdict}] ppStretched=${t.ppStretched.toFixed(4)} (linear pp=${t.ppLinear.toExponential(2)} = ${(100 * (t.relToSky ?? 0)).toFixed(2)}% of sky), ${t.direction}; ${t.skyCells} sky cells, ${t.rejectedCells} rejected.${t.verdict !== 'FLAT' && !input.stretched ? ' Fix on LINEAR data with subtract_sky_plane (3-parameter plane: cannot touch the subject or its envelope).' : ''}` };
    }
  },

  measure_faint_signal: {
    category: 'measurement',
    hidden: true, visibleTo: ['gradient_agent'],
    definition: {
      name: 'measure_faint_signal',
      description: 'LINEAR-data safety check for gradient corrections: the faint extended signal (nebula / IFN / halos) per channel, from 32 px block medians above the 25th-percentile block, ignoring the outer 15 % of the frame (edge glow). Pass reference_view_id (your clone checkpoint taken BEFORE the correction) to get a verdict: DROPPED when any channel fell below 0.8x of the reference. Use this instead of measure_subject_detail on linear data (that one does not respond there).',
      input_schema: { type: 'object', properties: {
        view_id: { type: 'string', description: 'View to measure (after the correction)' },
        reference_view_id: { type: 'string', description: 'Clone checkpoint from before the correction (optional; gives the HELD/DROPPED verdict)' },
      }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const s1 = await measureExtendedSignal(ctx, input.view_id);
      const fmt = a => a.map(v => v.toExponential(2)).join('/');
      if (!input.reference_view_id) return { type: 'text', text: `[FAINT SIGNAL] ${input.view_id}: ${fmt(s1)} (per channel, absolute). Re-run with reference_view_id = your pre-correction clone for a HELD/DROPPED verdict.` };
      const s0 = await measureExtendedSignal(ctx, input.reference_view_id);
      const v = faintSignalVerdict(s0, s1);
      let sky = '';
      if (brief?.target?.classification?.startsWith('galaxy')) {
        const c = compareGalaxySky(await measureSkyBlocks(ctx, input.reference_view_id), await measureSkyBlocks(ctx, input.view_id));
        sky = `\n[GALAXY SKY: ${c.better ? 'BETTER' : 'NOT BETTER'}] ${galaxySkyText(c)}`;
      }
      return { type: 'text', text: `[FAINT SIGNAL: ${v.verdict}] ${input.view_id} vs ${input.reference_view_id}: ratio ${v.ratio.map(r => r.toFixed(2)).join('/')} (R/G/B; DROPPED below ${SIGNAL_KEEP_RATIO}). ${v.verdict === 'DROPPED' ? 'The correction removed faint signal: restore_from_clone and use a gentler tool or scale.' : 'Faint signal kept.'} Values ${fmt(s0)} -> ${fmt(s1)}.${sky}` };
    }
  },

  measure_background_grid: {
    category: 'measurement',
    definition: {
      name: 'measure_background_grid',
      description: 'Background flatness of a MONO view: 8x8 grid of cell medians in sigma units; returns edgeSpread (border-cell max-min), edgeMin, edgeMax. Narrowband prep applies gradient correction only above 1.5 sigma; use to verify a channel is flat or whether GC is warranted.',
      input_schema: {
        type: 'object',
        properties: { view_id: { type: 'string', description: 'Mono view ID (e.g. FILTER_S, FILTER_Ha, FILTER_O)' } },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const iw = (await ctx.listImages()).find(i => i.id === input.view_id);
      if (!iw) return { type: 'text', text: `measure_background_grid: view ${input.view_id} not found.` };
      if (iw.isColor) return { type: 'text', text: 'measure_background_grid: mono views only.' };
      const g = await backgroundGrid(ctx, input.view_id);
      return { type: 'text', text: `Background grid ${input.view_id}: edgeSpread=${g.edgeSpread.toFixed(2)}σ edgeMin=${g.edgeMin?.toFixed(2)}σ edgeMax=${g.edgeMax?.toFixed(2)}σ (prep GC threshold 1.5σ)` };
    }
  },

  measure_subject_detail: {
    category: 'measurement',
    definition: {
      name: 'measure_subject_detail',
      description: 'Measure subject brightness, detail and contrast. HARD GATES (finish rejects): subjectBrightness >= 0.25 (goal > 0.35), detailScore >= 0.001, contrastRatio >= 3x (goal > 5x). detailCredible = detail above the image\'s own noise floor (the number to optimise); noiseDominated = grain, not structure. detailCredible should rise modestly over the prep baseline (profile detail.max_gain is an advisory ceiling); more is not better once noiseDominated.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to measure' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await measureSubjectDetail(ctx, input.view_id, { profile: brief?.processingProfile, faintStructureGoal: brief?.target?.fieldCharacteristics?.faintStructureGoal });
      return {
        type: 'text',
        text: `[SUBJECT METRICS] ${result.details}\n` +
          `  Brightness: ${result.subjectBrightness?.toFixed(4) || 'N/A'} (HARD GATE: 0.25, goal: >0.35)\n` +
          `  Detail score (raw): ${result.detailScore?.toFixed(6) || 'N/A'} (HARD GATE: 0.001, goal: >0.005)\n` +
          `  detailCredible: ${result.detailCredible?.toFixed(6) ?? 'N/A'} | detailWeber: ${result.detailWeber?.toExponential(3) ?? 'N/A'} | noiseDominated: ${result.noiseDominated ? 'YES (raw/credible > 2.5)' : 'no'}\n` +
          detailBaselineLine(brief, result, brief?._baselineDetail?.roi ? await measureComparableDetail(ctx, input.view_id, brief, result) : null) +
          `  Contrast ratio: ${result.contrastRatio?.toFixed(1) || 'N/A'}× (HARD GATE: 3×, goal: >5×)\n` +
          `  Subject regions: ${result.subjectCount || 0} / Background median: ${result.backgroundMedian?.toFixed(4) || 'N/A'}`
      };
    }
  },

  check_core_contrast: {
    category: 'measurement',
    definition: {
      name: 'check_core_contrast',
      description: 'Measure relative local contrast in the BRIGHT CORE: catches a core that is not clipped but reads as a flat white blob. HARD GATE for extended-core targets: coreRelContrast >= 0.22 (goal > 0.30). If it fails, recover local contrast in the centre (HDRMT/LHE reaching the core, shrink the donut hole) and/or compress the core pedestal with continuous_clamp. Use after core/HDR/curve steps.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to measure' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const cb = brief?.processingProfile?.core_burn || {};
      const relHard = (typeof cb.rel_contrast_hard === 'number') ? cb.rel_contrast_hard : 0.22;
      const whiteHard = (typeof cb.white_hard === 'number') ? cb.white_hard : 0.15;
      const result = await measureCoreContrast(ctx, input.view_id, brief?.target?.classification, cb);
      return {
        type: 'text',
        text: `[CORE CONTRAST] ${result.details}\n` +
          `  Core relContrast: ${result.coreRelContrast?.toFixed(3) ?? 'N/A'} (HARD GATE: ${relHard} unless the core is structured [struct>=80% & halo<=3% & not white-burnt] -> advisory; goal: >0.30)\n` +
          `  Core white-clipped fraction: ${((result.coreWhiteFraction ?? 0)*100).toFixed(1)}% (HARD GATE: <${(whiteHard*100).toFixed(0)}%) | core saturation: ${typeof result.coreSat==='number' && result.coreSat>=0 ? result.coreSat.toFixed(3)+' (min 0.10)' : 'n/a (mono)'}\n` +
          `  Shell relContrast: ${result.shellRelContrast?.toFixed(3) ?? 'N/A'} | core/shell ratio: ${(result.ratio ?? 0).toFixed(2)} (diagnostic)\n` +
          `  Core mean lum: ${result.coreLum?.toFixed(3) ?? 'N/A'} | core fraction: ${((result.coreFraction ?? 0)*100).toFixed(2)}%\n` +
          (result.relAdvisory && !result.structuredCore && cb.rel_contrast_blocking === false ? `  ADVISORY: relContrast ${result.coreRelContrast?.toFixed(3)} < ${relHard} but ${cb.rel_advisory_reason || 'core_burn.rel_contrast_blocking=false'} -> warning only\n` : '') +
          (result.relAdvisory && result.structuredCore ? `  ADVISORY: relContrast ${result.coreRelContrast?.toFixed(3)} < ${relHard} but the core is structured (struct ${((result.coreStructFrac ?? 0)*100).toFixed(0)}% >= ${((typeof cb.min_struct_frac === 'number' ? cb.min_struct_frac : 0.80)*100).toFixed(0)}%, halo ${((result.haloFrac ?? 0)*100).toFixed(1)}% <= ${((typeof cb.max_halo_frac === 'number' ? cb.max_halo_frac : 0.03)*100).toFixed(0)}%, not white-burnt) -> warning only\n` : '') +
          `  ${result.pass ? 'PASS' : 'FAIL — bright core is perceptually flat/white-burnt/desaturated'}`
      };
    }
  },

  measure_psf_field: {
    category: 'measurement',
    definition: {
      name: 'measure_psf_field',
      description: 'Field-dependent PSF map on a LINEAR view (read-only, not a gate). HEAVY: call at most once per run on large frames (strided above 30 MP). Per grid cell: star count, FWHM, ellipticity, orientation vs radial; plus best/worst cell, left/right and top/bottom asymmetry, a verdict (uniform | radial coma | asymmetric; check tilt/backfocus when a ratio >= 1.5) and a suggested crop_box. The crop_box is advice for the USER\'s crop of the stack; NEVER crop the starless deliverable. Prep already records the before/after-BXT maps.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'LINEAR view ID (mono or colour; colour uses the G channel)' },
          cols: { type: 'integer', description: 'Grid columns (default 8)' },
          rows: { type: 'integer', description: 'Grid rows (default 6)' },
          max_stars: { type: 'integer', description: 'Maximum stars measured (default 1500)' },
          sat_limit: { type: 'number', description: 'Reject stars whose peak exceeds this (default 0.45)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const res = await measurePsfField(ctx, input.view_id, { cols: input.cols, rows: input.rows, maxStars: input.max_stars, satLimit: input.sat_limit });
      if (!res.ok) return { type: 'text', text: `[PSF FIELD: unavailable] ${res.error || res.verdict || 'no result'} ${res.details || ''}` };
      if (brief) { brief._psf = brief._psf || {}; brief._psf[input.view_id] = res; }
      const grid = res.cells.map(row => row.map(c => c.n ? c.fwhm_med.toFixed(1) : ' - ').join(' ')).join('\n    ');
      return { type: 'text', text: `[PSF FIELD: ${res.verdict}] ${res.details}\n  FWHM per cell (px):\n    ${grid}\n  ${JSON.stringify({ crop_box: res.crop_box, nStars: res.nStars })}` };
    }
  },

  measure_chroma_noise: {
    category: 'measurement',
    definition: {
      name: 'measure_chroma_noise',
      description: 'Measure chroma noise and colour MOTTLE in the background (what lift_dust / lift_faint_halo / inject_l_ifn amplify), on the check_noise patch grid. Reports chromaNoise, chromaToLumNoise, and mottle16/mottle48 (large-scale blotchiness that survives NXT). Advisory unless the profile sets noise.max_chroma_to_lum / noise.max_mottle48. Remedy: chroma_smooth sigma 6-8 through the halo/dust mask, or less lift/inject upstream; never global desaturation. Colour images only.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string', description: 'Colour view ID to measure' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const r = await measureChromaNoise(ctx, input.view_id, { profile: brief?.processingProfile });
      if (r.error) return { type: 'text', text: `[CHROMA NOISE: unavailable] ${r.error}` };
      const b = (x) => x && x.n ? `chroma=${x.chromaNoise.toFixed(5)} lum=${x.lumNoise.toFixed(5)} mottle16=${x.mottle16.toFixed(5)} mottle48=${x.mottle48.toFixed(5)}` : 'n/a';
      return {
        type: 'text',
        text: `[CHROMA NOISE${r.pass ? '' : ': ADVISORY'}] ${r.details}\n  clean sky band: ${b(r.clean)}\n  dust band: ${b(r.dust)}\n` +
          `  Remedy if high: chroma_smooth sigma 6-8 through the halo/dust mask, or reduce lift/inject strength upstream; never global desaturation.`
      };
    }
  },

  check_background_floor: {
    category: 'quality',
    definition: {
      name: 'check_background_floor',
      description: 'Measure the SKY LEVEL and the fraction of background blocks crushed to black (<0.015). FINISH GATE (blocking where the profile has calibrated background.min_level / max_black_fraction): a background crushed to near-black loses faint IFN/halo/star signal and reads as a cut-out. If low, lift the shadows upstream (curves point just above the sky level, gentler black point in the last stretch/clamp/rolloff) rather than brightening the subject. Use on STRETCHED images, as a final evaluation.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string', description: 'View ID (stretched)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const bf = await measureBackgroundFloor(ctx, input.view_id);
      const profile = brief?.processingProfile || {};
      const minLevel = gateThreshold(profile, 'background.min_level', null);
      const maxBlack = gateThreshold(profile, 'background.max_black_fraction', null);
      const bad = (minLevel != null && bf.bgLevel < minLevel) || (maxBlack != null && bf.blackBlockFraction > maxBlack);
      const limits = `${minLevel != null ? `floor ${minLevel}` : 'floor uncalibrated'}, ${maxBlack != null ? `max black ${(maxBlack * 100).toFixed(0)}%` : 'max black uncalibrated'}`;
      return { type: 'text', text: `[BACKGROUND FLOOR: ${bad ? '*** FAILS GATE ***' : (minLevel != null || maxBlack != null ? 'PASS' : 'advisory')}] ${bf.details} (${limits}).` };
    }
  },

  check_noise: {
    category: 'measurement',
    definition: {
      name: 'check_noise',
      description: 'Measure background pixel-scale GRAIN. HARD GATE: bgNoise <= 0.022 (goal <= 0.015). If it fails, apply ONE light NXT pass (denoise 0.20-0.30), not more (the core-contrast gate still needs resolved detail). Use as a final check before finish.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string', description: 'View ID to measure' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await measureBackgroundNoise(ctx, input.view_id, { profile: brief?.processingProfile });
      return {
        type: 'text',
        text: `[NOISE] ${result.details}\n  bgNoise (dark sky): ${result.bgNoise?.toFixed(4) ?? 'N/A'} (HARD GATE: 0.022) | dustNoise (lifted dust grain): ${result.dustNoise?.toFixed(4) ?? 'N/A'} (HARD GATE: 0.040)\n  ${result.pass ? 'PASS' : 'FAIL — apply a final NXT pass (denoise ~0.30, detail 0.10) AFTER lift_dust'}`
      };
    }
  },

  measure_dust_coverage: {
    category: 'measurement',
    definition: {
      name: 'measure_dust_coverage',
      description: 'Measure faint brown-IFN / dust presence in the field below the core (the median is blind to how dust is distributed). Reports dustCoverage, warmDustFraction, dustMeanSat and fieldP90/P95. HARD GATE for reflection/dusty profiles: fails when the dust is BOTH greyed (dustMeanSat < min) AND crushed (fieldP95 < min). If it fails, use lift_dust, not a global additive lift.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string', description: 'View ID to measure' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await measureDustCoverage(ctx, input.view_id, brief?.processingProfile?.ifn);
      return {
        type: 'text',
        text: `[DUST/IFN] ${result.details}\n` +
          `  dustCoverage: ${((result.dustCoverage ?? 0)*100).toFixed(1)}% of field | warmDustFraction: ${((result.warmDustFraction ?? 0)*100).toFixed(1)}%\n` +
          `  dustMeanSat: ${(result.dustMeanSat ?? 0).toFixed(3)} | fieldP90: ${(result.fieldP90 ?? 0).toFixed(3)} | fieldP95: ${(result.fieldP95 ?? 0).toFixed(3)}\n` +
          `  ${result.pass ? 'PASS' : 'FAIL — dust greyed AND crushed; use lift_dust (selective), not a global lift'}`
      };
    }
  },
};
