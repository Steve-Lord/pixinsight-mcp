// ============================================================================
// Smooth light in the star layer, on LINEAR data (2026-12-27).
//
// StarXTerminator takes wide smooth light of a galaxy for part of the stars, with straight edges as from its tiles: beside the core of M31
// in all three data sets (Seestar 288 x 112 px, up to 12 % of the red there and 5 % of the blue: a lilac spot in the finished picture).
// star-nebula.mjs looks for compact nebulae and does not see anything this wide.
//
// A star leaves its light times one profile around itself, the same for every star of a layer; it is read from the brightest ones. Smooth
// light that is wide, clear of the noise and several times what the stars explain is not theirs. It goes back into the starless image; the two layers
// add up to the original before and after, so nothing is invented. Where the camera cut a star flat its light is unknown, so its own halo is measured.
// The glow of a very bright star is broader than the profile, not only stronger: around Alnitak its weaker sides show 2 to 3 times the scaled profile
// at 100 to 130 px, and half of its glow went into the nebula as a blue patch of squares (Horsehead, 2026-12-28). So the glow itself is read, ring by ring.
// Star removal leaves most of a nebula or galaxy where it is (1 to 31 % taken in seven real patches) but takes the light of stars whole. So light goes
// back only where more of it stayed than was taken: a star at the edge or just outside the picture cannot be measured (Horsehead, 100 % taken; M42, 74 %),
// and a small cluster of faint stars looks as smooth as nebula (beside the Bubble, 57 %).
// In doubt nothing moves.
// ============================================================================
import { layerNoise } from './star-layer-parts.mjs';
import { box, clamp, median, onViews } from './pixels.mjs';

/** least: blocks of BLOCK px a patch has; times: the halo of the stars; clear: times the noise of the blocks; floor: the same in noise of a pixel; even: how uneven (against its own light) a patch may be and still be smooth. */
export const SMOOTH = Object.freeze({ least: 8, times: 3, clear: 6, floor: 0.25, even: 0.5 });
/** How far StarXTerminator's tiles overlap. At 0.5 the patch beside the core of the Seestar M31 is gone and that of the Canon half as strong, for two seconds more. A crowded Milky Way field shows squares of tiles at 0.2 and none at 0.5 (Vulpecula, 30D). Nebulae keep the 0.2 they were made with: no such patch has been seen there. */
export const starOverlapFor = brief => (/^(galaxy|reflection_nebula|milky_way)/.test(String(brief?.target?.classification || '')) ? 0.5 : 0.2);
const BLOCK = 16, RINGS = [0, 1.5, 2.5, 3.5, 5, 7, 9.5, 12.5, 16, 21, 28], FAR = RINGS.at(-1), MID = RINGS.slice(1).map((e, i) => (e + RINGS[i]) / 2), BRIGHTEST = 25, STARS = 600, GROW = 4, NEAR = 10, CORE = 24, SMALL = 30;

const at = (s, f) => s[Math.min(s.length - 1, Math.floor(f * s.length))], sorted = a => Float32Array.from(a).sort();
const mean = ch => (ch.length === 1 ? ch[0] : ch[0].map((v, k) => ch.reduce((s, c) => s + c[k], 0) / ch.length));
/** Median, spread, excess light and peak of every block. */
function blocksOf(a, W, w, h) {
  const n = w * h, med = new Float32Array(n), spread = new Float32Array(n), light = new Float32Array(n), peak = new Float32Array(n), v = new Float32Array(BLOCK * BLOCK);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    for (let j = 0; j < BLOCK; j++) { const o = (y * BLOCK + j) * W + x * BLOCK; v.set(a.subarray(o, o + BLOCK), j * BLOCK); } v.sort();
    const k = y * w + x, m = med[k] = v[v.length >> 1]; peak[k] = v.at(-1); spread[k] = (v[Math.floor(0.75 * v.length)] - v[Math.floor(0.25 * v.length)]) / 1.349; let s = 0; for (const u of v) if (u > m) s += u - m; light[k] = s;
  }
  return { med, spread, light, peak };
}
const near = (a, w, h, x, y, r) => { const out = []; for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) out.push(a[j * w + i]); return out; };
const each3 = (a, w, h, f) => a.map((_, k) => f(near(a, w, h, k % w, Math.floor(k / w), 1)));
/** Value of a block map at a pixel, linear between the block centres. */
function smoothly(map, w, h) {
  return (X, Y) => { const u = clamp((X + 0.5) / BLOCK - 0.5, 0, w - 1), v = clamp((Y + 0.5) / BLOCK - 0.5, 0, h - 1), x = Math.min(w - 2, Math.floor(u)), y = Math.min(h - 2, Math.floor(v)), a = u - x, b = v - y, k = y * w + x; return (map[k] * (1 - a) + map[k + 1] * a) * (1 - b) + (map[k + w] * (1 - a) + map[k + w + 1] * a) * b; };
}
/** Light at distance d (blocks) of a star with light 1. */
const fall = p => d => { if (d <= MID[0]) return p[0]; for (let i = 1; i < MID.length; i++) if (d <= MID[i]) return p[i - 1] + (p[i] - p[i - 1]) * (d - MID[i - 1]) / (MID[i] - MID[i - 1]); return 0; };

