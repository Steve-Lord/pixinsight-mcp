// Stretches worked out from the image itself (docs/superpowers/specs/2026-12-23-stretch-from-data-design.md).
// Fixed is only the wanted result: how bright sky, bright and brightest parts of the object end up. How full its body gets
// follows from the data (goalOf). The black
// point and one to three GHS passes, each aimed at its own brightness range, are searched for every image. Pure arithmetic on a
// table of block medians; the PixInsight side is agents/ops/stretch-sequence.mjs.
import { computeGHSCoefficients, ghsValue } from '../ops/stretch.mjs';

export const LOOKS = Object.freeze(['ghs-calm', 'ghs-middle', 'ghs-bold']);
const want = (sky, bright, brightest, lift, perNoise) => Object.freeze({ sky, bright, brightest, lift, perNoise });
/** Levels of the STRONGEST colour channel in blocks without stars (95 and 99.5 % of the object), in the range of the user's own pictures
 *  (nebulae: bright 0.33-0.70, brightest 0.60-0.85; galaxies 0.60-0.80 and 0.69-0.95; sky 0.047-0.094).
 *  lift = how much fuller or thinner the body than goalOf says; perNoise = the most brightness a part gets for every unit of noise it
 *  stands above the sky (the user's pictures: 0.01-0.08, middle of 13 targets 0.03). */
export const WANTED = Object.freeze({
  nebula: Object.freeze({ 'ghs-calm': want(0.070, 0.42, 0.64, 1.15, 0.02), 'ghs-middle': want(0.072, 0.54, 0.74, 1, 0.035), 'ghs-bold': want(0.075, 0.64, 0.82, 0.8, 0.045) }),
  galaxy: Object.freeze({ 'ghs-calm': want(0.070, 0.56, 0.74, 1.15, 0.02), 'ghs-middle': want(0.072, 0.66, 0.85, 1, 0.035), 'ghs-bold': want(0.075, 0.76, 0.92, 0.8, 0.045) }),
});
/** Steepness above the bright parts against that below them. In the user's Rosette, IC1396 and NGC7000, which have no core: 0.34, 0.44, 0.62. */
const FLATTER = 0.45;
const PARTS = ['sky', 'faint', 'middle', 'bright', 'brightest'], WEIGHT = [3, 0.5, 0.8, 2, 3];   // sky and brightest are what the eye calls too dark, grey or burnt out
/** Finest grain of a finished picture that still looks like the user's own (theirs: 0.003-0.022). */
export const GRAIN = 0.018;
/** The strongest colour above this counts as full. */
export const FULL = 0.88;
/** The darkest 2 % of a picture against its sky level: theirs 0.79-0.97. Much less, and dark lanes look cut out in black. */
export const DARK = 0.8;
/**
 * How steeply a curve may climb, against a part's own height above the sky (steepness). The pictures the user kept: 1.0 to 1.7;
 * dual-band Veils with hard edges: 2 to 3; a Crescent torn to white scraps by a step between the glow around it and the shell: 9 (2026-12-26).
 */
export const STEEP = 2;
/** Strengths tried in turn when the grain keeps the stretch from the wanted levels. */
export const CLEANING = Object.freeze([0, 0.6, 0.9]);
const LUMA = [0.2126, 0.7152, 0.0722], clip = (x, a, b) => x < a ? a : x > b ? b : x;
const pct = (sorted, p) => { const i = (sorted.length - 1) * p / 100, k = Math.floor(i); return k + 1 < sorted.length ? sorted[k] + (sorted[k + 1] - sorted[k]) * (i - k) : sorted[k]; };
const up = (a) => Float64Array.from(a).sort(), med = (a) => pct(up(a), 50), lum = (r) => r.length > 3 ? LUMA[0] * r[0] + LUMA[1] * r[1] + LUMA[2] * r[2] : r[0];

/**
 * What the picture holds, from its blocks: rows [r, g, b, spread, grain] or, for one channel, [value, spread, grain].
 * sky = middle of the darkest fifth; the object = blocks clearly above it, marked once, before any cleaning.
 * shift = offset per channel that makes the sky neutral at the same brightness; uneven = how much its colour varies.
 */
