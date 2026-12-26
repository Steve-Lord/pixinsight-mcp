// ============================================================================
// Widefield mosaic, the command: a plan file with finished, plate-solved panel masters -> one solved mosaic with the outline
// filled, and the config for a run; `finishWidefield` finishes the picture that run leaves. The joining is widefield.mjs,
// the finishing steps are finish-field.mjs; here is what needs PixInsight, the order, and what may be reused or replaced.
// CLI: scripts/astro-tools.mjs widefield. It never starts a run.
// ============================================================================
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { runGC, runPerChannelABE } from './gradient.mjs';
import { nxtSettings } from './rc-astro.mjs';
import { resolveSpccProfile, loadSpccCurves } from './spcc-profile.mjs';
import { cropSolve, starSplit, parseResult } from './finish-tools.mjs';
import { readXisf, readXisfHeader, parseXisfImage, writeXisf, writePng } from './mosaic.mjs';
import { withPixInsight } from './pi-own.mjs';
import { PROJECTIONS, planGalacticCanvas, gridPoints, makeGrid, skyAt, pickReference, matchPanels, joinPanels, coverageOf, fillOutline, draftPanels, previewOf } from './widefield.mjs';
import { readPicture, writePicture, skyBlocks, fitSky, subtractSky, starColour, screen, lift, outline } from './finish-field.mjs';

