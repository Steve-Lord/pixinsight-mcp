// ============================================================================
// Skyglow and starlight in a wide field of the Milky Way, told apart by the Gaia catalogue (2026-12-28).
//
// Such a field has no empty sky. Every step that looks for some takes a part of the Milky Way for it. But most of the glow between its stars is the light of
// stars too faint to be seen one by one, and Gaia lists them down to magnitude 17. So:
//  - Stars that stand alone tell how the lens darkens the corners, and which colour this camera gives to a star of a given BP - RP.
//  - The light of the fainter ones, added up in cells of 32 px, seen through that lens in those colours, plus a smooth surface, is the glow. The surface is the skyglow.
//  - Where the catalogue does not explain the glow clearly better than a surface alone, it is no Milky Way field, and nothing is changed.
// Measured on the picture with its stars, because star removal shifts the colour (Sagittarius 15 % too red): unexplained light 0.45 to 0.48 of what a surface
// alone leaves on three fields; 0.96 for the faint Milky Way of a night under town light, 1.02 for a mosaic whose panels had been flattened before.
// An image is { W, H, ch: [R, G, B] }, linear.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { onViews } from './pixels.mjs';
import { HEADER_FACTORS, solveView } from './plate-solve.mjs';
import { CATALOGUE_MAX_G } from './star-catalogue.mjs';
import { run } from './stretch-sequence.mjs';

/**
 * wide: degrees on the longer side. unexplained: at the most, against a surface alone. holds: how much starlight the glow may hold against what the single stars say, where the kind was set in the config: 0.97 on a field of Vulpecula, 0.67 for the
 * faint Milky Way of the town night, 5.4 for the flattened mosaic, whose glow is something else and which came out salmon and blue. lens, sky: degrees of the surfaces; a skyglow of degree 7 began to eat the dark lane of Vulpecula.
 * gain: the darkening of the lens is made up for by this factor at the most. alone: px to the next star of the list. ceiling: a star with a peak above this part of the highest ones may be clipped.
 * least: so many of the field's brightest stars are measured at least. Above magnitude 9.5 a wide field has thousands, one through a telescope a few dozen, most of them clipped (M24 kept 2, a field in Cygnus none).
 * sun: BP - RP of a star like the Sun, which is white. pedestal: part of the median that stays, so that no place falls to zero.
 */
export const STARLIGHT = Object.freeze({ wide: 10, unexplained: 0.75, holds: [0.5, 2], lens: 4, sky: 5, gain: 3, alone: 14, ceiling: 0.5, stars: 60, least: 3000, sun: 0.82, pedestal: 0.25 });
const APERTURE = 3, RING = [10, 14], STEP = 16;

export const isWide = (W, H, arcsecPerPixel) => Number(arcsecPerPixel) > 0 && Math.max(W, H) * arcsecPerPixel / 3600 > STARLIGHT.wide;

const sortedMiddle = a => { const s = Float64Array.from(a).sort(); return s[s.length >> 1]; }, spreadOf = a => { const m = sortedMiddle(a); return 1.4826 * sortedMiddle(a.map(v => Math.abs(v - m))); };
const terms = (u, v, d) => { const out = []; for (let i = 0, a = 1; i <= d; i++, a *= u) for (let j = 0, b = a; j <= d - i; j++, b *= v) out.push(b); return out; };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Least squares over the rows with use[i]; elimination with pivots on the normal equations, columns brought to one size first. */
function fit(A, y, use) {
  const n = A[0].length, size = new Float64Array(n), M = Array.from({ length: n }, () => new Float64Array(n + 1)); A.forEach((r, i) => { if (use[i]) for (let j = 0; j < n; j++) size[j] += r[j] * r[j]; }); for (let j = 0; j < n; j++) size[j] = Math.sqrt(size[j]) || 1;
  A.forEach((r, i) => { if (use[i]) for (let j = 0; j < n; j++) { const v = r[j] / size[j]; for (let k = j; k < n; k++) M[j][k] += v * r[k] / size[k]; M[j][n] += v * y[i]; } }); for (let j = 0; j < n; j++) for (let k = 0; k < j; k++) M[j][k] = M[k][j];
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c]; if (Math.abs(d) < 1e-12) continue; for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i] / size[i]));
}
/** The same again and again without the rows that stray more than up / down spreads. Returns { z, rest, left }: left = the spread of what remains over all of `there`, so that two fits are judged on the same places. */
function robust(A, y, there, [up, down], rounds) {
  let use = there, z = null, rest = null; for (let i = 0; i < rounds; i++) { z = fit(A, y, use); rest = A.map((r, k) => y[k] - dot(r, z)); const s = 1.4826 * sortedMiddle(rest.filter((_, k) => use[k]).map(Math.abs)); use = there.map((t, k) => t && rest[k] < up * s && rest[k] > -down * s); } return { z, rest, left: spreadOf(rest.filter((_, k) => there[k])) };
}

