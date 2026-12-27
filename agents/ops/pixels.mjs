// Small helpers for steps that work on the pixels themselves (two-colours.mjs, tone.mjs and others), and the way such a step gets onto
// an open view. An image is { W, H, ch: [R, G, B] }, values 0 to 1 (finish-field.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeImage, restoreFromClone } from './image-mgmt.mjs';
import { readPicture, writePicture } from './finish-field.mjs';
import { BLOCK_ROWS } from './stretch-sequence.mjs';
import { openXisfAs } from '../llm/prep-cache-util.mjs';
import { saveView } from '../llm/recipe-stage.mjs';

export const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b, clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)), ramp = (x, a, b) => { const t = clamp((x - a) / Math.max(b - a, 1e-9)); return t * t * (3 - 2 * t); };
export const median = a => Float32Array.from(a).sort()[a.length >> 1], brightness = ({ ch: [r, g, b] }) => r.map((v, k) => lum(v, g[k], b[k]));

/** Three running means in both directions, close to a Gaussian of `sigma`; the edge pixels are repeated. */
export function soft(a, W, H, sigma) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)), n = 2 * r + 1; let from = a, to = new Float32Array(a.length);
  const pass = (lines, length, at) => { for (let j = 0; j < lines; j++) { let s = 0; for (let i = -r; i <= r; i++) s += from[at(j, clamp(i, 0, length - 1))]; for (let i = 0; i < length; i++) { to[at(j, i)] = s / n; s += from[at(j, Math.min(length - 1, i + r + 1))] - from[at(j, Math.max(0, i - r))]; } } if (from === a) { from = to; to = new Float32Array(a.length); } else [from, to] = [to, from]; };
  for (let i = 0; i < 3; i++) { pass(H, W, (y, x) => y * W + x); pass(W, H, (x, y) => y * W + x); } return from;
}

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
