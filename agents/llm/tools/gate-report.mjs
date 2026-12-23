// What the gates say to the agent: summaries, repairs, which tool to use next.
import {
  SUBJECT_MIN, contrastGateFor, starMinContrast, gateThreshold, NOISE_BG_HARD, NOISE_DUST_HARD, saturationLimits, TONAL,
} from '../gate-contract.mjs';
import { findRepairPolicy, generateRepairGuidance } from '../repair-policies.mjs';
import { withheldTools } from '../tool-scope.mjs';

/** Compact numeric summary of a finish-gate metrics object (for JSON persistence). */
export function summarizeGateMetrics(m) {
  const num = (v) => (typeof v === 'number' && isFinite(v) ? +v.toFixed(6) : null);
  return {
    stars: m.stars ? { starBgContrast: num(m.stars.starBgContrast), medianFWHM: num(m.stars.medianFWHM), starsFound: m.stars.starsFound ?? null, starsPerMpx: num(m.stars.starsPerMpx) } : null,
    backgroundFloor: m.backgroundFloor ? { bgLevel: num(m.backgroundFloor.bgLevel), p10: num(m.backgroundFloor.p10), blackBlockFraction: num(m.backgroundFloor.blackBlockFraction) } : null,
    core: m.core ? { coreRelContrast: num(m.core.coreRelContrast), ratio: num(m.core.ratio), coreFraction: num(m.core.coreFraction), pass: m.core.pass ?? null } : null,
    detail: m.detail ? { subjectBrightness: num(m.detail.subjectBrightness), contrastRatio: num(m.detail.contrastRatio), detailScore: num(m.detail.detailScore), detailCredible: num(m.detail.detailCredible), detailWeber: num(m.detail.detailWeber), noiseDominated: m.detail.noiseDominated ?? null } : null,
    saturation: m.saturation ? { p90S: num(m.saturation.p90S), subjectPixelCount: m.saturation.subjectPixelCount ?? null } : null,
    dust: m.dust ? { pass: m.dust.pass ?? null, dustMeanSat: num(m.dust.dustMeanSat), fieldP95: num(m.dust.fieldP95), dustCoverage: num(m.dust.dustCoverage ?? m.dust.coverage) } : null,
    noise: m.noise ? { bgNoise: num(m.noise.bgNoise), dustNoise: num(m.noise.dustNoise) } : null,
    tonal: m.tonal ? { separation: num(m.tonal.separation), roi_confidence: m.tonal.roi_confidence ?? null } : null,
    texture: m.texture ? { verdict: m.texture.verdict ?? null, pass: m.texture.pass ?? null } : null,
    palette: m.palette ? { summary: m.palette.summary ?? null, cool: num(m.palette.cool) } : null,
  };
}

/**
 * WI-09: the gate values closest to their limits, as ["name value (limit L, margin P%)", ...] sorted by relative margin.
 * Pure: reads the metrics bundle returned by evaluateFinishGates and the brief's profile.
 */
export function nearestGateMargins(m, brief, top = 4) {
  const profile = brief?.processingProfile || {};
  const out = [];
  const hi = (name, v, limit) => { if (Number.isFinite(v) && Number.isFinite(limit) && limit > 0) out.push({ name, v, limit, margin: (v - limit) / limit, dir: '>=' }); };
  const lo = (name, v, limit) => { if (Number.isFinite(v) && Number.isFinite(limit) && limit > 0) out.push({ name, v, limit, margin: (limit - v) / limit, dir: '<=' }); };
  hi('subject_brightness', m?.detail?.subjectBrightness, SUBJECT_MIN);
  hi('subject_contrast', m?.detail?.contrastRatio, contrastGateFor(brief?.target?.fieldCharacteristics?.faintStructureGoal));
  hi('stars_brightness', m?.stars?.starBgContrast, starMinContrast(profile));
  lo('noise_bg', m?.noise?.bgNoise, gateThreshold(profile, 'noise.bg_hard', NOISE_BG_HARD));
  lo('noise_dust', m?.noise?.dustNoise, gateThreshold(profile, 'noise.dust_hard', NOISE_DUST_HARD));
  lo('saturation_p90', m?.saturation?.p90S, saturationLimits(profile).failAt);
  hi('tonal_presence', m?.tonal?.separation, gateThreshold(profile, 'tonal.min_separation', TONAL));
  hi('background_floor', m?.backgroundFloor?.bgLevel, gateThreshold(profile, 'background.min_level', NaN));
  hi('star_retention', m?.stars?.starsPerMpx, gateThreshold(profile, 'stars.min_density_per_mpx', NaN));
  out.sort((a, b) => a.margin - b.margin);
  return out.slice(0, top).map((r) => `${r.name} ${+r.v.toFixed(4)} (limit ${r.dir} ${+r.limit.toFixed(4)}, margin ${(r.margin * 100).toFixed(0)}%)`);
}

/**
 * WI-09: the "Critical summary" block printed FIRST in the run wrap-up and appended to trace-summary.md.
 * Input: the final-selection.json record written by finish (may be null/partial for recovered runs).
 */
