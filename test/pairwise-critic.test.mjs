// Side-by-side critic: rubric, verdict parsing, swapped-order combination, order-independent cache, never throws.
// The judge is injected: no `claude` subprocess runs in these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCompareRubric, parsePairVerdict, combineSwapped, pairCacheKey, compareCandidates, createRunComparator, PAIR_RUBRIC_VERSION } from '../agents/llm/pairwise-critic.mjs';
import { compareAesthetic, spawnJudgeText } from '../agents/llm/aesthetic-critic.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pair-'));
const readJsonl = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

function candidates(dir) {
  const mk = (id, bytes) => {
    const overview = path.join(dir, `${id}.jpg`), crop = path.join(dir, `${id}_crop.jpg`);
    fs.writeFileSync(overview, `${bytes}-overview`); fs.writeFileSync(crop, `${bytes}-crop`);
    return { id, overview, crop, rect: { x0: 0, y0: 0, size: 8 } };
  };
  return { X: mk('ghs3', 'xx'), Y: mk('seti', 'yy') };
}
const listedFiles = (prompt) => [...prompt.matchAll(/^- (\/.+)$/gm)].map(m => m[1]);

test('exports: version and the spec name compareAesthetic', () => {
  assert.equal(PAIR_RUBRIC_VERSION, 1);
  assert.equal(compareAesthetic, compareCandidates);
  assert.equal(typeof spawnJudgeText, 'function');
});

test('rubric: taste replaces owner-taste lines; deliverable lines kept', () => {
  const r = buildCompareRubric({ taste: 'Vivid, high contrast.', exampleNotes: ['M33 (galaxy_spiral): chose B over A: too soft'], context: { classification: 'galaxy_spiral', starless: false, referenceNotes: 'keep it muted', colorSaturation: 'muted' } });
  assert.match(r, /Vivid, high contrast\./); assert.match(r, /chose B over A/);
  assert.doesNotMatch(r, /photographic restraint|muted saturation is CORRECT|keep it muted|Intended colour saturation/);
  assert.match(r, /Classification: galaxy_spiral/);
  assert.match(r, /"winner"/); assert.match(r, /"confidence"/);
  assert.match(r, /the chosen version/);   // reasons stay readable after the two orders are merged
  assert.match(buildCompareRubric({ context: { starless: true } }), /STARLESS/);
  assert.match(buildCompareRubric({ context: { narrowband: true, palette: 'HOO' } }), /False-colour HOO/);
  assert.doesNotMatch(buildCompareRubric({ context: { classification: 'reflection_nebula' } }), /Brown dust must be present/);
  assert.match(buildCompareRubric({}), /no examples/i);
  assert.match(buildCompareRubric({ exampleImages: ['/t/a.jpg'] }), /approved/);
});

test('parsePairVerdict accepts fenced JSON, rejects junk', () => {
  assert.deepEqual(parsePairVerdict('```json\n{"winner":"B","confidence":"high","reasons":["A sky crushed"],"flaws":{"A":["dark moat"],"B":[]}}\n```'),
    { winner: 'B', confidence: 'high', reasons: ['A sky crushed'], flaws: { A: ['dark moat'], B: [] } });
  assert.deepEqual(parsePairVerdict('{"winner":"tie","confidence":"low"}'), { winner: 'tie', confidence: 'low', reasons: [], flaws: { A: [], B: [] } });
  assert.equal(parsePairVerdict('I prefer B'), null);
  assert.equal(parsePairVerdict('{"winner":"C","confidence":"high"}'), null);
  assert.equal(parsePairVerdict('{"winner":"A","confidence":"sure"}'), null);
  assert.equal(parsePairVerdict(null), null);
});

