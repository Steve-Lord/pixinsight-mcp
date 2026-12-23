// Steering set (spec docs/superpowers/specs/2026-12-11-steering-design.md): every image of a tournament run the
// user can steer from, discard or settle on, kept as <runDir>/steering.json.
//   Candidates: finalists A/B/C (from finalists.json), recipe quick finishes R-<recipe> (prep/recipes), steered
//   images D, E, ... (added by steer.mjs). Jobs: the steers queued or run from them.
// Deletions only ever touch files inside the run folder or the run's output folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportNames } from '../ops/sky-names-draw.mjs';
import { listTournamentRuns, appendPickRecords } from './preferences.mjs';

/**
 * A starless deliverable's starred export (<target>_giga_RGBstars.{xisf,jpg}, 2026-12-18) follows the user's choice:
 * xisf and jpg are the chosen starred image, so the export never keeps showing the critic's pick.
 */
export function updateStarredExport(base, xisf, jpg) {
  fs.copyFileSync(xisf, `${base}_RGBstars.xisf`);
  if (jpg && fs.existsSync(jpg)) fs.copyFileSync(jpg, `${base}_RGBstars.jpg`);
}

/** Renames the files exported as `base` to <base>_previous (with the time when that is taken). Returns the new names, or null when there were none. */
export function setAsidePrevious(base) {
  if (!fs.existsSync(`${base}.xisf`) && !fs.existsSync(`${base}.png`)) return null;
  let prev = `${base}_previous`; const previous = {};
  if (fs.existsSync(`${prev}.xisf`) || fs.existsSync(`${prev}.png`)) prev = `${base}_previous_${new Date().toISOString().replace(/[:.]/g, '-')}`;
  for (const ext of ['xisf', 'png', 'jpg']) if (fs.existsSync(`${base}.${ext}`)) { fs.renameSync(`${base}.${ext}`, `${prev}.${ext}`); previous[ext] = `${prev}.${ext}`; }
  if (fs.existsSync(`${base}_names.jpg`)) fs.renameSync(`${base}_names.jpg`, `${prev}_names.jpg`);   // the copy with names (run-names.mjs)
  return previous;
}

export const DEFAULT_RUNS_DIR = path.join(os.homedir(), '.pixinsight-mcp', 'runs');
const FILE = 'steering.json';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

/** Load the run's steering set, building it from finalists.json + the recipe stage the first time. */
export function loadSteeringSet(prefsDir, runId, { runsDir = DEFAULT_RUNS_DIR } = {}) {
  const runDir = path.join(runsDir, runId);
  const file = path.join(runDir, FILE);
  if (fs.existsSync(file)) return { ...readJson(file), runDir };
  return withLock(runDir, () => {
    if (fs.existsSync(file)) return { ...readJson(file), runDir };
    return buildSet(prefsDir, runId, runDir);
  });
}

function buildSet(prefsDir, runId, runDir) {
  const entry = listTournamentRuns(prefsDir).find(r => r.runId === runId);
  if (!entry) throw new Error(`no tournament run ${runId}`);
  const fin = readJson(entry.finalistsJson);
  if (fin.runId !== runId) throw new Error(`${entry.finalistsJson} belongs to ${fin.runId}, not ${runId}`);
  const candidates = fin.finalists.map(f => ({ label: f.label, kind: 'finalist', how: f.how, xisf: f.xisf, jpg: { ...f.jpg }, parents: [], status: 'live', defects: f.defects || [] }));
  const recDir = path.join(runDir, 'prep', 'recipes');
  let t = {};
  try { t = readJson(path.join(recDir, 'tournament.json')); } catch { /* no recipe stage */ }
  // paths from tournament.json when it has them (a GHS round's winner lives in its variant's folder); older runs: <recipe>/
  const recipeCard = (r, c, how) => {
    const xisf = c?.quickXisf || path.join(recDir, r, 'quick.xisf');
    if (!fs.existsSync(xisf)) return null;
    return { label: `R-${r}`, kind: 'recipe', how, xisf,
      jpg: { full: c?.overview || path.join(recDir, r, `${r}.jpg`), core: c?.crop || path.join(recDir, r, `${r}_crop.jpg`) }, parents: [], status: 'live' };
  };
  const shown = new Set(fin.finalists.filter(f => f.finished === false).map(f => f.stretch));   // a picture that is only stretched is prep's quick finish already
  for (const r of t.ranking || []) {
    const c = t.candidates?.[r], v = c?.applied?.variant;
    if (shown.has(v || r)) continue;
    const card = recipeCard(r, c, v ? `prep's quick finish (${r}: ${v})` : `prep's quick finish (${r})`);
    if (card) candidates.push(card);
  }
  for (const sub of Object.values(t.subRounds || {})) {
    for (const v of sub.ranking || []) {
      if (v === sub.winner || shown.has(v)) continue;
      const card = recipeCard(v, sub.candidates?.[v], `prep's quick finish (${v}${fin.noAi ? '' : `, lost the GHS round to ${sub.winner}`})`);
      if (card) candidates.push(card);
    }
  }
  let centre = null;   // the finalists' 1:1 core crop is centred on the target, from the run's brief
  try { centre = readJson(path.join(runDir, 'brief.json'))._inventory?.centre || null; } catch { /* image centre */ }
  const set = { version: 1, runId, target: fin.target, classification: fin.classification, state: 'open', centre,
    outputDir: path.dirname(entry.finalistsJson), finalistsJson: entry.finalistsJson, ...(fin.configPath ? { configPath: fin.configPath } : {}), finalLabel: null, candidates, jobs: [], runDir };
  saveSteeringSet(set);
  return set;
}

