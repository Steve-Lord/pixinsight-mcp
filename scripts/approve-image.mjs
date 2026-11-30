#!/usr/bin/env node
// Approve an existing finished image as the reference for a target (2026-11-30). Copies it to
// ~/.pixinsight-mcp/approved/<class>/ and registers it in agents/calibration/approved-images.json with a `target`
// field; giga-run then holds that target's sky level within +-12 % of it (agents/ops/brightness.mjs) and the class's
// other targets use it as an advisory reference. giga-run --approve does the same for a run's own export.
//
//   node scripts/approve-image.mjs --image final.xisf --target M45 --class reflection_nebula [--notes "..."] [--run run_...]
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

export const REGISTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'agents', 'calibration', 'approved-images.json');

/** Add (or replace, same path) an approved entry. Pure apart from the returned object. */
export function addApproval(registry, { dest, target, classification, source, notes = '', sourcePath = null }) {
  const reg = { ...registry, entries: (registry?.entries || []).filter(e => e.path !== dest) };
  reg.entries.push({ id: path.basename(dest, path.extname(dest)), path: dest, target, sourceVariantPath: sourcePath, classification,
    narrowband: false, starless: false, verdict: 'approved', source, notes });
  return reg;
}

function arg(argv, k) { const i = argv.indexOf(k); return i < 0 ? null : argv[i + 1]; }

async function main(argv) {
  const image = arg(argv, '--image'), target = arg(argv, '--target'), cls = arg(argv, '--class');
  if (!image || !target || !cls) { console.error('usage: node scripts/approve-image.mjs --image final.xisf --target NAME --class CLASSIFICATION [--notes ".."] [--run RUN_ID]'); return 2; }
  const src = path.resolve(image.replace(/^~(?=\/)/, os.homedir()));
  if (!fs.existsSync(src) || !/\.xisf$/i.test(src)) { console.error(`not an existing .xisf: ${src}`); return 1; }
  const dir = path.join(os.homedir(), '.pixinsight-mcp', 'approved', cls);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = (arg(argv, '--run') || new Date().toISOString().slice(0, 10)).replace(/^run_\d{4}-\d{2}-\d{2}_/, '');
  const dest = path.join(dir, `${target.replace(/[^A-Za-z0-9_.-]/g, '_')}_${stamp.replace(/[^A-Za-z0-9_.-]/g, '_')}.xisf`);
  fs.copyFileSync(src, dest);
  const reg = fs.existsSync(REGISTRY) ? JSON.parse(fs.readFileSync(REGISTRY, 'utf-8')) : { entries: [] };
  const out = addApproval(reg, { dest, target, classification: cls, sourcePath: src, notes: arg(argv, '--notes') || '',
    source: `scripts/approve-image.mjs (${arg(argv, '--run') || 'manual'}), ${new Date().toISOString()}` });
  fs.writeFileSync(REGISTRY, JSON.stringify(out, null, 2) + '\n');
  console.log(`Approved ${target} (${cls}): ${dest}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2)).then(c => process.exit(c));
