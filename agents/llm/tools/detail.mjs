// Tools for local contrast, faint dust and discs.
import { noHaData, pjsrOrThrow, statsLine, starsBlendedIn } from './shared.mjs';
import { isTournament } from '../gate-contract.mjs';
import { limitHdrmt, resolveLimits, limitMultiScale } from '../limits.mjs';
import { getStats, multiScaleEnhance, shellDetailEnhance } from '../../ops/index.mjs';
import { LIFT_DEFAULTS, maskedLiftView } from '../../ops/finish-tools.mjs';
import { FINE, sharpenFine } from '../../ops/fine-detail.mjs';
import { recordLUsage } from './l-usage.mjs';
import { MASKED_GALAXY_DEFAULTS, maskedGalaxyFinish, maskedGalaxyReportText } from '../../ops/galaxy-finish.mjs';

// masked_ha_lift halo warning: mask coverage (% of frame above half weight) vs the default recipe's on the same image.
// Bubble (2026-11-30): defaults 2.6 %, k0 1.5 / fr 0.3 4.0 % (no halo seen), k0 1 / fr 0.2 5.2 % (the halo setting) -> 1.75x.
// One image only: provisional.
export const MASKED_HA_LIFT_WIDE_RATIO = 1.75;

/**
 * lift_dust's saturation pass expands ALL chroma in the faint band, blue included. On a galaxy without Ha it is capped
 * at LIFT_DUST_GALAXY_SAT. 2026-12-07 (M33 a5cd2001, offline pixmetrics on the saved variants): prep outer blue p90 S
 * 0.25 (vivid 0.1 %) -> 0.51 (vivid 11.6 %) after SCNR 0.3 + lift_dust sat_boost 0.3 + one RGB curve. The lilac share was
 * already 16.6 % at prep (green dip in the data) and rose only to 19.4 %, so SCNR + lift_dust did not create the lilac.
 */
export const LIFT_DUST_GALAXY_SAT = 0.1;
export function liftDustSatBoost(brief, requested) {
  const sat = Math.max(0, Math.min(1.0, requested ?? 0.4));
  const galaxy = /^galaxy/.test(brief?.target?.classification || '');
  if (!galaxy || !noHaData(brief) || sat <= LIFT_DUST_GALAXY_SAT) return { sat, note: '' };
  return { sat: LIFT_DUST_GALAXY_SAT, note: ` [sat_boost capped ${sat} -> ${LIFT_DUST_GALAXY_SAT}: on a galaxy without Ha the boost also saturates the outer-arm blue (M33: blue p90 S 0.25 -> 0.51, OVER-SATURATED OUTER BLUE). Lift brightness here; colour is set later.]` };
}

