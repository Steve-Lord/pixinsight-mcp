import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { withPixInsight } from '../agents/ops/pi-own.mjs';

const stand = (open, answers = true) => { const seen = []; return { seen, opts: { isOpen: () => (open ? 42 : null), answers: async () => answers, start: async (_h, { onPid }) => { seen.push('start'); onPid(7); return 7; }, stop: async (p) => { seen.push(`stop ${p}`); }, makeCtx: () => 'ctx' } }; };

test('an open PixInsight with our watcher is used and left open', async () => { const s = stand(true); assert.equal(await withPixInsight(async c => `${c}!`, s.opts), 'ctx!'); assert.deepEqual(s.seen, []); });
test('an open PixInsight without the watcher is a clear refusal', async () => { const s = stand(true, false); await assert.rejects(withPixInsight(async () => 1, s.opts), /open but our watcher does not answer/); assert.deepEqual(s.seen, []); });
test('none open: one is started and closed again, also after an error', async () => {
  const s = stand(false); assert.equal(await withPixInsight(async () => 5, s.opts), 5); assert.deepEqual(s.seen, ['start', 'stop 7']);
  const t = stand(false); await assert.rejects(withPixInsight(async () => { throw new Error('no'); }, t.opts), /no/); assert.deepEqual(t.seen, ['start', 'stop 7']); assert.equal(process.listenerCount('SIGINT'), 0);
});
test('loads no other project module: the same-image check imports it before its settings folder is set', () => assert.doesNotMatch(fs.readFileSync(new URL('../agents/ops/pi-own.mjs', import.meta.url), 'utf8'), /^import .* from '\.\.?\//m));
