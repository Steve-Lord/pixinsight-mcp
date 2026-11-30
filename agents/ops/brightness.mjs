// ============================================================================
// Final brightness (sky level) target, anchored to images the user approved (2026-11-30).
//
// Agentic runs drift: with identical configs the Bubble exported at sky 0.084 then 0.073, M45 at 0.071 (critic 7.0,
// the user's best) then 0.088 and 0.096 (critic 6.3, "lifted, mottled dust"). The prep stretch target barely matters:
// the agent's later steps set the final level. No absolute number goes in the config:
//   1. an approved image of the SAME target (registry agents/calibration/approved-images.json) -> band = its sky
//      level +-12 %; the finish gate blocks beyond the nudge's reach and the export nudges into the band;
//   2. else approved images of the same CLASS -> band = [min x0.88, max x1.12], advisory (warn + nudge);
//   3. else nothing new (the existing background.min_level floor still applies).
// Optional relative override: config `brightness`: "+10%", "-5%", "brighter" (+10 %), "darker" (-10 %).
// The quantity is measureBackgroundFloor().bgLevel (64 px block sky level), the same as the floor gate.
// ============================================================================
import fs from 'fs';

export const BAND_HALF = 0.12;      // +-12 % around the approved sky level
export const NUDGE_MAX = 0.25;      // the export nudge moves the sky level by at most 25 %

/** Relative brightness setting -> multiplier. null/undefined -> 1. Throws on anything else. */
export function parseBrightnessNudge(v) {
  if (v == null || v === '') return 1;
  if (typeof v === 'number') throw new Error(`brightness must be relative ("+10%", "brighter", "darker"), not a number (${v}): the level comes from your approved image`);
  const s = String(v).trim().toLowerCase();
  if (s === 'brighter') return 1.10;
  if (s === 'darker') return 0.90;
  const m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*%$/);
  if (m && Math.abs(+m[1]) <= 50) return 1 + +m[1] / 100;
  throw new Error(`brightness must be "brighter", "darker" or a relative percentage like "+10%" (got ${JSON.stringify(v)})`);
}

const norm = s => String(s || '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();

/** Approved registry entries for this target (newest last) and for its class (other targets). Pure. */
export function findReferences(registry, targetName, classification, exists = fs.existsSync) {
  const ok = (registry?.entries || []).filter(e => e.verdict === 'approved' && e.path && exists(e.path));
  const t = norm(targetName);
  const isTarget = e => (e.target ? norm(e.target) === t : norm(String(e.id || '').replace(/_[^_]+$/, '')) === t);
  return { target: ok.filter(isTarget), cls: ok.filter(e => !isTarget(e) && e.classification === classification) };
}

/** Band from measured reference sky levels. Pure. */
export function bandFromReferences({ targetSky = [], classSky = [], factor = 1 }) {
  if (targetSky.length) {
    const c = targetSky[targetSky.length - 1] * factor;   // newest approval wins
    return { source: 'approved target image', centre: c, lo: c * (1 - BAND_HALF), hi: c * (1 + BAND_HALF), blocking: true };
  }
  if (classSky.length) {
    const lo = Math.min(...classSky) * (1 - BAND_HALF) * factor, hi = Math.max(...classSky) * (1 + BAND_HALF) * factor;
    return { source: 'approved images of this class', centre: (lo + hi) / 2, lo, hi, blocking: false };
  }
  return null;
}

/** Where the export nudge should put the sky: unchanged inside the band; else a quarter of the way into the band from
 * the nearer edge, capped at NUDGE_MAX relative change. Pure. */
export function nudgeTarget(sky, band) {
  if (!band || !(sky > 0) || (sky >= band.lo && sky <= band.hi)) return null;
  const into = 0.25 * (band.hi - band.lo);
  const want = sky > band.hi ? band.hi - into : band.lo + into;
  return Math.min(sky * (1 + NUDGE_MAX), Math.max(sky * (1 - NUDGE_MAX), want));
}

/** Midtones-transfer balance m with mtf(m, x) = y (PixelMath mtf(m, x) = (m-1)x / ((2m-1)x - m)). Pure. */
export function mtfBalanceFor(x, y) {
  const m = x * (y - 1) / (2 * x * y - x - y);
  if (!(m > 0 && m < 1)) throw new Error(`no midtones balance maps ${x} to ${y}`);
  return m;
}

/** Gate verdict for a measured sky level. Pure. */
export function skyLevelVerdict(sky, band) {
  if (!band) return null;
  if (sky >= band.lo && sky <= band.hi) return { ok: true };
  const off = sky > band.hi ? sky / band.hi - 1 : 1 - sky / band.lo;
  return { ok: false, off, beyondNudge: off > NUDGE_MAX, direction: sky > band.hi ? 'bright' : 'dark' };
}

// ---------------------------------------------------------------- PixInsight runners
async function skyOfFile(ctx, file, measure) {
  const id = 'BR_REF';
  const r = await ctx.pjsr(`var o = ImageWindow.windowById('${id}'); if (!o.isNull) o.forceClose(); var a = ImageWindow.open(${JSON.stringify(file)}); for (var i = 1; i < a.length; i++) a[i].forceClose(); a[0].mainView.id = '${id}'; 'ok';`);
  if (r.status === 'error') throw new Error(`cannot open ${file}`);
  try { return (await measure(ctx, id)).bgLevel; }
  finally { await ctx.pjsr(`var o = ImageWindow.windowById('${id}'); if (!o.isNull) o.forceClose(); 'ok';`).catch(() => {}); }
}

/** Resolve the band at run start (measures the reference images in PixInsight). */
export async function resolveBrightnessBand(ctx, { registry, targetName, classification, nudge, measure, log = () => {} }) {
  const factor = parseBrightnessNudge(nudge);
  const refs = findReferences(registry, targetName, classification);
  const targetRefs = refs.target.slice(-1), classRefs = refs.cls.slice(-6);
  const targetSky = [], classSky = [];
  for (const e of targetRefs) { try { targetSky.push(await skyOfFile(ctx, e.path, measure)); } catch (err) { log(`  brightness: ${e.id}: ${err.message}`); } }
  if (!targetSky.length) for (const e of classRefs) { try { classSky.push(await skyOfFile(ctx, e.path, measure)); } catch (err) { log(`  brightness: ${e.id}: ${err.message}`); } }
  const band = bandFromReferences({ targetSky, classSky, factor });
  if (band) band.refs = (targetSky.length ? targetRefs : classRefs).map(e => e.id);
  if (band) band.factor = factor;
  return band;
}

/** Nudge a finished (non-linear) view's sky level into the band with a midtones transfer on all channels. */
export async function applySkyNudge(ctx, viewId, band, measure) {
  const sky0 = (await measure(ctx, viewId)).bgLevel, want = nudgeTarget(sky0, band);
  if (want == null) return { applied: false, sky: sky0 };
  const m = mtfBalanceFor(sky0, want);
  const r = await ctx.pjsr(`var P = new PixelMath; P.expression = 'mtf(${m.toFixed(6)}, $T)'; P.useSingleExpression = true; P.createNewImage = false; P.rescale = false; P.truncate = true;
    if (!P.executeOn(ImageWindow.windowById('${String(viewId).replace(/'/g, '')}').mainView)) throw new Error('sky nudge PixelMath failed'); 'ok';`);
  if (r.status === 'error') throw new Error('sky nudge: ' + (r.error?.message || r.message));
  const sky1 = (await measure(ctx, viewId)).bgLevel;
  return { applied: true, sky0, want, sky: sky1, m };
}
