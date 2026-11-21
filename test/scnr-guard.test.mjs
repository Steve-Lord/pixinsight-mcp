import test from 'node:test';
import assert from 'node:assert/strict';
import { scnrRefusal, buildToolSet } from '../agents/llm/tools.mjs';

const brief = (classification, narrowband = false) => ({ target: { classification }, dataDescription: { narrowband } });

test('SCNR refused on broadband supernova remnants and planetary nebulae', () => {
  assert.match(scnrRefusal(brief('supernova_remnant')), /REFUSED.*OIII/);
  assert.match(scnrRefusal(brief('planetary_nebula')), /REFUSED/);
});

test('SCNR allowed elsewhere (emission, reflection, galaxies, narrowband palettes)', () => {
  for (const c of ['emission_nebula', 'reflection_nebula', 'galaxy_spiral']) assert.equal(scnrRefusal(brief(c)), null, c);
  assert.equal(scnrRefusal(brief('supernova_remnant', true)), null, 'narrowband keeps its SCNR touch');
  assert.equal(scnrRefusal(null), null);
});

test('run_scnr handler refuses before touching PixInsight', async () => {
  const b = brief('supernova_remnant');
  const H = buildToolSet('giga_orchestrator', [], { brief: b }).handlers;
  const r = await H.get('run_scnr')(null, null, b, { view_id: 'X', amount: 0.3 }, 'giga_orchestrator');
  assert.match(r.text, /run_scnr REFUSED \(supernova_remnant\)/);
});
