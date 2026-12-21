// NoiseXTerminator and BlurXTerminator must be fully configured on every call: new instances inherit the last run's settings,
// and with colour separation on, `denoise` is ignored (tested 2026-12-05, RC-Astro 2.6.x). See nxtSettings().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { nxtSettings, bxtSettings } from '../agents/ops/rc-astro.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parse(snippet, v = 'P') {
  const out = {};
  for (const a of snippet.split(';').filter(Boolean)) {
    const m = a.match(new RegExp(`^${v}\\.(\\w+)=(.+)$`));
    assert.ok(m, `unexpected assignment: ${a}`);
    out[m[1]] = m[2];
  }
  return out;
}

test('nxtSettings sets both switches, every dial, iterations, detail and overlap', () => {
  const s = parse(nxtSettings('P', { denoise: 0.25 }));
  for (const k of ['enable_color_separation', 'enable_frequency_separation', 'denoise', 'denoise_intensity',
    'denoise_color', 'denoise_high_freq', 'denoise_low_freq', 'denoise_intensity_high_freq',
    'denoise_intensity_low_freq', 'denoise_color_high_freq', 'denoise_color_low_freq', 'frequency_scale',
    'iterations', 'detail', 'overlap']) assert.ok(k in s, `missing ${k}`);
  assert.equal(s.enable_color_separation, 'false');
  assert.equal(s.enable_frequency_separation, 'false');
  assert.equal(s.iterations, '1');
  assert.equal(s.detail, '0.15');
  for (const k of ['denoise', 'denoise_intensity', 'denoise_high_freq', 'denoise_intensity_high_freq', 'denoise_color'])
    assert.equal(s[k], '0.25', k);
});

test('nxtSettings routes separation strengths to the live dials', () => {
  const s = parse(nxtSettings('N', { denoise: 0.8, denoiseLf: 0.6, denoiseColor: 0.95, denoiseLfColor: 1,
    colorSeparation: true, frequencySeparation: true, frequencyScale: 7 }), 'N');
  assert.equal(s.enable_color_separation, 'true');
  assert.equal(s.enable_frequency_separation, 'true');
  assert.equal(s.denoise_intensity_high_freq, '0.8');
  assert.equal(s.denoise_intensity_low_freq, '0.6');
  assert.equal(s.denoise_color_high_freq, '0.95');
  assert.equal(s.denoise_color_low_freq, '1');
  assert.equal(s.frequency_scale, '7');
});

test('nxtSettings passes a PJSR variable name through and requires denoise', () => {
  assert.equal(parse(nxtSettings('P', { denoise: 'denoiseVal' })).denoise, 'denoiseVal');
  assert.throws(() => nxtSettings('P', {}), /denoise is required/);
});

test('every NXT and BXT instance in the codebase is configured through its settings helper', () => {
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'legacy'].includes(e.name)) walk(p); }
      else if (/\.(mjs|js|ts)$/.test(e.name)) files.push(p);
    }
  };
  for (const d of ['agents', 'scripts', 'src']) walk(path.join(ROOT, d));
  const bad = [];
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/new NoiseXTerminator\b/g)) {
      if (!s.slice(m.index, m.index + 300).includes('nxtSettings(')) {
        bad.push(`${path.relative(ROOT, f)}:${s.slice(0, m.index).split('\n').length}`);
      }
    }
    for (const m of s.matchAll(/new BlurXTerminator\b/g)) {
      if (!s.slice(m.index, m.index + 300).includes('bxtSettings(')) {
        bad.push(`${path.relative(ROOT, f)}:${s.slice(0, m.index).split('\n').length} BXT`);
      }
    }
    // names PixInsight silently ignores (camelCase NXT/BXT spellings, BXT names that do not exist)
    for (const m of s.matchAll(/\b[A-Z]\.(enableColorSeparation|enableFrequencySeparation|denoiseLf|denoiseColor|denoiseLfColor|frequencyScale|sharpenStars|sharpenNonstellar|adjustStarHalos|correctOnly|autoNonstellarPSF|sharpen_stellar|nonstellar_then_stellar|nonstellar_psf_diameter)\s*=[^=]/g))
      bad.push(`${path.relative(ROOT, f)}:${s.slice(0, m.index).split('\n').length} ignored name ${m[1]}`);
  }
  assert.deepEqual(bad, []);
});

test('bxtSettings sets every BXT parameter with real names and rejects sharpen_stars above 0.7', () => {
  const s = parse(bxtSettings('P', { sharpenStars: 0.5, sharpenNonstellar: 0.7, adjustStarHalos: -0.25 }));
  assert.deepEqual(Object.keys(s).sort(), ['adjust_star_halos', 'auto_nonstellar_psf', 'correct_only', 'lunar_planetary',
    'nonstellar_diameter', 'overlap', 'sharpen_nonstellar', 'sharpen_stars'].sort());
  assert.equal(s.correct_only, 'false');
  assert.equal(s.sharpen_stars, '0.5');
  assert.equal(s.adjust_star_halos, '-0.25');
  assert.equal(parse(bxtSettings('B', { correctOnly: true }), 'B').correct_only, 'true');
  assert.throws(() => bxtSettings('P', { sharpenStars: 0.9 }), /outside 0\.\.0\.7/);
});

test('bxtSettings: lunar/planetary mode only on request, off for deep-sky calls', () => {
  assert.equal(parse(bxtSettings('B', { lunarPlanetary: true, autoNonstellarPsf: false, nonstellarDiameter: 2.55 }), 'B').lunar_planetary, 'true');
  assert.equal(parse(bxtSettings('B', {}), 'B').lunar_planetary, 'false');
});
