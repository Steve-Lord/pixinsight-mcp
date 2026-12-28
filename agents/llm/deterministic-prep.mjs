// ============================================================================
// Deterministic Prep — No LLM involvement
//
// Opens masters, aligns, combines RGB, runs the canonical linear sequence,
// produces stable working assets. Zero LLM turns spent on file hygiene.
//
// CACHE SYSTEM: hashes (script content + input file fingerprints) to skip
// redundant processing. Same inputs + same code = same outputs.
// ============================================================================
import { rcExec, checkRcAstro, nxtSettings, bxtPjsr } from '../ops/rc-astro.mjs';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import os from 'os';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { getStats, measureUniformity } from '../ops/stats.mjs';
import { setiStretch, masStretch, asinhStretch, maskedCoreHdrmt } from '../ops/stretch.mjs';
import { ghsTwoPassStretch } from '../ops/galaxy-finish.mjs';
import { measureHaKnots, measureCoreContrast, measureNucleus, measureCoreAmp } from '../ops/subject-metrics.mjs';
import { runGC } from '../ops/gradient.mjs';
import { createLumMask } from '../ops/masks.mjs';
import { savePreview } from '../ops/preview.mjs';
import { measureDetailBaseline, measureSignalInventory } from '../ops/subject-metrics.mjs';
import { measureBaselineTexture, recordPsfField } from '../ops/quality-gates.mjs';
import { cloneImage, closeImage, purgeUndoHistory } from '../ops/image-mgmt.mjs';
import { readPicture } from '../ops/finish-field.mjs';
import { mendStarColours, starColoursReport } from '../ops/star-colour.mjs';
import { detectNarrowbandWorkflow, runNarrowbandPrep } from './narrowband-prep.mjs';
import { findCoverageMap, levelCoverage, neutralizeSky, stretchedSkyPass } from '../ops/sky-coverage.mjs';
import { CACHE_DIR, fileFingerprint } from './prep-cache-util.mjs';
import { removeColumnPattern, columnPatternReport } from '../ops/column-pattern.mjs';
import { correctReflectionBlue, reflectionBlueReport, liftReflection, reflectionLiftReport } from '../ops/reflection-blue.mjs';
import { resolveSpccProfile, loadSpccCurves, spccCurvesFile } from '../ops/spcc-profile.mjs';
import { measureClippedCoreMasters, clippedCoreVerdict, applyClippedCoreToBrief, applyHdrCoreToBrief, clippedCoreReport } from '../ops/clipped-core.mjs';
import { fillBrightStarResiduals, brightStarFillReport } from '../ops/bright-star-halo.mjs';
import { restoreNebulaeFromStars, restoreNebulaeReport } from '../ops/star-nebula.mjs';
import { coreReport, mendFullCore } from '../ops/core-colour.mjs';
import { fieldMapsReport, saveFieldMaps } from '../ops/field-colour.mjs';
import { restoreSmoothLight, smoothLightReport, starOverlapFor } from '../ops/star-smooth.mjs';
import { CLEAR_IN_GALAXIES, saveCatalogueStars } from '../ops/star-catalogue.mjs';
import { followCrop } from '../ops/sky-names-draw.mjs';
import { noteObjects } from './run-names.mjs';
import { HEADER_FACTORS, solveView } from '../ops/plate-solve.mjs';
import { isTournament } from './gate-contract.mjs';
import { defaultRecipeFor } from './tournament.mjs';
import { cleaningFor, haComesFirst, kindOf, steepestFor, stretchGoalsFor } from './finish-goals.mjs';
import { haBeforeStretch } from '../ops/ha-master.mjs';
import { runRecipeStage, ghs3Params, saveView } from './recipe-stage.mjs';
import { createPlannedStretch } from './planned-stretch.mjs';
import { createFieldStretch } from './field-stretch.mjs';
import { LOOKS } from './stretch-plan.mjs';
import { createRunComparator } from './pairwise-critic.mjs';

const __filename = fileURLToPath(import.meta.url);
/**
 * Compute the cache key for a given config.
 * Combines: prep script hash + fingerprint of each input master.
 */
/** files.RGB: a single colour (OSC/DSLR) master used instead of separate R/G/B masters. */
export function colourMasterPath(F) {
  const p = F?.RGB?.trim();
  return p || null;
}

/**
 * Which steps on the sky the preparation takes. After the catalogue took the skyglow off a Milky Way field (run/gradient.mjs) none: its white and its ground are set, and there is no empty sky to measure
 * anything on; each of them would take a part of the Milky Way for it.
 */
export function skyStepsFor(brief, config) {
  const own = !brief?._milkyWay; return { neutralize: own, spcc: own, emptySky: own, afterStretch: own && !(config.prep?.coverageLevel === false && config.prep?.skyNeutral === false) };
}

const isCluster = brief => String(brief?.target?.classification || '').startsWith('star_cluster');
/** Where the bright stars are the picture, those that filled the camera get their colour from the catalogue (agents/ops/star-colour.mjs). */
export const mendsStars = brief => isCluster(brief) || !!brief?._milkyWay;
/** Before the gradient step, which finds out about the Milky Way: may it be needed? */
export const mayMendStars = brief => isCluster(brief) || ['milky_way', 'mixed_field', 'dark_nebula', 'emission_nebula'].includes(brief?.target?.classification);

/** Master whose keywords / astrometric solution seed WCS copy and plate solving. */
export function referenceMasterPath(F) {
  return (F?.R?.trim() && F.R) || colourMasterPath(F) || F?.L || '';
}

/**
 * Masters to open in Step 1. A colour master takes the R slot (view FILTER_R), so Step 2 aligns
 * L/Ha to it exactly as it aligns them to R; Step 3 then renames it instead of combining.
 */
export function prepMasters(F, log = () => {}) {
  const hasL = !!(F.L?.trim());
  const hasHa = !!(F.Ha?.trim());
  const colour = colourMasterPath(F);
  let masters;
  if (colour) {
    masters = [{ key: 'R', path: colour, id: 'FILTER_R' }];
  } else {
    // Apply channelSwap: remap which file goes to which RGB channel
    // e.g. "RB,GB" means: swap R↔B then swap G↔B → net effect: R→G, G→B, B→R (BRV)
    let rPath = F.R, gPath = F.G, bPath = F.B;
    if (F.channelSwap) {
      const swaps = F.channelSwap.split(',').map(s => s.trim());
      log(`  Applying channelSwap: ${F.channelSwap}`);
      for (const sw of swaps) {
        const s = sw.toUpperCase();
        if (s === 'RG' || s === 'GR') { const tmp = rPath; rPath = gPath; gPath = tmp; }
        else if (s === 'RB' || s === 'BR') { const tmp = rPath; rPath = bPath; bPath = tmp; }
        else if (s === 'GB' || s === 'BG') { const tmp = gPath; gPath = bPath; bPath = tmp; }
      }
      log(`  After swap: R=${path.basename(rPath)}, G=${path.basename(gPath)}, B=${path.basename(bPath)}`);
    }
    masters = [
      { key: 'R', path: rPath, id: 'FILTER_R' },
      { key: 'G', path: gPath, id: 'FILTER_G' },
      { key: 'B', path: bPath, id: 'FILTER_B' },
    ];
  }
  if (hasL) masters.push({ key: 'L', path: F.L, id: 'FILTER_L' });
  if (hasHa) masters.push({ key: 'Ha', path: F.Ha, id: 'FILTER_Ha' });
  return masters;
}

export function computeCacheKey(config, brief) {
  const hash = crypto.createHash('sha256');
  // Hash this script's content
  hash.update(fs.readFileSync(__filename, 'utf-8'));
  hash.update(fs.readFileSync(path.join(path.dirname(__filename), '../ops/column-pattern.mjs'), 'utf-8'));
  hash.update(`colpat:${config.prep?.columnPattern !== false}|`);
  hash.update(fs.readFileSync(path.join(path.dirname(__filename), '../ops/reflection-blue.mjs'), 'utf-8'));
  for (const f of ['star-smooth', 'star-nebula', 'star-catalogue', 'star-layer-parts']) hash.update(fs.readFileSync(path.join(path.dirname(__filename), `../ops/${f}.mjs`), 'utf-8'));
  hash.update(`smooth:${config.prep?.smoothLight !== false}|`);
  hash.update(fs.readFileSync(path.join(path.dirname(__filename), '../ops/core-colour.mjs'), 'utf-8'));
  hash.update(`corecolour:${config.prep?.coreColour !== false}|`);
  hash.update(`reflblue:${config.prep?.reflectionBlue !== false}|`);
  hash.update(`refllift:${config.prep?.reflectionLift !== false}|`);
  hash.update(`cornerwedge:${config.prep?.cornerWedge !== false}|`);
  hash.update(fs.readFileSync(path.join(path.dirname(__filename), '../ops/sky-coverage.mjs'), 'utf-8'));
  hash.update(`skyneutral:v1:${config.prep?.skyNeutral !== false}|covlevel:v1:${config.prep?.coverageLevel !== false}|`);
  hash.update(`bsfill:${config.prep?.brightStarFill !== false}:${JSON.stringify(config.prep?.brightStarFillOptions || {})}|`);
  hash.update(`class:${brief?.target?.classification || ''}|`);   // prep has class-specific steps (reflection blue / lift)
  hash.update(`spcc:${JSON.stringify(config.spcc || {})}|`);   // camera curves / precalibrated change the colour
  // Hash each input file fingerprint
  const F = config.files;
  for (const key of ['R', 'G', 'B', 'RGB', 'L', 'Ha']) {
    const fp = fileFingerprint(F[key]);
    hash.update(`${key}:${fp}|`);
  }
  // Hash stretch parameters from processing profile (invalidate when profile changes)
  const pp = brief?.processingProfile;
  if (pp?.stretch) {
    hash.update(`stretch:${pp.stretch.target_median}:${pp.stretch.headroom}:${pp.stretch.method || 'seti'}:${JSON.stringify(pp.stretch.ghs2 || {})}|`);
  }
  return hash.digest('hex').slice(0, 24);
}

/**
 * Try to load prep results from cache.
 * Returns the result object if cache hit, null if miss.
 */
async function loadFromCache(ctx, config, cacheKey, log) {
  const cacheDir = path.join(CACHE_DIR, cacheKey);
  const metaPath = path.join(cacheDir, 'meta.json');
  if (!fs.existsSync(metaPath)) return null;

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  log(`\n[PREP CACHE] Cache HIT: ${cacheKey}`);
  log(`  Cached at: ${meta.cachedAt}`);

  // Verify all cached XISF files exist
  for (const [viewId, fileName] of Object.entries(meta.files)) {
    const filePath = path.join(cacheDir, fileName);
    if (!fs.existsSync(filePath)) {
      log(`  Cache INVALID: missing ${fileName}`);
      return null;
    }
  }

  // Close all open images first
  const existingImgs = await ctx.listImages();
  for (const img of existingImgs) {
    await ctx.pjsr(`var w=ImageWindow.windowById('${img.id}');if(!w.isNull)w.forceClose();`).catch(() => {});
  }

  // Load each cached XISF into PixInsight
  for (const [viewId, fileName] of Object.entries(meta.files)) {
    const filePath = path.join(cacheDir, fileName);
    log(`  Loading: ${viewId} from ${fileName}`);
    await ctx.send('open_image', '__internal__', { filePath });
    // Close crop masks
    const imgs = await ctx.listImages();
    for (const cm of imgs.filter(i => i.id.includes('crop_mask'))) {
      await ctx.pjsr(`var w=ImageWindow.windowById('${cm.id}');if(!w.isNull)w.forceClose();`);
    }
    // Rename to expected view ID
    const allImgs = await ctx.listImages();
    const baseName = path.basename(filePath, '.xisf').replace(/[^a-zA-Z0-9_]/g, '_');
    const loaded = allImgs.find(i => i.id !== viewId && (i.id.includes(baseName) || !Object.values(meta.files).some(f => f.startsWith(i.id))));
    if (loaded && loaded.id !== viewId) {
      await ctx.pjsr(`var w=ImageWindow.windowById('${loaded.id}');if(!w.isNull)w.mainView.id='${viewId}';`);
    }
  }

  log(`  All ${Object.keys(meta.files).length} views loaded from cache.\n`);
  return meta.result;
}

/**
 * Save prep results to cache.
 */
async function saveToCache(ctx, config, cacheKey, result, log) {
  const cacheDir = path.join(CACHE_DIR, cacheKey);
  fs.mkdirSync(cacheDir, { recursive: true });

  const files = {};

  // Save each working view as XISF
  for (const [key, viewId] of Object.entries(result.views)) {
    if (!viewId) continue;
    const fileName = `${viewId}.xisf`;
    const filePath = path.join(cacheDir, fileName);
    await ctx.pjsr(`
      var w=ImageWindow.windowById('${viewId}');
      if(!w.isNull){
        w.saveAs('${filePath.replace(/'/g, "\\'")}',false,false,false,false);
        w.mainView.id='${viewId}';
      }
    `);
    files[viewId] = fileName;
    log(`  Cached: ${viewId} → ${fileName}`);
  }

  // Write metadata
  const meta = {
    cacheKey,
    cachedAt: new Date().toISOString(),
    config: { targetName: config.files?.targetName, workflow: Object.keys(config.files).filter(k => typeof config.files[k] === 'string' && config.files[k].trim()).join('+') },
    files,
    result,
  };
  fs.writeFileSync(path.join(cacheDir, 'meta.json'), JSON.stringify(meta, null, 2));
  log(`  Cache saved: ${cacheDir}`);
}

/**
 * AUTOCROP — trim the pure-black alignment-fill border AND the low-coverage
 * feathered edge of full-frame stacks (noisy/bright hard-edged wedge). Measures
 * the box on RGB+L (20th-pct interior grid reference so the subject doesn't
 * inflate the noise floor), then DynamicCrops RGB+L to the same box.
 * MUST run AFTER SPCC: cropping drops the astrometric solution in this PI build.
 */
// PJSR snippet: clear the astrometric solution on window `w` BEFORE any DynamicCrop.
// In this PI build DynamicCrop on a WCS-bearing view pops a modal "astrometry will be
// lost on this view" confirmation that BLOCKS the headless pipeline (looks like a 20-min
// hang / run_script timeout until someone clicks it). SPCC has already consumed the WCS
// by the time we crop, so dropping it here is safe and removes the prompt.
const WCS_CLEAR = `
  try { if (w.hasAstrometricSolution) w.clearAstrometricSolution(); } catch(_e){}
`;

/**
 * Measures the box that autoCropViews keeps of a view: without the empty border and, with `weakEdges`, without the strips along the edges that are brighter or noisier than the middle. Along the edge of a Milky Way field such a strip is a
 * star cloud: 478 px of the Aquila cloud were cut off (2026-12-28).
 */
export const cropBoxPjsr = (id, weakEdges = true) => `
      var w=ImageWindow.windowById('${id}'); var img=w.mainView.image;
      var W=img.width, Hh=img.height, isC=img.isColor, thr=1e-4;
      function L(x,y){ if(isC) return 0.3*img.sample(x,y,0)+0.59*img.sample(x,y,1)+0.11*img.sample(x,y,2); return img.sample(x,y); }
      var top=0;        while(top<Hh){    img.selectedRect=new Rect(0,top,W,top+1);          if(img.maximum()>thr)break; top++; }
      var bottom=Hh-1;  while(bottom>top){ img.selectedRect=new Rect(0,bottom,W,bottom+1);    if(img.maximum()>thr)break; bottom--; }
      var left=0;       while(left<W){    img.selectedRect=new Rect(left,0,left+1,Hh);        if(img.maximum()>thr)break; left++; }
      var right=W-1;    while(right>left){ img.selectedRect=new Rect(right,0,right+1,Hh);      if(img.maximum()>thr)break; right--; }
      img.resetRectSelection();
      function stats(x0,y0,x1,y1){ var v=[]; var sx=Math.max(1,Math.floor((x1-x0)/100)), sy=Math.max(1,Math.floor((y1-y0)/100)); for(var y=y0;y<y1;y+=sy){ for(var x=x0;x<x1;x+=sx){ v.push(L(x,y)); } } if(v.length<3) return {med:0,mad:0}; v.sort(function(a,b){return a-b;}); var m=v[Math.floor(v.length/2)]; var d=[]; for(var i=0;i<v.length;i++) d.push(Math.abs(v[i]-m)); d.sort(function(a,b){return a-b;}); return {med:m, mad:d[Math.floor(d.length/2)]*1.4826}; }
      var gm=[], gd=[];
      for(var gy=0; gy<6; gy++){ for(var gx=0; gx<6; gx++){
        var px0=Math.floor(W*(0.20+gx*0.10)), py0=Math.floor(Hh*(0.20+gy*0.10));
        var st=stats(px0, py0, px0+Math.floor(W*0.06), py0+Math.floor(Hh*0.06));
        gm.push(st.med); gd.push(st.mad);
      } }
      gm.sort(function(a,b){return a-b;}); gd.sort(function(a,b){return a-b;});
      var bgMed=gm[Math.floor(gm.length*0.2)], bgMad=gd[Math.floor(gd.length*0.2)];
      var madThr=1.8*bgMad, medThr=bgMed+4*bgMad;
      var bandV=Math.max(6,Math.floor(Hh*0.006)), bandH2=Math.max(6,Math.floor(W*0.006));
      var capV=Math.floor(Hh*0.18), capH=Math.floor(W*0.18);
      if(${weakEdges}){
      while(top < capV){ var s=stats(left, top, right, top+bandV); if(s.mad<=madThr && s.med<=medThr) break; top+=bandV; }
      while((Hh-1-bottom) < capV){ var s=stats(left, bottom-bandV, right, bottom); if(s.mad<=madThr && s.med<=medThr) break; bottom-=bandV; }
      while(left < capH){ var s=stats(left, top, left+bandH2, bottom); if(s.mad<=madThr && s.med<=medThr) break; left+=bandH2; }
      while((W-1-right) < capH){ var s=stats(right-bandH2, top, right, bottom); if(s.mad<=madThr && s.med<=medThr) break; right-=bandH2; }
      }
      JSON.stringify({W:W,H:Hh,left:left,top:top,right:right,bottom:bottom,intMad:bgMad,intMed:bgMed});
    `;

