// Names and charts for the pictures of a run (spec 2026-12-23-star-chart-design), after they are written: an error here costs a
// labelled copy, never a picture. The names are chosen and placed once, on the first picture, and drawn on all of them.
import fs from 'node:fs';
import path from 'node:path';
import { makePlan, drawNames, exportNames, saveSkyObjects } from '../ops/sky-names-draw.mjs';
import { makeCharts } from '../ops/star-chart.mjs';

export const SKY_FILE = 'sky-objects.json', PLAN_FILE = 'names.json';   // in the run's folder
const PARTS = { plan: makePlan, draw: drawNames, charts: makeCharts };

/** Before the pictures: the objects of the field, while something with the picture's coordinates is at hand. `from`: { view } or { path }. */
export async function noteObjects({ ctx, config, from, dir, log = console.log, save = saveSkyObjects }) {
  if (config.names === false) return { reason: 'names are off' };
  const r = await save(ctx, from, path.join(dir, SKY_FILE)); log(`  Known objects in the field: ${r.reason ? `none (${r.reason})` : r.objects}`); return r;
}

/**
 * `exported`: what <target>_giga is: { sameAs: label } of a finalist, or { xisf } when it was exported on its own.
 * `baseRunDir`: the run this one started from; it holds the object list when this one had no preparation.
 */
export async function nameRun({ ctx, runDir, baseRunDir = null, config, targetName, outputDir, finalistsJson = null, exported = {}, log = console.log, parts = {} }) {
  const P = { ...PARTS, ...parts }, base = path.join(outputDir, `${targetName}_giga`), done = { names: null, charts: null };
  try {
    if (config.names === false) { log('  Names: off'); return done; }
    const file = [runDir, baseRunDir].filter(Boolean).map(d => path.join(d, SKY_FILE)).find(f => fs.existsSync(f));
    if (!file) throw new Error('no object list for this run');
    const rec = finalistsJson ? JSON.parse(fs.readFileSync(finalistsJson, 'utf8')) : null, pictures = [...(rec?.finalists || [])], own = exported.xisf ? { label: 'export', xisf: exported.xisf, jpg: {} } : null;
    if (own) pictures.push(own);
    const plan = await P.plan(ctx, { xisf: pictures[0].xisf, file, runName: targetName, options: config.names || {} });
    if (plan.reason) throw new Error(plan.reason);
    fs.writeFileSync(path.join(runDir, PLAN_FILE), JSON.stringify(plan));
    const failed = [];
    for (const p of pictures) {
      try { p.jpg = { ...p.jpg, names: await P.draw(ctx, { xisf: p.xisf, plan, jpg: p === own ? path.join(runDir, 'export_names.jpg') : p.xisf.replace(/\.xisf$/i, '_names.jpg') }) }; } catch (e) { failed.push(`${p.label}: ${e.message}`); }
    }
    done.names = (own || pictures.find(p => p.label === exported.sameAs))?.jpg.names || null;
    const [first, ...more] = plan.labels.map(l => l.no), many = pictures.length - (own && rec ? 1 : 0);
    log(`  Names: ${first || 'none'}${more.length ? ` and ${more.length} other${more.length > 1 ? 's' : ''}` : ''} on ${many} picture${many > 1 ? 's' : ''}${plan.left.length ? `; no room for ${plan.left.join(', ')}` : ''}${plan.unknown.length ? `; not in this field: ${plan.unknown.join(', ')}` : ''}${failed.length ? `; failed: ${failed.join('; ')}` : ''}`);
    let charts; try { charts = await P.charts({ file, plan, title: targetName, base: finalistsJson ? finalistsJson.replace(/_finalists\.json$/, '') : path.join(outputDir, `${targetName}_${path.basename(runDir).split('_').pop()}`), workDir: path.join(runDir, 'charts') }); } catch (e) { charts = { reason: e.message }; }
    if (charts.reason) log(`  Charts: none (${charts.reason})`); else done.charts = charts;
    if (rec) fs.writeFileSync(finalistsJson, JSON.stringify({ ...rec, ...(done.charts ? { charts: done.charts } : {}) }, null, 2));
  } catch (e) { log(`  Names: none (${e.message})`); }
  finally {
    try { const { kept } = exportNames(base, done); if (kept.length) log(`  Names: ${kept.join(', ')} left alone, not made here`); } catch (e) { log(`  Names: not exported (${e.message})`); }
  }
  return done;
}

/** The same names on a version steered later; null for a run without names or when the picture's size changed. */
export async function nameSteered({ ctx, runDir, xisf, jpg, log = () => {}, parts = {} }) {
  const f = path.join(runDir, PLAN_FILE); if (!fs.existsSync(f)) return null;
  try { return await (parts.draw || PARTS.draw)(ctx, { xisf, plan: JSON.parse(fs.readFileSync(f, 'utf8')), jpg }); } catch (e) { log(`  Names: none (${e.message})`); return null; }
}
