// Picture B of a run with an agent: the winning stretch with the fixed steps, as a run without AI makes it. It is made before the
// agent starts. The agent begins with B without its stars and has to end with a picture the critic prefers to B (tournament-agent.mjs).
import path from 'node:path';
import { runFixedFinish, pictureBFinish, finishAfter, finishName, doneSteps } from './fixed-finish.mjs';
import { markPictureB } from './tools.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { saveView } from './recipe-stage.mjs';
import { renderFromView } from './candidate-render.mjs';
import { cloneImage, closeImage, restoreFromClone } from '../ops/image-mgmt.mjs';
import { getStats } from '../ops/stats.mjs';

const DEFAULT_OPS = {
  open: openXisfAs, close: closeImage, save: saveView, clone: cloneImage, copy: restoreFromClone, stats: getStats, render: renderFromView,
  list: async ctx => (await ctx.listImages()).map(i => i.id),
};

/** Closes every window that was not open `before`: the steps leave masks behind. */
async function closeNew(ctx, ops, before) { for (const id of await ops.list(ctx)) if (!before.includes(id)) await ops.close(ctx, id); }

/**
 * Makes the files of B in <run>/prep/picture_b. Returns { how, xisf, starless, noStars, failed, steps, sky, overview, crop, rect }, or null when the
 * target has no fixed steps, the run has no star layer, or the steps break. An HOO picture gets its stars later: xisf is starless.
 */
export async function makePictureB(ctx, { store, brief, finishWith = runFixedFinish, ops = DEFAULT_OPS, log = () => {} }) {
  const t = brief._tournament, won = t?.candidates?.[t.winner], stretch = won?.applied?.variant || t?.winner, steps = finishAfter(pictureBFinish(brief), stretch); if (!steps || !won?.stretchedXisf) return null;
  const { starless: starsLater, narrowband, channels = {} } = brief.dataDescription, dir = path.join(store.baseDir, 'prep', 'picture_b'), view = 'PICTURE_B', starless = path.join(dir, 'starless.xisf'), before = await ops.list(ctx);
  try {
    await ops.open(ctx, won.stretchedXisf, view);
    const result = await finishWith(ctx, { finish: steps, brief, store, view, starsFile: t.starsFile || null, haFile: t.haFile || null, onStarless: () => ops.save(ctx, view, starless), log }), xisf = result.starsBlended ? path.join(dir, 'picture.xisf') : starless;
    if (result.starsBlended) await ops.save(ctx, view, xisf);
    const { overview, crop, rect } = await ops.render(ctx, view, dir, 'picture_b', { centre: brief._inventory?.centre || null });
    const how = finishName(stretch, { unused: narrowband ? [] : ['L', 'Ha'].filter(c => channels[c]), starless: starsLater, result });
    return { how, xisf, starless, noStars: !starsLater && !result.starsBlended, failed: result.failed, steps: doneSteps(steps, result.failed, result.haUsed), sky: result.sky, overview, crop, rect };
  } catch (e) { log(`  [picture B] not made (${e.message})`); return null; }
  finally { await closeNew(ctx, ops, before); }
}

/** Makes B and puts it, without its stars, into the agent's view; the stretch before the steps opens beside it as <view>_stretch. */
export async function startFromPictureB(ctx, { store, brief, prepResult, ops = DEFAULT_OPS, log = () => {}, ...rest }) {
  const pictureB = await makePictureB(ctx, { store, brief, ops, log, ...rest }), view = prepResult.views.rgb, stretch = `${view}_stretch`, tmp = 'PICTURE_B'; if (!pictureB) return;
  const before = await ops.list(ctx);
  try {
    await ops.clone(ctx, view, stretch); await ops.open(ctx, pictureB.starless, tmp); await ops.copy(ctx, view, tmp); await ops.close(ctx, tmp);
    prepResult.stats = { ...prepResult.stats, rgb: await ops.stats(ctx, view), stretch: await ops.stats(ctx, stretch) }; prepResult.views = { ...prepResult.views, stretch };
  } catch (e) { log(`  [picture B] not put into ${view} (${e.message}): the agent starts from the stretch`); await closeNew(ctx, ops, before); return; }
  brief._tournament.pictureB = pictureB; markPictureB(brief, view, true);   // from here on the tools refuse its steps on this picture (fixedStepRefusal)
  store.saveBrief(brief); log(`  [picture B] ${pictureB.how}: ${pictureB.xisf}`);
}
