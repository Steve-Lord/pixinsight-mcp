#!/usr/bin/env node
// What finished pictures measure (agents/ops/finish-measure.mjs): the goals in agents/llm/finish-goals.mjs were read this way, and a
// trial is judged with it. Starless pictures, or --stars <folder>: takes the stars off first and keeps the layers there.
//   node scripts/finish-levels.mjs [--stars <folder>] [--json] <picture.xisf|png> ...
import fs from 'node:fs';
import path from 'node:path';
import { readPicture } from '../agents/ops/finish-field.mjs';
import { measureFinish } from '../agents/ops/finish-measure.mjs';
import { starSplit } from '../agents/ops/finish-tools.mjs';
import { withPixInsight } from '../agents/ops/pi-own.mjs';

const args = process.argv.slice(2), take = (k) => { const i = args.indexOf(k); return i < 0 ? null : args.splice(i, 2)[1]; }, folder = take('--stars'), json = args.includes('--json'), files = args.filter(a => a !== '--json');
if (!files.length) { console.error('usage: finish-levels.mjs [--stars <folder>] [--json] <picture> ...'); process.exit(2); }
const name = f => path.basename(f).replace(/\.[^.]+$/, ''), layers = f => path.join(folder, name(f)), starless = f => (folder ? path.join(layers(f), 'starless.xisf') : f), todo = folder ? files.filter(f => !fs.existsSync(starless(f))) : [];
/** A 16-bit PNG as 32-bit XISF, which is what the program reads. */
const asFloat = async (ctx, from, to) => { const r = await ctx.pjsr(`var w = ImageWindow.open(${JSON.stringify(from)})[0]; w.setSampleFormat(32, true); var p = ${JSON.stringify(to)}; if (File.exists(p)) File.remove(p); w.saveAs(p, false, false, false, false); w.forceClose(); 'ok';`); if (r.status === 'error') throw new Error(r.error?.message); return to; };
if (todo.length) await withPixInsight(async ctx => { for (const f of todo) { console.error(`stars off ${name(f)}`); fs.mkdirSync(layers(f), { recursive: true }); await starSplit(ctx, { input: await asFloat(ctx, path.resolve(f), path.join(path.resolve(layers(f)), 'picture.xisf')), outDir: path.resolve(layers(f)) }); } }, { log: m => console.error(m) });
const all = files.map(f => ({ name: name(f), ...measureFinish(readPicture(starless(f))) }));
if (json) console.log(JSON.stringify(all, null, 1));
else {
  const n = (v, d = 3) => (v == null ? '-' : v.toFixed(d)).padStart(7), c = o => (o ? `${n(o.strength, 2)}${n(o.hue, 1)}` : `${n(null)}${n(null)}`);
  console.log(`${''.padEnd(28)}    sky   tint   dark  faint middle bright brtest  grain  gr.obj | hydrogen: strength hue share |   red  hue |  teal  hue`);
  for (const m of all) console.log(`${m.name.slice(0, 28).padEnd(28)}${n(m.sky)}${n(m.tint, 4)}${n(m.dark, 2)}${n(m.faint)}${n(m.middle)}${n(m.bright)}${n(m.brightest)}${n(m.grain, 4)}${n(m.objectGrain, 4)} |${c(m.hydrogen)}${n(m.hydrogen?.share, 2)} |${c(m.red)} |${c(m.teal)}`);
}
