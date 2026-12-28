// The core of a galaxy that filled the camera (M31 with 300 s at the Canon, 2026-12-27). Full channels all stand at the same height, and the colour balance then turns
// that pink: a colour no star light has. The colour of such a core is lost; it takes that of the galaxy right around it, while the picture is linear. Its light stays as it is.
// The same for a green one: where the pictures of two cameras were blended, their nuclei did not fit together (M31, 2026-12-27).
import { median, onViews, ramp, soft } from './pixels.mjs';

/** SEEN: green so far below (or above) what it is around the core, against the height above the sky, is no star light; CLEAN: from here on outwards it is. Radii in pixels. */
const SEEN = 0.05, CLEAN = 0.015, ODD = 0.03, STEP = 2, REACH = 96, AROUND = 60, MIDDLE = 6, RING = 6, BLOCK = 16, CLEAR = 20;

/** The brightest place of the picture on the scale of a core; a gas cloud in an arm may hold brighter pixels. */
function centreOf(light, W, H) {
  const wide = soft(light, W, H, Math.max(BLOCK, Math.min(W, H) / 40)), calm = soft(light, W, H, 3); let k0 = 0; for (let k = 1; k < wide.length; k++) if (wide[k] > wide[k0]) k0 = k;
  const cx = k0 % W, cy = (k0 / W) | 0, r = 3 * BLOCK; let best = k0; for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) if (calm[y * W + x] > calm[best]) best = y * W + x; return best;
}

/** The picture is linear and without stars. Returns { ch, radius, x, y }: radius of what was mended, or null and `ch` itself. */
export function mendCore({ W, H, ch }) {
  const none = { ch, radius: null }; if (ch.length !== 3) return none; const every = Math.max(1, Math.floor(ch[0].length / 60000)), dark = ch.map(a => { const s = []; for (let k = 0; k < a.length; k += every) s.push(a[k]); s.sort((p, q) => p - q); return [s[Math.floor(s.length * 0.1)], s[s.length >> 1]]; }), sky = dark.map(d => d[0]);
  const light = ch[0].map((v, k) => (v - sky[0] + ch[1][k] - sky[1] + ch[2][k] - sky[2]) / 3), peak = centreOf(light, W, H), px = peak % W, py = (peak / W) | 0, spread = dark.reduce((s, d) => s + d[1] - d[0], 0) / 3; if (!(light[peak] > CLEAR * spread && light[peak] > 0)) return none;
  const rings = Array.from({ length: REACH / STEP }, () => [[], [], []]), each = (reach, run) => { for (let y = Math.max(0, py - reach); y <= Math.min(H - 1, py + reach); y++) for (let x = Math.max(0, px - reach); x <= Math.min(W - 1, px + reach); x++) { const r = Math.hypot(x - px, y - py); if (r < reach) run(y * W + x, r); } };
  each(REACH, (k, r) => ch.forEach((a, c) => rings[Math.floor(r / STEP)][c].push(a[k] - sky[c]))); const colour = rings.map(r => r.map(v => (v.length ? median(v) : 0))), pink = colour.map(c => ((c[0] + c[2]) / 2 - c[1]) / Math.max(...c, 1e-9)), steady = median(pink.slice(AROUND / STEP));
  if (!(steady < ODD) || Math.abs(median(pink.slice(0, MIDDLE / STEP)) - steady) < SEEN) return none; let first = AROUND / STEP; while (first > 0 && Math.abs(pink[first - 1] - steady) < CLEAN) first--; if (first + RING / STEP > AROUND / STEP) return none;   // from outside in: the last ring that still has the colour of the galaxy
  const from = first * STEP, ring = [0, 1, 2].map(c => median(colour.slice(first, first + RING / STEP).map(v => v[c] / Math.max(...v)))), top = ring.indexOf(Math.max(...ring)), out = ch.map(a => Float32Array.from(a));
  each(from + RING, (k, r) => { const w = 1 - ramp(r, from, from + RING), h = ch[top][k] - sky[top]; if (h > 0) out.forEach((a, c) => { if (c !== top) a[k] += w * (sky[c] + h * ring[c] / ring[top] - a[k]); }); }); return { ch: out, radius: from, x: px, y: py };
}

/** The same on an open linear starless view. */
export async function mendFullCore(ctx, viewId, io = onViews) { const img = await io.read(ctx, viewId), r = mendCore(img); if (r.radius == null) return { applied: false }; await io.write(ctx, viewId, { ...img, ch: r.ch }); return { applied: true, radius: r.radius, x: r.x, y: r.y }; }
export const coreReport = (id, r) => (r.applied ? `  Core of the galaxy in ${id}: no star light has the colour it had within ${r.radius} px of (${r.x}, ${r.y}) (it filled the camera, or two pictures were blended there); it has the colour of what lies around it now` : `  Core of the galaxy in ${id}: nothing to mend`);