async function autoCropViews(ctx, { targetName, hasL, weakEdges, log }) {
  const measureIds = [targetName].concat(hasL ? ['FILTER_L'] : []);
  // Crop the narrowband channels with the SAME box, or they stay offset from RGB/L by the trim
  // (Ha was 148x444 px off on IC5146, 2026-10-30; one agent compensated by hand, one did not).
  const cropIds = measureIds.slice();
  try {
    const present = await ctx.pjsr(`['FILTER_Ha','FILTER_S','FILTER_O'].filter(function(id){ var w = ImageWindow.windowById(id); var t = ImageWindow.windowById('${targetName}'); return !w.isNull && !t.isNull && w.mainView.image.width === t.mainView.image.width && w.mainView.image.height === t.mainView.image.height; }).join(',')`);
    for (const id of String(present.outputs?.consoleOutput || '').split(',').filter(Boolean)) cropIds.push(id);
    if (cropIds.length > measureIds.length) log(`  autocrop also trims: ${cropIds.slice(measureIds.length).join(', ')}`);
  } catch { /* */ }
  const boxes = [];
  for (const id of measureIds) {
    const r = await ctx.pjsr(cropBoxPjsr(id, weakEdges));
    const b = JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
    if (b.W) { boxes.push(b); log(`  ${id}: trim L${b.left} T${b.top} R${b.W-1-b.right} B${b.H-1-b.bottom} (intMAD=${(b.intMad||0).toFixed(4)})`); }
  }
  if (!boxes.length) return;
  const W = boxes[0].W, H = boxes[0].H, margin = 3;
  let left = Math.max(...boxes.map(b => b.left));
  let top = Math.max(...boxes.map(b => b.top));
  let right = Math.min(...boxes.map(b => b.right));
  let bottom = Math.min(...boxes.map(b => b.bottom));
  if (left > 0) left = Math.min(left + margin, W - 1);
  if (top > 0) top = Math.min(top + margin, H - 1);
  if (right < W - 1) right = Math.max(right - margin, 0);
  if (bottom < H - 1) bottom = Math.max(bottom - margin, 0);
  const cropW = right - left + 1, cropH = bottom - top + 1;
  if (cropW > 0 && cropH > 0 && (cropW < W || cropH < H)) {
    const cx = (left + right + 1) / 2 / W, cy = (top + bottom + 1) / 2 / H;
    const fw = cropW / W, fh = cropH / H;
    for (const id of cropIds) {
      const cr = await ctx.pjsr(`
        var w=ImageWindow.windowById('${id}');
        ${WCS_CLEAR}
        var _stillWcs = w.hasAstrometricSolution;
        var P=new DynamicCrop;
        P.centerX=${cx}; P.centerY=${cy}; P.width=${fw}; P.height=${fh};
        P.angle=0; P.scaleX=1; P.scaleY=1;
        P.executeOn(w.mainView);
        _stillWcs ? 'cropped_WCS_NOT_CLEARED' : 'cropped_clean';
      `);
      const tag = cr.outputs?.consoleOutput?.trim();
      if (tag === 'cropped_WCS_NOT_CLEARED') log(`  [WARN] ${id}: WCS not cleared before crop — a modal may have blocked. Check WCS_CLEAR API.`);
    }
    log(`  Cropped ${W}x${H} → ${cropW}x${cropH} (removed ${W-cropW}px W, ${H-cropH}px H)`);
    return { x0: left, y0: top };
  } else {
    log('  No border detected — full frame kept.');
  }
}

/**
 * Corner wedges (spec docs/superpowers/specs/2026-12-15-steer-edges-design.md). A low-coverage stacking wedge in one
 * corner (rotated frames; IC1805 30D: ~230 x 240 px bottom right, noise 2x the interior) never trips the strip walk.
 * Pure: corners[c][j][i] flags block i columns in from the corner's side edge and j rows in from its top/bottom edge.
 * The flagged blocks connected to the corner (at least minBlocks) are its wedge, trimmed on the side that loses less
 * area, within cap x the frame per side. @returns {{ trim: {left,top,right,bottom}, wedges: [], notes: [] }}
 */
// cap: the corner window searched (18 % of each dimension). maxTrim: the most a trim may take per side (4 %, 2026-12-15:
// low-coverage zones are levelled in prep instead of cropped; the user's IC1805 kept 94 % of the frame).
export function cornerWedgeTrims({ W, H, bw, bh, corners, cap = 0.18, maxTrim = 0.04, minBlocks = 3 }) {
  const trim = { left: 0, top: 0, right: 0, bottom: 0 }, wedges = [], notes = [];
  const sides = { tl: ['left', 'top'], tr: ['right', 'top'], bl: ['left', 'bottom'], br: ['right', 'bottom'] };
  for (const [c, [xSide, ySide]] of Object.entries(sides)) {
    const g = corners?.[c];
    if (!g?.length || !g[0]?.[0]) continue;
    const seen = new Set(['0,0']), stack = [[0, 0]];
    let n = 0, maxI = 0, maxJ = 0;
    while (stack.length) {
      const [i, j] = stack.pop(); n++; maxI = Math.max(maxI, i); maxJ = Math.max(maxJ, j);
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (a < 0 || b < 0 || b >= g.length || a >= g[b].length || !g[b][a] || seen.has(`${a},${b}`)) continue;
        seen.add(`${a},${b}`); stack.push([a, b]);
      }
    }
    if (n < minBlocks) continue;
    const dx = (maxI + 1) * bw, dy = (maxJ + 1) * bh;
    // reaching the window's inner edge means the extent that way is unknown (the zone may go on): never trim that side
    const xOpen = maxI >= g[0].length - 1, yOpen = maxJ >= g.length - 1;
    if (xOpen && yOpen) { notes.push(`${c}: low coverage fills the corner window (${dx}x${dy} px or more), too big to trim`); continue; }
    const opts = [{ side: xSide, px: dx, lost: dx * H, ok: !xOpen && dx <= maxTrim * W }, { side: ySide, px: dy, lost: dy * W, ok: !yOpen && dy <= maxTrim * H }]
      .filter(o => o.ok).sort((p, q) => p.lost - q.lost);
    if (!opts.length) { notes.push(`${c}: wedge ${dx}x${dy} px left (no side within the ${Math.round(maxTrim * 100)} % trim cap)`); continue; }
    trim[opts[0].side] = Math.max(trim[opts[0].side], opts[0].px);
    wedges.push({ corner: c, dx, dy, blocks: n, side: opts[0].side, px: opts[0].px });
  }
  return { trim, wedges, notes };
}

/**
 * Flag the corner blocks of view `id` (PJSR). Noise is the median |L(x+1,y) - L(x,y)|, which smooth nebula structure
 * barely moves (a block MAD flagged whole nebula corners on IC1805). A block is low-coverage at >= 2x the interior's
 * median noise (coverage <= 1/4), or near-black fill (median < 0.25 x the interior's darkest-fifth median).
 * Cached preps (2026-12-15): M33 and IC1396 corners 0.8-1.6x; IC1805 30D strips 2-3.6x.
 */
export async function measureCornerFlags(ctx, id, { block = 48, cap = 0.18, noiseRatio = 2 } = {}) {
  const r = await ctx.pjsr(`
    var img=ImageWindow.windowById('${id}').mainView.image, W=img.width, H=img.height, isC=img.isColor, B=${block};
    function L(x,y){ return isC ? 0.3*img.sample(x,y,0)+0.59*img.sample(x,y,1)+0.11*img.sample(x,y,2) : img.sample(x,y); }
    function st(x0,y0){ var d=[], v=[]; for(var y=y0;y<y0+B;y+=2) for(var x=x0;x<x0+B-1;x+=2){ var a=L(x,y); v.push(a); d.push(Math.abs(L(x+1,y)-a)); }
      d.sort(function(a,b){return a-b;}); v.sort(function(a,b){return a-b;}); return {noise:d[d.length>>1], med:v[v.length>>1]}; }
    var rn=[], rm=[];
    for(var gy=0; gy<6; gy++) for(var gx=0; gx<6; gx++){ var s=st(Math.floor(W*(0.20+gx*0.10)), Math.floor(H*(0.20+gy*0.10))); rn.push(s.noise); rm.push(s.med); }
    rn.sort(function(a,b){return a-b;}); rm.sort(function(a,b){return a-b;});
    var noiseThr=${noiseRatio}*rn[rn.length>>1], blackThr=0.25*rm[Math.floor(rm.length*0.2)];
    var nx=Math.floor(W*${cap}/B), ny=Math.floor(H*${cap}/B), out={}, C={tl:[0,0],tr:[1,0],bl:[0,1],br:[1,1]};
    for (var c in C){ var g=[]; for(var j=0;j<ny;j++){ var row=[]; for(var i=0;i<nx;i++){
        var x0=C[c][0] ? W-(i+1)*B : i*B, y0=C[c][1] ? H-(j+1)*B : j*B, s=st(x0, y0);
        row.push(s.noise>=noiseThr || s.med<blackThr ? 1 : 0); } g.push(row); }
      out[c]=g; }
    JSON.stringify({W:W, H:H, bw:B, bh:B, corners:out});`);
  const j = JSON.parse(String(r.outputs?.consoleOutput || '').trim() || '{}');
  if (!j.W) throw new Error(`corner measure failed on ${id}`);
  return j;
}

/**
 * Level the target's low-coverage zones against the sky across their boundary when the stack's coverage map is found,
 * then neutralise its colour on the empty sky (darkest interior blocks at full coverage). Full frame, linear, RGB only.
 * Opt out with config.prep.coverageLevel = false / config.prep.skyNeutral = false.
 */
async function skyAndCoverage(ctx, { config, targetName, log, noteApplied = () => {} }) {
  const F = config.files || {};
  let cov = null;
  try {
    const d = await ctx.pjsr(`var i=ImageWindow.windowById('${targetName}').mainView.image; JSON.stringify({W:i.width,H:i.height,c:i.isColor});`);
    const { W, H, c } = JSON.parse(d.outputs?.consoleOutput || '{}');
    if (!c) return null;
    if (!F.centerCrop) cov = findCoverageMap({ rgbPath: F.RGB || F.R, W, H, explicit: F.coverage || null });
    if (config.prep?.coverageLevel !== false && cov) {
      log('\n[PREP] Levelling low-coverage zones against the sky across their boundary...');
      const lv = await levelCoverage(ctx, targetName, cov);
      for (const z of lv) log(`  coverage ${z.level}: offsets R/G/B ${z.offsets.map(v => v.toFixed(5)).join('/')}`);
      if (lv.length) noteApplied('Low-coverage levelling', targetName, { zones: lv.map(z => z.level) });
    } else if (!cov) log(`  Coverage map: none found${F.centerCrop ? ' (centerCrop: offsets unknown)' : ''}; low-coverage zones not levelled`);
  } catch (e) { log(`  Coverage levelling: skipped (${e.message})`); }
  if (config.prep?.skyNeutral === false) return cov;
  try {
    const ns = await neutralizeSky(ctx, targetName, { cov, taper: false });
    log(`  Empty-sky neutralisation: ${ns.blocks} blocks, sky R/G/B ${ns.refs.map(v => v.toFixed(5)).join('/')} -> offsets ${ns.offsets.map(v => v.toFixed(5)).join('/')}`);
    noteApplied('Empty-sky neutralisation', targetName, { offsets: ns.offsets.map(v => +v.toFixed(6)) });
  } catch (e) { log(`  Empty-sky neutralisation: skipped (${e.message})`); }
  return cov;
}

/** Trim corner wedges off the target (and L / narrowband views of the same size) by one DynamicCrop each. */
async function cornerWedgeCrop(ctx, { targetName, hasL, log }) {
  const m = await measureCornerFlags(ctx, targetName);
  if (hasL) {   // L's own wedges count too: OR the flags
    try { const l = await measureCornerFlags(ctx, 'FILTER_L'); if (l.W === m.W && l.H === m.H) for (const c of Object.keys(m.corners)) m.corners[c] = m.corners[c].map((row, j) => row.map((v, i) => v || l.corners[c][j][i])); } catch { /* L only */ }
  }
  const { trim, wedges, notes } = cornerWedgeTrims(m);
  for (const n of notes) log(`  corner wedge: ${n}`);
  if (!wedges.length) { log('  Corner wedges: none'); return null; }
  for (const w of wedges) log(`  corner wedge ${w.corner}: ${w.dx}x${w.dy} px (${w.blocks} blocks) -> trim ${w.side} ${w.px} px`);
  const ids = [targetName].concat(hasL ? ['FILTER_L'] : []);
  try {
    const present = await ctx.pjsr(`['FILTER_Ha','FILTER_S','FILTER_O'].filter(function(id){ var w = ImageWindow.windowById(id); return !w.isNull && w.mainView.image.width === ${m.W} && w.mainView.image.height === ${m.H}; }).join(',');`);
    for (const id of String(present.outputs?.consoleOutput || '').split(',').filter(Boolean)) ids.push(id);
  } catch { /* none */ }
  const cropW = m.W - trim.left - trim.right, cropH = m.H - trim.top - trim.bottom;
  const cx = (trim.left + cropW / 2) / m.W, cy = (trim.top + cropH / 2) / m.H;
  for (const id of ids) {
    await ctx.pjsr(`
      var w=ImageWindow.windowById('${id}');
      ${WCS_CLEAR}
      var P=new DynamicCrop; P.centerX=${cx}; P.centerY=${cy}; P.width=${cropW / m.W}; P.height=${cropH / m.H};
      P.angle=0; P.scaleX=1; P.scaleY=1; P.noGUIMessages=true; P.executeOn(w.mainView); 'ok';`);
  }
  log(`  Corner wedges trimmed: ${m.W}x${m.H} -> ${cropW}x${cropH} (${ids.join(', ')})`);
  return { trim, wedges, x0: trim.left, y0: trim.top };
}

/** Pure helper: fractional DynamicCrop box for a pixel crop; null when it does not fit the image. */
export function centerCropBox(W, H, crop) {
  const width = Math.round(Number(crop?.width)), height = Math.round(Number(crop?.height));
  if (!(width > 0) || !(height > 0) || width > W || height > H) return null;
  const px = Number.isFinite(crop.cx) ? crop.cx : W / 2, py = Number.isFinite(crop.cy) ? crop.cy : H / 2;
  const x0 = Math.min(W - width, Math.max(0, Math.round(px - width / 2)));
  const y0 = Math.min(H - height, Math.max(0, Math.round(py - height / 2)));
  return { x0, y0, width, height, cx: (x0 + width / 2) / W, cy: (y0 + height / 2) / H, fw: width / W, fh: height / H };
}

