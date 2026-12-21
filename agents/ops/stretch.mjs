// ============================================================================
// Stretch operations extracted from run-pipeline.mjs
// Seti Statistical Stretch (faithful port of statisticalstretch.js v2.3)
// By Franklin Marek (SetiAstro) — CC BY-NC 4.0
// GHS via PixelMath
// ============================================================================

import { getStats } from './stats.mjs';

// ============================================================================
// Seti Statistical Stretch
// Handles both mono (L_work) and color (RGB) images with proper expressions.
// ============================================================================
export async function setiStretch(ctx, viewId, opts = {}) {
  const targetMedian   = opts.targetMedian ?? 0.25;
  const blackpointSigma = opts.blackpointSigma ?? 5.0;
  const noBlackClip    = opts.noBlackClip ?? false;
  const normalize      = opts.normalize ?? false;
  const hdrCompress    = opts.hdrCompress ?? false;
  const hdrAmount      = opts.hdrAmount ?? 0.25;
  const hdrKnee        = opts.hdrKnee ?? 0.35;
  const hdrHeadroom    = opts.hdrHeadroom ?? 0;
  const maxIterations  = opts.iterations ?? 1;
  const convergenceThreshold = 0.001;

  // Detect if image is color
  const isColorR = await ctx.pjsr(`
    var w = ImageWindow.windowById('${viewId}');
    w.mainView.image.isColor ? 'color' : 'mono';
  `);
  const isColor = (isColorR.outputs?.consoleOutput || '').includes('color');

  const st0 = await getStats(ctx, viewId);
  ctx.log(`    Seti stretch [${isColor ? 'color' : 'mono'}]: target=${targetMedian}, bpSigma=${blackpointSigma}, HDR=${hdrCompress}(amount=${hdrAmount},knee=${hdrKnee},headroom=${hdrHeadroom}), maxIter=${maxIterations}`);
  ctx.log(`    Initial: median=${st0.median.toFixed(6)} (${Math.round(st0.median*65535)} ADU), MAD=${st0.mad.toFixed(6)}, max=${(st0.max ?? 0).toFixed(4)}`);

  const T = targetMedian;
  const noClipFlag = noBlackClip ? '1' : '0';

  for (let iter = 0; iter < maxIterations; iter++) {
    let r;

    // Step 1: Blackpoint / rescale
    let bpExpr, bpSymbols;
    if (isColor) {
      // Color linked: luma-weighted blackpoint (Rec.709), applied uniformly to all channels
      bpExpr = [
        'cr=0.2126; cg=0.7152; cb=0.0722;',
        'Med = cr*med($T[0]) + cg*med($T[1]) + cb*med($T[2]);',
        `Sig = 1.4826*(cr*MAD($T[0]) + cg*MAD($T[1]) + cb*MAD($T[2]));`,
        'MinC = min(min($T[0]),min($T[1]),min($T[2]));',
        `BPraw = Med - ${blackpointSigma}*Sig;`,
        `BP = iif(${noClipFlag}, MinC, iif(BPraw < MinC, MinC, BPraw));`,
        'Rescaled = ($T - BP) / (1 - BP);',
        'Rescaled;'
      ].join('\\n');
      bpSymbols = 'cr,cg,cb,Med,Sig,MinC,BPraw,BP,Rescaled';
    } else {
      // Mono: straightforward per-channel
      bpExpr = [
        'Med = med($T);',
        'Sig = 1.4826*MAD($T);',
        `BPraw = Med - ${blackpointSigma}*Sig;`,
        `BP = iif(${noClipFlag}, min($T), iif(BPraw < min($T), min($T), BPraw));`,
        'Rescaled = ($T - BP) / (1 - BP);',
        'Rescaled;'
      ].join('\\n');
      bpSymbols = 'Med, Sig, BPraw, BP, Rescaled';
    }

    r = await ctx.pjsr(`
      var P = new PixelMath;
      P.expression = "${bpExpr}";
      P.useSingleExpression = true;
      P.symbols = "${bpSymbols}";
      P.use64BitWorkingImage = true;
      P.truncate = false;
      P.createNewImage = false;
      P.executeOn(ImageWindow.windowById('${viewId}').mainView);
    `);
    if (r.status === 'error') { ctx.log(`      WARN step1: ${r.error.message}`); break; }

    // Step 2: Midtones transfer (closed-form MTF mapping median -> targetMedian)
    let mtfExpr, mtfSymbols;
    if (isColor) {
      // Color linked: use average of 3 channel medians as single median
      mtfExpr = `MedianColor = avg(Med($T[0]),Med($T[1]),Med($T[2]));\\n((MedianColor-1)*${T}*$T)/(MedianColor*(${T}+$T-1)-${T}*$T)`;
      mtfSymbols = 'L, MedianColor, S';
    } else {
      // Mono: use Med($T) directly
      mtfExpr = `((Med($T)-1)*${T}*$T)/(Med($T)*(${T}+$T-1)-${T}*$T)`;
      mtfSymbols = 'L, S';
    }

    r = await ctx.pjsr(`
      var P = new PixelMath;
      P.expression = "${mtfExpr}";
      P.useSingleExpression = true;
      P.symbols = "${mtfSymbols}";
      P.use64BitWorkingImage = true;
      P.truncate = false;
      P.createNewImage = false;
      P.executeOn(ImageWindow.windowById('${viewId}').mainView);
    `);
    if (r.status === 'error') { ctx.log(`      WARN step2: ${r.error.message}`); break; }

    // Step 3: Normalize or truncate
    if (normalize) {
      const normExpr = isColor
        ? 'Mcolor=max(max($T[0]),max($T[1]),max($T[2]));\\n$T/Mcolor;'
        : '$T/max($T)';
      r = await ctx.pjsr(`
        var P = new PixelMath;
        P.expression = "${normExpr}";
        P.useSingleExpression = true;
        P.symbols = "Mcolor";
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        P.executeOn(ImageWindow.windowById('${viewId}').mainView);
      `);
      if (r.status === 'error') ctx.log(`      WARN step3: ${r.error.message}`);
    } else {
      r = await ctx.pjsr(`
        var P = new PixelMath;
        P.expression = "$T";
        P.useSingleExpression = true;
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        P.executeOn(ImageWindow.windowById('${viewId}').mainView);
      `);
    }

    // Step 4: Optional HDR compress (Hermite soft-knee)
    if (hdrCompress && hdrAmount > 0) {
      let hdrExpr, hdrSymbols;
      if (isColor) {
        // Color: compute luma Y, compress Y, scale RGB uniformly by Yc/Y
        hdrExpr = [
          `a = ${hdrAmount};`,
          `k = ${hdrKnee};`,
          'k = min(0.999999, max(0.1, k));',
          'R = $T[0]; G = $T[1]; B = $T[2];',
          'cr = 0.2126; cg = 0.7152; cb = 0.0722;',
          'Y = cr*R + cg*G + cb*B;',
          'hi = Y > k;',
          't = (Y - k)/(1 - k);',
          't = min(1, max(0, t));',
          't2 = t*t;',
          't3 = t2*t;',
          'h10 = (t3 - 2*t2 + t);',
          'h01 = (-2*t3 + 3*t2);',
          'h11 = (t3 - t2);',
          'm1 = min(5, max(1, 1 + 4*a));',
          `ep = ${(1 - hdrHeadroom).toFixed(4)};`,
          'f = h10*1 + h01*ep + h11*m1;',
          'Yc = k + (1 - k)*min(1, max(0, f));',
          's = iif(hi, iif(Y <= 1.0e-10, 1, Yc/Y), 1);',
          '$T * s;'
        ].join('\\n');
        hdrSymbols = 'a,k,x,hi,t,t2,t3,h10,h01,h11,m1,ep,f,y,R,G,B,cr,cg,cb,Y,Yc,s';
      } else {
        // Mono: compress pixel values directly
        hdrExpr = [
          `a = ${hdrAmount};`,
          `k = ${hdrKnee};`,
          'k = min(0.999999, max(0.1, k));',
          'x = $T;',
          'hi = x > k;',
          't = (x - k)/(1 - k);',
          't = min(1, max(0, t));',
          't2 = t*t;',
          't3 = t2*t;',
          'h10 = (t3 - 2*t2 + t);',
          'h01 = (-2*t3 + 3*t2);',
          'h11 = (t3 - t2);',
          'm1 = min(5, max(1, 1 + 4*a));',
          `ep = ${(1 - hdrHeadroom).toFixed(4)};`,
          'f = h10*1 + h01*ep + h11*m1;',
          'y = k + (1 - k)*min(1, max(0, f));',
          'iif(hi, y, x);'
        ].join('\\n');
        hdrSymbols = 'a,k,x,hi,t,t2,t3,h10,h01,h11,m1,ep,f,y';
      }

      r = await ctx.pjsr(`
        var P = new PixelMath;
        P.expression = "${hdrExpr}";
        P.useSingleExpression = true;
        P.symbols = "${hdrSymbols}";
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        P.executeOn(ImageWindow.windowById('${viewId}').mainView);
      `);
      if (r.status === 'error') ctx.log(`      WARN step4 HDR: ${r.error.message}`);
    }

    // Check convergence
    const stIter = await getStats(ctx, viewId);
    const diff = Math.abs(stIter.median - targetMedian);
    ctx.log(`    Iter ${iter+1}: median=${stIter.median.toFixed(6)} (${Math.round(stIter.median*65535)} ADU), max=${(stIter.max ?? 0).toFixed(4)}, diff=${diff.toFixed(6)}`);

    if (diff < convergenceThreshold) {
      ctx.log(`    Converged after ${iter+1} iteration(s).`);
      break;
    }
  }

  const stFinal = await getStats(ctx, viewId);
  ctx.log(`    Final: median=${stFinal.median.toFixed(6)} (${Math.round(stFinal.median*65535)} ADU), max=${(stFinal.max ?? 0).toFixed(4)}`);
  return stFinal;
}

