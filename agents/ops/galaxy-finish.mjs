// ============================================================================
// Masked galaxy recipe for frame-filling galaxies (2026-11-21, M31 Seestar S50 Pro).
//
// The agentic run 856cb982 delivered a flat M31 (deepest dust-lane dip 0.014 vs 0.140 in the user's own
// m31_final, made with Workflow.pdf steps 6-7). The agent could not rebuild that recipe from separate tool
// calls, so it is one fixed sequence here:
//   - ghsTwoPassStretch (prep, profile stretch.method 'ghs2'): GHS pass 1 with SP on the sky, pass 2 with SP on
//     the outer disc (sky + 0.04 after pass 1). Puts the disc at ~0.5-0.9 instead of the Seti stretch's 0.1-0.3.
//     Default colour 'luminance' (2026-11-21): the curve runs on luminance and keeps the SPCC R:G:B ratios, so the
//     bulge stays warm and the outer disc bluer than the core, as in the linear data (outer B/G 0.903, core 0.881).
//     The per-channel curve inverted that (outer 0.86 vs core 0.98: bleached core, olive-then-orange disc).
//   - maskedGalaxyFinish (agent tool masked_galaxy_finish), on the stretched STARLESS image:
//       colour clean-up (chroma blur; optional SCNR), then three masks from the starless luminance
//       (galaxy, disc, core limited to a circle around the nucleus so a satellite such as M32 is left out),
//       HDRMT through the core mask, two LHE passes through the disc mask, contrast + saturation curves through
//       the galaxy mask.
// Validated on M31: lane dip 0.104, local contrast 0.025 (reference 0.023), band colour ratios within ~0.05 of
// the reference. See processing-knowledge.md "Frame-filling galaxy".
// ============================================================================

import { limitMaskedGalaxyParams } from '../llm/limits.mjs';
import { computeGHSCoefficients, buildGHSExpr, ghsApplyPjsr } from './stretch.mjs';
import { STAR_MIN_STRENGTH, STAR_MIN_TOP, starCurveRefusal, starBlendInput } from './star-guards.mjs';

// Optional pass 3 (2026-12-08, the user's Siril M33): SP on the faintest visible arm, just above the sky; D3 0 = off.
export const GHS2_DEFAULTS = Object.freeze({ D1: 4, b1: 8, HP1: 0.88, D2: 1.5, b2: 4, HP2: 0.85, sp2_offset: 0.04, D3: 0, b3: 2.5, HP3: 0.80, sp3_offset: 0.015, colour: 'luminance' });

export const MASKED_GALAXY_DEFAULTS = Object.freeze({
  scnr: 0,                 // SCNR green AverageNeutral. Off with the luminance GHS: on yellow light it removes part of
                           // the yellow as 'green' and turns the disc orange (M31: outer B/G 0.90 linear -> 0.86). 0.4 was
                           // needed with the per-channel GHS (olive cast); 0.8 turned the grey halo magenta.
  chroma_blur: 4,          // sigma of the colour-only blur (0 = off)
  gal_lo: 0.03, gal_hi: 0.08, gal_blur: 12,   // galaxy mask: sky + gal_lo .. sky + gal_hi
  disc_lo: 0.30, disc_hi: 0.40, disc_blur: 15,
  core_lo: 0.62, core_hi: 0.85, core_blur: 22, // a tighter core mask (0.82-0.92) left a ring around the nucleus
  core_window: 1.5,        // core mask kept inside core_window x (core radius) around the nucleus (0 = no window)
  hdrmt_layers: 8,         // 0 = no HDRMT
  lhe: [[80, 0.30, 1.8], [180, 0.12, 1.5]],   // [radius, amount, slopeLimit] through the disc mask
  contrast_curve: [[0, 0], [0.45, 0.42], [0.75, 0.70], [1, 1]],
  // Colour stage (2026-11-21, tuned on M31 toward the user's reference look: browner lanes, bluer outer disc,
  // pale-yellow bulge, neutral satellites). 1 / 0 values switch a step off.
  colour_contrast_local: 2.0,   // x local colour difference (pixel vs sigma colour_scale neighbourhood): browner lanes, bluer clouds
  colour_contrast_global: 1.6,  // x difference from the galaxy's mean colour: bluer outer disc vs warmer bulge
  colour_scale: 25,             // neighbourhood sigma (px) for the local colour contrast
  satellite_saturation: 0.3,    // saturation factor on bright compact galaxies outside the nucleus circle (M32, M110)
  core_saturation: 0.45,        // saturation factor through MGF_core (keeps the bulge pale yellow, not orange)
  lane_warmth: 0.5,             // 0-1: tint lane pixels (darker than their colour_scale neighbourhood) toward dust brown
                                // (stylistic: this data's lanes are not redder than the disc around them)
  halo_scnr: 0.8,               // SCNR green (AverageNeutral) through the halo band MGF_gal - MGF_disc (Workflow 7e.3);
                                // global contrast otherwise turns the faintly green halo greener
  saturation_curve: [[0, 0], [0.5, 0.68], [1, 1]],   // 0.76 over-saturated the bulge (inner R/G 1.19 B/G 0.80) before
                                                      // core_saturation existed
});

