// The fixed finishing steps: from a stretched starless image to a finished picture without AI. One list per kind of target. A galaxy's
// has the numbers of the picture the user picked (M33 8b431dc9), and its colours are settled by measurement; working towards levels as
// for nebulae made fog of its outer disc (2026-12-27). A nebula's has none: every step measures the picture and works towards
// the levels and colours that the raw data of the target give (finish-goals.mjs, tools/measured.mjs). The steps are the agents' own
// tools, except `sky`: it measures the sky and brings it to one level, whatever stretch came before.
import fs from 'node:fs';
import { TOOL_CATALOG } from './tools.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { coreFar, kindOf } from './finish-goals.mjs';
import { LOOKS } from './stretch-plan.mjs';
import { defaultRecipeFor } from './tournament.mjs';
import { closeImage } from '../ops/image-mgmt.mjs';
import { measureBackgroundFloor } from '../ops/subject-metrics.mjs';

/** Where a stretch that was not worked out from the image puts the sky of a galaxy, so that the steps after it find the levels they were made for. */
export const SKY = 0.095;
/** The sky of a finished galaxy: as dark as in the M33 the user picked (0.054) and in the kept M31 (0.063). */
export const GROUND = 0.058;

const IMG = 'IMG', STARS = 'STARS', LOOK = 'LOOK';   // stand for the views a run gives, and for the look of its stretch
const curve = (view_id, points, channel = 'RGB') => ({ tool: 'run_curves', args: { view_id, channel, points } });
/** Last on the object, for every kind of target: its strength comes from the picture (agents/ops/fine-detail.mjs). */
const FINE_DETAIL = { tool: 'sharpen_fine', args: { view_id: IMG } };

/** A nebula, starless: one even sky, less grain, more larger detail, then colour and tone to their goals, fine detail, and a last check that repairs what the later steps moved. Colour goes first: it moves the strongest channel, while tone scales the three alike. */
const towards = colour => [
  ...['even_sky', 'calm_noise'].map(tool => ({ tool, args: { view_id: IMG } })), { tool: 'raise_detail', args: { view_id: IMG, look: LOOK } },
  { tool: colour, args: { view_id: IMG } }, { tool: 'settle_tone', args: { view_id: IMG, look: LOOK } }, FINE_DETAIL, { tool: 'check_finish', args: { view_id: IMG, look: LOOK } },
];
/** Stars: how bright they become follows from the star layer, so they go on as they are; bright cores (of a galaxy, of the Milky Way) stay protected. */
const OWN_STARS = [
  { tool: 'curve_stars', args: { view_id: STARS, picture_id: IMG } }, { tool: 'check_star_layer_integrity', args: { view_id: STARS } },
  { tool: 'star_protected_blend', args: { target_id: IMG, stars_id: STARS, strength: 1, core_threshold_low: 0.55, core_threshold_high: 0.75, reduction: 1 } },
];

/** The same for a galaxy, a little smaller, so that they do not compete with it. The old star steps left them small too, but white, and M31 without its faint ones. */
const SMALL_STARS = OWN_STARS.map(s => (s.tool === 'star_protected_blend' ? { ...s, args: { ...s.args, reduction: 1.15 } } : s));

/** The same for nebulae: over bright gas too the star goes on in full. Its curve (star-curve.mjs) has held it back there already; dimmed a second time, 19 of 49 stars over the bright gas of the Crescent were nearly gone (2026-12-28). */
const STARS_IN_GAS = OWN_STARS.map(s => (s.tool === 'star_protected_blend' ? { ...s, args: { target_id: IMG, stars_id: STARS, strength: 1, core_threshold_low: 1.01, core_threshold_high: 1.02, min_strength_fraction: 1, reduction: 1 } } : s));

