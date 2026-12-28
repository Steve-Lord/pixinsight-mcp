// ============================================================================
// The colour of the clouds of a Milky Way field (2026-12-28).
//
// Star removal shifts the colour of what it leaves (Sagittarius 15 % too red), and the stretch adds a cast of its own. So the colour is not taken from the picture being finished:
//  - broadly from the linear light WITH its stars, medians of 24 px, after the skyglow is off, times one factor per colour that gives the bright half of the field the average colour of the catalogue's stars (`wanted`, starlight.mjs);
//    how it changes from place to place is the picture's own, first over wide areas and finer only as far as it stands clear of its noise;
//  - in haze too faint to show its own, the colour of the stars the catalogue has there: a level 0.02 of the height of the clouds too low in red, too little to be seen in any other way, made the haze of Cygnus green by 14 %
//    and left a blue patch in Sagittarius (faintHaze);
//  - finer than that only red gas that stands clearly out of its surroundings in the starless picture; a small nebula, whose light is mostly its own (M16, M17), in the colour of the light it adds.
// Brightness stays as it is. The ground, the darkest dust, is one grey. No light of the catalogue is drawn in, only, for the faintest haze, its colour.
// ============================================================================
import fs from 'node:fs';
import { clamp, lum, onViews, ramp, soft } from './pixels.mjs';
import { clearAt, clearMap, onGrid, packMap, unpackMap } from './field-clear.mjs';
import { STARLIGHT } from './starlight.mjs';

