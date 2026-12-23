// Tournament agent stage (decisionMode "tournament", spec section 3): the side-by-side checks the agent meets.
// - tournamentFinishCheck: at finish, the agent's image against the baseline (finishBar, tournament.mjs). Against picture B it has to
//   win: B itself, a tie and a win for B are sent back. Against prep's quick finish only a medium/high baseline win is. At most
//   tournament.maxFinishRejections times.
// - tournamentCompareWith: vision_aesthetic_critic compare_with, the agent's own capped side-by-side checks.
// Renders and the critic are injectable so tests run without PixInsight or claude.
import fs from 'node:fs';
import path from 'node:path';
import { finishBar, finishBlocked } from './tournament.mjs';
import { createRunComparator } from './pairwise-critic.mjs';
import { renderFromView, renderFromXisf } from './candidate-render.mjs';

const DEFAULT_RENDER = { view: renderFromView, xisf: renderFromXisf };
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
const sameRect = (a, b) => !!a && !!b && a.x0 === b.x0 && a.y0 === b.y0 && a.size === b.size;
/** The same picture: both JPEGs are the same, byte for byte. */
const samePicture = (a, b) => { try { return ['overview', 'crop'].every(k => fs.readFileSync(a[k]).equals(fs.readFileSync(b[k]))); } catch { return false; } };

function renderDir(store) { return path.join(store?.baseDir || path.join(process.env.TMPDIR || '/tmp', 'pixinsight-tournament'), 'critiques', 'tournament'); }

/** The agent's view rendered with the crop on the subject centre (prep's inventory), else the image centre. */
async function renderAgentView(ctx, store, brief, viewId, render) {
  const c = await render.view(ctx, viewId, renderDir(store), `cand_${safeId(viewId)}`, { centre: brief?._inventory?.centre || null });
  if (!brief._tournament.agentCropRect) brief._tournament.agentCropRect = c.rect;
  return { ...c, id: viewId };
}

/** The baseline, with the same crop rect as the agent's render (re-rendered once per rect). */
async function renderBaseline(ctx, store, brief, rect, render) {
  const t = brief._tournament, bar = finishBar(brief);
  if (sameRect(bar.rect, rect) && bar.overview && bar.crop) return { id: 'baseline', overview: bar.overview, crop: bar.crop, rect };
  if (sameRect(t.baselineRender?.rect, rect)) return { id: 'baseline', ...t.baselineRender };
  const r = await render.xisf(ctx, bar.xisf, renderDir(store), `baseline_${rect.x0}_${rect.y0}`, { rect });
  t.baselineRender = { overview: r.overview, crop: r.crop, rect: r.rect || rect };
  return { id: 'baseline', ...t.baselineRender };
}

const preferred = (id, viewId, bar) => (id === 'tie' ? 'neither' : id === 'baseline' ? bar.name : id === viewId ? 'this image' : id);
/** The flaws the critic named in a picture; of two ids (the same picture twice) each once. */
const flawText = (v, ...ids) => [...new Set(ids.flatMap(id => (Array.isArray(v?.flaws?.[id]) ? v.flaws[id] : [])))].join('; ') || 'none noted';

/**
 * @returns {Promise<{ verdict: object|null, block: boolean, message: string }>} never throws; a critic or render
 * error is advisory. Only a real finish (finishCall) blocks or counts toward brief._tournamentRejections.
 */
