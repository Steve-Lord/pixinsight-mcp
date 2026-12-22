// ============================================================================
// Widefield mosaic: joins a few finished, plate-solved panels on one canvas along the galactic plane. Node only;
// PixInsight supplies the two coordinate lists (panel edges -> sky, canvas grid -> panel pixels), see widefield-run.mjs.
// (The Seestar mosaic mode, many short subs on an equatorial canvas, is mosaic.mjs.)
//
// From the scripts of the approved Milky Way mosaics (2026-12-05, mosaic-three.mjs and mosaic-fill.mjs). The order of the
// operations and the Float32 steps are kept: today's code rebuilds the approved three-panel mosaic pixel for pixel.
// An image is { W, H, ch: [Float32Array, Float32Array, Float32Array] }.
// ============================================================================
const D = Math.PI / 180, RAG = 192.85948 * D, DECG = 27.12825 * D, LNCP = 122.93192 * D;
const GRID = 16, BLOCK = 32, FEATHER = 700, ENOUGH = 20;   // px of the canvas; feather in px at 60"/px; overlap blocks needed for a match

/** J2000 degrees -> galactic [l, b] in radians. */
export function toGalactic(ra, dec) {
  ra *= D; dec *= D; const sb = Math.sin(dec) * Math.sin(DECG) + Math.cos(dec) * Math.cos(DECG) * Math.cos(ra - RAG);
  const y = Math.cos(dec) * Math.sin(ra - RAG), x = Math.sin(dec) * Math.cos(DECG) - Math.cos(dec) * Math.sin(DECG) * Math.cos(ra - RAG);
  return [LNCP - Math.atan2(y, x), Math.asin(sb)];
}
/** Galactic radians -> J2000 [ra, dec] in degrees. */
export function toEquatorial(l, b) {
  const sd = Math.sin(b) * Math.sin(DECG) + Math.cos(b) * Math.cos(DECG) * Math.cos(LNCP - l);
  const ra = RAG + Math.atan2(Math.cos(b) * Math.sin(LNCP - l), Math.sin(b) * Math.cos(DECG) - Math.cos(b) * Math.sin(DECG) * Math.cos(LNCP - l));
  return [((ra / D) % 360 + 360) % 360, Math.asin(sd) / D];
}
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export const PROJECTIONS = ['plate-carree', 'gnomonic'];
function project(c, l, b) {
  if (c.projection === 'plate-carree') return [wrap(l - c.L0), b - c.B0];
  const dl = l - c.L0, cc = Math.sin(c.B0) * Math.sin(b) + Math.cos(c.B0) * Math.cos(b) * Math.cos(dl); if (cc <= 0.05) return null;
  return [Math.cos(b) * Math.sin(dl) / cc, (Math.cos(c.B0) * Math.sin(b) - Math.sin(c.B0) * Math.cos(b) * Math.cos(dl)) / cc];
}
function unproject(c, xi, eta) {
  if (c.projection === 'plate-carree') return [c.L0 + xi, c.B0 + eta];
  const rho = Math.sqrt(xi * xi + eta * eta); if (rho < 1e-12) return [c.L0, c.B0]; const a = Math.atan(rho);
  const b = Math.asin(Math.cos(a) * Math.sin(c.B0) + eta * Math.sin(a) * Math.cos(c.B0) / rho);
  return [c.L0 + Math.atan2(xi * Math.sin(a), rho * Math.cos(c.B0) * Math.cos(a) - eta * Math.sin(c.B0) * Math.sin(a)), b];
}

