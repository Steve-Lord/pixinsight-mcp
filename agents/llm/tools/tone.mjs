// Tools for brightness and colour: stretches, curves, levels, PixelMath, hue.
import { setiStretch, getStats, checkSaturation, measureBackgroundFloor, measureOuterZone, measurePalettePurity } from '../../ops/index.mjs';
import { pjsrOrThrow, statsLine, noHaData, discHueOpts, discHueFixExpressions } from './shared.mjs';
import { saturationThresholds } from './gate-measures.mjs';
import { pixelmathReferencesL, recordLUsage } from './l-usage.mjs';
import { isTournament, gateThreshold } from '../gate-contract.mjs';
import { resolveLimits, levelsSkyRefusal } from '../limits.mjs';

/** True when the run has no Ha data at all (LRGB/RGB): red-restraint tools and Ha-knot gates do not apply. */
const MAX_SAT_BOOSTS = 3;
const MAX_LOW_SAT_GAIN = 2.5;

// Per-step metrics (2026-11-08, M81 run 8d9f420c): the core gate only ran at finish, so nobody saw for 2 h that the
// core arrived flat from prep (relC 0.020) or which step moved it. After every image-changing tool on the working
// colour image, measure the cheap core metric (relContrast + white-clipped share, a few seconds) and report the delta
// vs the previous measurement of that view, flagging a drop. Full gate sets stay at stage checkpoints.
/**
 * Step-metric nucleus colour text. The 0.04-0.22 band is the galaxy nucleus gate (profile core_preservation, galaxies
 * only). 2026-11-22 (IC1805): printing that band for an emission nebula made the agent hold the Ha core at galaxy-cream
 * saturation (muted brown Heart) although no gate applies there — so other classes get the value without a band.
 */
/**
 * Advisory for a brightening Lightness curve. CurvesTransformation L works in CIE Lab: the a and b chroma stay fixed while L
 * rises, so every brightened pixel loses saturation. 2026-11-22 (IC1805, Seestar dual-band): two runs lifted the faint
 * Ha nebula with masked L curves; linear R:G:B 1:0.45:0.35 ended at 1:0.80:0.75 (brown-grey Heart).
 */
export function lightnessCurveNote(channel, points) {
  if (channel !== 'L' || !Array.isArray(points) || !points.some(([x, y]) => y > x + 0.03)) return '';
  return ' [NOTE: a raising L (lightness) curve keeps the chroma fixed, so brightened colour pales toward grey. To lift a coloured subject, prefer an RGB curve (keeps the channel ratios) or follow with ONE saturation curve.]';
}

export const SKY_CRUSH_MARGIN = 0.012; // toe-curve recipe measures 0.066 (no advisory), the clipped one 0.047
export function skyCrushNote(bgLevel, minLevel) {
  if (typeof bgLevel !== 'number' || typeof minLevel !== 'number' || bgLevel >= minLevel + SKY_CRUSH_MARGIN) return '';
  return `\n[SKY CRUSH ADVISORY] sky level ${bgLevel.toFixed(4)} is within ${SKY_CRUSH_MARGIN} of the floor ${minLevel}: faint dust and ` +
    `outer nebulosity go black (critics flagged it on M17 / NGC2024). Prefer restoring the clone and holding the sky with a toe ` +
    `curve instead of a black-point clip, e.g. [[0,0],[0.1,0.072],[0.25,0.30],[0.55,0.63],[0.85,0.88],[1,1]] (M17: sky 0.066 by this measure, all gates pass). ` +
    `Only go darker if check_tonal_presence fails at that sky level.`;
}

