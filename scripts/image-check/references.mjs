// Same-image check: the list of references, and what a run means against it. Pure; the images themselves live outside git.
export const emptyRefs = (versions = {}) => ({ versions, items: {}, removed: [] });

const itemsOf = (refs, caseId) => Object.keys(refs.items).filter(id => id.startsWith(`${caseId}:`));
const entry = ({ kind, sha, size, solved }) => (kind === 'image' ? { kind, sha, size, solved: !!solved } : { kind, sha });

/** Verdict per item of one case. `produced`: { items, notChecked: { item: why }, stopped: why }. Nothing is left out. */
export function judge(refs, caseId, { items = {}, notChecked = {}, stopped = null }) {
  const known = itemsOf(refs, caseId), out = [];
  for (const id of known) {
    const name = id.slice(caseId.length + 1), ref = refs.items[id], now = items[name];
    const add = (verdict, why = null) => out.push({ id, case: caseId, verdict, why, ...(now?.diff ? { diff: now.diff } : {}) });
    if (!now) { if (name in notChecked) add('not-checked', notChecked[name]); else if (stopped) add('not-checked', stopped); else add('different', 'no longer made'); }
    else if (ref.kind !== now.kind) add('different', `was ${ref.kind}, now ${now.kind}`);
    else if (ref.sha !== now.sha) add('different', now.diff?.reason || (ref.kind === 'text' ? 'the result text changed' : null));
    else if (ref.solved && !now.solved) add('different', 'the plate solution is gone');
    else add('same');
  }
  for (const name of new Set([...Object.keys(items), ...Object.keys(notChecked)])) {
    const id = `${caseId}:${name}`; if (refs.items[id]) continue;
    if (!items[name]) out.push({ id, case: caseId, verdict: 'no-reference', why: notChecked[name] });
    else out.push({ id, case: caseId, verdict: known.length ? 'different' : 'no-reference', why: items[name].failed ? items[name].text?.replace(/\s+/g, ' ').slice(0, 300) : known.length ? 'new: made now, not in the reference' : 'not recorded yet' });
  }
  if (!out.length) out.push({ id: caseId, case: caseId, verdict: 'not-checked', why: stopped || 'the case produced nothing' });
  return out;
}

/** 0 everything with a reference is the same, 1 any difference, 2 something not checked (or nothing checked at all). */
export function exitCode(results) {
  if (results.some(r => r.verdict === 'different')) return 1;
  return results.some(r => r.verdict === 'not-checked') || !results.some(r => r.verdict === 'same') ? 2 : 0;
}

const size = d => (d && d.max != null ? `largest ${Number.isFinite(d.max) ? +d.max.toPrecision(3) : 'not a number'}, ${+(100 * d.share).toPrecision(2)} % of pixels${d.tiny ? ', too small to see' : ''}` : '');

export function reportLines(results) {
  const lines = [], cases = [...new Set(results.map(r => r.case))], pad = Math.max(...cases.map(c => c.length), 10) + 2;
  for (const c of cases) {
    const rs = results.filter(r => r.case === c), n = v => rs.filter(r => r.verdict === v).length;
    const parts = [n('different') && `${n('different')} DIFFERENT`, n('not-checked') && `${n('not-checked')} not checked`, n('same') && `${n('same')} same`, n('no-reference') && `${n('no-reference')} without a reference`].filter(Boolean);
    lines.push(`${c.padEnd(pad)}${parts.join(', ')}`);
    const first = c.endsWith(':steps') && n('different') > 1 ? rs.find(r => r.verdict === 'different') : null;
    for (const r of rs) {
      if (r.verdict !== 'same') lines.push(`${' '.repeat(4)}${r.id.slice(c.length + 1) || r.id}: ${r.verdict === 'different' ? 'DIFFERENT' : r.verdict === 'not-checked' ? 'not checked' : 'no reference'}${[size(r.diff), r.why].filter(Boolean).map(x => `, ${x}`).join('')}`);
      if (r === first) lines.push(`${' '.repeat(6)}(the later ones may just follow from the first)`);
    }
  }
  return lines;
}

/** Adds references for items that have none; returns how many. None at all when an answer is a failure the case does not expect. */
export function recordItems(refs, caseId, items, { commit, mayFail = false }) {
  if (!mayFail && Object.values(items).some(it => it.failed)) return 0;
  let n = 0;
  for (const [name, it] of Object.entries(items)) {
    const id = `${caseId}:${name}`; if (refs.items[id]) continue;
    refs.items[id] = { ...entry(it), commit, ...(it.sameAsRun != null ? { sameAsRun: it.sameAsRun } : {}) }; n++;
  }
  return n;
}

/** One intended change becomes the reference. `last`: { code, items, different } of the latest run. */
export function acceptItem(refs, id, last, { why, code, commit, date }) {
  if (!String(why || '').trim()) throw new Error('say why the change is intended: --why "..."');
  if (!last) throw new Error('run the check first: only an image from the latest run can be accepted');
  if (last.code !== code) throw new Error('the code changed since the latest run: run the check again before accepting');
  if (!last.different.includes(id)) throw new Error(`${id} did not differ in the latest run; differing: ${last.different.join(', ') || 'nothing'}`);
  const old = refs.items[id], now = last.items[id];
  if (!now) { delete refs.items[id]; (refs.removed ||= []).push({ id, why, date, commit }); return { removed: true }; }
  refs.items[id] = { ...entry(now), commit, accepted: [...(old?.accepted || []), { why, date, commit, from: old?.sha ?? null }] };
  return { removed: false };
}

export function versionNote(refs, versions) {
  const d = Object.keys({ ...refs.versions, ...versions }).filter(k => refs.versions?.[k] !== versions[k]);
  return d.length ? `Not the program versions the references were made with: ${d.map(k => `${k} ${refs.versions?.[k] ?? 'unknown'} -> ${versions[k] ?? 'unknown'}`).join('; ')}. A difference may come from that.` : null;
}
