// Recipe stage (decisionMode "tournament", spec section 2). Prep stretches the linear starless image several ways,
// one recipe at a time to keep memory down: clone -> stretch -> post-stretch NXT -> save; then a quick finish
// (the profile's star treatment, nothing else) -> save -> render. The side-by-side critic compares the quick
// finishes in a round robin; the winner's stretched image replaces the linear target in place (window, keywords
// and astrometry kept), the runner-up's quick finish becomes a finalist later.
// Every PixInsight call goes through `ops`, so tests run without PixInsight.
import fs from 'node:fs';
import path from 'node:path';
import { centreCropRect, rankRoundRobin } from './tournament.mjs';
import { renderFromView } from './candidate-render.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { cloneImage, closeImage } from '../ops/image-mgmt.mjs';
import { starRolloffExpr } from '../ops/star-guards.mjs';

export const GHS3_RECIPE_DEFAULTS = Object.freeze({ D1: 4, b1: 7.5, HP1: 0.875, D2: 1.5, b2: 4, HP2: 0.85, D3: 0.75, b3: 2.5, HP3: 0.8, colour: 'luminance' });

/** The three-pass GHS recipe: the user's accepted M33 numbers, overridden by the profile's stretch.ghs2 block. */
export function ghs3Params(profileStretch) {
  return { ...GHS3_RECIPE_DEFAULTS, ...((profileStretch && profileStretch.ghs2) || {}) };
}

export class RecipeStageEmpty extends Error {
  constructor(message) { super(message); this.name = 'RecipeStageEmpty'; }
}

const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const refused = (text) => /REFUSED|FAIL/.test(String(text || ''));

/**
 * The quick finish's star layer, the way the agent is told to make it: stretch_stars, check_star_layer_integrity,
 * and on a clipped-stars FAIL the documented soft roll-off (starRolloffExpr) and one more check.
 * (M33 prep 2026-12-10: max 1.0 at 0.06 % of pixels failed the check, so every quick finish was starless.)
 */
export async function prepareQuickStars(ctx, brief, id, tools) {
  const run = (name, input) => tools[name].handler(ctx, null, brief, input);
  const a = await run('stretch_stars', { view_id: id });
  if (refused(a?.text)) return { ok: false, text: a?.text || '' };
  let b = await run('check_star_layer_integrity', { view_id: id });
  let text = `${a?.text || ''}\n${b?.text || ''}`;
  if (refused(b?.text) && /CLIPPED/.test(b?.text || '')) {
    const pm = await run('run_pixelmath', { view_id: id, expression: starRolloffExpr() });
    b = await run('check_star_layer_integrity', { view_id: id });
    text += `\nsoft roll-off: ${pm?.text || ''}\n${b?.text || ''}`;
  }
  return { ok: !refused(b?.text), text };
}

export const DEFAULT_OPS = {
  async dims(ctx, id) {
    const r = await ctx.pjsr(`var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('no view ${id}'); JSON.stringify({ w: w.mainView.image.width, h: w.mainView.image.height });`);
    if (r.status === 'error') throw new Error(`dims ${id}: ${r.error?.message}`);
    return JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
  },
  clone: (ctx, src, dst) => cloneImage(ctx, src, dst),
  async save(ctx, id, file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const r = await ctx.pjsr(`var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('no view ${id}');
      var p = '${q(file)}'; if (File.exists(p)) File.remove(p);
      w.saveAs(p, false, false, false, false); if (w.mainView.id !== '${id}') w.mainView.id = '${id}'; 'ok';`);
    if (r.status === 'error') throw new Error(`save ${id}: ${r.error?.message}`);
  },
  close: (ctx, id) => closeImage(ctx, id),
  async assignFromFile(ctx, file, targetId) {
    const tmp = '__recipe_winner';
    await openXisfAs(ctx, file, tmp);
    try {
      const r = await ctx.pjsr(`var t = ImageWindow.windowById('${targetId}'), s = ImageWindow.windowById('${tmp}');
        if (t.isNull || s.isNull) throw new Error('assign: view missing');
        t.mainView.beginProcess(); t.mainView.image.assign(s.mainView.image); t.mainView.endProcess(); 'ok';`);
      if (r.status === 'error') throw new Error(`assign ${targetId}: ${r.error?.message}`);
    } finally { await closeImage(ctx, tmp); }
  },
  async prepareStars(ctx, brief, id) {
    const { TOOL_CATALOG } = await import('./tools.mjs');
    return prepareQuickStars(ctx, brief, id, TOOL_CATALOG);
  },
  async blendStars(ctx, brief, targetId, starsId) {
    const { TOOL_CATALOG } = await import('./tools.mjs');
    const r = await TOOL_CATALOG.star_protected_blend.handler(ctx, null, brief, { target_id: targetId, stars_id: starsId });
    return { ok: !refused(r?.text), text: r?.text || '' };
  },
  render: (ctx, viewId, outDir, id, opts) => renderFromView(ctx, viewId, outDir, id, opts),
};

