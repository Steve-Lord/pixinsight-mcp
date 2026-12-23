// Empty-sky colour reference and low-coverage levelling (spec docs/superpowers/specs/2026-12-15-sky-colour-and-coverage-design.md).
//   Whole-image background neutralisation (BN, SPCC's own) takes faint nebula for sky: on IC1805 30D it pulled red
//   down and left the empty sky teal (dark sky G-R +0.017, B-R +0.021). The reference here is the darkest tenth of
//   the interior blocks at full coverage. A coverage map (colour-preprocessing masters write coverage_<target>.json)
//   lets prep level each low-coverage zone against the higher-coverage sky beside it instead of cropping it away.
import fs from 'node:fs';
import path from 'node:path';

export const SKY_BLOCK = 64;
export const SKY_MARGIN = 0.06;
export const SKY_TAPER = { lift: 0.02, span: 0.15 };
export const LINEAR_MEDIAN = 0.03;   // below this the image is taken as linear: offsets apply everywhere

/** Darkest `fraction` of the usable blocks by luminance (at least `minBlocks`). blocks: [{ lum, med:[r,g,b], ok }] */
export function chooseSkyBlocks(blocks, { fraction = 0.1, minBlocks = 12 } = {}) {
  const ok = blocks.filter(b => b.ok).sort((a, b) => a.lum - b.lum);
  return ok.slice(0, Math.min(ok.length, Math.max(minBlocks, Math.round(fraction * ok.length))));
}

/** Per-channel offsets that lift every reference to the highest one (no clipping at the dark end). */
export function skyOffsets(refs) {
  const top = Math.max(...refs);
  return refs.map(r => top - r);
}

/** Weight of the offset at luminance L on a stretched image: 1 up to sky+lift, 0 from sky+lift+span. */
export function skyTaperWeight(L, sky, { lift = SKY_TAPER.lift, span = SKY_TAPER.span } = {}) {
  return Math.min(1, Math.max(0, (sky + lift + span - L) / span));
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** True when every coverage cell under the block is at the map's maximum (no map: always true). */
export function coverageBlockOk(cov, x0, y0, bw, bh) {
  if (!cov) return true;
  let mx = 0;
  for (const v of cov.grid) if (v > mx) mx = v;
  const f = cov.factor;
  for (let cy = Math.floor(y0 / f); cy <= Math.min(cov.h - 1, Math.floor((y0 + bh - 1) / f)); cy++) {
    for (let cx = Math.floor(x0 / f); cx <= Math.min(cov.w - 1, Math.floor((x0 + bw - 1) / f)); cx++) {
      if (cov.grid[cy * cov.w + cx] < mx) return false;
    }
  }
  return true;
}

/** The coverage map for a W x H frame: `explicit`, else a coverage_*.json beside the RGB master whose grid matches. */
export function findCoverageMap({ rgbPath, W, H, explicit = null }) {
  const fits = (m) => m && m.factor > 0 && m.w === Math.ceil(W / m.factor) && m.h === Math.ceil(H / m.factor) && m.grid?.length === m.w * m.h;
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  if (explicit) { const m = read(explicit); return fits(m) ? m : null; }
  if (!rgbPath) return null;
  let files = [];
  try { files = fs.readdirSync(path.dirname(rgbPath)).filter(f => /^coverage_.*\.json$/.test(f)).sort(); } catch { return null; }
  for (const f of files) { const m = read(path.join(path.dirname(rgbPath), f)); if (fits(m)) return m; }
  return null;
}

/** Coverage levels below the maximum that cover at least minFrac of the frame, highest first. */
export function coverageZones(cov, { minFrac = 0.005 } = {}) {
  const n = new Map();
  let mx = 0;
  for (const v of cov.grid) { n.set(v, (n.get(v) || 0) + 1); if (v > mx) mx = v; }
  return [...n.entries()].filter(([v, c]) => v > 0 && v < mx && c >= minFrac * cov.grid.length).map(([v]) => v).sort((a, b) => b - a);
}

/**
 * The separate (4-connected) pieces of a zone, each at least minFrac of the frame, largest first. Each piece comes as a
 * copy of the map in which the zone's other pieces read 0, so the seam and weights of one piece ignore the others.
 */
export function zonePieces(cov, level, { minFrac = 0.005 } = {}) {
  const { w, h, grid } = cov, seen = new Uint8Array(grid.length), pieces = [];
  for (let s = 0; s < grid.length; s++) {
    if (seen[s] || grid[s] !== level) continue;
    const cells = [s]; seen[s] = 1;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], x = i % w, y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !seen[j] && grid[j] === level) { seen[j] = 1; cells.push(j); }
      }
    }
    if (cells.length < minFrac * grid.length) continue;
    const g = Array.from(grid, (v) => (v === level ? 0 : v));
    for (const i of cells) g[i] = level;
    pieces.push({ ...cov, grid: g, cells: cells.length });
  }
  return pieces.sort((a, b) => b.cells - a.cells);
}

