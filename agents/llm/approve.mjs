// Approving an image: copy it to a durable per-class folder and add an 'approved' entry to the back-test registry
// (agents/calibration/approved-images.json), so the registry does not rot when old runs are pruned. Used by
// giga-run --approve (approveExport) and by pick.mjs --approve (the user's chosen tournament finalist).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { thumbPathFor, preferencesDir } from './preferences.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REGISTRY_PATH = path.join(__dirname, '..', 'calibration', 'approved-images.json');
export const APPROVED_DIR = path.join(os.homedir(), '.pixinsight-mcp', 'approved');

/** @returns {{ dest: string, entry: object }} */
export function approveImage({ classification, targetName, runId, xisfPath, variantPath, narrowband = false, starless = false,
  registryPath = REGISTRY_PATH, approvedDir = APPROVED_DIR, thumbSrc = null, prefsDir = preferencesDir(), sourceLabel = 'giga-run --approve' }) {
  const run = String(runId);
  const shortRun = run.replace(/^run_\d{4}-\d{2}-\d{2}_/, '');
  const dir = path.join(approvedDir, classification);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${String(targetName).replace(/[^A-Za-z0-9_.-]/g, '_')}_${shortRun}.xisf`);
  fs.copyFileSync(xisfPath, dest);
  const reg = fs.existsSync(registryPath) ? JSON.parse(fs.readFileSync(registryPath, 'utf-8')) : { entries: [] };
  reg.entries = (reg.entries || []).filter(e => e.path !== dest);
  const entry = {
    id: `${String(targetName).replace(/[^A-Za-z0-9_]/g, '_')}_${shortRun}`,
    path: dest,
    target: targetName,
    sourceVariantPath: variantPath,
    classification,
    narrowband: !!narrowband,
    starless: !!starless,
    verdict: 'approved',
    source: `${sourceLabel} (${run}), ${new Date().toISOString()}`,
    notes: '',
  };
  reg.entries.push(entry);
  fs.mkdirSync(path.dirname(registryPath), { recursive: true });
  fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2) + '\n');
  if (thumbSrc && fs.existsSync(thumbSrc)) {
    const t = thumbPathFor(prefsDir, dest);
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.copyFileSync(thumbSrc, t);
  }
  return { dest, entry };
}
