// The text of the agents' tools, and of the main process, all files joined: for tests that check how something is written.
import fs from 'node:fs';
const joined = (main, parts) => {
  const dir = new URL(`../agents/llm/${parts}/`, import.meta.url), files = fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).sort().map(f => new URL(f, dir));
  return [new URL(`../${main}`, dir), ...files].map(f => fs.readFileSync(f, 'utf8')).join('\n');
};
export const toolSource = () => joined('tools.mjs', 'tools'), runSource = () => joined('giga-run.mjs', 'run');
