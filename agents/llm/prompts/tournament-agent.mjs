// The main agent's instructions in a tournament: short, one value per limit, only tools the agent has. Each number has one home:
// the steps come from FIXED_FINISHES (the finish without AI), the limits from buildGateTable (what `finish` checks), the counts
// from the brief. For changing a finished picture (a steer, --base-run) there is touch-up-agent.mjs, which takes its shared parts from here.
// The older instructions (giga-orchestrator.mjs) are left for decisionMode "gates" and a starless picture from colour data.
// Where each of their rules went: docs/superpowers/specs/2026-12-22-giga-run-design.md, Results.
import { buildGateTable } from '../gate-contract.mjs';
import { finishAfter, finishFor, SKY } from '../fixed-finish.mjs';
import { bracketOf, mixesWithB, finishBar } from '../tournament.mjs';
import { buildToolSet, ONCE_ON_B } from '../tools.mjs';
import { MASKED_NXT_MAX, maskedGalaxyEnabled } from '../../ops/galaxy-finish.mjs';

/** For every kind of target and data, not counting the user's own words. */
export const MAX_CHARS = 12000;

const show = v => (typeof v === 'string' ? JSON.stringify(v) : Array.isArray(v) ? JSON.stringify(v) : String(v));
export const call = (tool, args = {}) => `\`${tool}\`${Object.keys(args).length ? ` {${Object.entries(args).map(([k, v]) => `${k}: ${show(v)}`).join(', ')}}` : ''}`;
export const list = lines => lines.filter(Boolean).map(l => `- ${l}`).join('\n');
const round = (v, n) => +v.toFixed(n);

/** What the brief says about the data, in the words the parts below need. */
export function facts(brief, config) {
  const dd = brief.dataDescription || {}, ch = dd.channels || {}, cls = String(brief.target?.classification || ''), own = new Set(buildToolSet('giga_orchestrator', [], { brief }).definitions.map(d => d.name));
  return {
    cls, ch, narrowband: !!dd.narrowband, starless: !!dd.starless, workflow: dd.workflow, starsLater: !!dd.starless && !!config?.files?.stars,
    clusters: cls.startsWith('star_cluster'), has: tool => own.has(tool), t: brief._tournament?.winner ? brief._tournament : null, B: brief._tournament?.winner ? brief._tournament.pictureB || null : null, bar: finishBar(brief), profile: brief.processingProfile || {},
  };
}

// ---- 1. The task ----
/** The name a stretch goes by: for the GHS round the variant that won it. */
const stretchName = (t, recipe) => t?.candidates?.[recipe]?.applied?.variant || recipe;
const THIRD = { between: 'lies halfway between A and the winning stretch with nothing done to it', bolder: 'is a bolder version of A', gentler: 'is a gentler version of A' };
/** The critic's first reason, cut at a word when it is long. */
const reason = v => { const r = String(v.reasons?.[0] || '').trim(); return r.length > 200 ? `${r.slice(0, 200).replace(/\s+\S*$/, '')} …` : r; };

function task(brief, f, maxTurns) {
  const { t } = f, name = `**${brief.target.name}** (${f.cls.replace(/_/g, ' ')}, ${f.narrowband ? `${f.workflow} narrowband` : `${f.workflow} colour data`})`;
  const lines = [`You finish one deep-sky picture in PixInsight: ${name}. Preparation is done: gradient, colour, sharpening, a first noise reduction, the stars taken out, the stretch. The first message lists what is open.`];
  if (t) {
    const won = stretchName(t, t.winner), said = (t.verdicts || []).filter(v => v.winner === t.winner && reason(v)).map(v => `against ${stretchName(t, v.a === t.winner ? v.b : v.a)}: ${reason(v)}`);
    lines.push(t.ranking?.length > 1
      ? `Preparation stretched the picture ${t.ranking.length} ways and a critic compared them side by side. **${won}** won${said.length ? ` (${said.join(' / ')})` : ''}. Your picture holds that stretch.`
      : `Preparation could use one stretch only, **${won}**. Your picture holds it.`);
    const which = bracketOf(brief), C = `**C** ${which === 'between' && mixesWithB(brief) ? 'lies halfway between A and B' : THIRD[which]}.`;
    lines.push(f.B
      ? `The user chooses between three pictures. **B** exists already: this stretch, finished with the fixed steps below. It costs the user nothing. **A** is yours. ${C} Your picture begins as B without its stars, so what you do has to make it better than B; \`finish\` sends it back when it is not.`
      : `The user chooses between three pictures. **A** is yours. **B** is ${t.runnerUp ? `the runner-up stretch (${stretchName(t, t.runnerUp)})` : 'the same stretch'}, with nothing done to it: it costs the user nothing. ${C} So A is worth your work only where it is better than B: look at the picture, decide what it needs, and do that.`);
    if (f.B) lines.push(`Begin with a look at finished B (the first message says where it is), the whole and at 1:1. Name the two or three things that hold it back most, against the user's taste and what this target can show, and mend those. Leave alone what is good in B.`);
  } else lines.push('There was no contest of stretches in this run (preparation had to fall back to one stretch), so yours is the only picture and nothing is compared with it at the end.');
  lines.push('There are two ways to fail: a picture that looks processed (crunchy, haloed, garish, plastic), and a timid one that hides what these data hold.');
  lines.push(`You have ${maxTurns} turns. Earlier agents needed 25 to 65.`);
  return lines.join('\n\n');
}

