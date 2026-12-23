#!/usr/bin/env node
// The user's pick among a run's finalists: three in a tournament run (spec section 5), one per stretch in a run without AI.
//   node agents/llm/pick.mjs                              list recent tournament runs
//   node agents/llm/pick.mjs --run <runId>                show that run's finalists and the critic's pick
//   node agents/llm/pick.mjs --run <runId> --pick <label> [--note "..."] [--approve]
//   node agents/llm/pick.mjs --run <runId> --discard <label> --reason "..."   steering: a dead end, files freed
//   node agents/llm/pick.mjs --run <runId> --settle <label>                    steering: final; working files freed
//   (steer from an image with agents/llm/steer.mjs --run <runId> --from <label> --words "...")
// Picking copies the chosen finalist over <target>_giga.{xisf,png} (the critic's pick is kept as
// <target>_giga_critic.* when they differ), records one preference per losing finalist in picks.jsonl, writes
// userPick into finalists.json, and with --approve registers the pick as an approved image.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendPickRecords, listTournamentRuns, preferencesDir } from './preferences.mjs';
import { approveImage, REGISTRY_PATH, APPROVED_DIR } from './approve.mjs';
import { exportNames } from '../ops/sky-names-draw.mjs';
import { loadSteeringSet, discardCandidate, settleRun, updateStarredExport, DEFAULT_RUNS_DIR } from './steering-set.mjs';

const copyPair = (from, toBase) => {
  fs.copyFileSync(from.xisf, `${toBase}.xisf`);
  if (from.png && fs.existsSync(from.png)) fs.copyFileSync(from.png, `${toBase}.png`);
};

/** @returns {{ exported: string, criticCopy: string|null, records: number, approved: string|null }} */
export function applyPick({ finalistsJson, pick, note = '', approve = false, prefsDir = preferencesDir(), registryPath = REGISTRY_PATH, approvedDir = APPROVED_DIR, now = new Date(), skipMissing = false }) {
  const rec = JSON.parse(fs.readFileSync(finalistsJson, 'utf8'));
  const labels = (rec.finalists || []).map(f => f.label);
  const chosen = rec.finalists.find(f => f.label === pick);
  if (!chosen) throw new Error(`pick must be one of ${labels.join(', ')} (got ${JSON.stringify(pick)})`);
  // skipMissing (settling a steering set): finalists the user discarded are gone; the chosen one must still exist
  for (const f of rec.finalists) if (!fs.existsSync(f.xisf) && !(skipMissing && f.label !== pick)) throw new Error(`finalist ${f.label} is missing on disk: ${f.xisf}`);
  const outDir = path.dirname(finalistsJson), base = path.join(outDir, `${rec.target}_giga`), criticBase = `${base}_critic`;
  const critic = rec.finalists.find(f => f.label === rec.criticPick) || null;
  const ts = now.toISOString();

  // the export: the chosen finalist, plus a copy of the critic's when the user disagreed
  copyPair(chosen, base);
  // starless deliverable (narrowband + RGB stars): the finalists carry the stars; the starred export moves with them
  if (rec.starsReg || chosen.starlessXisf) updateStarredExport(base, chosen.xisf, chosen.xisf.replace(/\.xisf$/, '.jpg'));
  exportNames(base, { names: chosen.jpg?.names, charts: rec.charts });   // the copy with names follows; one of another version goes
  let criticCopy = null;
  if (critic && critic.label !== pick && fs.existsSync(critic.xisf)) { copyPair(critic, criticBase); criticCopy = `${criticBase}.xisf`; }
  else if (!rec.noAi) for (const ext of ['xisf', 'png']) fs.rmSync(`${criticBase}.${ext}`, { force: true });

  const side = (f) => ({ label: f.label, how: f.how, path: f.xisf });
  // the same pick again (a second submit, or settling on the picked finalist) teaches nothing new: no records,
  // so one choice is not counted twice among the critic's examples. A new note is new information.
  const repeat = rec.userPick?.label === pick && String(note || '') === String(rec.userPick.note || '');
  const records = repeat ? [] : rec.finalists.filter(f => f.label !== pick).map(f => ({
    ts, runId: rec.runId, target: rec.target, classification: rec.classification, chosen: side(chosen), over: side(f), note, criticPick: rec.criticPick,
  }));
  if (records.length) appendPickRecords(prefsDir, records);
  rec.userPick = { label: pick, note, ts };
  fs.writeFileSync(finalistsJson, JSON.stringify(rec, null, 2));

  let approved = null;
  if (approve) {
    approved = approveImage({ classification: rec.classification, targetName: rec.target, runId: rec.runId, xisfPath: chosen.xisf, variantPath: chosen.xisf,
      registryPath, approvedDir, thumbSrc: chosen.thumb, prefsDir, sourceLabel: 'pick --approve' }).dest;
  }
  return { exported: `${base}.xisf`, criticCopy, records: records.length, approved };
}

