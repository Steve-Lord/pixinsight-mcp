// ============================================================================
// Lunar lucky imaging from many linear RGB frames (validated 2026-12-20 on 28 OM-1 II DxO DNGs):
//  1. PixInsight opens each frame (DNG: "no-clip-highlights") and saves it as f32; Node crops a square centred on
//     the disc's light centroid, padded with each channel's sky median where it runs off the frame;
//  2. Node ranks the frames by lit-limb sharpness (per-ray edge profiles, RANSAC circle on the limb);
//  3. Node aligns the best N: affine Lucas-Kanade to the sharpest frame, Lanczos-3 warp, mean = reference;
//     then per-tile shift fields against that reference, and ONE Lanczos-3 warp per frame that composes the
//     affine with the field (a second resample, or a bilinear one, costs the sharpness the stack is for);
//  4. mean, centred on the disc -> <name>_stack.xisf; PixInsight finishes it: BXT lunar_planetary at the
//     stack's measured limb FWHM, tone, curve, LHE through a limb mask -> <name>_final.xisf / .png.
// Pixel loops run in Node: the same Lanczos warp took 220 s as PJSR and 0.8 s here.
// drizzle: camera raws instead (validated 2026-12-21 on the .ORI raws behind those DNGs): PixInsight opens each as its
// CFA mosaic, registration as above on interpolated G, R and B aligned to G per frame (the lens's lateral colour error,
// which DxO removes from its DNGs), then a Bayer drizzle onto a grid `drizzle` times finer.
// debayer: a few camera raws (moonStack, CLI moon-stack): PixInsight debayers each one (VNG), then steps 1-4 as for the
// DNGs, with the black level taken off and R and B aligned to G inside the one warp. Too few frames to fill a drizzle.
// CLI: scripts/astro-tools.mjs moon-lucky, moon-stack.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { readXisf, writeXisf } from './mosaic.mjs';
import { bxtSettings, nxtSettings } from './rc-astro.mjs';

