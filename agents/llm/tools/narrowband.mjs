// Tools for narrowband channels and palettes.
import fs from 'fs';
import path from 'path';
import { nbWorkflow, pjsrOrThrow, statsLine, nbPaletteOf } from './shared.mjs';
import {
  extractPseudoOIII, continuumSubtractHa, dynamicNarrowbandBlend, createSyntheticLuminance, setiStretch, getStats,
  createZoneMasks, continuousClamp,
} from '../../ops/index.mjs';
import {
  shoCombine, measurePaletteBalance, shoHueShift, shoHueSaturation, neutralizePaletteBackground, liftFaintHalo, bodyEdgeContrast,
  compressOuterHaze, chromaSmooth, repairStarResiduals, computeNarrowbandBalance,
} from '../../ops/sho-palette.mjs';
import { openXisfAs } from '../prep-cache-util.mjs';
import { nxtSettings } from '../../ops/rc-astro.mjs';

/** WI-11: resolve sho_combine inputs for a brief. Returns {palette, s_id, error?}. */
export function resolveShoInputs(brief, input) {
  const wf = nbWorkflow(brief);
  const hasS = brief?.dataDescription?.channels?.S !== undefined ? !!brief.dataDescription.channels.S : wf !== 'HOO';
  const palette = input.palette || (wf === 'HOO' ? 'hoo' : 'foraxx');
  if (palette !== 'hoo' && !hasS && !input.s_id) {
    return { palette, s_id: null, error: `palette ${palette} needs SII; this is an HOO dataset — use palette "hoo" (bracket hoo_o_weight 0.5/0.65/0.8)` };
  }
  return { palette, s_id: hasS ? (input.s_id || 'FILTER_S') : (input.s_id || null) };
}

