// Same-image check: are two files the same image? No tolerance. Pure Node, reads what PixInsight saved.
import crypto from 'node:crypto';
import { readXisf, readXisfHeader, writePng } from '../../agents/ops/mosaic.mjs';

const bytes = x => Buffer.from(x.data.buffer, x.data.byteOffset, x.data.byteLength), sizeOf = x => `${x.W}x${x.H}x${x.C}`;
export const shaOf = v => crypto.createHash('sha256').update(v).digest('hex').slice(0, 24);

/** Pixels only: a new date or history in the header is no change. The plate solution is noted apart. */
export function fingerprint(file) {
  const x = readXisf(file);
  return { sha: shaOf(bytes(x)), size: sizeOf(x), solved: /PCL:AstrometricSolution/.test(readXisfHeader(file)) };
}

export function comparePixels(refFile, nowFile) {
  const a = readXisf(refFile), b = readXisf(nowFile);
  if (sizeOf(a) !== sizeOf(b)) return { same: false, reason: `size ${sizeOf(a)} -> ${sizeOf(b)}` };
  if (bytes(a).equals(bytes(b))) return { same: true, max: 0, mean: 0, share: 0, tiny: true };
  const A = a.data, B = b.data; let max = 0, sum = 0, n = 0;
  for (let i = 0; i < A.length; i++) {
    const p = A[i], q = B[i]; if (p === q || (p !== p && q !== q)) continue;
    const d = Math.abs(p - q); n++; if (d === d) { sum += d; if (d > max) max = d; } else max = Infinity;
  }
  return { same: n === 0, max, mean: sum / A.length, share: n / A.length, tiny: max < 1 / 65535 };
}

/** Result texts without what changes from run to run by itself: durations, dates and throwaway folders. */
export const cleanText = t => String(t)
  .replace(/\b20\d\d-\d\d-\d\dT[\d:.]+Z/g, '<time>')
  .replace(/[^\s"']*image-check-[A-Za-z0-9]+(?=\/)/g, '<tmp>')
  .replace(/\b\d+(\.\d+)? ?(s|sec|seconds|ms|min|minutes)\b/g, '# $2')
  .replace(/(# (?:s|sec|seconds|ms|min|minutes)) {2,}/g, '$1  ');   // the gap to the next column depends on how many digits the time had

const VARIES = new Set(['briefId', 'createdAt', 'cachedAt', 'prepSeconds', 'seconds', 'elapsedMs', 'durationMs', 'ms']);
/** A result as readable text without what is new in every run: random ids, time stamps, durations. `tidy` shortens known paths, before any is taken for a throwaway one. */
export const cleanJson = (v, tidy = t => t) => cleanText(tidy(JSON.stringify(v, (k, x) => (VARIES.has(k) ? undefined : x), 1) ?? 'null'));

/** Reference | today | difference, each at most 900 px high. The first two share one display stretch. */
export function differencePicture(refFile, nowFile, png, maxH = 900, gap = 5) {
  const a = readXisf(refFile), b = readXisf(nowFile); if (sizeOf(a) !== sizeOf(b)) return false;
  const f = Math.max(1, Math.ceil(a.H / maxH)), w = Math.floor(a.W / f), h = Math.floor(a.H / f), n = a.W * a.H, W = 3 * w + 2 * gap;
  const some = []; for (let i = 0; i < a.data.length; i += Math.max(1, Math.floor(a.data.length / 50000))) some.push(a.data[i]);
  some.sort((p, q) => p - q); const lo = some[Math.floor(some.length * 0.02)], mid = Math.max(some[some.length >> 1] - lo, 1e-6), soft = mid * 4;
  const show = v => 255 * Math.min(1, Math.max(0, Math.asinh((v - lo) / soft) / Math.asinh((1 - lo) / soft)) ** 0.8);
  const { max } = comparePixels(refFile, nowFile), px = Buffer.alloc(W * h * 3, 40);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const k = Math.min(c, a.C - 1) * n; let d = 0;
    for (let v = 0; v < f; v++) for (let u = 0; u < f; u++) { const i = k + (y * f + v) * a.W + x * f + u, e = Math.abs(a.data[i] - b.data[i]); if (!(e <= d)) d = e === e ? e : Infinity; }
    const i = k + y * f * a.W + x * f, at = q => (y * W + q * (w + gap) + x) * 3 + c;
    px[at(0)] = show(a.data[i]); px[at(1)] = show(b.data[i]); px[at(2)] = max > 0 ? 255 * Math.min(1, Number.isFinite(max) ? Math.sqrt(d / max) : d ? 1 : 0) : 0;
  }
  writePng(png, W, h, px); return true;
}