/** Canvas around all panels. `edges`: per panel, points on its border as [ra, dec] in degrees. `scale`: arcsec per pixel. */
export function planGalacticCanvas(edges, { scale, projection = 'plate-carree' }) {
  if (!PROJECTIONS.includes(projection)) throw new Error(`projection must be ${PROJECTIONS.join(' or ')} (got ${projection})`);
  const all = edges.flat().map(([ra, dec]) => toGalactic(ra, dec)), lref = all[0][0]; let lmin = 1e9, lmax = -1e9, bmin = 1e9, bmax = -1e9;
  for (const [l, b] of all) { const dl = wrap(l - lref); lmin = Math.min(lmin, dl); lmax = Math.max(lmax, dl); bmin = Math.min(bmin, b); bmax = Math.max(bmax, b); }
  const c = { projection, scale, L0: lref + (lmin + lmax) / 2, B0: (bmin + bmax) / 2, S: scale / 3600 * D };
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const [l, b] of all) { const p = project(c, l, b); if (!p) continue; x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  return Object.assign(c, { W: Math.ceil((x1 - x0) / c.S) + 8, H: Math.ceil((y1 - y0) / c.S) + 8, CX: x1 / c.S + 4, CY: y1 / c.S + 4 });
}
/** Sky position of a canvas pixel, [ra, dec] in degrees. */
export const skyAt = (c, x, y) => toEquatorial(...unproject(c, (c.CX - x) * c.S, (c.CY - y) * c.S));

/** The canvas points, every 16 px, whose place in a panel PixInsight has to look up. */
export function gridPoints(c) {
  const gw = Math.ceil(c.W / GRID) + 2, gh = Math.ceil(c.H / GRID) + 2, points = [];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) points.push(skyAt(c, i * GRID, j * GRID));
  return { gw, gh, points };
}
/** `xy`: the panel pixel of each grid point, null where there is none. Points far outside the panel count as none. */
export function makeGrid(c, xy, { W, H }) {
  const gw = Math.ceil(c.W / GRID) + 2, gx = new Float32Array(xy.length), gy = new Float32Array(xy.length);
  xy.forEach((p, k) => { const on = p && p[0] > -200 && p[1] > -200 && p[0] < W + 200 && p[1] < H + 200; gx[k] = on ? p[0] : NaN; gy[k] = on ? p[1] : NaN; });
  return { gw, gx, gy };
}

/** Panel pixel under a canvas pixel, null outside the panel. */
function at(p, ox, oy) {
  const g = p.grid, i = Math.floor(ox / GRID), j = Math.floor(oy / GRID), fx = ox / GRID - i, fy = oy / GRID - j, gw = g.gw, k = j * gw + i;
  const a = g.gx[k], b = g.gx[k + 1], c = g.gx[k + gw], d = g.gx[k + gw + 1]; if (a !== a || b !== b || c !== c || d !== d) return null;
  const x = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy, y = (g.gy[k] * (1 - fx) + g.gy[k + 1] * fx) * (1 - fy) + (g.gy[k + gw] * (1 - fx) + g.gy[k + gw + 1] * fx) * fy;
  if (x < 0 || y < 0 || x > p.W - 2 || y > p.H - 2) return null; return [x, y];
}
function sample(p, q, c) {
  const x = Math.floor(q[0]), y = Math.floor(q[1]), fx = q[0] - x, fy = q[1] - y, W = p.W, a = p.ch[c], k = y * W + x;
  return (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + W] * (1 - fx) + a[k + W + 1] * fx) * fy;
}
const feather = (p, q) => Math.max(1e-4, Math.min(1, Math.min(q[0], q[1], p.W - 1 - q[0], p.H - 1 - q[1]) * p.pixelScale / 60 / FEATHER));
const med = (a) => { const s = Array.from(a).sort((x, y) => x - y); return s[s.length >> 1]; };
const lum = v => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];

/** How many whole blocks of the canvas two panels share, by the blocks' corners. */
function sharedBlocks(c, p, q) {
  const e = BLOCK - 1; let n = 0;
  for (let y = 0; y + BLOCK <= c.H; y += BLOCK) for (let x = 0; x + BLOCK <= c.W; x += BLOCK) if ([[0, 0], [e, 0], [0, e], [e, e]].every(([i, j]) => at(p, x + i, y + j) && at(q, x + i, y + j))) n++;
  return n;
}
const shares = (c, panels) => { const m = panels.map(() => new Array(panels.length).fill(0)); for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) m[i][j] = m[j][i] = sharedBlocks(c, panels[i], panels[j]); return m; };

/** Id of the panel that overlaps the most others; on a tie the one that shares the largest area with them, then the first one. */
export function pickReference(c, panels) {
  const rank = shares(c, panels).map(r => { const on = r.filter(v => v >= ENOUGH); return on.length * c.W * c.H + on.reduce((s, v) => s + v, 0); }); return panels[rank.indexOf(Math.max(...rank))].id;
}

