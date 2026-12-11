// Reading the user's steering words (spec docs/superpowers/specs/2026-12-11-steering-design.md): a cheap model
// turns them into fixed adjustments when they fit, or says the agent is needed and why. The reading is always
// returned as a short summary so the new image's card shows how the words were taken.
import { spawnJudgeText } from './aesthetic-critic.mjs';
import { jsonBlocks } from './pairwise-critic.mjs';
import { ADJUSTMENTS, normaliseAdjustments, describe } from './steer-adjust.mjs';

const READER_RULES = `You translate an astrophotographer's request for changing a processed image into adjustments.
Answer with ONE JSON object and nothing else: {"route":"adjust"|"agent","adjustments":[...],"reason":"one line"}.
Use route "adjust" when the request is fully covered by the adjustments listed; give each as {"name":..., <parameter>: value}.
Use route "agent" (with adjustments []) when it needs anything else: local or masked changes, noise reduction, sharpening,
background or gradient work, recovering structure in one region, or anything you are unsure about.
Small words mean small values: "slightly"/"a bit" is about a quarter of the range, "more" about half.`;

/** The text sent to the reading model (pure). */
export function buildReadPrompt({ words, from, set }) {
  const live = set.candidates.filter(c => c.status === 'live');
  const adj = Object.entries(ADJUSTMENTS).map(([name, spec]) => {
    const params = Object.entries(spec).filter(([k]) => k !== 'meaning').map(([k, v]) => `${k}: ${Array.isArray(v) ? `number from ${v[0]} to ${v[1]}` : v}`);
    return `- ${name}${params.length ? ` (${params.join(', ')})` : ''}: ${spec.meaning}`;
  }).join('\n');
  return `Target: ${set.target} (${set.classification || 'unknown'}).
Images in the set (label: what it is):
${live.map(c => `- ${c.label}: ${c.how}`).join('\n')}

The user is steering from ${from.join(' and ')}. Their words: "${words}"

Adjustments available:
${adj}

Reply with the JSON object only.`;
}

/**
 * @returns {Promise<{ route, adjustments, dropped, reason, summary, raw }>} throws "could not read: ..." when the
 * answer has no usable JSON, or an adjust route has nothing valid left.
 */
export async function readSteer({ words, from, set, judge = spawnJudgeText, model = 'haiku' }) {
  const raw = await judge(buildReadPrompt({ words, from, set }), READER_RULES, { model, maxTurns: 2 });
  if (!raw) throw new Error('could not read: no answer from the reading model');
  let ans = null;
  for (const block of jsonBlocks(String(raw)).reverse()) {
    try { const j = JSON.parse(block); if (j && (j.route === 'adjust' || j.route === 'agent')) { ans = j; break; } } catch { /* next */ }
  }
  if (!ans) throw new Error(`could not read: no JSON answer (${String(raw).slice(0, 120)})`);
  const reason = String(ans.reason || '').trim();
  if (ans.route === 'agent') return { route: 'agent', adjustments: [], dropped: [], reason, summary: `agent: ${reason || 'the adjustments cannot do this'}`, raw };
  const labels = set.candidates.filter(c => c.status === 'live').map(c => c.label);
  const { applied, dropped } = normaliseAdjustments(ans.adjustments, labels);
  if (!applied.length) throw new Error(`could not read: nothing usable${dropped.length ? ` (dropped ${dropped.join(', ')})` : ''}`);
  return { route: 'adjust', adjustments: applied, dropped, reason, summary: applied.map(describe).join(', '), raw };
}