// ---- 2. The user's taste ----
/** taste.md without its title. */
export const ownWords = text => String(text || '').replace(/^\s*#[^\n]*\n/, '').trim();
function taste(brief, words, notes) {
  const own = ownWords(words), asked = String(brief.aestheticIntent?.referenceNotes || '').trim();
  const parts = [
    own && `Their own words. Within the limits below, they go before every other rule here:\n\n${own}`,
    asked && `For this run they ask: ${asked}`,
    notes.length && `What they chose in earlier runs, newest first:\n${list(notes)}`,
  ].filter(Boolean);
  return parts.join('\n\n');
}

// ---- 3. The fixed steps ----
const STAR_STEPS = [['stretch_stars', {}], ['check_star_layer_integrity', {}], ['star_protected_blend', {}]].map(([tool, args]) => ({ tool, args: { stars_id: 'STARS', ...args } }));
const OWN_VIEWS = new Set(['IMG', 'STARS']);

const skyText = target => `Sky to ${target}: measure it with \`check_background_floor\`. Above: \`adjust_levels\` with shadows = (sky - ${target}) / ${round(1 - target, 4)}. Below: midtones = ${round(1 - target, 4)} x sky / (${target} + ${round(1 - 2 * target, 4)} x sky). Within 0.003: leave it.`;

/** The numbers of groundCurve, for the agent to work out. */
const groundText = g => `Sky down to ${g} under an unchanged galaxy, when \`check_background_floor\` finds it higher: \`run_curves\` on RGB, with s the sky and d = s - ${g}, through (s, ${g}), (s + 0.05, s + 0.05 - 0.45 d), (s + 0.12, s + 0.13), (0.4, 0.41), (0.7, 0.707). The black point would dim the outer arms as well.`;

/** One step in words: the tool with its settings, without the names of the views. */
function stepText(s) {
  if ('sky' in s) return skyText(s.sky);
  if ('ground' in s) return groundText(s.ground);
  const args = Object.fromEntries(Object.entries(s.args || {}).filter(([, v]) => !OWN_VIEWS.has(v)));
  return `${call(s.tool, args)}${onStars(s) && s.tool !== 'star_protected_blend' ? ' on the star layer' : ''}`;
}

/** A step in picture B, told as something that was done: an order here was followed a second time (Rosette run c6b03385). */
function doneText(s, again) {
  if ('sky' in s) return `sky brought to ${s.sky}${again ? ' again' : ''}`;
  if ('ground' in s) return `sky then taken down to ${s.ground} under an unchanged galaxy, by a curve`;
  return stepText(s);
}

/** The fixed steps for this target as the agent can do them, or null when there is no list for its kind. */
export function describeSteps(brief, config = {}) { const parts = stepParts(brief, config); return parts && [...parts.object, ...parts.stars]; }

const onStars = s => Object.values(s.args || {}).includes('STARS');
/** The same in two parts: what is done to the object, and what is done with the stars after it. */
function stepParts(brief, config) {
  const f = facts(brief, config), finish = finishAfter(finishFor(brief), f.t && stretchName(f.t, f.t.winner)); if (!finish) return null;
  const own = finish.steps.some(onStars);
  const todo = [...finish.steps, ...(own || f.starless ? [] : STAR_STEPS)].filter(s => !s.tool || f.has(s.tool)), firstSky = todo.find(s => 'sky' in s);
  const say = s => ('sky' in s && s !== firstSky ? `The sky to ${s.sky} again.` : stepText(s));
  return { object: todo.filter(s => !onStars(s)).map(say), done: todo.filter(s => !onStars(s)).map(s => doneText(s, 'sky' in s && s !== firstSky)), stars: todo.filter(onStars).map(say), tools: todo.filter(s => !onStars(s)).map(s => s.tool).filter(Boolean), sky: !!firstSky, ground: todo.find(s => 'ground' in s)?.ground, measured: !!finish.measured };
}

const FINE_TEXT = f => f.has('sharpen_fine') && 'Last on the object, once: `sharpen_fine`. It works its strength out from the picture.';
/** Where no list was tested: the order that works, with settings that did well on single targets. */
function order(f) {
  const curve = points => call('run_curves', { channel: 'RGB', points }), stars = f.starless ? [] : [`Stars last, with the tools' own settings: ${STAR_STEPS.map(s => `\`${s.tool}\``).join(', ')}.`];
  if (f.narrowband) return [
    `Colours: your picture holds a first palette. For another one build it again from the mono channels with ${f.ch.S ? `${call('sho_combine', { palette: 'foraxx' })} or ${call('sho_combine', { palette: 'sho' })} followed by ${call('sho_hue_shift', { strength: 0.9 })}, which turns the green of Ha to gold` : call('sho_combine', { palette: 'hoo', hoo_o_weight: 0.65 })}.`,
    `Contrast, with room left at the top: ${curve([[0, 0], [0.12, 0.075], [0.26, 0.4], [0.45, 0.72], [1, 0.97]])}.`,
    f.ch.S && `Colour by hue: ${call('sho_hue_saturation', { gold: 0.3, red: 0.15, green: -0.45, cyan: 0.1, blue: 0.1 })}.`,
    f.has('shell_detail_enhance') && `Detail: ${call('shell_detail_enhance', { medium_amount: 0.6, large_amount: 0.4 })}.`,
    `Grain: ${call('run_nxt', { denoise: 0.35, detail: 0.1 })}, once.`,
    `Colour blotches at 1:1: ${call('chroma_smooth', { sigma: 8 })}.`,
    'A neutral sky after everything that moves colour: `neutralize_palette_background`.', FINE_TEXT(f), ...stars,
  ].filter(Boolean);
  return [
    `Sky and tone: a dark grey sky, not a black one (\`check_background_floor\`, \`adjust_levels\`), then one curve with \`run_curves\` that sets the object off from it.`,
    f.clusters || !f.has('shell_detail_enhance') ? null : `Detail where the object has structure: ${call('shell_detail_enhance', { medium_amount: 1, large_amount: 0.5 })}. Leave smooth parts smooth.`,
    'Colour: one gentle curve with `run_curves` on channel S.',
    `Grain: ${call('run_nxt', { denoise: 0.3, detail: 0.1 })}, once, before the stars.`, FINE_TEXT(f), ...stars,
  ].filter(Boolean);
}