test('swapped orders: agreement keeps the winner, disagreement is a tie', () => {
  const v = (winner, confidence = 'high') => ({ winner, confidence, reasons: [winner], flaws: { A: ['a'], B: ['b'] } });
  assert.equal(combineSwapped(v('A'), v('B')).winner, 'A');            // X won both times
  assert.equal(combineSwapped(v('B'), v('A')).winner, 'B');            // Y won both times
  assert.equal(combineSwapped(v('A', 'high'), v('B', 'medium')).confidence, 'medium');
  const t = combineSwapped(v('A'), v('A'));                              // X then Y won: disagreement
  assert.equal(t.winner, 'tie'); assert.equal(t.agreed, false); assert.equal(t.confidence, 'low');
  const both = combineSwapped(v('tie', 'medium'), v('tie', 'low'));
  assert.equal(both.winner, 'tie'); assert.equal(both.agreed, true);
  assert.deepEqual(combineSwapped(v('A'), v('B')).flaws, { A: ['a', 'b'], B: ['b', 'a'] }); // flaws merged per candidate
});

test('cache key is order independent and model sensitive', () => {
  assert.equal(pairCacheKey('h1', 'h2', 'r', 'opus'), pairCacheKey('h2', 'h1', 'r', 'opus'));
  assert.notEqual(pairCacheKey('h1', 'h2', 'r', 'opus'), pairCacheKey('h1', 'h2', 'r', 'sonnet'));
  assert.notEqual(pairCacheKey('h1', 'h2', 'r', 'opus'), pairCacheKey('h1', 'h2', 'r2', 'opus'));
  assert.match(pairCacheKey('h1', 'h2', 'r', 'opus'), /^[0-9a-f]{16}$/);
});

test('compareCandidates runs the judge twice (swapped), caches, logs comparisons', async () => {
  const baseDir = tmp();
  const { X, Y } = candidates(baseDir);
  const calls = [];
  const judge = async (prompt, rubric, o) => {
    const files = listedFiles(prompt);
    calls.push(files);
    assert.equal(rubric, 'R'); assert.equal(o.model, 'opus');
    // X ("ghs3") wins whichever side it is on
    return JSON.stringify({ winner: files[0] === X.overview ? 'A' : 'B', confidence: 'high', reasons: ['X disc brighter'], flaws: { A: [], B: ['flat'] } });
  };
  const r1 = await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge, label: 'recipe_ghs3_seti' });
  assert.equal(r1.winner, 'ghs3'); assert.equal(r1.confidence, 'high'); assert.equal(r1.agreed, true); assert.equal(r1.cached, false);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].slice(0, 4), [X.overview, X.crop, Y.overview, Y.crop]);
  assert.deepEqual(calls[1].slice(0, 4), [Y.overview, Y.crop, X.overview, X.crop]);
  assert.deepEqual(Object.keys(r1.flaws).sort(), ['ghs3', 'seti']);
  const r2 = await compareCandidates(Y, X, { baseDir, model: 'opus', rubricText: 'R', judge });
  assert.equal(r2.cached, true); assert.equal(r2.winner, 'ghs3'); assert.equal(calls.length, 2);
  const log = readJsonl(path.join(baseDir, 'critiques', 'comparisons.jsonl'));
  assert.equal(log.length, 2);
  assert.equal(log[0].label, 'recipe_ghs3_seti'); assert.equal(log[0].winner, 'ghs3'); assert.equal(log[0].model, 'opus');
});

test('example images are listed after the candidates and change the cache key', async () => {
  const baseDir = tmp();
  const { X, Y } = candidates(baseDir);
  const calls = [];
  const judge = async (prompt) => { calls.push(listedFiles(prompt)); return '{"winner":"tie","confidence":"low"}'; };
  await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge, exampleImages: ['/t/approved1.jpg'] });
  assert.deepEqual(calls[0].slice(4), ['/t/approved1.jpg']);
  await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge });
  assert.equal(calls.length, 4);   // different examples: judged again
});

