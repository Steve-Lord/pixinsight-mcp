// Per-target tool scoping (2026-11-23): tool definitions are ~2/3 of the fixed per-turn context. Tools that cannot
// apply to the brief are withheld, and the rendered prompt must never name a withheld tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-scope-'));   // isolate from the real ledger
process.env.PIXINSIGHT_MCP_NATIVE = '0';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { scopedToolExcludes, withheldTools, TOOL_SCOPE_RULES } = await import(path.join(ROOT, 'agents/llm/tool-scope.mjs'));
const { buildToolSet } = await import(path.join(ROOT, 'agents/llm/tools.mjs'));
const { buildGigaOrchestratorPrompt } = await import(path.join(ROOT, 'agents/llm/prompts/giga-orchestrator.mjs'));
const { generateBrief } = await import(path.join(ROOT, 'agents/classifier.mjs'));

const brief = (channels, extra = {}) => ({ target: { classification: extra.cls || 'emission_nebula' }, dataDescription: { channels, narrowband: !!extra.nb, starless: !!extra.starless } });
const RGB = { RGB: true }, LRGB = { L: true, R: true, G: true, B: true }, HALRGB = { ...LRGB, Ha: true };

test('rules: RGB-only colour data drops L, Ha and the galaxy recipe; LRGB galaxies keep them', () => {
  const rgb = scopedToolExcludes('giga_orchestrator', brief(RGB, { cls: 'supernova_remnant' })).excludes;
  for (const t of ['lrgb_combine', 'inject_luminance', 'inject_l_ifn', 'ha_inject_red', 'ha_inject_luminance', 'masked_galaxy_finish', 'lift_faint_halo', 'body_edge_contrast', 'repair_star_residuals']) assert.ok(rgb.has(t), t);
  for (const t of ['star_protected_blend', 'lift_dust', 'shell_detail_enhance', 'run_nxt']) assert.ok(!rgb.has(t), t);
  const gal = scopedToolExcludes('giga_orchestrator', brief(HALRGB, { cls: 'galaxy_spiral' })).excludes;
  for (const t of ['lrgb_combine', 'inject_l_ifn', 'ha_inject_red', 'masked_galaxy_finish']) assert.ok(!gal.has(t), t);
  const nb = scopedToolExcludes('giga_orchestrator', brief({ Ha: true, S: true, O: true }, { nb: true, starless: true })).excludes;
  assert.ok(!nb.has('lrgb_combine') && !nb.has('lift_faint_halo') && nb.has('inject_l_ifn') && nb.has('star_protected_blend'));
  assert.equal(scopedToolExcludes('gradient_agent', brief(RGB)).excludes.size, 0, 'only the giga orchestrator is scoped');
  for (const r of TOOL_SCOPE_RULES) assert.ok(r.reason.length > 10, r.id);
});

test('buildToolSet withholds them (RGB-only nebula: fewer tools, smaller definitions)', () => {
  const full = buildToolSet('giga_orchestrator').definitions;
  const b = brief(RGB, { cls: 'supernova_remnant' });
  const scoped = buildToolSet('giga_orchestrator', [], { brief: b }).definitions;
  const names = new Set(scoped.map(d => d.name));
  for (const t of withheldTools('giga_orchestrator', b)) assert.ok(!names.has(t), t);
  assert.ok(JSON.stringify(scoped).length < 0.86 * JSON.stringify(full).length, 'at least ~14% smaller');
});

test('the sky level: only the tournament agent measures it, its first step needs the number', () => {
  const names = b => buildToolSet('giga_orchestrator', [], { brief: b }).definitions.map(d => d.name), b = brief(RGB, { cls: 'galaxy_spiral' });
  assert.ok(!names(b).includes('check_background_floor'));
  assert.deepEqual(names({ ...b, decisionMode: 'tournament' }).filter(n => !names(b).includes(n)), ['check_background_floor']);
});

const configs = fs.readdirSync(ROOT).filter(f => f.endsWith('_agentic.json')).sort().map(f => [f, JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'))]);
const rgbOnly = (src, name, target) => { const c = JSON.parse(JSON.stringify(src)); c.files = { RGB: '/x/master_RGB.xisf', outputDir: '/x/out', targetName: target }; c.name = name; return c; };
const base = Object.fromEntries(configs);
configs.push(['RGB-only reflection (Pleiades-like)', rgbOnly(base['NGC7023_HaLRGB_agentic.json'], 'M45 Pleiades — Canon DSLR', 'M45')]);
configs.push(['RGB-only galaxy (M31 Seestar-like)', rgbOnly(base['M81_LRGB_agentic.json'], 'M31 Andromeda — Seestar', 'M31')]);

for (const [f, cfg] of configs) {
  test(`${f}: the prompt names no tool the agent does not have`, () => {
    const b = generateBrief(cfg, {});
    const prompt = buildGigaOrchestratorPrompt(b, cfg);
    const hits = [];
    for (const t of withheldTools('giga_orchestrator', b)) {
      const re = new RegExp(`(^|[^a-z_])${t}([^a-z_]|$)`);
      prompt.split('\n').forEach((l, i) => { if (re.test(l)) hits.push(`${t} @${i}: ${l.slice(0, 100)}`); });
    }
    assert.deepEqual(hits, []);
  });
}

test('repair guidance drops fix steps naming a withheld tool (RGB-only dust repair keeps lift_dust)', async () => {
  const { generateRepairGuidance, findRepairPolicy } = await import(path.join(ROOT, 'agents/llm/repair-policies.mjs'));
  const policy = findRepairPolicy('finish:dust', {}, null, 'reflection_nebula');
  assert.ok(policy, 'finish_dust policy exported');
  const all = generateRepairGuidance(policy, null);
  assert.match(all, /1\. inject_l_ifn/);
  const rgb = generateRepairGuidance(policy, null, withheldTools('giga_orchestrator', brief(RGB, { cls: 'reflection_nebula' })));
  assert.doesNotMatch(rgb, /\d\. inject_l_ifn/);
  assert.match(rgb, /1\. lift_dust/);
});

test('masked_ha_lift: true-colour emission / SNR / PN only', () => {
  const ex = (cls, nb) => scopedToolExcludes('giga_orchestrator', brief(RGB, { cls, nb })).excludes.has('masked_ha_lift');
  for (const c of ['emission_nebula', 'supernova_remnant', 'planetary_nebula']) assert.equal(ex(c, false), false, c);
  for (const c of ['reflection_nebula', 'galaxy_spiral', 'star_cluster_open', 'dark_nebula']) assert.equal(ex(c, false), true, c);
  assert.equal(ex('emission_nebula', true), true, 'palette image: red is SII');
  assert.ok(buildToolSet('giga_orchestrator').definitions.some(d => d.name === 'masked_ha_lift'));
});