const q = s => JSON.stringify(String(s));
const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${name} must be a number (got ${v})`); return n; };

// ---------- image helpers ----------
const planesOf = img => Array.from({ length: img.C }, (_, c) => img.data.subarray(c * img.W * img.H, (c + 1) * img.W * img.H));
const lum = P => { const N = P[0].length, L = new Float32Array(N); for (const X of P) for (let i = 0; i < N; i++) L[i] += X[i] / P.length; return L; };
function pct(X, p, stride = 7) { const s = []; for (let i = 0; i < X.length; i += stride) s.push(X[i]); s.sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; }

export function gaussBlur(L, W, H, s) {
  const r = Math.ceil(4 * s), k = new Float32Array(2 * r + 1); let sum = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-i * i / (2 * s * s)); sum += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const t = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (let j = -r; j <= r; j++) a += k[j + r] * L[y * W + Math.min(Math.max(x + j, 0), W - 1)]; t[y * W + x] = a; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (let j = -r; j <= r; j++) a += k[j + r] * t[Math.min(Math.max(y + j, 0), H - 1) * W + x]; o[y * W + x] = a; }
  return o;
}

const lz = t => { if (t === 0) return 1; if (t <= -3 || t >= 3) return 0; const a = Math.PI * t; return 3 * Math.sin(a) * Math.sin(a / 3) / (a * a); };

// Field value (u, v) at pixel (x, y): bilinear between tile centres (x = tile * ST + T / 2), clamped at the edges.
function fieldAt(F, x, y) {
  const c0 = F.T / 2, g = F.gxN, gx = Math.min(Math.max((x - c0) / F.ST, 0), g - 1.001), gy = Math.min(Math.max((y - c0) / F.ST, 0), g - 1.001);
  const i0 = Math.floor(gx), j0 = Math.floor(gy), fx = gx - i0, fy = gy - j0, k = j0 * g + i0;
  const mix = A => (1 - fy) * ((1 - fx) * A[k] + fx * A[k + 1]) + fy * ((1 - fx) * A[k + g] + fx * A[k + g + 1]);
  return [mix(F.FX), mix(F.FY)];
}

// output(x, y) = source(S(x + u(x, y), y + v(x, y))), S(x) = x + p0 + p2 (x - c) + p3 (y - c), ... about the centre c = n / 2.
// Lanczos-3, weights normalised; samples whose 6 x 6 support leaves the frame take the nearest pixel.
export function lanczosWarp(planes, n, p, field) {
  const C = planes.length, O = planes.map(() => new Float32Array(n * n)), wx = new Float64Array(6), wy = new Float64Array(6), c = n / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let u = 0, v = 0; if (field) [u, v] = fieldAt(field, x, y);
    const x1 = x + u, y1 = y + v, sx = x1 + p[0] + p[2] * (x1 - c) + p[3] * (y1 - c), sy = y1 + p[1] + p[4] * (x1 - c) + p[5] * (y1 - c);
    const xi = Math.floor(sx), yi = Math.floor(sy), fx = sx - xi, fy = sy - yi, o = y * n + x;
    if (xi < 2 || yi < 2 || xi > n - 4 || yi > n - 4) {
      const xc = Math.min(Math.max(Math.round(sx), 0), n - 1), yc = Math.min(Math.max(Math.round(sy), 0), n - 1);
      for (let ch = 0; ch < C; ch++) O[ch][o] = planes[ch][yc * n + xc]; continue;
    }
    let swx = 0, swy = 0; for (let t = 0; t < 6; t++) { wx[t] = lz(fx - (t - 2)); swx += wx[t]; wy[t] = lz(fy - (t - 2)); swy += wy[t]; }
    const norm = 1 / (swx * swy);
    for (let ch = 0; ch < C; ch++) { const X = planes[ch]; let acc = 0;
      for (let r = 0; r < 6; r++) { const row = (yi - 2 + r) * n + xi - 2; acc += wy[r] * (wx[0] * X[row] + wx[1] * X[row + 1] + wx[2] * X[row + 2] + wx[3] * X[row + 3] + wx[4] * X[row + 4] + wx[5] * X[row + 5]); }
      O[ch][o] = acc * norm; }
  }
  return O;
}

// Band-pass detail (blur 1 - blur 6) and the blur-6 level, used by both alignment stages.
function bandPass(L, n) { const lo = gaussBlur(L, n, n, 6), I = gaussBlur(L, n, n, 1); for (let i = 0; i < I.length; i++) I[i] -= lo[i]; return { I, lo }; }
function gradients(I, n) { const gx = new Float32Array(n * n), gy = new Float32Array(n * n);
  for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) { const i = y * n + x; gx[i] = (I[i + 1] - I[i - 1]) / 2; gy[i] = (I[i + n] - I[i - n]) / 2; } return { gx, gy }; }
function bilin(X, n, sx, sy) { const x0 = Math.floor(sx), y0 = Math.floor(sy); if (x0 < 0 || y0 < 0 || x0 >= n - 1 || y0 >= n - 1) return NaN;
  const fx = sx - x0, fy = sy - y0, i = y0 * n + x0; return (1 - fy) * ((1 - fx) * X[i] + fx * X[i + 1]) + fy * ((1 - fx) * X[i + n] + fx * X[i + n + 1]); }
function solve(A, b) { const m = b.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < m; c++) { let p = c; for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < m; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r, i) => r[m] / r[i]); }

// Affine Lucas-Kanade of img onto ref (translation first, then 6 parameters) on band-pass detail inside
// the disc interior. p maps ref pixels to img pixels in the lanczosWarp convention.
export function affineLK(refL, imgL, n, { iterations = 30 } = {}) {
  const A = bandPass(refL, n), B = bandPass(imgL, n), { gx, gy } = gradients(A.I, n);
  const sky = pct(A.lo, 0.5, 13), top = pct(A.lo, 0.995, 13), thr = sky + 0.4 * (top - sky), m = Math.min(40, n >> 3), c = n / 2, idx = [];
  for (let y = m; y < n - m; y += 2) for (let x = m; x < n - m; x += 2) if (A.lo[y * n + x] > thr) idx.push(y * n + x);
  if (idx.length < 500) throw new Error(`disc interior too small for alignment (${idx.length} samples)`);
  const sampleAt = (i, p) => { const x = i % n, y = (i - x) / n, X = x - c, Y = y - c; return bilin(B.I, n, x + p[0] + p[2] * X + p[3] * Y, y + p[1] + p[4] * X + p[5] * Y); };
  function lk(p0, np) {
    const p = p0.slice();
    for (let it = 0; it < iterations; it++) {
      const H = Array.from({ length: np }, () => new Array(np).fill(0)), b = new Array(np).fill(0);
      for (const i of idx) { const w = sampleAt(i, p); if (w !== w) continue; const e = w - A.I[i], x = i % n, y = (i - x) / n, X = x - c, Y = y - c;
        const J = [gx[i], gy[i], gx[i] * X, gx[i] * Y, gy[i] * X, gy[i] * Y];
        for (let r = 0; r < np; r++) { b[r] += J[r] * e; for (let k = 0; k < np; k++) H[r][k] += J[r] * J[k]; } }
      const u = solve(H, b.map(v => -v)); let step = 0;
      for (let r = 0; r < np; r++) { p[r] += u[r]; step += r < 2 ? Math.abs(u[r]) : 1000 * Math.abs(u[r]); }
      if (step < 0.002) break;
    }
    return p;
  }
  const corr = p => { let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, k = 0;
    for (const i of idx) { const w = sampleAt(i, p); if (w !== w) continue; const v = A.I[i]; sa += v; sb += w; saa += v * v; sbb += w * w; sab += v * w; k++; }
    return (sab / k - sa * sb / k / k) / Math.sqrt((saa / k - sa * sa / k / k) * (sbb / k - sb * sb / k / k)); };
  const zero = [0, 0, 0, 0, 0, 0], p = lk(lk(zero, 2), 6);
  return { p, rotationDeg: Math.atan2(p[4] - p[3], 2 + p[2] + p[5]) * 180 / Math.PI, corrNone: corr(zero), corrAffine: corr(p) };
}

// Per-tile translation of img against ref (LK on band-pass detail): tiles at least minDisc on the disc and
// with a 2-D texture (min / max structure-tensor eigenvalue >= minEig), 3 x 3 median outlier rejection
// (0.75 px), then Gaussian smoothing over +-2 tiles; unmeasured tiles take the mean shift at low weight.
export function shiftField(refL, imgL, n, { tile = 96, step = 48, minDisc = 0.5, minEig = 0.05 } = {}) {
  const A = bandPass(refL, n), B = bandPass(imgL, n), { gx, gy } = gradients(A.I, n);
  const sky = pct(A.lo, 0.5, 17), top = pct(A.lo, 0.995, 17), thr = sky + 0.25 * (top - sky), T = tile, ST = step;
  const gxN = Math.floor((n - T) / ST) + 1, NT = gxN * gxN, DX = new Float32Array(NT), DY = new Float32Array(NT), valid = new Uint8Array(NT);
  for (let ty = 0; ty < gxN; ty++) for (let tx = 0; tx < gxN; tx++) {
    const X0 = tx * ST, Y0 = ty * ST; let inD = 0, s11 = 0, s12 = 0, s22 = 0;
    for (let y = Y0; y < Y0 + T; y += 2) for (let x = X0; x < X0 + T; x += 2) { const i = y * n + x; if (A.lo[i] > thr) inD++; s11 += gx[i] * gx[i]; s12 += gx[i] * gy[i]; s22 += gy[i] * gy[i]; }
    if (inD < minDisc * (T / 2) * (T / 2)) continue;
    const tr = s11 + s22, dd = Math.sqrt((s11 - s22) ** 2 + 4 * s12 * s12); if (!(tr > 0) || (tr - dd) / (tr + dd) < minEig) continue;
    let u = 0, v = 0, good = true;
    for (let it = 0; it < 15; it++) { let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
      for (let y = Y0 + 2; y < Y0 + T - 2; y++) for (let x = X0 + 2; x < X0 + T - 2; x++) { const i = y * n + x, w = bilin(B.I, n, x + u, y + v); if (w !== w) continue; const e = w - A.I[i];
        a11 += gx[i] * gx[i]; a12 += gx[i] * gy[i]; a22 += gy[i] * gy[i]; b1 += gx[i] * e; b2 += gy[i] * e; }
      const det = a11 * a22 - a12 * a12; if (!(det > 0)) { good = false; break; }
      const du = -(a22 * b1 - a12 * b2) / det, dv = -(a11 * b2 - a12 * b1) / det; u += du; v += dv;
      if (Math.abs(u) > 6 || Math.abs(v) > 6) { good = false; break; } if (Math.abs(du) + Math.abs(dv) < 0.003) break; }
    if (good) { const k = ty * gxN + tx; DX[k] = u; DY[k] = v; valid[k] = 1; }
  }
  const med3 = D => { const o = new Float32Array(NT); for (let ty = 0; ty < gxN; ty++) for (let tx = 0; tx < gxN; tx++) { const k = ty * gxN + tx; if (!valid[k]) continue; const v = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = ty + dy, xx = tx + dx; if (yy < 0 || xx < 0 || yy >= gxN || xx >= gxN) continue; if (valid[yy * gxN + xx]) v.push(D[yy * gxN + xx]); }
    v.sort((a, b) => a - b); o[k] = v[v.length >> 1]; } return o; };
  const MX = med3(DX), MY = med3(DY); let rejected = 0, nValid = 0, mu = 0, mv = 0;
  for (let k = 0; k < NT; k++) if (valid[k]) { if (Math.abs(DX[k] - MX[k]) > 0.75 || Math.abs(DY[k] - MY[k]) > 0.75) { valid[k] = 0; rejected++; } else { mu += DX[k]; mv += DY[k]; nValid++; } }
  if (!nValid) return { gxN, ST, T, FX: new Array(NT).fill(0), FY: new Array(NT).fill(0), valid, nValid, rejected, mean: [0, 0], rms: 0, max: 0 };
  mu /= nValid; mv /= nValid;
  const smooth = (D, m) => { const o = new Array(NT); for (let ty = 0; ty < gxN; ty++) for (let tx = 0; tx < gxN; tx++) { let sw = 0, sv = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const yy = ty + dy, xx = tx + dx; if (yy < 0 || xx < 0 || yy >= gxN || xx >= gxN) continue;
      const kk = yy * gxN + xx, g = Math.exp(-(dx * dx + dy * dy) / 2) * (valid[kk] ? 1 : 0.05); sw += g; sv += g * (valid[kk] ? D[kk] : m); }
    o[ty * gxN + tx] = sv / sw; } return o; };
  const FX = smooth(DX, mu), FY = smooth(DY, mv); let rms = 0, max = 0;
  for (let k = 0; k < NT; k++) if (valid[k]) { const d = Math.hypot(FX[k] - mu, FY[k] - mv); rms += d * d; max = Math.max(max, d); }
  return { gxN, ST, T, FX, FY, valid, nValid, rejected, mean: [mu, mv], rms: Math.sqrt(rms / nValid), max };
}

// Circle through three points, or null when they are (nearly) collinear.
function circle3([ax, ay], [bx, by], [cx, cy]) {
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by)); if (Math.abs(d) < 1e-9) return null;
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  return [ux, uy, Math.hypot(ax - ux, ay - uy)];
}
function kasa(P) { let Sx = 0, Sy = 0, Sxx = 0, Syy = 0, Sxy = 0, Sxz = 0, Syz = 0, Sz = 0;
  for (const [x, y] of P) { const z = x * x + y * y; Sx += x; Sy += y; Sxx += x * x; Syy += y * y; Sxy += x * y; Sxz += x * z; Syz += y * z; Sz += z; }
  const [D, E, F] = solve([[Sxx, Sxy, Sx], [Sxy, Syy, Sy], [Sx, Sy, P.length]], [Sxz, Syz, Sz]); const cx = D / 2, cy = E / 2; return [cx, cy, Math.sqrt(F + cx * cx + cy * cy)]; }

// Lit-limb sharpness of one plane: edge points along 360 rays from the light centroid (outermost crossing of
// 15 % of the disc level, refined to the steepest descent), a RANSAC circle (the terminator and craters are
// outliers), then the edge spread function averaged over limb rays (sky 18-30 px out, plateau 8-14 px in). Each ray
// is aligned on the 50 % crossing of a copy blurred by 2 camera px, its profile read from the plane itself: aligned on
// its own crossing, a sparsely sampled plane (a drizzle of few frames, one sample per pixel) read up to 2x sharper,
// because the crossing rides the sample jumps at the edge (half the G sites 1.99 vs all G 3.16 px, 2026-12-21).
// Returns the line-spread FWHM and the 20-80 % width in px of G's own grid.
// scale: how many grid px make one camera px (2 on a 2x drizzle): every window and tolerance grows with it. With
// native-px tolerances a noisy 2x grid lost most rays (56 of ~500 on a synthetic disc) and real 2x stacks failed.
export function limbSharpness(G, W, H, { scale = 1 } = {}) {
  const KS = num(scale, 'scale'); if (!(KS > 0)) throw new Error(`scale must be > 0 (got ${scale})`);
  const sky = pct(G, 0.2, 11), pk = pct(G, 0.9995, 11), thr = sky + 0.15 * (pk - sky);
  let sx = 0, sy = 0, cnt = 0; for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (G[y * W + x] > thr) { sx += x; sy += y; cnt++; }
  if (!cnt) throw new Error('no lunar disc found');
  const gx0 = sx / cnt, gy0 = sy / cnt, rmax = Math.hypot(W, H), at = (x, y) => bilin(G, W, x, y), pts = [];
  for (let a = 0; a < 360; a++) {
    const ux = Math.cos(a * Math.PI / 180), uy = Math.sin(a * Math.PI / 180); let rc = -1, prev = at(gx0, gy0) > thr;
    for (let r = 1; r < rmax; r++) { const v = at(gx0 + ux * r, gy0 + uy * r); if (v !== v) break; const on = v > thr; if (prev && !on) rc = r; prev = on; }
    if (rc < 0) continue;
    let best = 0, re = -1; for (let r = rc - 6 * KS; r <= rc + 6 * KS; r += 0.25) { const d = at(gx0 + ux * (r - KS), gy0 + uy * (r - KS)) - at(gx0 + ux * (r + KS), gy0 + uy * (r + KS)); if (d > best) { best = d; re = r; } }
    if (re > 0) pts.push([gx0 + ux * re, gy0 + uy * re]);
  }
  if (pts.length < 20) throw new Error(`too few limb points (${pts.length})`);
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let best = null, bestIn = 0;
  for (let it = 0; it < 500; it++) {
    const c = circle3(pts[Math.floor(rnd() * pts.length)], pts[Math.floor(rnd() * pts.length)], pts[Math.floor(rnd() * pts.length)]);
    if (!c || c[2] > rmax) continue; let k = 0; for (const [x, y] of pts) if (Math.abs(Math.hypot(x - c[0], y - c[1]) - c[2]) < 1.5 * KS) k++;
    if (k > bestIn) { bestIn = k; best = c; } }
  let C = best, inl = pts;
  for (const tol of [1.5 * KS, KS, KS]) { inl = pts.filter(([x, y]) => Math.abs(Math.hypot(x - C[0], y - C[1]) - C[2]) < tol); C = kasa(inl); }
  // the usable limb: arcs of circle points (angles about the fitted centre) joined across gaps under 3 deg, less 3 deg
  // at each end. A limb mountain is one outlier: requiring every 1 deg bin within +-3 deg also dropped ~7 deg of good
  // limb round each one, and which ones went changed with a 1 px shift (real 2x stack: 194-248 rays, FWHM +-0.12 px).
  const ang = inl.map(([x, y]) => ((Math.atan2(y - C[1], x - C[0]) * 180 / Math.PI) % 360 + 360) % 360).sort((u, v) => u - v), arcs = [];
  for (let i = 1, st = ang[0]; i <= ang.length; i++) if (i === ang.length || ang[i] - ang[i - 1] >= 3) { arcs.push([st, ang[i - 1]]); st = ang[i]; }
  if (arcs.length > 1 && ang[0] + 360 - ang[ang.length - 1] < 3) { const f = arcs.shift(), l = arcs.pop(); arcs.push([l[0], f[1] + 360]); }
  else if (arcs.length === 1 && ang[0] + 360 - ang[ang.length - 1] < 3) arcs[0] = [0, 720];   // the whole circle
  const okAng = a => arcs.some(([lo, hi]) => (a >= lo + 3 && a <= hi - 3) || (a + 360 >= lo + 3 && a + 360 <= hi - 3));
  const stp = 0.25, half = 24 * KS, nb = Math.round(2 * half / stp) + 1, acc = new Float64Array(nb), accN = new Float64Array(nb), win = Math.min(40 * KS, C[2] / 3);
  const Gs = gaussBlur(G, W, H, 2 * KS), levels = (prof, rs) => { const sv = [], pv = [];
    rs.forEach((r, i) => { if (r >= 18 * KS && r <= 30 * KS) sv.push(prof[i]); if (r >= -14 * KS && r <= -8 * KS) pv.push(prof[i]); });
    if (!sv.length || !pv.length) return null; sv.sort((x, y) => x - y); pv.sort((x, y) => x - y); return [sv[sv.length >> 1], pv[pv.length >> 1]]; };
  let used = 0;
  for (let a = 0; a < 360; a += 0.1) {   // rays every 0.1 deg: 5x the limb samples, half the FWHM scatter, same time
    if (!okAng(a)) continue; const ux = Math.cos(a * Math.PI / 180), uy = Math.sin(a * Math.PI / 180), prof = [], profS = [], rs = [];
    for (let r = C[2] - win; r <= C[2] + win; r += stp) { const x = C[0] + ux * r, y = C[1] + uy * r; prof.push(at(x, y)); profS.push(bilin(Gs, W, x, y)); rs.push(r - C[2]); }
    if (prof.some(v => v !== v)) continue;
    const lv = levels(prof, rs), lvS = levels(profS, rs); if (!lv || !lvS) continue;
    const [s0, p0] = lv; if (!(p0 - s0 > 0.2 * (pk - sky))) continue;
    const e = prof.map(v => (v - s0) / (p0 - s0)), eS = profS.map(v => (v - lvS[0]) / (lvS[1] - lvS[0])); let c50 = NaN;
    for (let i = 1; i < eS.length; i++) if (rs[i] > -12 * KS && rs[i] < 12 * KS && eS[i - 1] >= 0.5 && eS[i] < 0.5) { c50 = rs[i - 1] + (eS[i - 1] - 0.5) / (eS[i - 1] - eS[i]) * stp; break; }
    if (c50 !== c50) continue; used++;
    for (let k = 0; k < nb; k++) { const fi = (c50 - half + k * stp - rs[0]) / stp, i0 = Math.floor(fi); if (i0 < 0 || i0 >= e.length - 1) continue; const fr = fi - i0; acc[k] += (1 - fr) * e[i0] + fr * e[i0 + 1]; accN[k]++; }
  }
  if (!used) throw new Error('no usable limb rays');
  const esf = Array.from(acc, (v, k) => v / accN[k]), lsf = []; for (let k = 1; k < nb - 1; k++) lsf.push(-(esf[k + 1] - esf[k - 1]) / (2 * stp));
  let mk = 0; for (let k = 0; k < lsf.length; k++) if (lsf[k] > lsf[mk]) mk = k;
  const hm = lsf[mk] / 2; let kl = mk, kr = mk; while (kl > 0 && lsf[kl] > hm) kl--; while (kr < lsf.length - 1 && lsf[kr] > hm) kr++;
  const fwhm = ((kr - (hm - lsf[kr]) / (lsf[kr - 1] - lsf[kr])) - (kl + (hm - lsf[kl]) / (lsf[kl + 1] - lsf[kl]))) * stp;
  const cross = v => { for (let k = 1; k < nb; k++) if (esf[k - 1] >= v && esf[k] < v) return (k - 1 + (esf[k - 1] - v) / (esf[k - 1] - esf[k])) * stp; return NaN; };
  return { fwhm, w2080: cross(0.2) - cross(0.8), circle: C, rays: used, limbPoints: inl.length, edgePoints: pts.length };
}

// Integer shift that centres the lit disc's bounding box; the new border takes each channel's sky level.
export function centreOnDisc(planes, n) {
  const L = lum(planes), sky = planes.map(X => pct(X, 0.2, 7)), sL = pct(L, 0.2, 7), thr = sL + 0.15 * (pct(L, 0.9995, 7) - sL);
  let x0 = n, x1 = -1, y0 = n, y1 = -1;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (L[y * n + x] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) throw new Error('no lunar disc found');
  const dx = Math.round(n / 2 - (x0 + x1) / 2), dy = Math.round(n / 2 - (y0 + y1) / 2);
  const out = planes.map((X, c) => { const o = new Float32Array(n * n).fill(sky[c]);
    for (let y = Math.max(0, dy); y < Math.min(n, n + dy); y++) for (let x = Math.max(0, dx); x < Math.min(n, n + dx); x++) o[y * n + x] = X[(y - dy) * n + (x - dx)]; return o; });
  return { planes: out, dx, dy, margins: { left: x0 + dx, right: n - 1 - x1 - dx, top: y0 + dy, bottom: n - 1 - y1 - dy } };
}

// n x n crop centred on the disc's light centroid (G pixels above sky + 15 % of the way to the p99.95 level);
// outside the frame each channel takes its sky median. clipPx: crop pixels at >= 0.995 x the channel's frame maximum.
export function cropOnDisc(planes, W, H, n) {
  if (!(Number.isInteger(n) && n >= 256 && n % 2 === 0)) throw new Error(`size must be an even number >= 256 (got ${n})`);
  const G = planes[1], sky = pct(G, 0.5, 37), pk = pct(G, 0.9995, 37), thr = sky + 0.15 * (pk - sky);
  let sx = 0, sy = 0, cnt = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (G[y * W + x] > thr) { sx += x; sy += y; cnt++; }
  if (!cnt) throw new Error('no lunar disc found');
  const h = n / 2, x0 = Math.round(sx / cnt) - h, y0 = Math.round(sy / cnt) - h;
  const ix0 = Math.max(x0, 0), iy0 = Math.max(y0, 0), ix1 = Math.min(x0 + n, W), iy1 = Math.min(y0 + n, H);
  const skyc = [], max = [], clipPx = [];
  const out = planes.map(X => {
    const s = pct(X, 0.5, 37); let m = 0; for (let i = 0; i < X.length; i++) if (X[i] > m) m = X[i]; skyc.push(s); max.push(m);
    const o = new Float32Array(n * n).fill(s);
    for (let y = iy0; y < iy1; y++) o.set(X.subarray(y * W + ix0, y * W + ix1), (y - y0) * n + (ix0 - x0));
    let k = 0; for (let i = 0; i < o.length; i++) if (o[i] >= 0.995 * m) k++; clipPx.push(k);
    return o;
  });
  return { planes: out, centroid: [sx / cnt, sy / cnt], edge: ix0 !== x0 || iy0 !== y0 || ix1 !== x0 + n || iy1 !== y0 + n, sky: skyc, max, clipPx };
}

// Side of a square crop that leaves half a disc diameter of sky on every side (the disc's bounding box in G).
export function moonCropSize(planes, W, H) {
  const G = planes[1], sky = pct(G, 0.5, 37), thr = sky + 0.15 * (pct(G, 0.9995, 37) - sky), col = new Int32Array(W), row = new Int32Array(H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (G[y * W + x] > thr) { col[x]++; row[y]++; }
  const span = a => { let lo = -1, hi = -1; a.forEach((k, i) => { if (k >= 5) { if (lo < 0) lo = i; hi = i; } }); return lo < 0 ? 0 : hi - lo + 1; };   // 5: not a hot pixel
  const d = Math.max(span(col), span(row)); if (!d) throw new Error('no lunar disc found');
  return Math.max(256, 2 * d);
}

// A stack of sky-subtracted raws to the level the finish is tuned for: G p99.95 at 0.6 over a 0.001 pedestal.
export function levelStack(planes) {
  const gain = 0.6 / pct(planes[1], 0.9995, 7), pedestal = 0.001;
  return { planes: planes.map(X => { const o = new Float32Array(X.length); for (let i = 0; i < X.length; i++) o[i] = X[i] * gain + pedestal; return o; }), gain, pedestal };
}

// BXT's manual PSF: the limb FWHM on the stack's own grid, up to the 8 px it accepts.
export function bxtDiameter(fwhm, log = () => {}) {
  const d = +fwhm.toFixed(2); if (d <= 8) return d;
  log(`WARNING limb FWHM ${d} px on the grid is above BXT's 8 px PSF limit: using 8 (a smaller --drizzle keeps it in range)`); return 8;
}

