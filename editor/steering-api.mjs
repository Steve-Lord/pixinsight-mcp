// Steering API for the picker page (spec docs/superpowers/specs/2026-12-11-steering-design.md): the run's whole
// set grouped for display, its JPEGs, and steer / discard / settle requests. Steers run one at a time through
// steer.mjs; each job's state lives in the run's steering.json, so an editor restart can pick queued jobs up again.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listTournamentRuns } from '../agents/llm/preferences.mjs';
import { loadSteeringSet, updateSteeringSet, discardCandidate, settleRun, DEFAULT_RUNS_DIR } from '../agents/llm/steering-set.mjs';
import { enqueueSteer } from '../agents/llm/steer.mjs';
import { applyPick as realApplyPick } from '../agents/llm/pick.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KINDS = ['full', 'core', 'edge', 'names'];   // names: the whole picture with the names of its objects
const GROUPS = [['recipe', 'Recipe stage'], ['finalist', 'Finalists'], ['steer', 'Steered']];

function tryLoad(prefsDir, runId, runsDir) {
  try { return loadSteeringSet(prefsDir, runId, { runsDir }); } catch { return null; }
}

/** HTTP status for an error thrown by the steering set or enqueueSteer. */
function statusOf(e) {
  const m = e.message || '';
  if (/^no (tournament run|candidate|job)/.test(m)) return 404;
  if (/needs (a reason|words)|one or two labels/.test(m)) return 400;
  return 409;
}
const fail = (e) => ({ status: statusOf(e), json: { error: e.message } });

/** The run's set for the page, or null for an unknown run. */
export function steeringView(prefsDir, runId, { runsDir = DEFAULT_RUNS_DIR } = {}) {
  const set = tryLoad(prefsDir, runId, runsDir);
  if (!set) return null;
  let fin = {};
  try { fin = JSON.parse(fs.readFileSync(set.finalistsJson, 'utf8')); } catch { /* gone */ }
  const card = (c) => ({ label: c.label, kind: c.kind, how: c.how, status: c.status, parents: c.parents || [], words: c.words || '',
    defects: c.defects || [], kinds: KINDS.filter(k => c.jpg?.[k] && (k !== 'names' || fs.existsSync(c.jpg.names))), reading: c.reading || null });
  return {
    runId, target: set.target, classification: set.classification, state: set.state, finalLabel: set.finalLabel,
    noAi: !!fin.noAi, criticPick: fin.criticPick || null, userPick: fin.userPick?.label || null,
    reasons: (fin.verdicts || []).map(v => `${v.a} vs ${v.b}: ${v.winner === 'tie' ? 'tie' : `${v.winner} preferred`} (${v.confidence})${v.reasons?.length ? `: ${v.reasons[0]}` : ''}`),
    groups: (fin.noAi ? [...GROUPS.slice(1), GROUPS[0]] : GROUPS).map(([kind, name]) => ({ name, candidates: set.candidates.filter(c => c.kind === kind && c.status !== 'discarded').map(card) })).filter(g => g.candidates.length),
    discarded: set.candidates.filter(c => c.status === 'discarded').map(c => ({ label: c.label, how: c.how, reason: c.discardReason })),
    jobs: [...set.jobs].reverse().map(j => ({ id: j.id, from: j.from, words: j.words, state: j.state, result: j.result || null, error: j.error || null, ts: j.ts })),
  };
}

/** A candidate's JPEG, only when the run's set lists it and it exists; otherwise null. */
export function resolveSteeringImage(prefsDir, runId, label, kind, { runsDir = DEFAULT_RUNS_DIR } = {}) {
  if (!KINDS.includes(kind)) return null;
  const set = tryLoad(prefsDir, runId, runsDir);
  const p = set?.candidates.find(c => c.label === label)?.jpg?.[kind];
  return p && fs.existsSync(p) ? p : null;
}

export function steerRequest(prefsDir, body, { runsDir = DEFAULT_RUNS_DIR, queue }) {
  if (!body || typeof body !== 'object' || !body.runId) return { status: 400, json: { error: 'runId, from and words are required' } };
  const set = tryLoad(prefsDir, body.runId, runsDir);
  if (!set) return { status: 404, json: { error: `no tournament run ${body.runId}` } };
  if (set.state !== 'open') return { status: 409, json: { error: `${body.runId} is settled` } };
  try {
    const job = enqueueSteer(set, { from: Array.isArray(body.from) ? body.from : [body.from].filter(Boolean), words: body.words });
    queue.enqueue(body.runId, job.id);
    return { status: 200, json: { job } };
  } catch (e) { return fail(e); }
}

