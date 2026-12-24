// ============================================================================
// What both rules for nebulae in the star layer share (star-catalogue.mjs with Gaia, star-nebula.mjs by shape).
// These functions also go as text into PixInsight (starLayerPartsPjsr): no outside names, ES5 style.
// ============================================================================

/** Connected pixels above T (8 neighbours): lab[i] = 0 or the number of its part, px[number] = its pixels. */
export function connectedParts(L, W, H, T) {
  var N = W * H, lab = new Int32Array(N), px = {}, i, x, y, r;
  function root(a) { while (lab[a] !== a + 1) { lab[a] = lab[lab[a] - 1]; a = lab[a] - 1; } return a; }
  function join(a, b) { a = root(a); b = root(b); if (a < b) lab[b] = a + 1; else if (b < a) lab[a] = b + 1; }
  for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
    i = y * W + x; if (!(L[i] > T)) continue;
    lab[i] = i + 1;
    if (x > 0 && lab[i - 1]) join(i, i - 1);
    if (y > 0) { if (lab[i - W]) join(i, i - W); if (x > 0 && lab[i - W - 1]) join(i, i - W - 1); if (x < W - 1 && lab[i - W + 1]) join(i, i - W + 1); }
  }
  for (i = 0; i < N; i++) if (lab[i]) { r = root(i) + 1; lab[i] = r; if (px[r]) px[r].push(i); else px[r] = [i]; }
  return { lab: lab, px: px };
}

/** Pixel noise of a layer: each 4th pixel against the mean of its left and right neighbour. */
export function layerNoise(M, W, H) {
  var d = []; for (var y = 1; y < H - 1; y += 4) for (var x = 1; x < W - 1; x += 4) { var i = y * W + x; d.push(Math.abs(M[i] - (M[i - 1] + M[i + 1]) / 2)); }
  var s = Float32Array.from(d).sort(); return 1.4826 * s[s.length >> 1];
}

/** Centre of light, area, peak and light of a set of pixels; edge = it touches the frame. */
export function measurePart(L, W, H, q) {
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

/** Share of the ground above T between r0 and r1 px around (cx, cy). */
export function coveredShare(L, W, H, T, cx, cy, r0, r1) {
  var n = 0, c = 0;
  for (var y = Math.max(0, cy - r1); y <= Math.min(H - 1, cy + r1); y++) for (var x = Math.max(0, cx - r1); x <= Math.min(W - 1, cx + r1); x++) {
    var d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (d2 < r0 * r0 || d2 > r1 * r1) continue;
    n++; if (L[y * W + x] > T) c++;
  }
  return c / n;
}

/** The level of the bright stars: 10th percentile of the peaks of the 30 parts with most light. */
export function brightLevel(P) {
  var tops = P.slice().sort(function (a, b) { return b.light - a.light; }).slice(0, 30).map(function (p) { return p.peak; }).sort(function (a, b) { return a - b; });
  return tops[Math.floor(0.1 * (tops.length - 1))];
}

/** w = 1 on the finds (own = their pixels, id = their part), falling to 0 over the margin; other parts of star size are left out. */
export function softWeight(w, W, H, finds, parts, margin, minStarArea) {
  var own = {}, disc = [], x, y; finds.forEach(function (h) { own[h.id] = true; });
  for (y = -margin; y <= margin; y++) for (x = -margin; x <= margin; x++) { var d = Math.sqrt(x * x + y * y); if (d <= margin) disc.push([x, y, 1 - d / (margin + 1)]); }
  finds.forEach(function (h) {
    for (var k = 0; k < h.own.length; k++) {
      var x0 = h.own[k] % W, y0 = (h.own[k] - x0) / W;
      for (var m = 0; m < disc.length; m++) {
        var X = x0 + disc[m][0], Y = y0 + disc[m][1]; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        var n = Y * W + X, t = parts.lab[n]; if (disc[m][2] <= w[n]) continue;
        if (t && !own[t] && parts.px[t].length >= minStarArea) continue;
        w[n] = disc[m][2];
      }
    }
  });
}

/**
 * Under stars left out of a nebula ([x, y, R2, light]; light = what the star itself has, or 0 = not known): the nebula's level around
 * the star is carried on inwards, the rest is the star. A rest with more than twice the star's light is a part of the nebula that the
 * catalogue lists as a star (NGC 604's knots, IC 135's centre; single stars reach 1.9 x): it goes along whole. So does one with a true fifth
 * entry (another channel found that out). Returns for each star whether it went along whole.
 */
export function fillUnderStars(w, L, W, H, stars) {
  var inside = {}, cells = stars.map(function (s) {
    var R = Math.sqrt(s[2]), B = Math.ceil(R) + 2, c = { ring: [], inner: [], light: s[3], whole: s[4] };
    for (var dy = -B; dy <= B; dy++) for (var dx = -B; dx <= B; dx++) {
      var X = s[0] + dx, Y = s[1] + dy, r = Math.sqrt(dx * dx + dy * dy), at = Y * W + X; if (X < 0 || Y < 0 || X >= W || Y >= H || r > R + 2) continue;
      if (r > R) c.ring.push([X, Y, at]); else if (!inside[at]) { inside[at] = true; c.inner.push([X, Y, at]); }
    }
    return c;
  });
  cells.forEach(function (c) {
    var ring = c.ring.filter(function (e) { return !inside[e[2]]; });
    c.level = c.inner.map(function (p) {
      var a = 0, b = 0; ring.forEach(function (e) { var f = 1 / ((e[0] - p[0]) * (e[0] - p[0]) + (e[1] - p[1]) * (e[1] - p[1])); a += f * w[e[2]] * L[e[2]]; b += f; });
      return b ? a / b : 0;
    });
    c.around = ring.length ? ring.reduce(function (a, e) { return a + w[e[2]]; }, 0) / ring.length : 0;
  });
  return cells.map(function (c) {
    var rest = 0; c.inner.forEach(function (p, n) { rest += Math.max(0, L[p[2]] - c.level[n]); });
    var nebula = !!c.whole || (c.light > 0 && c.around > 0.5 && rest > 2 * c.light);
    c.inner.forEach(function (p, n) { var v = c.level[n], l = L[p[2]]; w[p[2]] = l > v && !nebula ? v / l : 1; });
    return nebula;
  });
}

/** All of the above as text for PixInsight. */
export const starLayerPartsPjsr = () => [connectedParts, layerNoise, measurePart, coveredShare, brightLevel, softWeight, fillUnderStars].map(f => f.toString()).join('\n');
