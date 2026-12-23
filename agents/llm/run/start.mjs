// What a run settles before it works: free disk space, old runs, how it decides, how bright the sky should be, who records.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { measureBackgroundFloor } from '../../ops/subject-metrics.mjs';
import { resolveBrightnessBand } from '../../ops/brightness.mjs';
import { buildToolSet } from '../tools.mjs';
import { gatePolicy, GATE_POLICIES } from '../gate-contract.mjs';
import { applyDecisionMode } from '../tournament.mjs';
import { fallbackFired } from '../agent-models.mjs';
import { makeAgentRunRecord } from '../run-artifacts.mjs';
import { cleanOldRuns, collectProtectedRuns, capPrepCache, capGradientCache } from '../disk-hygiene.mjs';

const APPROVED = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'calibration', 'approved-images.json');

// ============================================================================
// P2b: Automatic disk space monitoring
// ============================================================================
export function checkDiskSpace() {
  console.log('\n--- Pre-flight: Disk Space Check ---');

  function getFreeGB(mountPoint) {
    try {
      // df -g gives output in GB on macOS
      const output = execSync(`df -g '${mountPoint}' 2>/dev/null`, { encoding: 'utf-8' });
      const lines = output.trim().split('\n');
      if (lines.length < 2) return null;
      // Columns: Filesystem 1G-blocks Used Available Capacity Mounted
      const cols = lines[1].split(/\s+/);
      return parseInt(cols[3], 10); // Available column in GB
    } catch {
      return null;
    }
  }

  const rootFreeGB = getFreeGB('/');
  const varFreeGB = getFreeGB('/var');

  if (rootFreeGB !== null) console.log(`  / (data): ${rootFreeGB} GB free`);
  if (varFreeGB !== null) console.log(`  /var (swap): ${varFreeGB} GB free`);

  const minFree = Math.min(rootFreeGB ?? Infinity, varFreeGB ?? Infinity);

  if (minFree < 10) {
    console.error(`  FATAL: Less than 10 GB free (${minFree} GB) after orphan-swap cleanup — aborting to prevent data loss`);
    process.exit(1);
  } else if (minFree < 20) {
    console.log(`  WARNING: Low disk space (${minFree} GB < 20 GB). Free space soon (PI swap low-water mark is 14 GB).`);
  }

  return { rootFreeGB, varFreeGB };
}

/** Removes old runs and old cache entries. */
export function cleanUp({ store, opts, home }) {
  // WI-24: old-run cleanup (protects current run, base run, ledger champions, approved registry) + cache caps
  try {
    const protect = collectProtectedRuns({
      runId: store.runId, baseRun: opts.baseRun,
      runsDir: store.runsDir,   // open steering sets are protected
      ledgerPath: path.join(home, '.pixinsight-mcp', 'ledger.json'),
      approvedPath: APPROVED,
    });
    const keepRuns = Number.isFinite(opts.keepRuns) ? opts.keepRuns : 3;
    const del = cleanOldRuns({ runsDir: store.runsDir, keep: keepRuns, protect, log: console.log });
    if (del.length) console.log(`  runs: removed ${del.length} old run(s), ${(del.reduce((a, d) => a + d.bytes, 0) / 1024 ** 3).toFixed(2)} GB freed`);
    capPrepCache(path.join(home, '.pixinsight-mcp', 'prep-cache'), 4, console.log);
    capGradientCache(path.join(home, '.pixinsight-mcp', 'gradient-cache'), 4, console.log);
  } catch (e) { console.log(`  disk hygiene skipped: ${e.message}`); }
}