/**
 * Frame-filling galaxy recipe on: profile stretch.method 'ghs2' (unless masked_galaxy.enabled === false) or
 * masked_galaxy.enabled === true. Drives the prompt section and the agent guardrails below.
 */
export function maskedGalaxyEnabled(brief) {
  const p = brief?.processingProfile || {};
  return p.masked_galaxy?.enabled === true || (p.stretch?.method === 'ghs2' && p.masked_galaxy?.enabled !== false);
}

/**
 * Guardrails (2026-11-21, M31 run dfeb4a46): with the recipe on, the agent pushed LHE to 0.55/2.2 and global colour
 * to 2.0, then stacked a clamp, shell_detail_enhance, three NXT passes and a core graft (blend_regions). Result:
 * crunchy lanes (dip 0.151 vs the reference 0.140), colour mottling, an orange inner disc (R/G 1.21) and a seam
 * around the nucleus; critic 5.8 vs 7.0 for run eb61588b, which kept to the recipe. So, in masked mode:
 *   - the tool caps its strongest settings (MASKED_AGENT_CAPS, reported back when applied);
 *   - the giga agent does not get the generic detail / lift / clamp / graft tools (MASKED_MODE_WITHHELD);
 *   - run_nxt: one pass per view, denoise <= MASKED_NXT_MAX.
 */
export const MASKED_AGENT_CAPS = Object.freeze({ lhe_amount: 0.42, lhe_slope: 2.0, colour_contrast_local: 2.5, colour_contrast_global: 1.8, lane_warmth: 0.7 });
export const MASKED_MODE_WITHHELD = Object.freeze(['multi_scale_enhance', 'shell_detail_enhance', 'run_hdrmt', 'lift_dust', 'lift_outer_disc', 'continuous_clamp', 'blend_regions']);
export const MASKED_NXT_MAX = 0.35;

/** Apply MASKED_AGENT_CAPS to resolved params. Returns { params, capped: ['name from->to', ...] }. Pure. */
export function capMaskedGalaxyParams(p) {
  const c = MASKED_AGENT_CAPS, out = { ...p, lhe: p.lhe.map(x => x.slice()) }, capped = [];
  out.lhe.forEach((x, i) => {
    if (x[1] > c.lhe_amount) { capped.push(`lhe[${i}] amount ${x[1]}->${c.lhe_amount}`); x[1] = c.lhe_amount; }
    if (x[2] > c.lhe_slope) { capped.push(`lhe[${i}] slope ${x[2]}->${c.lhe_slope}`); x[2] = c.lhe_slope; }
  });
  for (const k of ['colour_contrast_local', 'colour_contrast_global', 'lane_warmth']) if (out[k] > c[k]) { capped.push(`${k} ${out[k]}->${c[k]}`); out[k] = c[k]; }
  return { params: out, capped };
}

/** star_protected_blend floor in masked mode: the general star guard (agents/ops/star-guards.mjs). Returns { input, note }. Pure. */
export function maskedStarBlendInput(input = {}, starProfile = {}) {
  return starBlendInput(input, starProfile);
}

