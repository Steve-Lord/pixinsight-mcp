// The finishing steps of a nebula that work towards a wanted result (agents/llm/finish-goals.mjs) and find out from the picture how strongly
// they have to act. Used by the fixed finish and by the agent alike; they take a goal, never an amount.
import { coreFar, detailWanted, goalsFor, HYDROGEN_IN_FIELD, MOST_DETAIL, wantedLevels } from '../finish-goals.mjs';
import { LOOKS } from '../stretch-plan.mjs';
import { calmNoise } from '../../ops/calm-noise.mjs';
import { CORE, raiseCore } from '../../ops/core-rise.mjs';
import { checkFinish, settleGases } from '../../ops/finish-check.mjs';
import { raiseDetail } from '../../ops/larger-detail.mjs';
import { onPixels, pixelsOf } from '../../ops/pixels.mjs';
import { STAR, starCurve } from '../../ops/star-curve.mjs';
import { byClearness, lessHaze, softenUnclear } from '../../ops/field-clear.mjs';
import { fieldMaps, settleFieldColour } from '../../ops/field-colour.mjs';
import { evenClusterSky } from '../../ops/cluster-sky.mjs';
import { settleFieldTone } from '../../ops/field-tone.mjs';
import { brightGoal, settleTone } from '../../ops/tone.mjs';
import { markStarsCurved, starsCurvedIn } from './shared.mjs';

const text = t => ({ type: 'text', text: t }), n = (v, d = 2) => (v == null ? '-' : v.toFixed(d)), LEVELS = ['sky', 'faint', 'middle', 'bright', 'brightest'], levels = l => LEVELS.map(k => n(l?.[k])).join(' / ');
const OF_GALAXY = ['settle_colour', 'raise_core', 'curve_stars'];
/** Runs a tool that needs goals; without goals for the target it refuses, for a galaxy too unless it is one of OF_GALAXY, and what breaks is named. */
const guarded = (name, run) => async (ctx, _store, brief, input) => { const goals = goalsFor(brief, input.look); if (!goals || (goals.galaxy ? !OF_GALAXY.includes(name) : goals.cluster ? !OF_CLUSTER.includes(name) : ['raise_core', 'even_cluster_sky'].includes(name))) return text(`REFUSED: ${name}: these steps are made for hydrogen nebulae and supernova remnants, in colour or HOO, and for reflection nebulae in colour; of a galaxy only its colours (settle_colour), a far core (raise_core) and its stars (curve_stars); of a star cluster its sky (even_cluster_sky) and its stars.`); if (goals.field && NEED_MAPS.includes(name) && !fieldMaps(brief)) return text(`REFUSED: ${name}: the maps of this Milky Way field are missing (how clear each place is, the colour of its clouds); its preparation makes them.`); try { return text(await run(ctx, input, brief, goals)); } catch (e) { return text(`ERROR: ${name}: ${e.message}`); } };

/** What a star cluster has: its sky and its stars. */
const OF_CLUSTER = ['even_cluster_sky', 'curve_stars'];
const NEED_MAPS = ['calm_noise', 'raise_detail', 'settle_field_colour'];
/** The maps of the run, for a picture of this size. */
const mapsFor = (brief, { W, H }) => { const m = fieldMaps(brief); if (m.W !== W || m.H !== H) throw new Error(`the maps are of a picture of ${m.W} x ${m.H} px, this one has ${W} x ${H}`); return m; };

