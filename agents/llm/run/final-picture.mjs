// The end of a run's pictures: which saved version is the result, the finalists, the exported files.
import fs from 'fs';
import path from 'path';
import { getBestVariant } from '../../artifact-store.mjs';
import { ledgerKey, repointChampions } from '../../ledger.mjs';
import { applySkyNudge } from '../../ops/brightness.mjs';
import { measureBackgroundFloor } from '../../ops/subject-metrics.mjs';
import { approveImage } from '../approve.mjs';
import { buildFinalists } from '../finalists.mjs';
import { isTournament } from '../gate-contract.mjs';
import { createRunComparator } from '../pairwise-critic.mjs';
import { appendRunIndex, preferencesDir } from '../preferences.mjs';
import { addRgbStars, makeFinalistStars } from '../rgb-stars-step.mjs';
import { steerStarsReuse } from '../steer-agent.mjs';
import { evaluateFinishGates } from '../tools.mjs';

/** The folder for the finished files, or one in the run when that cannot be written. */
export function outputFolder({ config, store, home }) {
  // An external output volume can disappear during a long run (M74 v12, 2026-11-10: /Volumes/Extension unmounted,
  // EACCES on mkdir killed the run after the agent had finished). Fall back to the run folder; never lose the result.
  let outputDir = config.files?.outputDir || path.join(home, 'Desktop');
  try { fs.mkdirSync(outputDir, { recursive: true }); fs.accessSync(outputDir, fs.constants.W_OK); }
  catch (e) {
    const fallback = path.join(store.baseDir || path.join(home, '.pixinsight-mcp', 'runs', store.runId), 'output');
    console.warn(`  [EXPORT] output folder ${outputDir} unavailable (${e.code || e.message}) — exporting to ${fallback}`);
    outputDir = fallback; fs.mkdirSync(outputDir, { recursive: true });
  }
  return outputDir;
}

/** The version the agent finished with; without one, the best that was saved. */
export function chooseFinal(store) {
  // PRIMARY PATH: read final-selection.json (written by finish tool)
  let finalSelection = store.readFinalSelection();
  let exportSource = finalSelection ? 'final-selection.json' : null;

  // RECOVERY: if no final-selection.json, reconstruct from trace
  if (!finalSelection) {
    console.log('  No final-selection.json — attempting trace recovery...');
    try {
      const tracePath = path.join(store.baseDir, 'trace.jsonl');
      if (fs.existsSync(tracePath)) {
        const traceLines = fs.readFileSync(tracePath, 'utf-8').trim().split('\n');
        // Find last successful finish call
        for (let i = traceLines.length - 1; i >= 0; i--) {
          try {
            const entry = JSON.parse(traceLines[i]);
            if (entry.tool === 'finish' && !entry.error && entry.resultSummary?.includes('PASSED')) {
              // New contract: finish has variant_id
              if (entry.args?.variant_id) {
                const variantMeta = store.getVariantById('giga_orchestrator', entry.args.variant_id);
                if (variantMeta) {
                  finalSelection = store.writeFinalSelection({
                    variant_id: entry.args.variant_id,
                    variant_path: variantMeta.xisfPath,
                    agent: 'giga_orchestrator',
                    notes: variantMeta.params?.notes || '',
                    finish_seq: entry.seq,
                    recovered: true,
                  });
                  exportSource = 'trace-recovery (variant_id)';
                  break;
                }
              }
              // LEGACY: old finish only had view_id — use last save_variant before this finish
              if (entry.args?.view_id) {
                const variants = store.listVariants('giga_orchestrator');
                if (variants.length > 0) {
                  const lastVariant = variants[variants.length - 1];
                  finalSelection = store.writeFinalSelection({
                    variant_id: lastVariant.variantId,
                    variant_path: lastVariant.xisfPath,
                    agent: 'giga_orchestrator',
                    notes: lastVariant.params?.notes || '',
                    finish_seq: entry.seq,
                    recovered: true,
                    legacy_view_id: entry.args.view_id,
                  });
                  exportSource = 'trace-recovery (legacy view_id → last variant)';
                  break;
                }
              }
            }
          } catch {} // skip malformed lines
        }
      }
    } catch (e) {
      console.log(`  Trace recovery error: ${e.message}`);
    }
  }

  // BEST-EFFORT FALLBACK (WI-07a): no final-selection and no PASSED finish in the trace ->
  // pick the best saved variant so export AND the core-specialist post-pass still run.
  if (!finalSelection) {
    try {
      const best = getBestVariant(store, 'giga_orchestrator');
      if (best) {
        finalSelection = store.writeFinalSelection({
          variant_id: best.variantId,
          variant_path: best.xisfPath,
          agent: 'giga_orchestrator',
          notes: 'RECOVERED best-effort (no passing finish)',
          recovered: true,
          gates_passed: false,
        });
        exportSource = 'best-variant fallback (no passing finish)';
        console.log(`  Best-variant fallback: ${best.variantId} (${best.xisfPath})`);
      }
    } catch (e) { console.log(`  Best-variant fallback error: ${e.message}`); }
  }
  return { finalSelection, exportSource };
}