/** The glow of one star, from its light ring by ring: a glow falls ever more gently outwards. What ends at an edge under or beside the star, or does not fall at all, is not the star's. */
function ownGlow(v) {
  const slope = v.slice(1).map((x, i) => Math.max(0, v[i] - x) / (MID[i + 1] - MID[i])), out = v.map(() => 0); let steepest = Math.max(slope[0], slope[1]);   // the middle may be cut flat by the camera
  const own = slope.map(a => (steepest = Math.min(steepest, a))); for (let i = own.length - 1; i >= 0; i--) out[i] = out[i + 1] + own[i] * (MID[i + 1] - MID[i]); return out;
}

/** What the stars explain: the profile, taken from the brightest, times the light of each. Of the brightest the glow they show themselves counts too: no less than on their weaker sides, no more than on the strongest. */
function halosOf(G, light, w, h, skip) {
  // a star may stand on the edge of a block: its light and its place are those of the nine blocks around it
  const stars = []; for (let k = 0; k < G.length; k++) {
    const x = k % w, y = Math.floor(k / w); if (!(light[k] > 0 && light[k] >= Math.max(...near(light, w, h, x, y, 2)))) continue; let f = 0, u = 0, v = 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { const l = light[j * w + i]; f += l; u += l * i; v += l * j; } if (!(skip && Math.hypot(x - skip.x, y - skip.y) < 3)) stars.push({ x: u / f, y: v / f, f });
  }
  stars.sort((a, b) => b.f - a.f); stars.length = Math.min(stars.length, STARS); if (stars.length < 5) return { stars, pred: new Float32Array(G.length) };
  const around = s => { const rings = MID.map(() => Array.from({ length: 8 }, () => [])); for (let y = Math.max(0, Math.ceil(s.y - FAR)); y <= Math.min(h - 1, s.y + FAR); y++) for (let x = Math.max(0, Math.ceil(s.x - FAR)); x <= Math.min(w - 1, s.x + FAR); x++) { const d = Math.hypot(x - s.x, y - s.y), i = RINGS.findIndex((e, n) => n && d < e) - 1; if (i >= 0) rings[i][Math.floor((Math.atan2(y - s.y, x - s.x) / Math.PI + 1) * 3.9999)].push(G[y * w + x]); } return rings; };
  const bright = stars.slice(0, BRIGHTEST).map(s => ({ s, rings: around(s) })), p = MID.map((_, i) => { const v = bright.map(({ s, rings }) => { const all = rings[i].flat(); return all.length ? median(all) / s.f : null; }).filter(v => v != null); return v.length ? Math.max(0, at(sorted(v), 0.75)) : 0; });
  const f = fall(p), pred = new Float32Array(G.length);
  for (const s of stars) {
    // its own strength against the profile, from how its light falls on the weaker sides: a patch on one side does not count, and even light under the star does not fall
    const b = bright.find(o => o.s === s); let least = () => 0, most = () => Infinity; if (b) {
      const sides = b.rings.map(r => sorted(r.filter(q => q.length).map(q => median(q)))), weaker = sides.map(q => (q.length ? at(q, 0.25) : 0)), v = weaker.slice(0, 6); least = fall(ownGlow(weaker)); most = fall(sides.map(q => Math.max(0, q.at(-1) ?? 0)));
      const steps = v.slice(1).map((x, i) => (p[i] > p[i + 1] ? (v[i] - x) / (s.f * (p[i] - p[i + 1])) : 0)).sort((x, y) => x - y); s.k = Math.max(1, steps[1]);
    }
    for (let y = Math.max(0, Math.ceil(s.y - FAR)); y <= Math.min(h - 1, s.y + FAR); y++) for (let x = Math.max(0, Math.ceil(s.x - FAR)); x <= Math.min(w - 1, s.x + FAR); x++) { const d = Math.hypot(x - s.x, y - s.y); pred[y * w + x] += Math.max(least(d), Math.min(most(d), s.f * (s.k ?? 1) * f(d))); }
  }
  const everywhere = median(pred); return { stars, pred: pred.map(v => Math.max(0, v - everywhere)), profile: p };   // the halos of all stars together lift the whole layer, and so its median, which is taken off the blocks too
}