// ============================================================================
// GHS via PixelMath
// ============================================================================
export function computeGHSCoefficients(orgD, B, SP, LP, HP) {
  const D = Math.exp(orgD) - 1.0;
  if (D === 0) return null;
  let a1,b1,a2,b2,c2,d2,e2,a3,b3,c3,d3,e3,a4,b4,q0,qwp,qlp,q1,q;
  if (B === -1) {
    qlp = -Math.log(1+D*(SP-LP)); q0 = qlp - D*LP/(1+D*(SP-LP));
    qwp = Math.log(1+D*(HP-SP)); q1 = qwp + D*(1-HP)/(1+D*(HP-SP));
    q = 1/(q1-q0);
    a1=0; b1=D/(1+D*(SP-LP))*q;
    a2=-q0*q; b2=-q; c2=1+D*SP; d2=-D; e2=0;
    a3=-q0*q; b3=q; c3=1-D*SP; d3=D; e3=0;
    a4=(qwp-q0-D*HP/(1+D*(HP-SP)))*q; b4=q*D/(1+D*(HP-SP));
    return {type:'log',a1,b1,a2,b2,c2,d2,e2,a3,b3,c3,d3,e3,a4,b4,LP,SP,HP};
  }
  if (B === 0) {
    qlp = Math.exp(-D*(SP-LP)); q0 = qlp - D*LP*Math.exp(-D*(SP-LP));
    qwp = 2 - Math.exp(-D*(HP-SP)); q1 = qwp + D*(1-HP)*Math.exp(-D*(HP-SP));
    q = 1/(q1-q0);
    a1=0; b1=D*Math.exp(-D*(SP-LP))*q;
    a2=-q0*q; b2=q; c2=-D*SP; d2=D; e2=0;
    a3=(2-q0)*q; b3=-q; c3=D*SP; d3=-D; e3=0;
    a4=(qwp-q0-D*HP*Math.exp(-D*(HP-SP)))*q; b4=D*Math.exp(-D*(HP-SP))*q;
    return {type:'exp',a1,b1,a2,b2,c2,d2,e2,a3,b3,c3,d3,e3,a4,b4,LP,SP,HP};
  }
  if (B < 0) {
    const aB = -B;
    qlp = (1-Math.pow(1+D*aB*(SP-LP),(aB-1)/aB))/(aB-1);
    q0 = qlp - D*LP*Math.pow(1+D*aB*(SP-LP),-1/aB);
    qwp = (Math.pow(1+D*aB*(HP-SP),(aB-1)/aB)-1)/(aB-1);
    q1 = qwp + D*(1-HP)*Math.pow(1+D*aB*(HP-SP),-1/aB);
    q = 1/(q1-q0);
    a1=0; b1=D*Math.pow(1+D*aB*(SP-LP),-1/aB)*q;
    a2=(1/(aB-1)-q0)*q; b2=-q/(aB-1); c2=1+D*aB*SP; d2=-D*aB; e2=(aB-1)/aB;
    a3=(-1/(aB-1)-q0)*q; b3=q/(aB-1); c3=1-D*aB*SP; d3=D*aB; e3=(aB-1)/aB;
    a4=(qwp-q0-D*HP*Math.pow(1+D*aB*(HP-SP),-1/aB))*q; b4=D*Math.pow(1+D*aB*(HP-SP),-1/aB)*q;
    return {type:'pow',a1,b1,a2,b2,c2,d2,e2,a3,b3,c3,d3,e3,a4,b4,LP,SP,HP};
  }
  qlp = Math.pow(1+D*B*(SP-LP),-1/B); q0 = qlp - D*LP*Math.pow(1+D*B*(SP-LP),-(1+B)/B);
  qwp = 2 - Math.pow(1+D*B*(HP-SP),-1/B); q1 = qwp + D*(1-HP)*Math.pow(1+D*B*(HP-SP),-(1+B)/B);
  q = 1/(q1-q0);
  a1=0; b1=D*Math.pow(1+D*B*(SP-LP),-(1+B)/B)*q;
  a2=-q0*q; b2=q; c2=1+D*B*SP; d2=-D*B; e2=-1/B;
  a3=(2-q0)*q; b3=-q; c3=1-D*B*SP; d3=D*B; e3=-1/B;
  a4=(qwp-q0-D*HP*Math.pow(1+D*B*(HP-SP),-(B+1)/B))*q; b4=D*Math.pow(1+D*B*(HP-SP),-(B+1)/B)*q;
  return {type:'pow',a1,b1,a2,b2,c2,d2,e2,a3,b3,c3,d3,e3,a4,b4,LP,SP,HP};
}