const VERSION = 1;   // of the panel preparation and the joining: a change that alters pixels raises it, so that nothing old is reused
const q = JSON.stringify, D = 180 / Math.PI, json = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const shaOf = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sh = p => (/[^\w@%+=:,.\/~-]/.test(p) ? `'${p.replace(/'/g, `'\\''`)}'` : p);   // for a command line
/** Runs fn with a new folder inside `dir` that is gone afterwards; a folder that was there before is never touched. */
async function inWork(dir, fn) { fs.mkdirSync(dir, { recursive: true }); const work = fs.mkdtempSync(path.join(dir, '.widefield-')); try { return await fn(work); } finally { fs.rmSync(work, { recursive: true, force: true }); } }
const writeText = (f, t) => { fs.writeFileSync(`${f}.part`, t); fs.renameSync(`${f}.part`, f); };

// ---------- the plan ----------
const KEYS = ['name', 'outDir', 'projection', 'scale', 'reference', 'panels'], PANEL_KEYS = ['id', 'master', 'filterSet', 'red', 'green', 'blue', 'sensorQE', 'whiteReference', 'denoise', 'match', 'pixelScale', 'prepared'];
const positive = v => typeof v === 'number' && v > 0 && Number.isFinite(v), known = (o, keys, where) => Object.keys(o).filter(k => !keys.includes(k) && !k.startsWith('_')).map(k => `${where}"${k}" is not a setting (known: ${keys.join(', ')})`);

/** Every file the command writes for a plan. */
export function planFiles({ name, outDir }) {
  const f = s => path.join(outDir, `${name}_${s}`);
  return { linear: f('linear.xisf'), filled: f('filled.xisf'), coverage: f('coverage.xisf'), preview: f('preview.png'), config: f('config.json'), report: f('report.json'), draft: p => f(`draft_${p}.png`), panels: path.join(outDir, 'panels'), finish: path.join(outDir, 'finish') };
}

/** Reads and checks a plan. All faults are named in one message, before PixInsight is started. */
export function readPlan(file, { curves = loadSpccCurves } = {}) {
  if (!fs.existsSync(file)) throw new Error(`no plan at ${file}`);
  let raw; try { raw = json(file); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
  const at = p => path.resolve(path.dirname(path.resolve(file)), String(p).replace(/^~(?=\/)/, process.env.HOME)), bad = known(raw, KEYS, ''), list = Array.isArray(raw.panels) ? raw.panels : [];
  if (!/^[\w-]+$/.test(raw.name || '')) bad.push(`name "${raw.name ?? ''}" may hold only letters, digits, - and _`); if (!raw.outDir) bad.push('outDir is missing');
  const plan = { name: raw.name, outDir: raw.outDir && at(raw.outDir), projection: raw.projection ?? 'plate-carree', scale: raw.scale ?? null, reference: raw.reference ?? null };
  if (!PROJECTIONS.includes(plan.projection)) bad.push(`projection must be ${PROJECTIONS.join(' or ')} (got ${plan.projection})`); if (plan.scale !== null && !positive(plan.scale)) bad.push(`scale must be arcsec per pixel, larger than 0 (got ${plan.scale})`);
  if (list.length < 2) bad.push('a mosaic needs at least two panels'); if (plan.reference !== null && !list.some(p => p.id === plan.reference)) bad.push(`reference ${plan.reference} is not one of the panels`);
  const files = plan.outDir && planFiles(plan), own = files && [files.linear, files.filled, files.coverage], seen = new Set();
  plan.panels = list.map((p, n) => {
    const id = p.id ?? `panel ${n + 1}`, say = m => bad.push(`${id}: ${m}`), master = p.master ? at(p.master) : null; bad.push(...known(p, PANEL_KEYS, `${id}: `));
    if (!/^[A-Za-z]\w*$/.test(p.id || '')) say('id must start with a letter and hold only letters, digits and _'); if (seen.has(p.id)) bad.push(`two panels are called ${p.id}`); seen.add(p.id);
    const out = { id: p.id, master, match: p.match ?? 'per-channel', pixelScale: p.pixelScale ?? null, prepared: p.prepared === true, denoise: p.denoise ?? null, spcc: null };
    if (!['per-channel', 'common'].includes(out.match)) say(`match must be per-channel or common (got ${out.match})`); if (out.pixelScale !== null && !positive(out.pixelScale)) say(`pixelScale must be larger than 0 (got ${out.pixelScale})`);
    if (out.denoise && !(out.denoise.amount > 0 && out.denoise.amount <= 1 && (out.denoise.detail === undefined || (out.denoise.detail >= 0 && out.denoise.detail <= 1)))) say('denoise needs an amount from 0 to 1, and detail, if given, from 0 to 1');
    if (!master) say('master is missing'); else if (!fs.existsSync(master)) say(`no file ${master}`); else if (own?.includes(master) || (files && master.startsWith(files.panels + path.sep) && !out.prepared)) say(`${master} is this command's own output`);
    else {
      try { const h = readXisfHeader(master), g = parseXisfImage(h, master); if (g.C !== 3) say(`${path.basename(master)} has ${g.C} channel(s), a colour master with 3 channels is needed`); if (!/PCL:AstrometricSolution|name="CTYPE1"/.test(h)) say(`${path.basename(master)} has no plate solution. Solve it first: node scripts/astro-tools.mjs crop-solve --in ${sh(master)} --out ${sh(`${master.replace(/\.xisf$/i, '')}_wcs.xisf`)}`); } catch (e) { say(e.message); }
    }
    if (!out.prepared) { const spcc = Object.fromEntries(['filterSet', 'red', 'green', 'blue', 'sensorQE', 'whiteReference'].filter(k => p[k] !== undefined).map(k => [k, p[k]])); try { out.spcc = resolveSpccProfile({ files: { RGB: master || 'x' }, spcc }); curves(out.spcc); } catch (e) { say(e.message.replace(/^config\.spcc needs/, 'the camera\'s colour curves are missing: give')); } }
    return out;
  });
  if (bad.length) throw new Error(`the plan ${file} has ${bad.length === 1 ? 'a fault' : `${bad.length} faults`}:\n- ${bad.join('\n- ')}`);
  return plan;
}

// ---------- what PixInsight does ----------
const OPEN = `function wfOpen(f, id) { var o = ImageWindow.windowById(id); if (!o.isNull) o.forceClose(); var a = ImageWindow.open(f), w = null;
  for (var i = 0; i < a.length; i++) { if (w || a[i].mainView.id.indexOf('crop_mask') >= 0) a[i].forceClose(); else w = a[i]; } if (!w) throw new Error('could not open ' + f); w.mainView.id = id; return w; }
function wfSave(w, p) { if (File.exists(p)) File.remove(p); if (!w.saveAs(p, false, false, false, false)) throw new Error('save failed: ' + p); }
`;
const LONG = { timeout: 1800000 };

