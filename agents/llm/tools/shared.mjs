// Helpers that tools of several subjects use.
import { gateThreshold, TONAL } from '../gate-contract.mjs';
import { checkTonalPresence } from '../../ops/index.mjs';

export function noHaData(brief) { const c = brief?.dataDescription?.channels; return !!c && c.Ha === false && !c.S && !c.O; }

/**
 * WI-14: shared PJSR prelude. PixelMath/process parse failures return executeOn()===false
 * with an 'ok' bridge status, so process-running handlers call execOrThrow() in PJSR.
 * (Plain quotes only: this text is embedded in PJSR source.)
 */
const PJSR_PRELUDE =
  "function execOrThrow(P,v,label){if(!P.executeOn(v)){var hint='';" +
  "try{if(P instanceof PixelMath)hint=' (check for pow() (use exp(e*ln(b))), undeclared symbols (multi-statement expressions need symbols), and $T.R-style channel syntax (use $T[0]))';}catch(e){}" +
  "throw new Error(label+': executeOn returned false -- parameters/expression rejected by PixInsight'+hint);}}\n";

/**
 * Like ctx.pjsr but throws when the PJSR run errors (bridge.pjsr itself never throws;
 * ops modules rely on that). Prepends PJSR_PRELUDE so code can call execOrThrow().
 */
// WI-07b: window-pressure signal (no auto-close). Masks/crop masks do not count toward the limit.
const WINDOW_LIMIT = 12;
function _isAuxWindow(id) { return /crop_mask/i.test(id) || /mask/i.test(id) || /^MGF_/.test(id); }   // MGF_*: masked_galaxy_finish masks (M33 run 158f2dc9 hit the limit on them)
export function summarizeWindows(imgs) {
  const rows = (imgs || []).map(i => {
    const ch = i.channels || i.numberOfChannels || (i.isColor ? 3 : 1);
    return { id: i.id, w: i.width, h: i.height, channels: ch, estMB: Math.round(((i.width || 0) * (i.height || 0) * ch * 4) / 1e6), aux: _isAuxWindow(String(i.id)) };
  });
  const main = rows.filter(r => !r.aux);
  return { rows, count: main.length, totalMB: rows.reduce((a, r) => a + r.estMB, 0) };
}
async function windowPressure(ctx, withRss) {
  const sum = summarizeWindows(await ctx.listImages());
  let rssMB = null;
  if (withRss && typeof ctx.checkMemory === 'function') { try { rssMB = await ctx.checkMemory('window_pressure'); } catch {} }
  return { ...sum, rssMB };
}
/** Refuse text when the open-window count is at/over the limit (agent chooses what to close); null when OK. */
export async function windowRefusal(ctx, op) {
  try {
    const p = await windowPressure(ctx, false);
    if (p.count >= WINDOW_LIMIT) {
      return { type: 'text', text: `REFUSED (${op}): ${p.count} windows already open (limit ${WINDOW_LIMIT}, ~${p.totalMB} MB). Close some first (close_image) — for long-lived references save_variant then close_image, and load_variant on demand. Open views: ${p.rows.filter(r => !r.aux).map(r => r.id).join(', ')}` };
    }
  } catch {}
  return null;
}
export async function windowNote(ctx) {
  try {
    const p = await windowPressure(ctx, false);
    return `\n[Windows open: ${p.count} (~${p.totalMB} MB est.)${p.count > 6 ? ' — keep <=6 full-res windows; close what you no longer need' : ''}]`;
  } catch { return ''; }
}

export async function pjsrOrThrow(ctx, code, label) {
  const r = await ctx.pjsr(PJSR_PRELUDE + code);
  if (r && r.status === 'error') {
    throw new Error(`${label}: ${r.error?.message || r.error || 'PJSR error'}`);
  }
  return r;
}