/** run_nxt guard in masked mode: null when allowed, else the refusal text. Mutates brief._maskedNxt on success. Pure apart from that. */
export function maskedNxtGuard(brief, input = {}) {
  const v = input.view_id || '?', d = typeof input.denoise === 'number' ? input.denoise : null;
  brief._maskedNxt = brief._maskedNxt || {};
  if (d != null && d > MASKED_NXT_MAX) return `run_nxt REFUSED (frame-filling galaxy recipe): denoise ${d} > ${MASKED_NXT_MAX}. One pass of ~0.30 at the end is enough; heavier NR smears the dust lanes and fine detail (run dfeb4a46).`;
  if (brief._maskedNxt[v]) return `run_nxt REFUSED (frame-filling galaxy recipe): ${v} already had one NXT pass (${brief._maskedNxt[v]}). Chained / masked NXT passes caused colour mottling and lost fine detail (run dfeb4a46). If grain remains, restore the clone and redo the single pass a little stronger (<= ${MASKED_NXT_MAX}).`;
  brief._maskedNxt[v] = d ?? 'default';
  return null;
}

/**
 * run_curves guard in masked mode (M33 run 158f2dc9): with lift_outer_disc withheld, the agent built its own outer mask
 * and lifted it with an RGB curve (burnt core: 26 -> 40 blocks over 0.95), then pushed saturation through MGF_gal
 * (cyan/orange arms). Star layers are exempt. Returns null when allowed, else the refusal text. Pure.
 *   - S curves that RAISE saturation: refused (the tool's colour stage owns saturation; lowering is allowed);
 *   - any curve while a mask is active on the target: refused (masked lifts are the withheld tools by another name).
 */
export const MASKED_STAR_MIN_STRENGTH = STAR_MIN_STRENGTH;
export const MASKED_STAR_MIN_TOP = STAR_MIN_TOP;

export function maskedCurvesRefusal(input = {}, maskActive = false) {
  const v = String(input.view_id || '');
  const pts = Array.isArray(input.points) ? input.points : [];
  if (/star/i.test(v)) return starCurveRefusal(input); // M33 run 1a1e827c: rolloff to 0.81 + blend 0.45 = grey stars
  if (input.channel === 'S' && pts.some(([x, y]) => y > x + 0.01))
    return `run_curves REFUSED (frame-filling galaxy recipe): raising saturation on ${v}. Saturation and colour belong to masked_galaxy_finish (saturation_curve, colour_contrast_local/global, core_saturation): re-run it from the clone with new values. Lowering saturation (all points on/below the diagonal) is allowed.`;
  if (maskActive)
    return `run_curves REFUSED (frame-filling galaxy recipe): ${v} has a mask applied. Masked tone/colour lifts reproduce the withheld lift tools (M33 run 158f2dc9: an outer-disc lift burnt the core, 40 blocks). Remove the mask; change disc_lo/disc_hi, lhe or contrast_curve in masked_galaxy_finish instead, or use adjust_levels for the black point.`;
  return null;
}

const LIMITS = {
  scnr: [0, 1], chroma_blur: [0, 12], gal_lo: [0, 0.3], gal_hi: [0.005, 0.5], gal_blur: [0, 40],
  disc_lo: [0, 0.95], disc_hi: [0.01, 1], disc_blur: [0, 40], core_lo: [0, 0.98], core_hi: [0.02, 1], core_blur: [0, 60],
  core_window: [0, 5], hdrmt_layers: [0, 10],
  colour_contrast_local: [0, 4], colour_contrast_global: [0, 4], colour_scale: [4, 80], satellite_saturation: [0, 2],
  core_saturation: [0, 2], lane_warmth: [0, 1], halo_scnr: [0, 1],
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
  for (const k of Object.keys(GHS2_DEFAULTS)) if (k !== 'colour' && (typeof o[k] !== 'number' || !Number.isFinite(o[k]))) o[k] = GHS2_DEFAULTS[k];
  if (o.colour !== 'luminance' && o.colour !== 'channels') o.colour = GHS2_DEFAULTS.colour;
  o.HP1 = clamp(o.HP1, [0.5, 0.99]); o.HP2 = clamp(o.HP2, [0.5, 0.99]);
  o.sp2_offset = clamp(o.sp2_offset, [0, 0.3]);
  o.HP3 = clamp(o.HP3, [0.5, 0.99]); o.sp3_offset = clamp(o.sp3_offset, [0, 0.3]); o.D3 = clamp(o.D3, [0, 5]);
  return o;
}