/**
 * Takes the gradient out of an open panel: GradientCorrection, then ABE degree 1 per channel. Where PixInsight refuses the first (too
 * little data in a small panel) ABE does it alone: returns a line that says so, else null. Any other failure stops the mosaic.
 */
export async function flattenPanel(ctx, id) {
  const gc = await runGC(ctx, id); if (!gc.applied && !gc.refused) throw new Error(`GradientCorrection: ${gc.reason}`);
  const abe = await runPerChannelABE(ctx, id, { polyDegree: 1 }); if (abe.status === 'error') throw new Error(`ABE: ${abe.error?.message || 'no answer from PixInsight'}`);
  return gc.applied ? null : `by ABE alone, PixInsight refused GradientCorrection: ${gc.reason}`;
}

export const piTools = {
  /** One panel, flat and colour-calibrated: flattenPanel, optional NoiseXTerminator, SPCC with its camera's curves. Returns flattenPanel's line. */
  async prepare(ctx, p, to, { work }) {
    const id = `WF_${p.id}`;
    try {
      const o = parseResult(await ctx.pjsr(`${OPEN}var w = wfOpen(${q(p.master)}, '${id}'); JSON.stringify({ solved: w.hasAstrometricSolution });`), 'open'); if (!o.solved) throw new Error('PixInsight finds no plate solution in the master');
      const flattened = await flattenPanel(ctx, id);
      if (p.denoise) { const n = parseResult(await ctx.pjsr(`var P = new NoiseXTerminator; ${nxtSettings('P', { denoise: p.denoise.amount, detail: p.denoise.detail ?? 0.15 })} JSON.stringify({ ok: P.executeOn(ImageWindow.windowById('${id}').mainView) });`, LONG), 'NoiseXTerminator'); if (!n.ok) throw new Error('NoiseXTerminator failed'); }
      const data = path.join(work, `curves-${p.id}.json`); fs.writeFileSync(data, JSON.stringify(loadSpccCurves(p.spcc)));   // never the file run_spcc shares
      const s = parseResult(await ctx.pjsr(`${OPEN}var w = ImageWindow.windowById('${id}'), c = JSON.parse(File.readLines(${q(data)}).join('')), P = new SpectrophotometricColorCalibration; P.applyCalibration = true; P.narrowbandMode = false;
        P.whiteReferenceSpectrum = c.whiteRef; P.whiteReferenceName = ${q(p.spcc.whiteRef)}; P.redFilterTrCurve = c.red; P.redFilterName = ${q(p.spcc.red)}; P.greenFilterTrCurve = c.green; P.greenFilterName = ${q(p.spcc.green)};
        P.blueFilterTrCurve = c.blue; P.blueFilterName = ${q(p.spcc.blue)}; P.deviceQECurve = c.qe; P.deviceQECurveName = ${q(p.spcc.qe)}; P.catalogId = 'GaiaDR3SP'; P.autoLimitMagnitude = true; P.psfStructureLayers = 5; P.psfMinSNR = 20;
        P.psfChannelSearchTolerance = 2; P.psfAllowClusteredSources = true; P.generateGraphs = false; P.generateStarMaps = false; P.generateTextFiles = false; var ok = false, err = ''; try { ok = P.executeOn(w.mainView); } catch (e) { err = String(e); }
        if (ok) wfSave(w, ${q(to)}); JSON.stringify({ ok: ok, err: err, solved: w.hasAstrometricSolution });`, LONG), 'SPCC');
      if (!s.ok) throw new Error(`the colour calibration (SPCC) failed${s.err ? `: ${s.err}` : ''}`); if (!s.solved) throw new Error('the plate solution was lost while preparing'); return flattened;
    } finally { await ctx.pjsr(`var w = ImageWindow.windowById('${id}'); if (!w.isNull) w.forceClose(); 'closed';`).catch(() => {}); }
  },
  /** Size, scale (arcsec per pixel at the centre) and the sky position of 81 points on each side. */
  async look(ctx, file) {
    return parseResult(await ctx.pjsr(`${OPEN}var w = wfOpen(${q(file)}, 'WF_look'), W = w.mainView.image.width, H = w.mainView.image.height, e = [], N = 80, D = Math.PI / 180;
      for (var k = 0; k <= N; k++) { var t = k / N, pts = [[t * (W - 1), 0], [W - 1, t * (H - 1)], [(1 - t) * (W - 1), H - 1], [0, (1 - t) * (H - 1)]]; for (var i = 0; i < 4; i++) { try { var c = w.imageToCelestial(pts[i][0], pts[i][1]); e.push([c.x, c.y]); } catch (x) {} } }
      var a = w.imageToCelestial(new Point(W / 2, H / 2)), b = w.imageToCelestial(new Point(W / 2 + 100, H / 2)), s = Math.sin((b.y - a.y) * D / 2), u = Math.sin((b.x - a.x) * D / 2);
      w.forceClose(); JSON.stringify({ W: W, H: H, edges: e, scale: 2 * Math.asin(Math.sqrt(s * s + Math.cos(a.y * D) * Math.cos(b.y * D) * u * u)) / D * 36 });`), 'look');
  },
  /** The pixel of each sky position in a panel, null where there is none. */
  async grid(ctx, file, points, { work }) {
    const from = path.join(work, 'points.json'), to = path.join(work, 'pixels.json'); fs.writeFileSync(from, JSON.stringify(points)); fs.rmSync(to, { force: true });
    parseResult(await ctx.pjsr(`${OPEN}var w = wfOpen(${q(file)}, 'WF_grid'), s = JSON.parse(File.readLines(${q(from)}).join('')), r = [];
      for (var i = 0; i < s.length; i++) { var p = null; try { p = w.celestialToImage(new Point(s[i][0], s[i][1])); } catch (x) {} r.push(p ? [p.x, p.y] : null); }
      var F = new File; F.createForWriting(${q(to)}); F.outText(JSON.stringify(r)); F.close(); w.forceClose(); JSON.stringify({ n: r.length });`, LONG), 'grid'); return json(to);
  },
  solve: cropSolve, split: starSplit,
};

