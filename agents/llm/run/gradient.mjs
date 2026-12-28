// Phase 1.5: the background gradient of the linear images, before colour calibration: from the cache, else edge bands by
// GraXpert and the gradient agent (without AI: a plain correction; for a galaxy GraXpert when it levels the sky better).
// A wide field of the Milky Way has no empty sky to look for; there the Gaia catalogue tells the skyglow (agents/ops/starlight.mjs).
import fs from 'fs';
import path from 'path';
import { getStats, measureLumTilt } from '../../ops/stats.mjs';
import { graxpertAvailable, runGraxpertBge } from '../../ops/graxpert.mjs';
import { autoEdgeGraxpert, EDGE_BAND_PCT } from '../../ops/edge-bands.mjs';
import { cloneImage, restoreFromClone, closeImage } from '../../ops/image-mgmt.mjs';
import { runGC } from '../../ops/gradient.mjs';
import { levelGalaxySky } from '../../ops/galaxy-sky.mjs';
import { clearSkyglow, skyglowRecord, skyglowReport } from '../../ops/starlight.mjs';
import { profileFor } from '../../classifier.mjs';
import { MaxAgent } from '../engine-max.mjs';
import { aiIsOff } from '../no-ai.mjs';
import { buildGradientAgentPrompt } from '../prompts/gradient-agent.mjs';
import { GRADIENT_CACHE_DIR, gradientHash, hasGradientSolution, saveGradientSolution, replayGradientSolution } from '../warmstart.mjs';
import { referenceMasterPath } from '../deterministic-prep.mjs';

const PARTS = { getStats, gradientHash, hasGradientSolution, replayGradientSolution, saveGradientSolution, graxpertAvailable, autoEdgeGraxpert, runGC, levelGalaxySky, clearSkyglow };

/** These kinds may turn out to be a field of the Milky Way when the picture is wide; a kind set in the config stays. */
const MAY_BE_MILKY_WAY = ['mixed_field', 'dark_nebula', 'emission_nebula'];
/** Tries the catalogue. True when the skyglow is off: the target is a Milky Way field from then on, and what was measured is in <run>/milky-way.json. */
async function milkyWay({ ctx, config, brief, store }, { targetName, hasL, hasHa }, { getStats, gradientHash, clearSkyglow }) {
  const cls = brief.target?.classification, forced = cls === 'milky_way'; if (config.prep?.starlight === false || !(forced || (!config.classification && MAY_BE_MILKY_WAY.includes(cls)))) return false;
  if (hasL || hasHa) { if (forced) console.log('  Milky Way field: only pictures in colour alone are handled by the catalogue; this one has a luminance or Ha beside it'); return false; }
  try {
    const key = gradientHash(config.files, await getStats(ctx, targetName), { starlight: 1 }), files = config.files || {}, r = await clearSkyglow(ctx, targetName, { forced, pixelScale: files.pixelScale, hintFile: referenceMasterPath(files), cacheFile: path.join(GRADIENT_CACHE_DIR, `${key}_starlight.json`), log: console.log });
    if (!r.applied) { if (!r.narrow) console.log(`  Not handled as a Milky Way field: ${r.reason}`); return false; }
    const record = skyglowRecord(r), { starColours, ...told } = record, file = path.join(store.baseDir, 'milky-way.json'); fs.writeFileSync(file, JSON.stringify(record)); console.log('\n--- Phase 1.5: a wide field of the Milky Way ---'); console.log(skyglowReport(record));
    fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'milky_way', ...told }) + '\n');
    if (!forced) { brief.target.classification = 'milky_way'; brief.processingProfile = profileFor('milky_way'); } brief._milkyWay = { file }; return true;
  } catch (e) { console.log(`  Not handled as a Milky Way field: ${e.message}`); return false; }
}