/** Medians and noise of both panels in every 32 px block they share. */
function blocksOf(c, X, R) {
  const out = [];
  for (let by = 0; by + BLOCK <= c.H; by += BLOCK) for (let bx = 0; bx + BLOCK <= c.W; bx += BLOCK) {
    const va = [[], [], []], vb = [[], [], []]; let ok = true;
    for (let yy = 0; yy < BLOCK && ok; yy += 2) for (let xx = 0; xx < BLOCK; xx += 2) {
      const pa = at(X, bx + xx, by + yy), pb = pa && at(R, bx + xx, by + yy); if (!pa || !pb) { ok = false; break; }
      for (let k = 0; k < 3; k++) { va[k].push(sample(X, pa, k)); vb[k].push(sample(R, pb, k)); }
    }
    if (!ok) continue;
    const e = { a: va.map(med), b: vb.map(med) };
    e.sa = 1.4826 * med(va[1].map(v => Math.abs(v - e.a[1]))); e.sb = 1.4826 * med(vb[1].map(v => Math.abs(v - e.b[1]))); out.push(e);
  }
  return out;
}
/** Gain by least squares, 5 rounds without the blocks beyond 3 sigma. */
function gainOf(blk, fx, fy) {
  const use = blk.map(() => true); let s = 1, o = 0;
  for (let it = 0; it < 5; it++) {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; for (let k = 0; k < blk.length; k++) if (use[k]) { const x = fx(blk[k]), y = fy(blk[k]); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    s = (n * sxy - sx * sy) / (n * sxx - sx * sx); o = (sy - s * sx) / n;
    const rs = blk.map(e => Math.abs(fy(e) - (s * fx(e) + o))), sg = 1.4826 * med(rs); for (let k = 0; k < blk.length; k++) use[k] = rs[k] <= 3 * sg;
  }
  return s;
}

/**
 * Gain and offset of every panel, in the reference panel's numbers. A panel that does not overlap the reference is matched
 * through a neighbour that is matched already. `match: 'common'`: one gain for all colours, from the brightness.
 */
export function matchPanels(c, panels, { reference } = {}) {
  const ref = panels.findIndex(p => p.id === reference); if (ref < 0) throw new Error(`the reference ${reference} is not one of the panels`);
  const share = shares(c, panels), fits = panels.map(() => null), refNoise = [], one = () => [0, 1, 2].map(() => ({ s: 1, o: 0 }));
  fits[ref] = { id: panels[ref].id, to: null, fit: one() };
  while (fits.includes(null)) {
    let i = -1, j = ref;   // next: any panel on the reference, else the one with the largest overlap with a matched panel
    for (let k = 0; k < panels.length && i < 0; k++) if (!fits[k] && share[k][ref] >= ENOUGH) i = k;
    if (i < 0) { let most = ENOUGH - 1; for (let k = 0; k < panels.length; k++) if (!fits[k]) for (let m = 0; m < panels.length; m++) if (fits[m] && share[k][m] > most) { most = share[k][m]; i = k; j = m; } }
    if (i < 0) { const left = panels.filter((_, k) => !fits[k]).map(p => p.id); throw new Error(left.length > 1 ? `panels ${left.join(', ')} share no sky with the others` : `panel ${left[0]} shares no sky with the others`); }
    const via = fits[j].fit, blk = blocksOf(c, panels[i], panels[j]).map(e => ({ a: e.a, b: e.b.map((v, k) => via[k].s * v + via[k].o), sa: e.sa, sb: e.sb }));
    if (blk.length < ENOUGH) throw new Error(`panel ${panels[i].id} shares no sky with the others`);
    const per = [0, 1, 2].map(k => gainOf(blk, e => e.a[k], e => e.b[k])), common = gainOf(blk, e => lum(e.a), e => lum(e.b));
    const dark = blk.slice().sort((p, q) => lum(p.b) - lum(q.b)).slice(0, Math.max(5, Math.floor(blk.length * 0.3)));
    const fit = [0, 1, 2].map((k) => { const s = panels[i].match === 'common' ? common : per[k]; return { s, o: med(dark.map(e => e.b[k] - s * e.a[k])) }; });
    const noise = med(dark.map(e => e.sa)) * fit[1].s; if (j === ref) refNoise[i] = med(dark.map(e => e.sb));
    fits[i] = { id: panels[i].id, to: panels[j].id, blocks: blk.length, perChannel: per, common, fit, noise, weight: 1 / (noise * noise) };
  }
  const own = refNoise.filter(v => v !== undefined), noise = own.reduce((s, v) => s + v, 0) / own.length;   // in plan order
  if (own.length) Object.assign(fits[ref], { noise, weight: 1 / (noise * noise) }); else Object.assign(fits[ref], { noise: 0, weight: 1 });   // a single panel
  return fits;
}

/** Feathered, noise-weighted mean of the matched panels. 0 where no panel reaches. */
export function joinPanels(c, panels, fits) {
  const { W, H } = c, ch = [0, 1, 2].map(() => new Float32Array(W * H)); let n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, acc = [0, 0, 0]; let ws = 0;
    for (let t = 0; t < panels.length; t++) { const p = panels[t], q = at(p, x, y); if (!q) continue; const w = feather(p, q) * fits[t].weight; ws += w; for (let i = 0; i < 3; i++) acc[i] += w * (fits[t].fit[i].s * sample(p, q, i) + fits[t].fit[i].o); }
    if (ws <= 0) continue; n++; for (let i = 0; i < 3; i++) ch[i][k] = Math.max(0, Math.min(1, acc[i] / ws));
  }
  return { W, H, ch, coverage: n / (W * H) };
}

