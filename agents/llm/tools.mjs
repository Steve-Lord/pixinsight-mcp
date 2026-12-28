// ============================================================================
// The tools the agents can use: put together from agents/llm/tools/ (one file per subject), with the rules that hold for
// several of them, and who is offered what (buildToolSet).
// ============================================================================
import { markStarsBlended, starsBlendedIn, markPictureB, holdsPictureB, markStarsCurved, starsCurvedIn, isWorkingImage, measureTonalState } from './tools/shared.mjs';
import { measureStage } from './tools/gate-measures.mjs';
import { nativeBatch } from '../ops/native-metrics.mjs';
import { measureCoreAmp, measureNucleus } from '../ops/index.mjs';
import { isTournament } from './gate-contract.mjs';
import { maskedGalaxyEnabled, MASKED_MODE_WITHHELD, maskedCurvesRefusal, maskedNxtGuard } from '../ops/galaxy-finish.mjs';
import { dataToolExcludes, scopedToolExcludes } from './tool-scope.mjs';
import { starGuardsEnabled, starCurveRefusal, starBlendInput } from '../ops/star-guards.mjs';
import { TOOLS as MEASURE } from './tools/measure.mjs';
import { TOOLS as QUALITY } from './tools/quality.mjs';
import { TOOLS as IMAGES } from './tools/images.mjs';
import { TOOLS as LINEAR } from './tools/linear.mjs';
import { TOOLS as TONE } from './tools/tone.mjs';
import { TOOLS as MASKS } from './tools/masks.mjs';
import { TOOLS as STARS } from './tools/stars.mjs';
import { TOOLS as DETAIL } from './tools/detail.mjs';
import { TOOLS as LUMINANCE_HA } from './tools/luminance-ha.mjs';
import { TOOLS as NARROWBAND } from './tools/narrowband.mjs';
import { REMNANT_TOOLS } from './tools/remnant.mjs';
import { MEASURED_TOOLS } from './tools/measured.mjs';
import { TOOLS as RUN } from './tools/run.mjs';
export { dataToolExcludes } from './tool-scope.mjs';
export { tournamentFinishCheck, tournamentCompareWith } from './tournament-agent.mjs';
export { resolveStarStretch, resolveStarReduction, starReductionExprs } from './tools/stars.mjs';
export {
  summarizeWindows, nbWorkflow, nbPaletteOf, starsBlendedIn, markStarsBlended, holdsPictureB, markPictureB, discHueOpts, discHueFix, discHueFixExpressions,
} from './tools/shared.mjs';
export {
  saturationThresholds, evaluateSaturationGate, METRIC_STAGES, STAGE_OF_GATE, coreStructureFloor, measureStage, envelopeClip,
} from './tools/gate-measures.mjs';
export { isLDerived, recordLUsage, pixelmathReferencesL, evaluateLUsage } from './tools/l-usage.mjs';
export { summarizeGateMetrics, nearestGateMargins, formatCriticalSummary } from './tools/gate-report.mjs';
export { resolveShoInputs } from './tools/narrowband.mjs';
export { evaluateFinishGates } from './tools/finish-gates.mjs';
export { SAVE_VARIANT_STAGES } from './tools/run.mjs';
export { MASKED_HA_LIFT_WIDE_RATIO, LIFT_DUST_GALAXY_SAT, liftDustSatBoost } from './tools/detail.mjs';
export { lightnessCurveNote, SKY_CRUSH_MARGIN, skyCrushNote } from './tools/tone.mjs';
export { PRE_STAR_MIN_SEP, preStarTonalNote } from './tools/quality.mjs';
export { SCNR_REFUSED_CLASSES, scnrRefusal } from './tools/linear.mjs';

