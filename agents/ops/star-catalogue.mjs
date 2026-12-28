// ============================================================================
// Nebulae and small galaxies in the star layer, told from stars by the Gaia catalogue (user's idea, 2026-12-23).
//
// StarXTerminator puts compact nebulae, star clouds and small galaxies into the star layer, where the star finish shrinks them. Their
// shape says little (star-nebula.mjs, the fallback, needs a dozen limits). The catalogue says where stars are and how bright:
//  - The layer's own single stars show how much light and ground a star of a given G has here: scatter 9 % in M33, 11-28 % in ten
//    other fields. No limit depends on the camera or the exposure.
//  - The catalogue's stars are cut out where they stand. What is left is no star when it has more light than the faintest star of the
//    catalogue, covers some ground, and stands out from its surroundings: in the crowded Milky Way chains of stars below the
//    catalogue's end look the same, but the ground around them is as full.
//  - What is left beside a bright star is its halo: at most 1.5 % of the star's light, nebulae and galaxies beside a star have 14 % and
//    more. M42's HD 36917 has 15 % too, but its glow is centred on it, and no nebula around a star was.
//  - Starlight the list does not have (2026-12-26): clusters (the catalogue's fainter stars, asked for around the find, add up to its light),
//    points with nothing between them where chance makes such groups, diffraction spikes, the smeared rim of a mosaic.
//  - A wide field shows far fewer stars than the catalogue lists (G 10 of 17): the list is cut at the depth the picture has.
// Measured on 19 layers from the real preparation: M33 48 finds (NGC 604, 592, IC 133, 135, 143, star clouds, small galaxies), M31 14 (long
// exposure) and 6 (Seestar), M42 2 wisps, NGC 281 2 small galaxies, IC 1805 1 nebula around a star, M8/M20 1 strip of a rim, the wide
// Sagittarius field 1 (M8 itself), none in NGC 7000, IC 1396, Crescent, M17, Bubble, Horsehead, M45, Double Cluster, two more wide
// fields and the mosaic. Light x 1-1.5, share 5-15 %, contrast 3-3.5 gave (2026-12-23) the same finds but for a handful in M33.
// ============================================================================
import { connectedParts, measurePart, coveredShare, brightLevel, softWeight, fillUnderStars } from './star-layer-parts.mjs';

export const STAR_CATALOGUE_DEFAULTS = {
  noiseK: 4,        // a part of the star layer = connected pixels above noiseK x the starless noise ...
  minLevel: 1e-4,   // ... and above this
  minStarArea: 12,  // px, smaller parts are not used
  minArea: 40,      // px a find covers at least, without the catalogue's stars
  minLight: 1.3,    // its light / the light of the faintest catalogue star in this layer
  minShare: 0.10,   // its light / the light the catalogue's stars in the same part have
  minContrast: 3,   // share of ground covered within 10 px of its centre / the same 20-45 px away
  maxPeak: 0.20,    // its peak / the bright stars' level: a very bright star that Gaia does not list stays a star
  minOffset: 0.15,  // light around a brighter star: how far its centre is from the star, in its own radii. Less = the star's own glow
  minSpread: 1.5,   // its light / the light of stars with the peaks of its bright points. Less = star points with nothing between them ...
  maxChance: 0.1,   // ... and those are no find when so many groups like it are to be expected in the picture by chance
  maxSpike: 10,     // length / width: more, and in line with a very bright star = its diffraction spike
  maxListed: 0.5,   // share of its light that stars of the catalogue below the picture's depth add up to: more = a star cluster
  listG: 17,        // the list goes down to this ...
  endG: 17,         // ... and the catalogue to this (CATALOGUE_MAX_G)
  minSingles: 100,  // single stars needed to compare with
  minFit: 0.8,      // share of the brighter catalogue stars that must stand on light
  margin: 6,        // px, soft edge around a find
  clear: null,      // { area, light, contrast }: a smaller spot that no listed star explains is a find too from here on, points or not (CLEAR_IN_GALAXIES)
  exclude: [],      // boxes [x0, y0, x1, y1] in which nothing is looked for (a burnt-out core distorts its stars)
  known: null,      // what another channel found (findNebulaeTogether): { ground: 1 per pixel, stars: catalogue entries that are no stars }
};

