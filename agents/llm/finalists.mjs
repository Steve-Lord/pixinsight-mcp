// Finalists (decisionMode "tournament", spec section 4): three versions the user chooses from.
//   A = the agent's finish, B = the winning stretch with the fixed finishing steps (what the user gets without AI; for a
//       target without such steps prep's quick finish of the runner-up recipe, or the winner's when there is none),
//   C = halfway between A and the winning recipe's quick finish (default "between"), or A through a global
//       curve ("bolder", falling back to "gentler" when bolder adds clipping or oversaturation).
// The side-by-side critic ranks them round robin; its pick is what the run exports. Each finalist is saved as
// XISF + PNG with three JPEGs (full, core crop, edge crop) and a thumb in the preferences folder; every defect gate
// result is recorded, nothing is removed. All PixInsight work goes through `ops`, so tests run without PixInsight.
import fs from 'node:fs';
import path from 'node:path';
import { centreCropRect, rankRoundRobin } from './tournament.mjs';
import { thumbPathFor } from './preferences.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { renderOverviewJpeg } from './aesthetic-critic.mjs';
import { renderCropJpeg } from './vision.mjs';
import { saveView } from './recipe-stage.mjs';
import { finishName, pictureBFinish, runFixedFinish } from './fixed-finish.mjs';
import { closeImage } from '../ops/image-mgmt.mjs';

export const BRACKET_CURVES = Object.freeze({
  bolder: { K: [[0, 0], [0.25, 0.22], [0.5, 0.5], [0.75, 0.79], [1, 1]], S: [[0, 0], [0.5, 0.58], [1, 1]] },
  gentler: { K: [[0, 0], [0.25, 0.28], [0.5, 0.5], [0.75, 0.72], [1, 1]], S: [[0, 0], [0.5, 0.44], [1, 1]] },
});
const CLIP_DEFECTS = new Set(['burn_clip', 'saturation']);

export const DEFAULT_OPS = {
  open: (ctx, file, id) => openXisfAs(ctx, file, id),
  close: (ctx, id) => closeImage(ctx, id),
  async dims(ctx, id) {
    const r = await ctx.pjsr(`var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('no view ${id}'); JSON.stringify({ w: w.mainView.image.width, h: w.mainView.image.height });`);
    if (r.status === 'error') throw new Error(`dims ${id}: ${r.error?.message}`);
    return JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
  },
  async curves(ctx, id, which) {
    const c = BRACKET_CURVES[which], pts = (a) => a.map(p => `[${p[0]},${p[1]}]`).join(',');
    const r = await ctx.pjsr(`var v = ImageWindow.windowById('${id}'); if (v.isNull) throw new Error('no view ${id}'); v = v.mainView;
      var K = new CurvesTransformation; K.K = [${pts(c.K)}]; if (!K.executeOn(v, false)) throw new Error('bracket K curve failed');
      var S = new CurvesTransformation; S.S = [${pts(c.S)}]; if (!S.executeOn(v, false)) throw new Error('bracket S curve failed'); 'ok';`);
    if (r.status === 'error') throw new Error(`bracket ${which} on ${id}: ${r.error?.message}`);
  },
  // C for the "between" bracket: (1-weight)*A + weight*other, other opened from its XISF; sizes must match.
  async blend(ctx, id, file, weight) {
    const tmp = '__fin_blend';
    await openXisfAs(ctx, file, tmp);
    try {
      const r = await ctx.pjsr(`var a = ImageWindow.windowById('${id}'), b = ImageWindow.windowById('${tmp}');
        if (a.isNull || b.isNull) throw new Error('blend: view missing');
        var ia = a.mainView.image, ib = b.mainView.image;
        if (ia.width !== ib.width || ia.height !== ib.height || ia.numberOfChannels !== ib.numberOfChannels) throw new Error('blend: size mismatch ' + ia.width + 'x' + ia.height + ' vs ' + ib.width + 'x' + ib.height);
        var P = new PixelMath; P.expression = '${1 - weight}*$T + ${weight}*${tmp}'; P.useSingleExpression = true; P.createNewImage = false;
        if (!P.executeOn(a.mainView, false)) throw new Error('blend PixelMath failed'); 'ok';`);
      if (r.status === 'error') throw new Error(`blend ${id}: ${r.error?.message}`);
    } finally { await closeImage(ctx, tmp); }
  },
  save: saveView,
  overview: (ctx, id, file, maxDim) => renderOverviewJpeg(ctx, id, file, maxDim),
  crop: (ctx, id, file, rect) => renderCropJpeg(ctx, id, file, rect),
};

/** The finalists.json content (pure). */
export function finalistsRecord({ runId, target, classification, finalists, verdicts, ranking, criticPick = ranking[0] ?? null }) {
  return { version: 1, runId, target, classification, criticPick, ranking, verdicts, finalists };
}

