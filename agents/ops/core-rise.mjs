// The core of a galaxy that far outshines its disc (M31). The stretch that shows the disc presses such a core flat: from 70 px out to its centre the light of M31 rises
// twentyfold, in the picture it rose from 0.70 to 0.79, and the picture the user kept, which goes on to 0.90, looked better (2026-12-27). So the core rises once more, by a
// curve on the lightness alone: the colours keep their strength, and the centre gets paler as it gets brighter.
import { brightness, soft } from './pixels.mjs';

/** The lightness (CIE L*, 0 to 1) of the centre of a finished core: bright, and below white. */
export const CORE = 0.92;
/** From this part of its height above the sky on the core rises; the steepest it may get there on average, against 1 before. */
const START = 0.85, STEEPEST = 2;
/** px: a core is the brightest place of this size at least; its centre is the brightest point near it, calmed by FINE. */
const WIDE = 12, NEAR = 48, FINE = 3;

const linear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), lightness = Y => (Y > 216 / 24389 ? 1.16 * Math.cbrt(Y) - 0.16 : 24389 / 2700 * Y);

/** The lightness of the sky and of the centre of the core in a finished starless picture, and where that is. */
export function coreHeight({ W, H, ch }) {
  const L = brightness({ ch: ch.map(a => a.map(linear)) }).map(lightness), wide = soft(L, W, H, Math.max(WIDE, Math.min(W, H) / 40)), calm = soft(L, W, H, FINE);
  let big = 0; for (let k = 1; k < wide.length; k++) if (wide[k] > wide[big]) big = k; const bx = big % W, by = (big / W) | 0; let at = big;
  for (let y = Math.max(0, by - NEAR); y <= Math.min(H - 1, by + NEAR); y++) for (let x = Math.max(0, bx - NEAR); x <= Math.min(W - 1, bx + NEAR); x++) if (calm[y * W + x] > calm[at]) at = y * W + x;
  return { sky: Float32Array.from(L).sort()[L.length >> 2], centre: calm[at], x: at % W, y: (at / W) | 0 };
}

/** Points for a curve on the lightness that takes the centre up to `top`; what lies below the core stays. null when it is up there already, or was not measured. */
export function coreCurve(height, top = CORE) {
  const { sky, centre } = height || {}; if (!(centre < top - 0.02 && centre > sky)) return null;
  const from = sky + START * (centre - sky), room = centre - from, rise = Math.min(top - centre, (STEEPEST - 1) * room), r = v => +v.toFixed(4);
  return [[0, 0], [from / 2, from / 2], [0.93 * from, 0.93 * from], [from, from], ...[1 / 3, 2 / 3, 1].map(t => [from + t * room, from + t * room + t * t * rise]), [1, 1]].map(([x, y]) => [r(x), r(y)]);
}
