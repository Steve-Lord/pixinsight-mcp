// "Looks stretched" (agents/ops/stats.mjs): a Seestar master is linear although its sky lies at 0.03-0.05, because the sky
// scatters by less than 2 % of its level. The linear-only tools refused such masters until 2026-12-22.
import test from 'node:test';
import assert from 'node:assert/strict';
import { looksStretched } from '../agents/ops/stats.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';

test('sky level and its scatter together tell linear from stretched', () => {
  assert.equal(looksStretched({ median: 0.034, mad: 0.00017 }), false, 'Seestar master, linear');
  assert.equal(looksStretched({ median: 0.385, mad: 0.0206 }), true, 'the flattest stretched picture measured');
  assert.equal(looksStretched({ median: 0.0136, mad: 0.005 }), false, 'a dark picture is never called stretched');
  assert.equal(looksStretched({ median: 0.2, mad: 0 }), true); assert.equal(looksStretched({ median: 0.2 }), true); assert.equal(looksStretched({ median: 0.001 }), false); assert.equal(looksStretched({}), false);
});

const refusal = async (tool, median, mad) => {
  const ctx = { pjsr: async (code) => { if (/img\.median\(\)/.test(code)) return { status: 'ok', outputs: { consoleOutput: JSON.stringify({ median, mad, min: 0, max: 1 }) } }; throw new Error('went on to work'); }, listImages: async () => [], log: () => {} };
  try { return String((await TOOL_CATALOG[tool].handler(ctx, null, {}, { view_id: 'W' })).text); } catch (e) { return e.message; }
};
for (const tool of ['subtract_sky_plane', 'run_graxpert_bge']) test(`${tool} takes a Seestar master and refuses a stretched picture`, async () => {
  assert.doesNotMatch(await refusal(tool, 0.034, 0.00017), /looks stretched/); assert.match(await refusal(tool, 0.235, 0.02), /REFUSED.*looks stretched/);
});
