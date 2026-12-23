// Picker page API (decisionMode "tournament"): pure route logic for editor/server.mjs.
import fs from 'node:fs';
import { listTournamentRuns } from '../agents/llm/preferences.mjs';
import { applyPick } from '../agents/llm/pick.mjs';

const KINDS = new Set(['full', 'core', 'edge', 'names']);
const readRec = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function runRecord(prefsDir, runId) {
  const r = listTournamentRuns(prefsDir).find(x => x.runId === runId);
  if (!r) return null;
  const rec = readRec(r.finalistsJson);
  return rec && rec.runId === r.runId ? { entry: r, rec } : null;   // an index entry pointing at another run's file is stale
}

const verdictLine = (v) => `${v.a} vs ${v.b}: ${v.winner === 'tie' ? 'tie' : `${v.winner} preferred`} (${v.confidence})${v.reasons?.length ? `: ${v.reasons.join('; ')}` : ''}`;

/** Tournament runs for the page, newest first; runs whose finalists.json is gone are left out. */
export function listRuns(prefsDir) {
  return listTournamentRuns(prefsDir).map(r => {
    const rec = readRec(r.finalistsJson);
    if (!rec?.finalists || rec.runId !== r.runId) return null;
    return {
      runId: r.runId, target: rec.target ?? r.target, classification: rec.classification ?? r.classification, ts: r.ts,
      finalists: rec.finalists.map(f => ({ label: f.label, how: f.how, defects: f.defects || [] })),
      criticPick: rec.criticPick, userPick: rec.userPick || null, reasons: (rec.verdicts || []).map(verdictLine),
    };
  }).filter(Boolean);
}

/** A finalist JPEG path, only when finalists.json of that run lists it and it exists; otherwise null. */
export function resolveImage(prefsDir, runId, label, kind) {
  if (!KINDS.has(kind)) return null;
  const hit = runRecord(prefsDir, runId);
  const f = hit?.rec.finalists?.find(x => x.label === label);
  const p = f?.jpg?.[kind];
  return p && fs.existsSync(p) ? p : null;
}

/** POST /api/finalists/pick body { runId, pick, note, approve } -> { status, json }. */
export function submitPick(prefsDir, body, deps = { applyPick }) {
  if (!body || typeof body !== 'object' || !body.runId || !body.pick) return { status: 400, json: { error: 'runId and pick are required' } };
  const hit = runRecord(prefsDir, body.runId);
  if (!hit) return { status: 404, json: { error: `no tournament run ${body.runId}` } };
  const labels = hit.rec.finalists.map(f => f.label);
  if (!labels.includes(body.pick)) return { status: 400, json: { error: `pick must be one of ${labels.join(', ')}` } };
  try {
    const r = deps.applyPick({ finalistsJson: hit.entry.finalistsJson, pick: body.pick, note: String(body.note || ''), approve: !!body.approve, prefsDir });
    return { status: 200, json: r };
  } catch (e) {
    return { status: 500, json: { error: e.message } };
  }
}