/** fine: px of one value of the finished map. gas: how much redder than its surroundings a place has to be. full: how far above the ground a cloud has its full colour. top: brightest value of a channel. */
export const FIELD_COLOUR = Object.freeze({ fine: 8, gas: [0.05, 0.17], full: 0.1, top: 0.96 });
/** A small nebula: `part` of the light there that it adds to its surroundings (M16, M17, M8 and M20 0.65 to 0.78, star clouds 0.2), its height against that of the clouds, and how much redder than starlight the added light is, as a logarithm (0.28 to 0.65). */
const NEBULA = { part: [0.5, 0.7], high: [0.2, 0.5], over: [0.1, 0.3] };
/** The brightness liftOf works with. */
const BRIGHT = 0.6;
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
export function cloudColour(total, starless, { pedestal, wanted = null, response = null, starColours = null, at: corner = { x0: 0, y0: 0 } }, map) {
  const { W, H } = total, { B, w, h } = map, M = [0, 1, 2].map(() => new Float32Array(w * h)), there = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = [[], [], []]; for (let y = j * B; y < Math.min(H, (j + 1) * B); y++) for (let x = i * B; x < Math.min(W, (i + 1) * B); x++) { const k = y * W + x; if (total.ch[0][k] > 0 && total.ch[1][k] > 0 && total.ch[2][k] > 0) for (let c = 0; c < 3; c++) v[c].push(total.ch[c][k]); } const o = j * w + i; if (v[0].length < B * B / 4) continue; there[o] = 1; for (let c = 0; c < 3; c++) M[c][o] = middle(v[c]) - pedestal; }
  const known = starColours && response ? (() => { const q = onGrid(starColours.q, starColours); return Float32Array.from(there, (_, o) => q(((o % w) + 0.5) * B + corner.x0, (Math.floor(o / w) + 0.5) * B + corner.y0)); })() : null;
  let white = whiteOf(M, there, wanted); if (known) { mendLevels(M, there, white, known, response); white = whiteOf(M, there, wanted); } for (let c = 0; c < 3; c++) for (let o = 0; o < w * h; o++) M[c][o] *= white[c];
  const light = M[0].map((v, o) => lum(v, M[1][o], M[2][o])), seen = Float32Array.from(light.filter((_, o) => there[o])).sort(), at = p => seen[Math.floor(p * (seen.length - 1))], unit = Math.max(at(0.97) - at(0.3), 1e-12), usual = middle(map.grain);
  // noise of a block: what neighbours differ by, usually; more of it where the picture has more grain
  const noise = Math.max(...M.map(a => { const d = []; for (let j = 0; j < h; j++) for (let i = 1; i < w; i++) if (there[j * w + i] && there[j * w + i - 1]) d.push(a[j * w + i] - a[j * w + i - 1]); const m = middle(d); return 1.4826 * middle(d.map(v => Math.abs(v - m))) / Math.SQRT2; }));
  let C = null, height = null; const cover = WIDE.map(s => soft(there, w, h, s));
  for (const [n, s] of WIDE.entries()) {
    const G = M.map(a => soft(a, w, h, s).map((v, o) => (cover[n][o] > 0.05 ? v / cover[n][o] : 0))), l = G[0].map((v, o) => lum(v, G[1][o], G[2][o])), part = l.map((v, o) => (n === 0 ? clamp(v / (0.1 * unit)) : clamp((v * s * 2 / (noise * Math.max(1, map.grain[o] / usual)) - 8) / 25)));
    C = G.map((a, c) => a.map((v, o) => { const own = clamp(v / Math.max(l[o], 0.05 * unit), ...LIMIT), old = C ? C[c][o] : known ? starShare(response, known[o])[c] : 1; return old + (own - old) * part[o]; })); height = l;
  }
  if (known) C = faintHaze(C, height, there, known, response);
  // red gas, from the picture without stars against its own surroundings
  const line = response && starlightLine(response), F = FIELD_COLOUR.fine, fw = Math.ceil(W / F), fh = Math.ceil(H / F), broad = C.map(a => onGrid(a, map)), D = starless.ch.map((a, c) => a.map(v => (v > 0 ? (v - pedestal) * white[c] : 0))), near = D.map(a => soft(a, W, H, NEAR)), around = D.map(a => soft(a, W, H, AROUND)), rgb = new Float32Array(fw * fh * 3);
  for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) {
    const x = Math.min(W - 1, i * F + (F >> 1)), y = Math.min(H - 1, j * F + (F >> 1)), k = y * W + x, ln = lum(near[0][k], near[1][k], near[2][k]), la = lum(around[0][k], around[1][k], around[2][k]);
    const rel = [0, 1, 2].map(c => clamp(near[c][k] / Math.max(ln, 0.06 * unit), ...LIMIT) / clamp(around[c][k] / Math.max(la, 0.06 * unit), ...LIMIT)), red = ramp(Math.log(rel[0] / rel[1]), ...FIELD_COLOUR.gas) * clamp(ln / (0.25 * unit) - 0.4) * clearAt(map, x, y), v = [0, 1, 2].map(c => broad[c](x, y) * (1 + (rel[c] - 1) * red)), l = lum(...v), add = near.map((a, c) => a[k] - around[c][k]), more = lum(...add);
    const own = line && ln > 0 && add.every(x => x > 0) ? ramp(more / ln, ...NEBULA.part) * ramp(more / unit, ...NEBULA.high) * ramp(line(add.map(Math.log)).over, ...NEBULA.over) : 0;
    for (let c = 0; c < 3; c++) rgb[(j * fw + i) * 3 + c] = (1 - own) * v[c] / l + (own ? own * add[c] / more : 0);
  }
  return { B: F, w: fw, h: fh, rgb };
}

