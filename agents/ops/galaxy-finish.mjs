// ============================================================================
// Masked galaxy recipe for frame-filling galaxies (2026-11-21, M31 Seestar S50 Pro).
//
// The agentic run 856cb982 delivered a flat M31 (deepest dust-lane dip 0.014 vs 0.140 in the user's own
// m31_final, made with Workflow.pdf steps 6-7). The agent could not rebuild that recipe from separate tool
// calls, so it is one fixed sequence here:
//   - ghsTwoPassStretch (prep, profile stretch.method 'ghs2'): GHS pass 1 with SP on the sky, pass 2 with SP on
//     the outer disc (sky + 0.04 after pass 1). Puts the disc at ~0.5-0.9 instead of the Seti stretch's 0.1-0.3.
//   - maskedGalaxyFinish (agent tool masked_galaxy_finish), on the stretched STARLESS image:
//       colour clean-up (SCNR green AverageNeutral + chroma blur), then three masks from the starless luminance
//       (galaxy, disc, core limited to a circle around the nucleus so a satellite such as M32 is left out),
//       HDRMT through the core mask, two LHE passes through the disc mask, contrast + saturation curves through
//       the galaxy mask.
// Validated on M31: lane dip 0.104, local contrast 0.025 (reference 0.023), band colour ratios within ~0.05 of
// the reference. See processing-knowledge.md "Frame-filling galaxy".
// ============================================================================

import { computeGHSCoefficients, buildGHSExpr } from './stretch.mjs';

export const GHS2_DEFAULTS = Object.freeze({ D1: 4, b1: 8, HP1: 0.88, D2: 1.5, b2: 4, HP2: 0.85, sp2_offset: 0.04 });

export const MASKED_GALAXY_DEFAULTS = Object.freeze({
  scnr: 0.4,               // SCNR green AverageNeutral; 0.8 turned the nearly grey M31 halo magenta
  chroma_blur: 4,          // sigma of the colour-only blur (0 = off)
  gal_lo: 0.03, gal_hi: 0.08, gal_blur: 12,   // galaxy mask: sky + gal_lo .. sky + gal_hi
  disc_lo: 0.30, disc_hi: 0.40, disc_blur: 15,
  core_lo: 0.62, core_hi: 0.85, core_blur: 22, // a tighter core mask (0.82-0.92) left a ring around the nucleus
  core_window: 1.5,        // core mask kept inside core_window x (core radius) around the nucleus (0 = no window)
  hdrmt_layers: 8,         // 0 = no HDRMT
  lhe: [[80, 0.30, 1.8], [180, 0.12, 1.5]],   // [radius, amount, slopeLimit] through the disc mask
  contrast_curve: [[0, 0], [0.45, 0.42], [0.75, 0.70], [1, 1]],
  saturation_curve: [[0, 0], [0.5, 0.76], [1, 1]],
});

const LIMITS = {
  scnr: [0, 1], chroma_blur: [0, 12], gal_lo: [0, 0.3], gal_hi: [0.005, 0.5], gal_blur: [0, 40],
  disc_lo: [0, 0.95], disc_hi: [0.01, 1], disc_blur: [0, 40], core_lo: [0, 0.98], core_hi: [0.02, 1], core_blur: [0, 60],
  core_window: [0, 5], hdrmt_layers: [0, 10],
};
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

function validCurve(c) {
  return Array.isArray(c) && c.length >= 2 && c.every(p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && n >= 0 && n <= 1));
}

/**
 * Merge tool input over the profile's masked_galaxy block over the defaults; clamp numbers to sane ranges,
 * keep hi > lo for each mask, drop malformed curves / LHE passes. Pure.
 */