export async function tournamentFinishCheck(ctx, store, brief, viewId, { finishCall = false, compare = null, render = DEFAULT_RENDER } = {}) {
  const bar = finishBar(brief), max = brief.tournament?.maxFinishRejections ?? 2; let same = false;
  if (!bar) return { verdict: null, block: false, message: 'TOURNAMENT: no recipe-stage baseline this run (prep fell back to one stretch), so there is no side-by-side finish check (advisory).' };
  /** Sends the agent back when this is a real finish and refusals are left. */
  const answer = (v, bad, said, rest) => {
    const used = brief._tournamentRejections || 0, block = bad && finishCall && bar.refuses && used < max; if (block) brief._tournamentRejections = used + 1;
    const why = block ? ` Mend these, save, finish again (rejection ${used + 1} of ${max}).` : bad && finishCall && bar.refuses ? ` (no more rejections: ${max} of ${max} used, advisory)` : bar.refuses ? ' (advisory)' : ` (advisory: ${bar.name} has no stars)`;
    return { verdict: v, block, message: `TOURNAMENT: ${said}.${rest}${why}` };
  };
  const isB = "this is picture B itself, which the user gets without you";
  try {
    const cand = await renderAgentView(ctx, store, brief, viewId, render);
    const base = await renderBaseline(ctx, store, brief, cand.rect, render); same = bar.mustWin && samePicture(cand, base);
    const cmp = compare || createRunComparator(brief, { baseDir: store?.baseDir });
    const v = await cmp(cand, base, { label: `finish_${safeId(viewId)}` });
    if (v?.error) return same ? answer(null, true, isB, ' It has to become better than B.') : { verdict: v, block: false, message: `TOURNAMENT CRITIC SKIPPED: ${v.error} (advisory - inspect visually).` };
    const rest = ` Reasons: ${(v.reasons || []).join('; ') || 'none given'}. Flaws in this image: ${flawText(v, viewId)}.`;
    if (same) return answer(v, true, isB, ` Flaws in it: ${flawText(v, viewId, 'baseline')}. It has to become better than B.`);
    if (bar.mustWin && v.winner !== viewId) return answer(v, true, `the critic does not prefer this picture to ${bar.name} (${preferred(v.winner, viewId, bar)} preferred, ${v.confidence})`, `${rest} Flaws in B: ${flawText(v, 'baseline')}.`);
    if (!bar.mustWin && finishBlocked(v, 'baseline')) return answer(v, true, `the critic prefers ${bar.name} to this image (${v.confidence})`, rest);
    return answer(v, false, `side by side with ${bar.name}: ${preferred(v.winner, viewId, bar)} preferred (${v.confidence})`, rest);
  } catch (e) {
    return same ? answer(null, true, isB, ' It has to become better than B.') : { verdict: null, block: false, message: `TOURNAMENT CRITIC ERROR: ${e.message} (advisory - inspect visually).` };
  }
}

/** vision_aesthetic_critic compare_with: 'baseline' or a variant_id. Counts toward brief._tournamentComparisons. */
export async function tournamentCompareWith(ctx, store, brief, input, agentName, { compare = null, render = DEFAULT_RENDER } = {}) {
  const text = (s) => ({ type: 'text', text: s });
  if (brief?.decisionMode !== 'tournament') return text('vision_aesthetic_critic ERROR: compare_with needs decisionMode tournament.');
  const max = brief.tournament?.maxAgentComparisons ?? 6, used = brief._tournamentComparisons || 0;
  if (used >= max) return text(`REFUSED: ${max} comparisons used`);
  if (!finishBar(brief)) return text('vision_aesthetic_critic ERROR: no recipe-stage baseline this run (prep fell back to one stretch).');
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
    const bar = other === 'baseline' ? finishBar(brief) : null, same = !!bar?.mustWin && samePicture(cand, Y);
    return text(`SIDE BY SIDE${bar ? ` with ${bar.name}` : ''}: ${v.winner === 'baseline' ? bar.name : v.winner} (${v.confidence})${v.agreed === false ? ' - the two orders disagreed' : ''}${same ? '\nThis is picture B itself: finish sends it back.' : ''}\n` +
      `Reasons: ${(v.reasons || []).join('; ') || 'none given'}\n` +
      `Flaws in ${input.view_id}: ${flawText(v, cand.id)}\nFlaws in ${Y.id}: ${flawText(v, Y.id)}\n` +
      `(comparison ${used + 1} of ${max})`);
  } catch (e) {
    return text(`vision_aesthetic_critic ERROR: ${e.message} (advisory).`);
  }
}