// ---------- the mosaic ----------
const nn = (v, n = 4) => +v.toFixed(n);
const madeOf = p => ({ version: VERSION, sha: shaOf(p.master), spcc: p.spcc, denoise: p.denoise });

/** The panels ready to join, from finished parts where master and settings are the same as last time. */
async function preparePanels(ctx, plan, files, tools, work, log) {
  const out = [];
  for (const p of plan.panels) {
    if (p.prepared) { out.push(p.master); continue; }
    const f = path.join(files.panels, `${p.id}.xisf`), note = `${f}.json`, made = JSON.stringify(madeOf(p)); if (fs.existsSync(f) && fs.existsSync(note) && fs.readFileSync(note, 'utf8') === made) { log(`panel ${p.id}: unchanged, used again`); out.push(f); continue; }
    const t = Date.now(), part = path.join(work, `${p.id}.xisf`); fs.rmSync(f, { force: true });   // the note stays, so that the place is known to be ours
    let how; try { how = await tools.prepare(ctx, p, part, { work }); } catch (e) { throw new Error(`panel ${p.id}: ${e.message}`); }
    writeText(note, made); fs.renameSync(part, f); log(`panel ${p.id}: flattened${how ? ` (${how})` : ''}${p.denoise ? ', denoised' : ''} and calibrated (${((Date.now() - t) / 1000).toFixed(0)} s)`); out.push(f);
  }
  return out;
}
/** The coarsest panel's own scale at two digits: 72.3 -> 72, 2.37 -> 2.4. */
export const coarsest = panels => +Math.max(...panels.map(p => p.pixelScale)).toPrecision(2);
/** Plate carree is true to shape on the Milky Way only. Null below 3 %. */
export function sidewaysStretch({ projection, B0 }) {
  const more = 100 / Math.cos(B0) - 100; if (projection !== 'plate-carree' || more < 3) return null;
  return `plate-carree stretches this field ${more.toFixed(0)} % sideways, because it lies at galactic latitude ${(B0 * D).toFixed(0)}. Set "projection": "gnomonic" for true shapes`;
}
const spread = async (ctx, tools, canvas, panels, sources, work) => { const { points } = gridPoints(canvas); for (const [i, p] of panels.entries()) p.grid = makeGrid(canvas, await tools.grid(ctx, sources[i], points, { work }), p); };