async function centerCropViews(ctx, { targetName, hasL, crop, log }) {
  const ids = [targetName].concat(hasL ? ['FILTER_L'] : []);
  const dim = await ctx.pjsr(`var w=ImageWindow.windowById('${targetName}'); var i=w.mainView.image; i.width+'x'+i.height;`);
  const [W, H] = String(dim.outputs?.consoleOutput || '').trim().split('x').map(Number);
  const b = centerCropBox(W, H, crop);
  if (!b) throw new Error(`centerCrop ${JSON.stringify(crop)} does not fit ${W}x${H}`);
  for (const id of ids) {
    const r = await ctx.pjsr(`
      var w=ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('centerCrop: view not found: ${id}');
      ${WCS_CLEAR}
      var P=new DynamicCrop; P.centerX=${b.cx}; P.centerY=${b.cy}; P.width=${b.fw}; P.height=${b.fh}; P.angle=0; P.scaleX=1; P.scaleY=1;
      if(!P.executeOn(w.mainView)) throw new Error('centerCrop failed on ${id}');
      w.mainView.image.width+'x'+w.mainView.image.height;`);
    if (r.status === 'error') throw new Error(`centerCrop ${id}: ${r.error?.message}`);
    log(`  Center crop ${id}: ${W}x${H} -> ${String(r.outputs?.consoleOutput).trim()} (origin ${b.x0},${b.y0})`);
  }
  return { x0: b.x0, y0: b.y0 };
}

/**
 * Run deterministic prep on a config.
 * Returns { targetName, views: { rgb, l, ha, stars, starless_l }, stats, previews }
 *
 * @param {object} ctx - Bridge context
 * @param {object} config - Pipeline config
 * @param {object} opts - { outputDir, log }
 */
/**
 * Resolve BXT sharpen settings from the profile (WI-23). Sharpen runs only when
 * correct_only === false; strength falls back to 0.70 (the baseline all approved
 * images were produced with).
 */
export function resolveBxtOptions(brief, prep = {}) {
  const b = brief?.processingProfile?.tools?.BXT || {};
  const s = b.sharpen_nonstellar;
  return {
    correct_only: b.correct_only,
    sharpen_nonstellar: (typeof s === 'number' && isFinite(s)) ? s : 0.70,
    // BXT inherits the last run's settings, so the star sharpening is always set (2026-12-05). 0.25 = pass-2 default.
    sharpen_stars: (typeof b.sharpen_stars === 'number' && isFinite(b.sharpen_stars)) ? b.sharpen_stars : 0.25,
    enlarged: prep?.bxtEnlarged === true,   // config.prep.bxtEnlarged: every BXT pass on a 2x enlarged copy
  };
}

/** Number literal with at least 2 decimals (keeps the PJSR text identical to the legacy 0.70). */
function fmtNum(x) {
  const s = String(x);
  if (!s.includes('.')) return s + '.00';
  return /\.\d$/.test(s) ? s + '0' : s;
}

/** PJSR for the BXT sharpen step on a view, or null when the profile says correct-only. */
export function bxtSharpenPjsr(viewId, bxt) {
  if (!bxt || bxt.correct_only !== false) return null;
  return bxtPjsr(viewId, { sharpenStars: fmtNum(bxt.sharpen_stars ?? 0.25), sharpenNonstellar: fmtNum(bxt.sharpen_nonstellar) }, { enlarged: bxt.enlarged });
}


// ============================================================================
// Core-guarded stretch (2026-11-08, M81 run 8d9f420c): the prep Seti stretch handed the agent a core that was
// already flat (relContrast 0.020 RGB / 0.013 L vs the 0.10 finish gate); the agent raised it 4x to 0.086 and still
// failed, spending ~400 turns. Nothing downstream recovers structure the stretch flattened, so prep measures the core
// right after the stretch and, if it fails, re-stretches from the linear copy with core protection:
// Seti with its HDR soft-knee ENABLED (prep never enabled it before: the profile's headroom was ignored), stronger
// knee, then MultiscaleAdaptiveStretch with dynamic-range compression. First that passes wins, else the best.
// M74 (moderate core) passes the baseline (RGB relC 0.117) and is untouched.
// ============================================================================
async function coreProbe(ctx, viewId, cfg, nucInv) {
  let out;
  try { const c = await measureCoreContrast(ctx, viewId, 'galaxy_spiral', cfg); out = { relC: c.coreRelContrast ?? 0, white: c.coreWhiteFraction ?? 0, pass: !!c.pass, skipped: !!c.skipped }; }
  catch (e) { out = { relC: 0, white: 0, pass: false, error: e.message }; }
  if (nucInv) { try { const n = await measureNucleus(ctx, viewId, nucInv); out.nucSat = n.topSat; out.nucPeak = n.peak; } catch { /* mono or no nucleus */ } }
  return out;
}
// Colour-preserving core (2026-11-09): MTF-type stretches bleach bright cores (M81 prep nucleus saturation 0.010-0.024
// vs refs 0.07-0.18); ArcsinhStretch's principle — keep the linear R:G:B ratios at the stretched luminance — is applied
// only where the stretched luminance is bright (weight 0 below 0.35, 1 above 0.65), so sky/disc noise colour is untouched.
async function colourPreserveCore(ctx, viewId, linId, strength = 1) {
  const r = await ctx.pjsr(`
    var P = new PixelMath; P.useSingleExpression = false; P.symbols = 'Ls,Ll,k,w,m,r,g,b';
    var pre = 'Ls = 0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; Ll = max(1e-7, 0.2126*${linId}[0]+0.7152*${linId}[1]+0.0722*${linId}[2]); k = Ls/Ll; ' +
      'r = ${linId}[0]*k; g = ${linId}[1]*k; b = ${linId}[2]*k; m = max(1, max(r, max(g, b))); w = ${strength}*min(1, max(0, (Ls-0.35)/0.30)); ';
    P.expression = pre + '(1-w)*$T[0] + w*r/m'; P.expression1 = pre + '(1-w)*$T[1] + w*g/m'; P.expression2 = pre + '(1-w)*$T[2] + w*b/m';
    P.createNewImage = false; P.rescale = false; P.truncate = true;
    P.executeOn(ImageWindow.windowById('${viewId}').mainView); 'ok';`);
  if (r.status === 'error') throw new Error('colourPreserveCore: ' + (r.error?.message || 'PJSR error'));
}
// Nucleus-zone HDR (2026-11-09, M81 runs 4-6): the HDR knee over the whole bright range flattened the inner disc into
// a featureless beige plateau (critic: "plastic", lanes lost); only the nucleus needs protection. A = plain Seti
// stretch (keeps inner-disc lanes), B = HDR+colour core (unclipped, coloured nucleus); mask M from A's own luminance
// (0 below 0.60, 1 above 0.85, blurred) = exactly where the plain stretch saturates. Result = A*(1-M) + B*M.
async function nucleusZoneBlend(ctx, viewId, aId, { lo = 0.60, hi = 0.85, sigma = 15 } = {}) {
  const r = await ctx.pjsr(`
    var A = ImageWindow.windowById('${aId}'), T = ImageWindow.windowById('${viewId}'); if (A.isNull || T.isNull) throw new Error('nucleusZoneBlend: missing view');
    var o = ImageWindow.windowById('NZ_M'); if (!o.isNull) o.forceClose();
    var m = new ImageWindow(A.mainView.image.width, A.mainView.image.height, 1, 32, true, false, 'NZ_M');
    var P = new PixelMath; P.expression = 'L = 0.2126*${aId}[0]+0.7152*${aId}[1]+0.0722*${aId}[2]; min(1, max(0, (L-${lo})/${(hi - lo).toFixed(4)}))';
    P.symbols = 'L'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; P.executeOn(m.mainView);
    var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${sigma}; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(m.mainView);
    var Q = new PixelMath; Q.expression = '${aId}*(1-NZ_M) + $T*NZ_M'; Q.useSingleExpression = true; Q.createNewImage = false; Q.rescale = false; Q.truncate = true; Q.executeOn(T.mainView);
    var cov = m.mainView.image.mean(); m.forceClose(); JSON.stringify({ maskMean: cov });`);
  if (r.status === 'error') throw new Error('nucleusZoneBlend: ' + (r.error?.message || 'PJSR error'));
  return JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
}
/**
 * Stretch candidates tried by stretchWithCoreGuard, in order. colourCore=false (non-galaxy targets) drops the
 * galaxy-nucleus colour blends: they are tuned to a galaxy nucleus' saturation band, not a nebula core.
 */
function coreGuardTries(ctx, viewId, lin, { target, headroom, hdrOpts, profileStretch = {}, isL = false, colourCore = true, hdrInput = false }) {
  return [
    // HDR-merged master (files.RGBShort, 2026-11-24 M42_2): arcsinh on luminance first; the Seti knee maps the merged
    // core back to white (relC 0.026-0.036). Not for L (no colour) and not for ordinary masters.
    ...(hdrInput && !isL ? [1, 0.7].map(f => ({ name: f === 1 ? 'hdr asinh' : `hdr asinh x${f}`, run: () => asinhStretch(ctx, viewId, { targetMedian: target * f }) })) : []),
    // asinh keeps the core unclipped but smooth (starless prep view: relC ~0.03); HDRMT through a core mask adds the
    // local contrast. Small layer counts lift the fine structure the relC gradient measures.
    ...(hdrInput && !isL ? [[5, 2], [6, 3], [7, 2]].map(([L, it]) => ({ name: `hdr asinh x0.7+hdrmt${L}x${it}`, run: async () => {
      await asinhStretch(ctx, viewId, { targetMedian: target * 0.7 }); await maskedCoreHdrmt(ctx, viewId, { layers: L, iterations: it }); } })) : []),
    { name: 'seti', run: () => setiStretch(ctx, viewId, { targetMedian: target, hdrAmount: hdrOpts.hdrAmount, hdrKnee: hdrOpts.hdrKnee, hdrHeadroom: headroom }) },
    { name: 'seti+hdr', run: () => setiStretch(ctx, viewId, { targetMedian: target, hdrCompress: true, hdrAmount: hdrOpts.hdrAmount ?? 0.25, hdrKnee: hdrOpts.hdrKnee ?? 0.35, hdrHeadroom: Math.max(headroom, 0.10) }) },
    { name: 'seti+hdr strong', run: () => setiStretch(ctx, viewId, { targetMedian: target, hdrCompress: true, hdrAmount: 0.5, hdrKnee: 0.30, hdrHeadroom: Math.max(headroom, 0.12) }) },
    // colour-core strengths: full colour preservation overshot on M81 (nucleus sat 0.244 vs refs 0.066-0.176), so try
    // weaker blends; the ranking below prefers a nucleus near the refs' middle (0.12) inside 0.06-0.18.
    // HIGH-KNEE candidates first (2026-11-10, M81 run 7): the nucleus-zone BLEND left a grey ring around the nucleus
    // (the HDR version is darker than the plain stretch in the transition band). A soft knee placed HIGH (0.75-0.80)
    // compresses only the top of the range, continuously: the inner disc keeps the plain stretch, no seam.
    ...(!isL && colourCore ? [[0.80, 0.3], [0.75, 0.3], [0.80, 0.5]].map(([kn, k]) => ({ name: `seti+hdr knee${kn}+colour ${k}`, run: async () => {
      await setiStretch(ctx, viewId, { targetMedian: target, hdrCompress: true, hdrAmount: 0.6, hdrKnee: kn, hdrHeadroom: Math.max(headroom, 0.12) });
      await colourPreserveCore(ctx, viewId, lin, k);
    } })) : []),
    ...(!isL && colourCore ? [0.5, 0.3, 1.0].map(k => ({ name: `seti+hdr strong+colour core ${k}`, run: async () => { await setiStretch(ctx, viewId, { targetMedian: target, hdrCompress: true, hdrAmount: 0.5, hdrKnee: 0.30, hdrHeadroom: Math.max(headroom, 0.12) }); await colourPreserveCore(ctx, viewId, lin, k); } })) : []),
    { name: 'mas drc0.6', run: () => masStretch(ctx, viewId, { targetBackground: Math.min(0.5, target), dynamicRangeCompression: 0.6, contrastRecovery: true, scaleSeparation: 256, saturationEnabled: false, ...(profileStretch.mas || {}) }) },
    { name: 'mas drc0.85', run: () => masStretch(ctx, viewId, { targetBackground: Math.min(0.5, target), dynamicRangeCompression: 0.85, contrastRecovery: true, scaleSeparation: 256, saturationEnabled: false }) },
  ];
}

/** Candidate names, in order (pure; for tests and logs). */
export function coreGuardCandidateNames({ isL = false, colourCore = true, hdrInput = false } = {}) {
  return coreGuardTries(null, 'v', 'v__lin', { target: 0.1, headroom: 0.05, hdrOpts: {}, isL, colourCore, hdrInput }).map(t => t.name);
}

/**
 * Core-guard settings for the RGB stretch. Galaxies: the profile core_burn and the nucleus colour candidates.
 * Other classes (emission/reflection nebulae, SNRs, ...; added 2026-11-20 after M42's Trapezium region was
 * stretched to a flat white slab by the plain Seti stretch): no nucleus logic, and rel_contrast_hard defaults to
 * 0.22, the same per-class default the finish core-contrast gate applies (check_core_contrast).
 */
export function coreGuardSettings(brief) {
  const cb = brief?.processingProfile?.core_burn || {};
  if (isGalaxyBrief(brief)) return { coreCfg: brief?.processingProfile?.core_burn, colourCore: true };
  return { coreCfg: { ...cb, rel_contrast_hard: typeof cb.rel_contrast_hard === 'number' ? cb.rel_contrast_hard : 0.22 }, colourCore: false };
}

export async function stretchWithCoreGuard(ctx, viewId, o) {
  const { target, headroom, hdrOpts, coreCfg, log, force = false, profileStretch = {}, isL = false, nucInv = null, colourCore = true, hdrInput = false } = o;
  const NUC_MIN = 0.04;   // nucleus colour floor (refs 0.066-0.176); colour candidates only for RGB
  const hard = coreCfg?.rel_contrast_hard ?? 0.10;
  const lin = `${viewId}__lin`;
  await cloneImage(ctx, viewId, lin);
  // nucleus locator for the colour probe (the signal inventory runs after the stretch): brightest 48 px block of the
  // linear copy; size scale from the frame (only sets the measurement scale)
  let nucLoc = nucInv;
  if (!nucLoc && !isL && colourCore) {
    try {
      const q = await ctx.pjsr(`var img=ImageWindow.windowById('${lin}').mainView.image, B=48, best=-1, bx=0, by=0;
        for (var y=0; y+B<=img.height; y+=B) for (var x=0; x+B<=img.width; x+=B) { img.selectedRect=new Rect(x,y,x+B,y+B); var v; if (img.isColor) { img.selectedChannel=0; var a=img.median(); img.selectedChannel=1; var b=img.median(); img.selectedChannel=2; var c=img.median(); img.resetChannelSelection(); v=0.2126*a+0.7152*b+0.0722*c; } else v=img.median(); if (v>best){best=v;bx=x+B/2;by=y+B/2;} }
        img.resetSelections(); JSON.stringify({c:[bx,by],W:img.width,H:img.height});`);
      const j = JSON.parse(q.outputs?.consoleOutput?.trim() || '{}');
      if (j.c) nucLoc = { centre: j.c, rDet: Math.round(0.25 * Math.min(j.W, j.H)) };
    } catch { /* colour probe skipped */ }
  }
  const restore = async () => ctx.pjsr(`var s=ImageWindow.windowById('${lin}'), d=ImageWindow.windowById('${viewId}'); d.mainView.beginProcess(); d.mainView.image.assign(s.mainView.image); d.mainView.endProcess(); 'ok';`);
  const tries = coreGuardTries(ctx, viewId, lin, { target, headroom, hdrOpts, profileStretch, isL, colourCore, hdrInput });
  const results = [];
  let best = null;
  try {
    for (let i = 0; i < tries.length; i++) {
      if (i > 0) await restore();
      await tries[i].run();
      const c = await coreProbe(ctx, viewId, coreCfg, isL ? null : nucLoc);
      results.push({ method: tries[i].name, relC: +c.relC.toFixed(4), white: +(c.white || 0).toFixed(4), nucSat: c.nucSat != null ? +c.nucSat.toFixed(4) : null });
      log(`    [core-guard] ${viewId} ${tries[i].name}: core relContrast ${c.relC.toFixed(3)} (gate ${hard}) white ${(100 * (c.white || 0)).toFixed(1)}%${c.nucSat != null ? ` nucleus saturation ${c.nucSat.toFixed(3)} (>= ${NUC_MIN})` : ''}`);
      const nucOk = c.nucSat == null || c.nucSat >= NUC_MIN;
      const ok = c.relC >= hard && (c.white || 0) < (coreCfg?.white_hard ?? 0.15) && nucOk && (c.nucSat == null || c.nucSat <= 0.18);
      if (i === 0 && (ok || c.skipped) && !force) { best = { i, ...c }; break; }
      // Rank: a core with almost no white clipping (<= 5 %) beats any clipped one (M81: the plain stretch had the
      // highest relC 0.021 but 14 % white = the blown oval; Seti+HDR 0.018 with 0.6 %), then the higher relC.
      // relC is raised later by the agent's core work (4x on M81); a clipped nucleus cannot be recovered.
      // rank: (1) no white clipping (<= 5 %), (2) a coloured nucleus (>= NUC_MIN; burnt nuclei turn white),
      // (3) higher relC. 2026-11-09: M81 run 1/2 nuclei were white (0.014/0.019) although white-clip was low.
      // (2b) nucleus colour inside the reference band 0.06-0.18, closest to 0.12 (refs' middle) wins among those.
      const inBand = (v) => v == null || (v >= 0.06 && v <= 0.18);
      // inside the band, core contrast decides (the nucleus-zone blend keeps the plain-stretch inner disc: higher relC)
      const rank = (r) => [((r.white || 0) <= 0.05) ? 1 : 0, (r.nucSat == null || r.nucSat >= NUC_MIN) ? 1 : 0, inBand(r.nucSat) ? 1 : 0, r.relC, r.nucSat == null ? 0 : -Math.abs(r.nucSat - 0.12)];
      const better = (a, b) => { const ra = rank(a), rb = rank(b); for (let q = 0; q < ra.length; q++) if (ra[q] !== rb[q]) return ra[q] > rb[q]; return false; };
      if (!best || better(c, best)) best = { i, ...c };
      if (ok) break;
    }
    if (best.i !== results.length - 1) { await restore(); await tries[best.i].run(); }
    log(`    [core-guard] ${viewId}: using ${tries[best.i].name} (relC ${best.relC.toFixed(3)}, white ${(100 * (best.white || 0)).toFixed(1)}%)`);
    return { method: tries[best.i].name, relC: best.relC, white: best.white, results, triggered: results.length > 1 };
  } finally { await closeImage(ctx, lin).catch(() => {}); }
}

