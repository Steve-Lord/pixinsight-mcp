// ============================================================================
// Finishing steps for a stretched picture: sky fit, star colour, lift, outline (Node), white star cores and green cast
// (PixInsight, because its own blur is part of the result). CLI: scripts/astro-tools.mjs; the mosaic command uses them too.
//
// From the "post" scripts of the approved Milky Way pictures, both Veils, M42, M45, NGC 6888 and M8/M20 (2026-12). The
// numbers and the order of the operations are theirs, so the results are the same pixels. Nebula and stars are lifted
// apart: `lift` is meant for a starless layer, `screen` puts the stars back.
// An image is { W, H, ch: [Float32Array, Float32Array, Float32Array] }; every step returns new planes.
// ============================================================================
import fs from 'fs';
import path from 'path';
import os from 'os';
import { readXisf, readXisfHeader, parseXisfImage, writeXisf, writePng16 } from './mosaic.mjs';
import { starSplit } from './finish-tools.mjs';
import { withPixInsight } from './pi-own.mjs';

const clamp = v => Math.max(0, Math.min(1, v)), planes = N => [0, 1, 2].map(() => new Float32Array(N));
const lum = (a, b, c) => 0.2126 * a + 0.7152 * b + 0.0722 * c;
/** As PixInsight's image median: the mean of the two middle values when the number is even. */
const median = (a) => { const s = Float32Array.from(a).sort(), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const sameSize = (a, b, what) => { if (a.W !== b.W || a.H !== b.H) throw new Error(`${what} have different sizes (${a.W}x${a.H} and ${b.W}x${b.H})`); };
const fits = ({ W, H }, cov) => { if (cov.length !== W * H) throw new Error(`the coverage mask does not fit the ${W}x${H} picture`); };

const BLOCK = 64;
/** Median of every whole 64 px block: [x, y, R, G, B], x and y at its centre. `min`: leaves out blocks with a channel below it (a black outline). */
export function skyBlocks({ W, H, ch }, { min = 0 } = {}) {
  const out = [], v = new Float32Array(BLOCK * BLOCK);
  for (let by = 0; by + BLOCK <= H; by += BLOCK) for (let bx = 0; bx + BLOCK <= W; bx += BLOCK) {
    const e = [bx + BLOCK / 2, by + BLOCK / 2]; for (const a of ch) { for (let y = 0; y < BLOCK; y++) v.set(a.subarray((by + y) * W + bx, (by + y) * W + bx + BLOCK), y * BLOCK); e.push(median(v)); }
    if (Math.min(e[2], e[3], e[4]) >= min) out.push(e);
  }
  return out;
}

export const terms = (x, y, W, H) => { const u = 2 * x / W - 1, v = 2 * y / H - 1; return [1, u, v, u * u, u * v, v * v]; };
/** Least squares by the normal equations, Gauss-Jordan with pivoting. */
export function solve(A, b) {
  const n = A[0].length; let M = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)), A.reduce((s, r, k) => s + r[i] * b[k], 0)]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]];
    M = M.map((row, r) => { if (r === i) return row; const f = M[r][i] / M[i][i]; return row.map((a, k) => a - f * M[i][k]); });
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** A degree-2 surface per channel through the darkest 30 % of the blocks. `T`: the grey the sky is set to. */
export function fitSky(blocks, W, H, { part = 0.3 } = {}) {
  const L = b => lum(b[2], b[3], b[4]), sky = blocks.slice().sort((p, q) => L(p) - L(q)).slice(0, Math.floor(blocks.length * part));
  if (sky.length < 12) throw new Error(`only ${sky.length} sky blocks: too few for a sky surface`);
  const A = sky.map(b => terms(b[0], b[1], W, H)), coef = [0, 1, 2].map(c => solve(A, sky.map(b => b[2 + c]))), value = (c, x, y) => terms(x, y, W, H).reduce((s, f, i) => s + coef[c][i] * f, 0);
  const T = sky.reduce((s, b) => s + (0.2126 * value(0, b[0], b[1]) + 0.7152 * value(1, b[0], b[1]) + 0.0722 * value(2, b[0], b[1])), 0) / sky.length;
  const cast = []; for (const x of [0, W / 2, W]) for (const y of [0, H / 2, H]) { const [r, g, b] = [0, 1, 2].map(c => value(c, x, y)); cast.push({ x, y, rg: r - g, bg: b - g }); }
  return { coef, T, used: sky.length, blocks: blocks.length, cast };
}
/** Coefficients at 6 decimals, as the PixelMath formula of the approved pictures had them. */
export function subtractSky({ W, H, ch }, { coef, T }) {
  const out = planes(W * H), t = +T.toFixed(6);
  for (let c = 0; c < 3; c++) { const a = coef[c].map(v => +v.toFixed(6)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = 2 * x / W - 1, v = 2 * y / H - 1, k = y * W + x; out[c][k] = clamp(ch[c][k] - (a[0] + a[1] * u + a[2] * v + a[3] * u * u + a[4] * u * v + a[5] * v * v) + t); } }
  return out;
}

