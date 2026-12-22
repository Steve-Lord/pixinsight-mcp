// Same-image check: references, verdicts, exit code (scripts/image-check/references.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyRefs, judge, exitCode, reportLines, recordItems, acceptItem, versionNote } from '../scripts/image-check/references.mjs';

const image = (sha, more = {}) => ({ kind: 'image', sha, size: '10x10x3', solved: false, ...more }), text = sha => ({ kind: 'text', sha });
const V = { pixinsight: '1.9.6', rcastro: 'a', graxpert: '1' };
const refs = () => { const r = emptyRefs(V); recordItems(r, 'm33', { 'stage-1': image('a'), 'stage-2': image('b'), notes: text('t') }, { commit: 'c1' }); return r; };
const by = rs => Object.fromEntries(rs.map(r => [r.id, r.verdict]));

test('same, different and no longer made', () => {
  assert.deepEqual(by(judge(refs(), 'm33', { items: { 'stage-1': image('a'), 'stage-2': image('X') } })), { 'm33:stage-1': 'same', 'm33:stage-2': 'different', 'm33:notes': 'different' });
  assert.match(judge(refs(), 'm33', { items: {} })[0].why, /no longer made/);
});

test('something new in a recorded case is a difference; a case nobody recorded has no reference', () => {
  const r = judge(refs(), 'm33', { items: { 'stage-1': image('a'), 'stage-2': image('b'), notes: text('t'), extra: image('z') } });
  assert.equal(by(r)['m33:extra'], 'different'); assert.match(r.find(x => x.id === 'm33:extra').why, /new/);
  assert.equal(judge(refs(), 'tools/run_abe', { items: { W: image('q') } })[0].verdict, 'no-reference');
});

test('a lost plate solution is a difference, a gained one is not', () => {
  const r = emptyRefs(V); recordItems(r, 'a', { x: image('p', { solved: true }), y: image('p') }, { commit: 'c' });
  assert.deepEqual(by(judge(r, 'a', { items: { x: image('p'), y: image('p', { solved: true }) } })), { 'a:x': 'different', 'a:y': 'same' });
});

test('what could not be checked is said, and only counts when it has a reference', () => {
  const r = judge(refs(), 'm33', { items: { 'stage-1': image('a') }, notChecked: { 'stage-2': 'time limit', notes: 'time limit', 'stage-9': 'needs M33_stars' } });
  assert.deepEqual(by(r), { 'm33:stage-1': 'same', 'm33:stage-2': 'not-checked', 'm33:notes': 'not-checked', 'm33:stage-9': 'no-reference' });
  assert.equal(exitCode(r), 2);
  assert.equal(exitCode(r.filter(x => x.verdict !== 'not-checked')), 0);
});

test('a case that stopped halfway leaves nothing out', () => {
  const r = judge(refs(), 'm33', { items: { 'stage-1': image('a') }, stopped: 'PixInsight did not answer within 90 s' });
  assert.deepEqual(by(r), { 'm33:stage-1': 'same', 'm33:stage-2': 'not-checked', 'm33:notes': 'not-checked' });
});

test('a difference wins over something unchecked, and nothing checked is never a pass', () => {
  assert.equal(exitCode([{ verdict: 'different' }, { verdict: 'not-checked' }]), 1);
  assert.equal(exitCode([{ verdict: 'same' }]), 0);
  assert.equal(exitCode([]), 2);
  assert.equal(exitCode([{ verdict: 'no-reference' }]), 2);
});

test('recording never replaces a reference', () => {
  const r = refs(), n = recordItems(r, 'm33', { 'stage-1': image('OTHER'), 'stage-3': image('d') }, { commit: 'c2' });
  assert.equal(n, 1); assert.equal(r.items['m33:stage-1'].sha, 'a'); assert.equal(r.items['m33:stage-3'].commit, 'c2');
});

