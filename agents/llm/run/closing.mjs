// The end of a run: what it learned, its summary, its windows.
import fs from 'fs';
import path from 'path';
import { ledgerKey, recordOutcomes } from '../../ledger.mjs';
import { closeRunWindows } from '../../ops/run-windows.mjs';
import { getCritiqueUsage } from '../aesthetic-critic.mjs';
import { formatAgentTable, writeRunArtifacts } from '../run-artifacts.mjs';
import { formatCriticalSummary } from '../tools.mjs';

/** What to say when a run was to put separate RGB stars on its picture and did not. A steer says it with its own result (writeSteerResult). */
export function missingStars({ opts, starsPlan, starredPath, starsError, pngPath }) {
  return starsPlan?.stars && !starredPath && !opts.steerOut ? `RUN INCOMPLETE: the RGB stars were not added (${starsError || 'no export'}). Starless export only: ${pngPath}` : null;
}

export async function closeRun({ ctx, store, brief, opts, result, elapsed, runStatus, finalSelection, exportSource, agentRuns, starsPlan, starredPath, starsError, pngPath, startWindowIds }) {
  // Run memory optimizer after each run
  try {
    const { optimizeMemory } = await import('../../memory/hierarchical-memory.mjs');
    const optResult = optimizeMemory();
    if (optResult.promotions.length > 0) {
      console.log(`\n--- Memory Optimizer: ${optResult.promotions.length} promotion(s) ---`);
      optResult.promotions.forEach(p => console.log(`  ${p}`));
    }
    console.log(`  Memory: ${optResult.totalEntries} entries`);
  } catch (e) {
    console.log(`  Memory optimizer skipped: ${e.message}`);
  }

  // P3c: Record competitive-attempt outcomes to the cross-run promotion ledger
  // (loss-aware learning — prunes approaches that never win, fast-tracks winners)
  try {
    if (opts.steerOut) console.log('  Ledger recording skipped: a steer is a touch-up, its scratch run is removed');
    else recordOutcomes(ledgerKey(brief), store);
  } catch (e) {
    console.log(`  Ledger recording skipped: ${e.message}`);
  }

  // WI-09: critical summary (flaws first) - printed before the paths and appended to trace-summary.md
  const criticalBlock = formatCriticalSummary(finalSelection);

  // WI-25: trace artifacts + run-summary.json + manifest finalize/fail (explicit; no finally, process.exit skips it)
  const { traceStats } = await writeRunArtifacts(store, runStatus, {
    agentRuns, exportSource, elapsedMs: elapsed, exitCode: result.exitCode ?? null, signal: result.signal ?? null,
    turns: result.turnCount || 0, finalSelection, criticalBlock,
    failReason: runStatus === 'crashed' ? 'run crashed' : undefined,
  });

  console.log(`\n${'='.repeat(60)}`);
  console.log(criticalBlock);
  console.log('-'.repeat(60));
  console.log(`  Run finished — review the flaws above; final judgment is yours.`);
  const incomplete = missingStars({ opts, starsPlan, starredPath, starsError, pngPath });
  if (incomplete) { console.log(`  ${incomplete}`); process.exitCode = 3; }
  console.log(`  Final: ${opts.steerOut ? path.join(opts.steerOut, 'image.xisf') : starredPath || pngPath}`);
  console.log(`  Run: ${store.baseDir}`);
  console.log(`  Duration: ${Math.round(elapsed / 1000)}s (${result.turnCount || 0} turns)`);
  console.log(`  Status: ${runStatus}${exportSource ? ` | export source: ${exportSource}` : ''}`);
  console.log(formatAgentTable(agentRuns, (() => { const { calls, ...usage } = getCritiqueUsage(store.baseDir); return { calls, usage }; })()));
  if (traceStats) console.log(traceStats);
  console.log(`${'='.repeat(60)}`);
  // Close the windows this run created (masks, layers, variants); the user's own windows stay. --keep-windows skips it.
  if (!opts.keepWindows) {
    try {
      const closed = await closeRunWindows(ctx, startWindowIds, console.log);
      if (closed.length) console.log(`  Closed ${closed.length} run window(s) in PixInsight (--keep-windows to keep them).`);
    } catch (e) { console.log(`  Window cleanup skipped: ${e.message}`); }
  }
  // A steer's own run folder is scratch (its result is in --steer-out): keep its summary, free the rest
  if (opts.steerOut) {
    try { fs.copyFileSync(path.join(store.baseDir, 'trace-summary.md'), path.join(opts.steerOut, 'agent-trace-summary.md')); } catch { /* none */ }
    try { fs.rmSync(store.baseDir, { recursive: true, force: true }); console.log(`  Removed the steer's scratch run ${store.runId}`); } catch (e) { console.log(`  Scratch run not removed: ${e.message}`); }
  }
}
