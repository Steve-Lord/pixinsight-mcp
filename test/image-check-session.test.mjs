// Same-image check: a PixInsight of our own, time limits, throwaway settings (scripts/image-check/session.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { spawn, spawnSync } from 'node:child_process';
import { startPixInsight, readLock, throwawayHome, killAfter, limited, openSession, StepTimeout } from '../scripts/image-check/session.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const never = () => new Promise(() => {}), wait = ms => new Promise(r => setTimeout(r, ms));
/** Stand-in PixInsight programs: each start gives the next process id; `answer` is what a command does. */
function rig({ open = false, answer = async c => ({ status: 'ok', result: c }), ...more } = {}) {
  const log = { started: [], stopped: [], guards: 0 }; let running = open ? 999 : null, next = 100;
  const opts = { commandMs: 40, stepMs: 400, isOpen: () => running, start: async () => { running = ++next; log.started.push(running); return running; }, stop: async (pid) => { log.stopped.push(pid); if (running === pid) running = null; },
    guard: () => { log.guards++; return () => { log.guards--; }; }, makeCtx: () => ({ pjsr: answer, send: answer, listImages: async () => [], log: 'kept' }), ...more };
  return { log, opts, crash: () => { running = null; } };
}

test('refuses when a PixInsight is already open, and leaves it alone', async () => {
  const r = rig({ open: true });
  await assert.rejects(openSession(r.opts), /PixInsight is open/);
  assert.deepEqual(r.log, { started: [], stopped: [], guards: 0 });
});

test('a command that never answers ends the step, names the command and stops only our own PixInsight', async () => {
  const r = rig({ answer: never }), s = await openSession(r.opts);
  await assert.rejects(s.step(ctx => ctx.pjsr('P.executeOn(view) // blur')), e => e instanceof StepTimeout && /did not answer.*blur/s.test(e.message));
  assert.deepEqual(r.log.stopped, [101]); assert.equal(r.log.guards, 0);
});

test('a tool that swallows the time limit still ends as a failed step', async () => {
  const s = await openSession(rig({ answer: never }).opts);
  await assert.rejects(s.step(async (ctx) => { try { await ctx.pjsr('x'); } catch { /* swallowed */ } return 'fine'; }), StepTimeout);
});

test('after a hang every further command fails at once', async () => {
  const s = await openSession(rig({ answer: never }).opts); let t = null;
  await assert.rejects(s.step(async (ctx) => { try { await ctx.pjsr('x'); } catch { /* */ } const t0 = Date.now(); try { await ctx.send('y'); } catch { /* */ } t = Date.now() - t0; }));
  assert.ok(t < 20, `${t} ms`);
});

test('the next step gets a fresh PixInsight', async () => {
  let n = 0; const r = rig({ answer: async (c) => (++n === 1 ? never() : { status: 'ok', result: c }) }), s = await openSession(r.opts);
  await assert.rejects(s.step(ctx => ctx.pjsr('a')));
  assert.equal((await s.step(ctx => ctx.pjsr('b'))).result, 'b');
  assert.deepEqual(r.log.started, [101, 102]);
});

test('a PixInsight that crashed is replaced too', async () => {
  let n = 0; const r = rig({ answer: async () => { if (++n === 1) { r.crash(); throw new Error('PixInsight process not found — it crashed.'); } return { result: 'ok' }; } }), s = await openSession(r.opts);
  await assert.rejects(s.step(ctx => ctx.pjsr('a')), /crashed/);
  assert.equal((await s.step(ctx => ctx.pjsr('b'))).result, 'ok'); assert.deepEqual(r.log.started, [101, 102]);
});

test('an ordinary error of a tool keeps the PixInsight', async () => {
  const r = rig(), s = await openSession(r.opts);
  await assert.rejects(s.step(async () => { throw new Error('bad argument'); }), /bad argument/);
  await s.step(ctx => ctx.pjsr('b')); assert.deepEqual(r.log.started, [101]);
});

test('a step that is slow without a command is limited as well', async () => {
  const s = await openSession({ ...rig().opts, stepMs: 50 });
  await assert.rejects(s.step(() => wait(5000)), e => e instanceof StepTimeout && /step/.test(e.message));
});

test('code left behind by the step limit cannot send commands into the next case', async () => {
  const r = rig(), s = await openSession({ ...r.opts, stepMs: 50 }); let late = 'nothing';
  await assert.rejects(s.step(async (ctx) => { await wait(90); try { await ctx.pjsr('stray'); late = 'sent'; } catch { late = 'refused'; } }), StepTimeout);
  await s.step(async () => wait(20)); await wait(60); assert.equal(late, 'refused');
});

test('never starts beside a PixInsight the user opened meanwhile', async () => {
  let n = 0; const r = rig({ answer: async () => (++n === 1 ? never() : {}) }), s = await openSession({ ...r.opts, stop: async (pid) => { r.log.stopped.push(pid); r.opts.isOpen = () => 999; }, isOpen: () => r.opts.isOpen() });
  await assert.rejects(s.step(ctx => ctx.pjsr('a')), StepTimeout);
  await assert.rejects(s.step(ctx => ctx.pjsr('b')), /PixInsight is open/); assert.deepEqual(r.log.started, [101]);
});

test('closing stops our PixInsight once, also after an error', async () => {
  const r = rig(), s = await openSession(r.opts); await assert.rejects(s.step(async () => { throw new Error('x'); }));
  await s.close(); await s.close(); assert.deepEqual(r.log.stopped, [101]);
});

