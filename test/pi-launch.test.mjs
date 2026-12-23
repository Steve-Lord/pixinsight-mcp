import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { piArgs, runPixInsight } from '../agents/ops/pi-launch.mjs';

const tmp = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pil-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const fakePi = (dir, body) => { const f = path.join(dir, 'fake-pi.sh'); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok, ms = 5000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };

test('builds the unattended command line', () => {
  assert.deepEqual(piArgs('/a/W.js', { automationMode: true, dir: '/x y' }),
    ['-n', '--automation-mode', '-r=/a/W.js,automationMode=true,dir=/x y', '--force-exit']);
  assert.deepEqual(piArgs('/a/W.js'), ['-n', '--automation-mode', '-r=/a/W.js', '--force-exit']);
});

test('refuses a comma, which separates PixInsight script arguments', () => {
  assert.throws(() => piArgs('/a/W.js', { dir: '/x,y' }), /comma/);
  assert.throws(() => piArgs('/a,b/W.js'), /comma/);
});

test('runs in the given folder and returns the exit code', async t => {
  const d = tmp(t), cwd = path.join(d, 'work'); fs.mkdirSync(cwd);
  const r = await runPixInsight({ script: '/a/W.js', cwd, limitMin: 1, bin: fakePi(d, 'pwd; echo "$@"; exit 7') });
  assert.equal(r.code, 7); assert.equal(r.timedOut, false);
  const log = fs.readFileSync(r.log, 'utf8');
  assert.equal(path.dirname(r.log), cwd); assert.ok(log.startsWith(cwd + '\n')); assert.match(log, /--force-exit/);
});

test('starts in the real home folder, also from a run with a throwaway HOME: PixInsight hangs without its own files', async t => {
  const d = tmp(t), was = process.env.HOME; process.env.HOME = path.join(d, 'elsewhere');
  try { const r = await runPixInsight({ script: '/a/W.js', cwd: d, limitMin: 1, bin: fakePi(d, 'echo "home=$HOME"') }); assert.match(fs.readFileSync(r.log, 'utf8'), new RegExp(`home=${os.userInfo().homedir}\n`)); } finally { process.env.HOME = was; }
});

test('stops its own process at the time limit', async t => {
  const d = tmp(t), t0 = Date.now();
  const r = await runPixInsight({ script: '/a/W.js', cwd: d, limitMin: 0.005, bin: fakePi(d, `echo $$ > ${d}/pid; exec sleep 30`) });
  assert.equal(r.timedOut, true); assert.ok(Date.now() - t0 < 5000);
  assert.equal(alive(+fs.readFileSync(path.join(d, 'pid'), 'utf8')), false);
});

test('a missing PixInsight is an error, not a hang', async t => {
  await assert.rejects(runPixInsight({ script: '/a/W.js', cwd: tmp(t), limitMin: 1, bin: '/no/such/PixInsight' }), /could not start/);
});

test('Ctrl-C stops the process it started', async t => {
  const d = tmp(t), pidFile = path.join(d, 'pid'), bin = fakePi(d, `echo $$ > ${pidFile}; exec sleep 30`);
  const runner = path.join(d, 'runner.mjs');
  fs.writeFileSync(runner, `import { runPixInsight } from ${JSON.stringify(new URL('../agents/ops/pi-launch.mjs', import.meta.url).href)};
await runPixInsight({ script: '/a/W.js', cwd: ${JSON.stringify(d)}, limitMin: 1, bin: ${JSON.stringify(bin)} });`);
  const c = spawn(process.execPath, [runner], { stdio: 'ignore', detached: true });
  const exited = new Promise(r => c.on('exit', (code, sig) => r({ code, sig })));
  assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim()));
  const pid = +fs.readFileSync(pidFile, 'utf8');
  t.after(() => { if (alive(pid)) process.kill(pid, 'SIGKILL'); });
  c.kill('SIGINT');
  assert.ok(await until(() => !alive(pid)), 'the started process is still running');
  assert.notEqual((await exited).code, 0);
});
