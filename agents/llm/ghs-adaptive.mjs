// Adaptive GHS (tournament ghs3 sub-round). Design: docs/superpowers/specs/2026-12-15-adaptive-ghs-design.md
// The planner is pure: a scene is a handful of linear luminance levels measured once on the starless image (sky,
// sky noise, faint/body/bright bands); every GHS pass is evaluated in JS (ghsValue), so each pass's effect on the
// sky, the aimed band, the brightest structure and the sky noise is known before any pixel changes.
import { computeGHSCoefficients, ghsValue, ghsSlope } from '../ops/stretch.mjs';
import { resolveGhs2Params, ghsApplyPasses, ghsTwoPassStretch } from '../ops/galaxy-finish.mjs';

export const GHS_ADAPTIVE_DEFAULTS = Object.freeze({
  faintPct: 25, bodyPct: 60, brightPct: 99.5, signalK: 3, skyFracPass1: 0.7,
  faintGoal: 0.25, bodyGoal: 0.45, brightMax: 0.90, maxPasses: 4, dMin: 0.2, dMax: 5,
  bSeq: Object.freeze([7.5, 4, 2.5, 2.5]), hpMin: 0.75, hpMax: 0.95, minSignalFrac: 0.01,
  dupTol: 0.15, retryFactor: 0.7, noiseGoal: 0.015,
  // Ruling (Task 2): prep's `headroom` is highlight headroom (seti keeps the top `headroom` free), not a sky
  // allowance, so the sky ceiling is its own setting: final sky <= skyCeiling x target. Bright band <= min(brightMax, 1 - headroom).
  skyCeiling: 1.1,
  // final sky floor (x target) and the pass-1 sky aims searched (x target): see planVariant
  skyFloor: 0.9,
  // plans reaching within reachTol of the best reach count as equal; then the sky closest to the target wins
  // (review I1: an exact reach comparison put every faint plan's sky at the ceiling, 20 % brighter than seti/mas)
  reachTol: 0.03,
  // black point at sky - bpSigma x sigma before the passes (2026-12-15, live IC1805 30D: linear sky 0.0157 with the
  // nebula only 2 % above it; stretching from 0 left the nebula on the pedestal). 0 = no black point.
  bpSigma: 3,
  // when the strongest pass (dMax) cannot lift a black-pointed sky to the target (high-SNR data: sky - 3 sigma leaves
  // almost nothing), the black point backs off through these multiples of sigma (0 = none); the first that lands wins
  bpBackoff: Object.freeze([5, 8, 13, 20, 35, 60, 100, 0]),
  aimFracs: Object.freeze(Array.from({ length: 35 }, (_, i) => +(0.3 + 0.05 * i).toFixed(2))),   // 0.3 .. 2.0
});

const D_STEP = 0.01;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** Profile stretch.ghs_adaptive over the defaults; non-finite numbers fall back to the defaults. */
export function resolveAdaptiveCfg(profileStretch) {
  const over = (profileStretch && profileStretch.ghs_adaptive) || {};
  const out = {};
  for (const [k, def] of Object.entries(GHS_ADAPTIVE_DEFAULTS)) {
    const v = over[k];
    if (Array.isArray(def)) out[k] = Array.isArray(v) && v.length && v.every(fin) ? [...v] : [...def];
    else out[k] = fin(v) ? v : def;
  }
  return out;
}

const coef = (p) => computeGHSCoefficients(p.D, p.b, p.SP, 0, p.HP);

/** The scene after a black point at sky - bpSigma x sigma: every level x -> max(0, (x - bp) / (1 - bp)). */
export function blackPointScene(scene, cfg = resolveAdaptiveCfg({})) {
  const bp = cfg.bpSigma > 0 ? Math.max(0, scene.sky - cfg.bpSigma * scene.sigma) : 0;
  if (!(bp > 0)) return { scene: { ...scene }, blackPoint: 0 };
  const t = (x) => (x == null ? null : Math.max(0, (x - bp) / (1 - bp)));
  return { scene: { ...scene, sky: t(scene.sky), faint: t(scene.faint), body: t(scene.body), bright: t(scene.bright), sigma: scene.sigma / (1 - bp) }, blackPoint: bp };
}