export function sceneOf(rows) {
  const ok = rows.map(r => ({ r, L: lum(r) })).filter(o => o.L > 0 && Number.isFinite(o.L)).sort((a, b) => a.L - b.L); if (ok.length < 100) throw new Error(`no usable blocks (${ok.length})`);
  const mono = ok[0].r.length === 3, dark = ok.slice(0, Math.floor(ok.length / 5)), sky = med(dark.map(o => o.L)), sigma = med(dark.map(o => o.r[mono ? 1 : 3])), waves = 1.4826 * med(dark.map(o => Math.abs(o.L - sky)));
  const obj = ok.filter(o => o.L > sky + Math.max(5 * waves, 0.6 * sigma)).map(o => o.L); if (obj.length < Math.max(12, 0.002 * ok.length)) throw new Error('no object above the sky');
  let shift = [0], uneven = 0;
  if (!mono) {
    const c = [0, 1, 2].map(k => med(dark.map(o => o.r[k]))), l = lum([...c, 0]); shift = c.map(x => x - l);
    const off = dark.map(o => { const m = (o.r[0] + o.r[1] + o.r[2]) / 3; return [o.r[0] - m, o.r[1] - m, o.r[2] - m]; }), mid = [0, 1, 2].map(k => med(off.map(x => x[k]))); uneven = off.reduce((s, x) => s + Math.max(...x.map((v, k) => Math.abs(v - mid[k]))), 0) / off.length;
  }
  const at = [5, 15, 25, 40, 60, 75, 85, 92, 97].map(p => pct(obj, p));
  return { mono, sky, sigma, area: obj.length / ok.length, shift, uneven, parts: [25, 60, 95, 99.5].map(p => pct(obj, p)), at: [sky, ...at.filter((x, i) => x > (i ? at[i - 1] : sky))] };
}

/**
 * The wanted levels for this image: sky, bright and brightest from WANTED, faint (25 %) and middle (60 % of the object) from where
 * they lie between sky and bright parts in the data. That position, to a power: 0.7 for an object that stands 28 times the noise
 * above the sky (its body is lifted), 1.6 for one at 4 times (held back), as in the user's own pictures of 13 targets. Noise and not
 * the sky level is the measure: a narrowband channel can sit on any base.
 * A part that hardly stands out from the noise gets no more than perNoise allows, so that the sky's own patches are not lifted (M8).
 * The brightest parts go no further above the bright ones than a curve that flattens towards the top takes them: about half as steep
 * as between middle and bright parts. A shell without a core (Rosette: 1.1 times, not the 1.4 of WANTED) is left room for its body.
 * proportional: no power and no perNoise. For thin filaments on an open, level sky (dual-band supernova remnants): held back, the faint
 * veils between them went dark and the bright ones stood alone with hard edges (Seestar Veil East, 2026-12-25).
 */
export function goalOf(scene, look, { nebula, proportional = false, wanted = null }) {
  const w = { ...WANTED[nebula ? 'nebula' : 'galaxy'][look], ...wanted }, [faint, middle, bright, brightest] = scene.parts, span = bright - scene.sky, power = w.lift * clip(2.2 - 0.45 * Math.log(Math.max(span / Math.max(scene.sigma, 1e-9), 1e-3)), 0.65, 1.6);
  const share = x => clip((x - scene.sky) / span, 0, 1), level = proportional ? x => w.sky + (w.bright - w.sky) * share(x) : (x, least) => w.sky + Math.min((w.bright - w.sky) * Math.max(least / w.lift, share(x) ** power), Math.max(0.2 * least, w.perNoise * (x - scene.sky) / Math.max(scene.sigma, 1e-9)));
  const mid = level(middle, 0.14), slope = (w.bright - mid) / Math.max(bright - middle, 0.1 * span);
  return { sky: w.sky, faint: level(faint, 0.07), middle: mid, bright: w.bright, brightest: Math.min(w.brightest, w.bright + Math.max(FLATTER * slope * (brightest - bright), 0.04 * w.bright)) };
}

/** The wanted levels of the FINISHED nebula: sky, bright and brightest parts from `goals` (finish-goals.mjs), its body from the raw data as in goalOf; `area` = share of the frame that is object. */
export const finishLevels = (scene, look, { sky, bright, brightest }, { proportional = false } = {}) => ({ ...goalOf(scene, LOOKS.includes(look) ? look : 'ghs-middle', { nebula: true, proportional, wanted: { sky, bright, brightest } }), area: scene.area });

