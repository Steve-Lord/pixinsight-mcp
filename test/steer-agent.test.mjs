// Agent route for steers the fixed adjustments cannot do (spec 2026-12-11-steering-design "Agent steers")
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { agentSteerArgs, steerIntent, findRunConfig, agentSteer, STEER_RULES, AGENT_STEER_MAX_TURNS } from '../agents/llm/steer-agent.mjs';

test('the instruction carries the words and the starting image', () => {
  const t = steerIntent({ label: 'A', how: 'agent finish (mas)' }, 'bring back the faint cloud without changing the colour');
  assert.match(t, /USER STEER from A \(agent finish \(mas\)\)/);
  assert.match(t, /"bring back the faint cloud without changing the colour"/);
  // 2026-12-15 (IC1805 steer D, unchanged from A): fix what the words point at, visibly, or say it cannot
  assert.match(t, /each problem the words (name|point at)/i);
  assert.match(t, /before and after/i);
  assert.match(t, /cannot be fixed.*say so/i);
  assert.doesNotMatch(t, /smallest change/i);
});

test('the steer rules replace the minimal touch-up rules and name the edge tools', () => {
  assert.match(STEER_RULES, /crop_edges/);
  assert.match(STEER_RULES, /region_mask/);
  assert.match(STEER_RULES, /visible/i);
  assert.doesNotMatch(STEER_RULES, /minimal|smallest/i);
});

test('the command line warm-starts from the image with a turn cap, no cleanup and its own output folder', () => {
  const a = agentSteerArgs({ configPath: '/c.json', runId: 'run_x', from: { label: 'A', how: 'h', xisf: '/a.xisf' }, words: 'w', outDir: '/o' });
  const val = (k) => a[a.indexOf(k) + 1];
  assert.equal(val('--config'), '/c.json'); assert.equal(val('--base-run'), 'run_x'); assert.equal(val('--base-image'), '/a.xisf');
  assert.equal(val('--max-turns'), '45'); assert.equal(val('--steer-out'), '/o'); assert.equal(val('--keep-runs'), '1000');
  assert.match(val('--intent'), /USER STEER from A/);
  assert.match(a[0], /giga-run\.mjs$/);
  assert.ok(!a.includes('--base-starless') && !a.includes('--base-stars'));   // no split given, none passed
});

// 2026-12-15 (IC1805 steer E): the agent got only the combined image, so its lift brightened the stars and it never
// reduced them; the starless/star split the steer already made is now handed over.
test('the steer passes the starting image\'s starless and star layers when it has them', () => {
  const a = agentSteerArgs({ configPath: '/c.json', runId: 'run_x', from: { label: 'A', xisf: '/a.xisf', starless: '/s/starless.xisf', stars: '/s/stars.xisf' }, words: 'w', outDir: '/o' });
  assert.equal(a[a.indexOf('--base-starless') + 1], '/s/starless.xisf');
  assert.equal(a[a.indexOf('--base-stars') + 1], '/s/stars.xisf');
});

test('a steer has 45 turns', () => {
  assert.equal(AGENT_STEER_MAX_TURNS, 45);
});

test('the steer rules work on the starless layer and set the stars back with star_protected_blend', () => {
  assert.match(STEER_RULES, /`starless`/);
  assert.match(STEER_RULES, /`stars`/);
  assert.match(STEER_RULES, /star_protected_blend/);
  assert.match(STEER_RULES, /reduction/);
  assert.match(STEER_RULES, /check_star_layer_integrity/);
  assert.doesNotMatch(STEER_RULES, /keep[^.\n]*stars/i);   // stars are no longer named as untouchable
});

