import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { cropSolveCode, starSplitCode, maskedLiftCode, maskedLiftViewCode, moonPrepCode, moonAlignCode, moonCombineCode, moonFinishCode } from '../agents/ops/finish-tools.mjs';
import { parseArgs } from '../scripts/astro-tools.mjs';

// Every generated PJSR snippet must at least parse.
const parses = code => { new vm.Script(code); return true; };

test('crop-solve: margins become negative Crop margins, hint optional', () => {
  const c = cropSolveCode({ input: '/a/in.xisf', output: '/a/out.xisf', left: 650, top: 120 });
  assert.ok(parses(c));
  assert.match(c, /C\.leftMargin = -650; C\.topMargin = -120; C\.rightMargin = -0; C\.bottomMargin = -0/);
  assert.match(c, /var cc = null, sc = null/);
  const h = cropSolveCode({ input: '/a/in.xisf', output: '/a/o.xisf', ra: 350.65, dec: 61.3, scale: 2.42 });
  assert.match(h, /var cc = \{ x: 350\.65, y: 61\.3 \}, sc = 2\.42/);
  assert.throws(() => cropSolveCode({ input: 'i', output: 'o', left: -5 }), /must be >= 0/);
});

test('star-split: unscreen only for non-linear input', () => {
  assert.match(starSplitCode({ input: '/i.xisf', outDir: '/d/' }), /X\.unscreen = true/);
  const lin = starSplitCode({ input: '/i.xisf', outDir: '/d' , linear: true });
  assert.ok(parses(lin));
  assert.match(lin, /X\.unscreen = false/);
  assert.match(lin, /"\/d\/starless\.xisf"/);   // trailing slash stripped, no double slash
});

test('masked-lift: defaults match the validated Bubble recipe', () => {
  const c = maskedLiftCode({ starless: '/l/starless.xisf', stars: '/l/stars.xisf', output: '/o/final_lift.xisf' });
  assert.ok(parses(c));
  assert.match(c, /CV\.sigma = 12/);
  assert.match(c, /e0 = med \+ 2 \* sd, e1 = e0 \+ 0\.5 \*/);
  assert.match(c, /mtf\(0\.3, ML_SL/);
  assert.match(c, /"\/o\/final_lift_mask\.png"/);
  assert.match(c, /~\(~\$T \* ~\(1 \* ML_ST\)\)/);
  const ns = maskedLiftCode({ starless: '/l/s.xisf', output: '/o/x', stars: null });
  assert.match(ns, /st = null/);
  assert.throws(() => maskedLiftCode({ starless: 's', output: 'o', mid: 0.7 }), /mid/);
  assert.throws(() => maskedLiftCode({ starless: 's', output: 'o', coreLo: 0.8, coreHi: 0.7 }), /coreHi/);
});

test('masked-lift on an open view: same core, in place, mask optional', () => {
  const c = maskedLiftViewCode('Comp_starless', {});
  assert.ok(parses(c));
  assert.match(c, /windowById\("Comp_starless"\)/);
  assert.match(c, /mtf\(0\.3, Comp_starless\[/);
  assert.match(c, /max\(0, Comp_starless\[0\] - \(Comp_starless\[1\] \+ Comp_starless\[2\]\) \/ 2\)/);
  assert.match(c, /mw\.forceClose\(\)/);
  assert.doesNotMatch(c, /__save\(sl|ML_ST/);
  const k = maskedLiftViewCode('V', { keepMask: true, mid: 0.35, k0: 2.5 });
  assert.match(k, /mw\.mainView\.id = "V_lift_mask"/);
  assert.match(k, /mtf\(0\.35, V\[/);
  assert.match(k, /e0 = med \+ 2\.5 \* sd/);
  assert.throws(() => maskedLiftViewCode("V'); x", {}), /bad view id/);
  assert.throws(() => maskedLiftViewCode('V', { fr: 0 }), /fr/);
  assert.throws(() => maskedLiftViewCode('V', { sigma: 100 }), /sigma/);
});

test('masked-lift luminance mode: mtf on Rec.709 luminance, channels scaled by L\'/L', () => {
  const c = maskedLiftViewCode('V', { mode: 'luminance' });
  assert.ok(parses(c));
  assert.match(c, /L = 0\.2126 \* V\[0\] \+ 0\.7152 \* V\[1\] \+ 0\.0722 \* V\[2\]; Ln = L \+ ML_M \* \(mtf\(0\.3, L\) - L\)/);
  assert.match(c, /V\[' \+ c \+ '\] \* Ln \/ L/);
  assert.match(c, /P2\.symbols = 'L, Ln'/);
  assert.match(c, /maskSaturation: maskSat, mode: 'luminance'/);
  assert.doesNotMatch(maskedLiftCode({ starless: 's', output: 'o' }), /Ln \/ L/, 'the CLI keeps the validated per-channel lift by default');
  assert.match(maskedLiftCode({ starless: 's', output: 'o', mode: 'luminance' }), /ML_SL\[' \+ c \+ '\] \* Ln \/ L/);
  assert.throws(() => maskedLiftViewCode('V', { mode: 'hsv' }), /mode/);
});

test('moon-stack: all phases parse and validate inputs', () => {
  assert.ok(parses(moonPrepCode({ raws: ['/r/a.ORF', '/r/b.ORF'], workDir: '/w/' })));
  assert.ok(parses(moonAlignCode({ reference: '/w/frame_1.xisf', frame: '/w/frame_2.xisf', output: '/w/aligned_2.xisf' })));
  assert.ok(parses(moonCombineCode({ frames: ['/w/frame_1.xisf', '/w/aligned_2.xisf'], output: '/o/moon_stack.xisf' })));
  const f = moonFinishCode({ input: '/o/moon_stack.xisf', outputBase: '/o/moon_final' });
  assert.ok(parses(f));
  assert.match(f, /X\.denoise = 0\.25/);
  assert.match(f, /sharpen_nonstellar = 0\.5/);
  assert.doesNotMatch(moonFinishCode({ input: 'i', outputBase: 'o', denoise: 0, sharpen: 0 }), /NoiseXTerminator|BlurXTerminator/);
  assert.match(moonPrepCode({ raws: ['a'], workDir: 'w', cfa: 'BGGR' }), /Debayer\.prototype\.BGGR/);
  assert.throws(() => moonPrepCode({ raws: [], workDir: 'w' }), /at least one/);
  assert.throws(() => moonPrepCode({ raws: ['a'], workDir: 'w', cfa: 'XTRANS' }), /Bayer/);
});

test('CLI args: kebab to camel, repeats collect, flags are true', () => {
  const a = parseArgs(['moon-stack', '--raw', 'a.ORF', '--raw=b.ORF', '--out-dir', '/o', '--no-finish']);
  assert.deepEqual(a._, ['moon-stack']);
  assert.deepEqual(a.raw, ['a.ORF', 'b.ORF']);
  assert.equal(a.outDir, '/o');
  assert.equal(a.noFinish, true);
});
