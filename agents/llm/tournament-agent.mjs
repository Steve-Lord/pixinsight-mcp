// Tournament agent stage (decisionMode "tournament", spec section 3): the side-by-side checks the agent meets.
// - tournamentFinishCheck: at finish, the agent's image against prep's quick finish of the winning recipe
//   ("baseline"); blocks only on a medium/high baseline win, at most tournament.maxFinishRejections times.
// - tournamentCompareWith: vision_aesthetic_critic compare_with, the agent's own capped side-by-side checks.
// Renders and the critic are injectable so tests run without PixInsight or claude.
import fs from 'node:fs';
import path from 'node:path';
import { finishBlocked } from './tournament.mjs';
import { createRunComparator } from './pairwise-critic.mjs';
import { renderFromView, renderFromXisf } from './candidate-render.mjs';

const DEFAULT_RENDER = { view: renderFromView, xisf: renderFromXisf };
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
const sameRect = (a, b) => !!a && !!b && a.x0 === b.x0 && a.y0 === b.y0 && a.size === b.size;
const hasStage = (brief) => !!brief?._tournament?.winner && !!brief._tournament.candidates?.[brief._tournament.winner];

function renderDir(store) { return path.join(store?.baseDir || path.join(process.env.TMPDIR || '/tmp', 'pixinsight-tournament'), 'critiques', 'tournament'); }

/** The agent's view rendered with the crop on the subject centre (prep's inventory), else the image centre. */
async function renderAgentView(ctx, store, brief, viewId, render) {
  const c = await render.view(ctx, viewId, renderDir(store), `cand_${safeId(viewId)}`, { centre: brief?._inventory?.centre || null });
  if (!brief._tournament.agentCropRect) brief._tournament.agentCropRect = c.rect;
  return { ...c, id: viewId };
}

/** Prep's quick finish of the winning recipe, with the same crop rect as the agent's render (re-rendered once per rect). */
async function renderBaseline(ctx, store, brief, rect, render) {
  const t = brief._tournament, w = t.candidates[t.winner];
  if (sameRect(t.cropRect, rect) && w.overview && w.crop) return { id: 'baseline', overview: w.overview, crop: w.crop, rect };
  if (sameRect(t.baselineRender?.rect, rect)) return { id: 'baseline', ...t.baselineRender };
  const r = await render.xisf(ctx, w.quickXisf, renderDir(store), `baseline_${rect.x0}_${rect.y0}`, { rect });
  t.baselineRender = { overview: r.overview, crop: r.crop, rect: r.rect || rect };
  return { id: 'baseline', ...t.baselineRender };
}

const nameOf = (id, viewId, other) => (id === 'tie' ? 'tie' : id === 'baseline' ? "prep's quick finish" : id === viewId ? 'this image' : id === other ? other : id);
const flawText = (v, id) => (Array.isArray(v?.flaws?.[id]) && v.flaws[id].length ? v.flaws[id].join('; ') : 'none noted');

/**
 * @returns {Promise<{ verdict: object|null, block: boolean, message: string }>} never throws; a critic or render
 * error is advisory. Only a real finish (finishCall) blocks or counts toward brief._tournamentRejections.
 */
