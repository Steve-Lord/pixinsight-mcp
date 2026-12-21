// Critic candidates: an overview JPEG (longest side <= maxDim) plus a 1:1 crop of one region, from a PixInsight
// view, an XISF file, or an image file on disk (sips; no PixInsight needed, used by the back-test).
// A candidate is { id, overview, crop, rect: {x0, y0, size} }.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { centreCropRect } from './tournament.mjs';
import { renderCropJpeg } from './vision.mjs';
import { renderOverviewJpeg } from './aesthetic-critic.mjs';
import { openXisfAs } from './prep-cache-util.mjs';

const JPEG = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90'];

export function sipsOverviewArgs(input, out, maxDim) {
  return [...JPEG, '-Z', String(maxDim), input, '--out', out];
}

/** sips crops `-c <h> <w>` at `--cropOffset <y> <x>` (top-left origin; checked on macOS 27). */
export function sipsCropArgs(input, out, rect) {
  return [...JPEG, '-c', String(rect.size), String(rect.size), '--cropOffset', String(rect.y0), String(rect.x0), input, '--out', out];
}

function imageSize(file) {
  const o = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' });
  const w = Number(o.match(/pixelWidth: (\d+)/)?.[1]), h = Number(o.match(/pixelHeight: (\d+)/)?.[1]);
  if (!w || !h) throw new Error(`cannot read the size of ${file}`);
  return { w, h };
}

const mustExist = (f) => { if (!fs.existsSync(f)) throw new Error(`candidate JPEG not written: ${f}`); return f; };

export function renderFromImageFile(file, outDir, id, { rect = null, maxDim = 1500, cropSize = 800 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const { w, h } = imageSize(file);
  const r = rect || centreCropRect(w, h, { size: cropSize });
  const overview = path.join(outDir, `${id}.jpg`), crop = path.join(outDir, `${id}_crop.jpg`);
  execFileSync('sips', sipsOverviewArgs(file, overview, Math.min(maxDim, Math.max(w, h))), { stdio: 'ignore' });
  execFileSync('sips', sipsCropArgs(file, crop, r), { stdio: 'ignore' });
  return { id, overview: mustExist(overview), crop: mustExist(crop), rect: r };
}

export async function renderFromView(ctx, viewId, outDir, id, { rect = null, centre = null, maxDim = 1500, cropSize = 800 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  let r = rect;
  if (!r) {
    const res = await ctx.pjsr(`var W = ImageWindow.windowById('${viewId}'); if (W.isNull) throw new Error('View not found: ${viewId}'); JSON.stringify({ w: W.mainView.image.width, h: W.mainView.image.height });`);
    if (res?.status === 'error') throw new Error(`renderFromView ${viewId}: ${res.error?.message || 'PJSR error'}`);
    const d = JSON.parse(res?.outputs?.consoleOutput?.trim() || '{}');
    if (!d.w || !d.h) throw new Error(`renderFromView: no size for ${viewId}`);
    r = centreCropRect(d.w, d.h, { size: cropSize, centre });
  }
  const overview = path.join(outDir, `${id}.jpg`), crop = path.join(outDir, `${id}_crop.jpg`);
  for (const f of [overview, crop]) fs.rmSync(f, { force: true });
  await renderOverviewJpeg(ctx, viewId, overview, maxDim);
  await renderCropJpeg(ctx, viewId, crop, r);
  return { id, overview: mustExist(overview), crop: mustExist(crop), rect: r };
}

let _n = 0;
export async function renderFromXisf(ctx, xisfPath, outDir, id, opts = {}) {
  const tmpId = `__cand_${++_n}`;
  let opened = false;
  try {
    await openXisfAs(ctx, xisfPath, tmpId);
    opened = true;
    return await renderFromView(ctx, tmpId, outDir, id, opts);
  } finally {
    if (opened) await ctx.pjsr(`var w=ImageWindow.windowById('${tmpId}');if(!w.isNull)w.forceClose();`).catch(() => {});
  }
}
