// Tools for linear data and noise: gradients, colour calibration, plate solving, NXT, BXT.
import fs from 'fs';
import {
  runGC, getStats, looksStretched, measureLumTilt, subtractSkyPlane, runABE, runPerChannelABE, runSCNR, measureBackgroundNoise,
  checkStarQuality,
} from '../../ops/index.mjs';
import { envelopeNote } from './gate-measures.mjs';
import { graxpertAvailable, runGraxpertBge } from '../../ops/graxpert.mjs';
import { pjsrOrThrow } from './shared.mjs';
import { nxtSettings, bxtSettings, BXT_SHARPEN_STARS_MAX } from '../../ops/rc-astro.mjs';
import { NOISE_BG_HARD, NOISE_DUST_HARD, starMinContrast, gateThreshold, FWHM_HARD } from '../gate-contract.mjs';
import { curvesOfRun } from '../../ops/spcc-profile.mjs';
import { SEED_FN } from '../../ops/solver-seed.mjs';
import { neutralizeSky, findCoverageMap, stretchedSkyPass } from '../../ops/sky-coverage.mjs';

export const SCNR_REFUSED_CLASSES = ['supernova_remnant', 'planetary_nebula'];
export function scnrRefusal(brief) {
  const cls = brief?.target?.classification || '';
  if (!SCNR_REFUSED_CLASSES.includes(cls) || brief?.dataDescription?.narrowband) return null;
  return `run_scnr REFUSED (${cls}): teal/green here is OIII signal, not a cast; SCNR greys the OIII filaments ` +
    `(Veil run b775abd4). SPCC already set the white balance. For a real green cast in the empty sky, use ` +
    `run_gradient_correction or a curve through an inverted subject mask instead.`;
}

