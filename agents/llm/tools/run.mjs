// Tools that belong to the run: saved versions, memory, the critic, scores, finishing.
import fs from 'fs';
import path from 'path';
import os from 'os';
import { tournamentCompareWith } from '../tournament-agent.mjs';
import { critiqueAesthetic } from '../aesthetic-critic.mjs';
import { getChampions, ledgerKey, scoreVariantDimensions, recordChampions } from '../../ledger.mjs';
import {
  measureSubjectDetail, measureCoreContrast, checkSaturation, checkStarQuality, measureDustCoverage, getStats, measureUniformity,
} from '../../ops/index.mjs';
import { isWorkingImage, measureTonalState, windowRefusal, windowNote, pjsrOrThrow, starsLeftOut } from './shared.mjs';
import { evaluateFinishGates } from './finish-gates.mjs';
import { finishVerdict } from '../gate-contract.mjs';
import { verifyToolsForGates, nearestGateMargins, summarizeGateMetrics } from './gate-report.mjs';

/** WI-19: save_variant stage vocabulary. */
export const SAVE_VARIANT_STAGES = ['base', 'branch_detail', 'branch_ifn', 'branch_color', 'branch_stars', 'branch_palette', 'branch_core', 'composition', 'final'];

export const TOOLS = {

  // --- Vision aesthetic critic (fresh independent judge) ---
  vision_aesthetic_critic: {
    category: 'measurement',
    definition: {
      name: 'vision_aesthetic_critic',
      description: 'Have a FRESH, independent Claude judge score the rendered view 0-10 on a competition rubric and list flaws. Only runs with phase="composition_critic" (a candidate before finish) or phase="finish". Cached by image hash. Use on your best composition candidate before committing.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to critique' },
          phase: { type: 'string', enum: ['composition_critic', 'finish'], description: 'Critic stage. Only these phases spawn the judge (cost guard).' },
          label: { type: 'string', description: 'Short label for the critique JPEG (e.g. "COMP_balanced")' },
          compare_with: { type: 'string', description: 'Tournament mode: "baseline" or a variant_id; the critic says which of the two looks better' }
        },
        required: ['view_id', 'phase']
      }
    },
    handler: async (ctx, store, brief, input, agentName) => {
      if (input.compare_with != null && input.compare_with !== '') return tournamentCompareWith(ctx, store, brief, input, agentName);
      if (input.phase !== 'composition_critic' && input.phase !== 'finish') {
        return { type: 'text', text: `vision_aesthetic_critic SKIPPED: phase="${input.phase}" is not a critic phase (cost guard). Pass phase="composition_critic" or "finish".` };
      }
      const r = await critiqueAesthetic(ctx, input.view_id, { baseDir: store?.baseDir, label: input.label || input.view_id, maxDim: 1500, model: brief?.models?.critic || 'opus', brief });
      if (r.error) return { type: 'text', text: `vision_aesthetic_critic ERROR: ${r.error} (advisory — does not block).` };
      const flawText = r.flaws.length ? `\nFlaws: ${r.flaws.map(f => '• ' + f).join('  ')}` : '\nFlaws: none noted.';
      return { type: 'text', text: `AESTHETIC SCORE: ${r.aesthetic_score.toFixed(1)}/10${r.cached ? ' (cached)' : ''}${flawText}\n` + JSON.stringify({ aesthetic_score: r.aesthetic_score, flaws: r.flaws }) };
    }
  },

  // B3b: advisory Pareto signal vs recorded cross-run champions (never blocks).
  // Uses the SAME scoreVariantDimensions scoring the champions are keyed on.
  compare_to_champions: {
    category: 'measurement',
    definition: {
      name: 'compare_to_champions',
      description: 'Advisory: compare the current view against cross-run champions for this target class per dimension (ifn_visibility, core_integrity, color_richness, detail, star_quality); reports ahead/behind/tied and names the WEAKEST, to decide which recall_champion + blend_regions graft is worth trying. Read-only.',
      input_schema: {
        type: 'object',
        properties: { view_id: { type: 'string', description: 'View to evaluate (your current best composition).' } },
        required: ['view_id']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const classif = brief?.target?.classification || '';
      const champs = getChampions(ledgerKey(brief));
      if (!champs || Object.keys(champs).length === 0) {
        return { type: 'text', text: `No cross-run champions recorded for "${ledgerKey(brief) || classif}" yet — nothing to compare against.` };
      }
      const v = input.view_id;
      let detail = null, core = null, sat = null, stars = null, dust = null;
      try { detail = await measureSubjectDetail(ctx, v); } catch (e) { /* */ }
      try { core = await measureCoreContrast(ctx, v, classif, brief?.processingProfile?.core_burn); } catch (e) { /* */ }
      try { sat = await checkSaturation(ctx, v); } catch (e) { /* */ }
      try { stars = await checkStarQuality(ctx, v); } catch (e) { /* */ }
      // WI-19: without dust the ifn_visibility BEHIND/AHEAD comparison is meaningless for IFN profiles.
      if (brief?.processingProfile?.ifn) { try { dust = await measureDustCoverage(ctx, v, brief.processingProfile.ifn); } catch (e) { /* */ } }
      const maxP90 = brief?.processingProfile?.saturation?.max_p90 ?? 0.65;
      const cur = scoreVariantDimensions({ detail, core, saturation: sat, stars, dust, maxP90, classification: classif, targetP90: brief?.processingProfile?.look?.target_p90 });
      const rows = [];
      let weakest = null, weakestGap = -Infinity;
      for (const dim of Object.keys(champs)) {
        const champScore = champs[dim].score;
        const c = cur[dim];
        if (typeof c !== 'number' || typeof champScore !== 'number') { rows.push(`  ${dim}: champion=${(champScore ?? 0).toFixed ? champScore.toFixed(4) : champScore} (current not measured)`); continue; }
        const gap = champScore - c;
        const verdict = gap > 0.02 ? 'BEHIND' : (gap < -0.02 ? 'AHEAD' : 'tied');
        rows.push(`  ${dim}: current=${c.toFixed(4)} vs champion=${champScore.toFixed(4)} → ${verdict} (run ${champs[dim].run_id})`);
        if (gap > weakestGap) { weakestGap = gap; weakest = dim; }
      }
      const reco = (weakest && weakestGap > 0.02)
        ? `\nWEAKEST vs champion: ${weakest} (behind by ${weakestGap.toFixed(4)}). Consider: recall_champion("${weakest}") → build a region mask → blend_regions.`
        : `\nCurrent view matches or beats all champions — no graft needed.`;
      return { type: 'text', text: `Champion comparison for "${classif}":\n${rows.join('\n')}${reco}` };
    }
  },

  // --- Artifacts ---
  save_variant: {
    category: 'artifacts',
    definition: {
      name: 'save_variant',
      description: 'Save the current image as a durable variant on disk. Returns a variant_id (e.g. "variant_21") that you MUST use when calling finish. The variant is the source of truth for export — not the live PixInsight view.',
      input_schema: {
        type: 'object',
        properties: {
          view_id: { type: 'string', description: 'View ID to save' },
          params: { type: 'object', description: 'Parameters used to produce this variant' },
          notes: { type: 'string', description: 'Human-readable notes about this variant' },
          stage: { type: 'string', enum: SAVE_VARIANT_STAGES, description: 'Pipeline stage of this variant. Optional; defaults from the current state (compose -> composition, finalize -> final, else branch_unspecified). Only composition/final variants count as tried approaches in the cross-run ledger.' },
          approach: { type: 'array', items: { type: 'string' }, description: 'Short tokens naming the techniques ACTUALLY stacked in this variant, e.g. ["lrgb","hdrmt:5L","inject_l_ifn","lift_dust"] or ["palette:foraxx","hueshift:on","halo_lift:on"]. The FINAL save must list the full stack used.' }
        },
        required: ['view_id']
      }
    },
    handler: async (ctx, store, brief, input, agentName) => {
      const stats = await getStats(ctx, input.view_id);
      const uni = await measureUniformity(ctx, input.view_id);
      const smState = brief?._stateMachine?.state;
      const stage = (input.stage && SAVE_VARIANT_STAGES.includes(input.stage)) ? input.stage
        : (smState === 'compose' ? 'composition' : smState === 'finalize' ? 'final' : 'branch_unspecified');
      const approach = Array.isArray(input.approach) ? input.approach.map(x => String(x).trim().toLowerCase()).filter(Boolean) : undefined;
      // Tonal reading of the saved state: the baseline the auto-checkpoint compares against (withTonalAutoSave).
      const tonal = await isWorkingImage(ctx, brief, input.view_id).catch(() => false) ? await measureTonalState(ctx, brief, input.view_id) : null;
      const result = await store.saveVariant(ctx, agentName, input.view_id, {
        ...input.params,
        notes: input.notes,
        stage,
        ...(approach && approach.length ? { approach: Array.from(new Set(approach)).sort() } : {}),
        state: smState || null,
        classification: brief?.target?.classification || null,
        ...(input.autoCheckpoint ? { autoCheckpoint: input.autoCheckpoint } : {})
      }, { ...stats, uniformity: uni.score, ...(tonal ? { tonal } : {}) });
      // Extract the short variant_id (e.g. "variant_21") from the full artifactId
      const variantId = result.artifactId.split('/').pop();
      return { type: 'text', text: `Variant saved: variant_id="${variantId}" (${result.artifactId})\nUse this variant_id when calling finish. To reload later: load_variant(artifact_id=\"${variantId}\").\nStats: median=${stats.median.toFixed(6)}, uniformity=${uni.score.toFixed(6)}` };
    }
  },

  load_variant: {
    category: 'artifacts',
    definition: {
      name: 'load_variant',
      description: 'Load a previously saved variant back into PixInsight. Accepts a short id ("variant_05") or the full artifact ID (runId/agent/variant_XX). REFUSES if the target view id is already open (never auto-suffixes): pass view_id to load under another name, or replace_existing=true to close the open one first.',
      input_schema: {
        type: 'object',
        properties: {
          artifact_id: { type: 'string', description: 'Short id (variant_05) or full artifact ID (runId/agent/variant_XX)' },
          view_id: { type: 'string', description: 'Optional: view id to give the loaded image (default: the id it was saved under)' },
          replace_existing: { type: 'boolean', description: 'Close an already-open view with the target id first (default false)' }
        },
        required: ['artifact_id']
      }
    },
    handler: async (ctx, store, _brief, input, agentName) => {
      const refused = await windowRefusal(ctx, 'load_variant');
      if (refused) return refused;
      let meta;
      try {
        meta = await store.loadVariant(ctx, input.artifact_id, { agentName, viewId: input.view_id, replaceExisting: !!input.replace_existing });
      } catch (e) {
        if (/^REFUSED|^Variant not found/.test(e.message)) return { type: 'text', text: e.message };
        throw e;
      }
      return { type: 'text', text: `Loaded: ${input.artifact_id} (view: ${meta.loadedViewId || meta.viewId})` + await windowNote(ctx) };
    }
  },

  load_prior_winner: {
    category: 'artifacts',
    definition: {
      name: 'load_prior_winner',
      description: 'Open the FINAL winning composition of a PREVIOUS run into PixInsight (cross-run). Use to A/B against, or graft a region from, a prior result. Returns the loaded view ID.',
      input_schema: {
        type: 'object',
        properties: {
          run_id: { type: 'string', description: 'Run ID of the prior run (e.g. run_2026-06-20_ab12cd34)' },
          view_id: { type: 'string', description: 'Optional ID to rename the loaded view to (default: prior_winner)' }
        },
        required: ['run_id']
      }
    },
    handler: async (ctx, _store, _brief, input) => {
      const { resolveBaseWinner } = await import('../warmstart.mjs');
      let xisfPath, selection;
      try { ({ xisfPath, selection } = resolveBaseWinner(input.run_id)); }
      catch (e) { return { type: 'text', text: `Cannot load prior winner: ${e.message}` }; }
      const r = await ctx.send('open_image', '__internal__', { filePath: xisfPath });
      if (r.status === 'error') return { type: 'text', text: `Failed to open ${xisfPath}: ${r.error?.message}` };
      const loadedId = r.outputs?.id;
      const targetId = input.view_id || 'prior_winner';
      const imgs = await ctx.listImages();
      for (const cm of imgs.filter(i => i.id.includes('crop_mask'))) {
        await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${cm.id}');if(!w.isNull)w.forceClose();`, 'load_prior_winner');
      }
      if (loadedId && loadedId !== targetId) {
        await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${loadedId}');if(!w.isNull)w.mainView.id='${targetId}';`, 'load_prior_winner');
      }
      return { type: 'text', text: `Prior winner loaded as view="${targetId}" (run ${input.run_id}, variant ${selection.variant_id}).` };
    }
  },

  recall_champion: {
    category: 'artifacts',
    definition: {
      name: 'recall_champion',
      description: 'Open the cross-run CHAMPION image (a prior run\'s finished image that scored best on one dimension for this target class: ifn_visibility, core_integrity, color_richness, star_quality, detail). Returns the view ID so you can graft its strong region via blend_regions / star_protected_blend. A champion may have different geometry: align/resample before per-pixel blending.',
      input_schema: {
        type: 'object',
        properties: {
          dimension: { type: 'string', enum: ['ifn_visibility', 'core_integrity', 'color_richness', 'star_quality', 'detail'], description: 'Which quality dimension to recall the best prior image for.' }
        },
        required: ['dimension']
      }
    },
    handler: async (ctx, _store, brief, input) => {
      const classif = ledgerKey(brief) || brief?.target?.classification || '';
      const champs = getChampions(classif);
      const c = champs[input.dimension];
      if (!c) return { type: 'text', text: `No cross-run champion recorded for ${classif || 'unknown'}/${input.dimension} yet. Process this dimension from scratch.` };
      if (!fs.existsSync(c.xisfPath)) return { type: 'text', text: `Champion XISF missing on disk: ${c.xisfPath} (run ${c.run_id} likely pruned). Process from scratch.` };
      const refusedChamp = await windowRefusal(ctx, 'recall_champion');
      if (refusedChamp) return refusedChamp;
      const r = await ctx.send('open_image', '__internal__', { filePath: c.xisfPath });
      if (r.status === 'error') return { type: 'text', text: `Failed to open champion: ${r.error?.message}` };
      const imgs = await ctx.listImages();
      for (const cm of imgs.filter(i => i.id.includes('crop_mask'))) {
        await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${cm.id}');if(!w.isNull)w.forceClose();`, 'recall_champion');
      }
      const loadedId = r.outputs?.id;
      const champId = `champ_${input.dimension}`;
      if (loadedId && loadedId !== champId) {
        await pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${loadedId}');if(!w.isNull)w.mainView.id='${champId}';`, 'recall_champion');
      }
      return { type: 'text', text: `Champion opened: view="${champId}" dimension=${input.dimension} score=${(c.score ?? 0).toFixed(4)} from run ${c.run_id} (${c.variant_id}). Graft its strong region into your composition; align/resample first if geometry differs.` + await windowNote(ctx) };
    }
  },

  list_variants: {
    category: 'artifacts',
    definition: {
      name: 'list_variants',
      description: 'List all saved variants for the current agent.',
      input_schema: { type: 'object', properties: {} }
    },
    handler: async (_ctx, store, _brief, _input, agentName) => {
      const variants = store.listVariants(agentName);
      const summary = variants.map(v =>
        `${v.variantId}: median=${v.metrics?.median?.toFixed(6) || '?'}, uniformity=${v.metrics?.uniformity?.toFixed(6) || '?'}` +
        (v.gates ? ` | gates=${v.gates.pass ? 'PASS' : 'FAIL'} (${v.gates.failures}f/${v.gates.warnings}w${v.gates.failedGates?.length ? ': ' + v.gates.failedGates.join(',') : ''})` : '')
      ).join('\n');
      return { type: 'text', text: summary || 'No variants saved yet.' };
    }
  },

  // --- Memory ---
  recall_memory: {
    category: 'memory',
    definition: {
      name: 'recall_memory',
      description: 'Read hierarchical memory from previous runs. Returns knowledge at 5 levels: universal rules, trait-level strategies (e.g. core_halo masking), type-level defaults (e.g. galaxy_spiral LHE), data-class parameters, and target-specific overrides. ALWAYS call this at the start.',
      input_schema: { type: 'object', properties: {} }
    },
    handler: async (_ctx, _store, brief, _input, agentName) => {
      // Try hierarchical memory first
      try {
        const { recallForBrief } = await import('../../memory/hierarchical-memory.mjs');
        const result = recallForBrief(brief);
        const total = result.universal.length + result.trait.length + result.type.length +
          result.data_class.length + result.target.length;
        if (total > 0) {
          return { type: 'text', text: `## Hierarchical Memory (${total} entries across 5 levels)\n\n${result.summary}` };
        }
      } catch (e) {
        // Fall through to legacy
      }
      // Fallback: legacy flat memory
      const memDir = path.join(os.homedir(), '.pixinsight-mcp', 'agent-memory');
      const memFile = path.join(memDir, `${agentName}.json`);
      if (!fs.existsSync(memFile)) return { type: 'text', text: 'No memories yet. This is your first run.' };
      const entries = JSON.parse(fs.readFileSync(memFile, 'utf-8'));
      const summary = entries.map(e => `[${e.date || e.timestamp?.slice(0,10)}] **${e.title}**: ${e.content}`).join('\n\n');
      return { type: 'text', text: `## Legacy memories (${entries.length} entries)\n\n${summary}` };
    }
  },

  save_memory: {
    category: 'memory',
    definition: {
      name: 'save_memory',
      description: 'Save a lesson to hierarchical memory at a level: "universal", "trait" (e.g. core_halo), "type" (target classification), "data_class" or "target". Include the param name and value for quantitative lessons so the optimizer can track and promote them.',
      input_schema: {
        type: 'object',
        properties: {
          level: { type: 'string', enum: ['universal', 'trait', 'type', 'data_class', 'target'], description: 'Memory hierarchy level' },
          key: { type: 'string', description: 'Scope key: trait name, classification, data class, or target name. Ignored for universal.' },
          title: { type: 'string', description: 'Short title' },
          content: { type: 'string', description: 'Detailed lesson' },
          param: { type: 'string', description: 'Parameter name if this is a quantitative memory (e.g. "lhe_large_amount")' },
          value: { description: 'Parameter value (e.g. 0.35)' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Additional tags' }
        },
        required: ['title', 'content']
      }
    },
    handler: async (_ctx, _store, brief, input, agentName) => {
      try {
        const { saveEntry } = await import('../../memory/hierarchical-memory.mjs');
        const level = input.level || 'target';
        const key = input.key || brief?.target?.name || agentName;
        const entry = saveEntry(level, key, {
          title: input.title,
          content: input.content,
          param: input.param,
          value: input.value,
          tags: input.tags || [],
          classification: brief?.target?.classification,
        }, brief);
        return { type: 'text', text: `Memory saved at ${level} level (key: ${key}): "${input.title}"` };
      } catch (e) {
        // Fallback: legacy save
        const memDir = path.join(os.homedir(), '.pixinsight-mcp', 'agent-memory');
        fs.mkdirSync(memDir, { recursive: true });
        const memFile = path.join(memDir, `${agentName}.json`);
        let entries = [];
        if (fs.existsSync(memFile)) entries = JSON.parse(fs.readFileSync(memFile, 'utf-8'));
        entries.push({ title: input.title, content: input.content, tags: input.tags || [], timestamp: new Date().toISOString() });
        fs.writeFileSync(memFile, JSON.stringify(entries, null, 2));
        return { type: 'text', text: `Memory saved (legacy): "${input.title}"` };
      }
    }
  },

  // --- Control ---
  begin_composition: {
    category: 'control',
    definition: {
      name: 'begin_composition',
      description: 'Declare that candidate generation is done and move from generate_candidates to compose. Needed for runs with no star blend / LRGB step (e.g. starless SHO). Requires at least 2 saved variants. lrgb_combine and star_protected_blend also advance to compose.',
      input_schema: {
        type: 'object',
        properties: { note: { type: 'string', description: 'Optional: why generation is complete' } }
      }
    },
    handler: async (ctx, store, brief, input, agentName) => {
      const sm = brief?._stateMachine;
      if (!sm) return { type: 'text', text: 'begin_composition: no state machine active; nothing to do.' };
      const line = () => { const b = sm.getBudgetStatus(); return `[State: ${sm.state} | turns ${b.turnsRemaining}/${b.maxTurns} remaining]`; };
      if (sm.state === 'compose') return { type: 'text', text: `Already in compose. ${line()}` };
      if (sm.state !== 'generate_candidates') {
        return { type: 'text', text: `begin_composition is only meaningful from generate_candidates (current state: ${sm.state}). ${line()}` };
      }
      let n = 0;
      try { n = store ? store.listVariants(agentName).length : 0; } catch (e) { n = 0; }
      if (n < 2) {
        return { type: 'text', text: `Save at least 2 candidates first (save_variant): ${n} saved. ${line()}` };
      }
      sm.transitionTo('compose');
      return { type: 'text', text: `Entered compose with ${n} saved variants. ${line()}` };
    }
  },
  finish: {
    category: 'control',
    definition: {
      name: 'finish',
      description: 'Signal that you are done processing. You MUST provide a variant_id from a previous save_variant call — this is the durable artifact that will be exported. The variant must exist on disk. Quality gates run automatically on the view_id — if any FAIL, finish is REJECTED. Save your final image as a variant BEFORE calling finish.',
      input_schema: {
        type: 'object',
        properties: {
          variant_id: { type: 'string', description: 'REQUIRED: variant_id from save_variant (e.g. "variant_21"). This is the artifact that will be exported.' },
          view_id: { type: 'string', description: 'View ID for quality gate checks (must still be open in PixInsight). If omitted, uses the view from the variant metadata.' },
          rationale: { type: 'string', description: 'Explain why this is your best result and what trade-offs you made' },
          params_summary: { type: 'object', description: 'Key parameters used in the winning approach' },
          remaining_flaws: { type: 'array', items: { type: 'string' }, description: 'Known remaining flaws of the chosen image (critic flaws, your own preview vetoes, gate warnings). Persisted in final-selection.json and printed first in the run wrap-up. A warning is returned when absent. The rationale should start with "KNOWN FLAWS:".' }
        },
        required: ['variant_id', 'rationale']
      }
    },
    handler: async (ctx, store, brief, input, agentName) => {
      // === VARIANT VALIDATION ===
      // The variant_id is the source of truth for export.
      const variantId = input.variant_id;
      let variantMeta = null;

      if (variantId && store) {
        variantMeta = store.getVariantById(agentName, variantId);
        if (!variantMeta) {
          return {
            type: 'text',
            text: `FINISH REJECTED: variant_id="${variantId}" not found on disk. ` +
              `Call save_variant first to save your final image, then use the returned variant_id.`
          };
        }
        // Verify the XISF file actually exists
        if (!fs.existsSync(variantMeta.xisfPath)) {
          return {
            type: 'text',
            text: `FINISH REJECTED: variant_id="${variantId}" metadata exists but XISF file is missing at ${variantMeta.xisfPath}. ` +
              `Re-save the variant with save_variant.`
          };
        }
      }

      // Resolve view_id for quality gate checks
      // Prefer explicit view_id, fall back to the variant's source view
      const viewId = input.view_id || variantMeta?.viewId;
      if (!viewId) {
        return {
          type: 'text',
          text: `FINISH REJECTED: no view_id provided and variant has no source viewId. ` +
            `Provide view_id for quality gate checks.`
        };
      }

      if (starsLeftOut(brief, variantMeta, viewId) && !brief._askedForStars) {
        brief._askedForStars = true;
        return { type: 'text', text: `FINISH REJECTED: its stars are not in it. Put them back: check_star_layer_integrity(view_id="stars"), star_protected_blend(target_id="${viewId}", stars_id="stars"), save_variant, then finish that version. ` +
          'Only if the user asked for a picture without stars, or you put them in another way: call finish again as it is.' };
      }

      const gateRun = await evaluateFinishGates(ctx, store, brief, viewId, agentName, { mode: 'run', variantId, finishCall: true });
      const { failures, warnings, stats, metrics: gm } = gateRun;
      const { refused, broken } = finishVerdict(brief, gateRun), brokenGates = broken.length ? [...new Set((gateRun.failedGates || []).map(g => g.gate))] : [];
      const gatesTrailer = `\n[GATES: ${failures.length ? 'FAIL' : 'PASS'}] ${failures.length} failures / ${warnings.length} warnings`;

      if (refused.length > 0) {
        return {
          type: 'text',
          text: `FINISH REJECTED — Quality gates failed:\n${failures.map(f => '  - ' + f).join('\n')}\n\n` +
            `You MUST fix these issues before calling finish again.\n` +
            `You remain in compose: masks (create_luminance_mask/apply_mask/mask_ops), multi_scale_enhance, shell_detail_enhance, run_hdrmt, inject_l_ifn/lift_dust, restore_from_clone are available \u2014 fix upstream, do not clamp harder.\n` +
            `Verify with: ${verifyToolsForGates(gateRun.failedGates)}.\n` +
            `Image stats: median=${stats.median.toFixed(6)}, max=${(stats.max ?? 0).toFixed(4)}` + gatesTrailer +
            `\n\nGATES_JSON: ${JSON.stringify({ viewId, failedGates: gateRun.failedGates })}`
        };
      }

      // === WRITE FINAL SELECTION RECORD ===
      // This is the source of truth for export — artifact-based, not view-name-based.
      const remainingFlaws = Array.isArray(input.remaining_flaws) ? input.remaining_flaws.map(String) : null;
      if (!remainingFlaws) warnings.push('remaining_flaws not provided: pass the known remaining flaws (critic flaws, preview vetoes, gate warnings) so the run wrap-up can print them first.');
      if (variantMeta && store) {
        const seq = brief?._budget?.turnsUsed || 0;
        store.writeFinalSelection({
          variant_id: variantId,
          variant_path: variantMeta.xisfPath,
          agent: agentName,
          notes: variantMeta.params?.notes || input.rationale?.slice(0, 200) || '',
          finish_seq: seq,
          view_id: viewId, // for reference only — NOT used for export
          params_summary: input.params_summary || undefined,
          // WI-09: critical-summary inputs (flaws first in the wrap-up)
          gates: { passed: !broken.length, ...(broken.length ? { broken: brokenGates } : {}), nearest: nearestGateMargins(gm, brief), metrics: summarizeGateMetrics(gm) },
          critic: gateRun.report?.critic || null,
          reference: gateRun.report?.reference || null,
          warnings: [...broken, ...warnings],
          remaining_flaws: remainingFlaws || [],
          rationale_known_flaws_first: /^\s*KNOWN FLAWS:/i.test(input.rationale || ''),
        });
        process.stderr.write(`[finish] Committed final selection: ${variantId} → ${variantMeta.xisfPath}\n`);

        // WI-19: persist params_summary into the winner variant's metadata.params, and one
        // hierarchical-memory entry per numeric key (tagged auto/finish_params — NOT winning_param:
        // a passing finish is not user approval).
        if (input.params_summary && typeof input.params_summary === 'object') {
          try {
            const metaPath = path.join(store.agentDir(agentName), variantId, 'metadata.json');
            const md = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
            md.params = { ...(md.params || {}), params_summary: input.params_summary };
            fs.writeFileSync(metaPath, JSON.stringify(md, null, 2));
          } catch (e) { /* non-fatal */ }
          try {
            const { saveEntry } = await import('../../memory/hierarchical-memory.mjs');
            const cls = brief?.target?.classification || 'unknown';
            for (const [k, val] of Object.entries(input.params_summary)) {
              if (typeof val !== 'number' || !isFinite(val)) continue;
              saveEntry('target', brief?.target?.name || cls, { title: `finish param ${k}`, content: `${k}=${val} (run ${store.runId}, ${variantId}; passing finish, not user-approved)`, param: k, value: val, tags: ['auto', 'finish_params', cls] }, brief);
            }
          } catch (e) { /* non-fatal */ }
        }

        // B3a: record the promoted winner as a cross-run per-dimension champion.
        try {
          const classif = brief?.target?.classification || '';
          const maxP90 = brief?.processingProfile?.saturation?.max_p90 ?? 0.65;
          const raw = { detail: gm.detail, core: gm.core, saturation: gm.saturation, stars: gm.stars, dust: gm.dust };
          const dimScores = scoreVariantDimensions({ ...raw, maxP90, classification: classif, targetP90: brief?.processingProfile?.look?.target_p90 });
          recordChampions(ledgerKey(brief) || classif, store, { [variantId]: { dimensionScores: dimScores, xisfPath: variantMeta.xisfPath, rawMetrics: raw } });
        } catch (e) { /* non-fatal */ }
      }

      const finalStats = await getStats(ctx, viewId);
      const warnText = warnings.length > 0 ? `\nWarnings:\n${warnings.map(w => '  - ' + w).join('\n')}` : '';
      return {
        type: 'text',
        text: `${broken.length ? `Finished. The user judges this picture; limits it breaks:\n${broken.map(b => `  - ${b}`).join('\n')}\n` : 'Finished (quality gates PASSED). '}Final artifact: ${variantId} (${variantMeta?.xisfPath || 'N/A'})\n` +
          `Stats: median=${finalStats.median.toFixed(6)}, max=${(finalStats.max ?? 0).toFixed(4)}${warnText}\n` +
          `Rationale: ${input.rationale}` + gatesTrailer
      };
    }
  },

  // --- Scoring (critics only) ---
  submit_scores: {
    category: 'scoring',
    hidden: true, visibleTo: ['aesthetic_critic','technical_critic'],
    definition: {
      name: 'submit_scores',
      description: 'Submit your quality assessment scores. Score each dimension 0-100. artifact_penalty: 0=clean, 100=severe artifacts.',
      input_schema: {
        type: 'object',
        properties: {
          detail_credibility: { type: 'number', description: 'Noise-free detail quality (0-100)' },
          background_quality: { type: 'number', description: 'Background smoothness and uniformity (0-100)' },
          color_naturalness: { type: 'number', description: 'Channel balance and color accuracy (0-100)' },
          star_integrity: { type: 'number', description: 'Star shape and rendering quality (0-100)' },
          tonal_balance: { type: 'number', description: 'Dynamic range utilization (0-100)' },
          subject_separation: { type: 'number', description: 'Subject vs background contrast (0-100)' },
          artifact_penalty: { type: 'number', description: 'Artifact severity (0=clean, 100=severe)' },
          aesthetic_coherence: { type: 'number', description: 'Overall visual harmony (0-100)' },
          verdict: { type: 'string', enum: ['accept', 'reject'], description: 'Accept or reject the image' },
          feedback: { type: 'string', description: 'Specific feedback for the doer agent (especially if rejecting)' }
        },
        required: ['detail_credibility', 'background_quality', 'color_naturalness', 'star_integrity',
          'tonal_balance', 'subject_separation', 'artifact_penalty', 'aesthetic_coherence', 'verdict']
      }
    },
    handler: async (_ctx, _store, _brief, input) => {
      // The orchestrator reads this from the finish result
      return { type: 'text', text: `Scores submitted. Verdict: ${input.verdict}` };
    }
  },
};
