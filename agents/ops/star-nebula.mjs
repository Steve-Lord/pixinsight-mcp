// ============================================================================
// Compact nebulae back from the star layer (2026-12-23, M33 at the Seestar's 2.25"/px).
//
// StarXTerminator takes NGC 604 for a star: all of its light goes into the star layer, the starless galaxy has a gap
// there, and the star finish (4 x MTF, star reduction) turns it into a small white blob. The same in the 30D and 60D
// stacks of M33. Moving such an object back while both layers are linear keeps their sum, so nothing is invented.
//
// The same happens to smaller nebulae and star clouds of M33, which BXT has turned into groups of small knots (IC 133,
// NGC 592: the names drawn on the finished picture stood beside empty circles).
//
// What tells them from stars, measured on 30 star layers: 12 taken from the real preparation right before this step (M33,
// Rosette, M31, M42, IC 1396, and seven crowded Milky Way fields), 18 made with fewer steps. The only finds are 13 in M33,
// 1 in M42 (a wisp of nebula), and in the made layers M31 (a part of M32's core) and a small nebula in IC 1396.
//  - More light than a star of the same peak, on more ground (the layer's own stars give the comparison). The score is
//    light / that star's light x sqrt(area). Finds in the real layers have 34 to 361; with the other conditions met,
//    nothing else in them passes 29.
//  - A part with less than 4 x the light has a bright point on it, often a real star in front of the nebula (NGC 592: Gaia
//    G 14.4, 10 mas a year). It is cut out and what is left is judged. The star stays in the star layer; under it the nebula
//    goes on at the level around it, so there is no hole. Two exceptions: a point wider than a star's is the nebula's own
//    centre and stays (IC 135: 1.4 x as wide; stars 0.7-1.2), and what is left must be more than a few stars close together
//    (a group of four in the Rosette).
//  - It stands out from its surroundings. In the crowded Milky Way ordinary stars form chains that look just like a group
//    of knots and score up to 83, but there the ground all around is as full of stars: covered 1.7-3.9 x as densely inside
//    as around, against 5.2 x and more for the real finds (NGC 604 9, NGC 592 26, IC 133 31).
//    The price: two star clouds in M33's arms (2.5 and 4.6 x) stay in the star layer.
//  - It is far fainter than the bright stars. Needed because the camera cuts bright stars flat, which makes them and
//    blends of them look wide: those peak at 0.79-1.24 of the bright stars' level, stars at M42's burnt-out core at 0.24
//    and more, real finds at 0.18 or less.
// ============================================================================

export const STAR_NEBULA_DEFAULTS = {
  noiseK: [4, 5.6, 8],  // a part of the star layer = connected pixels above noiseK x the starless noise ... Low limits hold a
                    // faint nebula together (at 8 IC 133 is three pieces), high ones keep it apart from a bright star beside it
  minLevel: 1e-4,   // ... and above this
  minStarArea: 12,  // px, smaller parts are not used
  minArea: 60,      // px a nebula covers at least
  minExcess: 4,     // its light / the light of this layer's stars with the same peak; less = there is a star on it ...
  minKnots: 6,      // ... and what is left without that star needs minExcess, or this many bright points
  softTop: 1.3,     // a brightest point this much wider than a star's is no star: nothing is cut out then, and this
  softExcess: 3,    // counts instead of minExcess
  minScore: 30,     // the excess x sqrt(area)
  minContrast: 5,   // share of ground covered within 10 px of its centre / the same 20-45 px away
  maxPeak: 0.20,    // its peak / the bright stars' level (10th percentile of the peaks of the 30 parts with most light)
  minStars: 200,    // fewer parts than this: no comparison possible, nothing is done
  margin: 6,        // px, soft edge around it
  exclude: [],      // boxes [x0, y0, x1, y1] in which nothing is looked for (a burnt-out core distorts its stars)
};

