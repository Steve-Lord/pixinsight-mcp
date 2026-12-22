// Same-image check: runs one case and names what it made. Every item is an image (file, fingerprint) or a text.
// `kit`: { ctx, stack, io, inputs, work, realHome, repo, fixture(name) }. Items land in `out` as they are
// made, so a case that stops halfway keeps what it had.
import fs from 'node:fs';
import path from 'node:path';
import { fingerprint, shaOf, cleanText, cleanJson } from './compare.mjs';
import { planSteps, recordedJudge, remap } from './record.mjs';
import { PIECE_AT } from './fixtures.mjs';
import { replayRecord } from './cases.mjs';

const json = f => JSON.parse(fs.readFileSync(f, 'utf8')), nn = n => String(n).padStart(2, '0');
const answerOf = o => (Array.isArray(o) ? o.map(answerOf).join('\n') : typeof o === 'string' ? o : o?.text ?? (o?.type === 'image' || o?.source || o?.data ? '[image]' : JSON.stringify(o ?? null)));

function maker(kit, out) {
  const tidy = t => [[kit.work, 'work'], [kit.inputs, 'inputs'], [kit.repo, 'repo'], [kit.realHome, '~']].filter(([a]) => a).reduce((s, [a, b]) => s.split(a).join(b), t);
  const text = (name, t, more = {}) => { const c = cleanText(tidy(t)); out.items[name] = { kind: 'text', text: c, sha: shaOf(c), ...more }; };
  const image = (name, file, was = null) => { out.items[name] = { kind: 'image', file, ...fingerprint(file), ...(was && fs.existsSync(was) ? { was } : {}) }; };
  const view = async (name, id, was) => { const f = path.join(kit.work, 'items', `${name}.xisf`); fs.mkdirSync(path.dirname(f), { recursive: true }); await kit.io.save(id, f); image(name, f, was); };
  return { text, image, view, result: (name, v) => text(name, tidy(cleanJson(v))) };
}

const inRun = (kit, r, ...p) => path.join(kit.inputs, r.id, 'run', ...p);
const recordOf = r => r.record || replayRecord(r.id);
/** A file of a saved run (brief.json: the settings its preparation ended with), its paths pointing at our copy. */
const fromRun = (kit, id, file) => remap(json(path.join(kit.inputs, id, 'run', file)), [[`${kit.realHome}/.pixinsight-mcp/runs/${json(path.join(kit.inputs, id, 'run', 'manifest.json')).runId}`, path.join(kit.inputs, id, 'run')]]);
const storeAt = (dir, runId = 'image-check') => ({ runId, baseDir: dir, agentDir: () => dir, listVariants: () => [], saveVariantMetrics() {}, writeFinalSelection() {} });

