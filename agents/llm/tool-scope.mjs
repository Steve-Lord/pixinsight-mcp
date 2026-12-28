// ============================================================================
// Per-target tool scoping for the giga orchestrator (2026-11-23).
//
// Every tool definition is re-read on every turn: 86 tools were ~18k tokens of a ~27k fixed context, x 60-90 turns
// per run. Tools that cannot apply to the brief's data / class / deliverable are withheld, each by a rule whose reason
// is stated below. Only data-, class- or workflow-determined tools are scoped; nothing is withheld because it merely
// was unused (usage over 42 runs was the hint, the rule is the reason).
// ============================================================================

import { coreFar, goalsFor } from './finish-goals.mjs';

// False-colour palette tools (2026-11-10): an LRGB run used sho_hue_saturation (magenta -0.6, blue +0.2) to twist M74's
// hues — free-form hue editing through the back door. Hidden when the data has no SII/OIII; the Ha-specific ones are
// hidden as well when there is no Ha. General tools of the same family (chroma_smooth, zone masks, haze/halo) stay.
export const PALETTE_ONLY_TOOLS = ['sho_combine', 'sho_hue_shift', 'sho_hue_saturation', 'reload_narrowband_channel', 'measure_palette_balance', 'neutralize_palette_background', 'suggest_narrowband_balance', 'create_synthetic_luminance'];
export const HA_ONLY_TOOLS = ['continuum_subtract_ha', 'dynamic_narrowband_blend', 'extract_pseudo_oiii'];

export function dataToolExcludes(brief) {
  const c = brief?.dataDescription?.channels;
  if (!c) return new Set();
  const out = new Set();
  if (!c.S && !c.O) PALETTE_ONLY_TOOLS.forEach(t => out.add(t));
  if (!c.S && !c.O && !c.Ha) HA_ONLY_TOOLS.forEach(t => out.add(t));
  return out;
}

export const RED_EMISSION_CLASSES = ['emission_nebula', 'supernova_remnant', 'planetary_nebula'];

