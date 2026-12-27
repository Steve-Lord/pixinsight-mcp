// Same-image check: runs one case and names what it made. Every item is an image (file, fingerprint) or a text.
// `kit`: { ctx, stack, io, inputs, work, realHome, repo, fixture(name) }. Items land in `out` as they are
// made, so a case that stops halfway keeps what it had.
import fs from 'node:fs';
import path from 'node:path';
import { fingerprint, shaOf, cleanText, cleanJson } from './compare.mjs';
import { planSteps, recordedJudge, remap } from './record.mjs';
import { PIECE_AT } from './fixtures.mjs';
import { replayRecord, rehearsalFile } from './cases.mjs';
import { linkHome } from './session.mjs';

const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const json = f => JSON.parse(fs.readFileSync(f, 'utf8')), nn = n => String(n).padStart(2, '0');
const answerOf = o => (Array.isArray(o) ? o.map(answerOf).join('\n') : typeof o === 'string' ? o : o?.text ?? (o?.type === 'image' || o?.source || o?.data ? '[image]' : JSON.stringify(o ?? null)));

function maker(kit, out) {
  const tidy = t => [[kit.work, 'work'], [kit.inputs, 'inputs'], [kit.repo, 'repo'], [kit.realHome, '~']].filter(([a]) => a).reduce((s, [a, b]) => s.split(a).join(b), t);
  const text = (name, t, more = {}) => { const c = cleanText(tidy(t)); out.items[name] = { kind: 'text', text: c, sha: shaOf(c), ...more }; };
  const image = (name, file, was = null) => { out.items[name] = { kind: 'image', file, ...fingerprint(file), ...(was && fs.existsSync(was) ? { was } : {}) }; };
  const view = async (name, id, was) => { const f = path.join(kit.work, 'items', `${name}.xisf`); fs.mkdirSync(path.dirname(f), { recursive: true }); await kit.io.save(id, f); image(name, f, was); };
  return { text, image, view, tidy, result: (name, v) => text(name, cleanJson(v, tidy)) };
}

const inRun = (kit, r, ...p) => path.join(kit.inputs, r.id, 'run', ...p);
const recordOf = r => r.record || replayRecord(r.id);
/** A file of a saved run (brief.json: the settings its preparation ended with), its paths pointing at our copy. */
const fromRun = (kit, id, file) => remap(json(path.join(kit.inputs, id, 'run', file)), [[`${kit.realHome}/.pixinsight-mcp/runs/${json(path.join(kit.inputs, id, 'run', 'manifest.json')).runId}`, path.join(kit.inputs, id, 'run')]]);
const storeAt = (dir, runId = 'image-check') => ({ runId, baseDir: dir, agentDir: () => dir, listVariants: () => [], saveVariantMetrics() {}, writeFinalSelection() {} });

function configOf(kit, r) {
  const c = json(path.join(kit.inputs, r.id, 'config.json')); c.files.outputDir = path.join(kit.work, 'out');
  for (const [k, f] of Object.entries(r.masters)) c.files[k] = path.join(kit.inputs, r.id, f);
  // the RGB star layer of a starless run needs an agent for its gradient: the registered one that run made is used
  if (r.stars) c.files.stars = { ...c.files.stars, rgbConfig: path.join(kit.inputs, r.id, r.stars.config), ref: c.files.Ha, reuseReg: path.join(kit.inputs, r.id, r.stars.registered) };
  return c;
}

const settings = async (kit, { replay: r }, make) => make.result('settings', kit.stack.settings(configOf(kit, r)));

const xisfs = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter(f => f.endsWith('.xisf')).sort() : []);
const nameOf = rel => rel.replace(/\.xisf$/, '').replace(/[/\\]/g, '-');

