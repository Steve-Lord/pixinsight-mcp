// ============================================================================
// The colour of the clouds of a Milky Way field (2026-12-28).
//
// Star removal shifts the colour of what it leaves (Sagittarius 15 % too red), and the stretch adds a cast of its own. So the colour is not taken from the picture being finished:
//  - broadly from the linear light WITH its stars, medians of 24 px, after the skyglow is off, times one factor per colour that gives the bright half of the field the average colour of the catalogue's stars (`wanted`, starlight.mjs);
//    how it changes from place to place is the picture's own, first over wide areas and finer only as far as it stands clear of its noise;
//  - finer than that only red gas that stands clearly out of its surroundings in the starless picture.
// Brightness stays as it is. The ground, the darkest dust, is one grey. No light of the catalogue is drawn in.
// ============================================================================
import fs from 'node:fs';
import { clamp, lum, onViews, ramp, soft } from './pixels.mjs';
import { clearAt, clearMap, onGrid, packMap, unpackMap } from './field-clear.mjs';

/** fine: px of one value of the finished map. gas: how much redder than its surroundings a place has to be. full: how far above the ground a cloud has its full colour. top: brightest value of a channel. */
export const FIELD_COLOUR = Object.freeze({ fine: 8, gas: [0.05, 0.17], full: 0.1, top: 0.96 });
const GAMMA = 2.2, WIDE = [5, 2, 1], NEAR = 6, AROUND = 34, LIMIT = [0.3, 3];
/** The blocks, by brightness, that count as the bright half: without the very brightest, which may be a red nebula. */
const BRIGHT_HALF = [0.55, 0.97];
const middle = a => Float32Array.from(a).sort()[a.length >> 1];

/** The factors that give the bright half of the blocks `M` the average colour `wanted`; 1 without it. */
function whiteOf(M, there, wanted) {
  if (!wanted) return [1, 1, 1]; const L = M[0].map((v, o) => lum(v, M[1][o], M[2][o])), s = Float32Array.from(L.filter((_, o) => there[o])).sort(), [lo, hi] = BRIGHT_HALF.map(p => s[Math.floor(p * (s.length - 1))]), half = Array.from(L.keys()).filter(o => there[o] && L[o] > lo && L[o] < hi && L[o] > 0);
  return half.length ? M.map((a, c) => wanted[c] / middle(half.map(o => a[o] / L[o]))) : [1, 1, 1];
}

/** `total` and `starless`: linear, the same size; `map` from clearMap. Returns { B, w, h, rgb } with rgb = the colour of the light, brightness 1, three values for every B px. */
export function cloudColour(total, starless, { pedestal, wanted = null }, map) {
  const { W, H } = total, { B, w, h } = map, M = [0, 1, 2].map(() => new Float32Array(w * h)), there = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = [[], [], []]; for (let y = j * B; y < Math.min(H, (j + 1) * B); y++) for (let x = i * B; x < Math.min(W, (i + 1) * B); x++) { const k = y * W + x; if (total.ch[0][k] > 0 && total.ch[1][k] > 0 && total.ch[2][k] > 0) for (let c = 0; c < 3; c++) v[c].push(total.ch[c][k]); } const o = j * w + i; if (v[0].length < B * B / 4) continue; there[o] = 1; for (let c = 0; c < 3; c++) M[c][o] = middle(v[c]) - pedestal; }
  const white = whiteOf(M, there, wanted); for (let c = 0; c < 3; c++) for (let o = 0; o < w * h; o++) M[c][o] *= white[c];
  const light = M[0].map((v, o) => lum(v, M[1][o], M[2][o])), seen = Float32Array.from(light.filter((_, o) => there[o])).sort(), at = p => seen[Math.floor(p * (seen.length - 1))], unit = Math.max(at(0.97) - at(0.3), 1e-12), usual = middle(map.grain);
  // noise of a block: what neighbours differ by, usually; more of it where the picture has more grain
  const noise = Math.max(...M.map(a => { const d = []; for (let j = 0; j < h; j++) for (let i = 1; i < w; i++) if (there[j * w + i] && there[j * w + i - 1]) d.push(a[j * w + i] - a[j * w + i - 1]); const m = middle(d); return 1.4826 * middle(d.map(v => Math.abs(v - m))) / Math.SQRT2; }));
  let C = null; const cover = WIDE.map(s => soft(there, w, h, s));
  for (const [n, s] of WIDE.entries()) {
    const G = M.map(a => soft(a, w, h, s).map((v, o) => (cover[n][o] > 0.05 ? v / cover[n][o] : 0))), l = G[0].map((v, o) => lum(v, G[1][o], G[2][o])), part = l.map((v, o) => (n === 0 ? clamp(v / (0.1 * unit)) : clamp((v * s * 2 / (noise * Math.max(1, map.grain[o] / usual)) - 8) / 25)));
    C = G.map((a, c) => a.map((v, o) => { const own = clamp(v / Math.max(l[o], 0.05 * unit), ...LIMIT), old = C ? C[c][o] : 1; return old + (own - old) * part[o]; }));
  }
  // red gas, from the picture without stars against its own surroundings
  const F = FIELD_COLOUR.fine, fw = Math.ceil(W / F), fh = Math.ceil(H / F), broad = C.map(a => onGrid(a, map)), D = starless.ch.map((a, c) => a.map(v => (v > 0 ? (v - pedestal) * white[c] : 0))), near = D.map(a => soft(a, W, H, NEAR)), around = D.map(a => soft(a, W, H, AROUND)), rgb = new Float32Array(fw * fh * 3);
  for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) {
    const x = Math.min(W - 1, i * F + (F >> 1)), y = Math.min(H - 1, j * F + (F >> 1)), k = y * W + x, ln = lum(near[0][k], near[1][k], near[2][k]), la = lum(around[0][k], around[1][k], around[2][k]);
    const rel = [0, 1, 2].map(c => clamp(near[c][k] / Math.max(ln, 0.06 * unit), ...LIMIT) / clamp(around[c][k] / Math.max(la, 0.06 * unit), ...LIMIT)), red = ramp(Math.log(rel[0] / rel[1]), ...FIELD_COLOUR.gas) * clamp(ln / (0.25 * unit) - 0.4) * clearAt(map, x, y), v = [0, 1, 2].map(c => broad[c](x, y) * (1 + (rel[c] - 1) * red)), l = lum(...v);
    for (let c = 0; c < 3; c++) rgb[(j * fw + i) * 3 + c] = v[c] / l;
  }
  return { B: F, w: fw, h: fh, rgb };
}

