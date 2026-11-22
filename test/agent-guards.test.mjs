import test from 'node:test';
import assert from 'node:assert/strict';
import { scnrRefusal, buildToolSet, nucleusSatPart, lightnessCurveNote } from '../agents/llm/tools.mjs';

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

import { skyCrushNote, SKY_CRUSH_MARGIN } from '../agents/llm/tools.mjs';

test('sky crush advisory: near the class floor only, silent without a floor', () => {
  assert.match(skyCrushNote(0.048, 0.05), /SKY CRUSH ADVISORY.*0\.0480/s);
  assert.match(skyCrushNote(0.058, 0.05), /SKY CRUSH/);
  assert.equal(skyCrushNote(0.0656, 0.05), '', 'the M17 toe-curve recipe stays quiet');
  assert.equal(skyCrushNote(0.05 + SKY_CRUSH_MARGIN, 0.05), '');
  assert.equal(skyCrushNote(0.081, 0.05), '');
  assert.equal(skyCrushNote(0.03, null), '', 'classes without a calibrated floor get no advisory');
});

import { preStarTonalNote, PRE_STAR_MIN_SEP } from '../agents/llm/tools.mjs';

test('pre-star tonal note: 2.5-3x on an unblended view says blend stars first', () => {
  const b = { dataDescription: {}, processingProfile: { stars: { prominence: 'balanced' } } };
  assert.match(preStarTonalNote(b, 'r7ff_detP', 2.57), /PRE-STAR READING \(2\.57x\).*blend the stars/s);
  assert.equal(preStarTonalNote(b, 'r7ff_detP', PRE_STAR_MIN_SEP - 0.01), '', 'too dim: the lift instruction stands');
  assert.equal(preStarTonalNote(b, 'r7ff_detP', 3.1), '', 'passing reading needs no note');
  b._blendedViews = new Set(['r7ff_detP']);
  assert.equal(preStarTonalNote(b, 'r7ff_detP', 2.7), '', 'composite with stars: no excuse');
  assert.equal(preStarTonalNote({ dataDescription: { starless: true } }, 'X', 2.7), '', 'starless deliverables get none');
});

test('nucleus colour band shown only for classes that gate it', () => {
  assert.match(nucleusSatPart({ min_nucleus_sat: 0.04, max_nucleus_sat: 0.22 }, 0.233), /band 0\.04-0\.22/);
  const neb = nucleusSatPart({}, 0.233);
  assert.doesNotMatch(neb, /band 0\.04/);
  assert.match(neb, /0\.233/);
});

test('raising L curve gets the chroma advisory; RGB/S/flat L do not', () => {
  assert.match(lightnessCurveNote('L', [[0, 0], [0.15, 0.3], [1, 1]]), /RGB curve/);
  assert.equal(lightnessCurveNote('L', [[0, 0], [0.5, 0.51], [1, 1]]), '');
  assert.equal(lightnessCurveNote('RGB', [[0, 0], [0.15, 0.3], [1, 1]]), '');
});