/**
 * For galaxies. Gaia lists nearly every star of one and a half times the light of its faintest here, so a spot as bright that it does not list, alone, is a star cloud or a cluster of the galaxy: 11 of them in M33,
 * 6 in M31 (Seestar), one or none in the Canon M31 (2026-12-27; twice the light missed a third blue cloud of M33, which had 1.6). In the Milky Way stars that run together look the same.
 */
export const CLEAR_IN_GALAXIES = Object.freeze({ area: 25, light: 1.5, contrast: 5 });

/** Faintest G asked for. The first Gaia file (gdr3 01) ends about here; with more files installed the finds stay the same this way. */
export const CATALOGUE_MAX_G = 17;

/**
 * L = luminance of the linear star layer (row by row), noise = pixel noise of the starless layer, stars = [[x, y, G], ...] in pixels of
 * this layer, o = all of STAR_CATALOGUE_DEFAULTS. Returns { parts: [{x, y, area, peak, light, share, contrast, stars}], matched, offset, stars,
 * threshold, level, weight, pixels, noStars, depth, reason?, crowded? }: weight as in findNebulaeInStars; pixels = those of each find; noStars =
 * catalogue entries that are a part of a nebula; depth = the faintest G this picture shows; reason = the catalogue cannot be used here
 * (crowded = because the stars run together: their shape says nothing then either).
 * deeper(x0, y0, x1, y1, depth) gives the catalogue's stars fainter than `depth` in a box: [[x, y, G], ...], in the pixels `stars` are in. It may be left out.
 * Runs in Node and, with star-layer-parts.mjs, as text in PixInsight.
 */
