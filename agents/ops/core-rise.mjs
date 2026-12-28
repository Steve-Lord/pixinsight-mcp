// The core of a galaxy that far outshines its disc (M31). The stretch that shows the disc presses such a core flat: from 70 px out to its centre the light of M31 rises
// twentyfold, in the picture it rose from 0.70 to 0.79, and the picture the user kept, which goes on to 0.90, looked better (2026-12-27). So the core rises once more, in
// lightness alone: the colours keep their strength, and the centre gets paler as it gets brighter.
import { brightness, clamp, soft } from './pixels.mjs';

/** The lightness (CIE L*, 0 to 1) of the centre of a finished core: bright, and below white. */
export const CORE = 0.92;
/** From this part of its height above the sky on the core rises; the steepest it may get there on average, against 1 before. */
const START = 0.85, STEEPEST = 2;
/** px: a core is the brightest place of this size at least; its centre is the brightest point near it, calmed by FINE. */
const WIDE = 12, NEAR = 48, FINE = 3;
/** px: how far a place goes up is told by the light this far around it. Lifted each by its own light, the grain around the core of the Canon's M31 became bright crumbs. */
const AROUND = 8;
/** No channel gets nearer to white: a warm core pales instead, at the same lightness. */
const ROOF = 0.975;

const EDGE = 216 / 24389, linear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), shown = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const f = t => (t > EDGE ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116), back = v => (v ** 3 > EDGE ? v ** 3 : (116 * v - 16) * 27 / 24389);
const XYZ = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]], WHITE = [0.95047, 1, 1.08883], RGB = [[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]];
const lightnessOf = ch => brightness({ ch: ch.map(a => a.map(linear)) }).map(Y => 1.16 * f(Y) - 0.16);

function measure(L, W, H) {
  const wide = soft(L, W, H, Math.max(WIDE, Math.min(W, H) / 40)), calm = soft(L, W, H, FINE);
  let big = 0; for (let k = 1; k < wide.length; k++) if (wide[k] > wide[big]) big = k; const bx = big % W, by = (big / W) | 0; let at = big;
  for (let y = Math.max(0, by - NEAR); y <= Math.min(H - 1, by + NEAR); y++) for (let x = Math.max(0, bx - NEAR); x <= Math.min(W - 1, bx + NEAR); x++) if (calm[y * W + x] > calm[at]) at = y * W + x;
  return { sky: Float32Array.from(L).sort()[L.length >> 2], centre: calm[at], x: at % W, y: (at / W) | 0 };
}

/** The lightness of the sky and of the centre of the core in a finished starless picture, and where that is. */
export const coreHeight = ({ W, H, ch }) => measure(lightnessOf(ch), W, H);

/** Takes the centre of the core up to `top`; what lies below the core stays. Returns { ch, before, after }, the lightness of the centre; `ch` itself when it is up there already. */
export function raiseCore({ W, H, ch }, { top = CORE } = {}) {
  const L = lightnessOf(ch), { sky, centre, x, y } = measure(L, W, H); if (!(centre < top - 0.02 && centre > sky)) return { ch, before: centre, after: centre };
  const light = soft(L, W, H, AROUND), peak = light[y * W + x], from = sky + START * (Math.min(centre, peak) - sky), rise = Math.min(top - centre, (STEEPEST - 1) * (centre - from));
  const up = l => (l <= from ? 0 : l <= peak ? rise * ((l - from) / (peak - from)) ** 2 : rise * (1 - l) / (1 - peak)), out = ch.map(a => Float32Array.from(a));   // a narrow core stands lower in the light around it: that has its own peak
  for (let k = 0; k < L.length; k++) {
    const more = up(light[k]) / 1.16; if (!(more > 0)) continue; const own = ch.map(a => linear(a[k]));   // the same step for X, Y and Z: a* and b* stay
    const xyz = XYZ.map((m, i) => back(f((m[0] * own[0] + m[1] * own[1] + m[2] * own[2]) / WHITE[i]) + more) * WHITE[i]); const c = RGB.map(m => shown(Math.max(0, m[0] * xyz[0] + m[1] * xyz[1] + m[2] * xyz[2])));
    const most = Math.max(...c), roof = Math.max(ROOF, ...ch.map(a => a[k])), grey = shown(xyz[1]), keep = most > roof && grey < roof ? (roof - grey) / (most - grey) : 1; c.forEach((v, i) => { out[i][k] = clamp(grey + keep * (v - grey)); });
  }
  return { ch: out, before: centre, after: coreHeight({ W, H, ch: out }).centre };
}
