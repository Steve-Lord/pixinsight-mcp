// The tools the agents get do not change by themselves: names, order, texts, who is offered what (see test/tool-list.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import * as tools from '../agents/llm/tools.mjs';
import { FIXTURE, toolList } from './tool-list.mjs';

const was = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')), is = toolList(tools);
test('every tool is there, in its order, with its text', () => { assert.deepEqual(is.tools, was.tools, 'on purpose? node test/tool-list.mjs --write'); });
test('every agent is offered the same tools for the same data', () => { assert.deepEqual(is.offered, was.offered); });
test('nothing other files import is gone', () => { assert.deepEqual(was.exports.filter(n => !is.exports.includes(n)), []); });

test('every file that a part loads while it works exists', () => {
  const dir = path.join(import.meta.dirname, '..', 'agents'), files = fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.mjs') && !f.startsWith('legacy')).map(f => path.join(dir, f));
  const gone = files.flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/import\('(\.\.?\/[^']+)'\)/g)].filter(m => !fs.existsSync(path.resolve(path.dirname(f), m[1]))).map(m => `${path.relative(dir, f)}: ${m[1]}`));
  assert.deepEqual(gone, []);
});
