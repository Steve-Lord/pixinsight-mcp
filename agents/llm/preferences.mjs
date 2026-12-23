// The user's local preference store for the recipe tournament (~/.pixinsight-mcp/preferences/):
//   taste.md     - the user's taste in their own words; leads the side-by-side critic's rubric
//   picks.jsonl  - one record per finalist the user's pick beat (chosen over), with the user's note
//   runs.jsonl   - index of tournament runs (where each run's finalists.json is), for the picker page
//   thumbs/      - small JPEGs of approved images, shown to the critic as "results this user approved"
// Examples are context for the critic, never thresholds.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function preferencesDir(home = os.homedir()) {
  return process.env.PIXINSIGHT_PREFS_DIR || path.join(home, '.pixinsight-mcp', 'preferences');
}

export function readTaste(dir) {
  try { return fs.readFileSync(path.join(dir, 'taste.md'), 'utf8'); } catch { return ''; }
}

function readJsonl(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* torn or hand-edited line: skip */ }
  }
  return out;
}

function appendJsonl(file, records) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, records.map(r => JSON.stringify(r) + '\n').join(''));
}

export function appendPickRecords(dir, records) { appendJsonl(path.join(dir, 'picks.jsonl'), records); }
export function readPicks(dir) { return readJsonl(path.join(dir, 'picks.jsonl')); }

export function appendRunIndex(dir, { runId, target, classification, finalistsJson, ts }) {
  appendJsonl(path.join(dir, 'runs.jsonl'), [{ runId, target, classification, finalistsJson, ts: ts ?? Date.now() }]);
}

/** Tournament runs, newest first; a run indexed more than once keeps its latest entry. */
export function listTournamentRuns(dir) {
  const latest = new Map();
  for (const e of readJsonl(path.join(dir, 'runs.jsonl'))) {
    const prev = latest.get(e.runId);
    if (!prev || (e.ts ?? 0) >= (prev.ts ?? 0)) latest.set(e.runId, e);
  }
  return [...latest.values()].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
}

export function thumbPathFor(dir, imagePath) {
  return path.join(dir, 'thumbs', `${path.basename(imagePath, path.extname(imagePath))}.jpg`);
}

const tsOf = (r) => (typeof r.ts === 'number' ? r.ts : Date.parse(r.ts) || 0);

function pickNote(r) {
  const note = r.note ? `: ${r.note}` : '';
  return `${r.target} (${r.classification}): chose ${r.chosen?.label} (${r.chosen?.how}) over ${r.over?.label} (${r.over?.how})${note}`;
}

/**
 * Examples for the critic: up to maxImages thumbnails of the user's approved images and up to maxNotes pick
 * notes; same class first, then any class, newest first. A re-pick replaces the run's earlier pick.
 * Registry order stands in for age (entries are appended as they are approved).
 */
export function selectExamples({ dir, picks = [], approvedEntries = [], classification, maxImages = 2, maxNotes = 5 }) {
  const sameFirst = (a, b) => (b.classification === classification) - (a.classification === classification);

  const usable = approvedEntries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.verdict === 'approved' && e.path && fs.existsSync(thumbPathFor(dir, e.path)));
  const images = usable
    .sort((x, y) => sameFirst(x.e, y.e) || y.i - x.i)
    .slice(0, maxImages)
    .map(({ e }) => ({ path: thumbPathFor(dir, e.path), target: e.target, classification: e.classification }));

  const lastPickTs = new Map();
  for (const r of picks) lastPickTs.set(r.runId, Math.max(lastPickTs.get(r.runId) ?? -Infinity, tsOf(r)));
  const perRun = new Map();
  const notes = picks
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => tsOf(r) === lastPickTs.get(r.runId))
    .sort((x, y) => sameFirst(x.r, y.r) || tsOf(y.r) - tsOf(x.r) || x.i - y.i)
    .filter(({ r }) => { const n = (perRun.get(r.runId) || 0) + 1; perRun.set(r.runId, n); return n <= 2; })   // one choice among five teaches no more than one among three
    .slice(0, maxNotes)
    .map(({ r }) => pickNote(r));

  return { images, notes };
}
