// The finish gates: every limit a picture must keep before the agent may finish.
import path from 'path';
import fs from 'fs';
import { nativeBatch } from '../../ops/native-metrics.mjs';
import {
  getStats, checkStarQuality, checkRinging, assessBurn, measureCoreContrast, measureDustCoverage, measureBackgroundNoise,
  measureChromaNoise, measureColorGradient, measureSubjectDetail, measureComparableDetail, evaluateDetailGain,
  measureBackgroundFloor, checkSaturation, measureZoneStructure, measureScaleBands, measureDiscMottle, measureInventoryZones,
  measureOuterArms, measureCoreSpectrum, measureArmGapDepth, measureHaKnotColour, measureOuterZone, measurePalettePurity,
  measureCoreAmp, measureNucleus, edgeSteepening, measureSectorProfiles, checkTonalPresence, checkHighlightTexture,
  compareToReference,
} from '../../ops/index.mjs';
import {
  isAdvisoryLookGate, starMinContrast, gateThreshold, FWHM_HARD, BURN_CLIP, BRIGHT_BLOCK_LEVEL, subjectGatesAdvisory, SUBJECT_MIN,
  contrastGateFor, DETAIL_MIN, TONAL, TONAL_SMALL, isTournament, criticPolicy, REF_COLOR_EMD, REF_COVERAGE_DELTA, REF_PALETTE_L1,
  REF_LAB_EMD, STAR_COUNT_WARN,
} from '../gate-contract.mjs';
import { STAGE_OF_GATE, saturationThresholds, envelopeClip, coreStructureFloor } from './gate-measures.mjs';
import { parseGateFailure } from '../repair-policies.mjs';
import { GATE_REPAIR_TOOL, GATE_VERIFY_TOOLS, GATE_NOT_REPAIRABLE, upstreamHint } from './gate-report.mjs';
import { starFieldOpts, nbPaletteOf, noHaData } from './shared.mjs';
import { measurePaletteBalance } from '../../ops/sho-palette.mjs';
import { skyLevelVerdict } from '../../ops/brightness.mjs';
import { maskedGalaxyEnabled } from '../../ops/galaxy-finish.mjs';
import { evaluateLUsage } from './l-usage.mjs';
import { tournamentFinishCheck } from '../tournament-agent.mjs';
import { critiqueAesthetic } from '../aesthetic-critic.mjs';

