// The wanted results of a finished nebula, all in one place. The user's rules: only the wanted result is fixed, how strongly a step acts follows
// from the picture; and the wish is a better picture, not the same one as an earlier edit (2026-12-26). So brightness and colour of a target come
// from its own raw data (stretch-plan.mjs finishLevels, colourOf). What is fixed here is what an eye wants of any picture, and the user's own words.

import { GALAXY_COLOUR } from '../ops/galaxy-colour.mjs';
import { finishLevels, FINISHED, STEEP, STEEP_DUST, STEEP_GALAXY, vivid, LIGHT_CLEANING } from './stretch-plan.mjs';
import { FIELD_TONE } from '../ops/field-tone.mjs';

/** How far a result may be from its goal: levels as a part of the goal, colour strength, hue in degrees. dark: the darkest 2 % against the sky, at least. grain: times the goal, since a third of it always stays. */
export const TOLERANCE = Object.freeze({ level: 0.1, colour: 0.03, hue: 2, dark: 0.8, grain: 2 });

/** Finest noise of the sky, at the most: half a step of an 8-bit picture, which no eye sees as grain. */
export const GRAIN = 0.002;
/** Hydrogen no stronger than this above the sky, whatever the data say: the user turned down a Rosette as too saturated to look real. */
export const MOST_COLOUR = 0.75;
/** From this share of the body on, red is the light of the nebula, and the wish for orange-red holds. */
const HYDROGEN = 0.3;
/** So far, in degrees, hydrogen is turned from the hue its raw data show: with much blue light in it (M8) a full turn to orange-red ends in brown. */
const TURN = 12;
/**
 * sky: level of the strongest channel. hue: degrees, at least that far from crimson towards orange-red (the user's word, 2026-12-25). red, teal: strength
 * ((strongest - weakest) / strongest) and hue of two gases side by side. In a remnant they stand
 * for one whose raw data were not measured, otherwise see twoGases; in dual-band pictures colour is a choice and not in the data, `provisional` until more than one object has been judged. mix: share of Ha in the green, see mixGases.
 * levels 'reflection': dust that shines with the light of stars; every place keeps the hue of the raw data, and the wishes for brightness are its own (finishLevels).
 * A Milky Way field (`field`) gets its brightness from the linear light (field-tone.mjs), not from levels of dust; later steps only hold ground, top and clouds. detail: how much more contrast the larger detail gets. haze: part of the wide haze between
 * its clouds that is taken back (lessHaze). strength: how many times as strong as an eye sees it the gold shows that all its clouds share, apart: the same for what sets one cloud apart from another, stars: the same for its stars. All chosen by eye on Cygnus,
 * Aquila and Sagittarius together. How strongly a step may work at a place is in the maps of its run (field-clear.mjs), and its colours come from there (field-colour.mjs).
 * A star cluster has an even sky with a little of its own fine grain (`grain`), and stars with more room than over a nebula: `part` and `few` as in star-curve.mjs, chosen by eye on the Double Cluster (with those of the nebulae its stars were few and
 * small, with a higher `part` alone soft and grey in the middle). That stars take no more than their usual share of the sky, the faint ones held back everywhere alike, lets the cluster stand out; held back only outside the cluster they left a cut-out shape.
 * A galaxy has a wish for its colours only. Its brightness comes from its stretch and the tested steps (fixed-finish.mjs): levels worked out like those of a nebula made fog of M33's outer disc (2026-12-27).
 */