/** Levels after one pass: every level through the curve; noise scaled by the curve's slope at the sky. */
function applyPass(lv, pass) {
  const c = coef(pass), t = (x) => (x == null ? null : ghsValue(c, x));
  return { sky: t(lv.sky), band: t(lv.band), bright: t(lv.bright), noise: lv.noise * ghsSlope(c, lv.sky) };
}

function replay(start, passes) {
  let lv = { sky: start.sky, band: start.band, bright: start.bright, noise: start.sigma };
  for (const p of passes) lv = applyPass(lv, p);
  return lv;
}

const dGrid = (cfg) => {
  const out = [];
  for (let d = cfg.dMin; d <= cfg.dMax + 1e-9; d += D_STEP) out.push(+d.toFixed(4));
  return out;
};

/**
 * Plan one adaptive variant ('faint' | 'body') on a scene. noiseLimit null = no noise brake.
 * Pass 1 is aimed at the sky; later passes at the band. A pass aimed above the sky darkens what lies below its SP
 * (GHS trades shadow for contrast at SP), so the pass-1 sky aim is searched (aimFracs x target) and the plan kept is
 * the one whose final sky lands in [skyFloor, skyCeiling] x target within the noise limit, reaching furthest
 * towards the band's goal (Ruling, Task 2: the spec's goal "the sky lands at the target seti and mas use" wins over
 * its fixed "pass 1 at 0.7 x target").
 * @returns {{kind, passes: {D,b,SP,HP}[], predicted: {sky,noise,band,bright}, stop, start, aim}}
 */
export function planVariant(rawScene, kind, { targetSky, headroom, noiseLimit = null, cfg = resolveAdaptiveCfg({}) }) {
  if (kind !== 'faint' && kind !== 'body') throw new Error(`planVariant: unknown kind ${kind}`);
  const ks = cfg.bpSigma > 0 ? [cfg.bpSigma, ...cfg.bpBackoff.filter(k => k === 0 || k > cfg.bpSigma)] : [0];
  let last = null;
  for (const k of ks) {
    const p = planWithBlackPoint(rawScene, kind, { targetSky, headroom, noiseLimit, cfg: { ...cfg, bpSigma: k } });
    if (p.landed) { delete p.landed; return p; }
    last = last || p;   // nothing lands: the most aggressive black point's closest plan
  }
  delete last.landed;
  return last;
}

function planWithBlackPoint(rawScene, kind, { targetSky, headroom, noiseLimit, cfg }) {
  const { scene, blackPoint } = blackPointScene(rawScene, cfg);
  const lowSignal = !(scene.signalFrac >= cfg.minSignalFrac) || scene.faint == null || scene.body == null;
  let band;
  if (lowSignal) {
    if (kind === 'body') throw new Error('no signal bands');
    band = scene.sky + cfg.signalK * scene.sigma;
  } else band = scene[kind];
  const goal = kind === 'faint' ? cfg.faintGoal : cfg.bodyGoal;
  const start = { sky: scene.sky, sigma: scene.sigma, band, bright: scene.bright };
  const b = {
    goal, skyCeil: cfg.skyCeiling * targetSky, skyFloor: cfg.skyFloor * targetSky,
    brightCeil: fin(headroom) && headroom > 0 ? Math.min(cfg.brightMax, 1 - headroom) : cfg.brightMax, noiseLimit,
  };
  const grid = dGrid(cfg);
  const plans = cfg.aimFracs.map(f => planFromAim(start, f * targetSky, b, cfg, grid));
  const noiseOk = (p) => noiseLimit == null || p.predicted.noise <= noiseLimit + 1e-15;
  const skyOk = (p) => p.predicted.sky >= b.skyFloor - 1e-12 && p.predicted.sky <= b.skyCeil + 1e-12;
  const reach = (p) => Math.min(1, p.predicted.band / goal);
  const dist = (p) => Math.abs(p.predicted.sky - targetSky);
  const pick = (list, key) => list.reduce((best, p) => (best == null || key(p, best) < 0 ? p : best), null);
  const byReach = (p, q) => (reach(q) - reach(p)) || (dist(p) - dist(q));
  const byDist = (p, q) => dist(p) - dist(q);
  const both = plans.filter(p => noiseOk(p) && skyOk(p));
  const best = both.length ? Math.max(...both.map(reach)) : 0;
  const near = both.filter(p => reach(p) >= best - cfg.reachTol);
  const chosen = near.length ? pick(near, byDist)
    : plans.some(noiseOk) ? pick(plans.filter(noiseOk), byDist) : pick(plans, byDist);
  return { kind, blackPoint, bpSigma: cfg.bpSigma, ...chosen, landed: both.length > 0 };
}

