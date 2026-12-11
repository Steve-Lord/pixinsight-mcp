// ============================================================================
// Side-by-side critic (decisionMode "tournament"). A fresh `claude -p` judge sees two finished versions of the
// same image (each an overview plus a 1:1 crop of the same region) and says which is the better photograph.
// Absolute 0-10 scores ranked the M33 trials backwards; a pairwise choice is what the user actually makes.
//   - Every comparison runs twice with the order swapped; if the two calls disagree the verdict is a tie.
//   - The cache key is order-independent (sorted image hashes + rubric/examples + model).
//   - It never throws: a failed judge is a low-confidence tie with an `error`, which never blocks anything.
// Design: docs/superpowers/specs/2026-12-10-recipe-tournament-design.md (section 1)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnJudgeText, critiqueContextFromBrief } from './aesthetic-critic.mjs';
import { preferencesDir, readTaste, readPicks, selectExamples } from './preferences.mjs';

export const PAIR_RUBRIC_VERSION = 1;
const CONFIDENCE = ['low', 'medium', 'high'];
const REGISTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'calibration', 'approved-images.json');

/** The judge's system prompt. The user's taste and examples replace the hard-coded owner-taste class lines. */
export function buildCompareRubric({ taste = '', exampleNotes = [], exampleImages = [], context = {} } = {}) {
  const c = context || {};
  const cls = String(c.classification || '');
  const lines = [
    'You are a veteran astrophotography judge (think APOD / IOTY panel).',
    'You are shown TWO finished versions, A and B, of the same deep-sky image. Each is given as an overview and a',
    '1:1 crop of the same region, where stars, grain and fine detail are visible. You processed neither.',
    '',
    'Decide which of the two is the better photograph and why, weighing:',
    '  1. NATURAL vs COOKED - which reads more as a real photograph of the sky, less as an over-sharpened,',
    '     HDR-haloed, plastic or synthetic render.',
    '  2. CORE - which shows internal structure in bright cores, not blown white or muddy crushed mush.',
    '  3. FAINT STRUCTURE - which shows faint nebulosity, dust, outer halo or arms more fully and credibly.',
    '  4. STARS - which has tighter, rounder, naturally coloured, controlled stars (no bloat, dark rings, erasure).',
    '  5. COLOUR - which has the better palette and balance (no garish casts, no grey washout).',
    '  6. NOISE / GRAIN - which has the smoother background without plastic over-denoising.',
    '  7. BACKGROUND - which has the more even sky (no gradients, casts, dark moats or mask edges).',
    '  8. DETAIL - which has more credible fine structure without ringing or crunchy sharpening.',
    'Weigh the whole picture the way a viewer would, not a checklist. Answer "tie" only when you genuinely',
    'cannot prefer one; confidence "high" means a viewer would notice the difference at a glance.',
    '',
    'Respond with ONLY a single JSON object, no prose:',
    '{"winner": "A" | "B" | "tie", "confidence": "low" | "medium" | "high", "reasons": ["short reason", ...],',
    ' "flaws": {"A": ["short specific flaw", ...], "B": [...]}}',
    'Give 1-4 reasons and 0-5 flaws per image. Never use the letters A or B inside reasons or flaws (they are',
    'merged with a second judging in which the order is swapped): in reasons say "the chosen version" and',
    '"the other version" (or "both" / "neither" for a tie); flaws are already filed under their image.',
    '',
    "### This user's taste",
    String(taste || '').trim() || 'No taste notes from this user yet; judge as a demanding general viewer would.',
    '',
    "### This user's examples",
  ];
  if (!exampleNotes.length && !exampleImages.length) lines.push('No examples from this user yet.');
  if (exampleNotes.length) {
    lines.push('Earlier choices this user made between finalists (newest first):');
    for (const n of exampleNotes) lines.push(`- ${n}`);
  }
  if (exampleImages.length) {
    lines.push(`The last ${exampleImages.length} image file(s) listed after A and B are results this user approved (other targets):`,
      'use them to calibrate taste only. They are not candidates.');
  }
  lines.push('', '### Target context');
  const ctxLines = [];
  if (c.starless) ctxLines.push('This is a STARLESS deliverable by design (stars are added later from RGB). Ignore axis 4 STARS and do not count missing stars or star-removal residue as a flaw unless it is a visible blotch.');
  if (c.narrowband) ctxLines.push(`False-colour ${c.palette || 'narrowband'} palette: judge palette balance (residual Ha-green, S+O magenta, blown Ha cores, chroma mottle), NOT natural colour.`);
  if (cls) ctxLines.push(`Classification: ${cls}${c.workflow ? ` (workflow ${c.workflow})` : ''}.`);
  if (!ctxLines.length) ctxLines.push('No special target context supplied; judge as a general deep-sky photograph.');
  return lines.concat(ctxLines).join('\n');
}

