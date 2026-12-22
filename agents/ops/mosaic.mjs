// ============================================================================
// Seestar mosaic-mode builder (validated on IC 1805, 125 x 30 s subs, 2026-11-25).
// PixInsight's own mosaic tools choke on hundreds of overlapping, rotated subs; this builds it directly:
//   1. debayer the raw subs (PixInsight Debayer, CFA from the header);
//   2. plate-solve each sub (ImageSolver, hint = header RA/DEC) and export a pixel->sky grid every 60 px;
//   3. reproject every sub onto one gnomonic (TAN) canvas, north up / east left: canvas->frame mapping is a
//      cubic polynomial fitted to the sub's grid, bilinear sampling;
//   4. sky: --match fits a sky plane per sub from the overlap consensus (removes only frame-to-frame
//      differences, so nebulosity filling whole frames survives); otherwise a per-sub offset (or --plane);
//   5. two-pass kappa-sigma clipped mean (clip only where >= 4 frames), plus a coverage map;
//   6. crop to a region of minimum coverage and re-solve in PixInsight.
// Node does the heavy lifting (steps 3-5) by reading/writing XISF directly; peak memory ~75 bytes per canvas px.
// CLI: node scripts/astro-tools.mjs mosaic ...
// ============================================================================
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { SEED_FN, scaleSeeds } from './solver-seed.mjs';

const rad = Math.PI / 180;

// ---------- XISF I/O (uncompressed Float32 only) ----------
export function readXisfHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {   // bytes 8-11 give the XML length: up to 4 MB in WBPP masters, which list every sub
    const start = Buffer.alloc(16); fs.readSync(fd, start, 0, 16, 0);
    const hb = Buffer.alloc(start.toString('latin1', 0, 8) === 'XISF0100' ? 16 + start.readUInt32LE(8) : 200000), n = fs.readSync(fd, hb, 0, hb.length, 0);
    return hb.subarray(0, n).toString('latin1');
  } finally { fs.closeSync(fd); }
}

export function parseXisfImage(header, file = 'xisf') {
  const tag = header.match(/<Image\b[^>]*>/);
  if (!tag) throw new Error(`${file}: no <Image> element`);
  const t = tag[0], attr = k => (t.match(new RegExp(`\\b${k}="([^"]*)"`)) || [])[1];
  const geo = (attr('geometry') || '').split(':').map(Number), loc = (attr('location') || '').split(':');
  if (geo.length < 3 || loc[0] !== 'attachment') throw new Error(`${file}: unsupported image layout`);
  if (attr('compression')) throw new Error(`${file}: compressed XISF is not supported (save uncompressed)`);
  const fmt = attr('sampleFormat');
  if (fmt !== 'Float32') throw new Error(`${file}: sample format ${fmt}, need Float32`);
  return { W: geo[0], H: geo[1], C: geo[2], offset: +loc[1], length: +loc[2] };
}

export function xisfKeywords(header) {
  const out = {};
  for (const m of header.matchAll(/<FITSKeyword\s+name="([^"]*)"\s+value="([^"]*)"\s+comment="([^"]*)"/g)) {
    if (!(m[1] in out)) out[m[1]] = m[2].replace(/^'\s*|\s*'$/g, '').trim();
  }
  return out;
}

export function readXisf(file) {
  const g = parseXisfImage(readXisfHeader(file), file);
  const fd = fs.openSync(file, 'r'), b = Buffer.alloc(g.length); fs.readSync(fd, b, 0, g.length, g.offset); fs.closeSync(fd);
  return { W: g.W, H: g.H, C: g.C, data: new Float32Array(b.buffer, b.byteOffset, g.length / 4) };
}

export function writeXisf(file, w, h, c, planes, extraXml = '') {
  const len = w * h * c * 4; let off = 4096;
  const xml = () => `<?xml version="1.0" encoding="UTF-8"?><xisf version="1.0" xmlns="http://www.pixinsight.com/xisf"><Image geometry="${w}:${h}:${c}" sampleFormat="Float32" bounds="0:1" colorSpace="${c === 3 ? 'RGB' : 'Gray'}" location="attachment:${off}:${len}">${extraXml}</Image></xisf>`;
  while (16 + Buffer.byteLength(xml()) > off) off += 4096;
  const head = Buffer.alloc(off); head.write('XISF0100', 0, 'latin1'); const x = Buffer.from(xml()); head.writeUInt32LE(x.length, 8); x.copy(head, 16);
  const fd = fs.openSync(file, 'w'); fs.writeSync(fd, head); for (const p of planes) fs.writeSync(fd, Buffer.from(p.buffer, p.byteOffset, p.byteLength)); fs.closeSync(fd);
}

// ---------- small linear algebra ----------
export function solveLinear(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) { let m = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[m][i])) m = k; [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
    for (let k = i + 1; k < n; k++) { const t = A[k][i] / A[i][i]; for (let j = i; j < n; j++) A[k][j] -= t * A[i][j]; b[k] -= t * b[i]; } }
  const x = new Array(n).fill(0); for (let i = n - 1; i >= 0; i--) { let t = b[i]; for (let j = i + 1; j < n; j++) t -= A[i][j] * x[j]; x[i] = t / A[i][i]; } return x;
}
const terms = (p, q) => [1, p, q, p * p, p * q, q * q, p * p * p, p * p * q, p * q * q, q * q * q];