export function resolveMaskedGalaxyParams(input = {}, profileBlock = {}) {
  const p = { ...MASKED_GALAXY_DEFAULTS };
  for (const src of [profileBlock || {}, input || {}]) {
    for (const k of Object.keys(MASKED_GALAXY_DEFAULTS)) {
      const v = src[k];
      if (v === undefined || v === null) continue;
      if (k === 'lhe') { if (Array.isArray(v)) p.lhe = v; continue; }
      if (k === 'contrast_curve' || k === 'saturation_curve') { if (validCurve(v)) p[k] = v; continue; }
      if (typeof v === 'number' && Number.isFinite(v)) p[k] = v;
    }
  }
  for (const [k, r] of Object.entries(LIMITS)) p[k] = clamp(p[k], r);
  p.hdrmt_layers = Math.round(p.hdrmt_layers);
  p.lhe = (p.lhe || []).filter(x => Array.isArray(x) && x.length === 3 && x.every(n => typeof n === 'number' && Number.isFinite(n)))
    .slice(0, 3).map(([r, a, s]) => [Math.round(clamp(r, [8, 256])), clamp(a, [0, 0.6]), clamp(s, [1, 3])]);
  for (const m of ['gal', 'disc', 'core']) if (p[`${m}_hi`] <= p[`${m}_lo`]) p[`${m}_hi`] = Math.min(1, p[`${m}_lo`] + 0.02);
  return p;
}

/** Resolve the two-pass GHS parameters from the profile stretch block (stretch.ghs2). Pure. */
export function resolveGhs2Params(stretchBlock = {}) {
  const o = { ...GHS2_DEFAULTS, ...((stretchBlock && stretchBlock.ghs2) || {}) };
  for (const k of Object.keys(GHS2_DEFAULTS)) if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) o[k] = GHS2_DEFAULTS[k];
  o.HP1 = clamp(o.HP1, [0.5, 0.99]); o.HP2 = clamp(o.HP2, [0.5, 0.99]);
  o.sp2_offset = clamp(o.sp2_offset, [0, 0.3]);
  return o;
}

const SKY_L = `function __skyL(img){ if(!img.isColor) return img.median(); var m=0,w=[0.2126,0.7152,0.0722]; for(var c=0;c<3;c++){img.selectedChannel=c; m+=w[c]*img.median();} img.resetChannelSelection(); return m; }`;
const PM = `function __pm(v,e){ var P=new PixelMath; P.expression=e; P.useSingleExpression=true; P.createNewImage=false; P.use64BitWorkingImage=true; P.rescale=false; P.truncate=true; if(!P.executeOn(v)) throw new Error('PixelMath failed'); }`;

/**
 * Two GHS passes on viewId (linear, starless). Pass 1 SP = sky luminance; pass 2 SP = sky after pass 1 +
 * sp2_offset (the outer disc edge). Returns { sp1, sp2, sky1, sky2, params }.
 */
export async function ghsTwoPassStretch(ctx, viewId, opts = {}) {
  const o = resolveGhs2Params({ ghs2: opts });
  const q = async (code, what) => {
    const r = await ctx.pjsr(`${SKY_L}\n${PM}\nvar __v=ImageWindow.windowById('${viewId}'); if(__v.isNull) throw new Error('ghsTwoPass: no view ${viewId}'); __v=__v.mainView;\n${code}`);
    if (r.status === 'error') throw new Error(`ghsTwoPass ${what}: ${r.error?.message || 'PJSR error'}`);
    return (r.outputs?.consoleOutput || '').trim();
  };
  const sp1 = +(await q(`__skyL(__v.image).toFixed(7);`, 'sky'));
  if (!(sp1 > 0 && sp1 < 0.5)) throw new Error(`ghsTwoPass: implausible linear sky ${sp1}`);
  const e1 = buildGHSExpr(computeGHSCoefficients(o.D1, o.b1, sp1, 0, o.HP1));
  const sky1 = +(await q(`__pm(__v,'${e1}'); __skyL(__v.image).toFixed(6);`, 'pass 1'));
  const sp2 = Math.min(0.9, sky1 + o.sp2_offset);
  const e2 = buildGHSExpr(computeGHSCoefficients(o.D2, o.b2, sp2, 0, o.HP2));
  const sky2 = +(await q(`__pm(__v,'${e2}'); __skyL(__v.image).toFixed(6);`, 'pass 2'));
  return { sp1, sp2, sky1, sky2, params: o };
}