export function listInputs(dir, match = '\\.dng$') {
  const re = new RegExp(match, 'i'), out = fs.readdirSync(dir).filter(f => re.test(f)).sort().map(f => path.join(dir, f));
  if (!out.length) throw new Error(`no files in ${dir} match /${match}/`);
  return out;
}

// rawScale = raw pixels per sensor pixel: 2 for an OM System 80 MP Tripod High Res .ORF (a Bayer mosaic on a half-pixel
// grid). The limb measure's windows, the colour-shift limit and the LHE radius are in sensor pixels, so they scale with it;
// `stack` is the stack grid's scale in sensor px (drizzle x rawScale), used to report FWHM in sensor ("camera") px.
export function drizzleScales({ drizzle, rawScale = 1, lheRadius }) {
  return { rank: rawScale, stack: drizzle * rawScale, colourMaxShift: 3 * rawScale, lheRadius: Math.round(lheRadius * drizzle * rawScale) };
}

// Crops are numbered by their frame's place in the input list, so a different list in the same work folder would pick
// up another frame's crop: reuse one only when its sidecar names this input and it is newer than that input.
export function reusableCrop(out, input) {
  const meta = out + '.json';
  if (!fs.existsSync(out) || !fs.existsSync(meta)) return null;
  let info; try { info = JSON.parse(fs.readFileSync(meta, 'utf8')); } catch { return null; }
  if (info?.input !== input || fs.statSync(out).mtimeMs <= fs.statSync(input).mtimeMs) return null;
  return info;
}

