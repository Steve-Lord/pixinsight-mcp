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
//    more.
// Measured on 12 layers from the real preparation: M33 48 finds (NGC 604, 592, IC 133, 135, 143, star clouds, small galaxies), M31 3,
// M42 1 (a wisp), M8 1 (a strip of its rim), NGC 281 2 small galaxies, none in the Rosette, NGC 7000, IC 1396, Crescent, Veil, M17 and Bubble. The weakest 24
// were looked at: no star among them. Light x 1-1.5, share 5-15 %, contrast 3-3.5 give the same finds but for a handful in M33.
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
  minSingles: 100,  // single stars needed to compare with
  minFit: 0.8,      // share of the brighter catalogue stars that must stand on light
  margin: 6,        // px, soft edge around a find
  exclude: [],      // boxes [x0, y0, x1, y1] in which nothing is looked for (a burnt-out core distorts its stars)
  known: null,      // what another channel found (findNebulaeTogether): { ground: 1 per pixel, stars: catalogue entries that are no stars }
};

/** Faintest G asked for. The first Gaia file (gdr3 01) ends about here; with more files installed the finds stay the same this way. */
export const CATALOGUE_MAX_G = 17;

/**
 * L = luminance of the linear star layer (row by row), noise = pixel noise of the starless layer, stars = [[x, y, G], ...] in pixels of
 * this layer, o = all of STAR_CATALOGUE_DEFAULTS. Returns { parts: [{x, y, area, peak, light, share, contrast, stars}], matched, offset, stars,
 * threshold, level, weight, pixels, noStars, reason? }: weight as in findNebulaeInStars; pixels = those of each find; noStars = catalogue entries
 * that are a part of a nebula; reason = the catalogue cannot be used here.
 * Runs in Node and, with star-layer-parts.mjs, as text in PixInsight.
 */
