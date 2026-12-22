// A made-up sky, photographed by panels with a known scale, tilt, gain and offset. For the widefield tests.
import { toGalactic, toEquatorial } from '../agents/ops/widefield.mjs';

export const D = Math.PI / 180, wrap = a => ((a + 540) % 360) - 180;
export function random(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }

export const sky = (l, b, c) => 0.05 + 0.02 * Math.sin(l / 3 + c) * Math.cos(b / 4) + 0.01 * Math.cos(l / 1.7 - b / 2.3 + 2 * c);
/** centre (l, b) and tilt in degrees; pixel value = (sky - offset) / gain, so the gain and offset are what a match should find. */
export function panel(id, l0, b0, { W = 400, H = 320, arcsec = 90, tilt = 0, gain = [1, 1, 1], offset = [0, 0, 0], noise = 1e-4, seed = 7, blob = null, ...more } = {}) {
  const s = arcsec / 3600, ct = Math.cos(tilt * D), st = Math.sin(tilt * D), rnd = random(seed);
  const toSky = (x, y) => { const u = (W / 2 - x) * s, v = (H / 2 - y) * s; return [l0 + u * ct - v * st, b0 + u * st + v * ct]; };
  const toPixel = (l, b) => { const dl = wrap(l - l0), db = b - b0, u = dl * ct + db * st, v = -dl * st + db * ct; return [W / 2 - u / s, H / 2 - v / s]; };
  const ch = [0, 1, 2].map(c => { const a = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [l, b] = toSky(x, y);
    let v = sky(l, b, c) + noise * (rnd() - 0.5); if (blob && Math.hypot(x - blob[0], y - blob[1]) < blob[2]) v += 0.4; a[y * W + x] = (v - offset[c]) / gain[c]; } return a; });
  const edge = []; for (let k = 0; k <= 80; k++) { const t = k / 80; edge.push([t * (W - 1), 0], [W - 1, t * (H - 1)], [(1 - t) * (W - 1), H - 1], [0, (1 - t) * (H - 1)]); }
  return { id, W, H, ch, pixelScale: arcsec, match: 'per-channel', edges: edge.map(([x, y]) => { const [l, b] = toSky(x, y); return toEquatorial(l * D, b * D); }),
    pixelOf: ([ra, dec]) => { const [l, b] = toGalactic(ra, dec); return toPixel(l / D, b / D); }, ...more };
}
export const chain = () => [
  panel('A', 30, 0, { seed: 1 }), panel('B', 35.5, 0.6, { seed: 2, tilt: 8, gain: [0.7, 0.8, 0.9], offset: [0.004, -0.002, 0.003] }),
  panel('C', 41, 0, { seed: 3, tilt: -5, gain: [1.3, 1.1, 0.8], offset: [-0.003, 0.005, 0] }), panel('D', 46.5, -0.6, { seed: 4, gain: [0.9, 1.2, 1.4], offset: [0.002, 0.002, -0.004] }),
];