/**
 * Saves the open view `id` as picture `label` (XISF, PNG, JPEGs, thumb) under `base` and returns its record. With `addStars` the view is
 * starless: the RGB stars go on it first. openAs / closeView keep the caller's list of open views.
 */
export async function saveFinalist(ctx, { label: L, how, id, defects, base, centre, prefsDir, addStars, ops = DEFAULT_OPS, log = () => {}, openAs, closeView }) {
  const xisf = `${base}.xisf`, png = `${base}.png`;
  let starlessXisf = null, starred = false;
  if (addStars) {
    // defects were measured on the starless image (as the agent's gates are); stars go on, the view becomes the result
    starlessXisf = `${base}_starless.xisf`;
    await ops.save(ctx, id, starlessXisf);
    try {
      await addStars(starlessXisf, base);
      await closeView(id);
      await openAs(xisf, id);
      starred = true;
    } catch (e) {
      log(`  [finalists] ${L}: RGB stars failed (${e.message}): kept starless`);
      defects.push('no stars');
      how = `${how}, no stars`;
    }
  }
  const { w, h } = await ops.dims(ctx, id);
  if (!starred) await ops.save(ctx, id, xisf);
  await ops.save(ctx, id, png);
  const jpg = { full: `${base}_full.jpg`, core: `${base}_core.jpg`, edge: `${base}_edge.jpg` };
  const coreRect = centreCropRect(w, h, { centre }), edgeRect = centreCropRect(w, h, { centre: [w / 4, h / 4] });
  await ops.overview(ctx, id, jpg.full, 1500);
  await ops.crop(ctx, id, jpg.core, coreRect);
  await ops.crop(ctx, id, jpg.edge, edgeRect);
  const thumb = thumbPathFor(prefsDir, xisf);
  await ops.overview(ctx, id, thumb, 800);
  log(`  [finalists] ${L}: ${how}${defects.length ? ` (defects: ${defects.join(', ')})` : ''}`);
  return { label: L, how, xisf, png, jpg, thumb, defects, coreRect, ...(starlessXisf ? { starlessXisf } : {}) };
}

/**
 * @returns {Promise<{ finalistsJson: string, criticPick: { label, xisf, png }, finalists: object[], ranking, verdicts }>}
 * Throws on a PixInsight error (the caller then exports the agent's finish as before); every view it opened is closed.
 */
