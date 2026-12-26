// The fixed finishing steps: from a stretched starless image to a finished picture without AI. One list per kind of target,
// with the numbers of the pictures the user picked (M33 8b431dc9, Rosette fac3fa8a, Rosette HOO 04bd553a, Eastern Veil of 2026-12-25). The steps are the
// agents' own tools, except five: `sky` measures the sky and brings it to one level, whatever stretch came before; `redIntoGreen`
// mixes Ha into the green of an HOO picture, which turns its reds orange; `ha` brings the Ha image to the picture's own levels and puts
// it into red and brightness (the settings of the approved IC1805, run bb3002bf); `colour` brings the colour strength of the object
// to one wanted value, up or down; `top` eases back brightest parts that the detail step pushed too far.
import fs from 'node:fs';
import { TOOL_CATALOG } from './tools.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { matchToRed } from './planned-stretch.mjs';
import { LOOKS } from './stretch-plan.mjs';
import { defaultRecipeFor } from './tournament.mjs';
import { closeImage } from '../ops/image-mgmt.mjs';
import { mixRedIntoGreen } from '../ops/sho-palette.mjs';
import { settleColour, settleTop } from '../ops/picture-levels.mjs';
import { measureBackgroundFloor } from '../ops/subject-metrics.mjs';
import { REMNANT } from '../ops/two-colours.mjs';

/** The sky level of a finished picture. */
export const SKY = 0.095;

const IMG = 'IMG', STARS = 'STARS';   // stand for the views a run gives
const curve = (view_id, points, channel = 'RGB') => ({ tool: 'run_curves', args: { view_id, channel, points } });
/** Last on the object, for every kind of target: its strength comes from the picture (agents/ops/fine-detail.mjs). */
const FINE_DETAIL = { tool: 'sharpen_fine', args: { view_id: IMG } };
/** `before`: a step on the finished star layer, right before it goes on. */
const stars = (blend, ...before) => [
  { tool: 'stretch_stars', args: { view_id: STARS, midtone: 0.25, iterations: 4 } },
  curve(STARS, [[0, 0], [0.8, 0.8], [1, 0.93]]),
  { tool: 'check_star_layer_integrity', args: { view_id: STARS } }, ...before,
  { tool: 'star_protected_blend', args: { target_id: IMG, stars_id: STARS, ...blend } },
];

/** The parts both kinds of supernova remnant share. Two gases, so red and teal are settled apart instead of one `colour`. */
const LEVELS = [{ sky: SKY, level: true }, { ...curve(IMG, [[0, 0], [0.08, 0.05], [0.12, 0.085], [0.2, 0.17], [0.4, 0.4], [0.7, 0.72], [1, 1]]), level: true }];
const TWO_GASES = [
  { tool: 'run_nxt', args: { view_id: IMG, denoise: 0.25, detail: 0.15, color_separation: true, denoise_color: 0.95 } },
  { tool: 'even_sky', args: { view_id: IMG, level: REMNANT.sky } },
  { tool: 'settle_red_teal', args: { view_id: IMG, red: REMNANT.red, teal: REMNANT.teal, hue: REMNANT.hue } },
  { top: 0.86, planned: true },
  FINE_DETAIL,
];

