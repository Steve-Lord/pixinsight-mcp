// Same-image check: the stand-in that plays the `claude` program in a rehearsal (scripts/image-check/stand-in.mjs), and the
// rehearsal case. No PixInsight, no model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { pairFromPrompt, standInAnswer } from '../scripts/image-check/stand-in.mjs';
import { runCase, unnamed } from '../scripts/image-check/run-case.mjs';
import { runCheck } from '../scripts/image-check/check.mjs';
import { allCases, selectCases, about } from '../scripts/image-check/cases.mjs';
import { emptyRefs } from '../scripts/image-check/references.mjs';
import { writeXisf } from '../agents/ops/mosaic.mjs';
import { parsePairVerdict } from '../agents/llm/pairwise-critic.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-')); test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), STAND_IN = path.join(REPO, 'scripts/image-check/stand-in.mjs');
const shown = (...files) => ['Compare the two versions per your rubric.', '', ...files.map(f => `- ${f}`), '', 'The first two files are version A.'].join('\n');
const recipe = n => [`/r/prep/recipes/${n}/${n}.jpg`, `/r/prep/recipes/${n}/${n}_crop.jpg`], fin = l => [`/o/M33_1a2b3c4d_finalist_${l}_full.jpg`, `/o/M33_1a2b3c4d_finalist_${l}_core.jpg`];
const judge = text => ['-p', text, '--output-format', 'json', '--append-system-prompt', 'the rubric', '--tools', 'Read'];

test('the state of the Mac is no part of what a run said: memory, free disk space, a hash with the run folder in it', () => {
  const t = (rss, gb, hash) => ['Total: 2 windows (excl. masks), ~182 MB est., PixInsight RSS ' + rss + ' MB', ...(rss > 5000 ? [`WARNING: window pressure high (total ~182 MB est., PixInsight RSS ${rss} MB). Close views you no longer need.`] : []), `  / (data): ${gb} GB free`,
    ...(rss > 5000 ? [`  [giga][max] [mcp]   [MEMORY] WARNING: PixInsight using ${rss}MB`, `  [giga][max][3s] [stderr] [mcp]   [memory] ${rss}MB`] : []), `  [mcp][swap-guard] freeGB=${gb}.7 (periodic) -> purged 8`, `  Gradient solution cached: ${hash}`, 'score 0.0180 in run_2026-12-22_1a2b3c4d'].join('\n');
  const hide = unnamed('run_2026-12-22_1a2b3c4d'), a = hide(t(4823, 251, '69a6a45bc3b5')); assert.equal(a, hide(t(5036, 247, '57089e75ffb8')));
  assert.equal(a, 'Total: 2 windows (excl. masks), ~182 MB est., PixInsight RSS <mb> MB\n  / (data): <gb> GB free\n  Gradient solution cached: <hash>\nscore 0.0180 in <run>');
});

test('the pair a judge is shown is read from the names of the images', () => {
  assert.deepEqual(pairFromPrompt(shown(...recipe('seti'), ...recipe('ghs-faint'))), { a: 'seti', b: 'ghs-faint' });
  assert.deepEqual(pairFromPrompt(shown('/c/cand_M33.jpg', '/c/cand_M33_crop.jpg', '/p/picture_b.jpg', '/p/picture_b_crop.jpg')), { a: 'M33', b: 'baseline' });
  assert.deepEqual(pairFromPrompt(shown(...fin('A'), ...fin('C'), '/Users/me/example.jpg')), { a: 'A', b: 'C' });
  assert.deepEqual(pairFromPrompt(shown('/c/cand_r8b4_push.jpg', '/c/cand_r8b4_push_crop.jpg', '/c/baseline_812_1532.jpg', '/c/baseline_812_1532_crop.jpg')), { a: 'r8b4_push', b: 'baseline' });
  assert.equal(pairFromPrompt('Judge this one image: - /x/a.jpg'), null);
});

test('the recorded verdict comes back whichever way round the pair is shown', async () => {
  const script = { verdicts: [{ a: 'seti', b: 'ghs3', winner: 'ghs3', confidence: 'medium' }] }, notes = [];
  const ask = async text => parsePairVerdict(JSON.parse((await standInAnswer({ args: judge(text), script, note: n => notes.push(n) })).text).result);
  assert.deepEqual([(await ask(shown(...recipe('seti'), ...recipe('ghs3')))).winner, (await ask(shown(...recipe('ghs3'), ...recipe('seti')))).winner], ['B', 'A']);
  const unknown = await ask(shown(...recipe('seti'), ...recipe('mas'))); assert.deepEqual([unknown.winner, unknown.confidence], ['tie', 'low']);
  assert.deepEqual(notes.map(n => [n.judge, n.known]), [['seti | ghs3', true], ['ghs3 | seti', true], ['seti | mas', false]]); assert.equal(notes[0].system, 'the rubric');
});

