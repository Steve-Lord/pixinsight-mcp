// The end of a run without AI: every stretch the preparation made is finished with the fixed steps for its kind of target and
// shown to the user, who chooses. Nobody ranks the pictures; A, the stretch that suits the target, is exported straight away. The
// last picture is a bolder version of A: the curve goes on A without its stars, then the star steps run again. A nebula needs it only when
// the bold stretch gave no picture: its steps work towards the levels of the bold look instead. Every picture is measured before its stars go
// on: a burnt-out, black or grey one is not offered (agents/ops/picture-levels.mjs), nor a nebula as good as the same as another. A nebula
// whose stretch is burnt out already is not finished at all: the measured steps would only pull the white core below the limit.
import fs from 'node:fs';
import path from 'node:path';
import { burntOut, measurePicture, pictureFault } from '../../ops/picture-levels.mjs';
import { closeRunWindows } from '../../ops/run-windows.mjs';
import { finishAfter, finishFor, finishName, orderStretches, runFixedFinish, STARS_ONLY, bolderLook, bolderSteps, unusedChannels } from '../fixed-finish.mjs';
import { DEFAULT_OPS, finalistsRecord, saveFinalist } from '../finalists.mjs';
import { refusedCalls } from '../no-ai.mjs';
import { appendRunIndex } from '../preferences.mjs';
import { nameRun } from '../run-names.mjs';
import { sameLevels } from '../stretch-plan.mjs';
import { makeFinalistStars } from '../rgb-stars-step.mjs';
import { writeRunArtifacts } from '../run-artifacts.mjs';
import { setAsidePrevious, updateStarredExport } from '../steering-set.mjs';
import { finishDefects } from './final-picture.mjs';

const PAGE = 'http://localhost:3847/finalists', BOLDER = 'bolder version of A';   // editor/server.mjs

/** Every stretch of the contest by name; the round of GHS stretches gives its own instead of the one it handed on. */
export function allStretches(tournament) {
  const { ghs3, ...rest } = tournament?.candidates || {}, round = tournament?.subRounds?.ghs3?.candidates;
  return { ...(round ? round : ghs3 ? { ghs3 } : {}), ...rest };
}

/** The picture was made, and it is no good. */
class NotOffered extends Error {}

