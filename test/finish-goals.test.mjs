// The wanted results of finished nebulae (agents/llm/finish-goals.mjs): one place, from pictures the user approved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GOALS, goalsFor, kindOf } from '../agents/llm/finish-goals.mjs';
import { LOOKS } from '../agents/llm/stretch-plan.mjs';
import { pictureFault } from '../agents/ops/picture-levels.mjs';

const brief = (classification, data = {}) => ({ target: { classification }, dataDescription: data }), HOO = { workflow: 'HOO', narrowband: true }, SHO = { workflow: 'SHO', narrowband: true };

test('the kind of a target decides which goals it has; kinds without approved pictures have none', () => {
  assert.deepEqual([brief('emission_nebula'), brief('emission_nebula', { workflow: 'HaRGB', channels: { Ha: true } }), brief('supernova_remnant'), brief('emission_nebula', HOO), brief('supernova_remnant', HOO), brief('galaxy_spiral'), brief('galaxy_cluster')].map(kindOf), ['emission', 'emission', 'remnant', 'hoo', 'hooRemnant', 'galaxy', 'galaxy']);
  for (const b of [brief('emission_nebula', SHO), brief('supernova_remnant', SHO), brief('reflection_nebula'), brief('star_cluster'), brief('planetary_nebula'), brief('galaxy_spiral', HOO), {}]) assert.equal(kindOf(b), null);
  assert.equal(goalsFor(brief('galaxy_spiral')), null, 'galaxies keep their list'); assert.equal(goalsFor(brief('star_cluster')), null);
});

test('every kind has every goal, for each of the three looks, and none of them is a fault', () => {
  for (const [kind, g] of Object.entries(GOALS)) {
    assert.ok(g.from.length > 10, `${kind} says which pictures it comes from`); const two = kind !== 'emission'; assert.equal(two, !!(g.red && g.teal), kind); assert.equal(two, g.colour == null, kind); let last = { bright: 0, brightest: 0 };
    for (const look of LOOKS) { const l = g.looks[look]; assert.ok(l.bright > last.bright && l.brightest >= last.brightest && l.brightest > l.bright, `${kind} ${look}`); last = l; assert.equal(pictureFault({ sky: g.sky, dark: 0.9, white: 0, ...l }, { nebula: true }), null, `${kind} ${look}`); }
  }
  assert.deepEqual(Object.entries(GOALS).filter(([, g]) => g.provisional).map(([k]) => k), ['hoo', 'hooRemnant'], 'dual-band goals rest on two objects');
});

test('the goals of one look, ready for the steps; a stretch that is no look gets the middle one', () => {
  const m = goalsFor(brief('emission_nebula'), 'ghs-middle'); assert.deepEqual(m, goalsFor(brief('emission_nebula'), 'seti')); assert.deepEqual(m, goalsFor(brief('emission_nebula')));
  assert.equal(m.brightest, GOALS.emission.looks['ghs-middle'].brightest); assert.equal(m.looks, undefined); assert.ok(goalsFor(brief('emission_nebula'), 'ghs-bold').bright > m.bright); assert.ok(m.hue > 0, 'orange-red, not crimson');
});