/** `first`: the stretch whose picture is A, see firstStretch for galaxies. `level`: the step sets the brightness, see finishAfter. `measured`: works towards goals. An HOO picture gets its RGB stars afterwards. */
export const FIXED_FINISHES = {
  galaxy: { kind: 'galaxy', first: 'ghs-bold', steps: [
    { tool: 'masked_galaxy_finish', args: { view_id: IMG, core_lo: 0.5, disc_lo: 0.24, disc_hi: 0.36, lhe: [[80, 0.34, 1.9], [180, 0.12, 1.5]], core_saturation: 0.5, satellite_saturation: 0.5 } },   // companions like the core: at 0.3 M32 turned grey, at 1 yellower than the core, which it is not in the raw data
    { sky: SKY, level: true },
    { tool: 'run_nxt', args: { view_id: IMG, denoise: 0.3, detail: 0.15 } },
    curve(IMG, [[0, 0], [0.3, 0.3], [0.6, 0.6], [0.85, 0.85], [1, 0.92]]),
    { ground: GROUND },
    { tool: 'settle_colour', args: { view_id: IMG } },
    { tool: 'raise_core', args: { view_id: IMG } },   // only where the raw data show a core far above the disc, see finishFor
    FINE_DETAIL,
    ...SMALL_STARS,
  ] },
  reflection: { kind: 'reflection nebula', first: 'ghs-middle', measured: true, steps: [...towards('settle_colour'), ...STARS_IN_GAS] },
  milkyWay: { kind: 'Milky Way field', first: 'ghs-middle', measured: true, steps: [
    { tool: 'calm_noise', args: { view_id: IMG } }, { tool: 'raise_detail', args: { view_id: IMG, look: LOOK } }, { tool: 'settle_tone', args: { view_id: IMG, look: LOOK }, level: true }, { tool: 'settle_field_colour', args: { view_id: IMG } }, FINE_DETAIL, { tool: 'check_finish', args: { view_id: IMG, look: LOOK } }, ...OWN_STARS] },   // its own curve sets the brightness (field-stretch.mjs), settle_tone only where another stretch came before; colour last, over the brightness as it ends up
  cluster: { kind: 'star cluster', first: 'ghs-middle', measured: true, steps: [{ tool: 'even_cluster_sky', args: { view_id: IMG } }, ...OWN_STARS] },   // the stars are the picture
  emission: { kind: 'emission', first: 'ghs-middle', measured: true, steps: [...towards('settle_colour'), ...STARS_IN_GAS] },
  remnant: { kind: 'remnant', first: 'ghs-middle', measured: true, steps: [...towards('settle_red_teal'), ...STARS_IN_GAS] },
  hoo: { kind: 'hoo', first: 'ghs-bold', measured: true, steps: towards('settle_colour') },   // its bright parts are nearly white and stay further from the top (finishLevels), so the bold look is the full one
  hooRemnant: { kind: 'hoo remnant', first: 'ghs-middle', measured: true, steps: towards('settle_red_teal') },
};

const inLook = (steps, look) => steps.map(s => (s.args?.look === LOOK ? { ...s, args: { ...s.args, look } } : s));
/** The list as it runs after `stretch`: one worked out from the image has its brightness already, so the steps that set it are left out, and the goals are those of its look. */
export const finishAfter = (finish, stretch) => finish && { ...finish, steps: inLook(finish.steps.filter(s => !(LOOKS.includes(stretch) && s.level)), LOOKS.includes(stretch) ? stretch : 'ghs-middle') };

const isStarStep = s => Object.values(s.args || {}).includes(STARS);
const AGAIN = ['settle_tone', 'settle_colour', 'settle_field_colour', 'raise_core', 'settle_red_teal', 'check_finish'];
/** What a bolder copy of a finished starless picture still needs: the steps that work towards goals, now those of the bold look, then the stars. */
export const bolderSteps = finish => ({ kind: `${finish.kind} stars`, measured: finish.measured, steps: finish.steps.filter(s => AGAIN.includes(s.tool) || isStarStep(s)).map(s => (s.args.look ? { ...s, args: { ...s.args, look: 'ghs-bold' } } : s)) });

/** What a picture has behind it once the list ran, for the tools that refuse a second time: tool and settings of each step, without the star steps and what failed. */
export const doneSteps = (finish, failed = []) => finish.steps.filter(s => s.tool && !isStarStep(s) && !failed.includes(s.tool)).map(({ tool, args: { view_id, ...args } }) => ({ tool, args }));

/** For a stretch the preparation gave no stars yet. */
export const STARS_ONLY = { kind: 'stars', steps: [
  { tool: 'stretch_stars', args: { view_id: STARS } },
  { tool: 'check_star_layer_integrity', args: { view_id: STARS } },
  { tool: 'star_protected_blend', args: { target_id: IMG, stars_id: STARS } },
] };

/** The list for a target, or null: such a picture is only stretched. */
export const finishFor = brief => { const f = FIXED_FINISHES[kindOf(brief)]; return !f ? null : coreFar(brief) ? f : { ...f, steps: f.steps.filter(s => s.tool !== 'raise_core') }; };

/** The channels a run has but does not use, for the name of its pictures. */
export const unusedChannels = (brief, channels) => ['L', 'Ha'].filter(c => channels[c] && !brief.dataDescription?.narrowband && !(c === 'Ha' && brief._haMixed?.used));

/** The list for picture B of a run with an agent, or null. A colour picture needs the run's linear star layer; an HOO picture gets its stars afterwards. */
export function pictureBFinish(brief) { return brief?.dataDescription?.starless || brief?._tournament?.starsFile ? finishFor(brief) : null; }

/** What such a picture is called: its stretch (or `as`), and what is missing in it. `result` is runFixedFinish's. */
export function finishName(stretch, { finished = true, as = null, unused = [], starless = false, result }) {
  return `${as ?? `${finished ? 'fixed finish' : 'stretched only'} (${stretch})`}${unused.map(c => `, ${c} not used`).join('')}${!starless && !result.starsBlended ? ', no stars' : ''}${result.failed.length ? `, failed: ${result.failed.join(', ')}` : ''}`;
}

