// Same-image check: what is checked. Recorded steps of the saved runs live in test/image-check/cases/*.json; tool cases
// are here, one per image tool that no replay uses (arguments from the trial of 2026-12-22). `unchanged`: the tool is not
// meant to change an image; `mayFail`: its answer is a refusal today, and that is what is kept. A case id is `group:name`,
// an item id `group:name:item`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STEPS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'image-check', 'cases');
const cache = {};
export const replayRecord = id => (cache[id] ||= JSON.parse(fs.readFileSync(path.join(STEPS, `${id}.json`), 'utf8')));
export const replaySteps = id => { const r = replayRecord(id); return [...r.gradient, ...r.steps]; };

// start: views the agent steps begin with. run/ = files the run kept; prep/ = what the check's own preparation made when
// the references were recorded (the runs did not keep their linear star layers).
export const REPLAYS = [
  { id: 'rosette-rgb', target: 'Rosette', masters: { RGB: 'master_RGB.xisf' }, parts: ['settings', 'prep', 'steps', 'finalists'],
    start: { Rosette: 'run/giga_orchestrator/variant_01/image.xisf', Rosette_stars: 'prep/view-Rosette_stars.xisf' } },
  { id: 'rosette-hoo', target: 'Rosette', masters: { Ha: 'master_Ha.xisf', O: 'master_O.xisf' }, parts: ['settings', 'prep', 'steps', 'stars', 'finalists'],
    stars: { config: 'rgb-stars-config.json', linear: 'finalists/stars_linear.xisf', registered: 'finalists/stars_registered.xisf', starless: 'finalists/A_starless.xisf' },
    start: { Rosette: 'run/giga_orchestrator/variant_01/image.xisf', FILTER_Ha: 'run/prep/FILTER_Ha.xisf', FILTER_O: 'run/prep/FILTER_O.xisf' } },
  { id: 'm33', target: 'M33', masters: { RGB: 'master_RGB.xisf' }, parts: ['settings', 'prep', 'steps'],
    start: { M33: 'prep/view-M33.xisf', M33_stars: 'prep/view-M33_stars.xisf' } },
  // masters on the Photos volume, not copied yet: the steps with stars have no reference until they are
  { id: 'ic1805', target: 'IC1805', masters: {}, parts: ['settings', 'steps'],
    start: { IC1805: 'run/giga_orchestrator/variant_01/image.xisf', FILTER_Ha: 'run/giga_orchestrator/variant_02/image.xisf' } },
];
/** A whole run through giga-run itself, a stand-in replaying what the agents and the judge did (stand-in.mjs). It takes longer than any other case. */
export const REHEARSALS = [{ id: 'rehearsal:m33', kind: 'rehearsal', replay: REPLAYS.find(r => r.id === 'm33'), ms: 1_500_000 }];
export const rehearsalFile = id => path.join(STEPS, '..', `rehearsal-${id}.json`);
export const MONO = [
  { id: 'lrgb', files: { L: 'mL', R: 'mR', G: 'mG', B: 'mB', Ha: 'mH' }, classification: 'galaxy_spiral' },
  { id: 'sho', files: { S: 'mS', Ha: 'mH', O: 'mO' }, classification: 'emission_nebula' },
  { id: 'remnant', files: { Ha: 'mVH', O: 'mVO' }, classification: 'supernova_remnant', more: { palette: 'HOO' } },
];

const PIECE = 'a 1200 px piece of ';
/** Small inputs, made once by fixtures.mjs from files of the saved runs. */
export const FIXTURES = {
  LIN: `${PIECE}the linear Rosette master, plate-solved`, LLO: 'LIN with its sky level lowered', LSL: 'LIN without stars',
  LIN2: 'like LIN, cut a few pixels further, without a plate solution',
  NEB: `${PIECE}the stretched starless Rosette`, NEB2: `${PIECE}an earlier stage of it`, STR: `${PIECE}its stretched stars`,
  PAL: `${PIECE}the HOO palette image`, HA: `${PIECE}the stretched Ha`, OX: `${PIECE}the stretched OIII`, STH: `${PIECE}the linear Ha stars`,
  LUM: 'brightness of NEB2, one channel', MSK: 'a mask from LUM',
  PA: 'the west piece of the solved Rosette master', PB: 'the middle piece, with other gains and sky levels', PC: 'the east piece, brighter, touching only the middle one',
  FULL_LIN: 'the whole linear Rosette master', FULL_NEB: 'the whole starless Rosette', FULL_FIN: 'the whole finished Rosette', FULL_HOO: 'the whole finished HOO Rosette',
  mL: 'made-up L', mR: 'red of LIN', mG: 'green of LIN', mB: 'blue of LIN', mH: 'made-up Ha', mO: 'made-up OIII', mS: 'made-up SII',
  mVH: 'a made-up filament on a sloping sky, Ha, with the bright stars of LIN', mVO: 'the same in OIII, another slope',
};

