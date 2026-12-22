// Same-image check: turns the trace of a saved run into steps that can be replayed without an agent. Pure.
// Calls the run refused never touched the image and are dropped (HOO 04bd553a: a refused curve was sent again; replaying
// both changed every later stage). Measuring, memory and model calls are dropped too, except the star-layer check: the
// star blend refuses without it.
const DROP = /^(measure|scan|check|recall|save_mem|save_and|list|get|vision|run_quality|finish|begin|suggest|compare|submit)/;
const KEEP = new Set(['check_star_layer_integrity']);

/** Steps of one agent, saves as { seq, save, stage, view }. `autosaves`: [{ n, view, ts }] the trace does not mention. */
export function readSteps(traceText, autosaves = [], agent = 'giga_orchestrator') {
  const rows = traceText.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.tool && r.agent === agent && !r.error);
  const steps = [];
  for (const r of rows) {
    if (r.tool === 'save_variant') {
      const n = Number((String(r.resultSummary).match(/variant_0*(\d+)/) || [])[1]);
      if (n) steps.push({ ts: r.ts, seq: r.seq, save: n, stage: r.args?.stage || '', view: r.args?.view_id });
    } else if (KEEP.has(r.tool) || !DROP.test(r.tool)) steps.push({ ts: r.ts, seq: r.seq, tool: r.tool, args: r.args || {} });
  }
  for (const a of [...autosaves].sort((x, y) => x.ts - y.ts)) {
    let i = steps.length; while (i > 0 && steps[i - 1].ts > a.ts) i--;
    steps.splice(i, 0, { ts: a.ts, seq: steps[i - 1]?.seq ?? 0, save: a.n, stage: 'automatic', view: a.view });
  }
  return steps.map(({ ts, ...s }) => s);
}

/** The views a call reads and the ones it changes or makes. */
function viewsOf(tool, args) {
  const makes = [], reads = [];
  for (const [k, v] of Object.entries(args)) {
    if (typeof v !== 'string' || k === 'variant_id' || !/(_id|_view)$/.test(k)) continue;
    const made = k === 'output_id' || (k === 'clone_id' && tool === 'clone_image') || (k === 'mask_id' && /^create_/.test(tool));
    if (made) makes.push(v);
    else if (tool === 'restore_from_clone' && k === 'target_id') makes.push(v);
    else { reads.push(v); if (k === 'view_id' || k === 'target_id') makes.push(v); }
  }
  return { makes, reads };
}

/** Marks every step whose input is not there, with the views that are to blame; an intact clone makes a view good again. */
export function planSteps(steps, views) {
  const good = new Set(views), bad = new Map();
  return steps.map((s) => {
    const { makes, reads } = s.save ? { makes: [], reads: [s.view] } : viewsOf(s.tool, s.args);
    if (/^close_/.test(s.tool || '')) { const m = reads.flatMap(v => bad.get(v) || []); for (const v of reads) { good.delete(v); bad.delete(v); } return { ...s, missing: [...new Set(m)] }; }
    const missing = [...new Set(reads.filter(v => !good.has(v)).flatMap(v => bad.get(v) || [v]))];
    for (const v of makes) { if (missing.length) { good.delete(v); bad.set(v, missing); } else { good.add(v); bad.delete(v); } }
    return { ...s, missing };
  });
}

/** Stands in for the judge: the verdicts the run recorded, a low-confidence tie for a pair it never saw. */
export function recordedJudge(tournaments) {
  const seen = new Map(), key = (a, b) => [a, b].sort().join('|');
  for (const t of tournaments) for (const v of [...(t?.verdicts || []), ...Object.values(t?.subRounds || {}).flatMap(r => r?.verdicts || [])]) seen.set(key(v.a, v.b), v);
  return async (X, Y) => {
    const v = seen.get(key(X.id, Y.id));
    return v ? { winner: v.winner, confidence: v.confidence, agreed: v.agreed, reasons: [] } : { winner: 'tie', confidence: 'low', agreed: false, reasons: ['no recorded verdict'] };
  };
}

/** Replaces text (paths of the original run) anywhere in a JSON value. */
export function remap(value, pairs) {
  if (typeof value === 'string') return pairs.reduce((s, [a, b]) => s.split(a).join(b), value);
  if (Array.isArray(value)) return value.map(v => remap(v, pairs));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, pairs)]));
  return value;
}