/** Where the star layer sits inside a larger linear master: its brightest peaks, tried at every shift against the master's green. */
function findOffset(linear, stars) {
  const { W, H } = stars, dW = linear.W - W, dH = linear.H - H, g = stars.ch[1], peaks = []; if (dW < 0 || dH < 0) throw new Error(`the linear master (${linear.W}x${linear.H}) is smaller than the star layer (${W}x${H})`);
  if (!dW && !dH) return [0, 0];
  for (let y = 8; y < H - 8; y++) for (let x = 8; x < W - 8; x++) { const k = y * W + x, v = g[k]; if (v > 0.25 && v >= g[k - 1] && v >= g[k + 1] && v >= g[k - W] && v >= g[k + W]) peaks.push([v, x, y]); }
  if (!peaks.length) throw new Error('no star in the star layer to find its place in the linear master');
  peaks.sort((a, b) => b[0] - a[0]); peaks.length = Math.min(400, peaks.length); let best = -1, off = [0, 0]; const n = dW + 1, sums = new Float64Array(n * (dH + 1));
  for (let dy = 0; dy <= dH; dy++) for (let dx = 0; dx <= dW; dx++) { let t = 0; for (const [, x, y] of peaks) t += linear.ch[1][(y + dy) * linear.W + x + dx]; sums[dy * n + dx] = t; if (t > best) { best = t; off = [dx, dy]; } }
  // the right place stands out: 3 to 9 times further above the middle than any place more than 6 px away; a wrong one about 1 time (Rosette, 2026-12-22)
  let far = 0; for (let i = 0; i < sums.length; i++) if (sums[i] > far && Math.hypot(i % n - off[0], Math.floor(i / n) - off[1]) > 6) far = sums[i]; const mid = sums.sort()[sums.length >> 1];
  if (far > mid && best - mid < 1.5 * (far - mid)) throw new Error(`cannot tell where the ${W}x${H} picture lies in the ${linear.W}x${linear.H} linear master: their stars do not match clearly. Give the master this picture was made from, and a picture with its stars`);
  return off;
}
const cut = (img, [x0, y0], W, H) => ({ W, H, ch: img.ch.map(a => { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) o.set(a.subarray((y + y0) * img.W + x0, (y + y0) * img.W + x0 + W), y * W); return o; }) });

/**
 * The colour of the stars, from the linear master, on the brightness of the stretched star layer.
 * strength: 1 = as measured. White balance: the average star is white, from stars whose red and blue are below `maxLevel`.
 * clip: level in the master above which a star is clipped; such a star is made white and not used for the balance.
 * Green is set midway between red and blue (the full-spectrum 30D leaks infrared, which makes stars magenta);
 * measuredGreen keeps the green of the master. reduce: brightness ^ reduce, colour kept, for smaller stars.
 */
