#!/usr/bin/env node
// Same-image check: replays saved runs and every image tool through today's code and compares the images, pixel by pixel,
// with the references. No agent, no model, no tokens; it needs PixInsight closed and starts one of its own.
//
//   node scripts/image-check.mjs                      everything (exit 0 the same, 1 different, 2 not all checked)
//   node scripts/image-check.mjs --only tools:run_abe,m33     some cases or groups
//   node scripts/image-check.mjs --list               the cases, and which have references
//   node scripts/image-check.mjs --record [--only ..] make references that are missing; never replaces one
//   node scripts/image-check.mjs --accept m33:prep:view-M33 --why "softer core on purpose"
//
// Design: docs/superpowers/specs/2026-12-22-same-image-check-design.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { selectCases, allCases, about } from './image-check/cases.mjs';
import { runCheck, accept, passes, codeId, parseArgs } from './image-check/check.mjs';
import { emptyRefs, exitCode, reportLines, versionNote } from './image-check/references.mjs';
import { setAside, readLock, throwawayHome, openSession, startPixInsight, stopPixInsight, startedAt, isWatcher } from './image-check/session.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), HOME = os.homedir(), BASE = path.join(HOME, '.pixinsight-mcp', 'image-check');
const REFS = path.join(REPO, 'test', 'image-check', 'references.json'), LOCK = path.join(BASE, 'session.json');
const CURVES = '/tmp/spcc-curves-prep.json', CURVES_KEPT = path.join(BASE, 'spcc-curves-kept.json');   // every preparation writes this one file, run_spcc reads it
const dirs = Object.fromEntries(['inputs', 'references', 'results'].map(n => [n, path.join(BASE, n)]));
const git = (...a) => execFileSync('git', ['-C', REPO, ...a], { encoding: 'utf8' }).trim();
const refs = fs.existsSync(REFS) ? JSON.parse(fs.readFileSync(REFS, 'utf8')) : emptyRefs();
/** Sorted, one item per line: a changed reference is one changed line in git. */
const saveRefs = () => {
  const lines = o => `{\n${Object.keys(o).sort().map(k => `  ${JSON.stringify(k)}: ${JSON.stringify(o[k])}`).join(',\n')}\n }`;
  fs.mkdirSync(path.dirname(REFS), { recursive: true }); fs.writeFileSync(REFS, `{\n "versions": ${JSON.stringify(refs.versions)},\n "inputs": ${lines(refs.inputs || {})},\n "items": ${lines(refs.items)},\n "removed": ${JSON.stringify(refs.removed || [])}\n}\n`);
};

