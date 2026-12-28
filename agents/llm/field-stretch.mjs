// The stretches of a Milky Way field, for the GHS round of a run: the same three looks as planned-stretch.mjs makes for other targets, but one curve from the linear light (agents/ops/field-tone.mjs) in the colours of its clouds.
import { LOOKS, sceneOf } from './stretch-plan.mjs';
import { goalsFor, HYDROGEN_IN_FIELD } from './finish-goals.mjs';
import { measureBlocks } from '../ops/stretch-sequence.mjs';
import { onPixels, pixelsOf } from '../ops/pixels.mjs';
import { cloudLevels, fieldTone } from '../ops/field-tone.mjs';
import { fieldMaps, liftOf, settleFieldColour } from '../ops/field-colour.mjs';

/** Has the parts of createPlannedStretch that a run uses: { scene, measure(viewId), stretcher(look)(viewId) }. `scene.clouds`: the level each look gives the bright clouds, for wantedLevels. Throws in `measure` when the preparation left no maps. */
export function createFieldStretch({ ctx, brief, looks = LOOKS, log = () => {}, ops = {} }) {
  const o = { measure: measureBlocks, onPixels, pixelsOf, ...ops }; let scene = null, maps = null;
  return {
    get scene() { return scene; },
    async measure(viewId) { maps = fieldMaps(brief); if (!maps) throw new Error('the maps of this Milky Way field are missing'); const s = sceneOf(await o.measure(ctx, viewId)); scene = { ...s, clouds: cloudLevels(await o.pixelsOf(ctx, viewId), { sky: s.sky, looks }) }; log(`  ${viewId}: ${looks.join(', ')} as one curve each from the linear light`); return scene; },
    stretcher: look => async viewId => {
      const wishes = { ...goalsFor(brief), wanted: maps.wanted, gas: { response: maps.response, ...HYDROGEN_IN_FIELD } }, r = await o.onPixels(ctx, viewId, img => { const t = fieldTone(img, { sky: scene.sky, look, lift: liftOf(maps.colour, wishes) }), c = settleFieldColour({ ...img, ch: t.ch }, maps.colour, wishes); return { ...t, ch: c.ch }; });
      log(`  ${viewId} ${look}: bend ${r.bend.toFixed(1)}, ground ${r.levels.sky.toFixed(2)}, bright clouds ${r.levels.bright.toFixed(2)}, brightest ${r.levels.brightest.toFixed(2)}`); return { variant: look, bend: r.bend, levels: r.levels };
    },
  };
}