export async function tournamentFinishCheck(ctx, store, brief, viewId, { finishCall = false, compare = null, render = DEFAULT_RENDER } = {}) {
  if (!hasStage(brief)) return { verdict: null, block: false, message: 'TOURNAMENT: no recipe-stage baseline this run (prep fell back to one stretch), so there is no side-by-side finish check (advisory).' };
  const t = brief._tournament, max = brief.tournament?.maxFinishRejections ?? 2;
  try {
    const cand = await renderAgentView(ctx, store, brief, viewId, render);
    const base = await renderBaseline(ctx, store, brief, cand.rect, render);
    const cmp = compare || createRunComparator(brief, { baseDir: store?.baseDir });
    const v = await cmp(cand, base, { label: `finish_${safeId(viewId)}` });
    if (v?.error) return { verdict: v, block: false, message: `TOURNAMENT CRITIC SKIPPED: ${v.error} (advisory - inspect visually).` };
    const reasons = (v.reasons || []).join('; ') || 'none given';
    // a starless quick finish (its star layer could not be blended) is no fair baseline: never block on it
    if (t.candidates?.[t.winner]?.applied?.starsBlended === false) return { verdict: v, block: false, message: `Tournament side by side against prep's quick finish (${t.winner}), which has no stars (its star layer could not be blended), so advisory only: ${nameOf(v.winner, viewId)} preferred (${v.confidence}). Reasons: ${reasons}.` };
    const used = brief._tournamentRejections || 0;
    if (finishCall && finishBlocked(v, 'baseline') && used < max) {
      brief._tournamentRejections = used + 1;
      return { verdict: v, block: true, message: `TOURNAMENT: the critic prefers prep's quick finish (${t.winner}) to this image (${v.confidence}). Reasons: ${reasons}. Flaws in this image: ${flawText(v, viewId)}. Fix these, re-save, finish again (rejection ${used + 1} of ${max}).` };
    }
    const capped = finishCall && finishBlocked(v, 'baseline') ? ` (no more rejections: ${max} of ${max} used, advisory)` : ' (advisory)';
    return { verdict: v, block: false, message: `Tournament side by side against prep's quick finish (${t.winner}): ${nameOf(v.winner, viewId)} preferred (${v.confidence})${capped}. Reasons: ${reasons}. Flaws in this image: ${flawText(v, viewId)}.` };
  } catch (e) {
    return { verdict: null, block: false, message: `TOURNAMENT CRITIC ERROR: ${e.message} (advisory - inspect visually).` };
  }
}

/** vision_aesthetic_critic compare_with: 'baseline' or a variant_id. Counts toward brief._tournamentComparisons. */
export async function tournamentCompareWith(ctx, store, brief, input, agentName, { compare = null, render = DEFAULT_RENDER } = {}) {
  const text = (s) => ({ type: 'text', text: s });
  if (brief?.decisionMode !== 'tournament') return text('vision_aesthetic_critic ERROR: compare_with needs decisionMode tournament.');
  const max = brief.tournament?.maxAgentComparisons ?? 6, used = brief._tournamentComparisons || 0;
  if (used >= max) return text(`REFUSED: ${max} comparisons used`);
  if (!hasStage(brief)) return text('vision_aesthetic_critic ERROR: no recipe-stage baseline this run (prep fell back to one stretch).');
  const other = String(input.compare_with);
  try {
    const cand = await renderAgentView(ctx, store, brief, input.view_id, render);
    let Y;
    if (other === 'baseline') Y = await renderBaseline(ctx, store, brief, cand.rect, render);
    else {
      const meta = store?.getVariantById?.(agentName, other);
      if (!meta?.xisfPath || !fs.existsSync(meta.xisfPath)) return text(`vision_aesthetic_critic ERROR: variant ${other} not found (pass "baseline" or a variant_id from save_variant).`);
      Y = { ...(await render.xisf(ctx, meta.xisfPath, renderDir(store), `variant_${safeId(other)}`, { rect: cand.rect })), id: other };
    }
    if (Y.id === cand.id) Y = { ...Y, id: `${other}_saved` };
    brief._tournamentComparisons = used + 1;
    const cmp = compare || createRunComparator(brief, { baseDir: store?.baseDir });
    const v = await cmp(cand, Y, { label: `compare_${safeId(input.view_id)}_${safeId(other)}` });
    if (v?.error) return text(`vision_aesthetic_critic ERROR: ${v.error} (comparison ${used + 1} of ${max} used).`);
    return text(`SIDE BY SIDE: ${v.winner} (${v.confidence})${v.agreed === false ? ' - the two orders disagreed' : ''}\n` +
      `Reasons: ${(v.reasons || []).join('; ') || 'none given'}\n` +
      `Flaws in ${input.view_id}: ${flawText(v, cand.id)}\nFlaws in ${Y.id}: ${flawText(v, Y.id)}\n` +
      `(comparison ${used + 1} of ${max})`);
  } catch (e) {
    return text(`vision_aesthetic_critic ERROR: ${e.message} (advisory).`);
  }
}