export function runConfig(plan, files) {
  const sonnet = (effort, maxTurns) => ({ model: 'sonnet', effort, fallbackModel: 'haiku', maxTurns });
  return {
    version: 2, name: `${plan.name} (widefield mosaic of ${plan.panels.map(p => p.id).join(' + ')}, galactic ${plan.projection}, ${plan.scale}"/px, empty area filled with sky noise)`,
    files: { RGB: files.filled, outputDir: path.join(plan.outDir, `agentic_${plan.name}`), targetName: plan.name, autoCropBorder: false, pixelScale: plan.scale },
    spcc: { precalibrated: true, _note: 'every panel was calibrated with its own camera curves by astro-tools widefield' },
    models: { giga_orchestrator: sonnet('medium', 100), gradient_agent: sonnet('low', 25), core_specialist: sonnet('medium', 25), aesthetic_critic: { model: 'sonnet' } },
  };
}

export async function buildWidefield(planFile, { force = false, curves, session = withPixInsight, tools = piTools, log = () => {} } = {}) {
  const plan = readPlan(planFile, { curves }), files = planFiles(plan), results = [files.linear, files.filled, files.coverage], old = fs.existsSync(files.report) ? json(files.report) : null;
  const made = JSON.parse(JSON.stringify({ projection: plan.projection, scale: plan.scale, reference: plan.reference, panels: plan.panels.map(p => ({ id: p.id, match: p.match, pixelScale: p.pixelScale, prepared: p.prepared, ...madeOf(p) })) })), same = old && q(old.made) === q(made), there = results.filter(f => fs.existsSync(f));
  if (same && old.solved && there.length === results.length && fs.existsSync(files.config)) { log('nothing changed since this mosaic was made'); return { ...old, reused: true }; }
  const foreign = [...(old ? [] : [...there, files.config, files.preview].filter(f => fs.existsSync(f))), ...plan.panels.filter(p => !p.prepared).map(p => path.join(files.panels, `${p.id}.xisf`)).filter(f => fs.existsSync(f) && !fs.existsSync(`${f}.json`))];
  if (foreign.length) throw new Error(`${foreign[0]} was not made by this command and is left alone: move it, or choose another name or outDir`);
  if (there.length && !same && !force) throw new Error(`${there[0]} exists, made from other panels or settings; pass --force to replace it`);
  fs.mkdirSync(files.panels, { recursive: true });

  return inWork(plan.outDir, work => session(async (ctx) => {
    const sources = await preparePanels(ctx, plan, files, tools, work, log), panels = [];
    for (const [i, p] of plan.panels.entries()) { const l = await tools.look(ctx, sources[i]); panels.push({ id: p.id, match: p.match, pixelScale: p.pixelScale ?? l.scale, edges: l.edges, ...readPicture(sources[i]) }); }
    plan.scale ??= coarsest(panels);
    const canvas = planGalacticCanvas(panels.map(p => p.edges), plan), { W, H } = canvas, warning = sidewaysStretch(canvas); if (warning) log(warning); await spread(ctx, tools, canvas, panels, sources, work);
    const reference = plan.reference ?? pickReference(canvas, panels), fits = matchPanels(canvas, panels, { reference }), m = joinPanels(canvas, panels, fits), cov = coverageOf(m.ch), fill = fillOutline(m, cov);
    log(`joined ${W}x${H} at ${plan.scale}"/px, ${(100 * m.coverage).toFixed(0)} % covered`); for (const f of fits) log(f.to ? `${f.id} -> ${f.to}: ${f.blocks} blocks, gain ${f.fit.map(x => x.s.toFixed(3)).join(' ')}, offset ${f.fit.map(x => x.o.toFixed(5)).join(' ')}` : `${f.id}: reference`);

    const raw = path.join(work, 'joined.xisf'), solved = path.join(work, 'solved.xisf'), centre = skyAt(canvas, W / 2, H / 2); writePicture(raw, m, { png: false });
    let s = null; for (const hint of [{}, { ra: centre[0], dec: centre[1], scale: plan.scale }]) { try { s = await tools.solve(ctx, { input: raw, output: solved, ...hint }); } catch (e) { s = { solved: false, error: e.message }; } if (s.solved) break; }
    log(s.solved ? `solved: centre ${s.centre.map(v => v.toFixed(3)).join(' ')}` : `not solved: ${s.error}`);

    const back = fits.findIndex(f => f.id === reference), report = {
      name: plan.name, W, H, projection: plan.projection, scale: plan.scale, reference, centre: { l: nn((canvas.L0 * D % 360 + 360) % 360, 3), b: nn(canvas.B0 * D, 3), ra: centre[0], dec: centre[1] }, coverage: m.coverage, ...(warning ? { warning } : {}),
      panels: fits.map((f, i) => ({ id: f.id, to: f.to, blocks: f.blocks, gain: f.fit.map(x => x.s), offset: f.fit.map(x => x.o), perChannel: f.perChannel, common: f.common, noise: f.noise, weight: f.weight / fits[back].weight, pixelScale: panels[i].pixelScale })),
      sky: { level: fill.level, noise: fill.noise }, solved: s.solved, solution: s.solved ? { centre: s.centre, scale: s.solvedScale } : { error: s.error }, files: { linear: files.linear, filled: files.filled, coverage: files.coverage, preview: files.preview, ...(s.solved ? { config: files.config } : {}) },
      next: s.solved ? `node agents/llm/giga-run.mjs --config ${sh(files.config)}` : `node scripts/astro-tools.mjs crop-solve --in ${sh(files.linear)} --out ${sh(files.linear.replace(/\.xisf$/, '_wcs.xisf'))} --ra ${centre[0].toFixed(3)} --dec ${centre[1].toFixed(3)} --scale ${plan.scale}`, made,
    };
    // the report goes first: after an interruption the files it names are known to be ours
    fs.rmSync(files.config, { force: true }); writeText(files.report, JSON.stringify(report, null, 1)); const like = s.solved ? solved : raw;
    writePicture(files.linear, m, { like, png: false }); writePicture(files.filled, { W, H, ch: fill.ch }, { like, png: false }); const part = `${files.coverage}.part`; writeXisf(part, W, H, 1, [cov]); fs.renameSync(part, files.coverage);
    const p = previewOf(m); writePng(files.preview, p.W, p.H, p.px); if (s.solved) writeText(files.config, JSON.stringify(runConfig(plan, files), null, 2)); return report;
  }, { log }));
}