/** Light and peak of the listed stars that stand alone, against the glow in a ring around each. */
function singles({ W, H, ch }, bright) {
  const cell = new Map(), key = (x, y) => `${Math.floor(x / STARLIGHT.alone)},${Math.floor(y / STARLIGHT.alone)}`; for (const s of bright) { const k = key(s[0], s[1]); cell.set(k, [...(cell.get(k) || []), s]); }
  const near = s => { const a = Math.floor(s[0] / STARLIGHT.alone), b = Math.floor(s[1] / STARLIGHT.alone); for (let j = b - 1; j <= b + 1; j++) for (let i = a - 1; i <= a + 1; i++) for (const o of cell.get(`${i},${j}`) || []) if (o !== s && Math.hypot(o[0] - s[0], o[1] - s[1]) < STARLIGHT.alone) return true; return false; }, out = [];
  for (const s of bright) {
    const [sx, sy, G, bp, rp] = s, x = Math.round(sx), y = Math.round(sy), q = bp - rp, far = RING[1] + 1; if (x < far || y < far || x >= W - far || y >= H - far || !(G > 6) || !(q > -0.3 && q < 2.5) || near(s)) continue;
    const light = [], peak = []; for (const a of ch) { const ring = [], k0 = y * W + x; let sum = 0, n = 0, most = 0; for (let v = -RING[1]; v <= RING[1]; v++) for (let u = -RING[1]; u <= RING[1]; u++) { const o = a[k0 + v * W + u], d = Math.max(Math.abs(u), Math.abs(v)); if (d >= RING[0]) { if ((u + v) % 2 === 0) ring.push(o); } else if (d <= APERTURE) { sum += o; n++; if (d <= 1 && o > most) most = o; } } const base = sortedMiddle(ring); light.push(base > 0 ? sum - n * base : 0); peak.push(most - base); }
    if (light.every(v => v > 0)) out.push({ x: sx + 0.5, y: sy + 0.5, G, q, light, peak });
  }
  const limit = [0, 1, 2].map(c => STARLIGHT.ceiling * (Float64Array.from(out.map(s => s.peak[c])).sort()[Math.floor(0.999 * out.length)] ?? 0)); return out.filter(s => s.peak.every((p, c) => p < limit[c]));
}

/** Median per cell and channel, and whether the picture shows anything there. */
function cellsOf({ W, H, ch }, B, w, h) {
  const med = ch.map(() => new Float64Array(w * h)), there = new Array(w * h).fill(true), v = new Float32Array((B * B) >> 1);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let c = 0; c < ch.length; c++) { let n = 0, empty = 0; for (let y = 0; y < B; y++) for (let x = y % 2; x < B; x += 2) { const o = ch[c][(j * B + y) * W + i * B + x]; v[n++] = o; if (!(o > 0)) empty++; } med[c][j * w + i] = v.sort()[n >> 1]; if (empty > 0.01 * n) there[j * w + i] = false; }
  return { med, there };
}