export function statsLine(stats, label = 'Stats') {
  const med = stats.median?.toFixed(6) ?? '?';
  const max = (stats.max ?? 0).toFixed(4);
  let warn = '';
  if (stats.max > 0.95) warn = ' ⚠️ CLIPPING: max=' + max + ' — actual pixel clipping. Reduce stretch/curves or apply continuous_clamp.';
  else if (stats.max > 0.80) warn = ' ⚡ BRIGHT: max=' + max + ' — core may look bright. Check visually: if internal structure is visible, this is OK. If featureless, apply continuous_clamp.';
  return `${label}: median=${med}, max=${max}${warn}`;
}

/** Per-gate verification tools (WI-05): union for the FINISH REJECTED footer. */
/** WI-06: finish gate -> equivalent check tool / synthetic repair key, and whether a repair policy may act on it. */
/** WI-11: workflow-derived narrowband palette helpers (HOO datasets have no SII). */
export function nbWorkflow(brief) { return brief?.dataDescription?.workflow; }
export function nbPaletteOf(brief) { return nbWorkflow(brief) === 'HOO' ? 'hoo' : undefined; }

/** WI-16: options for the advisory star-field metric: centre radius from profile/brief gates.stars.center_radius_px; known star coordinates captured at star_protected_blend. */
export function starFieldOpts(brief) {
  const r = brief?.processingProfile?.gates?.stars?.center_radius_px ?? brief?.gates?.stars?.center_radius_px;
  const peaks = Array.isArray(brief?._starPeaks) && brief._starPeaks.length ? brief._starPeaks : undefined;
  return { centerRadiusPx: Number.isFinite(r) ? r : undefined, peaks };
}

// No denoise after the star blend (2026-11-23, Veil run 928ea181: run_nxt x3 on the starred composition turned the
// brightest star's point core (star layer 0.89) into a soft grey blob (0.61); critic "stars look pasted on").
// NXT on stars smears the cores; denoise the STARLESS composition right before star_protected_blend instead.
// Views that hold blended stars are tracked on the brief and the flag follows clones, restores and saved variants.
export function starsBlendedIn(brief, viewId) { return !!(viewId && brief?._starsBlended?.[viewId]); }
export function markStarsBlended(brief, viewId, on) {
  if (!brief || !viewId) return;
  if (!brief._starsBlended) brief._starsBlended = {};
  if (on) brief._starsBlended[viewId] = true; else delete brief._starsBlended[viewId];
}

/** Star layers that curve_stars has stretched: it works on a linear one only. The mark goes where the layer goes. */
export function starsCurvedIn(brief, viewId) { return !!(viewId && brief?._starsCurved?.[viewId]); }
export function markStarsCurved(brief, viewId, on) {
  if (!brief || !viewId || (!on && !brief._starsCurved)) return; brief._starsCurved ||= {}; if (on) brief._starsCurved[viewId] = true; else delete brief._starsCurved[viewId];
}

/** A finished picture is changed on its starless layer: is what is handed in still without its stars? A saved version knows it itself. */
export function starsLeftOut(brief, variant, viewId) {
  if (brief?.warmStart?.view !== 'starless' || brief.dataDescription?.starless) return false;
  return !(variant ? variant.params?.starsBlended : starsBlendedIn(brief, viewId));
}

// Views that hold picture B, the winning stretch with the fixed steps done (agents/llm/picture-b.mjs). The mark goes where the
// picture goes, like the one above; fixedStepRefusal (tools.mjs) reads it.
export function holdsPictureB(brief, viewId) { return !!(viewId && brief?._holdsPictureB?.[viewId]); }
export function markPictureB(brief, viewId, on) {
  if (!brief || !viewId || (!on && !brief._holdsPictureB)) return;
  brief._holdsPictureB ||= {}; if (on) brief._holdsPictureB[viewId] = true; else delete brief._holdsPictureB[viewId];
}
export async function isWorkingImage(ctx, brief, viewId) {
  if (!viewId || /mask|star|_M$|__/i.test(viewId) || !brief?._inventory?.zones) return false;
  const r = await ctx.pjsr(`var w = ImageWindow.windowById('${viewId}'); if (w.isNull) 'null'; else { var i = w.mainView.image; JSON.stringify({ c: i.isColor, w: i.width, h: i.height, m: i.median() }); }`);
  const o = (() => { try { return JSON.parse(r.outputs?.consoleOutput?.trim() || 'null'); } catch { return null; } })();
  if (!o || !o.c) return false;
  const [cx, cy] = brief._inventory.centre || [0, 0];
  // the subject centre must lie inside the image, and the image must be full-size (not a crop/thumbnail). The old
  // "w > 1.6 cx" assumed a centred subject and rejected every M81 view (centre x 4596 in a 5890 px frame, 2026-11-08).
  const fw = brief._inventory.frameW, fh = brief._inventory.frameH;
  const sizeOk = (fw && fh) ? (o.w === fw && o.h === fh) : (Math.min(o.w, o.h) >= 1000);
  return o.m > 0.03 && o.m < 0.35 && cx < o.w && cy < o.h && sizeOk;
}