const cast = ({ ch }, sky) => { const v = []; for (let k = 0; k < ch[0].length; k += 23) if (ch[1][k] > 0) v.push([lum(ch[0][k], ch[1][k], ch[2][k]), k]); v.sort((a, b) => a[0] - b[0]); const top = v.slice(Math.floor(0.7 * v.length), Math.ceil(0.98 * v.length)).filter(([l]) => l > sky).map(([, k]) => k); return top.length ? { rg: middle(top.map(k => ch[0][k] / ch[1][k])), bg: middle(top.map(k => ch[2][k] / ch[1][k])) } : { rg: 1, bg: 1 }; };
/** Up to KNEE the clouds have the full strength of their colour, from there on it grows ever more slowly and stays below MOST: behind much dust (BP - RP 2.4, right of the Sagittarius cloud) starlight was as orange as brick. */
const KNEE = 0.33, MOST = 0.5;
/** The logarithm of what this camera sees of a star of BP - RP `q` in channel c against green, a star like the Sun white. */
const starIn = (response, c, q) => { const f = k => response[k][0] * (q - STARLIGHT.sun) + response[k][1] * (q * q - STARLIGHT.sun ** 2); return f(c) - f(1); };
/** The same for all three, brightness 1. */
const starShare = (response, q) => { const v = [0, 1, 2].map(c => Math.exp(starIn(response, c, q))), l = lum(...v); return v.map(x => x / l); };
/** The dimmer half of the blocks, whose light is `l`. */
const dimHalf = (l, there) => { const usual = middle(l.filter((_, o) => there[o])); return Array.from(l.keys()).filter(o => there[o] && l[o] > 0 && l[o] < usual); };
/** Shifts the level of red and of blue so that the dimmer half of the blocks `M` has, on the whole, the colours `known` (BP - RP) of its stars once `white` is applied. */
function mendLevels(M, there, white, known, response) {
  const half = dimHalf(M[0].map((v, o) => lum(v * white[0], M[1][o] * white[1], M[2][o] * white[2])), there); if (!half.length) return;
  for (const c of [0, 2]) { const off = middle(half.map(o => M[c][o] * white[c] - M[1][o] * white[1] * Math.exp(starIn(response, c, known[o])))) / white[c]; for (let o = 0; o < M[c].length; o++) M[c][o] -= off; }
}
/** How far, as a logarithm, a colour may stray before the haze looks wrong. */
const SEEN = 0.07;
/**
 * The colours `C` of blocks of light `l`, where the light is too faint for them brought to those of its stars, `known`. How faint that is, the picture tells: what the dimmer half strays from its stars, as light, is the error of the level. Red above the
 * line of starlight, hydrogen, stays as far as it stands clear of that error.
 */
function faintHaze(C, l, there, known, response) {
  const line = starlightLine(response), half = dimHalf(l, there), error = c => 1.4826 * middle(half.map(o => Math.abs(Math.log(C[c][o] / C[1][o]) - starIn(response, c, known[o])) * l[o])), eb = half.length ? error(2) : 0, er = half.length ? error(0) : 0, sure = (v, e) => v * v / Math.max(v * v + e * e, 1e-30), out = C.map(a => Float32Array.from(a));
  for (let o = 0; o < l.length; o++) {
    const v = C.map(a => Math.log(a[o])), { over, q } = line(v), light = Math.max(0, l[o]), own = sure(light, eb / SEEN), to = known[o] + (q - known[o]) * own, red = over * (over > 0 ? sure(over * light, er) : sure(light, er / SEEN)), put = [Math.exp(starIn(response, 0, to) + red), 1, Math.exp(starIn(response, 2, to))], Y = lum(...put);
    for (let c = 0; c < 3; c++) out[c][o] = put[c] / Y;
  }
  return out;
}
/** For a colour as three logarithms: `q`, the BP - RP of starlight with the same blue / green, `over`, its ln(red / green) above that of starlight with the same blue / green, seen through the camera with this `response` (starlight.mjs), and `from`, what of that may still be starlight. */
function starlightLine(response) {
  const line = Array.from({ length: 71 }, (_, i) => -0.5 + 0.05 * i).map(q => [starIn(response, 2, q), starIn(response, 0, q), q]).sort((a, b) => a[0] - b[0]);
  const at = b => { if (b <= line[0][0]) return line[0].slice(1); const i = line.findIndex(p => p[0] >= b); if (i < 0) return line.at(-1).slice(1); const [p, n] = [line[i - 1], line[i]], f = (b - p[0]) / Math.max(n[0] - p[0], 1e-9); return [p[1] + (n[1] - p[1]) * f, p[2] + (n[2] - p[2]) * f]; };
  return v => { const [rg, q] = at(v[2] - v[1]); return { q, over: v[0] - v[1] - rg, from: FROM[0] + (FROM[1] - FROM[0]) * ramp(q, ...DUSTY) }; };
}
/**
 * How much redder than starlight, as a logarithm, a place has to be to count as hydrogen: FROM[0], and FROM[1] behind thick dust (from BP - RP = DUSTY[1] on), which reddens a little beyond the line of the single stars: a star cloud of Vulpecula 0.12 above
 * it at 1.97 came out salmon. M17 (0.15) and the glow around gamma Cygni (0.13) lie before stars of 1.2. Up to there red is taken back to that of stars; FULL further on a place counts as hydrogen in full.
 */
