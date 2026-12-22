// ============================================================================
// astro-tools seestar-stack: Seestar subs (or a finished WBPP colour master) -> colour master, Ha and OIII for LP
// data, starter giga-run configs and a report. WBPP does the stacking (wbpp.mjs).
// Spec: docs/superpowers/specs/2026-12-22-seestar-stack-design.md
// ============================================================================
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createBridgeContext } from './bridge.mjs';
import { cropSolve } from './finish-tools.mjs';
import { readXisfHeader, xisfKeywords } from './mosaic.mjs';
import { dualBand } from './dual-band.mjs';
import { hooConfig, rgbConfig } from './seestar-configs.mjs';
import { groupSubs, linkSubs, needGB, readSubs } from './seestar-subs.mjs';
import { runWbpp, wbppCommand } from './wbpp.mjs';

const clean = s => String(s).replace(/[^\w-]+/g, '_');
const SUFFIXES = { made: ['Ha.xisf', 'OIII.xisf', 'rgb.json', 'hoo.json', 'report.md'], stacked: ['RGB.xisf', 'RGB_full.xisf', 'wbpp.log'] };

const pixelScaleOf = h => (h.XPIXSZ > 0 && h.FOCALLEN > 0 ? Math.round(20626.5 * h.XPIXSZ / h.FOCALLEN) / 100 : undefined);

export function readMasterInfo(file) {
  const head = readXisfHeader(file), k = xisfKeywords(head), geometry = head.match(/<Image\b[^>]*\bgeometry="(\d+):(\d+):(\d+)"/);
  if (!geometry) throw new Error(`${file} is not an XISF image`);
  return { filter: k.FILTER || null, pixelScale: pixelScaleOf({ XPIXSZ: +k.XPIXSZ, FOCALLEN: +k.FOCALLEN }), solved: head.includes('PCL:AstrometricSolution'), colour: +geometry[3] >= 3 };
}

function freeGBAt(dir) {
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize / 1e9;
}

// ----------------------------------------------------------------------------
// Plate solution through the user's running PixInsight. A second instance has no star database, so WBPP cannot solve
// when PixInsight was already open.
// ----------------------------------------------------------------------------
const BRIDGE = path.join(os.homedir(), '.pixinsight-mcp/bridge');

async function watcherAnswers(cmdDir, resDir, ms) {
  const id = crypto.randomUUID(), cmd = path.join(cmdDir, `${id}.json`), res = path.join(resDir, `${id}.json`);
  try { fs.writeFileSync(cmd, JSON.stringify({ id, timestamp: new Date().toISOString(), tool: 'list_open_images', process: '__internal__', parameters: {} })); } catch { return false; }
  try {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise(r => setTimeout(r, 100))) {
      try { if (JSON.parse(fs.readFileSync(res, 'utf8')).status !== 'running') return true; } catch { /* not there yet, or half written */ }
    }
    return false;
  } finally { fs.rmSync(cmd, { force: true }); fs.rmSync(res, { force: true }); }   // an unanswered ping must not run in a later session
}

export async function solveInWatcher(file, { cmdDir = path.join(BRIDGE, 'commands'), resDir = path.join(BRIDGE, 'results'), pingMs = 10_000, solver = cropSolve, log = () => {}, ra, dec, scale } = {}) {
  if (!await watcherAnswers(cmdDir, resDir, pingMs)) return { solved: false, reason: 'the watcher is not running in PixInsight' };
  const output = file.replace(/\.xisf$/, '_solving.xisf');
  try {
    const r = await solver(createBridgeContext({ cmdDir, resDir, log }), { input: file, output, ra, dec, scale });
    if (!r.solved) return { solved: false, reason: r.error || 'the solver found no match' };
    fs.renameSync(output, file);
    return { solved: true };
  } catch (e) { return { solved: false, reason: e.message }; }
  finally { fs.rmSync(output, { force: true }); }
}