export function discardRequest(prefsDir, body, { runsDir = DEFAULT_RUNS_DIR, prefs = prefsDir } = {}) {
  if (!body || typeof body !== 'object' || !body.runId || !body.label) return { status: 400, json: { error: 'runId, label and reason are required' } };
  const set = tryLoad(prefsDir, body.runId, runsDir);
  if (!set) return { status: 404, json: { error: `no tournament run ${body.runId}` } };
  try { return { status: 200, json: discardCandidate(set, body.label, body.reason, { prefsDir: prefs }) }; } catch (e) { return fail(e); }
}

export function settleRequest(prefsDir, body, { runsDir = DEFAULT_RUNS_DIR, applyPick = realApplyPick } = {}) {
  if (!body || typeof body !== 'object' || !body.runId || !body.label) return { status: 400, json: { error: 'runId and label are required' } };
  const set = tryLoad(prefsDir, body.runId, runsDir);
  if (!set) return { status: 404, json: { error: `no tournament run ${body.runId}` } };
  try { return { status: 200, json: settleRun(set, body.label, { prefsDir, applyPick }) }; } catch (e) { return fail(e); }
}

function spawnSteer(runId, jobId) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'agents', 'llm', 'steer.mjs'), '--run', runId, '--job', jobId], { stdio: 'ignore' });
    p.on('close', (code) => resolve(code)); p.on('error', () => resolve(-1));
  });
}

/** The steering POST routes take JSON only: a cross-site form or text/plain post cannot reach them (review M2). */
export function isJsonRequest(contentType) {
  return /^application\/json\s*(;|$)/i.test(String(contentType || '').trim());
}

/** One steer at a time. run(runId, jobId) -> Promise; it never needs to reject (steer.mjs records failures). */
export function createQueue({ run = spawnSteer, prefsDir = null, runsDir = DEFAULT_RUNS_DIR, canRun = () => true, waitMs = 30000 } = {}) {
  const pending = [];
  let busy = false, waiters = [];
  // A steer process that ended without finishing its job (killed, crashed before it could record) fails the job (review I1)
  const failIfUnfinished = (runId, jobId, code) => {
    if (!prefsDir || !fs.existsSync(path.join(runsDir, runId, 'steering.json'))) return;
    try {
      const set = tryLoad(prefsDir, runId, runsDir);
      if (!set) return;
      updateSteeringSet(set, (s) => {
        const j = s.jobs.find(x => x.id === jobId);
        if (j && (j.state === 'queued' || j.state === 'working')) { j.state = 'failed'; j.error = `the steer process ended (exit ${code}) before finishing`; j.finished = Date.now(); }
      });
    } catch { /* the set is unreadable: nothing to mark */ }
  };
  const drain = async () => {
    if (busy) return;
    busy = true;
    while (pending.length) {
      // never alongside a pipeline run: both would drive PixInsight (review I4)
      while (!canRun()) await new Promise(r => setTimeout(r, waitMs));
      const { runId, jobId } = pending[0];
      let code = null;
      try { code = await run(runId, jobId); } catch (e) { code = e.message; }
      failIfUnfinished(runId, jobId, code);
      pending.shift();
    }
    busy = false;
    const w = waiters; waiters = []; w.forEach(f => f());
  };
  const q = {
    enqueue(runId, jobId) { pending.push({ runId, jobId }); setImmediate(drain); },
    size: () => pending.length,
    busy: () => busy || pending.length > 0,
    idle: () => new Promise(r => { if (!busy && !pending.length) setImmediate(r); else waiters.push(r); }),
    /** After an editor restart: queued jobs run again; jobs left working by the dead editor are failed. */
    recover() {
      if (!prefsDir) return;
      for (const e of listTournamentRuns(prefsDir)) {
        const f = path.join(runsDir, e.runId, 'steering.json');
        if (!fs.existsSync(f)) continue;
        const set = tryLoad(prefsDir, e.runId, runsDir);
        if (!set) continue;
        const queued = updateSteeringSet(set, (s) => {
          for (const j of s.jobs) if (j.state === 'working') { j.state = 'failed'; j.error = 'editor restarted while this steer was running'; j.finished = Date.now(); }
          return s.jobs.filter(j => j.state === 'queued').map(j => j.id);
        });
        for (const id of queued) q.enqueue(e.runId, id);
      }
    },
  };
  return q;
}