function partsOf(on, w, h) { const lab = new Int32Array(on.length), parts = []; for (let k = 0; k < on.length; k++) { if (!on[k] || lab[k]) continue; const own = [k]; lab[k] = parts.length + 1; for (let i = 0; i < own.length; i++) { const x = own[i] % w, y = Math.floor(own[i] / w); for (const [X, Y] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) { const q = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && on[q] && !lab[q]) { lab[q] = parts.length + 1; own.push(q); } } } parts.push(own); } return parts; }

/** The brightest place of the galaxy, in pixels, from both layers together; and the bright point the star layer has there, if any. */
function nucleusOf(S, L, W, H, G, base, w, h, noise) {
  const all = each3(base.map((v, k) => v + G[k]), w, h, median); let k = 0; for (let i = 1; i < all.length; i++) if (all[i] > all[k]) k = i; const cx = (k % w) * BLOCK + 8, cy = Math.floor(k / w) * BLOCK + 8, r = 2 * BLOCK;
  let sx = 0, sy = 0, sw = 0; const v = []; for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) v.push([x, y, L[y * W + x]]); const lim = at(sorted(v.map(o => o[2])), 0.9); for (const [x, y, l] of v) if (l > lim) { sx += x; sy += y; sw++; }
  const c = { x: Math.round(sx / Math.max(sw, 1)) || cx, y: Math.round(sy / Math.max(sw, 1)) || cy, bx: k % w, by: Math.floor(k / w) }; let top = null; for (let y = Math.max(0, c.y - NEAR); y <= Math.min(H - 1, c.y + NEAR); y++) for (let x = Math.max(0, c.x - NEAR); x <= Math.min(W - 1, c.x + NEAR); x++) if (!top || S[y * W + x] > top.v) top = { x, y, v: S[y * W + x] };
  return { ...c, point: top && top.v > G[k] + 8 * noise ? { x: top.x, y: top.y } : null };
}

/**
 * `stars`, `starless`: { W, H, ch }, one or three channels, linear. `galaxy`: the target is one, so its nucleus is no star. Returns { patches: [{ x, y, blocks, light, halo }],
 * nucleus: { x, y } or null, weight (per pixel, null = nothing to move), level (per channel, blocks), noise, reason }.
 */
export function findSmoothLight(stars, starless, { galaxy = false, ...opts } = {}) {
  const o = { ...SMOOTH, ...opts }, { W, H } = stars, w = Math.floor(W / BLOCK), h = Math.floor(H / BLOCK), none = reason => ({ patches: [], nucleus: null, weight: null, level: null, noise: 0, reason }); if (starless.W !== W || starless.H !== H) return none('the two layers differ in size'); if (w < 8 || h < 8) return none('the picture is too small');
  const S = mean(stars.ch), L = mean(starless.ch), noise = layerNoise(L, W, H), all = blocksOf(S, W, w, h); if (!all.peak.some(v => v > 5 * noise)) return none('the star layer is empty');
  const rest = median(all.med), G = each3(all.med.map(v => v - rest), w, h, median), grain = 1.4826 * median(G.map(Math.abs)), under = blocksOf(L, W, w, h).med, dark = at(sorted(under), 0.1), centre = galaxy ? nucleusOf(S, L, W, H, G, under, w, h, noise) : null;
  const { stars: found, pred } = halosOf(G, all.light, w, h, centre && { x: centre.bx, y: centre.by }), least = Math.max(o.clear * grain, o.floor * noise);
  const smooth = all.spread.map((s, k) => (Math.sqrt(Math.max(0, s * s - noise * noise)) <= o.even * G[k] + 0.5 * noise ? 1 : 0)), on = G.map((v, k) => (v > least + o.times * pred[k] ? 1 : 0));
  const mid = (q, a) => q.reduce((s, k) => s + a[k], 0) / q.length, bright = found.slice(0, BRIGHTEST), around = q => { const x = mid(q, col), y = mid(q, row); return q.length <= SMALL && bright.some(s => Math.hypot(s.x - x, s.y - y) < 3); }, col = G.map((_, k) => k % w), row = G.map((_, k) => Math.floor(k / w));
  const parts = partsOf(on, w, h).filter(q => q.length >= o.least && q.filter(k => smooth[k]).length >= 0.5 * q.length && !around(q) && mid(q, G) < mid(q, under) - dark);   // a small one right around a bright star is its halo, whatever the profile says
  const patches = parts.map(q => ({ x: Math.round((mid(q, col) + 0.5) * BLOCK), y: Math.round((mid(q, row) + 0.5) * BLOCK), blocks: q.length, light: mid(q, G), halo: mid(q, pred) })).sort((a, b) => b.light * b.blocks - a.light * a.blocks);
  const point = centre?.point ?? null; if (!parts.length && !point) return { ...none(`the stars explain what there is (${found.length} looked at)`), noise };
  // one block more on every side, where the straight edges are, then down to nothing over two blocks
  const core = new Float32Array(w * h); parts.flat().forEach(k => { core[k] = 1; }); const wide = each3(core, w, h, v => Math.max(...v)), soft = each3(each3(wide, w, h, v => Math.max(...v)), w, h, v => v.reduce((s, x) => s + x, 0) / v.length).map((v, k) => Math.max(v, wide[k])), of = smoothly(soft, w, h);
  const weight = new Float32Array(W * H); if (parts.length) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) weight[y * W + x] = of(x, y);
  const share = stars.ch.map(a => { const b = blocksOf(a, W, w, h).med, r = median(b); return each3(b.map(v => v - r), w, h, median); }), level = share.map(a => a.map((v, k) => Math.max(0, v * (1 - Math.min(1, pred[k] / Math.max(G[k], 1e-12))))));
  return { patches, nucleus: point, weight, level, noise, reason: null };
}

