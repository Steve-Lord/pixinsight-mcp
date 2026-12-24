// Same-image check: a whole run with a stand-in PixInsight (scripts/image-check/check.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { writeXisf, readXisf } from '../agents/ops/mosaic.mjs';
import { runCheck, accept, codeId, parseArgs } from '../scripts/image-check/check.mjs';
import { runCase } from '../scripts/image-check/run-case.mjs';
import { emptyRefs, exitCode } from '../scripts/image-check/references.mjs';
import { shaOf } from '../scripts/image-check/compare.mjs';
import { StepTimeout } from '../scripts/image-check/session.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imgrun-')); test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let serial = 0;
/** One computer: folders, references, and tools given as (views) => answer. */
function rig(tools) {
  const dir = path.join(root, `r${++serial}`), dirs = Object.fromEntries(['inputs', 'references', 'results', 'tmp'].map(n => [n, path.join(dir, n)])); for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); writeXisf(f, 8, 8, 1, [new Float32Array(64).fill(v)], ''); };
  put(path.join(dirs.inputs, 'fixtures/NEB.xisf'), 0.5); fs.mkdirSync(path.join(dirs.inputs, 'b/run'), { recursive: true }); fs.writeFileSync(path.join(dirs.inputs, 'b/run/brief.json'), '{}'); fs.writeFileSync(path.join(dirs.inputs, 'b/run/manifest.json'), '{"runId":"q"}');
  const views = {}, r = { dirs, tools, refs: emptyRefs({ pixinsight: '1' }), lines: [], agent: false,
    kitFor: (ctx, work) => ({ ctx, work, inputs: dirs.inputs, realHome: '/nobody', repo: '/repo', fixture: n => path.join(dirs.inputs, 'fixtures', `${n}.xisf`),
      io: { open: async (f, id) => { views[id] = readXisf(f).data[0]; }, save: async (id, f) => put(f, views[id]), closeAll: async () => { for (const v in views) delete views[v]; }, list: async () => Object.keys(views).map(id => ({ id, width: 8, height: 8, channels: 1 })) },
      stack: { tool: async (_c, name) => r.tools[name](views) } }),
    session: { step: async fn => fn({}) },
    run: (names, more = {}) => runCheck({ cases: names.map(n => ({ id: `tools:${n}`, kind: 'tool', tool: n, args: {}, views: { W: 'NEB' }, brief: 'b' })), refs: r.refs, dirs, session: r.session, kitFor: r.kitFor, agentWasCalled: () => { const a = r.agent; r.agent = false; return a; }, code: 'k1', commit: 'c1', say: l => r.lines.push(l), freeGb: () => 100, ...more }) };
  return r;
}
const up = d => (v) => { v.W += d; return 'ok'; }, verdicts = rs => Object.fromEntries(rs.map(x => [x.id, x.verdict]));

test('recorded once, then the same', async () => {
  const r = rig({ a: up(0.1), b: up(0.2) }); assert.equal(exitCode(await r.run(['a', 'b'], { record: true })), 0);
  assert.equal(Object.keys(r.refs.items).length, 4); assert.ok(r.refs.inputs['fixtures/NEB.xisf']);
  const again = await r.run(['a', 'b']); assert.equal(exitCode(again), 0); assert.deepEqual(new Set(Object.values(verdicts(again))), new Set(['same']));
  assert.deepEqual(fs.readdirSync(r.dirs.results), ['last-run.json']); assert.deepEqual(fs.readdirSync(r.dirs.tmp), []);
});

test('one changed number is found in its own case only, measured, with a picture and today\'s image kept', async () => {
  const r = rig({ a: up(0.1), b: up(0.2) }); await r.run(['a', 'b'], { record: true }); r.tools.b = up(0.201);
  const rs = await r.run(['a', 'b']); assert.equal(exitCode(rs), 1); assert.deepEqual(rs.filter(x => x.verdict === 'different').map(x => x.id), ['tools:b:W']);
  const d = rs.find(x => x.id === 'tools:b:W').diff; assert.ok(Math.abs(d.max - 0.001) < 1e-6); assert.equal(d.share, 1);
  assert.deepEqual(fs.readdirSync(r.dirs.results).sort(), ['last-run.json', 'tools__b__W.png', 'tools__b__W.xisf']);
  assert.equal(exitCode(await r.run(['a', 'b'], { record: true })), 1, 'recording does not hide it');
});

test('a changed answer shows both lines', async () => {
  const r = rig({ a: (v) => { v.W = 0.1; return 'median 0.10'; } }); await r.run(['a'], { record: true }); r.tools.a = (v) => { v.W = 0.1; return 'median 0.11'; };
  assert.match((await r.run(['a'])).find(x => x.verdict === 'different').why, /median 0\.10.*median 0\.11/);
});

