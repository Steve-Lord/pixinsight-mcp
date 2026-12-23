// Recipe tournament (decisionMode "tournament"): config resolution, round-robin ranking of side-by-side verdicts,
// the finish-blocking rule and the crop region the critic sees at 1:1. Pure: no PixInsight, no files.
// Design: docs/superpowers/specs/2026-12-10-recipe-tournament-design.md

export const RECIPE_NAMES = Object.freeze(['seti', 'ghs3', 'mas']);
const DECISION_MODES = ['gates', 'tournament'];
const BRACKETS = Object.freeze(['between', 'bolder', 'gentler']);

export const TOURNAMENT_DEFAULTS = Object.freeze({
  recipes: RECIPE_NAMES,
  finalists: 3,
  bracket: 'between',   // 2026-12-11 (IC1396): a bolder C only pushed further; the user wanted a less extreme one
  maxFinishRejections: 2,
  maxAgentComparisons: 6,
  ghsAdaptive: true,    // 2026-12-15: ghs3 is a round of ghs-fixed / ghs-faint / ghs-body (agents/llm/ghs-adaptive.mjs)
});

const nonNegInt = (v, name) => {
  if (!Number.isInteger(v) || v < 0) throw new Error(`tournament.${name} must be a non-negative integer (got ${JSON.stringify(v)})`);
  return v;
};

/**
 * Resolve config.decisionMode / config.tournament. The tournament is the default (2026-12-22). Throws on an invalid
 * config; what the tournament does not cover runs in "gates" mode and says so: a warm start, a starless picture from colour
 * data, and the core specialist, which is an error when the config asks for the tournament by name.
 */
export function resolveDecisionMode(config, { narrowband = false, starless = false, warmStart = false, coreSpecialist = false } = {}) {
  const mode = config?.decisionMode ?? 'tournament';
  if (!DECISION_MODES.includes(mode)) throw new Error(`config.decisionMode must be one of ${DECISION_MODES.join(', ')} (got ${JSON.stringify(mode)})`);
  if (mode === 'gates') return { mode: 'gates', tournament: null, warning: null };

  const t = config.tournament || {};
  const recipes = t.recipes ?? TOURNAMENT_DEFAULTS.recipes;
  if (!Array.isArray(recipes) || recipes.length === 0) throw new Error('tournament.recipes must list at least one recipe');
  for (const r of recipes) if (!RECIPE_NAMES.includes(r)) throw new Error(`tournament.recipes: unknown recipe ${JSON.stringify(r)} (known: ${RECIPE_NAMES.join(', ')})`);
  const finalists = t.finalists ?? TOURNAMENT_DEFAULTS.finalists;
  if (finalists !== 3) throw new Error(`tournament.finalists must be 3 in this version (got ${JSON.stringify(finalists)})`);
  const bracket = t.bracket ?? TOURNAMENT_DEFAULTS.bracket;
  if (!BRACKETS.includes(bracket)) throw new Error(`tournament.bracket must be one of ${BRACKETS.join(', ')} (got ${JSON.stringify(bracket)})`);
  const ghsAdaptive = t.ghsAdaptive ?? TOURNAMENT_DEFAULTS.ghsAdaptive;
  if (typeof ghsAdaptive !== 'boolean') throw new Error(`tournament.ghsAdaptive must be true or false (got ${JSON.stringify(ghsAdaptive)})`);
  const tournament = {
    recipes: [...new Set(recipes)],
    finalists,
    bracket,
    maxFinishRejections: nonNegInt(t.maxFinishRejections ?? TOURNAMENT_DEFAULTS.maxFinishRejections, 'maxFinishRejections'),
    maxAgentComparisons: nonNegInt(t.maxAgentComparisons ?? TOURNAMENT_DEFAULTS.maxAgentComparisons, 'maxAgentComparisons'),
    ghsAdaptive,
  };

  // narrowband runs (starless deliverables with RGB stars included) are covered since 2026-12-17 (agents/llm/nb-recipes.mjs)
  const why = warmStart ? 'a warm start (--base-run)' : (starless && !narrowband) ? 'a starless deliverable' : (coreSpecialist && config?.decisionMode == null) ? '--core-specialist / --post-pass-only' : null;
  if (why) return { mode: 'gates', tournament: null, warning: `the tournament does not cover ${why}: this run decides by "gates"` };
  if (coreSpecialist) throw new Error('decisionMode "tournament" does not support --core-specialist / --post-pass-only in this version');
  return { mode: 'tournament', tournament, warning: null };
}