// ---------- frames + canvas ----------
// frames: [{ name, file, grid: [[x, y, ra, dec], ...] }]
export function planCanvas(frames, scale, pad = 16) {
  const s = scale / 3600 * rad;
  let X = 0, Y = 0, Z = 0;
  for (const f of frames) for (const [, , a, d] of f.grid) { X += Math.cos(d * rad) * Math.cos(a * rad); Y += Math.cos(d * rad) * Math.sin(a * rad); Z += Math.sin(d * rad); }
  let a0 = Math.atan2(Y, X); const d0 = Math.atan2(Z, Math.hypot(X, Y)); if (a0 < 0) a0 += 2 * Math.PI;
  const tan = (a, d) => { a *= rad; d *= rad; const da = a - a0, cc = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(da);
    return [Math.cos(d) * Math.sin(da) / cc, (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(da)) / cc]; };
  let umin = 1e9, umax = -1e9, vmin = 1e9, vmax = -1e9;
  const uv = frames.map(f => f.grid.map(([x, y, a, d]) => { const [xi, et] = tan(a, d); const u = -xi / s, v = -et / s; umin = Math.min(umin, u); umax = Math.max(umax, u); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); return [u, v, x, y]; }));
  const W = Math.ceil(umax - umin) + 2 * pad, H = Math.ceil(vmax - vmin) + 2 * pad;
  return { scale, a0, d0, ra0: a0 / rad, dec0: d0 / rad, W, H, N: W * H, ox: pad - umin, oy: pad - vmin, uv };
}

// Fit each frame's canvas(px) -> frame(px) cubic; sets f.cx, f.cy, f.cu, f.cv, f.S, f.rms, f.box.
export function fitFrameMaps(frames, canvas) {
  frames.forEach((f, fi) => {
    const pts = canvas.uv[fi].map(([u, v, x, y]) => [u + canvas.ox, v + canvas.oy, x, y]);
    let cu = 0, cv = 0; for (const p of pts) { cu += p[0]; cv += p[1]; } cu /= pts.length; cv /= pts.length; const S = 2000;
    const fit = k => { const A = Array.from({ length: 10 }, () => new Array(10).fill(0)), b = new Array(10).fill(0);
      for (const p of pts) { const t = terms((p[0] - cu) / S, (p[1] - cv) / S); for (let i = 0; i < 10; i++) { b[i] += t[i] * p[k]; for (let j = 0; j < 10; j++) A[i][j] += t[i] * t[j]; } } return solveLinear(A, b); };
    f.cx = fit(2); f.cy = fit(3); f.cu = cu; f.cv = cv; f.S = S;
    let ss = 0; for (const p of pts) { const t = terms((p[0] - cu) / S, (p[1] - cv) / S); let x = 0, y = 0; for (let i = 0; i < 10; i++) { x += f.cx[i] * t[i]; y += f.cy[i] * t[i]; } ss += (x - p[2]) ** 2 + (y - p[3]) ** 2; }
    f.rms = Math.sqrt(ss / pts.length);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    f.box = [Math.max(0, Math.floor(x0)), Math.min(canvas.W - 1, Math.ceil(x1)), Math.max(0, Math.floor(y0)), Math.min(canvas.H - 1, Math.ceil(y1))];
  });
}

// ---------- per-frame background (offset, or plane in frame px) ----------
export function frameBackground(img, plane = false) {
  const B = 128, out = [];
  for (let ch = 0; ch < 3; ch++) { const v = img.data.subarray(ch * img.W * img.H, (ch + 1) * img.W * img.H), blocks = [];
    for (let by = 0; by + B <= img.H; by += B) for (let bx = 0; bx + B <= img.W; bx += B) { const smp = []; for (let y = by; y < by + B; y += 4) for (let x = bx; x < bx + B; x += 4) smp.push(v[y * img.W + x]); smp.sort((p, q) => p - q); blocks.push([bx + B / 2, by + B / 2, smp[smp.length >> 1]]); }
    let keep = blocks, coef;
    for (let it = 0; it < 4; it++) {
      if (!plane) { const m = keep.map(b => b[2]).sort((p, q) => p - q); coef = [m[m.length >> 1], 0, 0]; }
      else { const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]; for (const [x, y, z] of keep) { const t = [1, x / 1000, y / 1000]; for (let i = 0; i < 3; i++) { b[i] += t[i] * z; for (let j = 0; j < 3; j++) A[i][j] += t[i] * t[j]; } } const c = solveLinear(A, b); coef = [c[0], c[1] / 1000, c[2] / 1000]; }
      const r = blocks.map(b => b[2] - (coef[0] + coef[1] * b[0] + coef[2] * b[1])), rs = keep.map(b => Math.abs(b[2] - (coef[0] + coef[1] * b[0] + coef[2] * b[1]))).sort((p, q) => p - q), sd = 1.4826 * rs[rs.length >> 1];
      keep = blocks.filter((b, i) => Math.abs(r[i]) < 2.5 * sd + 1e-6); }
    out.push(coef); }
  return out;
}