const TWO_VERSIONS = 'Of a step that matters make at most two versions, both meant as the final one, save both, compare them, and go on with the better one.';

/** The steps that work towards goals (tools/measured.mjs), for the agent. */
const towards = f => !f.has('settle_tone') ? 'Of a star cluster only the sky and the stars have steps of their own: `even_cluster_sky` makes the sky one level, once, and `curve_stars` finds from the star layer how bright its stars become and holds the faint ones back.' : `${['settle_tone', 'settle_colour', 'settle_field_colour', 'settle_red_teal', 'check_finish'].filter(f.has).map(t => `\`${t}\``).join(', ').replace(/, ([^,]*)$/, ' and $1')} measure the picture and bring brightness and colour to what the raw data of this target call for. They may run again: \`check_finish\` last, after anything that moved tone or colour. A brightness or colour you chose on purpose they take back.`;

/** The same for a galaxy: its colours have a goal, and a core far above its disc. */
const COLOURS = f => '`settle_colour` measures the picture, takes out a broad green or pink cast and brings the colours of the galaxy to a strength that looks real. It may run again, after anything that moved colour. Colours you made stronger on purpose it takes back.' + (f.has('raise_core') ? ' `raise_core` lifts a core that the stretch pressed flat up to a bright centre, and leaves one that is bright enough alone.' : '');