export function findNebulaeByCatalogue(L, W, H, noise, stars, o, deeper) {
  var T = Math.max(o.noiseK * noise, o.minLevel), out = { parts: [], stars: 0, matched: 0, offset: [0, 0], threshold: T, level: 0, weight: null, pixels: [], noStars: [] }, known = o.known;
  function up(a, b) { return a - b; }
  function middle(v) { return v.slice().sort(up)[v.length >> 1]; }
  // a mosaic with curved edges has no sky in its corners: only stars with any light of the star layer near them count
  var cell = 32, CW = Math.ceil(W / cell), lit = {}, ground = 0, covered = 0, i;
  for (i = 0; i < L.length; i++) if (L[i] > T) { covered++; lit[Math.floor((i - i % W) / W / cell) * CW + Math.floor(i % W / cell)] = true; }
  function inPicture(s) {
    var X = Math.floor(s[0] / cell), Y = Math.floor(s[1] / cell);
    for (var b = -1; b <= 1; b++) for (var a = -1; a <= 1; a++) if (X + a >= 0 && X + a < CW && lit[(Y + b) * CW + X + a]) return true;
    return false;
  }
  for (i in lit) ground += cell * cell;
  // line up: the shift of up to 4 px that puts most of the brighter stars on light
  var bright = stars.filter(function (s) { return s[2] > 8 && s[0] > 8 && s[1] > 8 && s[0] < W - 9 && s[1] < H - 9 && inPicture(s); }).sort(function (a, b) { return a[2] - b[2]; }).slice(0, 400);
  if (bright.length < o.minSingles) { out.reason = 'too few catalogue stars (' + bright.length + ')'; return out; }
  var best = null;
  for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
    var on = 0, sum = 0;
    bright.forEach(function (s) { var v = L[Math.round(s[1] - dy) * W + Math.round(s[0] - dx)]; if (v > T) { on++; sum += Math.log(v / T); } });
    if (!best || sum > best.sum + 1e-9) best = { sum: sum, on: on, dx: dx, dy: dy };
  }
  if (best.on < o.minFit * bright.length) { out.reason = 'the catalogue positions do not fit (' + best.on + ' of ' + bright.length + ' on a star)'; return out; }
  out.offset = [best.dx, best.dy];
  // how faint this picture shows stars: as far as half of the listed ones stand on light (chance taken off). In a wide field the
  // list goes on for millions of stars that nothing is seen of, more than one per pixel, and no spot would hold a single star.
  var sorted = stars.map(function (s) { return [Math.round(s[1] - best.dy) * W + Math.round(s[0] - best.dx), s]; })
    .filter(function (e) { var s = e[1]; return s[0] > 8 && s[1] > 8 && s[0] < W - 9 && s[1] < H - 9 && inPicture(s); }).sort(function (a, b) { return a[1][2] - b[1][2]; });
  var chance = Math.min(0.9, covered / Math.max(ground, 1)), from = 0; out.depth = o.listG;
  while (sorted.length - from >= 50) {   // from the brightest on, in groups of 50 and later a quarter more each
    var step = Math.max(50, Math.floor(from / 4)), to = sorted.length - from < 2 * step ? sorted.length : from + step, on = 0;
    for (i = from; i < to; i++) if (L[sorted[i][0]] > T) on++;
    if ((on / (to - from) - chance) / (1 - chance) < 0.5) { out.depth = sorted[from][1][2]; stars = stars.filter(function (s) { return s[2] < out.depth; }); break; }
    from = to;
  }

  // the end of the picture inside the frame: beside it is a cell with far fewer spots of light than chance allows (3 sigma). The lens smears
  // the stars there, 5 px in the mosaic. Where cells hold few spots anyway this never speaks.
  var spots = 0, inCell = {};
  function count(i) { var c = Math.floor((i - i % W) / W / cell) * CW + Math.floor(i % W / cell); spots++; inCell[c] = (inCell[c] || 0) + 1; }
  function atRim(x, y) {
    var X = Math.floor(x / cell), Y = Math.floor(y / cell), mean = spots * cell * cell / ground, few = mean - 3 * Math.sqrt(mean);
    for (var b = -1; b <= 1; b++) for (var a = -1; a <= 1; a++) if (X + a >= 0 && Y + b >= 0 && (X + a + 1) * cell <= W && (Y + b + 1) * cell <= H && (inCell[(Y + b) * CW + X + a] || 0) < few) return true;
    return false;
  }
  var parts = connectedParts(L, W, H, T), P = [], byId = {};
  for (var id in parts.px) { count(parts.px[id][0]); if (parts.px[id].length >= o.minStarArea) { var p = measurePart(L, W, H, parts.px[id]); p.id = +id; p.on = []; P.push(p); byId[id] = p; } }
  // each catalogue star belongs to the part within 2 px of it
  stars.forEach(function (s) {
    var X = Math.round(s[0] - best.dx), Y = Math.round(s[1] - best.dy), t = 0;
    for (var d = 0; d < 3 && !t; d++) for (var j = -d; j <= d && !t; j++) for (var i = -d; i <= d && !t; i++) if (X + i >= 0 && Y + j >= 0 && X + i < W && Y + j < H) t = parts.lab[(Y + j) * W + X + i];
    if (t && byId[t]) byId[t].on.push([X, Y, s[2], s]);
  });
  // what a star of a given G has here: medians over the 51 single stars nearest in G
  var one = P.filter(function (p) { return p.on.length === 1 && !p.edge; }).map(function (p) { return { G: p.on[0][2], light: p.light, area: p.area }; }).sort(function (a, b) { return a.G - b.G; });
  out.stars = P.length; out.matched = one.length;
  if (one.length < o.minSingles) { out.reason = 'too few single stars to compare with (' + one.length + ')'; out.crowded = true; return out; }
  function like(G, what) {
    var a = 0, b = one.length; while (a < b) { var m = (a + b) >> 1; if (one[m].G < G) a = m + 1; else b = m; }
    return middle(one.slice(Math.max(0, a - 25), a + 26).map(function (s) { return s[what]; }));
  }
  var end = one[Math.floor(0.98 * one.length)].G, faint = like(end, 'light');   // the faintest catalogue star in this layer
  function starLight(G) { return faint * Math.pow(10, 0.4 * (end - G)); }
  out.level = brightLevel(P);

  // the bright points: how much light a star with a given peak has here (parts with one point), and how densely points without a listed star lie
  function points(q) {
    return q.filter(function (i) {
      var x = i % W, y = (i - x) / W; if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return false;
      for (var b = -W; b <= W; b += W) for (var a = -1; a <= 1; a++) { var j = i + b + a; if (L[j] > L[i] || (L[j] === L[i] && j < i)) return false; }
      return true;
    });
  }
  var single = [], unlisted = 0;
  for (var n1 in parts.px) {
    var q1 = parts.px[n1]; if (q1.length < 5) continue;
    var top1 = points(q1); if (!byId[n1] || !byId[n1].on.length) unlisted += top1.length;
    if (top1.length === 1) { var sum1 = 0; q1.forEach(function (i) { sum1 += L[i]; }); single.push([L[top1[0]], sum1 / L[top1[0]]]); }
  }
  single.sort(function (a, b) { return a[0] - b[0]; });
  function pointLight(peak) {
    var a = 0, b = single.length; while (a < b) { var m = (a + b) >> 1; if (single[m][0] < peak) a = m + 1; else b = m; }
    return single.length ? peak * middle(single.slice(Math.max(0, a - 40), a + 41).map(function (s) { return s[1]; })) : 0;
  }
  // nothing but star points, in a number that chance puts together somewhere in this picture
  function onlyStars(h, q) {
    var tops = points(q), light = 0; tops.forEach(function (i) { light += pointLight(L[i]); });
    if (h.light >= o.minSpread * light) return false;
    if (tops.length < 3) return true;   // one star or two
    var mean = unlisted / Math.max(ground, 1) * h.area, term = Math.exp(-mean), less = 0;
    for (var k = 0; k < tops.length; k++) { less += term; term *= mean / (k + 1); }
    return ground / h.area * Math.max(0, 1 - less) >= o.maxChance;
  }
  // light centred on the brightest point of its part, which is a star with more light than that. A nebula around a star is off centre
  // (measured 0.27-0.42 of its radius, the glow of HD 36917 in M42 0.08); moved without its star a glow is a disc with a hole
  function ownGlow(h, p, listed) {
    var tx = p.top % W, ty = (p.top - tx) / W, off = Math.sqrt((tx - h.x) * (tx - h.x) + (ty - h.y) * (ty - h.y));
    if (h.top === p.top || h.light > p.light - h.light || off >= o.minOffset * Math.sqrt(h.area / Math.PI)) return false;
    return p.peak > o.maxPeak * out.level || p.light - h.light <= 2 * listed;   // else the middle is no star: the listed one does not explain it
  }
  // a straight streak in line with a very bright star (M45: 16 times as long as wide; the longest real find, in M42, 6 times)
  function isSpike(h, q) {
    var a = 0, b = 0, c = 0;
    q.forEach(function (i) { var x = i % W - h.x, y = (i - i % W) / W - h.y; a += L[i] * x * x; b += L[i] * x * y; c += L[i] * y * y; });
    var mean = (a + c) / 2, more = Math.sqrt((a - c) * (a - c) / 4 + b * b), turn = Math.atan2(2 * b, a - c) / 2, ux = Math.cos(turn), uy = Math.sin(turn);
    if (mean + more <= o.maxSpike * o.maxSpike * (mean - more)) return false;
    return P.some(function (p) {
      var x = p.top % W - h.x, y = (p.top - p.top % W) / W - h.y, along = Math.abs(x * ux + y * uy);
      return p.peak > o.maxPeak * out.level && Math.abs(y * ux - x * uy) < Math.max(3, 0.1 * along) && along < 5 * Math.sqrt((mean + more) / h.light);
    });
  }
  // the light of the listed stars too faint to be seen one by one, less what the ground around has of them
  function isCluster(h, q) {
    if (!deeper || out.depth >= o.endG) return false;
    var own = {}, size = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
    q.forEach(function (i) {
      var x = i % W, y = (i - x) / W; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      [0, -1, 1, -W, W].forEach(function (e) { if (!own[i + e]) { own[i + e] = true; size++; } });
    });
    var pad = Math.ceil(Math.max(x1 - x0, y1 - y0) / 2) + 10, inside = 0, around = 0, room = 0; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    for (var y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (var x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) if (!own[y * W + x]) room++;
    deeper(x0 + best.dx, y0 + best.dy, x1 + best.dx, y1 + best.dy, out.depth).forEach(function (s) {
      var X = Math.round(s[0] - best.dx), Y = Math.round(s[1] - best.dy); if (X < x0 || Y < y0 || X > x1 || Y > y1 || X < 0 || Y < 0 || X >= W || Y >= H) return;
      if (own[Y * W + X]) inside += starLight(s[2]); else around += starLight(s[2]);
    });
    return inside - around / Math.max(room, 1) * size > o.maxListed * h.light;
  }

  var finds = [], cut = [];
  P.forEach(function (p) {
    var whole = p.on.map(function (s) { return !!known && known.stars.indexOf(s[3]) >= 0; }), hit = whole.indexOf(true) >= 0;
    var seen = hit || (!!known && parts.px[p.id].some(function (i) { return known.ground[i]; }));
    var least = o.clear && !p.on.length ? o.clear.area : o.minArea;
    if ((p.edge || p.area < least) && !seen) return;
    var listed = 0, discs = p.on.map(function (s, k) { listed += starLight(s[2]); return [s[0], s[1], Math.pow(Math.sqrt(like(s[2], 'area') / Math.PI) + 1.5, 2), starLight(s[2]), whole[k], s[3]]; });
    var left = {}, n = 0;
    parts.px[p.id].forEach(function (i) {
      var x = i % W, y = (i - x) / W;
      for (var k = 0; k < discs.length; k++) if ((x - discs[k][0]) * (x - discs[k][0]) + (y - discs[k][1]) * (y - discs[k][1]) <= discs[k][2]) return;
      left[i] = true; n++;
    });
    if (n < least && !seen) return;
    for (var first in left) {   // the connected pieces of what is left
      if (!left[first]) continue;
      var q = [], todo = [+first]; left[first] = false;
      while (todo.length) { var i = todo.pop(); q.push(i); [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1].forEach(function (d) { if (left[i + d]) { left[i + d] = false; todo.push(i + d); } }); }
      if (q.length < least && !seen) continue;
      var h = measurePart(L, W, H, q), X = Math.round(h.x), Y = Math.round(h.y);
      // a very bright star that Gaia does not list has its light all the same
      h.share = p.peak > o.maxPeak * out.level && h.top !== p.top ? h.light / Math.max(listed, p.light - h.light) : listed ? h.light / listed : null;
      if (h.peak > o.maxPeak * out.level || o.exclude.some(function (e) { return X >= e[0] && Y >= e[1] && X <= e[2] && Y <= e[3]; })) continue;
      var find = !p.edge && !atRim(X, Y) && q.length >= least && h.light >= o.minLight * faint && !(h.share !== null && h.share < o.minShare);
      if (find) {
        h.contrast = coveredShare(L, W, H, T, X, Y, 0, 10) / Math.max(coveredShare(L, W, H, T, X, Y, 20, 45), 1e-6);
        var clear = !!o.clear && !p.on.length && h.light >= o.clear.light * faint && h.contrast >= o.clear.contrast;
        find = (clear || (q.length >= o.minArea && h.contrast >= o.minContrast && !onlyStars(h, q))) && !ownGlow(h, p, listed) && !isSpike(h, q) && !isCluster(h, q);
      }
      if (!find) {   // no find by itself: only its share of the known ground, so that no star's halo comes along
        if (seen) q = q.filter(function (i) { return known.ground[i]; });
        if (!seen || !q.length) continue;
      }
      h.own = q; h.id = p.id; finds.push(h); hit = true;
      if (!find) continue;
      out.pixels.push(q);
      out.parts.push({ x: X, y: Y, area: h.area, peak: h.peak, light: h.light / faint, share: h.share, contrast: h.contrast, stars: discs.length });
    }
    if (hit) cut = cut.concat(discs);
  });
  if (!finds.length && !cut.length) return out;
  out.weight = new Float32Array(W * H);
  softWeight(out.weight, W, H, finds, parts, o.margin, o.minStarArea);
  fillUnderStars(out.weight, L, W, H, cut).forEach(function (yes, k) { if (yes) out.noStars.push(cut[k][5]); });
  out.parts.sort(function (a, b) { return b.light - a.light; });
  return out;
}

