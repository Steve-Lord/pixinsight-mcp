// ============================================================================
// Patchy sky around a galaxy, on LINEAR data (2026-12-22).
//
// M33 (Seestar, 4 h 40 min): the stacked master has patches some 200 to 600 px wide. GradientCorrection leaves a third of them,
// and once the sky is darkened they are a tenth of its brightness, green and violet. GraXpert's model follows them; ABE of a
// higher degree does not and digs a dark moat around the galaxy instead.
//
// Two numbers decide between two corrections of the same image, both from block medians (stars do not count):
//   patches  half the 16..84 % range of the smoothed sky, far from the galaxy
//   kept     the galaxy's light in rings around its body, as a share of what the plain correction leaves
// Measured, GradientCorrection -> GraXpert | ABE degree 4:
//   M33   patches ±2.6 -> ±0.6 | ±1.3 (1e-5)   rings kept 0.87 0.84 | 0.53 0.21
//   M31   patches ±1.3 -> ±0.5 | ±2.4          rings kept 0.98 0.97 0.99 1.00 | 0.59 0.43 0.20 -0.06   (fills the frame)
// The faint-signal ratio of edge-bands.mjs cannot decide this: it calls the moat HELD (0.88) because the body outweighs the rings.
// ============================================================================

/** Rings must keep at least this share of the light. GraXpert kept 0.84 and more, the moat of ABE left 0.60 and less. */
export const KEEP_LIGHT = 0.75;
const BODY = 0.12, MAX_BODY = 0.35, MIN_FAR = 8, RINGS = [[0, 2], [2, 4], [4, 6], [6, 8]];

/** Block size in pixels: about 115 blocks along the longer side. */
export const blockSize = (W, H) => Math.max(16, Math.round(Math.max(W, H) / 115));

/**
 * Pure ES5 (embedded into PJSR via toString, so the tested code is the executed code).
 * get(c, x0, y0, x1, y1) -> samples of channel c. Returns { w, h, m: [mean of the channels' medians per block] }.
 */
export function skyBlocksFrom(get, W, H, nc, B) {
  var w = Math.floor(W / B), h = Math.floor(H / B), m = [];
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var s = 0;
    for (var c = 0; c < nc; c++) { var v = get(c, x * B, y * B, (x + 1) * B, (y + 1) * B); v.sort(function (p, q) { return p - q; }); s += v[v.length >> 1]; }
    m.push(s / nc);
  }
  return { w: w, h: h, m: m };
}

