// ============================================================================
// WI-07b: helpers for giga-run --resume-agent <runId>
// ============================================================================
import fs from 'fs';
import path from 'path';
import { agentStatePath } from './agent-state.mjs';

export function buildResumePrompt(state) {
  return `PixInsight was restarted; all views are gone. Call list_open_images, then load_variant on your best saved variant (list_variants) and continue from state ${state || 'compose'}. If you see FATAL again, stop.`;
}

/** Latest system prompt file written by engine-max for an agent (prompts/system-<agent>-<ts>.md), or null. */
export function latestSystemPromptFile(baseDir, agentName) {
  try {
    const dir = path.join(baseDir, 'prompts');
    const files = fs.readdirSync(dir).filter(f => f.startsWith(`system-${agentName}-`) && f.endsWith('.md')).sort();
    return files.length ? path.join(dir, files[files.length - 1]) : null;
  } catch { return null; }
}

/**
 * Gather everything needed to resume the giga agent. Throws with a clear message when the previous
 * session cannot be resumed (no agents/giga_orchestrator.json).
 */
export function loadResumeInfo(store, brief, config, buildPrompt) {
  const agentName = 'giga_orchestrator';
  const rec = path.join(store.baseDir, 'agents', `${agentName}.json`);
  if (!fs.existsSync(rec)) throw new Error(`Cannot resume: ${rec} not found (no recorded session id)`);
  const info = JSON.parse(fs.readFileSync(rec, 'utf-8'));
  if (!info.sessionId) throw new Error('Cannot resume: no sessionId recorded');
  let state = 'compose';
  try {
    const f = agentStatePath(store.baseDir, agentName);
    if (f && fs.existsSync(f)) state = JSON.parse(fs.readFileSync(f, 'utf-8')).stateMachine?.state || state;
  } catch {}
  const pf = latestSystemPromptFile(store.baseDir, agentName);
  const systemPrompt = pf ? fs.readFileSync(pf, 'utf-8') : buildPrompt(brief, config);
  return { sessionId: info.sessionId, cwd: info.cwd || process.cwd(), state, systemPrompt, promptSource: pf || 'rebuilt-from-brief' };
}

/** Newest saved variant (highest variant_NN), or null. */
export function newestVariant(variants) {
  const num = (v) => parseInt(String(v?.variantId || '').replace(/\D/g, ''), 10) || 0;
  return (variants || []).filter(Boolean).reduce((a, v) => (!a || num(v) > num(a) ? v : a), null);
}

/**
 * Message that resumes an agent which stopped without finish in an unattended run. It names the newest saved
 * checkpoint, so the agent does not fall back to an older one. 2026-12-07 (M33 a5cd2001): a run_curves lift was
 * never saved, the agent stopped to report, and on the nudge it reloaded variant_02, losing its brightest state.
 */
export function unattendedNudgeText(left, variants) {
  const v = newestVariant(variants);
  let where = '';
  if (v) {
    const p = v.params || {}, t = v.metrics?.tonal;
    const what = p.autoCheckpoint ? `auto-saved after ${p.autoCheckpoint.tool}: ${p.autoCheckpoint.why}` : (p.notes || p.stage || '').slice(0, 160);
    where = ` NEWEST CHECKPOINT: ${v.variantId}${what ? ` (${what})` : ''}${t?.separation ? `, tonal separation ${t.separation.toFixed(2)}x` : ''}. ` +
      `PixInsight still holds your live views. Continue from the live working view, or from ${v.variantId} if a view is gone; ` +
      `do NOT reload an older variant unless you say in remaining_flaws why it is better.`;
  }
  return `UNATTENDED RUN: nobody will answer questions — the user is not watching this session. Take the decision yourself: pick the option you recommended (or the most conservative one that keeps the image honest), note the decision in remaining_flaws, and continue the plan through to finish.${where} ${left} turns remain. Do not end your turn without calling finish.`;
}