function planFromAim(start, aimSky, B, cfg, grid) {
  const passes = [];
  let lv = replay(start, []);
  let stop = null;
  // the sky ceiling binds a pass that raises the sky; one that brings an over-bright sky down is allowed (review I1)
  const fails = (n, from = n) => (n.band > B.goal ? 'goal' : n.sky > B.skyCeil && n.sky > from.sky ? 'sky' : n.bright > B.brightCeil ? 'bright'
    : B.noiseLimit != null && n.noise > B.noiseLimit ? 'noise' : null);

  // pass 1: aimed at the sky, D chosen so the sky lands at aimSky
  {
    const HP = clamp(lv.bright, cfg.hpMin, cfg.hpMax);
    let best = null;
    for (const D of grid) {
      const p = { D, b: cfg.bSeq[0], SP: lv.sky, HP };
      const err = Math.abs(ghsValue(coef(p), lv.sky) - aimSky);
      if (!best || err < best.err) best = { p, err };
    }
    passes.push(best.p);
    lv = applyPass(lv, best.p);
    if (B.noiseLimit != null && lv.noise > B.noiseLimit) stop = 'noise';
  }

  // later passes: aimed at the band, the largest D that keeps band <= goal, sky, bright and noise within bounds
  while (!stop) {
    if (lv.band >= 0.98 * B.goal) { stop = 'goal'; break; }
    if (passes.length >= cfg.maxPasses) { stop = 'maxPasses'; break; }
    const SP = lv.band, HP = clamp(lv.bright, cfg.hpMin, cfg.hpMax), b = cfg.bSeq[Math.min(passes.length, cfg.bSeq.length - 1)];
    if (HP <= SP + 0.02) { stop = 'bright'; break; }
    let chosen = null;
    for (let i = grid.length - 1; i >= 0; i--) {
      const p = { D: grid[i], b, SP, HP }, n = applyPass(lv, p);
      if (!fails(n, lv)) { chosen = { p, n }; break; }
    }
    if (!chosen) { stop = fails(applyPass(lv, { D: cfg.dMin, b, SP, HP }), lv) || 'dMin'; break; }
    const prev = lv;
    passes.push(chosen.p);
    lv = chosen.n;
    if (lv.band >= 0.98 * B.goal) stop = 'goal';
    else if (chosen.p.D < grid[grid.length - 1]) {
      // held below dMax by a bound: name the bound one step stronger would break; another pass would hit it too
      stop = fails(applyPass(prev, { ...chosen.p, D: chosen.p.D + D_STEP }), prev) || 'dMin';
    }
  }
  return { passes, predicted: { sky: lv.sky, noise: lv.noise, band: lv.band, bright: lv.bright }, stop, start, aim: aimSky };
}

/** Today's fixed ghs3 recipe as a plan: SP1 = sky, SP2 = sky after pass 1 + sp2_offset, SP3 likewise (D3 > 0). */
export function predictFixed(scene, ghs3Params) {
  const o = resolveGhs2Params({ ghs2: ghs3Params });
  const start = { sky: scene.sky, sigma: scene.sigma, band: null, bright: scene.bright };
  const passes = [{ D: o.D1, b: o.b1, SP: scene.sky, HP: o.HP1 }];
  let lv = applyPass(replay(start, []), passes[0]);
  passes.push({ D: o.D2, b: o.b2, SP: Math.min(0.9, lv.sky + o.sp2_offset), HP: o.HP2 });
  lv = applyPass(lv, passes[1]);
  if (o.D3 > 0) {
    passes.push({ D: o.D3, b: o.b3, SP: Math.min(0.9, lv.sky + o.sp3_offset), HP: o.HP3 });
    lv = applyPass(lv, passes[2]);
  }
  return { kind: 'fixed', passes, predicted: { sky: lv.sky, noise: lv.noise, band: null, bright: lv.bright }, stop: 'fixed', start };
}

