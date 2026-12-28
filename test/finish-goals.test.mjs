// The wanted results of finished nebulae (agents/llm/finish-goals.mjs): wishes in one place, the rest from the raw data of the target.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleaningFor, detailWanted, stretchGoalsFor, GOALS, goalsFor, GRAIN, haComesFirst, kindOf, MOST_COLOUR, MOST_DETAIL, steepestFor, wantedLevels } from '../agents/llm/finish-goals.mjs';
import { goalOf, sameLevels } from '../agents/llm/stretch-plan.mjs';

const brief = (classification, data = {}) => ({ target: { classification }, dataDescription: data }), HOO = { workflow: 'HOO', narrowband: true }, SHO = { workflow: 'SHO', narrowband: true };

test('the kind of a target decides which goals it has; kinds the steps are not made for have none', () => {
  assert.deepEqual([brief('emission_nebula'), brief('emission_nebula', { workflow: 'HaRGB', channels: { Ha: true } }), brief('supernova_remnant'), brief('emission_nebula', HOO), brief('supernova_remnant', HOO), brief('galaxy_spiral'), brief('galaxy_cluster')].map(kindOf), ['emission', 'emission', 'remnant', 'hoo', 'hooRemnant', 'galaxy', 'galaxy']);
  for (const b of [brief('emission_nebula', SHO), brief('supernova_remnant', SHO), brief('reflection_nebula', HOO), brief('star_cluster', HOO), brief('planetary_nebula'), brief('galaxy_spiral', HOO), {}]) assert.equal(kindOf(b), null);
  assert.deepEqual(goalsFor(brief('emission_nebula', HOO)), { ...GOALS.hoo }, 'one mix of the two gases, nothing measured'); assert.equal(kindOf(brief('reflection_nebula')), 'reflection'); assert.equal(goalsFor(brief('planetary_nebula')), null); assert.equal(kindOf(brief('star_cluster')), 'cluster');
});

const seen = (red, all, share = 0.9) => ({ _tournament: { scenes: { rgb: { sky: 0.001, sigma: 1e-5, area: 0.5, parts: [0.0015, 0.003, 0.007, 0.01], colour: { all: { strength: all }, red: red == null ? null : { strength: red, share }, teal: null } } } } });

test('sky, grain and hue are wishes; brightness is in no list, it comes from the raw data', () => {
  for (const [kind, g] of Object.entries(GOALS).filter(([k]) => k !== 'galaxy')) { assert.ok(g.sky > 0.04 && g.sky < 0.09, kind); assert.equal(g.grain, kind === 'cluster' ? 0.004 : GRAIN, 'the grain of a cluster is what is left of its own'); for (const k of ['bright', 'brightest', 'looks', 'colour']) assert.equal(g[k], undefined, `${kind} ${k}`); assert.equal(kind.endsWith('emnant'), !!(g.red && g.teal), kind); assert.equal(kind === 'hoo', !!g.mix, kind); }
  assert.deepEqual(Object.entries(GOALS).filter(([, g]) => g.provisional).map(([k]) => k), ['hoo', 'hooRemnant'], 'dual-band colours rest on one object each');
});

test('the wanted colour follows from the raw data: pale stays paler than strong, weak colours gain most, none passes the limit of what looks real', () => {
  const at = (red, all, share) => goalsFor({ ...brief('emission_nebula'), ...seen(red, all, share) }), pale = at(0.33, 0.3, 0.05), mixed = at(0.62, 0.55), strong = at(0.62, 0.62), most = at(0.9, 0.88);
  assert.ok(pale.colour < mixed.colour && mixed.colour < strong.colour && strong.colour <= most.colour); assert.ok(pale.colour / 0.3 > strong.colour / 0.62, 'weak ones gain most'); assert.ok(strong.colour > 0.62); assert.ok(most.colour <= MOST_COLOUR);
  assert.equal(strong.hue, GOALS.emission.hue, 'orange-red, not crimson'); assert.equal(pale.hue, null, 'where red is not the main light its hue stays: the pink of M42'); assert.equal(at(null, 0.4).hue, null);
  const blind = goalsFor(brief('emission_nebula')); assert.equal(blind.colour, null, 'without raw data the picture keeps its own'); assert.equal(blind.hue, 5);
});