/** Names the measured checks an open picture fails. */
export const finishDefects = ({ ctx, store, brief }) => async (_c, id) => {
  const g = await evaluateFinishGates(ctx, store, brief, id, 'giga_orchestrator', { mode: 'run', aesthetic: false, reference: false });
  return [...new Set((g.failedGates || []).map(x => x.gate))];
};

// decisionMode "tournament": three finalists (agent finish, the fixed steps, a bracket of the finish); the
// critic's round-robin pick is exported, the user picks later (scripts/pick.mjs or the editor's picker page).
export async function makeFinalists({ ctx, store, brief, opts, finalSelection, outputDir, targetName, starsPlan }) {
  if (!(!opts.steerOut && isTournament(brief) && brief._tournament?.winner && finalSelection && fs.existsSync(finalSelection.variant_path))) return null;
  try {
    console.log('\n--- Tournament: building three finalists ---');
    return await buildFinalists(ctx, {
      store, brief, finalSelection, outputDir, targetName, prefsDir: preferencesDir(), log: console.log,
      compare: createRunComparator(brief, { baseDir: store.baseDir, log: console.log }),
      evaluateDefects: finishDefects({ ctx, store, brief }),
      // starless deliverable (narrowband with RGB stars): every finalist gets the stars; one registration, reused
      addStars: starsPlan?.stars ? makeFinalistStars(starsPlan) : null,
    });
  } catch (e) { console.error(`  [finalists] failed (${e.message}): exporting the agent's finish`); return null; }
}

/** One line on a steer for the user: the agent's own sentence and the limits the picture breaks. */
export function steerSummary({ notes, gates } = {}, starsError = null) {
  const said = notes ? String(typeof notes === 'string' ? notes : JSON.stringify(notes)).slice(0, 160) : '';
  return `agent steer${said ? `: ${said}` : ''}${gates?.broken?.length ? ` (breaks limits: ${gates.broken.join(', ')})` : ''}${starsError ? ` (without its colour stars: ${starsError})` : ''}`;
}

/** A steer's result goes to its own folder: the user's <target>_giga export and the finalists stay as they are. */
export function writeSteerResult({ store, opts, finalSelection, starsPlan, outputDir, targetName }, addStars = addRgbStars) {
  let starsError = null;
  try {
    if (!finalSelection || !fs.existsSync(finalSelection.variant_path)) throw new Error('the agent saved no final image');
    fs.mkdirSync(opts.steerOut, { recursive: true });
    if (starsPlan?.stars) {
      // starless deliverable (2026-12-17): the agent worked starless; the RGB stars go on here, reusing the run's
      // registration when its finalists recorded one (a full stars step otherwise)
      const starlessOut = path.join(opts.steerOut, 'image_starless.xisf');
      fs.copyFileSync(finalSelection.variant_path, starlessOut);
      const reg = steerStarsReuse({ outputDir, targetName, baseRunId: opts.baseRun });
      if (reg) starsPlan.stars.reuseReg = reg;
      try { addStars(starsPlan, starlessOut, path.join(opts.steerOut, 'image')); }
      catch (e) { starsError = e.message; console.error(`  [stars] steer result kept starless: ${e.message}`); fs.copyFileSync(starlessOut, path.join(opts.steerOut, 'image.xisf')); }
    } else fs.copyFileSync(finalSelection.variant_path, path.join(opts.steerOut, 'image.xisf'));
    fs.writeFileSync(path.join(opts.steerOut, 'steer-result.json'), JSON.stringify({ runId: store.runId, variant: finalSelection.variant_id, summary: steerSummary(finalSelection, starsError) }, null, 2));
    console.log(`  Steer result: ${path.join(opts.steerOut, 'image.xisf')}`);
  } catch (e) { console.error(`  Steer result not written: ${e.message}`); process.exitCode = 1; }
}