// The order in which the agents see the tools. A tool that is not named here comes last.
const ORDER = `
  get_image_stats compare_to_reference measure_uniformity measure_color_gradient list_open_images compute_scores
  check_constraints save_and_show_preview vision_aesthetic_critic clone_image restore_from_clone close_image purge_undo
  run_gradient_correction measure_lum_tilt measure_faint_signal subtract_sky_plane run_abe run_per_channel_abe
  run_graxpert_bge run_scnr run_nxt run_bxt seti_stretch stretch_stars auto_stretch run_spcc run_plate_solve
  copy_astrometric_solution run_background_neutralization run_lhe run_hdrmt create_luminance_mask apply_mask mask_ops
  remove_mask close_mask run_curves run_pixelmath star_protected_blend adjust_levels blend_images zone_mask region_mask
  level_coverage crop_edges lift_outer_disc restrain_red_hue trim_disc_hue soft_glow blend_regions compare_to_champions
  restore_star_color star_screen_blend save_variant load_variant load_prior_winner recall_champion list_variants
  lrgb_combine inject_luminance ha_inject_red ha_inject_luminance extract_pseudo_oiii continuum_subtract_ha
  dynamic_narrowband_blend create_synthetic_luminance sho_combine reload_narrowband_channel measure_background_grid
  sho_hue_shift sho_hue_saturation measure_palette_balance neutralize_palette_background lift_faint_halo body_edge_contrast
  compress_outer_haze chroma_smooth repair_star_residuals suggest_narrowband_balance create_zone_masks continuous_clamp
  recall_memory save_memory begin_composition finish run_sxt open_image rename_view get_image_dimensions align_to_reference
  combine_channels run_quality_gates check_star_quality check_ringing check_sharpness scan_burnt_regions check_saturation
  stage_checkpoint check_tonal_presence check_star_layer_integrity check_bright_chroma measure_subject_detail
  check_core_contrast measure_psf_field measure_chroma_noise check_background_floor check_noise measure_dust_coverage
  masked_ha_lift lift_dust inject_l_ifn multi_scale_enhance masked_galaxy_finish submit_scores check_highlight_texture
  shell_detail_enhance create_adaptive_zone_masks sharpen_fine even_sky calm_noise raise_detail settle_tone settle_colour settle_field_colour even_cluster_sky raise_core
  settle_red_teal check_finish curve_stars color_stars
`.trim().split(/\s+/);
const ALL = { ...MEASURE, ...QUALITY, ...IMAGES, ...LINEAR, ...TONE, ...MASKS, ...STARS, ...DETAIL, ...LUMINANCE_HA, ...NARROWBAND, ...REMNANT_TOOLS, ...MEASURED_TOOLS, ...RUN };

export const TOOL_CATALOG = Object.fromEntries([...new Set([...ORDER, ...Object.keys(ALL)])].map(name => [name, ALL[name]]));

const _refused = (r) => /^REFUSED/.test(r?.text || '');
function wrapHandler(name, after) {
  const h = TOOL_CATALOG[name].handler;
  TOOL_CATALOG[name].handler = async (ctx, store, brief, input, agentName) => {
    const r = await h(ctx, store, brief, input, agentName);
    if (!_refused(r)) after(brief, input || {}, r);
    return r;
  };
}
wrapHandler('star_protected_blend', (b, i) => markStarsBlended(b, i.target_id, true));
/** What is known about a picture and goes where the picture goes: [is it so, note it, its name in a saved version]. */
const MARKS = [[starsBlendedIn, markStarsBlended, 'starsBlended'], [holdsPictureB, markPictureB, 'holdsPictureB'], [starsCurvedIn, markStarsCurved, 'starsCurved']];
const copyMarks = (b, from, to) => { for (const [is, mark] of MARKS) mark(b, to, is(b, from)); }, dropMarks = (b, id) => { for (const [, mark] of MARKS) mark(b, id, false); };
wrapHandler('clone_image', (b, i) => copyMarks(b, i.source_id, i.clone_id));
wrapHandler('restore_from_clone', (b, i) => copyMarks(b, i.clone_id, i.target_id));
wrapHandler('rename_view', (b, i) => { if (i.old_id !== i.new_id) { copyMarks(b, i.old_id, i.new_id); dropMarks(b, i.old_id); } });
wrapHandler('close_image', (b, i) => dropMarks(b, i.view_id));
wrapHandler('sho_combine', (b, i) => markPictureB(b, i.output_id, false));   // made again from the channels
{
  const save = TOOL_CATALOG.save_variant.handler;
  TOOL_CATALOG.save_variant.handler = (ctx, store, brief, input, agentName) =>
    { const has = MARKS.filter(([is]) => is(brief, input?.view_id)).map(([, , name]) => [name, true]); return save(ctx, store, brief, has.length ? { ...input, params: { ...(input.params || {}), ...Object.fromEntries(has) } } : input, agentName); };
  const load = TOOL_CATALOG.load_variant.handler;
  TOOL_CATALOG.load_variant.handler = async (ctx, store, brief, input, agentName) => {
    let meta = null;
    let wrapped = store;
    if (store) { wrapped = Object.create(store); wrapped.loadVariant = async (...a) => (meta = await store.loadVariant(...a)); }
    const r = await load(ctx, wrapped, brief, input, agentName);
    if (meta) for (const [, mark, name] of MARKS) mark(brief, meta.loadedViewId || meta.viewId, !!meta.params?.[name]);
    return r;
  };
  const nxt = TOOL_CATALOG.run_nxt.handler;
  TOOL_CATALOG.run_nxt.handler = (ctx, store, brief, input, agentName) => {
    if (starsBlendedIn(brief, input?.view_id)) {
      return { type: 'text', text: `REFUSED: "${input.view_id}" already has the stars blended in. NoiseXTerminator on stars smears their cores into soft blobs ` +
        `(Veil 928ea181: brightest star core 0.89 -> 0.61). Denoise the STARLESS composition instead: restore_from_clone(target_id="${input.view_id}", clone_id=<your pre-star checkpoint>), ` +
        `run_nxt on it, then star_protected_blend again.` };
    }
    return nxt(ctx, store, brief, input, agentName);
  };
}