// ---------- overlap-consensus sky planes (canvas coords) ----------
function sampleBlocks(f, img, MB, margin) {
  const out = new Map(), FW = img.W, FH = img.H, NN = FW * FH, d = img.data;
  const map = (x, y) => { const p = (x - f.cu) / f.S, q = (y - f.cv) / f.S, t = terms(p, q); let fx = 0, fy = 0; for (let i = 0; i < 10; i++) { fx += f.cx[i] * t[i]; fy += f.cy[i] * t[i]; } return [fx, fy]; };
  const ins = ([fx, fy]) => fx >= margin && fy >= margin && fx <= FW - 2 - margin && fy <= FH - 2 - margin;
  for (let by = Math.floor(f.box[2] / MB); by * MB <= f.box[3]; by++) for (let bx = Math.floor(f.box[0] / MB); bx * MB <= f.box[1]; bx++) {
    const x0 = bx * MB, y0 = by * MB; if (![[x0, y0], [x0 + MB, y0], [x0, y0 + MB], [x0 + MB, y0 + MB]].every(([x, y]) => ins(map(x, y)))) continue;
    const s = [[], [], []]; for (let y = y0 + 2; y < y0 + MB; y += 4) for (let x = x0 + 2; x < x0 + MB; x += 4) { const [fx, fy] = map(x, y), ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, k = iy * FW + ix;
      for (let ch = 0; ch < 3; ch++) { const b = ch * NN; s[ch].push((1 - ay) * ((1 - ax) * d[b + k] + ax * d[b + k + 1]) + ay * ((1 - ax) * d[b + k + FW] + ax * d[b + k + FW + 1])); } }
    out.set(by * 100000 + bx, s.map(a => { a.sort((p, q) => p - q); return a[a.length >> 1]; })); }
  return out;
}

// Returns Map name -> [[a, b, c] x 3 channels] with sky = a + b*x + c*y in canvas px, plus the residual scatter.
export function matchSkyPlanes(frames, canvas, { margin = 12, blockSize = 64, iterations = 15, readImage = f => readXisf(f.file), log = () => {} } = {}) {
  const MB = blockSize, W = canvas.W, H = canvas.H;
  const t1 = Date.now(); const blocks = frames.map(f => sampleBlocks(f, readImage(f), MB, margin));
  log(`block sampling ${((Date.now() - t1) / 1000).toFixed(0)} s`);
  const P = frames.map(() => [[0, 0, 0], [0, 0, 0], [0, 0, 0]]), cx0 = W / 2, cy0 = H / 2, SC = 1000;
  const pv = (c, bx, by) => c[0] + c[1] * ((bx * MB + MB / 2 - cx0) / SC) + c[2] * ((by * MB + MB / 2 - cy0) / SC);
  const keys = new Set(); blocks.forEach(b => b.forEach((v, k) => keys.add(k)));
  for (let it = 0; it < iterations; it++) {
    for (let ch = 0; ch < 3; ch++) {
      const cons = new Map(); for (const k of keys) { const vals = []; blocks.forEach((bl, i) => { const v = bl.get(k); if (v) vals.push(v[ch] - pv(P[i][ch], k % 100000, Math.floor(k / 100000))); }); if (vals.length >= 2) { vals.sort((p, q) => p - q); cons.set(k, vals[vals.length >> 1]); } }
      blocks.forEach((bl, i) => { const pts = []; bl.forEach((v, k) => { const c = cons.get(k); if (c !== undefined) pts.push([(k % 100000 * MB + MB / 2 - cx0) / SC, (Math.floor(k / 100000) * MB + MB / 2 - cy0) / SC, v[ch] - c]); });
        if (pts.length < 6) return; let keep = pts, c;
        for (let r = 0; r < 3; r++) { const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]; for (const [x, y, z] of keep) { const t = [1, x, y]; for (let a = 0; a < 3; a++) { b[a] += t[a] * z; for (let e = 0; e < 3; e++) A[a][e] += t[a] * t[e]; } }
          c = solveLinear(A, b); const res = pts.map(([x, y, z]) => Math.abs(z - c[0] - c[1] * x - c[2] * y)), sd = 1.4826 * [...res].sort((p, q) => p - q)[res.length >> 1]; keep = pts.filter((p, j) => res[j] <= 3 * sd + 1e-7); if (keep.length < 6) keep = pts; }
        P[i][ch] = c; });
      const m = [0, 1, 2].map(j => P.reduce((a, p) => a + p[ch][j], 0) / P.length); P.forEach(p => { for (let j = 0; j < 3; j++) p[ch][j] -= m[j]; });
    }
  }
  const scatter = [[], [], []]; for (let ch = 0; ch < 3; ch++) for (const k of keys) { const vals = []; blocks.forEach((bl, i) => { const v = bl.get(k); if (v) vals.push(v[ch] - pv(P[i][ch], k % 100000, Math.floor(k / 100000))); }); if (vals.length >= 3) { vals.sort((p, q) => p - q); const md = vals[vals.length >> 1]; scatter[ch].push(1.4826 * vals.map(v => Math.abs(v - md)).sort((p, q) => p - q)[vals.length >> 1]); } }
  const medScatter = scatter.map(a => a.sort((p, q) => p - q)[a.length >> 1]);
  log(`match done ${((Date.now() - t1) / 1000).toFixed(0)} s; median block scatter between frames ${medScatter.map(v => (v * 65535).toFixed(1) + ' ADU16').join(' / ')}`);
  const planes = new Map(); frames.forEach((f, i) => planes.set(f.name, P[i].map(c => [c[0] - c[1] * cx0 / SC - c[2] * cy0 / SC, c[1] / SC, c[2] / SC])));
  return { planes, scatter: medScatter };
}

