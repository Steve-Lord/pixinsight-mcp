// The finishing steps of a nebula or galaxy that work towards a wanted result (agents/llm/finish-goals.mjs) and find out from the picture how strongly
// they have to act. Used by the fixed finish and by the agent alike; they take a goal, never an amount.
import { detailWanted, goalsFor, MOST_DETAIL, wantedLevels } from '../finish-goals.mjs';
import { LOOKS } from '../stretch-plan.mjs';
import { calmNoise } from '../../ops/calm-noise.mjs';
import { checkFinish, settleGases } from '../../ops/finish-check.mjs';
import { innerDetail, raiseDetail, widthOf } from '../../ops/larger-detail.mjs';
import { onPixels, pixelsOf } from '../../ops/pixels.mjs';
import { starCurve } from '../../ops/star-curve.mjs';
import { brightGoal, settleTone } from '../../ops/tone.mjs';
import { markStarsCurved, starsCurvedIn } from './shared.mjs';

const text = t => ({ type: 'text', text: t }), n = (v, d = 2) => (v == null ? '-' : v.toFixed(d)), LEVELS = ['sky', 'faint', 'middle', 'bright', 'brightest'], levels = l => LEVELS.map(k => n(l?.[k])).join(' / ');
/** Runs a tool that needs goals; without goals for the target it refuses, and what breaks is named. */
const guarded = (name, run) => async (ctx, _store, brief, input) => { const goals = goalsFor(brief, input.look); if (!goals) return text(`REFUSED: ${name}: these steps are made for hydrogen nebulae and supernova remnants, in colour or HOO, and for galaxies and reflection nebulae in colour.`); try { return text(await run(ctx, input, brief, goals)); } catch (e) { return text(`ERROR: ${name}: ${e.message}`); } };

/** The handlers; `parts` replaces the pixel work in tests. */
export function measuredHandlers(parts = {}) {
  const p = { onPixels, pixelsOf, calmNoise, innerDetail, widthOf, raiseDetail, settleTone, settleGases, checkFinish, starCurve, ...parts };
  return {
    calm_noise: guarded('calm_noise', async (ctx, { view_id }, _brief, { grain }) => {
      const r = await p.onPixels(ctx, view_id, img => p.calmNoise(img, { grain })); return `Grain of the sky in ${view_id}: ${n(r.before, 4)}, wanted ${grain} at most. ${r.share ? `${Math.round(100 * r.share)} % of the smoothed picture went in: ${n(r.after, 4)}.` : 'Nothing to do.'}`;
    }),
    raise_detail: guarded('raise_detail', async (ctx, { view_id, gain, look }, brief, { grain, levels }) => {
      const want = gain == null ? detailWanted(brief, look) : Math.max(0, Math.min(MOST_DETAIL, gain)), galaxy = levels === 'galaxy', r = await p.onPixels(ctx, view_id, img => { if (galaxy) brief._innerDetail = { ...brief._innerDetail, [view_id]: p.innerDetail(img) }; return p.raiseDetail(img, { gain: want, grain, ...(galaxy && { size: p.widthOf(img) }), ...(levels === 'reflection' && { alike: true }) }); }); return `Larger detail (10 and 50 px) of ${view_id}, where it stands clear of the grain: ${Math.round(100 * r.gain)} % more contrast, wanted ${Math.round(100 * want)} %${r.held ? '; held back, the object would have become grainy' : ''}.`;
    }),
    settle_tone: guarded('settle_tone', async (ctx, { view_id, look }, brief) => {
      const wanted = wantedLevels(brief, look), r = await p.onPixels(ctx, view_id, img => p.settleTone(img, wanted)); return `Levels of ${view_id} (${LEVELS.join(' / ')}): ${levels(r.before)}, wanted ${levels({ ...wanted, bright: brightGoal(r.before?.bright, wanted) })}. After ${r.rounds} curve${r.rounds === 1 ? '' : 's'}: ${levels(r.after)}.`;
    }),
    settle_colour: guarded('settle_colour', async (ctx, { view_id }, _brief, goals) => {
      if (goals.red) return 'REFUSED: settle_colour: this nebula shows two gases; settle_red_teal brings each to its own strength.';
      const { before, after, k, warm } = await p.onPixels(ctx, view_id, img => p.settleGases(img, goals)), one = (name, c) => (c ? `${name} ${n(c.strength)} at ${n(c.hue, 0)} degrees` : `no ${name}`);
      if (goals.mix) return `Green of ${view_id}: OIII with up to ${Math.round(100 * goals.mix)} % Ha, the brighter the Ha the more. The nebula has now ${one('red', after.red)}, ${one('teal', after.teal)}.`;
      if (goals.levels === 'galaxy') { const as = c => c.tint.map(v => n(Math.exp(v))).join(' / '); return !before ? `No object above the sky in ${view_id}: colour unchanged.` : `Colours of ${view_id}: its own colour (green and blue against red) ${as(before)} to ${as(after)}, how far its parts lie from it ${n(before.spread, 3)} to ${n(after.spread, 3)}${goals.own ? `; wanted ${as(goals.own)} and ${n(goals.own.spread, 3)}, from the raw data (${as(goals.raw)} and ${n(goals.raw.spread, 3)})` : '; left as they are, the raw data were not measured'}. No green above the mean of red and blue.`; }
      return before ? `Colour strength of ${view_id}: ${n(before.strength)} to ${n(after.strength)}, ${goals.colour == null ? 'its own (the raw data were not measured)' : `wanted ${n(goals.colour)} (raw data ${n(goals.raw)})`}; ${goals.levels ? 'hues' : `hue of the hydrogen ${n(before.hue, 1)} to ${n(after.hue, 1)} degrees`}${goals.levels ? ' left as they are' : goals.hue == null ? ', left as it is' : `, wanted ${n(goals.hue, 0)} or more`} (the palest colours x ${n(k)} at most, ${n(Math.min(warm, 1))} of the surplus blue out${warm > 1 ? `, ${n(12 * (warm - 1), 0)} % of the red into the green` : ''}).` : `No object above the sky in ${view_id}: colour unchanged.`;
    }),
    check_finish: guarded('check_finish', async (ctx, { view_id, look }, brief, goals) => {
      const r = await p.onPixels(ctx, view_id, img => p.checkFinish(img, goals, wantedLevels(brief, look), ...(brief._innerDetail?.[view_id] != null ? [undefined, { inner: brief._innerDetail[view_id] }] : []))); brief._offGoals = r.off; return `${view_id} measured against its goals${r.done.length ? `; ${r.done.join(' and ')} brought back once more` : ''}: ${r.off.length ? `off are ${r.off.map(o => `${o.what} ${n(o.is, o.what === 'grain' ? 4 : 3)} (wanted ${n(o.wanted, o.what === 'grain' ? 4 : 3)})`).join(', ')}` : 'everything within its limits'}. Levels ${levels(r.after)}, grain ${n(r.after?.grain, 4)}.`;
    }),
    curve_stars: guarded('curve_stars', async (ctx, { view_id, picture_id }, brief) => {
      if (starsCurvedIn(brief, view_id)) return `REFUSED: curve_stars: ${view_id} is stretched already.`;
      const picture = await p.pixelsOf(ctx, picture_id), r = await p.onPixels(ctx, view_id, img => p.starCurve(img, picture, ...(goalsFor(brief)?.levels === 'reflection' ? [{ grand: true }] : []))); markStarsCurved(brief, view_id, true);
      return `${r.stars} stars in ${view_id} stretched from their own levels: faint ones (${r.faint.toExponential(1)} in the linear layer) just above the sky, the brightest (${r.bright.toExponential(1)}) just below white, in their own colours.${r.cover == null ? '' : ` They cover ${n(100 * r.cover, 1)} % of the open sky${r.held ? '; the faint ones were held back for that' : ''}.`}`;
    }),
  };
}

