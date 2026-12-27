// The wanted results of finished nebulae (agents/llm/finish-goals.mjs): wishes in one place, the rest from the raw data of the target.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detailWanted, stretchGoalsFor, GOALS, goalsFor, GRAIN, haComesFirst, kindOf, MOST_COLOUR, MOST_DETAIL, steepestFor, wantedLevels } from '../agents/llm/finish-goals.mjs';
import { sameLevels } from '../agents/llm/stretch-plan.mjs';

const brief = (classification, data = {}) => ({ target: { classification }, dataDescription: data }), HOO = { workflow: 'HOO', narrowband: true }, SHO = { workflow: 'SHO', narrowband: true };

test('the kind of a target decides which goals it has; kinds the steps are not made for have none', () => {
  assert.deepEqual([brief('emission_nebula'), brief('emission_nebula', { workflow: 'HaRGB', channels: { Ha: true } }), brief('supernova_remnant'), brief('emission_nebula', HOO), brief('supernova_remnant', HOO), brief('galaxy_spiral'), brief('galaxy_cluster')].map(kindOf), ['emission', 'emission', 'remnant', 'hoo', 'hooRemnant', 'galaxy', 'galaxy']);
  for (const b of [brief('emission_nebula', SHO), brief('supernova_remnant', SHO), brief('reflection_nebula', HOO), brief('star_cluster'), brief('planetary_nebula'), brief('galaxy_spiral', HOO), {}]) assert.equal(kindOf(b), null);
  assert.deepEqual(goalsFor(brief('emission_nebula', HOO)), { ...GOALS.hoo }, 'one mix of the two gases, nothing measured'); assert.equal(kindOf(brief('reflection_nebula')), 'reflection'); assert.equal(goalsFor(brief('star_cluster')), null);
});

const seen = (red, all, share = 0.9) => ({ _tournament: { scenes: { rgb: { sky: 0.001, sigma: 1e-5, area: 0.5, parts: [0.0015, 0.003, 0.007, 0.01], colour: { all: { strength: all }, red: red == null ? null : { strength: red, share }, teal: null } } } } });

