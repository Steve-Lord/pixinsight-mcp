// ============================================================================
// Patchy sky around a galaxy, on LINEAR data (2026-12-22).
//
// M33 (Seestar, 4 h 40 min): the stacked master has patches some 200 to 600 px wide. GradientCorrection leaves a third of them,
// and once the sky is darkened they are a tenth of its brightness, green and violet. GraXpert's model follows them; ABE of a
// higher degree does not and digs a dark moat around the galaxy instead.
//
// These decide between two corrections of the same image, all from block medians (stars do not count):
//   patches  half the 16..84 % range of the smoothed sky, far from everything bright
//   kept     the light in rings around what is bright (the galaxy's body, companions, big stars), as a share of what the plain correction leaves
// Measured, GradientCorrection -> GraXpert | ABE degree 4:
//   M33   patches ±2.6 -> ±0.6 | ±1.3 (1e-5)   rings kept 0.87 0.84 | 0.53 0.21
//   M31   patches ±1.9 -> ±1.4 | ±2.2          rings kept 1.01 1.02 1.05 1.11 | 0.64 0.48 0.21 -0.04   (fills the frame)
// A third number since 2026-12-27: colour. On the Seestar M31 GraXpert kept the light and took the blue out of the outer disc (blue against red 0.92
// of the core's instead of 1.27), so the finished disc came out olive. The plain correction left a sky as even as GraXpert's there.
// The faint-signal ratio of edge-bands.mjs cannot decide this: it calls the moat HELD (0.88) because the body outweighs the rings.
// ============================================================================

/** Rings must keep at least this share of the light. GraXpert kept 0.84 and more, the moat of ABE left 0.64 and less. */
export const KEEP_LIGHT = 0.75;
/** Blue and green against red may change by this much from the core outwards. Canon M31: 5 %, which nobody sees; Seestar M31: 27 %. */
export const KEEP_COLOUR = 0.10;
/** Steps of brightness, as a share of the brightest, in which colour is compared; the last ones only as far as they stand CLEAR times above the patches. */
const STEPS = [1, 0.5, 0.25, 0.12, 0.06, 0.03, 0.015, 0.007], CLEAR = 5, ENOUGH = 10;
const BODY = 0.12, MAX_BODY = 0.35, MIN_FAR = 8, RINGS = [[0, 2], [2, 4], [4, 6], [6, 8]];

/** Block size in pixels: about 115 blocks along the longer side. */
export const blockSize = (W, H) => Math.max(16, Math.round(Math.max(W, H) / 115));

/**
 * Pure ES5 (embedded into PJSR via toString, so the tested code is the executed code).
 * get(c, x0, y0, x1, y1) -> samples of channel c. Returns { w, h, m: [mean of the channels' medians per block], c: [the medians of each channel] or null for a mono image }.
 */
export function skyBlocksFrom(get, W, H, nc, B) {
  var w = Math.floor(W / B), h = Math.floor(H / B), m = [], each = nc > 1 ? [] : null;
  if (each) for (var k = 0; k < nc; k++) each.push([]);
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var s = 0;
    for (var c = 0; c < nc; c++) { var v = get(c, x * B, y * B, (x + 1) * B, (y + 1) * B); v.sort(function (p, q) { return p - q; }); s += v[v.length >> 1]; if (each) each[c].push(v[v.length >> 1]); }
    m.push(s / nc);
  }
  return { w: w, h: h, m: m, c: each };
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

/** Distance of every block from what is bright: the galaxy's body, its companions and big stars (above 12 % of the brightest). */
function distances(ref) {
  const { w, h } = ref, s = smooth(ref, 1), q = sorted(s), sky = at(q, 0.25), limit = sky + BODY * (at(q, 0.995) - sky), b = [];
  s.forEach((v, i) => { if (v > limit) b.push([i % w, Math.floor(i / w)]); });
  return { share: b.length / (w * h), d: s.map((_, i) => { const x = i % w, y = Math.floor(i / w); let m = Infinity; for (const [p, r] of b) m = Math.min(m, (x - p) ** 2 + (y - r) ** 2); return Math.sqrt(m); }) };
}

/**
 * The largest change of blue or green against red between two corrections, from the brightest parts outwards: 0.27 = 27 %. Measured against the
 * brightest parts, since a change that all of the galaxy shares is the colour calibration's business. Null without colour or with too few steps.
 */
