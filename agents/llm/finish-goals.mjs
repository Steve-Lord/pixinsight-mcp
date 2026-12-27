// The wanted results of a finished nebula, all in one place. The user's rule: only the wanted result is fixed, how strongly a step acts
// follows from the picture. Every goal is read from pictures the user approved or kept, with their stars taken off
// (scripts/finish-levels.mjs, table in docs/superpowers/specs/2026-12-26-measured-finish-design.md), and holds for a kind of target, never for one.

import { finishLevels } from './stretch-plan.mjs';

/** How far a result may be from its goal: levels as a part of the goal, colour strength, hue in degrees. dark: the darkest 2 % against the sky, at least. */
export const TOLERANCE = Object.freeze({ level: 0.1, colour: 0.03, hue: 2, dark: 0.8 });

const looks = (calm, middle, bold) => ({ 'ghs-calm': level(calm), 'ghs-middle': level(middle), 'ghs-bold': level(bold) }), level = ([bright, brightest]) => ({ bright, brightest });
/**
 * sky, bright and brightest (95 and 99.5 % of the object): levels of the strongest channel. How full the body in between is follows from
 * the raw data (stretch-plan.mjs goalOf). grain: finest noise of the sky, at the most. colour, hue: strength ((strongest - weakest) / strongest) and
 * hue in degrees of the hydrogen in the body of the nebula (the nine that are mostly hydrogen: 0.52 to 0.63); for two gases red and teal apart. The middle look is the median, calm and bold the quarters.
 */
export const GOALS = Object.freeze({
  emission: { sky: 0.07, looks: looks([0.555, 0.84], [0.645, 0.855], [0.715, 0.875]), grain: 0.001, colour: 0.55, hue: 5, from: 'the 11 nebulae of export2, 2026-12-26' },
  remnant: { sky: 0.058, looks: looks([0.47, 0.76], [0.54, 0.8], [0.6, 0.82]), grain: 0.005, red: { strength: 0.58, hue: 6 }, teal: { strength: 0.47, hue: 176 }, from: 'both Veils of export2 and the Eastern Veil of 2026-12-25' },
  hoo: { sky: 0.075, looks: looks([0.475, 0.565], [0.59, 0.69], [0.63, 0.72]), grain: 0.004, red: { strength: 0.66, hue: 14 }, teal: { strength: 0.2, hue: 198 }, provisional: true, from: 'three kept versions of the Rosette in HOO (04bd553a A and C, the blend of 2026-12-09)' },
  hooRemnant: { sky: 0.058, looks: looks([0.43, 0.52], [0.535, 0.66], [0.61, 0.745]), grain: 0.003, red: { strength: 0.59, hue: 6 }, teal: { strength: 0.47, hue: 178 }, provisional: true, from: 'the dual-band Eastern Veil (93d47c93 A, B and C)' },
});

/** Which kind of finish a target gets: a key of GOALS, 'galaxy', or null where no approved picture says how it should look. */
export function kindOf(brief) {
  const cls = String(brief?.target?.classification || ''), { narrowband, workflow } = brief?.dataDescription || {}, nebula = { emission_nebula: 'emission', supernova_remnant: 'remnant' }[cls];
  if (narrowband) return workflow === 'HOO' && nebula ? { emission: 'hoo', remnant: 'hooRemnant' }[nebula] : null;
  return cls.startsWith('galaxy') ? 'galaxy' : nebula ?? null;
}

/** The goals for a target after one of the three looks; after any other stretch those of the middle one. Null where there are none. */
export function goalsFor(brief, look = 'ghs-middle') {
  const g = GOALS[kindOf(brief)]; if (!g) return null; const { looks: all, from, ...rest } = g; return { ...rest, ...(all[look] || all['ghs-middle']) };
}

/**
 * The levels settle_tone aims at: the goals of the look, the body from the raw data the preparation measured (`brief._tournament.scenes`). Of a narrowband
 * picture every channel has its own, and the fuller one counts, part by part. Without them only the sky moves and what is too bright: { sky, brightest, noLift }.
 */
export function wantedLevels(brief, look = 'ghs-middle') {
  const g = goalsFor(brief, look), scenes = Object.values(brief?._tournament?.scenes || {}); if (!g) return null; if (!scenes.length) return { sky: g.sky, brightest: g.brightest, noLift: true };
  const all = scenes.map(s => finishLevels(s, look, g, { proportional: brief.target.classification === 'supernova_remnant' })); return Object.fromEntries(Object.keys(all[0]).map(k => [k, Math.max(...all.map(l => l[k]))]));
}

/** Does a separate Ha master go into the linear picture, before the stretch? For hydrogen nebulae and remnants in colour; a galaxy gets its Ha laid over the finished picture. */
export const haComesFirst = brief => ['emission', 'remnant'].includes(kindOf(brief));