/**
 * `sums` = what starlightSumsPjsr writes: { W, H, B, CW, CH, edges, cells, bright }, cells[(row * CW + column) * steps of magnitude + step] = light in G, BP and RP (1 = magnitude 10); bright = [x, y, G, BP, RP].
 * `forced`: the kind was set in the config; then a field the catalogue explains badly is taken all the same, with the starlight as strong as the single stars say, unless its glow holds far less or more of it (STARLIGHT.holds).
 * Returns { ok, reason, ratio, likeness, share, from, stars, response: [3 x [a, b]], starColours: { B, w, h, q } = BP - RP of the light of the fainter stars in and next to every cell, wanted, corners, skyAt(c, x, y), lensAt(c, x, y), W, H }; x, y in pixels from the edge.
 * wanted: the average colour, brightness 1, that the catalogue's stars give the bright half of the field through this camera. The clouds are brought to it once they are what is shown (cloudColour, field-colour.mjs):
 * sharpening turns more of the blue light into single stars, and a factor worked out here made the clouds of Aquila too red (red / green 1.32 for 1.21).
 */
export function fitStarlight(img, sums, { forced = false } = {}) {
  const { W, H, ch } = img, { B, CW, CH, edges, cells, bright } = sums, steps = edges.length - 1, w = Math.min(CW, Math.floor(W / B)), h = Math.min(CH, Math.floor(H / B)), no = (reason, more = {}) => ({ ok: false, reason, ...more });
  if (sums.W !== W || sums.H !== H) return no(`the sums are of a picture of ${sums.W} x ${sums.H} px, this one has ${W} x ${H}`);
  const all = singles(img, bright); if (all.length < STARLIGHT.stars) return no(`only ${all.length} single stars to measure lens and colours by, ${STARLIGHT.stars} are needed`);
  // 1. lens and colour response
  const U = x => x / W * 2 - 1, V = y => y / H * 2 - 1, rows = all.map(s => [...terms(U(s.x), V(s.y), STARLIGHT.lens), s.q, s.q * s.q]), every = all.map(() => true), n = rows[0].length - 2, lens = [], response = [];
  for (let c = 0; c < 3; c++) { const { z } = robust(rows, all.map(s => Math.log(s.light[c] / 10 ** (-0.4 * (s.G - 10)))), every, [2.5, 2.5], 8); lens.push(z.slice(0, n)); response.push(z.slice(n)); }
  const lensAt = (c, x, y) => Math.exp(dot(terms(U(x), V(y), STARLIGHT.lens), lens[c])), seen = (c, q) => Math.exp(response[c][0] * q + response[c][1] * q * q);
  // 2. the glow: starlight of the cells plus a surface. How faint a star has to be to belong to the glow, the picture tells: what leaves least. The colours of the stars count against green: green light
  // follows their brightness in G as it is, and then the share of the starlight comes out near 1 in all three channels of all fields (0.85 to 1.19)
  const { med, there } = cellsOf(img, B, w, h), place = Array.from({ length: w * h }, (_, k) => [((k % w) + 0.5) * B, (Math.floor(k / w) + 0.5) * B]), surface = place.map(([x, y]) => terms(U(x), V(y), STARLIGHT.sky)), lenses = [0, 1, 2].map(c => place.map(([x, y]) => lensAt(c, x, y)));
  const lightOf = (k, lo, hi = steps) => { const o = (Math.floor(k / w) * CW + (k % w)) * steps, s = [0, 0, 0]; for (let b = lo; b < hi; b++) for (let i = 0; i < 3; i++) s[i] += cells[(o + b) * 3 + i]; return s; }, colourOf = s => -2.5 * Math.log10(Math.max(s[1], 1e-9) / Math.max(s[2], 1e-9));
  const quiet = there.map((t, k) => t && lightOf(k, 0, 2)[0] < 3); if (quiet.filter(Boolean).length < 4 * surface[0].length) return no('too little of the picture shows any sky');
  const starlight = (lo, c) => place.map((_, k) => { const s = lightOf(k, lo), q = colourOf(s); return s[0] * seen(c, q) / seen(1, q) * lenses[c][k] / (B * B); }), green = Array.from(med[1]), alone = robust(surface, green, quiet, [2.5, 2.5], 10);
  let best = null; for (let lo = Math.max(0, edges.indexOf(10)); lo < steps; lo++) { const s = starlight(lo, 1), r = robust(surface.map((t, k) => [s[k], ...t]), green, quiet, [2.5, 2.5], 10); if (r.z[0] > 0 && (!best || r.left < best.left)) best = { ...r, lo, s }; }
  const ratio = best ? best.left / Math.max(alone.left, 1e-15) : Infinity, glow = best && green.map((v, k) => v - dot(surface[k], best.z.slice(1))), likeness = best ? correlation(glow, best.s, quiet) : 0, told = { ratio, likeness, stars: all.length, from: best ? edges[best.lo] : null }, bad = !(ratio <= STARLIGHT.unexplained);
  if (!best || (bad && !forced)) return no(`the catalogue leaves ${Number.isFinite(ratio) ? ratio.toFixed(2) : 'all'} of what a smooth surface alone leaves, ${STARLIGHT.unexplained} at most would show a Milky Way field`, told);
  if (bad && !(best.z[0] >= STARLIGHT.holds[0] && best.z[0] <= STARLIGHT.holds[1])) return no(`its glow is not the light of its stars (${best.z[0].toFixed(1)} times what the single stars say); was the picture flattened before?`, told);
  // 3. the skyglow of every channel; red nebulae and bright stars stand above the glow and are left out sooner than dark places
  const sky = [], shares = []; for (let c = 0; c < 3; c++) { const s = starlight(best.lo, c), y = Array.from(med[c]), r = bad ? robust(surface, y.map((v, k) => v - s[k]), quiet, [2, 3.5], 14) : robust(surface.map((t, k) => [s[k], ...t]), y, quiet, [2, 3.5], 14); sky.push(bad ? r.z : r.z.slice(1)); shares.push(bad ? 1 : r.z[0]); }
  const skyAt = (c, x, y) => dot(terms(U(x), V(y), STARLIGHT.sky), sky[c]), sun = [0, 1, 2].map(c => seen(c, STARLIGHT.sun) / seen(1, STARLIGHT.sun)), middle = lensAt(1, W / 2, H / 2);
  // 4. the colour the catalogue's stars give the bright half through this camera
  const clean = [0, 1, 2].map(c => med[c].map((v, k) => (v - dot(surface[k], sky[c])) / lenses[c][k] * middle / sun[c])), L = clean[0].map((v, k) => lum(v, clean[1][k], clean[2][k])), order = Float64Array.from(L.filter((_, k) => quiet[k])).sort(), [lo, hi] = [0.55, 0.97].map(p => order[Math.floor(p * order.length)]), bright1 = place.map((_, k) => k).filter(k => quiet[k] && L[k] > lo && L[k] < hi);
  const want = k => { const q = colourOf(lightOf(k, 2)), v = [0, 1, 2].map(c => seen(c, q) / seen(c, STARLIGHT.sun)); return v.map(x => x / lum(...v)); }, wants = bright1.map(want), wanted = [0, 1, 2].map(c => sortedMiddle(wants.map(v => v[c])));
  const starColours = { B, w: CW, h: CH, q: Float32Array.from({ length: CW * CH }, (_, k) => { const s = [0, 0, 0]; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const x = (k % CW) + i, y = Math.floor(k / CW) + j; if (x < 0 || y < 0 || x >= CW || y >= CH) continue; for (let b = 2; b < steps; b++) for (let c = 0; c < 3; c++) s[c] += cells[((y * CW + x) * steps + b) * 3 + c]; } return s[2] > 0 ? colourOf(s) : STARLIGHT.sun; }) };
  return { ok: true, reason: null, ...told, share: shares[1], shares, response, starColours, wanted, corners: [[9, 9], [W - 9, 9], [9, H - 9], [W - 9, H - 9]].map(([x, y]) => lensAt(1, x, y) / middle), skyAt, lensAt, sun, W, H, forced: bad };
}
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function correlation(a, b, use) { let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0; a.forEach((v, k) => { if (!use[k]) return; n++; x += v; y += b[k]; xx += v * v; yy += b[k] * b[k]; xy += v * b[k]; }); return (n * xy - x * y) / Math.sqrt(Math.max((n * xx - x * x) * (n * yy - y * y), 1e-300)); }

