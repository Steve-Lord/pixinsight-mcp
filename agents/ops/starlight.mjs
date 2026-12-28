// ============================================================================
// Skyglow and starlight in a wide field of the Milky Way, told apart by the Gaia catalogue (2026-12-28).
//
// Such a field has no empty sky. Every step that looks for some takes a part of the Milky Way for it. But most of the glow between its stars is the light of
// stars too faint to be seen one by one, and Gaia lists them down to magnitude 17. So:
//  - Stars that stand alone tell how the lens darkens the corners, and which colour this camera gives to a star of a given BP - RP.
//  - The light of the fainter ones, added up in cells of 32 px, seen through that lens in those colours, plus a smooth surface, is the glow. The surface is the skyglow.
//  - Where the catalogue does not explain the glow clearly better than a surface alone, it is no Milky Way field, and nothing is changed.
// Measured on the picture with its stars, because star removal shifts the colour (Sagittarius 15 % too red): unexplained light 0.45 to 0.48 of what a surface
// alone leaves on three fields; 0.99 for the faint Milky Way of a night under town light, 0.94 for a mosaic whose panels had been flattened before.
// An image is { W, H, ch: [R, G, B] }, linear.
// ============================================================================

/**
 * wide: degrees on the longer side. unexplained: at the most, against a surface alone. lens, sky: degrees of the surfaces; a skyglow of degree 7 began to eat the dark lane of Vulpecula.
 * gain: the darkening of the lens is made up for by this factor at the most. alone: px to the next star of the list. ceiling: a star with a peak above this part of the highest ones may be clipped.
 * sun: BP - RP of a star like the Sun, which is white. pedestal: part of the median that stays, so that no place falls to zero.
 */
export const STARLIGHT = Object.freeze({ wide: 10, unexplained: 0.75, lens: 4, sky: 5, gain: 3, alone: 14, ceiling: 0.5, stars: 60, sun: 0.82, pedestal: 0.25 });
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
 * `forced`: the kind was set in the config; then a field the catalogue explains badly is taken all the same, with the starlight as strong as the single stars say.
 * Returns { ok, reason, ratio, likeness, share, from, stars, response: [3 x [a, b]], white, corners, skyAt(c, x, y), lensAt(c, x, y), W, H }; x, y in pixels from the edge.
 * white: per channel, what the clouds still need so that the bright half of the field has the average colour of the catalogue's stars.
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
  // 3. the skyglow of every channel; red nebulae and bright stars stand above the glow and are left out sooner than dark places
  const sky = [], shares = []; for (let c = 0; c < 3; c++) { const s = starlight(best.lo, c), y = Array.from(med[c]), r = bad ? robust(surface, y.map((v, k) => v - s[k]), quiet, [2, 3.5], 14) : robust(surface.map((t, k) => [s[k], ...t]), y, quiet, [2, 3.5], 14); sky.push(bad ? r.z : r.z.slice(1)); shares.push(bad ? 1 : r.z[0]); }
  const skyAt = (c, x, y) => dot(terms(U(x), V(y), STARLIGHT.sky), sky[c]), sun = [0, 1, 2].map(c => seen(c, STARLIGHT.sun) / seen(1, STARLIGHT.sun)), middle = lensAt(1, W / 2, H / 2);
  // 4. the white of the clouds: the bright half against the colour the catalogue's stars give through this camera
  const clean = [0, 1, 2].map(c => med[c].map((v, k) => (v - dot(surface[k], sky[c])) / lenses[c][k] * middle / sun[c])), L = clean[0].map((v, k) => lum(v, clean[1][k], clean[2][k])), order = Float64Array.from(L.filter((_, k) => quiet[k])).sort(), [lo, hi] = [0.55, 0.97].map(p => order[Math.floor(p * order.length)]), bright1 = place.map((_, k) => k).filter(k => quiet[k] && L[k] > lo && L[k] < hi);
  const want = k => { const q = colourOf(lightOf(k, 2)), v = [0, 1, 2].map(c => seen(c, q) / seen(c, STARLIGHT.sun)); return v.map(x => x / lum(...v)); }, wants = bright1.map(want), white = [0, 1, 2].map(c => sortedMiddle(wants.map(v => v[c])) / sortedMiddle(bright1.map(k => clean[c][k] / L[k])));
  return { ok: true, reason: null, ...told, share: shares[1], shares, response, white, corners: [[9, 9], [W - 9, 9], [9, H - 9], [W - 9, H - 9]].map(([x, y]) => lensAt(1, x, y) / middle), skyAt, lensAt, sun, W, H, forced: bad };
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