async function prepare(kit, config, brief, make, { gradient = [], judge = recordedJudge([]), runDir = null } = {}) {
  const dir = path.join(kit.work, 'run'), prep = path.join(dir, 'prep'), log = path.join(kit.work, 'log.txt'), store = storeAt(dir); fs.mkdirSync(prep, { recursive: true }); fs.mkdirSync(config.files.outputDir, { recursive: true });
  await kit.io.closeAll();
  const onAfterCombine = gradient.length ? async () => { for (const s of gradient) await kit.stack.tool(kit.ctx, s.tool, s.args, brief, store, 'gradient_agent'); } : undefined;
  const result = await kit.stack.prepare(kit.ctx, config, { outputDir: prep, runDir: dir, brief, compare: judge, onAfterCombine, log: m => fs.appendFileSync(log, `${m}\n`) });
  for (const f of xisfs(prep)) make.image(nameOf(f), path.join(prep, f), runDir && path.join(runDir, 'prep', f));
  for (const v of await kit.io.list()) await make.view(`view-${v.id}`, v.id);
  const t = path.join(prep, 'recipes', 'tournament.json'); if (fs.existsSync(t)) make.result('tournament', json(t));
  make.result('result', result);
}

const prep = async (kit, { replay: r }, make) => {
  const config = configOf(kit, r), t = inRun(kit, r, 'prep', 'recipes', 'tournament.json');
  await prepare(kit, config, kit.stack.settings(config), make, { gradient: recordOf(r).gradient, judge: recordedJudge(fs.existsSync(t) ? [json(t)] : []), runDir: inRun(kit, r) });
};

/** Preparation from single channels, the older way with one stretch: the saved runs' cases cover the contest. */
const mono = async (kit, { mono: m }, make) => {
  const files = Object.fromEntries(Object.entries(m.files).map(([k, f]) => [k, kit.fixture(f)]));
  const config = { version: 2, name: 'made-up channels', decisionMode: 'gates', classification: m.classification, files: { ...files, targetName: 'Mono', outputDir: path.join(kit.work, 'out'), pixelScale: 2.37, ...m.more }, spcc: {} };
  await prepare(kit, config, kit.stack.settings(config), make);
};

async function call(kit, make, name, tool, args, brief, store, plain) {
  let t; try { t = answerOf(await kit.stack.tool(kit.ctx, tool, args, brief, store)); } catch (e) { if (kit.ctx.died) throw e; t = `ERROR: ${e.message}`; }
  const failed = plain ? /^ERROR/.test(t) : /^\W*(ERROR|REFUS|BLOCK|FAIL|CANNOT)|\b(REFUSED|BLOCKED|FAILED|disabled|unavailable)\b|\bfailed:/.test(t);
  if (name) make.text(name, t, failed ? { failed } : {});
  return { t, failed };
}

const steps = async (kit, { replay: r }, make, out) => {
  const rec = recordOf(r), brief = fromRun(kit, r.id, 'brief.json'), store = storeAt(kit.work), start = Object.entries(r.start).map(([id, f]) => [id, path.join(kit.inputs, r.id, f)]).filter(([, f]) => fs.existsSync(f));
  await kit.io.closeAll(); for (const [id, f] of start) await kit.io.open(f, id);
  for (const s of planSteps(rec.steps, start.map(([id]) => id))) {
    const name = s.save ? `stage-${s.save}-${s.stage}` : `step-${s.seq}-${s.tool}`;
    if (s.missing.length) out.notChecked[name] = `needs ${s.missing.join(', ')}`;
    else if (s.save) await make.view(name, s.view, inRun(kit, r, 'giga_orchestrator', `variant_${nn(s.save)}`, 'image.xisf'));
    else await call(kit, make, name, s.tool, s.args, brief, store);
  }
};