/** finalists.json of a run, by its full id (run_YYYY-MM-DD_xxxxxxxx) or the short hex part. */
export function findFinalists(prefsDir, runId) {
  const runs = listTournamentRuns(prefsDir);
  const hit = runs.find(r => r.runId === runId) || runs.find(r => String(r.runId).endsWith(`_${runId}`));
  if (!hit) throw new Error(`no tournament run matches ${runId} (known: ${runs.slice(0, 5).map(r => r.runId).join(', ') || 'none'})`);
  let owner = null;
  try { owner = JSON.parse(fs.readFileSync(hit.finalistsJson, 'utf8')).runId; } catch { /* missing file: applyPick reports it */ }
  if (owner && owner !== hit.runId) throw new Error(`${hit.finalistsJson} belongs to ${owner}, not ${hit.runId} (a later run into the same folder replaced it)`);
  return hit.finalistsJson;
}

/** --discard / --settle on a run's steering set; returns the message, or null when argv is not one of them. */
export function steeringCommand(argv, { prefsDir = preferencesDir(), runsDir = DEFAULT_RUNS_DIR, applyPick: pick = applyPick } = {}) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const runId = arg('--run'), discard = arg('--discard'), settle = arg('--settle');
  if (!runId || (!discard && !settle)) return null;
  const set = loadSteeringSet(prefsDir, runId, { runsDir });
  if (discard) {
    if (!arg('--reason')) throw new Error('--discard needs --reason "why it is a dead end"');
    const r = discardCandidate(set, discard, arg('--reason'), { prefsDir });
    return `Discarded ${discard}: ${r.deleted.length} file(s) deleted${r.skipped.length ? `, ${r.skipped.length} outside the run left alone` : ''}`;
  }
  const r = settleRun(set, settle, { prefsDir, applyPick: pick });
  return `Settled on ${settle}: ${r.deleted.length} working file(s) deleted; exported ${r.exported?.exported || r.exported?.xisf || ''}`;
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const prefsDir = preferencesDir();
  const steering = steeringCommand(argv, { prefsDir });
  if (steering) { console.log(steering); return; }
  const runId = arg('--run');
  if (!runId) {
    const runs = listTournamentRuns(prefsDir);
    if (!runs.length) { console.log('No tournament runs yet.'); return; }
    for (const r of runs.slice(0, 20)) console.log(`${r.runId}  ${r.target} (${r.classification})  ${new Date(r.ts).toISOString().slice(0, 16)}  ${r.finalistsJson}`);
    return;
  }
  const finalistsJson = findFinalists(prefsDir, runId);
  const pick = arg('--pick');
  if (!pick) {
    const rec = JSON.parse(fs.readFileSync(finalistsJson, 'utf8'));
    console.log(`${rec.target} (${rec.classification}), ${rec.runId}: ${rec.noAi ? 'made without AI' : `the critic picked ${rec.criticPick}`}${rec.userPick ? `, you picked ${rec.userPick.label}` : ''}`);
    for (const f of rec.finalists) console.log(`  ${f.label}: ${f.how}${f.defects?.length ? ` [defects: ${f.defects.join(', ')}]` : ''}\n     ${f.jpg?.full || f.png}`);
    console.log(`Pick with: --pick ${rec.finalists.map(f => f.label).join('|')} [--note "why"] [--approve]`);
    return;
  }
  const r = applyPick({ finalistsJson, pick: String(pick).toUpperCase(), note: arg('--note') || '', approve: argv.includes('--approve'), prefsDir });
  console.log(`Exported ${pick}: ${r.exported}${r.criticCopy ? ` (the critic's pick kept as ${r.criticCopy})` : ''}`);
  console.log(`Recorded ${r.records} preference(s) in ${path.join(prefsDir, 'picks.jsonl')}`);
  if (r.approved) console.log(`Approved: ${r.approved}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`pick: ${e.message}`); process.exit(1); }
}