// ----------------------------------------------------------------------------
const exposureText = list => list.map(e => `${e.count} x ${e.seconds} s`).join(' + ');
const countExposures = subs => [...subs.reduce((m, s) => m.set(s.exposure, (m.get(s.exposure) || 0) + 1), new Map())].sort((a, b) => a[0] - b[0]).map(([seconds, count]) => ({ seconds, count }));

/** WBPP names the link, or a file it made from it (<link>_d.xisf ...). */
function originalOf(file, links) {
  const base = path.basename(file);
  return links.get(base) ?? [...links].find(([n, src]) => base.startsWith(n.replace(/\.fits?$/i, '')) || src === file)?.[1] ?? null;
}

function reportText({ title, used, stack, files, info, solveNote, extraction, configs, warnings, dropped, skipped }) {
  const L = [`# ${title}`, ''];
  if (used) L.push(`- Subs used: ${exposureText(used.exposures)} (${used.count} of ${used.total}, ${(used.seconds / 3600).toFixed(1)} h)`);
  if (stack) L.push(`- Stacked by WBPP in ${stack.minutes.toFixed(1)} min${stack.drizzle ? ', drizzle 1x' : ', no drizzle'}${stack.crop ? `; crop ${stack.crop}` : ''}`);
  L.push(`- Colour master: ${files.rgb}`);
  L.push(solveNote ? `- No plate solution: ${solveNote}. Colour calibration needs one. Solve the colour master with \`astro-tools crop-solve\` (PixInsight open, watcher running), then run \`seestar-stack --master <solved file> --force\`.` : `- Plate solution: yes${info.pixelScale ? `, ${info.pixelScale} arcsec per pixel` : ''}`);
  if (extraction) {
    const f = v => v.toFixed(2);
    L.push(`- Ha: ${extraction.ha}`, `- OIII: ${extraction.oiii}`,
      `- Ha leak removed from OIII: green ${f(extraction.leak.g)}, blue ${f(extraction.leak.b)}${extraction.measured ? ` (this master reads ${f(extraction.measured.g)}, ${f(extraction.measured.b)})` : ''}`);
  }
  for (const c of configs) L.push(`- Config: ${c}`);
  if (warnings.length) L.push('', '## Warnings', '', ...warnings.map(w => `- ${w}`));
  if (dropped.length) L.push('', '## Subs WBPP left out', '', ...dropped.map(d => `- ${d.file} -- ${d.reason}`));
  if (skipped.length) L.push('', '## Files not stacked', '', ...skipped.map(d => `- ${d.file} -- ${d.reason}`));
  return L.join('\n') + '\n';
}

