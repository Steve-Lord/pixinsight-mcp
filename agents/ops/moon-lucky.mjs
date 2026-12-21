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
// CLI: scripts/astro-tools.mjs moon-lucky.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { readXisf, writeXisf } from './mosaic.mjs';
import { bxtSettings } from './rc-astro.mjs';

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
// outliers), then the edge spread function averaged over limb rays, each aligned on its own 50 % crossing
// (sky 18-30 px out, plateau 8-14 px in). Returns the line-spread FWHM and the 20-80 % width in px.
export function limbSharpness(G, W, H) {
  const sky = pct(G, 0.2, 11), pk = pct(G, 0.9995, 11), thr = sky + 0.15 * (pk - sky);
  let sx = 0, sy = 0, cnt = 0; for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (G[y * W + x] > thr) { sx += x; sy += y; cnt++; }
  if (!cnt) throw new Error('no lunar disc found');
  const gx0 = sx / cnt, gy0 = sy / cnt, rmax = Math.hypot(W, H), at = (x, y) => bilin(G, W, x, y), pts = [];
  for (let a = 0; a < 360; a++) {
    const ux = Math.cos(a * Math.PI / 180), uy = Math.sin(a * Math.PI / 180); let rc = -1, prev = at(gx0, gy0) > thr;
    for (let r = 1; r < rmax; r++) { const v = at(gx0 + ux * r, gy0 + uy * r); if (v !== v) break; const on = v > thr; if (prev && !on) rc = r; prev = on; }
    if (rc < 0) continue;
    let best = 0, re = -1; for (let r = rc - 6; r <= rc + 6; r += 0.25) { const d = at(gx0 + ux * (r - 1), gy0 + uy * (r - 1)) - at(gx0 + ux * (r + 1), gy0 + uy * (r + 1)); if (d > best) { best = d; re = r; } }
    if (re > 0) pts.push([gx0 + ux * re, gy0 + uy * re]);
  }
  if (pts.length < 20) throw new Error(`too few limb points (${pts.length})`);
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let best = null, bestIn = 0;
  for (let it = 0; it < 500; it++) {
    const c = circle3(pts[Math.floor(rnd() * pts.length)], pts[Math.floor(rnd() * pts.length)], pts[Math.floor(rnd() * pts.length)]);
    if (!c || c[2] > rmax) continue; let k = 0; for (const [x, y] of pts) if (Math.abs(Math.hypot(x - c[0], y - c[1]) - c[2]) < 1.5) k++;
    if (k > bestIn) { bestIn = k; best = c; } }
  let C = best, inl = pts;
  for (const tol of [1.5, 1.0, 1.0]) { inl = pts.filter(([x, y]) => Math.abs(Math.hypot(x - C[0], y - C[1]) - C[2]) < tol); C = kasa(inl); }
  // angular bins (1 deg about the fitted centre) holding a limb point; use rays whose +-3 deg are all limb
  const bins = new Uint8Array(360); for (const [x, y] of inl) bins[((Math.round(Math.atan2(y - C[1], x - C[0]) * 180 / Math.PI) % 360) + 360) % 360] = 1;
  const okAng = a => { for (let d = -3; d <= 3; d++) if (!bins[(((Math.round(a) + d) % 360) + 360) % 360]) return false; return true; };
  const stp = 0.25, half = 24, nb = Math.round(2 * half / stp) + 1, acc = new Float64Array(nb), accN = new Float64Array(nb), win = Math.min(40, C[2] / 3);
  let used = 0;
  for (let a = 0; a < 360; a += 0.5) {
    if (!okAng(a)) continue; const ux = Math.cos(a * Math.PI / 180), uy = Math.sin(a * Math.PI / 180), prof = [], rs = [];
    for (let r = C[2] - win; r <= C[2] + win; r += stp) { prof.push(at(C[0] + ux * r, C[1] + uy * r)); rs.push(r - C[2]); }
    const sv = [], pv = []; rs.forEach((r, i) => { if (r >= 18 && r <= 30) sv.push(prof[i]); if (r >= -14 && r <= -8) pv.push(prof[i]); });
    if (!sv.length || !pv.length || prof.some(v => v !== v)) continue;
    sv.sort((x, y) => x - y); pv.sort((x, y) => x - y); const s0 = sv[sv.length >> 1], p0 = pv[pv.length >> 1];
    if (!(p0 - s0 > 0.2 * (pk - sky))) continue;
    const e = prof.map(v => (v - s0) / (p0 - s0)); let c50 = NaN;
    for (let i = 1; i < e.length; i++) if (rs[i] > -12 && rs[i] < 12 && e[i - 1] >= 0.5 && e[i] < 0.5) { c50 = rs[i - 1] + (e[i - 1] - 0.5) / (e[i - 1] - e[i]) * stp; break; }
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

export function listInputs(dir, match = '\\.dng$') {
  const re = new RegExp(match, 'i'), out = fs.readdirSync(dir).filter(f => re.test(f)).sort().map(f => path.join(dir, f));
  if (!out.length) throw new Error(`no files in ${dir} match /${match}/`);
  return out;
}

// ---------- PixInsight phases ----------
// PixInsight only opens the frame (a DNG with "no-clip-highlights") and saves it as Float32 XISF for Node;
// the crop's pixel loops took 15 s per 3 MP frame as PJSR.
export function luckyOpenCode({ input, output, hints }) {
  const h = hints ?? (/\.dng$/i.test(input) ? 'no-clip-highlights' : '');
  return `
var a = ${h ? `ImageWindow.open(${q(input)}, '', ${q(h)})` : `ImageWindow.open(${q(input)})`};
if (!a || !a.length) throw new Error('could not open ' + ${q(input)});
for (var i = 1; i < a.length; i++) a[i].forceClose();
var w = a[0], im = w.mainView.image, res = { input: ${q(input)}, width: im.width, height: im.height, bits: im.bitsPerSample };
if (im.numberOfChannels !== 3) { w.forceClose(); throw new Error('need an RGB image: ' + ${q(input)}); }
w.setSampleFormat(32, true);
var p = ${q(output)}; if (File.exists(p)) File.remove(p);
if (!w.saveAs(p, false, false, false, false)) { w.forceClose(); throw new Error('save failed: ' + p); }
w.forceClose();
JSON.stringify(res);`;
}

export function luckyFinishCode({ input, outputBase, diameter, amount = 1, lheRadius = 128, lheAmount = 0.25, gamma = 1.5 }) {
  const d = num(diameter, 'diameter'), am = num(amount, 'amount'), lr = num(lheRadius, 'lheRadius'), la = num(lheAmount, 'lheAmount'), g = num(gamma, 'gamma');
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
export async function moonLucky(ctx, { inputs, outDir, name = 'moon', top = 10, size = 1800, amount = 1, lheRadius = 128, lheAmount = 0.25, finish = true, log = () => {} }) {
  if (!inputs?.length) throw new Error('no input frames');
  if (!(Number.isInteger(size) && size >= 256 && size % 2 === 0)) throw new Error(`size must be an even number >= 256 (got ${size})`);
  for (const f of inputs) if (!fs.existsSync(f)) throw new Error(`missing input ${f}`);
  const work = path.join(outDir, `${name}_work`); fs.mkdirSync(work, { recursive: true });
  const T0 = Date.now(), el = () => `${((Date.now() - T0) / 1000).toFixed(0)} s`;

  // 1. crops (PixInsight); a crop newer than its input is reused
  const frames = [];
  for (let k = 0; k < inputs.length; k++) {
    const input = inputs[k], out = path.join(work, `frame_${String(k + 1).padStart(3, '0')}.xisf`);
    let info;
    if (fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(input).mtimeMs) info = { input, output: out, reused: true };
    else {
      const full = path.join(work, '_open.xisf');
      info = parseResult(await ctx.pjsr(luckyOpenCode({ input, output: full })), `open ${path.basename(input)}`);
      const img = readXisf(full); fs.unlinkSync(full);
      const c = cropOnDisc(planesOf(img), img.W, img.H, size);
      writeXisf(out, size, size, 3, c.planes);
      Object.assign(info, { output: out, centroid: c.centroid, edge: c.edge, clipPx: c.clipPx });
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
  const ref = readXisf(sel[0].file), n = ref.W, refL = lum(planesOf(ref)), G = [0, 1, 2].map(() => new Float32Array(n * n));
  for (const f of sel) {
    const img = f === sel[0] ? ref : readXisf(f.file);
    if (img.W !== n || img.H !== n) throw new Error(`${f.file}: crop size differs from ${sel[0].file}`);
    if (f === sel[0]) f.affine = [0, 0, 0, 0, 0, 0];
    else { const a = affineLK(refL, lum(planesOf(img)), n); f.affine = a.p; f.rotationDeg = a.rotationDeg; f.corr = [a.corrNone, a.corrAffine]; }
    const Wp = lanczosWarp(planesOf(img), n, f.affine, null); for (let c = 0; c < 3; c++) for (let i = 0; i < n * n; i++) G[c][i] += Wp[c][i] / sel.length;
  }
  log(`global alignment done ${el()}`);

  // 4. per-tile fields against the global stack, one composite Lanczos warp per frame, mean
  const GL = lum(G), S = [0, 1, 2].map(() => new Float32Array(n * n));
  for (const f of sel) {
    const P = planesOf(readXisf(f.file)), F = shiftField(GL, lum(lanczosWarp(P, n, f.affine, null)), n);
    f.field = { tiles: F.nValid, rejected: F.rejected, rms: F.rms, max: F.max };
    const Wp = lanczosWarp(P, n, f.affine, F); for (let c = 0; c < 3; c++) for (let i = 0; i < n * n; i++) S[c][i] += Wp[c][i] / sel.length;
  }
  const stackLimb = limbSharpness(S[1], n, n), centred = centreOnDisc(S, n), stackPath = path.join(outDir, `${name}_stack.xisf`);
  writeXisf(stackPath, n, n, 3, centred.planes);
  log(`stack of ${sel.length}: limb FWHM ${stackLimb.fwhm.toFixed(2)} px (best frame ${sel[0].fwhm.toFixed(2)}) -> ${stackPath} ${el()}`);

  // 5. finish (PixInsight)
  let fin = null;
  if (finish) {
    const diameter = +stackLimb.fwhm.toFixed(2);
    fin = parseResult(await ctx.pjsr(luckyFinishCode({ input: stackPath, outputBase: path.join(outDir, `${name}_final`), diameter, amount, lheRadius, lheAmount })), 'finish');
    fin.diameter = diameter; log(`finish: BXT diameter ${diameter} amount ${amount} -> ${fin.png} ${el()}`);
  }
  const report = {
    frames: frames.map(f => ({ input: f.input, crop: f.file, fwhm: +f.fwhm.toFixed(3), w2080: +f.limb.w2080.toFixed(3), selected: sel.includes(f),
      affine: f.affine?.map(v => +v.toPrecision(4)), rotationDeg: f.rotationDeg, corr: f.corr, field: f.field })),
    stack: { file: stackPath, frames: sel.length, fwhm: stackLimb.fwhm, w2080: stackLimb.w2080, centredBy: [centred.dx, centred.dy], margins: centred.margins },
    finish: fin, seconds: (Date.now() - T0) / 1000,
  };
  fs.writeFileSync(path.join(outDir, `${name}_report.json`), JSON.stringify(report, null, 1));
  return report;
}
