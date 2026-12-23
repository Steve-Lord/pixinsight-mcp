// The text of the agents' tools, all files joined: for tests that check how something is written.
import fs from 'node:fs';
const dir = new URL('../agents/llm/tools/', import.meta.url);
export const toolSource = () => [new URL('../tools.mjs', dir), ...fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).sort().map(f => new URL(f, dir))].map(f => fs.readFileSync(f, 'utf8')).join('\n');
