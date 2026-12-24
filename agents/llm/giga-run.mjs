#!/usr/bin/env node
// ============================================================================
// giga-run: from linear masters to a finished picture. Preparation without AI (except the gradient agent and the
// tournament's critic), then the main agent (claude -p), then the export. With --no-ai nothing starts a model: every
// stretch gets the fixed finishing steps and the user chooses. main() is the sequence; the parts are in run/.
// ============================================================================
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env
const envPath = path.resolve(__dirname, '../../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
    const match = line.match(/^\s*([^#=]+?)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
  }
}

import { createBridgeContext } from '../ops/bridge.mjs';
import { ensureHdrMaster } from '../ops/hdr-merge.mjs';
import { ArtifactStore } from '../artifact-store.mjs';
import { generateBrief } from '../classifier.mjs';
import { markStarsBlended } from './tools.mjs';
import { resolveDecisionMode } from './tournament.mjs';
import { resolveAgentModels, parseModelFlags, formatModelTable } from './agent-models.mjs';
import { generateDiagnosticViews } from './vision.mjs';
import { parseBrightnessNudge } from '../ops/brightness.mjs';
import { runDeterministicPrep } from './deterministic-prep.mjs';
import { cleanOrphanSwap } from './disk-hygiene.mjs';
import { writeRunArtifacts, mergeRunSummary } from './run-artifacts.mjs';
import { isTournament } from './gate-contract.mjs';
import { loadResumeInfo } from './resume-agent.mjs';
import { planRgbStars } from './rgb-stars-step.mjs';
import { loadBaseRunAsPrep } from './warmstart.mjs';
import { aiIsOff, checkNoAi, switchAiOff, withoutAiCompare } from './no-ai.mjs';
import { firstStretch } from './fixed-finish.mjs';
import { startFromPictureB } from './picture-b.mjs';
import { preferencesDir } from './preferences.mjs';
import { nameRun } from './run-names.mjs';
import { parseRunOptions } from './run/options.mjs';
import { checkDiskSpace, cleanUp, settleDecisions, settleBrightness, traceStart, agentRecorder } from './run/start.mjs';
import { correctGradient } from './run/gradient.mjs';
import { firstMessage } from './run/first-message.mjs';
import { mainAgentPrompt, resumeMainAgent, runMainAgent } from './run/agent.mjs';
import { postPassOnly, runCorePostPass } from './run/core-pass.mjs';
import { outputFolder, chooseFinal, makeFinalists, writeSteerResult, exportFinal } from './run/final-picture.mjs';
import { finishWithoutAi } from './run/without-ai.mjs';
import { closeRun } from './run/closing.mjs';

const home = os.homedir();

const writeRunSummary = mergeRunSummary;
let _currentStore = null;  // WI-25: for the FATAL handler

const args = process.argv.slice(2), opts = parseRunOptions(args);
if (opts.unknown) { console.error(`Unknown option: ${opts.unknown.join(' ')}`); process.exit(1); }   // a mistyped --no-ai would start agents
if (!opts.configPath) {
  console.error('Usage: node agents/llm/giga-run.mjs --config /path/to/config.json [--intent "..."] [--no-ai] [--base-run <runId>] [--resume-agent <runId>]');
  process.exit(1);
}

// ============================================================================
// Main
// ============================================================================
async function main() {
  const configPath = path.resolve(opts.configPath);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  const startedAt = Date.now();
  if (opts.noAi || aiIsOff()) { opts.noAi = true; switchAiOff(); config.decisionMode = 'tournament'; }   // all stretches; nobody ranks them
  if (opts.decisionMode) config.decisionMode = opts.decisionMode;
  if (opts.noAi) try { checkNoAi(opts); } catch (e) { console.error(`\n  CONFIG ERROR: ${e.message}`); process.exit(1); }
  try { parseBrightnessNudge(config.brightness ?? config.files?.brightness); } catch (e) { console.error(`\n  CONFIG ERROR: ${e.message}`); process.exit(1); }
  try { resolveDecisionMode(config, { coreSpecialist: !!opts.postPassOnly }); }
  catch (e) { console.error(`\n  CONFIG ERROR: ${e.message}`); process.exit(1); }

  console.log('='.repeat(60));
  console.log(opts.noAi ? '  GIGA Pipeline — without AI' : '  GIGA Pipeline — Single Mega-Agent via Claude Max');
  console.log('  Target:', config.files?.targetName || config.name);
  console.log('  Config:', configPath);
  console.log('='.repeat(60));

  // Pre-flight: disk space check only — swap cleanup DISABLED (crashes PI)
  // WI-24: orphan swap (created before the live PI process started) is removed first, then disk is checked
  if (!opts.dryRun) {
    try { cleanOrphanSwap({ log: console.log }); } catch (e) { console.log(`  orphan swap cleanup skipped: ${e.message}`); }
  }
  checkDiskSpace();

  // HDR merge: files.RGBShort (a short-exposure master on the same registration reference) is merged into
  // files.RGB before anything reads it; files.RGB then points at the merged master (cached via a sidecar json).
  if (config.files?.RGBShort) {
    try {
      const hdr = await ensureHdrMaster(createBridgeContext({ log: () => {} }), config.files, { log: console.log, dryRun: opts.dryRun });
      if (hdr && !hdr.dryRun) { config.files.RGBLong = config.files.RGB; config.files.RGB = hdr.path; }
    } catch (e) { console.error(`\n  HDR MERGE ERROR: ${e.message}`); process.exit(1); }
  }

  // Classification
  console.log('\n--- Classification ---');
  // WI-07b: --resume-agent reuses the saved brief of the crashed run
  const savedBrief = opts.resumeAgent ? new ArtifactStore(opts.resumeAgent).loadBrief() : null;
  if (opts.resumeAgent && !savedBrief) { console.error(`Cannot resume: no brief.json in run ${opts.resumeAgent}`); process.exit(1); }
  const brief = savedBrief || generateBrief(config, { intent: opts.intent });
  if (opts.noAi) {
    try { checkNoAi(opts, brief); } catch (e) { console.error(`\n  CONFIG ERROR: ${e.message}`); process.exit(1); }
    brief.noAi = true;
  }
  if (opts.steerOut) brief.steer = true;   // a steer sees the edge tools (crop_edges, region_mask; tool-scope steer_only)
  // a finished picture is changed: its own instructions, limits and phase (the state machine begins in compose, WI-05)
  if (opts.baseRun) brief.warmStart = { baseRun: opts.baseRun, intent: opts.intent || null, from: opts.steerFrom || null };
  // level_coverage finds the stack's coverage map beside the RGB master (or files.coverage)
  if (opts.steerOut) brief.coverageSource = { rgbPath: config.files?.RGB || config.files?.R || null, explicit: config.files?.coverage || null };
  // WI-08: explicit per-agent model table (CLI > config.models > defaults)
  const AGENT_MODELS = resolveAgentModels(parseModelFlags(args), config);
  brief.models = { ...(brief.models || {}), critic: AGENT_MODELS.aesthetic_critic.model };
  if (!opts.noAi) console.log(`\n--- Agent models ---\n${formatModelTable(AGENT_MODELS)}`);
  console.log(`  Target: ${brief.target.name} (${brief.target.classification})`);
  console.log(`  Workflow: ${brief.dataDescription.workflow}`);
  console.log(`  Style: ${brief.aestheticIntent.style}`);
  // Starless deliverables must end with their RGB stars (files.stars) or opt out explicitly (files.deliverStarless).
  let starsPlan = null;
  try { starsPlan = planRgbStars(config, brief); }
  catch (e) {
    if (opts.prepOnly || opts.dryRun) console.warn(`  (stars) ${e.message}`);
    else { console.error(`\n  CONFIG ERROR: ${e.message}`); process.exit(1); }
  }
  if (starsPlan?.stars) starsPlan.stars.noAi = !!opts.noAi;
  if (starsPlan?.stars) console.log(`  Stars: RGB stars added after export (${path.basename(starsPlan.stars.rgbConfig)})`);
  if (starsPlan?.optOut) console.log('  Stars: STARLESS deliverable by explicit opt-out (files.deliverStarless)');

  if (opts.dryRun) {
    console.log('\n--- DRY RUN ---');
    settleDecisions({ brief, config, opts });
    console.log(JSON.stringify(brief, null, 2));
    try {
      const sp = mainAgentPrompt(brief, config, { models: AGENT_MODELS, opts });
      const tmpl = ['overview', 'center_crop', 'corner_crop', 'bg_stretch'].map((n, i) => `${i + 1}. <run dir>/diagnostics/prep/${n}.jpg`);
      console.log(`\n--- System prompt: ${sp.length} chars${isTournament(brief) ? ' (the contest of stretches is filled in at run time)' : ''} ---`);
      console.log(`--- Initial message ends with the diagnostics path list (appended by the agent engine; paths filled in at run time) ---\n### Preview images saved to disk\nUse the Read tool to view any of these images:\n${tmpl.join('\n')}${config.files?.L ? '\n(+ L diagnostics under <run dir>/diagnostics/prep_l/)' : ''}`);
    } catch (e) { console.log(`  system prompt render failed: ${e.message}`); }
    return;
  }

  // Bridge
  const ctx = createBridgeContext({ log: console.log });
  let startWindowIds = [];
  try {
    const imgs = await ctx.listImages();
    startWindowIds = imgs.map(i => i.id);
    console.log(`\nPixInsight connected (${imgs.length} images open)`);
  } catch (err) {
    console.error(`Cannot reach PixInsight: ${err.message}`);
    process.exit(1);
  }


  // WI-27: --post-pass-only <runId>: run ONLY the core-specialist post-pass on an existing run (no prep, no cleanup, no export)
  if (opts.postPassOnly) {
    await postPassOnly({ ctx, config, brief, opts, models: AGENT_MODELS, onStore: s => { _currentStore = s; } });
    return;
  }

  // Artifact store
  const store = new ArtifactStore(opts.resumeAgent || undefined);

  cleanUp({ store, opts, home });

  // Add run label for internal version naming (last 8 chars of run ID)
  brief.runLabel = store.runId.split('_').pop().slice(0, 8);
  settleDecisions({ brief, config, opts });

  await settleBrightness(ctx, { brief, config });

  store.saveBrief(brief);
  traceStart({ store, models: AGENT_MODELS });
  _currentStore = store;
  const { agentRuns, recordAgent } = agentRecorder({ store, models: AGENT_MODELS });
  console.log(`  Run ID: ${store.runId}`);
  console.log(`  Run label: ${brief.runLabel}`);
  console.log(`  Artifacts: ${store.baseDir}`);

  const first = opts.noAi ? firstStretch(brief) : null;   // before the preparation notes the winner's stretch in the profile
  let result, elapsed;
  if (opts.resumeAgent) {
    // ------------------------------------------------------------------
    // WI-07b: --resume-agent. PixInsight was restarted (all views are gone). Skip prep/gradient and
    // resume the SAME Claude session (identical cwd, same system prompt, same MCP state snapshot).
    // ------------------------------------------------------------------
    console.log(`\n--- RESUME-AGENT: run ${store.runId} ---`);
    if (!(await ctx.ping())) {
      console.error('PixInsight/watcher not responding (ping failed). Restart PixInsight + the watcher first, then re-run this command.');
      process.exit(1);
    }
    const info = loadResumeInfo(store, brief, config, (b, c) => mainAgentPrompt(b, c, { models: AGENT_MODELS, opts: { maxTurns: AGENT_MODELS.giga_orchestrator.maxTurns } }));
    console.log(`  session=${info.sessionId} state=${info.state} cwd=${info.cwd} systemPrompt=${info.promptSource}`);
    ({ result, elapsed } = await resumeMainAgent({ store, brief, info, models: AGENT_MODELS, recordAgent }));
  } else {
  // ================================================================
  // PHASE 1: DETERMINISTIC PREP (no LLM, pure code)
  // ================================================================
  // B1 warm-start: --base-run skips prep+gradient and loads a prior winner.
  let prepResult;
  let baseSelection = null;
  if (opts.baseRun) {
    console.log(`\n--- Phase 1 SKIPPED — warm-starting from base run ${opts.baseRun} ---`);
    const loaded = await loadBaseRunAsPrep(ctx, opts.baseRun, config.files?.targetName || 'Target', { config, baseImage: opts.baseImage, baseStarless: opts.baseStarless, baseStars: opts.baseStars, splitDir: brief.dataDescription?.starless ? null : path.join(store.baseDir, 'prep', 'split') });
    prepResult = loaded.prepResult;
    baseSelection = loaded.selection;
    // the base image is a finished composition with its stars in: object stretches on it are refused (starStretchRefusal)
    if (!brief.dataDescription?.starless || prepResult.views.starless) markStarsBlended(brief, 'rgb', true);
    if (prepResult.views.starless) console.log('  Layers open: starless, stars');
    brief.warmStart.view = prepResult.views.starless || 'rgb';   // where the agent works
    try { store.saveBrief(brief); } catch { /* */ }
    console.log(`  Loaded base winner: ${baseSelection.variant_id} (${baseSelection.variant_path})`);
    console.log(`  Active view: rgb  median=${prepResult.stats.rgb?.median?.toFixed(6)}`);
  } else {
  console.log('\n--- Phase 1: Deterministic Prep (no LLM) ---');
  prepResult = await runDeterministicPrep(ctx, config, {
    outputDir: path.join(store.baseDir, 'prep'),
    runDir: store.baseDir,
    log: console.log,
    brief: brief,
    compare: opts.noAi ? withoutAiCompare(first) : undefined,
    // Phase 1.5, on the combined linear image
    onAfterCombine: views => correctGradient({ ctx, config, brief, store, models: AGENT_MODELS, recordAgent }, views),
  });
  }

  // Generate diagnostic views for the agent to start with
  const diagDir = path.join(store.baseDir, 'diagnostics', 'prep');
  // Detail baseline (prep-metrics.json) for the finish detail-gain advisory.
  if (prepResult.baselineDetail) {
    brief._baselineDetail = prepResult.baselineDetail;
    brief._hasL = !!prepResult.views.l;
    if (opts.baseRun) {
      try { fs.writeFileSync(path.join(store.baseDir, 'prep-metrics.json'), JSON.stringify({ baselineDetail: prepResult.baselineDetail, inventory: prepResult.inventory, baseRun: opts.baseRun }, null, 2)); } catch { /* */ }
    }
  }
  if (prepResult.inventory) brief._inventory = prepResult.inventory;
  // decisionMode "tournament": prep's recipe-stage result is the finish check's baseline (persisted for --resume-agent).
  if (prepResult.tournament) {
    brief._tournament = { ...prepResult.tournament, baselineId: 'baseline', starsFile: prepResult.starsFile || null, haFile: prepResult.haFile || null };   // star layer and Ha: for picture B
    try { store.saveBrief(brief); } catch { /* */ }
  }
  // Prep's sensor-clipped-core flag edits brief.processingProfile.core_burn: persist it so --resume-agent keeps it.
  if (brief.sensorClippedCore || brief.hdrMergedCore) { try { store.saveBrief(brief); } catch { /* */ } }
  if (prepResult.narrowband) brief._nbPrep = { linearStarless: prepResult.narrowband.linearStarless || {}, prepParams: prepResult.narrowband.prepParams || {}, prepDir: prepResult.narrowbandPrepDir || path.join(store.baseDir, 'prep') };
  if (opts.noAi && !opts.prepOnly) {
    const targetName = config.files?.targetName || 'Target';
    await finishWithoutAi({ ctx, config, store, brief, prepResult, outputDir: outputFolder({ config, store, home }), targetName, prefsDir: preferencesDir(), opts, configPath, first, starsPlan, startWindowIds, startedAt });
    return;
  }
  if (prepResult.tournament && !opts.prepOnly) {
    console.log('\n--- Picture B: the winning stretch with the fixed steps (no AI). The agent starts from it and has to beat it ---');
    await startFromPictureB(ctx, { store, brief, prepResult, log: console.log });
    if (!brief._tournament.pictureB) console.log('  No picture B for this target: the agent starts from the stretch.');
  }
  const diagPaths = await generateDiagnosticViews(ctx, prepResult.views.rgb, diagDir);
  let lDiagPaths = [];
  if (prepResult.views.l) {
    const lDiagDir = path.join(store.baseDir, 'diagnostics', 'prep_l');
    lDiagPaths = await generateDiagnosticViews(ctx, prepResult.views.l, lDiagDir);
  }

  // ================================================================
  // PHASE 2+: Creative agent (LLM via Claude Max)
  // ================================================================
  if (opts.prepOnly) {
    console.log('\n--- PREP-ONLY: stopping before the creative agent ---');
    if (prepResult.tournament) {
      const t = prepResult.tournament;
      console.log(`  Recipe tournament: winner ${t.winner} (ranking ${t.ranking.join(' > ')})${t.failed?.length ? `; skipped ${t.failed.map(f => `${f.recipe} (${f.error})`).join(', ')}` : ''}`);
      for (const v of t.verdicts) console.log(`    ${v.a} vs ${v.b}: ${v.winner} (${v.confidence})${v.reasons?.[0] ? ` - ${v.reasons[0]}` : ''}`);
      for (const [n, c] of Object.entries(t.candidates)) console.log(`    ${n}: ${c.overview}`);
    }
    try { console.log('  Views: ' + (await ctx.listImages()).map(i => `${i.id} ${i.width}x${i.height}`).join(', ')); } catch { /* */ }
    process.exit(process.exitCode || 0);
  }
  console.log('\n--- Phase 2+: Creative Agent via Claude Max ---');

  // Build system prompt
  const systemPrompt = mainAgentPrompt(brief, config, { models: AGENT_MODELS, opts });

  // What preparation made and measured, with the diagnostic views
  const message = await firstMessage({ ctx, brief, prepResult, baseSelection });

  const { overview, crop } = brief._tournament?.pictureB || {}, bPaths = [overview, crop].filter(Boolean);   // the finished picture to beat
  const invPaths = (prepResult.inventory?.preview || []).slice(0, 2);   // hard-stretched deepest channel: overview + centre crop
  ({ result, elapsed } = await runMainAgent({ store, brief, opts, models: AGENT_MODELS, recordAgent, systemPrompt, message, images: [...bPaths, ...diagPaths, ...lDiagPaths, ...invPaths] }));
  }

  console.log(`\n--- GIGA Agent completed in ${Math.round(elapsed / 1000)}s ---`);

  // Do NOT clean swap files here — PI still has images open and needs its swap files.
  // Cleaning while PI is running causes crashes. Only clean on startup (before PI connects).

  const agentCut = result.timedOut ? 'AGENT TIMED OUT' : (result.maxTurnsHit ? 'MAX TURNS' : null);
  if (agentCut) {
    console.error(`\n${'!'.repeat(60)}\n!!! giga_orchestrator ${agentCut} - the agent did NOT finish normally.\n!!! Export will use the best available saved variant (see export source).\n${'!'.repeat(60)}\n`);
  }

  if (result.crashError) {
    writeRunSummary(store, { status: 'crashed', exitCode: result.exitCode ?? null, signal: result.signal ?? null, durationMs: elapsed });
    console.error(`CRASH: ${result.crashError.message}`);
    await writeRunArtifacts(store, 'crashed', { agentRuns, elapsedMs: elapsed, exitCode: result.exitCode ?? null, signal: result.signal ?? null, turns: result.turnCount || 0, failReason: result.crashError.message });
    console.error(`\nRestart PixInsight + the watcher (full PI quit if it was the RAM-fragmentation crash), then:\n  node agents/llm/giga-run.mjs --config ${configPath} --resume-agent ${store.runId}`);
    process.exit(77);
  }

  // ================================================================
  // EXPORT: Artifact-based (not view-name-based)
  // Source of truth: final-selection.json written by the finish tool
  // ================================================================
  const targetName = config.files?.targetName || 'Target';
  const outputDir = outputFolder({ config, store, home });

  const xisfPath = path.join(outputDir, `${targetName}_giga.xisf`);
  const pngPath = path.join(outputDir, `${targetName}_giga.png`);

  let { finalSelection, exportSource } = chooseFinal(store);
  if (agentCut && exportSource) exportSource += ` (${agentCut})`;
  const runStatus = result.timedOut ? 'timed_out' : result.maxTurnsHit ? 'max_turns'
    : (!finalSelection ? 'no_final_selection' : (finalSelection.recovered ? 'recovered' : 'finished'));
  writeRunSummary(store, {
    status: runStatus, exportSource: exportSource || null, exitCode: result.exitCode ?? null,
    signal: result.signal ?? null, durationMs: elapsed, turns: result.turnCount || 0,
    finalVariant: finalSelection?.variant_id || null, gatesPassed: finalSelection ? finalSelection.gates_passed !== false : false,
  });

  // === C-TIER PHASE 1: optional core-specialist post-pass (flagged --core-specialist) ===
  // Improves ONLY the core of the mega-winner via a short scoped specialist, grafts that
  // core back through a feathered mask (deterministic composer), and a strict no-regression
  // A/B exports whichever wins. The mega-agent path above is UNCHANGED; this can only
  // improve or tie. Any error falls back to the mega-winner.
  if (opts.coreSpecialist && finalSelection && fs.existsSync(finalSelection.variant_path)) {
    const pp = await runCorePostPass({ ctx, store, brief, models: AGENT_MODELS, recordAgent, finalSelection, outputDir, targetName, exportSource });
    finalSelection = pp.finalSelection; exportSource = pp.exportSource;
  }

  const fin = await makeFinalists({ ctx, store, brief, opts, finalSelection, outputDir, targetName, starsPlan });
  if (fin) exportSource = `${exportSource} -> finalist ${fin.criticPick.label} (the critic's pick)`;

  let starredPath = null, starsError = null;
  if (opts.steerOut) writeSteerResult({ store, opts, finalSelection, starsPlan, outputDir, targetName });
  else ({ starredPath, starsError } = await exportFinal({ ctx, store, brief, opts, finalSelection, exportSource, fin, starsPlan, outputDir, targetName, xisfPath, pngPath }));
  if (!opts.steerOut && finalSelection && fs.existsSync(finalSelection.variant_path)) await nameRun({ ctx, config, targetName, outputDir, finalistsJson: fin?.finalistsJson, exported: { xisf: starredPath ? path.join(outputDir, `${targetName}_giga_RGBstars.xisf`) : xisfPath },
    runDir: store.baseDir, baseRunDir: opts.baseRun ? path.join(path.dirname(store.baseDir), opts.baseRun) : null });

  await closeRun({ ctx, store, brief, opts, result, elapsed, runStatus, finalSelection, exportSource, agentRuns, starsPlan, starredPath, starsError, pngPath, startWindowIds });
}

main().catch(async err => {
  console.error('FATAL:', err);
  try { if (_currentStore) await writeRunArtifacts(_currentStore, 'crashed', { agentRuns: [], failReason: `FATAL: ${err && err.message}` }); } catch {}
  process.exit(1);
});