/** `first`: the stretch whose picture is A. `level`: the step sets the brightness; `planned`: only after a stretch worked out from the image; see finishAfter. */
export const FIXED_FINISHES = {
  galaxy: { kind: 'galaxy', first: 'ghs-middle', steps: [
    { tool: 'masked_galaxy_finish', args: { view_id: IMG, core_lo: 0.5, disc_lo: 0.24, disc_hi: 0.36, lhe: [[80, 0.34, 1.9], [180, 0.12, 1.5]], core_saturation: 0.5 } },
    { sky: SKY, level: true },
    { tool: 'run_nxt', args: { view_id: IMG, denoise: 0.3, detail: 0.15 } },
    curve(IMG, [[0, 0], [0.3, 0.3], [0.6, 0.6], [0.85, 0.85], [1, 0.92]]),
    FINE_DETAIL,
    ...stars({ strength: 0.85, reduction: 2.5 }),
  ] },
  emission: { kind: 'emission', first: 'ghs-middle', steps: [
    { ha: { strength: 0.4, brightness_limit: 0.2, max_output: 0.85, luminance: { strength: 0.25, max_output: 0.92 } } },
    { sky: SKY, level: true },
    { ...curve(IMG, [[0, 0], [0.08, 0.05], [0.12, 0.085], [0.2, 0.17], [0.4, 0.4], [0.7, 0.72], [1, 1]]), level: true },
    { tool: 'shell_detail_enhance', args: { view_id: IMG, medium_amount: 1, large_amount: 0.5 } },
    { colour: 0.64 },
    { top: 0.86, planned: true },
    { tool: 'run_nxt', args: { view_id: IMG, denoise: 0.25, detail: 0.15, color_separation: true, denoise_color: 0.95 } },
    FINE_DETAIL,
    ...stars({ strength: 0.9, core_threshold_low: 0.55, core_threshold_high: 0.75, reduction: 1.5 }),
  ] },
  remnant: { kind: 'remnant', first: 'ghs-middle', steps: [
    ...LEVELS,
    { tool: 'shell_detail_enhance', args: { view_id: IMG, medium_amount: 1, large_amount: 0.5 } },
    ...TWO_GASES,
    ...stars({ strength: 0.8, core_threshold_low: 0.55, core_threshold_high: 0.75, reduction: 2.5 }, { tool: 'color_stars', args: { view_id: STARS, strength: 1.5 } }),
  ] },
  hooRemnant: { kind: 'hoo remnant', first: 'ghs-middle', steps: [...LEVELS, ...TWO_GASES] },   // crisp enough without the detail step (Seestar Veil East); the RGB stars are added after it
  hoo: { kind: 'hoo', first: 'seti', steps: [   // the RGB stars are added after it
    { redIntoGreen: 0.3 },
    { tool: 'neutralize_palette_background', args: { view_id: IMG } },
    { sky: SKY, level: true },
    { ...curve(IMG, [[0, 0], [0.08, 0.06], [0.12, 0.1], [0.26, 0.34], [0.45, 0.62], [0.7, 0.83], [1, 0.97]]), level: true },
    { tool: 'shell_detail_enhance', args: { view_id: IMG, medium_amount: 1.4, large_amount: 0.7 } },
    { top: 0.86, planned: true },
    { tool: 'run_nxt', args: { view_id: IMG, denoise: 0.3, detail: 0.1, color_separation: true, denoise_color: 0.95 } },
    { tool: 'neutralize_palette_background', args: { view_id: IMG } },
    { sky: SKY, level: true },
    { tool: 'chroma_smooth', args: { view_id: IMG, sigma: 7 } },
    FINE_DETAIL,
  ] },
};

/** The list as it runs after `stretch`: one worked out from the image has its brightness already, so the steps that set it are left out. */
export const finishAfter = (finish, stretch) => finish && { ...finish, steps: finish.steps.filter(s => !(LOOKS.includes(stretch) ? s.level : s.planned)) };

/** The Ha step as the calls it makes, without the names of the views. */
export const haCalls = ({ luminance, ...red }) => [{ tool: 'ha_inject_red', args: red }, { tool: 'ha_inject_luminance', args: luminance }];
const isStarStep = s => Object.values(s.args || {}).includes(STARS);
/** What a bolder copy of a finished starless picture still needs: colour and brightest parts within their limits again, then the stars. */
export const bolderSteps = finish => ({ kind: `${finish.kind} stars`, steps: finish.steps.filter(s => 'colour' in s || s.tool === 'settle_red_teal' || 'top' in s || isStarStep(s)) });

/** What a picture has behind it once the list ran, for the tools that refuse a second time: tool and settings of each step, without the star steps and what failed. */
export const doneSteps = (finish, failed = [], haUsed = false) => finish.steps.flatMap(s => s.ha && haUsed ? haCalls(s.ha) : s).filter(s => s.tool && !isStarStep(s) && !failed.includes(s.tool)).map(({ tool, args: { view_id, ...args } }) => ({ tool, args }));

/** For a stretch the preparation gave no stars yet. */
export const STARS_ONLY = { kind: 'stars', steps: [
  { tool: 'stretch_stars', args: { view_id: STARS } },
  { tool: 'check_star_layer_integrity', args: { view_id: STARS } },
  { tool: 'star_protected_blend', args: { target_id: IMG, stars_id: STARS } },
] };

/** The list for a target, or null: such a picture is only stretched. */
export function finishFor(brief) {
  const cls = String(brief?.target?.classification || ''), { narrowband, workflow } = brief?.dataDescription || {};
  if (narrowband) return workflow !== 'HOO' ? null : cls === 'emission_nebula' ? FIXED_FINISHES.hoo : cls === 'supernova_remnant' ? FIXED_FINISHES.hooRemnant : null;
  return cls.startsWith('galaxy') ? FIXED_FINISHES.galaxy : cls === 'emission_nebula' ? FIXED_FINISHES.emission : cls === 'supernova_remnant' ? FIXED_FINISHES.remnant : null;
}

/** The list for picture B of a run with an agent, or null. A colour picture needs the run's linear star layer; an HOO picture gets its stars afterwards. */
export function pictureBFinish(brief) { return brief?.dataDescription?.starless || brief?._tournament?.starsFile ? finishFor(brief) : null; }

/** What such a picture is called: its stretch (or `as`), and what is missing in it. `result` is runFixedFinish's. */
export function finishName(stretch, { finished = true, as = null, unused = [], starless = false, result }) {
  if (result.haUsed) unused = unused.filter(c => c !== 'Ha');
  return `${as ?? `${finished ? 'fixed finish' : 'stretched only'} (${stretch})`}${unused.map(c => `, ${c} not used`).join('')}${!starless && !result.starsBlended ? ', no stars' : ''}${result.failed.length ? `, failed: ${result.failed.join(', ')}` : ''}`;
}