/** With picture B: what was done to the picture, what is left, and how to do a step differently. */
function stepsAfterB(brief, config, f) {
  const { done, stars, tools, sky: setsSky, ground, measured } = stepParts(brief, config), { failed: broken, sky, off = [] } = f.B, failed = broken.filter(t => tools.includes(t)), once = [...new Set(tools)].filter(t => ONCE_ON_B.includes(t) && t !== 'run_curves' && !failed.includes(t));
  return [
    `Your picture has been through these steps, in this order${failed.length ? `, except ${failed.map(t => `\`${t}\``).join(', ')}, which failed` : ''}. ${measured ? 'Their goals were worked out from the raw data of this target, not from earlier pictures.' : 'They come from the pictures of this kind that the user picked.'} This is the record of what was done, not a list of things to do:`, list(done),
    setsSky && Number.isFinite(sky) && Math.abs(sky - SKY) > 0.01 && `After them the sky stands at ${round(sky, 3)}: the contrast curve darkened it. That belongs to the look of B and is no mistake: do not bring it back to ${SKY} for the number's sake.`,
    `Done twice, these steps give crunchy detail, blotches and colours too strong to look real. On your picture and its copies ${[...once.map(t => `\`${t}\``), ...(measured ? [] : ['the curves above'])].join(', ').replace(/, ([^,]*)$/, ' and $1')} are refused.`,
    measured && `${towards(f)}${off.length ? ` In B still off its goal: ${off.map(o => `${o.what} at ${round(o.is, 3)}, wanted ${round(o.wanted, 3)}`).join('; ')}.` : ''}`,
    !measured && tools.includes('settle_colour') && COLOURS(f),
    ...(stars.length ? ['The stars are left. They come last; in B they were done like this:', stars.map((l, i) => `${i + 1}. ${l}`).join('\n')] : []),
    `A small correction goes on top of your picture: another curve, or a tool that is not in the record. To do one of these steps differently, copy the untouched stretch (the view whose name ends in \`_stretch\`) and do them all there, each once, in this order, with your change${f.starless ? '' : ', before the stars'}. ${setsSky ? skyText(SKY) : ground ? 'The stretch set the brightness.' : `The stretch ${measured && f.has('settle_tone') ? 'and `settle_tone` set' : 'set'} the brightness, the sky included: leave the sky where it is.`}${ground ? ` ${groundText(ground)}` : ''} ${TWO_VERSIONS}`,
  ].filter(Boolean).join('\n\n');
}

function steps(brief, config, f) {
  if (f.B) return stepsAfterB(brief, config, f);
  const own = describeSteps(brief, config), lines = (own || order(f)).map((l, i) => `${i + 1}. ${l}`).join('\n');
  return `${own ? (finishFor(brief).measured ? 'The goals of these steps were worked out from the raw data of this target:' : 'These steps come from the pictures of this kind that the user picked:') : 'There is no tested list for this kind of target and data. This order works, with settings from single targets:'}\n\n${lines}\n\n`
    + `They are your starting point, not your task: follow them, look, and change what this picture needs. ${!own ? '' : finishFor(brief).measured ? `${towards(f)} ` : f.has('settle_colour') ? `${COLOURS(f)} ` : ''}${TWO_VERSIONS} ${f.has('even_cluster_sky') ? 'There is no other noise reduction.' : `The noise reduction comes once${own && finishFor(brief).measured ? '' : ', with that strength'}${f.starless ? '' : ', before the stars'}.`}`;
}