/**
 * @returns {Promise<{winner, runnerUp, ranking, wins, verdicts, failed, cropRect, defaultRecipe, candidates}>}
 * Throws RecipeStageEmpty when no recipe survives (the linear target is then untouched).
 */
export async function runRecipeStage(ctx, { targetName, starsId, brief, recipes, outDir, stretchers, postStretch, compare, defaultRecipe, log = () => {}, ops = DEFAULT_OPS }) {
  fs.mkdirSync(outDir, { recursive: true });
  const { w, h } = await ops.dims(ctx, targetName);
  const cropRect = centreCropRect(w, h);
  const starBrief = { ...brief, _starIntegrity: {} };   // the star tools keep state on the brief: use a copy
  const qs = `${targetName}__qs`;
  const candidates = {}, failed = [];
  let starsReady = false;
  try {
    if (starsId) {
      try {
        await ops.clone(ctx, starsId, qs);
        const s = await ops.prepareStars(ctx, starBrief, qs);
        starsReady = s.ok;
        if (!s.ok) log(`  [recipes] quick-finish stars refused, quick finishes stay starless: ${s.text.slice(0, 200)}`);
      } catch (e) { log(`  [recipes] quick-finish stars unavailable (${e.message}): quick finishes stay starless`); }
    }
    for (const name of recipes) {
      const rId = `${targetName}__r_${name}`, qId = `${targetName}__q_${name}`, dir = path.join(outDir, name);
      try {
        if (typeof stretchers[name] !== 'function') throw new Error(`no stretcher for recipe ${name}`);
        await ops.clone(ctx, targetName, rId);
        const info = await stretchers[name](rId);
        await postStretch(rId);
        const stretchedXisf = path.join(dir, 'stretched.xisf');
        await ops.save(ctx, rId, stretchedXisf);
        await ops.clone(ctx, rId, qId);
        await ops.close(ctx, rId);   // free memory before the quick finish
        let starsBlended = false, blendNote = null;
        if (starsReady) {
          const b = await ops.blendStars(ctx, starBrief, qId, qs);
          starsBlended = b.ok;
          if (!b.ok) blendNote = b.text.slice(0, 200);
        }
        const quickXisf = path.join(dir, 'quick.xisf');
        await ops.save(ctx, qId, quickXisf);
        const c = await ops.render(ctx, qId, dir, name, { rect: cropRect });
        candidates[name] = { stretchedXisf, quickXisf, overview: c.overview, crop: c.crop, applied: { stretch: info ?? null, starsBlended, ...(blendNote ? { blendNote } : {}) } };
        log(`  [recipes] ${name}: stretched and quick-finished${starsBlended ? '' : ' (no stars)'}`);
      } catch (e) {
        failed.push({ recipe: name, error: e.message });
        log(`  [recipes] ${name} skipped: ${e.message}`);
      } finally {
        for (const id of [rId, qId]) { try { await ops.close(ctx, id); } catch { /* already closed */ } }
      }
    }
  } finally {
    if (starsId) { try { await ops.close(ctx, qs); } catch { /* */ } }
  }

  const survivors = recipes.filter(n => candidates[n]);
  if (!survivors.length) throw new RecipeStageEmpty(`no recipe survived (${failed.map(f => `${f.recipe}: ${f.error}`).join('; ')})`);

  const cand = (n) => ({ id: n, overview: candidates[n].overview, crop: candidates[n].crop, rect: cropRect });
  const verdicts = [];
  for (let i = 0; i < survivors.length; i++) for (let j = i + 1; j < survivors.length; j++) {
    const a = survivors[i], b = survivors[j];
    const v = await compare(cand(a), cand(b), { label: `recipe_${a}_${b}` });
    verdicts.push({ a, b, winner: v.winner, confidence: v.confidence, reasons: v.reasons || [], agreed: v.agreed, ...(v.error ? { error: v.error } : {}) });
    log(`  [recipes] ${a} vs ${b}: ${v.winner} (${v.confidence}${v.error ? `, critic error: ${v.error}` : ''})`);
  }
  const tieBreak = survivors.includes(defaultRecipe) ? defaultRecipe : survivors[0];
  const { ranking, wins, winner } = rankRoundRobin(survivors, verdicts, tieBreak);
  await ops.assignFromFile(ctx, candidates[winner].stretchedXisf, targetName);
  const out = { winner, runnerUp: ranking[1] ?? null, ranking, wins, verdicts, failed, cropRect, defaultRecipe, candidates };
  fs.writeFileSync(path.join(outDir, 'tournament.json'), JSON.stringify(out, null, 2));
  log(`  [recipes] winner ${winner} (ranking ${ranking.join(' > ')}); ${targetName} now holds the ${winner} stretch`);
  return out;
}