/**
 * The same for the star layers of several channels that lie on each other (narrowband): layers = [{ L, noise }, ...]. An object is often
 * found in one channel only (M33 split into two: 11 finds and 40); put back there alone it would come back in the wrong colour. So what
 * one channel finds is known ground in all of them, also where the object touches the frame, and what one channel tells to be no star is none
 * in any. Each channel keeps its other stars. Returns { layers: [as above, ...], boxes: [[x0, y0,
 * x1, y1], ...] around each object }. A channel the catalogue cannot be used in has a reason and no weight.
 */
export function findNebulaeTogether(layers, W, H, stars, o, deeper) {
  var known = null, boxes = [], res = layers.map(function (l) { return findNebulaeByCatalogue(l.L, W, H, l.noise, stars, Object.assign({}, o, { known: null }), deeper); });
  res.forEach(function (r) { r.pixels.forEach(function (q) {
    if (!known) known = new Uint8Array(W * H);
    var b = [W, H, 0, 0]; q.forEach(function (i) { var x = i % W, y = (i - x) / W; known[i] = 1; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; });
    for (var k = boxes.length - 1; k >= 0; k--) { var c = boxes[k]; if (c[0] <= b[2] && c[2] >= b[0] && c[1] <= b[3] && c[3] >= b[1]) { b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[2]), Math.max(b[3], c[3])]; boxes.splice(k, 1); k = boxes.length; } }
    boxes.push(b);
  }); });
  var noStars = []; res.forEach(function (r) { noStars = noStars.concat(r.noStars); });
  if (known && layers.length > 1) res = res.map(function (r, n) {
    if (r.reason) return r;
    var again = findNebulaeByCatalogue(layers[n].L, W, H, layers[n].noise, stars, Object.assign({}, o, { known: { ground: known, stars: noStars } }), deeper);
    r.weight = again.weight; return r;
  });
  return { layers: res, boxes: boxes };
}

