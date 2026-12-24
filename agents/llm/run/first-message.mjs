// The main agent's first message: what preparation made, what was measured, what to do first.
import { measureUniformity } from '../../ops/stats.mjs';
import { measureBackgroundFloor } from '../../ops/index.mjs';
import { getChampions, extractLedgerGuidance, ledgerKey } from '../../ledger.mjs';
import { isTournament } from '../gate-contract.mjs';

const MEASURE = { uniformity: measureUniformity, sky: measureBackgroundFloor };
const num = (v, digits) => (typeof v !== 'number' || !Number.isFinite(v) ? null : v !== 0 && Math.abs(v) < 1e-3 ? v.toExponential(2) : v.toFixed(digits));

const get = async f => { try { return await f(); } catch { return null; } };   // a missing number is left out, the run goes on

const VIEWS = {
  rgb: 'your picture, stretched, without stars', l: 'L, stretched, without stars', ha: 'Ha, stretched, without stars', s: 'SII, stretched, without stars', o: 'OIII, stretched, without stars',
  stars: 'the star layer, still linear: `stretch_stars` comes first', stretch: 'the untouched stretch, before the fixed steps: copy it to do one of them differently',
};

/** In a tournament the instructions say what to do; this message only says what is there and what was measured. */
async function tournamentMessage({ ctx, brief, prepResult, measure }) {
  const { views, stats, inventory: inv, baselineDetail: detail, narrowband: nb } = prepResult, t = brief._tournament?.winner ? brief._tournament : null;
  const sky = num((await get(() => measure.sky(ctx, views.rgb)))?.bgLevel, 4), flat = num((await get(() => measure.uniformity(ctx, views.rgb)))?.score, 4);
  const line = (name, text) => (text ? `- ${name}: ${text}` : null), join = parts => parts.filter(Boolean).join(', ');
  const section = (title, lines) => { const l = lines.filter(Boolean); return l.length ? `## ${title}\n\n${l.join('\n')}` : null; };
  const won = t?.candidates[t.winner], B = t?.pictureB, variant = won?.applied?.variant;
  const nxt = nb?.prepParams?.nxtPost, gains = nb ? join(['s', 'o'].map(k => num(nb.gains?.[k], 2) && `${k === 's' ? 'SII' : 'OIII'} x${num(nb.gains[k], 2)}`)) : '';
  return [
    'Preparation is done.',
    section('Open in PixInsight', Object.entries(views).filter(([, id]) => id).map(([k, id]) => `- \`${id}\`: ${k === 'rgb' && B ? 'your picture: B without its stars, stretched' : VIEWS[k] || k}${num(stats?.[k]?.median, 4) ? ` (median ${num(stats[k].median, 4)})` : ''}`)),
    section('Measured on your picture', [
      line('Sky level', sky), line('Brightest value', num(stats?.rgb?.max, 3)), line('Unevenness of the background', flat),
      line('Detail', detail && join([num(detail.rgb?.credible, 4) && `${num(detail.rgb.credible, 4)} in colour`, num(detail.l?.credible, 4) && `${num(detail.l.credible, 4)} in L`])),
      line('What the data hold', inv?.text),
      line('Zones, in px from the centre of the object', inv?.zones && ['core', 'disc', 'outer', 'sky'].filter(z => inv.zones[z]).map(z => `${z} ${inv.zones[z][0]}-${inv.zones[z][1]}`).join(', ')),
    ]),
    t && section('The contest of stretches', [
      line('Order', t.ranking.join(' > ')), line('Your picture holds', `${t.winner}${variant ? ` (${variant})` : ''}, with a first noise reduction${B ? ' and the fixed steps' : ''}`), line('Did not run', (t.failed || []).map(f => `${f.recipe} (${f.error})`).join('; ')),
      B && line('Picture B, what `compare_with: "baseline"` means', join([B.how, `the whole \`${B.overview}\``, `its centre at 1:1 \`${B.crop}\``, `file \`${B.xisf}\``])),
      !B && line('Quick finish of this stretch, what `compare_with: "baseline"` means', join([won.quickXisf && `\`${won.quickXisf}\``, won.overview && `picture ${won.overview}`])),
    ]),
    nb && section(`${nb.workflow} channels`, [
      line('Palette your picture was made with', join([nb.palette, gains && `gains ${gains}`])), line('Its colours', nb.initialBalance),
      line('Noise reduction already in the channels', nxt && JSON.stringify(nxt)),
      line('A channel that looks too grainy or too smooth', '`reload_narrowband_channel` makes it again from its linear master'),
    ]),
    section('Already done, not to be repeated', (prepResult.applied || []).filter(a => a.step !== 'Recipe tournament').map(a => `- ${a.step} on \`${a.view}\`: ${JSON.stringify(a.params)}`)),
    `${t?.pictureB ? 'Listed at the end of this message: finished B (the whole and its centre at 1:1), then pictures of your view' : 'Pictures of this state are listed at the end of this message'}: the whole field, the centre, a corner, and the background stretched hard. Look at the first two before you begin.`,
  ].filter(Boolean).join('\n\n');
}