test('while PixInsight is slowed down by a locked screen the limits wait up to eight times as long', async () => {
  const slow = async (c) => { await wait(100); return c; }, asleep = { napping: () => true };
  const s = await openSession({ ...rig({ answer: slow }).opts, ...asleep }); assert.equal(await s.step(ctx => ctx.pjsr('x')), 'x');   // the limit is 40 ms
  const t = await openSession({ ...rig().opts, stepMs: 50, ...asleep }); assert.equal(await t.step(async () => { await wait(120); return 'late'; }), 'late');
  const h = await openSession({ ...rig({ answer: never }).opts, commandMs: 10, ...asleep }), t0 = Date.now(); await assert.rejects(h.step(ctx => ctx.pjsr('hangs')), StepTimeout); assert.ok(Date.now() - t0 >= 75);
  const awake = await openSession({ ...rig({ answer: slow }).opts, napping: () => false }); await assert.rejects(awake.step(ctx => ctx.pjsr('x')), StepTimeout);
});

test('the program that ends a hanging PixInsight spares a slowed-down one for a while', async () => {
  const start = () => spawn('/bin/sleep', ['30'], { stdio: 'ignore' }), gone = p => new Promise(yes => p.on('exit', () => yes(true))), a = start(), b = start();
  const stopA = killAfter(a.pid, 1000, { pri: 'echo 46' }), stopB = killAfter(b.pid, 1000, { pri: 'echo 4' }), ended = await Promise.race([gone(a), wait(4000)]);
  assert.equal(ended, true); assert.equal(b.exitCode ?? b.signalCode, null); stopA(); stopB(); b.kill();
});

test('other parts of the bridge pass through the limiter', async () => {
  const c = limited({ log: 'kept', pjsr: async x => x }, { commandMs: 20 }); assert.equal(c.log, 'kept'); assert.equal(await c.pjsr(3), 3);
});

test('the throwaway settings folder has the bridge and the GraXpert models, and nothing of the user', () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'realhome-')); try {
    const gx = 'Library/Application Support/GraXpert/bge-ai-models'; fs.mkdirSync(path.join(real, gx, '1.0.1'), { recursive: true });
    for (const d of ['bridge/commands', 'bridge/results', 'preferences', 'prep-cache', 'agent-memory']) fs.mkdirSync(path.join(real, '.pixinsight-mcp', d), { recursive: true });
    fs.writeFileSync(path.join(real, '.pixinsight-mcp/ledger.json'), '{}'); fs.writeFileSync(path.join(real, '.pixinsight-mcp/preferences/taste.md'), 'taste');
    const h = throwawayHome(real, { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 'k', LANG: 'en' });
    assert.match(h.dir, /image-check-[A-Za-z0-9]+$/); assert.equal(h.env.HOME, h.dir); assert.equal(h.env.LANG, 'en');
    assert.deepEqual(Object.keys(h.env).filter(k => /KEY|TOKEN/.test(k)), []);
    assert.deepEqual(fs.readdirSync(path.join(h.dir, '.pixinsight-mcp')), ['bridge']); assert.ok(fs.existsSync(path.join(h.dir, gx, '1.0.1')));
    assert.equal(h.agentWasCalled(), false);
    for (const bin of [h.env.PIX_CLAUDE_BIN, 'claude']) { const r = spawnSync(bin, ['-p', 'hello'], { env: h.env }); assert.notEqual(r.status, 0); assert.equal(r.error, undefined); }
    assert.equal(h.agentWasCalled(), true);
    h.remove(); assert.equal(fs.existsSync(h.dir), false); assert.ok(fs.existsSync(path.join(real, gx, '1.0.1')), 'the real models stay'); assert.ok(fs.existsSync(path.join(real, '.pixinsight-mcp/bridge/commands')));
  } finally { fs.rmSync(real, { recursive: true, force: true }); }
});

test('asking the stand-in agent for its help text is not a call to a model', () => {
  const h = throwawayHome(os.tmpdir(), { PATH: '/usr/bin:/bin' }); spawnSync(h.env.PIX_CLAUDE_BIN, ['--help'], { env: h.env }); assert.equal(h.agentWasCalled(), false); h.remove();
});

test('preparation lets a stand-in judge decide between the recipes, on both paths', () => {
  const src = f => fs.readFileSync(path.join(REPO, 'agents/llm', f), 'utf8');
  assert.match(src('deterministic-prep.mjs'), /compare: opts\.compare \|\| createRunComparator\(brief, \{ baseDir: runDir, log \}\)/);
  assert.match(src('narrowband-prep.mjs'), /runNbTournament\(ctx, \{[^\n]*deps: \{ compare: opts\.compare \}/);
});

test('an image approved since then does not change the settings of a replay', () => {
  const h = throwawayHome(os.tmpdir(), {}); h.remove(); assert.ok(h.env.PIXINSIGHT_MCP_NO_AUTO_REFERENCE);
});

test('the process id is known while PixInsight is still starting, so a killed check leaves a note', async () => {
  let open = [], done; const noted = [], launch = () => new Promise((yes) => { done = yes; });
  const p = startPixInsight('/home', { launch, find: () => open, onPid: pid => noted.push(pid) }); await wait(150); assert.deepEqual(noted, []);
  open = [77]; await wait(300); assert.deepEqual(noted, [77]); done({ code: 0, out: '' }); assert.equal(await p, 77); assert.deepEqual(noted, [77]);
});

test('a damaged lock file is no obstacle', () => {
  const f = path.join(os.tmpdir(), `lock-${process.pid}.json`); assert.equal(readLock(f), null); fs.writeFileSync(f, '{"node": 12, "pi'); assert.deepEqual(readLock(f), {}); fs.writeFileSync(f, '{"node": 12}'); assert.deepEqual(readLock(f), { node: 12 }); fs.rmSync(f);
});