export async function correctGradient({ ctx, config, brief, store, models, recordAgent }, { targetName, hasL, hasHa = false }, parts = PARTS) {
  if (parts.clearSkyglow && await milkyWay({ ctx, config, brief, store }, { targetName, hasL, hasHa }, parts)) return { milkyWay: true };
  const { getStats, gradientHash, hasGradientSolution, replayGradientSolution, saveGradientSolution, graxpertAvailable, autoEdgeGraxpert, runGC, levelGalaxySky } = parts;
  const levelled = graxpertAvailable() && !!brief.target?.classification?.startsWith('galaxy');   // patchy sky, see galaxy-sky.mjs
  let gHash = null;
  try {
    const rgbStats0 = await getStats(ctx, targetName);
    gHash = gradientHash(config.files, rgbStats0, graxpertAvailable() ? { ...(brief.gradient || {}), graxpert: true, ...(levelled ? { galaxySky: true } : {}) } : (brief.gradient || null));
    if (hasGradientSolution(gHash, hasL)) {
      console.log(`\n--- Phase 1.5: Gradient solution CACHE HIT (${gHash.slice(0, 12)}) — replaying snapshot ---`);
      await replayGradientSolution(ctx, gHash, targetName, hasL);
      console.log('--- Gradient snapshot replayed — skipping sub-agent ---');
      try { console.log('  Windows after gradient phase: ' + (await ctx.listImages()).map(i => i.id).join(', ')); } catch { /* */ }
      return;
    }
  } catch (e) {
    console.log(`  Gradient cache lookup skipped: ${e.message}`);
  }

  // Phase 1.5a (2026-11-30): edge glow bands (amp glow / stray light, M45 Canon 10D) are invisible to the
  // colour-gradient score and GC/ABE cannot follow them; GraXpert removes them. Applied automatically ONLY when a
  // band is measured, kept only if the band shrank and no channel lost extended signal (agents/ops/edge-bands.mjs).
  const autoGx = [];
  if (graxpertAvailable()) {
    console.log('\n--- Phase 1.5a: edge-band check (GraXpert when a glow band is found) ---');
    for (const vid of [targetName, ...(hasL ? ['FILTER_L'] : [])]) {
      try {
        const rep = await autoEdgeGraxpert(ctx, vid, {
          runBge: (c, v) => runGraxpertBge(c, v),
          clone: (c, a, b) => cloneImage(c, a, b), restore: (c, a, b) => restoreFromClone(c, a, b), close: (c, a) => closeImage(c, a),
        }, console.log);
        autoGx.push(rep);
        fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'auto_edge_graxpert', ...rep }) + '\n');
      } catch (e) { console.log(`  Edge-band check ${vid} skipped: ${e.message}`); }
    }
  }
  const autoGxNote = autoGx.filter(r => r.before && r.before.pct >= EDGE_BAND_PCT).map(r => r.applied
    ? `- \`${r.viewId}\`: an edge glow band (${r.before.edge} edge, +${r.before.pct.toFixed(1)} % of sky) was found and **GraXpert background extraction has ALREADY been applied** (band now ${r.after.pct.toFixed(1)} %, extended signal kept). Continue from this result: measure first; GC/ABE only if a broad residual remains. Do not undo it.`
    : `- \`${r.viewId}\`: an edge glow band (${r.before.edge} edge, +${r.before.pct.toFixed(1)} % of sky) was found; automatic GraXpert was tried and UNDONE (${r.reason}). GC/ABE cannot follow an edge band: report it in your GRADIENT RESULT.`).join('\n');

  if (aiIsOff()) {
    console.log('\n--- Phase 1.5: plain gradient correction (without AI) ---');
    for (const v of [targetName, ...(hasL ? ['FILTER_L'] : [])]) {
      if (!levelled || autoGx.some(r => r.viewId === v && r.applied)) { await runGC(ctx, v); continue; }
      const rep = await levelGalaxySky(ctx, v, { plain: runGC, runBge: (c, id) => runGraxpertBge(c, id), clone: cloneImage, restore: restoreFromClone, close: closeImage }, console.log);
      fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'galaxy_sky', ...rep }) + '\n');
    }
    return;   // not stored as a solution: a later run with AI would skip its gradient agent
  }

  console.log('\n--- Phase 1.5: Gradient Agent via Claude Max ---');
  const gradInitial = `## LINEAR DATA READY — your turn (gradient correction).

Working linear assets in PixInsight (DO NOT stretch them):
- **RGB (combined, linear)**: \`${targetName}\`${hasL ? `\n- **L (linear, mono)**: \`FILTER_L\`` : ''}