/** f(x, y), smooth, at every pixel: worked out every STEP px and joined by straight lines. */
export function spread(f, W, H) {
  const w = Math.ceil(W / STEP) + 1, h = Math.ceil(H / STEP) + 1, g = new Float64Array(w * h), out = new Float32Array(W * H); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) g[j * w + i] = f(i * STEP, j * STEP);
  for (let y = 0; y < H; y++) { const v = (y + 0.5) / STEP, j = Math.min(h - 2, Math.floor(v)), b = v - j; for (let x = 0; x < W; x++) { const u = (x + 0.5) / STEP, i = Math.min(w - 2, Math.floor(u)), a = u - i, k = j * w + i; out[y * W + x] = (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + w] * (1 - a) + g[k + w + 1] * a) * b; } }
  return out;
}

/** The picture without its skyglow and without the darkening of the lens, in colours in which a star like the Sun is white. What was black stays black. Returns { ch, pedestal }: the level at which nothing shines, the same in all three. */
export function takeOff({ W, H, ch }, found) {
  const { skyAt, lensAt, sun } = found, middle = lensAt(1, W / 2, H / 2), some = []; for (let k = 0; k < W * H; k += 101) if (ch[1][k] > 0) some.push(ch[1][k]); const pedestal = STARLIGHT.pedestal * sortedMiddle(some); let most = 1;
  const out = ch.map((a, c) => {
    const at = lensAt(c, W / 2, H / 2), sky = spread((x, y) => skyAt(c, x, y), W, H), gain = spread((x, y) => Math.min(STARLIGHT.gain, Math.max(1 / STARLIGHT.gain, at / lensAt(c, x, y))), W, H), balance = middle / at / sun[c];
    return a.map((v, k) => { if (!(v > 0)) return 0; const r = Math.max(1e-7, (v - sky[k]) * gain[k] * balance + pedestal); if (r > most) most = r; return r; });
  });
  if (most > 1) for (const a of out) for (let k = 0; k < a.length; k++) a[k] /= most;   // the corners gain most: a bright star there would otherwise lose its colour
  return { ch: out, pedestal: pedestal / most };
}

