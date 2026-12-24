// A steer's warm start opens the starting image's starless and star layers beside `rgb` (2026-12-15, IC1805 steer E)
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { layersOf, openSteerLayers } from '../agents/llm/warmstart.mjs';

test('the starless and star layers open as the views starless and stars', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layers-'));
  const sl = path.join(dir, 'starless.xisf'), st = path.join(dir, 'stars.xisf');
  fs.writeFileSync(sl, 'x'); fs.writeFileSync(st, 'x');
  const opened = [];
  const prepResult = { views: { rgb: 'rgb' } };
  await openSteerLayers({}, prepResult, { baseStarless: sl, baseStars: st }, async (_ctx, file, id) => { opened.push([file, id]); });
  assert.deepEqual(opened, [[sl, 'starless'], [st, 'stars']]);
  assert.deepEqual(prepResult.views, { rgb: 'rgb', starless: 'starless', stars: 'stars' });
});

test('no layers given opens nothing; a missing file is an error', async () => {
  const prepResult = { views: { rgb: 'rgb' } };
  let calls = 0;
  await openSteerLayers({}, prepResult, {}, async () => { calls++; });
  assert.equal(calls, 0);
  assert.deepEqual(prepResult.views, { rgb: 'rgb' });
  await assert.rejects(openSteerLayers({}, prepResult, { baseStarless: '/nope/starless.xisf', baseStars: '/nope/stars.xisf' }, async () => {}), /starless layer not found/);
});

// Until 2026-12-24 a run by hand opened only the picture with its stars: brightening the object there is refused, and taking the stars out
// (run_sxt) was not allowed in the phase it begins in, so nothing but a darker or more coloured picture was possible.
test('a run by hand gets its layers too: the picture is split first; layers that are there are used; a starless picture is not split', async () => {
  const asked = [], split = async (_ctx, o) => { asked.push(o); return { starless: '/s/starless.xisf', stars: '/s/stars.xisf' }; };
  assert.deepEqual(await layersOf({}, '/r/image.xisf', { splitDir: '/s' }, split), { baseStarless: '/s/starless.xisf', baseStars: '/s/stars.xisf' }); assert.deepEqual(asked, [{ input: '/r/image.xisf', outDir: '/s', linear: false }]);
  assert.deepEqual(await layersOf({}, '/r/image.xisf', { baseStarless: '/a', baseStars: '/b', splitDir: '/s' }, split), { baseStarless: '/a', baseStars: '/b' });
  assert.deepEqual(await layersOf({}, '/r/image.xisf', {}, split), { baseStarless: undefined, baseStars: undefined }); assert.equal(asked.length, 1);
});