/**
 * PixelMath for one GHS pass. 'channels' = the curve on each channel (hue drifts with brightness: bright cores
 * bleach, faint yellow turns olive). 'luminance' = the curve on Rec.709 luminance, RGB scaled by Lnew/Lold, so the
 * calibrated (SPCC) R:G:B ratios survive the stretch (Siril GHS colour model "human-weighted luminance"); a channel
 * pushed past 1 is clipped on its own.
 */
export function ghsPassExpr(c, colour = 'channels') {
  const e = buildGHSExpr(c);
  if (colour !== 'luminance') return { expression: e, symbols: '' };
  return {
    expression: `Lx=0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; Ly=${e.replace(/\$T/g, 'Lx')}; min(1,max(0,$T*Ly/max(Lx,0.0000001)))`,
    symbols: 'Lx,Ly',
  };
}

const SKY_L = `function __skyL(img){ if(!img.isColor) return img.median(); var m=0,w=[0.2126,0.7152,0.0722]; for(var c=0;c<3;c++){img.selectedChannel=c; m+=w[c]*img.median();} img.resetChannelSelection(); return m; }`;
const PM = `function __pm(v,e,sym){ var P=new PixelMath; P.expression=e; if(sym) P.symbols=sym; P.useSingleExpression=true; P.createNewImage=false; P.use64BitWorkingImage=true; P.rescale=false; P.truncate=true; if(!P.executeOn(v)) throw new Error('PixelMath failed'); }`;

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
  // 'channels' runs the native GHS process when installed (identical to the PixelMath formula); 'luminance'
  // stays PixelMath, because native SC_Colour does not use Rec.709 weights (see ghsApplyPjsr).
  const pass = (D, b, sp, HP) => {
    const e = ghsPassExpr(computeGHSCoefficients(D, b, sp, 0, HP), o.colour);
    return o.colour === 'channels' ? ghsApplyPjsr('__v', { D, b, SP: sp, LP: 0, HP }, e.expression) : `__pm(__v,'${e.expression}','${e.symbols}');`;
  };
  const sky1 = +(await q(`${pass(o.D1, o.b1, sp1, o.HP1)} __skyL(__v.image).toFixed(6);`, 'pass 1'));
  const sp2 = Math.min(0.9, sky1 + o.sp2_offset);
  const sky2 = +(await q(`${pass(o.D2, o.b2, sp2, o.HP2)} __skyL(__v.image).toFixed(6);`, 'pass 2'));
  if (!(o.D3 > 0)) return { sp1, sp2, sky1, sky2, params: o };
  const sp3 = Math.min(0.9, sky2 + o.sp3_offset);
  const sky3 = +(await q(`${pass(o.D3, o.b3, sp3, o.HP3)} __skyL(__v.image).toFixed(6);`, 'pass 3'));
  return { sp1, sp2, sky1, sky2, sp3, sky3, params: o };
}

/**
 * GHS passes [{ D, b, SP, HP }] on viewId in order (LP 0), the same pass code as ghsTwoPassStretch. Returns the sky
 * luminance after each pass. Used by the stretches worked out from the image (stretch-sequence.mjs).
 */
