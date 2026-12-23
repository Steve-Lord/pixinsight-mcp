// The core specialist: a short extra agent that improves only the core of the finished picture (--core-specialist), or only that
// on an existing run (--post-pass-only).
import fs from 'fs';
import path from 'path';
import { ArtifactStore } from '../../artifact-store.mjs';
import { MaxAgent } from '../engine-max.mjs';
import { buildCoreSpecialistPrompt } from '../prompts/core-specialist.mjs';
import { composeCore, judgeAB, selectCoreCandidate, measureCoreCandidates } from '../composer.mjs';
import { makeAgentRunRecord } from '../run-artifacts.mjs';

/** --post-pass-only: no preparation, no cleaning up, no export. `onStore` learns which run this is. */
export async function postPassOnly({ ctx, config, brief, opts, models, onStore }) {
  const store = new ArtifactStore(opts.postPassOnly);
  onStore(store);
  const ppBrief = store.loadBrief() || brief;
  ppBrief.runLabel = store.runId.split('_').pop().slice(0, 8);
  const fsel = store.readFinalSelection();
  if (!fsel || !fs.existsSync(fsel.variant_path)) { console.error(`No usable final-selection.json in ${store.runId}`); process.exit(1); }
  const agentRuns = [];
  const recordAgentPP = (name, res) => {
    try {
      agentRuns.push(makeAgentRunRecord(name, models[name]?.model, res));
      const cfg = models[name];
      store.recordAgentRun(name, { agent: name, requestedModel: cfg.model, effort: cfg.effort, fallbackModel: cfg.fallbackModel,
        actualModels: res?.actualModels || [], num_turns: res?.num_turns ?? res?.turnCount, duration_ms: res?.duration_ms ?? res?.elapsedMs, usage: res?.usage });
    } catch (e) { console.log(`  recordAgentRun skipped: ${e.message}`); }
  };
  const t0 = Date.now();
  const ppDir = path.join(store.baseDir, 'core_post_pass');   // never write next to the masters
  fs.mkdirSync(ppDir, { recursive: true });
  const pp = await runCorePostPass({ ctx, store, brief: ppBrief, models, recordAgent: recordAgentPP, finalSelection: fsel,
    outputDir: ppDir, targetName: config.files?.targetName || 'Target', exportSource: null, postPassOnly: true });
  console.log(`\n--- post-pass-only done in ${Math.round((Date.now() - t0) / 1000)}s | final variant: ${pp.finalSelection.variant_id} | ${pp.exportSource || 'mega-winner kept'} ---`);
}

export async function runCorePostPass({ ctx, store, brief, models, recordAgent, finalSelection, outputDir, targetName, exportSource, postPassOnly = false }) {
    try {
      console.log('\n--- C-tier: Core Specialist post-pass ---');
      const megaPath = finalSelection.variant_path;
      const escMega = megaPath.replace(/'/g, "\\'");
      await ctx.pjsr(`var ws=ImageWindow.windows;for(var i=0;i<ws.length;i++){ws[i].forceClose();} var a=ImageWindow.open('${escMega}'); var w=a[0]; for(var i=1;i<a.length;i++)a[i].forceClose(); w.mainView.id='CORE_WORK'; w.show(); 'ok';`);
      const coreAgent = new MaxAgent('core_specialist', {
        systemPrompt: buildCoreSpecialistPrompt(brief),
        agentName: 'core_specialist',
        maxTurns: models.core_specialist.maxTurns,
        model: models.core_specialist.model,
        effort: models.core_specialist.effort,
        fallbackModel: models.core_specialist.fallbackModel,
        store, brief,
      });
      recordAgent('core_specialist', await coreAgent.run(`## CORE SPECIALIST TASK\nThe finished run-winner is open as \`CORE_WORK\` (a clone). Its surroundings are already what we want — improve ONLY its core (structure, no flat blob, no halo, no white-burn), masked, per your instructions. Leave \`CORE_WORK\` as your BEST result before stopping (restore your best clone into it). Do NOT touch the field/dust/stars.`));
      const specPath = path.join(outputDir, `${targetName}_core_spec.xisf`);
      const mergedPath = path.join(outputDir, `${targetName}_merged.xisf`);
      const chk = await ctx.pjsr(`var w=ImageWindow.windowById('CORE_WORK'); if(w.isNull){'MISSING';}else{w.saveAs('${specPath.replace(/'/g, "\\'")}',false,false,false,false);'ok';}`);
      if (((chk.outputs?.consoleOutput || chk.result || '').trim()) === 'MISSING') {
        console.log('  Core specialist left no CORE_WORK view — keeping mega-winner.');
      } else {
        const profile = { ...(brief.processingProfile || {}), _classification: brief.target.classification };
        // Deterministic candidate selection: saved core_specialist variants + live CORE_WORK,
        // judged against the mega baseline with the judgeAB core win condition.
        let corePath = specPath;
        try {
          const cands = [{ path: specPath, label: 'CORE_WORK' }];
          for (const v of (store.listVariants('core_specialist') || [])) {
            if (v && v.xisfPath && fs.existsSync(v.xisfPath)) cands.push({ path: v.xisfPath, label: `variant ${v.variantId || '?'}` });
          }
          const [base] = await measureCoreCandidates(ctx, [{ path: megaPath, label: 'MEGA' }], profile, (m) => console.log(m));
          if (base && base.core) {
            const measured = await measureCoreCandidates(ctx, cands, profile, (m) => console.log(m));
            const sel = selectCoreCandidate(base.core, measured);
            console.log(`  [core-select] ${sel.reason}`);
            if (sel.chosen && sel.chosen.path) corePath = sel.chosen.path;
          } else {
            console.log('  [core-select] baseline measure failed — using CORE_WORK');
          }
        } catch (e) {
          console.log(`  [core-select] error (${e.message}) — using CORE_WORK`);
        }
        await composeCore(ctx, { megaPath, specPath: corePath, outPath: mergedPath, log: (m) => console.log(m) });
        const verdict = await judgeAB(ctx, { megaPath, mergedPath, profile, log: (m) => console.log(m) });
        if (verdict.winner === 'merged') {
          finalSelection = { ...finalSelection, variant_path: mergedPath, variant_id: `${finalSelection.variant_id || 'variant'}+core` };
          exportSource = 'core-specialist merge (A/B win)';
          console.log('  C-tier: MERGE wins the A/B — exporting the core-grafted result.');
          if (postPassOnly) { try { store.writeFinalSelection({ ...finalSelection, merged_from: megaPath }); } catch (e) { console.log(`  final-selection repoint failed: ${e.message}`); } }
        } else {
          console.log('  C-tier: mega-winner kept (merge did not beat it).');
        }
      }
      await ctx.pjsr(`var ws=ImageWindow.windows;for(var i=0;i<ws.length;i++){ws[i].forceClose();} 'ok';`);
    } catch (e) {
      console.log(`  C-tier core-specialist post-pass error (keeping mega-winner): ${e.message}`);
    }
  return { finalSelection, exportSource };
}