// ---- 4. Limits ----
const LIMIT_WORDS = {
  exposure: r => `median of the picture >= ${r.threshold}`,
  saturation: r => `saturation of the object (its 90th percentile) <= ${r.threshold}`,
  background_floor: r => r.predicateText.replace('floor', r.threshold),
  palette: r => `share of the object's pixels: ${r.threshold}`,
  l_usage: () => 'the L channel is in the picture',
};
/** What `finish` measures, after the sentence that says what comes of it: each limit with its number, then what is only advice. */
export function limitList(brief, f, head) {
  const rows = buildGateTable(brief).filter(r => r.gate !== 'aesthetic'), blocking = rows.filter(r => r.status === 'BLOCKING'), names = new Set(blocking.map(r => r.gate));
  const measuredBy = r => (/^[a-z_]+$/.test(r.tool) && f.has(r.tool) && r.gate !== 'l_usage' ? ` (\`${r.tool}\`)` : '');
  const advice = [...new Set(rows.filter(r => r.status === 'WARNING' && !names.has(r.gate)).map(r => r.gate))];
  return `${head}\n\n${list(blocking.map(r => `**${r.gate}**: ${(LIMIT_WORDS[r.gate] || (x => x.predicateText))(r)}${measuredBy(r)}`))}\n\n`
    + `Only advice, whatever a tool's report calls it: ${advice.join(', ')}. They say where the picture lies beside older ones. Never make a picture darker, flatter or paler only because of one of them.`;
}
const limits = (brief, f) => limitList(brief, f, '`finish` refuses a picture that breaks one of these. `run_quality_gates` measures them all without finishing.');

// ---- 5. How you work ----
/** Rules that hold for a whole run and for changing a finished picture. */
export const RULE = {
  copies: 'Try things on a copy (`clone_image`, a name that starts with a letter) and close copies you are done with (`close_image`); at most 12 windows can be open.',
  bright: 'Bright parts: when they get too bright, use a curve that is straight up to about 0.85 and ends a little below 1. It keeps their structure.',
  refused: 'When a tool refuses or lowers a setting, its answer says why and what to do instead. Repeating the call does not help.',
  alone: 'Nobody answers during the run. Never stop to ask: decide, go on, and write what you were unsure of into `remaining_flaws`.',
  memory: 'You do not need `recall_memory`: its notes come from an older way of working. Where they or a tool\'s description differ from this text, this text holds.',
};
function rules(f) {
  const end = f.starless ? '`begin_composition`, once two versions are saved' : `\`star_protected_blend\`${f.has('lrgb_combine') ? ' or `lrgb_combine`' : ''}, or \`begin_composition\` once two versions are saved`;
  return list([
    f.starless
      ? `Your picture has no stars and stays that way: ${f.starsLater ? 'the run adds the RGB stars to all three pictures afterwards' : 'the user wants it so, and it stays without stars'}. Never crop or resample it.`
      : 'Stars and object stay apart. Tone, colour, detail and noise reduction are done on the starless picture, never on a picture with its stars in it. The stars are blended in last. To change something after that, go back to the starless version and blend again.',
    `Save (\`save_variant\`) ${f.starless ? '' : 'the starless picture before the stars go in, '}each version worth keeping, and the final picture before \`finish\`, which exports the saved file.`,
    `\`finish\` works only in the end phase. It begins with ${end}. Almost every tool works in both.`,
    RULE.copies,
    'Look at the picture, not only at numbers: `save_and_show_preview` after each step that matters, the whole picture and with region "subject" at 1:1, where grain, halos and star shapes show.',
    f.starless ? null : 'Stars are small, coloured and bright enough to give the field life. Stars too dim: a brighter `stretch_stars`, never a lower core threshold in the blend. Too many of them: more reduction in the blend. If the blend burns a bright part (`scan_burnt_regions`), blend again with less; do not darken the result.',
    RULE.bright, RULE.refused, RULE.alone, RULE.memory,
  ]);
}

// ---- 6. This target and its data ----
export const KIND = {
  galaxy_spiral: 'A bright, full disc: arms and dust lanes that stand out, a warm yellowish bulge, bluer outer arms. The bulge keeps its colour and does not burn white.',
  galaxy_edge_on: 'The dust lane is the feature: dark, sharp, against a warm golden body. Show how far the disc and its glow reach.',
  galaxy_elliptical: 'A smooth, warm glow without edges. There is little detail to bring out; sharpening invents it.',
  galaxy_cluster: 'Many small galaxies: each must be visible, with its own colour (blue spirals, golden ellipticals), on a dark sky.',
  emission_nebula: 'Colour and filaments carry the picture. Bright shells look burnt long before they reach the limit, once their texture is gone: bring out texture, not brightness.',
  planetary_nebula: 'Inner structure and the faint outer halo are what makes this kind special. Lift the halo with a curve on the lowest tones so that it is clearly visible, and keep it to the end. Teal is the signal of OIII, not a colour cast.',
  reflection_nebula: 'Subtle blue light on dust. Keep the blue, keep the soft transitions; strong sharpening or noise reduction destroys them.',
  dark_nebula: 'The dark shape is the object. The sky around it must be bright enough to show it: do not press the lowest tones.',
  supernova_remnant: 'Faint filaments are the object, blue-green OIII against red Ha. Stars sit back behind them. Do not lift the haze between the filaments: it reads as fog.',
  milky_way: 'Star clouds and the dark lanes before them, over the whole frame; there is no empty sky and nothing to flatten. Lanes dark but not black, clouds in the calm warm white of starlight, no blotches where the clouds are faint.',
  mixed_field: 'No single object: let the brightest structure lead and keep the rest natural.',
};
const CLUSTER = 'The stars are the object: small, round, each with its own colour. The work is in the star layer; the starless picture is only the background.';
KIND.star_cluster_globular = `${CLUSTER} The core must show single stars, not a white ball.`;
KIND.star_cluster_open = `${CLUSTER} Keep nebulosity when there is some.`;

