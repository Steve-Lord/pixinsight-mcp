// ============================================================================
// GraXpert AI background extraction (BGE) through the GraXpert command line (2026-11-30).
//
// Validated on this Mac with GraXpert 4.0.0 "Charon", BGE model 1.0.1, on the Bubble linear master (2870x2223):
// CoreML and CPU gave identical output (max diff 7e-9); CPU was faster (5 s vs 7 s), so CPU is the default and
// CoreML is never needed. GraXpert's DENOISE is deliberately not wrapped: its CoreML path fails on macOS without
// an unreleased fix (batch-size override), and NoiseXTerminator covers denoising.
//
// GraXpert writes the result with the FITS keywords but WITHOUT the astrometric solution (SPCC needs it next), so
// the result's pixels are copied back into the original window: view id, keywords and solution stay intact.
// ============================================================================
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';

const MAC_APP = '/Applications/GraXpert.app/Contents/MacOS/GraXpert';
const MODEL_DIRS = {
  darwin: path.join(os.homedir(), 'Library/Application Support/GraXpert/bge-ai-models'),
  linux: path.join(os.homedir(), '.local/share/GraXpert/bge-ai-models'),
  win32: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'GraXpert/GraXpert/bge-ai-models'),
};

/** GraXpert executable: $GRAXPERT_PATH, else the macOS app; null when not found. */
export function graxpertPath(env = process.env, exists = fs.existsSync) {
  if (env.GRAXPERT_PATH) return exists(env.GRAXPERT_PATH) ? env.GRAXPERT_PATH : null;
  return exists(MAC_APP) ? MAC_APP : null;
}

/** Locally cached BGE model versions, newest first (directories named like 1.0.1 holding model.onnx). */
export function localBgeVersions(dir = MODEL_DIRS[process.platform], exists = fs.existsSync, readdir = fs.readdirSync) {
  if (!dir || !exists(dir)) return [];
  const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d; } return 0; };
  return readdir(dir).filter(v => /^\d+(\.\d+)*$/.test(v) && exists(path.join(dir, v, 'model.onnx'))).sort(cmp);
}

export function graxpertAvailable() {
  return !!graxpertPath() && localBgeVersions().length > 0;
}

export const BGE_DEFAULTS = { correction: 'Subtraction', smoothing: 0.1, gpu: false };

/** Command-line arguments for one BGE run. `output` is the base path without extension. */
export function graxpertBgeArgs({ input, output, aiVersion, correction = BGE_DEFAULTS.correction, smoothing = BGE_DEFAULTS.smoothing, gpu = BGE_DEFAULTS.gpu, background = false }) {
  if (!['Subtraction', 'Division'].includes(correction)) throw new Error(`correction must be Subtraction or Division (got ${correction})`);
  const s = Number(smoothing);
  if (!(s >= 0 && s <= 1)) throw new Error(`smoothing must be in [0, 1] (got ${smoothing})`);
  if (!aiVersion) throw new Error('aiVersion is required (pin a locally cached model so GraXpert never downloads one)');
  const args = ['-cli', '-cmd', 'background-extraction', input, '-output', output, '-ai_version', aiVersion,
    '-correction', correction, '-smoothing', String(s), '-gpu', gpu ? 'true' : 'false'];
  if (background) args.push('-bg');
  return args;
}

function run(exe, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const log = `${stdout || ''}${stderr || ''}`;
      if (err) { err.log = log; reject(err); } else resolve(log);
    });
  });
}

const q = s => JSON.stringify(String(s));

/**
 * GraXpert BGE on a PixInsight view, in place. Returns { aiVersion, correction, smoothing, providers, seconds }.
 * opts: { correction, smoothing, gpu, keepTemp, timeoutMs, exe, aiVersion }
 */
export async function runGraxpertBge(ctx, viewId, opts = {}) {
  const exe = opts.exe || graxpertPath();
  if (!exe) throw new Error('GraXpert not found (install /Applications/GraXpert.app or set GRAXPERT_PATH)');
  const aiVersion = opts.aiVersion || localBgeVersions()[0];
  if (!aiVersion) throw new Error('no GraXpert background-extraction model is cached locally; open GraXpert once to download it');
  const dir = path.join(os.tmpdir(), 'pixinsight-mcp-graxpert', crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  const input = path.join(dir, 'in.xisf'), outBase = path.join(dir, 'out'), output = outBase + '.xisf';
  const id = String(viewId).replace(/'/g, '');
  try {
    let r = await ctx.pjsr(`var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('view not found: ${id}');
      var s = w.mainView.image, t = new ImageWindow(s.width, s.height, s.numberOfChannels, 32, true, s.isColor, 'GX_TMP');
      t.mainView.beginProcess(); t.mainView.image.assign(s); t.mainView.endProcess();
      var ok = t.saveAs(${q(input)}, false, false, false, false); t.forceClose(); if (!ok) throw new Error('could not save the GraXpert input'); 'ok';`);
    if (r.status === 'error') throw new Error('export for GraXpert failed: ' + (r.error?.message || r.message));
    const t0 = Date.now();
    let log;
    try { log = await run(exe, graxpertBgeArgs({ input, output: outBase, aiVersion, correction: opts.correction, smoothing: opts.smoothing, gpu: opts.gpu }), opts.timeoutMs || 600000); }
    catch (e) { throw new Error(`GraXpert failed (${e.code ?? e.signal ?? 'error'}): ${String(e.log || e.message).split('\n').filter(l => /error|exception|traceback/i.test(l)).slice(-3).join(' | ') || e.message}`); }
    const seconds = (Date.now() - t0) / 1000;
    if (!fs.existsSync(output)) throw new Error(`GraXpert wrote no output (${output}); log tail: ${log.split('\n').slice(-4).join(' | ')}`);
    r = await ctx.pjsr(`var w = ImageWindow.windowById('${id}'), a = ImageWindow.open(${q(output)}); for (var i = 1; i < a.length; i++) a[i].forceClose();
      var g = a[0].mainView.image, s = w.mainView.image;
      if (g.width !== s.width || g.height !== s.height || g.numberOfChannels !== s.numberOfChannels) { a[0].forceClose(); throw new Error('GraXpert result geometry differs: ' + g.width + 'x' + g.height + 'x' + g.numberOfChannels); }
      w.mainView.beginProcess(); s.assign(g); w.mainView.endProcess(); a[0].forceClose(); 'ok';`);
    if (r.status === 'error') throw new Error('loading the GraXpert result failed: ' + (r.error?.message || r.message));
    const providers = (log.match(/Used providers : (\[[^\]]*\])/) || [])[1] || 'unknown';
    return { aiVersion, correction: opts.correction || BGE_DEFAULTS.correction, smoothing: opts.smoothing ?? BGE_DEFAULTS.smoothing, providers, seconds };
  } finally {
    if (!opts.keepTemp) fs.rmSync(dir, { recursive: true, force: true });
  }
}
