// Recipe round for narrowband runs (decisionMode "tournament" on HOO / SHO configs, 2026-12-17; spec
// docs/superpowers/specs/2026-12-17-narrowband-tournament-design.md). The recipe round clones the composite once per
// recipe; a narrowband stretcher fills that clone with the recipe's palette composite: every linear starless channel
// is opened and stretched on its own (unlinked, to the same sky level, as the prep does with seti), gets the prep's
// per-channel post-stretch NXT and star-residual repair, is saved in the recipe's folder (the winner's channels go to
// the agent), and the composite is built the way the prep builds it. A linked stretch of the composite would bury
// the OIII under the Ha, so the channels are never stretched together.
// Every PixInsight call goes through `ops`, so tests run without PixInsight.
import fs from 'node:fs';
import path from 'node:path';
import { setiStretch, masStretch } from '../ops/stretch.mjs';
import { ghsTwoPassStretch } from '../ops/galaxy-finish.mjs';
import { shoCombine, shoHueShift, repairStarResiduals } from '../ops/sho-palette.mjs';
import { runSCNR } from '../ops/gradient.mjs';
import { neutralizeSky } from '../ops/sky-coverage.mjs';
import { rcExec, nxtSettings } from '../ops/rc-astro.mjs';
import { openXisfAs } from './prep-cache-util.mjs';
import { closeImage } from '../ops/image-mgmt.mjs';
import { ghs3Params, runRecipeStage } from './recipe-stage.mjs';
import { isTournament } from './gate-contract.mjs';
import { defaultRecipeFor } from './tournament.mjs';
import { createRunComparator } from './pairwise-critic.mjs';
import { getStats } from '../ops/stats.mjs';
import { measureBackgroundNoise } from '../ops/subject-metrics.mjs';
import { createAdaptiveGhs, resolveAdaptiveCfg, VariantSkipped } from './ghs-adaptive.mjs';

export const NB_CHANNEL_IDS = Object.freeze({ H: 'FILTER_Ha', O: 'FILTER_O', S: 'FILTER_S' });
const GHS_VARIANTS = ['ghs-fixed', 'ghs-faint', 'ghs-body'];

const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function pjsrOrThrow(ctx, script, what) {
  const r = await ctx.pjsr(script);
  if (r.status === 'error') throw new Error(`${what}: ${r.error?.message || 'unknown error'}`);
  return r;
}

export const DEFAULT_NB_OPS = {
  open: (ctx, file, id) => openXisfAs(ctx, file, id),
  close: (ctx, id) => closeImage(ctx, id),
  // the folder first: PJSR saveAs into a missing folder returns false without throwing (Rosette HOO run, 2026-12-18)
  save: (ctx, id, file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); return pjsrOrThrow(ctx, `var w=ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('no view ${id}');
    var p='${q(file)}'; if (File.exists(p)) File.remove(p); if (!w.saveAs(p,false,false,false,false)) throw new Error('saveAs failed: ' + p); if (w.mainView.id!=='${id}') w.mainView.id='${id}'; 'ok';`, `save ${id}`); },
  assign: (ctx, fromId, toId) => pjsrOrThrow(ctx, `var t=ImageWindow.windowById('${toId}'), s=ImageWindow.windowById('${fromId}');
    if (t.isNull || s.isNull) throw new Error('assign: view missing');
    t.mainView.beginProcess(); t.mainView.image.assign(s.mainView.image); t.mainView.endProcess(); 'ok';`, `assign ${fromId} -> ${toId}`),
  seti: (ctx, id, o) => setiStretch(ctx, id, o),
  mas: (ctx, id, o) => masStretch(ctx, id, o),
  ghsFixed: (ctx, id, p) => ghsTwoPassStretch(ctx, id, p),
  nxt: (ctx, id, denoise) => pjsrOrThrow(ctx, `var P=new NoiseXTerminator;${nxtSettings('P', { denoise })}${rcExec(`ImageWindow.windowById('${id}').mainView`, `NXT on ${id}`)}`, `NXT post ${id}`),
  repair: (ctx, ids, layers, o) => repairStarResiduals(ctx, ids, layers, o),
  combine: (ctx, s, h, o, opts) => shoCombine(ctx, s, h, o, opts),
  hueShift: (ctx, id, hs) => shoHueShift(ctx, id, hs),
  scnr: (ctx, id, s) => runSCNR(ctx, id, s),
  neutralize: (ctx, id) => neutralizeSky(ctx, id, { taper: 'auto' }),
  adaptive: (opts) => createAdaptiveGhs(opts),
};

/** postStretch for the narrowband round: NXT already ran per channel, so only the empty-sky neutralisation remains. */
export const nbPostStretch = (ctx, ops = DEFAULT_NB_OPS) => async (id) => { await ops.neutralize(ctx, id); };

