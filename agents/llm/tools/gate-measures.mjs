// What the gates measure, and the limits they compare with, step by step of the work.
import { saturationLimits, isAdvisoryLookGate, gateThreshold, TONAL, NOISE_BG_HARD } from '../gate-contract.mjs';
import { nativeBatch } from '../../ops/native-metrics.mjs';
import {
  measureInventoryZones, edgeSteepening, measureSectorProfiles, measureArmGapDepth, checkTonalPresence, measureDiscMottle,
  measureZoneStructure, measureCoreAmp, measureNucleus, measureCoreSpectrum, measureScaleBands, measureBackgroundNoise,
  checkSaturation, measureOuterZone, measurePalettePurity, measureHaKnotColour, measureEnvelopeSectors, compareEnvelopeSectors,
  getStats, looksStretched,
} from '../../ops/index.mjs';
import { noHaData } from './shared.mjs';

/** Format stats with burn warning if max > 0.90 */
/**
 * Saturation thresholds for Gate 7 / check_saturation. The blocking level is always
 * profile.saturation.max_p90 + SAT_HARD_MARGIN; a profile `look` block (PROVISIONAL, not
 * back-tested) only moves the advisory warn level to look.target_p90.
 */
export function saturationThresholds(brief) {
  return saturationLimits(brief?.processingProfile);
}

/** Pure Gate 7 evaluation: returns 'pass' | 'warning' | 'failure' for a subject P90 saturation. */
export function evaluateSaturationGate(p90S, brief) {
  const t = saturationThresholds(brief);
  if (p90S > t.failAt) return 'failure';
  if (p90S > t.warnAt) return 'warning';
  return 'pass';
}

/**
 * Run the full finish-gate battery on an open view. Extracted from the finish
 * handler (WI-01) so finish, run_quality_gates and scripts/backtest-gates.mjs
 * share one implementation. Constants live in gate-contract.mjs.
 *
 * @param {object} opts { mode:'run'|'backtest', aesthetic, reference, variantId }
 *   backtest mode: skips Gate 10 (L-usage trace) and the variant-reference lookup
 *   in Gate 9; the aesthetic critic is opt-in (opts.aesthetic, default false).
 * @returns {{failures, warnings, metrics, stats, failedGates, isEmergency}}
 */

// ============================================================================
// Staged metric order (2026-11-07 perturbation study on M74, processing-knowledge.md "impact matrix"):
// operations ordered by how many metrics they move — tone (7-8) -> local contrast (5-6) -> detail+noise -> colour
// (moves only saturation/chroma noise) -> stars. stage_checkpoint measures ONE stage's metrics and records them;
// finish failures on a metric that passed at its checkpoint name the stage, so drift is attributed, not re-fought.
// ============================================================================
export const METRIC_STAGES = [
  { stage: 'tone', gates: ['core_preservation', 'outer_arms', 'envelope_clip', 'edge_softness', 'arm_gap_depth', 'sky_level', 'tonal_presence'], tools: 'stretch/global curves, black point, masked outer-zone lift' },
  { stage: 'local_contrast', gates: ['disc_mottle', 'core_structure', 'core_cooked', 'core_amp', 'nucleus_colour'], tools: 'LHE, HDRMT (HDRMT: +57% mottle, -24% core on M74), MSE' },
  { stage: 'detail_noise', gates: ['fine_detail', 'noise_bg'], tools: 'BXT/MLT/USM sharpening and NXT together (USM: +50% grain)' },
  { stage: 'colour', gates: ['saturation_floor', 'saturation', 'ha_knots'], tools: 'chroma/S curves, chroma_smooth, SCNR (touch only saturation + chroma noise)' },
];
export const STAGE_OF_GATE = Object.fromEntries(METRIC_STAGES.flatMap(s => s.gates.map(g => [g, s.stage])));

// Core-structure floor relative to what the prep core holds (2026-11-09, M81 run 3): a fixed 0.06 (calibrated on
// M74, prep 0.0195) is unreachable on a smooth bulge (M81 prep 0.0028) without cooking it — the agent hit x10 core
// texture to get 0.059. Floor = min(min_core_structure, min_core_structure_vs_prep x prepCoreWeber).
export function coreStructureFloor(cp, inv) {
  const abs = cp?.min_core_structure;
  if (!Number.isFinite(abs)) return null;
  const k = cp?.min_core_structure_vs_prep, p = inv?.prepCoreWeber;
  return (Number.isFinite(k) && Number.isFinite(p) && p > 0) ? Math.min(abs, k * p) : abs;
}