// ============================================================================
// No object stretch on a view with the stars in it (user, 2026-12-15: "nebula and galaxy stretches should definitely
// not be happening on images with stars in them. the star and object processing will generally require different
// processing"). IC1805 steer E lifted its combined image with an RGB curve: star pixels 2.00 % -> 2.80 %; M33 run
// d406e720 lifted its starred final with four RGB curves. Stretch the STARLESS image, then star_protected_blend.
// Saturation curves, per-channel colour curves, darkening curves and a black point stay allowed.
// ============================================================================
export const STAR_STRETCH_TOOLS = ['seti_stretch', 'auto_stretch', 'run_lhe', 'run_hdrmt', 'lift_outer_disc', 'lift_dust',
  'inject_l_ifn', 'multi_scale_enhance', 'masked_galaxy_finish', 'shell_detail_enhance', 'sharpen_fine', 'even_sky', 'settle_red_teal',
  'calm_noise', 'raise_detail', 'settle_tone', 'settle_colour', 'settle_field_colour', 'even_cluster_sky', 'raise_core', 'check_finish'];
const LIFT_EPS = 0.005;
export function starStretchRefusal(name, input = {}, brief) {
  const v = input?.view_id || input?.target_id;
  if (!starsBlendedIn(brief, v)) return null;
  let what = null;
  if (STAR_STRETCH_TOOLS.includes(name)) what = name;
  else if (name === 'run_curves' && (input.channel === 'RGB' || input.channel === 'L')
    && (input.points || []).some(([x, y]) => y > x + LIFT_EPS)) what = `a brightening ${input.channel} curve`;
  else if (name === 'adjust_levels' && ((input.midtones ?? 0.5) < 0.5 - 1e-6 || (input.highlights ?? 1) < 1 - 1e-6)) what = 'brightening levels';
  if (!what) return null;
  return `REFUSED: "${v}" has the stars in it; ${what} would brighten and swell the stars with the object. ` +
    'Stars and object take different processing: stretch and lift the STARLESS image (in a steer: the `starless` view), ' +
    'then put the stars back with check_star_layer_integrity and star_protected_blend (strength and reduction set their brightness and size). ' +
    `To split this image first: clone_image it, then run_sxt(view_id=<clone>, is_linear=false) gives a starless view and a stars view.`;
}
for (const name of [...STAR_STRETCH_TOOLS, 'run_curves', 'adjust_levels']) {
  const h = TOOL_CATALOG[name].handler;
  TOOL_CATALOG[name].handler = (ctx, store, brief, input, agentName) => {
    const refused = starStretchRefusal(name, input, brief);
    return refused ? { type: 'text', text: refused } : h(ctx, store, brief, input, agentName);
  };
}
wrapHandler('run_sxt', (b, i) => markStarsBlended(b, i.view_id, false));   // SXT leaves the view starless

