// The clean-up around stars in starless narrowband channels (2026-12-24). The first version flattened whatever stood out near a star outside a
// "nebula envelope"; every pixel of a rich field is near a star, and in a frame full of nebula the envelope missed half of it: it filled a dark
// globule in IC 1396 and dimmed the Veil, while none of eight fields had anything to clean. Now it measures first.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanStarLeftovers, brightestStars, repairStarResiduals, starLeftoversPjsr, starLeftoversReport, STAR_LEFTOVER_DEFAULTS as DEF } from '../agents/ops/star-leftovers.mjs';
import { computeNbCacheKey, resolveNbOptions } from '../agents/llm/narrowband-prep.mjs';

const W = 1800, H = 1200, at = (x, y) => y * W + x;
let seed; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** 900 stars by falling light, and ground: soft noise plus, if asked for, nebula structure as strong as the leftovers. */
function field({ nebula = 0, n = 900 } = {}) {
  seed = 11; const D = new Float32Array(W * H), stars = [];
  for (let k = 0; k < n; k++) stars.push({ x: Math.floor(rnd() * W), y: Math.floor(rnd() * H), light: 3 * Math.pow(0.996, k) });
  const waves = Array.from({ length: 24 }, () => { const a = rnd() * 6.283, l = 25 + 60 * rnd(); return [Math.cos(a) * 6.283 / l, Math.sin(a) * 6.283 / l, rnd() * 6.283]; });
  if (nebula) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (const w of waves) v += Math.sin(w[0] * x + w[1] * y + w[2]); D[at(x, y)] = nebula * v / 3.5; }
  for (let i = 0; i < D.length; i++) D[i] += 0.001 * (rnd() - 0.5);
  return { D, stars };
}
/** Leftovers `far` px beside the stars: outwards from the picture's centre (only in the outer part), or all to the right. */
function leftovers({ stars }, amount, { right = false, far = 40 } = {}) {
  const w = new Float32Array(W * H);
  for (const s of stars) {
    const dx = s.x - W / 2, dy = s.y - H / 2, q = Math.hypot(dx, dy) || 1, [c, d] = right ? [1, 0] : [dx / q, dy / q], X = Math.round(s.x + far * c), Y = Math.round(s.y + far * d);
    if (!right && Math.hypot(dx / W, dy / H) * 2 < 0.8) continue;
    for (let j = -15; j <= 15; j++) for (let i = -15; i <= 15; i++) if (X + i >= 0 && Y + j >= 0 && X + i < W && Y + j < H) w[at(X + i, Y + j)] += amount * Math.min(1.5, s.light) * Math.exp(-(i * i + j * j) / 50);
  }
  return w;
}
const run = (f, w) => { const D = f.D.map((v, i) => v + (w ? w[i] : 0)), X = D.map(v => v + 0.2), before = X.slice(), r = cleanStarLeftovers(X, D, W, H, f.stars, DEF); return { r, X, before, clean: f.D.map(v => v + 0.2) }; };
const left = ({ X, clean }, w) => { let a = 0, b = 0; for (let i = 0; i < w.length; i++) if (w[i] > 0.01) { a += Math.abs(X[i] - clean[i]); b += w[i]; } return a / b; };

test('nothing beside the stars: not one pixel changes, not even in a frame full of nebula', () => {
  for (const nebula of [0, 0.004, 0.02]) { const o = run(field({ nebula })); assert.equal(o.r.found.length, 0, `nebula ${nebula}: ratio ${o.r.ratio}`); assert.deepEqual(o.X, o.before); assert.ok(o.r.regions >= 6); }
});

test('leftovers that point outwards (coma) are found where they are and taken out', () => {
  const f = field({ nebula: 0.004 }), w = leftovers(f, 0.03), o = run(f, w);
  assert.ok(o.r.found.length >= 3 && o.r.found.some(h => h.outwards), JSON.stringify(o.r.found)); assert.ok(left(o, w) < 0.4, `${left(o, w)} left`);
  let worse = 0; for (let i = 0; i < w.length; i++) if (Math.abs(o.X[i] - o.clean[i]) > w[i] + 0.004) worse++; assert.ok(worse < 0.001 * w.length, `${worse} pixels worse`);
});

test('leftovers that point the same way everywhere (tilt) too', () => { const f = field(), w = leftovers(f, 0.03, { right: true }), o = run(f, w); assert.ok(o.r.found.some(h => !h.outwards)); assert.ok(left(o, w) < 0.4, `${left(o, w)} left`); });

test('too faint to see: left alone', () => { const f = field(), o = run(f, leftovers(f, 0.002)); assert.equal(o.r.found.length, 0); assert.deepEqual(o.X, o.before); });

test('too few stars to tell, or a tiny picture: nothing is done, and it is said', () => {
  const f = field({ n: 25 }), o = run(f, leftovers(f, 0.05)); assert.deepEqual([o.r.found.length, o.r.regions], [0, 0]); assert.ok(o.r.skipped > 0); assert.deepEqual(o.X, o.before);
  const t = new Float32Array(90 * 90); assert.equal(cleanStarLeftovers(t, t, 90, 90, [{ x: 40, y: 40, light: 1 }], DEF).found.length, 0);
});