export const GOALS = Object.freeze({
  emission: { sky: 0.07, grain: GRAIN, hue: 5 },
  remnant: { sky: 0.058, grain: GRAIN, red: { strength: 0.58, hue: 6 }, teal: { strength: 0.47, hue: 176 } },
  hoo: { sky: 0.07, grain: GRAIN, mix: 0.3, provisional: true },
  hooRemnant: { sky: 0.058, grain: GRAIN, red: { strength: 0.59, hue: 6 }, teal: { strength: 0.47, hue: 178 }, provisional: true },
  galaxy: { galaxy: true, strength: GALAXY_COLOUR.strength },
  reflection: { sky: 0.07, grain: GRAIN, levels: 'reflection' },
  milkyWay: { sky: 0.07, grain: GRAIN, levels: 'reflection', field: true, detail: 0.6, haze: 0.45, strength: 0.9, apart: 2.6, stars: 1.5, part: 0.03, few: 0.0003, everywhere: 0.04 },
  cluster: { cluster: true, sky: 0.075, grain: 0.004, stars: 1.5, part: 0.05, few: 0.003 },
});

/** Which kind of finish a target gets: a key of GOALS, or null for kinds these steps are not made for. */
export function kindOf(brief) {
  const cls = String(brief?.target?.classification || ''), { narrowband, workflow } = brief?.dataDescription || {}, nebula = { emission_nebula: 'emission', supernova_remnant: 'remnant' }[cls], light = cls.startsWith('galaxy') ? 'galaxy' : cls === 'reflection_nebula' ? 'reflection' : null;
  if (cls === 'milky_way') return brief._milkyWay && !narrowband ? 'milkyWay' : null;   // the catalogue took its skyglow off (run/gradient.mjs)
  if (cls.startsWith('star_cluster')) return narrowband ? null : 'cluster';
  if (narrowband) return workflow === 'HOO' && nebula ? { emission: 'hoo', remnant: 'hooRemnant' }[nebula] : null;
  return light ?? nebula ?? null;
}

const scenesOf = brief => Object.values(brief?._tournament?.scenes || {});
/** From here on the core of a galaxy stands so many times higher above the sky than its bright disc that the bold stretch drowns the disc in it, and the others press the core flat (M31 5.2 to 5.8, M33 1.9 to 2.7). */
const CORE_FAR = 3;
export const coreFar = brief => { const s = scenesOf(brief).find(x => x.parts); return !!s && s.parts[3] - s.sky > CORE_FAR * (s.parts[2] - s.sky); };
/** Glowing hydrogen in a Milky Way field looks as in a picture of a nebula: as vivid as its raw data say, and orange-red. */
export const HYDROGEN_IN_FIELD = Object.freeze({ hue: GOALS.emission.hue, as: s => Math.min(MOST_COLOUR, vivid(s)) });
/** Red and teal of a remnant in true colour, each as strong as the raw data show it, made vivid. Raw strengths are taken above the sky; settleTwoColours measures with the sky in it, so they are put at the level of the glowing parts. */
function twoGases(g, scene) {
  const l = finishLevels(scene, 'ghs-middle', g, { proportional: true }), seen = 1 - g.sky / ((l.middle + l.bright) / 2), as = c => Math.min(MOST_COLOUR, vivid(c.strength)) * seen, { red, teal } = scene.colour;
  return { ...g, red: red ? { strength: as(red), hue: Math.min(g.red.hue, red.hue + TURN) } : g.red, teal: teal ? { strength: as(teal), hue: Math.min(180, Math.max(g.teal.hue, (teal.hue + 360) % 360)) } : g.teal };
}
/** The goals for a target; null where there are none. colour: strength over the whole body as the raw data show it, made vivid, blue and dust as well as hydrogen; that of a reflection nebula stays as it is, the light of its stars (made vivid, the Pleiades went from blue to electric blue, 2026-12-27); green: how much of it may stand above red and blue (hydrogen-colour.mjs); hue: null where red is not the main light (M42: its pink has blue light in it and stays); null when they were not measured, and then the picture keeps its own. */
export function goalsFor(brief) {
  const g = GOALS[kindOf(brief)]; if (!g) return null; const scene = scenesOf(brief).find(s => s.colour?.all), own = scene?.colour; if (g.mix || g.galaxy || g.field || g.cluster) return { ...g }; if (g.red) return own ? twoGases(g, scene) : { ...g };
  const green = g.levels ? { green: 'own' } : {};
  return { ...g, ...green, hue: g.levels ? null : !own ? g.hue : own.red?.share >= HYDROGEN ? Math.min(g.hue, (own.red.hue ?? g.hue) + TURN) : null, colour: !own ? null : g.levels ? own.all.strength : vivid(own.all.strength) * Math.min(1, MOST_COLOUR / vivid(own.red?.strength ?? 0.01)), raw: own?.all.strength ?? null };
}