const W = { view_id: 'W' }, neb = { W: 'NEB' }, lin = { W: 'LIN' }, pal = { W: 'PAL', FILTER_Ha: 'HA', FILTER_O: 'OX' };
const t = (tool, args, views, more = {}) => ({ id: `tools:${more.name || tool}`, tool, args, views, brief: 'rosette-rgb', ...more });
const HOO = { brief: 'rosette-hoo' };
/** What the preparation measures in the raw data of the Rosette (run 20a4cd06, rounded): without it the measured steps have no goals of the target's own. */
const SCENES = { rgb: { mono: false, sky: 4.501e-4, sigma: 3.24e-5, area: 0.563, shift: [-3.17e-6, 9.6e-7, -2.3e-7], uneven: 8.34e-6, parts: [5.526e-4, 8.105e-4, 1.3192e-3, 1.6696e-3], colour: { all: { strength: 0.607, hue: 11.3, share: 1 }, red: { strength: 0.607, hue: 11.3, share: 1 }, teal: null }, at: [4.501e-4, 4.863e-4, 5.129e-4, 5.526e-4, 6.37e-4, 8.105e-4, 9.563e-4, 1.0874e-3, 1.2366e-3, 1.401e-3] } };
/** A galaxy whose core stands far above its disc (the Seestar M31, rounded). */
const FAR = { rgb: { sky: 0.01, parts: [0.0103, 0.0108, 0.0119, 0.02] } };
export const TOOL_CASES = [
  // linear data
  t('run_gradient_correction', W, { W: 'FULL_LIN' }), t('subtract_sky_plane', W, { W: 'LLO' }), t('run_abe', { ...W, poly_degree: 1 }, lin), t('run_per_channel_abe', { ...W, poly_degree: 1 }, lin),
  t('run_graxpert_bge', W, { W: 'LLO' }), t('run_bxt', { ...W, correct_only: true }, lin), t('run_sxt', { ...W, is_linear: true }, lin),
  t('run_plate_solve', { ...W, center_ra: 97.98, center_dec: 4.94, pixel_scale: 2.37 }, { W: 'LIN2' }), t('copy_astrometric_solution', { source_file: '{LIN}', target_id: 'W' }, neb), t('run_spcc', W, lin, { curves: true }), t('run_spcc', W, lin, { name: 'run_spcc-default' }),
  t('run_background_neutralization', W, lin), t('align_to_reference', { reference_id: 'W', target_id: 'X' }, { W: 'LIN', X: 'LIN2' }),
  // stretches, on starless data
  t('seti_stretch', { ...W, target_median: 0.12 }, { W: 'LSL' }), t('auto_stretch', { ...W, target_bg: 0.12 }, { W: 'LSL' }),
  // detail and tone
  t('sharpen_fine', W, neb), t('even_sky', { ...W, level: 0.058 }, { W: 'FULL_NEB' }), t('settle_red_teal', { ...W, red: 0.5, teal: 0.4 }, neb), t('color_stars', W, { W: 'STR' }, { starsLinear: 'LIN' }),
  t('calm_noise', W, neb), t('raise_detail', W, neb), t('settle_tone', { ...W, look: 'ghs-bold' }, neb), t('settle_tone', W, neb, { name: 'settle_tone-raw', scenes: SCENES }), t('settle_colour', W, neb, { scenes: SCENES }), t('raise_core', W, neb, { brief: 'm33', scenes: FAR }), t('check_finish', W, { W: 'FULL_NEB' }), t('curve_stars', { ...W, picture_id: 'X' }, { W: 'LIN', X: 'NEB' }),
  t('run_lhe', { ...W, radius: 64, amount: 0.3 }, neb, { mayFail: true, unchanged: true }), t('run_hdrmt', { ...W, layers: 6 }, neb), t('multi_scale_enhance', W, neb, { brief: 'm33' }),
  t('continuous_clamp', { ...W, max_clamp: 0.6 }, neb), t('lift_outer_disc', W, neb), t('lift_dust', W, neb),
  t('inject_l_ifn', W, { W: 'NEB', FILTER_L: 'LUM' }), t('trim_disc_hue', W, neb, { brief: 'm33' }), t('restrain_red_hue', W, neb, { data: { workflow: 'HaRGB', channels: { Ha: true } } }),
  t('run_pixelmath', { ...W, expression: '$T*0.9' }, neb),
  // masks and regions
  t('mask_ops', { mask_id: 'MK', output_id: 'Z', blur_sigma: 5, dilate_px: 2, gamma: 1.2 }, { MK: 'MSK' }),
  t('zone_mask', { zone: 'core', output_id: 'Z', reference_id: 'W' }, neb), t('region_mask', { region: 'corner_tl', output_id: 'Z', reference_id: 'W' }, neb),
  t('create_zone_masks', W, neb), t('create_adaptive_zone_masks', W, { W: 'FULL_NEB' }),
  t('blend_regions', { base_view: 'W', donor_view: 'X', mask_view: 'MK', strength: 0.6 }, { W: 'NEB', X: 'NEB2', MK: 'MSK' }),
  t('blend_images', { target_id: 'W', source_id: 'X', weight: 0.4 }, { W: 'NEB', X: 'NEB2' }),
  t('level_coverage', W, neb, { coverage: true }), t('crop_edges', { ...W, left: 10, top: 12, right: 14, bottom: 16 }, neb),
  // stars
  t('star_screen_blend', { target_id: 'W', stars_id: 'X' }, { W: 'NEB', X: 'STR' }, { before: [['check_star_layer_integrity', { view_id: 'X' }]] }),
  t('restore_star_color', { target_id: 'W', pre_star_id: 'X', restore_start: 0.3, restore_end: 0.6 }, { W: 'FULL_FIN', X: 'FULL_NEB' }),
  t('repair_star_residuals', { view_ids: ['FILTER_Ha'], star_layer_paths: ['{STH}'] }, pal, HOO),
  // luminance, Ha, OIII and palettes
  t('lrgb_combine', { rgb_id: 'W', l_id: 'FILTER_L' }, { W: 'NEB', FILTER_L: 'LUM' }), t('inject_luminance', W, { W: 'NEB', FILTER_L: 'LUM' }),
  t('extract_pseudo_oiii', { rgb_id: 'W', output_id: 'Z' }, neb), t('continuum_subtract_ha', { ha_id: 'FILTER_Ha', rgb_id: 'W' }, { W: 'NEB', FILTER_Ha: 'HA' }),
  t('dynamic_narrowband_blend', { target_id: 'W', ha_id: 'FILTER_Ha', oiii_id: 'FILTER_O' }, { W: 'NEB', FILTER_Ha: 'HA', FILTER_O: 'OX' }),
  t('create_synthetic_luminance', { ha_id: 'FILTER_Ha', oiii_id: 'FILTER_O', output_id: 'Z' }, pal, HOO),
  t('combine_channels', { r_view_id: 'FILTER_Ha', g_view_id: 'FILTER_O', b_view_id: 'FILTER_O', output_id: 'Z' }, pal, HOO),
  t('reload_narrowband_channel', { channel: 'H', nxt_post: 0.2 }, pal, { ...HOO, runStore: true }),
  ...['foraxx', 'sho', 'hue_screen'].map(palette => t('sho_combine', { palette, output_id: 'Z' }, { FILTER_Ha: 'HA', FILTER_O: 'OX', FILTER_S: 'LUM' }, { ...HOO, data: { workflow: 'SHO', channels: { S: true } }, name: `sho_combine-${palette}` })),
  t('sho_hue_shift', W, pal, HOO), t('lift_faint_halo', { ...W, override: true }, pal, HOO),
  t('body_edge_contrast', W, pal, { ...HOO, before: [['lift_faint_halo', { ...W, override: true }]] }), t('compress_outer_haze', W, pal, HOO),
  // windows and records
  t('open_image', { file_path: '{NEB}' }, {}), t('rename_view', { old_id: 'W', new_id: 'Q' }, neb), t('purge_undo', W, neb, { unchanged: true }),
  t('compute_scores', W, neb, { unchanged: true }), t('stage_checkpoint', { ...W, stage: 'tone' }, { W: 'FULL_NEB' }, { unchanged: true }),
];

