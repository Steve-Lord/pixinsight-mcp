// ============================================================================
// Which PixInsight a command works in: the one that is open when our watcher answers there, else one of its own that is
// closed again. (pi-launch.mjs runs a single script in an unattended instance instead, without the watcher.)
// Loads no other project module by itself: the same-image check imports it before it moves to its throwaway settings folder.
// ============================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), WATCHER = 'pixinsight-mcp-watcher';
const wait = ms => new Promise(r => setTimeout(r, ms));

const ps = (pid, what) => spawnSync('ps', ['-o', `${what}=`, '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
const pids = () => (spawnSync('pgrep', ['-x', 'PixInsight'], { encoding: 'utf8' }).stdout || '').trim().split('\n').filter(Boolean).map(Number);
/** Process id of any open PixInsight, ours or not; null = none. */
export const openPixInsight = () => pids()[0] ?? null;
export const startedAt = pid => ps(pid, 'lstart');
export const isWatcher = pid => ps(pid, 'command').includes(WATCHER);

const relaunch = realHome => new Promise((yes) => { const c = spawn(path.join(REPO, 'scripts/pi-relaunch.sh'), [], { env: { ...process.env, HOME: realHome }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('close', code => yes({ code, out })); });
const watchers = () => pids().filter(isWatcher);
/** Starts one with our watcher. `onPid` hears the process id as soon as there is one, seconds before PixInsight is ready. */
export async function startPixInsight(realHome = os.userInfo().homedir, { onPid = () => {}, launch = relaunch, find = watchers } = {}) {
  let told = null; const tell = () => { const [pid] = find(); if (pid && pid !== told) onPid(told = pid); }, look = setInterval(tell, 100);
  let r; try { r = await launch(realHome); } finally { clearInterval(look); }
  tell(); const mine = find(); if (r.code !== 0 || mine.length !== 1) { for (const p of mine) await stopPixInsight(p); throw new Error(`PixInsight did not start: ${r.out.trim().split('\n').pop()}`); }   // none was open before, so these are ours
  return mine[0];
}

/** Stops the PixInsight the check started: asks first, then insists. Never one without our watcher on its command line. */
export async function stopPixInsight(pid) {
  if (!isWatcher(pid)) return;
  for (const [sig, tries] of [['SIGTERM', 20], ['SIGKILL', 20]]) { try { process.kill(pid, sig); } catch { return; } for (let i = 0; i < tries; i++) { await wait(250); if (!pids().includes(pid)) return; } }
}

/** True when the watcher of the open PixInsight answers. */
export async function watcherAnswers(cmdDir, resDir, ms) {
  const id = crypto.randomUUID(), cmd = path.join(cmdDir, `${id}.json`), res = path.join(resDir, `${id}.json`);
  try { fs.writeFileSync(cmd, JSON.stringify({ id, timestamp: new Date().toISOString(), tool: 'list_open_images', process: '__internal__', parameters: {} })); } catch { return false; }
  try {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise(r => setTimeout(r, 100))) {
      try { if (JSON.parse(fs.readFileSync(res, 'utf8')).status !== 'running') return true; } catch { /* not there yet, or half written */ }
    }
    return false;
  } finally { fs.rmSync(cmd, { force: true }); fs.rmSync(res, { force: true }); }   // an unanswered ping must not run in a later session
}

const inOpenOne = () => { const b = path.join(os.homedir(), '.pixinsight-mcp/bridge'); return watcherAnswers(path.join(b, 'commands'), path.join(b, 'results'), 10_000); };
/** Runs fn(ctx) in the open PixInsight, or in one started for it and closed afterwards, also after an error or Ctrl-C. */
export async function withPixInsight(fn, { log = () => {}, isOpen = openPixInsight, answers = inOpenOne, start = startPixInsight, stop = stopPixInsight, makeCtx = async () => (await import('./bridge.mjs')).createBridgeContext({ log: m => log(String(m).trim()) }) } = {}) {
  if (isOpen()) { if (!await answers()) throw new Error('PixInsight is open but our watcher does not answer there. Close PixInsight, or start pjsr/pixinsight-mcp-watcher.js in it, and run the command again'); return fn(await makeCtx()); }
  let pid = null, broken = null; const onSignal = sig => { broken = sig; Promise.resolve(pid && stop(pid)).finally(() => process.exit(130)); };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
  try { log('starting PixInsight'); pid = await start(undefined, { onPid: (p) => { pid = p; if (broken) stop(p); } }); return await fn(await makeCtx()); } finally { if (pid) await stop(pid); process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal); }
}