// ---------- integration: two-pass kappa-sigma clipped mean ----------
export function integrate(frames, canvas, { kappa = 3, margin = 12, match = null, plane = false, readImage = f => readXisf(f.file), log = () => {} } = {}) {
  const W = canvas.W, N = canvas.N;
  const sum = [0, 1, 2].map(() => new Float64Array(N)), sq = [0, 1, 2].map(() => new Float64Array(N)), cnt = new Uint16Array(N);
  const bgs = new Map(), skyAll = [[], [], []];
  const each = (f, img, bg, fn) => { const [x0, x1, y0, y1] = f.box, FW = img.W, FH = img.H, NN = FW * FH, d = img.data;
    for (let y = y0; y <= y1; y++) { const q = (y - f.cv) / f.S;
      for (let x = x0; x <= x1; x++) { const p = (x - f.cu) / f.S, t = [1, p, q, p * p, p * q, q * q, p * p * p, p * p * q, p * q * q, q * q * q];
        let fx = 0, fy = 0; for (let i = 0; i < 10; i++) { fx += f.cx[i] * t[i]; fy += f.cy[i] * t[i]; }
        if (fx < margin || fy < margin || fx > FW - 1 - margin || fy > FH - 1 - margin) continue;
        const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, k = iy * FW + ix, o = y * W + x;
        for (let ch = 0; ch < 3; ch++) { const b = ch * NN, c = bg[ch], v = (1 - ay) * ((1 - ax) * d[b + k] + ax * d[b + k + 1]) + ay * ((1 - ax) * d[b + k + FW] + ax * d[b + k + FW + 1]) - (match ? c[0] + c[1] * x + c[2] * y : c[0] + c[1] * fx + c[2] * fy);
          fn(o, ch, v); } } } };
  const t0 = Date.now();
  for (const f of frames) { const img = readImage(f); const bg = match ? match.get(f.name) : frameBackground(img, plane); bgs.set(f.name, bg); bg.forEach((c, ch) => skyAll[ch].push(match ? 0 : c[0] + c[1] * img.W / 2 + c[2] * img.H / 2));
    each(f, img, bg, (o, ch, v) => { sum[ch][o] += v; sq[ch][o] += v * v; if (ch === 0) cnt[o]++; }); }
  log(`pass 1 ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const mean = [0, 1, 2].map(ch => { const m = new Float32Array(N), sd = new Float32Array(N); for (let o = 0; o < N; o++) { const n = cnt[o]; if (!n) continue; m[o] = sum[ch][o] / n; sd[o] = n > 1 ? Math.sqrt(Math.max(0, sq[ch][o] / n - m[o] * m[o]) * n / (n - 1)) : 0; } return { m, sd }; });
  // reuse the pass-1 buffers for pass 2 (keeps peak memory down). No clipping where S ~ 0 (identical
  // values, e.g. noise-free data): float rounding would otherwise reject every frame and leave a hole.
  const sum2 = sum, cnt2 = [0, 1, 2].map(() => new Uint16Array(N)); sum2.forEach(a => a.fill(0)); sq.length = 0;
  for (const f of frames) { const img = readImage(f); const bg = bgs.get(f.name);
    each(f, img, bg, (o, ch, v) => { const n = cnt[o], M = mean[ch].m[o], S = mean[ch].sd[o]; if (n >= 4 && S > 1e-6 && Math.abs(v - M) > kappa * S) return; sum2[ch][o] += v; cnt2[ch][o]++; }); }
  log(`pass 2 ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const sky = skyAll.map(a => a.sort((p, q) => p - q)[a.length >> 1]);
  const planes = [0, 1, 2].map(ch => { const p = new Float32Array(N); for (let o = 0; o < N; o++) { const n = cnt2[ch][o]; p[o] = n ? Math.min(1, Math.max(0, sum2[ch][o] / n + sky[ch])) : 0; } return p; });
  let maxCount = 0; for (let o = 0; o < N; o++) if (cnt[o] > maxCount) maxCount = cnt[o];
  return { planes, count: cnt, maxCount, sky };
}

// ---------- crop box: largest rectangle whose every pixel has >= minCount frames ----------
// Works on cells (cell x cell px, a cell is good when its minimum sampled count >= minCount), then
// the classic largest-rectangle-in-histogram scan, O(rows * cols).
export function autoCropBox(count, W, H, minCount, cell = 32) {
  const cols = Math.floor(W / cell), rows = Math.floor(H / cell), good = new Uint8Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let ok = true;
    for (let y = r * cell; y < (r + 1) * cell && ok; y += 4) for (let x = c * cell; x < (c + 1) * cell; x += 4) if (count[y * W + x] < minCount) { ok = false; break; }
    good[r * cols + c] = ok ? 1 : 0;
  }
  const h = new Int32Array(cols); let best = null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) h[c] = good[r * cols + c] ? h[c] + 1 : 0;
    const st = [];
    for (let c = 0; c <= cols; c++) {
      const cur = c < cols ? h[c] : 0;
      while (st.length && h[st[st.length - 1]] >= cur) {
        const top = st.pop(), height = h[top], left = st.length ? st[st.length - 1] + 1 : 0, width = c - left;
        if (height > 0 && (!best || height * width > best.area)) best = { area: height * width, c0: left, c1: c - 1, r0: r - height + 1, r1: r };
      }
      st.push(c);
    }
  }
  if (!best) return null;
  return { x0: best.c0 * cell, x1: (best.c1 + 1) * cell, y0: best.r0 * cell, y1: (best.r1 + 1) * cell };
}

