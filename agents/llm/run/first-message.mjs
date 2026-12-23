// The main agent's first message: what preparation made, what was measured, what to do first.
import { measureUniformity } from '../../ops/stats.mjs';
import { getChampions, extractLedgerGuidance, ledgerKey } from '../../ledger.mjs';
import { steerRules } from '../steer-agent.mjs';

export async function firstMessage({ ctx, brief, opts, prepResult, baseSelection }) {
  const inventoryText = (() => {
    const v = prepResult.inventory; if (!v) return '';
    const z = v.zones;
    return `\n### Signal inventory (prep, deepest starless channel \`${v.view}\`, hard-stretched preview attached)\n- ${v.text}\n- Zones (px from the subject centre): core ${z.core[0]}-${z.core[1]}, disc ${z.disc[0]}-${z.disc[1]}, outer ${z.outer[0]}-${z.outer[1]}, sky ${z.sky[0]}-${z.sky[1]}.\n- The finish gates measure these same zones: what the data holds in the OUTER zone must read above the sky, and the core/disc contrast must not collapse relative to prep (lift the outer zone through a mask; never lift the whole disc).\n`;
  })();
  const baselineDetailText = (() => {
    const b = prepResult.baselineDetail;
    if (!b) return '';
    const fx = (v) => (typeof v === 'number' ? v.toExponential(3) : 'n/a');
    const maxGain = brief?.processingProfile?.detail?.max_gain;
    return `\n### Detail baseline (prep, before your processing):\n- RGB: detailCredible=${fx(b.rgb?.credible)} detailWeber=${fx(b.rgb?.weber)}${b.l ? `\n- L: detailCredible=${fx(b.l.credible)} detailWeber=${fx(b.l.weber)}` : ''}\n- Reference for gain = ${b.l ? 'max(RGB, L)' : 'RGB'}; detailCredible should rise modestly (profile detail.max_gain${maxGain != null ? ` = x${maxGain}, ADVISORY` : ' not set'}); detailRaw/detailCredible must stay < 2.5.\n`;
  })();
  // Build initial message with prep results + diagnostic views
  const viewsList = Object.entries(prepResult.views)
    .map(([k, v]) => {
      const med = prepResult.stats[k]?.median;
      const medStr = typeof med !== 'number' ? 'N/A' : (Math.abs(med) < 1e-3 ? med.toExponential(2) : med.toFixed(4));
      return `- **${k}**: \`${v}\` (median=${medStr})`;
    })
    .join('\n');

  // WI-09: L uniformity (route 5 of the L incorporation decision) and the applied prep recipe from the profile.
  let lUniformityLine = '';
  if (prepResult.views.l) {
    try { lUniformityLine = `- Background uniformity (L): ${(await measureUniformity(ctx, prepResult.views.l)).score.toFixed(6)} (> 0.02 means inject_luminance at a low weight, never RGB-only)\n`; } catch (e) { /* non-fatal */ }
  }
  const appliedBlock = (() => {
    const ap = Array.isArray(prepResult.applied) ? prepResult.applied : [];
    if (!ap.length) return '';
    const lines = ap.map(a => `- ${a.step} on \`${a.view}\`: ${JSON.stringify(a.params)}`);
    return `\n### Prep recipe already applied (do not repeat)\n${lines.join('\n')}\n`;
  })();
  const prepRecipe = (() => {
    const p = brief.processingProfile || {};
    const nxt = p.tools?.NXT;
    return `### Prep recipe applied (from the processing profile)\n- Stretch: target_median=${p.stretch?.target_median ?? 'n/a'}, headroom=${p.stretch?.headroom ?? 'n/a'}; linear NXT ${nxt?.denoise_linear ?? 'n/a'}, post-stretch NXT ${nxt?.denoise_post_stretch ?? 'n/a'}; SXT applied on linear data (stars delivered LINEAR).\n${appliedBlock}`;
  })();
  const tournamentNote = (() => {
    const t = brief._tournament; if (!t?.winner) return '';
    const w = t.candidates[t.winner];
    return `\n### Recipe tournament (prep)\n- Ranking ${t.ranking.join(' > ')}; the working image holds the ${t.winner} stretch with post-stretch NXT, stars NOT blended.${t.failed?.length ? ` Skipped: ${t.failed.map(f => `${f.recipe} (${f.error})`).join('; ')}.` : ''}\n- The finish check's baseline is prep's quick finish of ${t.winner} (stars blended, nothing else): \`${w.quickXisf}\`, rendered at ${w.overview}.\n`;
  })();
  const dustNote = brief.processingProfile?.ifn
    ? '\n### Dust gate\nFinish Gate 3e will reject greyed/crushed dust — Branch B must run inject_l_ifn + lift_dust and verify with measure_dust_coverage.\n'
    : '';
  const clippedCoreNote = brief.sensorClippedCore
    ? `\n### Sensor-clipped core (data limit)\nThe linear core is saturated in the subs (${brief.sensorClippedCore.largestBlobPx} px plateau at [${(brief.sensorClippedCore.bbox || []).join(',')}]). Its internal structure is NOT in the data, so the finish core relContrast check is ADVISORY for this run: do not spend turns chasing relC. The white-burn, desaturated-core and cooked-core gates still block: keep the core coloured and not blown.\n`
    : '';
  const hdrCoreNote = brief.hdrMergedCore && !brief.sensorClippedCore
    ? `\n### HDR-merged core\nThe RGB master is an HDR merge (short-exposure core: ${brief.hdrMergedCore.short || 'files.RGBShort'}), stretched with an arcsinh curve: the core is unclipped and structured but smooth at pixel scale, so the finish core relContrast check is ADVISORY for this run: do not spend turns chasing relC. The white-burn, desaturated-core and cooked-core gates still block: keep the core coloured and not blown.\n`
    : '';
  return `## DETERMINISTIC PREP COMPLETE — it has been done for you.

${prepRecipe}${tournamentNote}${clippedCoreNote}${hdrCoreNote}
### Working assets ready in PixInsight:
${viewsList}

### Current RGB stats:
- Median: ${prepResult.stats.rgb?.median?.toFixed(6) || 'N/A'}
- Max: ${(prepResult.stats.rgb?.max || 0).toFixed(4)}
- Background uniformity: ${(await measureUniformity(ctx, prepResult.views.rgb)).score.toFixed(6)}

${baselineDetailText}${inventoryText}
${prepResult.views.l ? `### Current L stats:
- Median: ${prepResult.stats.l?.median?.toFixed(6) || 'N/A'}
- Max: ${(prepResult.stats.l?.max || 0).toFixed(4)}
${lUniformityLine}- L is STARLESS, stretched from processing profile targets
` : ''}

${prepResult.narrowband ? `### NARROWBAND ${prepResult.narrowband.workflow} — mono channels (stretched, starless, unlinked):
- SII: \`${prepResult.views.s || 'n/a'}\` | Ha: \`${prepResult.views.ha}\` | OIII: \`${prepResult.views.o}\`
- Initial palette in \`${prepResult.views.rgb}\`: ${prepResult.narrowband.palette} (gains S=${prepResult.narrowband.gains?.s?.toFixed?.(2)} O=${prepResult.narrowband.gains?.o?.toFixed?.(2)})
- Initial palette balance: ${prepResult.narrowband.initialBalance}
- Gradient: ${JSON.stringify(prepResult.narrowband.gradient)}
${prepResult.narrowband.prepParams ? `- Prep applied: NXT linear ${JSON.stringify(prepResult.narrowband.prepParams.nxtLinear)}, NXT post-stretch ${JSON.stringify(prepResult.narrowband.prepParams.nxtPost)}, stretch target ${prepResult.narrowband.prepParams.stretchTarget}, hueShift ${JSON.stringify(prepResult.narrowband.prepParams.hueShift)}, scnr ${JSON.stringify(prepResult.narrowband.prepParams.scnr)}, hGain ${prepResult.narrowband.prepParams.hGain}${prepResult.narrowband.cacheHit ? ' (channels restored from NB cache)' : ''}
- Any NXT you apply is ON TOP of the prep's post-NXT above — lower it, or rebracket the channel from its linear starless snapshot with \`reload_narrowband_channel\` (channel S/H/O, nxt_post, stretch_target) if grain or smoothing looks wrong.
` : ''}${prepResult.narrowband.warmStart ? '- WARM START: FILTER_S/Ha/O re-opened from the base run prep; `rgb` is the base winner.\n' : ''}${brief.dataDescription?.starless ? '' : `- Linear NB star layers on disk (not open): ${Object.values(prepResult.narrowband.starLayers || {}).join(', ')}\n`}${brief.dataDescription?.starless ? '- **STARLESS deliverable** — do not blend stars, do not crop/resample.' : ''}` : (prepResult.views.ha ? `### Ha available: \`${prepResult.views.ha}\` (stretched, starless)` : '')}
${prepResult.views.stars ? `### Stars available: \`${prepResult.views.stars}\` (LINEAR, median=${(prepResult.stats.stars?.median ?? 0).toExponential(2)} — call stretch_stars, then check_star_layer_integrity, BEFORE any curves/rolloff/blend; stretch_stars refuses non-linear input so it is always safe to call first)` : ''}

