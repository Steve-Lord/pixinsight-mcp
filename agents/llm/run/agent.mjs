// Phase 2+: the main agent, started or resumed.
import fs from 'fs';
import path from 'path';
import os from 'os';
import { MaxAgent } from '../engine-max.mjs';
import { buildResumePrompt, unattendedNudgeText } from '../resume-agent.mjs';
import { isTournament } from '../gate-contract.mjs';
import { preferencesDir, readPicks, readTaste, selectExamples } from '../preferences.mjs';
import { buildGigaOrchestratorPrompt } from '../prompts/giga-orchestrator.mjs';
import { buildTournamentPrompt } from '../prompts/tournament-agent.mjs';
import { buildTouchUpPrompt } from '../prompts/touch-up-agent.mjs';

/**
 * The turns the main agent gets. +20% on the table since 2026-10-30: the agents of the older way used whatever they had
 * (250-295 turns) and reached the emergency budget with the star gate still failing.
 */
export function mainAgentTurns(models, opts) {
  return Number.isFinite(opts.maxTurns) && opts.maxTurns > 0 ? opts.maxTurns : Math.round(models.giga_orchestrator.maxTurns * 1.2);
}

/** The main agent's instructions, with the user's taste and earlier choices: for changing a finished picture, or for a tournament; else the older ones. */
export function mainAgentPrompt(brief, config, { models, opts, prefsDir = preferencesDir() }) {
  const build = brief.warmStart ? buildTouchUpPrompt : isTournament(brief) ? buildTournamentPrompt : null;
  if (!build) return buildGigaOrchestratorPrompt(brief, config);
  const { notes } = selectExamples({ dir: prefsDir, picks: readPicks(prefsDir), classification: brief.target.classification });
  return build(brief, config, { taste: readTaste(prefsDir), notes, maxTurns: mainAgentTurns(models, opts) });
}

/** Goes on with the session of a run whose PixInsight crashed. */
export async function resumeMainAgent({ store, brief, info, models, recordAgent }) {
  // The old MCP server is dead; remove the sentinel BEFORE spawning or engine-max would kill the new session.
  try { fs.unlinkSync(path.join(store.baseDir, 'CRASH.json')); } catch {}
  try { store.manifest.status = 'running'; delete store.manifest.failReason; store._saveManifest(); } catch {}
  const agent = new MaxAgent('giga_orchestrator', {
    systemPrompt: info.systemPrompt,
    agentName: 'giga_orchestrator',
    maxTurns: models.giga_orchestrator.maxTurns,
    model: models.giga_orchestrator.model,
    effort: models.giga_orchestrator.effort,
    fallbackModel: models.giga_orchestrator.fallbackModel,
    store,
    brief,
    extraArgs: ['--resume', info.sessionId],
    cwd: info.cwd,
    env: { PIX_RESUME: '1' },
  });
  const startTime = Date.now();
  const result = await agent.run(buildResumePrompt(info.state));
  recordAgent('giga_orchestrator', result);
  return { result, elapsed: Date.now() - startTime };
}

/** Runs the main agent to its end. It is woken up to twice when it stops without having finished. */
export async function runMainAgent({ store, brief, opts, models, recordAgent, systemPrompt, message, images }) {
  // Create MaxAgent
  console.log('\n--- Launching GIGA Agent via Claude Max ---');
  const mainMaxTurns = mainAgentTurns(models, opts);
  console.log(`  Turn budget: maxTurns=${mainMaxTurns}${opts.maxTurns ? '' : ` (base ${models.giga_orchestrator.maxTurns} x1.2)`}`);
  const agent = new MaxAgent('giga_orchestrator', {
    systemPrompt,
    agentName: 'giga_orchestrator',
    maxTurns: mainMaxTurns,
    // Wall clock scales with the turn budget (~9 s/turn observed; default 120 min cut a 540-turn run short).
    // 20 s/turn (was 15): per-step core metrics add ~8 s per image-changing step on 26 MP frames (M81 run 5 hit
    // the 135-min wall clock while still working, 2026-11-09).
    timeoutMs: Math.max(120, Math.ceil(mainMaxTurns * 20 / 60)) * 60 * 1000,
    model: models.giga_orchestrator.model,
    effort: models.giga_orchestrator.effort,
    fallbackModel: models.giga_orchestrator.fallbackModel,
    store,
    brief,
  });

  // Run
  const startTime = Date.now();
  let result = await agent.run(message, images);
  let elapsed = Date.now() - startTime;
  recordAgent('giga_orchestrator', result);
  // Unattended-run nudge (2026-11-08, M74 v8): the agent ended its turn to ASK the user a question at turn 230/540
  // with no finish; nobody answers in a queued run, so the run fell back to a best-effort export. PixInsight still
  // holds every view: resume the SAME session (same cwd) and tell it to decide and continue to finish.
  // A timed-out agent (exit 143) reports no num_turns; count its tool calls in the session transcript instead,
  // so a resume gets only the REMAINING budget (M81 run 6 was given a fresh 540 after 304 turns, 2026-11-09).
  const sessionTurns = (sid) => {
    try {
      const slug = agent.cwd.replace(/[\/.]/g, '-');
      const f = path.join(os.homedir(), '.claude', 'projects', slug, `${sid}.jsonl`);
      let n = 0; for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l.includes('"type":"assistant"')) n += (l.match(/"type":"tool_use"/g) || []).length; }
      return n;
    } catch { return 0; }
  };
  let usedTurns = result.turnCount || (result.sessionId ? sessionTurns(result.sessionId) : 0);
  for (let nudge = 1; nudge <= 2; nudge++) {
    if (result.crashError || result.timedOut || result.maxTurnsHit || store.readFinalSelection()) break;
    const left = mainMaxTurns - usedTurns;
    if (left < 40) break;
    const why = (result.exitCode === 143 || result.signal === 'SIGTERM') ? 'wall-clock timeout (exit 143) while working' : 'stopped without finish';
    console.log(`\n--- Agent ${why} (${usedTurns}/${mainMaxTurns} turns): unattended nudge ${nudge}/2, resuming session ${result.sessionId} ---`);
    try { fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'unattended_nudge', nudge, usedTurns }) + '\n'); } catch { /* */ }
    const again = new MaxAgent('giga_orchestrator', {
      systemPrompt, agentName: 'giga_orchestrator', maxTurns: left,
      timeoutMs: Math.max(60, Math.ceil(left * 20 / 60)) * 60 * 1000,
      model: models.giga_orchestrator.model, effort: models.giga_orchestrator.effort,
      fallbackModel: models.giga_orchestrator.fallbackModel, store, brief,
      extraArgs: ['--resume', result.sessionId], cwd: agent.cwd,
    });
    const t1 = Date.now();
    let variants = []; try { variants = store.listVariants('giga_orchestrator'); } catch { /* none */ }
    result = await again.run(unattendedNudgeText(left, variants));
    elapsed += Date.now() - t1; usedTurns = result.turnCount ? usedTurns + result.turnCount : Math.max(usedTurns, sessionTurns(result.sessionId));
    recordAgent('giga_orchestrator', result);
  }
  return { result, elapsed };
}