function colourChange(ref, now, away, sky, patches) {
  if (!ref.c || !now.c || ref.c.length < 3 || now.c.length < 3) return null; const s = smooth(ref, 1), top = at(sorted(s), 0.998) - sky, zero = b => b.c.map(a => median(away.map(i => a[i]))), z0 = zero(ref), z1 = zero(now), ratios = [];
  for (let k = 0; k + 1 < STEPS.length && STEPS[k + 1] * top >= CLEAR * patches; k++) {
    const own = s.map((v, i) => i).filter(i => s[i] - sky > STEPS[k + 1] * top && (k === 0 || s[i] - sky <= STEPS[k] * top)); if (own.length < ENOUGH) continue;
    const of = (b, z) => { const v = b.c.map((a, c) => median(own.map(i => a[i])) - z[c]); return v[0] > 0 ? [v[1] / v[0], v[2] / v[0]] : null; }, a = of(ref, z0), b = of(now, z1); if (a && b && a.every(v => v > 0)) ratios.push([b[0] / a[0], b[1] / a[1]]);
  }
  return ratios.length < 2 ? null : Math.max(...ratios.slice(1).flatMap(q => q.map((v, i) => Math.abs(v / ratios[0][i] - 1))));
}

/** Compares a correction (`now`) with the plain one (`ref`) of the same image. */
export function compareGalaxySky(ref, now) {
  const { share, d } = distances(ref), far = d.reduce((a, v) => Math.max(a, v), 0);
  if (share > MAX_BODY || far < MIN_FAR) return { judged: false, better: false, patches: null, kept: [], colour: null, reason: `too little sky beside the galaxy (it covers ${(100 * share).toFixed(0)} % of the frame)` };
  const away = d.map((v, i) => i).filter(i => d[i] > far / 2);
  const read = b => { const s = smooth(b, 2), v = sorted(away.map(i => s[i])), sky = v[v.length >> 1]; return { sky, patches: (at(v, 0.84) - at(v, 0.16)) / 2, rings: RINGS.map(([a, e]) => median(b.m.filter((_, i) => d[i] > a && d[i] <= e)) - sky) }; };
  const a = read(ref), b = read(now), kept = [];
  for (let k = 0; k < RINGS.length && (k === 0 || a.rings[k] > 2 * a.patches); k++) kept.push(a.rings[k] > 0 ? b.rings[k] / a.rings[k] : 1);   // farther out the patches outshine the galaxy
  const colour = colourChange(ref, now, away, a.sky, a.patches), turned = colour != null && colour > KEEP_COLOUR;
  const worst = Math.min(...kept), reason = turned && worst >= KEEP_LIGHT ? `the galaxy's colour would change by ${(100 * colour).toFixed(0)} % on the way out` : worst < KEEP_LIGHT ? `the galaxy's outer light would drop to ${(100 * worst).toFixed(0)} %` : b.patches >= a.patches ? 'the sky is not more even' : 'the sky is more even, the outer light is kept';
  return { judged: true, better: worst >= KEEP_LIGHT && !turned && b.patches < a.patches, patches: [a.patches, b.patches], kept, colour, reason };
}

export function galaxySkyText(c) {
  if (!c.judged) return `sky around the galaxy not judged: ${c.reason}`;
  return `sky patches ±${(1e5 * c.patches[0]).toFixed(1)} -> ±${(1e5 * c.patches[1]).toFixed(1)} (1e-5), outer light kept ${c.kept.map(v => v.toFixed(2)).join('/')} from the body outwards${c.colour == null ? '' : `, colour changed by ${(100 * c.colour).toFixed(0)} %`}: ${c.reason}`;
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
    if (c.better) { log(`  Galaxy sky ${viewId}: GraXpert kept`); return { viewId, applied: true, patches: c.patches, kept: c.kept, colour: c.colour, reason: c.reason }; }
    reason = c.reason;
  } catch (e) { if (!done) throw e; reason = `GraXpert: ${e.message}`; }
  finally { if (reason) await deps.restore(ctx, viewId, plain); for (const v of [raw, plain]) await deps.close(ctx, v).catch(() => {}); }
  log(`  Galaxy sky ${viewId}: ${reason} -> plain correction kept`);
  return { viewId, applied: false, reason };
}
