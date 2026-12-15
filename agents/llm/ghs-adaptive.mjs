// Adaptive GHS (tournament ghs3 sub-round). Design: docs/superpowers/specs/2026-12-15-adaptive-ghs-design.md
// The planner is pure: a scene is a handful of linear luminance levels measured once on the starless image (sky,
// sky noise, faint/body/bright bands); every GHS pass is evaluated in JS (ghsValue), so each pass's effect on the
// sky, the aimed band, the brightest structure and the sky noise is known before any pixel changes.
import { computeGHSCoefficients, ghsValue, ghsSlope } from '../ops/stretch.mjs';
import { resolveGhs2Params } from '../ops/galaxy-finish.mjs';

export const GHS_ADAPTIVE_DEFAULTS = Object.freeze({
  faintPct: 25, bodyPct: 60, brightPct: 99.5, signalK: 3, skyFracPass1: 0.7,
  faintGoal: 0.25, bodyGoal: 0.45, brightMax: 0.90, maxPasses: 4, dMin: 0.2, dMax: 5,
  bSeq: Object.freeze([7.5, 4, 2.5, 2.5]), hpMin: 0.75, hpMax: 0.95, minSignalFrac: 0.01,
  dupTol: 0.15, retryFactor: 0.7, noiseGoal: 0.015,
  // Ruling (Task 2): prep's `headroom` is highlight headroom (seti keeps the top `headroom` free), not a sky
  // allowance, so the sky ceiling is its own setting: final sky <= skyCeiling x target. Bright band <= min(brightMax, 1 - headroom).
  skyCeiling: 1.2,
  // final sky floor (x target) and the pass-1 sky aims searched (x target): see planVariant
  skyFloor: 0.8,
  aimFracs: Object.freeze([0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5]),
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
export function planVariant(scene, kind, { targetSky, headroom, noiseLimit = null, cfg = resolveAdaptiveCfg({}) }) {
  if (kind !== 'faint' && kind !== 'body') throw new Error(`planVariant: unknown kind ${kind}`);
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
  const chosen = both.length ? pick(both, byReach)
    : plans.some(noiseOk) ? pick(plans.filter(noiseOk), byDist) : pick(plans, byDist);
  return { kind, ...chosen };
}

function planFromAim(start, aimSky, B, cfg, grid) {
  const passes = [];
  let lv = replay(start, []);
  let stop = null;
  const fails = (n) => (n.band > B.goal ? 'goal' : n.sky > B.skyCeil ? 'sky' : n.bright > B.brightCeil ? 'bright'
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
      if (!fails(n)) { chosen = { p, n }; break; }
    }
    if (!chosen) { stop = fails(applyPass(lv, { D: cfg.dMin, b, SP, HP })) || 'dMin'; break; }
    const prev = lv;
    passes.push(chosen.p);
    lv = chosen.n;
    if (lv.band >= 0.98 * B.goal) stop = 'goal';
    else if (chosen.p.D < grid[grid.length - 1]) {
      // held below dMax by a bound: name the bound one step stronger would break; another pass would hit it too
      stop = fails(applyPass(prev, { ...chosen.p, D: chosen.p.D + D_STEP })) || 'dMin';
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

/** Same pass count and every pass's SP and D within tol (relative). */
export function samePlan(p, q, tol) {
  if (!p || !q || p.passes.length !== q.passes.length) return false;
  return p.passes.every((a, i) => rel(a.SP, q.passes[i].SP) <= tol && rel(a.D, q.passes[i].D) <= tol);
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
