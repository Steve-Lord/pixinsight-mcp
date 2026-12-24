// ============================================================================
// What star removal leaves BESIDE stars: with distorted corner stars (fast reducers on large sensors) SXT takes the core and leaves the wing
// some 40 px off, where the star layer is 0. In the starless narrowband channels it stays visible.
//
// Measured before anything is touched (2026-12-24): per region, the median of (picture - its smooth ground) at the same offset from the 40
// brightest stars. Nebula lies anywhere around stars and averages out; a leftover is always at the same place. The same is done around the same
// positions shifted by 150 px in 8 directions, which says how much the nebula and noise of this very region give by chance. Only a pattern
// 1.5x above that and bright enough to be seen counts, and only the pattern is taken out, fitted to each star. Otherwise not one pixel changes.
//  - Eight real fields (Rosette, a piece of it, M33, NGC 281, NGC 7000, IC 1396, Veil, M8): nothing to clean in any. With leftovers added to
//    the outer stars: strong ones were found in all but the piece (too few stars) and brought down to about a third in most.
//  - The version before flattened all that stood out near stars outside an envelope of the Ha. Near a star is every pixel of a rich field (100 %
//    of them), and the envelope counted from the median, which is nebula when nebula fills the frame: it filled a dark globule in IC 1396, dimmed
//    the Veil and M8's rim, and took a small object beside NGC 281.
// ============================================================================
import { connectedParts, measurePart, starLayerPartsPjsr } from './star-layer-parts.mjs';

export const STAR_LEFTOVER_DEFAULTS = {
  starShare: 0.01,  // the brightest share of the star layer that counts as stars (about 4300 stars in seven of the eight fields, whatever the camera)
  cell: 600,        // px, regions at least this large ...
  cells: 6,         // ... and at most this many along the longer side
  n: 40,            // the brightest stars of a region that are measured
  minStars: 20,     // fewer say nothing
  reach: 60,        // px, how far from its star a leftover can sit
  step: 3,          // px between the offsets looked at (the ground is blurred by sigma 3)
  shift: 150,       // px, how far the positions for comparison are shifted
  margin: 1.5,      // x the strongest pattern around the shifted positions; real fields reach 1.2 where it can be seen
  minAmp: 0.004,    // 1/255: fainter cannot be seen
  minSpots: 4,      // offsets above the limit
  alike: 0.8,       // correlation with the pattern a star's surroundings need (1 = the same shape)
};

/** The stars of a star layer, brightest first: [{ x, y, light }, ...]. */
export function brightestStars(S, W, H, share) {
  var v = [], i; for (i = 0; i < S.length; i += 7) v.push(S[i]);
  var T = Float32Array.from(v).sort()[Math.floor(v.length * (1 - share))], out = [], parts;
  if (!(T > 0)) { T = 0; for (i = 0; i < S.length; i++) if (S[i] > T) T = S[i]; if (!T) return out; T = T / 1000; }
  parts = connectedParts(S, W, H, T);
  for (var id in parts.px) if (parts.px[id].length >= 5) { var m = measurePart(S, W, H, parts.px[id]); out.push({ x: Math.round(m.x), y: Math.round(m.y), light: m.light }); }
  return out.sort(function (a, b) { return b.light - a.light; });
}

/**
 * X = the picture (changed in place), D = X blurred by sigma 3 less its smooth ground, stars = brightest first, o = all of
 * STAR_LEFTOVER_DEFAULTS. Returns { regions (measured), skipped (too few stars), ratio (strongest pattern against the shifted positions),
 * found: [{ x, y (middle of the region), outwards, ratio, amount, stars }], changed (share of the pixels, by more than minAmp) }.
 * Runs in Node and, with star-layer-parts.mjs, as text in PixInsight.
 */
