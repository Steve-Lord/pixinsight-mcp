// ============================================================================
// PixInsight's part of the names on a finished picture (sky-names.mjs chooses and places them): which entries of its object lists lie in
// the picture, how bright the picture is where, how wide the letters are, and the drawing. A picture is opened, never changed, and closed.
//   saveSkyObjects (while the picture still has its coordinates) -> followCrop -> makePlan (once per run) -> drawNames (each picture)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { readEntries, joinEntries, chooseNames, placeNames } from './sky-names.mjs';

const Q = v => JSON.stringify(v), SHADOW = 2.5, QUALITY = 95;   // shadow softness in thousandths of the shorter side; JPEG quality (M33: 3 MB)
const LISTS = ['Messier', 'NGC-IC', 'Caldwell'], MORE = [['Sh2', 'Sh2-'], ['vdB', 'vdB'], ['Barnard', 'B']];

async function ask(ctx, code) {
  const r = await ctx.pjsr(code); if (r?.status === 'error') throw new Error(r.error?.message || 'error in PixInsight');
  return JSON.parse(String(r?.outputs?.consoleOutput || '').trim() || '{"reason":"no answer from PixInsight"}');
}
const openPjsr = file => `var ws = ImageWindow.open(${Q(file)}); if (!ws || ws.length < 1) throw new Error('cannot open ' + ${Q(file)}); for (var n = 1; n < ws.length; n++) ws[n].forceClose(); var w = ws[0];`;

/** Writes `out`: { width, height, scale (arcsec per pixel), grid (for fieldOf), gaia, lists: { name: { header, rows: [[line, x, y]] } } }. `from`: { view } or { path }. */
export function skyObjectsPjsr(from, out) {
  const work = `
    if (!w.hasAstrometricSolution) return JSON.stringify({ reason: 'no plate solution' });
    var W = w.mainView.image.width, H = w.mainView.image.height, rd = Math.PI / 180, dir = CoreApplication.srcDirPath + '/../include/pjsr/astrometry/';
    var sep = function (a, b) { return Math.acos(Math.max(-1, Math.min(1, Math.sin(a.y * rd) * Math.sin(b.y * rd) + Math.cos(a.y * rd) * Math.cos(b.y * rd) * Math.cos((a.x - b.x) * rd)))) / rd; };
    var c = w.imageToCelestial(new Point(W / 2, H / 2)), R = 0, count = 0, o = { width: W, height: H, scale: sep(w.imageToCelestial(new Point(W / 2 - 50, H / 2)), w.imageToCelestial(new Point(W / 2 + 50, H / 2))) * 36, lists: {} };
    [[0, 0], [W, 0], [0, H], [W, H], [W / 2, 0], [W / 2, H], [0, H / 2], [W, H / 2]].forEach(function (p) { var e = w.imageToCelestial(new Point(p[0], p[1])); if (e) R = Math.max(R, sep(c, e)); });
    var N = 16, points = []; for (var j = 0; j <= N; j++) for (var i = 0; i <= N; i++) { var q = w.imageToCelestial(new Point(i * W / N, j * H / N)); points.push(q ? [(q.x + 360) % 360, q.y] : null); }
    o.grid = { n: N, x0: 0, y0: 0, width: W, height: H, points: points };
    if (typeof Gaia !== 'undefined') { var G = new Gaia; G.command = 'get-info'; G.dataRelease = Gaia.DataRelease_3; G.verbosity = 0; G.executeGlobal(); if (G.isValid) o.gaia = G.databaseFilePaths; }   // for the charts' stars
    var put = function (rows, line, ra, dec) {   // the far side of the sky can land in the picture too: the distance decides first
      if (!isFinite(ra) || !isFinite(dec) || sep(c, new Point(ra, dec)) > R * 1.01) return;
      var p = w.celestialToImage(new Point(ra, dec)); if (p && p.x >= 0 && p.y >= 0 && p.x < W && p.y < H) { rows.push([line, +(p.x - 0.5).toFixed(1), +(p.y - 0.5).toFixed(1)]); count++; }
    };
    ${Q(LISTS)}.forEach(function (name) {
      var L = File.readLines(dir + name + '.csv').filter(function (l) { return l.trim().length > 0; }), rows = [];
      for (var i = 1; i < L.length; i++) { var f = L[i].split(','); if (f[1].trim() && f[2].trim()) put(rows, L[i], parseFloat(f[1]), parseFloat(f[2])); }
      o.lists[name] = { header: L[0], rows: rows };
    });
    if (count === 0 && typeof ExtendedSources !== 'undefined') ${Q(MORE)}.forEach(function (d) {   // nebula lists, only when there is nothing better known
      var S = new ExtendedSources, rows = []; S.command = 'search'; S.database = d[0]; S.centerRA = c.x; S.centerDec = c.y; S.radius = Math.min(180, R * 1.05); S.sourceLimit = 5000; S.loadOutlines = false; S.verbosity = 0;
      if (!S.executeGlobal()) return;
      var list = S.objects;   // read once: every access copies the whole list
      for (var i = 0; i < list.length; i++) {
        var q = list[i], size = 120 * (q[ExtendedSources.objects_a] || q[ExtendedSources.objects_boundingRadius] || 0), id = String(q[ExtendedSources.objects_name]).replace(/\\s+/g, '').replace(/^(Sh2-|vdB|Barnard|B)/i, d[1]);
        put(rows, [id, q[ExtendedSources.objects_ra], q[ExtendedSources.objects_dec], '', size.toFixed(2), 'Nebula', ''].join(','), q[ExtendedSources.objects_ra], q[ExtendedSources.objects_dec]);
      }
      o.lists[d[0]] = { header: 'id,alpha,delta,magnitude,diameter,Type,Common name', rows: rows };
    });
    File.writeTextFile(${Q(out)}, JSON.stringify(o)); return JSON.stringify({ objects: count });`;
  return from.path ? `(function () { ${openPjsr(from.path)} try { return (function () {${work}
  })(); } finally { w.forceClose(); } })();` : `(function () { var w = ImageWindow.windowById(${Q(from.view)}); if (w.isNull) return JSON.stringify({ reason: 'view not found: ' + ${Q(from.view)} });${work}
  })();`;
}