/**
 * Find nebulae in a linear star layer. L = its luminance (row by row), noise = pixel noise of the starless layer,
 * o = all of STAR_NEBULA_DEFAULTS.
 * Returns { parts: [{x, y, area, peak, light, excess, score, contrast, star}], stars, threshold, level, weight, reason? }; star =
 * [x, y] of the star left out of it, or null; weight (0..1, what share of each pixel to move) is null when there is
 * nothing. Runs in Node and, as text, in PixInsight: no outside names.
 */
export function findNebulaeInStars(L, W, H, noise, o) {
  var N = W * H, w = null, limits = [].concat(o.noiseK).map(function (f) { return Math.max(f * noise, o.minLevel); });
  var out = { parts: [], stars: 0, threshold: limits[0], level: 0, weight: null };
  function up(a, b) { return a - b; }
  function covered(cx, cy, r0, r1, T) {
    var n = 0, c = 0;
    for (var y = Math.max(0, cy - r1); y <= Math.min(H - 1, cy + r1); y++) for (var x = Math.max(0, cx - r1); x <= Math.min(W - 1, cx + r1); x++) {
      var d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (d2 < r0 * r0 || d2 > r1 * r1) continue;
      n++; if (L[y * W + x] > T) c++;
    }
    return c / n;
  }
  limits.filter(function (t, n) { return limits.indexOf(t) === n; }).forEach(function (T, turn) {
  var i, k, x, y;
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
  function measure(q) {
    var m = { x: 0, y: 0, area: q.length, peak: 0, light: 0, top: q[0], edge: false };
    for (var k = 0; k < q.length; k++) {
      var i = q[k], x = i % W, y = (i - x) / W, v = L[i];
      if (x < 3 || y < 3 || x > W - 4 || y > H - 4) m.edge = true;
      if (v > m.peak) { m.peak = v; m.top = i; }
      m.light += v; m.x += v * x; m.y += v * y;
    }
    m.x /= m.light; m.y /= m.light;
    return m;
  }
  // how wide a bright point is: the mean of its 8 neighbours / its peak (further out other points would count too)
  function width(at) {
    var x = at % W, y = (at - x) / W; if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return 0;
    return (L[at - W - 1] + L[at - W] + L[at - W + 1] + L[at - 1] + L[at + 1] + L[at + W - 1] + L[at + W] + L[at + W + 1]) / 8 / L[at];
  }
  // bright points of a part: pixels above their 8 neighbours
  function knots(q) {
    return q.filter(function (i) {
      var x = i % W, y = (i - x) / W; if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return false;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var j = i + dy * W + dx; if (L[j] > L[i] || (L[j] === L[i] && j < i)) return false; }
      return true;
    }).length;
  }
  var P = [];
  for (var id in px) if (px[id].length >= o.minStarArea) { var one = measure(px[id]); one.id = +id; P.push(one); }
  if (turn === 0) out.stars = P.length;
  if (P.length < o.minStars) { if (turn === 0) out.reason = 'too few stars to compare with (' + P.length + ')'; return; }
  var tops = P.slice().sort(function (a, b) { return b.light - a.light; }).slice(0, 30).map(function (p) { return p.peak; }).sort(up);
  var level = tops[Math.floor(0.1 * (tops.length - 1))]; if (turn === 0) out.level = level;
  // the area, light and width of a star with this peak: medians over the 121 parts nearest in peak
  P.sort(function (a, b) { return a.peak - b.peak; });
  function starLike(peak) {
    var a = 0, b = P.length; while (a < b) { var m = (a + b) >> 1; if (P[m].peak < peak) a = m + 1; else b = m; }
    var near = P.slice(Math.max(0, a - 60), a + 61), mid = near.length >> 1;
    function middle(f) { return near.map(f).sort(up)[mid]; }
    return { area: middle(function (s) { return s.area; }), light: middle(function (s) { return s.light; }), width: middle(function (s) { return width(s.top); }) };
  }
  var hits = [];
  for (k = 0; k < P.length; k++) {
    var p = P[k], q = px[p.id], h = p;
    if (p.edge || p.area < o.minArea || p.peak > o.maxPeak * level) continue;
    if (w && q.some(function (i) { return w[i] > 0; })) continue;   // found at a lower limit already
    var s = starLike(p.peak), soft = width(p.top) >= o.softTop * s.width; h.star = null; h.own = q;
    if (soft && p.light / s.light < o.softExcess) continue;
    if (!soft && p.light / s.light < o.minExcess) {   // the brightest point holds too much of the light: judge the part without it
      var cx = p.top % W, cy = (p.top - cx) / W, R2 = Math.pow(Math.sqrt(s.area / Math.PI) + 1.5, 2);
      var rest = q.filter(function (i) { var dx = i % W - cx, dy = (i - i % W) / W - cy; return dx * dx + dy * dy > R2; });
      if (rest.length < o.minArea) continue;
      h = measure(rest); h.id = p.id; h.star = [cx, cy]; h.starR2 = R2; h.own = rest; s = starLike(h.peak);
      if (h.light / s.light < o.minExcess && knots(rest) < o.minKnots) continue;   // a few stars close together
    }
    h.excess = h.light / s.light; h.score = h.excess * Math.sqrt(h.area);
    if (h.score < o.minScore) continue;
    var X = Math.round(h.x), Y = Math.round(h.y);
    if ((o.exclude || []).some(function (e) { return X >= e[0] && Y >= e[1] && X <= e[2] && Y <= e[3]; })) continue;
    h.contrast = covered(X, Y, 0, 10, T) / Math.max(covered(X, Y, 20, 45, T), 1e-6);
    if (h.contrast >= o.minContrast) hits.push(h);
  }
  if (!hits.length) return;
  hits.sort(function (a, b) { return b.light - a.light; });
  // 1 on the object, falling to 0 over the margin; the stars around it (other parts of star size) are left out
  if (!w) w = new Float32Array(N);
  var own = {}; hits.forEach(function (h) { own[h.id] = true; });
  var g = o.margin, disc = [];
  for (y = -g; y <= g; y++) for (x = -g; x <= g; x++) { var d = Math.sqrt(x * x + y * y); if (d <= g) disc.push([x, y, 1 - d / (g + 1)]); }
  hits.forEach(function (h) {
    var q = h.own;
    for (var k = 0; k < q.length; k++) {
      var x0 = q[k] % W, y0 = (q[k] - x0) / W;
      for (var m = 0; m < disc.length; m++) {
        var X = x0 + disc[m][0], Y = y0 + disc[m][1]; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        var n = Y * W + X; if (disc[m][2] <= w[n]) continue;
        if (lab[n]) { var t = root(n); if (!own[t] && px[t].length >= o.minStarArea) continue; }
        w[n] = disc[m][2];
      }
    }
    out.parts.push({ x: Math.round(h.x), y: Math.round(h.y), area: h.area, peak: h.peak, light: h.light, excess: h.excess, score: h.score, contrast: h.contrast, star: h.star });
  });
  // under a star left out of a nebula: what the nebula has around the star, carried on inwards; the rest is the star
  hits.forEach(function (h) {
    if (!h.star) return;
    var R = Math.sqrt(h.starR2), B = Math.ceil(R) + 2, ring = [], inner = [];
    for (var dy = -B; dy <= B; dy++) for (var dx = -B; dx <= B; dx++) {
      var X = h.star[0] + dx, Y = h.star[1] + dy, r = Math.sqrt(dx * dx + dy * dy); if (X < 0 || Y < 0 || X >= W || Y >= H || r > R + 2) continue;
      (r > R ? ring : inner).push([X, Y, Y * W + X]);
    }
    inner.map(function (c) {
      var a = 0, b = 0; ring.forEach(function (e) { var f = 1 / ((e[0] - c[0]) * (e[0] - c[0]) + (e[1] - c[1]) * (e[1] - c[1])); a += f * w[e[2]] * L[e[2]]; b += f; });
      return a / b;
    }).forEach(function (v, n) { var at = inner[n][2]; w[at] = L[at] > v ? v / L[at] : 1; });
  });
  });
  out.parts.sort(function (a, b) { return b.light - a.light; });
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