export function cleanStarLeftovers(X, D, W, H, stars, o) {
  var size = Math.max(o.cell, Math.max(W, H) / o.cells), nx = Math.max(1, Math.round(W / size)), ny = Math.max(1, Math.round(H / size));
  var R = o.reach, K = Math.floor(R / o.step), N = 2 * K + 1, F = R + 2, out = { regions: 0, skipped: 0, ratio: 0, found: [], changed: 0 }, less = null;
  function inside(x, y) { return x > F && y > F && x < W - F - 1 && y < H - F - 1; }
  function turn(s, outwards) {   // the direction of the offsets: as in the picture (tilt), or outwards from its centre (coma)
    if (!outwards) return [1, 0];
    var dx = s.x - W / 2, dy = s.y - H / 2, q = Math.sqrt(dx * dx + dy * dy) || 1; return [dx / q, dy / q];
  }
  function pattern(st, outwards, sx, sy) {
    var at = []; st.forEach(function (s) { if (inside(s.x + sx, s.y + sy)) { var t = turn(s, outwards); at.push([s.x + sx, s.y + sy, t[0], t[1]]); } });
    if (at.length < o.minStars) return null;
    var m = new Float32Array(N * N), b = new Float32Array(at.length);
    for (var j = 0; j < N; j++) for (var i = 0; i < N; i++) {
      var u = (i - K) * o.step, v = (j - K) * o.step; if (u * u + v * v > R * R) continue;
      for (var q = 0; q < at.length; q++) { var p = at[q]; b[q] = D[Math.round(p[1] + u * p[3] + v * p[2]) * W + Math.round(p[0] + u * p[2] - v * p[3])]; }
      b.sort(); m[j * N + i] = b[b.length >> 1];
    }
    return m;
  }
  function strongest(m) { var t = 0; for (var i = 0; i < m.length; i++) t = Math.max(t, Math.abs(m[i])); return t; }
  function measured(st) {
    var best = null;
    [false, true].forEach(function (outwards) {
      var m = pattern(st, outwards, 0, 0), chance = 0, n = 0; if (!m) return;
      for (var a = 0; a < 8; a++) { var c = pattern(st, outwards, Math.round(o.shift * Math.cos(a * Math.PI / 4)), Math.round(o.shift * Math.sin(a * Math.PI / 4))); if (c) { n++; chance = Math.max(chance, strongest(c)); } }
      if (n < 4) return;
      var r = { m: m, outwards: outwards, top: strongest(m), chance: chance, limit: Math.max(o.minAmp, o.margin * chance), spots: 0 }; r.ratio = r.top / Math.max(chance, 1e-9);
      for (var i = 0; i < m.length; i++) if (Math.abs(m[i]) > r.limit) r.spots++;
      if (!best || r.ratio > best.ratio) best = r;
    });
    return best;
  }
  // the parts of the pattern that hang together with a spot above the limit, with a soft edge
  function cutOut(r) {
    var edge = Math.max(r.chance, r.top / 4), soft = new Float32Array(N * N), keep = new Uint8Array(N * N), todo = [], i;
    for (i = 0; i < N * N; i++) { var a = Math.abs(r.m[i]); soft[i] = a <= edge / 2 ? 0 : a >= edge ? r.m[i] : r.m[i] * (2 * a / edge - 1); if (a > r.limit) { keep[i] = 1; todo.push(i); } }
    while (todo.length) { i = todo.pop(); [-1, 1, -N, N].forEach(function (d) { var j = i + d; if (j < 0 || j >= N * N || (d === -1 && i % N === 0) || (d === 1 && i % N === N - 1) || keep[j] || soft[j] * r.m[i] <= 0) return; keep[j] = 1; todo.push(j); }); }
    for (i = 0; i < N * N; i++) if (!keep[i]) soft[i] = 0;
    return soft;
  }
  function takeOut(soft, r, all, mid) {
    var n = 0;
    for (var k = 0; k < all.length; k++) {
      var s = all[k], e = s.light / mid, t = turn(s, r.outwards), px = [], a = 0, b = 0, g = 0; if (e * r.top < o.minAmp / 4) break;
      for (var dy = -R; dy <= R; dy++) for (var dx = -R; dx <= R; dx++) {
        var x = s.x + dx, y = s.y + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
        var u = (dx * t[0] + dy * t[1]) / o.step + K, v = (dy * t[0] - dx * t[1]) / o.step + K, i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= N - 1 || j >= N - 1) continue;
        var p = u - i, q = v - j, c = j * N + i, w = (1 - q) * ((1 - p) * soft[c] + p * soft[c + 1]) + q * ((1 - p) * soft[c + N] + p * soft[c + N + 1]); if (!w) continue;
        var d = D[y * W + x] - less[y * W + x]; px.push([y * W + x, w]); a += d * w; b += w * w; g += d * d;
      }
      // a star of a light e has the pattern e times (less if the stretch presses it down). Under a third, or
      // another shape: it has none; over twice: the rest is nebula
      var f = b ? Math.min(2 * e, a / b) : 0; if (!(f > Math.min(e, 1) / 3) || a < o.alike * Math.sqrt(b * g)) continue;
      n++; for (var z = 0; z < px.length; z++) less[px[z][0]] += f * px[z][1];
    }
    return n;
  }
  for (var cy = 0; cy < ny; cy++) for (var cx = 0; cx < nx; cx++) {
    var all = stars.filter(function (s) { return s.x >= cx * W / nx && s.x < (cx + 1) * W / nx && s.y >= cy * H / ny && s.y < (cy + 1) * H / ny; });
    var st = all.filter(function (s) { return inside(s.x, s.y); }).slice(0, o.n), r = measured(st);
    if (!r) { out.skipped++; continue; }
    out.regions++; out.ratio = Math.max(out.ratio, r.ratio); if (r.spots < o.minSpots) continue;
    if (!less) less = new Float32Array(W * H);
    out.found.push({ x: Math.round((cx + 0.5) * W / nx), y: Math.round((cy + 0.5) * H / ny), outwards: r.outwards, ratio: r.ratio, amount: r.top, stars: takeOut(cutOut(r), r, all, st[st.length >> 1].light) });
  }
  if (less) { var many = 0; for (var i = 0; i < less.length; i++) if (less[i]) { X[i] -= less[i]; if (Math.abs(less[i]) > o.minAmp) many++; } out.changed = many / less.length; }
  return out;
}