const FROM = [0.05, 0.15], DUSTY = [1.4, 1.9], FULL = 0.25;

/**
 * What an eye sees of starlight: Gaia colour BP - RP, then ln(red / green) and ln(blue / green) on a screen whose white is daylight (D65). Black bodies of the temperature such stars have (5040 / (0.4929 + 0.5092 c - 0.0353 c^2)), through the CIE curves of 1931.
 */
const EYE = [[-0.4, -0.258, 0.593], [0.2, -0.071, 0.263], [0.5, 0.031, 0.093], [0.82, 0.139, -0.085], [1.1, 0.231, -0.236], [1.4, 0.325, -0.395], [1.7, 0.414, -0.549], [2, 0.499, -0.7], [2.6, 0.652, -0.99], [3.4, 0.824, -1.36]];
/**
 * From the colour a camera with this `response` records to the one an eye sees, as logarithms, brightness 1. A Canon takes in the red as an eye does, but only half of what sets stars apart in blue: shown as recorded, golden clouds were salmon and
 * bluish ones grey. The place is looked up on the line of starlight by its blue / green; red above that line, hydrogen, stays on top.
 */
export function eyeOf(response) {
  const of = (c, q) => { const f = k => response[k][0] * (q - STARLIGHT.sun) + response[k][1] * (q * q - STARLIGHT.sun ** 2); return f(c) - f(1); }, line = Array.from({ length: 77 }, (_, i) => -0.4 + 0.05 * i).map(q => { const i = Math.max(1, EYE.findIndex(e => e[0] >= q - 1e-9)), [p, n] = [EYE[i - 1], EYE[i]], f = (q - p[0]) / (n[0] - p[0]); return [of(2, q), of(0, q), p[1] + f * (n[1] - p[1]), p[2] + f * (n[2] - p[2])]; }).sort((a, b) => a[0] - b[0]);
  return ([r, g, b]) => { const bg = b - g, i = Math.max(1, line.findIndex(p => p[0] >= bg) < 0 ? line.length - 1 : line.findIndex(p => p[0] >= bg)), [p, n] = [line[i - 1], line[i]], f = clamp((bg - p[0]) / Math.max(n[0] - p[0], 1e-9)), at = k => p[k] + f * (n[k] - p[k]), R = at(2) + (r - g - at(1)), B = at(3), l = Math.log(lum(Math.exp(R), 1, Math.exp(B))); return [R - l, -l, B - l]; };
}

/** `v`, bending off smoothly below `most`. */
const WHITE = 0.08, upTo = (v, most) => most - WHITE * Math.log(1 + Math.exp((most - v) / WHITE));
/**
 * The logarithms of the colours to show, for the screen: the average colour of the field (`wanted`) `strength` times as strong as measured, what sets a place apart from it `apart` times. With one strength for both, Vulpecula and Cygnus looked
 * grey at 1.6 and Aquila one brown at more; the differences are real, Gaia's stars show the same ones (they go together with 0.79 and 0.86). A colour greener than any star's is an error of the levelling, of the red more than of the green (the great cloud of Sagittarius: 1.19 / 0.75 for the 1.31 / 0.77 of its stars), and goes back to that of stars; a quarter of it left there turned the gold into khaki.
 * What is pale yellow to the eye ends at white and is never shown blue (upTo): stars of BP - RP 1.2 in the golden field of Sagittarius came out as a blue patch.
 */
