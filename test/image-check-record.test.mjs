// Same-image check: reading a recorded run (scripts/image-check/record.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readSteps, planSteps, recordedJudge, remap } from '../scripts/image-check/record.mjs';

const row = (seq, tool, args = {}, more = {}) => JSON.stringify({ seq, ts: seq * 1000, tool, args, agent: 'giga_orchestrator', error: null, resultSummary: '', ...more });
const saved = (seq, view, n, stage = 'branch_detail') => row(seq, 'save_variant', { view_id: view, stage, notes: 'text' }, { resultSummary: `Variant saved: variant_id="variant_${String(n).padStart(2, '0')}" (run/x)` });
const trace = (...rows) => rows.join('\n') + '\n';

test('calls the run refused are not replayed (HOO 04bd553a: a refused curve was sent again)', () => {
  const s = readSteps(trace(
    row(8, 'run_curves', { view_id: 'P65' }, { error: 'BLOCKED (state assess): Tool "run_curves" is not allowed in state "assess".' }),
    row(11, 'run_curves', { view_id: 'P65' })));
  assert.deepEqual(s.map(x => x.seq), [11]);
});

test('only image steps of the main agent are kept, plus the star check the blend depends on', () => {
  const s = readSteps(trace(
    JSON.stringify({ type: 'run_meta', runId: 'r' }),
    row(1, 'run_gradient_correction', { view_id: 'T' }, { agent: 'gradient_agent' }),
    row(2, 'recall_memory'), row(3, 'list_open_images'), row(4, 'measure_subject_detail', { view_id: 'T' }), row(5, 'scan_burnt_regions', { view_id: 'T' }),
    row(6, 'check_noise', { view_id: 'T' }), row(7, 'check_star_layer_integrity', { view_id: 'S' }), row(8, 'vision_aesthetic_critic', { view_id: 'T' }),
    row(9, 'run_quality_gates', { view_id: 'T' }), row(10, 'save_and_show_preview', { view_id: 'T' }), row(11, 'begin_composition'), row(12, 'get_image_stats', { view_id: 'T' }),
    row(13, 'suggest_narrowband_balance'), row(14, 'restore_star_color', { target_id: 'T' }), row(15, 'save_memory'), row(16, 'finish', { variant_id: 'variant_01' })));
  assert.deepEqual(s.map(x => x.tool), ['check_star_layer_integrity', 'restore_star_color']);
});

test('another agent can be asked for (the recorded gradient step)', () => {
  const t = trace(row(1, 'measure_lum_tilt', { view_id: 'T' }, { agent: 'gradient_agent' }), row(2, 'run_gradient_correction', { view_id: 'T' }, { agent: 'gradient_agent' }), row(3, 'run_nxt', { view_id: 'T' }));
  assert.deepEqual(readSteps(t, [], 'gradient_agent').map(x => x.tool), ['run_gradient_correction']);
});

test('a saved stage is a comparison point with its number', () => {
  assert.deepEqual(readSteps(trace(saved(5, 'T', 7, 'branch_stars'))), [{ seq: 5, save: 7, stage: 'branch_stars', view: 'T' }]);
});

test('an automatic save goes after the last step that started before it', () => {
  const s = readSteps(trace(saved(2, 'T', 1, 'base'), row(3, 'run_curves', { view_id: 'T' }), row(5, 'run_nxt', { view_id: 'T' })), [{ n: 2, view: 'T', ts: 3400 }]);
  assert.deepEqual(s.map(x => x.save ?? x.tool), [1, 'run_curves', 2, 'run_nxt']);
  assert.equal(s[2].stage, 'automatic');
});

test('without a star layer the blend and what is built on it are missing; an intact clone brings the view back', () => {
  const s = readSteps(trace(
    row(1, 'clone_image', { source_id: 'T', clone_id: 'pre' }), row(2, 'stretch_stars', { view_id: 'S' }),
    row(3, 'star_protected_blend', { target_id: 'T', stars_id: 'S', pre_star_id: 'pre' }), saved(4, 'T', 9, 'composition'),
    row(5, 'clone_image', { source_id: 'T', clone_id: 'after' }), row(6, 'restore_from_clone', { target_id: 'T', clone_id: 'pre' }),
    row(7, 'run_scnr', { view_id: 'T' }), saved(8, 'T', 10, 'final'), row(9, 'restore_from_clone', { target_id: 'T', clone_id: 'after' }), saved(10, 'T', 11, 'final')));
  const p = planSteps(s, ['T']);
  assert.deepEqual(p.filter(x => x.missing.length).map(x => x.seq), [2, 3, 4, 5, 9, 10]);
  assert.deepEqual(p.find(x => x.seq === 4).missing, ['S']);
  assert.ok(planSteps(s, ['T', 'S']).every(x => !x.missing.length));
});

test('views a step creates are known afterwards', () => {
  const s = readSteps(trace(row(1, 'sho_combine', { palette: 'hoo', output_id: 'P65' }), row(2, 'create_luminance_mask', { source_id: 'P65', mask_id: 'M' }), row(3, 'apply_mask', { target_id: 'P65', mask_id: 'M' })));
  assert.ok(planSteps(s, ['T']).every(x => !x.missing.length));
});

test('the recorded judge answers in either order and never invents a winner', async () => {
  const j = recordedJudge([{ verdicts: [{ a: 'seti', b: 'ghs3', winner: 'ghs3', confidence: 'high', agreed: true, reasons: ['x'] }], subRounds: { ghs3: { verdicts: [{ a: 'ghs-fixed', b: 'ghs-faint', winner: 'ghs-faint', confidence: 'low' }] } } }]);
  assert.equal((await j({ id: 'seti' }, { id: 'ghs3' })).winner, 'ghs3');
  assert.equal((await j({ id: 'ghs3' }, { id: 'seti' })).winner, 'ghs3');
  assert.equal((await j({ id: 'ghs-fixed' }, { id: 'ghs-faint' })).winner, 'ghs-faint');
  const u = await j({ id: 'mas' }, { id: 'seti' });
  assert.equal(u.winner, 'tie'); assert.equal(u.confidence, 'low');
});

test('paths of the original run are replaced anywhere in a value', () => {
  assert.deepEqual(remap({ a: ['/r/run_1/x.xisf', 3], b: { c: '/r/run_1' }, d: null }, [['/r/run_1', '/copy/run']]), { a: ['/copy/run/x.xisf', 3], b: { c: '/copy/run' }, d: null });
});
