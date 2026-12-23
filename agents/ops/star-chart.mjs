// ============================================================================
// Two PDF charts for a field: the field itself, and where it lies in the sky (spec 2026-12-23-star-chart-design). PixInsight's
// SkyChartGenerator draws them, used as a library in an unattended instance of its own (pi-launch.mjs), from numbers that
// saveSkyObjects noted: no picture is needed. Also the command for finished pictures, `astro-tools names`.
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PI_BIN, runPixInsight } from './pi-launch.mjs';
import { withPixInsight } from './pi-own.mjs';
import { saveSkyObjects, makePlan, drawNames, isOurs, markOurs } from './sky-names-draw.mjs';

export function chartJob({ field, plan, title, gaia = [] }) {
  const m = plan.main, size = Math.max(field.width, field.height);
  return { title: m ? `${m.no} ${m.name}`.trim() : String(title).replace(/_+/g, ' ').trim(), field, faintest: plan.faintest ?? null, gaia, wide: size > 30, whereWidth: Math.min(180, Math.max(40, 1.6 * size)) };
}

/** The script: `#include` works only in a script file, and the library is silent without a settings name of its own. */
export function chartsCode(job, library) {
  return `#engine v8
#define SETTINGS_MODULE "StarChart"
#define USE_SKYCHART_LIBRARY
#include ${JSON.stringify(library)}
var job = ${JSON.stringify(job)};
function chart(file, title, landscape, width, name) {
  var e = new SkyChartEngine; e.SetDefaults(); e.pageFormat = 0; e.landscape = landscape; e.projection = job.wide || width > 60 ? 5 : 0;   // gnomonic, or equal-area for a wide field
  e.centerRA = job.field.ra; e.centerDec = job.field.dec; e.chartTitle = title; e.fieldOutline = job.field.outline; e.fieldOutlineName = name;
  if (name.length === 0) { e.rotation = job.field.rotation; e.mirrored = job.field.mirrored; }   // turned like the picture; the sky map has north up
  e.UpdateGeometry(); e.fieldWidth = width || Math.max(job.field.width, job.field.height * e.frame.width / e.frame.height) * 1.02;
  e.svgOutput = false; e.imageOutput = false; e.pdfOutput = true; e.pdfPath = file; e.UpdateGeometry();
  if (name.length === 0 && job.faintest !== null) { e.dsoLimitMagnitude = Math.max(e.DSOLimit(), job.faintest + 0.1); e.autoDSOLimit = false; }   // all that is named on the picture
  e.Render(); if (!File.exists(file)) throw new Error('nothing written: ' + JSON.stringify(e.layerErrors));
  return e.layerErrors;
}
// Beside an open PixInsight this one has settings of its own, without the Gaia files: it borrows them while it runs.
function gaia(command, paths) { var g = new Gaia; g.command = command; g.dataRelease = Gaia.DataRelease_3; g.verbosity = 0; if (paths) g.databaseFilePaths = paths; g.executeGlobal(); return g; }
var o, borrowed = false; try { if (job.gaia.length > 0 && !gaia('get-info').isValid) { borrowed = true; gaia('configure', job.gaia); }
  o = { ok: true, errors: [chart(job.chart, job.title, job.field.width > job.field.height, 0, ''), chart(job.where, 'Where ' + job.title + ' is', true, job.whereWidth, job.title)] }; } catch (x) { o = { ok: false, error: String(x && x.message || x) }; }
if (borrowed) try { gaia('configure', []); } catch (x) {}
File.writeTextFile(job.result, JSON.stringify(o));
`;
}

/** SkyChartGenerator.js of the PixInsight that would run it, or null. */
function chartTool(bin) {
  for (let d = path.dirname(bin), up = path.dirname(d); d !== up; d = up, up = path.dirname(d)) { const f = path.join(d, 'src/scripts/SkyChartGenerator/SkyChartGenerator.js'); if (fs.existsSync(f)) return f; }
  return null;
}

/** Writes <base>_chart.pdf and <base>_where.pdf: { chart, where }, or { reason }. `file` = what saveSkyObjects wrote. */
export async function makeCharts({ file, plan, title, base, workDir, force = false, launch = runPixInsight, bin = PI_BIN }) {
  const library = chartTool(bin), out = { chart: `${base}_chart.pdf`, where: `${base}_where.pdf` }, theirs = Object.values(out).find(f => fs.existsSync(f) && !isOurs(f));
  if (!library) return { reason: 'no chart tool in this PixInsight' };
  if (theirs && !force) return { reason: `${theirs} was not made here` };
  try {
    const { field, gaia } = JSON.parse(fs.readFileSync(file, 'utf8')); if (!field) return { reason: 'no coordinates for the field' };
    fs.mkdirSync(workDir, { recursive: true });
    const at = n => path.join(workDir, n), job = { ...chartJob({ field, plan, title, gaia }), chart: at('chart.pdf'), where: at('where.pdf'), result: at('result.json') }; fs.writeFileSync(at('charts.js'), chartsCode(job, library));
    const run = await launch({ script: at('charts.js'), cwd: workDir, limitMin: 3, bin });
    if (!fs.existsSync(job.result)) return { reason: `no answer from PixInsight${run.timedOut ? ' in 3 min' : ''}` };
    const r = JSON.parse(fs.readFileSync(job.result, 'utf8')); if (!r.ok) return { reason: r.error };
    for (const k of ['chart', 'where']) { fs.copyFileSync(job[k], out[k]); markOurs(out[k]); }
    return out;
  } catch (e) { return { reason: e.message }; } finally { fs.rmSync(workDir, { recursive: true, force: true }); }
}

/** `astro-tools names`: the labelled copy and the charts for a picture that is already finished. */
export async function nameFinished({ input, master, target, options, base, force }, deps = {}) {
  const { session = withPixInsight, objects = saveSkyObjects, plan: planFor = makePlan, draw = drawNames, charts = makeCharts, log = () => {} } = deps, work = fs.mkdtempSync(path.join(os.tmpdir(), 'names-')), file = path.join(work, 'sky-objects.json');
  try {
    const plan = await session(async ctx => {
      const sky = await objects(ctx, { path: master || input }, file); if (sky.reason) throw new Error(`${path.basename(master || input)}: ${sky.reason}${master ? '' : '; give the master it was made from with --master'}`);
      const p = await planFor(ctx, { xisf: input, file, runName: target, options }); if (p.reason) throw new Error(p.reason);
      log(`${p.labels.length} name(s)`); await draw(ctx, { xisf: input, plan: p, jpg: `${base}_names.jpg` }); return p;
    }, { log });
    const c = await charts({ file, plan, title: target, base, workDir: path.join(work, 'charts'), force });
    return { names: `${base}_names.jpg`, ...(c.reason ? { noCharts: c.reason } : c), named: plan.labels.map(l => l.no), ...(plan.left.length ? { noRoom: plan.left } : {}), ...(plan.unknown.length ? { notInField: plan.unknown } : {}) };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