/** Moves it. Where no star stands all of the star layer goes, noise and all; under a star the level around it. Returns { stars, starless, moved }: new channels, moved = mean light per channel. */
export function moveSmoothLight(stars, starless, found) {
  if (!found.weight) return { stars: stars.ch, starless: starless.ch, moved: 0 }; const { W, H } = stars, w = Math.floor(W / BLOCK), h = Math.floor(H / BLOCK), N = W * H, S = mean(stars.ch), G = mean(found.level), most = smoothly(each3(G, w, h, v => Math.max(...v)), w, h);
  const star = new Float32Array(N); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x; if (found.weight[k] > 0 && S[k] > most(x, y) + 4 * found.noise) star[k] = 1; } const by = box(star, W, H, GROW), core = coreOf(S, found, W, H, most);
  let moved = 0; const from = stars.ch.map(a => Float32Array.from(a)), to = starless.ch.map(a => Float32Array.from(a));
  from.forEach((a, c) => { const level = smoothly(found.level[c], w, h); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, part = found.weight[k], nucleus = core?.[k] ?? 0; if (!(part > 0 || nucleus > 0)) continue; const own = by[k] > 1e-6 ? Math.min(a[k], level(x, y)) : a[k], v = Math.max(part * own, nucleus * a[k]); if (!(v > 0)) continue; a[k] -= v; to[c][k] += v; moved += v; } });
  return { stars: from, starless: to, moved: moved / from.length };
}
/** The bright point on the centre of a galaxy: as far as its light falls from the middle outwards, softly. */
function coreOf(S, { nucleus: n, noise }, W, H, most) {
  if (!n) return null; const R = CORE, out = new Float32Array(W * H), rings = Array.from({ length: R }, () => []); for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const x = n.x + i, y = n.y + j, d = Math.round(Math.hypot(i, j)); if (d < R && x >= 0 && y >= 0 && x < W && y < H) rings[d].push(S[y * W + x]); }
  const limit = most(n.x, n.y) + 2 * noise, m = rings.map(r => (r.length ? median(r) : 0)); let r = 1; while (r < R - 4 && m[r] > limit && m[r] <= 1.05 * m[r - 1]) r++;
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const x = n.x + i, y = n.y + j; if (x >= 0 && y >= 0 && x < W && y < H) out[y * W + x] = clamp((r + 4 - Math.hypot(i, j)) / 4); } return out;
}

/** The same on two open linear views: starless and stars. */
export async function restoreSmoothLight(ctx, starlessId, starsId, opts = {}, io = onViews) {
  const stars = await io.read(ctx, starsId), starless = await io.read(ctx, starlessId), found = findSmoothLight(stars, starless, opts), told = { patches: found.patches, nucleus: found.nucleus, reason: found.reason }; if (!found.weight) return { applied: false, moved: 0, ...told };
  const m = moveSmoothLight(stars, starless, found), { W, H } = stars; await io.write(ctx, starlessId, { W, H, ch: m.starless }); await io.write(ctx, starsId, { W, H, ch: m.stars }); return { applied: true, moved: m.moved, ...told };
}

export function smoothLightReport(id, r) {
  if (!r.applied) return `  Smooth light in the star layer ${id}: none (${r.reason})`; const some = r.patches.slice(0, 4).map(p => `(${p.x}, ${p.y}) ${p.blocks} blocks, ${p.halo > 0 ? `${Math.round(p.light / p.halo)} times what the stars explain` : 'no star near'}`).join('; ');
  return `  Smooth light in the star layer ${id}: ${r.patches.length ? `${r.patches.length} patch${r.patches.length > 1 ? 'es' : ''} put back into the starless image, at ${some}` : 'no patch'}${r.nucleus ? `; the nucleus of the galaxy at (${r.nucleus.x}, ${r.nucleus.y}) too` : ''}`;
}