/** Exports the result as <target>_giga; with separate RGB stars also the picture that has them. */
export async function exportFinal({ ctx, store, brief, opts, finalSelection, exportSource, fin, starsPlan, outputDir, targetName, xisfPath, pngPath }) {
  let starredPath = null, starsError = null;
  try {
    if (finalSelection && fs.existsSync(finalSelection.variant_path)) {
      // a starred narrowband finalist is exported from its starless file: the stars step below puts the same stars on
      // (reusing the finalists' registration), so they are never added twice
      const exportPath = fin?.criticPick.starlessXisf ?? fin?.criticPick.xisf ?? finalSelection.variant_path;
      console.log(`  Export source: ${exportSource}`);
      console.log(`  Final artifact: ${finalSelection.variant_id} → ${exportPath}`);

      // Open the saved XISF in PI, export as XISF + PNG
      const r = await ctx.pjsr(`
        var w = ImageWindow.open('${exportPath.replace(/'/g, "\\'")}');
        if (w.length === 0) throw new Error('Failed to open variant XISF');
        var win = w[0];
        win.show();

        var xp = '${xisfPath.replace(/'/g, "\\'")}';
        if (File.exists(xp)) File.remove(xp);
        win.saveAs(xp, false, false, false, false);

        var pp = '${pngPath.replace(/'/g, "\\'")}';
        if (File.exists(pp)) File.remove(pp);
        win.saveAs(pp, false, false, false, false);

        'Exported ' + win.mainView.id + ' median=' + win.mainView.image.median().toFixed(4) + ' max=' + win.mainView.image.maximum().toFixed(4);
      `);
      console.log(`  ${r.outputs?.consoleOutput || 'done'}`);
      // Export nudge (2026-11-30): a sky level outside the approved band is moved toward it with one midtones transfer
      // (at most 25 %), then the files are re-saved. The agent's image is untouched; only the exported copy changes.
      if (brief.brightness?.adviceOnly) console.log('  Sky nudge skipped (gate policy "defects": the sky band is advice)');
      else if (brief.brightness) {
        try {
          const vid = (r.outputs?.consoleOutput || '').match(/^Exported (\S+)/)?.[1];
          const nd = vid ? await applySkyNudge(ctx, vid, brief.brightness, measureBackgroundFloor) : null;
          if (nd?.applied) {
            await ctx.pjsr(`var w = ImageWindow.windowById('${vid}'); ['${xisfPath.replace(/'/g, "\\'")}', '${pngPath.replace(/'/g, "\\'")}'].forEach(function (p) { if (File.exists(p)) File.remove(p); w.saveAs(p, false, false, false, false); }); 'ok';`);
            console.log(`  Sky level nudged ${nd.sky0.toFixed(4)} -> ${nd.sky.toFixed(4)} (band ${brief.brightness.lo.toFixed(4)}-${brief.brightness.hi.toFixed(4)}, mtf ${nd.m.toFixed(4)})`);
          } else if (nd) console.log(`  Sky level ${nd.sky.toFixed(4)} inside the band ${brief.brightness.lo.toFixed(4)}-${brief.brightness.hi.toFixed(4)}: no nudge`);
          try { fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'sky_nudge', band: { lo: brief.brightness.lo, hi: brief.brightness.hi, source: brief.brightness.source }, ...(nd || {}) }) + '\n'); } catch { /* */ }
        } catch (e) { console.log(`  Sky level nudge skipped: ${e.message}`); }
      }
      console.log(`  Saved: ${xisfPath}`);
      console.log(`  Saved: ${pngPath}`);
      if (starsPlan?.stars) {
        try {
          const st = addRgbStars(starsPlan, xisfPath, path.join(outputDir, `${targetName}_giga_RGBstars`));
          starredPath = st.jpg; console.log(`  Saved (with stars): ${st.xisf}`); console.log(`  Saved (with stars): ${st.jpg}`);
        } catch (e) { starsError = e.message; console.error(`  [stars] FAILED: ${e.message}`); }
      }
      if (fin) {
        try {
          appendRunIndex(preferencesDir(), { runId: store.runId, target: targetName, classification: brief.target?.classification || null, finalistsJson: fin.finalistsJson, ts: Date.now() });
          console.log(`  Finalists: ${fin.finalistsJson} (critic's pick ${fin.criticPick.label}; ranking ${fin.ranking.join(' > ')})`);
          console.log(`  Pick yours: node agents/llm/pick.mjs --run ${store.runId} --pick A|B|C [--note "why"] [--approve]`);
        } catch (e) { console.error(`  [finalists] run index not written: ${e.message}`); }
      }
      if (opts.approve) {
        try { approveExport({ brief, store, xisfPath, variantPath: finalSelection.variant_path, targetName, requestedRunId: opts.approveRunId }); }
        catch (e) { console.error(`  --approve failed (non-fatal): ${e.message}`); }
      }
    } else if (finalSelection) {
      console.error(`  Export error: variant XISF not found at ${finalSelection.variant_path}`);
    } else {
      console.error(`  Export error: no final selection found (no final-selection.json, trace recovery failed)`);
      console.error(`  Manual recovery: inspect variants in ${store.agentDir('giga_orchestrator')}`);
    }
  } catch (e) {
    console.error(`  Save error: ${e.message}`);
  }
  return { starredPath, starsError };
}

/**
 * --approve: copy the exported final XISF to a durable per-class location and append an
 * 'approved' entry to agents/calibration/approved-images.json (so the back-test registry
 * does not rot when old runs are pruned). Also repoints this run's ledger champions.
 */
function approveExport({ brief, store, xisfPath, variantPath, targetName, requestedRunId }) {
  if (requestedRunId && requestedRunId !== store.runId && `run_${requestedRunId}` !== store.runId && !String(store.runId).includes(requestedRunId)) {
    console.log(`  --approve ${requestedRunId}: does not match current run ${store.runId} — not approving.`);
    return;
  }
  const runId = String(store.runId);
  const { dest } = approveImage({ classification: brief.target.classification, targetName, runId, xisfPath, variantPath,
    narrowband: brief.dataDescription?.narrowband, starless: brief.dataDescription?.starless });
  const n = repointChampions(ledgerKey(brief), runId, variantPath, dest);
  console.log(`  APPROVED: ${dest} (registry updated; ${n} champion(s) repointed)`);
}