// ============================================================================
// The steps of picture B are done once. Rosette run c6b03385 (2026-12-23): the agent began with B and did all five fixed steps again on top
// of it, detail, saturation and noise reduction included; the inner shell came out coral and blotchy, and the user turned the picture down
// as too saturated to look realistic. On a picture that holds B the detail tools and the noise reduction of the list are refused, whatever
// their settings, and so is each of its curves; another curve is a correction and allowed. On a copy of the untouched stretch all are open.
// ============================================================================
/** The tools of the lists in fixed-finish.mjs that do harm twice; neutralize_palette_background changes nothing the second time, those that work towards a result (settle_*, check_finish) little. */
export const ONCE_ON_B = ['masked_galaxy_finish', 'shell_detail_enhance', 'run_nxt', 'sharpen_fine', 'even_sky', 'even_cluster_sky', 'calm_noise', 'raise_detail', 'chroma_smooth', 'ha_inject_red', 'ha_inject_luminance', 'run_curves'];
const SAME_CURVE = 0.005;
const curveAt = (points, x) => { const p = points.slice().sort((a, b) => a[0] - b[0]), i = p.findIndex(([px]) => px >= x); if (i <= 0) return p.at(i)[1]; const [x0, y0] = p[i - 1], [x1, y1] = p[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); };
const sameCurve = (a, b) => a?.length > 1 && b?.length > 1 && [...a, ...b].every(([x]) => Math.abs(curveAt(a, x) - curveAt(b, x)) <= SAME_CURVE);
export function fixedStepRefusal(name, input = {}, brief) {
  const v = input?.view_id ?? input?.target_id; if (!ONCE_ON_B.includes(name) || !holdsPictureB(brief, v)) return null;
  const done = (brief._tournament?.pictureB?.steps || []).find(s => s.tool === name && (name !== 'run_curves' || (s.args.channel === input.channel && sameCurve(s.args.points, input.points))));
  if (!done) return null;
  return `REFUSED: "${v}" holds picture B, and ${name === 'run_curves' ? `this ${input.channel} curve` : name} is one of the steps already done in it (${JSON.stringify(done.args)}). A second pass on top gives crunchy detail, blotches and colours too strong to look real. `
    + 'Leave it out. To do this step differently, clone_image the untouched stretch (the view whose name ends in _stretch) and do all the fixed steps there, each once, with your change.';
}
for (const name of ONCE_ON_B) {
  const h = TOOL_CATALOG[name].handler;
  TOOL_CATALOG[name].handler = (ctx, store, brief, input, agentName) => { const refused = fixedStepRefusal(name, input, brief); return refused ? { type: 'text', text: refused } : h(ctx, store, brief, input, agentName); };
}

// ============================================================================
// Tool set builder — agents get different subsets
// ============================================================================