/** The blocks of an image (raw or cleaned) as the search needs them: brightness, how far the strongest colour lies above it, grain at scene.at. */
export function tableOf(rows, scene, max = 1500) {
  const all = rows.map(r => ({ L: lum(r), x: scene.mono ? 0 : Math.max(...scene.shift.map((s, k) => r[k] - s)) - lum(r), g: r[r.length - 1] })).filter(o => o.L > 0 && Number.isFinite(o.L)).sort((a, b) => a.L - b.L);
  const K = Math.max(10, Math.floor(all.length / 120)), grain = scene.at.map(v => { let a = 0, z = all.length; while (a < z) { const m = (a + z) >> 1; if (all[m].L < v) a = m + 1; else z = m; } const i = clip(a, K, all.length - K); return med(all.slice(i - K, i + K).map(o => o.g)); });
  const step = Math.max(1, all.length / max), use = []; for (let i = step / 2; i < all.length; i += step) use.push(all[Math.floor(i)]);
  return { L: Float64Array.from(use, o => o.L), extra: Float64Array.from(use, o => Math.max(0, o.x)), grain };
}

/** The curve of a plan { blackPoint, passes: [{ D, b, SP, HP }] }: linear brightness in, finished brightness out. */
export function curveOf(plan) {
  const cs = plan.passes.map(p => computeGHSCoefficients(p.D, p.b, p.SP, 0, p.HP)), bp = plan.blackPoint;
  return (x) => { let y = Math.max(0, (x - bp) / (1 - bp)); for (const c of cs) y = ghsValue(c, Math.min(1, y)); return clip(y, 0, 1); };
}

/**
 * The steepest place of a plan's curve between the sky and the brightest parts: by how many per cent the height above the sky grows when the
 * light above the sky grows by one per cent. 1 = in proportion, less = flattening, 2 = as its square; a step is many times that.
 */
export function steepness(plan, scene) {
  const f = curveOf(plan), s = f(scene.sky), top = scene.parts[3] - scene.sky, at = Array.from({ length: 61 }, (_, i) => { const d = top * 0.02 ** (1 - i / 60); return [Math.log(d), f(scene.sky + d) - s]; }); let most = 0;
  for (let i = 2; i < at.length; i++) if (at[i - 2][1] > 0.004) most = Math.max(most, Math.log(at[i][1] / at[i - 2][1]) / (at[i][0] - at[i - 2][0]));
  return most;
}

const HI = [Math.log(120), 11, 2.7, 1, 1], REACH = [[0, 0.35], [0.25, 0.7], [0.6, 1]];   // pass 1 aims between sky and faint, 2 at the body, 3 at the bright parts
/** Search point -> plan: v = [log black point distance in noise units, then per pass D, log b, aim (0 sky .. 1 brightest), HP]. Each pass is aimed at the levels the one before left. */
function decode(v, passes, scene) {
  const blackPoint = Math.max(0, scene.sky - Math.exp(clip(v[0], Math.log(1.5), HI[0])) * scene.sigma), out = []; let lv = [scene.sky, ...scene.parts].map(x => (x - blackPoint) / (1 - blackPoint));
  for (let i = 0; i < passes; i++) {
    const o = 1 + 4 * i, D = clip(v[o], i ? 0 : 0.5, HI[1]); if (D <= 0.02) continue;
    const w = clip(v[o + 2], ...REACH[i]) * 4, j = Math.min(3, Math.floor(w)), SP = clip(lv[j] + (lv[j + 1] - lv[j]) * (w - j), 1e-6, 0.9), p = { D, b: Math.exp(clip(v[o + 1], -1.5, HI[2])), SP, HP: clip(v[o + 3], Math.max(SP + 0.05, 0.55), 1) };
    const c = computeGHSCoefficients(p.D, p.b, p.SP, 0, p.HP); lv = lv.map(x => ghsValue(c, x)); out.push(p);
  }
  return { blackPoint, passes: out };
}

