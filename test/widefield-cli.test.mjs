import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, widefieldOptions, finishOptions } from '../scripts/astro-tools.mjs';
import { finishStep, readPicture, starColour, lift, screen } from '../agents/ops/finish-field.mjs';
import { readXisf, writeXisf } from '../agents/ops/mosaic.mjs';

const TOOL = new URL('../scripts/astro-tools.mjs', import.meta.url).pathname, args = s => parseArgs(s.split(' ')), near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const W = 160, H = 130, N = W * H, STARS = []; for (let y = 12; y < H - 8; y += 21) for (let x = 11; x < W - 8; x += 19) STARS.push([x + (y % 5), y + (x % 3), 0.4 + 0.5 * (((x * 7 + y * 13) % 10) / 10)]);
const layer = f => [0, 1, 2].map(c => Float32Array.from({ length: N }, (_, k) => f(k % W, Math.floor(k / W), c))), glow = (x, y) => STARS.reduce((s, [a, b, v]) => s + v * Math.exp(-((x - a) ** 2 + (y - b) ** 2) / 1.6), 0);
/** A folder with a picture, its layers and its linear master; a stand-in split that hands out those layers, and a stand-in blur. */
function bench() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steps-')), at = n => path.join(dir, n), calls = [];
  const starless = layer((x, y, c) => 0.12 + 0.05 * x / W + [0.02, 0.01, 0][c]), stars = layer((x, y) => Math.min(0.95, glow(x, y))), linear = layer((x, y, c) => 0.002 + 0.0001 * ((x * 31 + y * 17) % 7) / 7 + 0.03 * [1.3, 1, 0.7][c] * glow(x, y));
  const put = (n, ch) => { writeXisf(at(n), W, H, 3, ch); return at(n); }; put('starless.xisf', starless); put('stars.xisf', stars); put('linear.xisf', linear); put('final.xisf', screen({ W, H, ch: starless }, { W, H, ch: stars }));
  const deps = { log: () => {}, session: async (fn) => { calls.push('session'); return fn({}); }, split: async (_c, { input, outDir }) => { calls.push(`split ${path.basename(input)}`); fs.mkdirSync(outDir, { recursive: true }); for (const n of ['starless', 'stars']) fs.copyFileSync(at(`${n}.xisf`), path.join(outDir, `${n}.xisf`)); }, blurred: async (_c, i, o, sigma) => { calls.push(`blur ${sigma}`); fs.copyFileSync(i, o); } };
  const run = (cmd, line) => finishStep(cmd, finishOptions(cmd, args(`${cmd} ${line.replace(/@/g, dir + '/')}`)), deps); return { dir, at, calls, run, starless, stars, linear, opt: (cmd, line) => finishOptions(cmd, args(`${cmd} ${line.replace(/@/g, dir + '/')}`)) };
}

// ---------- options ----------
test('widefield options: one of build, draft and finish; --with-stars only with --finish', () => {
  assert.deepEqual(widefieldOptions(args('widefield --plan /a/p.json')), { mode: 'build', plan: '/a/p.json', picture: null, withStars: false, force: false }); assert.equal(widefieldOptions(args('widefield --plan /a/p.json --draft')).mode, 'draft');
  const f = widefieldOptions(args('widefield --plan /a/p.json --finish /a/f.xisf --with-stars --force')); assert.deepEqual([f.mode, f.picture, f.withStars, f.force], ['finish', '/a/f.xisf', true, true]);
  assert.throws(() => widefieldOptions(args('widefield --draft')), /--plan is required/); assert.throws(() => widefieldOptions(args('widefield --plan /a/p.json --finish')), /--finish needs/); assert.throws(() => widefieldOptions(args('widefield --plan /a/p.json --draft --finish /f.xisf')), /either --draft or --finish/);
  assert.throws(() => widefieldOptions(args('widefield --plan /a/p.json --with-stars')), /--with-stars belongs to --finish/); assert.throws(() => widefieldOptions(args('widefield --plan /a/p.json --projection gnomonic')), /--projection is not an option of widefield/);
});