const finalists = async (kit, { replay: r }, make) => {
  const { run } = recordOf(r), config = configOf(kit, r), brief = fromRun(kit, r.id, 'brief.json'), dir = config.files.outputDir, prefs = path.join(kit.work, 'prefs'); fs.mkdirSync(prefs, { recursive: true }); fs.mkdirSync(dir, { recursive: true });
  const rec = json(path.join(kit.inputs, r.id, 'finalists', 'finalists.json')), sel = fromRun(kit, r.id, 'final-selection.json'), store = storeAt(kit.work, run);
  await kit.io.closeAll(); if (brief._tournament) brief._tournament.pictureB = await kit.stack.pictureB(kit.ctx, { store, brief });
  const f = await kit.stack.finalists(kit.ctx, { store, brief, finalSelection: sel, outputDir: dir, targetName: r.target, prefsDir: prefs, log: () => {}, compare: recordedJudge([rec]), addStars: kit.stack.finalistStars(config, brief),
    evaluateDefects: async (_c, id) => [...new Set(((await kit.stack.gates(kit.ctx, store, brief, id)).failedGates || []).map(g => g.gate))] });
  for (const x of xisfs(dir)) { const name = nameOf(x).replace(/^.*?_finalist_/, ''); make.image(name, path.join(dir, x), path.join(kit.inputs, r.id, 'finalists', `${name}.xisf`)); }
  make.result('record', json(f.finalistsJson));
};

const stars = async (kit, { replay: r }, make) => {
  const at = f => path.join(kit.inputs, r.id, f), out = path.join(kit.work, 'out', 'A'); fs.mkdirSync(path.dirname(out), { recursive: true });
  await kit.io.closeAll(); await kit.io.open(at(r.stars.linear), `${r.target}_stars`);
  await kit.stack.starLayer({ rgbConfig: at(r.stars.config), starless: at(r.stars.starless), ref: at(r.masters.Ha), out });
  make.image('stars_stretched', `${out}_stars_stretched.xisf`, at('finalists/stars_stretched.xisf')); make.image('stars_registered', `${out}_stars_stretched_reg.xisf`, at(r.stars.registered)); make.image('blended', `${out}.xisf`, at('finalists/A.xisf'));
};

const fill = (v, kit) => (typeof v === 'string' ? v.replace(/^\{(\w+)\}$/, (_, n) => kit.fixture(n)) : Array.isArray(v) ? v.map(x => fill(x, kit)) : v);

const tool = async (kit, c, make) => {
  const brief = fromRun(kit, c.brief, 'brief.json'), piece = !Object.values(c.views).some(f => f.startsWith('FULL_')), at = brief._inventory?.centre;
  if (piece && at) brief._inventory.centre = [at[0] - PIECE_AT[0], at[1] - PIECE_AT[1]];
  if (c.data) brief.dataDescription = { ...brief.dataDescription, ...c.data, channels: { ...brief.dataDescription.channels, ...c.data.channels } };
  if (c.scenes) brief._tournament = { ...brief._tournament, scenes: c.scenes };
  if (c.starsLinear) brief._starsLinear = kit.fixture(c.starsLinear);
  if (c.coverage) {   // the left fifth of the piece has 60 subs, the rest 100
    const f = path.join(kit.work, 'coverage.json'), w = 150; fs.writeFileSync(f, JSON.stringify({ factor: 8, w, h: w, grid: Array.from({ length: w * w }, (_, i) => (i % w < 30 ? 60 : 100)) })); brief.coverageSource = { explicit: f };
  }
  if (c.curves) put(kit.stack.curvesFile(kit.work), JSON.stringify(kit.stack.curves(configOf(kit, { id: c.brief, masters: {} }))));
  const store = storeAt(kit.work); if (c.runStore) fs.cpSync(path.join(kit.inputs, c.brief, 'run', 'prep'), path.join(kit.work, 'prep'), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  await kit.io.closeAll(); for (const [id, f] of Object.entries(c.views)) await kit.io.open(kit.fixture(f), id);
  for (const [name, args] of c.before || []) await call(kit, make, null, name, args, brief, store);
  const { t, failed } = await call(kit, make, null, c.tool, Object.fromEntries(Object.entries(c.args).map(([k, v]) => [k, fill(v, kit)])), brief, store, c.kind === 'measure');
  const open = (await kit.io.list()).sort((a, b) => (a.id < b.id ? -1 : 1));
  make.text('answer', `${t}\nviews: ${open.map(v => `${v.id} ${v.width}x${v.height}x${v.channels}`).join(', ')}`, failed ? { failed } : {});
  for (const v of open) { const f = path.join(kit.work, 'items', `${v.id}.xisf`); await make.view(v.id, v.id); const was = c.views[v.id] && fingerprint(kit.fixture(c.views[v.id])), is = make.last(v.id); if (was && was.sha === is.sha && was.solved === is.solved) { make.drop(v.id); fs.rmSync(f, { force: true }); } }
};

/** Numbers as far as they decide anything: a plate solution to 3 decimals, everything else to 5 digits. */
const rounded = (v, k = '') => (typeof v === 'number' ? (k === 'solution' ? +v.toFixed(3) : +v.toPrecision(5)) : Array.isArray(v) ? v.map(x => rounded(x, k)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, rounded(x, k === 'solution' ? k : n)])) : v);

