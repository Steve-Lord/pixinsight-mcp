// Small helpers for steps that work on the pixels themselves (two-colours.mjs, tone.mjs and others), and the way such a step gets onto
// an open view. An image is { W, H, ch: [R, G, B] }, values 0 to 1 (finish-field.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeImage, restoreFromClone } from './image-mgmt.mjs';
import { readPicture, writePicture } from './finish-field.mjs';
import { readXisf, writeXisf } from './mosaic.mjs';
import { BLOCK_ROWS } from './stretch-sequence.mjs';
import { openXisfAs } from '../llm/prep-cache-util.mjs';
import { saveView } from '../llm/recipe-stage.mjs';

export const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b, clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)), ramp = (x, a, b) => { const t = clamp((x - a) / Math.max(b - a, 1e-9)); return t * t * (3 - 2 * t); };
export const median = a => Float32Array.from(a).sort()[a.length >> 1], brightness = ({ ch: [r, g, b] }) => r.map((v, k) => lum(v, g[k], b[k]));

/** Mean over a square of 2 r + 1 px; the edge pixels are repeated. Columns go row by row with one sum for each, which is several times faster than column by column. */
export function box(a, W, H, r) {
  const n = 2 * r + 1, across = new Float32Array(a.length), out = new Float32Array(a.length), sum = new Float64Array(W);
  for (let y = 0, o = 0; y < H; y++, o += W) {
    let s = 0; for (let i = -r; i <= r; i++) s += a[o + clamp(i, 0, W - 1)];
    for (let x = 0; x < W; x++) { across[o + x] = s / n; const on = x + r + 1, off = x - r; s += a[o + (on < W ? on : W - 1)] - a[o + (off > 0 ? off : 0)]; }
  }
  for (let i = -r; i <= r; i++) { const o = clamp(i, 0, H - 1) * W; for (let x = 0; x < W; x++) sum[x] += across[o + x]; }
  for (let y = 0, o = 0; y < H; y++, o += W) { const on = Math.min(H - 1, y + r + 1) * W, off = Math.max(0, y - r) * W; for (let x = 0; x < W; x++) { out[o + x] = sum[x] / n; sum[x] += across[on + x] - across[off + x]; } }
  return out;
}
/** Three running means in both directions, close to a Gaussian of `sigma`; the edge pixels are repeated. */
export function soft(a, W, H, sigma) { const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)); return box(box(box(a, W, H, r), W, H, r), W, H, r); }

/** How bright all but the brightest 0.01 % of the pixels are, up to `most`: the real top of a picture smoothed by a pixel or two, streaks and rims included that blocks do not see. */
export function crestOf(g, most = 1.5) { const steps = 4096, bins = new Uint32Array(Math.ceil(most * steps) + 1); for (const v of g) bins[Math.round(clamp(v, 0, most) * steps)]++; let i = bins.length - 1; for (let left = 1e-4 * g.length - bins[i]; left > 0 && i > 0;) left -= bins[--i]; return i / steps; }

const blockRows = new Function(`${BLOCK_ROWS}; return blockRows;`)();
/** The rows stretch-sequence.mjs measureBlocks gives for an open view, from pixels at hand; blocks that touch a black border are left out. */
export function rowsOf({ W, H, ch }, max = 8000) {
  return blockRows((c, x, y, w, h) => { const a = new Float32Array(w * h); for (let j = 0; j < h; j++) a.set(ch[c].subarray((y + j) * W + x, (y + j) * W + x + w), j * w); return a; }, W, H, ch.length, max);
}

/** The pixels of an open view, read through a file. */
export async function pixelsOf(ctx, viewId, { ops = DEFAULT_OPS, dir = os.tmpdir() } = {}) {
  const own = fs.mkdtempSync(path.join(dir, 'pixels-')), f = path.join(own, 'view.xisf'); try { await ops.save(ctx, viewId, f); const { W, H, ch } = readPicture(f); return { W, H, ch: ch.map(a => Float32Array.from(a)) }; } finally { fs.rmSync(own, { recursive: true, force: true }); }
}

const DEFAULT_OPS = { save: saveView, open: openXisfAs, copy: restoreFromClone, close: closeImage };
/** Runs `work` on the pixels of an open view, through a file, and puts its `ch` back into the view. Returns what `work` returned. */
export async function onPixels(ctx, viewId, work, { ops = DEFAULT_OPS, dir = os.tmpdir() } = {}) {
  const own = fs.mkdtempSync(path.join(dir, 'pixels-')), a = path.join(own, 'in.xisf'), b = path.join(own, 'out.xisf'), tmp = `${viewId}__px`;
  try {
    await ops.save(ctx, viewId, a); const img = readPicture(a), r = work(img); if (r.ch === img.ch || r.ch.every((c, i) => c === img.ch[i])) return r;
    writePicture(b, { ...img, ch: r.ch }, { like: a, png: false }); await ops.open(ctx, b, tmp); try { await ops.copy(ctx, viewId, tmp); } finally { await ops.close(ctx, tmp); } return r;
  } finally { fs.rmSync(own, { recursive: true, force: true }); }
}

/** Whole views, one channel or three, in and out through a file: for steps that work on two views together. */
export const onViews = {
  read: (ctx, viewId, { ops = DEFAULT_OPS, dir = os.tmpdir() } = {}) => throughFile(dir, async f => { await ops.save(ctx, viewId, f); const { W, H, C, data } = readXisf(f); return { W, H, ch: Array.from({ length: C }, (_, c) => Float32Array.from(data.subarray(c * W * H, (c + 1) * W * H))) }; }),
  write: (ctx, viewId, { W, H, ch }, { ops = DEFAULT_OPS, dir = os.tmpdir() } = {}) => throughFile(dir, async f => { const tmp = `${viewId}__px`; writeXisf(f, W, H, ch.length, ch); await ops.open(ctx, f, tmp); try { await ops.copy(ctx, viewId, tmp); } finally { await ops.close(ctx, tmp); } }),
};
async function throughFile(dir, work) { const own = fs.mkdtempSync(path.join(dir, 'pixels-')); try { return await work(path.join(own, 'view.xisf')); } finally { fs.rmSync(own, { recursive: true, force: true }); } }
