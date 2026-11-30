import test from 'node:test';
import assert from 'node:assert/strict';
import { missingOpenPaths } from '../agents/ops/bridge.mjs';

const have = new Set(['/data/a.xisf', "/data/it's.xisf", '/data/q"x.xisf']);
const exists = p => have.has(p);

test('flags a missing single- or double-quoted literal path', () => {
  assert.deepEqual(missingOpenPaths(`var a = ImageWindow.open('/data/missing.xisf');`, exists), ['/data/missing.xisf']);
  assert.deepEqual(missingOpenPaths(`ImageWindow.open("/data/gone.xisf", '', 'raw cfa')`, exists), ['/data/gone.xisf']);
});

test('passes existing paths, including escaped quotes', () => {
  assert.deepEqual(missingOpenPaths(`ImageWindow.open('/data/a.xisf')`, exists), []);
  assert.deepEqual(missingOpenPaths(`ImageWindow.open('/data/it\\'s.xisf')`, exists), []);
  assert.deepEqual(missingOpenPaths(`ImageWindow.open(${JSON.stringify('/data/q"x.xisf')})`, exists), []);
});

test('ignores runtime-built paths and prefixes', () => {
  assert.deepEqual(missingOpenPaths(`ImageWindow.open(f)`, exists), []);
  assert.deepEqual(missingOpenPaths(`ImageWindow.open('/data/' + f, '', 'raw cfa')`, exists), []);
  assert.deepEqual(missingOpenPaths(`ImageWindow.open('/data/*.xisf')`, exists), []);
});

test('reports each missing path once', () => {
  const code = `ImageWindow.open('/x.xisf'); ImageWindow.open('/x.xisf'); ImageWindow.open('/y.xisf')`;
  assert.deepEqual(missingOpenPaths(code, exists), ['/x.xisf', '/y.xisf']);
});