/** Chamfer (1, sqrt 2) distance in cells from every cell to the nearest source cell. */
function distanceFrom(cov, isSource) {
  const { w, h } = cov, INF = 1e9, d = new Float64Array(w * h).fill(INF), D = Math.SQRT2;
  for (let i = 0; i < w * h; i++) if (isSource(i)) d[i] = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x > 0) d[i] = Math.min(d[i], d[i - 1] + 1);
    if (y > 0) { d[i] = Math.min(d[i], d[i - w] + 1); if (x > 0) d[i] = Math.min(d[i], d[i - w - 1] + D); if (x < w - 1) d[i] = Math.min(d[i], d[i - w + 1] + D); }
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
    if (y < h - 1) { d[i] = Math.min(d[i], d[i + w] + 1); if (x < w - 1) d[i] = Math.min(d[i], d[i + w + 1] + D); if (x > 0) d[i] = Math.min(d[i], d[i + w - 1] + D); }
  }
  return d;
}

/** Offset weight per cell for the zone at `level`: 1 inside, 0.5 on its boundary with higher coverage, 0 by featherPx outside. */
export function zoneWeights(cov, level, { featherPx = 32 } = {}) {
  // full offset inside the zone, blended across the boundary over +-featherPx (half inside, half on the higher side):
  // a ramp that started at 0 on the boundary left the step at the line (IC1805 top strip, 2026-12-16)
  const half = featherPx / cov.factor;
  const dIn = distanceFrom(cov, (i) => cov.grid[i] > level);     // zone cells: distance to the higher side
  const dOut = distanceFrom(cov, (i) => cov.grid[i] === level);  // higher cells: distance to the zone
  const w = new Float64Array(cov.grid.length);
  const blend = (s) => Math.min(1, Math.max(0, 0.5 + s / (2 * half)));
  for (let i = 0; i < w.length; i++) {
    if (cov.grid[i] === level) w[i] = blend(dIn[i] - 0.5);
    else if (cov.grid[i] > level) w[i] = blend(0.5 - dOut[i]);
  }
  return w;
}

/**
 * Strips either side of the zone's boundary with higher coverage, edgePx wide: 1 = zone side, 2 = higher-coverage side.
 * The step is measured there, where the content matches (a 256 px ring took in brighter Hα on IC1805 and lifted the
 * emptier top-right zone into a grey band).
 */