const cast = ({ ch }, sky) => { const v = []; for (let k = 0; k < ch[0].length; k += 23) if (ch[1][k] > 0) v.push([lum(ch[0][k], ch[1][k], ch[2][k]), k]); v.sort((a, b) => a[0] - b[0]); const top = v.slice(Math.floor(0.7 * v.length), Math.ceil(0.98 * v.length)).filter(([l]) => l > sky).map(([, k]) => k); return top.length ? { rg: middle(top.map(k => ch[0][k] / ch[1][k])), bg: middle(top.map(k => ch[2][k] / ch[1][k])) } : { rg: 1, bg: 1 }; };
/**
 * Gives a stretched starless picture the colours of `colour`, `strength` times as strong as measured (2.2 would show the linear ratios as they are; the eye wants less on a dark ground), none at the level `sky` and below.
 * The brightness of every pixel stays. Returns { ch, before, after }: red / green and blue / green of the bright clouds.
 */
export function settleFieldColour(img, colour, { strength, sky }) {
  const { W, H, ch } = img, { w, h, B } = colour, bands = [0, 1, 2].map(c => onGrid(Float32Array.from({ length: w * h }, (_, o) => Math.log(clamp(colour.rgb[o * 3 + c], 0.2, 4)) * strength / GAMMA), { B, w, h })), out = ch.map(a => new Float32Array(a.length));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, Y = lum(ch[0][k], ch[1][k], ch[2][k]); if (!(Y > 0)) continue; const m = bands.map(f => Math.exp(f(x, y))), l = lum(...m), part = clamp((Y - sky) / FIELD_COLOUR.full); let most = 0;
    for (let c = 0; c < 3; c++) { out[c][k] = Y * (1 + (m[c] / l - 1) * part); if (out[c][k] > most) most = out[c][k]; } if (most > FIELD_COLOUR.top) { const f = Math.max(Y, FIELD_COLOUR.top) / most; for (let c = 0; c < 3; c++) out[c][k] = Math.min(1, out[c][k] * f); }
  }
  return { ch: out, before: cast(img, sky), after: cast({ W, H, ch: out }, sky) };
}

/**
 * Right after star removal, while both layers are linear and in the frame of the finished picture: works out the two maps and puts them into the run's milky-way.json, which holds what the catalogue said (starlight.mjs).
 * Returns what is in the file, without the maps, for the log: `clearPart` = part of the field that is clear, `grain` = the usual grain as a part of the height of the clouds.
 */
export async function saveFieldMaps(ctx, viewId, starsId, file, { read = onViews.read } = {}) {
  const own = JSON.parse(fs.readFileSync(file, 'utf8')), starless = await read(ctx, viewId), stars = starsId ? await read(ctx, starsId) : null, clear = clearMap(starless, own), total = stars ? { ...starless, ch: starless.ch.map((a, c) => a.map((v, k) => v + stars.ch[c][k])) } : starless, colour = cloudColour(total, starless, own, clear);
  const told = { ...own, W: starless.W, H: starless.H, stars: !!stars, clearPart: clear.clear.reduce((s, v) => s + v, 0) / clear.clear.length, grain: middle(clear.grain), height: clear.height }; fs.writeFileSync(file, JSON.stringify({ ...told, clear: packMap(clear), colour: packMap(colour) })); return told;
}
export const fieldMapsReport = r => `  Milky Way field: grain ${(100 * r.grain).toFixed(0)} % of the height of its clouds, ${(100 * r.clearPart).toFixed(0)} % of the field clear; colour of the clouds noted${r.stars ? '' : ' without the light of the stars (no star layer)'}`;
/** What a run noted, with its maps, or null: { W, H, clear, colour, pedestal, wanted, ... }. */
export function fieldMaps(brief) { try { const r = JSON.parse(fs.readFileSync(brief._milkyWay.file, 'utf8')); return r.clear && r.colour ? { ...r, clear: unpackMap(r.clear), colour: unpackMap(r.colour) } : null; } catch { return null; } }
