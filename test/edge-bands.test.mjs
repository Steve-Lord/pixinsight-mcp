import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { edgeBandsFrom, extendedSignalFrom, edgeGraxpertDecision, hasEdgeBand, edgeBandsText, EDGE_BAND_PCT } from '../agents/ops/edge-bands.mjs';

// Synthetic linear RGB: sky 0.01 per channel with a little deterministic texture, optional right-edge glow and a blob.
function makeImage(W, H, { glow = null, blob = 0, darkBottom = 0 } = {}) {
  const N = W * H, d = [0, 1, 2].map(() => new Float32Array(N));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const tex = 0.0002 * Math.sin(x * 0.37 + y * 0.11);
    for (let c = 0; c < 3; c++) {
      let v = 0.01 + tex;
      if (glow && x >= W - glow.width) v += 0.01 * glow.pct[c] / 100 * (x - (W - glow.width)) / glow.width;
      if (blob) { const r = Math.hypot(x - W / 2, y - H / 2); v += blob * Math.exp(-(r * r) / (2 * 150 * 150)); }
      if (darkBottom && y >= H - 40) v -= 0.01 * darkBottom / 100;
      d[c][y * W + x] = v;
    }
  }
  const get = (c, x0, y0, x1, y1) => { const a = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x += 2) a.push(d[c][y * W + x]); return a; };
  return { W, H, d, get };
}

test('edge glow on the right is measured in % of sky and flagged', () => {
  const im = makeImage(1200, 800, { glow: { width: 200, pct: [10, 4, 4] } });
  const eb = edgeBandsFrom(im.get, im.W, im.H, 3, [0.01, 0.01, 0.01]);
  assert.equal(eb.pos.edge, 'right'); assert.equal(eb.pos.channel, 0);
  assert.ok(eb.pos.pct > 8 && eb.pos.pct < 10.5, `right R ${eb.pos.pct}`);
  assert.ok(hasEdgeBand(eb));
  assert.match(edgeBandsText(eb), /EDGE GLOW BAND/);
  assert.ok(Math.abs(eb.edges.left.max) < 1, 'left edge flat');
});

test('a clean frame and a darker edge do not trigger', () => {
  const clean = makeImage(1200, 800);
  assert.ok(!hasEdgeBand(edgeBandsFrom(clean.get, 1200, 800, 3, [0.01, 0.01, 0.01])));
  const dark = makeImage(1200, 800, { darkBottom: 6 });
  const eb = edgeBandsFrom(dark.get, 1200, 800, 3, [0.01, 0.01, 0.01]);
  assert.ok(eb.edges.bottom.max < -4, 'dark bottom measured');
  assert.ok(!hasEdgeBand(eb), 'a darker edge is not a glow band');
  assert.ok(EDGE_BAND_PCT === 4);
});

test('extended signal ignores the frame margin and sees a central blob', () => {
  const glowOnly = makeImage(1200, 800, { glow: { width: 150, pct: [10, 10, 10] } });
  const flat = makeImage(1200, 800);
  const a = extendedSignalFrom(glowOnly.get, 1200, 800, 3), b = extendedSignalFrom(flat.get, 1200, 800, 3);
  assert.ok(Math.abs(a[0] - b[0]) < 1e-6, 'glow in the outer 15 % does not count');
  const neb = makeImage(1200, 800, { blob: 0.002 });
  assert.ok(extendedSignalFrom(neb.get, 1200, 800, 3)[0] > 10 * b[0] + 1e-6, 'nebula counts');
});

test('decision: keep only when the band is gone and signal held', () => {
  const eb0 = { pos: { pct: 9.9 } }, ok = { pos: { pct: 1.6 } }, still = { pos: { pct: 6 } };
  assert.equal(edgeGraxpertDecision(eb0, ok, [1, 1, 1], [1.2, 1, 1]).keep, true);            // M45
  assert.match(edgeGraxpertDecision(eb0, still, [1, 1, 1], [1, 1, 1]).reason, /band not removed/);
  const bubbleLike = edgeGraxpertDecision(eb0, ok, [1, 1, 1], [0.95, 0.61, 0.68]);              // Bubble ratios
  assert.equal(bubbleLike.keep, false); assert.match(bubbleLike.reason, /signal dropped/);
});

test('PJSR builders embed parseable ES5', () => {
  new vm.Script(`(function(){ ${edgeBandsFrom.toString().replace('export ', '')} ${extendedSignalFrom.toString().replace('export ', '')} })()`);
});