const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12);

/**
 * Duplicates: the same pass count with every pass's SP and D within tol (relative), or (review I2) two adaptive plans
 * that end at the same place: predicted sky, band and bright all within tol, however the passes were split.
 */
export function samePlan(p, q, tol) {
  if (!p || !q) return false;
  const params = p.passes.length === q.passes.length
    && p.passes.every((a, i) => rel(a.SP, q.passes[i].SP) <= tol && rel(a.D, q.passes[i].D) <= tol);
  if (params) return true;
  const a = p.predicted, b = q.predicted;
  return a.band != null && b.band != null && rel(a.sky, b.sky) <= tol && rel(a.band, b.band) <= tol && rel(a.bright, b.bright) <= tol;
}

/** A copy with the last pass's D x factor (not below dMin), predictions recomputed. */
export function softenPlan(plan, factor, dMin = GHS_ADAPTIVE_DEFAULTS.dMin) {
  const passes = plan.passes.map(p => ({ ...p }));
  const last = passes[passes.length - 1];
  last.D = Math.max(dMin, last.D * factor);
  const lv = replay(plan.start, passes);
  return { ...plan, passes, predicted: { sky: lv.sky, noise: lv.noise, band: lv.band, bright: lv.bright }, softened: factor };
}

/** The noise limit in predicted units: goal / (measured / predicted). Null unless both are finite and > 0. */
export function noiseLimitFrom(measured, predicted, goal) {
  if (!(fin(measured) && measured > 0 && fin(predicted) && predicted > 0)) return null;
  return goal / (measured / predicted);
}

// ---------------------------------------------------------------------------------------------- PixInsight side

/** A variant that is not made (a duplicate of another, or no signal bands): listed, not judged, not a failure. */
export class VariantSkipped extends Error {
  constructor(message) { super(message); this.name = 'VariantSkipped'; }
}

/**
 * Scene levels of viewId (linear, starless; mono or colour): block means of the Rec.709 luminance over 16 px blocks
 * sampled every 4 px. Sky = median of the darkest 20 % of block means. sigma = pixel-scale sky noise: the median
 * standard deviation inside those blocks (Ruling, Task 3: the MAD of a cut-off tail of block means underestimates
 * the noise about 2x). Signal blocks: mean > sky + signalK * sigma / sqrt(16). faint/body/bright = percentiles of the
 * signal blocks' means; null bands when the signal fraction is below cfg.minSignalFrac.
 */