/** The list entries inside a picture that still has its plate solution, kept in `file`: { file, objects } or { reason }. */
export async function saveSkyObjects(ctx, from, file) {
  try {
    const o = await ask(ctx, skyObjectsPjsr(from, file)); if (o.reason) return { reason: o.reason };
    const sky = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify({ ...sky, field: fieldOf(sky) })); return { file, objects: o.objects };
  } catch (e) { return { reason: e.message }; }
}

/**
 * Where a picture lies in the sky, for the charts: centre, orientation (as PixInsight's AstrometricMetadata counts it), size and outline, in
 * degrees; null when it has no coordinates. `grid`: the directions of (n+1) x (n+1) points spread over the picture as it was noted, which
 * covers x0, y0, width, height of today's, so that it holds after a crop as well.
 */
export function fieldOf({ width, height, scale, grid }) {
  if (!grid) return null;
  const { n, points } = grid, rad = Math.PI / 180;
  const at = (x, y) => {   // between the points, as directions in space: 0 h and the poles are nothing special there
    const u = Math.min(n, Math.max(0, (x - grid.x0) / grid.width * n)), v = Math.min(n, Math.max(0, (y - grid.y0) / grid.height * n)), i = Math.min(n - 1, Math.floor(u)), j = Math.min(n - 1, Math.floor(v)), s = [0, 0, 0];
    for (const [a, b, part] of [[0, 0, (1 - u + i) * (1 - v + j)], [1, 0, (u - i) * (1 - v + j)], [0, 1, (1 - u + i) * (v - j)], [1, 1, (u - i) * (v - j)]]) {
      if (part <= 0) continue; const p = points[(j + b) * (n + 1) + i + a]; if (!p) return null;
      const c = Math.cos(p[1] * rad); s[0] += part * c * Math.cos(p[0] * rad); s[1] += part * c * Math.sin(p[0] * rad); s[2] += part * Math.sin(p[1] * rad);
    }
    return { ra: (Math.atan2(s[1], s[0]) / rad + 360) % 360, dec: Math.atan2(s[2], Math.hypot(s[0], s[1])) / rad };
  };
  const c = at(width / 2, height / 2), d = Math.min(width, height) / 16, step = (dx, dy) => { const a = at(width / 2 + dx, height / 2 + dy), b = at(width / 2 - dx, height / 2 - dy); return a && b && [(((a.ra - b.ra + 540) % 360) - 180) * Math.cos(c.dec * rad), a.dec - b.dec]; };
  const sx = c && step(d, 0), sy = c && step(0, d); if (!sx || !sy) return null;
  const mirrored = sx[0] * sy[1] - sy[0] * sx[1] < 0, turn = Math.atan2(sx[0] + sy[0], sx[1] + sy[1]) / rad + 135, rotation = (((mirrored ? -90 - turn : turn) + 540) % 360) - 180;
  const outline = [[0, 0, 1, 0], [1, 0, 0, 1], [1, 1, -1, 0], [0, 1, 0, -1]].flatMap(([x, y, dx, dy]) => Array.from({ length: 16 }, (_, k) => at((x + dx * k / 16) * width, (y + dy * k / 16) * height))).filter(Boolean);
  return { ...c, rotation, mirrored, width: scale * width / 3600, height: scale * height / 3600, outline };
}