const CELL = 32, TILE = 256, BRIGHT = 9.5, EDGES = [-2, 8, 9, 10, 11, 12, 13, 14, 15, 16, CATALOGUE_MAX_G];
/**
 * PJSR: adds up the light of the Gaia stars of the plate-solved view `viewId` in cells of CELL px and steps of magnitude, and writes them to `file` (see fitStarlight); prints { stars, failed }. Asked tile by tile, so that
 * never more than a few hundred thousand stars are held: a wide field has 17 million, two minutes of work. A star without BP or RP gets those of a usual one.
 */
export const starlightSumsPjsr = (viewId, file) => `
(function () {
  var w = ImageWindow.windowById('${viewId}'), W = w.mainView.image.width, H = w.mainView.image.height, B = ${CELL}, CW = Math.ceil(W / B), CH = Math.ceil(H / B), E = ${JSON.stringify(EDGES)}, N = E.length - 1, M = new Float64Array(CW * CH * N * 3), bright = [], next = [], limit = E[N], LEAST = ${STARLIGHT.least}, n = 0, T = ${TILE}, rd = Math.PI / 180, failed = 0;
  function far(a, b) { return Math.acos(Math.min(1, Math.sin(a.y * rd) * Math.sin(b.y * rd) + Math.cos(a.y * rd) * Math.cos(b.y * rd) * Math.cos((a.x - b.x) * rd))) / rd; }
  function byLight(a, b) { return a[2] - b[2]; }
  function light(m) { return Math.pow(10, -0.4 * (m - 10)); }
  for (var ty = 0; ty < H; ty += T) for (var tx = 0; tx < W; tx += T) {
    var x1 = Math.min(W, tx + T), y1 = Math.min(H, ty + T), c = w.imageToCelestial(new Point((tx + x1) / 2, (ty + y1) / 2)), R = 0; if (!c) { failed++; continue; }
    [[tx, ty], [x1, ty], [tx, y1], [x1, y1]].forEach(function (p) { var e = w.imageToCelestial(new Point(p[0], p[1])); if (e) R = Math.max(R, far(c, e)); });
    var g = new Gaia; g.command = 'search'; g.dataRelease = Gaia.DataRelease_3; g.centerRA = c.x; g.centerDec = c.y; g.radius = R * 1.02; g.magnitudeLow = E[0]; g.magnitudeHigh = E[N]; g.sourceLimit = 0xffffffff; g.verbosity = 0;
    if (!g.executeGlobal()) { failed++; continue; } var S = g.sources;   // read once: every access copies the whole list
    for (var i = 0; i < S.length; i++) {
      var q = S[i], p = w.celestialToImage(new Point(q[0], q[1])); if (!p || !(p.x >= tx && p.x < x1 && p.y >= ty && p.y < y1)) continue;
      var G = +q[5], b = 0, bp = +q[6], rp = +q[7]; while (b < N - 1 && G >= E[b + 1]) b++; if (!(bp > 0 && rp > 0 && bp < 30 && rp < 30)) { bp = G + 0.35; rp = G - 0.6; }
      var o = ((Math.floor(p.y / B) * CW + Math.floor(p.x / B)) * N + b) * 3; M[o] += light(G); M[o + 1] += light(bp); M[o + 2] += light(rp); n++;
      if (!(G < ${BRIGHT}) && (G >= limit || bright.length >= LEAST)) continue; var row = [+(p.x - 0.5).toFixed(2), +(p.y - 0.5).toFixed(2), G, +bp.toFixed(3), +rp.toFixed(3)]; if (G < ${BRIGHT}) { bright.push(row); continue; }
      next.push(row); if (next.length >= 2 * LEAST) { next.sort(byLight); next.length = LEAST; limit = next[LEAST - 1][2]; }
    }
    S = null; processEvents();
  }
  next.sort(byLight); for (var i = 0; i < next.length && bright.length < LEAST; i++) bright.push(next[i]);
  var L = []; for (var i = 0; i < M.length; i++) L.push(+M[i].toPrecision(5));
  if (n) File.writeTextFile(${JSON.stringify(file)}, JSON.stringify({ W: W, H: H, B: B, CW: CW, CH: CH, edges: E, cells: L, least: LEAST, bright: bright }));
  return JSON.stringify({ stars: n, failed: failed });
})()`;