/** How far a plan is from the wanted levels, and what the picture would look like. The strongest colour is worked out the way agents/ops/stretch-sequence.mjs renders it. */
function judge(plan, scene, t, goal, nebula) {
  const f = curveOf(plan), span = scene.parts[2] - scene.sky, top = (scene.parts[3] - scene.sky) / span, n = t.L.length, y = new Float64Array(n), ySky = f(scene.sky), dark = Math.max(1, Math.floor(n / 5)); for (let i = 0; i < n; i++) y[i] = f(t.L[i]);
  const s0 = y[dark >> 1], dev = med(y.slice(0, dark).map(v => Math.abs(v - s0))) * 1.4826, over = s0 * 1.25 + 3 * dev, low = y[Math.floor(n * 0.02)] / Math.max(s0, 1e-6); let a = n; while (a > 0 && y[a - 1] > over) a--;   // the curve only rises, so y is in order
  const object = Math.floor(n * (1 - scene.area)), from = Math.min(a, object), z = new Float64Array(n - from); let full = 0;
  for (let i = from; i < n; i++) {
    const d = t.L[i] - scene.sky, gain = Math.abs(d) > scene.sigma * 0.3 ? Math.max(0, (y[i] - ySky) / d) : 0; z[i - from] = Math.min(1, y[i] + t.extra[i] * gain * colourShare(d, scene.uneven) * (nebula ? paler(d / span, top) : 1)); if (i >= a && z[i - from] > FULL) full++;
  }
  // Faint and middle parts: of the object as marked in the raw data, where goalOf wants them. Bright ones: of what stands out in the picture, as in the user's pictures.
  const seen = z.slice(a - from).sort(), raw = z.slice(object - from).sort(), o = n - a > 8 ? [pct(raw, 25), pct(raw, 60), pct(seen, 95), pct(seen, 99.5)] : [0.01, 0.01, 0.01, 0.01], levels = Object.fromEntries([s0, ...o].map((v, i) => [PARTS[i], v]));
  let grain = 0; scene.at.forEach((x, i) => { const e = Math.max(x * 1e-3, 1e-7); grain = Math.max(grain, (f(x + e) - f(x - e)) / (2 * e) * t.grain[i]); });
  const miss = PARTS.reduce((s, k, i) => s + WEIGHT[i] * ((k === 'faint' || k === 'middle') && levels[k] > goal[k] ? 0.4 : 1) * Math.log(Math.max(levels[k], 1e-4) / goal[k]) ** 2, 0); full /= n;   // a body fuller than wanted matters less than a thin one
  return { levels, dark: low, grain, full, miss, area: (n - a) / n, cost: miss + 12 * Math.max(0, Math.log(DARK / Math.max(low, 0.01))) ** 2 + 8 * Math.max(0, 0.4 * scene.area - (n - a) / n) + 40 * Math.max(0, grain - GRAIN) + full * (nebula ? 60 : 8) };
}
/** Share of its colour a part keeps, by how far it lies above the sky: near the sky level colour is mostly uneven sky. */
export const colourShare = (d, uneven) => 0.3 + 0.7 * clip(d / (5 * uneven + 1e-9), 0, 1);
/**
 * A real core of a nebula eases towards pale: from the bright parts (h = 1) on, down to half its colour at its very brightest (h = top),
 * as in the user's M8, M17, IC1805 and NGC281 (their Bubble keeps more). Not at a fixed height: that made the Bubble's whole body pink. Whether there is one says `top`, the height of the brightest
 * parts: none up to 1.4 (Rosette, NGC7000: colour kept to the very top), a full one from 2.2.
 */
export const paler = (h, top) => 1 - coreShare(top) * clip(Math.log(Math.max(h, 1)) / Math.log(Math.max(top, 1.01)), 0, 1);
export const coreShare = (top) => 0.5 * clip((top - 1.4) / 0.8, 0, 1);

function random(seed) { let s = seed >>> 0; const u = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) }; }
const START = [Math.log(6), 5, 0.3, 0.1, 0.9, 1, 0.8, 0.5, 0.95, 0.5, 0.5, 0.85, 1], SPREAD = [0.8, 1.2, 0.7, 0.12, 0.12, 0.6, 0.6, 0.15, 0.12, 0.6, 0.6, 0.15, 0.12];