// ---------- raw Bayer drizzle (validated 2026-12-21 on the 28 OM-1 II .ORI raws behind the DNGs) ----------
// The camera samples R and B every 2nd pixel and G on a checkerboard; demosaicing fills the rest by interpolation.
// Frames dithered by the moon's drift sample those gaps, so each raw pixel is dropped into its own colour plane at
// its registered position on a finer grid instead.

// (x, y) -> 0 R, 1 G, 2 B for a 2 x 2 Bayer pattern read row by row (RGGB: R at (0,0), B at (1,1)).
export function cfaPhase(pattern) {
  const p = String(pattern).toUpperCase();
  if (!/^(RGGB|BGGR|GRBG|GBRG)$/.test(p)) throw new Error(`not a 2 x 2 Bayer pattern: ${pattern}`);
  const m = [...p].map(ch => 'RGB'.indexOf(ch));
  return (x, y) => m[((y & 1) << 1) | (x & 1)];
}

// Bilinear demosaic of one colour: its own sites as they are, others the mean of the same-colour orthogonal
// neighbours, else of the diagonal ones (NaN neighbours, i.e. off the frame, are skipped). Used for registration only.
export function cfaInterpolate(C, n, pattern, ch) {
  const ph = cfaPhase(pattern), o = new Float32Array(n * n), sets = [[[1, 0], [-1, 0], [0, 1], [0, -1]], [[1, 1], [-1, 1], [1, -1], [-1, -1]]];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x; if (ph(x, y) === ch) { o[i] = C[i]; continue; }
    let s = 0, k = 0;
    for (const set of sets) { for (const [dx, dy] of set) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= n || yy >= n || ph(xx, yy) !== ch) continue;
      const v = C[yy * n + xx]; if (v === v) { s += v; k++; } } if (k) break; }
    o[i] = k ? s / k : NaN;
  }
  return o;
}

// n x n crop of a raw CFA mosaic on the disc's light centroid, at an EVEN origin so the pattern stays the same;
// each colour loses its own sky median (the frame is mostly sky); pixels off the frame are NaN (drizzle skips them).
export function cropCfaOnDisc(X, W, H, n, pattern) {
  if (!(Number.isInteger(n) && n >= 256 && n % 2 === 0)) throw new Error(`size must be an even number >= 256 (got ${n})`);
  const ph = cfaPhase(pattern), sv = [[], [], []];
  for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) sv[ph(x, y)].push(X[y * W + x]);
  const sky = sv.map(v => { v.sort((a, b) => a - b); return v[v.length >> 1]; }), d = [];
  for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) d.push(X[y * W + x] - sky[ph(x, y)]);
  d.sort((a, b) => a - b); const thr = 0.15 * d[Math.floor(d.length * 0.9995)];
  let sx = 0, sy = 0, cnt = 0, max = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = X[y * W + x]; if (v > max) max = v; if (thr > 0 && v - sky[ph(x, y)] > thr) { sx += x; sy += y; cnt++; } }
  if (!cnt) throw new Error('no lunar disc found');
  const even = v => v - (((v % 2) + 2) % 2), x0 = even(Math.round(sx / cnt) - n / 2), y0 = even(Math.round(sy / cnt) - n / 2);
  const C = new Float32Array(n * n).fill(NaN); let clipPx = 0;
  for (let y = 0; y < n; y++) { const yy = y + y0; if (yy < 0 || yy >= H) continue;
    for (let x = 0; x < n; x++) { const xx = x + x0; if (xx < 0 || xx >= W) continue; const v = X[yy * W + xx]; if (v >= 0.995 * max) clipPx++; C[y * n + x] = v - sky[ph(xx, yy)]; } }
  return { C, origin: [x0, y0], centroid: [sx / cnt, sy / cnt], edge: x0 < 0 || y0 < 0 || x0 + n > W || y0 + n > H, sky, max, clipPx };
}

// Bayer drizzle of registered CFA crops onto a grid `scale` times finer. Each frame {C, p, field} uses the
// lanczosWarp convention (output(x) = C(S(x + u(x)))): a raw pixel z lands at x with S(x + u(x)) = z, i.e. the
// inverse affine w = S^-1(z), then x = w - u(x) by two fixed-point steps. It is dropped into its own colour plane
// as a square of side pixfrac x scale output px, weighted by area overlap. Output px that no drop reached are
// filled by normalised convolution (Gaussian fillSigma of value and weight); empty = their fraction per plane.
export function bayerDrizzle(frames, n, { scale = 2, pixfrac = 0.6, pattern = 'RGGB', fillSigma = 1.5 } = {}) {
  return drizzleCore(frames, n, { scale, pixfrac, pattern, fillSigma }, [0, 1, 2], false);
}

// Luminance drizzle: the same placement, but every raw pixel ('all') or only the G sites ('green') goes into ONE
// plane, each times its frame's gains[ch] (colourGains: R and B scaled to G's level). On a nearly grey subject such
// as the moon every raw pixel is then a brightness sample: twice G's samples per frame, four times R's or B's.
export function lumDrizzle(frames, n, { scale = 2, pixfrac = 0.6, pattern = 'RGGB', fillSigma = 1.5, use = 'all' } = {}) {
  if (use !== 'all' && use !== 'green') throw new Error(`luminance use must be "all" or "green" (got ${use})`);
  const r = drizzleCore(frames, n, { scale, pixfrac, pattern, fillSigma }, use === 'all' ? [0, 0, 0] : [-1, 0, -1], true);
  return { N: r.N, plane: r.planes[0], empty: r.empty[0] };
}

// planeOf[ch]: the output plane of each colour's pixels (-1 = left out); withGains: multiply by the frame's gains[ch].
function drizzleCore(frames, n, { scale, pixfrac, pattern, fillSigma }, planeOf, withGains) {
  if (!(scale >= 1 && scale <= 4)) throw new Error(`drizzle scale must be in [1, 4] (got ${scale})`);
  if (!(pixfrac > 0 && pixfrac <= 1)) throw new Error(`pixfrac must be in (0, 1] (got ${pixfrac})`);
  const ph = cfaPhase(pattern), N = Math.round(n * scale), c0 = n / 2, side = pixfrac * scale, h = side / 2, area = side * side, nP = Math.max(...planeOf) + 1;
  const sum = Array.from({ length: nP }, () => new Float64Array(N * N)), wt = Array.from({ length: nP }, () => new Float64Array(N * N));
  const inv = (q, X, Y) => { const a = 1 + q[2], b = q[3], c = q[4], e = 1 + q[5], det = a * e - b * c, u0 = X - c0 - q[0], v0 = Y - c0 - q[1];
    return [c0 + (e * u0 - b * v0) / det, c0 + (-c * u0 + a * v0) / det]; };
  for (const { C, p, field, colour, gains } of frames) {
    const gn = withGains && gains ? gains : [1, 1, 1];
    for (let Y = 0; Y < n; Y++) for (let X = 0; X < n; X++) {
      const ch = ph(X, Y), pl = planeOf[ch]; if (pl < 0) continue;
      const v = C[Y * n + X] * gn[ch]; if (v !== v) continue;
      const q = colour?.[ch];
      // a colour pixel first goes where green would have seen it (its colour affine), then through the registration
      const [gx, gy] = q ? inv(q, X, Y) : [X, Y], [wx, wy] = inv(p, gx, gy);
      let x = wx, y = wy;
      if (field) { let [fu, fv] = fieldAt(field, wx, wy); x = wx - fu; y = wy - fv; [fu, fv] = fieldAt(field, x, y); x = wx - fu; y = wy - fv; }
      const xo = (x + 0.5) * scale - 0.5, yo = (y + 0.5) * scale - 0.5, xa = xo - h, xb = xo + h, ya = yo - h, yb = yo + h;
      const i0 = Math.max(0, Math.floor(xa + 0.5)), i1 = Math.min(N - 1, Math.floor(xb + 0.5)), j0 = Math.max(0, Math.floor(ya + 0.5)), j1 = Math.min(N - 1, Math.floor(yb + 0.5));
      const S = sum[pl], Wt = wt[pl];
      for (let j = j0; j <= j1; j++) { const oy = Math.min(yb, j + 0.5) - Math.max(ya, j - 0.5); if (oy <= 0) continue;
        for (let i = i0; i <= i1; i++) { const ox = Math.min(xb, i + 0.5) - Math.max(xa, i - 0.5); if (ox <= 0) continue; const w = ox * oy / area; S[j * N + i] += w * v; Wt[j * N + i] += w; } }
    }
  }
  const planes = [], empty = [];
  for (let ch = 0; ch < nP; ch++) {
    const o = new Float32Array(N * N), S = sum[ch], Wt = wt[ch]; let g = 0;
    for (let i = 0; i < N * N; i++) { if (Wt[i] > 1e-6) o[i] = S[i] / Wt[i]; else { o[i] = NaN; g++; } }
    if (g) { const bs = gaussBlur(Float32Array.from(S), N, N, fillSigma), bw = gaussBlur(Float32Array.from(Wt), N, N, fillSigma);
      for (let i = 0; i < N * N; i++) if (o[i] !== o[i]) o[i] = bw[i] > 1e-9 ? bs[i] / bw[i] : 0; }
    planes.push(o); empty.push(g / (N * N));
  }
  return { N, planes, empty };
}

