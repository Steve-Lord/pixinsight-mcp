// Loaded before the tests (`npm test`): a temporary folder of their own, deleted when they end, whatever they leave in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixinsight-mcp-tests-'));
for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = dir;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
