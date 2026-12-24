// Tools that bring luminance and H-alpha into a colour image.
import { pjsrOrThrow, statsLine } from './shared.mjs';
import { getStats, checkSaturation } from '../../ops/index.mjs';
import { recordLUsage } from './l-usage.mjs';

/**
 * Shared CIE-Y luminance replacement (extracted from the lrgb_combine PixelMath fallback).
 * Yn = w*L + (1-w)*Y ; ratio = min(max(Yn,1e-5)/max(Y,1e-5), 3) ; $T * (1 + M*(ratio-1)).
 * M = mask[0] when maskId given (an unmasked-pixel multiply by mask would zero pixels), else 1.
 * Truncates to 0..1 only; no hard cap (soft compression belongs to continuous_clamp / rolloff).
 */
async function applyLuminanceInjection(ctx, viewId, lViewId, weight, maskId, label) {
  const mask = maskId ? `M = ${maskId}[0]; ` : '';
  const finalExpr = maskId ? '$T * (1 + M*(ratio-1))' : '$T * ratio';
  const symbols = maskId ? 'Y, Yn, ratio, M' : 'Y, Yn, ratio';
  const expr = `Y = 0.2126*$T[0] + 0.7152*$T[1] + 0.0722*$T[2]; Yn = ${weight}*${lViewId} + (1-${weight})*Y; ratio = min(max(Yn, 0.00001) / max(Y, 0.00001), 3.0); ${mask}${finalExpr}`;
  await pjsrOrThrow(ctx, `
    var PM = new PixelMath;
    PM.expression = "${expr}";
    PM.symbols = "${symbols}";
    PM.useSingleExpression = true;
    PM.use64BitWorkingImage = true;
    PM.truncate = true; PM.truncateLower = 0; PM.truncateUpper = 1;
    PM.createNewImage = false;
    execOrThrow(PM, ImageWindow.windowById('${viewId}').mainView, '${label}');
  `, label);
}

/**
 * PixelMath of ha_inject_luminance: every channel times the same factor, so the colour stays. With `limit` the light added to the
 * strongest channel shrinks as it nears the limit (added * room / (added + room)): always rising, never past it.
 */
export function haLuminanceExpr(ha, strength, limit = null) {
  const y = '(0.2126*$T[0] + 0.7152*$T[1] + 0.0722*$T[2])', add = `${strength} * max(${ha} - ${y}, 0)`; if (!limit) return `$T + ${add} * $T / max(${y}, 0.00001)`;
  const top = 'max(max($T[0], $T[1]), $T[2])', more = `(${add} * ${top} / max(${y}, 0.00001))`, room = `max(${limit} - ${top}, 0)`; return `$T + $T / max(${top}, 0.00001) * ${more} * ${room} / max(${more} + ${room}, 0.00001)`;
}