export async function measureGhsScene(ctx, viewId, cfg = resolveAdaptiveCfg({})) {
  const r = await ctx.pjsr(`(function(){
    var w = ImageWindow.windowById('${viewId}'); if (w.isNull) throw new Error('measureGhsScene: no view ${viewId}');
    var img = w.mainView.image, W = img.width, H = img.height, B = 16, S = 4, col = img.isColor;
    var means = [], sds = [];
    for (var by = 0; by + B <= H; by += B) for (var bx = 0; bx + B <= W; bx += B) {
      var s = 0, s2 = 0, n = 0;
      for (var y = by; y < by + B; y += S) for (var x = bx; x < bx + B; x += S) {
        var L = col ? 0.2126*img.sample(x,y,0) + 0.7152*img.sample(x,y,1) + 0.0722*img.sample(x,y,2) : img.sample(x,y,0);
        s += L; s2 += L*L; n++;
      }
      var m = s/n; means.push(m); sds.push(Math.sqrt(Math.max(0, s2/n - m*m)));
    }
    var idx = []; for (var i = 0; i < means.length; i++) idx.push(i);
    idx.sort(function(a, b){ return means[a] - means[b]; });
    var k = Math.max(1, Math.floor(idx.length * 0.2)), skyM = [], skyS = [];
    for (var j = 0; j < k; j++) { skyM.push(means[idx[j]]); skyS.push(sds[idx[j]]); }
    skyS.sort(function(a, b){ return a - b; });
    var sky = skyM[k >> 1], sigma = skyS[k >> 1], thr = sky + ${cfg.signalK} * sigma / 4;
    var sig = []; for (var t = 0; t < idx.length; t++) { var v = means[idx[t]]; if (v > thr) sig.push(v); }
    function pct(p){ if (!sig.length) return null; var q = Math.min(sig.length - 1, Math.max(0, Math.round(p/100*(sig.length - 1)))); return sig[q]; }
    return JSON.stringify({ sky: sky, sigma: sigma, faint: pct(${cfg.faintPct}), body: pct(${cfg.bodyPct}), bright: pct(${cfg.brightPct}),
      signalFrac: sig.length / idx.length, blocks: idx.length });
  })();`);
  if (r.status === 'error') throw new Error(`measureGhsScene ${viewId}: ${r.error?.message || 'PJSR error'}`);
  const s = JSON.parse((r.outputs?.consoleOutput || '').trim().split('\n').pop());
  if (!(s.sky > 0 && s.sky < 0.5 && s.sigma > 0)) throw new Error(`measureGhsScene ${viewId}: implausible sky ${s.sky} / sigma ${s.sigma}`);
  if (!(s.signalFrac >= cfg.minSignalFrac)) { s.faint = null; s.body = null; }
  if (s.bright == null) s.bright = s.sky + cfg.signalK * s.sigma;
  return s;
}

const KIND = { 'ghs-faint': 'faint', 'ghs-body': 'body' };

/**
 * One run's adaptive GHS round. measure() once on the linear starless target; then stretcher(variant) for
 * 'ghs-fixed' (today's recipe, run first) and the adaptive variants, planned lazily so the fixed variant's measured
 * noise (recordNoise) can set their brake.
 */