// M8, 2026-12-26: its red has much blue light in it (hue -23 in the raw data); turned all the way to orange-red it became brown.
test('hydrogen is turned towards orange-red, but never far from what its raw data show', () => {
  const at = raw => goalsFor({ ...brief('emission_nebula'), _tournament: { scenes: { rgb: { colour: { all: { strength: 0.6 }, red: { strength: 0.6, share: 0.9, hue: raw }, teal: null } } } } }).hue; for (const raw of [11, 0, -5]) assert.equal(at(raw), GOALS.emission.hue, `${raw}`); assert.ok(at(-23) > -23 && at(-23) <= -8, `${at(-23)}`);
});

test('red and teal of a remnant follow from its raw data too, each on its own; real teal keeps its hue', () => {
  const at = (red, teal, hue = 168) => goalsFor({ ...brief('supernova_remnant'), _tournament: { scenes: { rgb: { sky: 0.001, sigma: 1e-5, uneven: 1e-6, area: 0.2, parts: [0.0012, 0.0016, 0.003, 0.005], at: [0.001, 0.0012, 0.0016, 0.003, 0.005], colour: { all: { strength: 0.47 }, red: { strength: red, share: 0.79, hue: 4 }, teal: teal && { strength: teal, share: 0.07, hue } } } } } });
  const east = at(0.54, 0.35), pale = at(0.4, 0.25); assert.ok(east.red.strength > 0.54 && east.red.strength < 0.64, `${east.red.strength}`); assert.ok(east.teal.strength > 0.42 && east.teal.strength < 0.52, `${east.teal.strength}`);
  assert.ok(pale.red.strength < east.red.strength - 0.05 && pale.teal.strength < east.teal.strength - 0.05); assert.equal(at(0.54, 0.35, -178).teal.hue, 180); assert.equal(east.teal.hue, GOALS.remnant.teal.hue); assert.deepEqual(at(0.54, null).teal, GOALS.remnant.teal);
  assert.deepEqual(goalsFor(brief('supernova_remnant')).red, GOALS.remnant.red, 'without raw data the wish stands'); assert.equal(goalsFor({ ...brief('supernova_remnant'), _tournament: { scenes: { rgb: { colour: { all: null, red: null, teal: null } } } } }).red, GOALS.remnant.red);
});

test('larger detail gets back what the curve took from it', () => {
  const at = parts => detailWanted({ ...brief('emission_nebula'), _tournament: { scenes: { rgb: { sky: 0.001, sigma: 1e-6, area: 0.5, parts } } } }), shell = at([0.0018, 0.0039, 0.0081, 0.011]), core = at([0.00101, 0.00106, 0.002, 0.011]);
  assert.equal(shell, 0.4); assert.ok(core > 1 && core <= MOST_DETAIL, `${core}`); assert.equal(at([0.001001, 0.001004, 0.00103, 0.011]), MOST_DETAIL); assert.equal(MOST_DETAIL, 1.2); assert.equal(detailWanted(brief('emission_nebula')), 0.4); assert.equal(detailWanted(brief('star_cluster')), 0.4);
});

// ---- Galaxies and reflection nebulae. The raw facts are those of real runs.
const M33 = { sky: 0.00096056, sigma: 5.9371e-5, uneven: 1.2866e-5, area: 0.1606, parts: [0.0010388, 0.0011568, 0.0022079, 0.0033907], colour: { all: { strength: 0.0629, hue: -142.5, share: 1 }, red: null, teal: { strength: 0.195, hue: -148, share: 0.028 } } };
const M31 = { sky: 0.002033, sigma: 1.3615e-4, uneven: 2.8197e-5, area: 0.54443, parts: [0.0022954, 0.0029427, 0.0061944, 0.023594], colour: { all: { strength: 0.2238, hue: 37, share: 1 }, red: { strength: 0.2629, hue: 35, share: 0.147 }, teal: null } };
const M45 = { sky: 0.0020326, sigma: 1.0918e-4, uneven: 2.8509e-5, area: 0.45654, parts: [0.0021446, 0.0022966, 0.0030137, 0.0038861], colour: { all: { strength: 0.5837, hue: -150, share: 1 }, red: null, teal: { strength: 0.5856, hue: -150, share: 0.994 } } };
const run = (classification, scene) => ({ ...brief(classification), _tournament: { scenes: { rgb: scene } } }), about = (is, wanted, by, what = '') => assert.ok(Math.abs(is - wanted) <= by, `${what} ${is}, wanted ${wanted}`);

