// ============================================================================
// Edge-band measurement on LINEAR data (2026-11-30).
//
// Amp glow / stray light along a frame edge (M45 Canon 10D: right edge R +10 %, G/B +4 % of sky, ~280 px wide) is
// invisible linear, becomes a brick-red band after the stretch, and is missed by every whole-frame metric: the
// colour-gradient score (48 or 192 cells) and its column/row band fit both read the same on the unfixed master and
// the hand-fixed one, because the nebula in the middle of the frame dominates them. GC / ABE cannot follow a band
// that narrow; GraXpert's AI background model removes it (9.7 % -> 1.6 %, nebula kept).
//
// Measure: for each edge, split it into thirds; per third and channel, the 25th percentile of each of the outermost
// 16 strips (4 px deep) minus the 25th percentile of a reference strip `refDepth` px in, as % of the channel's sky
// median; keep the largest |excess|. The 25th percentile rejects stars and most nebula.
// ============================================================================

/**
 * Pure ES5 (embedded into PJSR via toString, so the tested code is the executed code).
 * get(c, x0, y0, x1, y1) -> array of samples of channel c in [x0,x1) x [y0,y1).
 * Returns { edges: {left,right,top,bottom: {pct:[c0,c1,c2], max, channel}}, max, edge, channel, pos: {pct, edge, channel} }.
 * `pos` is the largest POSITIVE excess: glow and stray light add light; a darker edge (vignetting, a crop through
 * nebula) is not a glow band.
 */
export function edgeBandsFrom(get, W, H, nc, sky, opts) {
  var strips = (opts && opts.strips) || 16, depth = (opts && opts.depth) || 4, refDepth = (opts && opts.refDepth) || 420;
  function q25(a) { a.sort(function (p, q) { return p - q; }); return a.length ? a[Math.floor(a.length * 0.25)] : 0; }
  function rectFor(edge, d0, d1, s0, s1) {   // d = distance from the edge, s = position along it
    if (edge === 'left') return [d0, s0, d1, s1];
    if (edge === 'right') return [W - d1, s0, W - d0, s1];
    if (edge === 'top') return [s0, d0, s1, d1];
    return [s0, H - d1, s1, H - d0];
  }
  var out = { edges: {}, max: 0, edge: null, channel: -1, pos: { pct: 0, edge: null, channel: -1 } };
  var names = ['left', 'right', 'top', 'bottom'];
  for (var e = 0; e < 4; e++) {
    var edge = names[e], len = (edge === 'left' || edge === 'right') ? H : W, span = (edge === 'left' || edge === 'right') ? W : H;
    var rd = Math.min(refDepth, Math.floor(span / 3));
    var pct = [], best = 0, bestC = -1;
    for (var c = 0; c < nc; c++) {
      var mx = 0;
      for (var t = 0; t < 3; t++) {
        var s0 = Math.floor(t * len / 3), s1 = Math.floor((t + 1) * len / 3);
        var r = rectFor(edge, rd, rd + depth, s0, s1), ref = q25(get(c, r[0], r[1], r[2], r[3]));
        for (var k = 0; k < strips; k++) {
          var r2 = rectFor(edge, k * depth, (k + 1) * depth, s0, s1);
          var v = (q25(get(c, r2[0], r2[1], r2[2], r2[3])) - ref) / (sky[c] || 1e-6) * 100;
          if (Math.abs(v) > Math.abs(mx)) mx = v;
        }
      }
      pct.push(mx);
      if (mx > out.pos.pct) out.pos = { pct: mx, edge: edge, channel: c };
      if (Math.abs(mx) > Math.abs(best)) { best = mx; bestC = c; }
    }
    out.edges[edge] = { pct: pct, max: best, channel: bestC };
    if (Math.abs(best) > Math.abs(out.max)) { out.max = best; out.edge = edge; out.channel = bestC; }
  }
  return out;
}

/** Threshold (% of sky) for the largest POSITIVE edge excess to count as a glow band. Measured 2026-11-30: M45 unfixed
 * +9.9, M45 GC+ABE +9.2; M45 hand-fixed +1.0, M45 GraXpert +1.6, Bubble +1.8, IC1805 crop +1.0 (its -4.2 is a dark edge). */
