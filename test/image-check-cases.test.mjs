// Same-image check: the cases, and the proof that no tool is forgotten (scripts/image-check/cases.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { STEPS } from '../scripts/astro-tools.mjs';
import { WIDEFIELD_CASES, REPLAYS, about, TOOL_CASES, MEASURE_CASES, NOT_REPLAYED, FIXTURES, replaySteps, uncovered, allCases, selectCases } from '../scripts/image-check/cases.mjs';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'imgcases-')); test.after(() => fs.rmSync(process.env.HOME, { recursive: true, force: true }));
const { TOOL_CATALOG } = await import('../agents/llm/tools.mjs');
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'image-check', 'cases');

test('every tool of the catalogue is replayed, has a case, or says why not', () => {
  assert.deepEqual(uncovered(Object.keys(TOOL_CATALOG)), [], 'add a case to scripts/image-check/cases.mjs');
  assert.deepEqual(uncovered([...Object.keys(TOOL_CATALOG), 'brand_new_tool']), ['brand_new_tool']);
});

test('no case or excuse is left behind for a tool that is gone', () => {
  const named = [...TOOL_CASES, ...MEASURE_CASES].flatMap(c => [c.tool, ...(c.before || []).map(b => b[0])]).concat(Object.keys(NOT_REPLAYED), REPLAYS.flatMap(r => replaySteps(r.id).map(s => s.tool).filter(Boolean)));
  assert.deepEqual([...new Set(named)].filter(t => !TOOL_CATALOG[t]), []);
});

test('tool cases give the arguments their tool requires, and name fixtures that exist', () => {
  for (const c of [...TOOL_CASES, ...MEASURE_CASES]) {
    const need = TOOL_CATALOG[c.tool].definition.input_schema?.required || [];
    assert.deepEqual(need.filter(k => !(k in c.args)), [], c.id);
    for (const f of Object.values(c.views)) assert.ok(FIXTURES[f], `${c.id}: fixture ${f}`);
  }
});

test('a tool with palettes has a case for each', () => {
  const want = TOOL_CATALOG.sho_combine.definition.input_schema.properties.palette.enum;
  const have = [...TOOL_CASES.filter(c => c.tool === 'sho_combine').map(c => c.args.palette), ...REPLAYS.flatMap(r => replaySteps(r.id)).filter(s => s.tool === 'sho_combine').map(s => s.args.palette)];
  assert.deepEqual(want.filter(p => !have.includes(p)), []);
});

test('every case can say what it covers', () => {
  for (const c of allCases()) assert.ok(about(c).length > 10, c.id);
});

test('case names are unique, and the recorded steps carry no paths of this computer', () => {
  const ids = allCases().map(c => c.id); assert.equal(new Set(ids).size, ids.length);
  for (const f of fs.readdirSync(DIR)) assert.doesNotMatch(fs.readFileSync(path.join(DIR, f), 'utf8'), /\/Users\/|\/Volumes\/|\/home\//, f);
});

test('cases are chosen by group or name; a misspelt name is an error that lists the names', () => {
  assert.equal(selectCases(null).length, allCases().length);
  assert.deepEqual(selectCases('tools:run_abe').map(c => c.id), ['tools:run_abe']);
  assert.equal(selectCases('tools').length, TOOL_CASES.length);
  assert.deepEqual(selectCases('m33').map(c => c.id), ['m33:settings', 'm33:prep', 'm33:steps']);
  assert.deepEqual(selectCases('m33:prep,tools:run_abe').map(c => c.id), ['m33:prep', 'tools:run_abe']);
  assert.throws(() => selectCases('tols'), /tols.*tools/s);
  assert.throws(() => selectCases('tools:run_abee'), /run_abee/);
});

test('the mosaic is checked whole and straight-edged, and every finishing step at least once', () => {
  const steps = WIDEFIELD_CASES.filter(c => c.kind === 'finish'), plans = WIDEFIELD_CASES.filter(c => c.kind === 'mosaic').map(c => c.plan); assert.deepEqual(Object.keys(STEPS).filter(s => !steps.some(c => c.step === s)), []);
  assert.deepEqual(plans.map(p => p.projection).sort(), ['gnomonic', 'plate-carree']); assert.ok(plans.some(p => p.panels.some(x => x.denoise)) && plans.some(p => p.panels.some(x => x.match === 'common'))); assert.ok(steps.some(c => c.args.withStars) && steps.some(c => c.args.clip && c.args.reduce));
  for (const c of WIDEFIELD_CASES) for (const f of Object.values(c.files)) assert.ok(FIXTURES[f], `${c.id}: fixture ${f}`); assert.equal(selectCases('widefield').length, WIDEFIELD_CASES.length);
});

test('colour calibration is checked with the curves of a camera and without', () => {
  assert.deepEqual(TOOL_CASES.filter(c => c.tool === 'run_spcc').map(c => [c.id, !!c.curves]), [['tools:run_spcc', true], ['tools:run_spcc-default', false]]);
});

test('every case has its references, and no reference outlives its case', () => {
  const refs = Object.keys(JSON.parse(fs.readFileSync(path.join(DIR, '..', 'references.json'), 'utf8')).items), ids = allCases().map(c => c.id), of = id => refs.filter(r => r.startsWith(`${id}:`));
  assert.deepEqual(ids.filter(id => !of(id).length), [], 'record it: node scripts/image-check.mjs --record --only <case>');
  assert.deepEqual(refs.filter(r => !ids.some(id => r.startsWith(`${id}:`))), [], 'run the whole check, then --accept <item> --why "..." for each');
});

test('the labelled copy of a finished picture is checked', () => {
  const [c] = selectCases('names'); assert.equal(c.kind, 'names'); for (const f of Object.values(c.files)) assert.ok(FIXTURES[f], f); assert.match(about(c), /names .* on a copy of/);
});
