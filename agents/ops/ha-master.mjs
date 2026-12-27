// A separate Ha master (taken through a Ha filter), mixed into a linear starless colour picture BEFORE it is stretched. A narrow filter
// shuts out most of the sky's light, so at the same exposure the Ha often has less grain than the red; how much each of the two counts
// follows, place by place, from the grain of both. Broad light comes from the red, whose sky is levelled together with the other colours.
// Before 2026-12-26 the Ha was laid over the finished picture instead, which could only brighten its red, not give it finer threads.
import { readXisf } from './mosaic.mjs';
import { clamp, median, onPixels, ramp, soft } from './pixels.mjs';

const BLOCK = 16, SIZES = [4, 8, 16, 32, 64], AGREE = 0.6, CLEAR = 5, LEAST = 0.05;
const mad = (a, m = median(a)) => 1.4826 * median(a.map(v => Math.abs(v - m)));

/** y = slope * x + base through points of which some do not belong; the slope halfway between both ways of fitting, so that noise in x does not flatten it. */
function line(x, y) {
  // to start with, the middle one of the slopes between pairs of points: a bright strip along an edge pulls on every average
  const n = x.length, pairs = []; for (let i = 0; i < 6000; i++) { const p = (i * 7919) % n, q = (i * 104729 + 31 * Math.floor(i / n) + 1) % n; if (Math.abs(x[p] - x[q]) > 1e-12) pairs.push((y[p] - y[q]) / (x[p] - x[q])); } if (pairs.length < 100) return null;
  let slope = median(pairs), base = median(x.map((v, i) => y[i] - slope * v)); const near = () => { const off = x.map((v, i) => y[i] - slope * v - base), s = Math.max(mad(off), 1e-12); return off.map((_, i) => i).filter(i => Math.abs(off[i]) < 3 * s); }; if (!(slope > 0)) return null; let on = near();
  for (let round = 0; round < 6; round++) {
    let mx = 0, my = 0, xx = 0, yy = 0, xy = 0; for (const i of on) { mx += x[i]; my += y[i]; } mx /= on.length; my /= on.length; for (const i of on) { const a = x[i] - mx, b = y[i] - my; xx += a * a; yy += b * b; xy += a * b; }
    if (!(xy > 0)) return null; slope = Math.sqrt((xy / xx) * (yy / xy)); base = my - slope * mx; on = near(); if (on.length < 20) return null;
  }
  return { slope, base };
}

/** Means of whole blocks in which the Ha has data everywhere: [Ha, R, G, B]. */
function blocksOf({ W, H, ch }, a) {
  const out = []; for (let y = 0; y + BLOCK <= H; y += BLOCK) for (let x = 0; x + BLOCK <= W; x += BLOCK) { const s = [0, 0, 0, 0]; let full = true; for (let j = 0; j < BLOCK && full; j++) for (let k = (y + j) * W + x, e = k + BLOCK; k < e; k++) { if (!(a[k] > 0) || !(ch[0][k] > 0)) { full = false; break; } s[0] += a[k]; s[1] += ch[0][k]; s[2] += ch[1][k]; s[3] += ch[2][k]; } if (full) out.push(s.map(v => v / (BLOCK * BLOCK))); } return out;
}

/** The blocks of the object: clearly brighter than the darkest fifth, in the Ha and in the red. */
function objectOf(blocks) {
  const from = c => { const s = blocks.map(b => b[c]).sort((p, q) => p - q).slice(0, Math.max(5, Math.floor(blocks.length / 5))), m = median(s); return m + CLEAR * Math.max(mad(s, m), 1e-12); }, h = from(0), r = from(1); return { rows: blocks.filter(b => b[0] > h && b[1] > r), h, r };
}

/**
 * `img`: linear starless { W, H, ch: [R, G, B] }; `ha`: { W, H, ch: [Ha] } of the same frame, starless too. Returns { used, reason, ch, scale,
 * cut, share, gain }: scale of the Ha against the red, cut = size in px from which light comes from the red, share = weight of the Ha in the
 * object, gain = how many times less grain (2 to 8 px) its red has. ch is null when the Ha is not used, and reason says why.
 */