export async function ghsApplyPasses(ctx, viewId, passes, colour = 'luminance', { blackPoint = 0 } = {}) {
  const q = async (code, what) => {
    const r = await ctx.pjsr(`${SKY_L}\n${PM}\nvar __v=ImageWindow.windowById('${viewId}'); if(__v.isNull) throw new Error('ghsApplyPasses: no view ${viewId}'); __v=__v.mainView;\n${code}`);
    if (r.status === 'error') throw new Error(`ghsApplyPasses ${what}: ${r.error?.message || 'PJSR error'}`);
    return (r.outputs?.consoleOutput || '').trim();
  };
  if (blackPoint > 0) {
    // black point first: x -> max(0, (x - bp) / (1 - bp)); on luminance with RGB scaled by Lnew/Lold (colour kept)
    const bp = +blackPoint.toFixed(8), den = +(1 - bp).toFixed(8);
    const code = colour === 'luminance'
      ? `__pm(__v,'Lx=0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; Ly=max(0,(Lx-${bp})/${den}); min(1,max(0,$T*Ly/max(Lx,0.0000001)))','Lx,Ly');`
      : `__pm(__v,'max(0,($T-${bp})/${den})','');`;
    await q(`${code} __skyL(__v.image).toFixed(6);`, 'black point');
  }
  const skies = [];
  for (let i = 0; i < passes.length; i++) {
    const { D, b, SP, HP } = passes[i];
    if (!(HP > SP)) throw new Error(`ghsApplyPasses: pass ${i + 1} HP ${HP} <= SP ${SP}`);
    const e = ghsPassExpr(computeGHSCoefficients(D, b, SP, 0, HP), colour);
    const code = colour === 'channels' ? ghsApplyPjsr('__v', { D, b, SP, LP: 0, HP }, e.expression) : `__pm(__v,'${e.expression}','${e.symbols}');`;
    skies.push(+(await q(`${code} __skyL(__v.image).toFixed(6);`, `pass ${i + 1}`)));
  }
  return { skies };
}

/** Mask window ids created (and left open) by maskedGalaxyFinish. */
export const MGF_MASKS = Object.freeze({ gal: 'MGF_gal', disc: 'MGF_disc', core: 'MGF_core', sat: 'MGF_sat' });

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
function mk(id, lo, hi, sigma, win, outside){ var o=ImageWindow.windowById(id); if(!o.isNull) o.forceClose();
  var m=new ImageWindow(img.width,img.height,1,32,true,false,id); var P=new PixelMath; P.symbols='L';
  var wexp='max(0,min(1,('+win+'-sqrt((x()-'+nx+')^2+(y()-'+ny+')^2))/'+(0.25*win)+'))';
  P.expression='L='+LUM+'; max(0,min(1,(L-'+lo+')/'+(hi-lo)+'))'+(win>0?(outside?'*(1-'+wexp+')':'*'+wexp):'');
  P.useSingleExpression=true; P.createNewImage=false; P.rescale=false; P.truncate=true; if(!P.executeOn(m.mainView)) throw new Error('mask '+id+' failed');
  if(sigma>0){ var C=new Convolution; C.mode=Convolution.prototype.Parametric; C.sigma=sigma; C.shape=2; C.aspectRatio=1; C.executeOn(m.mainView); }
  rep[id]=+m.mainView.image.mean().toFixed(4); m.hide(); return m; }