export async function measureSkyBlocks(ctx, viewId) {
  const id = String(viewId).replace(/'/g, '');
  const r = await ctx.pjsr(`(function () {
    ${skyBlocksFrom.toString().replace('export ', '')}
    var w = ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('measureSkyBlocks: view not found: ${id}');
    var im = w.mainView.image, B = (${blockSize})(im.width, im.height);
    function get(c, x0, y0, x1, y1) { var n = (x1 - x0) * (y1 - y0), b = new Float32Array(n); im.getSamples(b, new Rect(x0, y0, x1, y1), c); var a = []; for (var i = 0; i < n; i += 2) a.push(b[i]); return a; }
    return JSON.stringify(skyBlocksFrom(get, im.width, im.height, im.numberOfChannels, B));
  })()`);
  if (r.status === 'error') throw new Error('measureSkyBlocks: ' + (r.error?.message || r.message));
  return JSON.parse(r.outputs.consoleOutput);
}

const sorted = a => [...a].sort((p, q) => p - q), at = (s, f) => s[Math.floor(f * (s.length - 1))], median = a => { const s = sorted(a); return s[s.length >> 1]; };
function smooth({ w, h, m }, r) {
  return m.map((_, i) => { const x = i % w, y = Math.floor(i / w), v = []; for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v.push(m[j * w + k]); return median(v); });
}

/** Distance of every block from the galaxy's body: the blocks above 12 % of its brightness that hang together with the brightest. */
function distances(ref) {
  const { w, h } = ref, s = smooth(ref, 1), q = sorted(s), sky = at(q, 0.25), limit = sky + BODY * (at(q, 0.995) - sky), first = s.reduce((b, v, i) => (v > s[b] ? i : b), 0), body = new Set([first]), next = [first];
  while (next.length) { const i = next.pop(); for (const j of [i % w ? i - 1 : -1, i % w < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !body.has(j) && s[j] > limit) { body.add(j); next.push(j); } }
  const b = [...body].map(i => [i % w, Math.floor(i / w)]);
  return { share: b.length / (w * h), d: s.map((_, i) => { const x = i % w, y = Math.floor(i / w); let m = Infinity; for (const [p, r] of b) m = Math.min(m, (x - p) ** 2 + (y - r) ** 2); return Math.sqrt(m); }) };
}

/** Compares a correction (`now`) with the plain one (`ref`) of the same image. */
export function compareGalaxySky(ref, now) {
  const { share, d } = distances(ref), far = d.reduce((a, v) => Math.max(a, v), 0);
  if (share > MAX_BODY || far < MIN_FAR) return { judged: false, better: false, patches: null, kept: [], reason: `too little sky beside the galaxy (it covers ${(100 * share).toFixed(0)} % of the frame)` };
  const away = d.map((v, i) => i).filter(i => d[i] > far / 2);
  const read = b => { const s = smooth(b, 2), v = sorted(away.map(i => s[i])), sky = v[v.length >> 1]; return { patches: (at(v, 0.84) - at(v, 0.16)) / 2, rings: RINGS.map(([a, e]) => median(b.m.filter((_, i) => d[i] > a && d[i] <= e)) - sky) }; };
  const a = read(ref), b = read(now), kept = [];
  for (let k = 0; k < RINGS.length && (k === 0 || a.rings[k] > 2 * a.patches); k++) kept.push(a.rings[k] > 0 ? b.rings[k] / a.rings[k] : 1);   // farther out the patches outshine the galaxy
  const worst = Math.min(...kept), reason = worst < KEEP_LIGHT ? `the galaxy's outer light would drop to ${(100 * worst).toFixed(0)} %` : b.patches >= a.patches ? 'the sky is not more even' : 'the sky is more even, the outer light is kept';
  return { judged: true, better: worst >= KEEP_LIGHT && b.patches < a.patches, patches: [a.patches, b.patches], kept, reason };
}

export function galaxySkyText(c) {
  if (!c.judged) return `sky around the galaxy not judged: ${c.reason}`;
  return `sky patches ±${(1e5 * c.patches[0]).toFixed(1)} -> ±${(1e5 * c.patches[1]).toFixed(1)} (1e-5), outer light kept ${c.kept.map(v => v.toFixed(2)).join('/')} from the body outwards: ${c.reason}`;
}

/**
 * Levels the sky of a galaxy without AI: the plain correction, then GraXpert from the untouched image; the better one stays.
 * deps: { plain(ctx, view), runBge(ctx, view), clone(ctx, from, to), restore(ctx, view, clone), close(ctx, view), blocks?(ctx, view) }
 */
export async function levelGalaxySky(ctx, viewId, deps, log = () => {}) {
  const blocks = deps.blocks || measureSkyBlocks, raw = `${viewId}_sky0`, plain = `${viewId}_sky1`; let done = false, reason;
  try {
    await deps.clone(ctx, viewId, raw); await deps.plain(ctx, viewId); await deps.clone(ctx, viewId, plain); done = true;
    const ref = await blocks(ctx, viewId);
    await deps.restore(ctx, viewId, raw); await deps.runBge(ctx, viewId);
    const c = compareGalaxySky(ref, await blocks(ctx, viewId)); log(`  Galaxy sky ${viewId}: ${galaxySkyText(c)}`);
    if (c.better) { log(`  Galaxy sky ${viewId}: GraXpert kept`); return { viewId, applied: true, patches: c.patches, kept: c.kept, reason: c.reason }; }
    reason = c.reason;
  } catch (e) { if (!done) throw e; reason = `GraXpert: ${e.message}`; }
  finally { if (reason) await deps.restore(ctx, viewId, plain); for (const v of [raw, plain]) await deps.close(ctx, v).catch(() => {}); }
  log(`  Galaxy sky ${viewId}: ${reason} -> plain correction kept`);
  return { viewId, applied: false, reason };
}
