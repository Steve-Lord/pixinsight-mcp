// ============================================================================
// Runs one script in a new, unattended PixInsight instance and waits for it. Independent of the bridge and of any
// PixInsight the user has open. Only the process started here is ever stopped (time limit, Ctrl-C).
// Notes from the 2026-12-22 WBPP trial:
//   - the exit code is 0 even when the script's work failed: callers must check the script's own output;
//   - a second instance beside an open one has its own (empty) settings, so no Gaia database for plate solving;
//   - with a HOME that is not the user's (test runs) it hangs, so it always gets the real one;
//   - it can write stray files into the folder it is started from, hence the required cwd.
// ============================================================================
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';

export const PI_BIN = process.env.PIXINSIGHT_BIN || '/Applications/PixInsight/PixInsight.app/Contents/MacOS/PixInsight';
const KILL_AFTER_MS = 10_000;

export function piArgs(script, params = {}) {
  const parts = [script, ...Object.entries(params).map(([k, v]) => `${k}=${v}`)];
  const bad = parts.find(p => p.includes(','));
  if (bad) throw new Error(`PixInsight script arguments cannot contain a comma: ${bad}`);
  return ['-n', '--automation-mode', `-r=${parts.join(',')}`, '--force-exit'];
}

export function runPixInsight({ script, params = {}, cwd, limitMin, bin = PI_BIN }) {
  const args = piArgs(script, params), log = path.join(cwd, 'pixinsight-stdout.log'), t0 = Date.now();
  return new Promise((resolve, reject) => {
    const out = fs.openSync(log, 'w');
    const child = spawn(bin, args, { cwd, env: { ...process.env, HOME: os.userInfo().homedir }, stdio: ['ignore', out, out] });
    fs.closeSync(out);
    let timedOut = false, interrupted = null, killer = null;
    const stop = () => { child.kill('SIGTERM'); killer ??= setTimeout(() => child.kill('SIGKILL'), KILL_AFTER_MS); };
    const onSignal = sig => { interrupted = sig; stop(); };
    const limit = setTimeout(() => { timedOut = true; stop(); }, limitMin * 60_000);
    process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
    const done = () => { clearTimeout(limit); clearTimeout(killer); process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal); };
    child.on('error', e => { done(); reject(new Error(`could not start PixInsight (${bin}): ${e.message}`)); });
    child.on('exit', (code, signal) => {
      done();
      if (interrupted) return reject(new Error(`interrupted (${interrupted}); the PixInsight started here was stopped`));
      resolve({ code, signal, timedOut, minutes: (Date.now() - t0) / 60_000, log });
    });
  });
}