export const AGENT_TOOL_CATEGORIES = {
  // Mega-agent: everything except 'readiness' (no reopening 60 MP masters; recovery via load_variant)
  // and the critic-only 'scoring' category.
  giga_orchestrator: ['calibration', 'star_removal', 'measurement', 'preview', 'image_mgmt', 'gradient', 'denoise', 'sharpen', 'stretch', 'masks', 'detail', 'curves', 'lrgb', 'ha_injection', 'stars', 'narrowband', 'remnant', 'measured', 'artifacts', 'memory', 'control', 'quality_gate'],
  readiness: ['measurement', 'readiness', 'image_mgmt', 'memory', 'control'],
  rgb_cleanliness: ['measurement', 'preview', 'image_mgmt', 'gradient', 'denoise', 'sharpen', 'stretch', 'calibration', 'star_removal', 'memory', 'artifacts', 'control'],
  luminance_detail: ['measurement', 'preview', 'image_mgmt', 'detail', 'masks', 'denoise', 'sharpen', 'stretch', 'gradient', 'calibration', 'readiness', 'star_removal', 'memory', 'artifacts', 'control'],
  star_policy: ['measurement', 'preview', 'image_mgmt', 'star_removal', 'stretch', 'curves', 'memory', 'artifacts', 'control'],
  ha_integration: ['measurement', 'preview', 'image_mgmt', 'gradient', 'denoise', 'sharpen', 'stretch', 'masks', 'ha_injection', 'narrowband', 'star_removal', 'memory', 'artifacts', 'control'],
  composition: ['measurement', 'preview', 'image_mgmt', 'curves', 'stars', 'lrgb', 'narrowband', 'masks', 'memory', 'artifacts', 'control'],
  aesthetic_critic: ['measurement', 'memory', 'control', 'scoring'],
  technical_critic: ['measurement', 'memory', 'control', 'scoring'],
  // Focused gradient sub-agent: flattens the background color gradient on the
  // LINEAR combined RGB (+ L) before SPCC/stretch. No 'control' (cannot finish/
  // export) and no 'stretch' (stays linear) — it just corrects and hands off.
  gradient_agent: ['measurement', 'preview', 'image_mgmt', 'gradient', 'memory'],
  // Focused core specialist (C-tier): improves ONLY the bright core of a finished
  // image (structure, no flat blob / no halo) through a core mask. Detail/clamp/zone
  // tools + masks + measurement + recall_champion/save_variant. No 'control' (cannot
  // finish/export), no 'stars' (no double star blend — the composer grafts only the
  // core back), no 'gradient'/'lrgb'/'ha' (not its job).
  core_specialist: ['measurement', 'preview', 'image_mgmt', 'detail', 'masks', 'narrowband', 'curves', 'stretch', 'denoise', 'memory', 'artifacts', 'quality_gate'],
};

/**
 * Build the tool set for an agent.
 * @param {string} agentName - Agent identifier (determines which tool categories are available)
 * @param {string[]} extraCategories - Additional categories to include
 * @returns {{ definitions: Array, handlers: Map }}
 */
// Tools withheld from a specific agent even when its category is allowed.
export const AGENT_TOOL_EXCLUDES = {
  gradient_agent: new Set(['run_scnr']),
  // 2026-11-09: no free PixelMath for the creative agents — fixed toolset (adjust_levels, blend_images, zone_mask,
  // lift_outer_disc, continuous_clamp, mask_ops, ha_inject_*). Internal tools still use PixelMath.
  giga_orchestrator: new Set(['run_pixelmath']),
  // core_specialist gets the quality_gate category for check_ringing / scan_burnt_regions /
  // check_highlight_texture, but not the whole-image or star-layer gates (no star tools by design).
  core_specialist: new Set(['run_quality_gates', 'check_star_quality', 'check_star_layer_integrity', 'check_tonal_presence', 'stage_checkpoint', 'run_pixelmath']),
};