// 2026-12-27: M33 with levels worked out like those of a nebula got a foggy outer disc, and the user preferred the picture they had. So a galaxy has a wish for its colours only.
test('a galaxy: its colours have a goal, its brightness comes from the stretch and the tested steps, planned as before but for a limit on how steep it gets', () => {
  const b = run('galaxy_spiral', M33); assert.deepEqual(goalsFor(b), { galaxy: true, strength: 0.32 }); assert.deepEqual(goalsFor(brief('galaxy_spiral')), goalsFor(b), 'the same wish for all');
  for (const x of [b, run('galaxy_spiral', M31), brief('galaxy_edge_on')]) { assert.equal(wantedLevels(x), null); assert.equal(stretchGoalsFor(x), null); assert.equal(steepestFor(x), 1.5); assert.equal(cleaningFor(x), undefined); assert.equal(haComesFirst(x), false); assert.equal(detailWanted(x), 0.4); }
});

test('a reflection nebula: levels of a nebula, its wide faint dust further up, half way from where the stretch alone would put it', () => {
  const l = wantedLevels(run('reflection_nebula', M45)), as = wantedLevels(run('emission_nebula', M45)), old = goalOf(M45, 'ghs-middle', { nebula: true }); about(l.brightest, 0.86, 1e-9); about(l.bright, 0.577, 0.005); about(l.middle, 0.239, 0.005); about(l.faint, 0.133, 0.005);
  assert.ok(old.middle < 0.16 && l.middle > old.middle + 0.05, 'fuller than before'); assert.ok(l.middle < 0.27, 'all the way it became a flat plateau with a hard edge'); assert.ok(as.middle < 0.17, 'the same data as an emission nebula, unchanged'); assert.ok(l.faint > as.faint);
  assert.ok(detailWanted(run('reflection_nebula', M45)) < 0.5, 'no more detail than this gentler curve took'); const looks = ['ghs-calm', 'ghs-middle', 'ghs-bold'].map(k => wantedLevels(run('reflection_nebula', M45), k)); assert.ok(!sameLevels(looks[0], looks[1]) && !sameLevels(looks[1], looks[2]), 'three pictures to choose from');
  const at = uneven => wantedLevels(run('reflection_nebula', { ...M45, uneven })).middle; assert.ok(at(2.8509e-5) > at(1e-3) + 0.02, 'only as far as it is clear of the unevenness of the sky');
});

test('a reflection nebula is stretched to the levels its finish wants; other kinds are planned as before', () => {
  const b = run('reflection_nebula', M45), f = stretchGoalsFor(b), w = wantedLevels(b, 'ghs-bold'), g = f(M45, 'ghs-bold'); assert.deepEqual(Object.keys(g), ['sky', 'faint', 'middle', 'bright', 'brightest']); for (const k of Object.keys(g)) about(g[k], w[k], 1e-9); for (const c of ['emission_nebula', 'star_cluster']) assert.equal(stretchGoalsFor(brief(c)), null, c);
  assert.ok(cleaningFor(b)); assert.equal(steepestFor(b), 1); assert.equal(steepestFor(brief('star_cluster')), null); assert.ok(steepestFor(brief('emission_nebula')) > 0); assert.equal(haComesFirst(b), false);
});

test('the light of the stars on dust keeps the hue and the strength of the raw data; without them only sky and top are set', () => {
  const b = goalsFor(run('reflection_nebula', M45)); assert.equal(b.hue, null); assert.equal(b.colour, M45.colour.all.strength, 'as strong as the raw data have it'); assert.equal(b.green, 'own'); assert.equal(goalsFor(run('emission_nebula', M31)).green, undefined);
  assert.deepEqual(wantedLevels(brief('reflection_nebula')), { sky: 0.07, brightest: 0.86, noLift: true });
});