export const TOOLS = {

  // --- Narrowband Enhancement ---
  extract_pseudo_oiii: {
    category: 'narrowband',
    definition: {
      name: 'extract_pseudo_oiii',
      description: 'Extract pseudo-OIII emission from B channel by subtracting scaled R continuum. Creates a mono view of OIII signal. For emission objects (PNe, HII regions) where OIII data is in the broadband B filter. Use with dynamic_narrowband_blend for rich dual-zone color.',
      input_schema: {
        type: 'object',
        properties: {
          rgb_id: { type: 'string', description: 'Source RGB view ID' },
          continuum_factor: { type: 'number', description: 'R scaling factor for continuum (0.10-0.50, default 0.25). Higher = more aggressive continuum removal.' },
          output_id: { type: 'string', description: 'Output view ID (default: OIII_pseudo)' }
        },
        required: ['rgb_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await extractPseudoOIII(ctx, input.rgb_id, input.continuum_factor ?? 0.25, input.output_id ?? 'OIII_pseudo');
      return { type: 'text', text: `Pseudo-OIII extracted: ${result.viewId} (median=${result.median?.toFixed(6)}, max=${result.max?.toFixed(4)})` };
    }
  },

  continuum_subtract_ha: {
    category: 'narrowband',
    definition: {
      name: 'continuum_subtract_ha',
      description: 'Remove broadband continuum from Ha to isolate pure emission. Ha_pure = max(0, Ha - factor*R). Reduces star contamination and sharpens emission structures. Apply BEFORE Ha injection for cleaner results.',
      input_schema: {
        type: 'object',
        properties: {
          ha_id: { type: 'string', description: 'Ha view ID (mono)' },
          rgb_id: { type: 'string', description: 'RGB view ID (for R channel continuum reference)' },
          continuum_factor: { type: 'number', description: 'Scaling factor (0.20-0.40, default 0.28). Test in 0.02 increments.' }
        },
        required: ['ha_id', 'rgb_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await continuumSubtractHa(ctx, input.ha_id, input.rgb_id, input.continuum_factor ?? 0.28);
      return { type: 'text', text: `Ha continuum-subtracted (factor=${input.continuum_factor ?? 0.28}). median=${result.median?.toFixed(6)}, max=${result.max?.toFixed(4)}` };
    }
  },

  dynamic_narrowband_blend: {
    category: 'narrowband',
    definition: {
      name: 'dynamic_narrowband_blend',
      description: 'Inject Ha and OIII (real or pseudo) into RGB with a dynamic weighting: Ha-dominant regions go red/pink, OIII-dominant regions teal/blue, with smooth transitions. Soft-clamped against burning and applied through a luminance mask so OIII noise does not tint the background blue.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Target RGB view ID (modified in place)' },
          ha_id: { type: 'string', description: 'Ha view ID (mono)' },
          oiii_id: { type: 'string', description: 'OIII view ID (real or pseudo, mono)' },
          ha_strength: { type: 'number', description: 'Ha injection into R (0.10-0.50, default 0.35)' },
          oiii_strength: { type: 'number', description: 'OIII injection into B (0.10-0.60, default 0.40)' },
          g_strength: { type: 'number', description: 'OIII contribution to G (0.10-0.40, default 0.30)' },
          max_output: { type: 'number', description: 'Soft-clamp per channel (0.80-0.95, default 0.90)' },
          mask_clip: { type: 'number', description: 'Luminance mask clip threshold — pixels below this value are excluded from the blend (protects background from blue contamination). Lower = more inclusive, higher = tighter mask. (0.01-0.10, default 0.04)' }
        },
        required: ['target_id', 'ha_id', 'oiii_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await dynamicNarrowbandBlend(ctx, input.target_id, input.ha_id, input.oiii_id, {
        ha_strength: input.ha_strength,
        oiii_strength: input.oiii_strength,
        g_strength: input.g_strength,
        max_output: input.max_output,
        mask_clip: input.mask_clip
      });
      let warn = '';
      if (result.rMax > 0.92) warn += ' ⚠️ R hot';
      if (result.bMax > 0.92) warn += ' ⚠️ B hot';
      return { type: 'text', text: `Narrowband blend applied. median=${result.median?.toFixed(6)}, R_max=${result.rMax?.toFixed(4)}, B_max=${result.bMax?.toFixed(4)}${warn}` };
    }
  },

  create_synthetic_luminance: {
    category: 'narrowband',
    definition: {
      name: 'create_synthetic_luminance',
      description: 'Create synthetic luminance from Ha + OIII blend. For emission objects, this gives better nebula contrast than broadband L. Creates a new mono view. Use as L source for PixelMath L enhancement.',
      input_schema: {
        type: 'object',
        properties: {
          ha_id: { type: 'string', description: 'Ha view ID (mono)' },
          oiii_id: { type: 'string', description: 'OIII view ID (real or pseudo, mono)' },
          ha_weight: { type: 'number', description: 'Ha contribution (0.0-1.0, default 0.50)' },
          oiii_weight: { type: 'number', description: 'OIII contribution (0.0-1.0, default 0.50)' },
          output_id: { type: 'string', description: 'Output view ID (default: SYNTH_L)' }
        },
        required: ['ha_id', 'oiii_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await createSyntheticLuminance(ctx, input.ha_id, input.oiii_id, input.ha_weight ?? 0.50, input.oiii_weight ?? 0.50, input.output_id ?? 'SYNTH_L');
      return { type: 'text', text: `Synthetic luminance: ${result.viewId} (median=${result.median?.toFixed(6)}, max=${result.max?.toFixed(4)})` };
    }
  },

  // --- SHO / HOO false-color palette (mono narrowband masters) ---
  sho_combine: {
    category: 'narrowband',
    definition: {
      name: 'sho_combine',
      description: 'Build an RGB palette from STRETCHED, STARLESS mono narrowband views (S, Ha, O). Palettes: "foraxx" (dynamic SHO, gold/blue, little green; best default), "sho" (classic Hubble; Ha reads green, follow with sho_hue_shift), "hue_screen" (tint each channel with an HSV hue and screen-blend), "hoo" (bicolor, no S; default for HOO data). Gains scale each channel\'s signal above its own background and are the normalization knob (SII/OIII are much weaker than Ha); omitted s_gain/o_gain are auto-balanced. Writes output_id; inputs untouched, so bracket palettes and gains freely.',
      input_schema: {
        type: 'object',
        properties: {
          palette: { type: 'string', enum: ['foraxx', 'sho', 'hue_screen', 'hoo'], description: 'Palette mapping (default foraxx; hoo for HOO datasets)' },
          s_id: { type: 'string', description: 'SII view (default FILTER_S)' },
          ha_id: { type: 'string', description: 'Ha view (default FILTER_Ha)' },
          o_id: { type: 'string', description: 'OIII view (default FILTER_O)' },
          output_id: { type: 'string', description: 'Output RGB view ID (default SHO)' },
          s_gain: { type: 'number', description: 'SII signal gain (0.5-4). Omit for auto-balance.' },
          o_gain: { type: 'number', description: 'OIII signal gain (0.5-4). Omit for auto-balance.' },
          h_gain: { type: 'number', description: 'Ha signal gain (default 1.0; <1 reduces Ha dominance / green)' },
          hues: { type: 'object', description: 'hue_screen only: {S, H, O} in degrees', properties: { S: { type: 'number' }, H: { type: 'number' }, O: { type: 'number' } } },
          sat: { type: 'number', description: 'hue_screen only: tint saturation (0.5-1, default 0.9)' },
          hoo_o_weight: { type: 'number', description: 'hoo only: OIII share of green (default 0.65)' }
        },
        required: []
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const rs = resolveShoInputs(_brief, input);
      if (rs.error) return { type: 'text', text: rs.error };
      const res = await shoCombine(ctx, rs.s_id, input.ha_id || 'FILTER_Ha', input.o_id || 'FILTER_O', {
        palette: rs.palette, output_id: input.output_id, s_gain: input.s_gain, o_gain: input.o_gain, h_gain: input.h_gain,
        hues: input.hues, sat: input.sat, hoo_o_weight: input.hoo_o_weight,
      });
      const bal = await measurePaletteBalance(ctx, res.viewId, { palette: res.palette });
      return { type: 'text', text: `${res.palette} palette → ${res.viewId} (gains S=${res.s_gain?.toFixed(2)} H=${res.h_gain?.toFixed(2)} O=${res.o_gain?.toFixed(2)}). median=${res.median?.toFixed(4)} max=${res.max?.toFixed(4)} ch medians R/G/B=${res.ch?.map(c => c.med.toFixed(4)).join('/')}\nPalette: ${bal.summary}` };
    }
  },

  reload_narrowband_channel: {
    category: 'narrowband',
    definition: {
      name: 'reload_narrowband_channel',
      description: 'Rebuild ONE narrowband channel (FILTER_S / FILTER_Ha / FILTER_O) from prep\'s saved linear starless snapshot: re-stretch at stretch_target and optionally NXT at nxt_post. Use when a channel looks over-smoothed, grainy or needs a different stretch depth: rebracket instead of stacking more denoise. Rebuild palettes afterwards with sho_combine. Prep\'s own values are in the initial message.',
      input_schema: {
        type: 'object',
        properties: {
          channel: { type: 'string', enum: ['S', 'H', 'O'], description: 'Channel to rebuild (S=SII, H=Ha, O=OIII)' },
          stretch_target: { type: 'number', description: 'Median after stretch (default: prep stretch target)' },
          nxt_post: { type: 'number', description: 'Post-stretch NXT denoise 0-0.9 (0 or omitted = none)' }
        },
        required: ['channel']
      }
    },
    handler: async (ctx, store, brief, input) => {
      const k = String(input.channel || '').toUpperCase();
      if (!['S', 'H', 'O'].includes(k)) return { type: 'text', text: 'reload_narrowband_channel: channel must be S, H or O.' };
      const viewId = k === 'H' ? 'FILTER_Ha' : `FILTER_${k}`;
      let linPath = brief?._nbPrep?.linearStarless?.[k];
      if (!linPath || !fs.existsSync(linPath)) {
        const alt = path.join(store.baseDir, 'prep', `FILTER_${k}_linear_starless.xisf`);
        linPath = fs.existsSync(alt) ? alt : null;
      }
      if (!linPath) return { type: 'text', text: `reload_narrowband_channel: no linear starless snapshot for ${k} (not a narrowband run, or the prep predates snapshots).` };
      const pp = brief?._nbPrep?.prepParams || {};
      const target = typeof input.stretch_target === 'number' ? input.stretch_target
        : (pp.stretchTarget ?? brief?.processingProfile?.stretch?.target_median ?? 0.12);
      const headroom = pp.headroom ?? brief?.processingProfile?.stretch?.headroom ?? 0.08;
      const nxt = typeof input.nxt_post === 'number' ? input.nxt_post : 0;
      for (const img of await ctx.listImages()) {
        if (img.id === viewId) await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${viewId}');if(!w.isNull)w.forceClose();`, 'reload_narrowband_channel close');
      }
      await openXisfAs(ctx, linPath, viewId);
      await setiStretch(ctx, viewId, { targetMedian: target, hdrAmount: 0.25, hdrKnee: 0.35, hdrHeadroom: headroom });
      if (nxt > 0) {
        await pjsrOrThrow(ctx, `var P=new NoiseXTerminator;${nxtSettings('P', { denoise: nxt })}P.executeOn(ImageWindow.windowById('${viewId}').mainView);`, 'reload_narrowband_channel NXT');
      }
      const stats = await getStats(ctx, viewId);
      const count = (await ctx.listImages()).filter(i => i.id === viewId).length;
      return { type: 'text', text: `${viewId} rebuilt from ${path.basename(linPath)}: Seti target=${target}, NXT post=${nxt || 'none'}. ${statsLine(stats)} (windows named ${viewId}: ${count}). Rebuild the palette with sho_combine to see the effect.` };
    }
  },

  sho_hue_shift: {
    category: 'narrowband',
    definition: {
      name: 'sho_hue_shift',
      description: 'Hubble-palette hue rotation: folds the green band (Ha-dominated pixels) toward gold/orange while keeping reds and cyan/blue fixed, re-hueing green instead of greying it as SCNR does. Optional magenta fold (to_red or to_blue). Run measure_palette_balance after and iterate strength. In place.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'RGB palette view' },
          strength: { type: 'number', description: '0-1 how far green moves to green_target (default 0.85)' },
          green_target: { type: 'number', description: 'Destination hue for green (0.08 orange … 0.15 yellow-gold; default 0.12)' },
          cyan_keep: { type: 'number', description: 'Hue above which nothing moves (default 0.48 = cyan protected)' },
          magenta: { type: 'string', enum: ['none', 'to_red', 'to_blue'], description: 'Fold magenta (default none)' },
          magenta_strength: { type: 'number', description: '0-1 (default 0.6)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const r = await shoHueShift(ctx, input.view_id, input);
      const bal = await measurePaletteBalance(ctx, input.view_id, { palette: nbPaletteOf(_brief) });
      return { type: 'text', text: `Hue curve applied: ${JSON.stringify(r.curve)}\nPalette: ${bal.summary}` };
    }
  },

  sho_hue_saturation: {
    category: 'narrowband',
    definition: {
      name: 'sho_hue_saturation',
      description: 'Hue-selective saturation (ColorSaturation HS curve) for palette images: boost/reduce saturation per hue family. Values −1..+1 (0 = unchanged; +0.3 is a strong boost). Typical Hubble finish: gold +0.15, cyan/blue +0.25, green −0.3. Modifies in place; check_saturation afterwards.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string' },
          red: { type: 'number' }, gold: { type: 'number' }, green: { type: 'number' },
          cyan: { type: 'number' }, blue: { type: 'number' }, magenta: { type: 'number' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const { view_id, ...boosts } = input;
      await shoHueSaturation(ctx, view_id, boosts);
      const bal = await measurePaletteBalance(ctx, view_id);
      return { type: 'text', text: `Hue saturation applied. Palette: ${bal.summary}` };
    }
  },

  measure_palette_balance: {
    category: 'narrowband',
    definition: {
      name: 'measure_palette_balance',
      description: 'Measure a false-color palette on SUBJECT pixels: fraction per hue family (red, gold, yellow, green, cyan, blue, magenta) with mean saturation, warm/cool split, background cast. Hubble-look goal: gold/orange dominant, cyan/blue present (>5%), green <10%, magenta <8%, neutral background. Read-only.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const bal = await measurePaletteBalance(ctx, input.view_id, { palette: nbPaletteOf(_brief) });
      return { type: 'text', text: `Palette: ${bal.summary}\n${JSON.stringify(bal.families)}` };
    }
  },

  neutralize_palette_background: {
    category: 'narrowband',
    definition: {
      name: 'neutralize_palette_background',
      description: 'Make a false-color palette image\'s SKY neutral grey: measures per-channel sky level on the darkest grid cells and pulls each channel down to the darkest channel\'s level with a highlight falloff (nebula colors barely change). Needed after sho_hue_shift, which also rotates greenish background noise to gold (warm/brown sky). Modifies in place.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string' },
          falloff: { type: 'number', description: 'Highlight falloff exponent (default 2; higher = touches only the sky)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const r = await neutralizePaletteBackground(ctx, input.view_id, { falloff: input.falloff });
      return { type: 'text', text: `Background neutralized: sky R/G/B ${r.before.map(v => v.toFixed(4)).join('/')} → ${r.after.map(v => v.toFixed(4)).join('/')}` };
    }
  },

  lift_faint_halo: {
    category: 'narrowband',
    definition: {
      name: 'lift_faint_halo',
      description: 'User-approved finish step for emission palettes: reveal faint outer nebulosity the stretch crushed to black. Mask = luminance band just above the sky and below the body, times an Ha guard. Through it: lift curve, gold hue fold, LHE r250, NXT 0.25, palette-gold halo colour. Also builds BODY_EDGE for body_edge_contrast. Run AFTER the palette finish, on a clone. Check at 1:1 that the revealed structure is real: save_and_show_preview(view_id, label, region="subject").',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Finished palette view (modified in place — clone first)' },
          ha_id: { type: 'string', description: 'Stretched starless Ha (default FILTER_Ha)' },
          out0: { type: 'number', description: 'Body exclusion ramp start, luminance (default 0.13; set between halo and body levels)' },
          out1: { type: 'number', description: 'Body exclusion ramp end (default 0.19)' },
          lhe_amount: { type: 'number', description: 'Cloud-shape LHE amount (default 0.35; 0 = off)' },
          color: { type: 'boolean', description: 'Apply halo palette colour boost (default true for SHO; default false for HOO, where the gold hue fold is also skipped)' },
          override: { type: 'boolean', description: 'Lift even though the class profile sets faint_halo.lift=false. Only if the user asked for it.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const fh = _brief?.processingProfile?.faint_halo;
      if (fh?.lift === false && !input.override) return { type: 'text', text: `lift_faint_halo refused for this class: ${fh.reason} Use compress_outer_haze (strength ${fh.compress_strength}) instead, or pass override=true only if the user asked for the lift.` };
      const isHoo = nbPaletteOf(_brief) === 'hoo';
      const r = await liftFaintHalo(ctx, input.view_id, input.ha_id || 'FILTER_Ha', { out0: input.out0, out1: input.out1, lhe_amount: input.lhe_amount, color: input.color ?? !isHoo, palette: isHoo ? 'hoo' : undefined });
      const bal = await measurePaletteBalance(ctx, input.view_id, { palette: nbPaletteOf(_brief) });
      return { type: 'text', text: `Halo lifted: sky lum ${r.sky?.toFixed(4)}, halo mask mean ${r.haloMaskMean?.toFixed(3)}, body-edge mask ${r.bodyMaskId} (mean ${r.bodyMaskMean?.toFixed(3)}), max ${r.max?.toFixed(3)}. Next: body_edge_contrast.\nPalette: ${bal.summary}` };
    }
  },

  body_edge_contrast: {
    category: 'narrowband',
    definition: {
      name: 'body_edge_contrast',
      description: 'After lift_faint_halo: restore the outer-body edge against the lifted halo (LHE r120 / 0.28 / slope 1.6 through the BODY_EDGE mask built from the pre-lift luminance). USER-APPROVED on PACMAN.',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' }, amount: { type: 'number', description: 'default 0.28' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const r = await bodyEdgeContrast(ctx, input.view_id, { amount: input.amount });
      return { type: 'text', text: `Body edge contrast applied (${r.result}).` };
    }
  },

  compress_outer_haze: {
    category: 'narrowband',
    definition: {
      name: 'compress_outer_haze',
      description: 'The opposite of lift_faint_halo (user-approved where a lifted fog was too much): compress the faint outer haze toward the per-channel sky through a mask of faint luminance outside the grown bright-filament body, so filaments and core are untouched. Run on a clone of the finished palette view, before stars. Verify at 1:1 that no mask edge shows: save_and_show_preview(view_id, label, region="subject").',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Finished colour view (modified in place, clone first)' },
          strength: { type: 'number', description: '0-1 (default: profile faint_halo.compress_strength, else 0.75)' },
          body_lo: { type: 'number', description: 'Luminance above which the bright body is protected (default 0.28)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const strength = input.strength ?? _brief?.processingProfile?.faint_halo?.compress_strength;
      const r = await compressOuterHaze(ctx, input.view_id, { strength, body_lo: input.body_lo });
      return { type: 'text', text: `Outer haze compressed: strength ${r.strength}, sky lum ${r.skyLum?.toFixed(4)}, haze mask mean ${r.hazeMaskMean?.toFixed(3)}, median ${r.median?.toFixed(4)}. Check 1:1 for mask edges.` };
    }
  },

  chroma_smooth: {
    category: 'narrowband',
    definition: {
      name: 'chroma_smooth',
      description: 'Chroma-only noise reduction (blur Lab a/b, lightness untouched). Use on palette images when 1:1 crops show colour mottle (30-80 px blotches) from weakly gained channels. sigma 6-10. Check at 1:1 before and after: save_and_show_preview(view_id, label, region="subject").',
      input_schema: { type: 'object', properties: { view_id: { type: 'string' }, sigma: { type: 'number', description: 'Gaussian sigma px (default 8)' } }, required: ['view_id'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      await chromaSmooth(ctx, input.view_id, { sigma: input.sigma });
      const bal = await measurePaletteBalance(ctx, input.view_id, { palette: nbPaletteOf(_brief) });
      return { type: 'text', text: `Chroma smoothed (sigma=${input.sigma ?? 8}). Palette: ${bal.summary}` };
    }
  },

  repair_star_residuals: {
    category: 'narrowband',
    definition: {
      name: 'repair_star_residuals',
      description: 'Flatten SXT residuals (halo/comatic wings beside aberrated edge stars) in STARLESS mono views, using the saved linear star layers: only pixels near stars and outside the Ha envelope are replaced by the large-scale background. Narrowband prep already runs it; use again only if residuals are still visible in the outer field.',
      input_schema: {
        type: 'object',
        properties: {
          view_ids: { type: 'array', items: { type: 'string' }, description: 'Starless mono views (default FILTER_Ha, FILTER_O, FILTER_S)' },
          star_layer_paths: { type: 'array', items: { type: 'string' }, description: 'Linear star layer XISF paths (from prep summary)' },
          reach: { type: 'number', description: 'How far from a star a residual can sit, px (default 40)' },
          protect_above: { type: 'number', description: 'Ha envelope protection threshold above sky (default 0.015; lower = protect more)' }
        },
        required: ['star_layer_paths']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const views = input.view_ids || (nbWorkflow(_brief) === 'HOO' ? ['FILTER_Ha', 'FILTER_O'] : ['FILTER_Ha', 'FILTER_O', 'FILTER_S']);
      const r = await repairStarResiduals(ctx, views, input.star_layer_paths, { reach: input.reach, protect_above: input.protect_above, protect_view: 'FILTER_Ha', keep: _brief?._nbPrep?.nebulae?.boxes });
      return { type: 'text', text: `Residual repair: ${r.map(x => `${x.view} ${(x.weightMean * 100).toFixed(2)}%`).join(', ')} of pixels changed (outer field only).` };
    }
  },

  suggest_narrowband_balance: {
    category: 'narrowband',
    definition: {
      name: 'suggest_narrowband_balance',
      description: 'Measure the stretched S/H/O mono views (median, P90/P99/P99.5) and suggest s_gain/o_gain that bring SII and OIII signal spans to a chosen fraction of Ha. Read-only; feed the result to sho_combine.',
      input_schema: {
        type: 'object',
        properties: {
          s_id: { type: 'string' }, ha_id: { type: 'string' }, o_id: { type: 'string' },
          s_ratio: { type: 'number', description: 'target S span / H span (default 0.70)' },
          o_ratio: { type: 'number', description: 'target O span / H span (default 0.85)' }
        },
        required: []
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const b = await computeNarrowbandBalance(ctx, resolveShoInputs(_brief, { palette: nbPaletteOf(_brief), s_id: input.s_id }).s_id, input.ha_id || 'FILTER_Ha', input.o_id || 'FILTER_O', input);
      return { type: 'text', text: `Suggested gains: s_gain=${b.s_gain?.toFixed(2)} o_gain=${b.o_gain?.toFixed(2)}\nChannel stats: ${JSON.stringify(b.stats)}` };
    }
  },

  create_zone_masks: {
    category: 'narrowband',
    definition: {
      name: 'create_zone_masks',
      description: 'Create 3-zone masks for planetary nebulae: core (bright center), shell (main nebula body), halo (faint outer structure). Each zone gets a separate Gaussian-blurred mask for independent processing. Apply LHE with different amounts per zone, or enhance halo independently.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Source view to derive masks from' },
          core_clip: { type: 'number', description: 'Core threshold (default 0.40)' },
          shell_clip: { type: 'number', description: 'Shell threshold (default 0.15)' },
          halo_clip: { type: 'number', description: 'Halo threshold (default 0.04)' },
          blur_sigma: { description: 'Edge blur sigma: a number (all zones) or {core,shell,halo} (defaults 8/12/20)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await createZoneMasks(ctx, input.view_id, {
        core_clip: input.core_clip,
        shell_clip: input.shell_clip,
        halo_clip: input.halo_clip,
        blur_sigma: input.blur_sigma
      });
      const z = (n) => result.stats?.[n] ? `mean=${result.stats[n].mean.toFixed(3)}, cov=${(result.stats[n].coverage * 100).toFixed(1)}%${result.stats[n].flag ? ' [' + result.stats[n].flag + ']' : ''}` : 'n/a';
      return { type: 'text', text: `Zone masks created: ${result.coreId} (>${result.thresholds.core}; ${z('core')}), ${result.shellId} (${result.thresholds.shell}-${result.thresholds.core}; ${z('shell')}), ${result.haloId} (${result.thresholds.halo}-${result.thresholds.shell}; ${z('halo')}). Blur sigma core/shell/halo=${result.blur?.core}/${result.blur?.shell}/${result.blur?.halo}.` };
    }
  },

  continuous_clamp: {
    category: 'narrowband',
    definition: {
      name: 'continuous_clamp',
      description: 'Smooth brightness compression that varies with brightness through one heavily blurred luminance mask (no mask edges): the core\'s knee sits near min_clamp, the shell\'s near the midpoint, the background\'s near max_clamp. Default soft mode compresses values above the knee while keeping them distinguishable, so detail survives; hard mode (legacy) flattens everything above the knee.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Target view to clamp (modified in place)' },
          min_clamp: { type: 'number', description: 'Knee level for brightest regions (default 0.80). Lower = harder compression on core.' },
          max_clamp: { type: 'number', description: 'Knee level for faintest regions (default 0.95). Higher = less effect on background.' },
          blur_sigma: { type: 'number', description: 'Gaussian blur sigma for luminance mask (default: auto = max(60, imageWidth/100)). Larger = smoother transitions.' },
          mode: { type: 'string', enum: ['soft', 'hard'], description: 'soft (default): exponential compression preserving detail. hard: legacy min() clamp that flattens to knee.' },
          headroom: { type: 'number', description: 'Soft mode only: how far above knee the output can reach (default 0.12). Higher = more dynamic range preserved above knee.' },
          rate: { type: 'number', description: 'Soft mode only: compression steepness (default 3.0). Higher = sharper rolloff at knee. 2.0 = gentle, 5.0 = aggressive.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await continuousClamp(ctx, input.view_id, {
        min_clamp: input.min_clamp,
        max_clamp: input.max_clamp,
        blur_sigma: input.blur_sigma,
        mode: input.mode,
        headroom: input.headroom,
        rate: input.rate
      });
      return { type: 'text', text: `Continuous clamp applied (${result.mode} mode): median=${result.median?.toFixed(6)}, max=${result.max?.toFixed(4)}, range=[${result.clampRange?.[0]}, ${result.clampRange?.[1]}], blur_sigma=${result.blur_sigma}${result.mode === 'soft' ? `, headroom=${result.headroom}, rate=${result.rate}` : ''}` };
    }
  },
};
