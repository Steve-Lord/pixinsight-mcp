// The levels of a stretched starless nebula, brought to the wanted ones. The stretch aims at them already, but noise, detail and colour
// steps move them and no single curve hits all five; so the picture is measured, one rising curve goes through measured -> wanted,
// and it is measured again. Brightness only: the three channels of a place are scaled alike.
import { pictureLevels } from './picture-levels.mjs';
import { clamp, lum, rowsOf, soft } from './pixels.mjs';

const PARTS = ['faint', 'middle', 'bright', 'brightest'], DARK = 0.8, MOST = 2.5, TOP = 0.93, RIM = 0.9, CREST = 1e-4, OPEN = 0.85, ROOM = 0.89, CLOSE = 0.03, ROUNDS = 3, STEPS = 4096, GENTLE = [0.7, 1.5], KNEE = 0.6, BROAD = [45, 15, 15], HOLD = 0.55;
const at = (s, p) => { const i = (s.length - 1) * p / 100, k = Math.floor(i); return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (i - k) : s[k]; };

/** pictureLevels, with the body (25 and 60 %) of the brightest `area` of the picture: that much of it is object in the raw data, however much stands out now. */
export function levelsOf(img, area = null) {
  const rows = rowsOf(img), l = pictureLevels(rows); if (!l || l.bright == null || area == null) return l;
  const o = rows.map(r => ({ L: lum(r[0], r[1], r[2]), x: Math.max(r[0], r[1], r[2]) })).sort((a, b) => a.L - b.L).slice(-Math.max(12, Math.round(area * rows.length))).map(b => b.x).sort((a, b) => a - b); return { ...l, faint: at(o, 25), middle: at(o, 60) };
}

/** Where the bright parts go: to `wanted.bright`, but what already stands above it stays, up to `wanted.glow` (finishLevels: more only where the core is extreme). */
export const brightGoal = (now, wanted) => (now == null || wanted.bright == null ? wanted.bright : clamp(now, wanted.bright, Math.max(wanted.bright, wanted.glow ?? 0)));

/** A rising curve through the points without overshoot (Fritsch-Carlson), as a table of STEPS + 1 values. */
function curve(points) {
  const n = points.length, x = points.map(p => p[0]), y = points.map(p => p[1]), d = x.slice(1).map((v, i) => (y[i + 1] - y[i]) / (v - x[i])), m = x.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i])));
  const t = new Float32Array(STEPS + 1); for (let i = 0, k = 0; k <= STEPS; k++) { const v = k / STEPS; while (i < n - 2 && v > x[i + 1]) i++; const h = x[i + 1] - x[i], u = clamp((v - x[i]) / h), a = 1 - u; t[k] = a * a * (1 + 2 * u) * y[i] + u * a * a * h * m[i] + u * u * (3 - 2 * u) * y[i + 1] - u * u * a * h * m[i + 1]; } return t;
}

/**
 * The points the curve goes through: measured level -> wanted level, both rising. Above the brightest parts it keeps the steepness it has there up to the brightest 0.2 %, as far as there is room
 * below ROOM (above 0.9 counts as full): ended at the brightest parts, it pressed the bar of IC 1396 into one flat patch. Bright parts that come down do it alone: what lies between them and the middle
 * parts keeps its height as far as the curve stays at least KNEE steep above it. On an even slope the red gas beside the threads of the Eastern Veil lost a third with them.
 * With `now.crest` (openTop) it goes on to there instead.
 */
function pointsOf(now, wanted) {
  const sky = wanted.sky ?? now.sky, f = Math.min(1, (1 - DARK) / Math.max(1 - now.dark, 1e-6)), low = [[0, sky * (1 - f)], [now.sky / 2, sky * (1 - f / 2)], [now.sky, sky]], pts = low.filter(([x], i) => i === 0 || x > 0);   // below the sky in proportion, flatter where dark parts would turn black
  for (const k of PARTS) if (now[k] != null && wanted[k] != null) { const [x, y] = pts.at(-1); if (now[k] > x + 0.01 && now[k] < 0.985) pts.push([now[k], clamp(wanted[k], y + 0.1 * (now[k] - x), Math.max(MOST * now[k], y + 0.1 * (now[k] - x)))]); }
  const top = pts.findIndex(([x]) => x === now.bright); if (top > 0 && wanted.bright != null) { const [x0, y0] = pts[top - 1], [x1, y1] = pts[top], wide = x1 - x0, slope = (y1 - y0) / wide, same = wide * (slope - KNEE) / (1 - KNEE); if (slope < 1 && same > 0.03 && wide - same > 0.03) pts.splice(top, 0, [x0 + same, y0 + same]); }
  if (now.crest != null) pts.push([now.crest, wanted.crest]);
  else if (pts.length > low.length && now.top != null) { const [x, y] = pts.at(-1), up = now.top - x, least = 0.2 * up; if (up > 0.01 && now.top < 0.985) pts.push([now.top, y + clamp(up * Math.max(1, y / x), least, Math.max(least, ROOM - y))]); }
  const [x, y] = pts.at(-1); pts.push([1, pts.length === low.length ? 1 : clamp(Math.max(y + 0.2 * (1 - x), Math.min(TOP, y + 1.5 * (1 - x))), y, 1)]); return pts;
}