export async function measureStage(ctx, brief, viewId, stage) {
  return nativeBatch(ctx, viewId, `stage:${stage}`, () => measureStageInner(ctx, brief, viewId, stage));
}
async function measureStageInner(ctx, brief, viewId, stage) {
  const profile = brief?.processingProfile || {}, inv = brief?._inventory, rows = [];
  const row = (gate, metric, value, limit, pass, note = '') => rows.push({ gate, metric, value: value == null ? null : +(+value).toFixed(4), limit, pass, note, ...(isAdvisoryLookGate(brief, gate) ? { advisory: true } : {}) });
  if (stage === 'tone') {
    if (inv?.zones) {
      const z = await measureInventoryZones(ctx, viewId, inv);
      const cp = profile.core_preservation, oa = profile.outer_arms;
      if (Number.isFinite(cp?.min_ratio_vs_prep) && z.coreIdx != null) row('core_preservation', 'core/disc vs prep', z.coreIdx / inv.prepCoreIdx, `>= ${cp.min_ratio_vs_prep}`, z.coreIdx / inv.prepCoreIdx >= cp.min_ratio_vs_prep);
      if (Number.isFinite(oa?.min_net_contrast) && z.outerNet != null) row('outer_arms', `outer zone ${inv.zones.outer.join('-')}px net`, z.outerNet, `>= ${oa.min_net_contrast}`, z.outerNet >= oa.min_net_contrast);
      row('sky_level', 'sky (inventory sky zone)', z.sky, '0.08-0.10 (galaxy look)', z.sky >= 0.075 && z.sky <= 0.11);
      const envp = profile.envelope;
      if (Number.isFinite(envp?.min_sector_ratio) && inv.prepEnvelope) { const c = await envelopeClip(ctx, brief, viewId); if (c?.evaluated && c.worst) row('envelope_clip', `outer glow by direction (worst ${c.worst.name}) vs prep`, c.worst.ratio, `>= ${envp.min_sector_ratio}`, c.worst.ratio >= envp.min_sector_ratio); }
      if (Number.isFinite(envp?.max_edge_steepening)) { const es = edgeSteepening(await measureSectorProfiles(ctx, viewId, inv), inv.rDet); if (es.evaluated) row('edge_softness', 'outer-glow edge steepening (fade speed at the edge / inside)', es.steepening, `<= ${envp.max_edge_steepening}`, es.steepening <= envp.max_edge_steepening, 'a lifted plateau ending in a cliff reads as a mask'); }
      const agp = profile.arm_gaps; if (Number.isFinite(agp?.min_depth)) { const ag = await measureArmGapDepth(ctx, viewId, inv); if (ag.depth != null) row('arm_gap_depth', 'arm/gap depth (p80-p20)/(p80-sky) per annulus, median', ag.depth, `>= ${agp.min_depth}`, ag.depth >= agp.min_depth, 'filled gaps read as haze between the arms'); }
    }
    const t = await checkTonalPresence(ctx, viewId, brief?.target?.classification || 'unknown', gateThreshold(profile, 'tonal.min_separation', TONAL));
    row('tonal_presence', 'subject/background separation', t.separation, `>= ${gateThreshold(profile, 'tonal.min_separation', TONAL)}`, t.separation >= gateThreshold(profile, 'tonal.min_separation', TONAL), 'the sky black point alone moves this +21%: do not crush the sky to pass it');
  } else if (stage === 'local_contrast') {
    const ts = profile.texture_scale, cp = profile.core_preservation, rD = brief?._baselineDetail?.scale?.rDisc;
    if (Number.isFinite(ts?.max_mid_mottle)) { const m = await measureDiscMottle(ctx, viewId, { radius: rD }); row('disc_mottle', 'mid-disc mottle', m.mid, `<= ${ts.max_mid_mottle}`, m.mid != null && m.mid <= ts.max_mid_mottle); }
    if (Number.isFinite(cp?.min_core_structure) && inv?.zones) { const fl = coreStructureFloor(cp, inv); const zs = await measureZoneStructure(ctx, viewId, inv); row('core_structure', 'core fine structure', zs.coreWeber, `>= ${fl.toFixed(4)}`, zs.coreWeber >= fl); }
    if (Number.isFinite(cp?.max_core_amp) && inv?.prepCoreAmp) { const ca = await measureCoreAmp(ctx, viewId, inv); const amp = Math.max(ca.std600 / inv.prepCoreAmp.std600, ca.std300 / inv.prepCoreAmp.std300); row('core_amp', 'core fine-texture amplification vs prep', amp, `<= ${cp.max_core_amp}`, amp <= cp.max_core_amp, 'cooked bulge: fine texture pushed far above what the data holds'); }
    if (Number.isFinite(cp?.min_nucleus_sat) && inv?.zones) { try { const nu = await measureNucleus(ctx, viewId, inv); if (nu.topSat != null) row('nucleus_colour', 'nucleus colour (saturation of the brightest 10%)', nu.topSat, `${cp.min_nucleus_sat}-${cp.max_nucleus_sat ?? 1}`, nu.topSat >= cp.min_nucleus_sat && nu.topSat <= (cp.max_nucleus_sat ?? 1), 'white = burnt; orange = overcooked colour'); } catch { /* mono */ } }
    if (Number.isFinite(cp?.max_core_spectrum) && inv?.zones) { const sp = await measureCoreSpectrum(ctx, viewId, inv); if (sp.spectrum != null) row('core_cooked', 'core texture spectrum (fine/coarse)', sp.spectrum, `<= ${cp.max_core_spectrum}`, sp.spectrum <= cp.max_core_spectrum, 'natural cores carry more structure at large scales; > limit = small-radius local contrast made cells'); }
  } else if (stage === 'detail_noise') {
    const ts = profile.texture_scale, prep = brief?._baselineDetail?.scale;
    const sb = await measureScaleBands(ctx, viewId, { rDisc: prep?.rDisc });
    if (Number.isFinite(ts?.min_ratio_vs_prep) && Number.isFinite(prep?.ratio)) row('fine_detail', 'fine/blob vs prep', sb.ratio / prep.ratio, `>= ${ts.min_ratio_vs_prep}`, sb.ratio / prep.ratio >= ts.min_ratio_vs_prep);
    if (Number.isFinite(ts?.min_fine_blob)) row('fine_detail', 'fine/blob', sb.ratio, `>= ${ts.min_fine_blob}`, sb.ratio >= ts.min_fine_blob);
    const bn = await measureBackgroundNoise(ctx, viewId); const lim = gateThreshold(profile, 'noise.bg_hard', NOISE_BG_HARD);
    row('noise_bg', 'background grain', bn.bgNoise, `<= ${lim}`, bn.bgNoise <= lim);
  } else if (stage === 'colour') {
    const sp = profile.saturation || {};
    if (Number.isFinite(sp.min_arm_p50) && inv?.zones) { const zs = await measureZoneStructure(ctx, viewId, inv); row('saturation_floor', 'arm saturation (median)', zs.armSat, `>= ${sp.min_arm_p50}`, zs.armSat != null && zs.armSat >= sp.min_arm_p50, `gaps ${zs.gapSat?.toFixed(3)}`); }
    const sat = await checkSaturation(ctx, viewId); const { failAt } = saturationThresholds(brief);
    row('saturation', 'subject P90 saturation', sat.p90S, `<= ${failAt.toFixed(2)}`, sat.p90S <= failAt);
    if (Number.isFinite(sp.min_p50) && !(Number.isFinite(sp.min_arm_p50) && inv?.zones)) row('saturation_floor', 'subject median saturation', sat.medianS, `>= ${sp.min_p50}`, sat.medianS >= sp.min_p50);
    const ozp = profile.outer_zone; if (ozp && inv?.centre) { const oz = await measureOuterZone(ctx, viewId, inv).catch(() => null); if (oz) { if (Number.isFinite(ozp.min_inner_excess)) row('outer_zone', 'inner disc excess over sky', oz.innerExcess, `>= ${ozp.min_inner_excess}`, oz.innerExcess >= ozp.min_inner_excess); if (Number.isFinite(ozp.max_blue_p90s)) row('outer_zone', 'outer blue saturation p90 (vivid share)', oz.blueP90S, `<= ${ozp.max_blue_p90s} (vivid <= ${ozp.max_vivid_blue_frac})`, oz.blueP90S <= ozp.max_blue_p90s && oz.vividBlueFrac <= (ozp.max_vivid_blue_frac ?? 1), `vivid ${(100 * oz.vividBlueFrac).toFixed(1)}%; fix: trim_disc_hue, not a galaxy-wide S cut`); row('outer_zone', 'outer-zone warm/brown share', oz.warmFrac, `<= ${ozp.max_warm_frac}`, oz.warmFrac <= ozp.max_warm_frac, `median hue ${oz.medHue?.toFixed(0)}°`); row('outer_zone', 'outer/inner disc excess', oz.relBrightness, `>= ${ozp.min_rel_brightness}`, oz.relBrightness >= ozp.min_rel_brightness); } }
    const ppp = profile.palette_purity; if (ppp && inv?.zones && (!ppp.only_without_ha || noHaData(brief))) { try { const pp = await measurePalettePurity(ctx, viewId, inv); if (pp.n > 200) { row('palette_purity', 'lilac/magenta share of the disc (no Ha data)', pp.lilac, `<= ${ppp.max_lilac_frac}`, pp.lilac <= ppp.max_lilac_frac, 'green dip in the data + sat boosts: trim_disc_hue'); row('palette_purity', 'teal/cyan share of the disc', pp.teal, `<= ${ppp.max_teal_frac}`, pp.teal <= ppp.max_teal_frac, 'red chroma removed or green lifted'); } } catch { /* mono */ } }
    const hkp = profile.ha_knots; if (Number.isFinite(hkp?.min_pink_frac) && inv?.haKnots) { const hk = await measureHaKnotColour(ctx, viewId, inv.haKnots); if (hk.evaluated) row('ha_knots', 'Ha knots still pink-red (share of knot pixels)', hk.pinkFrac, `>= ${hkp.min_pink_frac}`, hk.pinkFrac >= hkp.min_pink_frac, `white-clipped ${(100 * hk.whiteFrac).toFixed(0)}%, median hue ${hk.medHue?.toFixed(0)}°`); }
  } else throw new Error(`unknown stage ${stage}`);
  return rows;
}