// ---------- PNG previews ----------
function crc32(b) { let c, crc = ~0; for (let n = 0; n < b.length; n++) { c = (crc ^ b[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function pngFile(file, w, h, depth, raw) {
  const chk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = depth; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chk('IHDR', ih), chk('IDAT', zlib.deflateSync(raw)), chk('IEND', Buffer.alloc(0))]));
}
export function writePng(file, w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  pngFile(file, w, h, 8, raw);
}
const even = (v) => { const f = Math.floor(v), r = v - f; return r > 0.5 || (r === 0.5 && f % 2) ? f + 1 : f; };
/** 16 bits per channel, from three planes of 0..1, rounded as PixInsight does (single precision, halves to even). */
export function writePng16(file, w, h, ch) {
  const row = w * 6 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw.writeUInt16BE(even(Math.fround(65535 * Math.max(0, Math.min(1, ch[c][y * w + x])))), y * row + 1 + x * 6 + c * 2);
  pngFile(file, w, h, 16, raw);
}

function writePreviews(base, planes, count, maxCount, W, H) {
  const N = W * H;
  const st = planes.map(v => { const smp = []; for (let o = 0; o < N; o += 41) if (count[o] > 3) smp.push(v[o]); smp.sort((p, q) => p - q); const m = smp[smp.length >> 1]; const dv = smp.map(x => Math.abs(x - m)).sort((p, q) => p - q); const mad = 1.4826 * dv[dv.length >> 1];
    const cl = Math.max(0, m - 2.8 * mad), mm = (m - cl) / (1 - cl), t = 0.2; return { cl, mt: (mm * (t - 1)) / ((2 * t - 1) * mm - t) }; });
  const SS = 6, pw = W / SS | 0, ph = H / SS | 0, px = Buffer.alloc(pw * ph * 3), pc = Buffer.alloc(pw * ph * 3);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) { const o = (y * SS + 3) * W + x * SS + 3;
    for (let ch = 0; ch < 3; ch++) { let a = 0; for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) a += planes[ch][(y * SS + dy) * W + x * SS + dx]; a /= SS * SS; const { cl, mt } = st[ch]; let z = Math.min(1, Math.max(0, (a - cl) / (1 - cl))); z = ((mt - 1) * z) / ((2 * mt - 1) * z - mt); px[(y * pw + x) * 3 + ch] = Math.round(255 * z); }
    pc.fill(Math.round(255 * count[o] / maxCount), (y * pw + x) * 3, (y * pw + x) * 3 + 3); }
  writePng(base + '_stf.png', pw, ph, px); writePng(base + '_coverage.png', pw, ph, pc);
}

// ---------- frame list from a grids directory ----------
export function loadFrames(gridsDir, subsDir) {
  return fs.readdirSync(gridsDir).filter(f => f.endsWith('.json')).sort().map(f => {
    const name = f.replace(/\.json$/, '');
    return { name, file: path.join(subsDir, name + '.xisf'), ...JSON.parse(fs.readFileSync(path.join(gridsDir, f), 'utf8')) };
  });
}