// colour: 'luminance' (default, colour images: SPCC ratios kept) or 'channels' (mono narrowband channels, which have no
// $T[1]/$T[2]; on one channel the two are the same curve).
export function createAdaptiveGhs({ ctx, targetSky, headroom, cfg = resolveAdaptiveCfg({}), fixedParams, colour = 'luminance', log = () => {}, ops = null }) {
  const o = ops || { measure: measureGhsScene, apply: ghsApplyPasses, applyFixed: ghsTwoPassStretch };
  let scene = null, fixedPlan = null, noiseLimit = null;
  const plans = {}, noise = {};
  const fmt = (p) => p.passes.map(q => `D ${q.D.toFixed(2)} b ${q.b} SP ${q.SP.toPrecision(3)} HP ${q.HP.toFixed(3)}`).join(' | ');

  return {
    ctx, fixedParams,
    get scene() { return scene; },
    async measure(viewId) {
      scene = await o.measure(ctx, viewId, cfg);
      fixedPlan = predictFixed(scene, fixedParams);
      log(`  [ghs] scene ${viewId}: sky ${scene.sky.toPrecision(3)} sigma ${scene.sigma.toPrecision(3)} faint ${scene.faint?.toPrecision(3)} body ${scene.body?.toPrecision(3)} bright ${scene.bright?.toPrecision(3)} signal ${(100 * scene.signalFrac).toFixed(1)} %`);
      return scene;
    },
    stretcher(variant) {
      if (variant === 'ghs-fixed') {
        return async (viewId) => {
          const r = await o.applyFixed(ctx, viewId, fixedParams);
          return { ...r, variant, plan: fixedPlan, scene, noiseLimit: null };
        };
      }
      const kind = KIND[variant];
      if (!kind) throw new Error(`createAdaptiveGhs: unknown variant ${variant}`);
      return async (viewId, { attempt = 0 } = {}) => {
        if (!scene) throw new Error('createAdaptiveGhs: measure() first');
        let plan = plans[variant];
        const bs = blackPointScene(scene, cfg).scene;   // compare the bands as the passes will see them
        if (!plan && kind === 'body' && bs.faint != null && bs.body != null && rel(bs.faint, bs.body) <= cfg.dupTol) {
          throw new VariantSkipped(`same as ghs-faint (faint and body levels within ${Math.round(100 * cfg.dupTol)} %)`);
        }
        if (!plan) {
          try { plan = planVariant(scene, kind, { targetSky, headroom, noiseLimit, cfg }); } catch (e) {
            if (/no signal bands/.test(e.message)) throw new VariantSkipped('no signal bands');
            throw e;
          }
          const others = [['ghs-fixed', fixedPlan], ...Object.entries(plans)];
          for (const [name, other] of others) if (other && samePlan(plan, other, cfg.dupTol)) throw new VariantSkipped(`same as ${name}`);
          plans[variant] = plan;
          log(`  [ghs] ${variant} plan (black point ${(plan.blackPoint || 0).toPrecision(4)}, aim sky ${plan.aim.toPrecision(3)}, stop ${plan.stop}, noise limit ${noiseLimit == null ? 'none' : noiseLimit.toPrecision(3)}): ${fmt(plan)} -> sky ${plan.predicted.sky.toFixed(4)} band ${plan.predicted.band.toFixed(3)} noise ${plan.predicted.noise.toPrecision(3)}`);
        }
        const use = attempt ? softenPlan(plan, cfg.retryFactor, cfg.dMin) : plan;
        if (attempt) log(`  [ghs] ${variant} retry: last pass D ${plan.passes.at(-1).D.toFixed(2)} -> ${use.passes.at(-1).D.toFixed(2)}`);
        const r = await o.apply(ctx, viewId, use.passes, colour, { blackPoint: use.blackPoint || 0 });
        return { variant, plan: use, scene, noiseLimit, skies: r.skies };
      };
    },
    recordNoise(variant, value) {
      noise[variant] = value;
      if (variant === 'ghs-fixed') {
        noiseLimit = noiseLimitFrom(value, fixedPlan?.predicted.noise, cfg.noiseGoal);
        log(`  [ghs] ghs-fixed bgNoise ${value == null ? 'unknown' : value.toFixed(4)} -> noise limit ${noiseLimit == null ? 'none (no brake)' : noiseLimit.toPrecision(3)}`);
      }
    },
    retryable: (variant) => variant in KIND,
    planFor(variant, otherScene, { targetSky: t = targetSky } = {}) {
      if (variant === 'ghs-fixed') return predictFixed(otherScene, fixedParams);
      return { ...planVariant(otherScene, KIND[variant], { targetSky: t, headroom, noiseLimit, cfg }) };
    },
  };
}


/**
 * The L channel of an LRGB tournament run with an adaptive GHS winner: measure L, plan the winner's rule on L's own
 * levels and target, apply in channels mode. Any failure (implausible L sky, no signal bands on L, a PJSR error)
 * falls back to the fixed recipe (ops.fallback) instead of ending the prep (review I3).
 */
export async function stretchLWithVariant({ ga, variant, viewId, targetSky, cfg, log = () => {}, ops = null }) {
  const o = ops || {
    measure: measureGhsScene, apply: ghsApplyPasses,
    fallback: (ctx, id) => ghsTwoPassStretch(ctx, id, { ...ga.fixedParams, colour: 'channels' }),
  };
  try {
    const scene = await o.measure(ga.ctx, viewId, cfg);
    const plan = ga.planFor(variant, scene, { targetSky });
    const r = await o.apply(ga.ctx, viewId, plan.passes, 'channels', { blackPoint: plan.blackPoint || 0 });
    log(`  GHS ${variant} L (tournament): ${plan.passes.length} passes, sky ${r.skies.map(x => x.toFixed(4)).join(' -> ')} (planned ${plan.predicted.sky.toFixed(4)}, stop ${plan.stop})`);
    return { fallback: false, variant, plan, scene, skies: r.skies };
  } catch (e) {
    log(`  GHS ${variant} L failed (${e.message}): fixed three-pass GHS on L instead`);
    const r = await o.fallback(ga.ctx, viewId);
    return { fallback: true, variant: 'ghs-fixed', error: e.message, ...r };
  }
}