const probePjsr = viewId => `(function () {
  var w = ImageWindow.windowById('${viewId}'); if (w.isNull) throw new Error('no view ${viewId}'); var im = w.mainView.image, W = im.width, H = im.height, o = { W: W, H: H, color: im.numberOfChannels >= 3, solved: w.hasAstrometricSolution, degrees: null }, rd = Math.PI / 180;
  if (o.solved) { var p = W >= H ? [[0, H / 2], [W / 2, H / 2], [W, H / 2]] : [[W / 2, 0], [W / 2, H / 2], [W / 2, H]], e = p.map(function (q) { return w.imageToCelestial(new Point(q[0], q[1])); }), d = 0; for (var i = 0; i < 2; i++) if (e[i] && e[i + 1]) d += Math.acos(Math.min(1, Math.sin(e[i].y * rd) * Math.sin(e[i + 1].y * rd) + Math.cos(e[i].y * rd) * Math.cos(e[i + 1].y * rd) * Math.cos((e[i].x - e[i + 1].x) * rd))) / rd; o.degrees = d; }
  return JSON.stringify(o);
})()`;
const DEFAULT_PARTS = {
  probe: async (ctx, id) => JSON.parse(await run(ctx, probePjsr(id), `size of ${id} on the sky`)),
  solve: (ctx, view, { scale, hintFile }) => solveView(ctx, { view, scale, hintFile, factors: HEADER_FACTORS }),
  sums: async (ctx, id, file) => { if ((await run(ctx, `typeof Gaia === 'undefined' ? 'no' : 'yes'`, 'Gaia')) !== 'yes') return { reason: 'no Gaia process' }; const r = JSON.parse(await run(ctx, starlightSumsPjsr(id, file), `starlight of ${id}`)); return r.failed || !r.stars ? { reason: 'the Gaia search failed (is a DR3 file set up in the Gaia process?)' } : r; },
  read: onViews.read, write: onViews.write, fit: fitStarlight, takeOff,
};

