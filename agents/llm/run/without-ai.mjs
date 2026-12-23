// The end of a run without AI: every stretch the preparation made is finished with the fixed steps for its kind of target and
// shown to the user, who chooses. Nobody ranks the pictures; A, the stretch that suits the target, is exported straight away. The
// last picture is a bolder version of A: the curve goes on A without its stars, then the star steps run again.
import fs from 'node:fs';
import path from 'node:path';
import { assessBurn } from '../../ops/quality-gates.mjs';
import { measureBackgroundFloor } from '../../ops/subject-metrics.mjs';
import { closeRunWindows } from '../../ops/run-windows.mjs';
import { finishFor, finishName, orderStretches, runFixedFinish, STARS_ONLY, starSteps } from '../fixed-finish.mjs';
import { DEFAULT_OPS, finalistsRecord, saveFinalist } from '../finalists.mjs';
import { refusedCalls } from '../no-ai.mjs';
import { appendRunIndex } from '../preferences.mjs';
import { nameRun } from '../run-names.mjs';
import { makeFinalistStars } from '../rgb-stars-step.mjs';
import { writeRunArtifacts } from '../run-artifacts.mjs';
import { setAsidePrevious, updateStarredExport } from '../steering-set.mjs';
import { finishDefects } from './final-picture.mjs';

const PAGE = 'http://localhost:3847/finalists', BOLDER = 'bolder version of A', DARK = 0.03, BRIGHT = 0.16, WHITE = 0.01;   // editor/server.mjs; sky levels and white share a picture is labelled at (a burnt-out Rosette: 0.09, good pictures: 0.00002)

/** Every stretch of the contest by name; the round of GHS stretches gives its own instead of the one it handed on. */
export function allStretches(tournament) {
  const { ghs3, ...rest } = tournament?.candidates || {}, round = tournament?.subRounds?.ghs3?.candidates;
  return { ...(round ? round : ghs3 ? { ghs3 } : {}), ...rest };
}

const measuredSky = async (ctx, id) => (await measureBackgroundFloor(ctx, id))?.bgLevel;
/** Share of the picture that is white (all channels above 0.9) over an area larger than a star. */
const measuredWhite = async (ctx, id) => { const b = await assessBurn(ctx, id); return b.brightFraction * b.coreWhiteFraction; };

/** Writes the pictures and <target>_<run>_finalists.json. Returns { finalistsJson, finalists, leftOut }; throws when no picture could be made. */
export async function buildFixedPictures(ctx, { store, brief, prepResult, outputDir, targetName, prefsDir, first, configPath = null, addStars = null, evaluateDefects, log = () => {}, ops = DEFAULT_OPS, sky = measuredSky, white = measuredWhite, finishWith = runFixedFinish }) {
  const data = brief.dataDescription || {}, finish = finishFor(brief), stretches = allStretches(prepResult.tournament), made = [], problems = [], views = prepResult.views || {};
  const names = orderStretches(Object.keys(stretches), first), unused = data.narrowband ? [] : [views.l && 'L', views.ha && 'Ha'].filter(Boolean), starsFile = data.starless ? null : prepResult.starsFile || null;
  if (!names.length) {   // the contest gave nothing: the plain stretch is in the working view
    const f = path.join(store.baseDir, 'prep', 'recipes', 'plain', 'stretched.xisf'); await ops.save(ctx, views.rgb, f); names.push('plain stretch'); stretches['plain stretch'] = { stretchedXisf: f };
  }
  fs.mkdirSync(outputDir, { recursive: true }); fs.mkdirSync(path.join(prefsDir, 'thumbs'), { recursive: true });
  const starlessA = path.join(store.baseDir, 'prep', 'fixed_A_starless.xisf'), jobs = names.map(name => {
    const c = stretches[name], list = finish || (c.quickXisf ? null : STARS_ONLY); return { name, list, file: list ? c.stretchedXisf : c.quickXisf, hasStars: c.applied?.starsBlended !== false, called: { finished: !!finish, unused } };
  });
  if (finish) jobs.push({ name: BOLDER, bolder: true, list: starSteps(finish), file: starlessA, called: { as: BOLDER } });
  for (const { name, bolder, list, file, hasStars, called } of jobs) {
    if (bolder && !made.length) break;
    const label = String.fromCharCode(65 + made.length), id = `${targetName}_fin_${label}`, stretch = bolder ? made[0].stretch : name, open = new Set();
    const onStarless = bolder ? () => ops.curves(ctx, id, 'bolder') : finish && !made.length ? () => ops.save(ctx, id, starlessA) : undefined;
    const openAs = async (file, v) => { await ops.open(ctx, file, v); open.add(v); }, closeView = async v => { if (open.delete(v)) await ops.close(ctx, v); };
    try {
      log(`  [without AI] ${label}: ${name}`); await openAs(file, id);
      const r = list ? await finishWith(ctx, { finish: list, brief, store, view: id, starsFile, onStarless, log }) : { sky: await sky(ctx, id), failed: [], starsBlended: hasStars };
      let burnt = false; try { burnt = await white(ctx, id) > WHITE; } catch (e) { log(`  [without AI] ${name}: ${e.message}`); }
      const how = `${finishName(name, { ...called, starless: data.starless, result: r })}${r.sky < DARK ? ', sky very dark' : r.sky > BRIGHT ? ', sky very bright' : ''}${burnt ? ', largely burnt out' : ''}`;
      let defects; try { defects = await evaluateDefects(ctx, id); } catch (e) { defects = [`defect check failed: ${e.message}`]; }
      made.push({ stretch, finished: !!finish, ...await saveFinalist(ctx, { label, how, id, defects, base: pictureBase({ outputDir, targetName, store }, label), centre: brief._inventory?.centre || null, prefsDir, addStars, ops, log, openAs, closeView }) });
    } catch (e) { problems.push(`${name}: ${e.message}`); log(`  [without AI] ${name} left out: ${e.message}`); }
    finally { for (const v of [...open]) { try { await closeView(v); } catch { /* gone */ } } }
  }
  fs.rmSync(starlessA, { force: true });
  if (!made.length) throw new Error(`no picture could be made (${problems.join('; ')})`);
  const finalists = made.map(({ coreRect, ...f }) => f), starsReg = addStars?.registration?.();
  const rec = { ...finalistsRecord({ runId: store.runId, target: targetName, classification: brief.target?.classification || null, finalists, verdicts: [], ranking: [], criticPick: null }), noAi: true, configPath, ...(problems.length ? { leftOut: problems } : {}), ...(starsReg ? { starsReg } : {}) };
  const finalistsJson = `${pictureBase({ outputDir, targetName, store })}s.json`; fs.writeFileSync(finalistsJson, JSON.stringify(rec, null, 2));
  return { finalistsJson, finalists, leftOut: problems };
}
/** <folder>/<target>_<short run id>_finalist[_<label>], as in a run with an agent. */
const pictureBase = ({ outputDir, targetName, store }, label) => path.join(outputDir, `${targetName}_${String(store.runId).split('_').pop()}_finalist${label ? `_${label}` : ''}`);