function plist(app, key) { const r = spawnSync('/usr/bin/defaults', ['read', path.join(app, 'Contents', 'Info'), key], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : 'unknown'; }
function versions() {
  const list = d => { try { return fs.readdirSync(d).filter(n => !n.startsWith('.')).sort().join(' '); } catch { return 'none'; } };
  const plugin = '/Applications/PixInsight/bin/RCAstroSuite-pxm.dylib', size = f => { try { return String(fs.statSync(f).size); } catch { return 'none'; } };
  return { pixinsight: plist('/Applications/PixInsight/PixInsight.app', 'CFBundleVersion'), rcastro: size(plugin), graxpert: `${plist('/Applications/GraXpert.app', 'CFBundleShortVersionString')} models ${list(path.join(HOME, 'Library/Application Support/GraXpert/bge-ai-models'))}` };
}

/** One check at a time; a PixInsight left by a check that was cut off is ended here. */
async function takeLock() {
  const l = readLock(LOCK); if (!l) return;
  const alive = (pid, at) => pid && at && startedAt(pid) === at;
  if (alive(l.node, l.nodeAt)) throw new Error('another image check is running');
  if (alive(l.pi, l.piAt) && isWatcher(l.pi)) { console.log('Closing the PixInsight an interrupted check left open'); await stopPixInsight(l.pi); }
  if (l.home && path.basename(l.home).startsWith('image-check-')) fs.rmSync(l.home, { recursive: true, force: true });
  fs.rmSync(LOCK, { force: true });
}

async function check({ only, record }) {
  const cases = selectCases(only);
  if (!record && !Object.keys(refs.items).length) throw new Error('there are no references yet: run with --record first, on code you trust');
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  await takeLock();
  const now = versions(), note = Object.keys(refs.items).length ? versionNote(refs, now) : null; if (note) console.log(note);
  if (record && !Object.keys(refs.items).length) refs.versions = now;
  if (record && note) throw new Error('new references would mix program versions: check with the old versions, or start the references again (see the skill notes)');
  const home = throwawayHome(HOME); let session = null, starting = null, done = false; const putBack = setAside(CURVES, CURVES_KEPT);
  const lock = (pi = null) => fs.writeFileSync(LOCK, JSON.stringify({ node: process.pid, nodeAt: startedAt(process.pid), pi, piAt: pi && startedAt(pi), home: home.dir }));
  const clean = async () => { if (done) return; done = true; try { await session?.close(); const pid = await starting?.catch(() => null); if (pid) await stopPixInsight(pid); } finally { putBack(); home.remove(); fs.rmSync(LOCK, { force: true }); } };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, async () => { console.log('\nStopped; closing the PixInsight of this check'); await clean(); process.exit(130); });
  try {
    lock(); for (const k of Object.keys(process.env)) if (!(k in home.env)) delete process.env[k];
    Object.assign(process.env, home.env); process.chdir(REPO);   // as in a real run: some scripts are started by a relative path
    const { loadStack } = await import('./image-check/stack.mjs'), { makeFixtures } = await import('./image-check/fixtures.mjs'), { pixinsightIo } = await import('./image-check/io.mjs'), stack = await loadStack();
    session = await openSession({ makeCtx: stack.connect, start: () => (starting = startPixInsight(HOME).then((pid) => { lock(pid); return pid; })) });
    const kitFor = (ctx, work) => ({ ctx, stack, work, inputs: dirs.inputs, realHome: HOME, repo: fs.realpathSync(REPO), curves: CURVES, io: pixinsightIo(ctx), fixture: n => path.join(dirs.inputs, 'fixtures', `${n}.xisf`) });
    if (record) { const made = await session.step(ctx => makeFixtures({ ...kitFor(ctx, home.dir) })); if (made.length) console.log(`Made the small input images: ${made.join(', ')}`); }
    const results = await runCheck({ cases, refs, dirs: { ...dirs, tmp: path.join(home.dir, 'work') }, session, kitFor, agentWasCalled: () => home.agentWasCalled({ forget: true }), record, whole: !only, code: codeId(REPO), commit: git('rev-parse', '--short', 'HEAD'), say: l => console.log(l), saveRefs });
    const code = exitCode(results), n = v => results.filter(r => r.verdict === v).length;
    console.log(`\n${reportLines(results).join('\n')}\n`);
    console.log(code === 1 ? `DIFFERENT: ${n('different')} of ${results.length} items. Pictures (reference | today | difference): ${dirs.results}` : code === 2 ? `NOT ALL CHECKED: ${n('same')} the same, ${n('not-checked')} could not be checked` : `The same: ${n('same')} items${n('no-reference') ? `; ${n('no-reference')} have no reference (named above)` : ''}`);
    if (note) console.log(note);
    return code;
  } finally { await clean(); }
}

function list() {
  const last = passes(dirs);
  for (const c of allCases()) { const n = Object.keys(refs.items).filter(id => id.startsWith(`${c.id}:`)).length, p = last[c.id]; console.log(`${c.id.padEnd(38)}${(n ? `${n} references` : 'no reference').padEnd(15)}${(p ? `passed ${p.when} at ${p.commit}` : 'never passed').padEnd(35)}${about(c)}`); }
  return 0;
}

try {
  const a = parseArgs(process.argv.slice(2));
  if (a.mode === 'list') process.exit(list());
  if (a.mode === 'accept') { const r = accept({ refs, id: a.id, why: a.why, dirs, code: codeId(REPO), commit: git('rev-parse', '--short', 'HEAD'), date: new Date().toISOString().slice(0, 10) }); saveRefs(); console.log(r.removed ? `${a.id}: reference removed` : `${a.id}: today's version is now the reference`); process.exit(0); }
  process.exit(await check(a));
} catch (e) { console.error(`image-check: ${e.message}`); process.exit(2); }