// One writer at a time: every change re-reads steering.json under <runDir>/steering.json.lock, so an editor, a
// running steer and the command line never write back a stale copy (review C1).
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function withLock(runDir, fn, { waitMs = 15000, staleMs = 60000 } = {}) {
  fs.mkdirSync(runDir, { recursive: true });
  const lock = path.join(runDir, `${FILE}.lock`), until = Date.now() + waitMs;
  for (;;) {
    try { fs.closeSync(fs.openSync(lock, 'wx')); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
      if (age > staleMs) { fs.rmSync(lock, { force: true }); continue; }   // left by a killed process
      if (Date.now() > until) throw new Error(`the steering set of ${path.basename(runDir)} is busy (${lock})`);
      sleepSync(25);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { force: true }); }
}

/**
 * Change the set safely: fn(fresh) gets the set as it is on disk now; its changes are saved and copied into `set`
 * (the caller's copy). If fn throws nothing is saved. Returns fn's result.
 */
export function updateSteeringSet(set, fn) {
  return withLock(set.runDir, () => {
    const file = path.join(set.runDir, FILE);
    const fresh = fs.existsSync(file) ? { ...readJson(file), runDir: set.runDir } : { ...structuredClone({ ...set, runDir: undefined }), runDir: set.runDir };
    const out = fn(fresh);
    saveSteeringSet(fresh);
    for (const k of Object.keys(set)) delete set[k];
    Object.assign(set, fresh);
    return out;
  });
}

export function saveSteeringSet(set) {
  fs.mkdirSync(set.runDir, { recursive: true });
  const { runDir, ...rest } = set;
  const file = path.join(runDir, FILE), tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rest, null, 2));
  fs.renameSync(tmp, file);
}

/** The next free single letter after A, B, C (labels reserved by queued or running steers count as used). */
export function nextLabel(set) {
  const used = new Set(set.candidates.map(c => c.label));
  for (const j of set.jobs || []) if (j.label && (j.state === 'queued' || j.state === 'working')) used.add(j.label);
  for (let i = 3; i < 26; i++) { const L = String.fromCharCode(65 + i); if (!used.has(L)) return L; }
  for (let i = 1; ; i++) if (!used.has(`Z${i}`)) return `Z${i}`;
}

export function insideAllowed(set, file) {
  const f = path.resolve(String(file));
  return [set.runDir, set.outputDir].filter(Boolean).some(d => { const r = path.resolve(d); return f === r || f.startsWith(r + path.sep); });
}

function removeFiles(set, files, unlink) {
  const deleted = [], skipped = [];
  for (const f of [...new Set(files.filter(Boolean))]) {
    if (!insideAllowed(set, f)) { skipped.push(f); continue; }
    if (!fs.existsSync(f)) continue;
    unlink(f); deleted.push(f);
  }
  return { deleted, skipped };
}

const xisfOf = (c) => [c.xisf, c.starless, c.stars];
const busyWith = (set, label) => set.jobs.find(j => (j.state === 'queued' || j.state === 'working') && (j.from.includes(label) || (j.uses || []).includes(label)));

function getCandidate(set, label) {
  const c = set.candidates.find(x => x.label === label);
  if (!c) throw new Error(`no candidate ${label} in ${set.runId}`);
  return c;
}

const record = (set, c, extra) => ({ ts: new Date().toISOString(), runId: set.runId, target: set.target, classification: set.classification, label: c.label, how: c.how, ...extra });