/**
 * Where the faint and the middle parts go when the bright ones go to `bright`: on one curve, on which the faint parts keep the height above the
 * sky that the stretch gave them (the kept dual-band Rosettes: 0.13-0.14 with bright parts anywhere from 0.47 to 0.63). A body fuller than wanted
 * comes down; as far as its faint parts are `clear` in the raw data they stay, and the middle keeps half its distance from them, or it turns flat there. Middle parts that are clear themselves
 * (`clearMiddle`) keep the height the stretch gave them, or come down half of the way to `body`, the fullest wanted; what the noise would allow does not count there: the stretch shows them cleanly already. Never steeper than GENTLE, the height above the sky as a power of what it was: a faint glow lifted off the sky ends in a contour.
 */
function bodyOf(now, sky, bright, wanted) {
  const h = k => now[k] - now.sky, top = bright - sky, none = { faint: null, middle: null }; if (!(h('bright') > 0.01 && top > 0)) return none;
  const power = !(h('faint') > 0.003 && h('bright') > 1.2 * h('faint')) ? 1 : clamp(1 + Math.log(top / h('bright')) / Math.log(h('bright') / h('faint')), ...GENTLE), on = (k, p) => sky + top * (h(k) / h('bright')) ** p;
  const held = (k, most) => (h(k) > 0.003 ? Math.max(on(k, GENTLE[1]), Math.min(on(k, power), most ?? 1)) : null), clear = wanted.clear ?? 0; let faint = held('faint', wanted.faint), middle = held('middle', wanted.middle);
  if (faint != null && middle != null) { faint += clear * (on('faint', power) - faint); middle = Math.max(middle, Math.min(on('middle', power), faint + clear * (now.middle - now.faint) / 2)); const kept = Math.min(on('middle', power), sky + h('middle')); middle += (wanted.clearMiddle ?? 0) * Math.max(0, (kept + Math.min(kept, held('middle', wanted.body))) / 2 - middle); } return { faint, middle };
}

/**
 * Rims and specks too thin for the blocks: what is brighter than `from` is pressed together below TOP, short of the
 * 0.95 that counts as burnt. The curve starts with slope 1 and always rises, so their structure stays, and the three channels are scaled alike. Without such places it returns `ch` itself.
 */
export function easeTop(ch, from = RIM) {
  const k0 = Math.min(from, TOP - 0.03), n = ch[0].length; let most = 0; for (let k = 0; k < n; k++) { const s = Math.max(ch[0][k], ch[1][k], ch[2][k]); if (s > most) most = s; } if (!(most > TOP + 1e-4)) return ch;
  const a = 1 / (TOP - k0) - 1 / (most - k0), out = ch.map(c => Float32Array.from(c)); for (let k = 0; k < n; k++) { const s = Math.max(ch[0][k], ch[1][k], ch[2][k]), u = s - k0; if (u > 0) { const f = (k0 + u / (1 + a * u)) / s; for (const c of out) c[k] *= f; } } return out;
}

/**
 * Holds wide bright clouds back so that their light ends at `top`: first smoothed over 45 px, then what a smaller cloud still has above it over 15 px, twice, because the first time leaves it a little too bright (BROAD); everything below HOLD of `top` stays. What is smaller than that, their
 * texture, is scaled along and not pressed. Without anything brighter it returns `img.ch` itself.
 */
export function holdBright({ W, H, ch }, top) {
  let out = ch; const knee = HOLD * top;
  for (const px of BROAD) {
    const wide = soft(out[0].map((v, k) => Math.max(v, out[1][k], out[2][k])), W, H, px), some = []; for (let k = 0; k < wide.length; k += 7) some.push(wide[k]); const most = Float32Array.from(some).sort()[Math.floor(0.9995 * some.length)]; if (!(most > top + 0.005)) continue;
    const a = 1 / (top - knee) - 1 / (most - knee), f = wide.map(v => { const u = v - knee; return u > 0 ? (knee + u / (1 + a * u)) / v : 1; }); out = out.map(c => c.map((v, k) => v * f[k]));
  }
  return { ch: out };
}

