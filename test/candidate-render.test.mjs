// Rendering critic candidates (overview + 1:1 crop) from PixInsight views, XISF files and image files on disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sipsOverviewArgs, sipsCropArgs, renderFromImageFile, renderFromView, renderFromXisf } from '../agents/llm/candidate-render.mjs';
import { renderOverviewJpeg } from '../agents/llm/aesthetic-critic.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cand-'));

/** Fake bridge: tracks open views, renames and closes; writes the JPEG a render names; can fail one kind of call. */
function fakeCtx({ dims = { w: 100, h: 80 }, failOn = null } = {}) {
  const views = new Set(['M33']); let n = 0;
  return {
    async listImages() { return [...views].map(id => ({ id })); },
    async send(cmd) { if (cmd === 'open_image') { views.add(`img${++n}`); return { status: 'ok' }; } return { status: 'ok' }; },
    async pjsr(code) {
      if (failOn && failOn.test(code)) throw new Error('render failed');
      const ren = code.match(/windowById\('([^']+)'\);if\(!w\.isNull\)w\.mainView\.id='([^']+)'/);
      if (ren) { views.delete(ren[1]); views.add(ren[2]); return { status: 'ok' }; }
      if (!/new ImageWindow/.test(code)) {
        const close = code.match(/windowById\('([^']+)'\)[\s\S]*forceClose/);
        if (close) { views.delete(close[1]); return { status: 'ok' }; }
      }
      if (/JSON\.stringify\(\{ w:/.test(code)) return { status: 'ok', outputs: { consoleOutput: JSON.stringify(dims) } };
      const out = code.match(/var p = '([^']+)'/);
      if (out) fs.writeFileSync(out[1], 'jpg');
      return { status: 'ok', outputs: { consoleOutput: '{}' } };
    },
    openIds: () => [...views],
  };
}

test('sips args', () => {
  assert.deepEqual(sipsOverviewArgs('/i.png', '/o.jpg', 1500), ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1500', '/i.png', '--out', '/o.jpg']);
  assert.deepEqual(sipsCropArgs('/i.png', '/o.jpg', { x0: 631, y0: 1445, size: 800 }), ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-c', '800', '800', '--cropOffset', '1445', '631', '/i.png', '--out', '/o.jpg']);
});

test('overview renderer is exported under its new name', () => { assert.equal(typeof renderOverviewJpeg, 'function'); });

test('renderFromView returns the candidate with the centred rect, or the given one', async () => {
  const out = tmp(), ctx = fakeCtx();
  const c = await renderFromView(ctx, 'M33', out, 'ghs3');
  assert.deepEqual(c, { id: 'ghs3', overview: path.join(out, 'ghs3.jpg'), crop: path.join(out, 'ghs3_crop.jpg'), rect: { x0: 10, y0: 0, size: 80 } });
  assert.ok(fs.existsSync(c.overview) && fs.existsSync(c.crop));
  const r = { x0: 5, y0: 6, size: 40 };
  assert.deepEqual((await renderFromView(ctx, 'M33', out, 'seti', { rect: r })).rect, r);
});

test('renderFromView centres the crop on a given subject centre, clamped to the frame', async () => {
  const ctx = fakeCtx({ dims: { w: 2000, h: 3000 } });
  assert.deepEqual((await renderFromView(ctx, 'M33', tmp(), 'c1', { centre: [700, 900] })).rect, { x0: 300, y0: 500, size: 800 });
  assert.deepEqual((await renderFromView(ctx, 'M33', tmp(), 'c2', { centre: [1950, 100] })).rect, { x0: 1200, y0: 0, size: 800 });
});

test('renderFromView fails loudly when a JPEG was not written', async () => {
  const ctx = fakeCtx();
  const pjsr = ctx.pjsr;
  ctx.pjsr = async (code) => (/var p = '/.test(code) ? { status: 'error', error: { message: 'disk full' } } : pjsr(code));
  await assert.rejects(renderFromView(ctx, 'M33', tmp(), 'x'), /disk full|not written/);
});

test('renderFromXisf closes its temporary view even when rendering throws', async () => {
  const ctx = fakeCtx({ failOn: /JSON\.stringify\(\{ w:/ });
  await assert.rejects(renderFromXisf(ctx, '/x.xisf', tmp(), 'A'));
  assert.deepEqual(ctx.openIds(), ['M33']);
});

test('renderFromXisf renders and closes on success', async () => {
  const ctx = fakeCtx();
  const c = await renderFromXisf(ctx, '/x.xisf', tmp(), 'B', { rect: { x0: 0, y0: 0, size: 50 } });
  assert.equal(c.id, 'B'); assert.deepEqual(c.rect, { x0: 0, y0: 0, size: 50 });
  assert.deepEqual(ctx.openIds(), ['M33']);
});

function writeBmp(file, W, H) {
  const row = Math.ceil(W * 3 / 4) * 4, size = 54 + row * H, b = Buffer.alloc(size);
  b.write('BM'); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(W, 18); b.writeInt32LE(H, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * H, 34);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = 54 + y * row + x * 3; b[o] = 40; b[o + 1] = y; b[o + 2] = x; }
  fs.writeFileSync(file, b);
}
const sipsSize = (f) => {
  const o = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', f], { encoding: 'utf8' });
  return [Number(o.match(/pixelWidth: (\d+)/)[1]), Number(o.match(/pixelHeight: (\d+)/)[1])];
};

test('renderFromImageFile on a real PNG (macOS only)', { skip: process.platform !== 'darwin' }, () => {
  const dir = tmp(), bmp = path.join(dir, 'in.bmp'), png = path.join(dir, 'in.png');
  writeBmp(bmp, 64, 48);
  execFileSync('sips', ['-s', 'format', 'png', bmp, '--out', png], { stdio: 'ignore' });
  const c = renderFromImageFile(png, dir, 'A', { maxDim: 32, cropSize: 20 });
  assert.deepEqual(c.rect, { x0: 22, y0: 14, size: 20 });
  assert.deepEqual(sipsSize(c.overview), [32, 24]);
  assert.deepEqual(sipsSize(c.crop), [20, 20]);
  const small = renderFromImageFile(png, dir, 'B', { maxDim: 1500, rect: { x0: 0, y0: 0, size: 16 } });
  assert.deepEqual(sipsSize(small.overview), [64, 48]);   // never upscaled
  assert.deepEqual(small.rect, { x0: 0, y0: 0, size: 16 });
});
