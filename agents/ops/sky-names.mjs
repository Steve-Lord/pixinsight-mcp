// ============================================================================
// Names on a finished picture: which objects get one, and where it goes (spec 2026-12-23-star-chart-design).
// Pure code. sky-names-draw.mjs asks PixInsight which entries of its object lists lie in the picture, and draws the result.
//   readEntries -> joinEntries (one object, one name) -> chooseNames (a few, the main object first) -> placeNames
// ============================================================================

const splitCsv = line => [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map(m => m[2] ?? m[1]);
const tidy = s => String(s ?? '').replace(/\s+/g, '').toUpperCase(), num = s => (s && Number.isFinite(+s) ? +s : null);
const isId = s => /^(M|NGC|IC|C|SH2-|VDB|B|LDN|LBN|HD|PGC)\d+[A-Z]?$/.test(tidy(s));
const shown = id => id.replace(/^(NGC|IC|vdB|B)(?=\d)/i, '$1 '), isGalaxy = o => /^galaxy/i.test(o.type), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** The lists' rows as objects: place and size in pixels of the picture, mag null and d 0 when the list does not know them. */
export function readEntries(sky) {
  const out = [];
  for (const [list, { header, rows }] of Object.entries(sky.lists)) {
    const col = splitCsv(header);
    for (const [line, x, y] of rows) {
      const f = splitCsv(line), get = k => (f[col.indexOf(k)] ?? '').trim(), id = get('id').replace(/\s+/g, '');
      const [first, ...more] = get('Identifiers').split(','), number = isId(first) || /^Sh/i.test(first) ? first.trim().replace(/\s+/g, '') : null;
      const refs = [get('Messier'), get('NGC/IC'), get('PGC'), number].map(s => (s || '').replace(/\s+/g, '')).filter(Boolean);
      const nick = (get('Common name') || more[0] || '').split(',')[0].trim();
      out.push({ id, list, number, refs, name: isId(nick) ? '' : nick, type: get('Type'), mag: num(get('magnitude')), d: (num(get('diameter')) || 0) * 60 / sky.scale, x, y });
    }
  }
  return out;
}

/** One object per nebula, cluster or galaxy: entries that refer to each other, share a nickname close together, or cover the same place. */
export function joinEntries(entries) {
  const root = entries.map((_, i) => i), find = i => (root[i] === i ? i : (root[i] = find(root[i]))), join = (i, j) => { root[find(i)] = find(j); };
  const seen = new Map();
  entries.forEach((e, i) => { for (const k of [e.id, ...e.refs].map(tidy)) if (seen.has(k)) join(i, seen.get(k)); else seen.set(k, i); });
  for (let i = 0; i < entries.length; i++) for (let j = 0; j < i; j++) {
    const a = entries[i], b = entries[j], big = Math.max(a.d, b.d), D = dist(a, b); if (D > big) continue;
    const sameName = a.name && a.name.toLowerCase() === b.name.toLowerCase(), samePlace = !isGalaxy(a) && !isGalaxy(b) && D < 0.12 * big && Math.min(a.d, b.d) > 0.5 * big;
    if (sameName || samePlace || isPart(a, b) || isPart(b, a)) join(i, j);
  }
  const groups = new Map(); entries.forEach((e, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(e); });
  return [...groups.values()].map(oneObject);
}
/** "Rosette B" is a part of the "Rosette Nebula". */
const isPart = (a, b) => { const m = /^(.+) [A-Z]$/.exec(a.name); return !!m && b.name !== a.name && b.name.startsWith(`${m[1]} `) && !/ [A-Z]$/.test(b.name); };

function oneObject(g) {
  const nick = e => !!e.name && !/ [A-Z]$/.test(e.name), of = l => g.filter(e => e.list === l), numbered = g.filter(e => !['Messier', 'Caldwell'].includes(e.list));
  const shares = e => numbered.some(n => nick(n) && n.name.toLowerCase() === e.name.toLowerCase());
  const messier = of('Messier')[0], caldwell = of('Caldwell').sort((a, b) => shares(b) - shares(a) || +a.id.slice(1) - +b.id.slice(1))[0];
  const best = [...numbered].sort((a, b) => nick(b) - nick(a) || /^NGC/.test(b.id) - /^NGC/.test(a.id) || b.d - a.d)[0];
  const id = messier?.id || numbered.find(e => /^M\d+$/.test(e.refs[0] || ''))?.refs[0] || caldwell?.number || best?.id || caldwell.id;
  const home = messier || numbered.find(e => e.id === id) || best || caldwell, name = [messier, caldwell, ...numbered.filter(nick)].find(e => e?.name)?.name || '';
  const mags = g.map(e => e.mag).filter(m => m != null);
  return { no: shown(id), name, ids: [...new Set(g.flatMap(e => [e.id, e.number]).filter(Boolean))], type: numbered.find(e => e.id === id)?.type || best?.type || home.type,
    mag: mags.length ? Math.min(...mags) : null, d: home.d || Math.max(...g.map(e => e.d)), x: home.x, y: home.y, messier: /^M\d/.test(id) };
}

const WIDE = 10;   // degrees along the longer side
/** In a wide field a nebula with a nickname counts as much as a Messier object, and size counts more: most clusters are only specks there. */
const importance = (o, S, wide = false) => (o.messier ? 100 : 0) + (o.name ? 50 : 0) + (wide && o.name && !o.messier && /nebula|HII|supernova/i.test(o.type) ? 50 : 0)
  + (o.ids.some(i => /^NGC/.test(i)) ? 8 : 0) + 2 * Math.max(0, 14 - (o.mag ?? 14)) + (wide ? 24 : 8) * Math.log10(1 + o.d / (0.01 * S));
const NOT_A_NAME = /^(nebula|galaxy|cluster|mosaic|widefield|field|milkyway|test)$/;

/** The object a run is about: its name looked up in the lists, else a well-known one over the middle of the picture, else null. */
export function mainObject(objects, runName, { width, height }) {
  const S = Math.min(width, height), order = [...objects].sort((a, b) => importance(b, S) - importance(a, S)), text = String(runName ?? '');
  const id = /(?<![A-Za-z0-9])(M|NGC|IC|C|Sh2-)[\s_-]?(\d+)(?![0-9])/i.exec(text);
  if (id) { const k = tidy(id[1] + id[2]), hit = order.find(o => o.ids.some(i => tidy(i) === k)); if (hit) return hit; }
  const words = (text.toLowerCase().match(/[a-z]+/g) || []).filter(w => w.length > 3 && !NOT_A_NAME.test(w));
  const hit = words.length ? order.find(o => words.every(w => o.name.toLowerCase().split(/[^a-z]+/).includes(w))) : null;
  return hit || order.find(o => (o.messier || o.name) && Math.hypot(o.x - width / 2, o.y - height / 2) < o.d / 2) || null;
}

/** The objects to name, the main one first, then by importance. `level(x, y)`: brightness 0..1, 0 only outside a mosaic's picture. */
export function chooseNames(objects, { runName, width, height, scale, level, options = {} }) {
  const S = Math.min(width, height), wide = scale * Math.max(width, height) / 3600 > WIDE, max = options.max ?? (wide ? 25 : 10), byWeight = (a, b) => importance(b, S, wide) - importance(a, S, wide), list = v => [].concat(v ?? []).map(String);
  const known = t => objects.find(o => tidy(o.no) === tidy(t) || o.ids.some(i => tidy(i) === tidy(t)) || (o.name && tidy(o.name) === tidy(t)));
  const skip = new Set(list(options.skip).map(known)), add = list(options.add).map(t => [t, known(t)]), wanted = [...new Set(add.map(([, o]) => o).filter(Boolean))];
  let main = mainObject(objects, runName, { width, height }); if (skip.has(main)) main = null;
  const fits = o => o !== main && !wanted.includes(o) && !skip.has(o) && level(o.x, o.y) > 0
    && (o.d > 0 || (main && dist(o, main) < main.d / 2 && o.ids.some(i => /^NGC/.test(i))));   // no known size: only inside the main object (NGC 206 in M31)
  const first = [main, ...wanted.filter(o => o !== main)].filter(Boolean), others = objects.filter(fits).sort(byWeight);
  const chosen = [...first, ...others.slice(0, Math.max(0, max - first.length))], rest = chosen.filter(o => o !== main).sort(byWeight);
  return { main, chosen: main ? [main, ...rest] : rest, unknown: add.filter(([, o]) => !o).map(([t]) => t) };
}

const gap = ([x0, y0, x1, y1], x, y) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
const apart = (a, b, p) => a[2] + p < b[0] || b[2] + p < a[0] || a[3] + p < b[1] || b[3] + p < a[1];
/** Smallest distance from a line to a box, looked at every few pixels. */
const lineGap = ([x0, y0, x1, y1], box, step) => { const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step)); let g = Infinity; for (let k = 0; k <= n; k++) g = Math.min(g, gap(box, x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n)); return g; };