test('step options: defaults, misspelled flags and numbers that are none', () => {
  const b = bench(); assert.equal(b.opt('star-colour', '--in @final.xisf --linear @linear.xisf --out @o').strength, 1.5); assert.deepEqual([b.opt('green-cast', '--in @final.xisf --out @o')].map(o => [o.amount, o.sigma]), [[0.8, 16]]);
  assert.throws(() => b.opt('lift', '--in @final.xisf --out @o --with-star'), /--with-star is not an option of lift/); assert.throws(() => b.opt('lift', '--in @final.xisf --out @o --target bright'), /--target must be a number/); assert.throws(() => b.opt('lift', '--in @final.xisf --out @o'), /--target or --midtone/);
  assert.throws(() => b.opt('lift', '--in @final.xisf --out @o --target 0.2 --midtone 0.4'), /not both/); assert.throws(() => b.opt('lift', '--starless @starless.xisf --out @o --target 0.2'), /--starless and --stars/); assert.throws(() => b.opt('star-colour', '--in @final.xisf --out @o'), /--linear is required/); assert.throws(() => b.opt('outline', '--in @final.xisf --out @o'), /--coverage is required/);
  assert.throws(() => b.opt('sky-fit', '--in @gone.xisf --out @o'), /file not found.*gone/);
});

test('an existing result needs --force; an input is never the output, --force or not', () => {
  const b = bench(); fs.writeFileSync(b.at('o.png'), 'x'); assert.throws(() => b.opt('sky-fit', '--in @final.xisf --out @o'), /o\.png exists.*--force/); assert.equal(b.opt('sky-fit', '--in @final.xisf --out @o.xisf --force').out, b.at('o.xisf'));
  for (const [cmd, line] of [['sky-fit', '--in @final.xisf --out @final'], ['star-colour', '--in @final.xisf --linear @linear.xisf --out @linear.xisf'], ['lift', '--starless @starless.xisf --stars @stars.xisf --target 0.2 --out @stars'], ['outline', '--in @final.xisf --coverage @linear.xisf --out @linear']]) assert.throws(() => b.opt(cmd, `${line} --force`), /is an input/);
});

// ---------- steps ----------
test('star-colour: splits, colours the stars, puts them back; the split is kept for the next try', async () => {
  const b = bench(), r = await b.run('star-colour', '--in @final.xisf --linear @linear.xisf --out @c'), want = screen({ W, H, ch: b.starless }, { W, H, ch: starColour({ W, H, ch: b.linear }, { W, H, ch: b.stars }).ch }); assert.deepEqual(readPicture(b.at('c.xisf')).ch, want); assert.ok(fs.existsSync(b.at('c.png'))); assert.ok(r.starPixels > 0); assert.match(r.warning, /1,?000/);
  await b.run('star-colour', '--in @final.xisf --linear @linear.xisf --out @c --strength 2 --force'); assert.deepEqual(b.calls, ['session', 'split final.xisf']);
  fs.copyFileSync(b.at('starless.xisf'), b.at('other.xisf')); await b.run('star-colour', '--in @other.xisf --linear @linear.xisf --out @c --force'); assert.equal(b.calls.at(-1), 'split other.xisf', 'another picture under the same output name is split again');
});

test('layers this command did not split are never replaced; a split that broke off is done again', async () => {
  const b = bench(); fs.mkdirSync(b.at('s_layers')); fs.writeFileSync(b.at('s_layers/starless.xisf'), 'mine'); await assert.rejects(b.run('lift', '--in @final.xisf --target 0.25 --out @s'), /s_layers.*--starless/); assert.equal(fs.readFileSync(b.at('s_layers/starless.xisf'), 'utf8'), 'mine'); assert.deepEqual(b.calls, []);
  const o = finishOptions('lift', args(`lift --in ${b.at('final.xisf')} --target 0.25 --out ${b.at('t')}`)), deps = { session: async fn => fn({}), split: async (_c, { outDir }) => { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, 'starless.xisf'), 'half'); throw new Error('stopped'); } };
  await assert.rejects(finishStep('lift', o, deps), /stopped/); await b.run('lift', '--in @final.xisf --target 0.25 --out @t'); assert.deepEqual(b.calls, ['session', 'split final.xisf']);
});

