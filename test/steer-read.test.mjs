// Reading the user's steering words (spec 2026-12-11-steering-design "Reading the words")
import test from 'node:test';
import assert from 'node:assert';
import { readSteer, buildReadPrompt } from '../agents/llm/steer-read.mjs';

const set = { target: 'IC1396', classification: 'emission_nebula', candidates: [
  { label: 'A', how: 'agent finish (mas)', status: 'live' },
  { label: 'R-ghs3', how: "prep's quick finish (ghs3)", status: 'live' },
  { label: 'C', how: 'gone', status: 'discarded' },
] };
const judgeSays = (text, calls = []) => async (prompt, rubric, opts) => { calls.push({ prompt, rubric, opts }); return text; };

test('the prompt lists every live label and every adjustment with its range', () => {
  const p = buildReadPrompt({ words: 'more orange', from: ['A'], set });
  for (const s of ['A: agent finish (mas)', "R-ghs3: prep's quick finish (ghs3)", 'hue', '-20', '20', 'stars', '0.3', '1.5', 'detail_colour', 'more orange', 'from A']) assert.ok(p.includes(s), s);
  assert.ok(!p.includes('C: gone'));
});

test('adjust route: clamps and summarises', async () => {
  const calls = [];
  const r = await readSteer({ words: 'slightly more orange, shrink the stars a bit', from: ['A'], set,
    judge: judgeSays('{"route":"adjust","adjustments":[{"name":"hue","degrees":8},{"name":"stars","strength":0.7}],"reason":"colour and stars"}', calls) });
  assert.equal(r.route, 'adjust');
  assert.equal(r.summary, 'hue +8° towards orange, stars at 70%');
  assert.equal(calls[0].opts.model, 'haiku');
  const big = await readSteer({ words: 'way more orange', from: ['A'], set, judge: judgeSays('{"route":"adjust","adjustments":[{"name":"hue","degrees":90}]}') });
  assert.equal(big.adjustments[0].degrees, 20);
});

test('agent route keeps the reason', async () => {
  const r = await readSteer({ words: 'bring back the faint cloud', from: ['A'], set, judge: judgeSays('{"route":"agent","adjustments":[],"reason":"needs masked local work"}') });
  assert.equal(r.route, 'agent'); assert.equal(r.reason, 'needs masked local work'); assert.match(r.summary, /agent: needs masked local work/);
});

test('nonsense answer -> could not read', async () => {
  await assert.rejects(readSteer({ words: 'x', from: ['A'], set, judge: judgeSays('I am not sure what you mean.') }), /could not read/);
  await assert.rejects(readSteer({ words: 'x', from: ['A'], set, judge: judgeSays(null) }), /could not read: no answer/);
  await assert.rejects(readSteer({ words: 'x', from: ['A'], set, judge: judgeSays('{"route":"adjust","adjustments":[{"name":"zoom"}]}') }), /could not read: nothing usable \(dropped zoom\)/);
});

test('JSON inside prose is found', async () => {
  const r = await readSteer({ words: 'detail of ghs3 with A colour', from: ['R-ghs3', 'A'], set,
    judge: judgeSays('Sure. Here it is:\n```json\n{"route":"adjust","adjustments":[{"name":"detail_colour","detail":"R-ghs3","colour":"A"}],"reason":"r"}\n```\nDone.') });
  assert.equal(r.summary, 'detail from R-ghs3, smoothed colour and sky level from A');
});