/** Writes into the brief how this run decides (gates or tournament) and which gates only advise. */
export function settleDecisions({ brief, config, opts }) {
  if (opts.resumeAgent) { console.log(`  Decision mode: ${brief.decisionMode || 'gates'} (as the run began)`); return; }   // its agent has its instructions already
  // Gate policy (2026-12-08, gate-contract.LOOK_GATES): "defects" makes the look gates advice and drops the export sky nudge.
  if (config.gatePolicy != null) {
    if (!GATE_POLICIES.includes(config.gatePolicy)) throw new Error(`config.gatePolicy must be one of ${GATE_POLICIES.join(', ')} (got ${JSON.stringify(config.gatePolicy)})`);
    brief.gatePolicy = config.gatePolicy;
  }
  if (config.critic) brief.critic = { minScore: config.critic.minScore, maxRejections: config.critic.maxRejections };
  // Decision mode (recipe tournament, 2026-12-10): "tournament" implies the defects policy, so it runs before the
  // brightness band (which becomes advice). Gates mode and the fallbacks leave the brief untouched.
  try {
    const decision = applyDecisionMode(brief, config, { warmStart: !!opts.baseRun, coreSpecialist: !!opts.coreSpecialist });
    if (decision.warning) console.log(`  Decision mode: ${decision.warning}`);
    if (decision.summary) console.log(`  Decision mode: ${decision.summary}`);
  } catch (e) { console.error(`\n  CONFIG ERROR: ${e.message}`); process.exit(1); }
  console.log(`  Gate policy: ${gatePolicy(brief)}${gatePolicy(brief) === 'defects' ? ' (look gates are advice; defect gates block)' : ''}`);
}

/** Writes the sky level to aim for into the brief. */
export async function settleBrightness(ctx, { brief, config }) {
  // Final brightness band (2026-11-30): sky level of an approved image of this target (or of its class), with the
  // optional relative config `brightness`. Read by the finish gate (brief.brightness) and the export nudge.
  try {
    const registry = fs.existsSync(APPROVED) ? JSON.parse(fs.readFileSync(APPROVED, 'utf-8')) : { entries: [] };
    const band = await resolveBrightnessBand(ctx, { registry, targetName: config.files?.targetName || brief.target.name, classification: brief.target.classification,
      nudge: config.brightness ?? config.files?.brightness, measure: measureBackgroundFloor, log: console.log });
    if (band) {
      if (gatePolicy(brief) === 'defects') { band.blocking = false; band.adviceOnly = true; }
      brief.brightness = band;
      console.log(`  Brightness band: sky ${band.lo.toFixed(4)}-${band.hi.toFixed(4)} from ${band.source} (${band.refs.join(', ')})${band.factor !== 1 ? `, x${band.factor.toFixed(2)} config` : ''}${band.blocking ? '' : ' [advisory]'}`);
    } else console.log('  Brightness band: none (no approved image of this target or class)');
  } catch (e) { console.log(`  Brightness band skipped: ${e.message}`); }
}

/** First line of the run's trace: models and tools. */
export function traceStart({ store, models }) {
  // WI-08: run_meta first line of trace.jsonl + per-agent run recording
  try {
    const tp = path.join(store.baseDir, 'trace.jsonl');
    const toolStats = () => {
      const out = [];
      for (const agent of ['giga_orchestrator', 'gradient_agent', 'core_specialist']) {
        const ts = buildToolSet(agent);
        out.push({ agent, toolCount: ts.definitions.length, schemaChars: JSON.stringify(ts.definitions).length });
      }
      return out;
    };
    if (!fs.existsSync(tp)) fs.writeFileSync(tp, JSON.stringify({ type: 'run_meta', ts: Date.now(), runId: store.runId, models: models, tools: toolStats() }) + '\n');
  } catch (e) { console.log(`  run_meta write skipped: ${e.message}`); }
}

/** Keeps a record of every agent the run starts. */
export function agentRecorder({ store, models }) {
  const agentRuns = [];
  const recordAgent = (name, res) => {
    try {
      agentRuns.push(makeAgentRunRecord(name, models[name]?.model, res));
      const cfg = models[name];
      const info = {
        agent: name, requestedModel: cfg.model, effort: cfg.effort, fallbackModel: cfg.fallbackModel,
        actualModels: res?.actualModels || [], num_turns: res?.num_turns ?? res?.turnCount, duration_ms: res?.duration_ms ?? res?.elapsedMs, usage: res?.usage,
      };
      store.recordAgentRun(name, info);
      if (fallbackFired(cfg.model, info.actualModels)) {
        console.log(`  WARNING: ${name} requested "${cfg.model}" but actual models were [${info.actualModels.join(', ')}] — fallback may have fired`);
      }
    } catch (e) { console.log(`  recordAgentRun skipped: ${e.message}`); }
  };
  return { agentRuns, recordAgent };
}