// Automatic stage checkpoints (2026-11-08): the M74 v6 agent never called stage_checkpoint (0 calls), so the
// staged order gave no early feedback. When the main agent first uses a tool of a LATER stage on the working
// image, the pipeline measures every earlier stage not yet recorded — on the image as it is just before that
// operation — records it (drift attribution at finish) and appends the report to the tool result.
const TOOL_STAGE = {
  run_lhe: 'local_contrast', run_hdrmt: 'local_contrast', multi_scale_enhance: 'local_contrast', masked_galaxy_finish: 'local_contrast', shell_detail_enhance: 'local_contrast', raise_detail: 'local_contrast',
  run_nxt: 'detail_noise', sharpen_fine: 'detail_noise', calm_noise: 'detail_noise',
  chroma_smooth: 'colour', run_scnr: 'colour', even_sky: 'colour', settle_red_teal: 'colour', settle_colour: 'colour', settle_field_colour: 'colour', even_cluster_sky: 'colour',
  star_screen_blend: 'stars', star_protected_blend: 'stars',
};
const STAGE_ORDER = ['tone', 'local_contrast', 'detail_noise', 'colour', 'stars'];
function STAGE_OF_TOOL(name) { return TOOL_STAGE[name] || (name === 'run_curves' ? 'colour?' : null); }
function withAutoCheckpoint(name, handler) {
  return async (ctx, store, brief, input, agentName) => {
    let note = '';
    try {
      let st = STAGE_OF_TOOL(name);
      if (st === 'colour?') st = input?.channel === 'S' ? 'colour' : null;
      const k = STAGE_ORDER.indexOf(st);
      const vid = input?.view_id || input?.starless_id || input?.target_id;
      if (k > 0 && brief && await isWorkingImage(ctx, brief, vid)) {
        brief._stageLocks = brief._stageLocks || {};
        for (const prev of STAGE_ORDER.slice(0, k)) {
          if (prev === 'stars' || brief._stageLocks[prev]) continue;
          const rows = await measureStage(ctx, brief, vid, prev);
          brief._stageLocks[prev] = { view: vid, rows, auto: true, before: name };
          const bad = rows.filter(r => !r.pass);
          note += `\n[AUTO CHECKPOINT ${prev.toUpperCase()}: ${bad.length ? 'FAIL' : 'PASS'}] measured on ${vid} before this ${name} (you moved to a later stage):\n` +
            rows.map(r => `- ${r.pass ? 'PASS' : 'FAIL'} ${r.gate}: ${r.metric} = ${r.value} (${r.limit})`).join('\n') +
            (bad.length ? `\n  The '${prev}' stage is not done: fix it before going further (later-stage tools cannot repair it without side effects).` : '');
        }
      }
    } catch (e) { note += `\n[auto checkpoint skipped: ${e.message}]`; }
    const res = await handler(ctx, store, brief, input, agentName);
    if (note && res && res.type === 'text') res.text += note;
    return res;
  };
}

export const TONAL_CHECKPOINT_RISE = 0.2;
const TONAL_AUTOSAVE_TOOLS = new Set(['run_curves', 'adjust_levels', 'lift_outer_disc']);
/**
 * Due when separation, net subject brightness or the bright-subject contrast (p90 - sky)/sky rose by more than `rise`
 * (fraction) over the saved baseline. contrast90 is what caught M33 seq 55: the curve dropped the sky 0.079 -> 0.065 and
 * lifted the bright disc, so the median-based separation rose only 10 % (2.51 -> 2.76x) while contrast90 rose 29 %
 * (2.77 -> 3.57; offline pixmetrics on variant_02 + the Akima-emulated curve).
 */
