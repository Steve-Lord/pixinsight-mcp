// Settings that no code and no instruction reads were removed from agents/processing-profiles.json on 2026-12-22; their values
// are kept in docs/old-code.md. A setting that does nothing misleads whoever edits it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const profiles = JSON.parse(fs.readFileSync(new URL('../agents/processing-profiles.json', import.meta.url), 'utf8')), notes = fs.readFileSync(new URL('../docs/old-code.md', import.meta.url), 'utf8');
const GONE = ['characteristics.typical_size', 'characteristics.color_signature', 'characteristics.star_density', 'tools.LHE.start_amount', 'tools.LHE.start_radius', 'tools.LHE.mask_clipLow', 'saturation.hue_selective',
  'look.saturation_stages', 'look.detail_gain_target', 'look.detail_gain_max', 'tools.HDRMT.mask_clipLow', 'tools.HDRMT.median_transform', 'stars.saturation_curves', 'stars.rolloff_knee', 'stars.core_protected_blend', 'detail.preferred_tool', 'halo_lift.approved_reference'];
const at = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);

test('no profile carries a setting that nothing reads, and the notes keep each', () => {
  assert.deepEqual(Object.keys(profiles).flatMap(c => GONE.filter(k => at(profiles[c], k) !== undefined).map(k => `${c}: ${k}`)), []);
  assert.deepEqual(GONE.filter(k => !notes.includes(k)), []);
});