/** The stretch to show first: the list's own (for a galaxy the raw data decide, once the preparation has measured them), else `before`, or the one the target's profile names. */
export function firstStretch(brief, before = null) {
  const r = defaultRecipeFor(brief?.processingProfile?.stretch), finish = finishFor(brief); if (finish) return finish.kind === 'galaxy' && coreFar(brief) ? 'ghs-middle' : finish.first;
  return before ?? (r === 'ghs3' ? 'ghs-middle' : r);
}

/** Levels that move the sky from `sky` to `target`; null when it is there already, or was not measured. */
export function skyStep(sky, target = SKY) {
  if (!(sky > 0) || Math.abs(sky - target) <= 0.003) return null;
  if (sky > target) return { shadows: +((sky - target) / (1 - target)).toFixed(4) };
  return { midtones: +(sky * (target - 1) / (2 * sky * target - target - sky)).toFixed(4) };
}

/**
 * The curve that takes the sky of a galaxy from `sky` down to `target` under an unchanged disc: from 0.12 above the sky on it is as bright as before, or a touch brighter. So the outermost arms stand out more.
 * The black point would take as much from them as from the sky. null when the sky is dark enough, or was not measured.
 */
export function groundCurve(sky, target = GROUND) {
  if (!(sky > target + 0.003)) return null;
  const drop = sky - target, lift = Math.min(0.012, drop / 2), up = sky + 0.12, r = v => +v.toFixed(4);
  return [[0, 0], [sky, target], [sky + 0.05, sky + 0.05 - 0.45 * drop], [up, up + lift], ...[[0.4, 0.4 + lift], [0.7, 0.7 + 0.6 * lift]].filter(([x]) => x > up + 0.05), [1, 1]].map(([x, y]) => [r(x), r(y)]);
}

const ORDER = ['ghs-middle', 'ghs-bold', 'ghs-calm', 'seti', 'mas', 'ghs3'];
/** The stretches in the order they are shown: the one that suits the target, then a fixed order. */
export const orderStretches = (names, first) => [first, ...ORDER.filter(n => n !== first)].filter(n => names.includes(n));

const DEFAULT_OPS = { open: openXisfAs, close: closeImage, sky: async (ctx, id) => (await measureBackgroundFloor(ctx, id))?.bgLevel };
const refused = text => /REFUSED|refused|BLOCKED|FAILED|^ERROR/.test(String(text || '').slice(0, 80));

/**
 * Runs a list on the stretched starless `view`. A step that refuses or breaks is named in `failed` and left out; the star steps
 * stop at the first that does. `starsFile` is the linear star layer. `onStarless` is called once, when only star steps are left. `off`: what check_finish still found off its goals.
 */
export async function runFixedFinish(ctx, { finish, brief, store, view, starsFile = null, onStarless = async () => {}, tools = TOOL_CATALOG, ops = DEFAULT_OPS, log = () => {} }) {
  const own = { ...brief, _starIntegrity: {}, _starsBlended: {}, _starsCurved: {}, _starsLinear: starsFile }, starView = `${view}_stars`, names = { [IMG]: view, [STARS]: starView }, failed = [];
  const hasStars = !!starsFile && fs.existsSync(starsFile) && finish.steps.some(isStarStep); let starsOk = hasStars, starsBlended = false, handedOut = false;
  const step = async (tool, args) => {
    let text; try { text = (await tools[tool].handler(ctx, store, own, args, 'giga_orchestrator'))?.text; } catch (e) { text = `ERROR: ${e.message}`; }
    log(`  [fixed finish] ${tool}: ${String(text || '').replace(/\s+/g, ' ').slice(0, 160)}`); if (refused(text)) failed.push(tool); return !refused(text);
  };
  if (hasStars) await ops.open(ctx, starsFile, starView);
  try {
    for (const s of finish.steps) {
      if ('sky' in s) { const lv = skyStep(await ops.sky(ctx, view), s.sky); if (lv) await step('adjust_levels', { view_id: view, ...lv }); continue; }
      if ('ground' in s) { const points = groundCurve(await ops.sky(ctx, view), s.ground); if (points) await step('run_curves', { view_id: view, channel: 'RGB', points }); continue; }
      if (isStarStep(s) && !handedOut) { handedOut = true; await onStarless(); }
      if (isStarStep(s) && !starsOk) continue;
      const ok = await step(s.tool, Object.fromEntries(Object.entries(s.args).map(([k, v]) => [k, names[v] ?? v])));
      if (isStarStep(s)) { starsOk = ok; if (ok && s.tool === 'star_protected_blend') starsBlended = true; }
    }
    if (!handedOut) await onStarless();
    return { sky: await ops.sky(ctx, view), failed, starsBlended, off: own._offGoals || [] };
  } finally { if (hasStars) await ops.close(ctx, starView); }
}
