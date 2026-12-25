// Object stretches never run on an image with the stars in it (user, 2026-12-15: "nebula and galaxy stretches should
// definitely not be happening on images with stars in them"). IC1805 steer E lifted the combined image with an RGB
// curve and its star pixels went 2.00 % -> 2.80 %; M33 run d406e720 lifted its starred final four times.
import test from 'node:test';
import assert from 'node:assert';
import { TOOL_CATALOG, starStretchRefusal, markStarsBlended, starsBlendedIn, STAR_STRETCH_TOOLS } from '../agents/llm/tools.mjs';

const starred = () => { const b = {}; markStarsBlended(b, 'rgb', true); return b; };
const lift = [[0, 0], [0.3, 0.38], [1, 1]];

test('stretch and detail-lift tools are refused on a view with the stars in it', () => {
  for (const name of ['seti_stretch', 'auto_stretch', 'run_lhe', 'run_hdrmt', 'lift_dust', 'multi_scale_enhance', 'masked_galaxy_finish', 'shell_detail_enhance', 'sharpen_fine', 'inject_l_ifn', 'lift_outer_disc']) {
    assert.ok(STAR_STRETCH_TOOLS.includes(name), name);
    assert.match(starStretchRefusal(name, { view_id: 'rgb' }, starred()) || '', /^REFUSED: "rgb" has the stars in it/, name);
  }
});

test('a brightening RGB or L curve is refused there; saturation, per-channel and darkening curves are not', () => {
  assert.match(starStretchRefusal('run_curves', { view_id: 'rgb', channel: 'RGB', points: lift }, starred()), /^REFUSED/);
  assert.match(starStretchRefusal('run_curves', { view_id: 'rgb', channel: 'L', points: lift }, starred()), /^REFUSED/);
  assert.equal(starStretchRefusal('run_curves', { view_id: 'rgb', channel: 'S', points: lift }, starred()), null);
  assert.equal(starStretchRefusal('run_curves', { view_id: 'rgb', channel: 'B', points: lift }, starred()), null);
  assert.equal(starStretchRefusal('run_curves', { view_id: 'rgb', channel: 'RGB', points: [[0, 0], [0.12, 0.1], [1, 1]] }, starred()), null);
});

test('brightening levels are refused there; a black point alone is not', () => {
  assert.match(starStretchRefusal('adjust_levels', { view_id: 'rgb', midtones: 0.4 }, starred()), /^REFUSED/);
  assert.match(starStretchRefusal('adjust_levels', { view_id: 'rgb', highlights: 0.9 }, starred()), /^REFUSED/);
  assert.equal(starStretchRefusal('adjust_levels', { view_id: 'rgb', shadows: 0.02 }, starred()), null);
});

test('a starless view is free to stretch', () => {
  assert.equal(starStretchRefusal('seti_stretch', { view_id: 'starless' }, starred()), null);
  assert.equal(starStretchRefusal('run_curves', { view_id: 'starless', channel: 'RGB', points: lift }, starred()), null);
});

test('the catalog handlers refuse before touching PixInsight', async () => {
  const ctx = new Proxy({}, { get: () => { throw new Error('PixInsight was called'); } });
  const r = await TOOL_CATALOG.run_curves.handler(ctx, null, starred(), { view_id: 'rgb', channel: 'RGB', points: lift });
  assert.match(r.text, /^REFUSED/);
  assert.match(r.text, /starless/);
  assert.match(r.text, /star_protected_blend/);
  const s = await TOOL_CATALOG.seti_stretch.handler(ctx, null, starred(), { view_id: 'rgb' });
  assert.match(s.text, /^REFUSED/);
});

test('StarXTerminator on a starred view leaves it starless', async () => {
  const b = starred();
  const ctx = { listImages: async () => [], pjsr: async () => ({ status: 'ok', outputs: {} }) };
  await TOOL_CATALOG.run_sxt.handler(ctx, null, b, { view_id: 'rgb', is_linear: false });
  assert.equal(starsBlendedIn(b, 'rgb'), false);
});
