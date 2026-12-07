// 2026-12-07 (M33 a5cd2001): (1) the brightest state was never saved and was lost on the unattended nudge;
// (2) the outer-blue / lilac gates led to a galaxy-wide saturation cut (grey M33). Tests for the auto-checkpoint,
// the nudge text, trim_disc_hue's maths and the lift_dust saturation cap on galaxies without Ha.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'colour-repair-'));
process.env.PIXINSIGHT_MCP_NATIVE = '0';
const T = await import('../agents/llm/tools.mjs');
const { unattendedNudgeText, newestVariant } = await import('../agents/llm/resume-agent.mjs');

const Y = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// ---- trim_disc_hue maths ----
test('lilac fix raises G halfway to min(R,B) on lilac pixels only', () => {
  const o = { ...T.discHueOpts(), blueTrim: 0 };
  const [, g] = T.discHueFix([0.30, 0.20, 0.40], o);          // R>G, B>=G: G -> 0.20 + 0.5*(0.30-0.20)
  assert.ok(close(g, 0.25));
  for (const px of [[0.3, 0.35, 0.4], [0.4, 0.3, 0.2], [0.3, 0.3, 0.3], [0.2, 0.25, 0.3]]) {
    assert.ok(close(T.discHueFix(px, o)[1], px[1]), `untouched ${px}`);
  }
});

test('blue trim scales chroma by 1-0.35 on fully blue-dominant pixels and keeps luminance', () => {
  const o = { ...T.discHueOpts(), lilac: 0 };
  const px = [0.20, 0.25, 0.40];                               // (B-max)/B = 0.375 >> 0.04: w = 1
  const out = T.discHueFix(px, o), y = Y(px);
  assert.ok(close(Y(out), y));
  px.forEach((c, i) => assert.ok(close(out[i] - y, 0.65 * (c - y))));
  // half-way inside the margin: w = 0.5 -> k = 0.825
  const b = 0.5, half = [0.49, 0.49, b];                        // (0.5-0.49)/(0.04*0.5) = 0.5
  const oh = T.discHueFix(half, o), yh = Y(half);
  assert.ok(close(oh[2] - yh, 0.825 * (b - yh)));
  // reds, yellows, neutrals untouched
  for (const p of [[0.5, 0.3, 0.2], [0.5, 0.45, 0.2], [0.3, 0.3, 0.3]]) assert.deepEqual(T.discHueFix(p, o).map(v => +v.toFixed(12)), p);
});

test('discHueOpts clamps and defaults to the hand-validated M33 recipe', () => {
  assert.deepEqual(T.discHueOpts({}), { lilac: 0.5, blueTrim: 0.35, margin: 0.04 });
  assert.deepEqual(T.discHueOpts({ lilac_fix: 3, blue_trim: -1, blue_margin: 1 }), { lilac: 1, blueTrim: 0, margin: 0.1 });
});

// Evaluate the PixelMath strings in JS: they must equal the reference per pixel (and use no pow()).
function evalPixelMath(expr, [r, g, b]) {
  assert.ok(!/pow\s*\(/.test(expr), 'PixelMath has no pow()');
  const stmts = expr.replace(/\$T\[(\d)\]/g, (_, i) => `T${i}`).split(';').map(x => x.trim()).filter(Boolean);
  const last = stmts.pop();
  const body = stmts.map(st => `let ${st};`).join('\n') + `\nreturn ${last};`;
  // eslint-disable-next-line no-new-func
  return new Function('T0', 'T1', 'T2', 'iif', 'min', 'max', body)(r, g, b, (c, a, d) => (c ? a : d), Math.min, Math.max);
}
test('PixelMath expressions match discHueFix on random pixels', () => {
  const o = T.discHueOpts({ lilac_fix: 0.8 });
  const ex = T.discHueFixExpressions(o);
  assert.equal(ex.symbols.split(',').length, 7);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 500; i++) {
    const px = [rnd(), rnd(), rnd()];
    const ref = T.discHueFix(px, o);
    const got = [evalPixelMath(ex.r, px), evalPixelMath(ex.g, px), evalPixelMath(ex.b, px)];
    got.forEach((v, c) => assert.ok(Math.abs(v - ref[c]) < 1e-9, `${px} ch${c}`));
  }
});