export async function buildFinalists(ctx, { store, brief, finalSelection, outputDir, targetName, compare, evaluateDefects, prefsDir, log = () => {}, ops = DEFAULT_OPS, addStars = null, finishWith = runFixedFinish }) {
  const t = brief._tournament, bracket = brief.tournament?.bracket || 'between';
  const quick = (t.runnerUp && t.candidates[t.runnerUp]) ? { recipe: t.runnerUp, xisf: t.candidates[t.runnerUp].quickXisf } : { recipe: t.winner, xisf: t.candidates[t.winner].quickXisf };
  const centre = brief._inventory?.centre || null;
  // Files carry the run's short id so a rerun into the same outputDir never overwrites an earlier run's finalists
  const runTag = store?.runId ? `_${String(store.runId).split('_').pop()}` : '';
  const base = (L) => path.join(outputDir, `${targetName}${runTag}_finalist_${L}`);
  // A quick finish whose star layer could not be blended back is starless: it is marked, never exported as the
  // critic's pick, and never blended into C
  // A starless deliverable (narrowband with RGB stars, 2026-12-17: addStars given) builds every finalist starless by
  // design and puts the RGB stars on each before it is rendered and judged.
  const starless = (recipe) => !addStars && t.candidates[recipe]?.applied?.starsBlended === false;
  const viewId = (L) => `${targetName}_fin_${L}`;
  fs.mkdirSync(outputDir, { recursive: true });
  fs.mkdirSync(path.join(prefsDir, 'thumbs'), { recursive: true });
  const open = new Set();
  const openAs = async (file, id) => { await ops.open(ctx, file, id); open.add(id); };
  const closeView = async (id) => { if (open.delete(id)) await ops.close(ctx, id); };
  const defectsOf = async (id) => { try { return await evaluateDefects(ctx, id); } catch (e) { log(`  [finalists] defect check on ${id} failed: ${e.message}`); return [`defect check failed: ${e.message}`]; } };

  const finish = (L, how, id, defects) => saveFinalist(ctx, { label: L, how, id, defects, base: base(L), centre, prefsDir, addStars, ops, log, openAs, closeView });

  /** Opens the winning stretch as `id` and puts the fixed steps on it; null (nothing open) when the target has none or they break. */
  const openFixed = async (id) => {
    const steps = pictureBFinish(brief), w = t.candidates[t.winner]; if (!steps || !w.stretchedXisf) return null;
    const { starless: later, narrowband, channels = {} } = brief.dataDescription;
    try {
      await openAs(w.stretchedXisf, id);
      const result = await finishWith(ctx, { finish: steps, brief, store, view: id, starsFile: t.starsFile || null, log });
      return { how: finishName(w.applied?.variant || t.winner, { unused: narrowband ? [] : ['L', 'Ha'].filter(c => channels[c]), starless: later, result }), noStars: !later && !result.starsBlended };
    } catch (e) { log(`  [finalists] fixed steps for B failed (${e.message}): quick finish instead`); await closeView(id); return null; }
  };

  const finalists = [];
  try {
    // A: the agent's finish
    await openAs(finalSelection.variant_path, viewId('A'));
    const defA = await defectsOf(viewId('A'));
    finalists.push(await finish('A', `agent finish (${t.winner})`, viewId('A'), defA));
    await closeView(viewId('A'));
    // B: the winning stretch with the fixed steps, else the runner-up recipe's quick finish
    const fixed = await openFixed(viewId('B'));
    if (!fixed) await openAs(quick.xisf, viewId('B'));
    const defB = await defectsOf(viewId('B')), noStars = fixed ? fixed.noStars : starless(quick.recipe);
    if (noStars) defB.push('no stars');
    finalists.push(await finish('B', fixed ? fixed.how : `quick finish (${quick.recipe})${noStars ? ', no stars' : ''}`, viewId('B'), defB));
    await closeView(viewId('B'));
    // C: "between" = halfway between A and prep's quick finish of the winning recipe (same stretch, less of the
    // agent's push; falls back to gentler when the two cannot be blended, e.g. a cropped finish); "bolder"/"gentler"
    // = a global curve on A, bolder falling back to gentler when it adds clipping or oversaturation A did not have
    let which = bracket, defC;
    if (which === 'between' && starless(t.winner)) { log(`  [finalists] the ${t.winner} quick finish has no stars: gentler instead of between`); which = 'gentler'; }
    for (;;) {
      await openAs(finalists[0].starlessXisf || finalists[0].xisf, viewId('C'));   // C is built starless like A was
      if (which === 'between') {
        try { await ops.blend(ctx, viewId('C'), t.candidates[t.winner].quickXisf, 0.5); }
        catch (e) { log(`  [finalists] between bracket not possible (${e.message}): gentler instead`); await closeView(viewId('C')); which = 'gentler'; continue; }
      } else await ops.curves(ctx, viewId('C'), which);
      defC = await defectsOf(viewId('C'));
      const added = defC.filter(d => CLIP_DEFECTS.has(d) && !defA.includes(d));
      if (which === 'bolder' && added.length) { log(`  [finalists] bolder bracket adds ${added.join(', ')}: gentler instead`); await closeView(viewId('C')); which = 'gentler'; continue; }
      break;
    }
    finalists.push(await finish('C', which === 'between' ? `halfway between A and the quick finish (${t.winner})` : `${which} version of A`, viewId('C'), defC));
    await closeView(viewId('C'));
  } finally {
    for (const id of [...open]) { try { await closeView(id); } catch { /* */ } }
  }

  const verdicts = [];
  const cand = (f) => ({ id: f.label, overview: f.jpg.full, crop: f.jpg.core, rect: f.coreRect });
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    const A = finalists[a], B = finalists[b];
    const v = await compare(cand(A), cand(B), { label: `finalist_${A.label}_${B.label}` });
    verdicts.push({ a: A.label, b: B.label, winner: v.winner, confidence: v.confidence, reasons: v.reasons || [], agreed: v.agreed, ...(v.error ? { error: v.error } : {}) });
    log(`  [finalists] ${A.label} vs ${B.label}: ${v.winner} (${v.confidence})`);
  }
  const { ranking } = rankRoundRobin(['A', 'B', 'C'], verdicts, 'A');
  const out = finalists.map(({ coreRect, ...f }) => f);
  const exportable = ranking.find(L => !out.find(f => f.label === L).defects.includes('no stars')) || 'A';
  const rec = finalistsRecord({ runId: store?.runId, target: targetName, classification: brief.target?.classification || null, finalists: out, verdicts, ranking, criticPick: exportable });
  const starsReg = addStars?.registration ? addStars.registration() : null;
  if (starsReg) rec.starsReg = starsReg;   // a steer of a finalist reuses the run's RGB star registration
  const finalistsJson = path.join(outputDir, `${targetName}${runTag}_finalists.json`);
  fs.writeFileSync(finalistsJson, JSON.stringify(rec, null, 2));
  const pick = out.find(f => f.label === rec.criticPick);
  log(`  [finalists] critic's pick: ${pick.label} (${pick.how}); ranking ${ranking.join(' > ')}${pick.label !== ranking[0] ? ` (${ranking[0]} has no stars, so it is not exported)` : ''}`);
  return { finalistsJson, criticPick: { label: pick.label, xisf: pick.xisf, png: pick.png, ...(pick.starlessXisf && !pick.defects.includes('no stars') ? { starlessXisf: pick.starlessXisf } : {}) }, finalists: out, ranking, verdicts };
}