const strList = (v, max) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, max) : []);

/** Parse the judge's answer; null for anything that is not a well-formed verdict. */
/** Every balanced {...} block of the text, last first (the answer usually ends the text). */
export function jsonBlocks(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { out.push(text.slice(i, j + 1)); break; }
    }
  }
  return out.reverse();
}

/**
 * The judge's JSON verdict, or null. Tolerant of prose or a code fence around the JSON, braces in the prose
 * (M33 tournament prep 2026-12-10: 2 of 6 Opus answers were unreadable to the first, greedy parser),
 * winners written "Image A" / "A." and confidences like "Medium-high" (the first level named wins).
 */
export function parsePairVerdict(text) {
  if (!text) return null;
  for (const block of jsonBlocks(String(text))) {
    let obj;
    try { obj = JSON.parse(block); } catch { continue; }
    if (!obj || typeof obj !== 'object' || obj.winner == null) continue;
    const w = String(obj.winner).trim();
    const m = w.match(/^(?:image|version|candidate)?\s*([AB])\b/i);
    const winner = /^tie\b/i.test(w) ? 'tie' : m ? m[1].toUpperCase() : null;
    if (!winner) return null;
    const cm = String(obj.confidence ?? 'low').toLowerCase().match(/\b(low|medium|high)\b/);
    if (!cm) return null;
    return { winner, confidence: cm[1], reasons: strList(obj.reasons, 6), flaws: { A: strList(obj.flaws?.A, 8), B: strList(obj.flaws?.B, 8) } };
  }
  return null;
}

const uniq = (arr) => [...new Set(arr)];
const minConfidence = (a, b) => CONFIDENCE[Math.min(CONFIDENCE.indexOf(a), CONFIDENCE.indexOf(b))];

/**
 * Combine the two calls of one comparison. `first` judged X as A and Y as B; `second` judged Y as A and X as B.
 * The result is in `first`'s labels (A = X).
 */
export function combineSwapped(first, second) {
  const back = { A: 'B', B: 'A', tie: 'tie' }[second.winner];
  const flaws = { A: uniq([...first.flaws.A, ...second.flaws.B]), B: uniq([...first.flaws.B, ...second.flaws.A]) };
  const reasons = uniq([...first.reasons, ...second.reasons]).slice(0, 6);
  if (first.winner === back) return { winner: first.winner, confidence: minConfidence(first.confidence, second.confidence), reasons, flaws, agreed: true };
  return { winner: 'tie', confidence: 'low', reasons, flaws, agreed: false };
}

export function pairCacheKey(hashA, hashB, rubricText, model) {
  const [h1, h2] = [String(hashA), String(hashB)].sort();
  return crypto.createHash('sha256').update(h1).update('|').update(h2).update('|').update(String(rubricText)).update('|').update(String(model)).digest('hex').slice(0, 16);
}

const hashCandidate = (c) => crypto.createHash('sha256').update(fs.readFileSync(c.overview)).update(fs.readFileSync(c.crop)).digest('hex');

function pairPrompt(first, second, exampleImages) {
  return [
    'Compare the two versions per your rubric. Use the Read tool to view EACH of these files, then answer:',
    '',
    `- ${first.overview}`, `- ${first.crop}`, `- ${second.overview}`, `- ${second.crop}`,
    ...exampleImages.map(p => `- ${p}`),
    '',
    'The first two files are version A (overview, then 1:1 crop); the next two are version B (overview, then 1:1 crop' +
      ' of the same region).' + (exampleImages.length ? ' The rest are approved examples, not candidates.' : ''),
  ].join('\n');
}

function appendComparison(baseDir, entry) {
  try {
    fs.mkdirSync(path.join(baseDir, 'critiques'), { recursive: true });
    fs.appendFileSync(path.join(baseDir, 'critiques', 'comparisons.jsonl'), JSON.stringify(entry) + '\n');
  } catch { /* best-effort */ }
}

/**
 * Compare candidates X and Y ({id, overview, crop, rect}). Resolves a verdict whose winner is X.id, Y.id or 'tie';
 * flaws are keyed by candidate id. Never throws.
 */