const m = (tool, view = 'NEB', args = {}, more = {}) => ({ id: `measure:${tool}${more.name ? `-${more.name}` : ''}`, tool, args: { view_id: 'W', ...args }, views: { W: view, ...(more.views || {}) }, brief: more.brief || 'rosette-rgb' });
export const MEASURE_CASES = [
  m('get_image_stats'), m('measure_uniformity'), m('measure_color_gradient', 'FULL_FIN'), m('measure_color_gradient', 'LIN', { linear: true }, { name: 'linear' }), m('check_constraints'),
  m('measure_lum_tilt', 'LIN'), m('measure_faint_signal', 'LLO', { reference_view_id: 'X' }, { views: { X: 'LIN' } }), m('measure_background_grid', 'HA'),
  m('measure_palette_balance', 'FULL_HOO', {}, HOO), { ...m('suggest_narrowband_balance', 'OX', {}, { ...HOO, views: { X: 'HA' } }), args: { ha_id: 'X', o_id: 'W' } },
  { ...m('get_image_dimensions'), args: { view_ids: ['W'] } }, m('check_star_quality', 'STR'), m('check_ringing'), m('check_sharpness'), m('scan_burnt_regions'), m('check_saturation', 'FULL_FIN'),
  m('check_tonal_presence', 'FULL_FIN'), m('check_star_layer_integrity', 'STR'), m('check_bright_chroma'), m('measure_subject_detail', 'FULL_FIN'), m('check_core_contrast', 'FULL_FIN'),
  m('measure_psf_field', 'LIN'), m('measure_chroma_noise'), m('check_background_floor', 'FULL_FIN'), m('check_noise', 'FULL_FIN'), m('measure_dust_coverage'), m('check_highlight_texture', 'FULL_FIN'),
  m('compare_to_reference', 'FULL_FIN', { reference_path: '{FULL_HOO}' }),
  m('run_quality_gates', 'FULL_FIN', { include_aesthetic: false }), m('run_quality_gates', 'FULL_HOO', { include_aesthetic: false }, { ...HOO, name: 'hoo' }),
];