/** How strong the red was in the pictures the user kept. */
export const KEPT_RED = 'Too strong a red does not look real, even where the critic praises it. In the colour pictures of this kind that the user kept, the saturation of the object (`check_saturation`, its 90th percentile) is 0.5 to 0.65; one at 0.74 they turned down as "too saturated to look realistic".';

function target(brief, config, f) {
  const p = f.profile, weakL = p.tools?.LRGB?.use === 'avoid', galaxy = f.cls.startsWith('galaxy'), wish = config?.aesthetic?.colorSaturation, core = brief.sensorClippedCore, hdr = brief.hdrMergedCore;
  return list([
    KIND[f.cls] || KIND.mixed_field,
    wish && `The run's config asks for ${wish} colours.`,
    f.cls === 'emission_nebula' && !f.narrowband && KEPT_RED,
    galaxy && !f.narrowband && f.has('masked_galaxy_finish') && `\`masked_galaxy_finish\` does lanes, disc and colour in one call. To change them, run it again ${f.B ? 'on a copy of the untouched stretch' : 'on a fresh copy'} with other settings instead of adding tools on top${maskedGalaxyEnabled(brief) ? `; more saturation, curves through a mask and a second \`run_nxt\` (or one above ${MASKED_NXT_MAX}) are refused here` : ''}. A disc that turns lilac: \`trim_disc_hue\`.`,
    f.has('run_hdrmt') && (galaxy || f.cls === 'planetary_nebula') && 'More structure in a bright core: `run_hdrmt` only through a ring mask (`create_luminance_mask`, then `mask_ops` with donut), followed by `check_ringing`. Rings are its typical damage: undo it when they show.',
    f.narrowband && `False colours: \`FILTER_Ha\`${f.ch.S ? ', `FILTER_S`' : ''} and \`FILTER_O\` are open as stretched mono pictures without stars. Colour is a choice, not a measurement, but the sky is neutral. \`suggest_narrowband_balance\` proposes how much to raise the weaker channels. OIII makes the blue parts and is the weakest: its grain shows as colour blotches at 1:1.${f.has('lrgb_combine') ? ' If the palette softens the structure: `lrgb_combine` with `FILTER_Ha` as L, lightness 0.5 at most.' : ''}`,
    f.narrowband && (p.faint_halo?.lift === false ? 'The faint haze around the object: `compress_outer_haze` instead of lifting it.' : 'If the faint outer nebula got lost in the curve, `lift_faint_halo` and then `body_edge_contrast` bring it back as a soft cloud. Check at 1:1 that it is cloud and not grain.'),
    f.ch.Ha && brief._haMixed?.used && 'Ha is in the picture: it went into the red before the stretch.',
    f.ch.Ha && !f.narrowband && f.has('ha_inject_red') && `Ha is open as \`FILTER_Ha\`. Put it in through a mask of the object, or it reddens the sky: \`create_luminance_mask\` {clip_low: 0.06, blur: 5}, \`apply_mask\`, ${call('ha_inject_red', { strength: 0.35 })}, ${call('ha_inject_luminance', { strength: 0.25 })}, \`remove_mask\`. Do it before detail and colour.`,
    f.cls === 'planetary_nebula' && f.has('dynamic_narrowband_blend') && f.ch.Ha && !f.narrowband && 'Teal and red apart, in one step instead of the two Ha tools: `extract_pseudo_oiii` takes OIII out of the blue channel, `dynamic_narrowband_blend` puts it in together with Ha.',
    f.ch.L && !f.narrowband && `L is open as \`FILTER_L\`, stretched, without stars; the faintest structure is in it. Bring it in once, early: ${weakL ? '' : 'where its median is at most twice that of the colour picture with `lrgb_combine`, else '}with ${call('inject_luminance', { weight: galaxy ? 0.2 : 0.25 })}. If the colours get too strong, repeat it with less instead of taking colour out afterwards.`,
    p.ifn && f.has('lift_dust') && `The faint dust around the object belongs to the picture: visible but quiet, brown and not grey. First take out green (\`run_scnr\`, dust has none), then ${f.has('inject_l_ifn') ? '`inject_l_ifn` and ' : ''}\`lift_dust\` through a mask that leaves the object out, then \`run_nxt\`, because the lift brings out grain. \`measure_dust_coverage\` shows whether it holds.`,
    f.has('masked_ha_lift') && 'If the faint red outskirts drown in the sky: `masked_ha_lift` as the last step of tone, with no curve after it.',
    f.has('run_gradient_correction') && (f.narrowband
      ? 'If the sky still runs from one colour or brightness to another (`measure_color_gradient`): `run_gradient_correction` on the channel, then build the palette again.'
      : 'If the sky still runs from one colour or brightness to another (`measure_color_gradient`): `run_gradient_correction` on your picture, before anything else. Keep it only when the corners come closer and the object loses nothing.'),
    core && `The core is saturated in the single frames (${core.largestBlobPx} px): there is no structure in it to find. Keep it coloured and soft at the edge, and spend no turns on its detail.`,
    hdr && !core && 'The bright core comes from short exposures merged in: it is not clipped, but smooth at 1:1. Keep it coloured, and do not sharpen it.',
  ]);
}