export function seamCells(cov, level, { edgePx = 64 } = {}) {
  const reach = edgePx / cov.factor;
  const toHigher = distanceFrom(cov, (i) => cov.grid[i] > level), toZone = distanceFrom(cov, (i) => cov.grid[i] === level);
  const r = new Uint8Array(cov.grid.length);
  for (let i = 0; i < r.length; i++) {
    if (cov.grid[i] === level && toHigher[i] <= reach) r[i] = 1;
    else if (cov.grid[i] > level && toZone[i] <= reach) r[i] = 2;
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// PixInsight passes
// ---------------------------------------------------------------------------------------------------------------

/** Per-block channel medians of a colour view (PJSR), block x block px, sampled every 4th pixel. */
async function measureBlocks(ctx, viewId, block) {
  const r = await ctx.pjsr(`(function () {   // loops outside a function are some 200x slower
    var img=ImageWindow.windowById('${viewId}').mainView.image, W=img.width, H=img.height, B=${block}, out=[];
    function med(a){ a.sort(function(x,y){return x-y;}); return a[a.length>>1]; }
    for (var y0=0; y0+B<=H; y0+=B) for (var x0=0; x0+B<=W; x0+=B) {
      var c=[[],[],[]];
      for (var y=y0; y<y0+B; y+=4) for (var x=x0; x<x0+B; x+=4) for (var k=0;k<3;k++) c[k].push(img.sample(x,y,k));
      out.push([x0,y0,med(c[0]),med(c[1]),med(c[2])]);
    }
    var all=[]; for (var y=0;y<H;y+=16) for (var x=0;x<W;x+=16) all.push(0.2126*img.sample(x,y,0)+0.7152*img.sample(x,y,1)+0.0722*img.sample(x,y,2));
    return JSON.stringify({W:W,H:H,median:med(all),blocks:out}); })();`);
  if (r.status === 'error') throw new Error(`sky blocks: ${r.error?.message}`);
  return JSON.parse(r.outputs?.consoleOutput || '{}');
}

/**
 * Neutralise a colour view on its empty sky: per-channel offsets from the darkest tenth of the interior blocks at full
 * coverage. A stretched view (median > LINEAR_MEDIAN) gets the offsets only on the sky (skyTaperWeight).
 * @returns {{ refs, offsets, blocks, sky, tapered }}
 */
export async function neutralizeSky(ctx, viewId, { cov = null, block = SKY_BLOCK, margin = SKY_MARGIN, taper = 'auto' } = {}) {
  const m = await measureBlocks(ctx, viewId, block);
  const mx = margin * m.W, my = margin * m.H;
  const blocks = m.blocks.map(([x, y, r, g, b]) => ({
    x, y, med: [r, g, b], lum: 0.2126 * r + 0.7152 * g + 0.0722 * b,
    ok: x >= mx && y >= my && x + block <= m.W - mx && y + block <= m.H - my && coverageBlockOk(cov, x, y, block, block),
  }));
  const sel = chooseSkyBlocks(blocks);
  if (sel.length < 4) throw new Error(`only ${sel.length} usable sky blocks`);
  const refs = [0, 1, 2].map(k => median(sel.map(b => b.med[k])));
  const offsets = skyOffsets(refs);
  const sky = median(sel.map(b => b.lum));
  const tapered = taper === 'auto' ? m.median > LINEAR_MEDIAN : !!taper;
  const w = tapered ? `min(1,max(0,(${(sky + SKY_TAPER.lift + SKY_TAPER.span).toFixed(6)}-(0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]))/${SKY_TAPER.span}))` : '1';
  const r = await ctx.pjsr(`
    var P=new PixelMath; P.useSingleExpression=false;
    P.expression='min(1,$T+${offsets[0].toFixed(7)}*${w})'; P.expression1='min(1,$T+${offsets[1].toFixed(7)}*${w})'; P.expression2='min(1,$T+${offsets[2].toFixed(7)}*${w})';
    P.createNewImage=false; P.rescale=false; P.truncate=true;
    P.executeOn(ImageWindow.windowById('${viewId}').mainView); 'OK';`);
  if (r.status === 'error') throw new Error(`sky offsets: ${r.error?.message}`);
  return { refs, offsets, blocks: sel.length, sky, tapered };
}

const enc = (arr, f) => Array.from(arr, v => String.fromCharCode(65 + f(v))).join('');

/**
 * Level each low-coverage zone of a full-frame colour view against the higher-coverage sky across its boundary (PJSR),
 * highest coverage first. Per channel, the step between the medians of the two seam strips is removed from the zone,
 * blended across the boundary. Medians, not low percentiles: the zone is noisier, and a noisier strip has a lower
 * 20th percentile at the same level (IC1805: a p20 match lifted the top-right zone into a lighter band).
 * Each separate piece of a zone is measured and levelled on its own (IC1805's 16-sub level is three pieces).
 * @returns {Array<{ level, cells, offsets, zoneMedian, seamMedian }>}
 */
export async function levelCoverage(ctx, viewId, cov, { featherPx = 32, edgePx = 64 } = {}) {
  const out = [];
  for (const level of coverageZones(cov)) for (const piece of zonePieces(cov, level)) {
    const w = zoneWeights(piece, level, { featherPx });
    const role = enc(seamCells(piece, level, { edgePx }), v => v);
    const wq = enc(w, v => Math.round(v * 20));
    const r = await ctx.pjsr(`(function () {   // loops outside a function are some 200x slower
      var view=ImageWindow.windowById('${viewId}').mainView, img=view.image, W=img.width, H=img.height, cw=${cov.w}, ch=${cov.h}, f=${cov.factor};
      if (Math.ceil(W/f)!==cw||Math.ceil(H/f)!==ch) throw new Error('frame size '+W+'x'+H+' does not match the coverage map');
      var role='${role}', wq='${wq}';
      function cell(x,y){ return Math.min(ch-1,Math.floor(y/f))*cw+Math.min(cw-1,Math.floor(x/f)); }
      var z=[[],[],[]], g=[[],[],[]];
      for (var y=0;y<H;y+=4) for (var x=0;x<W;x+=4) { var c=role.charCodeAt(cell(x,y))-65; if(!c) continue; var t=c===1?z:g; for (var k=0;k<3;k++) t[k].push(img.sample(x,y,k)); }
      function p50(a){ a.sort(function(p,q){return p-q;}); return a.length? a[Math.floor(0.5*(a.length-1))] : null; }
      var zp=[p50(z[0]),p50(z[1]),p50(z[2])], gp=[p50(g[0]),p50(g[1]),p50(g[2])];
      if (zp[0]===null || gp[0]===null) { return JSON.stringify({skipped:true}); } else {
        var off=[gp[0]-zp[0], gp[1]-zp[1], gp[2]-zp[2]];
        function wt(x,y){ var gx=Math.max(0,Math.min(cw-1,(x+0.5)/f-0.5)), gy=Math.max(0,Math.min(ch-1,(y+0.5)/f-0.5)), x0=Math.floor(gx), y0=Math.floor(gy), x1=Math.min(cw-1,x0+1), y1=Math.min(ch-1,y0+1), ax=gx-x0, ay=gy-y0;
          function q(i,j){ return (wq.charCodeAt(j*cw+i)-65)/20; }
          return (q(x0,y0)*(1-ax)+q(x1,y0)*ax)*(1-ay)+(q(x0,y1)*(1-ax)+q(x1,y1)*ax)*ay; }
        var wrow=new Float32Array(W);
        view.beginProcess();
        for (var y=0;y<H;y++) {
          var any=false; for (var x=0;x<W;x++){ wrow[x]=wt(x,y); if (wrow[x]>0) any=true; }
          if (!any) continue;
          var rect=new Rect(0,y,W,y+1);
          for (var k=0;k<3;k++) { var row=new Float32Array(W); img.getSamples(row,rect,k);
            for (var x=0;x<W;x++) if (wrow[x]>0) row[x]=Math.max(0,Math.min(1,row[x]+off[k]*wrow[x]));
            img.setSamples(row,rect,k); }
        }
        view.endProcess();
        return JSON.stringify({off:off,zp:zp,gp:gp});
      } })();`);
    if (r.status === 'error') throw new Error(`coverage level ${level}: ${r.error?.message}`);
    const res = JSON.parse(r.outputs?.consoleOutput || '{}');
    if (!res.skipped) out.push({ level, cells: piece.cells, offsets: res.off, zoneMedian: res.zp, seamMedian: res.gp });
  }
  return out;
}

/**
 * Match the dark-sky colour of each low-coverage piece to the full-coverage sky. Per piece (zonePieces, down to 0.1 %
 * of the frame, so thin edge strips count): the median colour (each channel minus the pixel mean) of the piece and of
 * the full-coverage sky is measured on the same luminance band (the full-coverage 2nd-25th percentile); the difference is
 * added inside the piece, blended across its boundary (zoneWeights) and faded out from sky + lift to sky + lift + span,
 * so brightness and the Hα are kept. IC1805 run 13522fa2: the blue cast is about the same in every low zone
 * (16/26/52 subs), which a desaturation by the noise excess of fewer subs could not follow.
 * @returns {Promise<Array<{ level, cells, shift, sky }>>}
 */
export async function matchEdgeColour(ctx, viewId, cov, { featherPx = 32, minFrac = 0.001, lift = SKY_TAPER.lift, span = SKY_TAPER.span } = {}) {
  let mx = 0;
  for (const v of cov.grid) if (v > mx) mx = v;
  const out = [];
  for (const level of coverageZones(cov, { minFrac })) for (const piece of zonePieces(cov, level, { minFrac })) {
    const w = zoneWeights(piece, level, { featherPx });
    const role = enc(piece.grid, (v) => (v === level ? 1 : v === mx ? 2 : 0));
    const wq = enc(w, (v) => Math.round(v * 20));
    let r0 = Infinity, r1 = -1;
    for (let c = 0; c < w.length; c++) if (w[c] > 0) { const y = Math.floor(c / cov.w); if (y < r0) r0 = y; if (y > r1) r1 = y; }
    if (r1 < 0) continue;
    const y0 = r0 * cov.factor, y1 = (r1 + 1) * cov.factor;
    const r = await ctx.pjsr(`(function () {   // loops outside a function are some 200x slower
      var view=ImageWindow.windowById('${viewId}').mainView, img=view.image, W=img.width, H=img.height, cw=${cov.w}, ch=${cov.h}, f=${cov.factor};
      if (Math.ceil(W/f)!==cw||Math.ceil(H/f)!==ch) throw new Error('frame size '+W+'x'+H+' does not match the coverage map');
      var role='${role}', wq='${wq}', lift=${lift}, span=${span}, y0=${y0}, y1=Math.min(H,${y1});
      function cell(x,y){ return Math.min(ch-1,Math.floor(y/f))*cw+Math.min(cw-1,Math.floor(x/f)); }
      var P=[], R=[];
      for (var y=0;y<H;y+=4) for (var x=0;x<W;x+=4) { var c=role.charCodeAt(cell(x,y))-65; if (!c || (c===2 && (x%8||y%8))) continue;
        var a=img.sample(x,y,0), b=img.sample(x,y,1), d=img.sample(x,y,2), L=(a+b+d)/3; (c===1?P:R).push([L,a-L,b-L,d-L]); }
      // both sides in the same absolute band, the full-coverage sky's own darkest range (2nd-25th percentile): a
      // percentile band of each side took in faint Hα on the full-coverage side and over-reddened the edges (IC1805)
      R.sort(function(p,q){return p[0]-q[0];});
      var lo=R.length? R[Math.floor(0.02*(R.length-1))][0] : 0, hi=R.length? R[Math.floor(0.25*(R.length-1))][0] : 0, sky=R.length? R[Math.floor(0.2*(R.length-1))][0] : 0;
      function band(list){ var m=[], s=list.filter(function(e){return e[0]>=lo && e[0]<=hi;}); if (s.length<50) return null;
        for (var k=1;k<4;k++){ var v=s.map(function(e){return e[k];}); v.sort(function(p,q){return p-q;}); m.push(v[Math.floor(0.5*(v.length-1))]); } return m; }
      var cp=band(P), cr=band(R);
      if (!cp || !cr) { return JSON.stringify({skipped:true}); } else {
        var sh=[cr[0]-cp[0], cr[1]-cp[1], cr[2]-cp[2]];
        function wt(x,y){ var gx=Math.max(0,Math.min(cw-1,(x+0.5)/f-0.5)), gy=Math.max(0,Math.min(ch-1,(y+0.5)/f-0.5)), x0=Math.floor(gx), yy0=Math.floor(gy), x1=Math.min(cw-1,x0+1), yy1=Math.min(ch-1,yy0+1), ax=gx-x0, ay=gy-yy0;
          function q(i,j){ return (wq.charCodeAt(j*cw+i)-65)/20; }
          return (q(x0,yy0)*(1-ax)+q(x1,yy0)*ax)*(1-ay)+(q(x0,yy1)*(1-ax)+q(x1,yy1)*ax)*ay; }
        var wrow=new Float32Array(W), o=[new Float32Array(W),new Float32Array(W),new Float32Array(W)];
        view.beginProcess();
        for (var y=y0;y<y1;y++) {
          var any=false; for (var x=0;x<W;x++){ wrow[x]=wt(x,y); if (wrow[x]>0) any=true; }
          if (!any) continue;
          var rect=new Rect(0,y,W,y+1);
          for (var k=0;k<3;k++) img.getSamples(o[k],rect,k);
          for (var x=0;x<W;x++) { if (!(wrow[x]>0)) continue;
            var L=(o[0][x]+o[1][x]+o[2][x])/3, a=wrow[x]*Math.max(0,Math.min(1,1-(L-sky-lift)/span));
            if (!(a>0)) continue;
            for (var k=0;k<3;k++) o[k][x]=Math.max(0,Math.min(1,o[k][x]+a*sh[k])); }
          for (var k=0;k<3;k++) img.setSamples(o[k],rect,k);
        }
        view.endProcess();
        return JSON.stringify({shift:sh, sky:sky, n:[P.length,R.length]});
      } })();`);
    if (r.status === 'error') throw new Error(`edge colour ${level}: ${r.error?.message}`);
    const res = JSON.parse(r.outputs?.consoleOutput || '{}');
    if (!res.skipped) out.push({ level, cells: piece.cells, shift: res.shift, sky: res.sky });
  }
  return out;
}

/**
 * After a stretch, on the stretched (starless) view: level the low-coverage zones again, then neutralise on the empty
 * sky with the taper. 2026-12-16 IC1805 run 00760a97: the linear pass measured steps of ~0.0001, which the stretch
 * turned into a visible blue band across the top right; the same levelling on the stretched image removes it.
 */
export async function stretchedSkyPass(ctx, viewId, { cov = null, log = () => {}, level = levelCoverage, match = matchEdgeColour, neutral = neutralizeSky } = {}) {
  let zones = [];
  if (cov) {
    try {
      zones = await level(ctx, viewId, cov);
      for (const z of zones) log(`  ${viewId} coverage ${z.level}: offsets R/G/B ${z.offsets.map(v => v.toFixed(4)).join('/')}`);
    } catch (e) { log(`  ${viewId} coverage levelling: skipped (${e.message})`); }
    try {
      for (const p of await match(ctx, viewId, cov)) log(`  ${viewId} coverage ${p.level} sky colour shift R/G/B ${p.shift.map(v => v.toFixed(4)).join('/')}`);
    } catch (e) { log(`  ${viewId} edge sky colour: skipped (${e.message})`); }
  }
  let sky = null;
  try {
    sky = await neutral(ctx, viewId, { cov, taper: 'auto' });
    log(`  ${viewId} empty-sky neutralisation: ${sky.blocks} blocks, offsets R/G/B ${sky.offsets.map(v => v.toFixed(4)).join('/')}${sky.tapered ? ' (tapered)' : ''}`);
  } catch (e) { log(`  ${viewId} empty-sky neutralisation: skipped (${e.message})`); }
  return { zones, sky };
}