// The widefield mosaic from three pieces of one master, and each finishing step (scripts/astro-tools.mjs).
const lp = { red: 'Seestar-LP-R', green: 'Seestar-LP-G', blue: 'Seestar-LP-B' }, layers = { starless: 'NEB', stars: 'STR' }, wf = (name, more) => ({ id: `widefield:${name}`, ...more });
const mosaic = (projection, panels) => wf(`mosaic-${projection}`, { kind: 'mosaic', files: Object.fromEntries(panels.map(p => [p.id, `P${p.id}`])), plan: { name: 'Pieces', projection, scale: 3, panels } });
const step = (cmd, files, args = {}, name = cmd) => wf(name, { kind: 'finish', step: cmd, files, args });
export const WIDEFIELD_CASES = [
  mosaic('plate-carree', [{ id: 'A', ...lp, denoise: { amount: 0.75, detail: 0.15 } }, { id: 'B', ...lp }, { id: 'C', prepared: true }]),
  mosaic('gnomonic', [{ id: 'A', prepared: true }, { id: 'B', prepared: true }, { id: 'C', prepared: true, match: 'common' }]),
  step('sky-fit', { in: 'NEB' }), step('sky-fit', { in: 'NEB', coverage: 'MSK' }, {}, 'sky-fit-coverage'),
  step('star-colour', { ...layers, linear: 'FULL_LIN' }), step('star-colour', { ...layers, linear: 'FULL_LIN' }, { clip: 0.3, reduce: 1.5 }, 'star-colour-clip-reduce'), step('star-colour', { ...layers, linear: 'FULL_LIN' }, { measuredGreen: true }, 'star-colour-measured-green'),
  step('white-cores', { in: 'STR', linear: 'FULL_LIN' }, { from: 0.2, span: 0.1 }), step('green-cast', { in: 'PAL' }),
  step('lift', layers, { target: 0.2 }), step('lift', layers, { midtone: 0.387, withStars: true }, 'lift-with-stars'), step('outline', { in: 'NEB', coverage: 'MSK' }),
];

