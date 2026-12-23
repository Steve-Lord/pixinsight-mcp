#!/usr/bin/env node
// Same-image check, rehearsal: plays the `claude` program for a real giga-run, so a whole run can be repeated without a
// model. A judge gets the verdict the recorded run gave for the pair; an agent makes the recorded tool calls through the
// real tool server. Everything it was asked is noted. Environment: PIX_STANDIN (recording), PIX_STANDIN_NOTES (JSON lines).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const after = (args, name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const reply = o => ({ code: 0, text: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, usage: {}, modelUsage: {}, ...o }) });

/** Which candidate a picture shows, from its file name. */
function candidate(file) {
  const n = path.basename(file).replace(/\.jpe?g$/i, ''), f = n.match(/_finalist_([A-Z]+)_full$/);
  return f ? f[1] : /^(baseline|picture_b)(_|$)/.test(n) ? 'baseline' : n.replace(/^cand_/, '');
}

/** The two candidates a judge is shown (overview and crop of each), or null when it is asked something else. */
export function pairFromPrompt(text) {
  const files = String(text).split('\n').filter(l => /^- .*\.jpe?g$/i.test(l)).map(l => l.slice(2));
  return files.length >= 4 ? { a: candidate(files[0]), b: candidate(files[2]) } : null;
}

function verdict({ a, b }, verdicts = []) {
  const v = verdicts.find(x => (x.a === a && x.b === b) || (x.a === b && x.b === a)), winner = !v ? 'tie' : v.winner === a ? 'A' : v.winner === b ? 'B' : 'tie';
  return { known: !!v, answer: { winner, confidence: v?.confidence || 'low', reasons: [v ? 'as recorded' : 'no recorded verdict'], flaws: { A: [], B: [] } } };
}

/** The tool server of a run, as the real program starts it. */
async function connectServer({ command, args }) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const c = new Client({ name: 'stand-in', version: '1.0.0' }, { capabilities: {} }); await c.connect(new StdioClientTransport({ command, args, env: { ...process.env }, stderr: 'inherit' }));
  return {
    tools: async () => (await c.listTools()).tools, close: () => c.close(),
    call: async (name, input) => (await c.callTool({ name, arguments: input }, undefined, { timeout: 15 * 60_000 })).content.map(p => p.text ?? `[${p.type}]`).join('\n'),
  };
}

/** One start of the program: { text (its output), code }. */
export async function standInAnswer({ args, script, note, connect = connectServer }) {
  if (args.includes('--help')) return { code: 0, text: '--append-system-prompt-file <file>' };
  const first = after(args, '-p') || '', file = after(args, '--append-system-prompt-file'), system = file ? fs.readFileSync(file, 'utf8') : after(args, '--append-system-prompt'), mcp = after(args, '--mcp-config');
  if (!mcp) {
    const pair = pairFromPrompt(first); if (!pair) { note({ unknown: `a question that is no comparison: ${first.slice(0, 300)}` }); return { code: 1, text: '' }; }
    const { known, answer } = verdict(pair, script.verdicts); note({ judge: `${pair.a} | ${pair.b}`, known, model: after(args, '--model'), system, first }); return reply({ result: JSON.stringify(answer), num_turns: 1 });
  }
  const server = JSON.parse(mcp.trim().startsWith('{') ? mcp : fs.readFileSync(mcp, 'utf8')).mcpServers.pixinsight, agent = server.args[1], calls = script.agents?.[agent];
  if (!calls) { note({ unknown: `an agent nobody recorded: ${agent}` }); return { code: 1, text: '' }; }
  const left = [], named = new Map(); for (let i = 0; i < args.length; i++) { if (['-p', '--append-system-prompt', '--append-system-prompt-file', '--allowedTools', '--mcp-config'].includes(args[i])) i++; else left.push(args[i]); }
  const s = await connect(server);
  try {
    note({ agent, system, first, allowed: after(args, '--allowedTools'), args: left, server: server.args.slice(4), tools: await s.tools() });
    for (const c of calls) {
      const input = Object.fromEntries(Object.entries(c.args || {}).map(([k, v]) => [k, named.get(v) ?? v])), answer = await s.call(c.tool, input);
      if (c.was) named.set(c.was, (answer.match(/variant_id="(variant_\d+)"/) || [])[1]); note({ tool: c.tool, answer });
    }
  } finally { await s.close(); }
  return reply({ result: script.says?.[agent] || 'done', num_turns: calls.length, session_id: after(args, '--session-id') });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const note = n => fs.appendFileSync(process.env.PIX_STANDIN_NOTES, `${JSON.stringify(n)}\n`), args = process.argv.slice(2);
  const r = await standInAnswer({ args, script: args.includes('--help') ? {} : JSON.parse(fs.readFileSync(process.env.PIX_STANDIN, 'utf8')), note });
  process.stdout.write(`${r.text}\n`, () => process.exit(r.code));
}