const agentArgs = name => ['-p', 'your turn', '--output-format', 'json', '--mcp-config', JSON.stringify({ mcpServers: { pixinsight: { command: 'node', args: ['server.mjs', name, '/run', '/brief.json', '120', 'sonnet'] } } }), '--allowedTools', 'mcp__pixinsight__finish,Read', '--append-system-prompt', 'be good', '--max-turns', '180', '--session-id', 's1'];

test('an agent\'s recorded calls are made in order, with today\'s number for a saved variant', async () => {
  const made = [], notes = [], script = { agents: { giga_orchestrator: [{ tool: 'save_variant', args: { view_id: 'T' }, was: 'variant_06' }, { tool: 'finish', args: { variant_id: 'variant_06' } }] } };
  const r = await standInAnswer({ args: agentArgs('giga_orchestrator'), script, note: n => notes.push(n), connect: async server => { made.push(server.args[1]); return { tools: async () => [{ name: 'finish', description: 'ends' }], call: async (tool, args) => { made.push([tool, args]); return tool === 'save_variant' ? 'Variant saved: variant_id="variant_04" (x)' : 'Finished'; }, close: async () => { made.push('closed'); } }; } });
  assert.equal(r.code, 0); assert.deepEqual(made, ['giga_orchestrator', ['save_variant', { view_id: 'T' }], ['finish', { variant_id: 'variant_04' }], 'closed']);
  const answer = JSON.parse(r.text); assert.equal(answer.num_turns, 2); assert.equal(answer.session_id, 's1');
  const [start] = notes; assert.equal(start.agent, 'giga_orchestrator'); assert.equal(start.system, 'be good'); assert.equal(start.first, 'your turn'); assert.deepEqual(start.tools, [{ name: 'finish', description: 'ends' }]); assert.equal(start.allowed, 'mcp__pixinsight__finish,Read');
  assert.deepEqual(notes.slice(1).map(n => [n.tool, n.answer]), [['save_variant', 'Variant saved: variant_id="variant_04" (x)'], ['finish', 'Finished']]);
});

test('an agent nobody recorded, or a call the stand-in does not know, is noted and fails', async () => {
  const notes = [], note = n => notes.push(n), connect = async () => ({ tools: async () => [], call: async () => '', close: async () => {} });
  assert.equal((await standInAnswer({ args: agentArgs('core_specialist'), script: { agents: {} }, note, connect })).code, 1); assert.equal((await standInAnswer({ args: ['-p', 'What did the user mean?'], script: {}, note, connect })).code, 1);
  assert.match(notes[0].unknown, /core_specialist/); assert.match(notes[1].unknown, /What did the user mean/);
});

test('as a program it knows the switch for a system prompt in a file, and reads that file', async () => {
  const notes = path.join(root, 'notes.jsonl'), script = path.join(root, 'script.json'), sys = path.join(root, 'system.md'); fs.writeFileSync(script, JSON.stringify({ verdicts: [] })); fs.writeFileSync(sys, 'from a file');
  const env = { ...process.env, PIX_STANDIN: script, PIX_STANDIN_NOTES: notes }, run = (...a) => execFileSync(process.execPath, [STAND_IN, ...a], { encoding: 'utf8', env });
  assert.match(run('--help'), /append-system-prompt-file/); assert.equal(fs.existsSync(notes), false);
  run('-p', shown(...recipe('seti'), ...recipe('mas')), '--append-system-prompt-file', sys); assert.equal(JSON.parse(fs.readFileSync(notes, 'utf8')).system, 'from a file');
});