function shownColours({ w, h, rgb }, { strength, apart, wanted, response }) {
  const eye = response ? eyeOf(response) : v => v, mean = wanted ? eye(wanted.map(Math.log)) : [0, 0, 0], line = response && starlightLine(response), out = mean.map(() => new Float32Array(w * h)); if (!wanted) apart = strength;
  for (let o = 0; o < w * h; o++) { const v = mean.map((_, c) => Math.log(clamp(rgb[o * 3 + c], 0.2, 4))), { over, from } = line ? line(v) : { over: 0, from: 0 }, back = Math.min(over, from); v[0] -= back * 2 / 3; v[1] += back / 3; const own = eye(v), far = own.map((x, c) => strength * mean[c] + apart * (x - mean[c]));
    if (response) { const of = c => (far[c] - far[1]), rg = -upTo(-of(0), Math.max(0, apart * (own[1] - own[0]))), bg = upTo(of(2), Math.max(0, apart * (own[2] - own[1]))); far[0] = far[1] + rg; far[2] = far[1] + bg; }
    const put = far.map(x => x / GAMMA), span = Math.max(...put) - Math.min(...put), s = 1 - Math.exp(-span), f = s > KNEE ? -Math.log(1 - KNEE - (MOST - KNEE) * (1 - Math.exp((KNEE - s) / (MOST - KNEE)))) / span : 1; for (let c = 0; c < 3; c++) out[c][o] = put[c] * f; }
  return out;
}

/**
 * Glowing hydrogen in a map of colours. Dust makes starlight redder and takes its blue at the same time, along one line that the single stars of the picture gave (`response`, starlight.mjs); hydrogen adds red alone. So the red above that of
 * starlight with the same blue / green is hydrogen: 1.5 times at the North America Nebula, 0.95 to 1.05 in the star clouds of Cygnus. Returns three small grids: its share, how strong its colour is shown (`as`, the wish of the nebulae), and its hue.
 */
function hydrogenIn({ w, h, rgb }, { response, hue, as }) {
  const line = starlightLine(response);
  const out = { share: new Float32Array(w * h), strong: new Float32Array(w * h), hue: new Float32Array(w * h).fill(hue) };
  for (let o = 0; o < w * h; o++) { const [r, g, b] = [0, 1, 2].map(c => Math.max(rgb[o * 3 + c], 1e-3)), { over, from } = line([r, g, b].map(Math.log)); out.share[o] = ramp(over, from, from + FULL); out.strong[o] = as(clamp(1 - Math.min(r, g, b) / Math.max(r, g, b))); if (r > g && g > b) out.hue[o] = Math.max(hue, 60 * (g - b) / (r - b)); }
  return out;
}

/**
 * Gives a stretched starless picture the colours of `colour`, `strength` times as strong as measured (2.2 would show the linear ratios as they are; the eye wants less on a dark ground), none at the level `sky` and below.
 * response: of the camera to starlight; with it the colours are those an eye sees (eyeOf). gas: { hue, as }: glowing hydrogen, told from starlight (hydrogenIn), gets the wishes of the nebulae instead: as vivid as `as` makes it, never more crimson than `hue`. At one reduced strength for all light the North America
 * Nebula was paler than in the pictures of nebulae, and the user missed it.
 * The brightness of every pixel stays. Returns { ch, before, after }: red / green and blue / green of the bright clouds.
 */