/** Mask window ids created (and left open) by maskedGalaxyFinish. */
export const MGF_MASKS = Object.freeze({ gal: 'MGF_gal', disc: 'MGF_disc', core: 'MGF_core' });

/** PJSR for the masked finish on viewId with resolved params p. Prints a JSON report. */
export function maskedGalaxyFinishPjsr(viewId, p) {
  const J = JSON.stringify;
  return `(function(){
${SKY_L}
${PM}
var W=ImageWindow.windowById('${viewId}'); if(W.isNull) throw new Error('masked_galaxy_finish: no view ${viewId}');
var v=W.mainView, img=v.image; if(!img.isColor) throw new Error('masked_galaxy_finish needs a colour image');
var rep={view:'${viewId}'};
var LUM='(0.2126*${viewId}[0]+0.7152*${viewId}[1]+0.0722*${viewId}[2])';
function lc(){ // local contrast: mean |L - 31px box mean| inside the galaxy (L > sky + gal_lo), 4 px grid
  var o=ImageWindow.windowById('MGF_lc'); if(!o.isNull) o.forceClose();
  var B=new ImageWindow(img.width,img.height,1,32,true,false,'MGF_lc'); __pm(B.mainView, LUM);
  var C=new Convolution; C.mode=Convolution.prototype.Parametric; C.sigma=8; C.shape=2; C.aspectRatio=1; C.executeOn(B.mainView);
  var b=B.mainView.image, s=__skyL(img)+${p.gal_lo}, t=0, n=0;
  for(var y=8;y<img.height-8;y+=4) for(var x=8;x<img.width-8;x+=4){ var L=0.2126*img.sample(x,y,0)+0.7152*img.sample(x,y,1)+0.0722*img.sample(x,y,2); if(L>s && L<0.97){ t+=Math.abs(L-b.sample(x,y)); n++; } }
  B.forceClose(); return n? t/n : 0; }
rep.localContrastBefore=lc();
${p.scnr > 0 ? `var N=new SCNR; N.amount=${p.scnr}; N.protectionMethod=SCNR.prototype.AverageNeutral; N.colorToRemove=SCNR.prototype.Green; N.preserveLightness=true; if(!N.executeOn(v)) throw new Error('SCNR failed');` : ''}
${p.chroma_blur > 0 ? `(function(){ var o=ImageWindow.windowById('MGF_cb'); if(!o.isNull) o.forceClose();
  var BW=new ImageWindow(img.width,img.height,3,32,true,true,'MGF_cb'); var bv=BW.mainView; bv.beginProcess(); bv.image.assign(img); bv.endProcess();
  var C=new Convolution; C.mode=Convolution.prototype.Parametric; C.sigma=${p.chroma_blur}; C.shape=2; C.aspectRatio=1; C.executeOn(bv);
  var P=new PixelMath; P.symbols='Ls,Lb'; P.expression='Ls=0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; Lb=0.2126*MGF_cb[0]+0.7152*MGF_cb[1]+0.0722*MGF_cb[2]; MGF_cb*Ls/max(Lb,0.00001)';
  P.useSingleExpression=true; P.createNewImage=false; P.use64BitWorkingImage=true; P.rescale=false; P.truncate=true; var ok=P.executeOn(v); BW.forceClose(); if(!ok) throw new Error('chroma blur failed'); })();` : ''}
var sky=__skyL(img); rep.sky=sky;
// nucleus: brightest 32 px block of the luminance; core radius from the azimuthal-mean profile
var best=-1, nx=0, ny=0, Bk=32;
for(var y=0;y+Bk<=img.height;y+=Bk) for(var x=0;x+Bk<=img.width;x+=Bk){ var s=0,c=0; for(var yy=y;yy<y+Bk;yy+=4) for(var xx=x;xx<x+Bk;xx+=4){ s+=0.2126*img.sample(xx,yy,0)+0.7152*img.sample(xx,yy,1)+0.0722*img.sample(xx,yy,2); c++; } if(s/c>best){ best=s/c; nx=x+Bk/2; ny=y+Bk/2; } }
var coreR=0; for(var r=8;r<Math.min(img.width,img.height)/2;r+=8){ var s=0,c=0; for(var t=0;t<48;t++){ var x=Math.round(nx+r*Math.cos(t*Math.PI/24)), y=Math.round(ny+r*Math.sin(t*Math.PI/24)); if(x>=0&&y>=0&&x<img.width&&y<img.height){ s+=0.2126*img.sample(x,y,0)+0.7152*img.sample(x,y,1)+0.0722*img.sample(x,y,2); c++; } } if(c && s/c<${p.core_lo}) { coreR=r; break; } }
rep.nucleus=[nx,ny]; rep.coreRadius=coreR;
function mk(id, lo, hi, sigma, win){ var o=ImageWindow.windowById(id); if(!o.isNull) o.forceClose();
  var m=new ImageWindow(img.width,img.height,1,32,true,false,id); var P=new PixelMath; P.symbols='L';
  P.expression='L='+LUM+'; max(0,min(1,(L-'+lo+')/'+(hi-lo)+'))'+(win>0?'*max(0,min(1,('+win+'-sqrt((x()-'+nx+')^2+(y()-'+ny+')^2))/'+(0.25*win)+'))':'');
  P.useSingleExpression=true; P.createNewImage=false; P.rescale=false; P.truncate=true; if(!P.executeOn(m.mainView)) throw new Error('mask '+id+' failed');
  if(sigma>0){ var C=new Convolution; C.mode=Convolution.prototype.Parametric; C.sigma=sigma; C.shape=2; C.aspectRatio=1; C.executeOn(m.mainView); }
  rep[id]=+m.mainView.image.mean().toFixed(4); m.hide(); return m; }
var MG=mk('${MGF_MASKS.gal}', sky+${p.gal_lo}, sky+${p.gal_hi}, ${p.gal_blur}, 0);
var MD=mk('${MGF_MASKS.disc}', ${p.disc_lo}, ${p.disc_hi}, ${p.disc_blur}, 0);
var MC=mk('${MGF_MASKS.core}', ${p.core_lo}, ${p.core_hi}, ${p.core_blur}, ${p.core_window > 0 ? `coreR>0 ? ${p.core_window}*coreR : 0` : 0});
function withMask(m, f){ W.mask=m; W.maskEnabled=true; W.maskInverted=false; try { f(); } finally { W.removeMask(); } }
${p.hdrmt_layers > 0 ? `withMask(MC, function(){ var H=new HDRMultiscaleTransform; H.numberOfLayers=${p.hdrmt_layers}; H.numberOfIterations=1; H.invertedIterations=false; H.overdrive=0; H.medianTransform=false; H.toLightness=true; H.preserveHue=true; H.luminanceMask=true; if(!H.executeOn(v)) throw new Error('HDRMT failed'); });` : ''}
var lhe=${J(p.lhe)};
for(var j=0;j<lhe.length;j++) withMask(MD, function(){ var E=new LocalHistogramEqualization; E.radius=lhe[j][0]; E.amount=lhe[j][1]; E.slopeLimit=lhe[j][2]; E.histogramBins=LocalHistogramEqualization.prototype.Bit12; E.circularKernel=true; if(!E.executeOn(v)) throw new Error('LHE failed'); });
withMask(MG, function(){ var K=new CurvesTransformation; K.K=${J(p.contrast_curve)}; K.executeOn(v); var S=new CurvesTransformation; S.S=${J(p.saturation_curve)}; S.executeOn(v); });
rep.localContrastAfter=lc();
var cs=[]; for(var c=0;c<3;c++){ img.selectedChannel=c; cs.push(+img.median().toFixed(4)); } img.resetChannelSelection(); rep.skyRGB=cs;
var w=0,n=0; for(var y=Math.max(0,ny-coreR);y<Math.min(img.height,ny+coreR);y+=2) for(var x=Math.max(0,nx-coreR);x<Math.min(img.width,nx+coreR);x+=2){ n++; if(Math.max(img.sample(x,y,0),img.sample(x,y,1),img.sample(x,y,2))>=0.98) w++; }
rep.coreWhiteFraction=n? +(w/n).toFixed(4) : 0;
rep.localContrastBefore=+rep.localContrastBefore.toFixed(5); rep.localContrastAfter=+rep.localContrastAfter.toFixed(5); rep.sky=+sky.toFixed(4);
return JSON.stringify(rep);
})();`;
}

