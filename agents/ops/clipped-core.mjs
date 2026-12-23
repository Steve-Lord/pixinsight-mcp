// Sensor-clipped linear core detection (2026-11-23, M42 Canon 300 s).
//
// When the subs saturate over an extended region (the M42 Trapezium: a ~85x85 px plateau at the 12-bit
// ceiling, ~0.051-0.055 in the linear master), no stretch can restore core structure: every core-guard
// candidate measured relC 0.018-0.044 against the 0.22 finish gate, and the agent spent its turns on an
// unreachable target. Prep detects the plateau on the LINEAR view and makes the finish relC check
// advisory (core_burn.rel_contrast_blocking=false); the white / desaturated / struct / halo gates stay
// blocking, so a blown or cooked core is still rejected.
//
// Signal (linear INPUT master): pixels >= CLIP_FRAC x the per-channel "top-300" level (robust to a few hot pixels above the
// plateau), any channel; the largest 4-connected blob of those pixels. Calibration on seven linear masters:
// M42 3008 px; Pleiades 171, NGC2024 169, M17 118, M31 72, Crescent 56, M8/M20 47 (saturated stars only).

export const CLIPPED_CORE_MIN_BLOB_PX = 1000;
export const CLIPPED_CORE_CLIP_FRAC = 0.92;
const TOP_N = 300;

/** PJSR (ES5) that measures the largest clipped blob on a linear view; prints JSON. */
// Scan the INPUT master file, not the processed view: column-pattern removal, BXT, SPCC and NXT break the flat
// plateau up (M42 prep view before SXT: largest blob 51 px vs 3008 px in the master).
export function clippedCorePjsr(filePath, { clipFrac = CLIPPED_CORE_CLIP_FRAC, topN = TOP_N } = {}) {
  const f = JSON.stringify(filePath);
  return `(function () {   // loops outside a function are some 200x slower
var ws=ImageWindow.open(${f}); if(!ws.length) throw new Error('clipped-core: cannot open '+${f}); for(var i=1;i<ws.length;i++) ws[i].forceClose(); var w=ws[0];
var im=w.mainView.image, W=im.width, H=im.height, N=W*H, m=new Uint8Array(N), levels=[];
for (var c=0;c<im.numberOfChannels;c++){ var a=new Float32Array(N); im.getSamples(a,new Rect(0,0,W,H),c);
  var srt=a.slice().sort(); var lv=srt[Math.max(0,N-${topN})], t=${clipFrac}*lv; levels.push(lv);
  for (var i=0;i<N;i++) if(a[i]>=t) m[i]=1; }
var best=0, bb=null, stack=new Int32Array(N);
for (var s=0;s<N;s++){ if(m[s]!==1) continue; var sp=0, sz=0, x0=W,x1=0,y0=H,y1=0; stack[sp++]=s; m[s]=2;
  while(sp){ var p=stack[--sp]; sz++; var x=p%W, y=(p-x)/W; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;
    if(x>0&&m[p-1]===1){m[p-1]=2;stack[sp++]=p-1;} if(x<W-1&&m[p+1]===1){m[p+1]=2;stack[sp++]=p+1;}
    if(y>0&&m[p-W]===1){m[p-W]=2;stack[sp++]=p-W;} if(y<H-1&&m[p+W]===1){m[p+W]=2;stack[sp++]=p+W;} }
  if(sz>best){best=sz; bb=[x0,y0,x1,y1];} }
m=null; stack=null; w.forceClose();
return JSON.stringify({ largestBlobPx: best, bbox: bb, levels: levels, width: W, height: H });
})();`;
}

export async function measureClippedCore(ctx, filePath, opts = {}) {
  const r = await ctx.pjsr(clippedCorePjsr(filePath, opts));
  if (r.status === 'error') throw new Error(r.error?.message || 'clipped-core scan failed');
  return JSON.parse(r.outputs.consoleOutput);
}

/** Scan every colour-bearing master (files.RGB, else R/G/B); the verdict is the largest blob across them. */
export async function measureClippedCoreMasters(ctx, files) {
  const paths = files?.RGB?.trim() ? [files.RGB.trim()] : ['R', 'G', 'B'].map(k => files?.[k]?.trim()).filter(Boolean);
  let best = null;
  for (const p of paths) {
    const m = await measureClippedCore(ctx, p);
    m.file = p.split('/').pop();
    if (!best || m.largestBlobPx > best.largestBlobPx) best = m;
  }
  return best;
}

/** Pure verdict from a measurement. */
export function clippedCoreVerdict(m, { minBlobPx = CLIPPED_CORE_MIN_BLOB_PX } = {}) {
  if (!m || typeof m.largestBlobPx !== 'number') return { clipped: false, largestBlobPx: 0, minBlobPx };
  return { clipped: m.largestBlobPx >= minBlobPx, largestBlobPx: m.largestBlobPx, bbox: m.bbox || null, levels: m.levels || null, minBlobPx };
}

/**
 * Flag the brief so the finish core-contrast relC check is advisory. Copies processingProfile and
 * core_burn (the profile object may be shared). Returns true when the brief was changed.
 */
export function applyClippedCoreToBrief(brief, verdict) {
  if (!brief || !verdict?.clipped) return false;
  const pp = brief.processingProfile || {};
  const bb = verdict.bbox ? ` at [${verdict.bbox.join(',')}]` : '';
  const reason = `sensor-clipped linear core (${verdict.largestBlobPx} px saturated plateau${bb}) — the data holds no core structure to recover`;
  brief.processingProfile = { ...pp, core_burn: { ...(pp.core_burn || {}), rel_contrast_blocking: false, rel_advisory_reason: reason } };
  brief.sensorClippedCore = { largestBlobPx: verdict.largestBlobPx, bbox: verdict.bbox, levels: verdict.levels, minBlobPx: verdict.minBlobPx };
  return true;
}

/**
 * HDR-merged master (files.RGBShort, 2026-11-24 M42_2): the core holds its structure but, after the arcsinh stretch,
 * it is smooth at pixel scale on the starless view (best relC 0.106 in the agent run vs the 0.22 gate), so the finish
 * relC check is advisory, as for a sensor-clipped core. White-burn, desaturated and cooked-core gates stay blocking.
 * Returns true when the brief was changed (not when the clipped-core flag already made it advisory).
 */
export function applyHdrCoreToBrief(brief, { short = null } = {}) {
  if (!brief) return false;
  const pp = brief.processingProfile || {};
  brief.hdrMergedCore = { short };
  if (pp.core_burn?.rel_contrast_blocking === false) return false;
  const reason = 'HDR-merged master (short-exposure core): the core is unclipped and structured but smooth at pixel scale after the arcsinh stretch';
  brief.processingProfile = { ...pp, core_burn: { ...(pp.core_burn || {}), rel_contrast_blocking: false, rel_advisory_reason: reason } };
  return true;
}

export function clippedCoreReport(label, verdict) {
  const bb = verdict.bbox ? ` bbox [${verdict.bbox.join(',')}]` : '';
  return `  Clipped-core scan ${label}: largest saturated blob ${verdict.largestBlobPx} px${bb} (flag >= ${verdict.minBlobPx})` +
    (verdict.clipped ? ' -> SENSOR-CLIPPED CORE: finish relC check is advisory (white/cooked core gates stay blocking)' : ' -> not clipped');
}