/**
 * Where pixel (x, y) is in the sky, and back, from the listed stars around it ([x, y, G, ra, dec]): a plane fitted to the 40 nearest.
 * Good for a box of some hundred pixels, whatever projection the picture has. { ra, dec, degrees (per pixel), toPixel(ra, dec) }, or null.
 */
export function skyAround(stars, x, y) {
  var rd = Math.PI / 180, near = stars.filter(function (s) { return s.length > 4; }).map(function (s) { return [(s[0] - x) * (s[0] - x) + (s[1] - y) * (s[1] - y), s]; });
  if (near.length < 6) return null;
  near = near.sort(function (a, b) { return a[0] - b[0]; }).slice(0, 40).map(function (e) { return e[1]; });
  var ra0 = near[0][3], d0 = near[0][4] * rd;
  function plane(ra, dec) {
    var a = (ra - ra0) * rd, d = dec * rd, c = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(a);
    return [Math.cos(d) * Math.sin(a) / c, (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(a)) / c];
  }
  // least squares: pixel = p0 + p1 u + p2 v, in units in which u and v are about 1
  var pts = near.map(function (s) { return plane(s[3], s[4]); }), size = pts.reduce(function (m, p) { return Math.max(m, Math.abs(p[0]), Math.abs(p[1])); }, 1e-9);
  function fit(k) {
    var A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    pts.forEach(function (p, n) { var v = [1, p[0] / size, p[1] / size, near[n][k]]; for (var i = 0; i < 3; i++) for (var j = 0; j < 4; j++) A[i][j] += v[i] * v[j]; });
    for (var i = 0; i < 3; i++) for (var r = 0; r < 3; r++) if (r !== i) { var f = A[r][i] / A[i][i]; for (var j = i; j < 4; j++) A[r][j] -= f * A[i][j]; }
    return [A[0][3] / A[0][0], A[1][3] / A[1][1] / size, A[2][3] / A[2][2] / size];
  }
  var px = fit(0), py = fit(1), det = px[1] * py[2] - px[2] * py[1], ex = x - px[0], ey = y - py[0];
  if (!isFinite(det) || !det) return null;
  var u = (ex * py[2] - ey * px[2]) / det, v = (ey * px[1] - ex * py[1]) / det, rho = Math.sqrt(u * u + v * v), c = Math.atan(rho);
  return {
    ra: rho ? ra0 + Math.atan2(u * Math.sin(c), rho * Math.cos(d0) * Math.cos(c) - v * Math.sin(d0) * Math.sin(c)) / rd : ra0,
    dec: rho ? Math.asin(Math.cos(c) * Math.sin(d0) + v * Math.sin(c) * Math.cos(d0) / rho) / rd : near[0][4],
    degrees: 1 / Math.sqrt(Math.abs(det)) / rd,
    toPixel: function (ra, dec) { var p = plane(ra, dec); return [px[0] + px[1] * p[0] + px[2] * p[1], py[0] + py[1] * p[0] + py[2] * p[1]]; },
  };
}

