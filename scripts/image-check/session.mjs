// Same-image check: a PixInsight of our own and a throwaway settings folder. The user's PixInsight, settings, ledger and
// caches are never touched; no model can be called (a stand-in agent leaves a mark instead).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELS = 'Library/Application Support/GraXpert/bge-ai-models', WATCHER = 'pixinsight-mcp-watcher';
const wait = ms => new Promise(r => setTimeout(r, ms));

/** A home folder that holds only links to the bridge and GraXpert's models. `env` is for this process and its children. */
export function throwawayHome(realHome, env = process.env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-check-')), bin = path.join(dir, 'bin'), mark = path.join(dir, 'agent-was-called');
  const link = (rel) => { const from = path.join(realHome, rel); if (!fs.existsSync(from)) return; fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.symlinkSync(from, path.join(dir, rel)); };
  link('.pixinsight-mcp/bridge'); link(MODELS);
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\n[ "$1" = "--help" ] || echo called >> '${mark}'\nexit 1\n`, { mode: 0o755 });
  const kept = Object.fromEntries(Object.entries(env).filter(([k]) => !/API_KEY|AUTH_TOKEN|OAUTH/.test(k)));
  return { dir, env: { ...kept, HOME: dir, PATH: `${bin}:${env.PATH || ''}`, PIX_CLAUDE_BIN: path.join(bin, 'claude'), PIXINSIGHT_MCP_NO_AUTO_REFERENCE: '1' }, agentWasCalled: ({ forget = false } = {}) => { const was = fs.existsSync(mark); if (forget) fs.rmSync(mark, { force: true }); return was; }, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** What a check that is running, or was cut off, noted about itself: null = none, {} = unreadable. */
export const readLock = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : {}; } };

/** Notes what is in `file` (or that there is none) in `keep` and returns what puts it back. A note an interrupted check left is the older truth. */
export function setAside(file, keep) {
  if (!fs.existsSync(keep)) fs.writeFileSync(keep, JSON.stringify(fs.existsSync(file) ? { text: fs.readFileSync(file, 'utf8') } : {}));
  return () => { if (!fs.existsSync(keep)) return; const { text } = JSON.parse(fs.readFileSync(keep, 'utf8')); if (text === undefined) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, text); fs.rmSync(keep); };
}

export class StepTimeout extends Error { constructor(m) { super(m); this.name = 'StepTimeout'; } }
/** PixInsight's trouble, not the code's: nothing can be said about the images. */
export const isOutage = e => e instanceof StepTimeout || /PixInsight process not found|a PixInsight is open|PixInsight did not start/.test(e?.message);
const WAITS = new Set(['pjsr', 'send', 'listImages', 'detectNewImages', 'ping']);

/** The bridge with a limit per command. After a hang, a crash or end(error) every further command fails at once. */
export function limited(ctx, { commandMs, onHang = () => {} }) {
  let dead = null; const made = {};
  const wrap = (name, fn) => async (...args) => {
    if (dead) throw dead;
    let timer; const late = new Promise((_, no) => { timer = setTimeout(() => {
      const what = String(args.find(a => typeof a === 'string') || name).replace(/\s+/g, ' ').slice(0, 160);
      if (!dead) { dead = new StepTimeout(`PixInsight did not answer within ${commandMs / 1000} s: ${what}`); onHang(dead); } no(dead);
    }, commandMs); });
    try { return await Promise.race([fn.apply(ctx, args), late]); }
    catch (e) { if (/PixInsight process not found/.test(e?.message)) dead ||= e; throw e; } finally { clearTimeout(timer); }
  };
  return new Proxy(ctx, { get: (t, k) => (WAITS.has(k) && typeof t[k] === 'function' ? (made[k] ||= wrap(k, t[k])) : k === 'died' ? dead : k === 'end' ? (e) => { dead ||= e; } : t[k]) });
}

/**
 * One PixInsight for the whole check, replaced after a hang or a crash.
 * step(fn, { ms }) runs fn(ctx); it rejects when a command or the step took too long, even if the tool swallowed that.
 */
export async function openSession({ start = startPixInsight, stop = stopPixInsight, isOpen = openPixInsight, guard = killAfter, makeCtx, commandMs = 90_000, stepMs = 300_000 }) {
  let pid = null, ctx = null, closed = false;
  const open = async () => {
    if (isOpen()) throw new Error('a PixInsight is open. The check closes all images, so it needs one of its own: save your work, close PixInsight and start the check again');
    pid = await start(); if (closed) { await stop(pid); throw new Error('stopped'); }
    ctx = limited(makeCtx(), { commandMs, onHang: () => end() });
  };
  let ending = Promise.resolve();
  const end = () => { const p = pid; pid = null; ctx = null; if (p) ending = ending.then(() => stop(p)); return ending; };
  await open();
  return {
    pid: () => pid,
    async step(fn, { ms = stepMs } = {}) {
      await ending; if (!ctx) await open();
      const mine = ctx, release = guard(pid, ms + 20_000); let timer;
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new StepTimeout(`the step took more than ${ms / 1000} s`)), ms); });
      try { const r = await Promise.race([Promise.resolve().then(() => fn(mine)), late]); if (mine.died) throw mine.died; return r; }
      catch (e) { const died = mine.died; if (died || e instanceof StepTimeout || !isOpen()) { mine.end(e); await end(); } throw died || e; }
      finally { clearTimeout(timer); release(); }
    },
    async close() { closed = true; await end(); },
  };
}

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

/** For code that blocks Node (a script run inside a tool): another process ends PixInsight, and the code sees a crash. */
export function killAfter(pid, ms) {
  const c = spawn('/bin/sh', ['-c', `sleep ${Math.ceil(ms / 1000)}; kill -9 ${Number(pid)}`], { detached: true, stdio: 'ignore' }); c.unref();
  return () => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* already gone */ } };
}
