import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { computeCacheKey } from '../agents/llm/deterministic-prep.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';

const base = spcc => ({ files: { RGB: '/nonexistent/rgb.xisf' }, spcc });

test('prep cache key changes with the SPCC curves and with precalibrated', () => {
  const a = computeCacheKey(base({ filterSet: 'Canon Full Spectrum' }), {});
  const b = computeCacheKey(base({ filterSet: 'Canon EOS 60D' }), {});
  const c = computeCacheKey(base({ precalibrated: true }), {});
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.equal(a, computeCacheKey(base({ filterSet: 'Canon Full Spectrum' }), {}));
});

test('run_spcc refuses when prep marked the master precalibrated', async () => {
  const f = '/tmp/spcc-curves-prep.json';
  const saved = fs.existsSync(f) ? fs.readFileSync(f) : null;
  try {
    fs.writeFileSync(f, JSON.stringify({ precalibrated: true }));
    const ctx = { pjsr: async () => { throw new Error('SPCC must not run'); } };
    const r = await TOOL_CATALOG.run_spcc.handler(ctx, null, null, { view_id: 'X' });
    assert.match(r.text, /refused/);
  } finally {
    if (saved) fs.writeFileSync(f, saved); else fs.rmSync(f, { force: true });
  }
});