function configOf(kit, r) {
  const c = json(path.join(kit.inputs, r.id, 'config.json')); c.files.outputDir = path.join(kit.work, 'out');
  for (const [k, f] of Object.entries(r.masters)) c.files[k] = path.join(kit.inputs, r.id, f);
  if (c.files.stars?.rgbConfig) {   // the RGB star layer comes from the colour master of the RGB run
    const s = json(path.join(kit.inputs, r.id, 'rgb-stars-config.json')), f = path.join(kit.work, 'rgb-stars-config.json');
    s.files.RGB = path.join(kit.inputs, 'rosette-rgb', 'master_RGB.xisf'); s.files.outputDir = path.join(kit.work, 'stars'); fs.writeFileSync(f, JSON.stringify(s));
    c.files.stars = { ...c.files.stars, rgbConfig: f, ref: c.files.Ha };
  }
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

const mono = async (kit, { mono: m }, make) => {
  const files = Object.fromEntries(Object.entries(m.files).map(([k, f]) => [k, kit.fixture(f)]));
  const config = { version: 2, name: 'made-up channels', classification: m.classification, files: { ...files, targetName: 'Mono', outputDir: path.join(kit.work, 'out'), pixelScale: 2.37, ...m.more }, spcc: {} };
  await prepare(kit, config, kit.stack.settings(config), make);
};

async function call(kit, make, name, tool, args, brief, store, plain) {
  let t; try { t = answerOf(await kit.stack.tool(kit.ctx, tool, args, brief, store)); } catch (e) { if (kit.ctx.died) throw e; t = `ERROR: ${e.message}`; }
  const failed = plain ? /^ERROR/.test(t) : /^\W*(ERROR|REFUS|BLOCK|FAIL|CANNOT)|\b(REFUSED|BLOCKED|FAILED|disabled|unavailable)\b/.test(t);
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
  await kit.io.closeAll();
  const f = await kit.stack.finalists(kit.ctx, { store, brief, finalSelection: sel, outputDir: dir, targetName: r.target, prefsDir: prefs, log: () => {}, compare: recordedJudge([rec]), addStars: kit.stack.finalistStars(config, brief),
    evaluateDefects: async (_c, id) => [...new Set(((await kit.stack.gates(kit.ctx, store, brief, id)).failedGates || []).map(g => g.gate))] });
  for (const x of xisfs(dir)) { const name = nameOf(x).replace(/^.*?_finalist_/, ''); make.image(name, path.join(dir, x), path.join(kit.inputs, r.id, 'finalists', `${name}.xisf`)); }
  make.result('record', json(f.finalistsJson));
};

const fill = (v, kit) => (typeof v === 'string' ? v.replace(/^\{(\w+)\}$/, (_, n) => kit.fixture(n)) : Array.isArray(v) ? v.map(x => fill(x, kit)) : v);

const tool = async (kit, c, make) => {
  const brief = fromRun(kit, c.brief, 'brief.json'), piece = !Object.values(c.views).some(f => f.startsWith('FULL_')), at = brief._inventory?.centre;
  if (piece && at) brief._inventory.centre = [at[0] - PIECE_AT[0], at[1] - PIECE_AT[1]];
  if (c.hasHa) { brief.dataDescription.channels = { ...brief.dataDescription.channels, Ha: true }; brief.dataDescription.workflow = 'HaRGB'; }
  const store = storeAt(kit.work); if (c.runStore) fs.cpSync(path.join(kit.inputs, c.brief, 'run', 'prep'), path.join(kit.work, 'prep'), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  await kit.io.closeAll(); for (const [id, f] of Object.entries(c.views)) await kit.io.open(kit.fixture(f), id);
  for (const [name, args] of c.before || []) await call(kit, make, null, name, args, brief, store);
  const { t, failed } = await call(kit, make, null, c.tool, Object.fromEntries(Object.entries(c.args).map(([k, v]) => [k, fill(v, kit)])), brief, store, c.kind === 'measure');
  const open = (await kit.io.list()).sort((a, b) => (a.id < b.id ? -1 : 1));
  make.text('answer', `${t}\nviews: ${open.map(v => `${v.id} ${v.width}x${v.height}x${v.channels}`).join(', ')}`, failed ? { failed } : {});
  for (const v of open) { const f = path.join(kit.work, 'items', `${v.id}.xisf`); await make.view(v.id, v.id); if (c.views[v.id] && make.last(v.id).sha === fingerprint(kit.fixture(c.views[v.id])).sha) { make.drop(v.id); fs.rmSync(f, { force: true }); } }
};

const KINDS = { settings, prep, steps, finalists, mono, tool, measure: tool };
export async function runCase(kit, c, out) {
  const make = maker(kit, out); make.last = n => out.items[n]; make.drop = n => { delete out.items[n]; };
  await KINDS[c.kind](kit, c, make, out);
}

/** Input files a case reads, relative to the inputs folder. */
export function needed(c) {
  const fx = n => `fixtures/${n}.xisf`;
  if (c.views) return [...new Set([...Object.values(c.views), ...Object.values(c.args).flat().filter(v => /^\{\w+\}$/.test(v)).map(v => v.slice(1, -1))])].map(fx);
  if (c.mono) return Object.values(c.mono.files).map(fx);
  const r = c.replay; return (c.kind === 'prep' ? Object.values(r.masters) : c.kind === 'steps' ? Object.values(r.start) : []).map(f => `${r.id}/${f}`);
}