/** Puts the first picture in place as <target>_giga, as a pick would; what was there stays as <target>_giga_previous. */
export function exportFirst({ outputDir, targetName, first }) {
  const base = path.join(outputDir, `${targetName}_giga`), previous = setAsidePrevious(base); setAsidePrevious(`${base}_RGBstars`);
  for (const [from, ext] of [[first.xisf, 'xisf'], [first.png, 'png']]) if (from && fs.existsSync(from)) fs.copyFileSync(from, `${base}.${ext}`);
  if (first.starlessXisf && !first.defects?.includes('no stars')) updateStarredExport(base, first.xisf, first.jpg?.full);
  return { xisf: `${base}.xisf`, previous };
}

/** The whole end of the run: pictures, export, page, summary, windows. `parts` replaces PixInsight in tests. */
export async function finishWithoutAi({ ctx, config = {}, store, brief, prepResult, outputDir, targetName, prefsDir, opts, configPath, first, starsPlan, startWindowIds, startedAt, log = console.log, parts = {} }) {
  log('\n--- Fixed finish: one picture per stretch, no AI ---');
  const addStars = starsPlan?.stars ? makeFinalistStars(starsPlan) : null, { finalistsJson, finalists, leftOut } = await buildFixedPictures(ctx, { store, brief, prepResult, outputDir, targetName, prefsDir, first, configPath, addStars, log, evaluateDefects: finishDefects({ ctx, store, brief }), ...parts });
  const a = finalists[0], exported = exportFirst({ outputDir, targetName, first: a }), final = { variant_id: a.label, variant_path: a.starlessXisf || a.xisf, agent: 'fixed_finish', notes: a.how };
  store.writeFinalSelection(final); appendRunIndex(prefsDir, { runId: store.runId, target: targetName, classification: brief.target?.classification || null, finalistsJson, ts: Date.now() });
  await nameRun({ ctx, runDir: store.baseDir, config, targetName, outputDir, finalistsJson, exported: { sameAs: a.label }, log, parts: parts.names });
  await writeRunArtifacts(store, 'finished', { agentRuns: [], exportSource: `fixed finish ${a.label}`, elapsedMs: Date.now() - startedAt, finalSelection: final, log });
  log(`\n${'='.repeat(60)}\n  Finished without AI in ${Math.round((Date.now() - startedAt) / 60000)} min. Nobody has judged the pictures; the choice is yours.`);
  for (const f of finalists) log(`  ${f.label}: ${f.how}${f.defects.length ? ` [measured: ${f.defects.join(', ')}]` : ''}\n     ${f.jpg.full}`);
  log(`  Exported: ${exported.xisf} (${a.label})${exported.previous ? `; the earlier one is now ${exported.previous.xisf || exported.previous.png}` : ''}`);
  log(`  Choose: node editor/server.mjs, then ${PAGE}\n      or: node agents/llm/pick.mjs --run ${store.runId} --pick ${finalists.map(f => f.label).join('|')}\n${'='.repeat(60)}`);
  if (leftOut.length) { log(`  INCOMPLETE: no picture from ${leftOut.join('; ')}`); process.exitCode = 3; }
  if (starsPlan?.stars && finalists.some(f => f.defects.includes('no stars'))) { log('  INCOMPLETE: the RGB stars could not be added to every picture.'); process.exitCode = 3; }
  if (!opts.keepWindows) try { await closeRunWindows(ctx, startWindowIds, log); } catch (e) { log(`  Window cleanup skipped: ${e.message}`); }
  if (refusedCalls().length) { log(`  FAILED: a model was asked for (${refusedCalls().join(', ')})`); process.exitCode = 5; }
}