/**
 * Places the names in the order given: beside the object, where the picture is dark and calm; further away with a line when there is no room.
 * `measure(text, size, bold)` = width in pixels. Returns the labels, and in `left` the numbers there was no place for.
 */
export function placeNames({ main, chosen }, { width, height, measure, level }) {
  const S = Math.min(width, height), u = S / 1000, edge = 12 * u, pad = 14 * u, labels = [], left = [];
  const seen = []; for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) { const v = level((i + 0.5) * width / 60, (j + 0.5) * height / 60); if (v > 0) seen.push(v); }
  seen.sort((a, b) => a - b); const dark = seen[Math.floor(seen.length * 0.2)] ?? 0, bright = seen[Math.floor(seen.length * 0.995)] ?? 1;
  /** 0 = dark and even, 100 = like the brightest parts; null when it reaches into the empty border. */
  const unrest = (b) => {
    const v = []; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 4; j++) { const l = level(b[0] + (b[2] - b[0]) * i / 8, b[1] + (b[3] - b[1]) * j / 4); if (!(l > 0)) return null; v.push(l); }
    const m = v.reduce((a, c) => a + c, 0) / v.length, s = Math.sqrt(v.reduce((a, c) => a + (c - m) ** 2, 0) / v.length); return 100 * (m + s - dark) / ((bright - dark) || 1);
  };
  const marks = new Map(chosen.map(o => [o, o.d < 0.044 * S ? { x: o.x, y: o.y, r: Math.max(o.d / 2, 9 * u) } : null]));   // small objects: a ring
  const keepOff = chosen.map(o => ({ o, x: o.x, y: o.y, r: marks.get(o)?.r ?? (o === main ? Math.min(o.d / 2, 0.1 * S) : Math.min(o.d / 2, 0.03 * S)) }));

  for (const o of chosen) {
    const isMain = o === main, ring = marks.get(o), texts = [[o.no, isMain ? 34 * u : 19 * u, isMain], ...(o.name ? [[o.name, isMain ? 22 * u : 15 * u, false]] : [])].map(([text, size, bold]) => ({ text, size, bold, w: measure(text, size, bold) }));
    const w = Math.max(...texts.map(t => t.w)), h = texts.reduce((a, t) => a + t.size * 1.15, 0), from = ring ? ring.r + 6 * u : Math.min(o.d / 2, 0.12 * S) + 6 * u;
    let best = null;
    for (const out of [0, 0.02, 0.04, 0.07, 0.1, 0.14, 0.18, 0.22, 0.25, ...(isMain ? [0.3, 0.36, 0.42] : [])]) for (let k = 0; k < 24; k++) {
      const a = 2 * Math.PI * k / 24, cos = Math.cos(a), sin = Math.sin(a), e = from + out * S + Math.abs(cos) * w / 2 + Math.abs(sin) * h / 2, cx = o.x + cos * e, cy = o.y + sin * e, box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
      if (box[0] < edge || box[1] < edge || box[2] > width - edge || box[3] > height - edge) continue;
      const cost = (isMain ? 70 * out : out ? (ring ? 30 : 0) + 250 * out : 0) + (k === 0 ? 0 : k % 6 === 0 ? 3 : 6); if (best && cost - 40 >= best.cost) continue;
      if (labels.some(l => !apart(box, l.box, pad)) || keepOff.some(q => gap(box, q.x, q.y) < q.r + (q.o === o ? 0 : 6 * u))) continue;
      const line = !isMain && (!ring || out > 0 || gap(box, o.x, o.y) > ring.r + 0.025 * S) ? lineTo(o, ring, box, u) : null;   // a long name placed diagonally is far away, too
      if (labels.some(l => l.line && lineGap(l.line, box, 4 * u) < 5 * u)) continue;
      if (line && (labels.some(l => lineGap(line, l.box, 4 * u) < 5 * u) || keepOff.some(q => q.o !== o && marks.get(q.o) && lineGap(line, [q.x, q.y, q.x, q.y], 2 * u) < q.r + 3 * u))) continue;
      const rough = unrest(box); if (rough === null) continue;
      if (!best || cost + rough < best.cost) best = { cost: cost + rough, box, cos, line };
    }
    if (!best) { left.push(o.no); continue; }
    let y = best.box[1]; const align = best.cos > 0.3 ? 0 : best.cos < -0.3 ? 1 : 0.5;   // the text leans towards its object
    const lines = texts.map(({ text, size, bold, w: tw }) => { const t = { text, size, bold, x: best.box[0] + (w - tw) * align, y }; y += size * 1.15; return t; });
    labels.push({ no: o.no, name: o.name, main: isMain, box: best.box, lines, ring, line: best.line });
  }
  return { labels, left };
}

/** From the name's edge to the ring, or for a larger object a good way into it. */
function lineTo(o, ring, box, u) {
  const x = Math.min(Math.max(o.x, box[0] - 4 * u), box[2] + 4 * u), y = Math.min(Math.max(o.y, box[1] - 3 * u), box[3] + 3 * u), D = Math.hypot(o.x - x, o.y - y) || 1, stop = ring ? ring.r : Math.min(0.45 * o.d / 2, D * 0.5);
  return [x, y, o.x + (x - o.x) / D * stop, o.y + (y - o.y) / D * stop];
}