/** Seti HDR params from the profile stretch block. */
export function resolveHdrOptions(brief) {
  const s = brief?.processingProfile?.stretch || {};
  return { hdrAmount: s.hdr_amount ?? 0.25, hdrKnee: s.hdr_knee ?? 0.35 };
}

/**
 * Resolve the SPCC curve profile (config.spcc > equipment.json; config.spcc required for a
 * colour master) and load the curves from PixInsight's spectrum databases. If the database
 * cannot be read, the default mono profile falls back to the bundled Astronomik/IMX571 curves.
 */
async function prepareSpccCurves(config, log) {
  // `"spcc": { "precalibrated": true }`: the master was colour-calibrated before it reached the pipeline (e.g. a
  // mosaic whose tiles came from different cameras, each SPCC'd with its own curves). One SPCC on the joined image
  // would re-balance every tile with one camera's curves, so prep skips it (and run_spcc refuses).
  if (config.spcc?.precalibrated === true) {
    log('[PREP] spcc.precalibrated: the master is already colour-calibrated; SPCC will be skipped.');
    return { precalibrated: true, profile: null };
  }
  const equipPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../equipment.json');
  const equip = fs.existsSync(equipPath) ? (JSON.parse(fs.readFileSync(equipPath, 'utf-8')).spcc || {}) : {};
  const profile = resolveSpccProfile(config, equip);
  try {
    return { profile, filterSet: profile.filterSet, curves: loadSpccCurves(profile) };
  } catch (e) {
    const bundled = profile.red === 'Astronomik Deep Sky R' && profile.qe === 'Sony IMX411/455/461/533/571'
      && profile.whiteRef === 'Average Spiral Galaxy';
    if (!bundled || !/ENOENT/.test(e.message)) throw e;
    log(`[PREP] PixInsight spectrum database unreadable (${e.message}); using bundled Astronomik/IMX571 curves.`);
    return { profile, filterSet: profile.filterSet, curves: (await import('../../scripts/spcc-curves.mjs')).default };
  }
}