/** One star per this many pixels: with more of them no picture shows them one by one. */
const PIXELS_PER_STAR = 25;

/**
 * PJSR: write { stars: [[x, y, G, ra, dec, BP, RP], ...] } for the plate-solved view `viewId` to `file`; prints { stars: n, maxG } or { reason }. Asked for
 * magnitude by magnitude, until they run together: a wide field has 17 million stars to G 17, three minutes of work and more text than
 * fits into one string (the three-panel Milky Way mosaic: "Invalid string length").
 */
export function catalogueStarsPjsr(viewId, file) {
  return `
(function () {
var w = ImageWindow.windowById('${viewId}'), o = {};
if (w.isNull) o.reason = 'view not found: ${viewId}';
else if (!w.hasAstrometricSolution) o.reason = 'no plate solution';
else if (typeof Gaia === 'undefined') o.reason = 'no Gaia process';
else {
  var W = w.mainView.image.width, H = w.mainView.image.height, rd = Math.PI / 180, c = w.imageToCelestial(new Point(W / 2, H / 2)), R = 0;
  [[0, 0], [W, 0], [0, H], [W, H]].forEach(function (p) {
    var e = w.imageToCelestial(new Point(p[0], p[1]));
    R = Math.max(R, Math.acos(Math.min(1, Math.sin(c.y * rd) * Math.sin(e.y * rd) + Math.cos(c.y * rd) * Math.cos(e.y * rd) * Math.cos((c.x - e.x) * rd))) / rd);
  });
  var g = new Gaia, S = null, limit = Math.floor(W * H / ${PIXELS_PER_STAR}); g.command = 'search'; g.dataRelease = Gaia.DataRelease_3; g.centerRA = c.x; g.centerDec = c.y; g.radius = R * 1.01;
  g.magnitudeLow = -2; g.sourceLimit = limit; g.verbosity = 0;
  for (var m = 8; m <= ${CATALOGUE_MAX_G}; m++) {
    g.magnitudeHigh = m; if (!g.executeGlobal()) { S = null; break; }
    if (g.excessCount > 0 && S) break;
    S = g.sources; o.maxG = m;   // read once: every access copies the whole list
  }
  if (!S) o.reason = 'the Gaia search failed (is a DR3 file set up in the Gaia process?)';
  else {
    var s = [];
    for (var i = 0; i < S.length; i++) {
      var q = S[i], p = w.celestialToImage(new Point(q[0], q[1]));
      if (p && p.x > -9 && p.y > -9 && p.x < W + 9 && p.y < H + 9) s.push([+(p.x - 0.5).toFixed(2), +(p.y - 0.5).toFixed(2), +(+q[5]).toFixed(2), +(+q[0]).toFixed(5), +(+q[1]).toFixed(5), +(+q[6]).toFixed(2), +(+q[7]).toFixed(2)]);   // from the pixel's edge to its centre
    }
    File.writeTextFile(${JSON.stringify(file)}, JSON.stringify({ width: W, height: H, maxG: o.maxG, stars: s })); o.stars = s.length;
  }
}
return JSON.stringify(o);
})();
`;
}