// ---- 7. The end ----
function ending(brief, f) {
  const { t } = f, max = brief.tournament?.maxFinishRejections ?? 2, comparisons = brief.tournament?.maxAgentComparisons ?? 6, bar = f.B ? 'B' : 'the quick finish of the same stretch', refuses = max > 0 && f.bar?.refuses;
  const parts = ['`run_quality_gates` on your picture, and one more look at 1:1.'];
  if (t) {
    if (comparisons > 0) parts.push(`${call('vision_aesthetic_critic', { phase: 'composition_critic', compare_with: 'baseline' })}: a critic who has not seen you work compares your picture side by side with ${bar} and names the flaws of both. With the id of a saved version instead of "baseline" it compares two of yours. You have ${comparisons} comparisons in all.`);
    const when = f.B ? 'When your picture is the same as B, or when the critic does not prefer it to B,' : 'When the critic clearly prefers the quick finish';
    parts.push(`Save, then \`finish\` with that version's id and the view. It checks the limits${f.bar?.checked ? ' and makes the same comparison' : ''}. ${refuses ? `${when} it refuses, at most ${max} times, and says why: mend that, save, finish again.` : 'What the critic says is only reported.'}`);
  } else parts.push("Save, then `finish` with that version's id and the view. It checks the limits.");
  parts.push('In `rationale` begin with the flaws you see in the picture, the critic\'s included, then say what you decided and what it cost, in measurements and not in praise. Put the flaws into `remaining_flaws` as well.');
  return `${parts.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nStop when another step would only make the picture different, not better${f.B ? ', but not before it is better than B' : ''}.`;
}

/**
 * @param {string} o.taste the user's taste.md
 * @param {string[]} o.notes their earlier choices in words (selectExamples)
 * @param {number} o.maxTurns the turns this run really has
 */
export function buildTournamentPrompt(brief, config, { taste: words = '', notes = [], maxTurns } = {}) {
  const f = facts(brief, config);
  const parts = [['The task', task(brief, f, maxTurns)], ["The user's taste", taste(brief, words, notes)], ['The fixed steps', steps(brief, config, f)], ['Limits', limits(brief, f)],
    ['How you work', rules(f)], ['This target and its data', target(brief, config, f)], ['The end', ending(brief, f)]];
  return `${parts.filter(([, text]) => text).map(([title, text]) => `## ${title}\n\n${text}`).join('\n\n')}\n`;
}