export async function runDeterministicPrep(ctx, config, opts = {}) {
  const log = opts.log || console.log;
  const F = config.files;
  // RC-Astro preflight (both prep paths run BXT/NXT/SXT): an unlicensed tool returns executeOn()=false without
  // throwing, so stop here with a clear message instead of discovering it mid-prep.
  await checkRcAstro(ctx, log);
  // Mono narrowband masters (SHO / HOO) have their own prep: no SPCC, unlinked
  // per-channel stretch, palette composite. See narrowband-prep.mjs.
  if (detectNarrowbandWorkflow(F)) {
    await noteObjects({ ctx, config, from: { path: F.Ha || F.H }, dir: opts.runDir || opts.outputDir || '/tmp/prep', log: opts.log });   // nothing is cropped there
    return runNarrowbandPrep(ctx, config, opts);
  }
  const targetName = F.targetName || 'Target';
  const hasL = !!(F.L?.trim());
  const hasHa = !!(F.Ha?.trim());
  // SPCC curves resolved up front so a bad / missing profile fails before any processing.
  const spcc = await prepareSpccCurves(config, log);
  const outputDir = opts.outputDir || '/tmp/prep';
  fs.mkdirSync(outputDir, { recursive: true });

  // Extract stretch parameters from processing profile (via brief)
  const brief = opts.brief;
  const profileStretch = brief?.processingProfile?.stretch || {};
  const rgbTarget = profileStretch.target_median || 0.10;
  const headroom = profileStretch.headroom || 0.05;
  const lTarget = Math.min(0.30, rgbTarget * 3);  // L always brighter than RGB for LRGB
  const haTarget = rgbTarget * 1.5;
  log(`[PREP] Stretch targets from profile: RGB=${rgbTarget}, L=${lTarget.toFixed(2)}, Ha=${haTarget.toFixed(2)}, headroom=${headroom}`);

  // Linear/post-stretch NXT strengths from the profile (was hardcoded 0.30/0.25, which
  // IGNORED the profile and over-softened faint IFN before it could be stretched).
  // reflection_nebula -> 0.15/0.20: gentle linear pass preserves faint L dust; the
  // MANDATORY final NXT (creative agent, after lift_dust) cleans the amplified grain.
  const nxtOfProfile = () => { const n = brief?.processingProfile?.tools?.NXT || {}; return [typeof n.denoise_linear === 'number' ? n.denoise_linear : 0.30, typeof n.denoise_post_stretch === 'number' ? n.denoise_post_stretch : 0.25]; };
  let [nxtLinear, nxtPost] = nxtOfProfile();
  log(`[PREP] NXT from profile: linear=${nxtLinear}, post-stretch=${nxtPost}`);
  const bxt = resolveBxtOptions(brief, config.prep);
  const hdrOpts = resolveHdrOptions(brief);
  log(`[PREP] BXT from profile: ${bxt.correct_only === false ? 'sharpen_nonstellar=' + bxt.sharpen_nonstellar : 'correct-only (no sharpen)'}${bxt.enlarged ? ', on a 2x enlarged copy' : ''}; Seti HDR amount=${hdrOpts.hdrAmount} knee=${hdrOpts.hdrKnee}`);

  // ========================================================================
  // DISK SPACE CHECK — refuse to start if < 20 GB free
  // ========================================================================
  try {
    const dfOut = execSync('df -k /').toString();
    const lines = dfOut.trim().split('\n');
    const cols = lines[1].split(/\s+/);
    const availKB = parseInt(cols[3], 10);
    const availGB = availKB / 1024 / 1024;
    if (availGB < 5) {
      throw new Error(`Not enough disk space: ${availGB.toFixed(1)} GB free (minimum: 5 GB). Clean up ~/.pixinsight-mcp/runs/ or prep-cache.`);
    }
    log(`[PREP] Disk space: ${availGB.toFixed(1)} GB free`);
  } catch (e) {
    if (e.message.includes('Not enough disk space')) throw e;
    log(`[PREP] Disk space check skipped: ${e.message}`);
  }

  // Sensor-clipped linear core (M42 Trapezium, 2026-11-23): scan the INPUT master(s) before any processing (BXT /
  // SPCC / NXT break the plateau up). When found, the finish relC check becomes advisory via
  // brief.processingProfile.core_burn (agents/ops/clipped-core.mjs). Opt out with config.prep.clippedCoreCheck = false.
  let clippedCore = null;
  if (config.prep?.clippedCoreCheck !== false && brief) {
    try {
      const m = await measureClippedCoreMasters(ctx, F);
      const v = clippedCoreVerdict(m);
      log(clippedCoreReport(m?.file || targetName, v));
      clippedCore = { ...v, file: m?.file, flagged: applyClippedCoreToBrief(brief, v) };
    } catch (e) { log(`  Clipped-core scan: skipped (${e.message})`); }
  }
  // HDR-merged master: relC advisory too (opt out with config.prep.hdrCoreAdvisory = false).
  if (brief && F.RGBShort?.trim?.() && config.prep?.hdrCoreAdvisory !== false) {
    const changed = applyHdrCoreToBrief(brief, { short: path.basename(F.RGBShort) });
    log(`  HDR-merged master: finish relC check is advisory${changed ? '' : ' (already advisory)'}; white/desaturated/cooked-core gates stay blocking`);
  }

  // ========================================================================
  // PHASE 1 CACHE — only the deterministic open/align/combine is cached.
  // Gradient correction (agentic, via opts.onAfterCombine) + SPCC/stretch/etc
  // run fresh every time, so gradient scale decisions can vary per run.
  // ========================================================================
  const cacheKey = computeCacheKey(config, brief);
  const phase1Key = cacheKey + '_p1';
  log(`\n[PREP] Cache key: ${cacheKey} (phase 1: ${phase1Key})`);

  let phase1FromCache = false;
  const p1cached = await loadFromCache(ctx, config, phase1Key, log);
  if (p1cached) {
    log('[PREP] === PHASE 1 LOADED FROM CACHE (open/align/combine skipped) ===');
    phase1FromCache = true;
    // The phase-1 cache stores only the combined RGB + linear L. Ha (if present)
    // is NOT cached, so on a cache hit FILTER_Ha would be missing and prep-B's Ha
    // processing fails with "null view". Re-open Ha from source here, mirroring
    // the Step-1 aux-window handling, and dimension-match it to the cached RGB.
    if (hasHa && F.Ha?.trim()) {
      log('[PREP] Cache hit: re-opening FILTER_Ha from source (not cached)...');
      try {
        const beforeHa = (await ctx.listImages()).map(i => i.id);
        await ctx.send('open_image', '__internal__', { filePath: F.Ha });
        const newHa = (await ctx.listImages()).filter(i => !beforeHa.includes(i.id));
        const isAux = (id) => /crop_mask|rejection_low|rejection_high/i.test(id);
        const mainHa = newHa.find(i => /integration/i.test(i.id) && !isAux(i.id)) || newHa.find(i => !isAux(i.id)) || newHa[0];
        for (const v of newHa) {
          if (mainHa && v.id === mainHa.id) continue;
          await ctx.pjsr(`var w=ImageWindow.windowById('${v.id}');if(!w.isNull)w.forceClose();`);
        }
        if (mainHa && mainHa.id !== 'FILTER_Ha') {
          await ctx.pjsr(`var w=ImageWindow.windowById('${mainHa.id}');if(!w.isNull)w.mainView.id='FILTER_Ha';`);
        }
        // REGISTER Ha to the cached reference (2026-11-09, M81 run 3: the old centre-crop left Ha ~150 px / 0.39 deg
        // off the cached RGB — a false red blob beside the nucleus, and Ha-knot positions that meant nothing).
        // StarAlignment onto the cached linear L (else the combined RGB) outputs the reference geometry.
        if (!F.haIsStretched) {
          const refId = hasL ? 'FILTER_L' : targetName;
          const tmpDir = path.join(opts.runDir || '/tmp', 'tmp_align_ha');
          fs.mkdirSync(tmpDir, { recursive: true });
          const tmpRef = path.join(tmpDir, 'ha_ref.xisf'), tmpTgt = path.join(tmpDir, 'FILTER_Ha.xisf'), out = path.join(tmpDir, 'aligned_FILTER_Ha.xisf');
          const q = (x) => x.replace(/'/g, "\\'");
          await ctx.pjsr(`var w=ImageWindow.windowById('${refId}');var id=w.mainView.id;w.saveAs('${q(tmpRef)}',false,false,false,false);w.mainView.id=id;'ok';`);
          await ctx.pjsr(`var w=ImageWindow.windowById('FILTER_Ha');w.saveAs('${q(tmpTgt)}',false,false,false,false);w.mainView.id='FILTER_Ha';'ok';`);
          try { fs.unlinkSync(out); } catch { /* */ }
          await ctx.pjsr(`
            var P=new StarAlignment;
            P.referenceImage='${q(tmpRef)}';P.referenceIsFile=true;
            P.targets=[[true,true,'${q(tmpTgt)}']];
            P.outputDirectory='${q(tmpDir)}';P.outputPrefix='aligned_';P.outputPostfix='';
            P.overwriteExistingFiles=true;P.onError=StarAlignment.prototype.Continue;
            P.useTriangles=true;P.polygonSides=5;P.sensitivity=0.50;P.noGUIMessages=true;
            P.distortionCorrection=${F.distortionCorrection ? 'true' : 'false'};P.generateDrizzleData=false;
            P.executeGlobal();`);
          if (fs.existsSync(out)) {
            await ctx.pjsr(`var w=ImageWindow.windowById('FILTER_Ha');if(!w.isNull)w.forceClose();`);
            const before2 = (await ctx.listImages()).map(i => i.id);
            await ctx.send('open_image', '__internal__', { filePath: out });
            const new2 = (await ctx.listImages()).filter(i => !before2.includes(i.id));
            for (const v of new2) if (/crop_mask/i.test(v.id)) await ctx.pjsr(`var w=ImageWindow.windowById('${v.id}');if(!w.isNull)w.forceClose();`);
            const haW = new2.find(v => !/crop_mask/i.test(v.id));
            if (haW && haW.id !== 'FILTER_Ha') await ctx.pjsr(`var w=ImageWindow.windowById('${haW.id}');if(!w.isNull)w.mainView.id='FILTER_Ha';`);
            log(`  Ha registered to ${refId} (StarAlignment) on the cache-hit path.`);
          } else {
            throw new Error('Ha StarAlignment produced no output on the cache-hit path — refusing an unregistered Ha');
          }
        }
        log('  FILTER_Ha restored.');
      } catch (e) {
        log(`  WARN: failed to re-open/register Ha from cache path: ${e.message} — Ha DROPPED (an unregistered Ha paints false knots)`);
        await ctx.pjsr(`var w=ImageWindow.windowById('FILTER_Ha');if(!w.isNull)w.forceClose();'ok';`).catch(() => {});
      }
    }
  } else {
    log('[PREP] Phase 1 cache MISS — running open/align/combine...');
  }

  // Helper: run PJSR and abort on error
  async function pjsrOrDie(script, stepName) {
    const r = await ctx.pjsr(script);
    if (r.status === 'error') {
      throw new Error(`[PREP] ${stepName} FAILED: ${r.error?.message || 'unknown error'}`);
    }
    return r;
  }

  const result = {
    targetName,
    views: {},
    stats: {},
    previews: {},
    applied: [],   // WI-23 provenance: {step, view, params}
  };
  const noteApplied = (step, view, params) => result.applied.push({ step, view, params });
  if (clippedCore) {
    result.clippedCore = clippedCore;
    if (clippedCore.flagged) noteApplied('Sensor-clipped core flag', clippedCore.file, { blobPx: clippedCore.largestBlobPx, bbox: clippedCore.bbox, relC: 'advisory' });
  }

  // ===== PHASE 1 (cacheable): open / align / combine RGB =====
  if (!phase1FromCache) {
  // ========================================================================
  // STEP 0: Close ALL open images — start clean
  // ========================================================================
  log('\n[PREP] Step 0: Closing all open images...');
  const existingImgs = await ctx.listImages();
  if (existingImgs.length > 0) {
    log(`  Closing ${existingImgs.length} stale image(s): ${existingImgs.map(i => i.id).join(', ')}`);
    for (const img of existingImgs) {
      await ctx.pjsr(`var w=ImageWindow.windowById('${img.id}');if(!w.isNull)w.forceClose();`).catch(() => {});
    }
  }

  // ========================================================================
  // STEP 1: Open all masters (with channel swap if configured)
  // ========================================================================
  log('\n[PREP] Step 1: Opening masters...');

  const colourMaster = colourMasterPath(F);
  if (colourMaster) log(`  Colour master: ${path.basename(colourMaster)} (no R/G/B combine)`);
  const masters = prepMasters(F, log);

  for (const m of masters) {
    if (!m.path?.trim()) continue;
    log(`  Opening ${m.key}: ${path.basename(m.path)} → ${m.id}`);
    const beforeOpen = (await ctx.listImages()).map(i => i.id);
    await ctx.send('open_image', '__internal__', { filePath: m.path });
    // Identify all newly-opened views. XISF masters can bring sub-windows:
    // crop_mask (autocrop files) and/or rejection_low/rejection_high
    // (full-frame integrations). Keep the integration, close everything else.
    const afterOpen = await ctx.listImages();
    const newViews = afterOpen.filter(i => !beforeOpen.includes(i.id));
    const isAux = (id) => /crop_mask|rejection_low|rejection_high/i.test(id);
    const mainView = newViews.find(i => /integration/i.test(i.id) && !isAux(i.id))
      || newViews.find(i => !isAux(i.id))
      || newViews[0];
    for (const v of newViews) {
      if (mainView && v.id === mainView.id) continue;
      await ctx.pjsr(`var w=ImageWindow.windowById('${v.id}');if(!w.isNull)w.forceClose();`);
    }
    if (mainView && mainView.id !== m.id) {
      await ctx.pjsr(`var w=ImageWindow.windowById('${mainView.id}');if(!w.isNull)w.mainView.id='${m.id}';`);
    }
  }

  // ========================================================================
  // STEP 2: Check dimensions and align
  // ========================================================================
  log('\n[PREP] Step 2: Checking dimensions...');

  const dimScript = masters.filter(m => m.path?.trim()).map(m =>
    `var w_${m.key}=ImageWindow.windowById('${m.id}'); var d_${m.key}=w_${m.key}.isNull?'missing':w_${m.key}.mainView.image.width+'x'+w_${m.key}.mainView.image.height;`
  ).join(' ') + ' JSON.stringify({' + masters.filter(m => m.path?.trim()).map(m => `${m.key}:d_${m.key}`).join(',') + '});';

  const dimR = await ctx.pjsr(dimScript);
  const dims = JSON.parse(dimR.outputs?.consoleOutput || '{}');
  log(`  Dimensions: ${JSON.stringify(dims)}`);

  const refDim = dims.R;
  // Skip alignment for pre-stretched Ha (user provides it already aligned/cropped)
  const haIsStretched = !!(F.haIsStretched);
  // config.files.forceAlign: register every channel to R even when dimensions match (borrowed
  // masters integrated separately showed red/cyan star fringes on M101, 2026-10-29).
  const forceAlign = !!F.forceAlign;
  const needsAlign = masters.filter(m => m.path?.trim() && (forceAlign || dims[m.key] !== refDim) && dims[m.key] !== 'missing' && m.key !== 'R' && !(m.key === 'Ha' && haIsStretched));
  if (forceAlign) log('  forceAlign: registering all channels to R (distortion correction ' + (F.distortionCorrection ? 'on' : 'off') + ')');

  if (needsAlign.length > 0) {
    log(`  Aligning ${needsAlign.map(m => m.key).join(', ')} to R...`);
    for (const m of needsAlign) {
      log(`    Aligning ${m.key}...`);
      // Use the align_to_reference tool handler logic but inline
      const tmpDir = path.join(opts.runDir || '/tmp', 'tmp_align');
      fs.mkdirSync(tmpDir, { recursive: true });

      const tmpRef = path.join(tmpDir, 'FILTER_R.xisf');
      const tmpTgt = path.join(tmpDir, `${m.id}.xisf`);

      // Save ref and target
      await ctx.pjsr(`var w=ImageWindow.windowById('FILTER_R');w.saveAs('${tmpRef.replace(/'/g, "\\'")}',false,false,false,false);if(w.mainView.id!=='FILTER_R')w.mainView.id='FILTER_R';'ok';`);
      await ctx.pjsr(`var w=ImageWindow.windowById('${m.id}');w.saveAs('${tmpTgt.replace(/'/g, "\\'")}',false,false,false,false);if(w.mainView.id!=='${m.id}')w.mainView.id='${m.id}';'ok';`);

      // StarAlignment
      await ctx.pjsr(`
        var P=new StarAlignment;
        P.referenceImage='${tmpRef.replace(/'/g, "\\'")}';P.referenceIsFile=true;
        P.targets=[[true,true,'${tmpTgt.replace(/'/g, "\\'")}']];
        P.outputDirectory='${tmpDir.replace(/'/g, "\\'")}';P.outputPrefix='aligned_';P.outputPostfix='';
        P.overwriteExistingFiles=true;P.onError=StarAlignment.prototype.Continue;
        P.useTriangles=true;P.polygonSides=5;P.sensitivity=0.50;P.noGUIMessages=true;
        P.distortionCorrection=${F.distortionCorrection ? 'true' : 'false'};P.generateDrizzleData=false;   // config.files.distortionCorrection: true for borrowed/drizzled sets with field distortion (channel fringing on M101, 2026-10-29)
        P.executeGlobal();
      `);

      // Open the correct aligned file
      const alignedPath = path.join(tmpDir, `aligned_${m.id}.xisf`);
      if (fs.existsSync(alignedPath)) {
        await ctx.pjsr(`var w=ImageWindow.windowById('${m.id}');if(!w.isNull)w.forceClose();`);
        const opened = await ctx.send('open_image', '__internal__', { filePath: alignedPath });
        // Rename the window the open call returned (PI 1.9.5 names aligned files 'ImageNN',
        // so searching ids for 'aligned' found nothing and the combine then saw ImageNN views, 2026-10-29).
        const imgs2 = await ctx.listImages();
        for (const cm of imgs2.filter(i => i.id.includes('crop_mask'))) {
          await ctx.pjsr(`var w=ImageWindow.windowById('${cm.id}');if(!w.isNull)w.forceClose();`);
        }
        const openedId = opened.outputs?.id || imgs2.find(i => i.id.includes('aligned'))?.id;
        if (openedId && openedId !== m.id) {
          await ctx.pjsr(`var w=ImageWindow.windowById('${openedId}');if(!w.isNull)w.mainView.id='${m.id}';`);
        }
        const chk = await ctx.pjsr(`ImageWindow.windowById('${m.id}').isNull ? 'MISSING' : 'OK'`);
        if ((chk.outputs?.consoleOutput || '') !== 'OK') throw new Error(`alignment of ${m.key}: window '${m.id}' missing after rename (opened id: ${openedId})`);
        log(`    ${m.key} aligned OK (${openedId} -> ${m.id})`);
      } else {
        log(`    WARNING: aligned file not found for ${m.key}`);
      }
    }
  } else {
    log('  All dimensions match — no alignment needed');
  }

  // ========================================================================
  // STEP 3: Combine RGB
  // ========================================================================
  if (colourMaster) {
    // Colour master: already one RGB image (aligned by construction) - just give it the target's view id.
    log('\n[PREP] Step 3: Colour master - no combine needed');
    await ctx.pjsr(`var w=ImageWindow.windowById('FILTER_R');if(!w.isNull&&w.mainView.id!=='${targetName}')w.mainView.id='${targetName}';'ok';`);
    const chk = await ctx.pjsr(`var w=ImageWindow.windowById('${targetName}'); (w.isNull?'MISSING':(w.mainView.image.isColor?'COLOR':'MONO'));`);
    const st = chk.outputs?.consoleOutput || '';
    if (st !== 'COLOR') throw new Error(`files.RGB must be a colour image (got ${st || 'nothing'}): ${colourMaster}`);
  } else {
  log('\n[PREP] Step 3: Combining RGB...');
  const beforeIds = (await ctx.listImages()).map(i => i.id);
  const combineR = await ctx.pjsr(`
    var P=new ChannelCombination;
    P.colorSpace=ChannelCombination.prototype.RGB;
    P.channels=[[true,'FILTER_R'],[true,'FILTER_G'],[true,'FILTER_B']];
    P.executeGlobal();
    'CC_done';
  `);
  // Find new color image (wasn't in beforeIds)
  const afterImgs = await ctx.listImages();
  const newColor = afterImgs.find(i => i.isColor && !beforeIds.includes(i.id)) || afterImgs.find(i => i.isColor);
  if (newColor) {
    if (newColor.id !== targetName) {
      await ctx.pjsr(`ImageWindow.windowById('${newColor.id}').mainView.id='${targetName}';`);
    }
    log(`  Combined → ${targetName} (${newColor.width}x${newColor.height})`);
  } else {
    const views = afterImgs.map(v => v.id + '(' + (v.isColor?'color':'mono') + ')').join(', ');
    throw new Error(`ChannelCombination produced no color image. Views: ${views}`);
  }

  // Close individual channels
  for (const id of ['FILTER_R', 'FILTER_G', 'FILTER_B']) {
    await ctx.pjsr(`var w=ImageWindow.windowById('${id}');if(!w.isNull)w.forceClose();`).catch(() => {});
  }
  }

    // ====================================================================
    // WCS copy (RELIABLE PATH) — copy R's astrometric solution onto the combined
    // RGB NOW, while geometry still matches R (both full-frame, pre-autocrop). The
    // subsequent DynamicCrop (Step 3b) carries the solution through the crop, and
    // the phase-1 cache then stores a WCS-bearing image. This makes SPCC reliable
    // instead of depending on the intermittent post-autocrop plate-solve fallback
    // (which fails when the cropped combined no longer matches the full-frame R).
    // ====================================================================
    const earlyWcs = await ctx.pjsr(`
      var srcArr = ImageWindow.open('${referenceMasterPath(F).replace(/'/g, "\\'")}');
      var src = null;
      if (srcArr && srcArr.length) {
        for (var k=0;k<srcArr.length;k++){ var sid=srcArr[k].mainView.id; if(sid.indexOf('integration')>=0 && sid.indexOf('rejection')<0 && !src) src=srcArr[k]; }
        if(!src) src=srcArr[0];
      }
      var tgt=ImageWindow.windowById('${targetName}');
      var ok=false;
      if(src && !src.isNull && !tgt.isNull){
        var si=src.mainView.image, ti=tgt.mainView.image;
        if(si.width===ti.width && si.height===ti.height && src.hasAstrometricSolution){
          tgt.mainView.beginProcess();
          tgt.keywords=src.keywords;
          tgt.copyAstrometricSolution(src);
          // Old masters (PI 1.8.9 era) carry the solution as XISF properties only, no WCS
          // keywords; SPCC on 1.9.5 then reports "no valid astrometric solution". Regenerate.
          try { tgt.updateAstrometryMetadata(); } catch (e) {}
          try { tgt.regenerateAstrometricSolution(); } catch (e) {}
          tgt.mainView.endProcess();
          ok = tgt.hasAstrometricSolution;
        }
      }
      if (srcArr) { for (var k=0;k<srcArr.length;k++){ if(!srcArr[k].isNull) srcArr[k].forceClose(); } }
      var ws2=ImageWindow.windows;
      for(var j=0;j<ws2.length;j++){ if(ws2[j].mainView.id.indexOf('crop_mask')>=0) ws2[j].forceClose(); }
      ok ? 'WCS_EARLY_OK' : 'WCS_EARLY_SKIP';
    `);
    log('  WCS from R → combined (pre-autocrop): ' + ((earlyWcs.outputs?.consoleOutput || '').includes('WCS_EARLY_OK') ? 'copied' : 'skipped (no WCS / geometry)'));

    // AUTOCROP MOVED to AFTER SPCC (prep-B). Cropping (DynamicCrop AND Crop) DROPS
    // the astrometric solution in this PI build (verified 2026-06-23), so SPCC must
    // run on the full-frame combined while its WCS is still valid. The combined +
    // L stay full-frame through gradient/BXT/SPCC; autoCropViews() trims them right
    // after SPCC. Bonus: a full-frame combined matches R, so the prep-B WCS copy
    // works without depending on the flaky plate-solve. (autoCropViews defined at
    // module scope; called post-SPCC; gated on F.autoCropBorder.)

    // ====================================================================
    // Save PHASE 1 cache: linear combined RGB (+ linear L). NO gradient yet.
    // ====================================================================
    const p1result = { targetName, views: { rgb: targetName } };
    if (hasL) p1result.views.l = 'FILTER_L';
    log('\n[PREP] Saving phase 1 cache (linear combined RGB + L)...');
    try { await saveToCache(ctx, config, phase1Key, p1result, log); }
    catch (e) { log(`  Phase 1 cache save failed (non-fatal): ${e.message}`); }
  } // ===== end PHASE 1 =====

  // ========================================================================
  // GRADIENT CORRECTION — agentic (onAfterCombine hook) or default.
  // Runs on the LINEAR combined RGB (+ L) BEFORE SPCC/stretch, where gradients
  // bias color calibration and get amplified by the stretch.
  // ========================================================================
  // The picture as it came from stacking, for the stars that filled the camera; a file, deleted after star removal. Opt out with config.prep.clippedStars = false.
  let untouched = null; const untouchedAt = { x0: 0, y0: 0 }, forget = () => { if (untouched) fs.rmSync(untouched, { force: true }); untouched = null; };
  if (mayMendStars(brief) && config.prep?.clippedStars !== false && config.prep?.starNebulae !== false) try { const f = path.join(opts.runDir || outputDir, 'untouched.xisf'); await saveView(ctx, targetName, f); untouched = f; } catch (e) { log(`  The untouched picture could not be kept (${e.message}); clipped stars keep their colour`); }
  if (opts.onAfterCombine) {
    log('\n[PREP] === Gradient phase: handing linear views to agent ===');
    await opts.onAfterCombine({ ctx, targetName, hasL, hasHa, rgbTarget });
    if (brief?._milkyWay) { [nxtLinear, nxtPost] = nxtOfProfile(); log(`[PREP] A Milky Way field from here on: NXT linear=${nxtLinear}, post-stretch=${nxtPost}`); }
  } else {
    log('\n[PREP] Default gradient correction (GC on RGB, GC on L)...');
    await runGC(ctx, targetName);
    if (hasL) await runGC(ctx, 'FILTER_L');
  }

  if (!mendsStars(brief)) forget();

  // Fixed column pattern (undithered DSLR stacks, NGC2024 2046e669): measured per channel, removed only above the
  // threshold (agents/ops/column-pattern.mjs). Opt out with config.prep.columnPattern = false.
  if (config.prep?.columnPattern !== false) {
    for (const v of [targetName, ...(hasL ? ['FILTER_L'] : [])]) {
      try {
        const cp = await removeColumnPattern(ctx, v);
        log(columnPatternReport(v, cp));
        if (cp.applied) noteApplied('Column pattern removal', v, { ratios: cp.channels.map(c => +c.ratio.toFixed(3)), window: cp.window });
      } catch (e) { log(`  Column pattern ${v}: skipped (${e.message})`); }
    }
  }

  // ========================================================================
  // STEP 4: Linear processing on RGB (gradient already corrected above)
  // ========================================================================
  log('\n[PREP] Step 4: Linear processing on RGB...');

  // Optional subject framing (config.files.centerCrop = { width, height, cx?, cy? } in pixels, no resampling).
  // Done here, BEFORE solve/SPCC: cropping drops an astrometric solution, the gradient model has already
  // used the full field, and a sparse full frame with reducer distortion can fail the initial alignment
  // while its centre solves (M74, 2026-11-07: 9508x6291 failed at any seed, 4000x4000 and 6000x4500 solved).
  if (F.centerCrop) Object.assign(untouchedAt, await centerCropViews(ctx, { targetName, hasL, crop: F.centerCrop, log }));

  // Background neutralization — always once, after gradient correction, before
  // SPCC (SPCC wants a neutral background reference). Runs in both the agentic
  // and default gradient paths.
  const skySteps = skyStepsFor(brief, config);
  if (skySteps.neutralize) {
    log('  Background neutralization...');
    await ctx.pjsr(`
      var P=new BackgroundNeutralization;
      P.executeOn(ImageWindow.windowById('${targetName}').mainView);
    `).catch(() => log('  BN skipped'));
  } else log('  Background neutralization, SPCC and the search for empty sky are left out: the catalogue has set the ground and the white of this Milky Way field');

  // WI-26 D: field-dependent PSF map on LINEAR data, before the BXT correct-only pass (advisory)
  await recordPsfField(ctx, targetName, brief, 'before_bxt_correct', log);

  // BXT correct
  log('  BXT correct...');
  await pjsrOrDie(bxtPjsr(targetName, { correctOnly: true }, { enlarged: bxt.enlarged }), 'BXT correct on RGB');
  noteApplied('BXT correct', targetName, { correct_only: true, ...(bxt.enlarged && { enlarged: true }) });
  await recordPsfField(ctx, targetName, brief, 'after_bxt_correct', log);

  // Ensure WCS astrometric solution for SPCC.
  // FAST PATH: the WCS was copied onto the combined pre-autocrop (and carried
  // through DynamicCrop), or restored from cache — so it's usually already here.
  // Only if absent do we 1) copy from R (works when geometry matches), 2) plate solve.
  const preWcs = await ctx.pjsr(`var w=ImageWindow.windowById('${targetName}'); (!w.isNull && w.hasAstrometricSolution) ? 'HAS_WCS' : 'NO_WCS';`);
  let hasWCS = (preWcs.outputs?.consoleOutput || '').includes('HAS_WCS');
  if (hasWCS) {
    log('  WCS already present on combined (carried through autocrop / cache) — SPCC ready.');
  } else {
  log('  Copy WCS from R master...');
  const wcsResult = await ctx.pjsr(`
    var srcArr = ImageWindow.open('${referenceMasterPath(F).replace(/'/g, "\\'")}');   // may be [integration, rejection_low/high]
    var src = null;
    if (srcArr && srcArr.length) {
      for (var k=0;k<srcArr.length;k++){ var sid=srcArr[k].mainView.id; if(sid.indexOf('integration')>=0 && sid.indexOf('rejection')<0 && !src) src=srcArr[k]; }
      if(!src) src=srcArr[0];
    }
    var tgt=ImageWindow.windowById('${targetName}');
    var hasWCS = false;
    if(src && !src.isNull && !tgt.isNull){
      var si=src.mainView.image, ti=tgt.mainView.image;
      // Geometry must match for the astrometric solution to be valid on the target.
      if(si.width===ti.width && si.height===ti.height){
        tgt.mainView.beginProcess();
        tgt.keywords=src.keywords;
        if(src.hasAstrometricSolution){
          tgt.copyAstrometricSolution(src);
          try { tgt.updateAstrometryMetadata(); } catch (e) {}
          try { tgt.regenerateAstrometricSolution(); } catch (e) {}
          hasWCS = tgt.hasAstrometricSolution;
        }
        tgt.mainView.endProcess();
      }
    }
    if (srcArr) { for (var k=0;k<srcArr.length;k++){ if(!srcArr[k].isNull) srcArr[k].forceClose(); } }
    var ws2=ImageWindow.windows;
    for(var j=0;j<ws2.length;j++){ if(ws2[j].mainView.id.indexOf('crop_mask')>=0) ws2[j].forceClose(); }
    hasWCS ? 'WCS_COPIED' : 'NO_WCS';
  `);
  hasWCS = (wcsResult.outputs?.consoleOutput || '').includes('WCS_COPIED');
  log('  ' + (hasWCS ? 'WCS copied from R master' : 'No WCS in R master — will plate solve'));
  }

  if (!hasWCS) {
    // Only when the masters carry no solution. Centre and scale come from the keywords of the combined image, or of the
    // reference master (the combined image has none when the masters were not solved); config.files.pixelScale
    // (arcsec/px) wins over the header, which is off for borrowed or drizzled sets. Nothing known: a blind solve.
    log('  No WCS in masters — plate solving with ImageSolver...');
    const s = await solveView(ctx, { view: targetName, scale: Number(F.pixelScale) > 0 ? F.pixelScale : null, hintFile: referenceMasterPath(F), factors: HEADER_FACTORS });
    const tried = s.tried.map(v => (v ? v.toFixed(3) + '"/px' : 'blind')).join(', '), centre = s.hint?.ra != null ? `RA ${s.hint.ra.toFixed(3)} Dec ${s.hint.dec.toFixed(3)}` : 'none';
    log('  Plate solve: ' + (s.solved ? `SUCCESS (centre hint ${centre}; ${tried})` : `FAILED (${s.error}; centre hint ${centre}${tried ? '; tried ' + tried : ''}) — SPCC may not work`));
  }

  // SPCC curves: resolved at the start of prep (prepareSpccCurves).
  const spccDataPath = opts.runDir ? spccCurvesFile(opts.runDir) : path.join(outputDir, 'spcc-curves.json');   // the run's own: run_spcc reads it there
  fs.mkdirSync(path.dirname(spccDataPath), { recursive: true });
  let spccOk;
  if (spcc.precalibrated || !skySteps.spcc) {
    const why = spcc.precalibrated ? 'spcc.precalibrated (master already colour-calibrated)' : 'the Gaia catalogue has set the white of this Milky Way field';
    // Marker for the agent's run_spcc tool (it reads this file), so it refuses instead of using stale curves.
    fs.writeFileSync(spccDataPath, JSON.stringify({ precalibrated: true }));
    log(`  SPCC skipped: ${why}`);
    noteApplied('SPCC', targetName, { ok: true, skipped: spcc.precalibrated ? 'precalibrated' : 'catalogue' });
    spccOk = true;
  } else {
  const spccProfile = spcc.profile;
  log(`  SPCC (${spccProfile.red} / ${spccProfile.green} / ${spccProfile.blue} + QE ${spccProfile.qe}, white ref ${spccProfile.whiteRef})...`);

  // Write curve data to temp file (too large for inline PJSR)
  const spccLogPath = '/tmp/spcc-prep-console.log';
  // `names` lets the agent's run_spcc tool reuse the same profile (it reads this file).
  fs.writeFileSync(spccDataPath, JSON.stringify({ ...spcc.curves, names: spccProfile }));

  const spccR = await ctx.pjsr(`
    var json=File.readLines('${spccDataPath.replace(/'/g, "\\'")}').join('');
    var c=JSON.parse(json);
    var P=new SpectrophotometricColorCalibration;
    P.applyCalibration=true;
    P.narrowbandMode=false;
    P.whiteReferenceSpectrum=c.whiteRef;
    P.whiteReferenceName='${spccProfile.whiteRef.replace(/'/g, "\\'")}';
    P.redFilterTrCurve=c.red;
    P.redFilterName='${spccProfile.red.replace(/'/g, "\\'")}';
    P.greenFilterTrCurve=c.green;
    P.greenFilterName='${spccProfile.green.replace(/'/g, "\\'")}';
    P.blueFilterTrCurve=c.blue;
    P.blueFilterName='${spccProfile.blue.replace(/'/g, "\\'")}';
    P.deviceQECurve=c.qe;
    P.deviceQECurveName='${spccProfile.qe.replace(/'/g, "\\'")}';
    P.catalogId='GaiaDR3SP';
    P.autoLimitMagnitude=true;
    P.psfStructureLayers=5;
    P.psfMinSNR=20;
    P.psfChannelSearchTolerance=2;
    P.psfAllowClusteredSources=true;
    // No graphs/star maps: SPCC renders them in a WebView, which failed with
    // 'LoadWebViewContent(): API function error (0x40240000)' on M101 (2026-10-29) and failed the process.
    P.generateGraphs=false;P.generateStarMaps=false;P.generateTextFiles=false;
    // Capture the PI console so a failure reports its real cause (catalog, stars, WCS, network).
    var logFile='${spccLogPath}';
    var ret=false, err='';
    try { console.beginLog(logFile); } catch(e) {}
    try { ret=P.executeOn(ImageWindow.windowById('${targetName}').mainView); } catch(e) { err=String(e); }
    if (!ret) {
      // Retry once after regenerating the astrometric metadata (properties-only solutions).
      try { var tw=ImageWindow.windowById('${targetName}'); tw.mainView.beginProcess(); try { tw.updateAstrometryMetadata(); } catch(e1) {} try { tw.regenerateAstrometricSolution(); } catch(e2) {} tw.mainView.endProcess(); } catch(e3) {}
      try { console.writeln('SPCC retry after astrometry regeneration'); ret=P.executeOn(ImageWindow.windowById('${targetName}').mainView); } catch(e) { err=String(e); }
    }
    try { console.endLog(); } catch(e) {}
    var tail='';
    try { var ls=File.readLines(logFile); tail=ls.slice(Math.max(0,ls.length-25)).join('\\n'); } catch(e) {}
    (ret?'SPCC_OK':'SPCC_FAILED') + (err?' exception='+err:'') + '\\n' + tail;
  `);
  const spccOut = spccR.outputs?.consoleOutput || '';
  spccOk = spccOut.includes('SPCC_OK');
  log('  ' + (spccOk ? 'SPCC_OK' : spccOut.split('\n')[0]));
  noteApplied('SPCC', targetName, { ok: spccOk });
  if (!spccOk) {
    // Fall through — the agent can run run_spcc / manual color calibration, and
    // BackgroundNeutralization below provides basic balance.
    const tail = spccOut.split('\n').slice(1).filter(l => l.trim()).slice(-12);
    log('  WARNING: SPCC failed. Falling back to background neutralization only. PI console tail:');
    for (const l of tail) log('    | ' + l.replace(/\x1b\[[0-9;]*m/g, ''));
    log('  The agent can run run_spcc or manual color calibration later if needed.');
  }
  }

  // The Gaia stars of the field, for the nebulae in the star layer (agents/ops/star-catalogue.mjs): asked for while the picture has its
  // coordinates, which the crops below drop. Their origin is followed in x0, y0.
  let catalogueStars = null; const cutAt = { ...untouchedAt };   // where the picture lies in the one the gradient phase saw
  // The objects of the field, for the names on the finished pictures (run-names.mjs), follow the crops the same way.
  const sky = await noteObjects({ ctx, config, from: { view: targetName }, dir: opts.runDir || outputDir, log });
  const cropped = async (box) => {
    if (box) { cutAt.x0 += box.x0; cutAt.y0 += box.y0; }
    if (box && catalogueStars?.file) { catalogueStars.x0 += box.x0; catalogueStars.y0 += box.y0; }
    if (box && sky.file) try { await followCrop(ctx, targetName, sky.file, box); } catch (e) { fs.rmSync(sky.file, { force: true }); log(`  Known objects: lost with the crop (${e.message})`); }
  };
  if (config.prep?.starNebulae !== false && config.prep?.starNebulaeOptions?.catalogue !== false) {
    try { catalogueStars = await saveCatalogueStars(ctx, targetName, path.join(opts.runDir || outputDir, 'catalogue-stars.json')); }
    catch (e) { catalogueStars = { reason: e.message }; }
    log(`  Gaia stars of the field: ${catalogueStars.reason ? `none (${catalogueStars.reason})` : catalogueStars.stars}`);
  }

  // Reflection nebulae: SPCC can leave the blue reflection cyan (M45 04b4f815: hue ~195 deg; filter curves move it
  // <= 1 deg). Measure the bright bluish nebula and pull its green excess to hue ~212 (agents/ops/reflection-blue.mjs).
  // Opt out with config.prep.reflectionBlue = false.
  if (spccOk && brief?.target?.classification === 'reflection_nebula' && config.prep?.reflectionBlue !== false) {
    try {
      const rb = await correctReflectionBlue(ctx, targetName);
      log(reflectionBlueReport(targetName, rb));
      if (rb.applied) noteApplied('Reflection hue correction', targetName, { hueBefore: +rb.hueBefore.toFixed(1), hueAfter: +rb.hueAfter.toFixed(1), k: +rb.k.toFixed(3) });
    } catch (e) { log(`  Reflection hue ${targetName}: skipped (${e.message})`); }
  }

  // Low-coverage levelling + empty-sky neutralisation (spec 2026-12-15-sky-colour-and-coverage-design), on the full
  // frame after SPCC (SPCC re-neutralises on the whole image, which took faint Hα for sky on IC1805: teal sky).
  // the map is kept for the pass after the stretch (2026-12-16): stretching turns tiny linear steps into visible bands
  const coverageMap = skySteps.emptySky ? await skyAndCoverage(ctx, { config, targetName, log, noteApplied }) : null;
  const afterStretch = (v) => (skySteps.afterStretch ? stretchedSkyPass(ctx, v, { cov: config.prep?.coverageLevel === false ? null : coverageMap, log }) : null);

  // AUTOCROP (moved here, post-SPCC): SPCC needed a valid WCS on the full-frame
  // combined; cropping drops the solution. Now trim the black + low-coverage edges
  // off RGB + L (both still linear, pre-NXT/SXT/stretch — keeps them aligned).
  if (F.autoCropBorder || F.forceAlign) {   // forced registration leaves empty bands along the edges: always trim them
    log('\n[PREP] Auto-trimming black + low-coverage edges (post-SPCC)...');
    await cropped(await autoCropViews(ctx, { targetName, hasL, weakEdges: !brief?._milkyWay, log }));
  }
  // Corner wedges (2026-12-15): always checked, trimmed only when a corner holds a low-coverage wedge
  if (config.prep?.cornerWedge !== false) {
    try { await cropped(await cornerWedgeCrop(ctx, { targetName, hasL, log })); } catch (e) { log(`  Corner wedges: skipped (${e.message})`); }
  }

  // NXT linear (from profile — gentle for dust profiles to preserve faint IFN)
  log(`  NXT linear (${nxtLinear})...`);
  await pjsrOrDie(`
    var P=new NoiseXTerminator;
    ${nxtSettings('P', { denoise: nxtLinear })}
    ${rcExec(`ImageWindow.windowById('${targetName}').mainView`, `NXT on ${targetName}`)}
  `, 'NXT linear on RGB');
  noteApplied('NXT linear', targetName, { denoise: nxtLinear, detail: 0.15 });

  // BXT sharpen (aggressive nonstellar for small galaxy detail)
  const bxtRgbPjsr = bxtSharpenPjsr(targetName, bxt);
  if (bxtRgbPjsr) {
    log(`  BXT sharpen (nonstellar=${bxt.sharpen_nonstellar})...`);
    await pjsrOrDie(bxtRgbPjsr, 'BXT sharpen on RGB');
    noteApplied('BXT sharpen', targetName, { correct_only: false, sharpen_nonstellar: bxt.sharpen_nonstellar, adjust_star_halos: 0, ...(bxt.enlarged && { enlarged: true }) });
  } else {
    log('  BXT sharpen skipped (profile correct_only)');
  }

  // SXT takes compact nebulae for stars (M33: NGC 604 ended as a small white blob). Put them back into the starless
  // image while both layers are linear (agents/ops/star-nebula.mjs). Opt out with config.prep.starNebulae = false;
  // config.prep.starNebulaeOptions: { catalogue: { ...STAR_CATALOGUE_DEFAULTS } or false, ...STAR_NEBULA_DEFAULTS (the fallback) }.
  // The surroundings of a sensor-clipped nebula core (M42 Trapezium) are left alone here and by the bright-star fill below.
  const coreBox = clippedCore?.clipped && clippedCore.bbox ? [[clippedCore.bbox[0] - 100, clippedCore.bbox[1] - 100, clippedCore.bbox[2] + 100, clippedCore.bbox[3] + 100]] : [];
  const restoreNebulae = async (viewId, starsId) => {
    if (config.prep?.starNebulae === false) return;
    try {
      const own = config.prep?.starNebulaeOptions, clear = galaxy && own?.catalogue !== false ? { catalogue: { clear: CLEAR_IN_GALAXIES, ...own?.catalogue } } : {};
      const r = await restoreNebulaeFromStars(ctx, viewId, starsId, { exclude: coreBox, ...own, ...clear }, catalogueStars);
      log(restoreNebulaeReport(viewId, r));
      if (r.applied) noteApplied('Nebulae back from the star layer', viewId, { count: r.parts.length, at: r.parts.slice(0, 5).map(p => [p.x, p.y]) });
    } catch (e) { log(`  Nebulae in the star layer ${viewId}: skipped (${e.message})`); }
  };

  // Before that: wide smooth light, which SXT takes beside the core of a large galaxy (M31, agents/ops/star-smooth.mjs). Tiles that overlap more leave
  // most of it alone. Opt out with config.prep.smoothLight = false.
  const starOverlap = starOverlapFor(brief), galaxy = isGalaxyBrief(brief);
  const restoreSmooth = async (viewId, starsId) => {
    if (config.prep?.smoothLight === false) return;
    try {
      const r = await restoreSmoothLight(ctx, viewId, starsId, { galaxy });
      log(smoothLightReport(viewId, r));
      if (r.applied) noteApplied('Smooth light back from the star layer', viewId, { count: r.patches.length, at: r.patches.slice(0, 5).map(p => [p.x, p.y]), nucleus: !!r.nucleus });
    } catch (e) { log(`  Smooth light in the star layer ${viewId}: skipped (${e.message})`); }
  };

  // SXT — extract stars from linear RGB
  log('  SXT (linear)...');
  await pjsrOrDie(`
    var P=new StarXTerminator;
    P.stars=true;P.unscreen=false;P.overlap=${starOverlap};
    P.AI_file='';P.device=0;
    ${rcExec(`ImageWindow.windowById('${targetName}').mainView`, `SXT on ${targetName}`)}
  `, 'SXT on RGB');
  noteApplied('SXT linear', targetName, { stars: true, unscreen: false, overlap: starOverlap });
  // Find star image
  const postSxt = await ctx.listImages();
  const starView = postSxt.find(i => i.id.includes('stars'));
  if (starView) {
    result.views.stars = starView.id;
    log(`  Stars extracted: ${starView.id}`);
    await restoreSmooth(targetName, starView.id);
    // The core of a galaxy that filled the camera is pink in the balanced picture; it takes the colour of what lies around it (agents/ops/core-colour.mjs). Opt out with config.prep.coreColour = false.
    if (galaxy && config.prep?.coreColour !== false) {
      try { const r = await mendFullCore(ctx, targetName); log(coreReport(targetName, r)); if (r.applied) noteApplied('Colour of a full core', targetName, { radius: r.radius, at: [r.x, r.y] }); } catch (e) { log(`  Core of the galaxy in ${targetName}: skipped (${e.message})`); }
    }
    await restoreNebulae(targetName, starView.id);
    // SXT leaves a ring in the starless layer around a star with an extended halo (NGC2024 Alnitak: bright annulus
    // r 45-60 that later lifts turned into a flat grey disc). Fill those footprints from their surroundings while
    // still linear (agents/ops/bright-star-halo.mjs). A sensor-clipped nebula core (M42 Trapezium) is excluded so its
    // nebula is never replaced. Opt out with config.prep.brightStarFill = false; override BRIGHT_STAR_HALO_DEFAULTS fill keys
    // (fillDilate, fillSoften, ...) with config.prep.brightStarFillOptions (Horsehead 2026-12-01: Alnitak ring at r ~70).
    if (config.prep?.brightStarFill !== false) {
      try {
        const bf = await fillBrightStarResiduals(ctx, targetName, starView.id, config.prep?.brightStarFillOptions || {}, coreBox);
        log(brightStarFillReport(targetName, bf));
        if (bf.applied) noteApplied('Bright-star residual fill', targetName, { footprintPx: bf.footprintPx, weightMax: +bf.weightMax.toFixed(3), excluded: bf.excluded });
      } catch (e) { log(`  Bright-star residual fill ${targetName}: skipped (${e.message})`); }
    }
  }
  if (untouched && starView && catalogueStars?.file) try {
    const r = await mendStarColours(ctx, starView.id, { raw: readPicture(untouched), stars: JSON.parse(fs.readFileSync(catalogueStars.file, 'utf8')).stars, origin: untouchedAt, at: catalogueStars }); log(starColoursReport(r));
    if (r.count) noteApplied('Colour of clipped stars', starView.id, { count: r.count, ceiling: r.ceiling });
  } catch (e) { log(`  Colour of clipped stars: skipped (${e.message})`); }
  forget();
  // A Milky Way field: how clear each place is, and the colour of its clouds (agents/ops/field-clear.mjs, field-colour.mjs), for the finishing steps.
  if (brief?._milkyWay) try { log(fieldMapsReport(await saveFieldMaps(ctx, targetName, starView?.id, brief._milkyWay.file, { at: cutAt }))); } catch (e) { log(`  Maps of the Milky Way field: failed (${e.message}); it will only be stretched`); }

  // Emission fields with a blue reflection component (M8/M20 8e51e505: the Trifid's blue lobe was right in colour but
  // faint): lift the bluish nebula on the STARLESS linear image before the stretch (agents/ops/reflection-blue.mjs).
  // Opt out with config.prep.reflectionLift = false.
  if (brief?.target?.classification === 'emission_nebula' && config.prep?.reflectionLift !== false) {
    try {
      const rl = await liftReflection(ctx, targetName);
      log(reflectionLiftReport(targetName, rl));
      if (rl.applied) noteApplied('Reflection lift', targetName, { gain: rl.gain, n: rl.n });
    } catch (e) { log(`  Reflection lift ${targetName}: skipped (${e.message})`); }
  }

  const haPresent = hasHa && (await ctx.pjsr(`ImageWindow.windowById('FILTER_Ha').isNull ? 'no' : 'yes'`)).outputs?.consoleOutput === 'yes';
  if (hasHa && !haPresent) log('  [PREP] Ha view missing (dropped on the cache path) — continuing without Ha.');
  let haFile = null;
  /** Step 6 for a linear Ha, up to the removal of its stars; its file ends in haFile. */
  const prepareLinearHa = async () => {
    log('\n[PREP] Step 6: Linear processing on Ha...');

    log('  GC on Ha...');
    await runGC(ctx, 'FILTER_Ha');

    // Background neutralization skipped for mono Ha — only meaningful on color images

    log('  BXT correct on Ha...');
    await pjsrOrDie(bxtPjsr('FILTER_Ha', { correctOnly: true }, { enlarged: bxt.enlarged }), 'BXT correct on Ha');
    noteApplied('BXT correct', 'FILTER_Ha', { correct_only: true, ...(bxt.enlarged && { enlarged: true }) });

    log('  NXT linear on Ha (0.20)...');
    await pjsrOrDie(`
      var P=new NoiseXTerminator;
      ${nxtSettings('P', { denoise: 0.20 })}
      ${rcExec(`ImageWindow.windowById('FILTER_Ha').mainView`, 'NXT on FILTER_Ha')}
    `, 'NXT linear on Ha');
    noteApplied('NXT linear', 'FILTER_Ha', { denoise: 0.20, detail: 0.15 });

    const bxtHaPjsr = bxtSharpenPjsr('FILTER_Ha', bxt);
    if (bxtHaPjsr) {
      log(`  BXT sharpen on Ha (nonstellar=${bxt.sharpen_nonstellar})...`);
      await pjsrOrDie(bxtHaPjsr, 'BXT sharpen on Ha');
      noteApplied('BXT sharpen', 'FILTER_Ha', { correct_only: false, sharpen_nonstellar: bxt.sharpen_nonstellar, adjust_star_halos: 0, ...(bxt.enlarged && { enlarged: true }) });
    } else {
      log('  BXT sharpen on Ha skipped (profile correct_only)');
    }

    log('  SXT on Ha (linear)...');
    await pjsrOrDie(`
      var P=new StarXTerminator;
      P.stars=true;P.unscreen=false;P.overlap=${starOverlap};P.AI_file='';P.device=0;
      ${rcExec(`ImageWindow.windowById('FILTER_Ha').mainView`, 'SXT on FILTER_Ha')}
    `, 'SXT on Ha');
    noteApplied('SXT linear', 'FILTER_Ha', { stars: true, unscreen: false, overlap: starOverlap });
    const postHaSxt = await ctx.listImages();
    const haStars = postHaSxt.find(i => i.id.includes('FILTER_Ha') && i.id.includes('stars'));
    if (haStars) {
      await restoreSmooth('FILTER_Ha', haStars.id);
      await restoreNebulae('FILTER_Ha', haStars.id);
      await ctx.pjsr(`var w=ImageWindow.windowById('${haStars.id}');if(!w.isNull)w.forceClose();`);
    }

    haFile = path.join(outputDir, 'ha_linear_starless.xisf'); await saveView(ctx, 'FILTER_Ha', haFile);   // for haBeforeStretch
    return haFile;
  };
  // In a hydrogen nebula or a remnant the Ha belongs in the red before the stretch (agents/ops/ha-master.mjs); a galaxy gets it at the end
  if (haPresent && !F.haIsStretched && starView && haComesFirst(brief)) {
    result.haMixed = brief._haMixed = await haBeforeStretch(ctx, targetName, { prepare: prepareLinearHa, log });
    if (result.haMixed.used) noteApplied('Ha master into the red', targetName, result.haMixed);
  }

  // Recipe tournament (decisionMode "tournament", 2026-12-10, agents/llm/recipe-stage.mjs): stretch the starless image
  // several ways (each with post-stretch NXT and a quick star finish), judge the quick finishes side by side and keep
  // the winner in place. Any failure (or no surviving recipe) falls back to the classic single stretch below.
  let tournamentStretch = null;
  if (isTournament(brief)) {
    try {
      const { coreCfg, colourCore } = coreGuardSettings(brief);
      const stretchers = {
        seti: (v) => stretchWithCoreGuard(ctx, v, { target: rgbTarget, headroom, hdrOpts, coreCfg, colourCore, log, profileStretch, hdrInput: !!F.RGBShort?.trim?.() }),
        ghs3: (v) => ghsTwoPassStretch(ctx, v, ghs3Params(profileStretch)),
        mas: (v) => masStretch(ctx, v, { targetBackground: rgbTarget, ...(profileStretch.mas || {}) }),
      };
      const postStretch = async (v) => {
        await pjsrOrDie(`
        var P=new NoiseXTerminator;
        ${nxtSettings('P', { denoise: nxtPost })}
        ${rcExec(`ImageWindow.windowById('${v}').mainView`, `NXT on ${v}`)}
      `, `NXT post-stretch on ${v}`);
        await afterStretch(v);
      };
      const runDir = opts.runDir || outputDir;
      // ghs3 is a round of three stretches worked out from this image (planned-stretch.mjs); without an object to aim at, or with
      // tournament.ghsAdaptive false, it is the plain three-pass recipe.
      let subRounds = {}, scenes = null;
      if (brief.tournament.ghsAdaptive !== false && brief.tournament.recipes.includes('ghs3')) {
        try {
          const planned = kindOf(brief) === 'milkyWay' ? createFieldStretch({ ctx, brief, log }) : createPlannedStretch({ ctx, nebula: !isGalaxyBrief(brief), steepest: steepestFor(brief), goals: stretchGoalsFor(brief), spare: isGalaxyBrief(brief), cleaning: cleaningFor(brief), log }); await planned.measure(targetName);
          for (const v of LOOKS) stretchers[v] = planned.stretcher(v);
          subRounds = { ghs3: { variants: [...LOOKS], defaultVariant: 'ghs-middle' } }; scenes = { rgb: planned.scene };
        } catch (e) { log(`  No stretches from the data (${e.message}): plain ghs3 recipe`); }
      }
      log(`  Recipe tournament: ${brief.tournament.recipes.join(', ')}${subRounds.ghs3 ? ` (ghs3 = round of ${LOOKS.join(', ')})` : ''} (NXT post-stretch ${nxtPost} each)...`);
      tournamentStretch = await runRecipeStage(ctx, { targetName, starsId: result.views.stars || null, brief, recipes: brief.tournament.recipes,
        outDir: path.join(runDir, 'prep', 'recipes'), stretchers, postStretch, compare: opts.compare || createRunComparator(brief, { baseDir: runDir, log }),
        defaultRecipe: defaultRecipeFor(profileStretch), log, subRounds });
      if (scenes) tournamentStretch.scenes = scenes;   // what the raw data hold, for the finishing steps (finish-goals.mjs wantedLevels)
    } catch (e) { log(`  Recipe tournament failed (${e.message}): classic single stretch`); tournamentStretch = null; }
  }
  if (tournamentStretch) {
    const t = tournamentStretch, info = t.candidates[t.winner].applied.stretch;
    result.tournament = t;
    brief.processingProfile = brief.processingProfile || {};
    brief.processingProfile.stretch = { ...(brief.processingProfile.stretch || {}), method: { ghs3: 'ghs2', mas: 'mas', seti: 'seti' }[t.winner] };
    if (t.winner === 'ghs3') {
      result.ghs2 = info;
      // the masked galaxy recipe follows a GHS stretch only on galaxies unless the profile asks for it
      if (!isGalaxyBrief(brief) && brief.processingProfile.masked_galaxy?.enabled !== true) brief.processingProfile.masked_galaxy = { ...(brief.processingProfile.masked_galaxy || {}), enabled: false };
    }
    if (t.winner === 'seti') result.coreGuard = { rgb: info };
    noteApplied('Recipe tournament', targetName, { winner: t.winner, ranking: t.ranking, failed: t.failed, verdicts: t.verdicts.map(v => ({ a: v.a, b: v.b, winner: v.winner, confidence: v.confidence })),
      ...(t.subRounds?.ghs3 ? { ghsRound: { winner: t.subRounds.ghs3.winner, ranking: t.subRounds.ghs3.ranking, skipped: t.subRounds.ghs3.skipped, failed: t.subRounds.ghs3.failed } } : {}) });
  } else {
    // Seti stretch RGB (target from processing profile)
    if (profileStretch.method !== 'ghs2' && profileStretch.method !== 'mas') log(`  Seti stretch RGB (target=${rgbTarget}, headroom=${headroom})...`);
    if (profileStretch.method === 'mas') {
      // 2026-11-08: MultiscaleAdaptiveStretch (PI 1.9.x): dynamic-range compression during the stretch + ringing-free
      // multiscale contrast recovery; profile stretch.mas overrides the defaults.
      const mo = { targetBackground: rgbTarget, ...(profileStretch.mas || {}) };
      log(`  MAS stretch RGB (${JSON.stringify(mo)})...`);
      const mr = await masStretch(ctx, targetName, mo);
      noteApplied('MultiscaleAdaptiveStretch', targetName, { ...mr.params, roi: mr.roi });
    } else if (profileStretch.method === 'ghs2') {
      // 2026-11-21 (M31 Seestar): frame-filling galaxy. Two GHS passes (SP on the sky, then on the outer disc) lift
      // the disc to ~0.5-0.9 so masked_galaxy_finish can work the dust lanes; the Seti stretch + core guard left the
      // whole disc at 0.10-0.30 and the agent could not recover it. No core guard: the finish tool's HDRMT handles
      // the core through its own mask.
      const g = await ghsTwoPassStretch(ctx, targetName, profileStretch.ghs2 || {});
      log(`  GHS ${g.sp3 != null ? 'three' : 'two'}-pass RGB: SP1=${g.sp1.toExponential(3)} -> sky ${g.sky1.toFixed(4)}; SP2=${g.sp2.toFixed(4)} -> sky ${g.sky2.toFixed(4)}${g.sp3 != null ? `; SP3=${g.sp3.toFixed(4)} -> sky ${g.sky3.toFixed(4)}` : ''} (${JSON.stringify(g.params)})`);
      result.ghs2 = g;
      noteApplied('GHS two-pass', targetName, { ...g.params, sp1: +g.sp1.toExponential(4), sp2: +g.sp2.toFixed(4), sky: +g.sky2.toFixed(4) });
    } else {
      // Core guard for every broadband class (galaxies; other classes since 2026-11-20, see coreGuardSettings):
      // the plain Seti stretch is kept when it already passes, otherwise HDR / MAS candidates are tried.
      const { coreCfg, colourCore } = coreGuardSettings(brief);
      const cg = await stretchWithCoreGuard(ctx, targetName, { target: rgbTarget, headroom, hdrOpts, coreCfg, colourCore, log, profileStretch, hdrInput: !!F.RGBShort?.trim?.() });
      result.coreGuard = { rgb: cg };
      noteApplied(cg.method.startsWith('mas') ? 'MultiscaleAdaptiveStretch' : 'SetiStretch', targetName, { targetMedian: rgbTarget, coreGuard: cg.method, coreRelC: cg.relC, tried: cg.results });
    }

    // NXT post-stretch (from profile)
    log(`  NXT post-stretch (${nxtPost})...`);
    await pjsrOrDie(`
      var P=new NoiseXTerminator;
      ${nxtSettings('P', { denoise: nxtPost })}
      ${rcExec(`ImageWindow.windowById('${targetName}').mainView`, `NXT on ${targetName}`)}
    `, 'NXT post-stretch on RGB');
    noteApplied('NXT post-stretch', targetName, { denoise: nxtPost, detail: 0.15 });
    const sp = await afterStretch(targetName);
    if (sp) noteApplied('Stretched sky pass', targetName, { zones: sp.zones.map(z => z.level), offsets: sp.sky?.offsets?.map(v => +v.toFixed(5)) || null });
  }

  result.views.rgb = targetName;
  result.stats.rgb = await getStats(ctx, targetName);
  log(`  RGB done: median=${result.stats.rgb.median.toFixed(4)}, max=${(result.stats.rgb.max||0).toFixed(4)}`);

  // Save preview (use saveAs then restore view ID — saveAs changes it)
  const rgbPreview = path.join(outputDir, 'base_rgb.jpg');
  await ctx.pjsr(`
    var w=ImageWindow.windowById('${targetName}');
    if(!w.isNull){
      w.saveAs('${rgbPreview.replace(/'/g, "\\'")}',false,false,false,false);
      w.mainView.id='${targetName}';
    }
  `);
  result.previews.rgb = rgbPreview;

  // ========================================================================
  // STEP 5: Linear processing on L (if present)
  // ========================================================================
  if (hasL) {
    log('\n[PREP] Step 5: Linear processing on L (gradient already corrected above)...');

    // BXT correct
    log('  BXT correct on L...');
    await pjsrOrDie(bxtPjsr('FILTER_L', { correctOnly: true }, { enlarged: bxt.enlarged }), 'BXT correct on L');

    // NXT linear on L (from profile — gentle to preserve the faint L IFN, which is
    // this target's main dust signal; the final NXT cleans amplified grain later)
    log(`  NXT linear on L (${nxtLinear})...`);
    await pjsrOrDie(`
      var P=new NoiseXTerminator;
      ${nxtSettings('P', { denoise: nxtLinear })}
      ${rcExec(`ImageWindow.windowById('FILTER_L').mainView`, 'NXT on FILTER_L')}
    `, 'NXT linear on L');
    noteApplied('NXT linear', 'FILTER_L', { denoise: nxtLinear, detail: 0.15 });

    // BXT sharpen on L (aggressive nonstellar)
    const bxtLPjsr = bxtSharpenPjsr('FILTER_L', bxt);
    if (bxtLPjsr) {
      log(`  BXT sharpen on L (nonstellar=${bxt.sharpen_nonstellar})...`);
      await pjsrOrDie(bxtLPjsr, 'BXT sharpen on L');
      noteApplied('BXT sharpen', 'FILTER_L', { correct_only: false, sharpen_nonstellar: bxt.sharpen_nonstellar, adjust_star_halos: 0, ...(bxt.enlarged && { enlarged: true }) });
    } else {
      log('  BXT sharpen on L skipped (profile correct_only)');
    }

    // SXT on L (starless)
    log('  SXT on L (linear, starless)...');
    await pjsrOrDie(`
      var P=new StarXTerminator;
      P.stars=true;P.unscreen=false;P.overlap=${starOverlap};P.AI_file='';P.device=0;
      ${rcExec(`ImageWindow.windowById('FILTER_L').mainView`, 'SXT on FILTER_L')}
    `, 'SXT on L');
    noteApplied('SXT linear', 'FILTER_L', { stars: true, unscreen: false, overlap: starOverlap });
    // Close L stars (we only use RGB stars)
    const postLSxt = await ctx.listImages();
    const lStars = postLSxt.find(i => i.id.includes('FILTER_L') && i.id.includes('stars'));
    if (lStars) {
      await restoreSmooth('FILTER_L', lStars.id);
      await restoreNebulae('FILTER_L', lStars.id);
      await ctx.pjsr(`var w=ImageWindow.windowById('${lStars.id}');if(!w.isNull)w.forceClose();`);
    }

    // Seti stretch L (brighter to extract faint detail, with headroom for HDRMT)
    log(`  Seti stretch L (target=${lTarget.toFixed(2)}, headroom=${Math.max(headroom, 0.05).toFixed(2)})...`);
    const tWin = result.tournament?.winner;   // tournament: L gets the winning recipe
    const ghsVariant = result.tournament?.subRounds?.ghs3?.winner;
    let lDone = false;
    if (tWin === 'ghs3' && ghsVariant) {   // the winning version, worked out on L's own levels
      try {
        const planned = createPlannedStretch({ ctx, nebula: !isGalaxyBrief(brief), steepest: steepestFor(brief), goals: stretchGoalsFor(brief), spare: isGalaxyBrief(brief), cleaning: cleaningFor(brief), looks: [ghsVariant], log }); await planned.measure('FILTER_L');
        noteApplied(`GHS ${ghsVariant} (tournament)`, 'FILTER_L', await planned.stretcher(ghsVariant, { always: true })('FILTER_L')); lDone = true;
      } catch (e) { log(`  L: no stretch from the data (${e.message}): plain ghs3 recipe`); }
    }
    if (lDone) { /* stretched above */ } else if (tWin === 'ghs3') {
      const g = await ghsTwoPassStretch(ctx, 'FILTER_L', { ...ghs3Params(profileStretch), colour: 'channels' });
      log(`  GHS three-pass L (tournament): SP1=${g.sp1.toExponential(3)} -> sky ${(g.sky3 ?? g.sky2).toFixed(4)}`);
      noteApplied('GHS three-pass (tournament)', 'FILTER_L', { ...g.params, sp1: +g.sp1.toExponential(4) });
    } else if (tWin ? tWin === 'mas' : profileStretch.method === 'mas') {
      const mo = { targetBackground: Math.min(0.5, lTarget), ...(profileStretch.mas || {}), saturationEnabled: false };
      log(`  MAS stretch L (${JSON.stringify(mo)})...`);
      const mr = await masStretch(ctx, 'FILTER_L', mo);
      noteApplied('MultiscaleAdaptiveStretch', 'FILTER_L', { ...mr.params, roi: mr.roi });
    } else if (result.coreGuard?.rgb?.triggered) {
      // the RGB core needed protection: same HDR target, so protect the L core too (L is stretched brighter, so
      // its absolute relC runs lower than the RGB's: M74 L 0.041 vs RGB 0.117 — never gate L on its own)
      const cg = await stretchWithCoreGuard(ctx, 'FILTER_L', { target: lTarget, headroom: Math.max(headroom, 0.05), hdrOpts, coreCfg: brief?.processingProfile?.core_burn, log, force: true, profileStretch, isL: true });
      result.coreGuard.l = cg;
      noteApplied(cg.method.startsWith('mas') ? 'MultiscaleAdaptiveStretch' : 'SetiStretch', 'FILTER_L', { targetMedian: lTarget, coreGuard: cg.method, coreRelC: cg.relC, tried: cg.results });
    } else {
    await setiStretch(ctx, 'FILTER_L', { targetMedian: lTarget, hdrAmount: hdrOpts.hdrAmount, hdrKnee: hdrOpts.hdrKnee, hdrHeadroom: Math.max(headroom, 0.05) });
    noteApplied('SetiStretch', 'FILTER_L', { targetMedian: lTarget, hdrAmount: hdrOpts.hdrAmount, hdrKnee: hdrOpts.hdrKnee, hdrHeadroom: Math.max(headroom, 0.05) });
    }

    result.views.l = 'FILTER_L';
    result.stats.l = await getStats(ctx, 'FILTER_L');
    log(`  L done: median=${result.stats.l.median.toFixed(4)}, max=${(result.stats.l.max||0).toFixed(4)}`);

    // Save preview
    const lPreview = path.join(outputDir, 'base_l.jpg');
    await ctx.pjsr(`
      var w=ImageWindow.windowById('FILTER_L');
      if(!w.isNull){
        w.saveAs('${lPreview.replace(/'/g, "\\'")}',false,false,false,false);
        w.mainView.id='FILTER_L';
      }
    `);
    result.previews.l = lPreview;
  }

  // ========================================================================
  // STEP 6: Linear processing on Ha (if present)
  // ========================================================================
  if (haPresent) {
    const haIsStretched = !!(F.haIsStretched);

    if (haIsStretched && F.haIsStarless) {
      // Ha is already stretched AND starless — crop to match RGB if needed, then use as-is
      log('\n[PREP] Step 6: Ha already stretched + starless...');

      // Check if Ha needs cropping to match RGB dimensions
      const haDimR = await ctx.pjsr(`var w=ImageWindow.windowById('FILTER_Ha');w.isNull?'missing':w.mainView.image.width+'x'+w.mainView.image.height;`);
      const haDim = haDimR.outputs?.consoleOutput;
      const rgbDimR = await ctx.pjsr(`var w=ImageWindow.windowById('${targetName}');w.isNull?'missing':w.mainView.image.width+'x'+w.mainView.image.height;`);
      const rgbDim = rgbDimR.outputs?.consoleOutput;

      if (haDim !== rgbDim && haDim !== 'missing' && rgbDim !== 'missing') {
        log(`  Ha (${haDim}) differs from RGB (${rgbDim}) — center-cropping Ha to match...`);
        const [rgbW, rgbH] = rgbDim.split('x').map(Number);
        await ctx.pjsr(`
          var w = ImageWindow.windowById('FILTER_Ha');
          var img = w.mainView.image;
          var dx = Math.floor((img.width - ${rgbW}) / 2);
          var dy = Math.floor((img.height - ${rgbH}) / 2);
          if (dx > 0 || dy > 0) {
            ${WCS_CLEAR}
            var P = new DynamicCrop;
            P.centerX = 0.5; P.centerY = 0.5;
            P.width = ${rgbW} / img.width;
            P.height = ${rgbH} / img.height;
            P.executeOn(w.mainView);
          }
          'Cropped to ' + w.mainView.image.width + 'x' + w.mainView.image.height;
        `);
        log(`  Ha cropped to match RGB`);
      } else {
        log(`  Ha dimensions match RGB — no crop needed`);
      }

    } else if (haIsStretched) {
      // Ha is already stretched (non-linear) — skip linear processing, just SXT
      log('\n[PREP] Step 6: Ha already stretched — star removal only...');

      log('  SXT on Ha (non-linear, unscreen)...');
      await pjsrOrDie(`
        var P=new StarXTerminator;
        P.stars=true;P.unscreen=true;P.overlap=0.20;P.AI_file='';P.device=0;
        ${rcExec(`ImageWindow.windowById('FILTER_Ha').mainView`, 'SXT on FILTER_Ha')}
      `, 'SXT on Ha');
      const postHaSxt = await ctx.listImages();
      const haStars = postHaSxt.find(i => i.id.includes('FILTER_Ha') && i.id.includes('stars'));
      if (haStars) {
        await ctx.pjsr(`var w=ImageWindow.windowById('${haStars.id}');if(!w.isNull)w.forceClose();`);
      }

    } else {
      // Ha is linear — full processing, unless it went into the picture before the stretch and is ready
      if (!haFile) await prepareLinearHa();

      log(`  Seti stretch Ha (target=${haTarget.toFixed(2)}, headroom=${headroom})...`);
      await setiStretch(ctx, 'FILTER_Ha', { targetMedian: haTarget, hdrAmount: hdrOpts.hdrAmount, hdrKnee: hdrOpts.hdrKnee, hdrHeadroom: headroom });
      noteApplied('SetiStretch', 'FILTER_Ha', { targetMedian: haTarget, hdrAmount: hdrOpts.hdrAmount, hdrKnee: hdrOpts.hdrKnee, hdrHeadroom: headroom });
    }

    result.views.ha = 'FILTER_Ha';
    result.stats.ha = await getStats(ctx, 'FILTER_Ha');
    log(`  Ha done: median=${result.stats.ha.median.toFixed(4)}`);
  }

  // ========================================================================
  // STEP 7: Star layer — deliver LINEAR to agent
  // ========================================================================
  // DO NOT stretch stars here. The agent's stretch_stars tool is designed for
  // linear input and handles pedestal clipping + MTF iterations properly.
  // Previous mtf(0.01,$T) was wildly aggressive and caused double-stretch
  // bloat when the agent stretched again (FWHM 13.5px on M81).
  if (result.views.stars) {
    log('\n[PREP] Step 7: Star layer kept LINEAR (agent will stretch via stretch_stars tool)');
    result.stats.stars = await getStats(ctx, result.views.stars);
    if ((result.stats.stars?.median ?? 0) >= 0.001) {
      process.stderr.write(`[PREP] WARNING: star layer median=${result.stats.stars.median.toExponential(2)} >= 0.001 — it may not be linear; stretch_stars may refuse it.\n`);
    }
    // for finishes that each need a fresh one (agents/llm/fixed-finish.mjs)
    const starsFile = path.join(outputDir, 'stars_linear.xisf'); await saveView(ctx, result.views.stars, starsFile); result.starsFile = starsFile;
  }

  // Signal inventory (2026-11-07): what the deepest starless channel actually holds — detection radius, zone
  // geometry for the finish gates, prep core/disc index, hard-stretched preview for the agents. Never fatal.
  try {
    log('\n[PREP] Signal inventory on the deepest starless view...');
    const invView = result.views.l || result.views.rgb;
    const previewDir = opts.runDir ? path.join(opts.runDir, 'diagnostics', 'inventory') : null;
    const inv = await measureSignalInventory(ctx, invView, { previewDir, log });
    if (inv && !inv.error) {
      // Core texture baseline on the prep RGB (2026-11-09): finish compares the final core's fine texture against it.
      try { if (result.views.rgb) { inv.prepCoreAmp = await measureCoreAmp(ctx, result.views.rgb, inv); log(`  [inventory] prep core texture: std600 ${inv.prepCoreAmp.std600.toFixed(4)} std300 ${inv.prepCoreAmp.std300.toFixed(4)}`); } }
      catch (e) { log(`  [inventory] prep core texture failed: ${e.message}`); }
      // Ha knots (2026-11-08): where the HII regions are, so finish can check they stay pink-red.
      if (result.views.ha) {
        try {
          const hk = await measureHaKnots(ctx, result.views.ha, inv);
          if (hk?.pts?.length >= 50) { inv.haKnots = hk; log(`  [inventory] Ha knots: ${hk.n} px (${hk.pts.length} sampled), threshold ${hk.thr.toExponential(2)}`); }
          else log(`  [inventory] Ha knots: too few (${hk?.n ?? 0}) — knot colour gate not armed`);
        } catch (e) { log(`  [inventory] Ha knots failed: ${e.message}`); }
      }
      result.inventory = inv;
      if (brief) brief._inventory = inv;
      if (opts.runDir) {
        const pm = path.join(opts.runDir, 'prep-metrics.json');
        let j = {}; try { j = JSON.parse(fs.readFileSync(pm, 'utf8')); } catch { /* */ }
        j.inventory = { ...inv, preview: inv.preview }; fs.writeFileSync(pm, JSON.stringify(j, null, 2));
      }
    } else log(`  [inventory] skipped: ${inv?.error}`);
  } catch (e) { log(`  [PREP] signal inventory failed: ${e.message}`); }

  // Detail baseline for the finish detail-gain advisory (best effort, never fatal). After the inventory
  // (2026-11-24): when no subject block clears the whole-frame threshold it measures inside the inventory box.
  try {
    log('\n[PREP] Measuring detail baseline (credible/weber) on final prep views...');
    result.baselineDetail = await measureDetailBaseline(ctx, { rgb: result.views.rgb, l: result.views.l }, { runDir: opts.runDir, log, inventory: result.inventory });
    if (brief) { brief._baselineDetail = result.baselineDetail; brief._hasL = !!result.views.l; }
  } catch (e) { log(`  [PREP] baseline detail failed: ${e.message}`); }

  // WI-26 C: deterministic highlight-texture baseline on the SXT-starless stretched RGB / L / Ha
  // (one locateSubjectROI; stores brief._roi + brief._baselineTexture, writes baseline-texture.json).
  result.baselineTexture = await measureBaselineTexture(ctx, { rgb: result.views.rgb, l: result.views.l, ha: result.views.ha }, { runDir: opts.runDir, brief, log });

  // Note: only PHASE 1 (open/align/combine) is cached — see above. The gradient
  // phase and everything after it run fresh each time and are not cached.

  // ========================================================================
  // Summary
  // ========================================================================
  log('\n[PREP] === DETERMINISTIC PREP COMPLETE ===');
  log(`  RGB: ${result.views.rgb} (median=${result.stats.rgb?.median.toFixed(4)})`);
  if (result.views.l) log(`  L: ${result.views.l} (median=${result.stats.l?.median.toFixed(4)})`);
  if (result.views.ha) log(`  Ha: ${result.views.ha} (median=${result.stats.ha?.median.toFixed(4)})`);
  if (result.views.stars) log(`  Stars: ${result.views.stars}`);
  if (brief?._psfPrep) {
    result.psf = brief._psfPrep;
    const pa = brief._psfPrep.after_bxt_correct || brief._psfPrep.before_bxt_correct;
    if (pa) log(`  PSF field: verdict=${pa.verdict ?? 'n/a'}${pa.crop_box ? `, crop_box x ${pa.crop_box.x0}-${pa.crop_box.x1} y ${pa.crop_box.y0}-${pa.crop_box.y1}` : ''} (advisory; crop box is for the user's crop, never the starless deliverable)`);
  }
  log('  All working assets ready for creative agents.\n');

  return result;
}

function isGalaxyBrief(brief) { return String(brief?.target?.classification || '').startsWith('galaxy'); }