const finish = async (kit, c, make) => {
  const out = path.join(kit.work, 'items', 'result.xisf'), files = Object.fromEntries(Object.entries(c.files).map(([k, f]) => [k, kit.fixture(f)])); fs.mkdirSync(path.dirname(out), { recursive: true });
  await kit.io.closeAll(); const r = await kit.stack.finish(kit.ctx, c.step, { ...files, ...c.args, out }); make.image('result', out); make.result('numbers', rounded(r));
};

const mosaic = async (kit, c, make) => {
  const dir = path.join(kit.work, 'mosaic'), file = path.join(kit.work, 'plan.json'); fs.writeFileSync(file, JSON.stringify({ ...c.plan, outDir: dir, panels: c.plan.panels.map(p => ({ ...p, master: kit.fixture(c.files[p.id]) })) }));
  await kit.io.closeAll(); const { made, next, files, ...r } = await kit.stack.mosaic(kit.ctx, file);
  for (const f of xisfs(path.join(dir, 'panels'))) make.image(`panel-${nameOf(f)}`, path.join(dir, 'panels', f)); for (const n of ['linear', 'filled', 'coverage']) make.image(n, files[n]); if (files.config) make.result('config', json(files.config)); make.result('report', rounded(r));
};

const names = async (kit, c, make) => {
  await kit.io.closeAll(); const { jpg, ...r } = await kit.stack.names(kit.ctx, { master: kit.fixture(c.files.master), picture: kit.fixture(c.files.picture), runName: c.runName, options: c.options, dir: kit.work });
  await kit.io.open(jpg, 'labelled'); await kit.io.toFloat('labelled'); await make.view('picture', 'labelled'); make.result('names', rounded(r));
};

/** What is new in every run although nothing changed: its name, times, random ids, the Mac's memory and disk space, the cache key (it holds the code itself). */
export const unnamed = runId => t => t.replace(/^.*(\[MEMORY\]|\[memory\] \d+MB|\[swap-guard\]|WARNING: window pressure).*\n?/gm, '').replace(/RSS \d+ MB/g, 'RSS <mb> MB').replace(/\d+(\.\d+)? GB free/g, '<gb> GB free').replace(/(Gradient solution cached: )[0-9a-f]{12}/g, '$1<hash>').replace(/((?:Cache key: |phase 1: |prep-cache\/))[0-9a-f]{24}/g, '$1<key>')
  .split(runId).join('<run>').split(runId.slice(-8)).join('<tag>').replace(/\b1[789]\d{11}\b/g, '<ms>').replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, '<uuid>');