const RULES = [
  {
    id: 'no_L',
    reason: 'no L channel: there is no luminance to combine or mine for IFN',
    when: (b) => !ch(b).L && !b?.dataDescription?.narrowband,   // narrowband uses FILTER_Ha as L in lrgb_combine
    tools: ['lrgb_combine', 'inject_luminance', 'inject_l_ifn'],
  },
  {
    id: 'no_L_nb',
    reason: 'no L channel: no IFN to mine (narrowband keeps lrgb_combine / inject_luminance for Ha as L)',
    when: (b) => !ch(b).L && !!b?.dataDescription?.narrowband,
    tools: ['inject_l_ifn'],
  },
  {
    id: 'no_Ha',
    reason: 'no Ha data: nothing to inject',
    when: (b) => !ch(b).Ha && !b?.dataDescription?.narrowband,
    tools: ['ha_inject_red', 'ha_inject_luminance'],
  },
  {
    id: 'no_red_emission',
    reason: 'masked_ha_lift lifts red (Ha) emission: emission/SNR/PN classes in true colour only (in a palette image red is SII)',
    when: (b) => !!b?.dataDescription?.narrowband || !RED_EMISSION_CLASSES.includes(String(b?.target?.classification || '')),
    tools: ['masked_ha_lift'],
  },
  {
    id: 'not_galaxy',
    reason: 'the frame-filling galaxy recipe and the galaxy disc-colour repair (trim_disc_hue) only apply to galaxy classes',
    when: (b) => !String(b?.target?.classification || '').startsWith('galaxy'),
    tools: ['masked_galaxy_finish', 'trim_disc_hue'],
  },
  {
    id: 'not_remnant',
    reason: 'star colours on a finished star layer: for supernova remnants in true colour; curve_stars has them already',
    when: (b) => b?.target?.classification !== 'supernova_remnant' || !goalsFor(b),
    tools: ['color_stars'],
  },
  {
    id: 'no_goals',
    reason: 'steps that work towards a wanted result: they are made for hydrogen nebulae and supernova remnants, in colour or HOO, and for reflection nebulae in colour',
    when: (b) => !goalsFor(b) || !!goalsFor(b).galaxy || !!goalsFor(b).cluster,
    tools: ['even_sky', 'calm_noise', 'raise_detail', 'settle_tone', 'settle_red_teal', 'check_finish'],
  },
  {
    id: 'no_colour_goal',
    reason: 'colours and stars towards a wanted result, and there is none for this kind of target and data',
    when: (b) => !goalsFor(b),
    tools: ['settle_colour', 'curve_stars'],
  },
  {
    id: 'no_far_core',
    reason: 'for galaxies whose core stands far above the disc in the raw data (M31)',
    when: (b) => !goalsFor(b)?.galaxy || !coreFar(b),
    tools: ['raise_core'],
  },
  {
    id: 'one_gas',
    reason: 'red and teal apart: for supernova remnants; settle_colour does the colours of any other nebula',
    when: (b) => !!goalsFor(b) && !goalsFor(b).red,
    tools: ['settle_red_teal'],
  },
  {
    id: 'two_gases',
    reason: 'colours of a nebula that is no remnant; settle_red_teal does it there',
    when: (b) => !!goalsFor(b)?.red,
    tools: ['settle_colour'],
  },
  {
    id: 'field_of_the_milky_way',
    reason: 'a Milky Way field has no empty sky, and its colours come from the light of its stars: settle_field_colour',
    when: (b) => !!goalsFor(b)?.field,
    tools: ['even_sky', 'settle_colour'],
  },
  {
    id: 'a_cluster',
    reason: 'the stars of a cluster are the picture and bring their own colours: curve_stars',
    when: (b) => !!goalsFor(b)?.cluster,
    tools: ['settle_colour'],
  },
  {
    id: 'no_cluster',
    reason: 'it brings the whole sky to one level: for star clusters',
    when: (b) => !goalsFor(b)?.cluster,
    tools: ['even_cluster_sky'],
  },
  {
    id: 'no_milky_way',
    reason: 'the colours of the clouds of a Milky Way field, noted in its preparation',
    when: (b) => !goalsFor(b)?.field,
    tools: ['settle_field_colour'],
  },
  {
    id: 'ha_is_in',
    reason: 'the Ha master went into the red before the stretch',
    when: (b) => !!b?._haMixed?.used,
    tools: ['ha_inject_red', 'ha_inject_luminance'],
  },
  {
    id: 'broadband',
    reason: 'palette-finish and mono-starless repair tools are narrowband-only',
    when: (b) => !b?.dataDescription?.narrowband,
    tools: ['lift_faint_halo', 'body_edge_contrast', 'repair_star_residuals'],
  },
  {
    id: 'steer_only',
    reason: 'edge crops and region masks are for a steer, which fixes what the user placed in the frame; a run keeps the full frame for its finalists and comparisons',
    when: (b) => !b?.steer,
    tools: ['crop_edges', 'region_mask', 'level_coverage'],
  },
  {
    id: 'starless',
    reason: 'starless deliverable: the stars are added later, at the size of the whole picture',
    when: (b) => !!b?.dataDescription?.starless,
    tools: ['stretch_stars', 'curve_stars', 'color_stars', 'star_protected_blend', 'restore_star_color', 'check_star_layer_integrity', 'crop_edges'],
  },
];

function ch(brief) { return brief?.dataDescription?.channels || {}; }

/** { excludes: Set<tool>, applied: [{id, reason, tools}] } for the giga orchestrator; empty for other agents. */
export function scopedToolExcludes(agentName, brief) {
  const excludes = new Set(), applied = [];
  if (agentName !== 'giga_orchestrator' || !brief?.dataDescription) return { excludes, applied };
  for (const r of RULES) {
    if (!r.when(brief)) continue;
    r.tools.forEach(t => excludes.add(t));
    applied.push({ id: r.id, reason: r.reason, tools: r.tools });
  }
  return { excludes, applied };
}

export const TOOL_SCOPE_RULES = RULES.map(({ id, reason, tools }) => ({ id, reason, tools }));

/** Every tool the giga orchestrator will NOT see for this brief (data filter + per-target scoping). The prompt uses
 *  it so it never names a tool the agent does not have. */
export function withheldTools(agentName, brief) {
  return new Set([...dataToolExcludes(brief), ...scopedToolExcludes(agentName, brief).excludes]);
}