/**
 * Takes the skyglow off an open linear colour view of a wide field of the Milky Way. `cacheFile` keeps what Gaia said; the fit takes seconds and is done anew. `forced`: the kind was set in the config.
 * `pixelScale` (arcsec per px) and `hintFile` (a master) help where the view has no plate solution yet; it is solved ahead of its time only when it is known to be wide. Returns { applied: true, found, pedestal } or { applied: false, reason, narrow }.
 */
export async function clearSkyglow(ctx, viewId, { forced = false, pixelScale = null, hintFile = null, cacheFile, log = () => {} }, parts = DEFAULT_PARTS) {
  const no = (reason, more = {}) => ({ applied: false, reason, ...more }); let v = await parts.probe(ctx, viewId); if (!v.color) return no('no colour picture');
  if (!v.solved) {
    const scale = Number(pixelScale) > 0 ? Number(pixelScale) : null; if (!forced && !scale) return no('no plate solution and no pixel scale, so its size on the sky is unknown'); if (!forced && !isWide(v.W, v.H, scale)) return no('narrower than 10 degrees', { narrow: true });
    log('  Plate solving first: the catalogue has to know where the picture points...'); const s = await parts.solve(ctx, viewId, { scale, hintFile }); if (!s.solved) return no(`no plate solution (${s.error})`); v = await parts.probe(ctx, viewId);
  }
  if (!forced && !(v.degrees > STARLIGHT.wide)) return no('narrower than 10 degrees', { narrow: true });
  const usable = () => { try { const s = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); return s.W === v.W && s.H === v.H && (s.bright.length >= STARLIGHT.least || s.least === STARLIGHT.least) ? s : null; } catch { return null; } }; let sums = usable();
  if (sums) log('  Starlight of the field: from an earlier run'); else { log('  Asking Gaia for the light of every star of the field, about two minutes...'); fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); const r = await parts.sums(ctx, viewId, cacheFile); if (r.reason) return no(r.reason); log(`  ${r.stars} stars added up`); sums = usable(); if (!sums) return no('the sums of the starlight could not be read'); }
  const img = await parts.read(ctx, viewId), found = parts.fit(img, sums, { forced }); if (!found.ok) return no(found.reason, { ratio: found.ratio });
  const { ch, pedestal } = parts.takeOff(img, found); await parts.write(ctx, viewId, { ...img, ch }); return { applied: true, found, pedestal };
}

/** What the later steps and the log need of it, as plain data. */
export const skyglowRecord = ({ found: { ratio, likeness, stars, from, share, shares, response, starColours, wanted, corners, forced }, pedestal }) => ({ ratio, likeness, stars, from, share, shares, response, wanted, corners, forced, pedestal, starColours: starColours && { ...starColours, q: Array.from(starColours.q, v => +v.toFixed(3)) } });
export const skyglowReport = r => `  Skyglow told from starlight by Gaia and taken off: ${(100 * (1 - r.ratio)).toFixed(0)} % of what a smooth surface leaves is explained by the stars (${r.stars} single stars measured, light in the corners ${r.corners.map(c => c.toFixed(2)).join(' / ')} of the middle)${r.forced ? '; that is little, but the kind of target was set in the config' : ''}. A star like the Sun is white.`;
