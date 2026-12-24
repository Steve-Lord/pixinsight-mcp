// Same-image check: runs the chosen cases one after another, judges them against the references, keeps what differs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fingerprint, comparePixels, differencePicture, cleanText } from './compare.mjs';
import { judge, recordItems, acceptItem, reportLines } from './references.mjs';
import { runCase, needed } from './run-case.mjs';
import { isOutage } from './session.mjs';

const MIN_GB = 20, clone = (a, b) => fs.copyFileSync(a, b, fs.constants.COPYFILE_FICLONE), empty = d => { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); };
const refFile = (dirs, it) => path.join(dirs.references, `${it.sha}.${it.kind === 'image' ? 'xisf' : 'txt'}`), resultFile = (dirs, id, ext) => path.join(dirs.results, `${id.replace(/:/g, '__')}.${ext}`);
/** A reference text as it would be written today: the cleaning may have learned something since. */
const cleanedToday = (dirs, ref) => { try { return cleanText(fs.readFileSync(refFile(dirs, ref), 'utf8')); } catch { return null; } };
const freeSpace = dir => () => { const s = fs.statfsSync(dir); return (s.bavail * s.bsize) / 1e9; };

const passFile = dirs => path.join(dirs.references, '..', 'passed.json');
/** When each case last passed: { case: { when, commit } }. */
export const passes = dirs => { try { return JSON.parse(fs.readFileSync(passFile(dirs), 'utf8')); } catch { return {}; } };

/** First line that differs, was -> now. */
function textChange(was, now) {
  const a = was.split('\n'), b = now.split('\n'), i = a.findIndex((l, k) => l !== b[k]), k = i < 0 ? a.length : i;
  let from = 0; const x = a[k] ?? '(nothing)', y = b[k] ?? '(nothing)'; while (from < x.length && x[from] === y[from]) from++;
  const cut = l => (from > 60 ? '...' : '') + l.slice(Math.max(0, from - 60), from + 90).trim(); return `"${cut(x)}" -> "${cut(y)}"`;
}

/** Today's version of an item, for --accept and for the eye. */
function keep(dirs, id, now) {
  const f = resultFile(dirs, id, now.kind === 'image' ? 'xisf' : 'txt'); if (now.kind === 'text') fs.writeFileSync(f, now.text); else { clone(now.file, f); now.file = f; }
  return f;
}

/** What an item that differs from its reference looks like; today's version is kept in results/. */
function look(dirs, id, ref, now) {
  const old = refFile(dirs, ref), have = fs.existsSync(old), kept = keep(dirs, id, now);
  if (now.kind === 'text') return { reason: have ? textChange(fs.readFileSync(old, 'utf8'), now.text) : 'the reference text is missing' };
  if (!have) return { reason: 'the reference image is missing, so no size and no picture' };
  const d = comparePixels(old, kept); if (!d.reason) differencePicture(old, kept, resultFile(dirs, id, 'png')); return d;
}