export async function compareCandidates(X, Y, { baseDir, model = 'opus', rubricText, exampleImages = [], judge = spawnJudgeText, log = () => {}, label = '' } = {}) {
  const toIds = (v) => ({
    winner: v.winner === 'A' ? X.id : v.winner === 'B' ? Y.id : 'tie',
    confidence: v.confidence, reasons: v.reasons, agreed: v.agreed,
    flaws: { [X.id]: v.flaws.A, [Y.id]: v.flaws.B },
  });
  const finish = (verdict) => {
    if (baseDir) appendComparison(baseDir, { ts: new Date().toISOString(), label, x: X.id, y: Y.id, model, ...verdict });
    return verdict;
  };
  const failed = (error) => finish({ winner: 'tie', confidence: 'low', reasons: [], flaws: { [X.id]: [], [Y.id]: [] }, agreed: false, cached: false, error });

  let hX, hY;
  try { hX = hashCandidate(X); hY = hashCandidate(Y); }
  catch (e) { return failed(`candidate image unreadable: ${e.message}`); }

  const key = pairCacheKey(hX, hY, `${rubricText}\n${exampleImages.join('\n')}`, model);
  const cachePath = baseDir ? path.join(baseDir, 'critiques', 'pair-cache', `${key}-v${PAIR_RUBRIC_VERSION}.json`) : null;
  if (cachePath && fs.existsSync(cachePath)) {
    try {
      const c = JSON.parse(fs.readFileSync(cachePath, 'utf8'));   // stored by image hash, so either order maps back
      const winner = c.winner === 'tie' ? 'tie' : c.winner === hX ? X.id : Y.id;
      log(`pair cache hit ${key}: ${winner}`);
      return finish({ winner, confidence: c.confidence, reasons: c.reasons, flaws: { [X.id]: c.flaws[hX] || [], [Y.id]: c.flaws[hY] || [] }, agreed: c.agreed, cached: true });
    } catch { /* judge again */ }
  }

  const opts = { model, maxTurns: Math.max(8, 4 + exampleImages.length + 4), log, baseDir };
  let first, second;
  const raw = [];
  try {
    log(`judging ${X.id} vs ${Y.id} (${model}, both orders)`);
    raw.push(await judge(pairPrompt(X, Y, exampleImages), rubricText, opts)); first = parsePairVerdict(raw[0]);
    raw.push(await judge(pairPrompt(Y, X, exampleImages), rubricText, opts)); second = parsePairVerdict(raw[1]);
  } catch (e) { return failed(`judge failed: ${e.message}`); }
  if (!first || !second) {
    if (baseDir) {   // keep the unreadable answers: the error alone does not say what went wrong
      try {
        const dir = path.join(baseDir, 'critiques', 'unparsed'); fs.mkdirSync(dir, { recursive: true });
        const stem = String(label || key).replace(/[^A-Za-z0-9_-]/g, '_');
        [first, second].forEach((v, i) => { if (!v) fs.writeFileSync(path.join(dir, `${stem}-${i + 1}.txt`), raw[i] ?? '(no text: spawn error or max turns)'); });
      } catch { /* diagnosis only */ }
    }
    return failed(`judge produced no parseable verdict (${[first, second].filter(Boolean).length} of 2 calls)`);
  }

  const combined = combineSwapped(first, second);
  if (cachePath) {
    try {
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      const winner = combined.winner === 'A' ? hX : combined.winner === 'B' ? hY : 'tie';
      fs.writeFileSync(cachePath, JSON.stringify({ winner, confidence: combined.confidence, reasons: combined.reasons, agreed: combined.agreed, flaws: { [hX]: combined.flaws.A, [hY]: combined.flaws.B }, model }));
    } catch { /* best-effort */ }
  }
  return finish({ ...toIds(combined), cached: false });
}

function loadRegistry() {
  try { return JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).entries || []; } catch { return []; }
}

/** A comparator bound to one run: taste, examples (by the brief's class), model and rubric resolved once. */
export function createRunComparator(brief, { baseDir, prefsDir = preferencesDir(), registry = loadRegistry(), judge = spawnJudgeText, picks = null, log = () => {} } = {}) {
  const context = critiqueContextFromBrief(brief);
  const ex = selectExamples({ dir: prefsDir, picks: picks ?? readPicks(prefsDir), approvedEntries: registry, classification: context.classification });
  const rubricText = buildCompareRubric({ taste: readTaste(prefsDir), exampleNotes: ex.notes, exampleImages: ex.images.map(i => i.path), context });
  const model = brief?.models?.critic || 'opus';
  const exampleImages = ex.images.map(i => i.path);
  return (X, Y, { label = '' } = {}) => compareCandidates(X, Y, { baseDir, model, rubricText, exampleImages, judge, log, label });
}