/** 1 where there is a picture, 0 on the empty outline. */
export function coverageOf(ch) {
  const cov = new Float32Array(ch[0].length); for (let k = 0; k < cov.length; k++) if (ch[0][k] > 0 || ch[1][k] > 0 || ch[2][k] > 0) cov[k] = 1; return cov;
}

/**
 * The empty outline filled with sky level and noise, so that gradient fits, sky medians and the noise gates of a run see a
 * whole frame. Level: lower quarter of the block medians. Noise: median of the darkest 30 %. Same seed, same pixels.
 */
export function fillOutline({ W, H, ch }, cov) {
  if (cov.length !== W * H) throw new Error(`the coverage mask does not fit the ${W}x${H} picture`);
  const level = [], noise = [], out = ch.map(a => a.slice());
  for (let c = 0; c < 3; c++) {
    const bl = [];
    for (let by = 0; by + BLOCK <= H; by += BLOCK) for (let bx = 0; bx + BLOCK <= W; bx += BLOCK) {
      const v = []; let full = true;
      for (let y = by; y < by + BLOCK && full; y += 2) for (let x = bx; x < bx + BLOCK; x += 2) { const k = y * W + x; if (!cov[k]) { full = false; break; } v.push(ch[c][k]); }
      if (!full) continue; const m = med(v); bl.push([m, 1.4826 * med(v.map(a => Math.abs(a - m)))]);
    }
    if (!bl.length) throw new Error('no block of the picture is fully covered: nothing to take the sky level from');
    bl.sort((p, q) => p[0] - q[0]); level.push(bl[Math.floor(bl.length * 0.25)][0]); noise.push(med(bl.slice(0, Math.max(5, Math.floor(bl.length * 0.3))).map(e => e[1])));
  }
  let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed + 1) / 2147483649; };
  for (let k = 0; k < W * H; k++) if (!cov[k]) for (let c = 0; c < 3; c++) { const u = rnd(), v = rnd(), g = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); out[c][k] = Math.max(0, level[c] + noise[c] * g); }
  return { ch: out, level, noise };
}

const LINE = [[1, 0.2, 1], [1, 0.85, 0], [0, 1, 1], [0.3, 1, 0.3], [1, 0.45, 0.2], [0.5, 0.6, 1]];   // frame colours, in plan order
/**
 * A rough picture of the layout: every panel with a stretch of its own, frames in colour, and the sky covered, in square
 * degrees, by each panel, by each pair together, and by all. Nothing is matched. `panels` need `edges` and `grid`.
 */