test('the stars come from the brightest part of the layer, by light', () => {
  const S = new Float32Array(200 * 200); for (const [x, y, p] of [[50, 50, 0.5], [120, 80, 0.9], [160, 160, 0.02]]) for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) S[(y + j) * 200 + x + i] = p * Math.exp(-(i * i + j * j) / 4);
  const s = brightestStars(S, 200, 200, 0.01); assert.deepEqual(s.slice(0, 2).map(v => [v.x, v.y]), [[120, 80], [50, 50]]);
  assert.deepEqual(brightestStars(new Float32Array(200 * 200), 200, 200, 0.01), []);
});

test('the PixInsight script is valid and holds what it needs', async () => {
  const s = starLeftoversPjsr(['FILTER_Ha', 'FILTER_O'], ["/x/it's.xisf"], { reach: 80 });
  assert.doesNotThrow(() => new Function(s)); assert.ok(!/\b(export|import)\b/.test(s));
  for (const p of ['function cleanStarLeftovers', 'function brightestStars', 'function connectedParts', 'FILTER_O', "it's.xisf", '"reach":80', 'crop_mask']) assert.ok(s.includes(p), p);
  assert.match(s, /\n\(function \(\) \{[\s\S]*\}\)\(\);\s*$/, 'pixel loops outside a function run 200 x slower in PixInsight');
  let code; const ok = { pjsr: async c => { code = c; return { status: 'ok', outputs: { consoleOutput: '[{"view":"FILTER_Ha","regions":24,"skipped":0,"ratio":1.1,"found":[],"changed":0}]' } }; } };
  assert.equal((await repairStarResiduals(ok, ['FILTER_Ha'], ['/x/s.xisf'], { reach: undefined }))[0].regions, 24); assert.ok(code.includes(`"reach":${DEF.reach}`), 'an option left out keeps its default');
  await assert.rejects(repairStarResiduals({ pjsr: async () => ({ status: 'error', error: { message: 'no' } }) }, ['a'], ['b']), /repairStarResiduals.*no/);
});

test('the report says what was found', () => {
  const r = starLeftoversReport([{ view: 'FILTER_Ha', regions: 24, skipped: 0, ratio: 1.12, found: [], changed: 0 }, { view: 'FILTER_O', regions: 20, skipped: 4, ratio: 9.3, found: [{ stars: 40 }, { stars: 60 }], changed: 0.021 }, { view: 'FILTER_S', regions: 0, skipped: 3, ratio: 0, found: [], changed: 0 }]);
  assert.match(r, /FILTER_Ha none/); assert.match(r, /FILTER_O in 2 of 20 regions, 100 stars, 2\.10 % of the pixels/); assert.match(r, /FILTER_S not looked for \(too few stars\)/);
});

test('the agent\'s tool runs the same code and reports what it found', async () => {
  const mod = await import('../agents/llm/tools/narrowband.mjs'), defs = Object.values(mod).find(v => v && v.repair_star_residuals); assert.ok(defs, 'the tool is there');
  let code; const ctx = { pjsr: async c => { code = c; return { status: 'ok', outputs: { consoleOutput: '[{"view":"FILTER_Ha","regions":24,"skipped":0,"ratio":1.1,"found":[],"changed":0}]' } }; } };
  const r = await defs.repair_star_residuals.handler(ctx, null, {}, { view_ids: ['FILTER_Ha'], star_layer_paths: ['/x/s.xisf'], reach: 45 });
  assert.match(r.text, /FILTER_Ha none/); assert.ok(code.includes('"reach":45'));
});

test('its code is in the cache key, and preparation, recipe rounds and the agent\'s tool all use it', () => {
  const src = f => fs.readFileSync(new URL('../agents/' + f, import.meta.url), 'utf8');
  assert.match(src('llm/narrowband-prep.mjs'), /'star-leftovers'/); assert.ok(!src('ops/sho-palette.mjs').includes('repairStarResiduals'));
  for (const f of ['llm/narrowband-prep.mjs', 'llm/nb-recipes.mjs', 'llm/tools/narrowband.mjs', 'ops/index.mjs']) { assert.match(src(f), /repairStarResiduals/); assert.ok(!/protect_view|protect_above/.test(src(f)), f); }
  const dir = fs.mkdtempSync('/tmp/slk-'), F = { Ha: `${dir}/h`, O: `${dir}/o` }; fs.writeFileSync(F.Ha, 'h'); fs.writeFileSync(F.O, 'o');
  const key = narrowband => { const { nb, target, headroom } = resolveNbOptions({ ...F, narrowband }, {}, 'HOO', {}); return computeNbCacheKey(F, nb, target, headroom); };
  try { assert.notEqual(key({ repairStarResiduals: false }), key({})); } finally { fs.rmSync(dir, { recursive: true }); }
});
