// Agent route for steers the fixed adjustments cannot do (spec 2026-12-11-steering-design "Agent steers")
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { agentSteerArgs, findRunConfig, agentSteer, AGENT_STEER_MAX_TURNS } from '../agents/llm/steer-agent.mjs';

test('the command line warm-starts from the image with a turn cap, no cleanup and its own output folder', () => {
  const a = agentSteerArgs({ configPath: '/c.json', runId: 'run_x', from: { label: 'A', how: 'h', xisf: '/a.xisf' }, words: 'w', outDir: '/o' });
  const val = (k) => a[a.indexOf(k) + 1];
  assert.equal(val('--config'), '/c.json'); assert.equal(val('--base-run'), 'run_x'); assert.equal(val('--base-image'), '/a.xisf');
  assert.equal(val('--max-turns'), '45'); assert.equal(val('--steer-out'), '/o'); assert.equal(val('--keep-runs'), '1000');
  assert.equal(val('--intent'), 'w', 'the words as they are: what to do with them is in touch-up-agent.mjs'); assert.equal(val('--steer-from'), 'A (h)');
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
  assert.equal(r.summary, 'agent steer (it ended without finishing: this is the best picture it had saved)');
});

test('the result says which limits the picture breaks, so that the user reads it beside the picture', async () => {
  const { steerSummary } = await import('../agents/llm/run/final-picture.mjs');
  assert.equal(steerSummary({ notes: 'Darker sky, smaller stars.' }), 'agent steer: Darker sky, smaller stars.');
  assert.equal(steerSummary({ notes: 'Darker sky.', gates: { broken: ['burn_clip', 'saturation'] } }), 'agent steer: Darker sky. (breaks limits: burn_clip, saturation)');
  assert.equal(steerSummary({}), 'agent steer');
});