export function settleFieldColour(img, colour, options) {
  const { W, H, ch } = img, { sky } = options, of = colourOf(colour, options), out = ch.map(a => new Float32Array(a.length));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, Y = lum(ch[0][k], ch[1][k], ch[2][k]); if (!(Y > 0)) continue; const m = of(x, y, Y), part = clamp((Y - sky) / FIELD_COLOUR.full); let most = 0;
    for (let c = 0; c < 3; c++) { out[c][k] = Y * (1 + (m[c] - 1) * part); if (out[c][k] > most) most = out[c][k]; } if (most > FIELD_COLOUR.top) { const f = Math.max(Y, FIELD_COLOUR.top) / most; for (let c = 0; c < 3; c++) out[c][k] = Math.min(1, out[c][k] * f); }
  }
  return { ch: out, before: cast(img, sky), after: cast({ W, H, ch: out }, sky) };
}
/** The colour shown at a place of this brightness, three values of brightness 1. */
function colourOf(colour, { strength, apart = strength, wanted = null, sky, gas = null, response = gas?.response }) {
  const { w, h, B } = colour, glow = gas && response ? hydrogenIn(colour, { ...gas, response }) : null, red = glow && ['share', 'strong', 'hue'].map(k => onGrid(glow[k], { B, w, h })), bands = shownColours(colour, { strength, apart, wanted, response }).map(a => onGrid(a, { B, w, h }));
  return (x, y, Y) => {
    let m = bands.map(f => Math.exp(f(x, y))); const l = lum(...m), g = red ? red[0](x, y) : 0; m = m.map(v => v / l);
    if (g > 0 && Y > sky) { const s = red[1](x, y) * (1 - sky / Y), v = [1, 1 - s + s * red[2](x, y) / 60, 1 - s], lv = lum(...v); m = m.map((a, c) => (1 - g) * a + g * v[c] / lv); } return m;
  };
}
/** How far its colour lifts the brightest channel of a bright place above its brightness, 1 for grey: for the curve of the field (field-tone.mjs), whose top has to hold that channel too. A function of (x, y). */
export function liftOf(colour, options) { const of = colourOf(colour, options); return (x, y) => Math.max(...of(x, y, BRIGHT)); }

/**
 * Right after star removal, while both layers are linear and in the frame of the finished picture (`at` = where its corner lies in the picture the catalogue was asked about): works out the two maps and puts them into the run's milky-way.json, which holds what the catalogue said (starlight.mjs).
 * Returns what is in the file, without the maps, for the log: `clearPart` = part of the field that is clear, `grain` = the usual grain as a part of the height of the clouds.
 */
export async function saveFieldMaps(ctx, viewId, starsId, file, { at = { x0: 0, y0: 0 }, read = onViews.read } = {}) {
  const own = { ...JSON.parse(fs.readFileSync(file, 'utf8')), at }, starless = await read(ctx, viewId), stars = starsId ? await read(ctx, starsId) : null, clear = clearMap(starless, own), total = stars ? { ...starless, ch: starless.ch.map((a, c) => a.map((v, k) => v + stars.ch[c][k])) } : starless, colour = cloudColour(total, starless, own, clear);
  const told = { ...own, W: starless.W, H: starless.H, stars: !!stars, clearPart: clear.clear.reduce((s, v) => s + v, 0) / clear.clear.length, grain: middle(clear.grain), height: clear.height }; fs.writeFileSync(file, JSON.stringify({ ...told, clear: packMap(clear), colour: packMap(colour) })); return told;
}
export const fieldMapsReport = r => `  Milky Way field: grain ${(100 * r.grain).toFixed(0)} % of the height of its clouds, ${(100 * r.clearPart).toFixed(0)} % of the field clear; colour of the clouds noted${r.stars ? '' : ' without the light of the stars (no star layer)'}`;
/** What a run noted, with its maps, or null: { W, H, clear, colour, pedestal, wanted, ... }. */
export function fieldMaps(brief) { try { const r = JSON.parse(fs.readFileSync(brief._milkyWay.file, 'utf8')); return r.clear && r.colour ? { ...r, clear: unpackMap(r.clear), colour: unpackMap(r.colour) } : null; } catch { return null; } }
