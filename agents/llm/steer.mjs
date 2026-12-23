#!/usr/bin/env node
// One steer (spec docs/superpowers/specs/2026-12-11-steering-design.md): from one or two candidates of a run's
// steering set, read the user's words, apply fixed adjustments (or hand the request to the agent), render the
// new image and add it to the set. The starting images are never changed.
//   node agents/llm/steer.mjs --run <runId> --from <label>[,<label>] --words "..."   enqueue and run now
//   node agents/llm/steer.mjs --run <runId> --job <jobId>                            run a queued job (editor)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preferencesDir } from './preferences.mjs';
import { loadSteeringSet, updateSteeringSet, nextLabel, DEFAULT_RUNS_DIR } from './steering-set.mjs';
import { readSteer } from './steer-read.mjs';
import { applyAdjustments, xisfDims } from './steer-adjust.mjs';
import { starSplit } from '../ops/finish-tools.mjs';
import { centreCropRect } from './tournament.mjs';
import { renderCropJpeg } from './vision.mjs';
import { nameSteered } from './run-names.mjs';
import { renderOverviewJpeg } from './aesthetic-critic.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { closeImage } from '../ops/image-mgmt.mjs';

/** Add a queued steer to the set (validated) and save it. */
export function enqueueSteer(set, { from, words }) {
  const w = String(words ?? '').trim();
  if (!w) throw new Error('a steer needs words');
  if (!Array.isArray(from) || !from.length || from.length > 2) throw new Error('a steer starts from one or two labels');
  return updateSteeringSet(set, (s) => {   // checked against the set as it is on disk now
    if (s.state !== 'open') throw new Error(`${s.runId} is settled`);
    for (const L of from) {
      const c = s.candidates.find(x => x.label === L);
      if (!c) throw new Error(`no candidate ${L} in ${s.runId}`);
      if (c.status !== 'live') throw new Error(`${L} is ${c.status}`);
    }
    const job = { id: `j${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, from: [...from], words: w, state: 'queued', ts: Date.now() };
    s.jobs.push(job);
    return { ...job };
  });
}

/** JPEGs for a steered image: full frame, 1:1 centre and 1:1 edge crops, as the finalists have. */
export async function renderCandidate(ctx, xisf, outDir, { centre = null } = {}) {
  const id = '__steer_render', { w, h } = xisfDims(xisf);
  const jpg = { full: path.join(outDir, 'full.jpg'), core: path.join(outDir, 'core.jpg'), edge: path.join(outDir, 'edge.jpg') };
  fs.mkdirSync(outDir, { recursive: true });   // PixInsight cannot write a JPEG into a missing folder (2026-12-15)
  await openXisfAs(ctx, xisf, id);
  try {
    await renderOverviewJpeg(ctx, id, jpg.full, 1500);
    await renderCropJpeg(ctx, id, jpg.core, centreCropRect(w, h, { centre }));
    await renderCropJpeg(ctx, id, jpg.edge, centreCropRect(w, h, { centre: [w / 4, h / 4] }));
  } finally { await closeImage(ctx, id).catch(() => {}); }
  return jpg;
}

/** Visible change (2026-12-15: IC1805 steer D lowered blue 1 % in the sky, peak cell 0.0105; the user saw A twice):
 *  a new size, or any cell of a 3x3 grid whose mean |d| in one channel reaches `threshold` (about 4/255). */
export const VISIBLE_CHANGE = 0.015;
export function isVisibleChange(m, threshold = VISIBLE_CHANGE) {
  if (m?.sizeChanged) return true;
  return (m?.cells || []).some(c => c.some(v => v >= threshold));
}

/** Per-cell, per-channel mean |new - old| on a 3x3 grid (sampled every 4 px); sizeChanged when the frames differ. */
export async function measureChange(ctx, oldXisf, newXisf) {
  const a = '__steer_old', b = '__steer_new';
  await openXisfAs(ctx, oldXisf, a);
  try {
    await openXisfAs(ctx, newXisf, b);
    const r = await ctx.pjsr(`(function () {   // loops outside a function are some 200x slower
      var A=ImageWindow.windowById('${a}').mainView.image, B=ImageWindow.windowById('${b}').mainView.image;
      if (A.width!==B.width || A.height!==B.height) return JSON.stringify({sizeChanged:true, cells:[]}); else {
        var W=A.width, H=A.height, nc=Math.min(A.numberOfChannels,B.numberOfChannels), cells=[];
        for (var gy=0; gy<3; gy++) for (var gx=0; gx<3; gx++) {
          var x0=Math.floor(gx*W/3), x1=Math.floor((gx+1)*W/3), y0=Math.floor(gy*H/3), y1=Math.floor((gy+1)*H/3), s=[0,0,0], n=0;
          for (var y=y0; y<y1; y+=4) for (var x=x0; x<x1; x+=4) { for (var c=0; c<nc; c++) s[c]+=Math.abs(B.sample(x,y,c)-A.sample(x,y,c)); n++; }
          cells.push(s.slice(0,nc).map(function(v){ return v/Math.max(1,n); }));
        }
        return JSON.stringify({sizeChanged:false, cells:cells}); } })();`);
    return JSON.parse(String(r.outputs?.consoleOutput || '').trim());
  } finally {
    for (const id of [b, a]) await closeImage(ctx, id).catch(() => {});
  }
}

function defaultDeps(ctx) {
  return { ctx, ping: () => ctx.ping(), starSplit, readSteer, applyAdjustments, render: renderCandidate, agentSteer: null, visibleChange: measureChange, names: nameSteered };
}

/** Labels whose starless/stars split the reading needs (the first starting image plus any detail/colour labels). */
function labelsToSplit(job, reading) {
  const out = new Set([job.from[0]]);
  for (const a of reading.adjustments || []) if (a.name === 'detail_colour') { out.add(a.detail); out.add(a.colour); }
  if (reading.route === 'agent') for (const L of job.from) out.add(L);
  return [...out];
}

/**
 * Run one queued job. Never throws for a failed steer: the job is marked failed with the reason, nothing is
 * added, and the new image's folder is removed. Throws only when the job does not exist or is not queued.
 */
export async function runSteerJob({ prefsDir, runId, jobId, runsDir = DEFAULT_RUNS_DIR, deps, log = () => {} }) {
  const set = loadSteeringSet(prefsDir, runId, { runsDir });
  // every change goes through updateSteeringSet: steers queued, discards made meanwhile are kept (review C1)
  const mutateJob = (fn) => updateSteeringSet(set, (s) => fn(s.jobs.find(j => j.id === jobId), s));
  const job = mutateJob((j) => {
    if (!j) throw new Error(`no job ${jobId} in ${runId}`);
    if (j.state !== 'queued') throw new Error(`job ${jobId} is ${j.state}, not queued`);
    j.state = 'working'; j.started = Date.now();
    return { ...j };
  });
  let outDir = null;
  try {
    if (!(await deps.ping())) throw new Error('PixInsight is not running (the watcher did not answer); start it and steer again');
    const reading = await deps.readSteer({ words: job.words, from: job.from, set });
    log(`  [steer] ${job.from.join('+')}: "${job.words}" -> ${reading.summary}`);
    const cand = (L) => set.candidates.find(c => c.label === L && c.status === 'live');
    // reserve the new label and mark the images this steer reads (a discard of them is refused meanwhile)
    const label = mutateJob((j, s) => { j.uses = labelsToSplit(job, reading); const L = nextLabel(s); j.label = L; return L; });
    outDir = path.join(set.runDir, 'steer', label);
    fs.rmSync(outDir, { recursive: true, force: true });   // a free label's folder is a failed steer's leftover
    for (const L of labelsToSplit(job, reading)) {
      const c = cand(L);
      if (!c) throw new Error(`${L} is not a live image in this run`);
      if (c.starless && c.stars && fs.existsSync(c.starless) && fs.existsSync(c.stars)) continue;
      const s = await deps.starSplit(deps.ctx, { input: c.xisf, outDir: path.join(set.runDir, 'steer', 'split', L), linear: false });
      updateSteeringSet(set, (fresh) => { const x = fresh.candidates.find(o => o.label === L); if (x) { x.starless = s.starless; x.stars = s.stars; } });
    }
    const from = cand(job.from[0]);
    let res;
    if (reading.route === 'agent') {
      if (!deps.agentSteer) throw new Error(`the agent route is not available here (${reading.reason || 'no reason given'})`);
      res = await deps.agentSteer({ runId, set, from: job.from.map(cand), words: job.words, outDir });
      if (deps.visibleChange && !isVisibleChange(await deps.visibleChange(deps.ctx, from.xisf, res.xisf))) {
        throw new Error(`no visible change from ${from.label}: ${res.summary || 'agent steer'}`);
      }
    } else {
      const others = Object.fromEntries(set.candidates.filter(c => c.starless).map(c => [c.label, { starless: c.starless }]));
      res = await deps.applyAdjustments(deps.ctx, { from: { label: from.label, starless: from.starless, stars: from.stars }, others, adjustments: reading.adjustments, outDir });
    }
    const jpg = await deps.render(deps.ctx, res.xisf, outDir, { centre: set.centre || null });
    const names = await deps.names?.({ ctx: deps.ctx, runDir: set.runDir, xisf: res.xisf, jpg: path.join(outDir, 'names.jpg'), log }); if (names) jpg.names = names;
    mutateJob((j, s) => {
      s.candidates.push({ label, kind: 'steer', how: res.summary || reading.summary, xisf: res.xisf, starless: res.starless, stars: res.stars, jpg,
        parents: [...job.from], words: job.words, reading: { route: reading.route, adjustments: reading.adjustments, dropped: reading.dropped, reason: reading.reason }, status: 'live' });
      j.state = 'done'; j.result = label; j.finished = Date.now();
    });
  } catch (e) {
    if (outDir) fs.rmSync(outDir, { recursive: true, force: true });
    mutateJob((j) => { j.state = 'failed'; j.error = e.message; j.finished = Date.now(); });
    log(`  [steer] failed: ${e.message}`);
  }
  return set;
}

async function main(argv) {
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const runId = arg('--run');
  if (!runId) { console.error('Usage: steer.mjs --run <runId> (--from <label>[,<label>] --words "..." | --job <jobId>)'); process.exit(2); }
  const prefsDir = preferencesDir();
  let jobId = arg('--job');
  if (!jobId) jobId = enqueueSteer(loadSteeringSet(prefsDir, runId), { from: String(arg('--from') || '').split(',').filter(Boolean), words: arg('--words') }).id;
  const { createBridgeContext } = await import('../ops/bridge.mjs');
  const ctx = createBridgeContext({ log: () => {} });
  const deps = defaultDeps(ctx);
  try { deps.agentSteer = (await import('./steer-agent.mjs')).agentSteer; } catch { /* agent route not built */ }
  const set = await runSteerJob({ prefsDir, runId, jobId, deps, log: console.log });
  const job = set.jobs.find(j => j.id === jobId);
  if (job.state === 'done') { const c = set.candidates.find(x => x.label === job.result); console.log(`${job.result}: ${c.how}\n  ${c.jpg.full}`); }
  else { console.error(`steer failed: ${job.error}`); process.exit(1); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
}