var MG=mk('${MGF_MASKS.gal}', sky+${p.gal_lo}, sky+${p.gal_hi}, ${p.gal_blur}, 0);
var MD=mk('${MGF_MASKS.disc}', ${p.disc_lo}, ${p.disc_hi}, ${p.disc_blur}, 0);
var MC=mk('${MGF_MASKS.core}', ${p.core_lo}, ${p.core_hi}, ${p.core_blur}, ${p.core_window > 0 ? `coreR>0 ? ${p.core_window}*coreR : 0` : 0});
// Satellites (M32, M110 core): peaks of the sigma-10 luminance outside the nucleus circle that are local maxima over
// +-88 px, brighter than 0.4 and at least 0.20 above the median of a 160 px ring (M32 0.47, M110 0.55; the NGC 206 cloud 0.13 must stay out); each gets a soft disc of 2.5x its
// half-width. A "brighter than the local blur" test caught the whole disc edge (mask mean 0.11-0.13).
function satMask(){ var o=ImageWindow.windowById('MGF_sat'); if(!o.isNull) o.forceClose(); o=ImageWindow.windowById('MGF_sbg'); if(!o.isNull) o.forceClose();
  var G=new ImageWindow(img.width,img.height,1,32,true,false,'MGF_sbg'); __pm(G.mainView, LUM);
  var C=new Convolution; C.mode=Convolution.prototype.Parametric; C.sigma=10; C.shape=2; C.aspectRatio=1; C.executeOn(G.mainView);
  var g=G.mainView.image, S=8, gw=Math.floor(img.width/S), gh=Math.floor(img.height/S), a=[];
  for(var j=0;j<gh;j++) for(var i=0;i<gw;i++) a.push(g.sample(i*S,j*S));
  function at(i,j){ return (i<0||j<0||i>=gw||j>=gh) ? 0 : a[j*gw+i]; }
  var win=coreR>0 ? ${p.core_window || 1.5}*coreR : 0, peaks=[];
  for(var j=0;j<gh;j++) for(var i=0;i<gw;i++){ var v=at(i,j); if(v<0.4) continue;
    var x=i*S, y=j*S; if(win>0 && Math.sqrt((x-nx)*(x-nx)+(y-ny)*(y-ny))<win+40) continue;
    var mx=true; for(var dj=-11;dj<=11&&mx;dj++) for(var di=-11;di<=11;di++){ if((di||dj)&&at(i+di,j+dj)>v){ mx=false; break; } } if(!mx) continue;
    var ring=[]; for(var t=0;t<24;t++) ring.push(at(Math.round(i+20*Math.cos(t*Math.PI/12)),Math.round(j+20*Math.sin(t*Math.PI/12)))); ring.sort(function(p,q){return p-q;}); var bg=ring[12];
    if(v-bg<0.20) continue;
    var hw=0; for(var t=0;t<16;t++){ var r=1; while(r<40 && at(Math.round(i+r*Math.cos(t*Math.PI/8)),Math.round(j+r*Math.sin(t*Math.PI/8)))>bg+0.5*(v-bg)) r++; hw+=r*S; } hw/=16;
    peaks.push([x,y,Math.max(30,2.5*hw),+v.toFixed(3),+bg.toFixed(3)]); if(peaks.length>=5) break; }
  G.forceClose(); rep.satellites=peaks;
  var M=new ImageWindow(img.width,img.height,1,32,true,false,'MGF_sat'); var e='0';
  for(var k=0;k<peaks.length;k++){ var R=peaks[k][2]; e='max('+e+',max(0,min(1,('+R+'-sqrt((x()-'+peaks[k][0]+')^2+(y()-'+peaks[k][1]+')^2))/'+(0.4*R)+')))'; }
  __pm(M.mainView, e); M.hide(); return M; }