/** After a crop of `viewId` by `box` (x0, y0 = its new top left corner): the objects and the field move along. */
export async function followCrop(ctx, viewId, file, box) {
  if (!box) return;
  const { width, height } = await ask(ctx, `var w = ImageWindow.windowById(${Q(viewId)}); JSON.stringify({ width: w.mainView.image.width, height: w.mainView.image.height });`), sky = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const l of Object.values(sky.lists)) l.rows = l.rows.map(([line, x, y]) => [line, +(x - box.x0).toFixed(1), +(y - box.y0).toFixed(1)]).filter(([, x, y]) => x >= 0 && y >= 0 && x < width && y < height);
  const next = { ...sky, width, height, ...(sky.grid ? { grid: { ...sky.grid, x0: sky.grid.x0 - box.x0, y0: sky.grid.y0 - box.y0 } } : {}) }; fs.writeFileSync(file, JSON.stringify({ ...next, field: fieldOf(next) }));
}

/** The objects for a picture of this size, or a reason: names at a wrong place are worse than none. */
export function skyFor(file, { width, height }) {
  let sky; try { sky = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { reason: 'no object list for this run' }; }
  return sky.width === width && sky.height === height ? sky : { reason: `the picture is ${width}x${height}, its coordinates are for ${sky.width}x${sky.height}` };
}

const FONT = `var face = function (bold, px) { var f = new Font('Helvetica Neue'); f.pixelSize = px; f.bold = bold; return f; };`;
/** Size, brightness in cells of about 1/110 of the shorter side (0 only where a cell is empty, 1..255 otherwise) and letter widths per pixel of text size. */
export function measurePjsr(file) {
  return `(function () { ${openPjsr(file)} try {
    var I = w.mainView.image, W = I.width, H = I.height, cell = Math.max(1, Math.round(Math.min(W, H) / 110)), cw = Math.floor(W / cell), ch = Math.floor(H / cell), level = [], widths = [{}, {}];
    for (var y = 0; y < ch; y++) for (var x = 0; x < cw; x++) { var r = new Rect(x * cell, y * cell, (x + 1) * cell, (y + 1) * cell); level.push(I.maximum(r) < 4 / 255 ? 0 : Math.max(1, Math.min(255, Math.round(255 * I.mean(r))))); }
    ${FONT}
    for (var b = 0; b < 2; b++) { var f = face(b === 1, 200); for (var c = 32; c < 256; c++) if (c < 127 || c > 160) widths[b][String.fromCharCode(c)] = +(f.width(String.fromCharCode(c)) / 200).toFixed(4); }
    return JSON.stringify({ width: W, height: H, cell: cell, w: cw, h: ch, level: level, regular: widths[0], bold: widths[1] });
  } finally { w.forceClose(); } })();`;
}