// Auto-checkpoint of big tonal gains (2026-12-07, M33 a5cd2001): a run_curves lift at seq 55 was the brightest state of
// the run, but the agent stopped to report before saving it; the unattended nudge resumed it and it reloaded the older
// variant_02. When a tone tool raises the tonal separation or the subject's net brightness by more than
// TONAL_CHECKPOINT_RISE over the newest saved variant, the state is saved as a variant at once (unattendedNudgeText
// names the newest one on resume).
/**
 * trim_disc_hue maths (2026-12-07, M33 a5cd2001 rebuild): the colour gates led the agent to an S curve over the whole
 * galaxy (top 1 -> 0.85), halving saturation everywhere. By hand, a lilac fix + blue-only trim took blue p90 S
 * 0.40 -> 0.28 and overall p50 0.20 -> 0.15 with luminance unchanged. discHueFix is the per-pixel reference.
 */
export function discHueOpts(input = {}) {
  const c = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : d));
  return { lilac: c(input.lilac_fix, 0, 1, 0.5), blueTrim: c(input.blue_trim, 0, 0.6, 0.35), margin: c(input.blue_margin, 0.02, 0.1, 0.04) };
}
export function discHueFix([r, g, b], o = discHueOpts()) {
  const gl = (b >= g && r > g) ? g + o.lilac * (Math.min(r, b) - g) : g;
  const y = 0.2126 * r + 0.7152 * gl + 0.0722 * b;
  const w = Math.min(1, Math.max(0, (b - Math.max(r, gl)) / Math.max(o.margin * b, 1e-6)));
  const k = 1 - o.blueTrim * w;
  return [y + (r - y) * k, y + (gl - y) * k, y + (b - y) * k];
}
export function discHueFixExpressions(o = discHueOpts()) {
  const pre = `r0 = $T[0]; g0 = $T[1]; b0 = $T[2]; gl = iif(b0 >= g0 && r0 > g0, g0 + ${o.lilac}*(min(r0,b0) - g0), g0); ` +
    `Y = 0.2126*r0 + 0.7152*gl + 0.0722*b0; w = min(1, max(0, (b0 - max(r0,gl))/max(${o.margin}*b0, 0.000001))); k = 1 - ${o.blueTrim}*w; `;
  return { symbols: 'r0,g0,b0,gl,Y,w,k', r: `${pre}Y + (r0 - Y)*k`, g: `${pre}Y + (gl - Y)*k`, b: `${pre}Y + (b0 - Y)*k` };
}
export async function measureTonalState(ctx, brief, viewId) {
  try {
    const minSep = gateThreshold(brief?.processingProfile, 'tonal.min_separation', TONAL);
    const t = await checkTonalPresence(ctx, viewId, brief?.target?.classification || 'unknown', minSep);
    if (!Number.isFinite(t?.separation) || !Number.isFinite(t?.subject_median)) return null;
    const bg = t.background_median ?? 0;
    return { separation: t.separation, subject: t.subject_median, background: t.background_median ?? null, net: t.subject_median - bg,
      ...(Number.isFinite(t.subject_p90) && bg > 0 ? { contrast90: (t.subject_p90 - bg) / bg } : {}) };
  } catch { return null; }
}