function n(v) {
  const s = v.toFixed(12).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '.0');
  return v < 0 ? `(${s})` : s;
}

/** The GHS curve of coefficients c (computeGHSCoefficients) at x: the same pieces, in the same order, as buildGHSExpr. */
export function ghsValue(c, x) {
  const seg = (a, b, cc, d, e) => {
    if (c.type === 'log') return a + b * Math.log(cc + d * x);
    if (c.type === 'exp') return a + b * Math.exp(cc + d * x);
    return a + b * Math.exp(e * Math.log(cc + d * x));
  };
  if (c.LP > 0 && x < c.LP) return c.a1 + c.b1 * x;
  if (c.LP < c.SP && x < c.SP) return seg(c.a2, c.b2, c.c2, c.d2, c.e2);
  if (c.HP < 1 && x >= c.HP) return c.a4 + c.b4 * x;
  return seg(c.a3, c.b3, c.c3, c.d3, c.e3);
}

/** Slope of the GHS curve at x (central difference, h = 1e-6, kept inside [0, 1]). */
export function ghsSlope(c, x) {
  const h = 1e-6, lo = Math.max(0, x - h), hi = Math.min(1, x + h);
  return (ghsValue(c, hi) - ghsValue(c, lo)) / (hi - lo);
}

export function buildGHSExpr(c) {
  let e1,e2,e3,e4;
  if (c.type === 'log') {
    e1=`${n(c.a1)}+${n(c.b1)}*$T`; e2=`${n(c.a2)}+${n(c.b2)}*ln(${n(c.c2)}+${n(c.d2)}*$T)`;
    e3=`${n(c.a3)}+${n(c.b3)}*ln(${n(c.c3)}+${n(c.d3)}*$T)`; e4=`${n(c.a4)}+${n(c.b4)}*$T`;
  } else if (c.type === 'exp') {
    e1=`${n(c.a1)}+${n(c.b1)}*$T`; e2=`${n(c.a2)}+${n(c.b2)}*exp(${n(c.c2)}+${n(c.d2)}*$T)`;
    e3=`${n(c.a3)}+${n(c.b3)}*exp(${n(c.c3)}+${n(c.d3)}*$T)`; e4=`${n(c.a4)}+${n(c.b4)}*$T`;
  } else {
    e1=`${n(c.a1)}+${n(c.b1)}*$T`; e2=`${n(c.a2)}+${n(c.b2)}*exp(${n(c.e2)}*ln(${n(c.c2)}+${n(c.d2)}*$T))`;
    e3=`${n(c.a3)}+${n(c.b3)}*exp(${n(c.e3)}*ln(${n(c.c3)}+${n(c.d3)}*$T))`; e4=`${n(c.a4)}+${n(c.b4)}*$T`;
  }
  let result = e3;
  if (c.HP < 1.0) result = `iif($T<${n(c.HP)},${e3},${e4})`;
  if (c.LP < c.SP) result = `iif($T<${n(c.SP)},${e2},${result})`;
  if (c.LP > 0.0) result = `iif($T<${n(c.LP)},${e1},${result})`;
  return result;
}