var MS=null; ${Math.abs(p.satellite_saturation - 1) > 1e-6 ? 'MS=satMask(); rep.MGF_sat=+MS.mainView.image.mean().toFixed(4);' : ''}
function withMask(m, f){ W.mask=m; W.maskEnabled=true; W.maskInverted=false; try { f(); } finally { W.removeMask(); } }
${p.hdrmt_layers > 0 ? `withMask(MC, function(){ var H=new HDRMultiscaleTransform; H.numberOfLayers=${p.hdrmt_layers}; H.numberOfIterations=1; H.invertedIterations=false; H.overdrive=0; H.medianTransform=false; H.toLightness=true; H.preserveHue=true; H.luminanceMask=true; if(!H.executeOn(v)) throw new Error('HDRMT failed'); });` : ''}
var lhe=${J(p.lhe)};
for(var j=0;j<lhe.length;j++) withMask(MD, function(){ var E=new LocalHistogramEqualization; E.radius=lhe[j][0]; E.amount=lhe[j][1]; E.slopeLimit=lhe[j][2]; E.histogramBins=LocalHistogramEqualization.prototype.Bit12; E.circularKernel=true; if(!E.executeOn(v)) throw new Error('LHE failed'); });
withMask(MG, function(){ var K=new CurvesTransformation; K.K=${J(p.contrast_curve)}; K.executeOn(v); var S=new CurvesTransformation; S.S=${J(p.saturation_curve)}; S.executeOn(v); });
${colourStagePjsr(p)}
rep.localContrastAfter=lc();
var cs=[]; for(var c=0;c<3;c++){ img.selectedChannel=c; cs.push(+img.median().toFixed(4)); } img.resetChannelSelection(); rep.skyRGB=cs;
var w=0,n=0; for(var y=Math.max(0,ny-coreR);y<Math.min(img.height,ny+coreR);y+=2) for(var x=Math.max(0,nx-coreR);x<Math.min(img.width,nx+coreR);x+=2){ n++; if(Math.max(img.sample(x,y,0),img.sample(x,y,1),img.sample(x,y,2))>=0.98) w++; }
rep.coreWhiteFraction=n? +(w/n).toFixed(4) : 0;
rep.localContrastBefore=+rep.localContrastBefore.toFixed(5); rep.localContrastAfter=+rep.localContrastAfter.toFixed(5); rep.sky=+sky.toFixed(4);
return JSON.stringify(rep);
})();`;
}

/**
 * PJSR (inside maskedGalaxyFinishPjsr: uses img, v, MG, sky, nx, ny, coreR, mk, rep) for the colour-contrast stage.
 * Works on luminance-normalised colour ratios r = C / L, so luminance is unchanged:
 *   local  : r += (colour_contrast_local - 1)  * (r_s - r_w) * galaxyMask   (r_s: sigma 2, r_w: sigma colour_scale)
 *   global : r += (colour_contrast_global - 1) * (r_w - r_mean) * galaxyMask (r_mean: galaxy mean colour)
 *   satellites: r = 1 + satellite_saturation * (r - 1) through MGF_sat (core-bright pixels OUTSIDE the nucleus circle)
 * r_s/r_w are smoothed so pixel noise is not amplified. Empty string when every factor is neutral.
 */
export function colourStagePjsr(p) {
  const loc = p.colour_contrast_local - 1, glob = p.colour_contrast_global - 1, sat = p.satellite_saturation;
  const cs = p.core_saturation, lw = p.lane_warmth;
  const halo = p.halo_scnr > 0 ? `(function(){ var o=ImageWindow.windowById('MGF_halo'); if(!o.isNull) o.forceClose();
    var H=new ImageWindow(img.width,img.height,1,32,true,false,'MGF_halo'); var P=new PixelMath; P.expression='max(0,MGF_gal-MGF_disc)'; P.useSingleExpression=true; P.createNewImage=false; P.truncate=true; P.executeOn(H.mainView); H.hide();
    W.mask=H; W.maskEnabled=true; W.maskInverted=false;
    try { var N=new SCNR; N.amount=${p.halo_scnr}; N.protectionMethod=SCNR.prototype.AverageNeutral; N.colorToRemove=SCNR.prototype.Green; N.preserveLightness=true; N.executeOn(v); } finally { W.removeMask(); }
    rep.MGF_halo=+H.mainView.image.mean().toFixed(4); H.forceClose(); })();` : '';
  if (Math.abs(loc) < 1e-6 && Math.abs(glob) < 1e-6 && Math.abs(sat - 1) < 1e-6 && Math.abs(cs - 1) < 1e-6 && lw < 1e-6) return halo;
  return `(function(){
  function cp(id, sigma){ var o=ImageWindow.windowById(id); if(!o.isNull) o.forceClose(); var w=new ImageWindow(img.width,img.height,3,32,true,true,id);
    var bv=w.mainView; bv.beginProcess(); bv.image.assign(img); bv.endProcess();
    var C=new Convolution; C.mode=Convolution.prototype.Parametric; C.sigma=sigma; C.shape=2; C.aspectRatio=1; C.executeOn(bv); w.hide(); return w; }
  var WS=cp('MGF_cs', 2), WW=cp('MGF_cw', ${p.colour_scale});
  // galaxy mean colour ratios (wide-smoothed), weighted by the galaxy mask
  var ww=WW.mainView.image, mg=MG.mainView.image, sr=0, sg=0, sb=0, sw=0;
  for(var y=0;y<img.height;y+=6) for(var x=0;x<img.width;x+=6){ var m=mg.sample(x,y); if(m<0.5) continue; var r=ww.sample(x,y,0), g=ww.sample(x,y,1), b=ww.sample(x,y,2), L=0.2126*r+0.7152*g+0.0722*b; if(L<=0) continue; sr+=m*r/L; sg+=m*g/L; sb+=m*b/L; sw+=m; }
  var pm=[sr/sw, sg/sw, sb/sw]; rep.galaxyMeanRatio=[+pm[0].toFixed(4), +pm[1].toFixed(4), +pm[2].toFixed(4)];
  var MS=ImageWindow.windowById('MGF_sat'); if(MS.isNull) MS=null;

  var pre='L=0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; Ls=max(0.00001,0.2126*MGF_cs[0]+0.7152*MGF_cs[1]+0.0722*MGF_cs[2]); Lw=max(0.00001,0.2126*MGF_cw[0]+0.7152*MGF_cw[1]+0.0722*MGF_cw[2]); ';
  function ex(c){ var rs='MGF_cs['+c+']/Ls', rw='MGF_cw['+c+']/Lw', r='$T['+c+']/max(L,0.00001)';
    var e='rr='+r+'+(${loc})*('+rs+'-'+rw+')*MGF_gal+(${glob})*('+rw+'-'+pm[c]+')*MGF_gal; ';
    ${Math.abs(sat - 1) > 1e-6 ? `e+='rr=rr+(${sat}-1)*(rr-1)*MGF_sat; ';` : ''}
    ${Math.abs(cs - 1) > 1e-6 ? `e+='rr=rr+(${cs}-1)*(rr-1)*MGF_core; ';` : ''}
    ${lw > 1e-6 ? `e+='rr=rr+${lw}*max(0,min(1,(Lw-Ls)/(0.12*Lw)))*MGF_gal*('+[1.25,0.96,0.72][c]+'-rr); ';` : ''}
    return pre+e+'max(0,min(1,L*rr))'; }
  var P=new PixelMath; P.useSingleExpression=false; P.symbols='L,Ls,Lw,rr'; P.expression=ex(0); P.expression1=ex(1); P.expression2=ex(2);
  P.createNewImage=false; P.use64BitWorkingImage=true; P.rescale=false; P.truncate=true; var ok=P.executeOn(v);
  WS.forceClose(); WW.forceClose(); if(MS){ rep.MGF_sat=+MS.mainView.image.mean().toFixed(4); }
  if(!ok) throw new Error('colour contrast failed');
  rep.colourStage={local:${p.colour_contrast_local}, global:${p.colour_contrast_global}, scale:${p.colour_scale}, satellite:${sat}, core:${cs}, laneWarmth:${lw}};
})();
${halo}`;
}

/** Run the masked finish on viewId. Returns { report, params } or { error }. */
export async function maskedGalaxyFinish(ctx, viewId, input = {}, profileBlock = {}, { capped: capAgent = false, limits = false } = {}) {
  let params = resolveMaskedGalaxyParams(input, profileBlock), capped = [], limited = [];
  if (limits) ({ params, limited } = limitMaskedGalaxyParams(params, profileBlock));   // tournament: profile values are limits
  if (capAgent) ({ params, capped } = capMaskedGalaxyParams(params));
  const r = await ctx.pjsr(maskedGalaxyFinishPjsr(viewId, params));
  if (r.status === 'error') return { error: r.error?.message || 'PJSR error', params, capped, limited };
  let report;
  try { report = JSON.parse((r.outputs?.consoleOutput || '').trim()); } catch { return { error: 'unreadable report: ' + (r.outputs?.consoleOutput || '').slice(0, 200), params, capped, limited }; }
  return { report, params, capped, limited };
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
    (r.colourStage ? `  colour stage: ${JSON.stringify(r.colourStage)}, galaxy mean ratio ${JSON.stringify(r.galaxyMeanRatio)}${r.MGF_sat != null ? `, satellite mask mean ${r.MGF_sat}` : ''}\n` : '') +
    (r.MGF_halo != null ? `  halo SCNR ${p.halo_scnr} (band mask mean ${r.MGF_halo})\n` : '') +
    `  params: scnr ${p.scnr}, chroma_blur ${p.chroma_blur}, core ${p.core_lo}-${p.core_hi} window x${p.core_window}, disc ${p.disc_lo}-${p.disc_hi}, hdrmt ${p.hdrmt_layers}, lhe ${JSON.stringify(p.lhe)}, sat ${JSON.stringify(p.saturation_curve)}` +
    (res.limited?.length ? `\n  LIMITED (profile): ${res.limited.join(', ')}` : '') +
    (res.capped?.length ? `\n  CAPPED (validated limits for this recipe): ${res.capped.join(', ')}` : '') +
    (warn.length ? `\n  ⚠️ ${warn.join('\n  ⚠️ ')}` : '');
}