/** Which names go where on a picture: { width, height, main, labels, left, unknown }, or { reason }. */
export async function makePlan(ctx, { xisf, file, runName, options = {} }) {
  let p; try { p = await ask(ctx, measurePjsr(xisf)); } catch (e) { return { reason: e.message }; }
  if (p.reason) return { reason: p.reason };
  const sky = skyFor(file, p); if (sky.reason) return { reason: sky.reason };
  const level = (x, y) => p.level[Math.min(p.h - 1, Math.max(0, Math.floor(y / p.cell))) * p.w + Math.min(p.w - 1, Math.max(0, Math.floor(x / p.cell)))] / 255, { width, height } = p;
  const measure = (text, size, bold) => [...text].reduce((a, c) => a + (p[bold ? 'bold' : 'regular'][c] ?? 0.6) * size, 0);
  const picked = chooseNames(joinEntries(readEntries(sky)), { runName, width, height, scale: sky.scale, level, options });
  if (!picked.chosen.length) return { reason: 'nothing from the object lists in this picture' };
  const m = picked.main, faint = picked.chosen.map(o => o.mag).filter(v => v != null);
  return { width, height, main: m && { no: m.no, name: m.name }, faintest: faint.length ? Math.max(...faint) : null, unknown: picked.unknown, ...placeNames(picked, { width, height, measure, level }) };
}

export function drawPjsr(file, plan, out) {
  const labels = plan.labels.map(({ main, lines, ring, line }) => ({ main, lines, ring, line }));
  return `(function () { var out = ${Q(out)}, labels = ${Q(labels)}; ${openPjsr(file)} try {
    var image = w.mainView.image, W = image.width, H = image.height, u = Math.min(W, H) / 1000;
    if (W !== ${plan.width} || H !== ${plan.height}) throw new Error('the picture is ' + W + 'x' + H + ', the names are for ${plan.width}x${plan.height}');
    ${FONT}
    var ink = new Bitmap(W, H); ink.fill(0x00000000); var g = new Graphics(ink); g.antialiasing = true; g.textAntialiasing = true;
    labels.forEach(function (l) {
      if (l.line) { g.pen = new Pen(0xaae1ebfa, Math.max(1, 1.2 * u)); g.drawLine(l.line[0], l.line[1], l.line[2], l.line[3]); }
      if (l.ring) { g.pen = new Pen(0xbee1ebfa, Math.max(1, 1.3 * u)); g.brush = new Brush(0x00000000); g.drawCircle(l.ring.x + 0.5, l.ring.y + 0.5, l.ring.r); }
      g.pen = new Pen(l.main ? 0xffffffff : 0xf0ebf0fa);
      l.lines.forEach(function (t) { var f = face(t.bold, Math.round(t.size)); g.font = f; g.drawText(t.x, t.y + f.ascent, t.text); });
    });
    g.end();
    var s = ink.toImage(true); s.firstSelectedChannel = 0; s.lastSelectedChannel = 2; s.fill(0); s.resetSelections();   // the soft shadow: the same shapes, black and blurred
    s.selectedChannel = 3; var G = Matrix.gaussianFilter(Math.max(1, ${SHADOW} * u)), v = G.rowVector(G.rows >> 1); s.convolveSeparable(v, v); s.apply(1.6, ImageOp.Mul); s.truncate(0, 1); s.resetSelections();
    var picture = image.render(), P = new Graphics(picture); P.drawBitmap(0, 0, s.render(1, true)); P.drawBitmap(0, 0, ink); P.end(); s.free();
    if (File.exists(out)) File.remove(out); picture.save(out, ${QUALITY}); if (!File.exists(out)) throw new Error('could not write ' + out);
    var icc = image.isColor ? w.iccProfile : null;   // a bitmap has no colour profile: drawNames puts the picture's into the file
    return JSON.stringify({ ok: true, icc: icc && !icc.isEmpty ? icc.toBase64().toString() : null });
  } finally { w.forceClose(); } })();`;
}