/** The stretch to show first: the list's own, else the one the target's profile names. */
export function firstStretch(brief) {
  const r = defaultRecipeFor(brief?.processingProfile?.stretch); return finishFor(brief)?.first ?? (r === 'ghs3' ? 'ghs-middle' : r);
}

/** Levels that move the sky from `sky` to `target`; null when it is there already, or was not measured. */
export function skyStep(sky, target = SKY) {
  if (!(sky > 0) || Math.abs(sky - target) <= 0.003) return null;
  if (sky > target) return { shadows: +((sky - target) / (1 - target)).toFixed(4) };
  return { midtones: +(sky * (target - 1) / (2 * sky * target - target - sky)).toFixed(4) };
}

const ORDER = ['ghs-middle', 'ghs-bold', 'ghs-calm', 'seti', 'mas', 'ghs3'];
/** The stretches in the order they are shown: the one that suits the target, then a fixed order. */
export const orderStretches = (names, first) => [first, ...ORDER.filter(n => n !== first)].filter(n => names.includes(n));

const DEFAULT_OPS = { open: openXisfAs, close: closeImage, mix: mixRedIntoGreen, matchHa: matchToRed, colour: settleColour, top: settleTop, sky: async (ctx, id) => (await measureBackgroundFloor(ctx, id))?.bgLevel };
const refused = text => /REFUSED|refused|BLOCKED|FAILED|^ERROR/.test(String(text || '').slice(0, 80));

/**
 * Runs a list on the stretched starless `view`. A step that refuses or breaks is named in `failed` and left out; the star steps
 * stop at the first that does, except that stars without their colours go on white. `starsFile` is the linear star layer, `haFile` the linear starless Ha image. `onStarless` is called once, when only star steps are left.
 */
export async function runFixedFinish(ctx, { finish, brief, store, view, starsFile = null, haFile = null, onStarless = async () => {}, tools = TOOL_CATALOG, ops = DEFAULT_OPS, log = () => {} }) {
  const own = { ...brief, _starIntegrity: {}, _starsBlended: {}, _starsLinear: starsFile }, starView = `${view}_stars`, names = { [IMG]: view, [STARS]: starView }, failed = [];
  const hasStars = !!starsFile && fs.existsSync(starsFile) && finish.steps.some(isStarStep); let starsOk = hasStars, starsBlended = false, handedOut = false, haUsed = false;
  const step = async (tool, args) => {
    let text; try { text = (await tools[tool].handler(ctx, store, own, args, 'giga_orchestrator'))?.text; } catch (e) { text = `ERROR: ${e.message}`; }
    log(`  [fixed finish] ${tool}: ${String(text || '').replace(/\s+/g, ' ').slice(0, 160)}`); if (refused(text)) failed.push(tool); return !refused(text);
  };
  const addHa = async (how) => {
    const ha = `${view}_ha`; if (!haFile || !fs.existsSync(haFile)) return;
    try { await ops.open(ctx, haFile, ha); await ops.matchHa(ctx, ha, view, { log }); haUsed = true; for (const { tool, args } of haCalls(how)) haUsed = haUsed && await step(tool, { target_id: view, ha_id: ha, ...args }); }
    catch (e) { log(`  [fixed finish] Ha: ${e.message}`); failed.push('Ha'); } finally { await ops.close(ctx, ha); }
  };
  if (hasStars) await ops.open(ctx, starsFile, starView);
  try {
    for (const s of finish.steps) {
      if ('sky' in s) { const lv = skyStep(await ops.sky(ctx, view), s.sky); if (lv) await step('adjust_levels', { view_id: view, ...lv }); continue; }
      if ('ha' in s) { await addHa(s.ha); continue; }
      const limit = ['colour', 'top'].find(k => k in s);
      if (limit) { try { await ops[limit](ctx, view, s[limit], { log }); } catch (e) { log(`  [fixed finish] ${e.message}`); failed.push(limit === 'top' ? 'brightest parts' : limit); } continue; }
      if ('redIntoGreen' in s) { try { await ops.mix(ctx, view, s.redIntoGreen); } catch (e) { log(`  [fixed finish] ${e.message}`); failed.push('colour mix'); } continue; }
      if (isStarStep(s) && !handedOut) { handedOut = true; await onStarless(); }
      if (isStarStep(s) && !starsOk) continue;
      const ok = await step(s.tool, Object.fromEntries(Object.entries(s.args).map(([k, v]) => [k, names[v] ?? v])));
      if (isStarStep(s) && s.tool !== 'color_stars') { starsOk = ok; if (ok && s.tool === 'star_protected_blend') starsBlended = true; }
    }
    if (!handedOut) await onStarless();
    return { sky: await ops.sky(ctx, view), failed, starsBlended, haUsed };
  } finally { if (hasStars) await ops.close(ctx, starView); }
}