/** Fetch them. Returns { stars, maxG, file, x0, y0 } (x0, y0 = origin of later crops, kept by the caller) or { reason }. */
export async function saveCatalogueStars(ctx, viewId, file) {
  const r = await ctx.pjsr(catalogueStarsPjsr(viewId, file));
  if (r.status === 'error') return { reason: r.error?.message || 'error' };
  const o = JSON.parse(r.outputs?.consoleOutput || '{"reason":"no answer from PixInsight"}');
  return o.reason ? { reason: o.reason } : { stars: o.stars, maxG: o.maxG, file, x0: 0, y0: 0 };
}

/**
 * PJSR: `catalogueStars` = the list saved by saveCatalogueStars, moved on to the crops since, and `fainterStars(depth)` = the `deeper` of
 * findNebulaeByCatalogue: asks Gaia for the stars below that depth in a box. Both throw when the file or the Gaia process does not answer.
 */
export const catalogueReaderPjsr = catalogue => `
${skyAround.toString()}
var catalogueStars = null;
function readCatalogueStars() {
  catalogueStars = JSON.parse(File.readTextFile(${JSON.stringify(catalogue.file)})).stars;
  catalogueStars.forEach(function (s) { s[0] -= ${Number(catalogue.x0) || 0}; s[1] -= ${Number(catalogue.y0) || 0}; });
  return catalogueStars;
}
function fainterStars(x0, y0, x1, y1, depth) {
  var at = skyAround(catalogueStars, (x0 + x1) / 2, (y0 + y1) / 2); if (!at) return [];
  var g = new Gaia; g.command = 'search'; g.dataRelease = Gaia.DataRelease_3; g.centerRA = at.ra; g.centerDec = at.dec;
  g.radius = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)) / 2 * at.degrees * 1.1; g.magnitudeLow = depth; g.magnitudeHigh = ${CATALOGUE_MAX_G}; g.sourceLimit = 0xffffffff; g.verbosity = 0;
  if (!g.executeGlobal()) throw new Error('the Gaia search failed');
  return g.sources.map(function (q) { var p = at.toPixel(q[0], q[1]); return [p[0], p[1], +q[5]]; });
}`;