// Steps 3-5. Writes <out>.xisf, <out>_coverage.xisf (count / maxCount), <out>.json, <out>_stf.png, <out>_coverage.png.
export function buildMosaic({ gridsDir, subsDir, out, scale = 2.5, kappa = 3, margin = 12, match = true, plane = false, log = () => {} }) {
  const frames = loadFrames(gridsDir, subsDir);
  if (frames.length < 2) throw new Error(`need at least 2 solved frames in ${gridsDir} (found ${frames.length})`);
  for (const f of frames) if (!fs.existsSync(f.file)) throw new Error(`grid ${f.name}.json has no matching sub ${f.file}`);
  log(`${frames.length} solved frames`);
  const canvas = planCanvas(frames, scale);
  log(`canvas ${canvas.W}x${canvas.H} at ${scale}"/px (${(canvas.W * scale / 3600).toFixed(2)} x ${(canvas.H * scale / 3600).toFixed(2)} deg), centre RA ${canvas.ra0.toFixed(4)} Dec ${canvas.dec0.toFixed(4)}`);
  fitFrameMaps(frames, canvas);
  const rms = frames.map(f => f.rms);
  log(`fit rms px: max ${Math.max(...rms).toFixed(3)} median ${[...rms].sort((a, b) => a - b)[rms.length >> 1].toFixed(3)}`);
  const m = match ? matchSkyPlanes(frames, canvas, { margin, log }) : null;
  const r = integrate(frames, canvas, { kappa, margin, match: m?.planes, plane, log });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const prop = `<Property id="Mosaic:Projection" type="String" value="TAN centre ${canvas.ra0.toFixed(6)} ${canvas.dec0.toFixed(6)} at px ${canvas.ox.toFixed(2)} ${canvas.oy.toFixed(2)} scale ${scale} arcsec/px north up east left"/>`;
  writeXisf(out + '.xisf', canvas.W, canvas.H, 3, r.planes, prop);
  const cov = new Float32Array(canvas.N); for (let o = 0; o < canvas.N; o++) cov[o] = r.count[o] / r.maxCount;
  writeXisf(out + '_coverage.xisf', canvas.W, canvas.H, 1, [cov]);
  const hist = {}; for (let o = 0; o < canvas.N; o += 7) { const k = Math.min(40, r.count[o]); hist[k] = (hist[k] || 0) + 1; }
  const meta = { W: canvas.W, H: canvas.H, scale, ra0: canvas.ra0, dec0: canvas.dec0, crpix: [canvas.ox, canvas.oy], sky: r.sky, maxCount: r.maxCount, frames: frames.length,
    kappa, plane, match: !!match, matchScatter: m?.scatter, rms: rms.map(v => +v.toFixed(3)), coverageHist: hist, subs: frames.map(f => f.file) };
  fs.writeFileSync(out + '.json', JSON.stringify(meta, null, 1));
  writePreviews(out, r.planes, r.count, r.maxCount, canvas.W, canvas.H);
  return { ...meta, count: r.count, xisf: out + '.xisf' };
}

// ---------- PixInsight phases ----------
const q = s => JSON.stringify(String(s));

export function debayerCode({ files, outDir, cfa = 'Auto' }) {
  if (!/^(Auto|[RGB]{4})$/.test(cfa)) throw new Error('cfa must be Auto or a Bayer pattern such as RGGB');
  return `var DB = new Debayer; DB.cfaPattern = Debayer.prototype.${cfa}; DB.demosaicingMethod = Debayer.prototype.VNG;
  DB.targetItems = ${JSON.stringify(files.map(f => [true, f]))};
  DB.inputHints = "fits-keywords normalize only-first-image raw cfa use-roworder-keywords signed-is-physical";
  DB.outputRGBImages = true; DB.outputSeparateChannels = false; DB.evaluateNoise = true; DB.evaluateSignal = false;
  DB.outputDirectory = ${q(String(outDir).replace(/\/+$/, ''))}; DB.outputExtension = ".xisf"; DB.outputPostfix = "_d";
  DB.overwriteExistingFiles = true; DB.onError = Debayer.prototype.OnError_Continue; DB.useFileThreads = true; DB.noGUIMessages = true;
  DB.executeGlobal(); 'debayer done';`;
}

// Solve one sub; on success write its pixel->sky grid (every `step` px) to `out`.
// ra/dec/scale may be null: the solve is then blind (Gaia astrometric index required, see solver-seed.mjs).
export function solveGridCode({ file, out, ra = null, dec = null, scale = null, step = 60 }) {
  const hint = v => (v == null || !Number.isFinite(+v) ? 'null' : String(+v));
  return `${SEED_FN}var a = ImageWindow.open(${q(file)}); var w = a[0]; for (var i = 1; i < a.length; i++) a[i].forceClose();
  var seeds = ${JSON.stringify(scaleSeeds(+scale || 0, [1.03, 0.97, 1.06, 0.94]))}, err = '';
  for (var k = 0; k < seeds.length && !w.hasAstrometricSolution; k++) { var P = new ImageSolver;
    try { P.initialize(w); __seedSolver(P, ${hint(ra)}, ${hint(dec)}, seeds[k]);
      try { P.solverCfg.catalogMode = 2; P.solverCfg.autoMagnitude = true; P.solverCfg.tryExhaustiveInitialAlignment = true; P.solverCfg.distortionCorrection = true; } catch (e) {}
      try { P.solverCfg.showStars = false; P.solverCfg.generateErrorImg = false; P.solverCfg.showDistortion = false; P.solverCfg.showSimplifiedSurfaces = false; } catch (e) {}
      P.solveImage(w); } catch (e) { err = String(e); } }
  var res;
  if (w.hasAstrometricSolution) {
    var W = w.mainView.image.width, H = w.mainView.image.height, S = ${step}, g = [];
    for (var y = 0; y <= H; y += S) for (var x = 0; x <= W; x += S) { var c = w.imageToCelestial(new Point(Math.min(x, W - 0.5), Math.min(y, H - 0.5))); g.push([Math.min(x, W - 0.5), Math.min(y, H - 0.5), c.x, c.y]); }
    var F = new File; F.createForWriting(${q(out)}); F.outText(JSON.stringify({ W: W, H: H, ra: ${hint(ra)}, dec: ${hint(dec)}, grid: g })); F.close();
    var c0 = w.imageToCelestial(new Point(W / 2, H / 2)); res = 'SOLVED ' + c0.x.toFixed(4) + ',' + c0.y.toFixed(4);
  } else res = 'FAILED ' + err;
  w.forceClose(); res;`;
}