export function starColour(linear, stars, { strength = 1.5, maxLevel = 0.085, clip = null, measuredGreen = false, reduce = 1 } = {}) {
  const { W, H } = stars, N = W * H, off = findOffset(linear, stars), { ch } = cut(linear, off, W, H), bg = ch.map(median), sd = ch.map((a, c) => 1.4826 * median(a.map(v => Math.abs(v - bg[c]))));
  const usable = clip == null ? i => ch[0][i] < maxLevel && ch[2][i] < maxLevel : i => ch[0][i] < clip && ch[1][i] < clip && ch[2][i] < clip, sum = [0, 0, 0]; let n = 0;
  for (let i = 0; i < N; i++) { const g = ch[1][i] - bg[1]; if (g > 40 * sd[1] && g < 300 * sd[1] && usable(i)) { for (let c = 0; c < 3; c++) sum[c] += ch[c][i] - bg[c]; n++; } }
  if (!n) throw new Error(`no usable star in the linear master: none is 40 to 300 times brighter than the noise and below ${clip ?? maxLevel} (sky ${bg.map(v => v.toFixed(4)).join(' ')})`);
  const wb = [sum[1] / sum[0], 1, sum[1] / sum[2]], q = planes(N).map(a => a.fill(1)), lim = z => Math.max(0.35, Math.min(2.2, z));
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    let v0 = 0, v1 = 0, v2 = 0, clipped = false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = (y + dy) * W + x + dx, a = ch[0][j], b = ch[1][j], c = ch[2][j]; v0 += (a - bg[0]) * wb[0]; v1 += (b - bg[1]) * wb[1]; v2 += (c - bg[2]) * wb[2]; if (clip != null && (a > clip || b > clip || c > clip)) clipped = true; }
    const mean = (v0 + v1 + v2) / 3, k = y * W + x; if (clipped || mean / 9 < 8 * sd[1]) continue;
    const r = v0 / mean, b = v2 / mean, g = measuredGreen ? v1 / mean : (r + b) / 2, m = (r + g + b) / 3; q[0][k] = lim(r / m); q[1][k] = lim(g / m); q[2][k] = lim(b / m);
  }
  const out = planes(N);
  for (let k = 0; k < N; k++) { const l = lum(stars.ch[0][k], stars.ch[1][k], stars.ch[2][k]), f = q.map(a => 1 + strength * (a[k] - 1)), lc = lum(f[0], f[1], f[2]); for (let c = 0; c < 3; c++) out[c][k] = clamp(l * f[c] / Math.max(lc, 0.2)); }
  if (reduce !== 1) for (let k = 0; k < N; k++) { const l = Math.max(1e-6, lum(out[0][k], out[1][k], out[2][k])), f = Math.exp(reduce * Math.log(l)) / l; for (let c = 0; c < 3; c++) out[c][k] = clamp(out[c][k] * f); }
  return { ch: out, off, wb, starPixels: n, bg, sd };
}

/** Stars on a base: 1 - (1 - base)(1 - stars). */
export function screen(base, stars) {
  sameSize(base, stars, 'the picture and its star layer'); return base.ch.map((a, c) => a.map((v, k) => clamp(1 - (1 - v) * (1 - stars.ch[c][k]))));
}

/** Brighter by a midtones curve on the brightness, colour ratios kept. `target`: where the median goes; `midtone`: the curve itself. */
export function lift(img, { target = null, midtone = null, coverage = null } = {}) {
  if (target == null && midtone == null) throw new Error('lift needs a target or midtone'); for (const [n, v] of Object.entries({ target, midtone })) if (v != null && !(v > 0 && v < 1)) throw new Error(`${n} must lie between 0 and 1 (got ${v})`);
  if (coverage) fits(img, coverage); const inside = a => (coverage ? a.filter((_, k) => coverage[k] > 0) : a), before = img.ch.map(a => median(inside(a))), x = lum(...before);
  if (midtone == null && !(x > 0)) throw new Error('the median is 0, so there is nothing to lift it from: give a midtone, or the coverage mask of a mosaic');
  const m = midtone ?? x * (target - 1) / (2 * x * target - x - target), out = planes(img.W * img.H), [R, G, B] = img.ch;
  for (let k = 0; k < R.length; k++) { const l = lum(R[k], G[k], B[k]), f = ((m - 1) * l / ((2 * m - 1) * l - m)) / Math.max(l, 1e-6), s = Math.max(Math.max(Math.max(R[k], G[k]), B[k]) * f, 1); out[0][k] = clamp(R[k] * f / s); out[1][k] = clamp(G[k] * f / s); out[2][k] = clamp(B[k] * f / s); }
  return { ch: out, midtone: m, before, after: out.map(a => median(inside(a))) };
}