/** A finished picture to change: what is open and what it measures. The user's request is in the instructions (prompts/touch-up-agent.mjs). */
async function touchUpMessage({ ctx, brief, prepResult, baseSelection: from, measure }) {
  const { views, stats, inventory: inv } = prepResult, noStars = !!brief.dataDescription?.starless, work = views.starless || views.rgb;
  const what = { rgb: `the picture you begin with${noStars ? '' : ', with its stars'}`, starless: 'the same without its stars', stars: noStars ? 'what was taken out of it: not needed here' : 'its star layer, already stretched' };
  const line = (name, text) => (text ? `- ${name}: ${text}` : null), section = (title, lines) => { const l = lines.filter(Boolean); return l.length ? `## ${title}\n\n${l.join('\n')}` : null; };
  const channel = { l: 'L', ha: 'Ha', s: 'SII', o: 'OIII' };
  return [
    'The picture is open.',
    section('Open in PixInsight', Object.entries(views).filter(([, id]) => id).map(([k, id]) => `- \`${id}\`: ${what[k] || (channel[k] ? `${channel[k]}, stretched, without stars` : k)}`)),
    section('Measured', [
      line('Median of `rgb`', num(stats?.rgb?.median, 4)), line('Brightest value of `rgb`', num(stats?.rgb?.max, 3)), line(`Sky level of \`${work}\``, num((await get(() => measure.sky(ctx, work)))?.bgLevel, 4)),
      line(`Unevenness of the background of \`${work}\``, num((await get(() => measure.uniformity(ctx, work)))?.score, 4)), line('What the data hold', inv?.text),
    ]),
    section('Where it comes from', [line('File', from?.variant_path && `\`${from.variant_path}\``), line('What the agent that made it wrote', from?.notes && (typeof from.notes === 'string' ? from.notes : JSON.stringify(from.notes)))]),
    `Pictures of \`rgb\` are listed at the end of this message: the whole field, the centre, a corner, and the background stretched hard${inv?.preview?.length ? '; after them the raw data, stretched hard, to show what lies in them' : ''}.`,
  ].filter(Boolean).join('\n\n');
}

export async function firstMessage({ ctx, brief, prepResult, baseSelection, measure = MEASURE }) {
  if (brief.warmStart) return touchUpMessage({ ctx, brief, prepResult, baseSelection, measure });
  if (isTournament(brief)) return tournamentMessage({ ctx, brief, prepResult, measure });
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
    try { lUniformityLine = `- Background uniformity (L): ${(await measure.uniformity(ctx, prepResult.views.l)).score.toFixed(6)} (> 0.02 means inject_luminance at a low weight, never RGB-only)\n`; } catch (e) { /* non-fatal */ }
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
- Background uniformity: ${(await measure.uniformity(ctx, prepResult.views.rgb)).score.toFixed(6)}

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
` : ''}${brief.dataDescription?.starless ? '' : `- Linear NB star layers on disk (not open): ${Object.values(prepResult.narrowband.starLayers || {}).join(', ')}\n`}${brief.dataDescription?.starless ? '- **STARLESS deliverable** — do not blend stars, do not crop/resample.' : ''}` : (prepResult.views.ha ? `### Ha available: \`${prepResult.views.ha}\` (stretched, starless)` : '')}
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
## Intake and prep are done. Begin with the branch generation mission.
## Call recall_memory first, then start generating bracketed candidate sets.`;
}