// Header RA/DEC hint (degrees) and an estimated scale from XPIXSZ/FOCALLEN.
export function subHint(header) {
  const k = xisfKeywords(header);
  const ra = parseFloat(k.RA ?? k.OBJCTRA), dec = parseFloat(k.DEC ?? k.OBJCTDEC);
  const px = parseFloat(k.XPIXSZ), fl = parseFloat(k.FOCALLEN), bin = parseFloat(k.XBINNING) || 1;
  return { ra: Number.isFinite(ra) ? ra : null, dec: Number.isFinite(dec) ? dec : null, scale: px > 0 && fl > 0 ? 206.265 * px * bin / fl : null };
}

export async function debayerSubs(ctx, { rawDir, outDir, cfa = 'Auto', log = () => {} }) {
  const files = fs.readdirSync(rawDir).filter(f => /\.(xisf|fits?)$/i.test(f)).sort().map(f => path.join(rawDir, f));
  if (!files.length) throw new Error(`no .xisf/.fit(s) subs in ${rawDir}`);
  fs.mkdirSync(outDir, { recursive: true });
  const todo = files.filter(f => !fs.existsSync(path.join(outDir, path.basename(f).replace(/\.(xisf|fits?)$/i, '') + '_d.xisf')));
  log(`debayer: ${todo.length} of ${files.length} subs to do`);
  if (todo.length) {
    const r = await ctx.pjsr(debayerCode({ files: todo, outDir, cfa }));
    if (r.status === 'error') throw new Error('debayer: ' + (r.error?.message || r.message));
  }
  return fs.readdirSync(outDir).filter(f => f.endsWith('_d.xisf')).length;
}

export async function solveSubs(ctx, { subsDir, gridsDir, scale = null, log = () => {} }) {
  fs.mkdirSync(gridsDir, { recursive: true });
  const files = fs.readdirSync(subsDir).filter(f => f.endsWith('.xisf')).sort();
  const todo = files.filter(f => !fs.existsSync(path.join(gridsDir, f.replace(/\.xisf$/, '.json'))));
  log(`solve: ${todo.length} of ${files.length} subs to do`);
  const failed = [];
  for (const f of todo) {
    const h = subHint(readXisfHeader(path.join(subsDir, f)));
    const sc = scale ?? h.scale;
    const blind = h.ra == null || h.dec == null || !sc;
    const r = await ctx.pjsr(solveGridCode({ file: path.join(subsDir, f), out: path.join(gridsDir, f.replace(/\.xisf$/, '.json')), ra: h.ra, dec: h.dec, scale: sc })).catch(e => ({ status: 'error', message: e.message }));
    const o = r.outputs?.consoleOutput || r.message || '';
    if (!/^SOLVED/.test(o)) failed.push(f);
    log(`  ${f}: ${blind ? '(blind: no RA/DEC or scale in header) ' : ''}${o.slice(0, 100)}`);
  }
  return { solved: files.length - failed.length, failed };
}

// Crop the mosaic (box in canvas px), write it with mosaic keywords, and plate-solve it in PixInsight.
export function cropMosaicData(base, box) {
  const meta = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
  const g = parseXisfImage(readXisfHeader(base + '.xisf'), base + '.xisf');
  const { x0, x1, y0, y1 } = box, w = x1 - x0, h = y1 - y0;
  if (x0 < 0 || y0 < 0 || x1 > g.W || y1 > g.H || w < 64 || h < 64) throw new Error(`crop box ${x0}-${x1} x ${y0}-${y1} outside the ${g.W}x${g.H} mosaic`);
  const fd = fs.openSync(base + '.xisf', 'r'), planes = [0, 1, 2].map(() => new Float32Array(w * h)), row = Buffer.alloc(w * 4);
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) { fs.readSync(fd, row, 0, w * 4, g.offset + ((c * g.H + y0 + y) * g.W + x0) * 4); planes[c].set(new Float32Array(row.buffer, row.byteOffset, w), y * w); }
  fs.closeSync(fd);
  // centre hint from the TAN projection
  const s = meta.scale / 3600 * rad, a0 = meta.ra0 * rad, d0 = meta.dec0 * rad;
  const xi = -((x0 + x1) / 2 - meta.crpix[0]) * s, et = -((y0 + y1) / 2 - meta.crpix[1]) * s, rho = Math.hypot(xi, et), c = Math.atan(rho);
  let ra = a0, dec = d0;
  if (rho > 0) { dec = Math.asin(Math.cos(c) * Math.sin(d0) + et * Math.sin(c) * Math.cos(d0) / rho); ra = a0 + Math.atan2(xi * Math.sin(c), rho * Math.cos(d0) * Math.cos(c) - et * Math.sin(d0) * Math.sin(c)); }
  return { meta, w, h, planes, ra: ((ra / rad) % 360 + 360) % 360, dec: dec / rad };
}