export function findNebulaeByCatalogue(L, W, H, noise, stars, o) {
  var T = Math.max(o.noiseK * noise, o.minLevel), out = { parts: [], stars: 0, matched: 0, offset: [0, 0], threshold: T, level: 0, weight: null, pixels: [], noStars: [] }, known = o.known;
  function up(a, b) { return a - b; }
  function middle(v) { return v.slice().sort(up)[v.length >> 1]; }
  // line up: the shift of up to 4 px that puts most of the brighter stars on light
  var bright = stars.filter(function (s) { return s[2] > 8 && s[0] > 8 && s[1] > 8 && s[0] < W - 9 && s[1] < H - 9; }).sort(function (a, b) { return a[2] - b[2]; }).slice(0, 400);
  if (bright.length < o.minSingles) { out.reason = 'too few catalogue stars (' + bright.length + ')'; return out; }
  var best = null;
  for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
    var on = 0, sum = 0;
    bright.forEach(function (s) { var v = L[Math.round(s[1] - dy) * W + Math.round(s[0] - dx)]; if (v > T) { on++; sum += Math.log(v / T); } });
    if (!best || sum > best.sum + 1e-9) best = { sum: sum, on: on, dx: dx, dy: dy };
  }
  if (best.on < o.minFit * bright.length) { out.reason = 'the catalogue positions do not fit (' + best.on + ' of ' + bright.length + ' on a star)'; return out; }
  out.offset = [best.dx, best.dy];

  var parts = connectedParts(L, W, H, T), P = [], byId = {};
  for (var id in parts.px) if (parts.px[id].length >= o.minStarArea) { var p = measurePart(L, W, H, parts.px[id]); p.id = +id; p.on = []; P.push(p); byId[id] = p; }
  // each catalogue star belongs to the part within 2 px of it
  stars.forEach(function (s) {
    var X = Math.round(s[0] - best.dx), Y = Math.round(s[1] - best.dy), t = 0;
    for (var d = 0; d < 3 && !t; d++) for (var j = -d; j <= d && !t; j++) for (var i = -d; i <= d && !t; i++) if (X + i >= 0 && Y + j >= 0 && X + i < W && Y + j < H) t = parts.lab[(Y + j) * W + X + i];
    if (t && byId[t]) byId[t].on.push([X, Y, s[2], s]);
  });
  // what a star of a given G has here: medians over the 51 single stars nearest in G
  var one = P.filter(function (p) { return p.on.length === 1 && !p.edge; }).map(function (p) { return { G: p.on[0][2], light: p.light, area: p.area }; }).sort(function (a, b) { return a.G - b.G; });
  out.stars = P.length; out.matched = one.length;
  if (one.length < o.minSingles) { out.reason = 'too few single stars to compare with (' + one.length + ')'; return out; }
  function like(G, what) {
    var a = 0, b = one.length; while (a < b) { var m = (a + b) >> 1; if (one[m].G < G) a = m + 1; else b = m; }
    return middle(one.slice(Math.max(0, a - 25), a + 26).map(function (s) { return s[what]; }));
  }
  var end = one[Math.floor(0.98 * one.length)].G, faint = like(end, 'light');   // the faintest catalogue star in this layer
  function starLight(G) { return faint * Math.pow(10, 0.4 * (end - G)); }
  out.level = brightLevel(P);

  var finds = [], cut = [];
  P.forEach(function (p) {
    var whole = p.on.map(function (s) { return !!known && known.stars.indexOf(s[3]) >= 0; }), hit = whole.indexOf(true) >= 0;
    var seen = hit || (!!known && parts.px[p.id].some(function (i) { return known.ground[i]; }));
    if ((p.edge || p.area < o.minArea) && !seen) return;
    var listed = 0, discs = p.on.map(function (s, k) { listed += starLight(s[2]); return [s[0], s[1], Math.pow(Math.sqrt(like(s[2], 'area') / Math.PI) + 1.5, 2), starLight(s[2]), whole[k], s[3]]; });
    var left = {}, n = 0;
    parts.px[p.id].forEach(function (i) {
      var x = i % W, y = (i - x) / W;
      for (var k = 0; k < discs.length; k++) if ((x - discs[k][0]) * (x - discs[k][0]) + (y - discs[k][1]) * (y - discs[k][1]) <= discs[k][2]) return;
      left[i] = true; n++;
    });
    if (n < o.minArea && !seen) return;
    for (var first in left) {   // the connected pieces of what is left
      if (!left[first]) continue;
      var q = [], todo = [+first]; left[first] = false;
      while (todo.length) { var i = todo.pop(); q.push(i); [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1].forEach(function (d) { if (left[i + d]) { left[i + d] = false; todo.push(i + d); } }); }
      if (q.length < o.minArea && !seen) continue;
      var h = measurePart(L, W, H, q), X = Math.round(h.x), Y = Math.round(h.y);
      h.share = listed ? h.light / listed : null;
      if (h.peak > o.maxPeak * out.level || o.exclude.some(function (e) { return X >= e[0] && Y >= e[1] && X <= e[2] && Y <= e[3]; })) continue;
      var find = !p.edge && q.length >= o.minArea && h.light >= o.minLight * faint && !(listed && h.share < o.minShare);
      if (find) {
        h.contrast = coveredShare(L, W, H, T, X, Y, 0, 10) / Math.max(coveredShare(L, W, H, T, X, Y, 20, 45), 1e-6);
        find = h.contrast >= o.minContrast;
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
export function findNebulaeTogether(layers, W, H, stars, o) {
  var known = null, boxes = [], res = layers.map(function (l) { return findNebulaeByCatalogue(l.L, W, H, l.noise, stars, Object.assign({}, o, { known: null })); });
  res.forEach(function (r) { r.pixels.forEach(function (q) {
    if (!known) known = new Uint8Array(W * H);
    var b = [W, H, 0, 0]; q.forEach(function (i) { var x = i % W, y = (i - x) / W; known[i] = 1; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; });
    for (var k = boxes.length - 1; k >= 0; k--) { var c = boxes[k]; if (c[0] <= b[2] && c[2] >= b[0] && c[1] <= b[3] && c[3] >= b[1]) { b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[2]), Math.max(b[3], c[3])]; boxes.splice(k, 1); k = boxes.length; } }
    boxes.push(b);
  }); });
  var noStars = []; res.forEach(function (r) { noStars = noStars.concat(r.noStars); });
  if (known && layers.length > 1) res = res.map(function (r, n) {
    if (r.reason) return r;
    var again = findNebulaeByCatalogue(layers[n].L, W, H, layers[n].noise, stars, Object.assign({}, o, { known: { ground: known, stars: noStars } }));
    r.weight = again.weight; return r;
  });
  return { layers: res, boxes: boxes };
}

/** PJSR: write { stars: [[x, y, G], ...] } for the plate-solved view `viewId` to `file`; prints { stars: n } or { reason }. */
export function catalogueStarsPjsr(viewId, file) {
  return `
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
  var g = new Gaia; g.command = 'search'; g.dataRelease = Gaia.DataRelease_3; g.centerRA = c.x; g.centerDec = c.y; g.radius = R * 1.01;
  g.magnitudeLow = -2; g.magnitudeHigh = ${CATALOGUE_MAX_G}; g.sourceLimit = 0xffffffff; g.verbosity = 0;
  if (!g.executeGlobal()) o.reason = 'the Gaia search failed (is a DR3 file set up in the Gaia process?)';
  else {
    var S = g.sources, s = [];   // read once: every access copies the whole list
    for (var i = 0; i < S.length; i++) {
      var q = S[i], p = w.celestialToImage(new Point(q[0], q[1]));
      if (p && p.x > -9 && p.y > -9 && p.x < W + 9 && p.y < H + 9) s.push([+(p.x - 0.5).toFixed(2), +(p.y - 0.5).toFixed(2), +(+q[5]).toFixed(2)]);   // from the pixel's edge to its centre
    }
    File.writeTextFile(${JSON.stringify(file)}, JSON.stringify({ width: W, height: H, stars: s })); o.stars = s.length;
  }
}
JSON.stringify(o);
`;
}

/** Fetch them. Returns { stars, file, x0, y0 } (x0, y0 = origin of later crops, kept by the caller) or { reason }. */
export async function saveCatalogueStars(ctx, viewId, file) {
  const r = await ctx.pjsr(catalogueStarsPjsr(viewId, file));
  if (r.status === 'error') return { reason: r.error?.message || 'error' };
  const o = JSON.parse(r.outputs?.consoleOutput || '{"reason":"no answer from PixInsight"}');
  return o.reason ? { reason: o.reason } : { stars: o.stars, file, x0: 0, y0: 0 };
}