export function ghsCode(ctx, viewId, orgD, B, SP, LP, HP) {
  // Validate: HP must be > SP, LP must be < SP
  if (HP <= SP) {
    ctx.log(`    WARN: GHS skipped — HP (${HP}) must be > SP (${SP})`);
    return '/* HP<=SP, skipped */';
  }
  if (LP >= SP) {
    ctx.log(`    WARN: GHS skipped — LP (${LP}) must be < SP (${SP})`);
    return '/* LP>=SP, skipped */';
  }
  const c = computeGHSCoefficients(orgD, B, SP, LP, HP);
  if (!c) return '/* D=0 */';
  const expr = buildGHSExpr(c);
  // Safety check: if NaN leaked into the expression, skip
  if (expr.includes('NaN') || expr.includes('Infinity')) {
    ctx.log(`    WARN: GHS produced NaN/Infinity coefficients — skipped`);
    return '/* NaN coefficients, skipped */';
  }
  return ghsApplyPjsr(`ImageWindow.windowById('${viewId}').mainView`, { D: orgD, b: B, SP, LP, HP }, expr);
}

/**
 * PJSR applying one per-channel GHS to the view that `viewExpr` evaluates to. Uses the native
 * GeneralizedHyperbolicStretch process (SC_RGB) when the module is installed, else the PixelMath formula `expr`
 * (buildGHSExpr of the same parameters). Parity on the Bubble linear master, PI 1.9.6 build 1719, six parameter
 * sets covering b = -1, 0, <0, >0 with LP/HP: max |native - PixelMath| = 6e-8 (float32 rounding); native ~2x faster.
 * Only for per-channel stretches: native SC_Colour uses equal or RGB-working-space weights, not Rec.709, and
 * differed by up to 0.003 from the luminance-preserving PixelMath (galaxy-finish ghsPassExpr 'luminance').
 * Sets __ghsNative (true/false) so callers can report which path ran.
 */