Flatten the background color gradient on ${hasL ? 'both views (RGB first, then L)' : 'the RGB view'}, following your instructions.
Start with \`recall_memory\`, then \`measure_color_gradient\` with linear=true on \`${targetName}\` to get the baseline.
Iterate correction scale until FLAT (score < 0.008) or until further scale costs faint signal.${autoGxNote ? `\n\n### Already done before you started\n${autoGxNote}` : ''}
The corrected views MUST stay under these exact IDs. Do NOT stretch, denoise, run SXT/SPCC, export, or finish.`;
  const gradAgent = new MaxAgent('gradient_agent', {
    systemPrompt: buildGradientAgentPrompt(brief, { graxpert: graxpertAvailable() }),
    agentName: 'gradient_agent',
    maxTurns: models.gradient_agent.maxTurns,
    model: models.gradient_agent.model,
    effort: models.gradient_agent.effort,
    fallbackModel: models.gradient_agent.fallbackModel,
    store,
    brief,
  });
  const gradResult = await gradAgent.run(gradInitial);
  recordAgent('gradient_agent', gradResult);
  try {
    const tr = gradResult?.transcript;
    const gtext = Array.isArray(tr)
      ? tr.map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n\n')
      : String(tr || '');
    fs.writeFileSync(path.join(store.baseDir, 'gradient-result.md'), `# Gradient agent result\n\n${gtext}\n`);
    const gm = gtext.match(/GRADIENT RESULT:[^\n]*/);
    fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'gradient_result', result: gm ? gm[0] : null, text: gtext.slice(0, 4000) }) + '\n');
  } catch (e) { console.log(`  gradient-result persist skipped: ${e.message}`); }
  console.log('--- Gradient Agent done — handing flattened linear views to prep phase 2 ---');
  // Safety net (M74 v4-v6): a linear luminance tilt the agent left in is amplified ~15x by the
  // stretch, and the main agent then "fixes" it on stretched data, cutting the envelope on one
  // side. A sky-plane fit (3 parameters, subject cells rejected) cannot remove the subject.
  // Respect a deliberate agent decision: if its GRADIENT RESULT says it left a view untouched with a reason
  // (M101 friend crop: zero corners made the reading false), the net must not override it.
  let gradText = '';
  try { gradText = fs.readFileSync(path.join(store.baseDir, 'gradient-result.md'), 'utf8'); } catch { /* */ }
  const agentDeclined = /tool=none/i.test(gradText);
  for (const vid of [targetName, ...(hasL ? ['FILTER_L'] : [])]) {
    try {
      const t = await measureLumTilt(ctx, vid);
      if (t.error) { console.log(`  Lum tilt ${vid}: ${t.error}`); continue; }
      console.log(`  Lum tilt ${vid}: ${t.verdict} ppStretched=${t.ppStretched.toFixed(4)} (${(100 * (t.relToSky ?? 0)).toFixed(2)}% of sky, ${t.direction})`);
      // ADVISORY ONLY (2026-11-08): an automatic plane subtraction overrode the gradient agent twice — M101 (zero
      // drizzle corners made the reading false) and M81 (the agent had tried the plane and rejected it with
      // evidence: it followed IFN/halo structure). The agent owns the decision; the pipeline only reports.
      if (t.ppStretched > 0.015) {
        console.log(`  Lum tilt ${vid}: residual VISIBLE tilt left by the gradient agent${agentDeclined ? ' (it declined deliberately)' : ''} — advisory, not corrected; see gradient-result.md`);
        fs.appendFileSync(path.join(store.baseDir, 'trace.jsonl'), JSON.stringify({ type: 'run_meta', ts: Date.now(), event: 'lum_tilt_residual', view: vid, ppStretched: t.ppStretched, agentDeclined }) + '\n');
      }
    } catch (e) { console.log(`  Lum tilt check ${vid} skipped: ${e.message}`); }
  }

  const gradFailed = !gradResult || gradResult.exitCode && gradResult.exitCode !== 0 || (gradResult.num_turns ?? gradResult.turns ?? 1) === 0;
  if (gradFailed) {
    // Do NOT cache an uncorrected snapshot as a "gradient solution" (M101 47c5c3f6, 2026-10-30:
    // the agent died in 5 s after a Claude model switch and the raw views were cached).
    console.log(`  WARNING: gradient agent failed (exit ${gradResult?.exitCode}, ${gradResult?.num_turns ?? 0} turns) — views NOT gradient-corrected; snapshot NOT cached.`);
  }
  if (gHash && !gradFailed) {
    try { console.log('  Windows after gradient phase: ' + (await ctx.listImages()).map(i => i.id).join(', ')); } catch { /* */ }
    try { await saveGradientSolution(ctx, gHash, targetName, hasL); console.log(`  Gradient solution cached: ${gHash.slice(0, 12)}`); }
    catch (e) { console.log(`  Gradient cache save skipped: ${e.message}`); }
  }
}