/**
 * Resolve the mode for a run and write it into the brief. Tournament mode sets brief.decisionMode, brief.tournament
 * and brief.gatePolicy = "defects"; gates mode (and every fallback) leaves the brief untouched.
 * Throws where resolveDecisionMode does.
 */
export function applyDecisionMode(brief, config, { warmStart = false, coreSpecialist = false } = {}) {
  const dd = brief?.dataDescription || {};
  const r = resolveDecisionMode(config, { narrowband: !!dd.narrowband, starless: !!dd.starless, warmStart, coreSpecialist });
  if (r.mode !== 'tournament') return { mode: 'gates', warning: r.warning, summary: null };
  const t = r.tournament;
  brief.decisionMode = 'tournament';
  brief.tournament = t;
  brief.gatePolicy = 'defects';
  return {
    mode: 'tournament', warning: null,
    summary: `tournament (recipes ${t.recipes.join(', ')}; ${t.finalists} finalists, ${t.bracket} bracket; the critic may reject ${t.maxFinishRejections} finishes; ${t.maxAgentComparisons} agent comparisons)`,
  };
}

/**
 * Rank candidates from pairwise verdicts: a win counts 1, a tie 0.5 to each side. Equal wins are ordered by
 * the tie-break id first, then by wins against the others in the equal group (head-to-head), then input order.
 */
export function rankRoundRobin(ids, verdicts, tieBreakId) {
  const wins = Object.fromEntries(ids.map(id => [id, 0]));
  const beat = new Map();   // "x>y" -> true
  for (const v of verdicts) {
    if (!(v.a in wins) || !(v.b in wins)) continue;
    if (v.winner === 'tie') { wins[v.a] += 0.5; wins[v.b] += 0.5; continue; }
    if (v.winner !== v.a && v.winner !== v.b) continue;
    const loser = v.winner === v.a ? v.b : v.a;
    wins[v.winner] += 1;
    beat.set(`${v.winner}>${loser}`, true);
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  const groupWins = (id) => ids.filter(o => o !== id && wins[o] === wins[id] && beat.get(`${id}>${o}`)).length;
  const ranking = [...ids].sort((x, y) =>
    (wins[y] - wins[x])
    || ((y === tieBreakId) - (x === tieBreakId))
    || (groupWins(y) - groupWins(x))
    || (order.get(x) - order.get(y)));
  return { ranking, wins, winner: ranking[0] };
}

/** The agent's finish is rejected only when the critic prefers the baseline with medium or high confidence. */
export function finishBlocked(verdict, baselineId) {
  if (!verdict || verdict.error) return false;
  return verdict.winner === baselineId && (verdict.confidence === 'medium' || verdict.confidence === 'high');
}

/** The class default recipe: the profile's stretch method (ghs2 -> ghs3, mas -> mas, anything else -> seti). */
export function defaultRecipeFor(profileStretch) {
  const m = profileStretch?.method;
  if (m === 'ghs2') return 'ghs3';
  if (m === 'mas') return 'mas';
  return 'seti';
}

/** A square crop for the 1:1 view: centred on `centre` ([x, y]) or the image centre, clamped inside the frame. */
export function centreCropRect(w, h, { size = 800, centre = null } = {}) {
  const s = Math.min(size, w, h);
  const [cx, cy] = Array.isArray(centre) && centre.length >= 2 ? centre : [w / 2, h / 2];
  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
  return { x0: clamp(cx - s / 2, w - s), y0: clamp(cy - s / 2, h - s), size: s };
}