export function formatCriticalSummary(sel) {
  const L = ['CRITICAL SUMMARY (flaws first)'];
  if (!sel) { L.push('  No final selection was recorded; nothing to summarise.'); return L.join('\n'); }
  const flaws = Array.isArray(sel.remaining_flaws) ? sel.remaining_flaws : null;
  L.push('  Remaining flaws (reported by the agent at finish):');
  if (flaws && flaws.length) flaws.forEach((f) => L.push(`    - ${f}`));
  else L.push(flaws ? '    - none reported (the agent listed no remaining flaws)' : '    - NOT REPORTED (recovered run or finish without remaining_flaws)');
  const c = sel.critic;
  if (c) {
    L.push(`  Independent critic: ${Number.isFinite(c.score) ? c.score.toFixed(1) : 'n/a'}/10${c.min != null ? ` (min ${c.min}${c.blocking ? ', blocking' : ', advisory'})` : ' (advisory)'}`);
    (c.flaws || []).forEach((f) => L.push(`    - critic flaw: ${f}`));
  } else L.push('  Independent critic: no verdict recorded');
  const r = sel.reference;
  if (r) L.push(`  Reference: palette_l1=${Number.isFinite(r.palette_l1) ? r.palette_l1.toFixed(3) : 'n/a'} (advisory ${r.max_palette_l1}), lab_emd=${Number.isFinite(r.lab_emd) ? r.lab_emd.toFixed(1) : 'n/a'} (advisory ${r.max_lab_emd}), coverage_delta=${Number.isFinite(r.coverage_delta) ? r.coverage_delta.toFixed(3) : 'n/a'} (max ${r.max_coverage_delta})${r.ms_ssim != null ? `, ms_ssim=${(+r.ms_ssim).toFixed(3)}` : ''}`);
  else L.push('  Reference: no reference');
  const near = sel.gates?.nearest;
  if (near && near.length) { L.push('  Gate values nearest their limits:'); near.forEach((n) => L.push(`    - ${n}`)); }
  const w = Array.isArray(sel.warnings) ? sel.warnings : [];
  if (w.length) { L.push(`  Gate warnings (${w.length}):`); w.forEach((x) => L.push(`    - ${x}`)); }
  else L.push('  Gate warnings: none recorded');
  return L.join('\n');
}

export const GATE_REPAIR_TOOL = {
  burn_clip: 'scan_burnt_regions',
  bright_blocks: 'scan_burnt_regions',
  core_contrast: 'finish:core_contrast',
  saturation: 'check_saturation',
  stars_brightness: 'check_star_quality',
  stars_fwhm: 'check_star_quality',
  noise: 'finish:noise',
  dust_ifn: 'finish:dust',
  palette: 'finish:palette',
  exposure: 'finish:exposure',
  l_usage: 'finish:l_missing',
  tonal_presence: 'check_tonal_presence',
  highlight_texture: 'check_highlight_texture',
  subject_brightness: 'measure_subject_detail',
  subject_contrast: 'measure_subject_detail',
  subject_detail: 'measure_subject_detail',
  aesthetic: 'aesthetic_critic',
  reference: 'reference_compare',
};
export const GATE_NOT_REPAIRABLE = new Set(['aesthetic', 'reference']);   // Gates 11/12: judgement gates, no automatic repair policy

export const GATE_VERIFY_TOOLS = {
  burn_clip: ['scan_burnt_regions'],
  bright_blocks: ['scan_burnt_regions'],
  core_contrast: ['measure_subject_detail'],
  saturation: ['check_saturation'],
  stars_brightness: ['check_star_quality'],
  stars_fwhm: ['check_star_quality', 'check_ringing'],
  noise: ['check_noise'],
  dust_ifn: ['measure_dust_coverage'],
  tonal_presence: ['check_tonal_presence'],
  highlight_texture: ['check_highlight_texture'],
  subject_brightness: ['get_image_stats', 'measure_subject_detail'],
  subject_contrast: ['measure_subject_detail'],
  subject_detail: ['measure_subject_detail'],
  exposure: ['get_image_stats'],
  palette: ['measure_color_gradient', 'check_saturation'],
};
/**
 * WI-06 finish hints: when the last composition on the view was a star blend or lrgb_combine, the generic
 * "compress the core pedestal / apply continuous_clamp" advice is replaced by the matched repair policy's
 * guidance (clamping downstream of a composition is the wrong fix: fix upstream).
 */
export function upstreamHint(msg, gateKey, brief, viewId) {
  const prov = brief?._provenance?.get(viewId);
  const lc = prov?.lastComposition;
  if (!lc || !(lc.tool === 'lrgb_combine' || lc.tool === 'star_screen_blend' || lc.tool === 'star_protected_blend')) return msg;
  const category = brief?.target?.classification || 'unknown';
  const policy = findRepairPolicy(gateKey, {}, lc, category) || findRepairPolicy(gateKey, {}, prov, category);
  if (!policy) return msg;
  const stripped = msg
    .replace(/Compress the core pedestal \(continuous_clamp\) and recover/g, 'Recover')
    .replace(/ and\/or compress the (core|bright) pedestal( with continuous_clamp)?/gi, '')
    .replace(/; compress the bright pedestal\)?\.?/gi, '.')
    .replace(/Apply continuous_clamp \(min_clamp=0\.75, max_clamp=0\.90\) to recover detail in bright areas\./, 'Fix it upstream of the last composition (' + lc.tool + ').');
  return stripped + '\n' + generateRepairGuidance(policy, lc, withheldTools('giga_orchestrator', brief));
}

export function verifyToolsForGates(failedGates) {
  const set = new Set();
  for (const g of failedGates || []) for (const t of (GATE_VERIFY_TOOLS[g.gate] || [])) set.add(t);
  if (set.size === 0) ['check_star_quality', 'check_ringing', 'check_saturation', 'scan_burnt_regions', 'measure_subject_detail'].forEach(t => set.add(t));
  return [...set].join(', ');
}
