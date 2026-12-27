// The steps of picture B are done once. Rosette run c6b03385 (2026-12-23): the agent began with B and did all five fixed steps again on
// top of it; the inner shell came out coral and blotchy, and the user found the picture too saturated to look realistic.
process.env.PIXINSIGHT_MCP_NATIVE = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_CATALOG as T, ONCE_ON_B, fixedStepRefusal, holdsPictureB, markPictureB } from '../agents/llm/tools.mjs';
import { FIXED_FINISHES, doneSteps } from '../agents/llm/fixed-finish.mjs';

const ctx = () => ({ log: () => {}, codes: [], listImages: async () => [], pjsr: async function (c) { this.codes.push(c); return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ median: 0.1, mean: 0.1, max: 0.9, min: 0, stdDev: 0.01 }) } }; } });
/** A run whose view R holds B; `failed` are the steps B could not do. */
function brief(kind = 'emission', failed = []) {
  const b = { target: { classification: { galaxy: 'galaxy_spiral', reflection: 'reflection_nebula' }[kind] || 'emission_nebula' }, dataDescription: kind === 'hoo' ? { narrowband: true, workflow: 'HOO' } : { workflow: 'RGB' }, processingProfile: {}, _tournament: { pictureB: { steps: doneSteps(FIXED_FINISHES[kind], failed) } } };
  markPictureB(b, 'R', true); return b;
}
/** B of a galaxy as runs before 2026-12-27 saved it, with amounts and a curve: such a run can be taken up again (--base-run). */
const CURVE = [[0, 0], [0.3, 0.3], [0.6, 0.6], [0.85, 0.85], [1, 0.92]], OLD = [['masked_galaxy_finish', { core_lo: 0.5 }], ['run_nxt', { denoise: 0.3, detail: 0.15 }], ['run_curves', { channel: 'RGB', points: CURVE }], ['sharpen_fine', {}]].map(([tool, args]) => ({ tool, args }));
const old = (failed = []) => { const b = brief('galaxy'); b._tournament.pictureB.steps = OLD.filter(s => !failed.includes(s.tool)); return b; };