const HANDLERS = measuredHandlers(), view = { type: 'string' }, LOOK = { type: 'string', enum: [...LOOKS], description: 'default ghs-middle' };
const tool = (name, description, properties = {}, needs = []) => ({ category: 'measured', definition: { name, description, input_schema: { type: 'object', properties: { view_id: view, ...properties }, required: ['view_id', ...needs] } }, handler: HANDLERS[name] });
export const MEASURED_TOOLS = {
  calm_noise: tool('calm_noise', 'Takes grain out of a STARLESS stretched nebula until the eye no longer sees any in its sky; a third of it always stays, so that gas does not look like wax. Measures the noise at every brightness; threads and edges stay. Once, before raise_detail.'),
  raise_detail: tool('raise_detail', 'More contrast in the larger detail (10 and 50 px) of a STARLESS nebula, only where it stands clear of the grain. Once, after calm_noise.', { gain: { type: 'number', description: '0.4 = 40 % more; default: as much as the stretch took' }, look: LOOK }),
  settle_tone: tool('settle_tone', 'Brings sky, body, bright and brightest parts of a STARLESS nebula to the levels wanted for its look, worked out from its raw data. Colours stay. Instead of curves of your own.', { look: LOOK }),
  settle_colour: tool('settle_colour', 'Brings a STARLESS nebula to the colour strength its raw data show, a little more vivid, and its hydrogen from crimson to orange-red; pink and blue parts keep their hue. In HOO: some Ha into the green: golden reds.'),
  check_finish: tool('check_finish', 'Last on the STARLESS nebula: measures it against its goals, brings tone and colour back once more where needed, and names what is still off.', { look: LOOK }),
  curve_stars: tool('curve_stars', 'Stretches the LINEAR star layer for a finished starless nebula: how bright the stars become follows from the layer itself, with their own colours, and faint ones never crowd the sky. Instead of stretch_stars; then check_star_layer_integrity and star_protected_blend with strength 1 and reduction 1.', { picture_id: { type: 'string', description: 'The finished STARLESS picture the stars are for' } }, ['picture_id']),
};