export const EDGE_BAND_PCT = 4;

export function edgeBandsText(eb) {
  if (!eb || !eb.edges) return 'edge bands: n/a';
  const ch = ['R', 'G', 'B'];
  const parts = Object.entries(eb.edges).map(([k, v]) => `${k} ${v.pct.map(p => p.toFixed(1)).join('/')}`);
  return `edge excess % of sky (R/G/B): ${parts.join(', ')}; largest positive ${eb.pos.pct.toFixed(1)} % (${eb.pos.edge ?? '-'}, ${ch[eb.pos.channel] ?? '-'})${eb.pos.pct >= EDGE_BAND_PCT ? ' = EDGE GLOW BAND' : ''}`;
}

/** Measure edge bands of a LINEAR view in PixInsight. */
export async function measureEdgeBands(ctx, viewId, opts = {}) {
  const id = String(viewId).replace(/'/g, '');
  const r = await ctx.pjsr(`(function () {
    ${edgeBandsFrom.toString().replace('export ', '')}
    var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('measureEdgeBands: view not found: ${id}');
    var im = w.mainView.image, W = im.width, H = im.height, nc = im.numberOfChannels, sky = [];
    for (var c = 0; c < nc; c++) { im.selectedChannel = c; sky.push(im.median()); } im.resetChannelSelection();
    function get(c, x0, y0, x1, y1) { var n = (x1 - x0) * (y1 - y0), b = new Float32Array(n); im.getSamples(b, new Rect(x0, y0, x1, y1), c); var a = []; for (var i = 0; i < n; i += 2) a.push(b[i]); return a; }
    return JSON.stringify(edgeBandsFrom(get, W, H, nc, sky, ${JSON.stringify(opts)}));
  })()`);
  if (r.status === 'error') throw new Error('measureEdgeBands: ' + (r.error?.message || r.message));
  return JSON.parse(r.outputs.consoleOutput);
}

/** True when the largest positive edge excess marks a glow band. */
export function hasEdgeBand(eb, threshold = EDGE_BAND_PCT) { return !!eb && !!eb.pos && eb.pos.pct >= threshold; }

// ----------------------------------------------------------------------------
// Faint extended signal guard: per channel, mean over 32 px blocks (block MEDIAN, so stars are ignored) of the block's
// excess over the 25th-percentile block, ignoring the outer 15 % of the frame (where edge glow sits). Absolute units:
// GraXpert Subtraction keeps the scale but shifts the sky level. After/before ratios measured 2026-11-30:
// M45 -> GraXpert 1.23/1.00/1.00 (nebula kept), M45 -> hand fix 0.88/1.00/0.99, M45 -> GC+ABE 0.94/0.97/0.96,
// Bubble -> GraXpert 0.95/0.61/0.68 (faint cloud thinned, visible in the previews).
// ----------------------------------------------------------------------------
export function extendedSignalFrom(get, W, H, nc, opts) {
  var B = (opts && opts.block) || 32, mf = (opts && opts.margin) || 0.15;
  var bx0 = Math.floor(W * mf / B), by0 = Math.floor(H * mf / B), bx1 = Math.floor(W / B) - bx0, by1 = Math.floor(H / B) - by0, out = [];
  for (var c = 0; c < nc; c++) {
    var blocks = [];
    for (var by = by0; by < by1; by++) for (var bx = bx0; bx < bx1; bx++) {
      var v = get(c, bx * B, by * B, (bx + 1) * B, (by + 1) * B); v.sort(function (p, q) { return p - q; }); blocks.push(v[v.length >> 1]);
    }
    var s = blocks.slice().sort(function (p, q) { return p - q; }), base = s[Math.floor(s.length * 0.25)], t = 0;
    for (var i = 0; i < blocks.length; i++) t += Math.max(0, blocks[i] - base);
    out.push(blocks.length ? t / blocks.length : 0);
  }
  return out;
}

/** Undo an automatic background correction when any channel's extended signal falls below this ratio. */
export const SIGNAL_KEEP_RATIO = 0.8;

/** HELD / DROPPED from before/after extended signal. Pure. */
export function faintSignalVerdict(before, after, keep = SIGNAL_KEEP_RATIO) {
  const ratio = after.map((v, i) => (before[i] > 0 ? v / before[i] : 1));
  return { ratio, verdict: Math.min(...ratio) < keep ? 'DROPPED' : 'HELD' };
}

export async function measureExtendedSignal(ctx, viewId, opts = {}) {
  const id = String(viewId).replace(/'/g, '');
  const r = await ctx.pjsr(`(function () {
    ${extendedSignalFrom.toString().replace('export ', '')}
    var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('measureExtendedSignal: view not found: ${id}');
    var im = w.mainView.image;
    function get(c, x0, y0, x1, y1) { var n = (x1 - x0) * (y1 - y0), b = new Float32Array(n); im.getSamples(b, new Rect(x0, y0, x1, y1), c); var a = []; for (var i = 0; i < n; i += 2) a.push(b[i]); return a; }
    return JSON.stringify(extendedSignalFrom(get, im.width, im.height, im.numberOfChannels, ${JSON.stringify(opts)}));
  })()`);
  if (r.status === 'error') throw new Error('measureExtendedSignal: ' + (r.error?.message || r.message));
  return JSON.parse(r.outputs.consoleOutput);
}

/** Keep the automatic GraXpert result only if the band shrank below the threshold (and at least halved) and no channel's
 * extended signal fell below SIGNAL_KEEP_RATIO. Pure. */
export function edgeGraxpertDecision(eb0, eb1, sig0, sig1) {
  const ratio = sig1.map((v, i) => (sig0[i] > 0 ? v / sig0[i] : 1)), minRatio = Math.min(...ratio);
  const bandFixed = eb1.pos.pct < Math.min(EDGE_BAND_PCT, 0.5 * eb0.pos.pct);
  const keep = bandFixed && minRatio >= SIGNAL_KEEP_RATIO;
  return { keep, ratio, reason: keep ? 'edge band removed, extended signal kept'
    : !bandFixed ? `band not removed (${eb0.pos.pct.toFixed(1)} -> ${eb1.pos.pct.toFixed(1)} %)`
    : `extended signal dropped (min ratio ${minRatio.toFixed(2)} < ${SIGNAL_KEEP_RATIO})` };
}

/**
 * Apply GraXpert BGE to a linear view only when it shows an edge glow band; keep it only if the band shrank and no
 * channel lost extended signal. Returns a report object (also used for the agent's note and the trace).
 * deps: { runBge(ctx, viewId), clone(ctx, src, dst), restore(ctx, target, clone), close(ctx, id) }
 */
export async function autoEdgeGraxpert(ctx, viewId, deps, log = () => {}) {
  const eb0 = await measureEdgeBands(ctx, viewId);
  log(`  Edge bands ${viewId}: ${edgeBandsText(eb0)}`);
  if (!hasEdgeBand(eb0)) return { viewId, applied: false, reason: 'no edge glow band', before: eb0.pos };
  const sig0 = await measureExtendedSignal(ctx, viewId);
  const backup = `${viewId}_preGX`;
  await deps.clone(ctx, viewId, backup);
  try {
    const g = await deps.runBge(ctx, viewId);
    const eb1 = await measureEdgeBands(ctx, viewId), sig1 = await measureExtendedSignal(ctx, viewId);
    const d = edgeGraxpertDecision(eb0, eb1, sig0, sig1), keep = d.keep;
    const rep = { viewId, applied: keep, before: eb0.pos, after: eb1.pos, signalRatio: d.ratio.map(v => +v.toFixed(3)), seconds: g?.seconds, reason: d.reason };
    log(`  GraXpert on ${viewId}: edge ${eb0.pos.pct.toFixed(1)} -> ${eb1.pos.pct.toFixed(1)} %, signal ratio ${rep.signalRatio.join('/')} -> ${keep ? 'KEPT' : 'UNDONE (' + rep.reason + ')'}`);
    if (!keep) await deps.restore(ctx, viewId, backup);
    return rep;
  } catch (e) {
    await deps.restore(ctx, viewId, backup).catch(() => {});
    log(`  GraXpert on ${viewId} failed, view restored: ${e.message}`);
    return { viewId, applied: false, reason: 'GraXpert failed: ' + e.message, before: eb0.pos };
  } finally {
    await deps.close(ctx, backup).catch(() => {});
  }
}
