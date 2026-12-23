// Tools that make and apply masks.
import { createLumMask, measureMask, maskStatsText, applyMask, shapeMask, removeMask, closeMask, createAdaptiveZoneMasks } from '../../ops/index.mjs';
import { pjsrOrThrow } from './shared.mjs';
import { regionMaskSpec, regionMaskPixelMath } from '../../ops/region-tools.mjs';

const MIN_MASK_RANGE = 0.3;

export const TOOLS = {

  // --- Masks ---
  create_luminance_mask: {
    category: 'masks',
    definition: {
      name: 'create_luminance_mask',
      description: 'Create a luminance mask from a color image. blur=3-6 for tight galaxy masks, 8-15 for nebulae. clipLow=0.10-0.15 for galaxies (must exclude background). gamma=2.0 expands midtones.',
      input_schema: {
        type: 'object',
        properties: {
          source_id: { type: 'string', description: 'Source color view ID' },
          mask_id: { type: 'string', description: 'Name for the mask' },
          blur: { type: 'number', description: 'Blur sigma (default 5)' },
          clip_low: { type: 'number', description: 'Shadow clip threshold (default 0.10)' },
          gamma: { type: 'number', description: 'Gamma curve for mask (default 1.0, use 2.0 for galaxy enhancement)' },
          range: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'OPTIONAL [lo, hi]: after blur/clip/gamma, stretch the mask so lo->0 and hi->1 (select a luminance band). Applied before invert.' },
          invert: { type: 'boolean', description: 'OPTIONAL: output 1-mask (e.g. outer-field mask). For a dilated/softened outer-field mask follow with mask_ops(invert, dilate_px, blur_sigma) instead.' }
        },
        required: ['source_id', 'mask_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const result = await createLumMask(
        ctx, input.source_id, input.mask_id,
        input.blur ?? 5, input.clip_low ?? 0.10, input.gamma ?? 1.0,
        { range: input.range, invert: input.invert }
      );
      if (!result) return { type: 'text', text: 'Failed to create mask' };
      const ms = await measureMask(ctx, result);
      return { type: 'text', text: `Luminance mask created: ${result}. ${maskStatsText(ms)}` };
    }
  },

  apply_mask: {
    category: 'masks',
    definition: {
      name: 'apply_mask',
      description: 'Apply a mask to a target view. The mask protects areas where it is black (0) and allows processing where it is white (1). Use inverted=true to flip this.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Target view ID' },
          mask_id: { type: 'string', description: 'Mask view ID' },
          inverted: { type: 'boolean', description: 'Invert mask (default false)' }
        },
        required: ['target_id', 'mask_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      await applyMask(ctx, input.target_id, input.mask_id, input.inverted || false);
      return { type: 'text', text: `Mask ${input.mask_id} applied to ${input.target_id}${input.inverted ? ' (inverted)' : ''}` };
    }
  },

  mask_ops: {
    category: 'masks',
    definition: {
      name: 'mask_ops',
      description: 'Shape an existing MONO mask. Operations apply in this order: invert -> dilate/erode -> blur -> range (clip_low/clip_high) -> gamma -> multiply_with. Outer-field mask: create_luminance_mask of the nebula, then mask_ops(invert=true, dilate_px=8, blur_sigma=20, output_id="OUTER_FIELD"). dilate_px/erode_px grow/shrink the edge ~1 px per step; on 60 MP keep <= ~16 and use blur_sigma + clip_low/clip_high for larger soft growth. Without output_id the mask is modified IN PLACE. Returns mean, coverage, min, max; flags EMPTY (mean < 0.01) and FULL (> 0.95).',
      input_schema: {
        type: 'object',
        properties: {
          mask_id: { type: 'string', description: 'Source mono mask view ID' },
          output_id: { type: 'string', description: 'Optional new mask view ID (source untouched). Omit to modify mask_id in place.' },
          invert: { type: 'boolean', description: '1 - mask' },
          donut: { type: 'boolean', description: 'Ring/donut shaping 4*m*(1-m) (applied first): peaks at mid-level, 0 at sky and at the brightest core — the core-protecting mask for HDRMT/LHE.' },
          dilate_px: { type: 'number', description: 'Grow white regions (morphological dilation iterations, 0-32)' },
          erode_px: { type: 'number', description: 'Shrink white regions (morphological erosion iterations, 0-32)' },
          blur_sigma: { type: 'number', description: 'Gaussian blur sigma in px (soft edge)' },
          clip_low: { type: 'number', description: 'Range low point: values <= clip_low become 0' },
          clip_high: { type: 'number', description: 'Range high point: values >= clip_high become 1' },
          gamma: { type: 'number', description: 'Gamma applied last on the mask: out = mask^gamma (>1 tightens, <1 expands)' },
          multiply_with: { type: 'string', description: 'Optional second mono mask (same geometry) to multiply in last' }
        },
        required: ['mask_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const cap = (v) => Math.max(0, Math.min(32, Math.round(v || 0)));
      let srcId = input.mask_id;
      if (input.donut) {   // 4*m*(1-m) first (into output_id or in place), then the usual shaping
        const tgt = input.output_id || input.mask_id;
        await pjsrOrThrow(ctx, `var s=ImageWindow.windowById('${input.mask_id}'); if (s.isNull) throw new Error('mask not found');
          ${input.output_id ? `var o=ImageWindow.windowById('${input.output_id}'); if(!o.isNull) o.forceClose(); var t=new ImageWindow(s.mainView.image.width, s.mainView.image.height, 1, 32, true, false, '${input.output_id}'); t.mainView.beginProcess(); t.mainView.image.assign(s.mainView.image); t.mainView.endProcess(); t.show();` : ''}
          var P=new PixelMath; P.expression='4*$T*(1-$T)'; P.useSingleExpression=true; P.createNewImage=false; P.rescale=false; P.truncate=true; P.executeOn(ImageWindow.windowById('${tgt}').mainView);`, 'mask_ops donut');
        srcId = tgt;
      }
      // Soft range (2026-11-10, M74 v10): clip 0.44-0.56 after a 3 px blur made a near-binary arm mask; blending
      // through it at weight 1 drew a hard bright disc ending in a dark moat. Range windows narrower than
      // MIN_MASK_RANGE are widened symmetrically (a mask transition, not a threshold).
      let lo = input.clip_low, hi = input.clip_high, rangeNote = '';
      if (Number.isFinite(lo) || Number.isFinite(hi)) {
        const l0 = Number.isFinite(lo) ? lo : 0, h0 = Number.isFinite(hi) ? hi : 1;
        if (h0 - l0 < MIN_MASK_RANGE) {
          const mid = (l0 + h0) / 2; lo = Math.max(0, mid - MIN_MASK_RANGE / 2); hi = Math.min(1, lo + MIN_MASK_RANGE); lo = Math.max(0, hi - MIN_MASK_RANGE);
          rangeNote = ` Range ${l0}-${h0} widened to ${lo.toFixed(2)}-${hi.toFixed(2)} (minimum transition ${MIN_MASK_RANGE}: narrower windows make hard-edged masks that draw a visible boundary).`;
        }
      }
      const r = await shapeMask(ctx, {
        maskId: srcId, outputId: input.donut ? undefined : input.output_id, invert: input.invert,
        dilatePx: cap(input.dilate_px), erodePx: cap(input.erode_px), blurSigma: input.blur_sigma,
        clipLow: lo, clipHigh: hi, gamma: input.gamma, multiplyWith: input.multiply_with
      });
      return { type: 'text', text: `mask_ops complete: ${r.id} (${r.w}x${r.h}). ${maskStatsText(r)}${rangeNote}` };
    }
  },

  remove_mask: {
    category: 'masks',
    definition: {
      name: 'remove_mask',
      description: 'Remove the current mask from a view.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Target view ID' }
        },
        required: ['target_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      await removeMask(ctx, input.target_id);
      return { type: 'text', text: `Mask removed from ${input.target_id}` };
    }
  },

  close_mask: {
    category: 'masks',
    definition: {
      name: 'close_mask',
      description: 'Close and delete a mask window to free memory.',
      input_schema: {
        type: 'object',
        properties: {
          mask_id: { type: 'string', description: 'Mask view ID to close' }
        },
        required: ['mask_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      await closeMask(ctx, input.mask_id);
      return { type: 'text', text: `Mask ${input.mask_id} closed` };
    }
  },

  zone_mask: {
    category: 'masks',
    definition: {
      name: 'zone_mask',
      description: 'Geometric zone mask from the prep-measured subject centre and radius rDet: nucleus (< 0.05 rDet), core (< 0.22), disc (0.22-0.8), outer (0.8-1.05), galaxy (< 1.05), sky (> 1.15), feathered. Use instead of hand-written radial masks; combine with luminance masks via mask_ops(multiply_with).',
      input_schema: { type: 'object', properties: {
        zone: { type: 'string', enum: ['nucleus', 'core', 'disc', 'outer', 'galaxy', 'sky'] },
        output_id: { type: 'string', description: 'New mask view id (default ZONE_<zone>)' },
        feather: { type: 'number', description: 'Edge feather as a fraction of rDet (default 0.05)' },
        reference_id: { type: 'string', description: 'View whose geometry the mask takes (default: the main working view)' } }, required: ['zone'] }
    },
    handler: async (ctx, _store, brief, input) => {
      const inv = brief?._inventory;
      if (!inv?.centre || !inv?.rDet) return { type: 'text', text: 'zone_mask unavailable: no signal inventory for this run.' };
      const [cx, cy] = inv.centre, rd = inv.rDet, f = Math.max(0.005, input.feather ?? 0.05) * rd;
      const Z = { nucleus: [0, 0.05], core: [0, 0.22], disc: [0.22, 0.8], outer: [0.8, 1.05], galaxy: [0, 1.05], sky: [1.15, 99] }[input.zone];
      const r0 = Z[0] * rd, r1 = Z[1] * rd, id = input.output_id || `ZONE_${input.zone}`;
      // geometry: reference_id, else the prep frame size recorded by the inventory
      let d = (inv.frameW && inv.frameH) ? `${inv.frameW}x${inv.frameH}` : '';
      if (input.reference_id) {
        const dims = await ctx.pjsr(`var w=ImageWindow.windowById('${input.reference_id}'); w.isNull ? 'missing' : w.mainView.image.width+'x'+w.mainView.image.height;`);
        d = dims.outputs?.consoleOutput || '';
      }
      if (!/^\d+x\d+$/.test(d)) return { type: 'text', text: 'zone_mask: pass reference_id (a view with the working geometry).' };
      const [W, H] = d.split('x').map(Number);
      const rr = `sqrt((x()-${cx})*(x()-${cx})+(y()-${cy})*(y()-${cy}))`;
      const up = r0 > 0 ? `min(1,max(0,(${rr}-${r0 - f / 2})/${f}))` : '1';
      const dn = r1 < 99 * rd ? `min(1,max(0,(${r1 + f / 2}-${rr})/${f}))` : '1';
      await pjsrOrThrow(ctx, `var o=ImageWindow.windowById('${id}'); if(!o.isNull) o.forceClose();
        var w = new ImageWindow(${W}, ${H}, 1, 32, true, false, '${id}'); w.mainView.beginProcess(); w.mainView.image.fill(0); w.mainView.endProcess();
        var P = new PixelMath; P.expression = '${up}*${dn}'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; P.executeOn(w.mainView); w.show();`, 'zone_mask');
      return { type: 'text', text: `Zone mask ${id}: ${input.zone} (r ${Math.round(r0)}-${r1 < 99 * rd ? Math.round(r1) : 'edge'} px around (${cx}, ${cy}), feather ${Math.round(f)} px).` };
    }
  },

  // Steer edge tools (spec 2026-12-15-steer-edges-design): shown to a steer only (tool-scope rule steer_only)
  region_mask: {
    category: 'masks',
    definition: {
      name: 'region_mask',
      description: 'Feathered mask over part of the frame: a corner (corner_tl|tr|bl|br) or side (top|bottom|left|right) of `size` x the frame, a rect {x,y,w,h} in px, or one side of a straight line through (x0,y0)-(x1,y1), the side holding keep {x,y} (a diagonal stacking seam or wedge). Use for a change the user placed in one part of the frame; apply_mask, then curves/levels.',
      input_schema: { type: 'object', properties: {
        region: { type: 'string', enum: ['corner_tl', 'corner_tr', 'corner_bl', 'corner_br', 'top', 'bottom', 'left', 'right', 'rect', 'line'] },
        size: { type: 'number', description: 'Corner/side extent as a fraction of the frame (default 0.3)' },
        rect: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } },
        line: { type: 'object', properties: { x0: { type: 'number' }, y0: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' }, keep: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } } } },
        feather: { type: 'number', description: 'Edge feather in px (default 3 % of the short side)' },
        output_id: { type: 'string', description: 'New mask view id (default REGION_<region>)' },
        reference_id: { type: 'string', description: 'View whose size the mask takes (default rgb)' } }, required: ['region'] }
    },
    handler: async (ctx, _store, _brief, input) => {
      const ref = String(input.reference_id || 'rgb').replace(/'/g, '');
      const dims = await ctx.pjsr(`var w=ImageWindow.windowById('${ref}'); w.isNull ? 'missing' : w.mainView.image.width+'x'+w.mainView.image.height;`);
      const d = String(dims.outputs?.consoleOutput || '').trim();
      if (!/^\d+x\d+$/.test(d)) return { type: 'text', text: `region_mask: no view ${ref}; pass reference_id.` };
      const [W, H] = d.split('x').map(Number);
      let spec;
      try { spec = regionMaskSpec({ W, H, region: input.region, size: input.size, rect: input.rect, line: input.line, feather: input.feather }); }
      catch (e) { return { type: 'text', text: `region_mask: ${e.message}` }; }
      const id = String(input.output_id || `REGION_${input.region}`).replace(/[^A-Za-z0-9_]/g, '_');
      await pjsrOrThrow(ctx, `var o=ImageWindow.windowById('${id}'); if(!o.isNull) o.forceClose();
        var w = new ImageWindow(${W}, ${H}, 1, 32, true, false, '${id}'); w.mainView.beginProcess(); w.mainView.image.fill(0); w.mainView.endProcess();
        var P = new PixelMath; P.expression = '${regionMaskPixelMath(spec)}'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true; P.executeOn(w.mainView); w.show();`, 'region_mask');
      return { type: 'text', text: `Region mask ${id}: ${input.region} on ${W}x${H}, feather ${Math.round(spec.f)} px. apply_mask it on the view, then curves/levels; remove_mask after.` };
    }
  },

  create_adaptive_zone_masks: {
    category: 'masks',
    definition: {
      name: 'create_adaptive_zone_masks',
      description: 'Create ROI-anchored adaptive zone masks from actual image statistics. Unlike fixed-threshold zone masks, these adapt to the stretch level and subject brightness. Creates 3 soft masks: hot_core (top ~10%), bright_shell (P25-P90), outer_nebula (background-P25). Best for shell emission nebulae where zones need independent processing.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'Source view for zone computation' },
          core_bias: { type: 'number', description: 'Shift core threshold: 0=wider core, 1=tighter core (default 0.5)' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const result = await createAdaptiveZoneMasks(ctx, input.view_id, {
        roi: brief?._roi,
        coreBias: input.core_bias
      });
      return {
        type: 'text',
        text: `Adaptive zone masks created:\n` +
          `  Core: ${result.coreId} (${result.pixelCounts?.core} px, threshold=${result.thresholds?.core?.toFixed(3)})\n` +
          `  Shell: ${result.shellId} (${result.pixelCounts?.shell} px, range=${result.thresholds?.shellLow?.toFixed(3)}–${result.thresholds?.core?.toFixed(3)})\n` +
          `  Outer: ${result.outerId} (${result.pixelCounts?.outer} px, threshold=${result.thresholds?.outer?.toFixed(3)})\n` +
          `  ROI: center=(${result.roi?.cx},${result.roi?.cy}), radius=${result.roi?.radius}`
      };
    }
  },
};