/** Puts a colour profile into a JPEG that has none, after its JFIF header, in numbered parts of 64 KB at most; the picture itself stays as it is. */
export function addProfile(jpg, icc) {
  const b = fs.readFileSync(jpg), at = b.readUInt16BE(2) === 0xffe0 ? 4 + b.readUInt16BE(4) : 2, PART = 65519, n = Math.ceil(icc.length / PART);
  const parts = Array.from({ length: n }, (_, i) => {
    const part = icc.subarray(i * PART, (i + 1) * PART), head = Buffer.from('\xff\xe2\0\0ICC_PROFILE\0\0\0', 'latin1');
    head.writeUInt16BE(part.length + 16, 2); head[16] = i + 1; head[17] = n; return Buffer.concat([head, part]);
  });
  fs.writeFileSync(jpg, Buffer.concat([b.subarray(0, at), ...parts, b.subarray(at)]));
}

/** Draws the names on a copy of the picture, a full-size JPEG with the picture's colour profile. Throws when it cannot. */
export async function drawNames(ctx, { xisf, plan, jpg }) {
  const o = await ask(ctx, drawPjsr(xisf, plan, jpg)); if (o.reason) throw new Error(o.reason);
  if (o.icc) addProfile(jpg, Buffer.from(o.icc, 'base64'));
  markOurs(jpg); return jpg;
}

const MARK = 'pixinsight-mcp star chart';
/** Marks a labelled copy or a chart as made here, so that a file of the user's is never replaced. */
export function markOurs(file) {
  if (isOurs(file)) return;
  if (/\.pdf$/i.test(file)) return fs.appendFileSync(file, `% ${MARK}\n`);
  const b = fs.readFileSync(file), head = Buffer.alloc(6); head.writeUInt32BE(0xffd8fffe, 0); head.writeUInt16BE(MARK.length + 2, 4); fs.writeFileSync(file, Buffer.concat([head, Buffer.from(MARK), b.subarray(2)]));
}
export function isOurs(file) {
  if (!fs.existsSync(file)) return false;
  const size = fs.statSync(file).size, b = Buffer.alloc(Math.min(80, size)), fd = fs.openSync(file, 'r'); try { fs.readSync(fd, b, 0, b.length, /\.pdf$/i.test(file) ? size - b.length : 0); } finally { fs.closeSync(fd); }
  return b.includes(MARK);
}

/** The exported picture's labelled copy and charts: <base>_names.jpg, _chart.pdf, _where.pdf. A labelled copy of another version is removed. Returns { kept }: files of the user's, left alone. */
export function exportNames(base, { names = null, charts = null } = {}) {
  const kept = [];
  for (const [from, to] of [[names, `${base}_names.jpg`], [charts?.chart, `${base}_chart.pdf`], [charts?.where, `${base}_where.pdf`]]) {
    const have = !!from && fs.existsSync(from); if (from && path.resolve(from) === path.resolve(to)) continue;
    if (fs.existsSync(to) && !isOurs(to)) { if (have) kept.push(to); continue; }
    if (have) fs.copyFileSync(from, to); else if (to.endsWith('_names.jpg')) fs.rmSync(to, { force: true });
  }
  return { kept };
}