export function ghsApplyPjsr(viewExpr, { D, b, SP, LP = 0, HP = 1 }, expr) {
  const f = v => { if (!Number.isFinite(v)) throw new Error(`GHS parameter not finite: ${v}`); return String(v); };
  return `
    var __ghsView = ${viewExpr}, __ghsNative = (typeof GeneralizedHyperbolicStretch !== 'undefined');
    if (__ghsNative) {
      var G = new GeneralizedHyperbolicStretch; G.stretchType = GeneralizedHyperbolicStretch.ST_GeneralisedHyperbolic;
      G.stretchChannel = GeneralizedHyperbolicStretch.SC_RGB; G.inverse = false;
      G.stretchFactor = ${f(D)}; G.localIntensity = ${f(b)}; G.symmetryPoint = ${f(SP)};
      G.shadowProtection = ${f(LP)}; G.highlightProtection = ${f(HP)}; G.blackPoint = 0; G.whitePoint = 1;
      if (!G.executeOn(__ghsView)) throw new Error('GeneralizedHyperbolicStretch failed');
    } else {
      var P = new PixelMath; P.expression = '${expr}'; P.useSingleExpression = true;
      P.createNewImage = false; P.use64BitWorkingImage = true;
      P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
      if (!P.executeOn(__ghsView)) throw new Error('PixelMath GHS failed');
    }
  `;
}