// [gR, 1, gB] that bring R and B to G's level on the disc: the mean of each colour's own (sky-subtracted) sites
// where the interpolated G is above sky + 30 % of the disc's brightest, against G's mean there.
export function colourGains(C, n, pattern) {
  const ph = cfaPhase(pattern), G = cfaInterpolate(C, n, pattern, 1), s = [];
  for (let i = 0; i < G.length; i += 7) if (G[i] === G[i]) s.push(G[i]);
  s.sort((a, b) => a - b); const sky = s[Math.floor(s.length * 0.2)], thr = sky + 0.3 * (s[Math.floor(s.length * 0.9995)] - sky);
  const sum = [0, 0, 0], cnt = [0, 0, 0];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, v = C[i]; if (v !== v || !(G[i] > thr)) continue; const ch = ph(x, y); sum[ch] += v; cnt[ch]++; }
  if (cnt.some(k => !k) || sum.some(v => !(v > 0))) throw new Error('no lunar disc found for the colour gains');
  const m = sum.map((v, c) => v / cnt[c]);
  return [m[1] / m[0], 1, m[1] / m[2]];
}

// Colour from the Bayer drizzle, detail from the luminance drizzle. Each colour plane is first put on G's level
// (times gains[c]); its ratio to the same luminance made from the colour planes ('all': (R + 2G + B) / 4, 'green':
// G), both blurred by sigma, times L, then back on its own level. Below 1-3 % of L's brightest the colour fades to
// grey (a ratio of sky noise is meaningless).
export function lumCombine(planes, L, N, { gains = [1, 1, 1], use = 'all', sigma = 1.5 } = {}) {
  if (use !== 'all' && use !== 'green') throw new Error(`luminance use must be "all" or "green" (got ${use})`);
  const P = planes.map((X, c) => { const o = new Float32Array(N * N); for (let i = 0; i < o.length; i++) o[i] = X[i] * gains[c]; return o; });
  const Y = new Float32Array(N * N); for (let i = 0; i < Y.length; i++) Y[i] = use === 'all' ? (P[0][i] + 2 * P[1][i] + P[2][i]) / 4 : P[1][i];
  const bY = gaussBlur(Y, N, N, sigma), pk = pct(L, 0.9995, 7), t0 = 0.01 * pk, t1 = 0.03 * pk;
  return P.map((X, c) => { const bX = gaussBlur(X, N, N, sigma), o = new Float32Array(N * N);
    for (let i = 0; i < o.length; i++) { const w = Math.min(1, Math.max(0, (bY[i] - t0) / (t1 - t0))), r = w > 0 ? bX[i] / bY[i] : 1;
      o[i] = (w * r + (1 - w)) * L[i] / gains[c]; }
    return o; });
}

// Lateral chromatic aberration: a lens images red and blue slightly shifted and scaled against green, more so
// away from the optical axis (OM-1 II raws: R up to 0.7 px off G, scale -7e-4; DxO corrects it in its DNGs, a raw
// keeps it). Per frame, R and B (interpolated, each scaled by its own disc level) are aligned to G with affineLK:
// [pR, null, pB] in the lanczosWarp convention (output(x) = colour(S(x)) matches G). A colour further off than
// lens colour error can be (shift > maxShift px, linear term > maxLinear, or poor correlation) gets null.
export function colourAffines(C, n, pattern, limits) {
  return planeColourAffines([0, 1, 2].map(ch => cfaInterpolate(C, n, pattern, ch)), n, limits);
}
export function planeColourAffines(planes, n, { maxShift = 3, maxLinear = 5e-3, minCorr = 0.8 } = {}) {
  return colourOffsets(planes, n).map(a => {
    if (!a) return null; const p = a.p;
    const ok = p.every(Number.isFinite) && Math.hypot(p[0], p[1]) <= maxShift && p.slice(2).every(v => Math.abs(v) <= maxLinear) && a.corrAffine >= minCorr;
    return ok ? p : null; });
}

// One affine for outer(inner(x)), both in the lanczosWarp convention: a colour's shift and the frame's registration in
// a single resample.
export function composeAffine(outer, inner) {
  const [t0, t1, a, b, c, d] = outer, [s0, s1, e, f, g, h] = inner, A = 1 + a, D = 1 + d, E = 1 + e, H = 1 + h;
  return [A * s0 + b * s1 + t0, c * s0 + D * s1 + t1, A * E + b * g - 1, A * f + b * H, c * E + D * g, c * f + D * H - 1];
}

// affineLK of R and of B onto G of one image, each plane scaled by its 97th percentile (NaN read as 0):
// [{p, corrNone, corrAffine}, null, {...}]. Also the check of a finished stack's colour registration.
export function colourOffsets(planes, n) {
  const P = planes.map(X => { const s = []; for (let i = 0; i < X.length; i += 11) if (X[i] === X[i]) s.push(X[i]); s.sort((a, b) => a - b);
    const k = s[Math.floor(s.length * 0.97)] || 1, o = new Float32Array(X.length); for (let i = 0; i < X.length; i++) o[i] = X[i] === X[i] ? X[i] / k : 0; return o; });
  return [0, null, 2].map(ch => ch === null ? null : affineLK(P[1], P[ch], n));
}

// PixInsight's RAW module does not read OM System .ORI files (the base frames kept with Handheld High Res shots),
// which are ORF inside: they get a linked twin named raw_<k>.ORF in the work folder. null = open as it is.
export function rawLinkName(file, k) {
  return /\.ori$/i.test(file) ? `raw_${String(k).padStart(3, '0')}.ORF` : null;
}

// ---------- PixInsight phases ----------
// PixInsight only opens the frame (a DNG with "no-clip-highlights"; with cfa, a camera raw as its undebayered
// CFA mosaic; with debayer, that mosaic through Debayer VNG, pattern: for a raw that does not name its own) and saves it as Float32 XISF for Node; the crop's pixel loops took 15 s per 3 MP frame as PJSR.
export function luckyOpenCode({ input, output, hints, cfa = false, debayer = false, pattern = null }) {
  if (pattern != null) cfaPhase(pattern);
  const h = hints ?? (cfa || debayer ? 'raw cfa' : /\.dng$/i.test(input) ? 'no-clip-highlights' : '');
  const check = cfa || debayer
    ? `if (im.numberOfChannels !== 1) { w.forceClose(); throw new Error('need a camera raw (one CFA channel): ' + ${q(input)}); }
var pv = ${pattern != null ? q(String(pattern).toUpperCase()) : "w.mainView.propertyValue('PCL:CFASourcePattern')"}; if (pv === undefined || pv === null || String(pv) === '') { w.forceClose(); throw new Error('no CFA pattern in ' + ${q(input)}); }
res.pattern = String(pv);`
    : `if (im.numberOfChannels !== 3) { w.forceClose(); throw new Error('need an RGB image: ' + ${q(input)}); }`;
  return `
var a = ${h ? `ImageWindow.open(${q(input)}, '', ${q(h)})` : `ImageWindow.open(${q(input)})`};
if (!a || !a.length) throw new Error('could not open ' + ${q(input)});
for (var i = 1; i < a.length; i++) a[i].forceClose();
var w = a[0], im = w.mainView.image, res = { input: ${q(input)}, width: im.width, height: im.height, bits: im.bitsPerSample };
${check}${debayer ? `
var cp = { RGGB: Debayer.prototype.RGGB, BGGR: Debayer.prototype.BGGR, GBRG: Debayer.prototype.GBRG, GRBG: Debayer.prototype.GRBG }[res.pattern];
if (cp === undefined) { w.forceClose(); throw new Error('moon-stack does not know the pattern ' + res.pattern); }
var D = new Debayer; D.cfaPattern = cp; D.debayerMethod = Debayer.prototype.VNG; D.evaluateNoise = false; D.evaluateSignal = false;
var had = {}; ImageWindow.windows.forEach(function (o) { had[o.mainView.id] = 1; });
if (!D.executeOn(w.mainView)) { w.forceClose(); throw new Error('Debayer failed on ' + ${q(input)}); }
var rgb = ImageWindow.windows.filter(function (o) { return !had[o.mainView.id]; })[0]; w.forceClose();
if (!rgb) throw new Error('Debayer produced no window for ' + ${q(input)}); w = rgb;` : ''}
w.setSampleFormat(32, true);
var p = ${q(output)}; if (File.exists(p)) File.remove(p);
if (!w.saveAs(p, false, false, false, false)) { w.forceClose(); throw new Error('save failed: ' + p); }
w.forceClose();
JSON.stringify(res);`;
}