const px = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeXisf(file, 8, 8, 1, [new Float32Array(64).fill(v)], ''); };
const replay = { id: 'r', target: 'T', masters: { RGB: 'm.xisf' }, start: {} };
let kits = 0;   // each case works in a folder with its running number, as in the real check
function kitWith(rehearse) {
  const dir = fs.mkdtempSync(path.join(root, 'image-check-')), k = { ctx: {}, inputs: path.join(dir, 'inputs'), work: path.join(dir, 'work', String(kits++)), realHome: '/Users/me', repo: REPO, io: { closeAll: async () => {} }, stack: { rehearse } };
  fs.mkdirSync(k.work, { recursive: true }); fs.mkdirSync(path.join(k.inputs, 'r'), { recursive: true }); fs.writeFileSync(path.join(k.inputs, 'r', 'config.json'), JSON.stringify({ files: { RGB: '/old/m.xisf', targetName: 'T', outputDir: '/old' }, decisionMode: 'tournament' }));
  return k;
}
const fakeRun = async ({ config, home, notes }) => {
  const c = JSON.parse(fs.readFileSync(config, 'utf8')), id = `run_2026-12-22_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`, tag = id.slice(-8), run = path.join(home, '.pixinsight-mcp', 'runs', id);
  px(path.join(c.files.outputDir, 'T_giga.xisf'), 0.4); px(path.join(c.files.outputDir, `T_${tag}_finalist_A.xisf`), 0.4); px(path.join(run, 'giga_orchestrator', 'variant_01', 'image.xisf'), 0.3);
  fs.writeFileSync(path.join(c.files.outputDir, `T_${tag}_finalists.json`), JSON.stringify({ runId: id, criticPick: 'A', xisf: path.join(c.files.outputDir, `T_${tag}_finalist_A.xisf`) })); fs.writeFileSync(path.join(run, 'final-selection.json'), JSON.stringify({ variant_id: 'variant_01', run: id, at: 1797000000123, variant_path: path.join(run, 'image.xisf') }));
  fs.writeFileSync(notes, [{ agent: 'giga_orchestrator', system: `rules for ${tag}`, first: `see ${run}/x.jpg`, tools: [], allowed: 'Read', args: ['--session-id', '01234567-89ab-cdef-0123-456789abcdef'] }, { tool: 'finish', answer: 'Finished in 3.2 s\nmore' }].map(n => JSON.stringify(n)).join('\n'));
  const key = `${tag}${tag}${tag}`; return { code: 0, log: `[PREP] Cache key: ${key} (phase 1: ${key}_p1)\n  Cache saved: ${home}/.pixinsight-mcp/prep-cache/${key}_p1` };   // the key holds the code itself: it says nothing about the result
};

test('a rehearsal keeps the pictures, what the model was asked, and nothing that is new in every run', async () => {
  const one = { items: {}, notChecked: {} }, two = { items: {}, notChecked: {} }, c = { id: 'rehearsal:r', kind: 'rehearsal', replay };
  await runCase(kitWith(fakeRun), c, one); await runCase(kitWith(fakeRun), c, two);
  assert.deepEqual(Object.keys(one.items).sort(), ['answers', 'asked', 'export', 'files', 'finalist-A', 'finalists', 'log', 'selection', 'variant-01']);
  for (const [n, it] of Object.entries(one.items)) assert.equal(it.sha, two.items[n].sha, `${n}: ${it.text}\n${two.items[n].text}`);
  assert.match(one.items.asked.text, /rules for <tag>/); assert.match(one.items.finalists.text, /"work\/out\/T_<tag>_finalist_A\.xisf"/); assert.match(one.items.log.text, /Cache key: <key> \(phase 1: <key>_p1\)/); assert.match(one.items.files.text, /T_<tag>_finalist_A\.xisf/);
});

test('a rehearsal that ends with an error, or met a question nobody recorded, says so', async () => {
  const c = { id: 'rehearsal:r', kind: 'rehearsal', replay };
  await assert.rejects(runCase(kitWith(async () => ({ code: 1, log: 'x\nTypeError: no such thing' })), c, { items: {}, notChecked: {} }), /ended with 1.*no such thing/s);
  await assert.rejects(runCase(kitWith(async (o) => { await fakeRun(o); fs.appendFileSync(o.notes, `\n${JSON.stringify({ unknown: 'core_specialist' })}`); return { code: 0, log: '' }; }), c, { items: {}, notChecked: {} }), /nobody recorded.*core_specialist/s);
});

test('the rehearsal is a case of its own, with more time than the others', async () => {
  const [c] = selectCases('rehearsal'); assert.equal(c.id, 'rehearsal:m33'); assert.ok(c.ms >= 600_000); assert.ok(about(c).length > 10); assert.ok(allCases().some(x => x.id === c.id));
  const dirs = Object.fromEntries(['references', 'results', 'tmp', 'inputs'].map(d => [d, path.join(root, 'check', d)])); Object.values(dirs).forEach(d => fs.mkdirSync(d, { recursive: true }));
  const asked = [], session = { step: async (fn, o) => { asked.push(o?.ms); return fn({}); } };
  await runCheck({ cases: [{ id: 'a:b', kind: 'x', files: {}, ms: 900_000 }, { id: 'a:c', kind: 'x', files: {} }], refs: emptyRefs(), dirs, session, kitFor: () => ({}), runOne: async () => {}, freeGb: () => 99 });
  assert.deepEqual(asked, [900_000, undefined]);
});

test('the recording holds no path of this computer and no call that failed', () => {
  const text = fs.readFileSync(path.join(REPO, 'test/image-check/rehearsal-m33.json'), 'utf8'), r = JSON.parse(text);
  assert.doesNotMatch(text, /\/Users\/|\/Volumes\//); assert.equal(r.agents.giga_orchestrator.at(-1).tool, 'finish'); assert.ok(r.agents.gradient_agent.length >= 2); assert.ok(r.verdicts.some(v => v.a === 'A' && v.b === 'B'));
});