/**
 * MultiscaleAdaptiveStretch (PI 1.9.x native, installed: bin/MultiscaleAdaptiveStretch-pxm.dylib). Parameter ids
 * read from the binary and the official doc (doc/tools/MultiscaleAdaptiveStretch): targetBackground [0,0.5] 0.15,
 * aggressiveness [0,1] 0.7 (shadow clip), dynamicRangeCompression [0,1] 0.4, contrastRecovery (bool),
 * scaleSeparation [8,1024] px (dyadic), contrastRecoveryIntensity [0,1] 1.0, backgroundROIEnabled/X0/Y0/Width/Height,
 * saturationEnabled/Amount/Boost/LightnessMask. Input must be LINEAR (and colour-calibrated for RGB).
 * Background ROI: when not given, the darkest 128x128 block of a coarse grid (star-robust medians).
 */
export async function masStretch(ctx, viewId, o = {}) {
  const p = {
    targetBackground: o.targetBackground ?? 0.15, aggressiveness: o.aggressiveness ?? 0.7,
    dynamicRangeCompression: o.dynamicRangeCompression ?? 0.4, contrastRecovery: o.contrastRecovery ?? true,
    scaleSeparation: o.scaleSeparation ?? 1024, contrastRecoveryIntensity: o.contrastRecoveryIntensity ?? 1.0,
    saturationEnabled: !!o.saturationEnabled, saturationAmount: o.saturationAmount ?? 0.6, saturationBoost: o.saturationBoost ?? 0.5,
  };
  const roi = o.roi || null;
  const r = await ctx.pjsr(`
    var w = ImageWindow.windowById('${viewId}'); if (w.isNull) throw new Error('masStretch: view not found: ${viewId}');
    var img = w.mainView.image, W = img.width, H = img.height, B = 128, roi = ${JSON.stringify(roi)};
    if (!roi) { var best = null, bm = 1e9;
      for (var y = B; y + B < H - B; y += B) for (var x = B; x + B < W - B; x += B) {
        img.selectedRect = new Rect(x, y, x + B, y + B); var m = 0, nc = img.isColor ? 3 : 1;
        for (var c = 0; c < nc; c++) { img.selectedChannel = c; m += img.median(); } img.resetChannelSelection();
        if (m < bm) { bm = m; best = [x, y, B, B]; } }
      img.resetSelections(); roi = best; }
    var P = new MultiscaleAdaptiveStretch;
    P.targetBackground = ${p.targetBackground}; P.aggressiveness = ${p.aggressiveness}; P.dynamicRangeCompression = ${p.dynamicRangeCompression};
    P.contrastRecovery = ${p.contrastRecovery}; P.scaleSeparation = ${p.scaleSeparation}; P.contrastRecoveryIntensity = ${p.contrastRecoveryIntensity};
    P.backgroundROIEnabled = true; P.backgroundROIX0 = roi[0]; P.backgroundROIY0 = roi[1]; P.backgroundROIWidth = roi[2]; P.backgroundROIHeight = roi[3];
    P.saturationEnabled = ${p.saturationEnabled}; P.saturationAmount = ${p.saturationAmount}; P.saturationBoost = ${p.saturationBoost};
    if (!P.executeOn(w.mainView)) throw new Error('MultiscaleAdaptiveStretch execution failed');
    JSON.stringify({ roi: roi, median: w.mainView.image.median() });`, { timeout: 1800000 });
  if (r.status === 'error') throw new Error('masStretch: ' + (r.error?.message || 'PJSR error'));
  const out = JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
  ctx.log?.(`    MAS: ROI ${JSON.stringify(out.roi)} -> median ${out.median?.toFixed(4)}`);
  return { ...out, params: p };
}

