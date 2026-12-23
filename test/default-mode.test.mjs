// The default way of a run, seen from the command line (dry runs: nothing is opened, nobody is asked).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'default-mode-'));
const run = (config, ...args) => {
  const file = path.join(dir, 'c.json'); fs.writeFileSync(file, JSON.stringify({ classification: 'galaxy_spiral', files: { targetName: 'M33', RGB: '/none/m33.xisf' }, ...config }));
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../agents/llm/giga-run.mjs', import.meta.url)), '--config', file, ...args], { encoding: 'utf8', env: { ...process.env, HOME: dir, PIXINSIGHT_MCP_NO_AUTO_REFERENCE: '1' } });
  return { status: r.status, text: r.stdout + r.stderr };
};
const chars = text => +(/System prompt: (\d+) chars/.exec(text)?.[1] ?? NaN);

test('without a mode: a tournament with the short instructions', () => {
  const r = run({}, '--dry-run'); assert.equal(r.status, 0, r.text); assert.match(r.text, /Decision mode: tournament/); assert.ok(chars(r.text) < 12000, String(chars(r.text)));
});

test('"gates" in the config or on the command line: the older instructions', () => {
  for (const r of [run({ decisionMode: 'gates' }, '--dry-run'), run({}, '--dry-run', '--decision-mode', 'gates'), run({ decisionMode: 'tournament' }, '--dry-run', '--decision-mode', 'gates')]) {
    assert.equal(r.status, 0, r.text); assert.doesNotMatch(r.text, /Decision mode: tournament/); assert.ok(chars(r.text) > 25000, String(chars(r.text)));
  }
});

test('the core specialist: the older way without a mode, an error beside a tournament asked for by name', () => {
  const r = run({}, '--dry-run', '--core-specialist'); assert.equal(r.status, 0, r.text); assert.match(r.text, /core-specialist.*"gates"/); assert.ok(chars(r.text) > 25000);
  for (const flags of [['--core-specialist'], ['--post-pass-only', 'r1']]) {
    const e = run({ decisionMode: 'tournament' }, '--dry-run', ...flags); assert.equal(e.status, 1); assert.match(e.text, /CONFIG ERROR.*does not support/);
  }
  assert.equal(run({}, '--dry-run', '--post-pass-only', 'r1').status, 0);
});
