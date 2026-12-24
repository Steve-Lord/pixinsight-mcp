// `npm test` gives the tests a temporary folder of their own (test/own-temp.mjs) and deletes it afterwards. On 2026-12-24 the
// folders earlier test runs had left behind held 46 GB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('what a test leaves in the temporary folder is gone after the run', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'own-temp-')), one = path.join(temp, 'one.test.mjs'), seen = path.join(temp, 'seen.txt');
  try {
    fs.writeFileSync(one, `import test from 'node:test'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
      test('leaves a folder', () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'left-')); fs.writeFileSync(path.join(d, 'a'), 'x'); fs.writeFileSync(${JSON.stringify(seen)}, d); });`);
    const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp }; delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--import', path.join(HERE, 'own-temp.mjs'), '--test', one], { env, stdio: 'pipe' });
    assert.ok(fs.readFileSync(seen, 'utf8').startsWith(fs.realpathSync(temp)) || fs.readFileSync(seen, 'utf8').startsWith(temp));
    assert.deepEqual(fs.readdirSync(temp).sort(), ['one.test.mjs', 'seen.txt']);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('npm test uses it', () => {
  assert.match(JSON.parse(fs.readFileSync(path.join(HERE, '../package.json'), 'utf8')).scripts.test, /--import \.\/test\/own-temp\.mjs --test /);
});