/** PJSR: on stretched STARLESS mono views, with the saved linear star layers of the same size. */
export function starLeftoversPjsr(viewIds, starLayerPaths, opts = {}) {
  const o = { ...STAR_LEFTOVER_DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) };
  return `
${starLayerPartsPjsr()}
${brightestStars.toString()}
${cleanStarLeftovers.toString()}
(function () {
var o = ${JSON.stringify(o)}, views = ${JSON.stringify(viewIds)}, paths = ${JSON.stringify(starLayerPaths)};
function shut(id) { var w = ImageWindow.windowById(id); if (!w.isNull) w.forceClose(); }
function copyOf(img, id) { shut(id); var w = new ImageWindow(img.width, img.height, 1, 32, true, false, id); w.mainView.beginProcess(); w.mainView.image.assign(img); w.mainView.endProcess(); return w; }
var first = ImageWindow.windowById(views[0]); if (first.isNull) throw new Error('view not found: ' + views[0]);
var W = first.mainView.image.width, H = first.mainView.image.height, rc = new Rect(0, 0, W, H), S = new Float32Array(W * H), one = new Float32Array(W * H), i;
paths.forEach(function (p) {
  var a = ImageWindow.open(p), w = null; for (var k = 0; k < a.length; k++) { if (a[k].mainView.id.indexOf('crop_mask') >= 0) a[k].forceClose(); else w = a[k]; }
  if (!w) throw new Error('could not open ' + p);
  var im = w.mainView.image, same = im.width === W && im.height === H; if (same) im.getSamples(one, rc, 0); w.forceClose();
  if (!same) throw new Error('star layer differs in size: ' + p);
  for (i = 0; i < S.length; i++) if (one[i] > S[i]) S[i] = one[i];
});
var stars = brightestStars(S, W, H, o.starShare), out = [];
views.forEach(function (id) {
  var w = ImageWindow.windowById(id); if (w.isNull) throw new Error('view not found: ' + id);
  var img = w.mainView.image; if (img.width !== W || img.height !== H || img.numberOfChannels !== 1) throw new Error(id + ' differs in size or is no mono image');
  var X = new Float32Array(W * H), D = new Float32Array(W * H); img.getSamples(X, rc, 0);
  var G = copyOf(img, '__sl_G'), C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = 3; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(G.mainView);
  G.mainView.image.getSamples(D, rc, 0); G.forceClose();
  var B = copyOf(img, '__sl_B'), IR = new IntegerResample; IR.zoomFactor = -48; IR.downsamplingMode = IntegerResample.prototype.Median; IR.executeOn(B.mainView);
  var RS = new Resample; RS.mode = Resample.prototype.AbsolutePixels; RS.absoluteMode = Resample.prototype.ForceWidthAndHeight; RS.xSize = W; RS.ySize = H; RS.interpolation = Resample.prototype.BicubicSpline; RS.executeOn(B.mainView);
  B.mainView.image.getSamples(one, rc, 0); B.forceClose();
  for (i = 0; i < D.length; i++) D[i] -= one[i];
  var r = cleanStarLeftovers(X, D, W, H, stars, o); r.view = id;
  if (r.found.length) { for (i = 0; i < X.length; i++) X[i] = Math.min(1, Math.max(0, X[i])); w.mainView.beginProcess(); img.setSamples(X, rc, 0); w.mainView.endProcess(); }
  out.push(r);
});
return JSON.stringify(out);
})();
`;
}

export async function repairStarResiduals(ctx, viewIds, starLayerPaths, opts = {}) {
  const r = await ctx.pjsr(starLeftoversPjsr(viewIds, starLayerPaths, opts));
  if (r.status === 'error') throw new Error('repairStarResiduals failed: ' + (r.error?.message || 'unknown'));
  return JSON.parse(r.outputs?.consoleOutput || '[]');
}

export const starLeftoversReport = list => 'Leftovers beside stars: ' + list.map(r => `${r.view} ${r.found.length
  ? `in ${r.found.length} of ${r.regions} regions, ${r.found.reduce((a, f) => a + f.stars, 0)} stars, ${(100 * r.changed).toFixed(2)} % of the pixels cleaned`
  : r.regions ? 'none' : 'not looked for (too few stars)'}`).join('; ');