test('lift: only the starless layer by default, everything with --with-stars; given layers need no PixInsight', async () => {
  const b = bench(); await b.run('lift', '--starless @starless.xisf --stars @stars.xisf --target 0.25 --out @a'); assert.deepEqual(b.calls, []); const l = lift({ W, H, ch: b.starless }, { target: 0.25 }); assert.deepEqual(readPicture(b.at('a.xisf')).ch, screen({ W, H, ch: l.ch }, { W, H, ch: b.stars }));
  await b.run('lift', '--in @final.xisf --with-stars --midtone 0.387 --out @w'); assert.deepEqual(b.calls, []); assert.deepEqual(readPicture(b.at('w.xisf')).ch, lift(readPicture(b.at('final.xisf')), { midtone: 0.387 }).ch);
  await b.run('lift', '--in @final.xisf --target 0.25 --out @s'); assert.deepEqual(b.calls, ['session', 'split final.xisf']); assert.deepEqual(readPicture(b.at('s.xisf')).ch, readPicture(b.at('a.xisf')).ch);
});

test('white-cores: without --from the master\'s brightest levels are named and nothing is written', async () => {
  const b = bench(); await assert.rejects(b.run('white-cores', '--in @final.xisf --linear @linear.xisf --out @k'), e => /--from and --span/.test(e.message) && /0\.0\d+/.test(e.message)); assert.ok(!fs.existsSync(b.at('k.xisf'))); assert.deepEqual(b.calls, []);
  await b.run('white-cores', '--in @final.xisf --linear @linear.xisf --out @k --from 0.02 --span 0.01'); assert.deepEqual(b.calls, ['session', 'blur 2.5']); const p = readPicture(b.at('k.xisf')), was = readPicture(b.at('final.xisf')), [x, y] = STARS.find(s => s[2] > 0.8), k = y * W + x; near(p.ch[2][k], p.ch[0][k]); assert.equal(p.ch[1][5], was.ch[1][5]);
});

test('white-cores finds the place of a cropped picture in its master', async () => {
  const b = bench(), w = W - 9, h = H - 6, crop = a => { const o = new Float32Array(w * h); for (let y = 0; y < h; y++) o.set(a.subarray((y + 4) * W + 6, (y + 4) * W + 6 + w), y * w); return o; }; writeXisf(b.at('cut.xisf'), w, h, 3, readPicture(b.at('final.xisf')).ch.map(crop)); await b.run('white-cores', '--in @final.xisf --linear @linear.xisf --out @k --from 0.02 --span 0.01'); await b.run('white-cores', '--in @cut.xisf --linear @linear.xisf --out @kc --from 0.02 --span 0.01');
  assert.deepEqual(readPicture(b.at('kc.xisf')).ch, readPicture(b.at('k.xisf')).ch.map(crop));
});

test('green-cast blurs in PixInsight; sky-fit with a coverage mask leaves the outline black', async () => {
  const b = bench(); await b.run('green-cast', '--in @final.xisf --out @g --amount 0.5'); assert.deepEqual(b.calls, ['session', 'blur 16']); const big = 1040, tall = 640, ch = [0, 1, 2].map(c => Float32Array.from({ length: big * tall }, (_, k) => (k % big < 128 ? 0 : 0.1 + 0.02 * c * (k % big) / big))); writeXisf(b.at('m.xisf'), big, tall, 3, ch); writeXisf(b.at('cov.xisf'), big, tall, 1, [ch[0].map(v => (v ? 1 : 0))]);
  const r = await b.run('sky-fit', '--in @m.xisf --coverage @cov.xisf --out @f'), p = readPicture(b.at('f.xisf')); assert.equal(p.ch[1][5 * big + 5], 0); for (let c = 0; c < 3; c++) near(p.ch[c][5 * big + 900], r.grey, 1e-4); await b.run('outline', '--in @m.xisf --coverage @cov.xisf --out @e'); assert.equal(readXisf(b.at('e.xisf')).W, big);
});

test('the commands are in the usage text; a fault ends with a message and exit 1', () => {
  const u = spawnSync(process.execPath, [TOOL], { encoding: 'utf8' }).stdout; for (const c of ['widefield', 'sky-fit', 'star-colour', 'white-cores', 'green-cast', 'lift', 'outline']) assert.match(u, new RegExp(`astro-tools\\.mjs ${c} `)); const r = spawnSync(process.execPath, [TOOL, 'widefield', '--plan', '/nowhere/p.json'], { encoding: 'utf8' }); assert.equal(r.status, 1); assert.match(r.stderr, /no plan at/);
});