/**
 * @param channels { H: linearPath, O: linearPath, S?: linearPath } (the linear starless snapshots)
 * @returns { stretchers, subRounds, prepareAdaptive, noiseRecorder, retryable, channelFiles }
 */
export function createNbStretchers({ ctx, channels, workflow, nb, target, headroom, profileStretch = {}, outDir, starLayers = {}, log = () => {}, ops = DEFAULT_NB_OPS }) {
  const keys = Object.keys(channels);
  const tmp = (k) => `__nb_${k}`;
  // mono channels: GHS in channels mode (the luminance formula reads $T[1]/$T[2], which a mono channel lacks)
  const fixedParams = { ...ghs3Params(profileStretch), colour: 'channels' };
  const adaptive = {};   // key -> createAdaptiveGhs instance, one per channel
  let adaptiveOn = false;
  const channelFiles = (recipe) => Object.fromEntries(keys.map(k => [k, path.join(outDir, recipe, `FILTER_${k}.xisf`)]));

  // open every channel, stretch each with stretchOne(key, id), NXT + repair, save, composite into rId
  async function build(recipe, rId, stretchOne) {
    const opened = [], comp = `__nb_comp_${recipe.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const info = {};
    try {
      for (const k of keys) { await ops.open(ctx, channels[k], tmp(k)); opened.push(tmp(k)); }
      for (const k of keys) info[k] = await stretchOne(k, tmp(k));
      for (const k of keys) { const dn = nb.nxtPost?.[k]; if (dn) await ops.nxt(ctx, tmp(k), dn); }
      const layers = Object.values(starLayers || {});
      if (nb.repairStarResiduals && layers.length) await ops.repair(ctx, keys.map(tmp), layers, { protect_view: tmp('H') });
      const files = channelFiles(recipe);
      for (const k of keys) await ops.save(ctx, tmp(k), files[k]);
      opened.push(comp);
      await ops.combine(ctx, workflow === 'SHO' ? tmp('S') : null, tmp('H'), tmp('O'), {
        palette: nb.palette, output_id: comp,
        h_gain: nb.palette === 'sho' ? nb.hGain : undefined, hoo_o_weight: nb.palette === 'hoo' ? nb.hooOWeight : undefined,
      });
      if (nb.palette === 'sho') {
        if (nb.hueShift) await ops.hueShift(ctx, comp, nb.hueShift);
        if (nb.scnr) await ops.scnr(ctx, comp, nb.scnr);
      }
      await ops.assign(ctx, comp, rId);
      return { recipe, channels: info };
    } finally {
      for (const id of opened) { try { await ops.close(ctx, id); } catch { /* already closed */ } }
    }
  }

  const stretchers = {
    seti: (rId) => build('seti', rId, (k, id) => ops.seti(ctx, id, { targetMedian: target, hdrAmount: 0.25, hdrKnee: 0.35, hdrHeadroom: headroom })),
    mas: (rId) => build('mas', rId, (k, id) => ops.mas(ctx, id, { targetBackground: target, ...(profileStretch.mas || {}) })),
    ghs3: (rId) => build('ghs3', rId, (k, id) => ops.ghsFixed(ctx, id, fixedParams)),
  };
  for (const v of GHS_VARIANTS) {
    stretchers[v] = (rId, { attempt = 0 } = {}) => {
      if (!adaptiveOn) return Promise.reject(new Error(`adaptive GHS not prepared for ${v}`));
      return build(v, rId, async (k, id) => {
        try { return await adaptive[k].stretcher(v)(id, { attempt }); } catch (e) {
          if (e && e.name === 'VariantSkipped') throw new VariantSkipped(`${k}: ${e.message}`);
          throw e;
        }
      });
    };
  }

  const out = {
    stretchers,
    subRounds: {},
    channelFiles,
    /** Measure every channel for the adaptive GHS round; on any failure the round keeps the plain ghs3 recipe. */
    async prepareAdaptive() {
      if (profileStretch.ghsAdaptive === false) return;
      const cfg = resolveAdaptiveCfg(profileStretch);
      try {
        for (const k of keys) {
          const id = `__nb_m_${k}`;
          await ops.open(ctx, channels[k], id);
          try {
            adaptive[k] = ops.adaptive({ ctx, targetSky: target, headroom, cfg, fixedParams, colour: 'channels', log });
            await adaptive[k].measure(id);
          } finally { try { await ops.close(ctx, id); } catch { /* */ } }
        }
        adaptiveOn = true;
        out.subRounds = { ghs3: { variants: [...GHS_VARIANTS], defaultVariant: 'ghs-fixed' } };
      } catch (e) {
        log(`  [nb-recipes] adaptive GHS unavailable (${e.message}): plain ghs3 recipe per channel`);
        adaptiveOn = false;
        out.subRounds = {};
      }
    },
    noiseRecorder(name, value) { if (adaptiveOn) for (const k of keys) adaptive[k].recordNoise(name, value); },
    retryable: (name) => adaptiveOn && (name === 'ghs-faint' || name === 'ghs-body'),
  };
  return out;
}

/** Open a saved channel and copy it into the open view `id` (the winner's channels replace the prep's). */
async function reloadChannelDefault(ctx, file, id) {
  const t = '__nb_reload';
  await DEFAULT_NB_OPS.open(ctx, file, t);
  try { await DEFAULT_NB_OPS.assign(ctx, t, id); } finally { await DEFAULT_NB_OPS.close(ctx, t); }
}

/**
 * The recipe round on a narrowband prep: runs after the classic chain has built the composite `targetName` (which the
 * round clones per recipe). On success the composite holds the winner's stretch, FILTER_Ha / FILTER_O / FILTER_S hold
 * the winner's channels, result.tournament is set (giga-run seeds the finalists from it) and the profile records the
 * winning method. Returns null (classic composite kept) when the brief is not a tournament, a linear snapshot is
 * missing, or the round fails.
 */
export async function runNbTournament(ctx, { brief, result, targetName, workflow, nb, target, headroom, runDir, log = () => {}, deps = {} }) {
  if (!isTournament(brief)) return null;
  const d = {
    exists: fs.existsSync, createNbStretchers, runRecipeStage, reloadChannel: reloadChannelDefault, stats: getStats,
    compare: null, noise: async (c, id) => { const r = await measureBackgroundNoise(c, id, { profile: brief.processingProfile }); return r?.error || !(r?.bgNoise > 0) ? null : r.bgNoise; },
    ...deps,
  };
  const keys = workflow === 'SHO' ? ['H', 'O', 'S'] : ['H', 'O'];
  const lin = result.narrowband?.linearStarless || {};
  const missing = keys.filter(k => !lin[k] || !d.exists(lin[k]));
  if (missing.length) { log(`  Recipe tournament skipped: no linear snapshot for ${missing.join(', ')} (classic seti composite kept)`); return null; }
  const profileStretch = brief.processingProfile?.stretch || {};
  const outDir = path.join(runDir, 'prep', 'recipes');
  try {
    const nbs = d.createNbStretchers({ ctx, channels: Object.fromEntries(keys.map(k => [k, lin[k]])), workflow, nb, target, headroom, profileStretch, outDir,
      starLayers: result.narrowband.starLayers || {}, log });
    if (brief.tournament?.ghsAdaptive !== false) await nbs.prepareAdaptive();
    const cfg = resolveAdaptiveCfg(profileStretch);
    log(`  Recipe tournament (narrowband ${workflow}): ${brief.tournament.recipes.join(', ')}, each channel stretched on its own${nbs.subRounds.ghs3 ? ' (ghs3 = round of ghs-fixed, ghs-faint, ghs-body)' : ''}...`);
    const t = await d.runRecipeStage(ctx, {
      targetName, starsId: null, brief, recipes: brief.tournament.recipes, outDir, stretchers: nbs.stretchers, postStretch: nbPostStretch(ctx),
      compare: d.compare || createRunComparator(brief, { baseDir: runDir, log }), defaultRecipe: defaultRecipeFor(profileStretch), log,
      subRounds: nbs.subRounds, noiseGoal: cfg.noiseGoal, retryable: nbs.retryable,
      noiseCheck: async (id, name) => { const n = await d.noise(ctx, id); nbs.noiseRecorder(name, n); return n; },
    });
    const files = nbs.channelFiles(t.subRounds?.ghs3?.winner && t.winner === 'ghs3' ? t.subRounds.ghs3.winner : t.winner);
    for (const k of keys) await d.reloadChannel(ctx, files[k], NB_CHANNEL_IDS[k]);
    for (const k of keys) result.stats[k === 'H' ? 'ha' : k.toLowerCase()] = await d.stats(ctx, NB_CHANNEL_IDS[k]);
    result.stats.rgb = await d.stats(ctx, targetName);
    result.tournament = t;
    brief.processingProfile = brief.processingProfile || {};
    brief.processingProfile.stretch = { ...(brief.processingProfile.stretch || {}), method: { ghs3: 'ghs2', mas: 'mas', seti: 'seti' }[t.winner] };
    log(`  Recipe tournament: ${t.winner} won; ${keys.map(k => NB_CHANNEL_IDS[k]).join(', ')} now hold its channels`);
    return t;
  } catch (e) {
    log(`  Recipe tournament failed (${e.message}): classic seti composite kept`);
    return null;
  }
}