test('average-neutral SCNR never turns a pixel lilac (B>=G, R>G): the lilac comes from the data', () => {
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lilac = ([r, g, b]) => b >= g && r > g;
  for (let i = 0; i < 5000; i++) {
    const px = [rnd(), rnd(), rnd()], a = rnd();
    const g2 = (1 - a) * px[1] + a * Math.min(px[1], (px[0] + px[2]) / 2);
    if (lilac([px[0], g2, px[2]])) assert.ok(lilac(px), `${px} a=${a}`);
  }
});

test('trim_disc_hue is in the giga tool set and the gate repair texts point to it', () => {
  const names = (cls) => T.buildToolSet('giga_orchestrator', [], { brief: { target: { classification: cls }, dataDescription: { channels: { R: true, G: true, B: true, Ha: false } } } }).definitions.map(d => d.name);
  assert.ok(names('galaxy_spiral').includes('trim_disc_hue'));
  assert.ok(!names('emission_nebula').includes('trim_disc_hue'), 'scoped to galaxy classes');
  const src = fs.readFileSync(new URL('../agents/llm/tools.mjs', import.meta.url), 'utf-8');
  for (const gate of ['OVER-SATURATED OUTER BLUE:', 'LILAC DISC:']) {
    const line = src.split('\n').find(l => l.includes(gate));
    assert.ok(line.includes('trim_disc_hue'), gate);
    assert.ok(/whole galaxy/.test(line), `${gate} warns against a galaxy-wide desaturation`);
  }
});

// ---- lift_dust sat cap ----
test('lift_dust saturation boost is capped on galaxies without Ha only', () => {
  const noHa = { target: { classification: 'galaxy_spiral' }, dataDescription: { channels: { Ha: false } } };
  const r = T.liftDustSatBoost(noHa, 0.3);
  assert.equal(r.sat, T.LIFT_DUST_GALAXY_SAT);
  assert.match(r.note, /outer-arm blue/);
  assert.deepEqual(T.liftDustSatBoost(noHa, 0.05), { sat: 0.05, note: '' });
  assert.equal(T.liftDustSatBoost({ ...noHa, dataDescription: { channels: { Ha: true } } }, 0.3).sat, 0.3);
  assert.equal(T.liftDustSatBoost({ target: { classification: 'reflection_nebula' }, dataDescription: { channels: { Ha: false } } }, 0.4).sat, 0.4);
  assert.equal(T.liftDustSatBoost(null, undefined).sat, 0.4);
});

// ---- auto-checkpoint ----
test('tonalCheckpointDue fires on a >20% rise in separation or net subject brightness', () => {
  const prev = { separation: 2.51, net: 0.050 };
  assert.match(T.tonalCheckpointDue(prev, { separation: 3.2, net: 0.052 }), /separation 2\.51x -> 3\.20x/);
  assert.match(T.tonalCheckpointDue(prev, { separation: 2.6, net: 0.065 }), /subject net 0\.050 -> 0\.065/);
  assert.equal(T.tonalCheckpointDue(prev, { separation: 2.9, net: 0.058 }), null);
  assert.equal(T.tonalCheckpointDue(prev, { separation: 2.0, net: 0.04 }), null);
  assert.equal(T.tonalCheckpointDue(null, { separation: 9, net: 1 }), null);
});

test('the M33 seq-55 curve (real offline readings) triggers through the bright-subject contrast', () => {
  // variant_02 vs variant_02 + K [[0,0],[0.3,0.3],[0.5,0.6],[0.7,0.78],[1,1]]: tonal_presence median/p90/sky
  const reading = (subj, p90, bg) => ({ separation: subj / bg, net: subj - bg, contrast90: (p90 - bg) / bg });
  const before = reading(0.19726, 0.29665, 0.07870), after = reading(0.17858, 0.29547, 0.06464);
  assert.ok(after.separation / before.separation < 1.2, 'median separation alone would miss it');
  assert.match(T.tonalCheckpointDue(before, after), /bright-subject contrast 2\.77 -> 3\.57/);
});