/** Writes the pictures and <target>_<run>_finalists.json. Returns { finalistsJson, finalists, leftOut, notOffered }: what went wrong, and what was made but is no good; throws when no picture could be made. */
export async function buildFixedPictures(ctx, { store, brief, prepResult, outputDir, targetName, prefsDir, first, configPath = null, addStars = null, evaluateDefects, log = () => {}, ops = DEFAULT_OPS, levels = measurePicture, finishWith = runFixedFinish }) {
  const data = brief.dataDescription || {}, finish = finishFor(brief), stretches = allStretches(prepResult.tournament), made = [], problems = [], rejected = [], nebula = !String(brief.target?.classification || '').startsWith('galaxy'), views = prepResult.views || {};
  const names = orderStretches(Object.keys(stretches), first), unused = unusedChannels(brief, { L: views.l, Ha: views.ha }), starsFile = data.starless ? null : prepResult.starsFile || null;
  if (!names.length) {   // the contest gave nothing: the plain stretch is in the working view
    const f = path.join(store.baseDir, 'prep', 'recipes', 'plain', 'stretched.xisf'); await ops.save(ctx, views.rgb, f); names.push('plain stretch'); stretches['plain stretch'] = { stretchedXisf: f };
  }
  fs.mkdirSync(outputDir, { recursive: true }); fs.mkdirSync(path.join(prefsDir, 'thumbs'), { recursive: true });
  const starlessA = path.join(store.baseDir, 'prep', 'fixed_A_starless.xisf'), jobs = names.map(name => {
    const c = stretches[name], list = finishAfter(finish, name) || (c.quickXisf ? null : STARS_ONLY); return { name, list, file: list ? c.stretchedXisf : c.quickXisf, hasStars: c.applied?.starsBlended !== false, called: { finished: !!finish, unused } };
  });
  /** Makes one picture; a bad one only `anyway`. */
  const make = async (job, anyway = false) => {
    const { name, bolder, list, file, hasStars, called } = job, label = String.fromCharCode(65 + made.length), id = `${targetName}_fin_${label}`, stretch = bolder ? made[0].stretch : name, open = new Set(); let fault = null, now = null, burnt = null;
    const check = async () => { try { now = await levels(ctx, id); fault = burnt || pictureFault(now, { nebula }); } catch (e) { log(`  [without AI] ${name}: not measured (${e.message})`); } if (!fault && finish?.measured && now) { const twin = made.find(m => sameLevels(now, m.levels)); if (twin) fault = { text: `as good as the same as ${twin.label}`, by: 0 }; } if (fault && !anyway) throw new NotOffered(fault.text); };
    const onStarless = async () => { if (finish && !bolder && !made.length) await ops.save(ctx, id, starlessA); await check(); };
    const openAs = async (file, v) => { await ops.open(ctx, file, v); open.add(v); }, closeView = async v => { if (open.delete(v)) await ops.close(ctx, v); };
    try {
      log(`  [without AI] ${label}: ${name}`); await openAs(file, id); if (bolder && !finish.measured) await ops.curves(ctx, id, 'bolder'); if (!list) await check();
      if (list && finish?.measured && !bolder) { try { burnt = burntOut(await levels(ctx, id), { nebula }); } catch { /* the check after the steps says so */ } if (burnt && !anyway) { fault = burnt; throw new NotOffered(`${burnt.text} in the stretch already`); } }
      const r = list ? await finishWith(ctx, { finish: list, brief, store, view: id, starsFile, onStarless, log }) : { failed: [], starsBlended: hasStars }, how = `${finishName(name, { ...called, starless: data.starless, result: r })}${fault ? `, ${fault.text}` : ''}`;
      let defects; try { defects = await evaluateDefects(ctx, id); } catch (e) { defects = [`defect check failed: ${e.message}`]; }
      made.push({ stretch, finished: !!finish, levels: now, ...(r.off?.length ? { offGoals: r.off.map(o => o.what) } : {}), ...await saveFinalist(ctx, { label, how, id, defects, base: pictureBase({ outputDir, targetName, store }, label), centre: brief._inventory?.centre || null, prefsDir, addStars, ops, log, openAs, closeView }) });
    } catch (e) {
      if (e instanceof NotOffered) { rejected.push({ job, fault }); log(`  [without AI] ${name} not offered: ${e.message}`); } else { problems.push(`${name}: ${e.message}`); log(`  [without AI] ${name} left out: ${e.message}`); }
    } finally { for (const v of [...open]) { try { await closeView(v); } catch { /* gone */ } } }
  };
  for (const job of jobs) await make(job);
  if (!made.length && rejected.length) { log('  [without AI] none of the pictures is good: the least bad one is shown'); await make(rejected.splice(rejected.indexOf(rejected.reduce((a, b) => (b.fault.by < a.fault.by ? b : a))), 1)[0].job, true); }
  if (finish && made.length && !(finish.measured && made.some(m => m.stretch === bolderLook(finish)))) await make({ name: BOLDER, bolder: true, list: bolderSteps(finishAfter(finish, made[0].stretch)), file: starlessA, called: { as: BOLDER } });
  fs.rmSync(starlessA, { force: true });
  if (!made.length) throw new Error(`no picture could be made (${problems.join('; ')})`);
  const finalists = made.map(({ coreRect, levels, ...f }) => f), starsReg = addStars?.registration?.(), notOffered = rejected.map(x => `${x.job.name}: ${x.fault.text}`);
  const rec = { ...finalistsRecord({ runId: store.runId, target: targetName, classification: brief.target?.classification || null, finalists, verdicts: [], ranking: [], criticPick: null }), noAi: true, configPath, ...(problems.length ? { leftOut: problems } : {}), ...(notOffered.length ? { notOffered } : {}), ...(starsReg ? { starsReg } : {}) };
  const finalistsJson = `${pictureBase({ outputDir, targetName, store })}s.json`; fs.writeFileSync(finalistsJson, JSON.stringify(rec, null, 2));
  return { finalistsJson, finalists, leftOut: problems, notOffered };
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
  const addStars = starsPlan?.stars ? makeFinalistStars(starsPlan) : null, { finalistsJson, finalists, leftOut, notOffered } = await buildFixedPictures(ctx, { store, brief, prepResult, outputDir, targetName, prefsDir, first, configPath, addStars, log, evaluateDefects: finishDefects({ ctx, store, brief }), ...parts });
  const a = finalists[0], exported = exportFirst({ outputDir, targetName, first: a }), final = { variant_id: a.label, variant_path: a.starlessXisf || a.xisf, agent: 'fixed_finish', notes: a.how };
  store.writeFinalSelection(final); appendRunIndex(prefsDir, { runId: store.runId, target: targetName, classification: brief.target?.classification || null, finalistsJson, ts: Date.now() });
  await nameRun({ ctx, runDir: store.baseDir, config, targetName, outputDir, finalistsJson, exported: { sameAs: a.label }, log, parts: parts.names });
  await writeRunArtifacts(store, 'finished', { agentRuns: [], exportSource: `fixed finish ${a.label}`, elapsedMs: Date.now() - startedAt, finalSelection: final, log });
  log(`\n${'='.repeat(60)}\n  Finished without AI in ${Math.round((Date.now() - startedAt) / 60000)} min. Nobody has judged the pictures; the choice is yours.`);
  for (const f of finalists) log(`  ${f.label}: ${f.how}${f.defects.length ? ` [measured: ${f.defects.join(', ')}]` : ''}${f.offGoals ? ` [off its goals: ${f.offGoals.join(', ')}]` : ''}\n     ${f.jpg.full}`);
  log(`  Exported: ${exported.xisf} (${a.label})${exported.previous ? `; the earlier one is now ${exported.previous.xisf || exported.previous.png}` : ''}`);
  log(`  Choose: node editor/server.mjs, then ${PAGE}\n      or: node agents/llm/pick.mjs --run ${store.runId} --pick ${finalists.map(f => f.label).join('|')}\n${'='.repeat(60)}`);
  if (notOffered.length) log(`  Made but not offered: ${notOffered.join('; ')}`);
  if (leftOut.length) { log(`  INCOMPLETE: no picture from ${leftOut.join('; ')}`); process.exitCode = 3; }
  if (starsPlan?.stars && finalists.some(f => f.defects.includes('no stars'))) { log('  INCOMPLETE: the RGB stars could not be added to every picture.'); process.exitCode = 3; }
  if (!opts.keepWindows) try { await closeRunWindows(ctx, startWindowIds, log); } catch (e) { log(`  Window cleanup skipped: ${e.message}`); }
  if (refusedCalls().length) { log(`  FAILED: a model was asked for (${refusedCalls().join(', ')})`); process.exitCode = 5; }
}
