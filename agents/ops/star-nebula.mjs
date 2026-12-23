// ============================================================================
// Compact nebulae back from the star layer (2026-12-23, M33 at the Seestar's 2.4"/px).
//
// StarXTerminator takes NGC 604 for a star: all of its light goes into the star layer, the starless galaxy has a gap
// there, and the star finish (4 x MTF, star reduction) turns it into a small white blob. The same in the 30D and 60D
// stacks of M33. Moving such an object back while both layers are linear keeps their sum, so nothing is invented.
//
// What tells it from a star, measured on ten star layers (M33 x3, M31 x2, Double Cluster, M45, Horsehead, Rosette, Bubble):
//  - it covers far more pixels than a star of the same peak (the layer's own stars give the comparison);
//  - its light is spread evenly, not mostly in one star-like point: with a real star on it, moving it would put that star
//    into the starless image;
//  - it is far fainter than the bright stars. Needed because the camera cuts bright stars flat, which makes them and
//    blends of them look wide and even too: those peak at 0.79-1.24 of the bright stars' level, real finds at 0.14 or less.
// Finds: M33 11, 5 and 6 (NGC 604 first in each, then smaller H II regions), M31 1 (the core of M32), all others none.
// ============================================================================

export const STAR_NEBULA_DEFAULTS = {
  noiseK: 8,        // a part of the star layer = connected pixels above noiseK x the starless noise ...
  minLevel: 2e-4,   // ... and above this
  minStarArea: 12,  // px, smaller parts are not used
  minArea: 60,      // px a nebula covers at least
  minExcess: 4,     // its area / the area of this layer's stars with the same peak
  minFlat: 0.09,    // its mean / its peak; lower = a real star sits on it (M33 has two such), then it all stays a star
  maxPeak: 0.30,    // its peak / the bright stars' level (10th percentile of the peaks of the 30 parts with most light)
  minStars: 200,    // fewer parts than this: no comparison possible, nothing is done
  margin: 6,        // px, soft edge around it
};

/**
 * Find nebulae in a linear star layer. L = its luminance (row by row), noise = pixel noise of the starless layer,
 * o = all of STAR_NEBULA_DEFAULTS.
 * Returns { parts: [{x, y, area, peak, light, excess}], stars, threshold, level, weight, reason? }; weight (0..1, what
 * share of each pixel to move) is null when there is nothing. Runs in Node and, as text, in PixInsight: no outside names.
 */
export function findNebulaeInStars(L, W, H, noise, o) {
  var T = Math.max(o.noiseK * noise, o.minLevel), N = W * H, i, k, x, y;
  var out = { parts: [], stars: 0, threshold: T, level: 0, weight: null };
  // connected parts above T (8 neighbours): lab = 1 + smallest pixel index of the part
  var lab = new Int32Array(N);
  function root(a) { while (lab[a] !== a + 1) { lab[a] = lab[lab[a] - 1]; a = lab[a] - 1; } return a; }
  function join(a, b) { a = root(a); b = root(b); if (a < b) lab[b] = a + 1; else if (b < a) lab[a] = b + 1; }
  for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
    i = y * W + x; if (!(L[i] > T)) continue;
    lab[i] = i + 1;
    if (x > 0 && lab[i - 1]) join(i, i - 1);
    if (y > 0) { if (lab[i - W]) join(i, i - W); if (x > 0 && lab[i - W - 1]) join(i, i - W - 1); if (x < W - 1 && lab[i - W + 1]) join(i, i - W + 1); }
  }
  var px = {}, r;
  for (i = 0; i < N; i++) if (lab[i]) { r = root(i); if (px[r]) px[r].push(i); else px[r] = [i]; }
  var P = [];
  for (var id in px) {
    var q = px[id]; if (q.length < o.minStarArea) continue;
    var pk = 0, F = 0, sx = 0, sy = 0, edge = false;
    for (k = 0; k < q.length; k++) {
      i = q[k]; x = i % W; y = (i - x) / W; var v = L[i];
      if (x < 3 || y < 3 || x > W - 4 || y > H - 4) edge = true;
      if (v > pk) pk = v; F += v; sx += v * x; sy += v * y;
    }
    P.push({ id: +id, x: sx / F, y: sy / F, area: q.length, peak: pk, light: F, edge: edge });
  }
  out.stars = P.length;
  if (P.length < o.minStars) { out.reason = 'too few stars to compare with (' + P.length + ')'; return out; }
  var top = P.slice().sort(function (a, b) { return b.light - a.light; }).slice(0, 30).map(function (p) { return p.peak; }).sort(function (a, b) { return a - b; });
  out.level = top[Math.floor(0.1 * (top.length - 1))];
  // the area of a star with this peak: running median over the 121 parts nearest in peak
  P.sort(function (a, b) { return a.peak - b.peak; });
  var hits = [];
  for (k = 0; k < P.length; k++) {
    var p = P[k];
    if (p.edge || p.area < o.minArea || p.peak > o.maxPeak * out.level || p.light / (p.peak * p.area) < o.minFlat) continue;
    var near = P.slice(Math.max(0, k - 60), k + 61).map(function (s) { return s.area; }).sort(function (a, b) { return a - b; });
    p.excess = p.area / near[near.length >> 1];
    if (p.excess < o.minExcess) continue;
    hits.push(p);
  }
  if (!hits.length) return out;
  hits.sort(function (a, b) { return b.light - a.light; });
  // 1 on the object, falling to 0 over the margin; the stars around it (other parts of star size) are left out
  var w = new Float32Array(N), own = {}; hits.forEach(function (h) { own[h.id] = true; });
  var g = o.margin, disc = [];
  for (y = -g; y <= g; y++) for (x = -g; x <= g; x++) { var d = Math.sqrt(x * x + y * y); if (d <= g) disc.push([x, y, 1 - d / (g + 1)]); }
  hits.forEach(function (h) {
    var q = px[h.id];
    for (var k = 0; k < q.length; k++) {
      var x0 = q[k] % W, y0 = (q[k] - x0) / W;
      for (var m = 0; m < disc.length; m++) {
        var X = x0 + disc[m][0], Y = y0 + disc[m][1]; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        var n = Y * W + X; if (disc[m][2] <= w[n]) continue;
        if (lab[n]) { var t = root(n); if (!own[t] && px[t].length >= o.minStarArea) continue; }
        w[n] = disc[m][2];
      }
    }
    out.parts.push({ x: Math.round(h.x), y: Math.round(h.y), area: h.area, peak: h.peak, light: h.light, excess: h.excess });
  });
  out.weight = w;
  return out;
}

