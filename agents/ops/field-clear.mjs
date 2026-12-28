// ============================================================================
// How clear each place of a Milky Way field is (2026-12-28).
//
// The grain of such a field is far from even: where the darkening of the lens is made up for it is up to three times stronger, and a field low in the sky has weaker clouds. In Sagittarius
// (70D) it is 0.19 to 0.35 of the height of the clouds, in Aquila (30D) 0.08 to 0.19. One strength for the whole picture then makes hard patches and blotches at one end or a soft picture at the
// other. So the grain is measured place by place in the linear starless picture, as a part of the height of the clouds, and every later step asks this map.
// Small grids are kept as { B, w, h, ... }: one value for every B px.
// ============================================================================
import { clamp, lum, ramp, soft } from './pixels.mjs';
import { levelsOf } from './tone.mjs';

/** Fully clear up to `full`, not at all from `none` on: grain as a part of the height of the clouds. eye: so much of it is left at most when an unclear place is smoothed; at 0.03 the clouds of Sagittarius were softer than their grain asks for. */
export const CLEAR = Object.freeze({ block: 24, full: 0.1, none: 0.35, eye: 0.05 });
const APART = 3, SMOOTH = 1.5, WIDEST = 6;

const middle = a => Float32Array.from(a).sort()[a.length >> 1];

/** `img` linear, starless, `pedestal` = the level of nothing. Returns { B, w, h, grain, clear, height }. The grain is read from differences between pixels APART px apart: neighbours share it after star removal and sharpening. */
export function clearMap({ W, H, ch }, { pedestal = 0, B = CLEAR.block } = {}) {
  const w = Math.ceil(W / B), h = Math.ceil(H / B), light = new Float32Array(w * h), rough = new Float32Array(w * h), L = ch[0].map((v, k) => 0.2126 * v + 0.7152 * ch[1][k] + 0.0722 * ch[2][k]);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const v = [], d = []; for (let y = j * B; y < Math.min(H, (j + 1) * B); y++) for (let x = i * B; x < Math.min(W, (i + 1) * B); x++) { const k = y * W + x; if (!(L[k] > 0)) continue; v.push(L[k]); if (x + APART < W && L[k + APART] > 0) d.push(Math.abs(L[k + APART] - L[k])); if (y + APART < H && L[k + APART * W] > 0) d.push(Math.abs(L[k + APART * W] - L[k])); }
    const o = j * w + i; light[o] = v.length > 20 ? middle(v) - pedestal : NaN; rough[o] = d.length > 20 ? 1.4826 * middle(d) / Math.SQRT2 : NaN;
  }
  const seen = Float32Array.from(light.filter(Number.isFinite)).sort(), at = p => seen[Math.floor(p * (seen.length - 1))], height = Math.max(at(0.97) - at(0.03), 1e-12), usual = middle(rough.filter(Number.isFinite)); for (let o = 0; o < rough.length; o++) if (!Number.isFinite(rough[o])) rough[o] = usual;
  // the grain changes slowly over the field; single blocks with the edge of a cloud or the rest of a star count for nothing
  const calm = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const near = []; for (let y = Math.max(0, j - 2); y <= Math.min(h - 1, j + 2); y++) for (let x = Math.max(0, i - 2); x <= Math.min(w - 1, i + 2); x++) near.push(rough[y * w + x]); calm[j * w + i] = middle(near); }
  const grain = soft(calm, w, h, SMOOTH).map(v => v / height); return { B, w, h, height, grain, clear: grain.map(v => 1 - ramp(v, CLEAR.full, CLEAR.none)) };
}

/** The value of a small grid at a pixel, by straight lines between the middles of its blocks. */
export function onGrid(a, { B, w, h }) {
  return (x, y) => { const u = clamp((x + 0.5) / B - 0.5, 0, w - 1), v = clamp((y + 0.5) / B - 0.5, 0, h - 1), i = Math.min(w - 2, Math.floor(u)), j = Math.min(h - 2, Math.floor(v)), p = u - i, q = v - j, k = j * w + i; return (a[k] * (1 - p) + a[k + 1] * p) * (1 - q) + (a[k + w] * (1 - p) + a[k + w + 1] * p) * q; };
}
export const clearAt = (map, x, y) => onGrid(map.clear, map)(x, y);

/** `after` where the picture is clear, `before` where it is not. Returns the channels. */
export function byClearness({ W, H, ch }, after, map) { const at = onGrid(map.clear, map), part = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) part[y * W + x] = at(x, y); return ch.map((a, c) => a.map((v, k) => v + part[k] * (after.ch[c][k] - v))); }