/** Runs `cases` (`whole`: these are all there are); returns the verdicts. With `record`, whole cases without a failure add what has no reference yet. */
export async function runCheck({ cases, refs, dirs, session, kitFor, agentWasCalled = () => false, record = false, whole = false, code, commit, runOne = runCase, say = () => {}, saveRefs = () => {}, now = new Date().toISOString().slice(0, 16).replace('T', ' '), freeGb = freeSpace(dirs.results) }) {
  empty(dirs.results); empty(dirs.tmp); refs.inputs ||= {};
  const results = [], passed = passes(dirs), last = { code, items: {}, different: [] }, seen = new Map(), t0 = Date.now(); let full = false;
  const inputProblem = (c) => {
    for (const rel of needed(c)) {
      const f = path.join(dirs.inputs, rel);
      if (!fs.existsSync(f)) { if (c.kind === 'steps') continue; return `input missing: ${rel}`; }
      if (!seen.has(rel)) { try { seen.set(rel, fingerprint(f).sha); } catch (e) { return `input damaged: ${rel} (${e.message})`; } }
      if (refs.inputs[rel] && refs.inputs[rel] !== seen.get(rel)) return `input changed since the references were made: ${rel}`;
    }
    return null;
  };
  for (const [n, c] of cases.entries()) {
    const out = { items: {}, notChecked: {}, stopped: null }, t = Date.now(), work = path.join(dirs.tmp, String(n)); fs.mkdirSync(work, { recursive: true });
    if (!full && freeGb() < MIN_GB) full = true;
    if (full) out.stopped = `less than ${MIN_GB} GB free on the disk`; else out.stopped = inputProblem(c);
    if (!out.stopped) {
      try { await session.step(ctx => runOne(kitFor(ctx, work), c, out), c.ms ? { ms: c.ms } : undefined); }
      catch (e) { if (isOutage(e)) out.stopped = e.message; else out.items.error = { kind: 'text', text: `ERROR: ${e.message}`, sha: 'error', failed: true }; }
      if (agentWasCalled()) { out.items = {}; out.stopped = 'the code tried to ask a model; the check never does'; }
    }
    const known = Object.keys(refs.items).some(id => id.startsWith(`${c.id}:`));
    for (const [name, it] of Object.entries(out.items)) {
      const id = `${c.id}:${name}`, ref = refs.items[id];
      if (ref?.kind === 'text' && it.kind === 'text' && ref.sha !== it.sha && cleanedToday(dirs, ref) === it.text) it.sha = ref.sha;
      if (ref && ref.kind === it.kind && ref.sha !== it.sha) it.diff = look(dirs, id, ref, it); else if (known && ref?.kind !== it.kind) keep(dirs, id, it);
    }
    let note = '';
    if (record && !out.stopped) {
      const failed = Object.entries(out.items).filter(([, it]) => it.failed), fresh = Object.entries(out.items).filter(([name]) => !refs.items[`${c.id}:${name}`]);
      if (failed.length && !c.mayFail && fresh.length) note = failed.map(([name, it]) => `\n    not recorded, ${name}: ${it.text.replace(/\s+/g, ' ').slice(0, 300)}`).join('');
      else if (c.kind === 'tool' && !c.unchanged && !Object.values(out.items).some(it => it.kind === 'image')) note = `\n    not recorded, it changed no image: ${out.items.answer?.text.replace(/\s+/g, ' ').slice(0, 300)}`;
      else {
        for (const [, it] of fresh) { const f = refFile(dirs, it); if (!fs.existsSync(f)) { if (it.kind === 'image') clone(it.file, f); else fs.writeFileSync(f, it.text); } if (it.was) it.sameAsRun = fingerprint(it.was).sha === it.sha; }
        const made = recordItems(refs, c.id, out.items, { commit, mayFail: c.mayFail }), old = fresh.filter(([, it]) => it.was), not = old.filter(([, it]) => !it.sameAsRun).map(([name]) => name);
        if (made) note = `, ${made} recorded${old.length ? ` (${old.length - not.length} of ${old.length} equal to the saved run${not.length ? `; not equal: ${not.join(', ')}` : ''})` : ''}`;
        for (const rel of needed(c)) if (seen.has(rel)) refs.inputs[rel] ??= seen.get(rel);
        if (c.kind === 'prep') for (const rel of Object.values(c.replay.start)) { const it = out.items[path.basename(rel, '.xisf')], f = path.join(dirs.inputs, c.replay.id, rel); if (rel.startsWith('prep/') && it && !fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); clone(it.file, f); refs.inputs[`${c.replay.id}/${rel}`] = it.sha; } }
        if (made) saveRefs(refs);
      }
    }
    const rs = judge(refs, c.id, out); results.push(...rs);
    for (const [name, { kind, sha, size, solved }] of Object.entries(out.items)) last.items[`${c.id}:${name}`] = { kind, sha, size, solved };
    last.different.push(...rs.filter(r => r.verdict === 'different').map(r => r.id));
    if (rs.every(r => r.verdict !== 'different' && r.verdict !== 'not-checked') && rs.some(r => r.verdict === 'same')) passed[c.id] = { when: now, commit };
    const log = path.join(work, 'log.txt'); if (fs.existsSync(log) && rs.some(r => r.verdict === 'different')) clone(log, resultFile(dirs, c.id, 'log.txt'));
    say(`[${n + 1}/${cases.length}] ${reportLines(rs)[0].replace(/ {2,}/, ': ')}${note} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
    fs.rmSync(work, { recursive: true, force: true });
  }
  if (whole) for (const id of Object.keys(refs.items)) if (!cases.some(c => id.startsWith(`${c.id}:`))) {
    results.push({ id, case: id.slice(0, id.lastIndexOf(':')), verdict: 'different', why: 'its case is gone: a capability was removed, or renamed without its references' }); last.different.push(id);
  }
  fs.writeFileSync(passFile(dirs), JSON.stringify(passed, null, 1));
  fs.writeFileSync(path.join(dirs.results, 'last-run.json'), JSON.stringify({ ...last, seconds: Math.round((Date.now() - t0) / 1000) }, null, 1));
  return results;
}

/** Makes one difference of the latest run the reference. */
export function accept({ refs, id, why, dirs, code, commit, date }) {
  const f = path.join(dirs.results, 'last-run.json'), last = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null, now = last?.items[id];
  const kept = now && resultFile(dirs, id, now.kind === 'image' ? 'xisf' : 'txt'), change = JSON.parse(JSON.stringify(refs)), r = acceptItem(change, id, last, { why, code, commit, date });
  if (now && !fs.existsSync(refFile(dirs, now))) { if (!fs.existsSync(kept)) throw new Error(`the image of the latest run is gone (${kept}): run the check again`); clone(kept, refFile(dirs, now)); }
  return Object.assign(refs, change) && r;
}

/** Fingerprint of the code as it is on disk, committed or not. The date in a generated file does not count: every start of PixInsight writes it again. */
const withoutDate = b => (b.subarray(0, 16).toString() === '// Generated by ' ? b.subarray(b.indexOf(10)) : b);
export function codeId(repo, parts = ['agents', 'scripts', 'pjsr', 'native/pixmetrics/src', 'native/pixmetrics/target/release/pixmetrics']) {
  const h = crypto.createHash('sha256');
  const add = (rel) => { const f = path.join(repo, rel); if (!fs.existsSync(f)) return; if (fs.statSync(f).isDirectory()) { for (const n of fs.readdirSync(f).sort()) if (n !== 'node_modules' && !n.startsWith('.')) add(path.join(rel, n)); } else h.update(rel).update(withoutDate(fs.readFileSync(f))); };
  parts.forEach(add); return h.digest('hex').slice(0, 24);
}

export function parseArgs(argv) {
  const a = { only: null, record: false, list: false, accept: null, why: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, ''); if (!argv[i].startsWith('--') || !(k in a)) throw new Error(`unknown argument ${argv[i]}`);
    if (typeof a[k] === 'boolean') a[k] = true; else { if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${argv[i]} needs a value`); a[k] = argv[++i]; }
  }
  if (a.accept) { if (a.only || a.record || a.list) throw new Error('--accept takes one item and --why, nothing else'); return { mode: 'accept', id: a.accept, why: a.why }; }
  if (a.why) throw new Error('--why belongs to --accept');
  return a.list ? { mode: 'list' } : { mode: 'check', only: a.only, record: a.record };
}