test('sky, grain and hue are wishes; brightness is in no list, it comes from the raw data', () => {
  for (const [kind, g] of Object.entries(GOALS)) { assert.ok(g.sky > 0.04 && g.sky < 0.09, kind); assert.equal(g.grain, GRAIN); for (const k of ['bright', 'brightest', 'looks', 'colour']) assert.equal(g[k], undefined, `${kind} ${k}`); assert.equal(kind.endsWith('emnant'), !!(g.red && g.teal), kind); assert.equal(kind === 'hoo', !!g.mix, kind); }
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

// ---- Galaxies and reflection nebulae (2026-12-27). The raw facts are those of real runs.
const M33 = { sky: 0.00096056, sigma: 5.9371e-5, uneven: 1.2866e-5, area: 0.1606, parts: [0.0010388, 0.0011568, 0.0022079, 0.0033907], colour: { all: { strength: 0.0629, hue: -142.5, share: 1 }, red: null, teal: { strength: 0.195, hue: -148, share: 0.028 } } };
const M31 = { sky: 0.002033, sigma: 1.3615e-4, uneven: 2.8197e-5, area: 0.54443, parts: [0.0022954, 0.0029427, 0.0061944, 0.023594], colour: { all: { strength: 0.2238, hue: 37, share: 1 }, red: { strength: 0.2629, hue: 35, share: 0.147 }, teal: null } };
const M45 = { sky: 0.0020326, sigma: 1.0918e-4, uneven: 2.8509e-5, area: 0.45654, parts: [0.0021446, 0.0022966, 0.0030137, 0.0038861], colour: { all: { strength: 0.5837, hue: -150, share: 1 }, red: null, teal: { strength: 0.5856, hue: -150, share: 0.994 } } };
const run = (classification, scene) => ({ ...brief(classification), _tournament: { scenes: { rgb: scene } } }), about = (is, wanted, by, what = '') => assert.ok(Math.abs(is - wanted) <= by, `${what} ${is}, wanted ${wanted}`);

test('a galaxy: a full disc, a core below white, the middle a quarter of the way up', () => {
  const m33 = wantedLevels(run('galaxy_spiral', M33)), m31 = wantedLevels(run('galaxy_spiral', M31)); for (const l of [m33, m31]) { about(l.sky, 0.07, 1e-9); about(l.brightest, 0.92, 1e-9); about(l.middle, 0.28, 0.02, 'middle'); assert.ok(l.faint > l.sky + 0.02 && l.faint < l.middle); }
  about(m33.bright, 0.77, 0.01, 'M33, as in the picture the user chose'); about(m31.bright, 0.63, 0.01, 'M31: its core outshines the disc far more'); about(m33.glow, 0.77, 0.01, 'what the stretch has already may stay up to the wish'); assert.equal(m33.peak, true); assert.ok(!('peak' in wantedLevels(run('emission_nebula', M31))));
  const calm = wantedLevels(run('galaxy_spiral', M33), 'ghs-calm'), bold = wantedLevels(run('galaxy_spiral', M33), 'ghs-bold'); about(calm.bright, 0.70, 0.01); about(calm.brightest, 0.88, 1e-9); about(bold.bright, 0.83, 0.01); about(bold.brightest, 0.94, 1e-9); assert.ok(!sameLevels(calm, m33) && !sameLevels(m33, bold), `three pictures to choose from: ${[calm, m33, bold].map(l => l.middle.toFixed(3))}`); assert.ok(calm.middle < m33.middle && m33.middle < bold.middle);
});

test('its outer light is lifted as far as it is clear of the unevenness of the sky, however faint against the noise', () => {
  const at = uneven => wantedLevels(run('galaxy_spiral', { ...M33, uneven })), clear = at(1.2866e-5), patchy = at(1e-3); assert.ok(clear.middle > patchy.middle + 0.05, `${clear.middle} ${patchy.middle}`); assert.ok(clear.faint > patchy.faint); about(clear.bright, patchy.bright, 1e-9, 'bright parts are clear anyway');
});

test('a reflection nebula: levels of a nebula, its wide faint dust further up', () => {
  const l = wantedLevels(run('reflection_nebula', M45)), as = wantedLevels(run('emission_nebula', M45)); about(l.bright, 0.61, 0.01); about(l.brightest, 0.86, 1e-9); assert.ok(l.middle > 0.25 && l.middle <= 0.33, `${l.middle}`); assert.ok(as.middle < 0.17, 'the same data as an emission nebula, unchanged'); assert.ok(l.faint > as.faint);
});

test('galaxies and reflection nebulae are stretched to the levels their finish wants; other kinds are planned as before', () => {
  for (const [c, raw] of [['galaxy_spiral', M33], ['reflection_nebula', M45]]) { const b = run(c, raw), f = stretchGoalsFor(b), w = wantedLevels(b, 'ghs-bold'), g = f(raw, 'ghs-bold'); assert.deepEqual(Object.keys(g), ['sky', 'faint', 'middle', 'bright', 'brightest']); for (const k of Object.keys(g)) about(g[k], w[k], 1e-9); } for (const c of ['emission_nebula', 'star_cluster']) assert.equal(stretchGoalsFor(brief(c)), null, c);
});

test('colour of galaxies and reflection nebulae: their own, no wish for a hue; the light of the stars on dust is not made stronger; a galaxy without green, a reflection nebula with its own', () => {
  const g = goalsFor(run('galaxy_spiral', M31)), p = goalsFor(run('galaxy_spiral', M33)), b = goalsFor(run('reflection_nebula', M45)); for (const x of [g, p, b]) assert.equal(x.hue, null); for (const x of [g, p]) { assert.equal(x.colour, null); assert.equal(x.own, null, 'raw data from before the own colour was measured: the picture keeps its colours'); } const own = goalsFor(run('galaxy_spiral', { ...M31, colour: { ...M31.colour, own: { tint: [-0.09, -0.26], spread: 0.06, part: 0.2 } } })); assert.equal(own.own.part, 0.2); assert.ok(Math.abs(own.own.tint[1] + 0.25) < 0.02 && own.own.spread > 0.15 && own.own.spread < 0.18, JSON.stringify(own.own)); assert.equal(own.raw.spread, 0.06); assert.equal(b.colour, M45.colour.all.strength, 'as strong as the raw data have it');
  assert.deepEqual([g.green, p.green], [0, 0], 'no star shines green'); assert.equal(b.green, 'own'); assert.equal(goalsFor(run('emission_nebula', M31)).green, undefined);
});

test('without raw data only sky and top are set, and the stretch of both kinds is planned as before', () => {
  assert.deepEqual(wantedLevels(brief('galaxy_spiral')), { sky: 0.07, brightest: 0.92, noLift: true, peak: true }); assert.deepEqual(wantedLevels(brief('reflection_nebula')), { sky: 0.07, brightest: 0.86, noLift: true });
  for (const c of ['galaxy_spiral', 'galaxy_edge_on', 'reflection_nebula', 'star_cluster']) { assert.equal(steepestFor(brief(c)), null, c); assert.equal(haComesFirst(brief(c)), false, c); } assert.ok(steepestFor(brief('emission_nebula')) > 0);
});