/** Black where the mosaic has no picture, with one soft pixel at the edge. */
export function outline(img, cov) {
  fits(img, cov); const { W, H } = img, soft = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) { s += cov[yy * W + xx]; n++; } } soft[y * W + x] = s / n * cov[y * W + x]; }
  return img.ch.map(a => a.map((v, k) => v * soft[k]));
}

/** The part of a linear master that a picture cropped from it shows; the master itself when the sizes are equal. */
export const cropLike = (linear, picture) => (linear.W === picture.W && linear.H === picture.H ? linear : cut(linear, findOffset(linear, picture), picture.W, picture.H));

// ---------- clipped star cores -> white (blur the mask with sigma 2.5 between the two steps) ----------
const brightest = ch => Float32Array.from(ch[0], (v, k) => Math.max(v, ch[1][k], ch[2][k]));
/** Mask from the linear master: 0 up to `from`, 1 from `from + span` on, by the brightest channel. */
export function coreMask({ ch }, { from, span }) {
  if (!(from > 0 && from < 1)) throw new Error(`from must lie between 0 and 1 (got ${from})`); if (!(span > 0)) throw new Error(`span must be larger than 0 (got ${span})`);
  return brightest(ch).map(v => Math.min(1, Math.max(0, (v - from) / span)));
}
/** Under the blurred, doubled mask every pixel takes its brightest channel. */
export function whitenCores({ ch }, blurred) {
  if (blurred.length !== ch[0].length) throw new Error('the core mask does not fit the picture'); const out = planes(blurred.length);
  for (let k = 0; k < blurred.length; k++) { const m = Math.fround(Math.min(1, 2 * blurred[k])), top = Math.max(ch[0][k], ch[1][k], ch[2][k]); for (let c = 0; c < 3; c++) out[c][k] = clamp(ch[c][k] * (1 - m) + top * m); }
  return out;
}
/** Where a master's stars clip: its brightest 0.1 %, 0.01 % and the top, by the brightest channel. */
export function brightLevels({ ch }) { const s = brightest(ch).sort(), at = f => s[Math.min(s.length - 1, Math.floor(f * s.length))]; return { p999: at(0.999), p9999: at(0.9999), max: s[s.length - 1] }; }

/**
 * Takes out a broad green excess, brightness unchanged. The excess is read from a copy blurred with sigma 16, so the grain
 * gets no magenta tint; where red or blue lead there is none.
 */
export function removeGreen(img, blurred, amount = 0.8) {
  sameSize(img, blurred, 'the picture and its blurred copy'); const out = planes(img.W * img.H), [r, g, b] = blurred.ch;
  for (let k = 0; k < r.length; k++) { const e = amount * Math.max(0, g[k] - (r[k] + b[k]) / 2); out[0][k] = clamp(img.ch[0][k] + 0.715 * e); out[1][k] = clamp(img.ch[1][k] - 0.285 * e); out[2][k] = clamp(img.ch[2][k] + 0.715 * e); }
  return out;
}

