// Tools for windows and files: open, copy, close, align, combine, crop, show.
import path from 'path';
import fs from 'fs';
import { summarizeWindows, pjsrOrThrow, windowRefusal, windowNote } from './shared.mjs';
import { locateSubjectROI, getStats, cloneImage, restoreFromClone, closeImage, purgeUndoHistory } from '../../ops/index.mjs';
import { renderCropJpeg, jpegToContentBlock } from '../vision.mjs';
import { cropEdgesBox } from '../../ops/region-tools.mjs';
import { openXisfAs } from '../prep-cache-util.mjs';

const WINDOW_WARN_MB = 6000;

export const TOOLS = {

  list_open_images: {
    category: 'measurement',
    definition: {
      name: 'list_open_images',
      description: 'List all currently open images in PixInsight with their dimensions and color status.',
      input_schema: { type: 'object', properties: {} }
    },
    handler: async (ctx, _store, _brief, _input) => {
      const imgs = await ctx.listImages();
      const sum = summarizeWindows(imgs);
      const enriched = imgs.map(i => ({ ...i, estMB: sum.rows.find(r => r.id === i.id)?.estMB }));
      let rssMB = null;
      if (typeof ctx.checkMemory === 'function') { try { rssMB = await ctx.checkMemory('list_open_images'); } catch {} }
      const memWarn = ctx.memWarnMB || 4000;
      const warn = (sum.totalMB > WINDOW_WARN_MB || (rssMB && rssMB > memWarn))
        ? `\nWARNING: window pressure high (total ~${sum.totalMB} MB est.${rssMB ? `, PixInsight RSS ${rssMB} MB` : ''}). Close views you no longer need (save_variant then close_image).` : '';
      return { type: 'text', text: JSON.stringify(enriched, null, 2) + `\nTotal: ${sum.count} windows (excl. masks), ~${sum.totalMB} MB est.${rssMB ? `, PixInsight RSS ${rssMB} MB` : ''}` + warn };
    }
  },

  // --- Preview ---
  save_and_show_preview: {
    category: 'preview',
    definition: {
      name: 'save_and_show_preview',
      description: 'Save a JPEG preview and return it as an image. Use after significant operations. The full frame is ~0.2x on 60 MP: judge noise, star shape and mottle on a 1:1 crop with region="subject", "center", "corner_tl|tr|bl|br" or {x,y,w,h} (crop_size default 1024). The result reports the crop rect and the median/MAD inside it.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'PixInsight view ID' },
          label: { type: 'string', description: 'Short label for this preview (e.g. "after_stretch", "final")' },
          region: { description: '"full" (default, <=2048 px overview) | "center" | "subject" | "corner_tl" | "corner_tr" | "corner_bl" | "corner_br" | {x,y,w,h} in full-image pixels' },
          crop_size: { type: 'number', description: 'Square crop edge in px for named regions (default 1024)' },
          scale: { type: 'number', description: 'Crop output scale (default 1.0 = true 1:1). Ignored for region=full (capped at 2048 px).' }
        },
        required: ['view_id', 'label']
      }
    },
    handler: async (ctx, store, _brief, input) => {
      const previewDir = path.join(store.baseDir, 'previews');
      fs.mkdirSync(previewDir, { recursive: true });

      // WI-15: 1:1 crop previews with in-crop stats (full-frame preview file is never overwritten)
      const region = input.region ?? 'full';
      if (region !== 'full') {
        const dimR = await pjsrOrThrow(ctx, `
          var dw = ImageWindow.windowById('${input.view_id}');
          if (dw.isNull) throw new Error('View not found: ${input.view_id}');
          JSON.stringify({ w: dw.mainView.image.width, h: dw.mainView.image.height });
        `, 'save_and_show_preview');
        const dim = JSON.parse(dimR.outputs?.consoleOutput?.trim() || '{}');
        const cs = Math.max(64, Math.round(input.crop_size ?? 1024));
        let rx, ry, rw = cs, rh = cs, tag = typeof region === 'string' ? region : 'rect';
        if (region && typeof region === 'object') {
          rx = Math.round(region.x ?? 0); ry = Math.round(region.y ?? 0);
          rw = Math.round(region.w ?? cs); rh = Math.round(region.h ?? cs);
        } else if (region === 'center') {
          rx = Math.round((dim.w - cs) / 2); ry = Math.round((dim.h - cs) / 2);
        } else if (region === 'subject') {
          const roi = await locateSubjectROI(ctx, input.view_id);
          rx = Math.round((roi.cx ?? dim.w / 2) - cs / 2); ry = Math.round((roi.cy ?? dim.h / 2) - cs / 2);
        } else if (/^corner_(tl|tr|bl|br)$/.test(region)) {
          rx = region.endsWith('l') ? 0 : dim.w - cs;
          ry = region.startsWith('corner_t') ? 0 : dim.h - cs;
        } else {
          return { type: 'text', text: `save_and_show_preview: unknown region "${region}". Use full | center | subject | corner_tl|tr|bl|br | {x,y,w,h}.` };
        }
        const cropPath = path.join(previewDir, `${input.label}__${tag}_1to1.jpg`);
        const cr = await renderCropJpeg(ctx, input.view_id, cropPath, { x0: rx, y0: ry, w: rw, h: rh, scale: input.scale ?? 1.0 });
        const cropText = `Crop preview saved: ${input.label} [${tag}]\nFile: ${cropPath}\nCrop rect (full-image px): x=${cr.x0}, y=${cr.y0}, w=${cr.w}, h=${cr.h} of ${dim.w}x${dim.h}; output ${cr.outW}x${cr.outH} (scale ${cr.scale}).\nIn-crop stats: median=${(cr.median ?? 0).toFixed(6)}, MAD=${(cr.mad ?? 0).toFixed(6)}`;
        if (fs.existsSync(cropPath)) return [{ type: 'text', text: cropText }, jpegToContentBlock(cropPath)];
        return { type: 'text', text: cropText + '\n(Preview file not created)' };
      }

      const previewPath = path.join(previewDir, `${input.label}.jpg`);

      await pjsrOrThrow(ctx, `
        var srcW = ImageWindow.windowById('${input.view_id}');
        if (srcW.isNull) throw new Error('View not found: ${input.view_id}');
        var img = srcW.mainView.image;
        var w = img.width, h = img.height;
        var scale = Math.min(1, 2048 / Math.max(w, h));
        var nw = Math.round(w * scale), nh = Math.round(h * scale);
        var tmp = new ImageWindow(nw, nh, img.numberOfChannels, 32, false, img.isColor, 'preview_show_tmp');
        tmp.mainView.beginProcess();
        tmp.mainView.image.assign(img);
        tmp.mainView.endProcess();
        if (scale < 1) {
          var R = new Resample;
          R.mode = Resample.prototype.RelativeDimensions;
          R.xSize = scale; R.ySize = scale;
          R.absoluteMode = Resample.prototype.ForceWidthAndHeight;
          R.interpolation = Resample.prototype.MitchellNetravaliFilter;
          R.executeOn(tmp.mainView);
        }
        var p = '${previewPath.replace(/'/g, "\\'")}';
        if (File.exists(p)) File.remove(p);
        tmp.saveAs(p, false, false, false, false);
        tmp.forceClose();
        'OK';
      `, 'save_and_show_preview');

      // Get stats for the text portion
      const stats = await getStats(ctx, input.view_id);
      const textSummary = `Preview saved: ${input.label}\nFile: ${previewPath}\nStats: median=${stats.median.toFixed(6)}, MAD=${stats.mad.toFixed(6)}, max=${(stats.max ?? 0).toFixed(4)}`;

      // Return multi-content: text + image (in MCP mode, image block is converted to file path hint)
      if (fs.existsSync(previewPath)) {
        return [
          { type: 'text', text: textSummary },
          jpegToContentBlock(previewPath)
        ];
      }
      return { type: 'text', text: textSummary + '\n(Preview file not created)' };
    }
  },

  // --- Image management ---
  clone_image: {
    category: 'image_mgmt',
    definition: {
      name: 'clone_image',
      description: 'Clone an image to a backup. ALWAYS clone before experimenting so you can restore if needed. Clones are for SHORT-LIVED rollback inside a step; for long-lived references save_variant then close_image (load_variant on demand). Refuses at 12+ open windows.',
      input_schema: {
        type: 'object',
        properties: {
          source_id: { type: 'string', description: 'Source view ID' },
          clone_id: { type: 'string', description: 'Name for the clone (e.g. "backup_pre_stretch")' }
        },
        required: ['source_id', 'clone_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const refused = await windowRefusal(ctx, 'clone_image');
      if (refused) return refused;
      await cloneImage(ctx, input.source_id, input.clone_id);
      return { type: 'text', text: `Cloned ${input.source_id} → ${input.clone_id}` + await windowNote(ctx) };
    }
  },

  restore_from_clone: {
    category: 'image_mgmt',
    definition: {
      name: 'restore_from_clone',
      description: 'Restore an image from a backup clone, undoing all changes since the clone was made.',
      input_schema: {
        type: 'object',
        properties: {
          target_id: { type: 'string', description: 'Target view ID to overwrite' },
          clone_id: { type: 'string', description: 'Clone view ID to restore from' }
        },
        required: ['target_id', 'clone_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      await restoreFromClone(ctx, input.target_id, input.clone_id);
      return { type: 'text', text: `Restored ${input.target_id} from ${input.clone_id}` };
    }
  },

  close_image: {
    category: 'image_mgmt',
    definition: {
      name: 'close_image',
      description: 'Close an image window to free memory.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to close' },
          force: { type: 'boolean', description: 'Override the base-view protection (target, FILTER_L/Ha/S/O, <target>_stars). Default false.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      // Base views are the prep's hand-off; losing one (FILTER_L on NGC4490, 2026-10-29) kills the
      // run at prep-B ("BXT correct on L: View or Image object expected"). Refuse unless force.
      const target = brief?.target?.name || '';
      const protectedIds = new Set([target, `${target}_stars`, 'FILTER_L', 'FILTER_Ha', 'FILTER_S', 'FILTER_O']);
      if (protectedIds.has(input.view_id) && !input.force) {
        return { type: 'text', text: `REFUSED: ${input.view_id} is a base view the prep still needs (${[...protectedIds].filter(Boolean).join(', ')}). Close your clones instead; pass force=true only if you are certain the pipeline no longer needs it.` };
      }
      await closeImage(ctx, input.view_id);
      return { type: 'text', text: `Closed ${input.view_id}` };
    }
  },

  purge_undo: {
    category: 'image_mgmt',
    definition: {
      name: 'purge_undo',
      description: 'Purge undo history for a view to free memory. Do this after mask-heavy steps.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      await purgeUndoHistory(ctx, input.view_id);
      return { type: 'text', text: `Purged undo history for ${input.view_id}` };
    }
  },

  crop_edges: {
    category: 'image_mgmt',
    definition: {
      name: 'crop_edges',
      description: 'Trim a thin strip off the sides of a view (DynamicCrop, at most 6 % per side): a stacking edge or single-night strip, on the side that loses least. Level deeper low-coverage zones instead. Masks keep the old size: remake them. Preview before and after.',
      input_schema: { type: 'object', properties: {
        view_id: { type: 'string', description: 'View to crop (default rgb)' },
        left: { type: 'number' }, top: { type: 'number' }, right: { type: 'number' }, bottom: { type: 'number' } } }
    },
    handler: async (ctx, _store, _brief, input) => {
      const id = String(input.view_id || 'rgb').replace(/'/g, '');
      const dims = await ctx.pjsr(`var w=ImageWindow.windowById('${id}'); w.isNull ? 'missing' : w.mainView.image.width+'x'+w.mainView.image.height;`);
      const d = String(dims.outputs?.consoleOutput || '').trim();
      if (!/^\d+x\d+$/.test(d)) return { type: 'text', text: `crop_edges: no view ${id}.` };
      const [W, H] = d.split('x').map(Number);
      let b;
      try { b = cropEdgesBox(W, H, input); } catch (e) { return { type: 'text', text: e.message }; }
      const r = await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${id}');
        try { if (w.hasAstrometricSolution) w.clearAstrometricSolution(); } catch(_e){}
        var P=new DynamicCrop; P.centerX=${b.cx}; P.centerY=${b.cy}; P.width=${b.fw}; P.height=${b.fh}; P.angle=0; P.scaleX=1; P.scaleY=1; P.noGUIMessages=true;
        P.executeOn(w.mainView); w.mainView.image.width+'x'+w.mainView.image.height;`, 'crop_edges');
      const now = String(r?.outputs?.consoleOutput || `${b.w}x${b.h}`).trim();
      return { type: 'text', text: `Cropped ${id}: ${W}x${H} -> ${now} (left ${b.left}, top ${b.top}, right ${b.right}, bottom ${b.bottom}). Masks and other views keep ${W}x${H}: close them and make new masks before using any on ${id}.` };
    }
  },

  // --- Readiness ---
  open_image: {
    category: 'readiness',
    definition: {
      name: 'open_image',
      description: 'Open an XISF/FITS image file in PixInsight. Returns the view ID assigned by PixInsight. Automatically closes any crop_mask windows that come with XISF files.',
      input_schema: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Absolute path to the image file' }
        },
        required: ['file_path']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const refused = await windowRefusal(ctx, 'open_image');
      if (refused) return refused;
      const r = await ctx.send('open_image', '__internal__', { filePath: input.file_path });
      if (r.status === 'error') {
        return { type: 'text', text: `Failed to open: ${r.error?.message}` };
      }
      // Close crop masks
      const imgs = await ctx.listImages();
      for (const cm of imgs.filter(i => i.id.includes('crop_mask'))) {
        await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${cm.id}');if(!w.isNull)w.forceClose();`, 'open_image');
      }
      const after = await ctx.listImages();
      const summary = after.map(i => `${i.id}: ${i.width}x${i.height} color=${i.isColor}`).join('\n');
      return { type: 'text', text: `Opened. Current images:\n${summary}` + await windowNote(ctx) };
    }
  },

  rename_view: {
    category: 'image_mgmt',
    definition: {
      name: 'rename_view',
      description: 'Rename an image view to a shorter or more convenient ID. Long XISF names can break PixInsight processes — rename to something like FILTER_R, FILTER_G, etc.',
      input_schema: {
        type: 'object',
        properties: {
          old_id: { type: 'string', description: 'Current view ID' },
          new_id: { type: 'string', description: 'New view ID (keep short, no spaces)' },
          replace_existing: { type: 'boolean', description: 'Close an already-open view with new_id first (default false: the rename is refused instead of PixInsight auto-suffixing)' }
        },
        required: ['old_id', 'new_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      if (input.new_id !== input.old_id) {
        const open = (await ctx.listImages()).some(i => i.id === input.new_id);
        if (open) {
          if (!input.replace_existing) return { type: 'text', text: `REFUSED: view ${input.new_id} already open — close it, pick another new_id, or pass replace_existing=true` };
          await pjsrOrThrow(ctx, `var w0 = ImageWindow.windowById('${input.new_id}'); if (!w0.isNull) w0.forceClose();`, 'rename_view');
        }
      }
      await pjsrOrThrow(ctx, `var w = ImageWindow.windowById('${input.old_id}'); if (!w.isNull) w.mainView.id = '${input.new_id}'; else throw new Error('View not found: ${input.old_id}');`, 'rename_view');
      return { type: 'text', text: `Renamed ${input.old_id} → ${input.new_id}` };
    }
  },

  get_image_dimensions: {
    category: 'image_mgmt',
    definition: {
      name: 'get_image_dimensions',
      description: 'Get dimensions, channel count, and color status for one or more views. Essential to check before ChannelCombination — all channels must have identical dimensions.',
      input_schema: {
        type: 'object',
        properties: {
          view_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'View IDs to check'
          }
        },
        required: ['view_ids']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const ids = input.view_ids.map(id => `'${id}'`).join(',');
      const r = await ctx.pjsr(`
        var ids = [${ids}];
        var res = [];
        for (var i = 0; i < ids.length; i++) {
          var w = ImageWindow.windowById(ids[i]);
          if (!w.isNull) {
            var img = w.mainView.image;
            res.push({ id: ids[i], width: img.width, height: img.height, channels: img.numberOfChannels, isColor: img.isColor });
          } else {
            res.push({ id: ids[i], error: 'not found' });
          }
        }
        JSON.stringify(res);
      `);
      return { type: 'text', text: r.outputs?.consoleOutput || '[]' };
    }
  },

  align_to_reference: {
    category: 'readiness',
    definition: {
      name: 'align_to_reference',
      description: 'Align a target image to a reference image using StarAlignment. The target is replaced in-place with the aligned version. Use this when channel dimensions differ before ChannelCombination.',
      input_schema: {
        type: 'object',
        properties: {
          reference_id: { type: 'string', description: 'Reference view ID (will not be modified)' },
          target_id: { type: 'string', description: 'Target view ID (will be replaced with aligned version)' }
        },
        required: ['reference_id', 'target_id']
      }
    },
    handler: async (ctx, store, _brief, input) => {
      const tmpDir = path.join(store.baseDir, 'tmp_align');
      fs.mkdirSync(tmpDir, { recursive: true });
      const tmpRef = path.join(tmpDir, `${input.reference_id}.xisf`);
      const tmpTgt = path.join(tmpDir, `${input.target_id}.xisf`);

      // Save reference and target to temp files (StarAlignment requires file paths)
      for (const [viewId, filePath] of [[input.reference_id, tmpRef], [input.target_id, tmpTgt]]) {
        const saveR = await ctx.pjsr(`
          var w = ImageWindow.windowById('${viewId}');
          if (w.isNull) throw new Error('View not found: ${viewId}');
          var p = '${filePath.replace(/'/g, "\\'")}';
          if (File.exists(p)) File.remove(p);
          w.saveAs(p, false, false, false, false);
          if (w.mainView.id !== '${viewId}') w.mainView.id = '${viewId}';
          'OK';
        `);
        if (saveR.status === 'error') return { type: 'text', text: `Failed to save ${viewId}: ${saveR.error?.message}` };
      }

      // Run StarAlignment
      const saResult = await ctx.pjsr(`
        var P = new StarAlignment;
        P.referenceImage = '${tmpRef.replace(/'/g, "\\'")}';
        P.referenceIsFile = true;
        P.targets = [[true, true, '${tmpTgt.replace(/'/g, "\\'")}']];
        P.outputDirectory = '${tmpDir.replace(/'/g, "\\'")}';
        P.outputPrefix = 'aligned_';
        P.outputPostfix = '';
        P.overwriteExistingFiles = true;
        P.onError = StarAlignment.prototype.Continue;
        P.useTriangles = true;
        P.polygonSides = 5;
        P.useBrightnessRelations = true;
        P.sensitivity = 0.50;
        P.noGUIMessages = true;
        P.distortionCorrection = false;
        P.generateDrizzleData = false;
        var ok = P.executeGlobal();
        'SA_result=' + ok;
      `);

      const saOk = (saResult.outputs?.consoleOutput || '').includes('true');
      if (!saOk) return { type: 'text', text: `StarAlignment failed: ${saResult.outputs?.consoleOutput || saResult.error?.message}` };

      // Find the aligned output file — must match THIS target specifically
      const expectedName = `aligned_${input.target_id}.xisf`;
      const alignedPath = path.join(tmpDir, expectedName);
      if (!fs.existsSync(alignedPath)) {
        // Fallback: look for any aligned file that was just created
        const files = fs.readdirSync(tmpDir).filter(f => f.startsWith('aligned_'));
        if (files.length === 0) return { type: 'text', text: 'StarAlignment produced no output file' };
        // Sort by modification time, newest first
        files.sort((a, b) => fs.statSync(path.join(tmpDir, b)).mtimeMs - fs.statSync(path.join(tmpDir, a)).mtimeMs);
        // Use the most recently modified file
        const fallbackPath = path.join(tmpDir, files[0]);
        return { type: 'text', text: `Warning: Expected ${expectedName} not found. Using ${files[0]} instead. Aligned file: ${fallbackPath}` };
      }

      // The aligned file takes the target's place and name, whatever name PixInsight opens it under
      await pjsrOrThrow(ctx, `var w = ImageWindow.windowById('${input.target_id}'); if (!w.isNull) w.forceClose();`, 'align_to_reference');
      await openXisfAs(ctx, alignedPath, input.target_id);

      // Verify
      const dimR = await ctx.pjsr(`
        var r = ImageWindow.windowById('${input.reference_id}');
        var t = ImageWindow.windowById('${input.target_id}');
        JSON.stringify({ ref: { w: r.mainView.image.width, h: r.mainView.image.height }, tgt: { w: t.mainView.image.width, h: t.mainView.image.height } });
      `);
      return { type: 'text', text: `Aligned ${input.target_id} to ${input.reference_id}. Aligned file on disk: ${alignedPath}. Dimensions: ${dimR.outputs?.consoleOutput}` };
    }
  },

  combine_channels: {
    category: 'readiness',
    definition: {
      name: 'combine_channels',
      description: 'Combine 3 mono views into a single RGB color image using ChannelCombination. All 3 views MUST have identical dimensions — align first if they differ. Returns the view ID of the combined image.',
      input_schema: {
        type: 'object',
        properties: {
          r_view_id: { type: 'string', description: 'Red channel view ID' },
          g_view_id: { type: 'string', description: 'Green channel view ID' },
          b_view_id: { type: 'string', description: 'Blue channel view ID' },
          output_id: { type: 'string', description: 'Desired output view ID (the combined image will be renamed to this)' }
        },
        required: ['r_view_id', 'g_view_id', 'b_view_id', 'output_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const beforeIds = (await ctx.listImages()).map(i => i.id);

      const r = await ctx.pjsr(`
        var P = new ChannelCombination;
        P.colorSpace = ChannelCombination.prototype.RGB;
        P.channels = [
          [true, '${input.r_view_id}'],
          [true, '${input.g_view_id}'],
          [true, '${input.b_view_id}']
        ];
        var ok = P.executeGlobal();
        'CC_result=' + ok;
      `);

      const ccOk = (r.outputs?.consoleOutput || '').includes('true');
      if (!ccOk) return { type: 'text', text: `ChannelCombination failed: ${r.outputs?.consoleOutput}. Check that all 3 views have identical dimensions.` };

      // Find the new color image
      const afterImgs = await ctx.listImages();
      const newImg = afterImgs.find(i => i.isColor && !beforeIds.includes(i.id));
      if (!newImg) {
        // Maybe it reused an existing window
        const anyColor = afterImgs.find(i => i.isColor);
        if (anyColor) {
          if (anyColor.id !== input.output_id) {
            await pjsrOrThrow(ctx, `var w = ImageWindow.windowById('${anyColor.id}'); if (!w.isNull) w.mainView.id = '${input.output_id}';`, 'combine_channels');
          }
          return { type: 'text', text: `Combined into ${input.output_id} (${anyColor.width}x${anyColor.height})` };
        }
        return { type: 'text', text: 'ChannelCombination returned true but no color image found' };
      }

      if (newImg.id !== input.output_id) {
        await pjsrOrThrow(ctx, `var w = ImageWindow.windowById('${newImg.id}'); if (!w.isNull) w.mainView.id = '${input.output_id}';`, 'combine_channels');
      }
      return { type: 'text', text: `Combined into ${input.output_id} (${newImg.width}x${newImg.height})` };
    }
  },
};