export function mixHa(img, ha) {
  const { W, H, ch } = img, N = W * H, a = ha.ch[0]; if (ha.W !== W || ha.H !== H) throw new Error(`the Ha (${ha.W}x${ha.H}) and the picture (${W}x${H}) differ in size`);
  const no = reason => ({ used: false, reason, ch: null, scale: null, cut: null, share: 0, gain: 1 }), red = ch[0], blocks = blocksOf(img, a); if (blocks.length < 50) return no('too little of the Ha has data');
  const object = objectOf(blocks); if (object.rows.length < 20) return no('no object that stands out in both'); const fit = line(object.rows.map(b => b[0]), object.rows.map(b => b[1])); if (!fit) return no('the Ha does not follow the red');
  const { slope: scale, base } = fit, has = a.map((v, k) => (v > 0 && red[k] > 0 ? 1 : 0)), h = a.map((v, k) => (has[k] ? scale * v + base : red[k])), inside = soft(a, W, H, 8).map((v, k) => (has[k] && v > object.h && red[k] > 0 ? 1 : 0));
  // where the Ha has no data, and close to it, it counts for nothing
  const near = soft(has, W, H, 6).map(v => ramp(v, 0.9, 0.999));
  // the largest layer in which both show the same: compared place by place, then the middle one of the places of the object. One sum over the
  // whole object would be decided by its few brightest places, such as the glow of a blue star, which the Ha does not have (Horsehead, 2026-12-27)
  const same = SIZES.map(s => {
    const layer = x => { const p = soft(x, W, H, s / 2), q = soft(x, W, H, s); return p.map((v, k) => (near[k] === 1 ? v - q[k] : 0)); }, p = layer(red), q = layer(h), round = f => soft(f, W, H, 2 * s), pq = round(p.map((v, k) => v * q[k])), pp = round(p.map(v => v * v)), qq = round(q.map(v => v * v)), o = [];
    for (let k = 0; k < N; k += 7) if (inside[k] && near[k] === 1) o.push(pp[k] > 0 && qq[k] > 0 ? pq[k] / Math.sqrt(pp[k] * qq[k]) : 0); return o.length ? median(o) : 0;
  });
  const cut = SIZES.filter((s, i) => i > 0 && same[i] >= AGREE && same[i - 1] >= AGREE).pop(); if (!cut) return no('the Ha and the red show different structure');
  // broader light from the red; places that differ far more than the rest (a falsely bright edge, blue light) do not leak into it
  const over = (x, w, s) => { const n = soft(w, W, H, s), v = soft(x.map((u, k) => u * w[k]), W, H, s); return v.map((u, k) => (n[k] > 1e-3 ? u / n[k] : 0)); }, some = x => { const o = []; for (let k = 0; k < N; k += 7) if (near[k] === 1) o.push(x[k]); return o; };
  const diff = red.map((v, k) => v - h[k]), rough = over(diff, near, 4), local = over(diff, near, cut), away = rough.map((v, k) => v - local[k]), limit = CLEAR * mad(some(away)), good = near.map((v, k) => (Math.abs(away[k]) < limit ? v : 0));
  for (let i = 0; i < 3; i++) { const broad = over(red.map((v, k) => v - h[k]), good, cut); for (let k = 0; k < N; k++) h[k] += broad[k]; }   // what the first round leaves of a slope at the edges, the next ones take
  const left = over(red.map((v, k) => v - h[k]), near, 4), most = CLEAR * Math.max(mad(some(left)), 1e-12), differs = soft(left.map(v => (Math.abs(v) > most ? 1 : 0)), W, H, 4);
  // the weight that leaves least grain: what both have in common is light, the rest of each is its grain
  const fine = x => { const p = soft(x, W, H, 1), q = soft(x, W, H, 4); return p.map((v, k) => v - q[k]); }, p = fine(red), q = fine(h), of = f => soft(f, W, H, BLOCK), rr = of(p.map(v => v * v)), hh = of(q.map(v => v * v)), rh = of(p.map((v, k) => v * q[k])), w = new Float32Array(N); let sum = 0, n = 0, before = 0, after = 0;
  for (let k = 0; k < N; k++) {
    const gr = Math.max(0, rr[k] - rh[k]), gh = Math.max(0, hh[k] - rh[k]); w[k] = near[k] * (1 - ramp(differs[k], 0.02, 0.3)) * (gr + gh > 0 ? gr / (gr + gh) : 0);
    if (inside[k]) { sum += w[k]; n++; before += gr; after += w[k] ** 2 * gh + (1 - w[k]) ** 2 * gr; }
  }
  const share = n ? sum / n : 0, gain = after > 0 ? Math.sqrt(before / after) : 1; if (share < LEAST) return { ...no('the Ha has more grain than the red'), scale, cut, share };
  const slope = c => clamp(line(object.rows.map(b => b[1]), object.rows.map(b => b[1 + c]))?.slope ?? 0), rate = [1, slope(1), slope(2)];
  return { used: true, reason: null, ch: ch.map((x, c) => x.map((v, k) => Math.max(0, v + rate[c] * w[k] * (h[k] - red[k])))), scale, cut, share, gain };
}

/** Mixes the linear starless Ha that `prepare` leaves in a file into the open linear starless `viewId`. If they cannot be mixed the picture stays as it is: { used: false, reason }. */
export async function haBeforeStretch(ctx, viewId, { prepare, ops, log = () => {} }) {
  const file = await prepare(); let r; try {
    const x = readXisf(file), ha = { W: x.W, H: x.H, ch: [x.data.subarray(0, x.W * x.H)] };
    r = await onPixels(ctx, viewId, img => { const m = mixHa(img, ha); return { ...m, ch: m.ch ?? img.ch }; }, ops && { ops });
  } catch (e) { r = { used: false, reason: e.message }; }
  const { ch, ...told } = r; log(told.used ? `  Ha master: weight ${told.share.toFixed(2)} in the object, the light broader than ${told.cut} px from the red, ${told.gain.toFixed(1)} times less grain in the red` : `  Ha master not used: ${told.reason}`); return told;
}