/** What the models were asked: each agent's instructions, first message and tools; each pair of pictures. A text that comes again is not repeated. */
function askedText(notes) {
  const seen = new Set(), once = (what, t) => { const again = seen.has(t); seen.add(t); return `--- ${what}${again ? ' (as before)' : `\n${t}`}`; };
  return notes.filter(n => n.agent || n.judge).map(n => (n.agent
    ? [`===== agent ${n.agent}: ${(n.args || []).join(' ')} | server ${(n.server || []).join(' ')}`, once('instructions', n.system), `--- first message\n${n.first}`, `--- allowed\n${n.allowed}`, once('tools', JSON.stringify(n.tools, null, 1))]
    : [`===== judge ${n.model}: ${n.judge}${n.known ? '' : ' (not recorded: tie)'}`, once('instructions', n.system), n.first]).join('\n')).join('\n');
}

const rehearsal = async (kit, c, make) => {
  const r = c.replay, config = configOf(kit, r), file = path.join(kit.work, 'config.json'), home = path.join(kit.work, 'home'), notesFile = path.join(kit.work, 'notes.jsonl'), out = config.files.outputDir;
  fs.writeFileSync(file, JSON.stringify(config)); linkHome(kit.realHome, home); await kit.io.closeAll();
  const { code, log } = await kit.stack.rehearse({ config: file, home, script: rehearsalFile(r.id), notes: notesFile, ms: c.ms }); fs.writeFileSync(path.join(kit.work, 'log.txt'), log);
  const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [], unknown = notes.filter(n => n.unknown);
  if (unknown.length) throw new Error(`the run asked something nobody recorded: ${unknown.map(n => n.unknown).join('; ')}`);
  if (code !== 0) throw new Error(`giga-run ended with ${code}: ${log.trim().split('\n').slice(-5).join(' / ')}`);
  const runs = path.join(home, '.pixinsight-mcp', 'runs'), id = fs.readdirSync(runs).find(n => n.startsWith('run_')), run = path.join(runs, id), hide = unnamed(id), text = (n, t) => make.text(n, hide(t)), files = d => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(path.relative(d, e.parentPath ?? e.path), e.name)).sort();
  for (const f of xisfs(out)) make.image(hide(nameOf(f)).replace(/^.*?(?:<tag>_)?(finalist_[A-Z]+)$/, '$1').replace('_', '-').replace(new RegExp(`^${r.target}-giga$`), 'export'), path.join(out, f));
  for (const f of xisfs(path.join(run, 'giga_orchestrator'))) make.image(path.dirname(f).replace('_', '-'), path.join(run, 'giga_orchestrator', f));
  text('asked', askedText(notes)); text('answers', notes.filter(n => n.tool).map(n => `${n.tool}: ${n.answer}`).join('\n')); text('log', log);
  text('finalists', cleanJson(json(path.join(out, fs.readdirSync(out).find(f => f.endsWith('_finalists.json')))), make.tidy)); text('selection', cleanJson(json(path.join(run, 'final-selection.json')), make.tidy));
  text('files', [...files(out).map(f => `out/${f}`), ...files(run).map(f => `run/${f}`)].join('\n'));
};

const KINDS = { settings, prep, steps, stars, finalists, mono, tool, measure: tool, finish, mosaic, names, rehearsal };
export async function runCase(kit, c, out) {
  const make = maker(kit, out); make.last = n => out.items[n]; make.drop = n => { delete out.items[n]; };
  await KINDS[c.kind](kit, c, make, out);
}

/** Input files a case reads, relative to the inputs folder. */
export function needed(c) {
  const fx = n => `fixtures/${n}.xisf`;
  if (c.views) return [...new Set([...Object.values(c.views), ...Object.values(c.args).flat().filter(v => /^\{\w+\}$/.test(v)).map(v => v.slice(1, -1))])].map(fx);
  if (c.mono) return Object.values(c.mono.files).map(fx);
  if (c.files) return [...new Set(Object.values(c.files))].map(fx);
  const r = c.replay; return ({ prep: Object.values(r.masters), rehearsal: Object.values(r.masters), steps: Object.values(r.start), stars: r.stars && [r.masters.Ha, r.stars.linear, r.stars.starless], finalists: r.stars && [r.stars.registered] }[c.kind] || []).map(f => `${r.id}/${f}`);
}