// ============================================================================
// Arcsinh stretch for HDR-merged masters (2026-11-24, M42_2 30 x 300 s + 10 x 30 s)
// An HDR merge divides the image by the merged maximum, so the sky sits ~3000x below the core. The Seti stretch
// (and its knee compression of the top 10-12 %) maps that core back to white: core relC 0.026-0.036 on M42_2.
// asinh is linear in the faint range and logarithmic above it, so the extra decades in the core keep their
// structure. Applied to luminance; RGB are scaled by y(L)/L, so colour ratios are kept (a channel pushed past 1 is
// scaled back with the others to keep the hue).
// ============================================================================

/** k such that asinh(k*m)/asinh(k) = target (bisection on log k; the ratio rises monotonically from m to 1). */
export function asinhK(m, target) {
  if (!(m > 0) || !(target > m) || target >= 1) throw new Error(`asinhK: need 0 < m (${m}) < target (${target}) < 1`);
  const f = k => Math.asinh(k * m) / Math.asinh(k);
  let lo = 1e-6, hi = 1e12;
  for (let i = 0; i < 200; i++) { const mid = Math.sqrt(lo * hi); if (f(mid) < target) lo = mid; else hi = mid; }
  return Math.sqrt(lo * hi);
}

/** PixelMath channel expression (c = 0/1/2) for the luminance arcsinh stretch with black point BP and slope k. */
export function asinhExpr(c, BP, k) {
  const A = Math.asinh(k);
  const x = i => `max(0,($T[${i}]-${BP})/(1-${BP}))`;
  return `x0=${x(0)}; x1=${x(1)}; x2=${x(2)}; L=max(1e-9,0.2126*x0+0.7152*x1+0.0722*x2); ` +
    `kL=${k}*L; s=ln(kL+sqrt(kL*kL+1))/${A}/L; mx=max(x0,max(x1,x2))*s; x${c}*s/max(1,mx)`;
}