/**
 * The levels settle_tone aims at, from the raw data the preparation measured (`brief._tournament.scenes`). Of a narrowband picture every channel
 * has its own, and the fuller one counts, part by part. `open`: wide bright dust, whose curve has to reach its real top (tone.mjs). Without them only the sky moves and what is too bright: { sky, brightest, noLift }.
 */
export function wantedLevels(brief, look = 'ghs-middle') {
  const g = goalsFor(brief), scenes = scenesOf(brief); if (!g || g.galaxy || g.cluster) return null;
  if (g.field) return { sky: g.sky, brightest: FINISHED['ghs-middle'].brightest, noLift: true, cloud: scenes.find(s => s.clouds)?.clouds[look] ?? FIELD_TONE.bright[look] ?? FIELD_TONE.bright['ghs-middle'] };
  if (!scenes.length) return { sky: g.sky, brightest: (FINISHED[look] || FINISHED['ghs-middle']).brightest, noLift: true };
  const all = scenes.map(s => finishLevels(s, look, g, { proportional: brief.target.classification === 'supernova_remnant' })); return { ...Object.fromEntries(['sky', 'faint', 'middle', 'bright', 'glow', 'brightest', 'area', 'body', 'clear', 'clearMiddle'].map(k => [k, Math.max(...all.map(l => l[k]))])), ...(g.levels === 'reflection' && { open: true }) };
}

/** The most the larger detail may gain. More than this lights the core of M42 up; at 0.8 its threads ran together. */
export const MOST_DETAIL = 1.2;
/** How much more contrast the larger detail needs: what the curve from raw light to picture took from it (finishLevels power), 40 % to MOST_DETAIL. */
export function detailWanted(brief, look = 'ghs-middle') { const g = goalsFor(brief); if (g?.detail) return g.detail; const powers = g && !g.galaxy && !g.cluster ? scenesOf(brief).map(s => finishLevels(s, look, g).power) : []; return powers.length ? Math.min(MOST_DETAIL, Math.max(0.4, 1 / Math.min(...powers) - 1)) : 0.4; }

/** Does a separate Ha master go into the linear picture, before the stretch? For hydrogen nebulae and remnants in colour; a galaxy gets its Ha laid over the finished picture. */
export const haComesFirst = brief => ['emission', 'remnant'].includes(kindOf(brief));
/** What the stretch of a reflection nebula aims at: the levels its finish wants, as (scene, look) => levels; null for the rest, planned by goalOf. The tone step may not lift faint dust far, so what the stretch leaves thin stays thin (M45, 2026-12-27). */
export const stretchGoalsFor = brief => { const g = goalsFor(brief); return !g?.levels ? null : (scene, look) => { const { sky, faint, middle, bright, brightest } = finishLevels(scene, look, g); return { sky, faint, middle, bright, brightest }; }; };
/** The noise reduction before the stretch (LIGHT_CLEANING); undefined = the usual one. */
export const cleaningFor = brief => (goalsFor(brief)?.levels === 'reflection' ? LIGHT_CLEANING : undefined);
/** How steeply the stretch may climb: a limit each for hydrogen nebulae and remnants, for galaxies and for reflection nebulae. Star fields and the rest are planned as before. */
export const steepestFor = brief => { const g = goalsFor(brief); return !g || g.cluster ? null : g.levels === 'reflection' ? STEEP_DUST : g.levels ? null : g.galaxy ? STEEP_GALAXY : STEEP; };