export function tonalCheckpointDue(prev, cur, rise = TONAL_CHECKPOINT_RISE) {
  if (!prev || !cur) return null;
  const parts = [];
  if (prev.separation > 0 && cur.separation > prev.separation * (1 + rise)) parts.push(`separation ${prev.separation.toFixed(2)}x -> ${cur.separation.toFixed(2)}x`);
  if (prev.net > 0 && cur.net > prev.net * (1 + rise)) parts.push(`subject net ${prev.net.toFixed(3)} -> ${cur.net.toFixed(3)}`);
  if (prev.contrast90 > 0 && cur.contrast90 > prev.contrast90 * (1 + rise)) parts.push(`bright-subject contrast ${prev.contrast90.toFixed(2)} -> ${cur.contrast90.toFixed(2)}`);
  return parts.length ? parts.join(', ') : null;
}
/** Newest saved variant that carries a tonal reading (the auto-checkpoint baseline). */
export function tonalBaseline(variants) {
  const num = (v) => parseInt(String(v?.variantId || '').replace(/\D/g, ''), 10) || 0;
  return (variants || []).filter(v => v?.metrics?.tonal).sort((a, b) => num(b) - num(a))[0] || null;
}
export function withTonalAutoSave(name, handler, deps = {}) {
  const measure = deps.measure || measureTonalState, working = deps.isWorking || isWorkingImage;
  const save = deps.save || ((...a) => TOOL_CATALOG.save_variant.handler(...a));
  return async (ctx, store, brief, input, agentName) => {
    const res = await handler(ctx, store, brief, input, agentName);
    try {
      const vid = input?.view_id;
      if (!store || !res || res.type !== 'text' || /REFUSED|FAILED|failed|unavailable/.test(res.text.slice(0, 80))) return res;
      if (!brief || !await working(ctx, brief, vid)) return res;
      const base = tonalBaseline(store.listVariants(agentName));
      if (!base) return res;
      const cur = await measure(ctx, brief, vid);
      const why = tonalCheckpointDue(base.metrics.tonal, cur);
      if (!why) return res;
      const saved = await save(ctx, store, brief, {
        view_id: vid, notes: `auto-checkpoint after ${name} (${why} since ${base.variantId})`,
        approach: [...(base.params?.approach || []), `${name}:auto`], autoCheckpoint: { tool: name, why, since: base.variantId },
      }, agentName);
      const id = (saved?.text?.match(/variant_id="([^"]+)"/) || [])[1];
      if (id) res.text += `\n[AUTO-CHECKPOINT] ${name} raised ${why} since ${base.variantId}: saved as ${id}, now your newest checkpoint. Resume from ${id} (not an older variant) if the run is interrupted.`;
    } catch (e) { /* advisory: never break the tool */ }
    return res;
  };
}
export function nucleusSatPart(cp, sat) {
  if (Number.isFinite(cp?.min_nucleus_sat) || Number.isFinite(cp?.max_nucleus_sat)) {
    return `nucleus saturation ${sat.toFixed(3)} (band ${cp.min_nucleus_sat ?? 0.04}-${cp.max_nucleus_sat ?? 0.22})`;
  }
  return `brightest-region saturation ${sat.toFixed(3)} (no nucleus colour band for this class; the subject P90 saturation gate applies)`;
}
const STEP_METRIC_CATEGORIES = new Set(['curves', 'detail', 'stretch', 'denoise', 'sharpen', 'lrgb', 'ha_injection', 'stars', 'narrowband']);
function withStepMetrics(name, handler) {
  return async (ctx, store, brief, input, agentName) => {
    const res = await handler(ctx, store, brief, input, agentName);
    try {
      const vid = input?.view_id || input?.target_id;
      const inv = brief?._inventory;
      if (res && res.type === 'text' && brief && inv && await isWorkingImage(ctx, brief, vid)) await nativeBatch(ctx, vid, 'step-metrics', async () => {
        // 2026-11-09: report what the core gates actually block — fine-texture amplification vs prep (cooked bulge)
        // and nucleus colour (white = burnt). The relC floor is advisory now (it drove cooking).
        const cp = brief?.processingProfile?.core_preservation || {};
        const parts = [];
        let amp = null, sat = null;
        if (inv.prepCoreAmp) { const ca = await measureCoreAmp(ctx, vid, inv); amp = Math.max(ca.std600 / inv.prepCoreAmp.std600, ca.std300 / inv.prepCoreAmp.std300); parts.push(`core texture x${amp.toFixed(2)} of prep (limit x${cp.max_core_amp ?? 3})`); }
        try { const nu = await measureNucleus(ctx, vid, inv); sat = nu.topSat; parts.push(nucleusSatPart(cp, sat)); } catch { /* mono */ }
        brief._stepMetrics = brief._stepMetrics || {};
        const prev = brief._stepMetrics[vid];
        brief._stepMetrics[vid] = { amp, sat, after: name };
        const warn = [];
        if (amp != null && amp > (cp.max_core_amp ?? 3)) warn.push(`⚠️ COOKED CORE: this ${name} pushed the core texture to x${amp.toFixed(1)} of prep — undo it or keep it off the core.`);
        else if (amp != null && prev?.amp != null && amp > 1.5 * prev.amp) warn.push(`⚠️ core texture jumped x${(amp / prev.amp).toFixed(1)} with this ${name}.`);
        if (sat != null && Number.isFinite(cp.min_nucleus_sat) && sat < cp.min_nucleus_sat) warn.push(`⚠️ WHITE NUCLEUS: saturation ${sat.toFixed(3)}${prev?.sat != null ? ` (was ${prev.sat.toFixed(3)} after ${prev.after})` : ''} — this ${name} bleached the nucleus; undo it or protect the core.`);
        if (parts.length) res.text += `\n[STEP METRICS] ${vid}: ${parts.join(', ')}${warn.length ? '\n' + warn.join('\n') : ''}`;
      });
    } catch (e) { /* metrics are advisory; never break the tool */ }
    return res;
  };
}