/** Move share `weight` of one channel of the star layer into the starless layer (both changed in place). Returns the light moved. */
export function moveNebulae(stars, starless, weight) {
  var sum = 0;
  for (var i = 0; i < weight.length; i++) {
    if (!weight[i]) continue;
    var m = stars[i] * weight[i]; if (!(m > 0)) continue;
    stars[i] -= m; starless[i] += m; sum += m;
  }
  return sum;
}

/** PJSR: do both on the linear views `starlessId` and `starsId`; prints { applied, parts, stars, level, moved, reason }. */
export function restoreNebulaePjsr(starlessId, starsId, opts = {}) {
  return `
${findNebulaeInStars.toString().replace('export ', '')}
${moveNebulae.toString().replace('export ', '')}
var __bw = ImageWindow.windowById('${starlessId}'), __sw = ImageWindow.windowById('${starsId}');
if (__bw.isNull || __sw.isNull) throw new Error('star-layer nebulae: view not found: ' + (__bw.isNull ? '${starlessId}' : '${starsId}'));
var __bi = __bw.mainView.image, __si = __sw.mainView.image, __W = __si.width, __H = __si.height, __n = __si.numberOfChannels;
if (__bi.width !== __W || __bi.height !== __H || __bi.numberOfChannels !== __n) throw new Error('star-layer nebulae: the two layers differ in size');
var __rc = new Rect(0, 0, __W, __H), __S = [], __B = [], __c, __i;
var __L = new Float32Array(__W * __H), __M = new Float32Array(__W * __H);
for (__c = 0; __c < __n; __c++) {
  __S[__c] = new Float32Array(__W * __H); __B[__c] = new Float32Array(__W * __H);
  __si.getSamples(__S[__c], __rc, __c); __bi.getSamples(__B[__c], __rc, __c);
  for (__i = 0; __i < __L.length; __i++) { __L[__i] += __S[__c][__i] / __n; __M[__i] += __B[__c][__i] / __n; }
}
// pixel noise of the starless layer: each 4th pixel against the mean of its left and right neighbour
var __d = []; for (var __y = 1; __y < __H - 1; __y += 4) for (var __x = 1; __x < __W - 1; __x += 4) { __i = __y * __W + __x; __d.push(Math.abs(__M[__i] - (__M[__i - 1] + __M[__i + 1]) / 2)); }
var __ds = Float32Array.from(__d).sort(), __r = findNebulaeInStars(__L, __W, __H, 1.4826 * __ds[__ds.length >> 1], ${JSON.stringify({ ...STAR_NEBULA_DEFAULTS, ...opts })});
var __o = { applied: false, parts: __r.parts, stars: __r.stars, level: __r.level, reason: __r.reason, moved: 0 };
if (__r.weight) {
  for (__c = 0; __c < __n; __c++) __o.moved += moveNebulae(__S[__c], __B[__c], __r.weight) / __n;
  __bw.mainView.beginProcess(); for (__c = 0; __c < __n; __c++) __bi.setSamples(__B[__c], __rc, __c); __bw.mainView.endProcess();
  __sw.mainView.beginProcess(); for (__c = 0; __c < __n; __c++) __si.setSamples(__S[__c], __rc, __c); __sw.mainView.endProcess();
  __o.applied = true;
}
JSON.stringify(__o);
`;
}

export async function restoreNebulaeFromStars(ctx, starlessId, starsId, opts = {}) {
  const r = await ctx.pjsr(restoreNebulaePjsr(starlessId, starsId, opts));
  if (r.status === 'error') throw new Error(`restoreNebulaeFromStars(${starlessId}): ${r.error?.message}`);
  return JSON.parse(r.outputs?.consoleOutput || '{}');
}

export function restoreNebulaeReport(id, r) {
  if (!r?.applied) return `  Nebulae in the star layer ${id}: none${r?.reason ? ` (${r.reason})` : ''}`;
  return `  Nebulae in the star layer ${id}: ${r.parts.length} put back into the starless image, at ${r.parts.slice(0, 5).map(p => `(${p.x}, ${p.y}) ${p.area} px`).join('; ')}${r.parts.length > 5 ? '; ...' : ''}`;
}
