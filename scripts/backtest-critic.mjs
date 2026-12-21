#!/usr/bin/env node
// Back-test the side-by-side critic (recipe tournament, spec section 1) against the user's known preferences,
// before any pipeline code depends on it. Renders from PNG/JPG files with sips: no PixInsight needed.
//
//   node scripts/backtest-critic.mjs [--model sonnet --model opus] [--consistency-pairs 20] [--concurrency 3]
//                                    [--out DIR] [--fixture agents/calibration/critic-pairs.json] [--dry-run]
//
// Writes <out>/report.json and <out>/report.md. Renders use neutral file names (img_<hash>.jpg) so the judge
// never sees a folder name. Re-running with the same --out reuses renders and the critic cache.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { renderFromImageFile } from '../agents/llm/candidate-render.mjs';
import { createRunComparator } from '../agents/llm/pairwise-critic.mjs';
import { getCritiqueUsage } from '../agents/llm/aesthetic-critic.mjs';
import { scoreBacktest, drawWithinRunPairs, plannedCalls } from '../agents/llm/backtest-score.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = os.homedir();
const expand = (p) => p.replace(/^~(?=\/)/, HOME);
const short = (p) => p.replace(HOME, '~');

function parseArgs(argv) {
  const a = { models: [], consistencyPairs: null, concurrency: 3, out: null, fixture: path.join(ROOT, 'agents/calibration/critic-pairs.json'), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (k === '--model') { a.models.push(v); i++; }
    else if (k === '--consistency-pairs') { a.consistencyPairs = Number(v); i++; }
    else if (k === '--concurrency') { a.concurrency = Math.max(1, Number(v) || 1); i++; }
    else if (k === '--out') { a.out = expand(v); i++; }
    else if (k === '--fixture') { a.fixture = expand(v); i++; }
    else if (k === '--dry-run') a.dryRun = true;
    else throw new Error(`unknown argument ${k}`);
  }
  if (!a.models.length) a.models = ['sonnet', 'opus'];
  return a;
}

const idFor = (file) => `img_${crypto.createHash('sha1').update(file).digest('hex').slice(0, 10)}`;
const _hashes = new Map();
const fileHash = (f) => {
  if (!_hashes.has(f)) _hashes.set(f, crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex'));
  return _hashes.get(f);
};

function variantPreviews(runId) {
  const dir = path.join(HOME, '.pixinsight-mcp', 'runs', runId, 'giga_orchestrator');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(d => /^variant_\d+$/.test(d)).sort()
    .map(d => path.join(dir, d, 'preview.jpg')).filter(f => fs.existsSync(f));
}

function runBrief(runId) {
  try { return JSON.parse(fs.readFileSync(path.join(HOME, '.pixinsight-mcp', 'runs', runId, 'brief.json'), 'utf8')); } catch { return {}; }
}

const briefFor = (ctx) => ({ target: { classification: ctx.classification }, dataDescription: { workflow: ctx.workflow, narrowband: !!ctx.narrowband, palette: ctx.palette, starless: !!ctx.starless } });

async function pool(jobs, n, fn) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) { const i = next++; out[i] = await fn(jobs[i], i); }
  }));
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fx = JSON.parse(fs.readFileSync(args.fixture, 'utf8'));
  const out = args.out || path.join(HOME, '.pixinsight-mcp', 'backtest', new Date().toISOString().replace(/[:.]/g, '-'));
  const renders = path.join(out, 'renders');
  fs.mkdirSync(renders, { recursive: true });

  // --- jobs: {kind, set, a, b, brief} with a/b absolute image files ---
  const jobs = [];
  for (const k of fx.known) jobs.push({ kind: 'known', set: 'm33', a: expand(k.better), b: expand(k.worse), brief: briefFor(fx.knownContext) });
  for (const k of fx.info) jobs.push({ kind: 'info', set: 'rosette', a: expand(k.a), b: expand(k.b), note: k.note, brief: briefFor(fx.infoContext) });
  const nPairs = args.consistencyPairs ?? fx.consistencyPairs ?? 20;
  for (const [set, runIds] of Object.entries(fx.consistencyRuns)) {
    const runs = Object.fromEntries(runIds.map(r => [r, variantPreviews(r).map(f => ({ run: r, file: f }))]));
    const pairs = drawWithinRunPairs(runs, nPairs, fx.seed,
      { same: (x, y) => fileHash(x.file) === fileHash(y.file) });
    for (const [x, y] of pairs) jobs.push({ kind: 'consistency', set, a: x.file, b: y.file, run: x.run, brief: runBrief(x.run) });
  }
  const missing = [...new Set(jobs.flatMap(j => [j.a, j.b]))].filter(f => !fs.existsSync(f));
  if (missing.length) throw new Error(`missing images:\n  ${missing.join('\n  ')}`);

  // --- render every image once (neutral names) ---
  const files = [...new Set(jobs.flatMap(j => [j.a, j.b]))];
  const cand = {};
  for (const f of files) {
    const id = idFor(f);
    const overview = path.join(renders, `${id}.jpg`), crop = path.join(renders, `${id}_crop.jpg`);
    cand[f] = fs.existsSync(overview) && fs.existsSync(crop) ? { id, overview, crop, rect: null } : renderFromImageFile(f, renders, id);
  }
  fs.writeFileSync(path.join(out, 'ids.json'), JSON.stringify(Object.fromEntries(files.map(f => [cand[f].id, short(f)])), null, 2));
  const counts = { known: jobs.filter(j => j.kind === 'known').length, info: jobs.filter(j => j.kind === 'info').length, consistency: jobs.filter(j => j.kind === 'consistency').length };
  const calls = plannedCalls({ ...counts, models: args.models.length });
  console.log(`Rendered ${files.length} images into ${short(renders)}`);
  console.log(`Comparisons: ${counts.known} known + ${counts.info} info + ${counts.consistency} consistency; models ${args.models.join(', ')}; planned judge calls ${calls}`);
  if (args.dryRun) { console.log('Dry run: no judge calls.'); return 0; }

  const report = { fixture: short(args.fixture), out: short(out), counts, models: {} };
  for (const model of args.models) {
    const baseDir = path.join(out, model);
    const comparators = new Map();
    const compareFor = (brief) => {
      const key = JSON.stringify(brief?.target || {}) + JSON.stringify(brief?.dataDescription || {});
      if (!comparators.has(key)) comparators.set(key, createRunComparator({ ...brief, models: { critic: model } }, { baseDir, log: (m) => console.log(`  [${model}] ${m}`) }));
      return comparators.get(key);
    };
    console.log(`\n=== ${model} ===`);
    const t0 = Date.now();
    const results = await pool(jobs, args.concurrency, async (j, i) => {
      const v = await compareFor(j.brief)(cand[j.a], cand[j.b], { label: `${j.kind}_${i}` });
      console.log(`  ${j.kind} ${i}: ${v.winner === cand[j.a].id ? 'first' : v.winner === cand[j.b].id ? 'second' : 'tie'} (${v.confidence}${v.agreed ? '' : ', orders disagreed'})${v.error ? ' ERROR ' + v.error : ''}`);
      return { ...j, aId: cand[j.a].id, bId: cand[j.b].id, verdict: v };
    });
    const score = scoreBacktest({
      known: results.filter(r => r.kind === 'known').map(r => ({ better: r.aId, worse: r.bId, verdict: r.verdict })),
      consistency: results.map(r => ({ set: r.set, agreed: r.verdict.agreed, error: r.verdict.error })),
    });
    report.models[model] = { score, usage: getCritiqueUsage(baseDir), minutes: Math.round((Date.now() - t0) / 600) / 100, results: results.map(r => ({ kind: r.kind, set: r.set, a: short(r.a), b: short(r.b), note: r.note, verdict: r.verdict })) };
    console.log(`  ${model}: ${score.pass ? 'PASS' : 'FAIL'} right ${score.right}/8, ties ${score.ties}, wrong ${score.wrong}; consistency ${JSON.stringify(score.consistency)}; errors ${score.errors}`);
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(out, 'report.md'), reportMarkdown(report));
  console.log(`\nReport: ${short(path.join(out, 'report.md'))}`);
  return 0;
}