function search(passes, before, cost) {
  const r = random(passes), len = 1 + 4 * passes, base = START.slice(0, len), pool = [base]; let best = null;
  if (before) { const v = [...before, ...base.slice(before.length)]; v[len - 4] = 0; pool.push(v); }       // the shorter sequence, the new pass doing nothing yet
  for (let i = 0; i < 60; i++) pool.push(base.map((x, k) => x + SPREAD[k] * 1.5 * r.n()));
  for (const { v: first, c: c0 } of pool.map(v => ({ v, c: cost(v) })).sort((a, b) => a.c - b.c).slice(0, 6)) {
    let v = first, c = c0, s = 1;
    for (let t = 0; t < 450; t++) { const u = v.map((x, k) => r.u() < 0.5 ? x + SPREAD[k] * s * r.n() : x), cu = cost(u); if (cu < c) { v = u; c = cu; s = Math.min(1.5, s * 1.15); } else s = Math.max(0.02, s * 0.985); }
    if (!best || c < best.c) best = { v, c };
  }
  return best;
}

/**
 * Black point and GHS passes for the wanted levels `goal`: { blackPoint, passes, levels, dark, grain, full, miss, cost }.
 * One pass, unless a second or third brings the result clearly nearer. The same data always give the same plan.
 * A plan that climbs like a step (STEEP) is searched for again with that counted in; the levels then give way, not the shape of the object.
 */
export function planStretch(scene, table, goal, { nebula = true } = {}) {
  const full = plan => { const j = judge(plan, scene, table, goal, nebula), steep = steepness(plan, scene); return { ...j, steep, cost: j.cost + 6 * Math.max(0, Math.log(steep / STEEP)) ** 2 + 2 * Math.max(0, Math.log(steep / STEEP)) }; };
  const find = cost => { let use = null, before = null; for (const n of [1, 2, 3]) { const got = search(n, before, v => cost(decode(v, n, scene)).cost); before = got.v; if (!use || got.c < use.c * 0.85 - 0.002) use = { ...got, n }; } const plan = decode(use.v, use.n, scene); return { ...plan, ...full(plan) }; };
  const first = find(p => judge(p, scene, table, goal, nebula)); return first.steep > STEEP ? find(full) : first;
}

/** Which cleaning to use, tries = [{ clean, cost }] in rising strength: the weakest that reaches the wanted levels or does about as well as the best. */
export function chooseCleaning(tries) { const low = Math.min(...tries.map(t => t.cost)); return tries.find(t => t.cost <= Math.max(REACHED, low * 1.25 + 0.01)); }
export const REACHED = 0.02;
/** Would stronger cleaning help? Not when the levels are reached, nor when there is little grain. The search stops well short of the grain limit, so 60 % of it counts already (39 versions of 13 targets: 0.011 and more, or below 0.0095). */
export const needsCleaning = (plan) => plan.cost > REACHED && plan.grain > 0.6 * GRAIN;

const alike = (a, b) => a < 1.1 * b && b < 1.1 * a;
/** Do two pictures look the same? By their bright parts and the middle of the object. */
export const sameLevels = (a, b) => !!a && !!b && alike(a.bright, b.bright) && alike(a.middle, b.middle);

/** Why a planned version is not worth making, { kind, text } (null: make it). others = the levels of the versions made already. */
export function whyNot({ levels: l, grain, full, dark = 1, steep = 1 }, goal, { nebula = true, others = [] } = {}) {
  if (!(l.sky >= 0.055 && l.sky <= 0.095)) return { kind: 'sky', text: `sky at ${l.sky.toFixed(3)}, wanted ${goal.sky}` };
  if (nebula && (l.brightest > FULL || full > 0.004)) return { kind: 'burnt', text: `brightest parts burnt out (${l.brightest.toFixed(2)})` };
  if (dark < 0.5) return { kind: 'cut', text: `dark parts cut out in black (${Math.round(100 * dark)} % of the sky level)` };
  if (l.bright < 0.7 * goal.bright) return { kind: 'dim', text: `object stays too dim (${l.bright.toFixed(2)}, wanted ${goal.bright})` };
  if (steep > 1.25 * STEEP) return { kind: 'cut', text: `object cut out of its surroundings (steepness ${steep.toFixed(1)}, at most ${STEEP})` };
  if (grain > 2 * GRAIN) return { kind: 'grain', text: `too much grain (${grain.toFixed(3)})` };
  if (others.some(o => sameLevels(l, o))) return { kind: 'same', text: 'same as another version' };
  return null;
}
