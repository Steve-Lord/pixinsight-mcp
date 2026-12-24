// The main agent's instructions for changing one finished picture: a steer in the user's words (steer-agent.mjs), or a run started by hand
// from an earlier one (--base-run). What they share with the instructions of a whole run comes from tournament-agent.mjs, the limits from
// buildGateTable. The order of the steps and the star settings come from the user's steers of IC1805 and the Rosette (2026-12-15 to 12-18).
import { call, facts, KEPT_RED, KIND, limitList, list, ownWords, RULE } from './tournament-agent.mjs';

/** For every kind of target and data, not counting the user's own words. */
export const MAX_CHARS = 8000;

/** What this run is about: the view to work on, whether stars go back in at the end, whether the user judges it beside the start. */
function setting(brief, config) {
  const f = facts(brief, config), w = brief.warmStart || {}, words = String(w.intent || '').trim();
  return { ...f, view: w.view || 'starless', layers: (w.view || 'starless') !== 'rgb', blend: !f.starless, steer: !!brief.steer, from: w.from, words };
}

function task(brief, s, maxTurns) {
  const name = `**${brief.target.name}** (${s.cls.replace(/_/g, ' ')}, ${s.narrowband ? `${s.workflow} narrowband` : `${s.workflow} colour data`})`;
  return [
    `You change one finished deep-sky picture in PixInsight: ${name}. It is open${s.from ? `; the user knows it as picture ${s.from}` : ''}.`,
    s.words
      ? `The user looked at it and asks:\n\n${s.words.split('\n').map(l => `> ${l}`.trimEnd()).join('\n')}\n\nThese words go before everything else here. They may describe a problem instead of giving an order: then mend that problem, in the part of the frame they name.`
      : 'The user asked for nothing in particular. Find the one thing that holds this picture back most and mend that.',
    `${s.steer ? 'They lay your picture beside the one you began with and judge by eye. ' : ''}There are two ways to fail: a change nobody can see, and a picture that became different where nobody asked for it. So make each change plain to see in its place, and leave everything else alone.`,
    `You have ${maxTurns} turns. Earlier agents needed about 20.`,
  ].join('\n\n');
}

/** The order that works. A curve after the sky was levelled brought the tint at the edges back (IC1805, steers D and E). */
function steps(s) {
  const where = s.words ? 'at 1:1 where the words point' : 'at 1:1', part = s.has('region_mask');
  const views = s.layers
    ? `\`starless\` is the picture without its stars: every change of the object and the sky goes there. ${s.blend ? '`stars` is its star layer, already stretched. ' : ''}\`rgb\` is the picture as it is${s.blend ? ', with its stars' : ''}: leave it alone, it is there to compare with.`
    : '`rgb` is the picture. It has no stars. Make a copy of it first (`clone_image`), to compare with.';
  const lines = [
    `Look at \`rgb\` with \`save_and_show_preview\`, whole and ${where} (region "corner_tl", "corner_tr", "corner_bl", "corner_br", "center" or a rectangle). \`run_quality_gates\` on it shows which limits it breaks already.`,
    `Tone and colour on \`${s.view}\`: \`run_curves\`, \`adjust_levels\`. For the object alone: \`create_luminance_mask\` with \`range\` [just above the sky, its bright parts], because where the mask is grey the curve does only that part of its work${part ? '; for one part of the frame: \`region_mask\`; then' : ', then'} \`apply_mask\`, the curve, \`remove_mask\`.`,
    `The sky, where it needs something, comes after the last curve: a curve after it brings a tint at the edges back.${s.has('level_coverage') ? ' A darker, noisier or tinted band or wedge, where fewer frames overlap: `level_coverage`; never give it a mask with curves of its own, whose edge shows as a line across the sky.' : ''} A colour cast over the whole sky: \`run_background_neutralization\`.${s.has('crop_edges') ? ` A thin strip at the side of the frame: \`crop_edges\`${s.layers && s.blend ? ', on `starless` and on `stars` by the same amounts' : ''}. Crop nothing else.` : ''}`,
    `Look at \`${s.view}\` in the same places as in step 1. Where a change does not show, or shows too much, go back to step 2, and do step 3 again after it. Then save (\`save_variant\`).`,
    s.blend && `The stars go back in: \`check_star_layer_integrity\` on \`stars\`, then ${call('star_protected_blend', { target_id: 'starless', stars_id: 'stars', strength: 1, reduction: 1 })}. With these numbers they come out as they were. Smaller or fainter stars: strength below 1, reduction 1.3 to 2; brighter ones: strength up to 1.3; \`check_star_quality\` on \`rgb\` and on your picture says how much smaller they became. From here on change nothing else: to correct the object or the sky, load the version saved before the stars and blend again.`,
  ].filter(Boolean);
  return `${views}\n\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`;
}