/** Tools withheld from the giga agent while the frame-filling galaxy recipe is on (see MASKED_MODE_WITHHELD). */
export function maskedModeExcludes(agentName, brief) {
  return (agentName === 'giga_orchestrator' && maskedGalaxyEnabled(brief)) ? new Set(MASKED_MODE_WITHHELD) : new Set();
}

export function buildToolSet(agentName, extraCategories = [], { brief = null } = {}) {
  const dataExcl = dataToolExcludes(brief);
  const scopeExcl = scopedToolExcludes(agentName, brief).excludes;   // per-target scoping (agents/llm/tool-scope.mjs)
  const maskedExcl = maskedModeExcludes(agentName, brief);
  const maskedNxt = maskedExcl.size > 0;
  const starGuards = agentName === 'giga_orchestrator' && starGuardsEnabled(brief);
  // If agent not in the map, give ALL categories (collect unique category values)
  const allCategories = [...new Set(Object.values(TOOL_CATALOG).map(t => t.category))];
  const categories = new Set([
    ...(AGENT_TOOL_CATEGORIES[agentName] || allCategories),
    ...extraCategories
  ]);
  if (agentName === 'giga_orchestrator' && (isTournament(brief) || brief?.warmStart)) categories.add('quality');   // check_background_floor: the first fixed step brings the sky to a level, and users name the sky level in a steer

  const definitions = [];
  const handlers = new Map();

  for (const [name, tool] of Object.entries(TOOL_CATALOG)) {
    if (tool.hidden && !(tool.visibleTo || []).includes(agentName)) continue;
    if (AGENT_TOOL_EXCLUDES[agentName]?.has(name)) continue;
    if (tool.available && !tool.available()) continue;   // external dependency missing (e.g. GraXpert)
    if (dataExcl.has(name)) continue;
    if (scopeExcl.has(name)) continue;
    if (maskedExcl.has(name)) continue;
    if (categories.has(tool.category)) {
      definitions.push(tool.definition);
      let h = tool.handler;
      if (maskedNxt && name === 'run_curves') {
        const inner = h;
        h = async (ctx, store, br, input, an) => {
          let active = false;
          if (!/star/i.test(String(input?.view_id || ''))) {
            try { const r = await ctx.pjsr(`var w=ImageWindow.windowById('${String(input.view_id).replace(/'/g, '')}'); (!w.isNull && !w.mask.isNull && w.maskEnabled) ? 'masked' : 'none';`); active = /masked/.test(r?.outputs?.consoleOutput || ''); } catch { /* unknown: treat as unmasked */ }
          }
          const refuse = maskedCurvesRefusal(input, active);
          return refuse ? { type: 'text', text: refuse } : inner(ctx, store, br, input, an);
        };
      }
      if (starGuards && name === 'run_curves' && !maskedNxt) {
        const inner = h;
        h = async (ctx, store, br, input, an) => { const refuse = starCurveRefusal(input); return refuse ? { type: 'text', text: refuse } : inner(ctx, store, br, input, an); };
      }
      if (starGuards && name === 'star_protected_blend') {
        const inner = h;
        h = async (ctx, store, br, input, an) => {
          const { input: inp, note } = starBlendInput(input, (br || brief)?.processingProfile?.stars || {});
          const res = await inner(ctx, store, br, inp, an);
          if (note && res && res.type === 'text') res.text += note;
          return res;
        };
      }
      if (maskedNxt && name === 'run_nxt') {
        const inner = h;
        h = async (ctx, store, br, input, an) => { const refuse = maskedNxtGuard(br || brief, input); return refuse ? { type: 'text', text: refuse } : inner(ctx, store, br, input, an); };
      }
      if (agentName === 'giga_orchestrator' && STAGE_OF_TOOL(name)) h = withAutoCheckpoint(name, h);
      if (agentName === 'giga_orchestrator' && STEP_METRIC_CATEGORIES.has(tool.category)) h = withStepMetrics(name, h);
      if (agentName === 'giga_orchestrator' && TONAL_AUTOSAVE_TOOLS.has(name)) h = withTonalAutoSave(name, h);
      handlers.set(name, h);
    }
  }

  return { definitions, handlers };
}

/** Category of a catalog tool (or null if unknown). */
export function getToolCategory(name) {
  return TOOL_CATALOG[name]?.category || null;
}
