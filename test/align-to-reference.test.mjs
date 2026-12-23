// align_to_reference gives the aligned image the target's name, whatever name PixInsight opened it under. A colour image that
// came back as "M33" kept that name until 2026-12-22, and another open mono image was renamed instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'align-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A PixInsight that knows windows by name and file; aligned files open under `openedAs`. */
function fakePi({ openedAs, isColor }) {
  const wins = new Map([['REF', '/x/REF.xisf'], ['T', '/x/T.xisf'], ['OTHER', '/x/other.xisf']]), ctx = {
    listImages: async () => [...wins].map(([id, filePath]) => ({ id, filePath, isColor, width: 10, height: 10 })),
    send: async (_t, _p, { filePath }) => { wins.set(openedAs, filePath); return { status: 'ok' }; },
    pjsr: async (code) => {
      let m; const ok = consoleOutput => ({ status: 'ok', outputs: { consoleOutput } });
      if (/StarAlignment/.test(code)) { fs.mkdirSync(path.join(dir, 'tmp_align'), { recursive: true }); fs.writeFileSync(path.join(dir, 'tmp_align', 'aligned_T.xisf'), ''); return ok('SA_result=true'); }
      if ((m = code.match(/windowById\('(\w+)'\);\s*if\s*\(!w\.isNull\)\s*w\.forceClose/))) { wins.delete(m[1]); return ok(''); }
      if ((m = code.match(/windowById\('(\w+)'\);\s*if\s*\(!w\.isNull\)\s*w\.mainView\.id\s*=\s*'(\w+)'/))) { wins.set(m[2], wins.get(m[1])); wins.delete(m[1]); return ok(''); }
      return ok('{}');
    },
  };
  return { ctx, wins };
}

for (const [openedAs, isColor] of [['M33', true], ['aligned_T', false], ['x20230101', false]]) test(`opened as ${openedAs}, it is called T afterwards and nothing else is renamed`, async () => {
  const { ctx, wins } = fakePi({ openedAs, isColor }); await TOOL_CATALOG.align_to_reference.handler(ctx, { baseDir: dir }, null, { reference_id: 'REF', target_id: 'T' });
  assert.deepEqual([...wins.keys()].sort(), ['OTHER', 'REF', 'T']); assert.match(wins.get('T'), /aligned_T\.xisf$/); assert.equal(wins.get('OTHER'), '/x/other.xisf');
});