export async function draftWidefield(planFile, { curves, session = withPixInsight, tools = piTools, log = () => {} } = {}) {
  const plan = readPlan(planFile, { curves }), files = planFiles(plan), pictures = []; let areas;
  return inWork(plan.outDir, work => session(async (ctx) => {
    const sources = plan.panels.map(p => p.master), panels = []; for (const [i, p] of plan.panels.entries()) { const l = await tools.look(ctx, sources[i]); panels.push({ id: p.id, pixelScale: p.pixelScale ?? l.scale, edges: l.edges, ...readPicture(sources[i]) }); }
    const scale = plan.scale ?? coarsest(panels), full = {};
    for (const projection of PROJECTIONS) {
      const edges = panels.map(p => p.edges), c0 = planGalacticCanvas(edges, { scale, projection }), c = planGalacticCanvas(edges, { projection, scale: scale * Math.max(1, Math.max(c0.W, c0.H) / 1600) }); await spread(ctx, tools, c, panels, sources, work);
      const d = draftPanels(c, panels), f = files.draft(projection); writePng(f, d.W, d.H, d.px); pictures.push(f); areas ??= d.areas; full[projection] = [c0.W, c0.H]; log(`${projection}: ${c0.W}x${c0.H} at ${scale}"/px -> ${f}`); const warning = sidewaysStretch(c); if (warning) log(warning);
    }
    const part = few => areas.filter(a => few === (a.panels.length > 1)).map(a => `${a.panels.join('+')} ${a.deg2.toFixed(0)}`).join(', '); log(`square degrees: ${part(false)}; shared: ${part(true) || 'none'}`);
    return { pictures, scale, size: full, areas: areas.map(a => ({ ...a, deg2: nn(a.deg2, 1) })) };
  }, { log }));
}