test('judge returns null: low-confidence tie with error, never throws, not cached', async () => {
  const baseDir = tmp();
  const { X, Y } = candidates(baseDir);
  const r = await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge: async () => null });
  assert.equal(r.winner, 'tie'); assert.equal(r.confidence, 'low'); assert.ok(r.error);
  let n = 0;
  const r2 = await compareCandidates(X, Y, { baseDir, model: 'opus', rubricText: 'R', judge: async () => { n++; throw new Error('rate limited'); } });
  assert.equal(r2.winner, 'tie'); assert.match(r2.error, /rate limited/); assert.equal(n, 1);   // a throwing judge is not called again
  const missing = await compareCandidates({ ...X, crop: path.join(baseDir, 'nope.jpg') }, Y, { baseDir, model: 'opus', rubricText: 'R', judge: async () => { throw new Error('must not run'); } });
  assert.equal(missing.winner, 'tie'); assert.ok(missing.error);
});

test('createRunComparator: taste, examples and model from the brief', async () => {
  const baseDir = tmp(), prefsDir = tmp();
  fs.writeFileSync(path.join(prefsDir, 'taste.md'), 'Vivid and high contrast.');
  fs.mkdirSync(path.join(prefsDir, 'thumbs'));
  fs.writeFileSync(path.join(prefsDir, 'thumbs', 'M33_aaaa.jpg'), 'jpg');
  const registry = [{ id: 'M33_aaaa', path: '/a/M33_aaaa.xisf', target: 'M33', classification: 'galaxy_spiral', verdict: 'approved' }];
  const brief = { target: { classification: 'galaxy_spiral' }, dataDescription: {}, models: { critic: 'sonnet' } };
  const seen = [];
  const judge = async (prompt, rubric, o) => { seen.push({ prompt, rubric, model: o.model }); return '{"winner":"A","confidence":"medium"}'; };
  const compare = createRunComparator(brief, { baseDir, prefsDir, registry, judge, log: () => {} });
  const { X, Y } = candidates(baseDir);
  const v = await compare(X, Y, { label: 'finish' });
  assert.equal(v.winner, 'tie');   // A both times = disagreement after the swap
  assert.equal(seen[0].model, 'sonnet');
  assert.match(seen[0].rubric, /Vivid and high contrast\./);
  assert.ok(listedFiles(seen[0].prompt).includes(path.join(prefsDir, 'thumbs', 'M33_aaaa.jpg')));
});

test('parsePairVerdict tolerates prose and fences around the JSON, braces in the prose, and "Image A" winners', () => {
  const j = { winner: 'B', confidence: 'medium', reasons: ['r'], flaws: { A: [], B: [] } };
  assert.equal(parsePairVerdict('Looking at {both} images.\n```json\n' + JSON.stringify(j) + '\n```\nDone {ok}.').winner, 'B');
  assert.equal(parsePairVerdict(JSON.stringify({ ...j, winner: 'Image A' })).winner, 'A');
  assert.equal(parsePairVerdict(JSON.stringify({ ...j, winner: 'A.' })).winner, 'A');
  assert.equal(parsePairVerdict(JSON.stringify({ ...j, confidence: 'Medium-high' })).confidence, 'medium');
  assert.equal(parsePairVerdict(JSON.stringify({ ...j, winner: 'both' })), null);
});

test('an unreadable judge answer is saved for diagnosis', async () => {
  const baseDir = tmp(), img = path.join(baseDir, 'a.jpg'), img2 = path.join(baseDir, 'b.jpg');
  fs.writeFileSync(img, 'x'); fs.writeFileSync(img2, 'y');
  const X = { id: 'seti', overview: img, crop: img }, Y = { id: 'mas', overview: img2, crop: img2 };
  let n = 0;
  const judge = async () => (++n === 1 ? 'I cannot decide.' : null);
  const v = await compareCandidates(X, Y, { baseDir, rubricText: 'r', exampleImages: [], judge, label: 'recipe_seti_mas' });
  assert.match(v.error, /no parseable verdict/);
  const dir = path.join(baseDir, 'critiques', 'unparsed');
  assert.equal(fs.readFileSync(path.join(dir, 'recipe_seti_mas-1.txt'), 'utf8'), 'I cannot decide.');
  assert.match(fs.readFileSync(path.join(dir, 'recipe_seti_mas-2.txt'), 'utf8'), /no text/);
});
