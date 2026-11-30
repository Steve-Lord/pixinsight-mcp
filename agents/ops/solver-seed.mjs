// ============================================================================
// ImageSolver seeding (2026-11-30, ImageSolver 6.6.1 / PI 1.9.6 with a Gaia astrometric index).
//
// ImageSolver.initialize(w) loads the LAST run's centre and scale into P.metadata when the image has none
// (IC5146 got M101's centre on 2026-10-30; a keyword-free Bubble copy "solved" only because the previous solve was
// the Bubble). The blind solver ignores any seed that did not come from the image unless the caller marks it as its
// own (P.userSeed). __seedSolver, called right after initialize():
//   - our hint given  -> set it and mark it trusted: the standard solve runs (fast); if its initial alignment
//                         fails, Automatic mode retries blindly when an index is configured;
//   - no hint and the image gave none -> clear the remembered value: blind solve with an index, a clear
//                         "no valid initial center coordinates" error without one.
// Values the image provides itself (keywords, an existing solution) are left alone.
// Blind solving needs the index file set in the Gaia process preferences (gdr3-idx-*.xpsd).
// ============================================================================

export const SEED_FN = `function __seedSolver(P, ra, dec, scale) {
  if (!P.userSeed) P.userSeed = { coordinates: false, scale: false };
  var fromImg = P.seedFromImage || { coordinates: false, scale: false };
  if (ra != null && dec != null && isFinite(ra) && isFinite(dec)) { P.metadata.ra = ra; P.metadata.dec = dec; P.userSeed.coordinates = true; }
  else if (!fromImg.coordinates) { P.metadata.ra = null; P.metadata.dec = null; }
  if (scale != null && scale > 0) { P.metadata.useFocal = false; P.metadata.resolution = scale / 3600; P.userSeed.scale = true; }
  else if (!fromImg.scale) P.metadata.resolution = null;
}
`;

/** Scale brackets for retries: [scale, ...factors x scale], or a single blind attempt when there is no scale. */
export function scaleSeeds(scale, factors) {
  return scale > 0 ? [scale, ...factors.map(f => scale * f)] : [null];
}