export const TOOLS = {

  // --- LRGB combine ---
  lrgb_combine: {
    category: 'lrgb',
    definition: {
      name: 'lrgb_combine',
      description: 'Combine a processed luminance channel with the RGB image via luminance replacement. This dramatically improves detail and reveals faint structure (IFN). The L channel should be stretched and enhanced before combining. lightness=0.55 for spirals, 0.35 for edge-on. CRITICAL: L must be LinearFit to RGB luminance first to avoid veil effect.',
      input_schema: {
        type: 'object',
        properties: {
          rgb_id: { type: 'string', description: 'RGB color image view ID' },
          l_id: { type: 'string', description: 'Processed luminance view ID (must be grayscale, stretched)' },
          lightness: { type: 'number', description: 'Luminance weight (0.0-1.0, default 0.55 for spirals, 0.35 for edge-on)' },
          saturation: { type: 'number', description: 'Saturation preservation (0.0-1.0, default 0.80)' }
        },
        required: ['rgb_id', 'l_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      let lightness = input.lightness ?? 0.55;
      const saturation = input.saturation ?? 0.80;

      // PROFILE ENFORCEMENT: cap lightness for galaxies to prevent core burn
      const classifLrgb = brief?.target?.classification || '';
      let lrgbCapNote = ''; const lrgbCaps = [];
      if (classifLrgb.startsWith('galaxy')) {
        const profileLightness = brief?.processingProfile?.tools?.LRGB?.lightness ?? 0.55;
        const maxLightness = Math.min(profileLightness, brief?.processingProfile?.tools?.LRGB?.max_lightness ?? 0.50);
        if (lightness > maxLightness) {
          lrgbCapNote = `PROFILE CAP (${classifLrgb}): lightness requested ${lightness} → applied ${maxLightness}\n`;
          lrgbCaps.push({ param: 'lightness', requested: lightness, applied: maxLightness, key: 'tools.LRGB.max_lightness' });
          process.stderr.write(`[lrgb_combine] GALAXY CAP: lightness ${lightness} → ${maxLightness} (profile limit for ${classifLrgb})\n`);
          lightness = maxLightness;
        }
      }

      const tgt = input.rgb_id;

      // WI-13: advisory L/RGB median ratio (LinearFit crushes L DR when the ratio is large). Never refuses.
      let ratioAdvisory = '';
      try {
        const sL = await getStats(ctx, input.l_id);
        const sR = await getStats(ctx, input.rgb_id);
        if (sL?.median > 0 && sR?.median > 0) {
          const rr = sL.median / sR.median;
          if (rr > 2.0) {
            ratioAdvisory = `ADVISORY: L/RGB median ratio ${rr.toFixed(2)}x - LinearFit will crush L dynamic range; consider inject_luminance weight 0.20-0.30 (2-3x) / 0.15-0.20 (>3x); prep deliberately produces ~3x.\n`;
          }
        }
      } catch (_e) { /* advisory only */ }
      try {
        // Step 1: LinearFit L to RGB luminance (prevents veil effect)
        await pjsrOrThrow(ctx, `
          var rgbW = ImageWindow.windowById('${input.rgb_id}');
          var lW = ImageWindow.windowById('${input.l_id}');
          if (rgbW.isNull) throw new Error('RGB not found: ${input.rgb_id}');
          if (lW.isNull) throw new Error('L not found: ${input.l_id}');

          // Extract RGB luminance for LinearFit reference
          var img = rgbW.mainView.image;
          var w = img.width, h = img.height;
          var lumRef = new ImageWindow(w, h, 1, 32, true, false, 'lrgb_lum_ref');
          lumRef.show();
          var PM = new PixelMath;
          PM.expression = '0.2126*${input.rgb_id}[0] + 0.7152*${input.rgb_id}[1] + 0.0722*${input.rgb_id}[2]';
          PM.useSingleExpression = true;
          PM.createNewImage = false;
          execOrThrow(PM, lumRef.mainView, 'lrgb_combine');
          // LinearFit L to RGB luminance
          var LF = new LinearFit;
          LF.referenceViewId = 'lrgb_lum_ref';
          LF.rejectHigh = 0.92;
          execOrThrow(LF, lW.mainView, 'lrgb_combine');
          lumRef.forceClose();
          'LinearFit done';
        `, 'lrgb_combine');

        // Step 2: Native LRGBCombination
        // executeOn() requires channel views named {target}_L, {target}_R, etc.
        // So we extract RGB channels and clone L with the expected names.
        await pjsrOrThrow(ctx, `
          var CE = new ChannelExtraction;
          CE.channels = [[true, '${tgt}_R'], [true, '${tgt}_G'], [true, '${tgt}_B']];
          CE.colorSpace = ChannelExtraction.prototype.RGB;
          CE.sampleFormat = ChannelExtraction.prototype.SameAsSource;
          execOrThrow(CE, ImageWindow.windowById('${tgt}').mainView, 'lrgb_combine');
          'channels extracted';
        `, 'lrgb_combine');

        // Clone L to {target}_L (don't rename the original)
        await pjsrOrThrow(ctx, `
          var src = ImageWindow.windowById('${input.l_id}');
          var img = src.mainView.image;
          var dst = new ImageWindow(img.width, img.height, 1, 32, true, false, '${tgt}_L');
          dst.show();
          var PM = new PixelMath;
          PM.expression = '${input.l_id}';
          PM.useSingleExpression = true;
          PM.createNewImage = false;
          execOrThrow(PM, dst.mainView, 'lrgb_combine');
          'L cloned';
        `, 'lrgb_combine');

      } catch (e) {
        // Steps 1-3 now throw; do not leave temp windows behind.
        await ctx.pjsr(`
          var ids = ['lrgb_lum_ref','${tgt}_R','${tgt}_G','${tgt}_B','${tgt}_L'];
          for (var i = 0; i < ids.length; i++) {
            var w = ImageWindow.windowById(ids[i]);
            if (!w.isNull) w.forceClose();
          }
        `).catch(() => {});
        throw e;
      }

      const r = await ctx.pjsr(`
        var P = new LRGBCombination;
        P.channelL = [true, '${tgt}_L'];
        P.channelR = [true, '${tgt}_R'];
        P.channelG = [true, '${tgt}_G'];
        P.channelB = [true, '${tgt}_B'];
        P.lightness = ${lightness};
        P.saturation = ${saturation};
        P.noiseReduction = false;
        var ret = P.executeOn(ImageWindow.windowById('${tgt}').mainView);
        ret ? 'LRGB_OK' : 'LRGB_FAILED';
      `);

      // Clean up temp channel views
      await ctx.pjsr(`
        var ids = ['${tgt}_R','${tgt}_G','${tgt}_B','${tgt}_L'];
        for (var i = 0; i < ids.length; i++) {
          var w = ImageWindow.windowById(ids[i]);
          if (!w.isNull) w.forceClose();
        }
        'cleaned up';
      `);

      const lrgbOut = r.outputs?.consoleOutput?.trim() || '';
      let method = 'LRGBCombination';
      if (r.status === 'error' || lrgbOut.includes('LRGB_FAILED')) {
        // Fallback: PixelMath luminance replacement (saturation not supported)
        method = 'PixelMath fallback';
        await applyLuminanceInjection(ctx, input.rgb_id, input.l_id, lightness, null, 'lrgb_combine');
      }

      recordLUsage(brief, 'lrgb_combine', input.rgb_id);
      const stats = await getStats(ctx, input.rgb_id);
      return { type: 'text', profileCaps: lrgbCaps.length ? lrgbCaps : undefined, text: lrgbCapNote + ratioAdvisory + `LRGB combined via ${method} (lightness=${lightness}, saturation=${saturation}). ${statsLine(stats)}` };
    }
  },

  // --- WI-13: luminance injection (validated CIE-Y ratio blend) ---
  inject_luminance: {
    category: 'lrgb',
    definition: {
      name: 'inject_luminance',
      description: 'Inject a processed L channel into the RGB luminance by a hue-preserving CIE-Y ratio blend (Yn = w*L + (1-w)*Y, ratio capped at 3). Use INSTEAD of lrgb_combine when the L/RGB median ratio is > 2x (LinearFit would crush L; prep produces ~3x). weight 0.20-0.30 for 2-3x, 0.15-0.20 for > 3x; galaxy profiles cap it (default 0.25). Optional mask_view_id limits the injection. Returns the L/RGB ratio, pre/post stats and subject saturation P90.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'RGB (color) view to modify' },
          l_view_id: { type: 'string', description: 'Luminance view (default FILTER_L); must match geometry; stretched like the RGB' },
          weight: { type: 'number', description: 'L weight 0.10-0.50 (default 0.20)' },
          mask_view_id: { type: 'string', description: 'Optional mask view: injection applied only where the mask is 1' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const lView = input.l_view_id || 'FILTER_L';
      let weight = Math.max(0.10, Math.min(0.50, Number.isFinite(input.weight) ? input.weight : 0.20));
      const classif = brief?.target?.classification || '';
      let capNote = '';
      const caps = [];
      if (classif.startsWith('galaxy')) {
        const maxW = brief?.processingProfile?.tools?.LRGB?.max_inject_weight ?? 0.25;
        if (weight > maxW) {
          capNote = `PROFILE CAP (${classif}): weight requested ${weight} -> applied ${maxW}\n`;
          caps.push({ param: 'weight', requested: weight, applied: maxW, key: 'tools.LRGB.max_inject_weight' });
          process.stderr.write(`[inject_luminance] GALAXY CAP: weight ${weight} -> ${maxW} (profile limit for ${classif})\n`);
          weight = maxW;
        }
      }
      const pre = await getStats(ctx, input.view_id);
      const lSt = await getStats(ctx, lView);
      const ratio = (lSt?.median > 0 && pre?.median > 0) ? lSt.median / pre.median : null;
      await applyLuminanceInjection(ctx, input.view_id, lView, weight, input.mask_view_id, 'inject_luminance');
      recordLUsage(brief, 'inject_luminance', input.view_id);
      const post = await getStats(ctx, input.view_id);
      let satText = '';
      try {
        const sat = await checkSaturation(ctx, input.view_id);
        if (sat && Number.isFinite(sat.p90S)) satText = ` Subject saturation p90S=${sat.p90S.toFixed(3)}.`;
      } catch (_e) { /* optional */ }
      return {
        type: 'text', profileCaps: caps.length ? caps : undefined,
        text: capNote + `inject_luminance applied (L=${lView}, weight=${weight}${input.mask_view_id ? ', mask=' + input.mask_view_id : ''}). L/RGB median ratio: ${ratio != null ? ratio.toFixed(2) + 'x' : 'n/a'}. ` +
          `${statsLine(pre, 'Pre')} | ${statsLine(post, 'Post')}.${satText}`
      };
    }
  },

  // --- Ha injection ---
  ha_inject_red: {
    category: 'ha_injection',
    definition: {
      name: 'ha_inject_red',
      description: 'Inject Ha signal into the red channel of the target image. Uses conditional boost: only adds Ha where it exceeds the red channel by a threshold. strength controls how much Ha to add.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Target RGB view ID' },
          ha_id: { type: 'string', description: 'Ha view ID (must be same dimensions, stretched to similar range)' },
          strength: { type: 'number', description: 'Ha injection strength (0.0-1.0, recommend 0.20-0.40)' },
          brightness_limit: { type: 'number', description: 'Only inject where Ha exceeds this fraction of red channel (0.0-0.50, default 0.25)' },
          max_output: { type: 'number', description: 'Soft-clamp R channel output. Values above this are compressed with 20% rolloff to prevent burnt Ha spots. Default 0.85. Range 0.70-0.95.' }
        },
        required: ['target_id', 'ha_id', 'strength']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const str = input.strength ?? 0.30;
      const limit = input.brightness_limit ?? 0.25;
      const maxOut = input.max_output ?? 0.85;
      // Conditional R-channel boost with soft-clamp: add Ha where it exceeds R by limit fraction,
      // then compress values above maxOut with a soft knee to prevent burnt Ha spots.
      // PixelMath: compute raw injection, then apply soft-clamp inline (no variables in PM expressions).
      // Soft-clamp: iif(raw > maxOut, maxOut + (raw - maxOut) * 0.20, raw)
      // We duplicate the raw expression in the outer iif — verbose but correct for PM.
      const rawExpr = `iif(${input.ha_id} > ${input.target_id}[0] * (1 + ${limit}), ${input.target_id}[0] + ${str} * (${input.ha_id} - ${input.target_id}[0]), ${input.target_id}[0])`;
      const clampedExpr = `iif(${rawExpr} > ${maxOut}, ${maxOut} + (${rawExpr} - ${maxOut}) * 0.20, ${rawExpr})`;
      await pjsrOrThrow(ctx, `
        var PM = new PixelMath;
        PM.expression = "${clampedExpr.replace(/"/g, '\\"')}";
        PM.expression1 = "${input.target_id}[1]";
        PM.expression2 = "${input.target_id}[2]";
        PM.useSingleExpression = false;
        PM.use64BitWorkingImage = true;
        PM.truncate = true; PM.truncateLower = 0; PM.truncateUpper = 1;
        PM.createNewImage = false;
        execOrThrow(PM, ImageWindow.windowById('${input.target_id}').mainView, 'ha_inject_red');
      `, 'ha_inject_red');
      const stats = await getStats(ctx, input.target_id);
      // Check per-channel max to warn about potential burning
      const chStats = await ctx.pjsr(`
        var w = ImageWindow.windowById('${input.target_id}');
        var img = w.mainView.image;
        img.selectedChannel = 0; var rMax = img.maximum();
        img.resetChannelSelection();
        JSON.stringify({ rMax: rMax });
      `);
      let rMaxInfo = '';
      try {
        const ch = JSON.parse(chStats.outputs?.consoleOutput || '{}');
        rMaxInfo = ` R_max=${ch.rMax?.toFixed(4) || 'N/A'}`;
        if (ch.rMax > 0.92) rMaxInfo += ' ⚠️ R channel near clipping — reduce Ha strength or max_output';
      } catch {}
      return { type: 'text', text: `Ha injected into red channel (strength=${str}, limit=${limit}, max_output=${maxOut}).${rMaxInfo} ${statsLine(stats)}` };
    }
  },

  ha_inject_luminance: {
    category: 'ha_injection',
    definition: {
      name: 'ha_inject_luminance',
      description: 'Blend Ha into the brightness, where it exceeds it. Subtler than ha_inject_red.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Target RGB view ID' },
          ha_id: { type: 'string', description: 'Ha view ID' },
          strength: { type: 'number', description: '0-0.5, best 0.15-0.30' },
          max_output: { type: 'number', description: 'Soft limit of the strongest channel (0.92)' }
        },
        required: ['target_id', 'ha_id', 'strength']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const str = input.strength ?? 0.20;
      // Luminance overlay: Y_new = Y_old + strength * max(Ha - Y_old, 0)
      await pjsrOrThrow(ctx, `
        var PM = new PixelMath;
        PM.expression = "${haLuminanceExpr(input.ha_id, str, input.max_output ?? null)}";
        PM.useSingleExpression = true;
        PM.use64BitWorkingImage = true;
        PM.truncate = true; PM.truncateLower = 0; PM.truncateUpper = 1;
        PM.createNewImage = false;
        execOrThrow(PM, ImageWindow.windowById('${input.target_id}').mainView, 'ha_inject_luminance');
      `, 'ha_inject_luminance');
      const hStats = await getStats(ctx, input.target_id);
      let chInfo = '';
      try {
        const chR = await ctx.pjsr(`
          var w = ImageWindow.windowById('${input.target_id}');
          var img = w.mainView.image; var mx = [];
          for (var c = 0; c < Math.min(3, img.numberOfChannels); c++) { img.selectedChannel = c; mx.push(img.maximum()); }
          img.resetChannelSelection();
          JSON.stringify(mx);
        `);
        const mx = JSON.parse(chR.outputs?.consoleOutput || '[]');
        if (mx.length === 3) {
          chInfo = ` R/G/B max=${mx.map(v => v.toFixed(4)).join('/')}`;
          if (Math.max(...mx) > 0.92) chInfo += ' \u26a0\ufe0f channel near clipping \u2014 reduce Ha strength';
        }
      } catch (_e) { /* optional */ }
      return { type: 'text', text: `Ha luminance blended (strength=${str}${input.max_output ? `, max_output=${input.max_output}` : ''}).${chInfo} ${statsLine(hStats)}` };
    }
  },
};