// linearNxt: NoiseXTerminator right after BXT (on the linear image, also in _linear.xisf); finalNxt: on the finished
// image before it is saved. 0 = off. The raw drizzle needs both (0.6 / 0.3): its sky noise is ~10x the DNG stack's.
export function luckyFinishCode({ input, outputBase, diameter, amount = 1, lheRadius = 128, lheAmount = 0.25, gamma = 1.5, linearNxt = 0, finalNxt = 0 }) {
  const d = num(diameter, 'diameter'), am = num(amount, 'amount'), lr = num(lheRadius, 'lheRadius'), la = num(lheAmount, 'lheAmount'), g = num(gamma, 'gamma');
  const ln = num(linearNxt, 'linearNxt'), fn = num(finalNxt, 'finalNxt');
  if (!(ln >= 0 && ln <= 1 && fn >= 0 && fn <= 1)) throw new Error('linearNxt and finalNxt must be in [0, 1]');
  if (!(d > 0)) throw new Error('diameter must be > 0');
  if (!(am > 0 && am <= 1)) throw new Error('amount must be in (0, 1]');
  const base = String(outputBase).replace(/\.(xisf|png)$/i, '');
  return `
function __save(w, p) { if (File.exists(p)) File.remove(p); if (!w.saveAs(p, false, false, false, false)) throw new Error('save failed: ' + p); }
function __pm(w, expr, id, mono) { var P = new PixelMath; P.expression = expr; P.useSingleExpression = true; P.createNewImage = true; P.newImageId = id; P.newImageWidth = 0; P.newImageHeight = 0;
  P.newImageColorSpace = mono ? PixelMath.prototype.Gray : PixelMath.prototype.SameAsTarget; P.newImageSampleFormat = PixelMath.prototype.f32; P.rescale = false; P.truncate = true; P.showNewImage = false;
  if (!P.executeOn(w.mainView, false)) throw new Error('PixelMath failed: ' + expr); return ImageWindow.windowById(id); }
['MLF_IN', 'MLF_TONE', 'MLF_MASK', 'MLF_LHE', 'MLF_OUT', 'MLF_PNG'].forEach(function (i) { var o = ImageWindow.windowById(i); if (!o.isNull) o.forceClose(); });
var a = ImageWindow.open(${q(input)}); if (!a || !a.length) throw new Error('could not open ' + ${q(input)}); for (var i = 1; i < a.length; i++) a[i].forceClose();
var w = a[0]; w.mainView.id = 'MLF_IN'; var res = {}, t0 = Date.now();
var B = new BlurXTerminator; ${bxtSettings('B', { lunarPlanetary: true, autoNonstellarPsf: false, nonstellarDiameter: d, sharpenNonstellar: am, sharpenStars: 0, adjustStarHalos: 0 })}
if (!B.executeOn(w.mainView, false)) throw new Error('BlurXTerminator failed');
${ln > 0 ? `var NL = new NoiseXTerminator; ${nxtSettings('NL', { denoise: ln })} if (!NL.executeOn(w.mainView, false)) throw new Error('NoiseXTerminator (linear) failed');` : ''}
res.bxtSec = (Date.now() - t0) / 1000; __save(w, ${q(base + '_linear.xisf')});
var im = w.mainView.image, n = im.width, H = im.height, N = n * H, C = [];
for (var c = 0; c < 3; c++) { var x = new Float32Array(N); im.getSamples(x, new Rect(0, 0, n, H), c); C.push(x); }
var L = new Float32Array(N); for (var c = 0; c < 3; c++) for (var i = 0; i < N; i++) L[i] += C[c][i] / 3;
var s = []; for (var i = 0; i < N; i += 7) s.push(L[i]); s.sort(function (p, q) { return p - q; }); var top0 = s[Math.floor(s.length * 0.9995)];
var sky = [], dm = [];
for (var c = 0; c < 3; c++) { var sv = [], dv = []; for (var i = 0; i < N; i += 5) { if (L[i] < 0.02 * top0) sv.push(C[c][i]); else if (L[i] > 0.3 * top0) dv.push(C[c][i]); }
  sv.sort(function (p, q) { return p - q; }); dv.sort(function (p, q) { return p - q; }); sky.push(sv[sv.length >> 1]); dm.push(dv[dv.length >> 1]); }
var k = [(dm[1] - sky[1]) / (dm[0] - sky[0]), 1, (dm[1] - sky[1]) / (dm[2] - sky[2])], mv = [];
for (var i = 0; i < N; i += 3) { var m = 0; for (var c = 0; c < 3; c++) m = Math.max(m, (C[c][i] - sky[c]) * k[c]); mv.push(m); }
mv.sort(function (p, q) { return p - q; }); var top = mv[Math.floor(mv.length * 0.9995)];
res.sky = sky; res.whiteBalance = k; res.top = top;
var toe = 0.002, ex = [];
for (var c = 0; c < 3; c++) ex.push('exp(ln(max(0.98*max(0, ($T[' + c + '] - ' + sky[c] + ')*' + k[c] + '/' + top + ' - ' + toe + ')/' + (1 - toe) + ', 1e-7))/' + ${g} + ')');
var P = new PixelMath; P.expression = ex[0]; P.expression1 = ex[1]; P.expression2 = ex[2]; P.useSingleExpression = false; P.createNewImage = true; P.newImageId = 'MLF_TONE'; P.newImageWidth = 0; P.newImageHeight = 0;
P.newImageColorSpace = PixelMath.prototype.SameAsTarget; P.newImageSampleFormat = PixelMath.prototype.f32; P.rescale = false; P.truncate = true; P.showNewImage = false;
if (!P.executeOn(w.mainView, false)) throw new Error('tone PixelMath failed');
var tw = ImageWindow.windowById('MLF_TONE'); w.forceClose();
var CT = new CurvesTransformation; CT.K = [[0, 0], [0.30, 0.27], [0.70, 0.74], [1, 1]]; CT.Kt = CurvesTransformation.prototype.AkimaSubsplines; CT.executeOn(tw.mainView, false);
${lr > 0 && la > 0 ? `
var mw = __pm(tw, 'iif(0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2] > 0.04, 1, 0)', 'MLF_MASK', true);
var CV = new Convolution; CV.mode = Convolution.prototype.Parametric; CV.sigma = 6; CV.shape = 2; CV.aspectRatio = 1; CV.rotationAngle = 0; CV.executeOn(mw.mainView, false);
var P2 = new PixelMath; P2.expression = 'min(1,max(0,($T-0.6)/0.35))'; P2.useSingleExpression = true; P2.createNewImage = false; P2.rescale = false; P2.truncate = true; P2.executeOn(mw.mainView, false);
var lw = __pm(tw, '$T', 'MLF_LHE', false);
var LH = new LocalHistogramEqualization; LH.radius = ${lr}; LH.histogramBins = LocalHistogramEqualization.prototype.Bit12; LH.slopeLimit = ${lr >= 128 ? 2.0 : 1.5}; LH.amount = ${la}; LH.circularKernel = true;
if (!LH.executeOn(lw.mainView, false)) throw new Error('LHE failed');
var ow = __pm(tw, 'MLF_TONE*(1-MLF_MASK) + MLF_LHE*MLF_MASK', 'MLF_OUT', false); mw.forceClose(); lw.forceClose(); tw.forceClose(); tw = ow;` : ''}
${fn > 0 ? `var NF = new NoiseXTerminator; ${nxtSettings('NF', { denoise: fn })} if (!NF.executeOn(tw.mainView, false)) throw new Error('NoiseXTerminator (final) failed');` : ''}
__save(tw, ${q(base + '.xisf')});
var G = new Float32Array(N); tw.mainView.image.getSamples(G, new Rect(0, 0, n, H), 1); var nw = 0; for (var i = 0; i < N; i++) if (G[i] > 0.98) nw++; res.nearWhitePct = 100 * nw / N;
var pw = __pm(tw, '$T', 'MLF_PNG', false); tw.forceClose(); pw.setSampleFormat(16, false);
var png = ${q(base + '.png')}, fi = new FileFormatInstance(new FileFormat('PNG', false, true)); if (File.exists(png)) File.remove(png);
if (!fi.create(png, '')) { pw.forceClose(); throw new Error('could not create ' + png); } fi.writeImage(pw.mainView.image); fi.close(); pw.forceClose();
res.xisf = ${q(base + '.xisf')}; res.png = ${q(base + '.png')}; res.linear = ${q(base + '_linear.xisf')}; res.sec = (Date.now() - t0) / 1000;
JSON.stringify(res);`;
}

function parseResult(r, what) {
  if (r?.status === 'error') throw new Error(`${what}: ${r.error?.message || r.message || JSON.stringify(r).slice(0, 400)}`);
  try { return JSON.parse(r?.outputs?.consoleOutput ?? r?.result); } catch { throw new Error(`${what}: unexpected output ${String(r?.outputs?.consoleOutput).slice(0, 400)}`); }
}

