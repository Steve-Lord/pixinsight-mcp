// What the agents get from agents/llm/tools.mjs, as plain data: every tool in its order, what each agent is offered for each
// kind of data (tools that need another program are left out there), and the names other files import. `node test/tool-list.mjs --write` replaces test/fixtures/tool-list.json,
// which is right only when a tool was added, removed or reworded on purpose.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FIXTURE = fileURLToPath(new URL('./fixtures/tool-list.json', import.meta.url));
const sha = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const DATA = {
  'nothing known': null,
  'galaxy, colour': { target: { classification: 'galaxy_spiral' }, dataDescription: { workflow: 'RGB', channels: { L: false, Ha: false } }, processingProfile: {} },
  'galaxy, masked finish': { target: { classification: 'galaxy_spiral' }, dataDescription: { workflow: 'RGB', channels: { L: false, Ha: false } }, processingProfile: { stretch: { method: 'ghs2' } } },
  'galaxy, tournament': { target: { classification: 'galaxy_spiral' }, dataDescription: { workflow: 'RGB', channels: { L: false, Ha: false } }, processingProfile: {}, decisionMode: 'tournament', tournament: { recipes: ['ghs3'] } },
  'galaxy, L and Ha': { target: { classification: 'galaxy_spiral' }, dataDescription: { workflow: 'HaLRGB', channels: { L: true, Ha: true } }, processingProfile: {} },
  'nebula, colour': { target: { classification: 'emission_nebula' }, dataDescription: { workflow: 'RGB', channels: { L: false, Ha: false } }, processingProfile: {} },
  'nebula, HOO starless': { target: { classification: 'emission_nebula' }, dataDescription: { workflow: 'HOO', narrowband: true, starless: true, channels: { L: false, Ha: true, O: true } }, processingProfile: {} },
  'nebula, SHO': { target: { classification: 'emission_nebula' }, dataDescription: { workflow: 'SHO', narrowband: true, channels: { L: false, Ha: true, O: true, S: true } }, processingProfile: {} },
  'dust field': { target: { classification: 'reflection_nebula' }, dataDescription: { workflow: 'LRGB', channels: { L: true, Ha: false } }, processingProfile: { ifn: {} } },
  'a steer': { target: { classification: 'galaxy_spiral' }, dataDescription: { workflow: 'RGB', channels: { L: false, Ha: false } }, processingProfile: {}, steer: true, warmStart: { baseRun: 'run_x' } },
};

export function toolList(tools) {
  const agents = Object.keys(tools.AGENT_TOOL_CATEGORIES), offered = {};
  for (const a of agents) for (const [d, brief] of Object.entries(DATA)) offered[`${a} | ${d}`] = tools.buildToolSet(a, [], { brief: brief && structuredClone(brief) }).definitions.map(x => x.name).filter(n => !tools.TOOL_CATALOG[n].available).join(' ');
  return {
    tools: Object.entries(tools.TOOL_CATALOG).map(([key, { definition, handler, available, ...flags }]) => `${key} ${JSON.stringify(flags)} ${typeof handler}${available ? ', only where it is installed' : ''} ${definition.name === key ? '' : definition.name}${definition.description.length} chars ${sha(definition)}`),
    offered, exports: Object.keys(tools).sort(),
  };
}

if (process.argv[2] === '--write') fs.writeFileSync(FIXTURE, `${JSON.stringify(toolList(await import('../agents/llm/tools.mjs')), null, 1)}\n`);