export const TOOLS = {

  // --- Stretch ---
  seti_stretch: {
    category: 'stretch',
    definition: {
      name: 'seti_stretch',
      description: 'Seti Statistical Stretch — the preferred stretch method. Converts linear data to non-linear. The default target_median comes from the target profile (processing-profiles.json stretch.target_median: galaxy 0.08, PNe 0.11, emission 0.10, reflection 0.20); override only with a measured reason. headroom=0.05 prevents core clipping.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to stretch' },
          target_median: { type: 'number', description: 'Target median after stretch (0.05-0.30). Default: profile stretch.target_median, else 0.10.' },
          hdr_compress: { type: 'boolean', description: 'Enable HDR compression (default true)' },
          hdr_amount: { type: 'number', description: 'HDR compression amount (0.0-1.0, default 0.25)' },
          hdr_headroom: { type: 'number', description: 'HDR headroom to prevent clipping (0.0-0.15, default 0.05)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const stats = await setiStretch(ctx, input.view_id, {
        targetMedian: input.target_median ?? _brief?.processingProfile?.stretch?.target_median ?? 0.10,
        hdrCompress: input.hdr_compress ?? true,
        hdrAmount: input.hdr_amount ?? 0.25,
        hdrKnee: 0.35,
        hdrHeadroom: input.hdr_headroom ?? 0.05
      });
      return { type: 'text', text: `Seti stretch complete. Final: median=${stats.median.toFixed(6)}, max=${(stats.max ?? 0).toFixed(4)}` };
    }
  },

  auto_stretch: {
    category: 'stretch',
    hidden: true,
    definition: {
      name: 'auto_stretch',
      description: 'Quick auto-stretch using STF-based histogram transformation. Simpler than Seti but less control. Good for previewing linear data.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to stretch' },
          target_bg: { type: 'number', description: 'Target background level (default 0.25)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      // Import dynamically to avoid circular deps
      const { autoStretch } = await import('../../ops/preview.mjs');
      const result = await autoStretch(ctx, input.view_id, input.target_bg || 0.25);
      return { type: 'text', text: `Auto-stretch complete. Shadows=${result.shadows.toFixed(6)}, midtone=${result.midtone.toFixed(6)}` };
    }
  },

  // --- Curves ---
  run_curves: {
    category: 'curves',
    definition: {
      name: 'run_curves',
      description: 'Apply a CurvesTransformation. Provide control points as [[x,y], ...] for the desired channel. Channel: "RGB" (all), "L" (lightness), "S" (saturation), "R", "G", "B".',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          channel: { type: 'string', enum: ['RGB', 'L', 'S', 'R', 'G', 'B'], description: 'Channel to apply curve to' },
          points: {
            type: 'array',
            items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            description: 'Control points [[x,y], ...] from (0,0) to (1,1). Include endpoints.'
          }
        },
        required: ['view_id', 'channel', 'points']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      // CurvesTransformation PJSR properties: R, G, B, K (RGB/K combined), L, S
      // Each is an array of [x, y] control points. Kt, Lt, St etc. set interpolation type.
      // Saturation budget (2026-11-10, M74 v10: 7 stacked raising S curves on the final view -> lilac-magenta knots).
      // At most MAX_SAT_BOOSTS raising saturation curves per view; then one combined curve from a checkpoint.
      let satNote = '';
      if (input.channel === 'S' && brief && input.points.some(([x, y]) => y > x + 0.01)) {
        brief._satBoosts = brief._satBoosts || {};
        const n = brief._satBoosts[input.view_id] || 0;
        if (n >= MAX_SAT_BOOSTS) return { type: 'text', text: `run_curves REFUSED: this would be saturation boost #${n + 1} on ${input.view_id} (limit ${MAX_SAT_BOOSTS} per view). Stacked saturation curves compound non-linearly (M74 v10: 7 of them turned the knots lilac-magenta). Go back to a checkpoint/variant saved before the saturation steps (load it under a NEW view id) and apply ONE curve with the total boost you want.` };
        brief._satBoosts[input.view_id] = n + 1;
        satNote = ` [saturation boost ${n + 1}/${MAX_SAT_BOOSTS} on this view]`;
      }
      // Low-end saturation gain cap (2026-11-10, M74 v12: [0.03->0.12] = x4 on near-grey pixels turned the faint outer
      // disc brown). Near-grey pixels carry noise-level chroma; the gain y/x for x < 0.06 is clipped to MAX_LOW_SAT_GAIN.
      if (input.channel === 'S') {
        const clipped = [];
        input = { ...input, points: input.points.map(([x, y]) => { if (x > 0 && x < 0.06 && y > MAX_LOW_SAT_GAIN * x) { clipped.push(`${x}->${y}`); return [x, +(MAX_LOW_SAT_GAIN * x).toFixed(4)]; } return [x, y]; }) };
        if (clipped.length) satNote += ` [low-end saturation gain capped at x${MAX_LOW_SAT_GAIN}: ${clipped.join(', ')} — near-grey pixels hold noise-level colour, boosting them makes false colour (M74 v12 brown outer disc)]`;
      }
      const channelProp = { R: 'R', G: 'G', B: 'B', RGB: 'K', L: 'L', S: 'S' };
      const prop = channelProp[input.channel] || 'K';
      const pts = input.points.map(p => `[${p[0]},${p[1]}]`).join(',');
      await pjsrOrThrow(ctx, `
        var P = new CurvesTransformation;
        P.${prop} = [${pts}];
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'run_curves');
      `, 'run_curves');
      const stats = await getStats(ctx, input.view_id);
      let satLine = '';
      if (input.channel === 'S' || input.channel === 'RGB') {   // WI-15: post-op saturation (same thresholds as finish Gate 7)
        try {
          const sat = await checkSaturation(ctx, input.view_id);
          if (sat && sat.subjectPixelCount > 100 && Number.isFinite(sat.p90S)) {
            const { warnAt, failAt } = saturationThresholds(brief);
            const verdict = sat.p90S > failAt ? `FAIL - above ${failAt.toFixed(2)}, finish would reject; back the curve off` : (sat.p90S > warnAt ? `WARN - above ${warnAt.toFixed(2)}` : 'OK');
            satLine = ` Saturation p90S=${sat.p90S.toFixed(3)} (warn >${warnAt.toFixed(2)}, fail >${failAt.toFixed(2)}) ${verdict}.`;
          }
        } catch (e) { satLine = ` Saturation: measurement failed (${e.message}).`; }
      }
      return { type: 'text', text: `Curves (${input.channel}) applied. ${statsLine(stats)}${satLine}${satNote}${lightnessCurveNote(input.channel, input.points)}` };
    }
  },

  run_pixelmath: {
    category: 'curves',
    definition: {
      name: 'run_pixelmath',
      description: 'Run an arbitrary PixelMath expression. RULES: (1) NO pow() — use exp(exponent*ln(base)). (2) Channel access is $T[0] for R, $T[1] for G, $T[2] for B — NOT $T.R or $T.B. (3) For other images use viewId[0], viewId[1], viewId[2].',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to process' },
          expression: { type: 'string', description: 'PixelMath expression using $T for current pixel value' },
          single_expression: { type: 'boolean', description: 'Apply same expression to all channels (default true)' },
          symbols: { type: 'string', description: 'Symbol declarations (comma-separated)' }
        },
        required: ['view_id', 'expression']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      // WI-14 pre-validation (verified: PixelMath returns executeOn()===false for both).
      if (/\bpow\s*\(/.test(input.expression)) {
        throw new Error('run_pixelmath: pow() does not exist in PixelMath — use exp(exponent*ln(base)).');
      }
      if (input.expression.includes(';') && !(input.symbols && input.symbols.trim())) {
        return { type: 'text', text: 'REFUSED run_pixelmath: multi-statement expression (contains ";") requires the `symbols` parameter declaring every variable (e.g. expression "L=0.5*$T; L*2" with symbols "L"). PixelMath returns false without it.' };
      }
      const useSingle = (input.single_expression !== false) ? 'true' : 'false';
      await pjsrOrThrow(ctx, `
        var P = new PixelMath;
        P.expression = "${input.expression.replace(/"/g, '\\"')}";
        P.useSingleExpression = ${useSingle};
        ${input.symbols ? `P.symbols = "${input.symbols}";` : ''}
        P.use64BitWorkingImage = true;
        P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        P.createNewImage = false;
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'run_pixelmath');
      `, 'run_pixelmath');
      if (pixelmathReferencesL(input, brief)) recordLUsage(brief, 'run_pixelmath', input.view_id);
      const stats = await getStats(ctx, input.view_id);
      return { type: 'text', text: `PixelMath applied. ${statsLine(stats)}` };
    }
  },

  // B3b: region-graft — blend a donor (e.g. a recalled champion) into base by a mask.
  // ===========================================================================
  // FIXED TOOLSET (2026-11-09, user: "stop improvising PixelMath; experts use a fixed tool set"). The creative agent
  // no longer has run_pixelmath: these deterministic operations cover every job it used hand-written formulas for
  // (levels, blends/grafts, geometric zone masks, outer-disc lift); highlight compression = continuous_clamp,
  // mask maths = mask_ops (incl. donut), Ha = ha_inject_red / ha_inject_luminance (now in every state).
  // ===========================================================================
  adjust_levels: {
    category: 'curves',
    definition: {
      name: 'adjust_levels',
      description: 'Levels via HistogramTransformation on the combined RGB/K channel: shadows clip (black point), midtones balance, highlights clip. Replaces hand-written rescale formulas (max(0,a*$T-b)). Honours an applied mask (apply_mask).',
      input_schema: { type: 'object', properties: {
        view_id: { type: 'string' },
        shadows: { type: 'number', description: 'Black point 0..0.5 (default 0)' },
        midtones: { type: 'number', description: 'Midtones balance 0..1 (default 0.5 = unchanged; < 0.5 brightens)' },
        highlights: { type: 'number', description: 'White point 0.5..1 (default 1)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const sh = Math.max(0, Math.min(0.5, input.shadows ?? 0)), mt = Math.max(0.001, Math.min(0.999, input.midtones ?? 0.5)), hi = Math.max(0.5, Math.min(1, input.highlights ?? 1));
      if (isTournament(brief)) {
        const lim = resolveLimits(brief);
        if (lim.min_sky != null) {
          const bf = await measureBackgroundFloor(ctx, input.view_id);
          const refusal = levelsSkyRefusal(bf.bgLevel, { shadows: sh, midtones: mt, highlights: hi }, lim);
          if (refusal) return { type: 'text', text: refusal };
        }
      }
      await pjsrOrThrow(ctx, `var P = new HistogramTransformation; P.H = [[0,0.5,1,0,1],[0,0.5,1,0,1],[0,0.5,1,0,1],[${sh},${mt},${hi},0,1],[0,0.5,1,0,1]];
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'adjust_levels');`, 'adjust_levels');
      const st = await getStats(ctx, input.view_id);
      let skyNote = '';
      if (sh > 0) {
        try {
          const bf = await measureBackgroundFloor(ctx, input.view_id);
          skyNote = skyCrushNote(bf.bgLevel, gateThreshold(brief?.processingProfile || {}, 'background.min_level', null));
        } catch { /* advisory only */ }
      }
      return { type: 'text', text: `Levels applied (shadows ${sh}, midtones ${mt}, highlights ${hi}). Stats: median=${st.median.toFixed(5)}, max=${(st.max ?? 0).toFixed(4)}.${skyNote}` };
    }
  },

  blend_images: {
    category: 'curves',
    definition: {
      name: 'blend_images',
      description: 'Blend source_id into target_id (target modified in place): target = target*(1 - w*M) + source*(w*M), M = optional mono mask (1 = full source). Replaces hand-written mixes (0.6*A+0.4*B, CORE_base*(1-M)+S*M). Same geometry required; mono source into colour target applies to every channel.',
      input_schema: { type: 'object', properties: {
        target_id: { type: 'string' }, source_id: { type: 'string' },
        weight: { type: 'number', description: 'Source weight 0..1 (default 0.5)' },
        mask_id: { type: 'string', description: 'Optional mono mask view (same size)' } }, required: ['target_id', 'source_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const w = Math.max(0, Math.min(1, input.weight ?? 0.5)), m = input.mask_id ? `${input.mask_id}` : '1';
      const chk = await ctx.pjsr(`var a=ImageWindow.windowById('${input.target_id}'), b=ImageWindow.windowById('${input.source_id}')${input.mask_id ? `, c=ImageWindow.windowById('${input.mask_id}')` : ''};
        (a.isNull||b.isNull${input.mask_id ? '||c.isNull' : ''}) ? 'missing' : ((a.mainView.image.width===b.mainView.image.width && a.mainView.image.height===b.mainView.image.height${input.mask_id ? ' && a.mainView.image.width===c.mainView.image.width && a.mainView.image.height===c.mainView.image.height' : ''}) ? (b.mainView.image.isColor ? 'colour' : 'mono') : 'geometry');`);
      const k = chk.outputs?.consoleOutput;
      if (k === 'missing' || k === 'geometry') return { type: 'text', text: `blend_images REFUSED: ${k === 'missing' ? 'a view is missing' : 'views differ in size'}.` };
      const src = (c) => k === 'colour' ? `${input.source_id}[${c}]` : `${input.source_id}`;
      const mk = (c) => `$T*(1-${w}*${m}) + ${src(c)}*(${w}*${m})`;
      await pjsrOrThrow(ctx, `var P = new PixelMath; P.useSingleExpression = false; P.expression = '${mk(0)}'; P.expression1 = '${mk(1)}'; P.expression2 = '${mk(2)}';
        P.createNewImage = false; P.rescale = false; P.truncate = true; execOrThrow(P, ImageWindow.windowById('${input.target_id}').mainView, 'blend_images');`, 'blend_images');
      return { type: 'text', text: `Blended ${input.source_id} into ${input.target_id} (weight ${w}${input.mask_id ? `, mask ${input.mask_id}` : ''}).` };
    }
  },

  restrain_red_hue: {
    category: 'curves',
    definition: {
      name: 'restrain_red_hue',
      description: 'Hue-selective restraint of over-saturated reds/pinks (HII knots, Ha): pulls the chroma of RED-dominant pixels toward their luminance by factor (weighted by how red the pixel is); blues, yellows and luminance untouched. Replaces the hand-written CIE a* recipe. Honours an applied mask.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' }, factor: { type: 'number', description: '0.4..1 (default 0.7)' }, threshold: { type: 'number', description: 'Redness threshold (R-max(G,B))/R (default 0.02)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      // 2026-11-10 (M74 v10): on LRGB data there is no Ha red to restrain; the tool only stripped the warm tones (brown/teal disc).
      if (noHaData(_brief)) return { type: 'text', text: 'restrain_red_hue REFUSED: this run has no Ha data, so there are no Ha-red knots to restrain — the tool would only strip the natural warm tones (M74 v10: brown/teal disc). If the disc looks pink/lilac, use trim_disc_hue (lilac fix + blue trim) instead.' };
      const f = Math.max(0.4, Math.min(1, input.factor ?? 0.7)), t = Math.max(0, input.threshold ?? 0.02);
      // Luminance-preserving chroma reduction of RED-dominant pixels only (the old CIE_a($T) recipe is not valid
      // PixelMath). w = redness weight: (R - max(G,B)) / R, ramped over 0..0.1 above the threshold; chroma toward Y by f.
      const pre = `Y = 0.2126*$T[0]+0.7152*$T[1]+0.0722*$T[2]; rd = ($T[0] - max($T[1],$T[2]))/max($T[0],1e-6); w = min(1, max(0, (rd - ${t})/0.1)); k = 1 - (1-${f})*w; `;
      await pjsrOrThrow(ctx, `var P = new PixelMath; P.useSingleExpression = false; P.symbols = 'Y,rd,w,k';
        P.expression = '${pre}Y + ($T[0]-Y)*k'; P.expression1 = '${pre}Y + ($T[1]-Y)*k'; P.expression2 = '${pre}Y + ($T[2]-Y)*k';
        P.createNewImage = false; P.rescale = false; P.truncate = true;
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'restrain_red_hue');`, 'restrain_red_hue');
      const sat = await checkSaturation(ctx, input.view_id).catch(() => null);
      return { type: 'text', text: `Red/pink restrained (chroma x${f} on red-dominant pixels, threshold ${t}).${sat ? ` Subject saturation p90S=${sat.p90S?.toFixed(3)}.` : ''}` };
    }
  },

  trim_disc_hue: {
    category: 'curves',
    definition: {
      name: 'trim_disc_hue',
      description: 'Fix for LILAC DISC / OVER-SATURATED OUTER BLUE that keeps the galaxy colourful: lilac pixels (B>=G, R>G) get G raised toward min(R,B), then blue-dominant pixels lose chroma about their luminance. Luminance, reds, yellows kept. Use instead of a galaxy-wide saturation cut. Honours a mask.',
      input_schema: { type: 'object', properties: {
        view_id: { type: 'string' },
        lilac_fix: { type: 'number', description: 'Share of min(R,B)-G closed, 0..1 (default 0.5)' },
        blue_trim: { type: 'number', description: 'Blue chroma cut 0..0.6 (default 0.35)' },
        blue_margin: { type: 'number', description: '(B-max(R,G))/B for the full cut (default 0.04)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const o = discHueOpts(input);
      const inv = brief?._inventory;
      const read = async () => {
        const out = {};
        if (!inv?.centre || !inv?.rDet) return out;
        try { const oz = await measureOuterZone(ctx, input.view_id, inv); out.blue = oz?.blueP90S; } catch { /* native unavailable */ }
        try { if (inv.zones) { const pp = await measurePalettePurity(ctx, input.view_id, inv); out.lilac = pp?.lilac; } } catch { /* mono */ }
        return out;
      };
      const before = await read();
      const ex = discHueFixExpressions(o);
      await pjsrOrThrow(ctx, `var P = new PixelMath; P.useSingleExpression = false; P.symbols = '${ex.symbols}';
        P.expression = '${ex.r}'; P.expression1 = '${ex.g}'; P.expression2 = '${ex.b}';
        P.createNewImage = false; P.rescale = false; P.truncate = true; P.truncateLower = 0; P.truncateUpper = 1;
        execOrThrow(P, ImageWindow.windowById('${input.view_id}').mainView, 'trim_disc_hue');`, 'trim_disc_hue');
      const after = await read();
      const f = (k, d) => (Number.isFinite(before[k]) && Number.isFinite(after[k])) ? ` ${k === 'lilac' ? 'lilac share' : 'outer blue p90 S'} ${before[k].toFixed(d)} -> ${after[k].toFixed(d)}.` : '';
      return { type: 'text', text: `Disc hue trimmed (lilac fix ${o.lilac}, blue trim ${o.blueTrim} at margin ${o.margin}; luminance kept).${f('lilac', 3)}${f('blue', 3)}` };
    }
  },

  soft_glow: {
    category: 'curves',
    definition: {
      name: 'soft_glow',
      description: 'Soft glow: blend a Gaussian-blurred copy of the view back in (screen-like lift of bright structures). Replaces the hand-written "$T*0.92 + blur*0.08" recipe. Use sparingly (amount 0.05-0.15).',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' }, sigma: { type: 'number', description: 'Blur sigma px (default 12)' }, amount: { type: 'number', description: '0..0.3 (default 0.08)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const sg = Math.max(1, input.sigma ?? 12), a = Math.max(0, Math.min(0.3, input.amount ?? 0.08));
      await pjsrOrThrow(ctx, `var w = ImageWindow.windowById('${input.view_id}'); var img = w.mainView.image;
        var o=ImageWindow.windowById('SG_BLUR'); if(!o.isNull) o.forceClose();
        var t = new ImageWindow(img.width, img.height, img.numberOfChannels, 32, true, img.isColor, 'SG_BLUR'); t.mainView.beginProcess(); t.mainView.image.assign(img); t.mainView.endProcess();
        var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${sg}; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; C.executeOn(t.mainView);
        var P = new PixelMath; P.expression = '$T*${(1 - a).toFixed(4)} + SG_BLUR*${a}'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true;
        execOrThrow(P, w.mainView, 'soft_glow'); t.forceClose();`, 'soft_glow');
      return { type: 'text', text: `Soft glow applied (sigma ${sg}, amount ${a}).` };
    }
  },
};