export function mosaicKeywords(meta) {
  const subs = meta.subs || [], first = subs.length && fs.existsSync(subs[0]) ? xisfKeywords(readXisfHeader(subs[0])) : {};
  const dates = subs.filter(f => fs.existsSync(f)).map(f => xisfKeywords(readXisfHeader(f))['DATE-OBS']).filter(Boolean).sort();
  const kw = [];
  const str = v => `'${String(v).replace(/'/g, "''")}'`;
  for (const k of ['OBJECT', 'TELESCOP', 'INSTRUME', 'FILTER']) if (first[k]) kw.push([k, str(first[k]), '']);
  if (first.EXPTIME) kw.push(['EXPTIME', String(parseFloat(first.EXPTIME)), 'per sub']);
  if (first.XPIXSZ) { kw.push(['XPIXSZ', String(parseFloat(first.XPIXSZ)), '']); kw.push(['FOCALLEN', (206.265 * parseFloat(first.XPIXSZ) / meta.scale).toFixed(1), `effective, mosaic at ${meta.scale}"/px`]); }
  if (dates.length) kw.push(['DATE-OBS', str(dates[dates.length >> 1]), 'median sub']);
  kw.push(['HISTORY', '', `Mosaic: ${meta.frames} subs reprojected (TAN ${meta.scale}"/px), ${meta.match ? 'overlap-matched sky planes' : 'per-sub sky'}, ${meta.kappa}-sigma clipped mean`]);
  return kw;
}

export function solveMosaicCode({ file, out, ra, dec, scale, keywords }) {
  return `${SEED_FN}var a = ImageWindow.open(${q(file)}); var w = a[0]; for (var i = 1; i < a.length; i++) a[i].forceClose();
  var add = ${JSON.stringify(keywords)}, kw = w.keywords; for (var i = 0; i < add.length; i++) kw.push(new FITSKeyword(add[i][0], add[i][1], add[i][2])); w.keywords = kw;
  var seeds = ${JSON.stringify(scaleSeeds(+scale || 0, [1.02, 0.98]))}, err = '';
  for (var k = 0; k < seeds.length && !w.hasAstrometricSolution; k++) { var P = new ImageSolver;
    try { P.initialize(w); __seedSolver(P, ${ra}, ${dec}, seeds[k]);
      try { P.solverCfg.catalogMode = 2; P.solverCfg.autoMagnitude = true; P.solverCfg.tryExhaustiveInitialAlignment = true; P.solverCfg.distortionCorrection = true; } catch (e) {}
      try { P.solverCfg.showStars = false; P.solverCfg.generateErrorImg = false; P.solverCfg.showDistortion = false; P.solverCfg.showSimplifiedSurfaces = false; } catch (e) {}
      P.solveImage(w); } catch (e) { err = String(e); } }
  var res = { solved: w.hasAstrometricSolution, width: w.mainView.image.width, height: w.mainView.image.height };
  if (res.solved) { var c0 = w.imageToCelestial(new Point(res.width / 2, res.height / 2)); res.centre = [c0.x, c0.y];
    if (File.exists(${q(out)})) File.remove(${q(out)}); res.saved = w.saveAs(${q(out)}, false, false, false, false); }
  else res.error = err || 'ImageSolver found no solution';
  w.forceClose(); JSON.stringify(res);`;
}

export async function cropAndSolveMosaic(ctx, { base, box, out, log = () => {} }) {
  const d = cropMosaicData(base, box);
  log(`crop ${d.w}x${d.h} at x ${box.x0}-${box.x1}, y ${box.y0}-${box.y1}; centre hint RA ${d.ra.toFixed(4)} Dec ${d.dec.toFixed(4)}`);
  const tmp = out.replace(/\.xisf$/i, '') + '_nowcs.xisf';
  writeXisf(tmp, d.w, d.h, 3, d.planes);
  const r = await ctx.pjsr(solveMosaicCode({ file: tmp, out, ra: d.ra.toFixed(5), dec: d.dec.toFixed(5), scale: d.meta.scale, keywords: mosaicKeywords(d.meta) }));
  if (r.status === 'error') throw new Error('mosaic solve: ' + (r.error?.message || r.message));
  const res = JSON.parse(r.outputs.consoleOutput);
  if (res.solved) fs.unlinkSync(tmp); else res.unsolved = tmp;
  return { ...res, box, hint: [d.ra, d.dec] };
}