/** The handlers; `parts` replaces the pixel work in tests. */
export function measuredHandlers(parts = {}) {
  const p = { onPixels, pixelsOf, calmNoise, raiseDetail, lessHaze, settleFieldColour, settleFieldTone, settleTone, settleGases, raiseCore, checkFinish, starCurve, evenClusterSky, ...parts };
  return {
    calm_noise: guarded('calm_noise', async (ctx, { view_id }, brief, { grain, levels, field }) => {
      const calm = img => p.calmNoise(img, { grain, ...(levels === 'reflection' && { dust: true }) }), r = await p.onPixels(ctx, view_id, img => { const c = calm(img); return field ? { ...c, ch: softenUnclear({ ...img, ch: c.ch }, mapsFor(brief, img).clear) } : c; }); return `Grain of the sky in ${view_id}: ${n(r.before, 4)}, wanted ${grain} at most. ${r.share ? `${Math.round(100 * r.share)} % of the smoothed picture went in: ${n(r.after, 4)}.` : 'Nothing to do.'}${field ? ' Unclear places smoothed further, each as far as its grain needs.' : ''}`;
    }),
    raise_detail: guarded('raise_detail', async (ctx, { view_id, gain, look }, brief, { grain, levels, field, haze }) => {
      const want = gain == null ? detailWanted(brief, look) : Math.max(0, Math.min(MOST_DETAIL, gain)), r = await p.onPixels(ctx, view_id, img => { const d = p.raiseDetail(img, { gain: want, grain, ...(levels === 'reflection' ? { alike: true } : !field && { room: true }) }); return field ? { ...d, ch: p.lessHaze({ ...img, ch: byClearness(img, d, mapsFor(brief, img).clear) }, { part: haze }).ch } : d; }); return `Larger detail (10 and 50 px) of ${view_id}, where it stands clear of the grain: ${Math.round(100 * r.gain)} % more contrast, wanted ${Math.round(100 * want)} %${r.held ? '; held back, the object would have become grainy' : ''}.${field ? ` ${Math.round(100 * haze)} % of the wide haze between the clouds taken back, so that clouds and lanes stand apart.` : ''}`;
    }),
    settle_tone: guarded('settle_tone', async (ctx, { view_id, look }, brief, { field }) => {
      const wanted = wantedLevels(brief, look);
      if (field) { const r = await p.onPixels(ctx, view_id, img => p.settleFieldTone({ ...img, ch: p.settleTone(img, wanted).ch }, wanted)); return `Bright clouds of ${view_id}: ${n(r.before)}, wanted ${n(wanted.cloud)}${r.after === r.before ? ', near enough: left as they are' : `; now ${n(r.after)}`}. Ground at ${wanted.sky}, nothing above ${wanted.brightest} but the finest rims.`; }
      const r = await p.onPixels(ctx, view_id, img => p.settleTone(img, wanted)); return `Levels of ${view_id} (${LEVELS.join(' / ')}): ${levels(r.before)}, wanted ${levels({ ...wanted, bright: brightGoal(r.before?.bright, wanted), brightest: r.brightest ?? wanted.brightest })}. After ${r.rounds} curve${r.rounds === 1 ? '' : 's'}: ${levels(r.after)}.`;
    }),
    settle_colour: guarded('settle_colour', async (ctx, { view_id }, _brief, goals) => {
      if (goals.field) return 'REFUSED: settle_colour: the colours of a Milky Way field come from the light with its stars: settle_field_colour.';
      if (goals.red) return 'REFUSED: settle_colour: this nebula shows two gases; settle_red_teal brings each to its own strength.';
      const { before, after, k, warm } = await p.onPixels(ctx, view_id, img => p.settleGases(img, goals)), one = (name, c) => (c ? `${name} ${n(c.strength)} at ${n(c.hue, 0)} degrees` : `no ${name}`);
      if (goals.mix) return `Green of ${view_id}: OIII with up to ${Math.round(100 * goals.mix)} % Ha, the brighter the Ha the more. The nebula has now ${one('red', after.red)}, ${one('teal', after.teal)}.`;
      if (goals.galaxy) return before ? `Colours of ${view_id}: strength ${n(before.strength)} to ${n(after.strength)}, wanted ${n(goals.strength)}; broad green (above 0) or pink cast ${n(before.cast, 3)} to ${n(after.cast, 3)}. Brightness left as it is.` : `No galaxy above the sky in ${view_id}: colour unchanged.`;
      return before ? `Colour strength of ${view_id}: ${n(before.strength)} to ${n(after.strength)}, ${goals.colour == null ? 'its own (the raw data were not measured)' : `wanted ${n(goals.colour)} (raw data ${n(goals.raw)})`}; ${goals.levels ? 'hues' : `hue of the hydrogen ${n(before.hue, 1)} to ${n(after.hue, 1)} degrees`}${goals.levels ? ' left as they are' : goals.hue == null ? ', left as it is' : `, wanted ${n(goals.hue, 0)} or more`} (the palest colours x ${n(k)} at most, ${n(Math.min(warm, 1))} of the surplus blue out${warm > 1 ? `, ${n(12 * (warm - 1), 0)} % of the red into the green` : ''}).` : `No object above the sky in ${view_id}: colour unchanged.`;
    }),
    settle_field_colour: guarded('settle_field_colour', async (ctx, { view_id }, brief, goals) => {
      if (!goals.field) return 'REFUSED: settle_field_colour: for Milky Way fields whose skyglow the Gaia catalogue took off.';
      const { before, after } = await p.onPixels(ctx, view_id, img => { const m = mapsFor(brief, img); return p.settleFieldColour(img, m.colour, { ...goals, wanted: m.wanted, gas: { response: m.response, ...HYDROGEN_IN_FIELD } }); }); return `Colour of the clouds in ${view_id}, from the linear light with its stars, what they share ${goals.strength} times and what sets them apart ${goals.apart} times as strong as measured: red / green ${n(before.rg)} (blue / green ${n(before.bg)}) to ${n(after.rg)} (${n(after.bg)}) in the bright clouds; the darkest dust is one grey, and glowing hydrogen is as vivid as in a picture of a nebula. Brightness left as it is.`;
    }),
    even_cluster_sky: guarded('even_cluster_sky', async (ctx, { view_id }, _brief, { sky, grain }) => {
      const r = await p.onPixels(ctx, view_id, img => p.evenClusterSky(img, { sky, grain })); return `Sky of ${view_id}: blotches of ${n(r.blotches, 4)} taken out, one neutral level at ${sky} with ${n(Math.min(grain, r.grain), 4)} of its own fine grain (it had ${n(r.grain, 4)}).${r.nebula > 0.001 ? ` Nebulosity clear of the blotches stays, on ${n(100 * r.nebula, 1)} % of the picture.` : ''}`;
    }),
    raise_core: guarded('raise_core', async (ctx, { view_id }, brief) => {
      if (!coreFar(brief)) return 'REFUSED: raise_core: the core of this galaxy does not stand far above its disc in the raw data (not far above, or not measured); nothing pressed it flat.';
      const { before, after } = await p.onPixels(ctx, view_id, img => p.raiseCore(img)); return `Core of ${view_id}: lightness of its centre ${n(before)}${after > before ? ` to ${n(after)}, wanted ${CORE}. Colours and everything below the core left as they are.` : ', bright enough: left as it is.'}`;
    }),
    check_finish: guarded('check_finish', async (ctx, { view_id, look }, brief, goals) => {
      const r = await p.onPixels(ctx, view_id, img => p.checkFinish(img, goals, wantedLevels(brief, look))); brief._offGoals = r.off; return `${view_id} measured against its goals${r.done.length ? `; ${r.done.join(' and ')} brought back once more` : ''}: ${r.off.length ? `off are ${r.off.map(o => `${o.what} ${n(o.is, o.what === 'grain' ? 4 : 3)} (wanted ${n(o.wanted, o.what === 'grain' ? 4 : 3)})`).join(', ')}` : 'everything within its limits'}. Levels ${levels(r.after)}, grain ${n(r.after?.grain, 4)}.`;
    }),
    curve_stars: guarded('curve_stars', async (ctx, { view_id, picture_id }, brief) => {
      if (starsCurvedIn(brief, view_id)) return `REFUSED: curve_stars: ${view_id} is stretched already.`;
      const picture = await p.pixelsOf(ctx, picture_id), g = goalsFor(brief), dust = g?.levels === 'reflection', r = await p.onPixels(ctx, view_id, img => p.starCurve(img, picture, ...(g?.part ? [{ colour: g.stars, part: g.part, few: g.few, ...(g.everywhere ? { everywhere: g.everywhere } : {}) }] : dust ? [{ grand: true }] : g?.galaxy ? [{ colour: STAR.vivid }] : []))); markStarsCurved(brief, view_id, true);
      return `${r.stars} stars in ${view_id} stretched from their own levels: faint ones (${r.faint.toExponential(1)} in the linear layer) just above the sky, the brightest (${r.bright.toExponential(1)}) just below white, in their own colours${g?.galaxy || g?.stars ? `, ${g.stars ?? STAR.vivid} times as strong as measured` : ''}.${r.cover == null ? '' : ` They cover ${n(100 * r.cover, 1)} % of the ${g?.everywhere ? 'picture' : 'open sky'}${r.held ? '; the faint ones were held back for that' : ''}.`}`;
    }),
  };
}