// Envelope clip check (2026-11-08): M74 v4-v6 ran GradientCorrection on the STRETCHED L with the galaxy in frame;
// the model absorbed the faint envelope on one side (right sector 0.004-0.11 of what the prep data holds) and the
// critic saw a "mask-like edge". Shared by the gradient tools (immediate feedback) and finish Gate 7c.
export async function envelopeClip(ctx, brief, viewId) {
  const inv = brief?._inventory; if (!inv?.prepEnvelope) return null;
  const e = await measureEnvelopeSectors(ctx, viewId, inv);
  const lvl = brief?.processingProfile?.envelope?.min_level ?? 0.005;
  return compareEnvelopeSectors(e.excess, inv.prepEnvelope, { minLevel: lvl });
}
export async function envelopeNote(ctx, brief, viewId) {
  try {
    const st = await getStats(ctx, viewId); if (!looksStretched(st)) return '';   // linear data: the prep inventory is not comparable
    const c = await envelopeClip(ctx, brief, viewId); const lim = brief?.processingProfile?.envelope?.min_sector_ratio ?? 0.3;
    if (!c?.evaluated || !c.worst) return '';
    return c.worst.ratio < lim
      ? `\n⚠️ ENVELOPE CLIPPED (${c.worst.name}): that side's outer glow is x${c.worst.ratio.toFixed(2)} of what the prep data holds. A gradient model on STRETCHED data with the galaxy in frame eats the faint envelope — restore_from_clone and leave large-scale gradients to the linear gradient phase (or use an inverted galaxy mask / mask_view_id blend).`
      : `\nEnvelope by direction OK (worst ${c.worst.name} x${c.worst.ratio.toFixed(2)} of prep).`;
  } catch (e) { return ''; }
}