// ---------- the whole run ----------
export async function moonLucky(ctx, opts) {
  const { inputs, outDir, name = 'moon', top = 10, amount = 1, lheRadius = 128, lheAmount = 0.25, finish = true, linearNxt = 0, finalNxt = 0, drizzle = null, debayer = false, pattern = null, colourAlign = debayer, log = () => {} } = opts;
  let { size = 1800 } = opts;   // null: twice the disc of the first frame
  if (!inputs?.length) throw new Error('no input frames');
  if (size !== null && !(Number.isInteger(size) && size >= 256 && size % 2 === 0)) throw new Error(`size must be an even number >= 256 (got ${size})`);
  for (const f of inputs) if (!fs.existsSync(f)) throw new Error(`missing input ${f}`);
  if (drizzle) return moonLuckyDrizzle(ctx, { ...opts, name, top, size, amount, lheRadius, lheAmount, finish, linearNxt, finalNxt, log });
  const work = path.join(outDir, `${name}_work`); fs.mkdirSync(work, { recursive: true });
  const T0 = Date.now(), el = () => `${((Date.now() - T0) / 1000).toFixed(0)} s`;

  // 1. crops (PixInsight); a crop newer than its input is reused
  const frames = [];
  for (let k = 0; k < inputs.length; k++) {
    const input = inputs[k], out = path.join(work, `${debayer ? 'vng' : 'frame'}_${String(k + 1).padStart(3, '0')}.xisf`);
    let info = reusableCrop(out, input);
    if (info) { info = { ...info, reused: true }; size ??= info.size; }
    else {
      const o = await openFrame(ctx, { input, work, k: k + 1, debayer, pattern }), img = o.img; info = o.info;
      size ??= moonCropSize(planesOf(img), img.W, img.H);
      const c = cropOnDisc(planesOf(img), img.W, img.H, size);
      if (debayer) c.planes.forEach((X, ch) => { for (let i = 0; i < X.length; i++) X[i] -= c.sky[ch]; });   // the raw's black level
      writeXisf(out, size, size, 3, c.planes);
      Object.assign(info, { input, output: out, size, centroid: c.centroid, edge: c.edge, clipPx: c.clipPx });
      fs.writeFileSync(out + '.json', JSON.stringify(info));
      const clipped = Math.max(...c.clipPx) / (size * size);
      if (clipped > 0.001) log(`WARNING ${path.basename(input)}: ${(100 * clipped).toFixed(2)} % of the crop is at the channel maximum (clipped highlights)`);
    }
    frames.push({ ...info, file: out });
    log(`crop ${k + 1}/${inputs.length} ${path.basename(input)}${info.reused ? ' (reused)' : info.edge ? ' (padded: disc near the frame edge)' : ''} ${el()}`);
  }

  // 2. rank by limb sharpness (Node)
  for (const f of frames) { const img = readXisf(f.file); f.limb = limbSharpness(planesOf(img)[1], img.W, img.H); f.fwhm = f.limb.fwhm; }
  const ranked = frames.slice().sort((a, b) => a.fwhm - b.fwhm), sel = ranked.slice(0, Math.min(top, ranked.length));
  log(`limb FWHM ${ranked.map(f => f.fwhm.toFixed(2)).join(' ')} px; stacking the best ${sel.length} ${el()}`);

  // 3. affine alignment to the sharpest frame + Lanczos global stack (the reference for the local fields)
  // (colourAlign: on green alone, each colour's own shift onto green composed into that frame's warp)
  const level = P => colourAlign ? P[1] : lum(P);
  const warp = (f, P, F) => f.colour ? P.map((X, c) => lanczosWarp([X], n, f.colour[c] ? composeAffine(f.colour[c], f.affine) : f.affine, F)[0]) : lanczosWarp(P, n, f.affine, F);
  const ref = readXisf(sel[0].file), n = ref.W, refL = level(planesOf(ref)), G = [0, 1, 2].map(() => new Float32Array(n * n));
  for (const f of sel) {
    const img = f === sel[0] ? ref : readXisf(f.file);
    if (img.W !== n || img.H !== n) throw new Error(`${f.file}: crop size differs from ${sel[0].file}`);
    if (f === sel[0]) f.affine = [0, 0, 0, 0, 0, 0];
    else { const a = affineLK(refL, level(planesOf(img)), n); f.affine = a.p; f.rotationDeg = a.rotationDeg; f.corr = [a.corrNone, a.corrAffine]; }
    if (colourAlign) f.colour = planeColourAffines(planesOf(img), n);
    const Wp = warp(f, planesOf(img), null); for (let c = 0; c < 3; c++) for (let i = 0; i < n * n; i++) G[c][i] += Wp[c][i] / sel.length;
  }
  log(`global alignment done ${el()}`);
  if (colourAlign) logColour(sel, log);

  // 4. per-tile fields against the global stack, one composite Lanczos warp per frame, mean
  const GL = level(G), S = [0, 1, 2].map(() => new Float32Array(n * n));
  for (const f of sel) {
    const P = planesOf(readXisf(f.file)), F = shiftField(GL, level(warp(f, P, null)), n);
    f.field = { tiles: F.nValid, rejected: F.rejected, rms: F.rms, max: F.max };
    const Wp = warp(f, P, F); for (let c = 0; c < 3; c++) for (let i = 0; i < n * n; i++) S[c][i] += Wp[c][i] / sel.length;
  }
  const levelled = debayer ? levelStack(S) : null, stackLimb = limbSharpness(S[1], n, n), centred = centreOnDisc(levelled?.planes ?? S, n), stackPath = path.join(outDir, `${name}_stack.xisf`);
  writeXisf(stackPath, n, n, 3, centred.planes);
  const colourOffset = colourAlign ? stackColourOffset(centred.planes, n, 1, log, colourAlign) : undefined;
  log(`stack of ${sel.length}: limb FWHM ${stackLimb.fwhm.toFixed(2)} px (best frame ${sel[0].fwhm.toFixed(2)}) -> ${stackPath} ${el()}`);

  // 5. finish (PixInsight)
  let fin = null;
  if (finish) {
    const diameter = bxtDiameter(stackLimb.fwhm, log);
    fin = parseResult(await ctx.pjsr(luckyFinishCode({ input: stackPath, outputBase: path.join(outDir, `${name}_final`), diameter, amount, lheRadius, lheAmount, linearNxt, finalNxt })), 'finish');
    fin.diameter = diameter; log(`finish: BXT diameter ${diameter} amount ${amount} -> ${fin.png} ${el()}`);
  }
  const report = {
    frames: frames.map(f => ({ input: f.input, crop: f.file, fwhm: +f.fwhm.toFixed(3), w2080: +f.limb.w2080.toFixed(3), selected: sel.includes(f),
      affine: f.affine?.map(v => +v.toPrecision(4)), rotationDeg: f.rotationDeg, corr: f.corr, field: f.field, colour: colourReport(f) })),
    stack: { file: stackPath, frames: sel.length, fwhm: stackLimb.fwhm, w2080: stackLimb.w2080, colourOffset, level: levelled ? { gain: levelled.gain, pedestal: levelled.pedestal } : undefined, centredBy: [centred.dx, centred.dy], margins: centred.margins },
    finish: fin, seconds: (Date.now() - T0) / 1000,
  };
  fs.writeFileSync(path.join(outDir, `${name}_report.json`), JSON.stringify(report, null, 1));
  return report;
}

// One frame through PixInsight into Node: {img, info}. Raws go in under a name PixInsight reads (rawLinkName).
async function openFrame(ctx, { input, work, k, cfa = false, debayer = false, pattern = null }) {
  const link = cfa || debayer ? rawLinkName(input, k) : null, src = link ? path.join(work, link) : input, full = path.join(work, '_open.xisf');
  if (link) { fs.rmSync(src, { force: true }); fs.symlinkSync(path.resolve(input), src); }
  try { const info = parseResult(await ctx.pjsr(luckyOpenCode({ input: src, output: full, cfa, debayer, pattern })), `open ${path.basename(input)}`); return { info, img: readXisf(full) }; }
  finally { fs.rmSync(full, { force: true }); if (link) fs.rmSync(src, { force: true }); }
}

function logColour(sel, log) {
  const span = ch => { const d = sel.filter(f => f.colour?.[ch]).map(f => Math.hypot(f.colour[ch][0], f.colour[ch][1]));
    return d.length ? `${Math.min(...d).toFixed(2)}-${Math.max(...d).toFixed(2)} px` : 'none'; };
  log(`colour alignment to G (lens lateral colour error): R ${span(0)}, B ${span(2)}`);
  const off = sel.filter(f => !f.colour?.[0] || !f.colour?.[2]);
  if (off.length) log(`WARNING colour left unaligned (too far off G to be lens error) in ${off.map(f => path.basename(f.input)).join(', ')}`);
}
const colourReport = f => f.colour ? { R: f.colour[0]?.map(v => +v.toPrecision(4)) ?? null, B: f.colour[2]?.map(v => +v.toPrecision(4)) ?? null } : undefined;

// colour registration left in a stack, in camera px (a lateral colour fringe shows from ~0.2 px)
function stackColourOffset(planes, n, scale, log, aligned) {
  const co = colourOffsets(planes, n), [R, B] = [co[0], co[2]].map(a => a.p.slice(0, 2).map(v => +(v / scale).toFixed(3)));
  log(`stack colour offset to G: R ${R.join(', ')} B ${B.join(', ')} camera px${Math.max(Math.hypot(...R), Math.hypot(...B)) > 0.2 ? ` WARNING: a colour fringe may show at the limb${aligned ? '' : ' (--no-colour-align)'}` : ''}`);
  return { R, B };
}

