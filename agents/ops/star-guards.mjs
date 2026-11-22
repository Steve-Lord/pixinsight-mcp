/**
 * Star-layer guardrails for the giga agent on broadband (non-narrowband) targets.
 *
 * The old Stars-branch "soft rolloff" (knee 0.65, slope 0.46) capped the star layer at 0.81, and the agent then
 * blended it at 0.45-0.7: dim, grey stars on M33 (1a1e827c), M17 (21dc51c2) and the
 * Veil (d95e5db4). Re-blending M17's own star layer with a top-0.95 rolloff at the profile defaults (0.95,
 * 0.55/0.75/0.1) gave crisp white cores without bloat. These guards keep the agent from re-creating the dim look.
 * Pure functions; wired in agents/llm/tools.mjs buildToolSet.
 */

export const STAR_MIN_TOP = 0.92;        // a star-layer curve may not cap the brightest stars below this
export const STAR_MIN_STRENGTH = 0.8;    // star_protected_blend strength floor (or the profile cap, if lower)
// Profiles whose stars should sit back (stars.prominence 'subdued', e.g. supernova_remnant): the 0.8 floor kept the
// dense Cygnus field over the Eastern Veil (16253fe9) at full strength against a 'subdued' brief, burying the faint
// filaments. The grey-star failure the floor guards against came from the 0.81 rolloff cap (now refused, top >= 0.92),
// so a 0.6 blend of a full-top star layer still gives white cores.
export const STAR_MIN_STRENGTH_SUBDUED = 0.6;
export const STAR_ROLLOFF = { knee: 0.80, slope: 0.70 }; // iif($T > 0.80, 0.80 + ($T-0.80)*0.70, $T) -> top 0.94

export function starRolloffExpr() {
  return `iif($T > ${STAR_ROLLOFF.knee}, ${STAR_ROLLOFF.knee} + ($T - ${STAR_ROLLOFF.knee}) * ${STAR_ROLLOFF.slope}, $T)`;
}

/** True when the star guards apply to this brief (broadband targets with stars). */
export function starGuardsEnabled(brief) {
  if (!brief) return false;
  if (brief.dataDescription?.narrowband || brief.dataDescription?.starless) return false;
  return brief.processingProfile?.stars?.prominence !== 'none_if_starless';
}

/** run_curves on a star layer: null when allowed, else the refusal text. Non-star views always pass. */
export function starCurveRefusal(input = {}) {
  const v = String(input.view_id || '');
  if (!/star/i.test(v) || !['RGB', 'L'].includes(input.channel)) return null;
  const pts = Array.isArray(input.points) ? input.points : [];
  if (!pts.length) return null;
  const top = pts.reduce((a, p) => (p[0] >= a[0] ? p : a), pts[0]);
  if (top[0] >= 0.99 && top[1] < STAR_MIN_TOP)
    return `run_curves REFUSED (star guard): this star-layer curve caps the brightest stars at ${top[1]} (< ${STAR_MIN_TOP}). ` +
      `Capped star layers blend in as dim grey dots (M33 1a1e827c, M17 21dc51c2, Veil d95e5db4: rolloff to 0.81/0.70). ` +
      `Keep the top >= ${STAR_MIN_TOP}, e.g. [[0,0],[0.7,0.7],[1,0.95]], or the PixelMath rolloff "${starRolloffExpr()}". ` +
      `For a "reduced" candidate, lower the faint end instead (e.g. [[0,0],[0.2,0.1],[0.6,0.55],[1,0.95]]): fewer small stars, same bright cores.`;
  return null;
}

/**
 * star_protected_blend strength floor. Core thresholds are left to the agent: galaxy runs lower them on purpose to keep
 * star light off the core (M33 core_structure / core texture gates). Returns { input, note }.
 */
export function starBlendInput(input = {}, starProfile = {}) {
  const out = { ...input }, notes = [];
  const cap = typeof starProfile.screen_blend_strength === 'number' ? starProfile.screen_blend_strength : 1;
  const subdued = starProfile.prominence === 'subdued';
  const floor = Math.min(subdued ? STAR_MIN_STRENGTH_SUBDUED : STAR_MIN_STRENGTH, cap);
  if (typeof out.strength === 'number' && out.strength < floor) { notes.push(`strength ${out.strength} -> ${floor}`); out.strength = floor; }
  if (!notes.length) return { input, note: '' };
  return {
    input: out,
    note: `\n[star guard] raised ${notes.join(', ')}: weaker blends left the stars dim and grey ` +
      `(M33 1a1e827c, M17 21dc51c2). Star cores near 0.98 after the blend are normal; do not answer them by dimming the stars.` +
      (subdued ? ` For a dense field, thin the faint stars with the "reduced" toe curve on the star layer instead.` : ''),
  };
}