/**
 * Every place of a stretched starless picture as sharp as its grain allows: smoothed over so many px that no more than CLEAR.eye of the height of the clouds is left of it, `clear` places not at all.
 * Black borders stay black. Returns the channels.
 */
export function softenUnclear({ W, H, ch }, map) {
  const sizes = [1.5, 3, WIDEST], grain = onGrid(map.grain, map), clear = onGrid(map.clear, map), there = ch[0].map((v, k) => (v > 0 || ch[1][k] > 0 || ch[2][k] > 0 ? 1 : 0)), cover = sizes.map(s => soft(there, W, H, s)), how = new Float32Array(W * H), part = new Float32Array(W * H);
  // white grain under a Gaussian of s px falls to 1 / (3.54 s)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, s = clamp(grain(x, y) / CLEAR.eye / 3.54, sizes[0], WIDEST); how[k] = s <= sizes[1] ? (s - sizes[0]) / (sizes[1] - sizes[0]) : 1 + (s - sizes[1]) / (sizes[2] - sizes[1]); part[k] = there[k] ? 1 - clear(x, y) : 0; }
  return ch.map(a => { const s = sizes.map((r, i) => soft(a, W, H, r).map((v, k) => (cover[i][k] > 0 ? v / cover[i][k] : 0))); return a.map((v, k) => { if (!part[k]) return v; const i = Math.min(1, Math.floor(how[k])), f = how[k] - i; return v + part[k] * (s[i][k] * (1 - f) + s[i + 1][k] * f - v); }); });
}

/** The wide haze: the light even the darkest fifth of the places within `around` (a part of the picture's size) have. */
const HAZE = { around: 0.074, dark: 0.2 };
/**
 * Takes `part` of the wide haze between the clouds of a stretched starless field back, so that clouds and dust lanes stand apart. The light of such a field lies low and wide, and no single curve sets its clouds off: what darkens the
 * haze darkens them too (Aquila). A cloud keeps its height above its surroundings; the ground, lanes as dark as it and colours stay. Meant for once: a second time takes the same part of what is left. Returns { ...img, ch }.
 */
export function lessHaze(img, { part }) {
  const { W, H, ch } = img, B = CLEAR.block, w = Math.ceil(W / B), h = Math.ceil(H / B), ground = levelsOf(img)?.sky, L = ch[0].map((v, k) => lum(v, ch[1][k], ch[2][k])); if (!(part > 0) || !(ground > 0)) return { ...img };
  const over = new Float32Array(w * h), there = new Uint8Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = [], y1 = Math.min(H, (j + 1) * B), x1 = Math.min(W, (i + 1) * B); for (let y = j * B; y < y1; y += 2) for (let x = i * B; x < x1; x += 2) if (L[y * W + x] > 0) v.push(L[y * W + x]); if (v.length * 8 < (y1 - j * B) * (x1 - i * B)) continue; there[j * w + i] = 1; over[j * w + i] = Math.max(0, middle(v) - ground); }
  const R = Math.max(2, Math.round(HAZE.around * Math.sqrt(W * H) / B)), low = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = []; for (let y = Math.max(0, j - R); y <= Math.min(h - 1, j + R); y++) for (let x = Math.max(0, i - R); x <= Math.min(w - 1, i + R); x++) if (there[y * w + x] && (x - i) ** 2 + (y - j) ** 2 <= R * R) v.push(over[y * w + x]); low[j * w + i] = v.length ? Float32Array.from(v).sort()[Math.floor(HAZE.dark * v.length)] : 0; }
  const haze = onGrid(soft(low, w, h, R / 2), { B, w, h }), out = ch.map(a => a.slice()); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, up = L[k] - ground; if (!(up > 0)) continue; const f = (L[k] - part * Math.min(up, haze(x, y))) / L[k]; for (const a of out) a[k] *= f; }
  return { ...img, ch: out };
}

const PACKED = ['grain', 'clear', 'rgb'];
/** A map as plain data for a JSON file and back: numbers of 32 bits as text. */
export const packMap = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, PACKED.includes(k) ? Buffer.from(Float32Array.from(v).buffer).toString('base64') : v]));
export const unpackMap = m => m && Object.fromEntries(Object.entries(m).map(([k, v]) => { if (!PACKED.includes(k) || typeof v !== 'string') return [k, v]; const b = Buffer.from(v, 'base64'); return [k, new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))]; }));