### Diagnostic views saved on disk (RGB: overview / center_crop / corner_crop / bg_stretch; L in diagnostics/prep_l) — paths are listed at the end of this message. Read the overview and corner crop before branching (corner crop = coma/gradient check).
${dustNote}
### Cross-Run Promotion Ledger (what wins vs what never wins for this target class)
${(() => { try { return extractLedgerGuidance(ledgerKey(brief)); } catch (e) { return 'LEDGER: unavailable.'; } })()}
${(() => {
  try {
    const champs = getChampions(ledgerKey(brief));
    const dims = Object.keys(champs);
    if (!dims.length) return '';
    return `\n### Cross-Run Champions Available\nPrior runs of this target class produced best-of-breed images on: ${dims.map(d => `${d} (score ${(champs[d].score ?? 0).toFixed(3)})`).join(', ')}.\nUse recall_champion(<dimension>) to open one and graft its strong region (via blend_regions / star_protected_blend) for any dimension your current best is weak on.\n`;
  } catch (e) { return ''; }
})()}

${brief.target.classification.includes('emission') ? `
### TARGET-CLASS TOOL POLICY — READ THIS FIRST
**This is an emission nebula. The Branch A detail tool is \`shell_detail_enhance\`.**
\`multi_scale_enhance\` is BLOCKED for this target class — it will refuse with an error.
Reason: LHE amplifies brightness in bright shells, forcing clamping that destroys texture.
\`shell_detail_enhance\` enhances texture without increasing peak brightness.
Use \`create_adaptive_zone_masks\` for zone-based processing.
Use \`check_highlight_texture\` with reference checkpoints to verify texture preservation.
` : ''}
${opts.baseRun ? `## WARM-START — TOUCH-UP MODE.
The view \`rgb\` is a FINISHED, exported composition from a previous run (variant ${baseSelection?.variant_id}). You are NOT processing from scratch.
Previous selection notes: ${baseSelection?.notes ? JSON.stringify(baseSelection.notes) : 'none'}

### Touch-up request
${opts.intent ? opts.intent : 'No explicit instruction — make a conservative, single targeted improvement only.'}

${opts.steerOut ? steerRules({ starlessDeliverable: !!brief.dataDescription?.starless }) : `RULES:
- Apply ONLY targeted, minimal touch-ups that serve the request. Do NOT re-stretch, re-combine, or rebuild from linear.
- Preserve existing tonal balance, star treatment, and color unless the request explicitly targets them.
- Measure first (get_stats / measure_* on \`rgb\`), make the smallest change that satisfies the intent, then save_variant and finish.
- Quality gates still apply — do not regress core contrast, noise, saturation, or star quality.`}
## Begin directly: measure \`rgb\`, then apply the touch-up.`
  : `## Intake and prep are done. Begin with the branch generation mission.
## Call recall_memory first, then start generating bracketed candidate sets.`}`;
}