export const TOOLS = {

  // NOTE: a duplicate `run_scnr` (category 'calibration', default 0.80, unmasked)
  // previously lived here and SHADOWED the masked 0.50 version above (JS keeps the
  // last key), so the agent always got the over-aggressive one that greyed out
  // warm dust/IFN. Removed 2026-06-22. The single run_scnr is the one above.

  // --- Detail ---
  run_lhe: {
    category: 'detail',
    hidden: true,
    definition: {
      name: 'run_lhe',
      description: 'DEPRECATED — use multi_scale_enhance instead. Direct LHE is disabled for normal processing.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          radius: { type: 'integer', description: 'Kernel radius in pixels (24-128)' },
          amount: { type: 'number', description: 'Effect strength (0.10-0.50)' },
          slope_limit: { type: 'number', description: 'Contrast slope limiter (1.1-2.5, default 1.5)' }
        },
        required: ['view_id', 'radius', 'amount']
      }
    },
    handler: async (_ctx, _store, _brief, _input) => {
      return {
        type: 'text',
        text: `TOOL POLICY VIOLATION: Direct run_lhe is disabled. Use multi_scale_enhance instead — it does 3-scale LHE + optional HDRMT + before/after metrics in ONE call. It is 5x faster and includes automatic masking. Call multi_scale_enhance with your desired amounts (lhe_fine_amount, lhe_mid_amount, lhe_large_amount) and mask settings.`
      };
    }
  },

  run_hdrmt: {
    category: 'detail',
    definition: {
      name: 'run_hdrmt',
      description: 'Run HDRMultiscaleTransform. Inverted mode enhances detail; normal mode compresses dynamic range. Use layers=5-7, iterations=1 for inverted. ALWAYS check for ringing on bright cores after.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          layers: { type: 'integer', description: 'Number of decomposition layers (4-8, default 6)' },
          iterations: { type: 'integer', description: 'Number of iterations (default 1)' },
          inverted: { type: 'boolean', description: 'Inverted mode (enhances detail instead of compressing). Preferred for luminance.' },
          to_lightness: { type: 'boolean', description: 'Apply to lightness only for color images (default true)' },
          preserve_hue: { type: 'boolean', description: 'Preserve hue for color images (default true)' }
        },
        required: ['view_id', 'layers']
      }
    },
    handler: async (ctx, _store, brief, rawInput) => {
      const { input, limited } = isTournament(brief) ? limitHdrmt(rawInput, resolveLimits(brief)) : { input: rawInput, limited: [] };
      const inverted = input.inverted ? 'true' : 'false';
      const toLightness = (input.to_lightness !== false) ? 'true' : 'false';
      const preserveHue = (input.preserve_hue !== false) ? 'true' : 'false';
      await pjsrOrThrow(ctx, `
        var P = new HDRMultiscaleTransform;
        P.numberOfLayers = ${input.layers};
        P.numberOfIterations = ${input.iterations ?? 1};
        P.invertedIterations = ${inverted};
        P.overdrive = 0;
        P.medianTransform = false;
        P.scalingFunctionData = [
          0.003906,0.015625,0.023438,0.015625,0.003906,
          0.015625,0.0625,0.09375,0.0625,0.015625,
          0.023438,0.09375,0.140625,0.09375,0.023438,
          0.015625,0.0625,0.09375,0.0625,0.015625,
          0.003906,0.015625,0.023438,0.015625,0.003906
        ];
        P.scalingFunctionRowFilter = [0.0625,0.25,0.375,0.25,0.0625];
        P.scalingFunctionColFilter = [0.0625,0.25,0.375,0.25,0.0625];
        P.scalingFunctionNoiseLayers = 1;
        P.scalingFunctionName = "B3 Spline (5)";
        P.deringing = true;
        P.smallScaleDeringing = 0.000;
        P.largeScaleDeringing = 0.500;
        P.outputDeringingMaps = false;
        P.toLightness = ${toLightness};
        P.preserveHue = ${preserveHue};
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'run_hdrmt');
      `, 'run_hdrmt');
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `HDRMT complete (layers=${input.layers}, inverted=${inverted}). ${statsLine(stats)}${limited.length ? `\nLIMITED (profile): ${limited.join(', ')}` : ''}` };
    }
  },

  lift_outer_disc: {
    category: 'detail',
    definition: {
      name: 'lift_outer_disc',
      description: 'Reveal the faint outer disc/arms WITHOUT a mask edge: the lift follows the galaxy\'s own smoothed light above the sky, zero at the sky, largest at faint levels, zero again at the bright disc. Hue-preserving. Use instead of thresholded-mask lifts, which draw a plateau and a cliff (edge_softness gate).',
      input_schema: { type: 'object', properties: {
        view_id: { type: 'string' },
        strength: { type: 'number', description: '0..1.5 (default 0.4)' },
        scale_px: { type: 'number', description: 'Smoothing sigma of E in px (default rDet/25)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const inv = brief?._inventory;
      if (!inv?.centre || !inv?.rDet) return { type: 'text', text: 'lift_outer_disc unavailable: no signal inventory for this run.' };
      const k = Math.max(0, Math.min(1.5, input.strength ?? 0.4)), sig = input.scale_px || Math.max(8, Math.round(inv.rDet / 25));
      const r = await ctx.pjsr(`
        var w = ImageWindow.windowById('${input.view_id}'); if (w.isNull) throw new Error('view not found');
        var img = w.mainView.image, W = img.width, H = img.height, col = img.isColor;
        var t = new ImageWindow(W, H, 1, 32, true, false, 'LOD_E');
        var P = new PixelMath; P.expression = col ? '0.2126*${input.view_id}[0]+0.7152*${input.view_id}[1]+0.0722*${input.view_id}[2]' : '${input.view_id}'; P.useSingleExpression = true; P.createNewImage = false; P.executeOn(t.mainView);
        var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${sig}; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(t.mainView);
        var ti = t.mainView.image, cx = ${inv.centre[0]}, cy = ${inv.centre[1]}, rd = ${inv.rDet}, sky = [], disc = [], x, y;
        for (y = 0; y < H; y += 8) for (x = 0; x < W; x += 8) { var d = Math.sqrt((x-cx)*(x-cx)+(y-cy)*(y-cy)), v = ti.sample(x, y, 0); if (v <= 1e-6) continue;
          if (d >= 1.15*rd && d < 1.35*rd) sky.push(v); else if (d >= 0.35*rd && d < 0.55*rd) disc.push(v); }
        function med(a){ if (!a.length) return null; a.sort(function(p,q){return p-q;}); return a[a.length>>1]; }
        var s0 = med(sky), dz = med(disc); if (s0 === null) { s0 = med(disc) * 0.3; }
        var E0 = Math.max(1e-4, dz - s0);
        var e = 'max(0, LOD_E - ' + s0 + ')', add = 'max(0, ${k}*' + e + '*(1 - ' + e + '/' + E0 + '))';
        var Q = new PixelMath;
        if (col) { var y0 = '(0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2])', g = '((' + y0 + ' + ' + add + ')/max(1e-6,' + y0 + '))';
          Q.useSingleExpression = true; Q.expression = '$T*' + g; }
        else { Q.useSingleExpression = true; Q.expression = '$T + ' + add; }
        Q.createNewImage = false; Q.rescale = false; Q.truncate = true; Q.executeOn(w.mainView); t.forceClose();
        JSON.stringify({ sky: s0, E0: E0 });`);
      if (r.status === 'error') return { type: 'text', text: `lift_outer_disc failed: ${r.error?.message}` };
      const o = JSON.parse(r.outputs?.consoleOutput || '{}');
      return { type: 'text', text: `Outer disc lifted (strength ${k}, scale ${sig} px; sky ${o.sky?.toFixed(4)}, disc excess ${o.E0?.toFixed(4)}): self-weighted, zero at the sky and at the bright disc — no mask edge.` };
    }
  },

  masked_ha_lift: {
    category: 'detail',
    definition: {
      name: 'masked_ha_lift',
      description: 'Lift the faint red (Ha) outskirts of an emission nebula, in place. Use it LAST in the tonal chain: on the finished STARLESS composition after tone and saturation curves, before the final NXT and star_protected_blend; no midtone/toe curve after it (that flattens the lifted cloud into a pale blob). Mask = smoothstep of the blurred red excess R-(G+B)/2 (median+k0*sd up to e0+fr*(P99.5-e0)), off on the bright core; lift = mtf(mid) on luminance, colour ratios kept. Mask stays open as <view_id>_lift_mask. Lower k0 or narrower fr = halo.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string' },
          mid: { type: 'number', description: `0-0.5, lower = stronger. Default ${LIFT_DEFAULTS.mid}` },
          sigma: { type: 'number', description: `Excess blur px. Default ${LIFT_DEFAULTS.sigma}` },
          k0: { type: 'number', description: `Default ${LIFT_DEFAULTS.k0}` },
          fr: { type: 'number', description: `Default ${LIFT_DEFAULTS.fr}` },
          core_lo: { type: 'number', description: `Core taper start (luminance). Default ${LIFT_DEFAULTS.coreLo}` },
          core_hi: { type: 'number', description: `Lift fully off. Default ${LIFT_DEFAULTS.coreHi}` },
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      if (starsBlendedIn(brief, input.view_id)) {
        return { type: 'text', text: `REFUSED: "${input.view_id}" already has the stars blended in; the red-excess mask would catch red stars and the lift would bloat them. Run masked_ha_lift on the STARLESS composition, then star_protected_blend.` };
      }
      const r = await maskedLiftView(ctx, input.view_id, { mid: input.mid, sigma: input.sigma, k0: input.k0, fr: input.fr, coreLo: input.core_lo, coreHi: input.core_hi, keepMask: true, mode: 'luminance' });
      const f = a => a.map(x => x.toFixed(4)).join('/');
      const wide = r.maskOver50pct > MASKED_HA_LIFT_WIDE_RATIO * Math.max(0.01, r.maskOver50pctDefault);
      return { type: 'text', text: `masked_ha_lift applied to ${input.view_id}: mask e0=${r.e0.toFixed(4)} e1=${r.e1.toFixed(4)} (excess median ${r.excessMedian.toFixed(4)}, sd ${r.excessSd.toFixed(4)}); ${r.maskOver50pct}% of the frame above half mask (default recipe: ${r.maskOver50pctDefault}%).\n` +
        `  Channel medians R/G/B ${f(r.medianBefore)} -> ${f(r.median)}; saturation inside the mask ${r.maskSaturation ? r.maskSaturation.join(' -> ') : 'n/a'}. Mask kept as ${r.maskId}.\n` +
        (wide ? `  WARNING: coverage is ${MASKED_HA_LIFT_WIDE_RATIO}x+ the default recipe's: the mask may be saturated over a large disc (halo risk). Inspect ${r.maskId}; raise k0 or fr, or restore the clone.\n` : '') +
        `  Check the outskirts at 1:1 (save_and_show_preview region="subject") and measure_subject_detail against the clone.` };
    }
  },

  lift_dust: {
    category: 'detail',
    definition: {
      name: 'lift_dust',
      description: 'Selective brown-IFN / dust recovery for reflection nebulae and dusty fields: a hue-preserving brightness+contrast lift of the faint dust band (above background, below the core), then a saturation boost in that band only (capped on galaxies without Ha). Use instead of a global additive lift, which greys the field. Check measure_dust_coverage before and after.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to operate on' },
          lift_amount: { type: 'number', description: 'Dust brightness/contrast gain (default 0.6, range 0.3-1.2)' },
          sat_boost: { type: 'number', description: 'Dust warm-saturation boost (default 0.4, range 0-1)' },
          core_taper_low: { type: 'number', description: 'Luminance where lift begins tapering off (default 0.30)' },
          core_taper_high: { type: 'number', description: 'Luminance where lift is fully off, protecting the core (default 0.50)' },
          mask_view_id: { type: 'string', description: 'OPTIONAL outer-field mask (mono, same geometry): 1 = lift dust here, 0 = protect (the nebula). Confines the lift spatially so it never brightens/flattens the core. Build via create_luminance_mask(...) then mask_ops(invert=true, dilate_px, blur_sigma), or create_zone_masks(halo).' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const amt = Math.max(0, Math.min(1.2, input.lift_amount ?? 0.6));
      const { sat: satk, note: satNote } = liftDustSatBoost(_brief, input.sat_boost);
      const cLo = input.core_taper_low ?? 0.30;
      const cHi = input.core_taper_high ?? 0.50;
      const mv = input.mask_view_id;
      const maskMul = mv ? ` * ${mv}[0]` : '';   // optional outer-field mask: confine the lift spatially, protect the nebula
      const code = `
        var w = ImageWindow.windowById('${input.view_id}');
        if (w.isNull) throw new Error('lift_dust: view not found: ${input.view_id}');
        if (!w.mainView.image.isColor) throw new Error('lift_dust: requires a color image');
        ${mv ? `var mw=ImageWindow.windowById('${mv}'); if(mw.isNull) throw new Error('lift_dust: mask ${mv} not found'); if(mw.mainView.image.width!==w.mainView.image.width||mw.mainView.image.height!==w.mainView.image.height) throw new Error('lift_dust: mask geometry mismatch');` : ''}
        var bg = w.mainView.image.median();
        // Pass 1: hue-preserving dust-band brightness+contrast gain. Anchored at the
        // background median (factor=1 at L=bg) so the noise floor is NOT lifted; gain
        // tapers to 1 above core_taper_high so the bright core is untouched.
        // PixelMath: definitions are statements in the EXPRESSION (semicolon-separated,
        // last statement is the output); P.symbols lists the NAMES; conditionals use iif().
        var P = new PixelMath;
        P.expression = [
          'L = 0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]',
          'mask = (1 - max(0, min(1, (L - ${cLo})/(${cHi} - ${cLo}))))${maskMul}',
          'Lp = ' + bg + ' + (L - ' + bg + ')*(1 + ${amt}*mask)',
          'factor = iif(L > 0.0008, Lp/L, 1)',
          '$T * factor'
        ].join('; ');
        P.symbols = 'L, mask, Lp, factor';
        P.useSingleExpression = true;
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        P.executeOn(w.mainView);
        // Pass 2: warm dust saturation boost (chroma expansion, peaks in the dust band)
        var bg2 = w.mainView.image.median();
        var P2 = new PixelMath;
        P2.expression = [
          'L = 0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]',
          'lo = ' + bg2 + '*1.05',
          // ramp reaches full just above background (lo + bg*0.55 ~= bg*1.6) so the
          // FAINT dust band (L ~ bg*1.3..0.3) is fully covered, not the mid-tones.
          'up = max(0, min(1, (L - lo)/(' + bg2 + '*0.55)))',
          'down = 1 - max(0, min(1, (L - ${cLo})/(${cHi} - ${cLo})))',
          'dmask = up*down${maskMul}',
          'L + (1 + ${satk}*dmask)*($T - L)'
        ].join('; ');
        P2.symbols = 'L, lo, up, down, dmask';
        P2.useSingleExpression = true;
        P2.use64BitWorkingImage = true;
        P2.truncate = true; P2.truncateLower = 0; P2.truncateUpper = 1;
        P2.createNewImage = false;
        P2.executeOn(w.mainView);
        var s = w.mainView.image;
        JSON.stringify({ median: s.median(), max: s.maximum() });
      `;
      const r = await ctx.pjsr(code);
      if (r.status === 'error') return { type: 'text', text: `lift_dust FAILED: ${r.error?.message || r.result}` };
      let st = {}; try { st = JSON.parse(r.result || '{}'); } catch {}
      return { type: 'text', text: `lift_dust applied (lift=${amt}, sat=${satk}, taper ${cLo}-${cHi}). New median=${(st.median ?? 0).toFixed(4)}, max=${(st.max ?? 0).toFixed(4)}. Re-run measure_dust_coverage to confirm dustMeanSat/fieldP95 rose.${satNote}` };
    }
  },

  inject_l_ifn: {
    category: 'detail',
    definition: {
      name: 'inject_l_ifn',
      description: 'Inject the faint IFN/dust structure from the deep L channel into the combined RGB luminance (lrgb_combine LinearFits L down and loses it), through a field mask that tapers off in the bright core, then warm-tint the injected dust so it reads brown. Hue-preserving. When the nebula\'s mid-tones overlap the dust luminance, also pass mask_view_id = an OUTER-FIELD mask (1 in the outskirts, 0 over the nebula) so the dust fills around the nebula without flattening its core. Run measure_dust_coverage before and after.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Combined RGB target view to inject into' },
          l_view_id: { type: 'string', description: 'L source view (default FILTER_L). Must match target geometry.' },
          strength: { type: 'number', description: 'Injection strength (default 0.4, range 0.2-0.7)' },
          warm: { type: 'number', description: 'Warm-tint amount on injected dust (default 0.12, range 0-0.3)' },
          core_taper_low: { type: 'number', description: 'Luminance where injection begins tapering off (default 0.22 — protects the bright nebula)' },
          core_taper_high: { type: 'number', description: 'Luminance where injection is fully off (default 0.38)' },
          mask_view_id: { type: 'string', description: 'OPTIONAL outer-field mask (mono, same geometry): 1 = fill dust here, 0 = protect (the nebula). Multiplies the luminance taper for hard spatial core protection. Build via create_luminance_mask(...) then mask_ops(invert=true, dilate_px, blur_sigma), or create_zone_masks(halo).' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const lView = input.l_view_id || 'FILTER_L';
      const mv = input.mask_view_id;
      const str = Math.max(0, Math.min(1.0, input.strength ?? 0.4));
      const warm = Math.max(0, Math.min(0.4, input.warm ?? 0.12));
      const cLo = input.core_taper_low ?? 0.22;
      const cHi = input.core_taper_high ?? 0.38;
      // Guard: target color, L view present + same geometry (and mask if provided). Return L background median.
      const g = await ctx.pjsr(`
        var t=ImageWindow.windowById('${input.view_id}'); var l=ImageWindow.windowById('${lView}');
        if(t.isNull) 'ERR:target ${input.view_id} missing';
        else if(l.isNull) 'ERR:L view ${lView} missing';
        else if(!t.mainView.image.isColor) 'ERR:target is not a color image';
        else { var ti=t.mainView.image, li=l.mainView.image;
          if(ti.width!==li.width || ti.height!==li.height) 'ERR:geometry mismatch '+ti.width+'x'+ti.height+' vs '+li.width+'x'+li.height;
          ${mv ? `else { var mw=ImageWindow.windowById('${mv}'); if(mw.isNull) 'ERR:mask ${mv} missing'; else if(mw.mainView.image.width!==ti.width||mw.mainView.image.height!==ti.height) 'ERR:mask geometry mismatch'; else 'OK:'+li.median(); }` : `else 'OK:'+li.median();`} }
      `);
      const gv = (g.result || g.outputs?.consoleOutput || '').trim();
      if (gv.indexOf('ERR:') === 0) return { type: 'text', text: `inject_l_ifn FAILED: ${gv.slice(4)}` };
      const Lbg = parseFloat(gv.split(':')[1]) || 0;
      const maskMul = mv ? ` * ${mv}[0]` : '';   // spatial core protection (outer-field mask)
      // Shared symbol chain (definitions live in the expression per PixelMath; symbols lists names)
      const chain = `Lc = 0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; Ld = max(0, ${lView}[0] - ${Lbg}); mask = (1 - max(0, min(1, (Lc - ${cLo})/(${cHi} - ${cLo}))))${maskMul}`;
      const code = `
        var w=ImageWindow.windowById('${input.view_id}');
        // Pass 1: hue-preserving luminance injection of L's faint dust structure into the field
        var P=new PixelMath;
        P.expression='${chain}; Lnew = Lc + ${str}*mask*Ld; factor = iif(Lc > 0.0008, Lnew/Lc, 1); $T * factor';
        P.symbols='Lc, Ld, mask, Lnew, factor';
        P.useSingleExpression=true; P.use64BitWorkingImage=true;
        P.truncate=true; P.truncateLower=0; P.truncateUpper=1; P.createNewImage=false;
        P.executeOn(w.mainView);
        // Pass 2: warm tint on the injected dust (per-channel, ADDITIVE so it tints
        // faint/dark dust toward brown — multiplicative does nothing to near-black dust).
        // tint scales with injected L dust amount; the field mask keeps the bright blue
        // core untouched. Brown = R up, G up less, B down.
        var Q=new PixelMath;
        Q.expression='${chain}; tint = ${warm}*mask*min(1, Ld*3); $T + tint';
        Q.expression1='${chain}; tint = ${warm}*mask*min(1, Ld*3); $T + 0.35*tint';
        Q.expression2='${chain}; tint = ${warm}*mask*min(1, Ld*3); $T - 0.45*tint';
        Q.symbols='Lc, Ld, mask, tint';
        Q.useSingleExpression=false; Q.use64BitWorkingImage=true;
        Q.truncate=true; Q.truncateLower=0; Q.truncateUpper=1; Q.createNewImage=false;
        Q.executeOn(w.mainView);
        var s=w.mainView.image; JSON.stringify({median:s.median(), max:s.maximum()});
      `;
      const r = await ctx.pjsr(code);
      if (r.status === 'error') return { type: 'text', text: `inject_l_ifn FAILED: ${r.error?.message || r.result}` };
      let st = {}; try { st = JSON.parse(r.result || '{}'); } catch {}
      recordLUsage(brief, 'inject_l_ifn', input.view_id);
      return { type: 'text', text: `inject_l_ifn applied (from ${lView}, strength=${str}, warm=${warm}, Lbg=${Lbg.toFixed(4)}). New median=${(st.median ?? 0).toFixed(4)}, max=${(st.max ?? 0).toFixed(4)}. Re-run measure_dust_coverage — dustCoverage/fieldP95 should rise.` };
    }
  },

  multi_scale_enhance: {
    category: 'detail',
    definition: {
      name: 'multi_scale_enhance',
      description: '3-scale masked LHE + optional HDRMT in ONE call with before/after detail metrics. Use INSTEAD of individual run_lhe calls; call again with different params to bracket. If improvement < 5%, soften the mask (lower clipLow) or raise amounts.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to enhance' },
          mask_clip_low: { type: 'number', description: 'Mask clip low (0.04=soft/faint structure, 0.10=medium, 0.15=tight). Default 0.06' },
          mask_blur: { type: 'number', description: 'Mask blur sigma (3-10). Default 5' },
          mask_gamma: { type: 'number', description: 'Mask gamma (1.0-3.0, higher=protect brights more). Default 2.0' },
          lhe_fine_radius: { type: 'number', description: 'Fine LHE radius (16-32). Default 24' },
          lhe_fine_amount: { type: 'number', description: 'Fine LHE amount (0.10-0.40). Default 0.20' },
          lhe_mid_radius: { type: 'number', description: 'Mid LHE radius (35-64). Default 48' },
          lhe_mid_amount: { type: 'number', description: 'Mid LHE amount (0.15-0.50). Default 0.30' },
          lhe_large_radius: { type: 'number', description: 'Large LHE radius (80-150). Default 100' },
          lhe_large_amount: { type: 'number', description: 'Large LHE amount (0.20-0.50). Default 0.30' },
          lhe_slope_limit: { type: 'number', description: 'LHE slope limit (1.2-2.0). Default 1.5' },
          do_hdrmt: { type: 'boolean', description: 'Apply HDRMT after LHE. Default true' },
          hdrmt_layers: { type: 'number', description: 'HDRMT layers (4-7). Default 5' },
          hdrmt_median_transform: { type: 'boolean', description: 'Use median transform (prevents ringing in star fields). Default true' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, rawInput) => {
      const { input, limited } = isTournament(brief) ? limitMultiScale(rawInput, resolveLimits(brief)) : { input: rawInput, limited: [] };
      // POLICY BLOCK: emission nebulae must use shell_detail_enhance instead
      const classification = brief?.target?.classification || '';
      if (classification.includes('emission')) {
        return {
          type: 'text',
          text: `[BLOCKED] multi_scale_enhance is DISABLED for emission nebulae. ` +
            `LHE-driven brightness amplification causes destructive highlight compression on bright shells. ` +
            `Use shell_detail_enhance instead — it enhances texture without increasing peak brightness. ` +
            `Call: shell_detail_enhance(view_id="${input.view_id}", medium_amount=1.0, large_amount=0.5)`
        };
      }
      const result = await multiScaleEnhance(ctx, input.view_id, {
        maskClipLow: input.mask_clip_low,
        maskBlur: input.mask_blur,
        maskGamma: input.mask_gamma,
        lheFineRadius: input.lhe_fine_radius,
        lheFineAmount: input.lhe_fine_amount,
        lheMidRadius: input.lhe_mid_radius,
        lheMidAmount: input.lhe_mid_amount,
        lheLargeRadius: input.lhe_large_radius,
        lheLargeAmount: input.lhe_large_amount,
        lheSlopeLimit: input.lhe_slope_limit,
        doHDRMT: input.do_hdrmt,
        hdrmtLayers: input.hdrmt_layers,
        hdrmtMedianTransform: input.hdrmt_median_transform,
      });
      if (result.error) {
        return { type: 'text', text: `multi_scale_enhance FAILED: ${result.error}` };
      }
      return {
        type: 'text',
        text: `[MULTI-SCALE ENHANCE] ${result.details}\n` +
          `  Before: detail=${result.before.detailScore.toFixed(6)}, brightPx=${result.before.brightPixels}\n` +
          `  After:  detail=${result.after.detailScore.toFixed(6)}, brightPx=${result.after.brightPixels}\n` +
          `  Improvement: ${result.improvement > 0 ? '+' : ''}${result.improvement.toFixed(1)}%\n` +
          `  Params: LHE fine=${result.params.lhe.fine.r}/${result.params.lhe.fine.a} mid=${result.params.lhe.mid.r}/${result.params.lhe.mid.a} large=${result.params.lhe.large.r}/${result.params.lhe.large.a} | HDRMT=${result.params.hdrmt.applied ? result.params.hdrmt.layers + 'L' : 'off'}` +
          (limited.length ? `\n  LIMITED (profile): ${limited.join(', ')}` : '')
      };
    }
  },

  masked_galaxy_finish: {
    category: 'detail',
    definition: {
      name: 'masked_galaxy_finish',
      description: 'FRAME-FILLING GALAXY RECIPE in one call, on the stretched STARLESS colour image: colour-noise blur (SCNR optional, off by default), galaxy/disc/core masks from the starless luminance, HDRMT through the core mask, two LHE passes through the disc mask (dust lanes), contrast + saturation curves through the galaxy mask, then a luminance-neutral colour stage (local/global colour contrast, brown lanes, pale-yellow bulge, neutral auto-detected satellites, halo-band SCNR). Clone the view first and tune by re-running from the clone. Masks MGF_gal / MGF_disc / MGF_core / MGF_sat stay open for follow-up curves. Stars are not touched.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Stretched starless colour view' },
          scnr: { type: 'number', description: `SCNR green amount (0-1). Default ${MASKED_GALAXY_DEFAULTS.scnr}: on a true-colour (luminance GHS) image SCNR turns yellow light orange; use 0.3-0.4 only if the disc reads olive` },
          chroma_blur: { type: 'number', description: `Colour-noise blur sigma (0 = off). Default ${MASKED_GALAXY_DEFAULTS.chroma_blur}` },
          gal_lo: { type: 'number', description: `Galaxy mask start above the sky. Default ${MASKED_GALAXY_DEFAULTS.gal_lo}` },
          gal_hi: { type: 'number', description: `Galaxy mask full above the sky. Default ${MASKED_GALAXY_DEFAULTS.gal_hi}` },
          disc_lo: { type: 'number', description: `Disc mask start (absolute luminance). Default ${MASKED_GALAXY_DEFAULTS.disc_lo}` },
          disc_hi: { type: 'number', description: `Disc mask full. Default ${MASKED_GALAXY_DEFAULTS.disc_hi}` },
          core_lo: { type: 'number', description: `Core mask start. Default ${MASKED_GALAXY_DEFAULTS.core_lo} (tighter, e.g. 0.82, left a ring round the nucleus)` },
          core_hi: { type: 'number', description: `Core mask full. Default ${MASKED_GALAXY_DEFAULTS.core_hi}` },
          core_window: { type: 'number', description: `Core mask limited to this many core radii around the nucleus (0 = whole frame). Default ${MASKED_GALAXY_DEFAULTS.core_window}` },
          hdrmt_layers: { type: 'number', description: `HDRMT layers through the core mask (0 = off). Default ${MASKED_GALAXY_DEFAULTS.hdrmt_layers}` },
          lhe: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: `LHE passes through the disc mask, [[radius, amount, slopeLimit], ...] (max 3). Default ${JSON.stringify(MASKED_GALAXY_DEFAULTS.lhe)}` },
          contrast_curve: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: `Lightness (K) curve through the galaxy mask. Default ${JSON.stringify(MASKED_GALAXY_DEFAULTS.contrast_curve)}` },
          saturation_curve: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: `Saturation (S) curve through the galaxy mask. Default ${JSON.stringify(MASKED_GALAXY_DEFAULTS.saturation_curve)}` },
          colour_contrast_local: { type: 'number', description: `Local colour contrast x (1 = off): browner lanes, bluer star clouds. Default ${MASKED_GALAXY_DEFAULTS.colour_contrast_local}` },
          colour_contrast_global: { type: 'number', description: `Colour difference from the galaxy mean x (1 = off): bluer outer disc vs warm bulge. Default ${MASKED_GALAXY_DEFAULTS.colour_contrast_global}` },
          colour_scale: { type: 'number', description: `Neighbourhood sigma (px) for local colour contrast. Default ${MASKED_GALAXY_DEFAULTS.colour_scale}` },
          core_saturation: { type: 'number', description: `Saturation factor through the core mask (bulge pale yellow, not orange). Default ${MASKED_GALAXY_DEFAULTS.core_saturation}` },
          satellite_saturation: { type: 'number', description: `Saturation factor on auto-detected satellite galaxies (M32/M110), 1 = off. Default ${MASKED_GALAXY_DEFAULTS.satellite_saturation}` },
          lane_warmth: { type: 'number', description: `0-1 brown tint on dust-lane pixels. Default ${MASKED_GALAXY_DEFAULTS.lane_warmth}` },
          halo_scnr: { type: 'number', description: `SCNR green through the halo band only. Default ${MASKED_GALAXY_DEFAULTS.halo_scnr}` },
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const res = await maskedGalaxyFinish(ctx, input.view_id, input, brief?.processingProfile?.masked_galaxy || {}, { capped: true, limits: isTournament(brief) });
      return { type: 'text', text: maskedGalaxyReportText(res) };
    }
  },

  shell_detail_enhance: {
    category: 'detail',
    definition: {
      name: 'shell_detail_enhance',
      description: 'Enhance texture/filament detail in bright emission shells WITHOUT raising peak brightness (brightness-neutral multi-scale high-pass, no clamp needed afterwards). Use INSTEAD of multi_scale_enhance on bright shells, where LHE pushes brightness into a clamp-flatten cycle. Returns before/after shell texture.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View to enhance (modified in place)' },
          mask_id: { type: 'string', description: 'Shell zone mask ID (auto-created if omitted)' },
          medium_sigma: { type: 'number', description: 'Filament-scale blur sigma (default 18, range 10-30)' },
          medium_amount: { type: 'number', description: 'Filament boost strength (default 1.0, range 0.3-2.5)' },
          large_sigma: { type: 'number', description: 'Regional tonal gradient sigma (default 55, range 35-80)' },
          large_amount: { type: 'number', description: 'Regional boost strength (default 0.5, range 0.0-1.5)' },
          fine_sigma: { type: 'number', description: 'Band-pass lower edge in px (default 1.5): the detail layer is (smoothed at fine_sigma - blurred), so single-pixel noise is not amplified. 0.5 approaches the old high-pass behaviour.' },
          protect_knee: { type: 'number', description: 'Luminance above which enhancement attenuates (default 0.80)' },
          protect_softness: { type: 'number', description: 'Attenuation rate — higher=steeper rolloff (default 4.0)' },
          auto_zone: { type: 'boolean', description: 'Auto-create adaptive shell zone mask (default true)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await shellDetailEnhance(ctx, input.view_id, {
        maskId: input.mask_id,
        mediumSigma: input.medium_sigma,
        mediumAmount: input.medium_amount,
        largeSigma: input.large_sigma,
        largeAmount: input.large_amount,
        fineSigma: input.fine_sigma,
        protectKnee: input.protect_knee,
        protectSoftness: input.protect_softness,
        autoZone: input.auto_zone,
        roi: brief?._roi
      });
      if (result.error) return { type: 'text', text: `shell_detail_enhance error: ${result.error}` };
      return {
        type: 'text',
        text: `[SHELL DETAIL ENHANCE] ${result.details}\n` +
          `  Before: gradient=${result.before?.gradientEnergy?.toFixed(6)}, localStdDev=${result.before?.shellLocalStdDev?.toFixed(4)}\n` +
          `  After:  gradient=${result.after?.gradientEnergy?.toFixed(6)}, localStdDev=${result.after?.shellLocalStdDev?.toFixed(4)}\n` +
          `  Improvement: gradient=${result.improvement?.toFixed(1)}%, stddev=${result.stddevImprovement?.toFixed(1)}% (pixel-scale energy: more is NOT better; judge structure vs grain at 1:1)\n` +
          `  Max after: ${result.maxAfter?.toFixed(4)}, protection engaged: ${result.protectionEngaged}\n` +
          `  Params: medium=${result.params?.mediumSigma}/${result.params?.mediumAmount} large=${result.params?.largeSigma}/${result.params?.largeAmount} fine=${result.params?.fineSigma} knee=${result.params?.protectKnee}`
      };
    }
  },
  sharpen_fine: {
    category: 'detail',
    definition: {
      name: 'sharpen_fine',
      description: 'Fine sharpening of the finished STARLESS picture: once, last before the stars, no noise reduction after it. Raises detail 2-8 px across where it stands out from the grain; grain, sky and colour stay. The strength is worked out from the picture.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string' },
          amount: { type: 'number', description: 'Share of that strength (default 1; 0.3 softer to 1.5 stronger)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, { view_id, amount = 1 }) => {
      let p; try { p = await sharpenFine(ctx, view_id, { amount: Math.min(1.5, Math.max(0.3, amount)) }); } catch (e) { return { type: 'text', text: `ERROR: sharpen_fine: ${e.message}` }; }
      const n = v => v.toFixed(4), text = !p ? 'Nothing changed: no object stands out from the sky.' : !p.strength ? p.share > 0.002 ? `Nothing changed: the detail is ${n(p.detail)} already; from ${FINE.wanted} on it is crisp enough.` : 'Nothing changed: no detail stands out from the grain.'
        : `Fine sharpening of ${view_id}: strength ${p.strength.toFixed(2)}. Detail in the richest tenth of the object was ${n(p.detail)}; it goes part of the way to ${FINE.wanted}, the crispest that still looked good. Detail stands out from the grain in ${Math.round(100 * p.share)} % of the object; the rest stayed as it was, and so did detail stronger than ${FINE.limit}.`;
      return { type: 'text', text };
    }
  },
};