test('findRunConfig finds the config whose outputDir is the run\'s output folder', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
  fs.mkdirSync(path.join(root, 'IC1396'));
  fs.writeFileSync(path.join(root, 'IC1396', 'a.json'), JSON.stringify({ files: { outputDir: '/x/agentic_tournament' } }));
  fs.writeFileSync(path.join(root, 'IC1396', 'b.json'), JSON.stringify({ files: { outputDir: '/x/agentic_tournament2' } }));
  fs.writeFileSync(path.join(root, 'IC1396', 'broken.json'), '{');
  assert.equal(findRunConfig({ outputDir: '/x/agentic_tournament2' }, { roots: [root] }), path.join(root, 'IC1396', 'b.json'));
  assert.equal(findRunConfig({ outputDir: '/nowhere' }, { roots: [root] }), null);
  assert.equal(findRunConfig({ outputDir: '/nowhere', configPath: '/given.json' }, { roots: [root] }), '/given.json');
});

test('agentSteer returns the image giga-run wrote, or fails with its last lines', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agst-'));
  const set = { runId: 'run_x', outputDir: '/o', configPath: '/c.json' };
  const ok = await agentSteer({ set, from: [{ label: 'A', how: 'h', xisf: '/a.xisf' }], words: 'w', outDir },
    { run: async () => { fs.writeFileSync(path.join(outDir, 'image.xisf'), 'x'); fs.writeFileSync(path.join(outDir, 'steer-result.json'), JSON.stringify({ summary: 'agent: lifted the cloud' })); return { code: 0, tail: '' }; } });
  assert.equal(ok.xisf, path.join(outDir, 'image.xisf')); assert.equal(ok.summary, 'agent: lifted the cloud');
  fs.rmSync(path.join(outDir, 'image.xisf'));
  await assert.rejects(agentSteer({ set, from: [{ label: 'A', how: 'h', xisf: '/a.xisf' }], words: 'w', outDir }, { run: async () => ({ code: 1, tail: 'boom at the end' }) }), /agent steer failed \(exit 1\): boom at the end/);
  await assert.rejects(agentSteer({ set: { runId: 'run_x', outputDir: '/nowhere' }, from: [{ label: 'A', xisf: '/a' }], words: 'w', outDir }, { roots: [], run: async () => ({ code: 0 }) }), /no config found/);
});

test('a best-effort agent finish is labelled in plain words', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agst-'));
  const r = await agentSteer({ set: { runId: 'run_x', configPath: '/c.json' }, from: [{ label: 'A', xisf: '/a' }], words: 'w', outDir },
    { run: async () => { fs.writeFileSync(path.join(outDir, 'image.xisf'), 'x'); fs.writeFileSync(path.join(outDir, 'steer-result.json'), JSON.stringify({ summary: 'agent steer: RECOVERED best-effort (no passing finish)' })); return { code: 0 }; } });
  assert.equal(r.summary, 'agent steer (best effort: its finish did not pass the gates)');
});

// 2026-12-15 (IC1805 steers E-G): crops took the frame to 78 % and masked curves could not lift a sky-wide teal cast
test('the steer rules level low-coverage zones instead of cropping them, and neutralise a sky-wide cast', () => {
  assert.match(STEER_RULES, /run_background_neutralization/);
  assert.match(STEER_RULES, /low-coverage[^\n]*level_coverage/i);
  assert.match(STEER_RULES, /never mask the zone/);   // 2026-12-16 steer D: a masked zone curve drew a blue line across the top right
  assert.match(STEER_RULES, /crop_edges[^\n]*thin/i);
});

// 2026-12-16 IC1805 run bb3002bf steers D and E: global curves after level_coverage brought the edge tint back
// (16-sub strip gap B-R 0.009 in A -> 0.020): the sky passes come last on starless, after every curve
test('the steer rules run level_coverage and the sky neutralisation last, after every curve, before the stars go back', () => {
  assert.match(STEER_RULES, /level_coverage[^\n]*after every curve/i);
  const order = STEER_RULES.indexOf('Order on `starless`');
  assert.ok(order > 0, 'an explicit order line');
  const line = STEER_RULES.slice(order, STEER_RULES.indexOf('\n', order));
  assert.ok(line.indexOf('curves') < line.indexOf('level_coverage') && line.indexOf('level_coverage') < line.indexOf('run_background_neutralization')
    && line.indexOf('run_background_neutralization') < line.indexOf('star_protected_blend'));
});