export async function asinhStretch(ctx, viewId, { targetMedian = 0.1, blackpointSigma = 5 } = {}) {
  const r = await ctx.pjsr(`var img = ImageWindow.windowById('${viewId}').mainView.image, m = [], d = [], mn = [];
    for (var c = 0; c < 3; c++) { img.selectedChannel = c; m.push(img.median()); d.push(img.MAD()); mn.push(img.minimum()); }
    img.resetChannelSelection(); JSON.stringify({ m: m, d: d, mn: mn, color: img.isColor });`);
  const s = JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
  if (!s.color) throw new Error('asinhStretch: colour image required');
  const w = [0.2126, 0.7152, 0.0722];
  const Med = w.reduce((a, wi, i) => a + wi * s.m[i], 0), Sig = 1.4826 * w.reduce((a, wi, i) => a + wi * s.d[i], 0);
  const BP = Math.max(Math.min(...s.mn), Med - blackpointSigma * Sig);
  const m = (Med - BP) / (1 - BP);
  const k = asinhK(m, targetMedian);
  ctx.log(`    asinh stretch: target=${targetMedian}, BP=${BP.toExponential(3)}, sky(rescaled)=${m.toExponential(3)}, k=${k.toExponential(3)}`);
  const ex = [0, 1, 2].map(c => asinhExpr(c, BP, k));
  const q = await ctx.pjsr(`var P = new PixelMath; P.expression = ${JSON.stringify(ex[0])}; P.expression1 = ${JSON.stringify(ex[1])}; P.expression2 = ${JSON.stringify(ex[2])};
    P.useSingleExpression = false; P.symbols = 'x0,x1,x2,L,kL,s,mx'; P.use64BitWorkingImage = true; P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
    P.rescale = false; P.createNewImage = false; P.executeOn(ImageWindow.windowById('${viewId}').mainView);
    var im = ImageWindow.windowById('${viewId}').mainView.image; JSON.stringify({ median: im.median(), max: im.maximum() });`);
  if (q.status === 'error') throw new Error('asinhStretch: ' + (q.error?.message || 'PixelMath failed'));
  const o = JSON.parse(q.outputs?.consoleOutput?.trim() || '{}');
  ctx.log(`    asinh stretch: median=${(o.median ?? 0).toFixed(4)}, max=${(o.max ?? 0).toFixed(4)}`);
  return { k, BP, ...o };
}

/** HDRMultiscaleTransform through a soft core mask (stretched luminance lo..hi, blurred) — local core contrast after
 *  the asinh stretch of an HDR master. Outside the mask the image is untouched. */
export async function maskedCoreHdrmt(ctx, viewId, { layers = 6, iterations = 2, lo = 0.45, hi = 0.70, sigma = 8 } = {}) {
  const r = await ctx.pjsr(`var w = ImageWindow.windowById('${viewId}'), v = w.mainView, o = ImageWindow.windowById('${viewId}_HM'); if (!o.isNull) o.forceClose();
    var m = new ImageWindow(v.image.width, v.image.height, 1, 32, true, false, '${viewId}_HM');
    var P = new PixelMath; P.expression = 'L = 0.2126*${viewId}[0]+0.7152*${viewId}[1]+0.0722*${viewId}[2]; min(1, max(0, (L-${lo})/${(hi - lo).toFixed(4)}))';
    P.symbols = 'L'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; P.executeOn(m.mainView);
    var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${sigma}; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(m.mainView);
    var cov = m.mainView.image.mean();
    w.mask = m; w.maskVisible = false; w.maskInverted = false;
    var H = new HDRMultiscaleTransform; H.numberOfLayers = ${layers}; H.numberOfIterations = ${iterations}; H.invertedIterations = false; H.overdrive = 0; H.medianTransform = false; H.toLightness = true; H.preserveHue = true; H.luminanceMask = true;
    var ok = H.executeOn(v); w.removeMask(); m.forceClose(); if (!ok) throw new Error('HDRMT failed'); JSON.stringify({ maskMean: cov });`);
  if (r.status === 'error') throw new Error('maskedCoreHdrmt: ' + (r.error?.message || 'PJSR error'));
  return JSON.parse(r.outputs?.consoleOutput?.trim() || '{}');
}