test('tonalBaseline is the newest variant with a tonal reading', () => {
  const vs = [
    { variantId: 'variant_10', metrics: {} },
    { variantId: 'variant_02', metrics: { tonal: { separation: 2.5 } } },
    { variantId: 'variant_09', metrics: { tonal: { separation: 3.0 } } },
  ];
  assert.equal(T.tonalBaseline(vs).variantId, 'variant_09');
  assert.equal(T.tonalBaseline([]), null);
});

const M33_BASE = { variantId: 'variant_02', params: { approach: ['scnr', 'lift_dust:masked'] }, metrics: { tonal: { separation: 2.51, net: 0.05 } } };
function fakeStore(variants) { return { listVariants: () => variants }; }

test('withTonalAutoSave saves a variant after a big tonal lift and names it in the result', async () => {
  const saved = [];
  const h = T.withTonalAutoSave('run_curves', async () => ({ type: 'text', text: 'Curves (RGB) applied.' }), {
    isWorking: async () => true,
    measure: async () => ({ separation: 3.3, net: 0.055 }),
    save: async (_c, _s, _b, input) => { saved.push(input); return { type: 'text', text: 'Variant saved: variant_id="variant_06" (x)' }; },
  });
  const r = await h({}, fakeStore([M33_BASE]), { target: {} }, { view_id: 'M33' }, 'giga_orchestrator');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].view_id, 'M33');
  assert.equal(saved[0].autoCheckpoint.tool, 'run_curves');
  assert.equal(saved[0].autoCheckpoint.since, 'variant_02');
  assert.deepEqual(saved[0].approach, ['scnr', 'lift_dust:masked', 'run_curves:auto']);
  assert.match(r.text, /\[AUTO-CHECKPOINT\] run_curves raised separation 2\.51x -> 3\.30x since variant_02: saved as variant_06/);
});

test('withTonalAutoSave stays quiet on small changes, refusals, non-working views and without a baseline', async () => {
  let saves = 0;
  const deps = (sep, working = true) => ({ isWorking: async () => working, measure: async () => ({ separation: sep, net: 0.05 }), save: async () => { saves++; return { type: 'text', text: '' }; } });
  const ok = async () => ({ type: 'text', text: 'Levels applied.' });
  await T.withTonalAutoSave('adjust_levels', ok, deps(2.7))({}, fakeStore([M33_BASE]), {}, { view_id: 'M33' }, 'g');
  await T.withTonalAutoSave('adjust_levels', ok, deps(4, false))({}, fakeStore([M33_BASE]), {}, { view_id: 'M33_stars' }, 'g');
  await T.withTonalAutoSave('adjust_levels', ok, deps(4))({}, fakeStore([]), {}, { view_id: 'M33' }, 'g');
  await T.withTonalAutoSave('run_curves', async () => ({ type: 'text', text: 'run_curves REFUSED: no' }), deps(4))({}, fakeStore([M33_BASE]), {}, { view_id: 'M33' }, 'g');
  assert.equal(saves, 0);
});

// ---- unattended nudge ----
test('unattended nudge names the newest checkpoint so the agent does not reload an older one', () => {
  const vs = [
    M33_BASE,
    { variantId: 'variant_03', params: { autoCheckpoint: { tool: 'run_curves', why: 'separation 2.51x -> 3.30x' } }, metrics: { tonal: { separation: 3.3 } } },
    { variantId: 'variant_01', params: { stage: 'base' } },
  ];
  assert.equal(newestVariant(vs).variantId, 'variant_03');
  const t = unattendedNudgeText(80, vs);
  assert.match(t, /NEWEST CHECKPOINT: variant_03 \(auto-saved after run_curves: separation 2\.51x -> 3\.30x\), tonal separation 3\.30x/);
  assert.match(t, /do NOT reload an older variant/);
  assert.match(t, /80 turns remain/);
  assert.match(t, /Do not end your turn without calling finish/);
  assert.ok(!unattendedNudgeText(80, []).includes('NEWEST CHECKPOINT'));
});

test('giga-run builds the nudge from the saved variants', () => {
  const src = fs.readFileSync(new URL('../agents/llm/giga-run.mjs', import.meta.url), 'utf-8');
  assert.ok(src.includes("again.run(unattendedNudgeText(left, variants))"));
});