/** Everything after the colour master exists: extraction, configs, report. */
async function finish({ name, filter, rgb, outDir, base, workDir, info, solveNote, subsText, used, stack, warnings, dropped, skipped }, d) {
  const out = s => `${base}_${s}`, configs = [], write = (f, c) => { fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n'); configs.push(f); };
  let extraction = null, failed = null;
  if (solveNote) d.log(`${filter}: no plate solution (${solveNote})`);
  const common = { name, filter, outDir, pixelScale: info.pixelScale, subsText }, colour = rgbConfig({ ...common, master: rgb });
  if (colour) write(out('rgb.json'), colour);
  else warnings.push(filter === 'UNKNOWN' ? 'The header has no FILTER, so there is no config and no Ha/OIII extraction.' : `No config: there are no colour-calibration curves for the filter ${filter}.`);
  if (filter === 'LP') {
    try {
      extraction = await d.dualBand({ input: rgb, outDir, name: path.basename(base), workDir: path.join(workDir, 'dual-band') });
      if (extraction.warning) warnings.push(extraction.warning);
      write(out('hoo.json'), hooConfig({ ...common, ha: extraction.ha, oiii: extraction.oiii, rgbConfigPath: out('rgb.json') }));
    } catch (e) {
      failed = `The Ha/OIII extraction failed: ${e.message}`;
      warnings.push(failed); d.log(failed);
      for (const s of ['Ha.xisf', 'OIII.xisf']) fs.rmSync(out(s), { force: true });
    }
  }
  fs.writeFileSync(out('report.md'), reportText({ title: `${name}, ${filter}`, used, stack, files: { rgb }, info, solveNote, extraction, configs, warnings, dropped, skipped }));
  return { filter, ok: !failed, reason: failed, solved: !solveNote, rgb, ha: extraction?.ha ?? null, oiii: extraction?.oiii ?? null, configs, report: out('report.md'), warnings };
}

async function stackGroup(g, { name, outDir, workRoot, drizzle, skipped }, d) {
  const filter = g.filter, base = path.join(outDir, `${name}_${clean(filter)}`), workDir = path.join(workRoot, clean(filter)), subsDir = path.join(workDir, 'subs');
  fs.rmSync(workDir, { recursive: true, force: true });   // only reached with --force when it exists; holds links and WBPP's files, never subs
  const links = linkSubs(g.subs, subsDir);
  d.log(`${filter}: stacking ${exposureText(g.exposures)} with WBPP`);
  const v = await d.runWbpp({ subsDir, workDir, n: g.subs.length, drizzle })
    .catch(e => { throw new Error(`${e.message}. Its work folder can be deleted: ${workDir}`); });
  if (!v.ok) { d.log(`${filter}: ${v.reason}. Work folder kept: ${workDir}`); return { filter, ok: false, solved: false, reason: v.reason, workDir }; }

  for (const s of [...SUFFIXES.made, ...SUFFIXES.stacked]) fs.rmSync(`${base}_${s}`, { force: true });   // --force: no mix of old and new
  const copy = (from, s) => { fs.copyFileSync(from, `${base}_${s}`, fs.constants.COPYFILE_FICLONE); return `${base}_${s}`; };
  const rgb = copy(v.cropped, 'RGB.xisf'), full = v.full === v.cropped ? null : copy(v.full, 'RGB_full.xisf'), warnings = [];
  copy(v.logFile, 'wbpp.log');
  if (!full) warnings.push('WBPP wrote no cropped master, so the colour master still has its uneven edges.');

  let info = d.readMaster(rgb), solveNote = null;
  if (!v.solved || !info.solved) {
    d.log(`${filter}: WBPP found no plate solution; trying the PixInsight that is open`);
    const hint = { ra: g.subs[0].ra ?? undefined, dec: g.subs[0].dec ?? undefined, scale: info.pixelScale, log: d.log }, s = await d.solve(rgb, hint);
    if (!s.solved) solveNote = s.reason;
    else {
      info = d.readMaster(rgb);
      const f = full && await d.solve(full, hint);
      if (f && !f.solved) warnings.push(`The uncropped master has no plate solution: ${f.reason}.`);
    }
  }

  const dropped = v.excluded.map(x => ({ file: originalOf(x.file, links) ?? x.file, reason: x.reason })), out = new Set(dropped.map(x => x.file));
  const usedSubs = g.subs.filter(s => !out.has(s.file)), exposures = countExposures(usedSubs);
  return finish({ name, filter, rgb, outDir, base, workDir, info, solveNote, subsText: exposureText(exposures), warnings, dropped, skipped,
    used: { exposures, count: usedSubs.length, total: g.subs.length, seconds: usedSubs.reduce((t, s) => t + (s.exposure || 0), 0) },
    stack: { minutes: v.minutes, drizzle, crop: v.crop } }, d);
}

const exitCodeOf = groups => (groups.some(g => !g.ok) ? 1 : groups.some(g => !g.solved) ? 3 : 0);
const rmIfEmpty = dir => { try { fs.rmdirSync(dir); } catch { /* not empty, or not there */ } };

export async function seestarStack({ lights = [], master = null, name, outDir, drizzle = true, keepWork = false, dryRun = false, force = false }, deps = {}) {
  const d = { runWbpp, dualBand, solve: solveInWatcher, freeGB: freeGBAt, readMaster: readMasterInfo, log: () => {}, ...deps };
  if (!lights.length === !master) throw new Error('give either --lights or --master');
  if (/[\s,]/.test(outDir)) throw new Error(`the output path has a ${outDir.includes(',') ? 'comma' : 'space'}, which PixInsight's stacking tools do not accept: ${outDir}`);
  const workRoot = path.join(outDir, '.seestar-work'), baseOf = f => path.join(outDir, `${name}_${clean(f)}`);
  const blocker = (filters, suffixes) => {
    const old = filters.flatMap(f => suffixes.map(s => `${baseOf(f)}_${s}`)).concat(filters.map(f => path.join(workRoot, clean(f)))).find(f => fs.existsSync(f));
    return old && !force ? `${old} exists${old.startsWith(workRoot) ? ' (left by an earlier run)' : ''}; pass --force to replace it` : null;
  };
  const cleanUp = (g, workDir) => {
    if (keepWork || g.workDir) return;
    if (g.ok) fs.rmSync(workDir, { recursive: true, force: true });
    else for (const s of ['out', 'subs']) fs.rmSync(path.join(workDir, s), { recursive: true, force: true });   // failed extraction: keep only its own log
    rmIfEmpty(workRoot);
  };

  if (master) {
    if (!fs.existsSync(master)) throw new Error(`file not found: ${master}`);
    const info = d.readMaster(master), filter = info.filter || 'UNKNOWN', stop = blocker([filter], SUFFIXES.made);
    if (!info.colour) throw new Error(`${master} is not a colour master`);
    if (dryRun) { d.log(`${filter} master, ${info.solved ? 'plate-solved' : 'no plate solution'}: ${master}`); if (stop) d.log(`would stop: ${stop}`); return { groups: [], exitCode: 0 }; }
    if (stop) throw new Error(stop);
    const workDir = path.join(workRoot, clean(filter));
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    for (const s of SUFFIXES.made) fs.rmSync(`${baseOf(filter)}_${s}`, { force: true });
    const g = await finish({ name, filter, rgb: master, outDir, base: baseOf(filter), workDir, info, solveNote: info.solved ? null : 'the master has none and is not changed here',
      subsText: `from ${path.basename(master)}`, warnings: [], dropped: [], skipped: [] }, d);
    cleanUp(g, workDir);
    return { groups: [g], exitCode: exitCodeOf([g]) };
  }

  const { subs, skipped } = readSubs(lights), groups = groupSubs(subs), need = Math.ceil(needGB(subs.length)), free = d.freeGB(outDir);
  for (const g of groups) d.log(`${g.filter}: ${exposureText(g.exposures)} (${g.subs.length} subs)`);
  if (skipped.length) d.log(`${skipped.length} file(s) not stacked: ${skipped.map(s => `${path.basename(s.file)} (${s.reason})`).join(', ')}`);
  const stop = blocker(groups.map(g => g.filter), [...SUFFIXES.made, ...SUFFIXES.stacked]) || (free < need ? `${Math.floor(free)} GB free, but this stack needs ${need} GB while it runs` : null);
  if (dryRun) {
    d.log(`Disk space needed while it runs: ${need} GB (${Math.floor(free)} GB free)`);
    for (const g of groups) { const w = path.join(workRoot, clean(g.filter)); d.log(wbppCommand({ subsDir: path.join(w, 'subs'), workDir: w })); }
    if (stop) d.log(`would stop: ${stop}`);
    return { groups: [], exitCode: 0 };
  }
  if (stop) throw new Error(stop);
  fs.mkdirSync(outDir, { recursive: true });
  const done = [];
  for (const g of groups) {
    const r = await stackGroup(g, { name, outDir, workRoot, drizzle, skipped }, d);
    cleanUp(r, path.join(workRoot, clean(g.filter)));
    done.push(r);
  }
  return { groups: done, exitCode: exitCodeOf(done) };
}
