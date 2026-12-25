// The star-width map (PixInsight version; the native one has the same tests in native/pixmetrics/src/metrics/stars.rs): the width of
// a star must not depend on what lies next to it. The script runs for real, on a stand-in for PixInsight's image.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildPsfFieldPjsr, summarizePsfField } from '../agents/ops/quality-gates.mjs';

const med = a => { const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };
class Img {
  constructor(w, h, d) { Object.assign(this, { width: w, height: h, d, isColor: false, numberOfChannels: 1 }); }
  sample(x, y) { return this.d[y * this.width + x]; }
  median() { return med(this.d); }
  MAD() { const m = med(this.d); return med(this.d.map(v => Math.abs(v - m))); }
  assign(o) { Object.assign(this, { width: o.width, height: o.height, d: o.d }); }
}
/** Stars of `fwhm` px every `step` px on a nearly flat sky, plus a broad glow of height `glow` in the middle. */
function field({ w = 640, h = 480, fwhm, step, glow = 0 }) {
  const d = new Float64Array(w * h), s2 = 2 * (fwhm / 2.3548) ** 2, r = Math.ceil(2 * fwhm);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = 0.01 + 2e-5 * (((x * 7919 + y * 104729) % 101) / 50 - 1) + glow * Math.exp(-((x - w / 2) ** 2 + (y - h / 2) ** 2) / (2 * 60 ** 2));
  for (let cy = step; cy < h - r; cy += step) for (let cx = step; cx < w - r; cx += step) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (cy + j >= 0 && cx + i >= 0) d[(cy + j) * w + cx + i] += 0.2 * Math.exp(-(i * i + j * j) / s2);
  return new Img(w, h, d);
}
function run(img, opts = {}) {
  class ImageWindow { constructor(w, h) { this.isNull = false; this.mainView = { image: new Img(w, h, null), beginProcess() {}, endProcess() {} }; } forceClose() {} }
  ImageWindow.windowById = () => ({ isNull: false, mainView: { image: img } });
  class IntegerResample { executeOn(v) { const a = v.image, W = a.width >> 1, H = a.height >> 1, o = new Float64Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o[y * W + x] = (a.sample(2 * x, 2 * y) + a.sample(2 * x + 1, 2 * y) + a.sample(2 * x, 2 * y + 1) + a.sample(2 * x + 1, 2 * y + 1)) / 4; v.image = new Img(W, H, o); } }
  const raw = JSON.parse(vm.runInNewContext(buildPsfFieldPjsr('X', { cols: 4, rows: 3, ...opts }), { ImageWindow, IntegerResample }).replace(/\bNaN\b/g, 'null'));
  return summarizePsfField(raw);
}
// Only light above 8 % of the peak counts, so a Gaussian star reads 0.88 of its real width.
const near = (r, fwhm) => assert.ok(r.ok && r.cells.flat().every(c => Math.abs(c.fwhm_med - 0.88 * fwhm) < 0.06 * fwhm), `wanted about ${(0.88 * fwhm).toFixed(1)} px everywhere, got ${r.cells?.flat().map(c => c.fwhm_med?.toFixed(1))}`);

test('small stars 18 px apart keep their own width', () => near(run(field({ fwhm: 3.2, step: 18 })), 3.2));
test('small stars on a bright nebula keep their width, and the field counts as even', () => {
  const r = run(field({ fwhm: 3.2, step: 40, glow: 0.1 }));
  near(r, 3.2); assert.equal(r.verdict, 'uniform');
});
test('large stars (long focal length) are still measured whole', () => near(run(field({ fwhm: 10, step: 60 })), 10));