test('accepting takes one named difference with a reason, from this very code', () => {
  const r = refs(), last = { code: 'k1', items: { 'm33:stage-2': image('X') }, different: ['m33:stage-2'] }, ok = { why: 'softer core on purpose', code: 'k1', commit: 'c9', date: '2026-12-22' };
  assert.throws(() => acceptItem(r, 'm33:stage-2', last, { ...ok, why: ' ' }), /--why/);
  assert.throws(() => acceptItem(r, 'm33:stage-2', last, { ...ok, code: 'k2' }), /code changed/);
  assert.throws(() => acceptItem(r, 'm33:stage-1', last, ok), /did not differ/);
  assert.throws(() => acceptItem(r, 'm33:stage-2', null, ok), /run the check first/);
  acceptItem(r, 'm33:stage-2', last, ok);
  assert.equal(r.items['m33:stage-2'].sha, 'X');
  assert.deepEqual(r.items['m33:stage-2'].accepted, [{ why: 'softer core on purpose', date: '2026-12-22', commit: 'c9', from: 'b' }]);
});

test('accepting an item that is no longer made removes its reference, on record', () => {
  const r = refs(); acceptItem(r, 'm33:stage-2', { code: 'k', items: {}, different: ['m33:stage-2'] }, { why: 'stage dropped', code: 'k', commit: 'c', date: 'd' });
  assert.equal(r.items['m33:stage-2'], undefined); assert.equal(r.removed[0].id, 'm33:stage-2'); assert.equal(r.removed[0].why, 'stage dropped');
});

test('the fingerprint decides, also when the reference image is gone: the report then says there is no picture', () => {
  const now = { 'stage-1': image('a'), 'stage-2': image('X', { diff: { reason: 'the reference image is missing, so no size and no picture' } }), notes: text('t') };
  const r = judge(refs(), 'm33', { items: now }); assert.equal(r[0].verdict, 'same'); assert.equal(r[1].verdict, 'different'); assert.match(r[1].why, /missing/);
});

test('an answer that is a failure is not taken as a reference unless the case expects it', () => {
  const r = emptyRefs(V), it = { answer: { ...text('t'), failed: true } }; assert.equal(recordItems(r, 'tools:x', it, { commit: 'c' }), 0); assert.equal(recordItems(r, 'tools:x', it, { commit: 'c', mayFail: true }), 1);
});

test('changed versions are named', () => {
  assert.equal(versionNote(refs(), V), null);
  assert.match(versionNote(refs(), { ...V, pixinsight: '1.9.7' }), /pixinsight.*1\.9\.6.*1\.9\.7/i);
});

test('the report names differences and gaps, and calls a case the same only when all of it is', () => {
  const lines = reportLines(judge(refs(), 'm33', { items: { 'stage-1': image('a'), 'stage-2': { ...image('X'), diff: { max: 0.031, share: 0.12, tiny: false } }, notes: text('t') }, notChecked: { 'stage-9': 'needs M33_stars' } })).join('\n');
  assert.match(lines, /m33 .*DIFFERENT/); assert.match(lines, /stage-2.*0\.031.*12/); assert.match(lines, /stage-9.*needs M33_stars/);
  assert.doesNotMatch(lines, /m33 +same/);
  assert.match(reportLines(judge(refs(), 'm33', { items: { 'stage-1': image('a'), 'stage-2': image('b'), notes: text('t') } })).join('\n'), /m33 +3 same/);
});

test('in a replay the report says that later differences follow from the first', () => {
  const r = emptyRefs(V); recordItems(r, 'm33:steps', { 'stage-1': image('a'), 'stage-2': image('b') }, { commit: 'c' });
  assert.match(reportLines(judge(r, 'm33:steps', { items: { 'stage-1': image('x'), 'stage-2': image('y') } })).join('\n'), /stage-1.*\n.*follow from the first/s);
  assert.doesNotMatch(reportLines(judge(r, 'm33:steps', { items: { 'stage-1': image('a'), 'stage-2': image('y') } })).join('\n'), /follow from/);
});