// The labelled copy of a finished picture (agents/ops/sky-names*.mjs); the charts are PDF files and are not compared.
export const NAMES_CASES = [{ id: 'names:rosette', kind: 'names', files: { master: 'FULL_LIN', picture: 'FULL_FIN' }, runName: 'Rosette', options: { add: ['NGC 2244', 'NGC 2252'] } }];

const records = 'keeps records, changes no image', asks = 'asks a model';
export const NOT_REPLAYED = {
  vision_aesthetic_critic: asks, submit_scores: records, save_variant: 'each save is a comparison point of the replays', load_variant: 'reloads a saved file', load_prior_winner: 'reloads a saved file',
  list_variants: records, list_open_images: records, recall_memory: records, save_memory: records, recall_champion: records, compare_to_champions: 'compares with the user\'s own ledger',
  even_cluster_sky: 'no PixInsight process: test/cluster-finish.test.mjs', settle_field_colour: 'needs the maps that the preparation of a Milky Way field makes, and no PixInsight process: test/field-colour.test.mjs',
  begin_composition: records, finish: records, save_and_show_preview: 'a preview for the agent',
};

export function uncovered(names) {
  const have = new Set([...TOOL_CASES, ...MEASURE_CASES].map(c => c.tool).concat(Object.keys(NOT_REPLAYED), REPLAYS.flatMap(r => replaySteps(r.id).map(s => s.tool))));
  return names.filter(n => !have.has(n));
}

export function allCases() {
  return [
    ...REPLAYS.flatMap(r => r.parts.map(part => ({ id: `${r.id}:${part}`, kind: part, replay: r }))),
    ...MONO.map(x => ({ id: `mono:${x.id}`, kind: 'mono', mono: x })),
    ...TOOL_CASES.map(c => ({ ...c, kind: 'tool' })), ...MEASURE_CASES.map(c => ({ ...c, kind: 'measure' })), ...WIDEFIELD_CASES, ...NAMES_CASES, ...REHEARSALS,
  ];
}

const PARTS = { settings: 'settings derived from the run\'s config', prep: 'preparation from the masters: channels, stars, recipes', steps: 'the agent\'s recorded steps, stage by stage', stars: 'the RGB star layer: stretched, registered, blended on a finalist', finalists: 'finalists A, B, C, their defects and the pick' };
/** What a case covers, in a few words. */
export const about = c => (c.kind === 'rehearsal' ? 'a whole giga-run from the master to the export, a stand-in replaying the agents and the judge' : c.kind === 'names' ? `names chosen, placed and drawn on a copy of ${FIXTURES[c.files.picture]}` : c.kind === 'mosaic' ? `three panels prepared, joined, solved and filled, ${c.plan.projection}` : c.kind === 'finish' ? `${[c.step, ...Object.entries(c.args).map(([k, v]) => (v === true ? k : `${k} ${v}`))].join(', ')} on ${Object.values(c.files).map(f => FIXTURES[f]).join(', ')}` : c.replay ? `${c.replay.target}: ${PARTS[c.kind]}` : c.mono ? `preparation of made-up ${Object.keys(c.mono.files).join('/')} channels, one stretch` : `${c.tool} on ${Object.values(c.views).map(v => FIXTURES[v]).join(', ') || 'no image'}`);

/** Cases by comma-separated group (`m33`) or name (`tools:run_abe`); null = all. */
export function selectCases(only) {
  const all = allCases(); if (!only) return all;
  const out = new Set();
  for (const w of String(only).split(',').map(s => s.trim()).filter(Boolean)) {
    const hit = all.filter(c => c.id === w || c.id.startsWith(`${w}:`));
    if (!hit.length) { const g = w.split(':')[0], near = all.filter(c => c.id.startsWith(`${g}:`)); throw new Error(`no case "${w}". ${near.length ? `In ${g}: ${near.map(c => c.id.slice(g.length + 1)).join(', ')}` : `Groups: ${[...new Set(all.map(c => c.id.split(':')[0]))].join(', ')}`}`); }
    hit.forEach(c => out.add(c));
  }
  return all.filter(c => out.has(c));
}
