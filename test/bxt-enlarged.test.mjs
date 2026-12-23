// BXT on a 2x enlarged copy (config.prep.bxtEnlarged): the option, its PJSR and the narrowband cache key.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { bxtPjsr, bxtSettings, rcExec } from '../agents/ops/rc-astro.mjs';
import { bxtSharpenPjsr, resolveBxtOptions } from '../agents/llm/deterministic-prep.mjs';
import { computeNbCacheKey, resolveNbOptions } from '../agents/llm/narrowband-prep.mjs';

const norm = s => s.replace(/\s+/g, ' ').trim();
const PROFILE = { processingProfile: { tools: { BXT: { correct_only: false } } } };

// A stand-in for PixInsight that records what is run on which window, and at which size.
function runInFakePI(code, { bxtWorks = true, reducedTo = null } = {}) {
  const calls = [], windows = {};
  class ImageWindow {
    constructor(w, h, n, bits, real, color, id) {
      Object.assign(this, { isNull: false, bits, real });
      const image = { width: w, height: h, numberOfChannels: n, isColor: color, from: null, assign: o => { calls.push(`${this.mainView.id} takes ${o.owner} ${o.width}x${o.height}`); } };
      this.mainView = { id, image, beginProcess() {}, endProcess() {} }; image.owner = id; windows[id] = this;
    }
    forceClose() { calls.push(`close ${this.mainView.id}`); delete windows[this.mainView.id]; }
    static windowById(id) { return windows[id] || { isNull: true }; }
  }
  const process = (name, run) => class { static RelativeDimensions = 'rel'; static ForceWidthAndHeight = 'force'; static Lanczos3 = 'Lanczos3'; static MitchellNetravaliFilter = 'Mitchell';
    executeOn(v) { return run(this, v); } };
  new ImageWindow(101, 77, 3, 32, true, true, 'T');
  vm.runInNewContext(code, { ImageWindow,
    Resample: process('Resample', (p, v) => { calls.push(`${v.id} x${p.xSize} ${p.interpolation}`); v.image.width = p.xSize < 1 && reducedTo ? reducedTo : v.image.width * p.xSize; v.image.height *= p.ySize; return true; }),
    BlurXTerminator: process('BXT', (p, v) => { calls.push(`BXT ${v.id} ${v.image.width}x${v.image.height} correct=${p.correct_only} stars=${p.sharpen_stars}`); return bxtWorks; }) });
  return { calls, windows };
}

test('without the option BXT runs straight on the image, with the text it always had', () => {
  const want = `var P=new BlurXTerminator; ${bxtSettings('P', { correctOnly: true })} ${rcExec(`ImageWindow.windowById('T').mainView`, 'BXT on T')}`;
  assert.equal(norm(bxtPjsr('T', { correctOnly: true })), want);
  assert.equal(norm(bxtPjsr('T', { correctOnly: true }, { enlarged: false })), want);
});

test('with the option a copy is enlarged, sharpened, reduced and written back; the image itself is never resized', () => {
  const { calls, windows } = runInFakePI(bxtPjsr('T', { sharpenStars: 0.25, sharpenNonstellar: 0.7 }, { enlarged: true }));
  assert.deepEqual(calls, ['bxt_enlarged takes T 101x77', 'bxt_enlarged x2 Lanczos3', 'BXT bxt_enlarged 202x154 correct=false stars=0.25',
    'bxt_enlarged x0.5 Mitchell', 'T takes bxt_enlarged 101x77', 'close bxt_enlarged']);
  assert.deepEqual(Object.keys(windows), ['T']);
});

test('when BXT fails, or the copy comes back at another size, the image stays as it was and the copy is closed', () => {
  const code = bxtPjsr('T', {}, { enlarged: true });
  for (const [o, re] of [[{ bxtWorks: false }, /BXT on T failed/], [{ reducedTo: 102 }, /BXT on T: .*102x77.*101x77/]]) {
    assert.throws(() => runInFakePI(code, o), re);
    const { calls, windows } = runInFakePI(`try { ${code} } catch (e) {}`, o);
    assert.ok(!calls.some(c => c.startsWith('T takes'))); assert.deepEqual(Object.keys(windows), ['T']);
  }
});

test('prep.bxtEnlarged switches it on for the colour preparation, only when it is true', () => {
  assert.equal(resolveBxtOptions(PROFILE).enlarged, false);
  assert.equal(resolveBxtOptions(PROFILE, { bxtEnlarged: 'yes' }).enlarged, false);
  const on = resolveBxtOptions(PROFILE, { bxtEnlarged: true });
  assert.equal(on.enlarged, true);
  assert.match(bxtSharpenPjsr('T', on), /bxt_enlarged/); assert.doesNotMatch(bxtSharpenPjsr('T', resolveBxtOptions(PROFILE)), /bxt_enlarged/);
});

test('prep.bxtEnlarged reaches the narrowband preparation and gives it a cache entry of its own', () => {
  const F = { Ha: '/none/h.xisf', O: '/none/o.xisf' }, opt = prep => resolveNbOptions(F, PROFILE, 'HOO', prep), key = prep => { const r = opt(prep); return computeNbCacheKey(F, r.nb, r.target, r.headroom); };
  assert.equal(opt().nb.bxtEnlarged, false); assert.equal(opt({ bxtEnlarged: true }).nb.bxtEnlarged, true);
  assert.notEqual(key({ bxtEnlarged: true }), key()); assert.equal(key({ bxtEnlarged: false }), key());
});

test('every BXT pass of the preparation goes through the option', () => {
  for (const f of ['deterministic-prep.mjs', 'narrowband-prep.mjs']) {
    const s = fs.readFileSync(new URL(`../agents/llm/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /new BlurXTerminator/, f);
    const calls = s.match(/bxtPjsr\([^\n]*/g) || []; assert.ok(calls.length >= 2, f);
    for (const c of calls) assert.match(c, /enlarged/, `${f}: ${c}`);
  }
  assert.match(fs.readFileSync(new URL('../agents/llm/warmstart.mjs', import.meta.url), 'utf8'), /resolveNbOptions\(F, baseBrief, workflow, opts\.config\?\.prep\)/);
});