export const TOOLS = {

  // --- Gradient ---
  run_gradient_correction: {
    category: 'gradient',
    definition: {
      name: 'run_gradient_correction',
      description: 'Run GradientCorrection (GC) on an image. Good general-purpose gradient removal. Compare with ABE to see which gives better uniformity.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      await runGC(ctx, input.view_id);
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `GC complete. Stats: median=${stats.median.toFixed(6)}, MAD=${stats.mad.toFixed(6)}${await envelopeNote(ctx, _brief, input.view_id)}` };
    }
  },

  subtract_sky_plane: {
    category: 'gradient',
    hidden: true, visibleTo: ['gradient_agent'],
    definition: {
      name: 'subtract_sky_plane',
      description: 'LINEAR data only. Fit a plane (3 parameters) to the sky cells (subject rejected) and subtract its zero-mean TILT: sky level and subject unchanged. The safe fix for a pure luminance ramp on L (or RGB) where GC/ABE would also eat faint envelope. Reports tilt before/after.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const st = await getStats(ctx, input.view_id);
      if (looksStretched(st)) return { type: 'text', text: `subtract_sky_plane REFUSED: ${input.view_id} looks stretched (median ${st.median.toFixed(4)}). It is a linear-only tool.` };
      const t0 = await measureLumTilt(ctx, input.view_id);
      if (t0.error) return { type: 'text', text: `subtract_sky_plane REFUSED: ${t0.error}` };
      if (t0.verdict === 'FLAT') return { type: 'text', text: `subtract_sky_plane skipped: ${input.view_id} is already FLAT (ppStretched ${t0.ppStretched.toFixed(4)}).` };
      await subtractSkyPlane(ctx, input.view_id, t0);
      const t1 = await measureLumTilt(ctx, input.view_id);
      return { type: 'text', text: `Sky plane subtracted from ${input.view_id}: ppStretched ${t0.ppStretched.toFixed(4)} (${t0.verdict}, ${t0.direction}) -> ${t1.ppStretched?.toFixed(4)} (${t1.verdict}). Median ${st.median.toFixed(6)} kept.` };
    }
  },

  run_abe: {
    category: 'gradient',
    hidden: true, visibleTo: ['gradient_agent'],
    definition: {
      name: 'run_abe',
      description: 'Run AutomaticBackgroundExtractor (ABE). poly_degree 1-2 gentle (linear data, galaxies, IFN/dust fields), 3-4 only on stretched nebula data with no faint extended signal.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          poly_degree: { type: 'integer', description: 'Polynomial degree (1-6, default 4, or 2 for the gradient agent). Lower = gentler.' },
          tolerance: { type: 'number', description: 'Sample rejection tolerance (default 1.0)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input, agentName) => {
      const abeDeg = input.poly_degree ?? (agentName === 'gradient_agent' ? 2 : 4);
      await runABE(ctx, input.view_id, {
        polyDegree: abeDeg,
        tolerance: input.tolerance
      });
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `ABE complete (degree=${abeDeg}). Stats: median=${stats.median.toFixed(6)}, MAD=${stats.mad.toFixed(6)}${await envelopeNote(ctx, _brief, input.view_id)}` };
    }
  },

  run_per_channel_abe: {
    category: 'gradient',
    hidden: true, visibleTo: ['gradient_agent'],
    definition: {
      name: 'run_per_channel_abe',
      description: 'Run ABE independently on each R/G/B channel then recombine. Works on linear or non-linear RGB. The gradient agent uses it on LINEAR data pre-SPCC with poly_degree 1-2; on stretched data it fixes colour-specific gradients after curves. poly_degree 1 is safest.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'RGB view ID' },
          poly_degree: { type: 'integer', description: 'ABE polynomial degree per channel (1-3, default 1). Keep low!' },
          tolerance: { type: 'number', description: 'Sample rejection tolerance (default 1.2)' },
          mask_view_id: { type: 'string', description: 'Optional mono mask view (same size). The corrected result is blended back through it (orig + M*(corrected-orig)) — ABE does not honour an applied mask reliably, so use this for final-image banding repairs with an inverted outer-field mask.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const abeRes = await runPerChannelABE(ctx, input.view_id, {
        polyDegree: input.poly_degree ?? 1,
        tolerance: input.tolerance ?? 1.2,
        maskViewId: input.mask_view_id || null
      });
      if (abeRes && abeRes.status === 'error') {
        throw new Error(`run_per_channel_abe failed: ${abeRes.error?.message || abeRes.error || 'PJSR error'}`);
      }
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `Per-channel ABE complete (degree=${input.poly_degree || 1}). Stats: median=${stats.median.toFixed(6)}${await envelopeNote(ctx, _brief, input.view_id)}` };
    }
  },

  run_graxpert_bge: {
    category: 'gradient',
    hidden: true, visibleTo: ['gradient_agent'],
    available: () => graxpertAvailable(),
    definition: {
      name: 'run_graxpert_bge',
      description: 'GraXpert AI background extraction on a LINEAR view, in place (view id, keywords and plate solution kept). A learned background model instead of a polynomial: a different answer for complex or uneven gradients (light-pollution domes, edge glow, patchy sky) where GC/ABE leave residuals. It also neutralises the background colour. Can mistake large faint nebulosity for background: compare with GC/ABE through a clone checkpoint and keep only if measure_faint_signal (vs the clone) says HELD.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Linear view ID' },
          correction: { type: 'string', enum: ['Subtraction', 'Division'], description: 'Subtraction (default) for additive light pollution; Division for multiplicative (vignetting-like) gradients' },
          smoothing: { type: 'number', description: 'Background model smoothing 0-1 (default 0.1). Higher = smoother model, safer for faint extended signal' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const st0 = await getStats(ctx, input.view_id);
      if (looksStretched(st0)) return { type: 'text', text: `run_graxpert_bge REFUSED: ${input.view_id} looks stretched (median ${st0.median.toFixed(4)}). It is a linear-only tool.` };
      const g = await runGraxpertBge(ctx, input.view_id, { correction: input.correction, smoothing: input.smoothing });
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `GraXpert BGE complete (model ${g.aiVersion}, ${g.correction}, smoothing ${g.smoothing}, ${g.seconds.toFixed(0)} s). Stats: median=${stats.median.toFixed(6)}, MAD=${stats.mad.toFixed(6)}${await envelopeNote(ctx, _brief, input.view_id)}` };
    }
  },

  run_scnr: {
    category: 'gradient',
    definition: {
      name: 'run_scnr',
      description: 'Run SCNR (SubtractiveChromaticNoiseReduction) to remove green cast. preserveLightness keeps brightness so it does NOT grey out warm dust/IFN. Amount 0.30-0.50 moderate, 0.70+ aggressive. For reflection nebulae / dust-heavy fields the amount is auto-capped at 0.30 to protect brown IFN color.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          amount: { type: 'number', description: 'Green removal amount (0.0-1.0, default 0.50; auto-capped to 0.30 for dust/reflection targets)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const refuse = scnrRefusal(brief);
      if (refuse) return { type: 'text', text: refuse };
      let amount = input.amount ?? 0.50;
      // Protect warm dust/IFN color: cap SCNR on reflection/dust-heavy targets.
      const cls = brief?.target?.classification || '';
      const dustHeavy = /reflection|ifn|dark_nebula|molecular/i.test(cls);
      let note = '';
      if (dustHeavy && amount > 0.30) { amount = 0.30; note = ' (capped 0.30 — dust/IFN color protection)'; }
      await runSCNR(ctx, input.view_id, { amount, preserveLightness: true });
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `SCNR green removal (amount=${amount}${note}, preserveLightness=on). Stats: median=${stats.median.toFixed(6)}` };
    }
  },

  // --- Denoise ---
  run_nxt: {
    category: 'denoise',
    definition: {
      name: 'run_nxt',
      description: 'Run NoiseXTerminator. Use multiple light passes (0.15-0.25) rather than one heavy pass. denoise=0.15 is very gentle, 0.35 is moderate. REFUSED on a view that already has stars blended in (it smears star cores): denoise the starless composition right before star_protected_blend.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          denoise: { type: 'number', description: 'Denoise strength (0.0-1.0, recommend 0.15-0.35)' },
          detail: { type: 'number', description: 'Detail preservation (0.0-1.0, default 0.15)' },
          frequency_separation: { type: 'boolean', description: 'NXT frequency separation: denoise is then the HIGH-frequency strength and denoise_lf the low-frequency one. RC-Astro starting point: HF 0.8-0.9, LF 0.5-0.7 (on linear data). Cleans the residual mottle that local contrast later turns into cells/worms.' },
          denoise_lf: { type: 'number', description: 'Low-frequency luminance denoise (with frequency_separation)' },
          frequency_scale: { type: 'number', description: 'Boundary between high and low frequencies in px (with frequency_separation; NXT default if omitted)' },
          color_separation: { type: 'boolean', description: 'NXT colour separation: denoise_color / denoise_lf_color set the chroma strengths independently. Use this instead of chroma blurs (they paint flat knots).' },
          denoise_color: { type: 'number', description: 'High-frequency colour denoise (with color_separation; 0.9-1.0 typical)' },
          denoise_lf_color: { type: 'number', description: 'Low-frequency colour denoise (with color_separation and frequency_separation; ~1.0 typical)' }
        },
        required: ['view_id', 'denoise']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      await pjsrOrThrow(ctx, `
        var P = new NoiseXTerminator;
        ${nxtSettings('P', { denoise: input.denoise, detail: input.detail ?? 0.15,
          colorSeparation: !!input.color_separation, frequencySeparation: !!input.frequency_separation,
          ...(Number.isFinite(input.denoise_lf) ? { denoiseLf: input.denoise_lf } : {}),
          ...(Number.isFinite(input.frequency_scale) ? { frequencyScale: input.frequency_scale } : {}),
          ...(Number.isFinite(input.denoise_color) ? { denoiseColor: input.denoise_color } : {}),
          ...(Number.isFinite(input.denoise_lf_color) ? { denoiseLfColor: input.denoise_lf_color } : {}) })}
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'run_nxt');
      `, 'run_nxt');
      const stats = await getStats(ctx, input.view_id);
      // WI-15: post-op noise measurement (this line IS the noise check; the finish gate uses the same metric)
      let noiseLine = '';
      if (!looksStretched(stats)) {
        noiseLine = ' bgNoise: skipped (data looks linear - noise gate is for stretched images).';
      } else {
        try {
          const nz = await measureBackgroundNoise(ctx, input.view_id, { profile: brief?.processingProfile });
          noiseLine = ` bgNoise=${(nz.bgNoise ?? 0).toFixed(4)} (HARD ${NOISE_BG_HARD}) dustNoise=${(nz.dustNoise ?? 0).toFixed(4)} (HARD ${NOISE_DUST_HARD}) ${nz.pass ? 'PASS' : 'FAIL'}`;
        } catch (e) { noiseLine = ` bgNoise: measurement failed (${e.message}).`; }
      }
      return { type: 'text', text: `NXT complete (denoise=${input.denoise}${input.frequency_separation ? `, freq-sep LF=${input.denoise_lf ?? 'default'}` : ''}${input.color_separation ? `, colour-sep C=${input.denoise_color ?? 'default'}` : ''}). Stats: median=${stats.median.toFixed(6)}, MAD=${stats.mad.toFixed(6)}.${noiseLine}` };
    }
  },

  // --- Sharpen ---
  run_bxt: {
    category: 'sharpen',
    definition: {
      name: 'run_bxt',
      description: 'Run BlurXTerminator. For correction mode (linear data): use correct_only=true. For sharpening: set sharpen_nonstellar (0.25-1.0) and sharpen_stellar (0-0.7).',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          correct_only: { type: 'boolean', description: 'Correct-only mode (no sharpening, good for linear data)' },
          sharpen_nonstellar: { type: 'number', description: 'Non-stellar sharpening (0.0-1.0, default 0.50)' },
          sharpen_stellar: { type: 'number', description: 'Stellar sharpening (0.0-0.7, default 0.50)' },
          adjust_star_halos: { type: 'number', description: 'Star halo adjustment (-1.0 to 1.0, use 0.0 to avoid ringing)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      // Real BXT names via bxtSettings (2026-12-05): the old P.sharpen_stellar / nonstellar_then_stellar / AI were
      // ignored, so star sharpening ran at whatever the previous BXT run left.
      const starsIn = Number.isFinite(input.sharpen_stellar) ? input.sharpen_stellar : 0.50;
      await pjsrOrThrow(ctx, `
        var P = new BlurXTerminator;
        ${bxtSettings('P', { correctOnly: !!input.correct_only,
          sharpenStars: Math.max(0, Math.min(starsIn, BXT_SHARPEN_STARS_MAX)),
          sharpenNonstellar: input.sharpen_nonstellar ?? 0.50, adjustStarHalos: input.adjust_star_halos ?? 0.0 })}
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'run_bxt');
      `, 'run_bxt');
      const stats = await getStats(ctx, input.view_id);
      let starLine = '';
      if (!input.correct_only) {   // WI-15: post-sharpen star quality (FWHM / star count)
        try {
          const profile = brief?.processingProfile;
          const sq = await checkStarQuality(ctx, input.view_id, { minContrast: starMinContrast(profile), fwhmHard: gateThreshold(profile, 'stars.fwhm_hard', FWHM_HARD) });
          starLine = ` Stars: medianFWHM=${(sq.medianFWHM ?? NaN).toFixed(2)} px, starsFound=${sq.starsFound ?? 'n/a'}.`;
        } catch (e) { starLine = ` Stars: measurement failed (${e.message}).`; }
      }
      return { type: 'text', text: `BXT complete (${input.correct_only ? 'correct_only' : 'sharpen'}). Stats: median=${stats.median.toFixed(6)}, MAD=${stats.mad.toFixed(6)}.${starLine}` };
    }
  },

  // --- Calibration ---
  run_spcc: {
    category: 'calibration',
    definition: {
      name: 'run_spcc',
      description: 'Run SpectrophotometricColorCalibration (SPCC) for accurate color calibration. CRITICAL for galaxy work — SCNR cannot replace proper spectrophotometric calibration. Requires the image to have an astrometric solution (plate solve first if needed). The image must be LINEAR (not stretched).',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to calibrate (must be linear, must have WCS/astrometric solution)' },
          white_reference: { type: 'string', description: 'White reference type (default "Average Spiral Galaxy"). Other options: "G2V Star", "Average Star".' },
          narrowband_mode: { type: 'boolean', description: 'Enable narrowband mode (default false)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, store, brief, input) => {
      const narrowband = input.narrowband_mode ? 'true' : 'false';
      // IMPORTANT: *TrCurve / *Spectrum fields take raw spectral data (wavelength,value pairs), never
      // names ('Average Spiral Galaxy' there causes a parse error). Deterministic prep writes the run's
      // resolved curves (PI database data + names, e.g. Canon Full Spectrum for a colour master) into the
      // run's folder; reuse them so a re-run matches the camera. Without them, SPCC defaults apply.
      const curvesFile = curvesOfRun(store?.baseDir, brief?.warmStart?.baseRun);
      let prepared = null; if (curvesFile) { try { prepared = JSON.parse(fs.readFileSync(curvesFile, 'utf-8')); } catch (e) { /* unreadable: SPCC defaults */ } }
      if (prepared?.precalibrated)
        return { type: 'text', text: 'run_spcc refused: this master is already colour-calibrated (config spcc.precalibrated, e.g. a mosaic with per-camera SPCC per tile). A whole-image SPCC would re-balance it with one camera\'s curves. Do not calibrate colour again.' };
      const useCurves = !input.narrowband_mode && !!prepared;
      let curveNote = prepared ? 'SPCC default curves' : 'SPCC default curves: no camera curves in this run';
      if (useCurves && prepared.names) { const n = prepared.names; curveNote = `${n.red}/${n.green}/${n.blue}, QE ${n.qe}`; }
      const esc = v => String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const r = await ctx.pjsr(`
        var P = new SpectrophotometricColorCalibration;
        ${useCurves ? `var c = JSON.parse(File.readLines('${esc(curvesFile)}').join(''));
        P.redFilterTrCurve = c.red; P.greenFilterTrCurve = c.green; P.blueFilterTrCurve = c.blue; P.deviceQECurve = c.qe;
        if (c.names) { P.redFilterName = c.names.red; P.greenFilterName = c.names.green; P.blueFilterName = c.names.blue; P.deviceQECurveName = c.names.qe; }
        ${input.white_reference ? '' : 'P.whiteReferenceSpectrum = c.whiteRef; if (c.names) P.whiteReferenceName = c.names.whiteRef;'}` : ''}
        P.applyCalibration = true;
        P.narrowbandMode = ${narrowband};
        P.generateGraphs = false;
        P.generateStarMaps = false;
        P.generateTextFiles = false;
        P.backgroundNeutralizationEnabled = true;
        P.psfStructureLayers = 5;
        P.psfMinSNR = 10;
        P.psfAllowClusteredSources = true;
        P.psfType = 4;
        P.psfGrowth = 1.25;
        P.psfMaxStars = 4096;
        P.psfChannelSearchTolerance = 2;
        var logFile = '/tmp/spcc-tool-console.log';
        var ok = false, err = '';
        try { console.beginLog(logFile); } catch (e) {}
        try { ok = P.executeOn(ImageWindow.windowById('${input.view_id}').mainView); } catch (e) { err = String(e); }
        try { console.endLog(); } catch (e) {}
        var tail = '';
        try { var ls = File.readLines(logFile); tail = ls.slice(Math.max(0, ls.length - 20)).join('\\n'); } catch (e) {}
        'SPCC_result=' + ok + (err ? ' exception=' + err : '') + '\\n' + tail;
      `);
      const out = r.outputs?.consoleOutput || '';
      const ok = out.split('\n')[0].includes('SPCC_result=true');
      if (!ok) {
        const tail = out.split('\n').slice(1).filter(l => l.trim()).map(l => l.replace(/\x1b\[[0-9;]*m/g, '')).slice(-10).join('\n');
        return { type: 'text', text: `SPCC failed: ${out.split('\n')[0] || r.error?.message}.\nPixInsight console tail:\n${tail}\nCheck the console reason first; if it is a missing astrometric solution, use copy_astrometric_solution from an original master after BXT.` };
      }
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `SPCC complete (${curveNote}). Channels now balanced: R=${stats.perChannel?.R?.median?.toFixed(6)}, G=${stats.perChannel?.G?.median?.toFixed(6)}, B=${stats.perChannel?.B?.median?.toFixed(6)} (median=${stats.median.toFixed(6)})` };
    }
  },

  run_plate_solve: {
    category: 'calibration',
    definition: {
      name: 'run_plate_solve',
      description: 'Run ImageSolver to add an astrometric solution (WCS) to an image. Required before SPCC. Hints are optional: without them the solve is blind (local Gaia astrometric index).',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to plate solve' },
          center_ra: { type: 'number', description: 'Approximate RA in degrees (optional, helps solver converge faster)' },
          center_dec: { type: 'number', description: 'Approximate Dec in degrees (optional)' },
          pixel_scale: { type: 'number', description: 'Pixel scale in arcsec/pixel (optional, default auto-detect)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      // ImageSolver is a SCRIPT library (V8 edition, ImageSolver 6.5.0), not a process:
      // initialize(window) + solveImage(window). Compiled into the watcher only when
      // MCP_WITH_SOLVER is defined in pjsr/pixinsight-mcp-watcher.js.
      const n = v => (v == null || !Number.isFinite(+v) ? 'null' : String(+v));
      const r = await ctx.pjsr(`${SEED_FN}
        var w = ImageWindow.windowById('${input.view_id}');
        var out = 'SOLVE_FAILED';
        if (w.isNull) out = 'NO_VIEW';
        else if (typeof ImageSolver === 'undefined') out = 'SOLVER_UNAVAILABLE';
        else {
          var P = new ImageSolver; var err = '';
          try {
            P.initialize(w); __seedSolver(P, ${n(input.center_ra)}, ${n(input.center_dec)}, ${n(input.pixel_scale)});
            try { P.solverCfg.catalogMode = 2; P.solverCfg.autoMagnitude = true; P.solverCfg.tryExhaustiveInitialAlignment = true; } catch (e) {}
            try { P.solverCfg.distortionCorrection = true; } catch (e) {}
            try { P.solverCfg.showStars = false; P.solverCfg.generateErrorImg = false; P.solverCfg.showDistortion = false; P.solverCfg.showSimplifiedSurfaces = false; } catch (e) {}
            P.solveImage(w);
          } catch (e) { err = String(e); }
          out = (w.hasAstrometricSolution ? 'SOLVED' : 'SOLVE_FAILED') + (err ? ' ' + err : '');
        }
        out;
      `);
      const out = (r.outputs?.consoleOutput || r.error?.message || '').split('\n')[0];
      if (!out.startsWith('SOLVED')) {
        const hint = out.includes('SOLVER_UNAVAILABLE')
          ? 'The ImageSolver library is not compiled into the watcher (MCP_WITH_SOLVER). Use copy_astrometric_solution from a plate-solved master instead.'
          : out.includes('NO_VIEW') ? 'View not found.' : 'The image may need initial coordinates (center_ra/center_dec) and a pixel_scale hint (no blind solve without a Gaia astrometric index), or more stars.';
        return { type: 'text', text: `Plate solve failed: ${out}. ${hint}` };
      }
      return { type: 'text', text: 'Plate solve complete. Astrometric solution added to image.' };
    }
  },

  copy_astrometric_solution: {
    category: 'calibration',
    definition: {
      name: 'copy_astrometric_solution',
      description: 'Copy the astrometric solution (WCS) from a source image to a target image. Use this after BXT which is known to strip WCS data. The source should be an original master file that was plate-solved during stacking.',
      input_schema: {
        type: 'object',
        properties: {
          source_file: { type: 'string', description: 'Absolute path to the source XISF file with WCS (typically an original master)' },
          target_id: { type: 'string', description: 'Target view ID to receive the WCS' }
        },
        required: ['source_file', 'target_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      // Open source temporarily, use copyAstrometricSolution API, copy observation keywords, close
      const r = await ctx.pjsr(`
        var srcPath = '${input.source_file.replace(/'/g, "\\'")}';
        var tgtW = ImageWindow.windowById('${input.target_id}');
        if (tgtW.isNull) throw new Error('Target not found: ${input.target_id}');

        // Check file exists BEFORE opening (avoids modal popup on missing file)
        if (!File.exists(srcPath)) throw new Error('Source file not found: ' + srcPath);

        var wins = ImageWindow.open(srcPath);
        if (!wins || wins.length === 0) throw new Error('Cannot open source: ' + srcPath);
        var srcW = wins[0];

        // Close any crop masks that came with the source
        var allW = ImageWindow.windows;
        for (var i = 0; i < allW.length; i++) {
          if (allW[i].mainView.id.indexOf('crop_mask') >= 0) allW[i].forceClose();
        }

        var info = '';
        if (!srcW.hasAstrometricSolution) {
          info = 'WARNING: source has no astrometric solution';
        } else {
          // Check dimension match — WCS is dimension-specific
          var sw = srcW.mainView.image.width, sh = srcW.mainView.image.height;
          var tw = tgtW.mainView.image.width, th = tgtW.mainView.image.height;
          if (sw !== tw || sh !== th) {
            info = 'WARNING: dimension mismatch (source ' + sw + 'x' + sh + ' vs target ' + tw + 'x' + th + '). WCS not copied — SPCC may fail.';
          } else {
            tgtW.copyAstrometricSolution(srcW);
            info = 'Astrometric solution copied (hasAstro=' + tgtW.hasAstrometricSolution + ')';
          }
        }

        // Copy observation keywords (BXT may have cleared them)
        var rKW = srcW.keywords, tKW = tgtW.keywords;
        var copyNames = ['DATE-OBS','DATE-END','OBSGEO-L','OBSGEO-B','OBSGEO-H',
                         'LONG-OBS','LAT-OBS','ALT-OBS','EXPTIME','TELESCOP','INSTRUME','OBJECT',
                         'FOCALLEN','XPIXSZ','YPIXSZ','RA','DEC','OBJCTRA','OBJCTDEC'];
        var copied = [];
        for (var k = 0; k < copyNames.length; k++) {
          var name = copyNames[k], exists = false;
          for (var j = 0; j < tKW.length; j++) { if (tKW[j].name === name) { exists = true; break; } }
          if (!exists) {
            for (var m = 0; m < rKW.length; m++) {
              if (rKW[m].name === name) { tKW.push(new FITSKeyword(rKW[m].name, rKW[m].value, rKW[m].comment)); copied.push(name); break; }
            }
          }
        }
        tgtW.keywords = tKW;

        // Copy XISF observation properties
        var obsProps = ['Observation:Time:Start','Observation:Time:End',
          'Observation:Location:Longitude','Observation:Location:Latitude','Observation:Location:Elevation'];
        for (var p = 0; p < obsProps.length; p++) {
          try { var v = srcW.mainView.propertyValue(obsProps[p]); var t = srcW.mainView.propertyType(obsProps[p]);
            if (v !== undefined && v !== null) tgtW.mainView.setPropertyValue(obsProps[p], v, t); } catch(e) {}
        }

        info += '. Keywords copied: ' + copied.join(',');
        srcW.forceClose();
        info;
      `);
      return { type: 'text', text: r.outputs?.consoleOutput || r.error?.message || 'WCS copy attempted' };
    }
  },

  run_background_neutralization: {
    category: 'calibration',
    definition: {
      name: 'run_background_neutralization',
      description: 'Neutralise sky colour on the EMPTY sky (darkest blocks), not the whole image (faint nebula is not sky). Fades out above the sky when stretched. Use on starless.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to neutralize' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const r = await neutralizeSky(ctx, input.view_id);
      const s = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(4)}`;
      return { type: 'text', text: `Background neutralised on the empty sky (${r.blocks} darkest blocks, sky R/G/B ${r.refs.map(v => v.toFixed(4)).join('/')}): offsets R/G/B ${r.offsets.map(s).join('/')}${r.tapered ? `, faded out above the sky (${r.sky.toFixed(4)})` : ', applied everywhere (linear)'}.` };
    }
  },

  level_coverage: {
    category: 'calibration',
    definition: {
      name: 'level_coverage',
      description: 'Level the low-coverage zones of the stack (bands or wedges from fewer subs) against the sky beside them, from the stack coverage map, then neutralise on the empty sky. No mask edge. Use on starless.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const src = brief?.coverageSource;
      const d = await ctx.pjsr(`var i=ImageWindow.windowById('${input.view_id}').mainView.image; JSON.stringify({W:i.width,H:i.height});`);
      const { W, H } = JSON.parse(d.outputs?.consoleOutput || '{}');
      const cov = src ? findCoverageMap({ rgbPath: src.rgbPath, W, H, explicit: src.explicit }) : null;
      if (!cov) return { type: 'text', text: `No coverage map matches "${input.view_id}" (${W}x${H}): nothing levelled. Leave the zone, or crop a thin strip with crop_edges.` };
      const lines = [];
      await stretchedSkyPass(ctx, input.view_id, { cov, log: (s) => lines.push(s.trim()) });
      return { type: 'text', text: `Levelled against the stack coverage map:\n${lines.join('\n')}` };
    }
  },
};
