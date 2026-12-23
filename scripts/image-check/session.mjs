// Same-image check: a PixInsight of our own and a throwaway settings folder. The user's PixInsight, settings, ledger and
// caches are never touched; no model can be called (a stand-in agent leaves a mark instead).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { openPixInsight, startPixInsight, stopPixInsight } from '../../agents/ops/pi-own.mjs';

export { openPixInsight, startedAt, isWatcher, startPixInsight, stopPixInsight } from '../../agents/ops/pi-own.mjs';

const MODELS = 'Library/Application Support/GraXpert/bge-ai-models';

/** Links in `dir` what a home folder needs for PixInsight work: the bridge and GraXpert's models, nothing else. */
export function linkHome(realHome, dir) {
  for (const rel of ['.pixinsight-mcp/bridge', MODELS]) { const from = path.join(realHome, rel); if (!fs.existsSync(from)) continue; fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.symlinkSync(from, path.join(dir, rel)); }
}

/** A home folder that holds only links to the bridge and GraXpert's models. `env` is for this process and its children. */
export function throwawayHome(realHome, env = process.env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-check-')), bin = path.join(dir, 'bin'), mark = path.join(dir, 'agent-was-called'); linkHome(realHome, dir);
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\n[ "$1" = "--help" ] || echo called >> '${mark}'\nexit 1\n`, { mode: 0o755 });
  const kept = Object.fromEntries(Object.entries(env).filter(([k]) => !/API_KEY|AUTH_TOKEN|OAUTH/.test(k)));
  return { dir, env: { ...kept, HOME: dir, PATH: `${bin}:${env.PATH || ''}`, PIX_CLAUDE_BIN: path.join(bin, 'claude'), PIXINSIGHT_MCP_NO_AUTO_REFERENCE: '1' }, agentWasCalled: ({ forget = false } = {}) => { const was = fs.existsSync(mark); if (forget) fs.rmSync(mark, { force: true }); return was; }, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** What a check that is running, or was cut off, noted about itself: null = none, {} = unreadable. */
export const readLock = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : {}; } };

export class StepTimeout extends Error { constructor(m) { super(m); this.name = 'StepTimeout'; } }
/** PixInsight's trouble, not the code's: nothing can be said about the images. */
export const isOutage = e => e instanceof StepTimeout || /PixInsight process not found|a PixInsight is open|PixInsight did not start/.test(e?.message);
const WAITS = new Set(['pjsr', 'send', 'listImages', 'detectNewImages', 'ping']);

const NAP = 8;   // PixInsight is that much slower at most while the screen is locked: macOS lowers its priority to 4 (pjsr-gotchas.md)
const priority = pid => `ps -o pri= -p ${Number(pid)}`, isNapping = pid => Number(spawnSync('/bin/sh', ['-c', priority(pid)], { encoding: 'utf8' }).stdout || 99) <= 4;
/** Calls `late` after `ms`, or up to NAP times later while PixInsight is slowed down. Returns what stops it. */
function deadline(ms, napping, late) { let n = 1, t = setTimeout(function due() { if (n++ < NAP && napping()) t = setTimeout(due, ms); else late(); }, ms); return () => clearTimeout(t); }

/** The bridge with a limit per command. After a hang, a crash or end(error) every further command fails at once. */
export function limited(ctx, { commandMs, onHang = () => {}, napping = () => false }) {
  let dead = null; const made = {};
  const wrap = (name, fn) => async (...args) => {
    if (dead) throw dead;
    let stop; const late = new Promise((_, no) => { stop = deadline(commandMs, napping, () => {
      const what = String(args.find(a => typeof a === 'string') || name).replace(/\s+/g, ' ').slice(0, 160);
      if (!dead) { dead = new StepTimeout(`PixInsight did not answer within ${commandMs / 1000} s: ${what}`); onHang(dead); } no(dead);
    }); });
    try { return await Promise.race([fn.apply(ctx, args), late]); }
    catch (e) { if (/PixInsight process not found/.test(e?.message)) dead ||= e; throw e; } finally { stop(); }
  };
  return new Proxy(ctx, { get: (t, k) => (WAITS.has(k) && typeof t[k] === 'function' ? (made[k] ||= wrap(k, t[k])) : k === 'died' ? dead : k === 'end' ? (e) => { dead ||= e; } : t[k]) });
}

/**
 * One PixInsight for the whole check, replaced after a hang or a crash.
 * step(fn, { ms }) runs fn(ctx); it rejects when a command or the step took too long, even if the tool swallowed that.
 */
export async function openSession({ start = startPixInsight, stop = stopPixInsight, isOpen = openPixInsight, guard = killAfter, napping = isNapping, makeCtx, commandMs = 90_000, stepMs = 300_000 }) {
  let pid = null, ctx = null, closed = false;
  const open = async () => {
    if (isOpen()) throw new Error('a PixInsight is open. The check closes all images, so it needs one of its own: save your work, close PixInsight and start the check again');
    pid = await start(); if (closed) { await stop(pid); throw new Error('stopped'); }
    ctx = limited(makeCtx(), { commandMs, onHang: () => end(), napping: () => pid && napping(pid) });
  };
  let ending = Promise.resolve();
  const end = () => { const p = pid; pid = null; ctx = null; if (p) ending = ending.then(() => stop(p)); return ending; };
  await open();
  return {
    pid: () => pid,
    async step(fn, { ms = stepMs } = {}) {
      await ending; if (!ctx) await open();
      const mine = ctx, release = guard(pid, ms + 20_000); let stopLimit;
      const late = new Promise((_, no) => { stopLimit = deadline(ms, () => pid && napping(pid), () => no(new StepTimeout(`the step took more than ${ms / 1000} s`))); });
      try { const r = await Promise.race([Promise.resolve().then(() => fn(mine)), late]); if (mine.died) throw mine.died; return r; }
      catch (e) { const died = mine.died; if (died || e instanceof StepTimeout || !isOpen()) { mine.end(e); await end(); } throw died || e; }
      finally { stopLimit(); release(); }
    },
    async close() { closed = true; await end(); },
  };
}

/** For code that blocks Node (a script run inside a tool): another process ends PixInsight, and the code sees a crash. */
export function killAfter(pid, ms, { pri = priority(pid) } = {}) {
  const c = spawn('/bin/sh', ['-c', `n=1; while sleep ${Math.ceil(ms / 1000)}; do [ $n -lt ${NAP} ] && [ "$(${pri})" -le 4 ] && { n=$((n+1)); continue; }; break; done; kill -9 ${Number(pid)}`], { detached: true, stdio: 'ignore' }); c.unref();
  return () => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* already gone */ } };
}