// Batched (2026-11-10): one export + one native call for the whole battery (see nativeBatch).
export async function evaluateFinishGates(ctx, store, brief, viewId, agentName, opts = {}) {
  return nativeBatch(ctx, viewId, 'finish-gates', () => evaluateFinishGatesInner(ctx, store, brief, viewId, agentName, opts));
}
async function evaluateFinishGatesInner(ctx, store, brief, viewId, agentName, opts = {}) {
  const mode = opts.mode || 'run';
  const variantId = opts.variantId || null;
  const profile = brief?.processingProfile || {};
  const stats = await getStats(ctx, viewId);

  // === BUDGET-AWARE GATE RELAXATION ===
  // In emergency budget, relax non-safety gates to allow finish
  const budget = brief?._budget || {};
  const isEmergency = (budget.turnsRemaining ?? 999) <= 10;

  // === QUALITY GATE ENFORCEMENT ===
  // Run automated quality checks — agent cannot bypass these
  const failures = [];
  const warnings = [];
  const report = { critic: null, reference: null };   // WI-09: persisted into final-selection.json by finish
  const failedGates = [];   // structured failures consumed by the WI-06 repair engine (also serialised as GATES_JSON)
  const lookAdvice = []; report.lookAdvice = lookAdvice;   // gatePolicy "defects": look gates that would have blocked
  const fail = (gate, msg, extra = {}) => {
    if (isAdvisoryLookGate(brief, gate)) { warnings.push(`[ADVISORY: look gate ${gate}] ${msg}`); lookAdvice.push({ gate, ...extra }); return; }
    const st = STAGE_OF_GATE[gate], lock = st && brief?._stageLocks?.[st];
    const locked = lock?.rows?.find(r => r.gate === gate && r.pass);
    if (locked) msg += ` [DRIFT: this passed at your '${st}' checkpoint (${locked.metric} ${locked.value}); an operation after it broke it. Re-check that stage's work instead of compensating downstream.]`;
    failures.push(msg);
    const parsed = parseGateFailure(gate, msg);
    const tool = GATE_REPAIR_TOOL[gate] || gate;
    failedGates.push({
      gate, tool,
      metric: extra.metric ?? null, value: extra.value ?? null, limit: extra.limit ?? null,
      failedMetrics: parsed.failedMetrics, reason: msg, resultText: msg,
      verify: (GATE_VERIFY_TOOLS[gate] || []).slice(),
      repairable: !GATE_NOT_REPAIRABLE.has(gate),
      ...(parsed.p90S != null ? { p90S: parsed.p90S } : {}),
      ...(parsed.tonal_verdict ? { tonal_verdict: parsed.tonal_verdict } : {}),
      message: msg,
    });
  };
  let mNoise = null, mTonal = null, mTexture = null, mPalette = null;
  let mBgFloor = null;   // 2026-10-29 background-floor gate
  // B3a: collect the per-dimension metric objects from the gates below so the
  // promoted winner can be recorded as a cross-run champion at finish.
  let champStars = null, champCore = null, champDetail = null, champSat = null, champDust = null;
  if (isEmergency) {
    warnings.push(`EMERGENCY BUDGET: ${budget.turnsRemaining} turns remaining. Non-safety gates relaxed to allow finish.`);
  }

  // Starless deliverable (narrowband palette now, RGB stars added later):
  // star gates do not apply. A palette gate takes their place (Gate 10b).
  const isStarless = !!brief?.dataDescription?.starless;
  if (isStarless) warnings.push('STARLESS deliverable: star gates skipped (stars are added later).');

  // Gate 1: Star quality (FWHM + color + brightness)
  // FWHM and color are advisory (native PSF can exceed 6px).
  // Brightness is BLOCKING — dim stars are always a failure when the profile asks for prominent/balanced.
  if (!isStarless) try {
    const starResult = await checkStarQuality(ctx, viewId, { minContrast: starMinContrast(profile), fwhmHard: gateThreshold(profile, 'stars.fwhm_hard', FWHM_HARD), ...starFieldOpts(brief) });
    champStars = starResult;
    // WI-16: advisory star-field metrics (centre/edge FWHM, ellipticity, absolute prominence). Never blocking.
    if (starResult.starField && !starResult.starField.error && starResult.starField.text) {
      warnings.push(`STAR FIELD (advisory, provisional): ${starResult.starField.text}`);
    }
    const prominence = brief?.processingProfile?.stars?.prominence || 'balanced';
    const minContrast = starMinContrast(profile);
    const brightnessOk = (starResult.starBgContrast || 0) >= minContrast;

    if (!brightnessOk) {
      const msg = `STARS TOO DIM: contrast=${(starResult.starBgContrast || 0).toFixed(1)}× vs background (limit: ${minContrast}× for ${prominence} stars), ` +
        `median peak=${(starResult.medianPeak || 0).toFixed(3)}, bg=${(starResult.bgMedian || 0).toFixed(4)}. ` +
        `FIX: increase star_protected_blend strength, use brighter stretch_stars params (lower setiMidtone or more iterations), or boost star layer with curves before blending.`;
      if (isEmergency) {
        warnings.push(`[RELAXED] ${msg}`);
      } else {
        fail('stars_brightness', msg, { metric: 'starBgContrast', value: starResult.starBgContrast || 0, limit: minContrast });
      }
    }
    // FWHM > 12px is blocking — but NOT for galaxies (galaxy knots/HII regions
    // are detected as "stars" with inflated FWHM, causing false positives)
    const isGalaxyTarget = (brief?.target?.classification || '').startsWith('galaxy');
    const fwhmHard = gateThreshold(profile, 'stars.fwhm_hard', FWHM_HARD);
    if ((starResult.medianFWHM || 0) > fwhmHard && !isGalaxyTarget) {
      const fwhmMsg = `STARS SEVERELY BLOATED: FWHM=${(starResult.medianFWHM || 0).toFixed(1)}px (hard limit: ${fwhmHard}px). ` +
        `Stars are unacceptably large. Re-stretch stars with higher setiMidtone (0.25+) or fewer iterations, ` +
        `apply stronger rolloff, or reduce star_protected_blend strength.`;
      if (isEmergency) {
        warnings.push(`[RELAXED] ${fwhmMsg}`);
      } else {
        fail('stars_fwhm', fwhmMsg, { metric: 'medianFWHM', value: starResult.medianFWHM || 0, limit: fwhmHard });
      }
    }
    // Gate 1c (2026-10-29, user-approved): faint-star retention. A crushed background takes the
    // faint stars with it; the detector's star density (stars per megapixel, same detector on
    // every image) must stay above the per-profile floor calibrated on approved images.
    {
      const minDensity = gateThreshold(profile, 'stars.min_density_per_mpx', null);
      const dens = starResult.starsPerMpx;
      if (Number.isFinite(dens)) {
        if (minDensity != null && dens < minDensity) {
          const dMsg = `FAINT STARS LOST: star density ${dens.toFixed(1)}/Mpx is below the profile floor ${minDensity}/Mpx (approved images of this class keep more). The background or star layer was clipped: lift the shadows / black point upstream (curves near the sky level), use a gentler rolloff, or re-blend the star layer with higher strength.`;
          if (isEmergency) warnings.push(`[RELAXED] ${dMsg}`);
          else fail('star_retention', dMsg, { metric: 'starsPerMpx', value: dens, limit: minDensity });
        } else if (minDensity == null) {
          warnings.push(`(advisory) star density ${dens.toFixed(1)}/Mpx (star-retention floor not calibrated for this profile).`);
        }
      }
    }
    // For galaxies, FWHM is advisory (galaxy knots inflate the measurement)
    // For non-galaxies with moderate FWHM, also advisory
    if (!starResult.pass && brightnessOk) {
      const fwhmNote = isGalaxyTarget ? ' (advisory for galaxies — HII knots inflate FWHM)' : '';
      warnings.push(`STAR QUALITY WARNING: ${starResult.details}${fwhmNote}`);
    }
  } catch (e) {
    // If star check errors out (e.g. no stars in starless image), skip gracefully
    // This handles the case where finish is called on a starless view
  }

  // Gate 1b: False-color palette balance (SHO/HOO). Ha-green left in a Hubble
  // palette, or magenta from S+O overlap, is the classic SHO failure.
  if (brief?.dataDescription?.narrowband) {
    try {
      const pal = await measurePaletteBalance(ctx, viewId, { palette: nbPaletteOf(brief) });
      mPalette = pal;
      const lim = brief?.processingProfile?.palette || {};
      const F = pal.families || {};
      const maxGreen = lim.max_green_frac ?? 0.10, maxMag = lim.max_magenta_frac ?? 0.08, minCool = lim.min_cool_frac ?? 0.05;
      const msgs = [];
      if ((F.green?.frac || 0) > maxGreen) msgs.push(`green ${(F.green.frac * 100).toFixed(1)}% > ${(maxGreen * 100).toFixed(0)}% — sho_hue_shift (higher strength) or lower h_gain in sho_combine`);
      if ((F.magenta?.frac || 0) > maxMag) msgs.push(`magenta ${(F.magenta.frac * 100).toFixed(1)}% > ${(maxMag * 100).toFixed(0)}% — sho_hue_shift magenta fold or lower s_gain/o_gain`);
      if ((pal.cool || 0) < minCool) msgs.push(`cyan/blue ${(pal.cool * 100).toFixed(1)}% < ${(minCool * 100).toFixed(0)}% — OIII not reading; raise o_gain`);
      if (msgs.length) {
        const msg = `PALETTE IMBALANCED: ${msgs.join('; ')}. (${pal.summary})`;
        if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('palette', msg);
      } else {
        warnings.push(`Palette OK: ${pal.summary}`);
      }
    } catch (e) {
      warnings.push(`Palette check error: ${e.message}`);
    }
  }

  // Gate 2: Ringing detection — category-aware (non-blocking for galaxies with natural radial profiles)
  try {
    const ringingResult = await checkRinging(ctx, viewId);
    const category = brief?.target?.classification || 'unknown';
    const morphologyConflict = ['galaxy_edge_on', 'galaxy_spiral', 'galaxy_cluster'].includes(category);
    if (!ringingResult.pass && !morphologyConflict) {
      warnings.push(`RINGING WARNING: ${ringingResult.details}`);
    }
  } catch (e) {
    // If ringing check fails to execute, warn but don't block
    warnings.push(`RINGING CHECK ERROR: ${e.message} — inspect manually`);
  }

  // Gate 3: Burn scan — HARD FAIL at BURN_CLIP (actual clipping)
  // Gate 3b: Bright block fraction — HARD FAIL if too many blocks above BRIGHT_BLOCK_LEVEL
  // v13 showed aggressive clamping destroys core detail, so a FEW bright blocks are OK.
  // But when a large fraction of the image is above BRIGHT_BLOCK_LEVEL (e.g. entire nebula shell),
  // detail is being lost across extended structure. Per-profile limit controls this.
  try {
    // WI-10: ONE PJSR pass (assessBurn) feeds both the clip gate and the bright-block gate.
    const burn = await assessBurn(ctx, viewId, { clip: BURN_CLIP, bright: BRIGHT_BLOCK_LEVEL });
    if (burn.error) fail('burn_clip', 'BURN SCAN FAILED: Burn scan failed');
    // Per-profile tolerance for clipped blocks (burn.max_clip_blocks, default 0): the
    // user-approved NGC4490 RGB.xisf has 19 clipped 50x50 blocks, all saturated bright
    // stars (46/60 sampled stars saturated), and was accepted. Core burn stays caught
    // separately by the core_burn white clause.
    const maxClipBlocks = gateThreshold(brief?.processingProfile, 'burn.max_clip_blocks', 0);
    if (burn.clipBlocks > maxClipBlocks) {
      const pc = burn.perChannelExceedance;
      const tot = (pc.R + pc.G + pc.B) || 0;
      const rHot = tot > 0 && pc.R / tot > 0.5 && pc.R > 0.001;
      const where = burn.worstClipBlocks.length ? ` Locations: ${burn.worstClipBlocks.map(b => `[${b.x},${b.y}] ${b.pctBurnt}%`).join(', ')}.` : '';
      fail('burn_clip', `BURN SCAN FAILED: BURNT REGIONS: ${burn.clipBlocks} block(s) of ${burn.blockSize}x${burn.blockSize}px have >3% pixels above ${BURN_CLIP}. Limit for this profile: ${maxClipBlocks} block(s).${where} Apply min($T, 0.80) through core mask, or reduce stretch/LHE/curves strength.` +
        (rHot ? ' R channel hot — reduce ha_inject (strength or max_output).' : ''));
    }
    // Bright block fraction gate at BRIGHT_BLOCK_LEVEL
    const softBurn = { burntBlockCount: burn.brightBlocks, totalBlocks: burn.totalBlocks };
    if (burn.brightBlocks > 0) {
      const brightPct = burn.brightFraction * 100;
      const maxBrightPct = brief?.processingProfile?.burn?.max_bright_block_pct ?? 3.0;
      if (brightPct > maxBrightPct) {
        const msg = upstreamHint(`TOO MANY BRIGHT REGIONS: ${softBurn.burntBlockCount} blocks (${brightPct.toFixed(1)}%) above ${BRIGHT_BLOCK_LEVEL.toFixed(2)} (limit: ${maxBrightPct}%). ` +
          `Extended structure is losing detail. Apply continuous_clamp (min_clamp=0.75, max_clamp=0.90) to recover detail in bright areas.`, 'scan_burnt_regions', brief, viewId);
        if (isEmergency) {
          warnings.push(`[RELAXED] ${msg}`);
        } else {
          fail('bright_blocks', msg);
        }
      } else {
        warnings.push(`BRIGHT REGIONS: ${softBurn.burntBlockCount} block(s) (${brightPct.toFixed(1)}%) above ${BRIGHT_BLOCK_LEVEL.toFixed(2)}, within limit (${maxBrightPct}%). Core may look bright — verify internal structure is still visible.`);
      }
    }
  } catch (e) {
    // Non-blocking if check fails
  }

  // Gate 3c: Core relative contrast — catches a PERCEPTUAL burn that the
  // clipping gates (3/3b) miss: a bright core that is not clipped (peak < 0.85)
  // but reads as a flat washed-out white zone because its structure is tiny
  // relative to its brightness. Only applies when there is a real extended
  // bright core (skips starfields and all-bright frames).
  try {
    const coreC = await measureCoreContrast(ctx, viewId, brief?.target?.classification, brief?.processingProfile?.core_burn);
    champCore = coreC;
    const frac = coreC.coreFraction || 0;
    // Lower bound skips starfields (a star core is tiny). Profiles may lower it
    // (core_burn.min_core_fraction): back-test 2026-10-28 showed the rejected
    // NGC4490 white-blob core has coreFraction 0.0023 (small galaxy in a 60 MP
    // field) and was silently skipped at the 0.003 default, while the approved
    // NGC3628 measures 0.0082.
    const cbCfg = brief?.processingProfile?.core_burn || {};
    const minCoreFrac = (typeof cbCfg.min_core_fraction === 'number') ? cbCfg.min_core_fraction : 0.003;
    const isExtendedCore = frac >= minCoreFrac && frac <= 0.20;
    if (isExtendedCore && !coreC.pass) {
      const msg = upstreamHint(`CORE PERCEPTUALLY BURNT: ${coreC.details}`, 'finish:core_contrast', brief, viewId);
      if (isEmergency) {
        warnings.push(`[RELAXED] ${msg}`);
      } else {
        fail('core_contrast', msg, { metric: 'coreRelContrast', value: coreC.coreRelContrast ?? null, limit: null });
      }
    } else if (isExtendedCore && coreC.relAdvisory) {
      warnings.push(coreC.details);
    } else if (isExtendedCore && coreC.coreRelContrast < 0.30) {
      warnings.push(`Core contrast moderate (relContrast=${coreC.coreRelContrast.toFixed(3)}, ratio=${(coreC.ratio||0).toFixed(2)}); structure could be more visible in the bright center.`);
    }
  } catch (e) {
    // Non-blocking if check fails
  }

  // Gate 3e: IFN / brown-dust presence (dust-dominated fields, e.g. reflection
  // nebulae embedded in molecular cloud). The median floor (Gate 5) is BLIND to
  // dust distribution — the user-approved iter03 (dust fills the frame) and the
  // regressed giga run (empty black field) had IDENTICAL median 0.0784. This gate
  // keys on dust COLOR (dustMeanSat) + dust PEAKS (fieldP95) instead, validated
  // on those two images. Profile-driven: only runs when the profile declares `ifn`.
  if (brief?.processingProfile?.ifn) {
    try {
      const dust = await measureDustCoverage(ctx, viewId, brief.processingProfile.ifn);
      champDust = dust;
      if (!dust.pass) {
        const msg = `IFN/DUST GATE: ${dust.details}`;
        if (isEmergency) warnings.push(`[RELAXED] ${msg}`);
        else fail('dust_ifn', msg);
      } else if (dust.details && /advisory/.test(dust.details)) {
        warnings.push(`Dust: ${dust.details}`);
      }
    } catch (e) {
      // Non-blocking if check fails
    }
  }

  // Gate 3d: Background noise — final grain check. Aggressive LHE/stretch
  // amplifies pixel-scale noise; this requires a light denoise if too grainy.
  try {
    const noiseR = await measureBackgroundNoise(ctx, viewId, { profile });
      mNoise = noiseR;
    // measureBackgroundNoise now checks BOTH dark-sky (bgNoise) AND dust-band grain
    // (dustNoise) — the latter catches grain on lifted IFN that the dark-sky-only
    // metric was structurally blind to. noiseR.pass reflects both.
    if (!noiseR.pass) {
      const msg = `BACKGROUND TOO NOISY: ${noiseR.details}`;
      if (isEmergency) warnings.push(`[RELAXED] ${msg}`);
      else fail('noise', msg);
    } else if ((noiseR.bgNoise || 0) > 0.015 || (noiseR.dustNoise || 0) > 0.030) {
      warnings.push(`Slight grain (bgNoise=${(noiseR.bgNoise||0).toFixed(4)}, dustNoise=${(noiseR.dustNoise||0).toFixed(4)}). A light final NXT pass could help.`);
    }
  } catch (e) {
    // Non-blocking if check fails
  }

  // Gate 3e (WI-26 B): chroma noise / colour mottle — ADVISORY only (profile ceilings default null).
  try {
    const cnR = await measureChromaNoise(ctx, viewId, { profile });
    if (!cnR.error) {
      report.chromaNoise = { chromaNoise: cnR.chromaNoise, chromaToLumNoise: cnR.chromaToLumNoise, mottle16: cnR.mottle16, mottle48: cnR.mottle48 };
      if (!cnR.pass) warnings.push(`CHROMA NOISE (advisory): ${cnR.details}`);
    }
  } catch (e) { /* advisory */ }

  // Gate 13 (WI-26 A): background banding / corner colour — ADVISORY unless profile gradient.blocking=true.
  // A ramp is a gradient (fits a line); a band is a localized step (residual from the fit), which the
  // peak-to-peak colour-gradient score cannot see.
  try {
    const gcfg = Object.assign({ warn: 0.012, block: 0.020, band_block: null, min_bg_cells: 12, blocking: false }, (profile && profile.gradient) || {});
    const cg = await measureColorGradient(ctx, viewId, { minBgCells: gcfg.min_bg_cells });
    if (cg && typeof cg.score === 'number' && !cg.error && cg.score < 900) {
      const band = cg.band || {};
      report.gradient = { score: cg.score, band, cornerLumDelta: cg.cornerLumDelta ?? null, cornerChroma: cg.cornerChroma ?? null, cfg: gcfg };
      const msgs = [];
      if (band.insufficientBg) {
        msgs.push(`insufficient background cells (${band.bgCells} < ${gcfg.min_bg_cells}) — band check skipped`);
      } else {
        if (cg.score > gcfg.warn) msgs.push(`colour gradient score=${cg.score.toFixed(4)} > ${gcfg.warn}`);
        if (band.amp > gcfg.warn) msgs.push(`${band.axis} band at index ${band.index} (${band.channel}, amp=${band.amp.toFixed(4)}, step=${(band.stepMax || 0).toFixed(4)})`);
      }
      const hard = !band.insufficientBg && (cg.score > gcfg.block || (typeof gcfg.band_block === 'number' && band.amp > gcfg.band_block));
      const hint = band.axis ? `band at ${band.axis} ${band.index}: apply_mask with an inverted outer-field mask then a masked run_pixelmath/run_curves per channel (or run_gradient_correction on the final) to flatten the band, OR redo the last lift_dust/inject_l_ifn with a gentler taper; do NOT re-run the linear gradient stage.` : 'Redo the last lift with a gentler taper; do NOT re-run the linear gradient stage.';
      if (msgs.length) {
        const msg = `BACKGROUND GRADIENT/BANDING: ${msgs.join('; ')}. ${hint}`;
        if (gcfg.blocking === true && hard && !isEmergency) fail('gradient', msg);
        else warnings.push(`${gcfg.blocking === true ? '' : '(advisory) '}${msg}`);
      }
    }
  } catch (e) { /* advisory */ }

  // Gate 4: Subject detail — HARD GATE for brightness and contrast
  try {
    const detailResult = await measureSubjectDetail(ctx, viewId, { profile, faintStructureGoal: brief?.target?.fieldCharacteristics?.faintStructureGoal });
    champDetail = detailResult;
    // no compact bright subject (block-scale fallback): these two gates warn instead of blocking (gate-contract)
    const subjFail = (gate, msg) => (subjectGatesAdvisory(detailResult) ? warnings.push(`(advisory, no compact bright subject) ${msg}`) : fail(gate, msg));
    if (detailResult.subjectBrightness < SUBJECT_MIN) {
      subjFail('subject_brightness', `SUBJECT TOO DIM: brightness=${detailResult.subjectBrightness.toFixed(3)} (minimum: ${SUBJECT_MIN}). Subjects must be clearly visible and impactful. Stretch harder, apply shadow-lifting curves, boost through masks. For PNe: outer halo must be visible.`);
    } else if (detailResult.subjectBrightness < 0.30) {
      warnings.push(`Subjects could be brighter (brightness=${detailResult.subjectBrightness.toFixed(3)}, goal: >0.35). Consider shadow-lift curves or masked brightness boost.`);
    }
    // Contrast gate: adaptive for targets with faint outer structure (PNe, IFN)
    // Halo visibility requires brighter background which inherently lowers contrast
    const contrastGate = contrastGateFor(brief?.target?.fieldCharacteristics?.faintStructureGoal);
    const contrastGoal = contrastGate * 1.5;
    if (detailResult.contrastRatio < contrastGate) {
      subjFail('subject_contrast', `CONTRAST TOO LOW: ratio=${detailResult.contrastRatio.toFixed(1)}× (minimum: ${contrastGate}×). Subjects don't separate from background. Use masked curves/LHE to boost subjects selectively.`);
    } else if (detailResult.contrastRatio < contrastGoal) {
      warnings.push(`Moderate contrast (ratio=${detailResult.contrastRatio.toFixed(1)}×, goal: >${contrastGoal}×). Could improve with masked luminance boost.`);
    }
    const detailMin = gateThreshold(profile, 'detail.min_detail', DETAIL_MIN);
      if (detailResult.detailScore < detailMin) {
      fail('subject_detail', `DETAIL TOO LOW: score=${detailResult.detailScore.toFixed(6)} (minimum: ${detailMin}). Subjects look like smooth blobs. ${(/emission/.test(brief?.target?.classification || '') || brief?.dataDescription?.narrowband) ? 'Use shell_detail_enhance (medium 0.6, large 0.4) through a body mask (multi_scale_enhance is blocked for emission).' : 'Apply LHE (r=32-128) through luminance masks to bring out internal structure.'}`);
    } else if (detailResult.detailScore < 0.003) {
      warnings.push(`Low detail score (${detailResult.detailScore.toFixed(6)}, goal: >0.005). Fine-scale LHE (r=32, r=64) through tight masks can help.`);
    }
    // Detail gain / noise dominance: ADVISORY only (profile detail.max_gain is PROVISIONAL).
    try {
      const sc = brief?._lastStarlessComposite;
      const measured = (sc && sc.detail) ? sc.detail : await measureComparableDetail(ctx, viewId, brief, detailResult);
      const ev = evaluateDetailGain(measured, brief?._baselineDetail, !!brief?._hasL, profile);
      if (ev.message) warnings.push(`[ADVISORY detail] ${ev.message}${sc && sc.detail ? ' (measured on the pre-star-blend starless composite)' : ' (star-rejected sampling on the final)'}.`);
    } catch (e) { /* advisory only */ }
    // Check subject coverage — tiny subjects indicate under-stretched outer structure
    const totalBlocks = detailResult.raw?.totalBlocks || 1;
    const subjectCoverage = (detailResult.subjectCount || 0) / totalBlocks;
    if (subjectCoverage < 0.02) {
      warnings.push(`Subject covers only ${(subjectCoverage * 100).toFixed(1)}% of image — outer halo/faint structure may be invisible. Consider shadow-lifting curves through inverted mask.`);
    }
  } catch (e) {
    // Non-blocking
  }

  // Gate 5: Overall exposure — composite must not be absurdly dark
  // Uses the processing profile target if available
  const targetMedian = brief?.processingProfile?.stretch?.target_median || 0.15;
  const minMedian = targetMedian * 0.35; // e.g. 0.18 * 0.35 = 0.063
  if (stats.median < minMedian) {
    fail('exposure', `IMAGE TOO DARK: median=${stats.median.toFixed(4)} (minimum: ${minMedian.toFixed(4)}, based on target ${targetMedian}). The overall exposure is far below target. Stretch RGB harder before LRGB, apply brightness curves, or reduce background clipping.`);
  } else if (stats.median < targetMedian * 0.5) {
    warnings.push(`Image darker than target: median=${stats.median.toFixed(4)} vs target=${targetMedian}. May be OK for small subjects in large fields, but verify outer structure is visible.`);
  }

  // Gate 5b (2026-10-29, user-approved): background floor — a sky crushed to black.
  // Blocking only once the profile carries calibrated background.min_level /
  // background.max_black_fraction (floors from approved images); advisory otherwise.
  try {
    const bf = await measureBackgroundFloor(ctx, viewId);
    mBgFloor = bf;
    const minLevel = gateThreshold(profile, 'background.min_level', null);
    const maxBlack = gateThreshold(profile, 'background.max_black_fraction', null);
    const problems = [];
    if (minLevel != null && bf.bgLevel < minLevel) problems.push(`sky level ${bf.bgLevel.toFixed(4)} < floor ${minLevel}`);
    if (maxBlack != null && bf.blackBlockFraction > maxBlack) problems.push(`${(bf.blackBlockFraction * 100).toFixed(1)}% of background blocks are black (<0.015), limit ${(maxBlack * 100).toFixed(0)}%`);
    if (problems.length) {
      const msg = `BACKGROUND CRUSHED TO BLACK: ${problems.join('; ')} (${bf.details}). FIX UPSTREAM: lift the shadows with a curves point just above the sky level (e.g. [0.01->0.03]) or reduce black-point clipping in the last stretch/clamp/rolloff; do not brighten the subject.`;
      if (isEmergency) warnings.push(`[RELAXED] ${msg}`);
      else fail('background_floor', msg, { metric: 'bgLevel', value: bf.bgLevel, limit: minLevel ?? maxBlack });
    } else if (minLevel == null && maxBlack == null) {
      warnings.push(`(advisory) background floor: ${bf.details} (not calibrated for this profile).`);
    }
  } catch (e) {
    warnings.push(`Background floor check error: ${e.message}`);
  }

  // Gate 5c (2026-11-30): sky level inside the band from the user's approved image(s) (brief.brightness, set by
  // giga-run). The export nudges a miss of up to 25 % into the band, so only a larger miss on a TARGET reference blocks.
  if (brief?.brightness && mBgFloor && Number.isFinite(mBgFloor.bgLevel)) {
    const b = brief.brightness, v = skyLevelVerdict(mBgFloor.bgLevel, b);
    if (v && !v.ok) {
      const curve = `a curves point on the sky [${mBgFloor.bgLevel.toFixed(3)} -> ${((b.lo + b.hi) / 2).toFixed(3)}] (adjust_levels / run_curves), leaving highlights alone`;
      const msg = `SKY LEVEL ${v.direction === 'bright' ? 'TOO BRIGHT' : 'TOO DARK'}: ${mBgFloor.bgLevel.toFixed(4)} vs band ${b.lo.toFixed(4)}-${b.hi.toFixed(4)} from ${b.source} (${(b.refs || []).join(', ')}), ${(100 * v.off).toFixed(0)} % outside.`;
      if (b.blocking && v.beyondNudge && !isEmergency) fail('sky_level', `${msg} Beyond the export nudge (25 %): fix it with ${curve}.`, { metric: 'bgLevel', value: mBgFloor.bgLevel, limit: v.direction === 'bright' ? b.hi : b.lo });
      else warnings.push(`(advisory) ${msg} The export will nudge it into the band; to control it yourself use ${curve}.`);
    }
  }

  // Gate 6 (per-channel img.maximum() peak check) deleted in WI-10: it fired on any single star pixel
  // above 0.92. Per-channel exceedance now comes from assessBurn (Gate 3 hint for a hot R channel).

  // Gate 7: Saturation naturalness — compare against per-category limit
  try {
    const satResult = await checkSaturation(ctx, viewId);
    champSat = satResult;
    if (satResult.subjectPixelCount > 100) {
      const { maxP90, warnAt, failAt } = saturationThresholds(brief);
      if (satResult.p90S > failAt) {
        const provRec = brief?._provenance?.get(viewId);
        const prov = provRec?.lastComposition || provRec;   // WI-06: composition provenance
        const repairHint = prov?.tool === 'lrgb_combine'
          ? ` REPAIR: restore_from_clone → lrgb_combine with saturation=${Math.max(0.20, (prov.params?.saturation ?? 0.80) - 0.20).toFixed(2)}. Do NOT desaturate the combined result.`
          : ' Reduce saturation at the source (curves, LRGB params, Ha injection).';
        const msg = `OVER-SATURATED: P90=${satResult.p90S.toFixed(3)} (limit: ${failAt.toFixed(2)}, profile max_p90=${maxP90.toFixed(2)}).${repairHint}`;
        if (isEmergency) {
          warnings.push(`[RELAXED] ${msg}`);
        } else {
          fail('saturation', msg, { metric: 'p90S', value: satResult.p90S, limit: failAt });
        }
      } else if (satResult.p90S > warnAt) {
        warnings.push(`Saturation high: P90=${satResult.p90S.toFixed(3)} (profile ${brief?.processingProfile?.look ? 'target' : 'limit'}: ${warnAt.toFixed(2)}, fails above ${failAt.toFixed(2)}). Consider reducing saturation slightly for more natural appearance.`);
      }
    }
  } catch (e) {
    warnings.push(`Saturation check error: ${e.message} — inspect manually`);
  }

  // Gate 7b (2026-11-07): saturation FLOOR + fine-detail balance + disc mottle, calibrated on the user's
  // galaxy references (M101 x2, M83; ~/Downloads, measured with these same functions) vs the rejected M74 v2
  // ("washed out", "watercolour"). Profile keys: saturation.min_p50, texture_scale.{min_fine_blob,max_mid_mottle}.
  try {
    const minArm = profile?.saturation?.min_arm_p50, invS = brief?._inventory;
    if (Number.isFinite(minArm) && invS?.zones) {
      const zs = await measureZoneStructure(ctx, viewId, invS);
      if (zs.armSat != null && zs.armSat < minArm) {
        const msg = `UNDER-SATURATED ARMS: median saturation of the ARM pixels ${zs.armSat.toFixed(3)} < floor ${minArm} (inter-arm gaps ${zs.gapSat?.toFixed(3)}; ${profile.saturation._arm_calibration || 'reference-calibrated'}). Colour the arms (chroma curve through an arm/galaxy mask, AFTER tonal and local-contrast work, which shift saturation by -17%..+20%); tinting the gaps does not count.`;
        // masked mode (M33 run 158f2dc9): this floor pushed the agent to saturate already-coloured arms (cyan/orange);
        // the recipe's colour stage owns saturation, so it is advisory there.
        if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else if (maskedGalaxyEnabled(brief)) warnings.push(`[ADVISORY: frame-filling galaxy recipe] ${msg}`); else fail('saturation_floor', msg, { metric: 'armSat', value: zs.armSat, limit: minArm });
      }
    }
    const minP50 = Number.isFinite(minArm) && invS?.zones ? null : profile?.saturation?.min_p50;
    if (Number.isFinite(minP50) && champSat && champSat.subjectPixelCount > 100 && champSat.medianS < minP50) {
      const msg = `UNDER-SATURATED: subject median saturation ${champSat.medianS.toFixed(3)} < floor ${minP50} (${profile.saturation._floor_calibration || 'reference-calibrated'}). Colour reads washed out. Raise colour at the source (LRGB saturation, colour-saturation curve through the galaxy mask, warmer HII); never a global boost that lifts sky chroma.`;
      if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else if (maskedGalaxyEnabled(brief)) warnings.push(`[ADVISORY: frame-filling galaxy recipe] ${msg}`); else fail('saturation_floor', msg, { metric: 'medianS', value: champSat.medianS, limit: minP50 });
    }
  } catch (e) { warnings.push(`Saturation floor check error: ${e.message}`); }
  const ts = profile?.texture_scale;
  if (ts && (Number.isFinite(ts.min_fine_blob) || Number.isFinite(ts.min_ratio_vs_prep) || Number.isFinite(ts.max_mid_mottle))) {
    try {
      if (Number.isFinite(ts.min_fine_blob) || Number.isFinite(ts.min_ratio_vs_prep)) {
        const sb = await measureScaleBands(ctx, viewId, { rDisc: brief?._baselineDetail?.scale?.rDisc });
        if (!sb.error && Number.isFinite(ts.max_fine_blob) && sb.ratio > ts.max_fine_blob) {
          const msg = `OVER-SHARPENED DISC: fine/blob detail ratio ${sb.ratio.toFixed(3)} > ${ts.max_fine_blob} (references top out near ${ts.max_fine_blob}) — crunchy 1-3 px knots and grain. Back off the last fine-scale sharpening (BXT nonstellar / MLT layers 1-2 / USM) or apply light NXT through the galaxy mask.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('fine_detail', msg, { metric: 'fineBlob', value: sb.ratio, limit: ts.max_fine_blob });
        }
        const prepRatio = brief?._baselineDetail?.scale?.ratio;
        if (!sb.error && Number.isFinite(ts.min_ratio_vs_prep) && Number.isFinite(prepRatio) && sb.ratio < prepRatio * ts.min_ratio_vs_prep) {
          const msg = `DETAIL LOST VS PREP: fine/blob ${sb.ratio.toFixed(3)} < x${ts.min_ratio_vs_prep} of the prep ratio ${prepRatio.toFixed(3)} — the knots and fine structure the data had at prep were smoothed away (M74 v4/v5). Reveal the knots: fine-scale enhancement (BXT / MLT layers 1-2) on the galaxy, lighter noise reduction through the galaxy mask, no blob-scale smoothing.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('fine_detail', msg, { metric: 'fineBlobVsPrep', value: sb.ratio / prepRatio, limit: ts.min_ratio_vs_prep });
        }
        if (!sb.error && Number.isFinite(ts.min_fine_blob) && sb.ratio < ts.min_fine_blob) {
          const msg = `WATERCOLOUR DISC: fine/blob detail ratio ${sb.ratio.toFixed(3)} < ${ts.min_fine_blob} — 0.7-3 px structure smeared while 3-6 px blobs remain. Use less noise reduction on the galaxy (NXT <= 0.25 through the galaxy mask), drop/soften LHE/HDRMT at radius < 32, and sharpen fine scales (BXT/ MLT layers 1-2) before any blob-scale contrast.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('fine_detail', msg, { metric: 'fineBlob', value: sb.ratio, limit: ts.min_fine_blob });
        }
      }
      if (Number.isFinite(ts.max_mid_mottle)) {
        const mo = await measureDiscMottle(ctx, viewId, { radius: brief?._baselineDetail?.scale?.rDisc });
        if (!mo.error && mo.mid != null && mo.mid > ts.max_mid_mottle) {
          const msg = `disc mottle: ${mo.details} > ${ts.max_mid_mottle}. Blotchy mid disc — reduce blob-scale contrast (LHE r 64-128 / HDRMT) on the disc.`;
          if (ts.mottle_blocking === true && !isEmergency) fail('disc_mottle', `DISC MOTTLE: ${msg}`, { metric: 'midMottle', value: mo.mid, limit: ts.max_mid_mottle });
          else warnings.push(`${ts.mottle_blocking ? '[RELAXED]' : '(advisory)'} ${msg}`);
        }
      }
    } catch (e) { warnings.push(`Texture-scale check error: ${e.message}`); }
  }
  // Gate 7c (2026-11-07): data-anchored zones from the PREP signal inventory (brief._inventory: centre, detection
  // radius, core/disc/outer/sky zones on the deepest starless channel). (1) outer zone: what the data holds must
  // read above sky (net of sky spread) — M74 v3 0.018 "outer arms not visible", v4 0.082 visible; (2) core
  // preservation: final core/disc index vs the prep index must not collapse (M74 v4 lifted the whole disc).
  // Explicit profile outer_arms.r_min_px/r_max_px override the inventory annulus.
  const oa = profile?.outer_arms, cp = profile?.core_preservation, inv = brief?._inventory;
  if ((oa && Number.isFinite(oa.min_net_contrast)) || (cp && (Number.isFinite(cp.min_ratio_vs_prep) || Number.isFinite(cp.min_core_structure))) || Number.isFinite(profile?.envelope?.min_sector_ratio)) {
    try {
      let zi = null;
      if (inv?.zones && inv?.centre) zi = await measureInventoryZones(ctx, viewId, inv);
      if (oa && Number.isFinite(oa.min_net_contrast)) {
        let net = null, where = '';
        if (Number.isFinite(oa.r_min_px) && Number.isFinite(oa.r_max_px)) {
          const o = await measureOuterArms(ctx, viewId, oa.r_min_px, oa.r_max_px);
          if (!o.error) { net = o.net; where = `r ${oa.r_min_px}-${oa.r_max_px}px (profile)`; }
        } else if (zi?.outerNet != null) { net = zi.outerNet; where = `r ${inv.zones.outer[0]}-${inv.zones.outer[1]}px (prep inventory: data detected to ${inv.rDet}px)`; }
        if (net != null && net < oa.min_net_contrast) {
          const msg = `OUTER ZONE INVISIBLE: net contrast ${net.toFixed(4)} < ${oa.min_net_contrast} in ${where}. The linear data holds structure there but the stretch buries it. Lift ONLY the outer zone (mask: outside the inner disc, excluding sky) with a shadow/low-midtone curve; keep core and inner-disc contrast; sky stays at its level.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('outer_arms', msg, { metric: 'outerNet', value: net, limit: oa.min_net_contrast });
        }
      }
      if (cp && Number.isFinite(cp.min_ratio_vs_prep) && zi?.coreIdx != null && Number.isFinite(inv?.prepCoreIdx) && inv.prepCoreIdx > 0) {
        const ratio = zi.coreIdx / inv.prepCoreIdx;
        if (ratio < cp.min_ratio_vs_prep) {
          const msg = `CORE FLATTENED: core/disc index ${zi.coreIdx.toFixed(2)} is x${ratio.toFixed(2)} of prep ${inv.prepCoreIdx.toFixed(2)} (< x${cp.min_ratio_vs_prep}). The disc was lifted toward the core: the galaxy reads flat and hazy. Undo global/whole-disc lifts; lift only the outer zone through a mask and keep the core brighter than the disc.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('core_preservation', msg, { metric: 'coreIdxRatio', value: ratio, limit: cp.min_ratio_vs_prep });
        }
      }
      const envp = profile?.envelope;
      if (envp && Number.isFinite(envp.min_sector_ratio) && inv?.prepEnvelope) {
        const c = await envelopeClip(ctx, brief, viewId);
        if (c?.evaluated && c.worst && c.worst.ratio < envp.min_sector_ratio) {
          const msg = `ENVELOPE CLIPPED (${c.worst.name}): the outer glow on that side is x${c.worst.ratio.toFixed(2)} of what the prep data holds there (< x${envp.min_sector_ratio}) — a mask/threshold or gradient-model edge (critic: "mask-like edge"). Typical cause: GradientCorrection/ABE on stretched data with the galaxy in frame, or a luminance-threshold mask riding a residual sky tilt. Undo it; keep large-scale background work in the linear gradient phase.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('envelope_clip', msg, { metric: 'envelopeSectorRatio', value: c.worst.ratio, limit: envp.min_sector_ratio });
        }
      }
      if (cp && Number.isFinite(cp.min_core_structure) && inv?.zones) {
        const zs = await measureZoneStructure(ctx, viewId, inv);
        const csFloor = coreStructureFloor(cp, inv);
        if (zs.coreWeber < csFloor) {
          const msg = `FEATURELESS CORE: core fine-structure ${zs.coreWeber.toFixed(4)} < ${csFloor.toFixed(4)} (= min(${cp.min_core_structure}, ${cp.min_core_structure_vs_prep ?? '-'} x prep); prep ${inv.prepCoreWeber?.toFixed(4) ?? 'n/a'}; ${cp._structure_calibration || ''}). The core is bright but smooth — the nuclear dust lanes are gone. Use the core specialist / a core-masked HDRMT or fine-scale sharpening on the core; do not flatten it with curves.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('core_structure', msg, { metric: 'coreWeber', value: zs.coreWeber, limit: csFloor });
        }
      }
      // Cooked core (2026-11-08, M74 v7; calibrated on 5 user reference galaxies + approved NGC4490).
      if (cp && Number.isFinite(cp.max_core_spectrum) && inv?.zones) {
        const sp = await measureCoreSpectrum(ctx, viewId, inv);
        if (sp.spectrum != null && sp.spectrum > cp.max_core_spectrum) {
          const msg = `COOKED CORE: core texture spectrum (fine/coarse) ${sp.spectrum.toFixed(2)} > ${cp.max_core_spectrum} (${cp._spectrum_calibration || ''}). Fine texture now dominates the core: small-radius local contrast (LHE/HDRMT/MLT on the core) turned the dust lanes into a cell/worm pattern with dark outlines. Back off small-radius local contrast on the core; let the large-scale lanes carry the structure.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('core_cooked', msg, { metric: 'coreSpectrum', value: sp.spectrum, limit: cp.max_core_spectrum });
        }
      }
      // Filled inter-arm gaps (2026-11-08, M74 "haze between the arms"; user refs 0.38-0.88, M74 ref 0.63).
      const agp = profile?.arm_gaps;
      if (agp && Number.isFinite(agp.min_depth) && inv?.zones) {
        const ag = await measureArmGapDepth(ctx, viewId, inv);
        if (ag.depth != null && ag.depth < agp.min_depth) {
          const msg = `HAZY ARMS: arm/gap depth ${ag.depth.toFixed(3)} < ${agp.min_depth} (${agp._calibration || ''}). The gaps between the arms are filled: the arms do not separate. Typical causes: whole-disc lifts/midtone curves, large-radius LHE, chroma blurs spreading arm colour into the gaps. Lift only what the gaps do not hold (arms/outer zone through a mask) or deepen the gaps with a gap-selective curve.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('arm_gap_depth', msg, { metric: 'armGapDepth', value: ag.depth, limit: agp.min_depth });
        }
      }
      // Ha knots lost (2026-11-08, M101 friend data): only armed when the prep found Ha knots (Ha data exists).
      const hkp = profile?.ha_knots;
      if (hkp && Number.isFinite(hkp.min_pink_frac) && inv?.haKnots) {
        const hk = await measureHaKnotColour(ctx, viewId, inv.haKnots);
        if (hk.evaluated && hk.pinkFrac < hkp.min_pink_frac) {
          const msg = `HA KNOTS LOST: only ${(100 * hk.pinkFrac).toFixed(0)}% of the HII-knot pixels found in the prep Ha are still pink-red (< ${(100 * hkp.min_pink_frac).toFixed(0)}%; ${(100 * hk.whiteFrac).toFixed(0)}% clipped to white, median hue ${hk.medHue?.toFixed(0)}°; ${hkp._calibration || ''}). A hue shift toward blue, a global chroma/brightness push or a blue-violet palette match washed the Ha out. Keep the Ha-injected knot colour: shift hue through an inverted Ha-knot mask, protect knots from brightness gain, and do not chase the reference palette with a global hue rotation.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('ha_knots', msg, { metric: 'haKnotPinkFrac', value: hk.pinkFrac, limit: hkp.min_pink_frac });
        }
      }
      // Brown outer disc / faint outer arms (2026-11-10, M74 v10-v12: a low-end saturation boost x4 turned the faint
      // outer disc's noise-level warm tint into a brown dome; v11/v12 outer arms at half v9's relative brightness).
      const ozp = profile?.outer_zone;
      if (ozp && inv?.centre && inv?.rDet) {
        const oz = await measureOuterZone(ctx, viewId, inv).catch(() => null);
        if (!oz) warnings.push('outer_zone gate skipped: native metrics unavailable (build native/pixmetrics)');
        else {
          if (Number.isFinite(ozp.max_warm_frac) && oz.warmFrac != null && oz.warmFrac > ozp.max_warm_frac) {
            const msg = `BROWN OUTER DISC: ${(100 * oz.warmFrac).toFixed(0)}% of the outer-zone pixels (0.6-1.0 rDet) are warm/brown (> ${(100 * ozp.max_warm_frac).toFixed(0)}%; median hue ${oz.medHue?.toFixed(0)}°; ${ozp._calibration || ''}). The faint outer disc has almost no colour signal; boosting low saturation turns its noise-level warm tint into a brown haze. Go back before the saturation step and use a curve that does not lift the low end (y <= 2.5x for x < 0.06), or saturate through a mask that excludes the faint outer disc.`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('outer_zone', msg, { metric: 'outerWarmFrac', value: oz.warmFrac, limit: ozp.max_warm_frac });
          }
          // Disc presence (2026-11-10, M74 v13-v15: inner disc excess 0.21-0.26 vs the user's best v5 0.30 — dim, grey disc).
          if (Number.isFinite(ozp.min_inner_excess) && oz.innerExcess != null && oz.innerExcess < ozp.min_inner_excess) {
            const msg = `DIM DISC: the inner disc (0.3-0.5 rDet) sits only ${oz.innerExcess.toFixed(3)} above the sky (< ${ozp.min_inner_excess}; ${ozp._inner_calibration || ''}). The galaxy reads grey and recessed. Raise the disc midtones (luminance curve or adjust_levels midtones through a galaxy mask) — not the sky, not the core highlights.`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('outer_zone', msg, { metric: 'innerExcess', value: oz.innerExcess, limit: ozp.min_inner_excess });
          }
          // Over-saturated outer blues (2026-11-10, M74 v16: hue/sat "outer_blue" boost -> vivid violet-blue outer arm).
          if (Number.isFinite(ozp.max_blue_p90s) && oz.blueP90S != null && (oz.blueP90S > ozp.max_blue_p90s || (Number.isFinite(ozp.max_vivid_blue_frac) && oz.vividBlueFrac > ozp.max_vivid_blue_frac))) {
            const msg = `OVER-SATURATED OUTER BLUE: outer-arm blues reach saturation ${oz.blueP90S.toFixed(3)} (p90; limit ${ozp.max_blue_p90s}) with ${(100 * oz.vividBlueFrac).toFixed(1)}% vivid pixels (limit ${(100 * ozp.max_vivid_blue_frac).toFixed(0)}%; ${ozp._blue_calibration || ''}). The faint outer arms read as painted violet-blue patches. Trim the blue only: trim_disc_hue (blue_trim 0.35) on the starless view, or undo the blue/saturation boost (lift_dust sat_boost) on the outer disc. Do NOT cut saturation over the whole galaxy: an S curve that lowers the top greys the disc (M33 a5cd2001).`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('outer_zone', msg, { metric: 'outerBlueP90S', value: oz.blueP90S, limit: ozp.max_blue_p90s });
          }
          if (Number.isFinite(ozp.min_rel_brightness) && oz.relBrightness != null && oz.relBrightness < ozp.min_rel_brightness) {
            const msg = `FAINT OUTER ARMS: outer-zone excess is ${oz.relBrightness.toFixed(3)} of the inner disc's (< ${ozp.min_rel_brightness}; ${ozp._calibration || ''}). Lift the faint outer disc (lift_outer_disc) and do not let later tone curves pull it back down.`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('outer_zone', msg, { metric: 'outerRelBrightness', value: oz.relBrightness, limit: ozp.min_rel_brightness });
          }
        }
      }
      // Lilac/teal disc without Ha (2026-11-10, M74 v10: stacked saturation curves + SCNR made lilac-magenta knots).
      const ppp = profile?.palette_purity;
      if (ppp && inv?.zones && (!ppp.only_without_ha || noHaData(brief))) {
        try {
          const pp = await measurePalettePurity(ctx, viewId, inv);
          if (pp.n > 200 && pp.lilac > ppp.max_lilac_frac) {
            const msg = `LILAC DISC: ${(100 * pp.lilac).toFixed(1)}% of the disc pixels are lilac/magenta (> ${(100 * ppp.max_lilac_frac).toFixed(0)}%; ${ppp._calibration || ''}). There is no Ha data, so this hue is a green dip in the data/colour calibration amplified by saturation boosts (SCNR cannot create it). Repair the hue, not the saturation: trim_disc_hue (lilac_fix 0.5; 0.8 if still over) on the starless view. Do NOT desaturate the whole galaxy (M33 a5cd2001 went grey). Skip further SCNR unless a green cast is measured.`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('palette_purity', msg, { metric: 'lilacFrac', value: pp.lilac, limit: ppp.max_lilac_frac });
          }
          if (pp.n > 200 && pp.teal > ppp.max_teal_frac) {
            const msg = `TEAL DISC: ${(100 * pp.teal).toFixed(1)}% of the disc pixels are teal/cyan (> ${(100 * ppp.max_teal_frac).toFixed(0)}%; ${ppp._calibration || ''}). Typical causes: red chroma removed, a green-channel lift, or blue pushed into the inter-arm haze. Undo those steps; keep the arms blue and the inter-arm neutral.`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('palette_purity', msg, { metric: 'tealFrac', value: pp.teal, limit: ppp.max_teal_frac });
          }
        } catch { /* mono image */ }
      }
      // Cooked bulge and white nucleus (2026-11-09, M81 runs 1/2; calibrated on M74 v3-v9, M81, KEEP_SUPER, user refs).
      if (cp && Number.isFinite(cp.max_core_amp) && inv?.prepCoreAmp) {
        const ca = await measureCoreAmp(ctx, viewId, inv);
        const amp = Math.max(ca.std600 / inv.prepCoreAmp.std600, ca.std300 / inv.prepCoreAmp.std300);
        if (amp > cp.max_core_amp) {
          const msg = `COOKED CORE (texture x${amp.toFixed(1)} of prep > x${cp.max_core_amp}; ${cp._amp_calibration || ''}): small-scale local contrast in the bulge pushed its fine texture far above what the data holds — crunchy mottling, near-black lanes. Undo the core-area LHE/HDRMT/MSE/sharpening; keep the prep core texture and lift only large scales.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('core_amp', msg, { metric: 'coreAmp', value: amp, limit: cp.max_core_amp });
        }
      }
      if (cp && Number.isFinite(cp.min_nucleus_sat) && inv?.zones) {
        try {
          const nu = await measureNucleus(ctx, viewId, inv);
          if (nu.topSat != null && Number.isFinite(cp.max_nucleus_sat) && nu.topSat > cp.max_nucleus_sat) {
            const msg = `OVER-COLOURED NUCLEUS: the brightest nucleus pixels have saturation ${nu.topSat.toFixed(3)} (> ${cp.max_nucleus_sat}; ${cp._nucleus_calibration || ''}) — an orange/peach core. Desaturate the nucleus through a core mask toward a cream-yellow (refs 0.07-0.18).`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('nucleus_colour', msg, { metric: 'nucleusSat', value: nu.topSat, limit: cp.max_nucleus_sat });
          }
          if (nu.topSat != null && nu.topSat < cp.min_nucleus_sat) {
            const msg = `WHITE NUCLEUS: the brightest nucleus pixels have saturation ${nu.topSat.toFixed(3)} (< ${cp.min_nucleus_sat}; ${cp._nucleus_calibration || ''}) — it reads as a burnt white oval. Restore the nucleus colour: colour-preserving treatment of the core (keep the linear R:G:B ratios at the current luminance through a core mask), and keep highlight headroom; do not raise its brightness.`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('nucleus_colour', msg, { metric: 'nucleusSat', value: nu.topSat, limit: cp.min_nucleus_sat });
          }
        } catch { /* mono image */ }
      }
      // Mask-shaped outer edge (2026-11-08, M74 v7 "lumpy polygonal boundary, dark moat"; user refs <= 1.48).
      if (envp && Number.isFinite(envp.max_edge_steepening) && inv?.zones) {
        const es = edgeSteepening(await measureSectorProfiles(ctx, viewId, inv), inv.rDet);
        if (es.evaluated && es.steepening > envp.max_edge_steepening) {
          const msg = `MASK-LIKE GLOW EDGE: the outer glow fades x${es.steepening.toFixed(2)} faster at its edge than inside (> x${envp.max_edge_steepening}; ${envp._steepening_calibration || ''}). A lifted plateau ending in a cliff (excess 0.2 -> 0.03 of its 0.6 rDet level over only ${(es.tail * inv.rDet).toFixed(0)} px). Feather the outer-zone lift: a mask whose falloff extends past the detected radius (large blur), or a lift that tapers with radius, so the glow keeps fading into the sky.`;
          if (isEmergency) warnings.push(`[RELAXED] ${msg}`); else fail('edge_softness', msg, { metric: 'edgeSteepening', value: es.steepening, limit: envp.max_edge_steepening });
        }
      }
    } catch (e) { warnings.push(`Inventory-zone check error: ${e.message}`); }
  }

  // Gate 8: Tonal presence — subject must be impactful, not merely safe
  // Adaptive threshold: small subjects (< 3% coverage) get relaxed gate (2.5×)
  // because global tonal curves to force 3× on tiny subjects destroy the core
  try {
    const category = brief?.target?.classification || 'unknown';
    const tonalResult = await checkTonalPresence(ctx, viewId, category, gateThreshold(profile, 'tonal.min_separation', TONAL));
      mTonal = tonalResult;
    const subjectCoverage = (tonalResult.subjectPixelCount || 0) / ((tonalResult.subjectPixelCount || 1) + 1000);
    const isSmallSubject = category.startsWith('galaxy') && subjectCoverage < 0.03;
    const tonalThreshold = isSmallSubject ? TONAL_SMALL : gateThreshold(profile, 'tonal.min_separation', TONAL);
    const effectivelySubdued = tonalResult.separation < tonalThreshold;
    if (effectivelySubdued) {
      if (tonalResult.roi_confidence === 'low') {
        warnings.push(`TONAL PRESENCE advisory: subject appears subdued (separation=${tonalResult.separation.toFixed(2)}×) but ROI confidence is low — manual inspection recommended.`);
      } else {
        const msg = `TONAL PRESENCE SUBDUED: subject/background separation=${tonalResult.separation.toFixed(2)}× (need >${tonalThreshold}×${isSmallSubject ? ' — relaxed for small galaxy' : ''}). ` +
          (brief?.dataDescription?.narrowband ? `Subject is too dim to be impactful. Lift the body through a luminance mask (run_curves), then lift_faint_halo; no galaxy core mask.` : `Subject is too dim to be impactful. Apply subject-masked midtone lift through INVERTED core mask — protect the bright core, boost only the outer body and arms.`);
        if (isEmergency) {
          warnings.push(`[RELAXED] ${msg}`);
        } else {
          fail('tonal_presence', msg, { metric: 'separation', value: tonalResult.separation, limit: tonalThreshold });
        }
      }
    } else if (tonalResult.tonal_verdict === 'aggressive') {
      warnings.push(`Tonal presence aggressive (separation=${tonalResult.separation.toFixed(2)}×). Verify no burns in bright subject areas.`);
    }
  } catch (e) {
    // Non-blocking
  }

  // Gate 9: Highlight texture — any target with bright structure
  // Detects perceptual burn (bright zones with collapsed tonal variation)
  // Originally emission-only, extended to galaxies after NGC4490 core burn
  const category = brief?.target?.classification || 'unknown';
  const hasBrightCore = brief?.processingProfile?.characteristics?.has_bright_core;
  if (category.includes('emission') || category.startsWith('galaxy') || hasBrightCore ||
      brief?.target?.fieldCharacteristics?.structuralZones === 'multi_zone') {
    try {
      // Deterministic baseline (WI-26 C): prep stores brief._baselineTexture (RGB/L/Ha) and
      // brief._roi; the star blend stashes brief._preBlendTexture (starless input). Finish opens
      // NO window: when the finish view is the blend output it uses the pre-blend (starless)
      // measurement, otherwise it measures the finish view itself with the stored ROI.
      const htCfg = brief?.processingProfile?.highlight_texture || {};
      const base = brief?._baselineTexture || null;
      const refMetrics = base ? ((brief?.dataDescription?.narrowband && base.ha && !base.ha.error) ? base.ha : base.rgb) : null;
      const pre = brief?._preBlendTexture;
      const usePre = !!(pre && pre.metrics && !pre.metrics.error && pre.outputId === viewId);
      let htResult;
      htResult = await checkHighlightTexture(ctx, viewId, {
        referenceMetrics: refMetrics && !refMetrics.error ? refMetrics : undefined,
        currentMetrics: usePre ? pre.metrics : undefined,
        roi: brief?._roi || base?.roi || undefined,
        minRetention: typeof htCfg.min_retention === 'number' ? htCfg.min_retention : undefined,
        warnRetention: typeof htCfg.warn_retention === 'number' ? htCfg.warn_retention : undefined
      });
      mTexture = htResult;

      if (!htResult.pass && htCfg.blocking !== true) {
        // Warn-first: thresholds are uncalibrated against the deterministic prep baseline.
        warnings.push(`HIGHLIGHT TEXTURE (advisory, baseline-relative): ${htResult.details} Set profile highlight_texture.blocking=true after the harness calibrates it.`);
      } else if (!htResult.pass) {
        const msg = `HIGHLIGHT TEXTURE COLLAPSED: ${htResult.details}. ` +
          `Restore pre-operation checkpoint. If after clamp: raise knee, increase headroom, or skip clamp. ` +
          `If after detail tool: switch to shell_detail_enhance or reduce amounts. Do NOT clamp harder.`;
        if (isEmergency) {
          warnings.push(`[RELAXED] ${msg}`);
        } else {
          fail('highlight_texture', msg);
        }
      } else if (htResult.verdict === 'degraded') {
        warnings.push(`HIGHLIGHT TEXTURE WARNING: ${htResult.details}`);
      }
    } catch (e) {
      // Non-blocking on error
      warnings.push(`Highlight texture check error: ${e.message}`);
    }
  }

  // Gate 10: L data must be incorporated — via lrgb_combine OR PixelMath L injection
  const hasL = !!(brief?.dataDescription?.channels?.L);
  const lrgbAvoided = brief?.processingProfile?.tools?.LRGB?.use === 'avoid';
  if (hasL && !lrgbAvoided && mode !== 'backtest') {
    // Provenance-based (brief._lUsage); trace.jsonl is only a fallback when _lUsage is undefined.
    let lUsed = false;
    let traceContent = null;
    if (!Array.isArray(brief?._lUsage) && store) {
      try {
        const tracePath = path.join(store.baseDir, 'trace.jsonl');
        if (fs.existsSync(tracePath)) traceContent = fs.readFileSync(tracePath, 'utf-8');
      } catch {}
    }
    lUsed = evaluateLUsage(brief, traceContent);
    if (!lUsed) {
      const msg = `L DATA NOT USED: L channel is available but was never incorporated into the composition. ` +
        `The L channel represents the majority of integration time. Use lrgb_combine, inject_luminance (CIE-Y ratio blend) or inject_l_ifn.`;
      if (isEmergency) {
        warnings.push(`[RELAXED] ${msg}`);
      } else {
        fail('l_usage', msg);
      }
    }
  }

  // Gate 11: Vision aesthetic critic - a FRESH independent judge with a context-aware
  // rubric. ADVISORY (warning) unless the profile sets aesthetic_gate:{blocking:true,min_score}
  // (only after >=8 user-rated pairs for that class). Never blocks starless/narrowband.
  // Infra failures (no verdict/render error) are advisory only.
  if ((opts.aesthetic ?? (mode === 'run')) && isTournament(brief) && brief?._tournament?.winner && !isStarless && !brief?.dataDescription?.narrowband) {
    // decisionMode "tournament" (2026-12-10): the critic compares this image with prep's quick finish of the winning
    // recipe side by side; a medium/high preference for the quick finish blocks a real finish, at most
    // tournament.maxFinishRejections times. Dry runs (run_quality_gates) only report. Errors are advisory.
    const tc = await tournamentFinishCheck(ctx, store, brief, viewId, { finishCall: !!opts.finishCall && !isEmergency });
    report.tournament = tc.verdict ? { winner: tc.verdict.winner, confidence: tc.verdict.confidence, reasons: tc.verdict.reasons || [], flaws: tc.verdict.flaws || {}, block: tc.block } : null;
    if (tc.block) fail('aesthetic', tc.message); else warnings.push(tc.message);
  } else if (opts.aesthetic ?? (mode === 'run')) try {
    let ag = brief?.processingProfile?.aesthetic_gate;
    // gatePolicy "defects" (2026-12-08): the critic's eye replaces the look gates as the thing that drives the run.
    // Without it the M33 trial finished on its first try (nothing blocked) at almost the old stretch, while the
    // critic said "under-stretched, background very dark". It blocks for criticMaxRejections finishes, then advises.
    const cp = criticPolicy(brief);
    // Only a real finish counts toward the cap: run_quality_gates(include_aesthetic) also runs in mode 'run', and in
    // M33 trial 2 the agent's two dry runs used up both rejections, so its finish was never blocked.
    if (cp) ag = { ...(ag || {}), blocking: (brief._criticRejections || 0) < cp.maxRejections, min_score: cp.minScore };
    const blocking = ag?.blocking === true && Number.isFinite(ag?.min_score) && !isStarless && !brief?.dataDescription?.narrowband;
    const crit = await critiqueAesthetic(ctx, viewId, { baseDir: store?.baseDir, label: `finish_${variantId || viewId}`, maxDim: 1500, model: brief?.models?.critic || 'opus', brief });
    if (crit.error) {
      warnings.push(`AESTHETIC CRITIC SKIPPED: ${crit.error} (advisory - inspect visually).`);
    } else {
      report.critic = { score: crit.aesthetic_score, flaws: Array.isArray(crit.flaws) ? crit.flaws.slice() : [], min: Number.isFinite(ag?.min_score) ? ag.min_score : null, blocking };
      const flawText = crit.flaws.length ? ` Flaws: ${crit.flaws.join('; ')}.` : '';
      const minTxt = Number.isFinite(ag?.min_score) ? ` (min ${ag.min_score.toFixed(1)}${blocking ? '' : ', advisory'})` : ' (advisory)';
      const msg = `Aesthetic critic: independent judge scored ${crit.aesthetic_score.toFixed(1)}/10${minTxt}.${flawText}`;
      if (blocking && crit.aesthetic_score < ag.min_score && !isEmergency) {
        if (cp && opts.finishCall) brief._criticRejections = (brief._criticRejections || 0) + 1;
        fail('aesthetic', `AESTHETIC TOO LOW: ${msg} FIX the flaws (often over-cooked/saturated look, blown core, crushed faint structure, or bloated/erased stars), re-save the variant, and finish again.` +
          (cp ? ` Gate policy "defects": this verdict is what blocks now (rejection ${brief._criticRejections} of ${cp.maxRejections}). Act on the critic's flaws directly; if it says under-stretched or dim, push the stretch (masked midtone lift of disc and outer arms, lift the sky toward dark grey), not a local fix. Keep the best variant saved.` : ''));
      } else {
        warnings.push(msg);
      }
    }
  } catch (e) {
    warnings.push(`AESTHETIC CRITIC ERROR: ${e.message} - inspect visually.`);
  }

  // Gate 12: Reference similarity — ACTIVE ONLY when brief.reference_path is set.
  // BLOCKS on coverage_delta only. The old color_emd was ~0 by construction (residual-then-Lab)
  // and has never discriminated, so it no longer blocks (reported for reference only).
  // palette_l1 / lab_emd (WI-21) are ADVISORY warnings until the back-test harness promotes them.
  {
    const refPath = (brief?.reference_path || '').trim();
    if (opts.reference !== false && refPath && fs.existsSync(refPath)) {
      try {
        const refCmp = await compareToReference(ctx, viewId, refPath);
        if (refCmp.error) {
          warnings.push(`Reference comparison error: ${refCmp.error} — inspect manually.`);
        } else {
          const cEmd = refCmp.color_emd ?? 0;
          const covD = refCmp.coverage_delta ?? 0;
          const maxEmd = gateThreshold(profile, 'reference.max_color_emd', REF_COLOR_EMD);
          const maxCov = gateThreshold(profile, 'reference.max_coverage_delta', REF_COVERAGE_DELTA);
          const maxL1 = gateThreshold(profile, 'reference.max_palette_l1', REF_PALETTE_L1);
          const maxLab = gateThreshold(profile, 'reference.max_lab_emd', REF_LAB_EMD);
          report.reference = {
            path: refPath, color_emd: cEmd, bg_cast_delta: refCmp.bg_cast_delta ?? null, palette_l1: refCmp.palette_l1 ?? null,
            lab_emd: refCmp.lab_emd ?? null, lum_cdf_dist: refCmp.lum_cdf_dist ?? null, coverage_delta: covD,
            ms_ssim: refCmp.ms_ssim ?? null, geometry_ok: refCmp.geometry_ok ?? null,
            max_color_emd: maxEmd, max_coverage_delta: maxCov, max_palette_l1: maxL1, max_lab_emd: maxLab,
          };
          if (covD > maxCov) {
            const msg = `REFERENCE MISMATCH: coverage_delta=${covD.toFixed(3)} > ${maxCov.toFixed(2)} (reference shows substantially MORE faint nebulosity/IFN — stretch faint structure harder or reduce denoising). (${refCmp.details})`;
            if (isEmergency) warnings.push(`[RELAXED] ${msg}`);
            else fail('reference', msg);
          } else if (covD > 0.10) {
            warnings.push(`Reference has more faint signal (coverage_delta=${covD.toFixed(3)}, blocking at ${maxCov.toFixed(2)}). A bit more shadow-lift on faint structure would match it better.`);
          }
          // reference.blocking (set per run from config.files.referenceGates, 2026-10-30): the user
          // provides a target rendering and wants the run to REACH it, so palette/chroma become blocking.
          const refBlocking = profile?.reference?.blocking === true;
          // reference.advisory (2026-11-10): per-key opt-out from blocking, e.g. ['max_lc_ratio','max_grain_ratio'] — the
          // user's reference sets tone/colour, but its texture is not the target (M74 v5 is softer than every user ref).
          const refAdvisory = new Set(profile?.reference?.advisory || []);
          const refMsg = (m, key) => { if (refBlocking && !isEmergency && !(key && refAdvisory.has(key))) fail('reference', m.replace(/^ADVISORY: /, 'REFERENCE MISMATCH: ')); else warnings.push(refBlocking && !(key && refAdvisory.has(key)) ? `[RELAXED] ${m}` : m); };
          if (refCmp.palette_l1 != null && refCmp.palette_l1 > maxL1) refMsg(`ADVISORY: palette differs from reference (palette_l1=${refCmp.palette_l1.toFixed(3)} > ${maxL1}; hue-family mix of saturated subject pixels). Steer hue balance toward the reference.`);
          if (refCmp.lab_emd != null && refCmp.lab_emd > maxLab) refMsg(`ADVISORY: subject chroma differs from reference (lab_emd=${refCmp.lab_emd.toFixed(1)} > ${maxLab}; chroma-only a*b* distance). Adjust colour balance/saturation toward the reference.`);
          if (refBlocking && refCmp.dark_depth_delta != null && profile.reference.max_dark_depth_delta != null && Math.abs(refCmp.dark_depth_delta) > profile.reference.max_dark_depth_delta) refMsg(`ADVISORY: dark-structure depth differs from reference (target ${refCmp.dark_depth_target.toFixed(3)} vs ref ${refCmp.dark_depth_ref.toFixed(3)}; |delta| > ${profile.reference.max_dark_depth_delta}). ${refCmp.dark_depth_delta > 0 ? 'Darken the dark nebulae / deepen the shadows relative to the field' : 'Shadows are too deep relative to the field: lift them'}.`);
          if (refBlocking && refCmp.grain_halo_ratio != null && profile.reference.max_grain_ratio != null && refCmp.grain_halo_ratio > profile.reference.max_grain_ratio) refMsg(`ADVISORY: subject halos are ${refCmp.grain_halo_ratio.toFixed(2)}x as grainy as the reference (max ${profile.reference.max_grain_ratio}). Fix upstream: no LHE/MSE/sharpening after the last NoiseXTerminator, drop or reduce noisy L injection, denoise before local contrast.`, 'max_grain_ratio');
          if (refBlocking && refCmp.lc_ratio != null && profile.reference.min_lc_ratio != null && refCmp.lc_ratio < profile.reference.min_lc_ratio) refMsg(`ADVISORY: local contrast is ${refCmp.lc_ratio.toFixed(2)}x the reference's (min ${profile.reference.min_lc_ratio}). The image reads flat: restore mid-scale contrast (local contrast / curves) rather than global colour.`);
          // Upper bound on local contrast vs the reference (2026-11-10, M74 v13: 1.45x v5's = mottled/crunchy disc).
          if (refBlocking && refCmp.lc_ratio != null && profile.reference.max_lc_ratio != null && refCmp.lc_ratio > profile.reference.max_lc_ratio) refMsg(`ADVISORY: local contrast is ${refCmp.lc_ratio.toFixed(2)}x the reference's (> ${profile.reference.max_lc_ratio}): the disc reads mottled/crunchy. Back off small-radius local contrast (LHE/MSE/HDRMT) on the disc; keep large-scale structure.`, 'max_lc_ratio');
          if (refBlocking && refCmp.bg_cast_delta != null && profile.reference.max_bg_cast_delta != null && refCmp.bg_cast_delta > profile.reference.max_bg_cast_delta) refMsg(`ADVISORY: background colour differs from reference (bg_cast_delta=${refCmp.bg_cast_delta.toFixed(1)} dE > ${profile.reference.max_bg_cast_delta}). Match the sky tint of the reference.`);
          if (refCmp.aspect_ok && refCmp.ms_ssim != null && refCmp.ms_ssim < 0.70) warnings.push(`Structural similarity to reference is low (ms_ssim=${refCmp.ms_ssim.toFixed(3)}, goal >0.70).`);
          if (!refCmp.aspect_ok) warnings.push(`Reference aspect ratio differs — SSIM skipped; compared palette, chroma, luminance CDF (lum_cdf_dist=${refCmp.lum_cdf_dist != null ? refCmp.lum_cdf_dist.toFixed(3) : 'n/a'}) and coverage_delta only.`);
        }
      } catch (e) {
        warnings.push(`Reference comparison failed: ${e.message} — inspect manually.`);
      }
    }
  }

  // Do NOT auto-blend stars here — the agent blends stars during composition.
  if (failures.length === 0) {
    try {
      const starCheck = isStarless ? null : (champStars || await checkStarQuality(ctx, viewId));
      if (starCheck && starCheck.starsFound < STAR_COUNT_WARN) {
        warnings.push(`Very few stars detected (${starCheck.starsFound}). If the image is starless, the agent may have forgotten to blend stars during composition.`);
      }
    } catch (e) {
      // Non-fatal
    }
  }

  return {
    failures, warnings, failedGates, stats, isEmergency, report,
    metrics: { stars: champStars, core: champCore, detail: champDetail, saturation: champSat, dust: champDust,
               noise: mNoise, tonal: mTonal, texture: mTexture, palette: mPalette, backgroundFloor: mBgFloor },
  };
}