/** Mark a candidate a dead end: its XISF files go at once, its JPEGs and record stay, the reason teaches the critic. */
export function discardCandidate(set0, label, reason, { prefsDir, unlink = fs.unlinkSync } = {}) {
  const why = String(reason ?? '').trim();
  if (!why) throw new Error('a discard needs a reason');
  return updateSteeringSet(set0, (set) => {
  const c = getCandidate(set, label);
  if (c.status === 'discarded') throw new Error(`${label} is already discarded`);
  if (c.status === 'final' || set.finalLabel === label) throw new Error(`${label} is the final; it cannot be discarded`);
  const job = busyWith(set, label);
  if (job) throw new Error(`a steer from ${label} is still ${job.state}`);
  const r = removeFiles(set, xisfOf(c), unlink);
  c.status = 'discarded'; c.discardReason = why;
  if (prefsDir) appendPickRecords(prefsDir, [record(set, c, { kind: 'discard', reason: why })]);
  return r;
  });
}

/**
 * Settle the run on `label`: export it as <target>_giga, keep its XISF and every JPEG and record, delete the
 * other working XISF (other candidates, their splits, the agent's saved versions, the recipe images).
 * Finalists A/B/C export through applyPick (which also records the pick); other candidates are copied.
 */
export function settleRun(set0, label, { prefsDir, applyPick, unlink = fs.unlinkSync } = {}) {
  return updateSteeringSet(set0, (set) => {
  if (set.state === 'settled') throw new Error(`${set.runId} is already settled on ${set.finalLabel}`);
  const c = getCandidate(set, label);
  if (c.status === 'discarded') throw new Error(`${label} was discarded`);
  const job = set.jobs.find(j => j.state === 'queued' || j.state === 'working');
  if (job) throw new Error(`a steer is still ${job.state}; settle when it has finished`);
  let exported;
  if (c.kind === 'finalist') {
    // discarded finalists are gone from disk: the pick skips them (review I2)
    exported = applyPick({ finalistsJson: set.finalistsJson, pick: label, note: '', approve: false, prefsDir, skipMissing: true });
  } else {
    const base = path.join(set.outputDir, `${set.target}_giga`);
    // the earlier export (perhaps another run's: the output folder is shared) is kept, never overwritten (review I5)
    const previous = setAsidePrevious(base);
    fs.copyFileSync(c.xisf, `${base}.xisf`);
    let jpg = null;   // a viewable copy next to the export: the run folder's JPEGs go when the run is cleaned up
    if (c.jpg?.full && fs.existsSync(c.jpg.full)) { jpg = `${base}.jpg`; fs.copyFileSync(c.jpg.full, jpg); }
    // a starless deliverable's starred export follows the settled steer (its image.xisf carries the RGB stars)
    if (fs.existsSync(`${base}_RGBstars.xisf`)) updateStarredExport(base, c.xisf, c.jpg?.full);
    exportNames(base, { names: c.jpg?.names });
    exported = { xisf: `${base}.xisf`, jpg, previous };
    if (prefsDir) appendPickRecords(prefsDir, [record(set, c, { kind: 'steer-final', words: c.words || '', parents: c.parents || [] })]);
  }
  const files = [];
  for (const o of set.candidates) {
    if (o === c) { files.push(o.starless, o.stars); continue; }
    files.push(...xisfOf(o));
  }
  const gd = path.join(set.runDir, 'giga_orchestrator');
  if (fs.existsSync(gd)) for (const v of fs.readdirSync(gd)) files.push(path.join(gd, v, 'image.xisf'));
  const rd = path.join(set.runDir, 'prep', 'recipes');
  if (fs.existsSync(rd)) for (const r of fs.readdirSync(rd)) files.push(path.join(rd, r, 'stretched.xisf'), path.join(rd, r, 'quick.xisf'));
  files.push(path.join(set.runDir, 'prep', 'stars_linear.xisf'));
  const keep = path.resolve(c.xisf);
  const r = removeFiles(set, files.filter(f => f && path.resolve(f) !== keep), unlink);
  for (const o of set.candidates) if (o !== c && o.status === 'live') o.status = 'settled-away';
  c.status = 'final'; set.finalLabel = label; set.state = 'settled';
  return { ...r, exported };
  });
}

/** Run ids whose steering set is still open (protected from start-up cleanup). */
export function openSteeringRunIds(runsDir) {
  const out = new Set();
  let names = [];
  try { names = fs.readdirSync(runsDir); } catch { return out; }
  for (const n of names) {
    try { const s = readJson(path.join(runsDir, n, FILE)); if (s.state === 'open' && (s.jobs || []).length) out.add(n); } catch { /* none */ }
  }
  return out;
}
