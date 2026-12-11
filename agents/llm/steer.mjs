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
  await openXisfAs(ctx, xisf, id);
  try {
    await renderOverviewJpeg(ctx, id, jpg.full, 1500);
    await renderCropJpeg(ctx, id, jpg.core, centreCropRect(w, h, { centre }));
    await renderCropJpeg(ctx, id, jpg.edge, centreCropRect(w, h, { centre: [w / 4, h / 4] }));
  } finally { await closeImage(ctx, id).catch(() => {}); }
  return jpg;
}

function defaultDeps(ctx) {
  return { ctx, ping: () => ctx.ping(), starSplit, readSteer, applyAdjustments, render: renderCandidate, agentSteer: null };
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
    } else {
      const others = Object.fromEntries(set.candidates.filter(c => c.starless).map(c => [c.label, { starless: c.starless }]));
      res = await deps.applyAdjustments(deps.ctx, { from: { label: from.label, starless: from.starless, stars: from.stars }, others, adjustments: reading.adjustments, outDir });
    }
    const jpg = await deps.render(deps.ctx, res.xisf, outDir, { centre: set.centre || null });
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
