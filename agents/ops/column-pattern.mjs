// ============================================================================
// Column-pattern removal on LINEAR data (2026-11-21, NGC2024 Canon DSLR stack).
//
// Undithered DSLR stacks keep the sensor's fixed column pattern: the same columns sit high/low in every sub, so the
// stack carries vertical streaks that the stretch and local contrast make visible (NGC2024 run 2046e669; both the
// plain and the drizzle master measured column/pixel-noise 0.16-0.30, noise alone gives ~0.04 over ~1100 rows).
//
// Per channel: median of each column over SKY pixels (<= median + 3 sigma, every 2nd row), high-pass that profile
// with a running median over `window` columns (keeps gradients and nebulae), subtract it from every row. Applied
// only when the strongest channel's column std / pixel noise exceeds `threshold`. Rows are left alone.
// ============================================================================

export const COLUMN_PATTERN_DEFAULTS = { window: 51, threshold: 0.10, clipSigma: 3 };

/** PJSR for measuring (apply=false) or removing (apply=true) the column pattern on viewId. Returns JSON per channel. */
export function columnPatternPjsr(viewId, { apply = true, window = COLUMN_PATTERN_DEFAULTS.window, threshold = COLUMN_PATTERN_DEFAULTS.threshold, clipSigma = COLUMN_PATTERN_DEFAULTS.clipSigma } = {}) {
  const half = Math.floor(window / 2);
  return `
(function () {   // loops outside a function are some 200x slower
var w = ImageWindow.windowById('${viewId}');
if (w.isNull) throw new Error('columnPattern: view not found: ${viewId}');
var v = w.mainView, img = v.image, W = img.width, H = img.height, NC = img.numberOfChannels;
var rect = new Rect(0, 0, W, H), N = W * H, chans = [], profiles = [], worst = 0;
function med(a, n) { var b = Array.prototype.slice.call(a, 0, n); b.sort(function (x, y) { return x - y; }); return n ? b[n >> 1] : 0; }
for (var c = 0; c < NC; c++) {
  var px = new Float32Array(N); img.getSamples(px, rect, c);
  // channel sky level and noise (sampled)
  var s = [], d = [];
  for (var i = 0; i < N; i += 97) s.push(px[i]);
  var m = med(s, s.length), dev = [];
  for (var i = 0; i < s.length; i++) dev.push(Math.abs(s[i] - m));
  var sig = 1.4826 * med(dev, dev.length), hi = m + ${clipSigma} * sig;
  for (var y = 0; y + 1 < H; y += 5) for (var x = 0; x < W; x += 11) { var a = px[y * W + x], b = px[(y + 1) * W + x]; if (a <= hi && b <= hi) d.push(Math.abs(a - b)); }
  var noise = 1.4826 * med(d, d.length) / Math.SQRT2;
  // column medians over sky pixels
  var col = new Float64Array(W), buf = new Float32Array(H);
  for (var x = 0; x < W; x++) {
    var n = 0;
    for (var y = 0; y < H; y += 2) { var t = px[y * W + x]; if (t <= hi) buf[n++] = t; }
    col[x] = n > 20 ? med(buf, n) : NaN;
  }
  // fill unusable columns from neighbours, then high-pass with a running median
  for (var x = 0; x < W; x++) if (isNaN(col[x])) col[x] = x > 0 ? col[x - 1] : m;
  var prof = new Float64Array(W), win = [];
  for (var x = 0; x < W; x++) {
    var lo = Math.max(0, x - ${half}), up = Math.min(W - 1, x + ${half}); win.length = 0;
    for (var k = lo; k <= up; k++) win.push(col[k]);
    win.sort(function (p, q) { return p - q; });
    prof[x] = col[x] - win[win.length >> 1];
  }
  var mu = 0; for (var x = 0; x < W; x++) mu += prof[x]; mu /= W;
  var sd = 0; for (var x = 0; x < W; x++) { prof[x] -= mu; sd += prof[x] * prof[x]; } sd = Math.sqrt(sd / W);
  var ratio = noise > 0 ? sd / noise : 0; if (ratio > worst) worst = ratio;
  chans.push({ channel: c, colStd: sd, pixNoise: noise, ratio: ratio });
  profiles.push(prof);
}
var applied = ${apply ? 'true' : 'false'} && worst > ${threshold};
if (applied) {
  v.beginProcess();
  for (var c = 0; c < NC; c++) {
    var px = new Float32Array(N); img.getSamples(px, rect, c); var prof = profiles[c];
    for (var y = 0; y < H; y++) { var o = y * W; for (var x = 0; x < W; x++) { var t = px[o + x] - prof[x]; px[o + x] = t < 0 ? 0 : t; } }
    img.setSamples(px, rect, c);
  }
  v.endProcess();
}
return JSON.stringify({ applied: applied, worstRatio: worst, threshold: ${threshold}, window: ${window}, channels: chans });
})();`;
}

/** Measure and (if above threshold) remove the column pattern. Returns the parsed result. */
export async function removeColumnPattern(ctx, viewId, opts = {}) {
  const r = await ctx.pjsr(columnPatternPjsr(viewId, opts));
  if (r.status === 'error') throw new Error(`columnPattern(${viewId}): ${r.error?.message || r.error}`);
  return JSON.parse(r.outputs?.consoleOutput || '{}');
}

/** One log line for a removeColumnPattern result. */
export function columnPatternReport(viewId, res) {
  const ch = (res.channels || []).map(c => c.ratio.toFixed(2)).join('/');
  const verdict = res.applied ? 'REMOVED' : (res.worstRatio > res.threshold ? 'measured only' : 'left (below threshold)');
  return `  Column pattern ${viewId}: col/noise ${ch} (threshold ${res.threshold}) -> ${verdict}`;
}