/** Run the masked finish on viewId. Returns { report, params } or { error }. */
export async function maskedGalaxyFinish(ctx, viewId, input = {}, profileBlock = {}) {
  const params = resolveMaskedGalaxyParams(input, profileBlock);
  const r = await ctx.pjsr(maskedGalaxyFinishPjsr(viewId, params));
  if (r.status === 'error') return { error: r.error?.message || 'PJSR error', params };
  let report;
  try { report = JSON.parse((r.outputs?.consoleOutput || '').trim()); } catch { return { error: 'unreadable report: ' + (r.outputs?.consoleOutput || '').slice(0, 200), params }; }
  return { report, params };
}

/** One-line text summary for the agent. Pure. */
export function maskedGalaxyReportText(res) {
  if (res.error) return `masked_galaxy_finish FAILED: ${res.error}`;
  const r = res.report, p = res.params;
  const gain = r.localContrastBefore > 0 ? r.localContrastAfter / r.localContrastBefore : 0;
  const warn = [];
  if (r[MGF_MASKS.core] < 0.005) warn.push(`core mask nearly empty (mean ${r[MGF_MASKS.core]}): lower core_lo (a tight core mask leaves a ring around the nucleus)`);
  if (r[MGF_MASKS.disc] < 0.02) warn.push(`disc mask nearly empty (mean ${r[MGF_MASKS.disc]}): lower disc_lo/disc_hi`);
  if (r.coreWhiteFraction > 0.05) warn.push(`core ${(100 * r.coreWhiteFraction).toFixed(1)}% white: raise hdrmt_layers or lower the contrast curve`);
  return `[MASKED GALAXY FINISH] ${r.view}: local contrast ${r.localContrastBefore} -> ${r.localContrastAfter} (x${gain.toFixed(2)}), sky ${r.sky} RGB ${r.skyRGB.join('/')}, ` +
    `nucleus (${r.nucleus.join(',')}) core radius ${r.coreRadius}px, core white ${(100 * r.coreWhiteFraction).toFixed(1)}%\n` +
    `  masks (left open, hidden): ${MGF_MASKS.gal} ${r[MGF_MASKS.gal]}, ${MGF_MASKS.disc} ${r[MGF_MASKS.disc]}, ${MGF_MASKS.core} ${r[MGF_MASKS.core]}\n` +
    `  params: scnr ${p.scnr}, chroma_blur ${p.chroma_blur}, core ${p.core_lo}-${p.core_hi} window x${p.core_window}, disc ${p.disc_lo}-${p.disc_hi}, hdrmt ${p.hdrmt_layers}, lhe ${JSON.stringify(p.lhe)}, sat ${JSON.stringify(p.saturation_curve)}` +
    (warn.length ? `\n  ⚠️ ${warn.join('\n  ⚠️ ')}` : '');
}