function reportMarkdown(rep) {
  const L = [`# Critic back-test`, '', `Fixture ${rep.fixture}; ${rep.counts.known} known, ${rep.counts.info} info, ${rep.counts.consistency} consistency pairs.`, ''];
  const name = (p) => p.replace(/^~\/AstroWork\//, '').replace(/^~\/\.pixinsight-mcp\/runs\//, '');
  for (const [model, m] of Object.entries(rep.models)) {
    const s = m.score, u = m.usage;
    L.push(`## ${model}: ${s.pass ? 'PASS' : 'FAIL'}`, '',
      `Known pairs: ${s.right} right, ${s.ties} ties, ${s.wrong} wrong (${s.wrongConfident} confidently). Judge errors: ${s.errors}.`,
      `Swap consistency: ${Object.entries(s.consistency).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')}.`,
      `Judge calls ${u.calls}; tokens in ${u.input_tokens}, out ${u.output_tokens}, cache read ${u.cache_read_input_tokens}, cache write ${u.cache_creation_input_tokens}` +
        (u.calls ? ` (about ${Math.round((u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens) / u.calls)} input tokens per call)` : '') + `; ${m.minutes} min.`, '');
    L.push('### Known pairs (first is the one the user prefers)', '', '| Preferred | Other | Critic | Confidence | Reasons |', '|---|---|---|---|---|');
    for (const r of m.results.filter(x => x.kind === 'known')) {
      const v = r.verdict, who = v.winner === 'tie' ? 'tie' : v.winner === idOf(r.a) ? 'preferred' : 'other';
      L.push(`| ${name(r.a)} | ${name(r.b)} | ${who}${v.agreed ? '' : ' (orders disagreed)'} | ${v.confidence} | ${(v.reasons || []).join('; ').replace(/\|/g, '/')} |`);
    }
    L.push('', '### Rosette (information only)', '');
    for (const r of m.results.filter(x => x.kind === 'info')) {
      const v = r.verdict, who = v.winner === 'tie' ? 'tie' : v.winner === idOf(r.a) ? name(r.a) : name(r.b);
      L.push(`- **${name(r.a)} vs ${name(r.b)}**: ${who} (${v.confidence}${v.agreed ? '' : ', orders disagreed'}). ${(v.reasons || []).join('; ')}`,
        `  - flaws: ${Object.entries(v.flaws || {}).map(([k, f]) => `${k === idOf(r.a) ? 'final' : 'NBN'}: ${f.join('; ') || 'none'}`).join(' | ')}`);
    }
    L.push('');
  }
  return L.join('\n') + '\n';
}

const idOf = (shortPath) => idFor(expand(shortPath));

main().then(code => process.exit(code ?? 0), (e) => { console.error(e.stack || e.message); process.exit(1); });