test('a reference text from before the cleaning learned something is cleaned the same way', async () => {
  const r = rig({ a: v => { v.W += 0.1; return 'agent  102s     0'; } }); await r.run(['a'], { record: true });
  const ref = r.refs.items['tools:a:answer'], file = () => path.join(r.dirs.references, `${ref.sha}.txt`), old = fs.readFileSync(file(), 'utf8').replace(/# s +0/, '# s       0'); assert.match(old, /# s {7}0/);
  ref.sha = shaOf(old); fs.writeFileSync(file(), old);
  assert.equal(exitCode(await r.run(['a'])), 0);
  r.tools.a = v => { v.W += 0.1; return 'agent  102s     1'; }; assert.equal(verdicts(await r.run(['a']))['tools:a:answer'], 'different');
});

test('a hang leaves its case unchecked and the next case runs', async () => {
  const r = rig({ a: up(0.1), b: up(0.2) }); await r.run(['a', 'b'], { record: true }); r.tools.a = () => { throw new StepTimeout('PixInsight did not answer within 90 s: blur'); };
  r.kitFor = (k => (c, w) => k({ ...c, died: true }, w))(r.kitFor);
  const rs = await r.run(['a', 'b']); assert.equal(exitCode(rs), 2); assert.equal(verdicts(rs)['tools:a:W'], 'not-checked'); assert.equal(verdicts(rs)['tools:b:W'], 'same');
  assert.match(rs[0].why, /blur/);
});

test('code that now fails is a difference, not something unchecked', async () => {
  const r = rig({ a: up(0.1) }); await r.run(['a'], { record: true }); r.kitFor = () => { throw new TypeError('x is not a function'); };
  const rs = await r.run(['a']); assert.equal(exitCode(rs), 1); assert.ok(rs.some(x => /not a function/.test(x.why)));
});

test('a case that would have asked a model is not checked', async () => {
  const r = rig({ a: up(0.1) }); await r.run(['a'], { record: true }); r.agent = true;
  const rs = await r.run(['a']); assert.equal(exitCode(rs), 2); assert.match(rs[0].why, /model/); assert.equal(exitCode(await r.run(['a'])), 0);
});

test('a changed input is noticed before anything is compared', async () => {
  const r = rig({ a: up(0.1) }); await r.run(['a'], { record: true }); writeXisf(path.join(r.dirs.inputs, 'fixtures/NEB.xisf'), 8, 8, 1, [new Float32Array(64).fill(0.6)], '');
  const rs = await r.run(['a']); assert.equal(exitCode(rs), 2); assert.match(rs[0].why, /fixtures\/NEB\.xisf/);
  fs.rmSync(path.join(r.dirs.inputs, 'fixtures/NEB.xisf')); assert.match((await r.run(['a']))[0].why, /missing/);
});

test('a missing reference image: same stays same, a difference is told without a picture', async () => {
  const r = rig({ a: up(0.1) }); await r.run(['a'], { record: true }); for (const f of fs.readdirSync(r.dirs.references)) fs.rmSync(path.join(r.dirs.references, f));
  assert.equal(exitCode(await r.run(['a'])), 0); r.tools.a = up(0.3); const rs = await r.run(['a']); assert.equal(exitCode(rs), 1); assert.match(rs.find(x => x.id === 'tools:a:W').why, /reference image is missing/);
});

test('failures and half-finished cases are not recorded', async () => {
  const r = rig({ a: () => 'REFUSED: looks stretched', b: up(0.1) }); await r.run(['a'], { record: true }); assert.deepEqual(r.refs.items, {}); assert.match(r.lines.join('\n'), /REFUSED: looks stretched/);
  r.session.step = async (fn) => { await fn({}); throw new StepTimeout('late'); }; await r.run(['b'], { record: true }); assert.deepEqual(r.refs.items, {});
});

test('an image tool that changed no image is no reference, unless the case says so', async () => {
  const r = rig({ a: () => 'nothing to do here' }); await r.run(['a'], { record: true }); assert.deepEqual(r.refs.items, {}); assert.match(r.lines.join('\n'), /changed no image.*nothing to do here/s);
  await r.run([], { record: true, cases: [{ id: 'tools:a', kind: 'tool', tool: 'a', args: {}, views: { W: 'NEB' }, brief: 'b', unchanged: true }] }); assert.deepEqual(Object.keys(r.refs.items), ['tools:a:answer']);
});

test('recording names every image that is not what the saved run had', async () => {
  const r = rig({ a: up(0.1) }), was = path.join(r.dirs.inputs, 'was.xisf'); writeXisf(was, 8, 8, 1, [new Float32Array(64).fill(0.9)], '');
  r.session.step = async (fn) => { await fn({}); }; await r.run(['a'], { record: true, runOne: async (kit, c, out) => { await runCase(kit, c, out); out.items.W.was = was; } });
  assert.match(r.lines.join('\n'), /0 of 1 equal to the saved run.*not equal: W/s);
});

test('a full disk stops the check, and what is left is unchecked', async () => {
  const r = rig({ a: up(0.1), b: up(0.1) }); await r.run(['a', 'b'], { record: true }); let n = 0;
  const rs = await r.run(['a', 'b'], { freeGb: () => (n++ ? 5 : 100) }); assert.equal(exitCode(rs), 2); assert.equal(verdicts(rs)['tools:a:W'], 'same'); assert.match(rs.find(x => x.case === 'tools:b').why, /20 GB/);
});

test('an intended change becomes the reference, with its reason', async () => {
  const r = rig({ a: up(0.1) }); await r.run(['a'], { record: true }); r.tools.a = up(0.12); await r.run(['a']);
  accept({ refs: r.refs, id: 'tools:a:W', why: 'brighter on purpose', dirs: r.dirs, code: 'k1', commit: 'c2', date: 'd' }); assert.equal(exitCode(await r.run(['a'])), 0);
  r.tools.a = up(0.13); assert.ok(Math.abs((await r.run(['a'])).find(x => x.id === 'tools:a:W').diff.max - 0.01) < 1e-6, 'compared with the accepted image');
});

test('it remembers when a case last passed, and a difference does not count as passing', async () => {
  const r = rig({ a: up(0.1), b: up(0.2) }), f = path.join(r.dirs.references, '..', 'passed.json'), passed = () => JSON.parse(fs.readFileSync(f, 'utf8'));
  await r.run(['a', 'b'], { record: true, now: 'day 1' }); r.tools.b = up(0.3); await r.run(['a', 'b'], { now: 'day 2' });
  assert.equal(passed()['tools:a'].when, 'day 2'); assert.equal(passed()['tools:b'].when, 'day 1'); assert.equal(passed()['tools:a'].commit, 'c1');
});

test('something newly made can be accepted too, and so can the loss of a plate solution', async () => {
  const r = rig({ a: up(0.1) }), how = { dirs: r.dirs, refs: r.refs, why: 'now also a mask', code: 'k1', commit: 'c2', date: 'd' }; await r.run(['a'], { record: true });
  r.tools.a = (v) => { v.W += 0.1; v.M = 0.3; return 'ok'; }; const rs = await r.run(['a']); assert.equal(verdicts(rs)['tools:a:M'], 'different'); assert.ok(fs.existsSync(path.join(r.dirs.results, 'tools__a__M.xisf')));
  accept({ ...how, id: 'tools:a:M' }); accept({ ...how, id: 'tools:a:answer' }); assert.equal(exitCode(await r.run(['a'])), 0);
  r.refs.items['tools:a:W'].solved = true; await r.run(['a']); accept({ ...how, id: 'tools:a:W' }); assert.equal(exitCode(await r.run(['a'])), 0);
});

test('references of a case that is gone are reported by a whole run, and can be let go with a reason', async () => {
  const r = rig({ a: up(0.1), b: up(0.2) }); await r.run(['a', 'b'], { record: true });
  assert.equal(exitCode(await r.run(['a'])), 0, 'a part of the cases was asked for'); const rs = await r.run(['a'], { whole: true }); assert.equal(exitCode(rs), 1);
  assert.deepEqual(rs.filter(x => x.verdict === 'different').map(x => x.id).sort(), ['tools:b:W', 'tools:b:answer']); assert.match(rs.at(-1).why, /case is gone/);
  for (const id of ['tools:b:W', 'tools:b:answer']) accept({ refs: r.refs, dirs: r.dirs, id, why: 'tool removed', code: 'k1', commit: 'c', date: 'd' }); assert.equal(exitCode(await r.run(['a'], { whole: true })), 0);
});

test('the code mark follows the content, not the commit', () => {
  const d = path.join(root, 'code'); fs.mkdirSync(path.join(d, 'agents'), { recursive: true }); fs.writeFileSync(path.join(d, 'agents/a.mjs'), 'one'); const a = codeId(d, ['agents']);
  assert.equal(codeId(d, ['agents']), a); fs.writeFileSync(path.join(d, 'agents/a.mjs'), 'two'); assert.notEqual(codeId(d, ['agents']), a);
});

test('the date in a file that every start of PixInsight writes again is no change of the code', () => {
  const d = path.join(root, 'made'), f = path.join(d, 'pjsr/paths.jsh'), write = (date, line) => fs.writeFileSync(f, `// Generated by scripts/setup-watcher.mjs on ${date} (darwin). Do not edit; re-run the script.\n${line}\n`);
  fs.mkdirSync(path.dirname(f), { recursive: true }); write('2026-12-24T04:19:23.926Z', '#include "a.js"'); const a = codeId(d, ['pjsr']);
  write('2026-12-24T10:06:28.050Z', '#include "a.js"'); assert.equal(codeId(d, ['pjsr']), a); write('2026-12-24T10:06:28.050Z', '#include "b.js"'); assert.notEqual(codeId(d, ['pjsr']), a);
});

test('arguments', () => {
  assert.deepEqual(parseArgs([]), { mode: 'check', only: null, record: false }); assert.deepEqual(parseArgs(['--record', '--only', 'm33']), { mode: 'check', only: 'm33', record: true });
  assert.equal(parseArgs(['--list']).mode, 'list'); assert.deepEqual(parseArgs(['--accept', 'm33:prep:x', '--why', 'because']), { mode: 'accept', id: 'm33:prep:x', why: 'because' });
  assert.throws(() => parseArgs(['--recrod']), /--recrod/); assert.throws(() => parseArgs(['--only']), /--only/); assert.throws(() => parseArgs(['--accept', 'a', '--record']), /--accept/);
});