// ---------- files ----------
export function readPicture(file) {
  if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`); const i = readXisf(file), N = i.W * i.H; if (i.C !== 3) throw new Error(`${file} has ${i.C} channel${i.C === 1 ? '' : 's'}; this step needs a colour picture`);
  return { W: i.W, H: i.H, ch: [0, 1, 2].map(c => i.data.subarray(c * N, (c + 1) * N)) };
}
/** Small picture some programs show for the file: made from the new pixels. */
function newThumbnail(fd, head, { W, H, ch }) {
  const t = (head.match(/<Thumbnail\b[^>]*>/) || [''])[0], geo = (t.match(/geometry="(\d+):(\d+):3"/) || []).slice(1).map(Number), loc = t.match(/location="attachment:(\d+):(\d+)"/);
  if (!geo.length || !loc || !/sampleFormat="UInt8"/.test(t) || /compression=/.test(t) || +loc[2] !== geo[0] * geo[1] * 3) return; const [w, h] = geo, b = Buffer.alloc(w * h * 3);
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[c * w * h + y * w + x] = Math.round(255 * clamp(ch[c][Math.floor((y + 0.5) * H / h) * W + Math.floor((x + 0.5) * W / w)]));
  fs.writeSync(fd, b, 0, b.length, +loc[1]);
}
/**
 * Writes <out>.xisf and, unless png is false, a 16-bit <out>.png beside it. `like`: a file of the same size whose header is
 * kept, with its plate solution, keywords and colour profile. Half a file never carries the final name.
 */
export function writePicture(out, { W, H, ch }, { like = null, png = true } = {}) {
  const base = out.replace(/\.xisf$/i, ''), file = `${base}.xisf`, part = `${base}.part.xisf`; if (like && path.resolve(like) === path.resolve(file)) throw new Error(`${file} would replace its own input`); fs.mkdirSync(path.dirname(file), { recursive: true });
  const head = like && readXisfHeader(like), g = head && parseXisfImage(head, like, { any: true });
  if (g && g.fmt === 'Float32' && g.W === W && g.H === H && g.C === 3 && !/checksum=/.test(head)) {
    fs.copyFileSync(like, part, fs.constants.COPYFILE_FICLONE); fs.chmodSync(part, 0o644); const fd = fs.openSync(part, 'r+');
    try { ch.forEach((a, c) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); for (let n = 0; n < b.length;) n += fs.writeSync(fd, b, n, b.length - n, g.offset + c * W * H * 4 + n); }); newThumbnail(fd, head, { W, H, ch }); } finally { fs.closeSync(fd); }
  } else writeXisf(part, W, H, 3, ch);
  fs.renameSync(part, file); if (png) { writePng16(`${base}.part.png`, W, H, ch); fs.renameSync(`${base}.part.png`, `${base}.png`); } return file;
}

/** PixInsight's own Gaussian blur of a file. */
export async function blur(ctx, input, output, sigma) {
  const r = await ctx.pjsr(`var ws = ImageWindow.open(${JSON.stringify(input)}), w = ws[0]; for (var i = 1; i < ws.length; i++) ws[i].forceClose(); w.mainView.id = 'FF_blur';
var C = new Convolution; C.mode = Convolution.prototype.Parametric; C.sigma = ${Number(sigma)}; C.shape = 2; C.aspectRatio = 1; C.rotationAngle = 0; if (!C.executeOn(w.mainView)) throw new Error('Convolution failed');
var p = ${JSON.stringify(output)}; if (File.exists(p)) File.remove(p); w.saveAs(p, false, false, false, false); w.forceClose(); 'ok';`, { timeout: 600000 });
  if (r?.status === 'error' || !fs.existsSync(output)) throw new Error(`blur: ${r?.error?.message || 'PixInsight wrote no file'}`); return output;
}

// ---------- one step on files (CLI) ----------
/** Starless and star layer: the ones given, or a split of the picture, kept beside the result for the next try. */
async function layersOf(o, { session, split, log }) {
  if (o.starless) return { starless: o.starless, stars: o.stars };
  const dir = `${o.out.replace(/\.xisf$/i, '')}_layers`, note = path.join(dir, 'from.json'), l = { starless: path.join(dir, 'starless.xisf'), stars: path.join(dir, 'stars.xisf') }, st = fs.statSync(o.input), from = JSON.stringify({ input: o.input, size: st.size, mtime: st.mtimeMs });
  if (fs.existsSync(note) && fs.readFileSync(note, 'utf8') === from && fs.existsSync(l.starless) && fs.existsSync(l.stars)) { log(`using the layers in ${dir} again`); return l; }
  if (!fs.existsSync(note) && (fs.existsSync(l.starless) || fs.existsSync(l.stars))) throw new Error(`${dir} holds layers this step did not split. Use them with --starless and --stars, or choose another --out`);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(note, '{}'); log(`splitting ${o.input} into ${dir}`); await session(ctx => split(ctx, { input: o.input, outDir: dir }), { log }); fs.writeFileSync(note, from); return l;
}

/** Runs one finishing step from file to file. `o`: finishOptions of astro-tools. PixInsight is opened only for a split or a blur. */
export async function finishStep(cmd, o, { session = withPixInsight, split = starSplit, blurred = blur, log = () => {} } = {}) {
  const tools = { session, split, log }, cov = () => { const c = readXisf(o.coverage); if (c.C !== 1) throw new Error(`${o.coverage} is no coverage mask: it has ${c.C} channels`); return c.data; };
  const save = (img, ch, like) => { const file = writePicture(o.out, { W: img.W, H: img.H, ch }, { like }); return { out: file, png: file.replace(/\.xisf$/, '.png') }; };
  const soft = async (img, sigma) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-')), a = path.join(dir, 'in.xisf'), b = path.join(dir, 'out.xisf'); try { writeXisf(a, img.W, img.H, img.ch.length, img.ch); await session(ctx => blurred(ctx, a, b, sigma), { log }); return readXisf(b); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };
  switch (cmd) {
    case 'sky-fit': {
      const img = readPicture(o.input), c = o.coverage && cov(), fit = fitSky(skyBlocks(c ? { ...img, ch: outline(img, c) } : img, { min: c ? 0.01 : 0 }), img.W, img.H), ch = subtractSky(img, fit);
      return { ...save(img, c ? outline({ ...img, ch }, c) : ch, o.input), grey: fit.T, skyBlocks: fit.used, blocks: fit.blocks, cast: fit.cast };
    }
    case 'star-colour': {
      const l = await layersOf(o, tools), base = readPicture(l.starless), s = starColour(readPicture(o.linear), readPicture(l.stars), o);
      return { ...save(base, screen(base, { W: base.W, H: base.H, ch: s.ch }), o.input || o.starless), starPixels: s.starPixels, balance: s.wb, offset: s.off, ...(s.starPixels < 1000 ? { warning: `only ${s.starPixels} star pixels (fewer than 1,000) set the white balance, so the star colours may be weak or tinted` } : {}) };
    }
    case 'lift': {
      const c = o.coverage && cov(), how = { target: o.target, midtone: o.midtone, coverage: c || null }, done = (img, ch, r) => ({ ...save(img, ch, o.input || o.starless), midtone: r.midtone, before: r.before, after: r.after });
      if (o.withStars) { const img = o.input ? readPicture(o.input) : (() => { const a = readPicture(o.starless); return { ...a, ch: screen(a, readPicture(o.stars)) }; })(), r = lift(img, how); return done(img, r.ch, r); }
      const l = await layersOf(o, tools), base = readPicture(l.starless), r = lift(base, how); return done(base, screen({ ...base, ch: r.ch }, readPicture(l.stars)), r);
    }
    case 'white-cores': {
      const master = readPicture(o.linear); if (o.from == null || o.span == null) { const b = brightLevels(master), f = v => v.toFixed(4); throw new Error(`white-cores needs --from and --span, which depend on the master. The brightest channel of ${o.linear}: the top 0.1 % of the pixels lie above ${f(b.p999)}, the top 0.01 % above ${f(b.p9999)}, the brightest is ${f(b.max)}. Clipped stars sit at the top: M42 took 0.45 and 0.30, M8/M20 0.050 and 0.008`); }
      const img = readPicture(o.input), mask = coreMask(cropLike(master, img), o); let n = 0; for (const v of mask) if (v > 0) n++; if (!n) throw new Error(`no pixel of ${o.linear} is above ${o.from} here, so there is no core to whiten`);
      return { ...save(img, whitenCores(img, (await soft({ W: img.W, H: img.H, ch: [mask] }, 2.5)).data), o.input), corePixels: n };
    }
    case 'green-cast': { const img = readPicture(o.input), b = await soft(img, o.sigma), N = img.W * img.H; return save(img, removeGreen(img, { W: b.W, H: b.H, ch: [0, 1, 2].map(c => b.data.subarray(c * N, (c + 1) * N)) }, o.amount), o.input); }
    case 'outline': { const img = readPicture(o.input); return save(img, outline(img, cov()), o.input); }
    default: throw new Error(`unknown step ${cmd}`);
  }
}