test('what the Rosette agent did a second time is refused on B, and nothing is run', async () => {
  for (const [b, tool, args] of [[old(), 'run_curves', { channel: 'RGB', points: CURVE }], [old(), 'run_nxt', { denoise: 0.3 }], ...['galaxy', 'reflection', 'emission'].flatMap(k => ['even_sky', 'calm_noise', 'raise_detail', 'sharpen_fine'].map(t => [brief(k), t, {}]))]) {
    const c = ctx(), r = await T[tool].handler(c, null, b, { view_id: 'R', ...args }, 'giga_orchestrator');
    assert.match(r.text, /^REFUSED: "R" holds picture B/, tool); assert.match(r.text, /_stretch/, 'and says how to do it differently'); assert.equal(c.codes.length, 0);
  }
  assert.match(fixedStepRefusal('masked_galaxy_finish', { view_id: 'R' }, brief('galaxy')), /^REFUSED: .*already done in it \(there by raise_detail/, 'its jobs are done by the measured steps'); assert.equal(fixedStepRefusal('masked_galaxy_finish', { view_id: 'R_stretch' }, brief('galaxy')), null); assert.match(fixedStepRefusal('calm_noise', { view_id: 'R' }, brief('hoo')), /^REFUSED/);
});

test('detail and noise reduction are refused with other settings too; a curve only when it is the same one', () => {
  const b = old(), no = (tool, args) => assert.match(fixedStepRefusal(tool, { view_id: 'R', ...args }, b) || '', /^REFUSED/), yes = (tool, args) => assert.equal(fixedStepRefusal(tool, { view_id: 'R', ...args }, b), null);
  no('run_nxt', { denoise: 0.1 }); no('masked_galaxy_finish', { core_lo: 0.4 }); assert.match(fixedStepRefusal('raise_detail', { view_id: 'R', gain: 0.2 }, brief()), /^REFUSED/);
  const [zero, first, ...rest] = CURVE; no('run_curves', { channel: 'RGB', points: [zero, [first[0] / 2, first[1] / 2], first, ...rest] });
  yes('run_curves', { channel: 'S', points: [[0, 0], [0.5, 0.46], [1, 1]] }); yes('run_curves', { channel: 'RGB', points: [[0, 0], [0.12, 0.11], [0.3, 0.26], [1, 0.95]] }); yes('run_curves', { channel: 'G', points: CURVE });
  yes('adjust_levels', { midtones: 0.45 }); yes('multi_scale_enhance', {}); yes('chroma_smooth', { sigma: 6 });
});

test('every tool of the lists is covered; only the steps that work towards a goal may run again, which changes little twice', () => {
  const used = new Set(Object.values(FIXED_FINISHES).flatMap(f => doneSteps(f).map(s => s.tool))); assert.deepEqual([...used].filter(t => !ONCE_ON_B.includes(t)), ['settle_colour', 'settle_tone', 'check_finish', 'settle_red_teal']);
  assert.equal(fixedStepRefusal('settle_red_teal', { view_id: 'R' }, brief('hoo')), null); assert.equal(fixedStepRefusal('ha_inject_red', { target_id: 'R', ha_id: 'H', strength: 0.3 }, brief()), null, 'where the preparation could not put Ha in, the agent may');
});

test('a step B could not do is open; other pictures and runs without B are free', () => {
  assert.equal(fixedStepRefusal('run_nxt', { view_id: 'R', denoise: 0.25 }, old(['run_nxt'])), null); assert.equal(fixedStepRefusal('calm_noise', { view_id: 'R' }, brief('galaxy', ['calm_noise'])), null);
  assert.equal(fixedStepRefusal('run_nxt', { view_id: 'R_stretch', denoise: 0.25 }, old()), null);
  assert.equal(fixedStepRefusal('run_nxt', { view_id: 'R', denoise: 0.25 }, { _tournament: {} }), null); assert.equal(fixedStepRefusal('run_nxt', { view_id: 'R' }, null), null);
});

test('the steps of B are kept without its star steps and without what failed', () => {
  const all = ['even_sky', 'calm_noise', 'raise_detail', 'settle_colour', 'settle_tone', 'sharpen_fine', 'check_finish']; assert.deepEqual(doneSteps(FIXED_FINISHES.emission, []).map(s => s.tool), all);
  assert.deepEqual(doneSteps(FIXED_FINISHES.emission, ['raise_detail']).map(s => s.tool), all.filter(t => t !== 'raise_detail'));
  assert.ok(doneSteps(FIXED_FINISHES.emission, []).every(s => !('view_id' in s.args)));
});

test('the mark follows copies, restores, new names and saved versions, and leaves with the picture', async () => {
  const b = brief(), c = ctx(); await T.clone_image.handler(c, null, b, { source_id: 'R', clone_id: 'R2' }); assert.ok(holdsPictureB(b, 'R2'));
  await T.clone_image.handler(c, null, b, { source_id: 'R_stretch', clone_id: 'NEW' }); assert.ok(!holdsPictureB(b, 'NEW'));
  await T.restore_from_clone.handler(c, null, b, { target_id: 'R', clone_id: 'NEW' }); assert.ok(!holdsPictureB(b, 'R'), 'the untouched stretch in it: the steps are open again');
  await T.rename_view.handler(c, null, b, { old_id: 'R2', new_id: 'KEEP' }); assert.ok(holdsPictureB(b, 'KEEP') && !holdsPictureB(b, 'R2'));
  let saved; const store = { saveVariant: async (_c, _a, _v, params) => { saved = params; return { artifactId: 'run/giga/variant_01' }; }, loadVariant: async () => ({ viewId: 'KEEP', loadedViewId: 'BACK', params: saved }) };
  await T.save_variant.handler(c, store, b, { view_id: 'KEEP', stage: 'composition' }).catch(e => { if (!saved) throw e; }); assert.equal(saved.holdsPictureB, true);
  await T.load_variant.handler(c, store, b, { artifact_id: 'variant_01', view_id: 'BACK' }).catch(() => {}); assert.ok(holdsPictureB(b, 'BACK'));
  await T.save_variant.handler(c, store, b, { view_id: 'NEW', stage: 'composition' }).catch(() => {}); assert.ok(!('holdsPictureB' in saved));
  await T.close_image.handler(c, null, b, { view_id: 'KEEP' }).catch(() => {}); assert.ok(!holdsPictureB(b, 'KEEP'));
});

test('a palette built again from the channels is a new picture', async () => {
  const b = brief('hoo'), run = T.sho_combine.handler; assert.ok(holdsPictureB(b, 'R'));
  await run({ ...ctx(), pjsr: async () => ({ status: 'ok', outputs: { consoleOutput: JSON.stringify({ viewId: 'R', palette: 'hoo', ch: [], med: 0.1 }) } }) }, null, b, { palette: 'hoo', output_id: 'R' }).catch(e => assert.fail(e.message)); assert.ok(!holdsPictureB(b, 'R'));
});
