// The tools for supernova remnants in true colour and in HOO (agents/ops/two-colours.mjs), used by the fixed finish and by the agent alike.
import { REMNANT, evenSky, ownStarColour, settleTwoColours } from '../../ops/two-colours.mjs';
import { onPixels } from '../../ops/pixels.mjs';
import { readPicture } from '../../ops/finish-field.mjs';

const within = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), text = t => ({ type: 'text', text: t });
const guarded = (name, run) => async (ctx, _store, brief, input) => { try { return text(await run(ctx, input, brief)); } catch (e) { return text(`ERROR: ${name}: ${e.message}`); } };
const told = (name, before, after, wanted) => (before ? `${name} ${before.strength.toFixed(2)} to ${after?.strength.toFixed(2) ?? 'none'} (hue ${before.hue.toFixed(0)} to ${after?.hue.toFixed(0) ?? '-'}), wanted ${wanted}` : `no ${name} in this nebula`);

/** The handlers; `parts` replaces the pixel work in tests. */
export function remnantHandlers(parts = {}) {
  const p = { onPixels, evenSky, settleTwoColours, ownStarColour, readPicture, ...parts };
  return {
    even_sky: guarded('even_sky', async (ctx, { view_id, level = REMNANT.sky }) => {
      const to = within(level, 0.03, 0.12), r = await p.onPixels(ctx, view_id, img => p.evenSky(img, to));
      return `Sky of ${view_id}: ${r.before.toFixed(3)} to ${to.toFixed(3)}, one grey.${r.even ? '' : ' Sky shows in only part of the picture, so no slope was taken out.'}`;
    }),
    settle_red_teal: guarded('settle_red_teal', async (ctx, { view_id, red = REMNANT.red, teal = REMNANT.teal, hue = REMNANT.hue }) => {
      const want = { ...REMNANT, red: within(red, 0.2, 0.8), teal: within(teal, 0.2, 0.8), hue: within(hue, -5, 10) }, { before, after } = await p.onPixels(ctx, view_id, img => p.settleTwoColours(img, want));
      return `Colour strength in ${view_id}: ${told('red', before.red, after.red, want.red)}; ${told('teal', before.teal, after.teal, want.teal)}.`;
    }),
    color_stars: guarded('color_stars', async (ctx, { view_id, strength = 1.5 }, brief) => {
      const file = brief?._starsLinear || brief?._tournament?.starsFile; if (!file) return 'REFUSED: this run has no linear star layer to take the colours from.';
      const r = await p.onPixels(ctx, view_id, img => p.ownStarColour(p.readPicture(file), img, within(strength, 0.5, 2.5)));
      return `Star colours in ${view_id} taken from the linear star layer; the average of ${r.stars} stars is white. Brightness unchanged.`;
    }),
  };
}

const HANDLERS = remnantHandlers(), view = { type: 'string' }, number = description => ({ type: 'number', description });
const tool = (name, description, properties) => ({ category: 'remnant', definition: { name, description, input_schema: { type: 'object', properties: { view_id: view, ...properties }, required: ['view_id'] } }, handler: HANDLERS[name] });
export const REMNANT_TOOLS = {
  even_sky: tool('even_sky', 'Makes the sky of a STARLESS stretched picture one neutral grey: takes out slope and cast and calms colour blotches; nebula and faint wisps keep their colour. Once, after the noise reduction.', { level: number(`Brightness of the sky (default ${REMNANT.sky})`) }),
  settle_red_teal: tool('settle_red_teal', 'Brings the red (Ha) and the teal (OIII) of a STARLESS remnant each to its own strength, up or down, and crimson towards orange-red; brightness stays. Measures the picture first; a second time changes little.', { red: number(`Colour strength of the red (default ${REMNANT.red})`), teal: number(`Colour strength of the teal (default ${REMNANT.teal})`), hue: number(`Hue of the red in degrees (default ${REMNANT.hue}; 12 looks like rust)`) }),
  color_stars: tool('color_stars', 'Gives the STRETCHED star layer the star colours of the linear data, brightness unchanged. After check_star_layer_integrity, before star_protected_blend.', { strength: number('1 = as measured (default 1.5)') }),
};
