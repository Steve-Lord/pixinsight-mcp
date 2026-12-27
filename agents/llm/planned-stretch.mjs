// The GHS round of a run: `ghs-calm`, `ghs-middle` and `ghs-bold`, each worked out from the image (stretch-plan.mjs) and made on
// its own copy (agents/ops/stretch-sequence.mjs). One instance per image: colour, L, or one narrowband channel.
import { LOOKS, goalOf, patchesBeside, CLEANING, sceneOf, tableOf, planStretch, chooseCleaning, needsCleaning, whyNot } from './stretch-plan.mjs';
import { pictureLevels } from '../ops/picture-levels.mjs';
import { measureBlocks, cleanLinear, applySequence } from '../ops/stretch-sequence.mjs';
import { cloneImage, closeImage } from '../ops/image-mgmt.mjs';

/** A version that is not made on purpose (burnt out, too dim, the same as another): listed in the round, not a failure. */
export class VariantSkipped extends Error { constructor(message) { super(message); this.name = 'VariantSkipped'; } }

export const PLANNED_OPS = { measure: measureBlocks, clone: cloneImage, close: closeImage, clean: cleanLinear, apply: applySequence };

/** One line on a planned version, for the log. */
export const plannedInfo = (p) => `${p.passes.length} ${p.passes.length === 1 ? 'pass' : 'passes'}${p.clean ? `, noise reduction ${Math.round(p.clean * 100)} % before` : ''}: sky ${p.levels.sky.toFixed(3)}, bright parts ${p.levels.bright.toFixed(2)}, brightest ${p.levels.brightest.toFixed(2)}`;

/**
 * measure(viewId) reads the linear starless image and plans every version; the image itself is not changed. `plans` then holds
 * { clean, blackPoint, passes, levels, grain, miss, cost, why } per version. stretcher(look)(viewId) cleans and stretches a copy
 * of that image; a version with a reason against it (`why`) throws VariantSkipped unless `always` is set. `goals` = wanted levels
 * per look, when they are not the usual ones, or a function (scene, look) that works them out; `proportional`: see goalOf; `beside`: the measured instance of a stronger gas of the same field; `steepest`: see planStretch;
 * `spare`: noise reduction leaves what stands far above the noise (cleanLinear); `cleaning`: see CLEANING and LIGHT_CLEANING.
 */
export function createPlannedStretch({ ctx, nebula, proportional = false, beside = null, steepest = null, spare = false, cleaning = CLEANING, looks = LOOKS, goals = null, log = () => {}, ops = PLANNED_OPS }) {
  const plans = {}, { bear } = cleaning; let scene = null, rows = null; const keep = () => (spare ? { sky: scene.sky, sigma: scene.sigma, mono: scene.mono } : null);
  return {
    plans, get scene() { return scene; }, get rows() { return rows; },
    async measure(viewId) {
      rows = await ops.measure(ctx, viewId); scene = sceneOf(rows); const strong = beside && { scene: beside.scene, patches: patchesBeside(rows, beside.rows) }, wanted = goals && typeof goals !== 'function' ? goals : Object.fromEntries(looks.map(l => [l, goals ? goals(scene, l) : goalOf(scene, l, { nebula, proportional, beside: strong })])), tries = Object.fromEntries(looks.map(l => [l, []])), copy = `${viewId}__clean`, open = () => looks.filter(l => !tries[l].length || needsCleaning(tries[l].at(-1), cleaning));
      const add = (clean, r) => { const t = tableOf(r, scene); for (const l of open()) tries[l].push({ clean, ...planStretch(scene, t, wanted[l], { nebula, steepest, bear }) }); };
      add(0, rows);
      for (const s of cleaning.strengths) {
        if (!open().length) break;
        try { await ops.clone(ctx, viewId, copy); await ops.clean(ctx, copy, s, keep()); add(s, await ops.measure(ctx, copy)); } catch (e) { log(`  Noise reduction before the stretch: ${e.message}; planned without it`); break; } finally { await ops.close(ctx, copy); }
      }
      const others = [], middleFirst = [...looks].sort((a, b) => (b === 'ghs-middle') - (a === 'ghs-middle'));   // of two versions that come out alike the middle one stays
      for (const l of looks) plans[l] = null;
      for (const l of middleFirst) { const p = chooseCleaning(tries[l], cleaning.enough), why = whyNot(p, wanted[l], { nebula, others, steepest, bear }); plans[l] = { ...p, why }; if (!why) others.push(p.levels); }
      for (const l of looks) { const p = plans[l], why = p.why; log(`  ${viewId} ${l}: ${plannedInfo(p)}${why ? ` -> not made, ${why.text}` : ''}`); }
      return scene;
    },
    stretcher: (look, { always = false } = {}) => async (viewId) => {
      const p = plans[look]; if (!p) throw new Error(`${look} is not planned`); if (p.why && !always) throw new VariantSkipped(p.why.text);
      if (p.clean) await ops.clean(ctx, viewId, p.clean, keep());
      await ops.apply(ctx, viewId, p, scene, { nebula });
      return { variant: look, clean: p.clean, blackPoint: p.blackPoint, passes: p.passes, levels: p.levels, grain: p.grain, miss: p.miss };
    },
  };
}
