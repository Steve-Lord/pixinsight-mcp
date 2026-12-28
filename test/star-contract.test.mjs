import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { profileFor } = await import(path.join(ROOT, 'agents/classifier.mjs'));
const tools = await import(path.join(ROOT, 'agents/llm/tools.mjs'));
const { handlers } = tools.buildToolSet('giga_orchestrator');

// Mock bridge ctx: every PJSR call "succeeds" with stats-shaped output.
const ctx = { pjsr: async () => ({ status: 'ok', outputs: { consoleOutput: JSON.stringify({ median: 0.1, mad: 0.01, min: 0, max: 0.5 }) } }) };

function brief(cls) {
  return {
    target: { classification: cls },
    processingProfile: profileFor(cls, false, 'LRGB'),
    _starIntegrity: { stars: { verdict: 'PASS', turnsAgo: 0, median: 0.05, nonzero_pixel_count: 1000 } },
  };
}

test('star_protected_blend: planetary_nebula defaults come from profile', async () => {
  const r = await handlers.get('star_protected_blend')(ctx, null, brief('planetary_nebula'), { target_id: 't', stars_id: 'stars' });
  assert.match(r.text, /core=\[0\.75,0\.95\], min_frac=0\.5/);
  assert.match(r.text, /profile:planetary_nebula/);
});

test('star_protected_blend: unknown class falls back to defaults and says so', async () => {
  const b = brief('dark_nebula');
  const r = await handlers.get('star_protected_blend')(ctx, null, b, { target_id: 't', stars_id: 'stars' });
  assert.match(r.text, /core=\[0\.6,0\.82\], min_frac=0\.1/);
  assert.match(r.text, /core_threshold_low=0\.6 \(default\)/);
});

test('star_protected_blend: agent value wins and is labelled', async () => {
  const r = await handlers.get('star_protected_blend')(ctx, null, brief('planetary_nebula'), { target_id: 't', stars_id: 'stars', core_threshold_low: 0.5 });
  assert.match(r.text, /core_threshold_low=0\.5 \(agent\)/);
});

test('star_protected_blend: profile cap announced and traced for any class that defines it', async () => {
  const r = await handlers.get('star_protected_blend')(ctx, null, brief('galaxy_spiral'), { target_id: 't', stars_id: 'stars', strength: 1.2 });
  assert.match(r.text, /^PROFILE CAP \(galaxy_spiral\): blend requested 1\.2 → applied 0\.95/);
  assert.equal(r.profileCaps[0].key, 'stars.screen_blend_strength');
  const r2 = await handlers.get('star_protected_blend')(ctx, null, brief('supernova_remnant'), { target_id: 't', stars_id: 'stars', strength: 1.0 });
  assert.match(r2.text, /PROFILE CAP \(supernova_remnant\)/);
});

// 2026-12-24, rehearsal of a steer: the layers of a finished picture give it back exactly, but every change dimmed the stars by the cap of the
// kind of target (5 % on M33, 20 % on a supernova remnant), once more with each further steer, and by up to 90 % on bright parts of a nebula.
test('star_protected_blend on a finished picture: the stars come back as they were; what the agent asks for is done', async () => {
  const sent = [], spy = { pjsr: async code => { sent.push(String(code)); return ctx.pjsr(); } }, own = { warmStart: { baseRun: 'r', view: 'starless' } }, ask = { target_id: 't', stars_id: 'stars', strength: 1, reduction: 1 };
  for (const cls of ['supernova_remnant', 'emission_nebula', 'reflection_nebula', 'galaxy_spiral']) {
    sent.length = 0; const r = await handlers.get('star_protected_blend')(spy, null, { ...brief(cls), ...own }, ask), math = sent.find(c => c.includes('prot = '));
    assert.doesNotMatch(r.text, /PROFILE CAP/); assert.match(r.text, /plain screen: the picture's own stars, strength=1\)/); assert.doesNotMatch(r.text, /core=|Threshold sources/); assert.match(math, /k = 1 \* prot/); assert.match(math, /prot = iif\(L < 1\.01, 1\.0/, 'no protected core: a plain screen everywhere'); assert.match(math, /w = iif\(L < 1\.01, 0\.0/);
  }
  sent.length = 0; await handlers.get('star_protected_blend')(spy, null, { ...brief('emission_nebula'), ...own }, { ...ask, strength: 0.7, core_threshold_low: 0.5, core_threshold_high: 0.7, min_strength_fraction: 0.2 }); const math = sent.find(c => c.includes('prot = '));
  assert.match(math, /k = 0\.7 \* prot/); assert.match(math, /prot = iif\(L < 0\.5, 1\.0, iif\(L > 0\.7, 0\.2/);
  assert.match((await handlers.get('star_protected_blend')(ctx, null, brief('supernova_remnant'), ask)).text, /PROFILE CAP/, 'a whole run keeps its caps');
});

// The Crescent, 2026-12-28: curve_stars holds stars back over bright gas; the protected core of the class did it a second time, and 19 of 49 were nearly gone.
test('star_protected_blend of stars that curve_stars has stretched: over the gas of a nebula they go on in full, over the core of a galaxy as its class says', async () => {
  const sent = [], spy = { pjsr: async code => { sent.push(String(code)); return ctx.pjsr(); } }, math = async (cls, curved) => { sent.length = 0; await handlers.get('star_protected_blend')(spy, null, { ...brief(cls), ...(curved && { _starsCurved: { stars: true } }) }, { target_id: 't', stars_id: 'stars', strength: 1, reduction: 1 }); return sent.find(c => c.includes('prot = ')); };
  for (const cls of ['emission_nebula', 'supernova_remnant', 'reflection_nebula']) { assert.match(await math(cls, true), /prot = iif\(L < 1\.01, 1\.0/, cls); assert.doesNotMatch(await math(cls, false), /prot = iif\(L < 1\.01/, `${cls}, stretched otherwise`); }
  assert.doesNotMatch(await math('galaxy_spiral', true), /prot = iif\(L < 1\.01/);
});

test('a finished picture handed in without its stars: finish says so once, and takes it when it is called again', async () => {
  const { starsLeftOut } = await import(path.join(ROOT, 'agents/llm/tools/shared.mjs')), b = more => ({ warmStart: { view: 'starless' }, _starsBlended: { done: true }, ...more });
  assert.ok(starsLeftOut(b(), { params: {} }, 'starless')); assert.ok(starsLeftOut(b(), null, 'starless'));
  assert.ok(!starsLeftOut(b(), { params: { starsBlended: true } }, 'starless')); assert.ok(!starsLeftOut(b(), null, 'done'));
  assert.ok(!starsLeftOut(b({ dataDescription: { starless: true } }), { params: {} }, 'starless'), 'its stars are added after the run'); assert.ok(!starsLeftOut(b({ warmStart: { view: 'rgb' } }), { params: {} }, 'rgb'), 'no layers: the picture has its stars'); assert.ok(!starsLeftOut({}, { params: {} }, 'x'), 'a whole run');
  const store = { getVariantById: () => ({ viewId: 'starless', xisfPath: fileURLToPath(import.meta.url), params: {} }) }, one = b({ steer: true, ...brief('emission_nebula') }), finish = () => handlers.get('finish')(ctx, store, one, { variant_id: 'v', view_id: 'starless', rationale: 'x' });
  const first = await finish(); assert.match(first.text, /^FINISH REJECTED/); assert.match(first.text, /star_protected_blend/); assert.match(first.text, /call finish again/);
  assert.doesNotMatch(String((await finish().catch(e => ({ text: e.message }))).text), /its stars are not in it/);
});