const HANDLERS = measuredHandlers(), view = { type: 'string' }, LOOK = { type: 'string', enum: [...LOOKS], description: 'default ghs-middle' };
const tool = (name, description, properties = {}, needs = []) => ({ category: 'measured', definition: { name, description, input_schema: { type: 'object', properties: { view_id: view, ...properties }, required: ['view_id', ...needs] } }, handler: HANDLERS[name] });
export const MEASURED_TOOLS = {
  calm_noise: tool('calm_noise', 'Takes grain out of a STARLESS stretched nebula until the eye no longer sees any in its sky; a third of it always stays, so that gas does not look like wax. Measures the noise at every brightness; threads and edges stay. Once, before raise_detail.'),
  raise_detail: tool('raise_detail', 'More contrast in the larger detail (10 and 50 px) of a STARLESS nebula, only where it stands clear of the grain. Once, after calm_noise.', { gain: { type: 'number', description: '0.4 = 40 % more; default: as much as the stretch took' }, look: LOOK }),
  settle_tone: tool('settle_tone', 'Brings sky, body, bright and brightest parts of a STARLESS nebula to the levels wanted for its look, worked out from its raw data. Colours stay. Instead of curves of your own.', { look: LOOK }),
  settle_colour: tool('settle_colour', 'Gives a STARLESS nebula the colour strength of its raw data, a little more vivid, its hydrogen orange-red instead of crimson; pink and blue keep their hue. HOO: golden reds. Galaxies: a broad cast out, one strength.'),
  settle_field_colour: tool('settle_field_colour', 'Gives the clouds of a STARLESS Milky Way field the colours their light has with its stars in the linear picture; ground one grey, brightness stays. After anything that moved tone or colour.'),
  even_cluster_sky: tool('even_cluster_sky', 'Brings the sky of a STARLESS star cluster to one neutral level with a little of its own fine grain, without blotches; nebulosity clear of them stays. Once.'),
  raise_core: tool('raise_core', 'Lifts a core that the stretch pressed flat up to a bright centre on a STARLESS galaxy, by the light around each place: grain and dust lanes keep their contrast. What lies below the core stays.'),
  check_finish: tool('check_finish', 'Last on the STARLESS nebula: measures it against its goals, brings tone and colour back once more where needed, and names what is still off.', { look: LOOK }),
  curve_stars: tool('curve_stars', 'Stretches the LINEAR star layer: how bright the stars become follows from the layer itself, with their own colours, and faint ones never crowd the sky. Instead of stretch_stars; then check_star_layer_integrity and star_protected_blend with strength 1 and reduction 1 (galaxy 1.15).', { picture_id: { type: 'string', description: 'The finished STARLESS picture the stars are for' } }, ['picture_id']),
};