/** The approved mosaics' finishing chain on the picture a run made from the filled mosaic. withStars: December's order, everything lifted. */
export async function finishWidefield(planFile, picture, { withStars = false, midtone = 0.387, strength = 1.5, force = false, curves, session = withPixInsight, tools = piTools, log = () => {} } = {}) {
  if (!fs.existsSync(picture)) throw new Error(`file not found: ${picture}`); const plan = readPlan(planFile, { curves }), files = planFiles(plan); if (![files.linear, files.coverage].every(f => fs.existsSync(f))) throw new Error(`${files.linear} is missing: run the command without --finish first`);
  const img = readPicture(picture), linear = readPicture(files.linear), cov = readXisf(files.coverage).data; if (img.W !== linear.W || img.H !== linear.H) throw new Error(`${picture} is ${img.W}x${img.H}, the mosaic is ${linear.W}x${linear.H}: it was cropped, or belongs to another mosaic`);
  const out = path.join(files.finish, `${path.basename(picture).replace(/\.xisf$/i, '')}_finished.xisf`), there = [out, out.replace(/\.xisf$/, '.png')].find(f => fs.existsSync(f)); if (there && !force) throw new Error(`${there} exists; pass --force to replace it`);

  return inWork(files.finish, async (work) => {
    const on = ch => ({ W: img.W, H: img.H, ch }), sky = fitSky(skyBlocks(on(outline(img, cov)), { min: 0.01 }), img.W, img.H), flat = writePicture(path.join(work, 'sky.xisf'), on(subtractSky(img, sky)), { png: false }); log(`sky: ${sky.used} of ${sky.blocks} blocks, set to grey ${sky.T.toFixed(4)}`);
    await session(ctx => tools.split(ctx, { input: flat, outDir: work }), { log }); const starless = readPicture(path.join(work, 'starless.xisf')), stars = starColour(linear, readPicture(path.join(work, 'stars.xisf')), { strength });
    log(`star colour from ${stars.starPixels} star pixels${stars.starPixels < 1000 ? ': few, so the colours may be weak' : ''}`);
    let end, l; if (withStars) { l = lift(on(outline(on(screen(starless, on(stars.ch))), cov)), { midtone }); end = l.ch; } else { l = lift(starless, { midtone }); end = outline(on(screen(on(l.ch), on(stars.ch))), cov); }
    writePicture(out, on(end), { like: files.linear }); const report = { picture: out, from: picture, sky: { grey: sky.T, used: sky.used, blocks: sky.blocks, cast: sky.cast }, starPixels: stars.starPixels, balance: stars.wb, strength, midtone: l.midtone, withStars };
    writeText(out.replace(/\.xisf$/, '.json'), JSON.stringify(report, null, 1)); return report;
  });
}