// A few camera raws (CLI moon-stack): every one of them goes into the stack, cropped to twice the disc.
// BXT at 0.7: at 1:1 on two raws of 2026-12-20 full strength, right for ten frames, turned crater rims crunchy.
export function moonStack(ctx, { raws, ...opts }) {
  return moonLucky(ctx, { size: null, amount: 0.7, linearNxt: 0.6, finalNxt: 0.3, ...opts, inputs: raws, top: raws.length, debayer: true });
}

// Raw frames -> Bayer drizzle. Registration is the RGB path's (limb ranking, affine to the sharpest frame, tile fields
// against the global Lanczos stack), on bilinear-interpolated G; the drizzle then places the raw pixels themselves.
// The stack is scaled so G's p99.95 is 0.6 (the DNG stacks' level) plus a 0.001 pedestal; BXT runs at the stack's
// limb FWHM on its own grid and LHE at lheRadius x scale.
async function moonLuckyDrizzle(ctx, { inputs, outDir, name, top, size, amount, lheRadius, lheAmount, finish, linearNxt, finalNxt, drizzle, pixfrac = 0.6, colourAlign = true, rawScale = 1, luminance = null, lumPixfrac = pixfrac, log }) {
  const work = path.join(outDir, `${name}_work`); fs.mkdirSync(work, { recursive: true });
  const T0 = Date.now(), el = () => `${((Date.now() - T0) / 1000).toFixed(0)} s`, n = size, sc = drizzleScales({ drizzle, rawScale, lheRadius });

  // 1. raw CFA crops (PixInsight opens, Node crops); a crop newer than its input is reused with its sidecar
  const frames = [];
  for (let k = 0; k < inputs.length; k++) {
    const input = inputs[k], out = path.join(work, `cfa_${String(k + 1).padStart(3, '0')}.xisf`), meta = out + '.json';
    let info = reusableCrop(out, input);
    if (info) info = { ...info, reused: true };
    else {
      const { info: o, img } = await openFrame(ctx, { input, work, k: k + 1, cfa: true });
      const c = cropCfaOnDisc(img.data, img.W, img.H, n, o.pattern);
      writeXisf(out, n, n, 1, [c.C]);
      info = { input, pattern: o.pattern, width: img.W, height: img.H, origin: c.origin, centroid: c.centroid, edge: c.edge, sky: c.sky, clipPx: c.clipPx };
      fs.writeFileSync(meta, JSON.stringify(info));
      if (c.clipPx / (n * n) > 0.001) log(`WARNING ${path.basename(input)}: ${(100 * c.clipPx / (n * n)).toFixed(2)} % of the crop is at the frame maximum (clipped highlights)`);
    }
    frames.push({ ...info, input, file: out });
    log(`raw crop ${k + 1}/${inputs.length} ${path.basename(input)} ${info.pattern}${info.reused ? ' (reused)' : info.edge ? ' (disc near the frame edge)' : ''} ${el()}`);
  }
  const pattern = frames[0].pattern, odd = frames.filter(f => f.pattern !== pattern);
  if (odd.length) throw new Error(`frames differ in CFA pattern: ${pattern} vs ${odd.map(f => `${path.basename(f.input)} ${f.pattern}`).join(', ')}`);
  const load = f => { const C = readXisf(f.file).data, G = cfaInterpolate(C, n, pattern, 1); for (let i = 0; i < G.length; i++) if (G[i] !== G[i]) G[i] = 0; return { C, G }; };

  // 2. rank by limb sharpness of interpolated G (FWHM kept in sensor px, whatever the raw's own grid)
  for (const f of frames) { f.limb = limbSharpness(load(f).G, n, n, { scale: sc.rank }); f.fwhm = f.limb.fwhm / rawScale; }
  const ranked = frames.slice().sort((a, b) => a.fwhm - b.fwhm), sel = ranked.slice(0, Math.min(top, ranked.length));
  log(`limb FWHM (raw G, camera px) ${ranked.map(f => f.fwhm.toFixed(2)).join(' ')} px; drizzling the best ${sel.length} ${el()}`);

  // 3. affine to the sharpest + global Lanczos G stack, 4. tile fields against it
  const GM = new Float32Array(n * n);
  for (const f of sel) {
    Object.assign(f, load(f));
    f.colour = colourAlign ? colourAffines(f.C, n, pattern, { maxShift: sc.colourMaxShift }) : null;
    if (luminance) f.gains = colourGains(f.C, n, pattern);
    if (f === sel[0]) f.affine = [0, 0, 0, 0, 0, 0];
    else { const a = affineLK(sel[0].G, f.G, n); f.affine = a.p; f.rotationDeg = a.rotationDeg; f.corr = [a.corrNone, a.corrAffine]; }
    const [w] = lanczosWarp([f.G], n, f.affine, null); for (let i = 0; i < n * n; i++) GM[i] += w[i] / sel.length;
  }
  for (const f of sel) {
    const [w] = lanczosWarp([f.G], n, f.affine, null); f.F = shiftField(GM, w, n);
    f.field = { tiles: f.F.nValid, rejected: f.F.rejected, rms: f.F.rms, max: f.F.max };
  }
  log(`registered: field rms ${sel.map(f => f.field.rms.toFixed(2)).join(' ')} px ${el()}`);
  if (colourAlign) logColour(sel, log);

  // 5. drizzle, level, centre
  const dz = bayerDrizzle(sel.map(f => ({ C: f.C, p: f.affine, field: f.F, colour: f.colour })), n, { scale: drizzle, pixfrac, pattern });
  // 5b. luminance drizzle: detail from every raw pixel (or G alone), colour from the Bayer planes
  let lum = null;
  if (luminance) {
    const lz = lumDrizzle(sel.map(f => ({ C: f.C, p: f.affine, field: f.F, colour: f.colour, gains: f.gains })), n, { scale: drizzle, pixfrac: lumPixfrac, pattern, use: luminance });
    const gains = [0, 1, 2].map(c => sel.reduce((s, f) => s + f.gains[c], 0) / sel.length), fw = {};
    for (const [k, P] of [['R', dz.planes[0]], ['G', dz.planes[1]], ['B', dz.planes[2]], ['L', lz.plane]]) {
      try { fw[k] = +(limbSharpness(P, dz.N, dz.N, { scale: sc.stack }).fwhm / sc.stack).toFixed(3); } catch { fw[k] = null; } }
    log(`luminance drizzle (${luminance}) pixfrac ${lumPixfrac}: empty ${(100 * lz.empty).toFixed(2)} %, gains R ${gains[0].toFixed(3)} B ${gains[2].toFixed(3)}; limb FWHM R/G/B ${fw.R} / ${fw.G} / ${fw.B}, L ${fw.L} camera px ${el()}`);
    dz.planes = lumCombine(dz.planes, lz.plane, dz.N, { gains, use: luminance });
    lum = { use: luminance, pixfrac: lumPixfrac, empty: lz.empty, gains, fwhmCameraPx: fw };
  }
  for (const f of sel) { delete f.C; delete f.G; delete f.F; }
  const N = dz.N, { planes: levelled, gain, pedestal } = levelStack(dz.planes);
  const centred = centreOnDisc(levelled, N), stackPath = path.join(outDir, `${name}_stack.xisf`);
  writeXisf(stackPath, N, N, 3, centred.planes);
  const stackLimb = limbSharpness(centred.planes[1], N, N, { scale: sc.stack });
  const colourOffset = stackColourOffset(centred.planes, N, sc.stack, log, colourAlign);
  log(`drizzle x${drizzle} pixfrac ${pixfrac} of ${sel.length}: ${N} px, empty R/G/B ${dz.empty.map(v => (100 * v).toFixed(2) + ' %').join(' / ')}; limb FWHM ${(stackLimb.fwhm / sc.stack).toFixed(2)} camera px (${stackLimb.fwhm.toFixed(2)} on the grid; best frame ${sel[0].fwhm.toFixed(2)}) -> ${stackPath} ${el()}`);

  // 6. finish
  let fin = null;
  if (finish) {
    const diameter = bxtDiameter(stackLimb.fwhm, log);
    const lr = sc.lheRadius;
    fin = parseResult(await ctx.pjsr(luckyFinishCode({ input: stackPath, outputBase: path.join(outDir, `${name}_final`), diameter, amount, lheRadius: lr, lheAmount, linearNxt, finalNxt })), 'finish');
    fin.diameter = diameter; fin.lheRadius = lr; log(`finish: BXT diameter ${diameter} amount ${amount}, NXT ${linearNxt} / ${finalNxt}, LHE r${lr} -> ${fin.png} ${el()}`);
  }
  const report = {
    mode: 'bayer-drizzle', pattern, drizzle: { scale: drizzle, rawScale, pixfrac, size: N, empty: dz.empty, gain, pedestal, colourAlign, luminance: lum },
    frames: frames.map(f => ({ input: f.input, crop: f.file, origin: f.origin, fwhm: +f.fwhm.toFixed(3), w2080: +(f.limb.w2080 / rawScale).toFixed(3), selected: sel.includes(f),
      affine: f.affine?.map(v => +v.toPrecision(4)), rotationDeg: f.rotationDeg, corr: f.corr, field: f.field,
      colour: colourReport(f),
      gains: f.gains?.map(v => +v.toPrecision(4)) })),
    stack: { file: stackPath, frames: sel.length, fwhm: stackLimb.fwhm, fwhmCameraPx: stackLimb.fwhm / sc.stack, w2080: stackLimb.w2080, colourOffset, centredBy: [centred.dx, centred.dy], margins: centred.margins },
    finish: fin, seconds: (Date.now() - T0) / 1000,
  };
  fs.writeFileSync(path.join(outDir, `${name}_report.json`), JSON.stringify(report, null, 1));
  return report;
}