/** How bright all but the brightest CREST of the pixels are, noise smoothed away as settleTone does it: streaks and rims count that the blocks of levelsOf do not see. */
const crestOf = g => { const bins = new Uint32Array(STEPS + 1); for (const v of g) bins[Math.round(clamp(v) * STEPS)]++; let i = STEPS; for (let left = CREST * g.length - bins[i]; left > 0 && i > 0;) left -= bins[--i]; return i / STEPS; };
/**
 * For wide bright dust: the curve goes on to its real top and ends there where easeTop would begin. Above the brightest parts it stays OPEN steep, and these come down as far as that needs, at the most until one
 * even slope leads from the bright parts to the top (all the way, M45 of 2013 lost the light below Merope to the top at Maia). Never steeper above than below. { now, aim } with `crest` in both, or as they were.
 */
function openTop(now, aim, g) {
  const crest = crestOf(g), x = now.bright, y = aim.bright; if (x == null || y == null || aim.brightest == null || !(now.brightest > x + 0.01 && crest > now.brightest + 0.01 && y < RIM)) return { now, aim };
  const wide = crest - now.brightest, even = y + (RIM - y) * (now.brightest - x) / (crest - x), brightest = Math.min(aim.brightest, Math.max(even, RIM - OPEN * wide)), slope = (brightest - y) / (now.brightest - x);
  return { now: { ...now, crest }, aim: { ...aim, brightest, crest: Math.min(RIM, brightest + slope * wide) } };
}

/**
 * `wanted`: { sky, faint, middle, bright, glow, brightest, area, noLift, open }; open = dust, whose brightest clouds are wide: see openTop; glow: see brightGoal; faint, middle = the fullest body wanted, clear = how sure the faint parts are, 0 to 1 (bodyOf); noLift = parts only come down; what is missing lies on the curve between its neighbours. Returns { ch, before, after, rounds }, levels
 * as levelsOf gives them; with `open` also `brightest`, where these parts were to go. A part is lifted 2.5 times at the most; the darkest 2 % stay at 0.8 of the sky or more.
 */
export function settleTone(img, wanted) {
  const { W, H } = img; let ch = img.ch, now = levelsOf(img, wanted.area), rounds = 0; const before = now; if (!now) return { ch, before, after: now, rounds };
  const most = Object.fromEntries(PARTS.map(k => [k, MOST * (before[k] ?? 0)])), aim = Object.fromEntries(Object.entries(wanted).map(([k, v]) => [k, v != null && most[k] ? Math.min(v, wanted.noLift ? before[k] : most[k]) : v])); aim.bright = brightGoal(before.bright, aim); if (aim.bright != null && !wanted.noLift) Object.assign(aim, bodyOf(before, aim.sky ?? before.sky, aim.bright, wanted)); const parts = l => [Math.abs(l.sky / (aim.sky ?? l.sky) - 1), ...PARTS.map(k => (l[k] != null && aim[k] != null ? Math.abs(l[k] / aim[k] - 1) : 0)), l.dark < DARK ? 1 : 0], off = l => Math.max(...parts(l)), all = l => parts(l).reduce((s, v) => s + v, 0);   // a part that cannot be reached does not stop the others
  let miss = all(now); while (rounds < ROUNDS && off(now) > CLOSE) {
    const strongest = ch[0].map((v, k) => Math.max(v, ch[1][k], ch[2][k])), g = soft(strongest, W, H, 1.5), to = wanted.open ? openTop(now, aim, g) : { now, aim }, table = curve(pointsOf(to.now, to.aim)), next = ch.map(a => new Float32Array(a.length)); if (!rounds && to.aim !== aim) { aim.brightest = to.aim.brightest; miss = all(now); }
    for (let k = 0; k < g.length; k++) { const s = strongest[k]; if (!(s > 0)) continue; const v = clamp(Math.max(g[k], 0.25 * s)), i = Math.min(STEPS - 1, Math.floor(v * STEPS)), y = table[i] + (table[i + 1] - table[i]) * (v * STEPS - i), t = y / v; for (let c = 0; c < 3; c++) next[c][k] = ch[c][k] * t; }
    const eased = easeTop(next), l = levelsOf({ W, H, ch: eased }, wanted.area), left = all(l); if (left >= miss - 0.001) break; ch = eased; now = l; miss = left; rounds++;
  }
  if (now.brightest != null) ch = easeTop(ch);
  return { ch, before, after: now, rounds, ...(wanted.open && { brightest: aim.brightest }) };
}