function limits(brief, s) {
  return limitList(brief, s, s.steer
    ? '`finish` refuses nothing here, because the user judges your picture by eye. But these limits mark real faults. One that the picture kept before and breaks now is damage your change did: mend it. One that it broke from the start is not your task, unless the user asks for it.'
    : '`finish` refuses a picture that breaks one of these. `run_quality_gates` measures them all without finishing.');
}

function rules(s) {
  return list([
    'The picture has its stretch, its detail, its colours and its noise reduction. Do none of them a second time over the whole picture: it turns crunchy, blotchy or plastic. Do not build it again from its channels.',
    s.words && 'Numbers in the words: "from 0.23 to 0.29" is the point [0.23, 0.29] of a curve. Measure before and after what a tool can measure: the median and the brightest value (`get_image_stats`), the colour strength (`check_saturation`), the sky (`check_background_floor`).',
    RULE.bright, RULE.copies,
    s.blend ? null : `The picture has no stars and stays that way${s.starsLater ? ': the run puts the RGB stars afterwards on what you finish, as they were. You cannot fulfil a wish about the stars: say so in \`remaining_flaws\`' : ''}. Never crop or resample it.`,
    RULE.refused, RULE.alone, RULE.memory,
  ]);
}

function target(s) {
  return list([
    KIND[s.cls] || KIND.mixed_field,
    s.cls === 'emission_nebula' && !s.narrowband && KEPT_RED,
    s.narrowband && 'False colours: change them by hue with `sho_hue_saturation`. The stretched mono channels are open too, to look at.',
  ]);
}

function ending(s) {
  return [
    `${s.blend ? 'Save the picture with its stars' : 'Save the picture'}. The \`notes\` of this last \`save_variant\` are one plain sentence for the user: what is different now. They read it beside the picture.`,
    `One more look at it, whole and at 1:1${s.words ? ', once for each thing the user asked for' : ''}, and \`run_quality_gates\`.`,
    "`finish` with that version's id and the view. In `rationale` begin with the flaws you see in the picture, then say what you changed, in measurements and not in praise.",
    `Put into \`remaining_flaws\`, in plain words, what is still wrong${s.words ? ', each wish you could not fulfil, and each number you could not measure. Do not hide a wish you could not fulfil behind a token change' : ''}.`,
  ].map((l, i) => `${i + 1}. ${l}`).join('\n');
}

/**
 * brief.warmStart: { baseRun, intent (the user's words), from (what they call the picture), view (where to work) }; brief.steer: the user judges it.
 * @param {string} o.taste the user's taste.md
 * @param {string[]} o.notes their earlier choices in words (selectExamples)
 * @param {number} o.maxTurns the turns this run really has
 */
export function buildTouchUpPrompt(brief, config, { taste = '', notes = [], maxTurns } = {}) {
  const s = setting(brief, config), own = ownWords(taste);
  const likes = own && `What they like in general, in their own words:\n\n${own}`, chose = notes.length ? `What they chose in earlier runs, newest first:\n${list(notes)}` : '';
  const parts = [['The task', task(brief, s, maxTurns)], ['How to go about it', steps(s)], ['Limits', limits(brief, s)], ['How you work', rules(s)], ['This target', target(s)],
    ["The user's taste", [likes, chose].filter(Boolean).join('\n\n')], ['The end', ending(s)]];
  return `${parts.filter(([, text]) => text).map(([title, text]) => `## ${title}\n\n${text}`).join('\n\n')}\n`;
}