export function draftPanels(c, panels) {
  const { W, H } = c, buf = [0, 1, 2].map(() => new Float32Array(W * H)), n = panels.length, single = new Array(n).fill(0), pair = new Map(); let all = 0;
  const stretch = panels.map(p => p.ch.map((a) => { const s = []; for (let k = 0; k < a.length; k += 7) s.push(a[k]); const m = med(s), c0 = m - 1.25 * 1.4826 * med(s.map(v => Math.abs(v - m))), t = (m - c0) / (1 - c0), y = 0.25, mt = t * (y - 1) / (2 * y * t - y - t); return v => { const x = Math.max(0, (v - c0) / (1 - c0)); return x <= 0 ? 0 : ((mt - 1) * x) / ((2 * mt - 1) * x - mt); }; }));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xi = (c.CX - x) * c.S, eta = (c.CY - y) * c.S, sq = c.S * c.S / (D * D) * (c.projection === 'plate-carree' ? Math.cos(c.B0 + eta) : (1 + xi * xi + eta * eta) ** -1.5), on = []; let ws = 0;
    for (let t = 0; t < n; t++) { const p = panels[t], q = at(p, x, y); if (!q) continue; on.push(t); single[t] += sq;
      const w = Math.max(1e-3, Math.min(1, Math.min(q[0], q[1], p.W - 1 - q[0], p.H - 1 - q[1]) / (0.12 * Math.min(p.W, p.H)))), j = Math.round(q[1]) * p.W + Math.round(q[0]); ws += w; for (let i = 0; i < 3; i++) buf[i][y * W + x] += w * stretch[t][i](p.ch[i][j]); }
    if (!on.length) continue; all += sq; for (let i = 0; i < 3; i++) buf[i][y * W + x] /= ws; for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) { const k = `${on[i]} ${on[j]}`; pair.set(k, (pair.get(k) || 0) + sq); }
  }
  panels.forEach((p, t) => p.edges.forEach(([ra, dec], i) => { const q = project(c, ...toGalactic(ra, dec)), r = project(c, ...toGalactic(...p.edges[(i + 4) % p.edges.length])); if (!q || !r || i + 4 >= p.edges.length) return;   // every fourth point lies on the same side
    const a = [c.CX - q[0] / c.S, c.CY - q[1] / c.S], b = [c.CX - r[0] / c.S, c.CY - r[1] / c.S], steps = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1])) + 1;
    for (let s = 0; s <= steps; s++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const x = Math.round(a[0] + (b[0] - a[0]) * s / steps) + dx, y = Math.round(a[1] + (b[1] - a[1]) * s / steps) + dy; if (x >= 0 && y >= 0 && x < W && y < H) for (let i2 = 0; i2 < 3; i2++) buf[i2][y * W + x] = LINE[t % LINE.length][i2]; } }));
  const px = Buffer.alloc(W * H * 3); for (let k = 0; k < W * H; k++) for (let i = 0; i < 3; i++) px[k * 3 + i] = Math.round(255 * Math.max(0, Math.min(1, buf[i][k])));
  const id = t => panels[t].id; return { W, H, px, areas: [...single.map((v, t) => ({ panels: [id(t)], deg2: v })), ...[...pair].map(([k, v]) => [k.split(' ').map(Number), v]).sort(([a], [b]) => a[0] - b[0] || a[1] - b[1]).map(([k, v]) => ({ panels: k.map(id), deg2: v })), { panels: ['all'], deg2: all }] };
}

/** Linear picture as an 8-bit preview: one stretch for all colours, read from the covered pixels, sky at 0.2. */
export function previewOf({ W, H, ch }, longest = 1800) {
  const s = []; for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) { const g = ch[1][y * W + x]; if (g > 0) s.push(g); }
  const m = med(s), c0 = Math.max(0, m - 2.8 * 1.4826 * med(s.map(v => Math.abs(v - m)))), t = (m - c0) / (1 - c0), y0 = 0.2, mt = t * (y0 - 1) / (2 * y0 * t - y0 - t), f = Math.max(1, Math.ceil(Math.max(W, H) / longest)), w = Math.floor(W / f), h = Math.floor(H / f), px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let v = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) v += ch[c][(y * f + j) * W + x * f + i]; v /= f * f; const z = Math.max(0, (v - c0) / (1 - c0)); px[(y * w + x) * 3 + c] = v <= 0 ? 0 : Math.round(255 * Math.max(0, Math.min(1, ((mt - 1) * z) / ((2 * mt - 1) * z - mt)))); }
  return { W: w, H: h, px };
}
