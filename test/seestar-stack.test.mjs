import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rgbConfig, hooConfig } from '../agents/ops/seestar-configs.mjs';
import { seestarStack, solveInWatcher, readMasterInfo } from '../agents/ops/seestar-stack.mjs';
import { writeXisf } from '../agents/ops/mosaic.mjs';
import { seestarStackOptions } from '../scripts/astro-tools.mjs';

const tmp = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stack-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
function sub(dir, name, over = {}) {
  const h = { SIMPLE: true, NAXIS: 2, NAXIS1: 2160, NAXIS2: 3840, CREATOR: 'ZWO Seestar S50 Pro', EXPTIME: 30, FILTER: 'LP', RA: 98.3, DEC: 4.97, FOCALLEN: 260, XPIXSZ: 2.9, 'DATE-OBS': name, ...over };
  const s = [...Object.entries(h).map(([k, v]) => `${k.padEnd(8)}= ${typeof v === 'string' ? `'${v}'` : v === true ? 'T' : v}`.padEnd(80)), 'END'.padEnd(80)].join('');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), s.padEnd(2880)); return path.join(dir, name);
}
function lights(d, spec = { LP: [30, 30, 30, 60, 60] }) {
  const dir = path.join(d, 'my lights');
  for (const [filter, exps] of Object.entries(spec)) exps.forEach((e, i) => sub(dir, `Light ${filter} ${i}.fit`, { FILTER: filter, EXPTIME: e }));
  return dir;
}
const ls = dir => fs.readdirSync(dir).sort();
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// Stand-ins for PixInsight: they write the files the real steps write.
function deps(over = {}) {
  const calls = [];
  return { calls, log: () => {}, freeGB: () => 500,
    runWbpp: async ({ subsDir, workDir, n, drizzle }) => {
      calls.push(['wbpp', n, drizzle]);
      const m = path.join(workDir, 'out/master'), logFile = path.join(workDir, 'out/wbpp.log'); fs.mkdirSync(m, { recursive: true });
      for (const f of ['full', 'crop']) fs.writeFileSync(path.join(m, f), f);
      fs.writeFileSync(logFile, 'log');
      return { ok: true, solved: true, reason: null, cropped: path.join(m, 'crop'), full: path.join(m, 'full'), logFile, minutes: 1,
        excluded: [{ file: path.join(subsDir, ls(subsDir)[4]), reason: 'weight below the minimum' }] };
    },
    dualBand: async ({ outDir, name }) => { calls.push(['dual', name]); const r = { ha: path.join(outDir, `${name}_Ha.xisf`), oiii: path.join(outDir, `${name}_OIII.xisf`), leak: { g: 0.36, b: 0.28 }, measured: { g: 0.37, b: 0.28 }, warning: null, solved: true };
      fs.writeFileSync(r.ha, 'h'); fs.writeFileSync(r.oiii, 'o'); return r; },
    solve: async f => { calls.push(['solve', path.basename(f)]); return { solved: true }; },
    readMaster: () => ({ filter: 'LP', pixelScale: 2.25, solved: true, colour: true }), ...over };
}
const EIGHT = ['RGB.xisf', 'RGB_full.xisf', 'Ha.xisf', 'OIII.xisf', 'rgb.json', 'hoo.json', 'report.md', 'wbpp.log'].map(s => `Rosette_LP_${s}`).sort();

test('LP configs match the December Rosette ones', () => {
  const c = rgbConfig({ name: 'Rosette', filter: 'LP', master: '/m.xisf', outDir: '/o', pixelScale: 2.25, subsText: '3 x 30 s' });
  assert.deepEqual(c.spcc, { red: 'Seestar-LP-R', green: 'Seestar-LP-G', blue: 'Seestar-LP-B' });
  assert.equal(c.decisionMode, 'tournament'); assert.equal(c.version, 2); assert.equal(c.models.aesthetic_critic.model, 'opus');
  assert.deepEqual(c.files, { RGB: '/m.xisf', outputDir: '/o/agentic_Rosette_LP_rgb', targetName: 'Rosette', pixelScale: 2.25, autoCropBorder: true });
  const h = hooConfig({ name: 'Rosette', filter: 'LP', outDir: '/o', pixelScale: 2.25, subsText: '3 x 30 s', ha: '/h.xisf', oiii: '/x.xisf', rgbConfigPath: '/o/rgb.json' });
  assert.deepEqual(h.files, { Ha: '/h.xisf', O: '/x.xisf', palette: 'HOO', starless: true, narrowband: { palette: 'hoo', hooOWeight: 1.0 },
    stars: { rgbConfig: '/o/rgb.json', ref: '/h.xisf' }, outputDir: '/o/agentic_Rosette_LP_hoo', targetName: 'Rosette', pixelScale: 2.25 });
  assert.equal(h.decisionMode, 'tournament');
});
test('an unknown filter has no colour config', () => { assert.equal(rgbConfig({ name: 'a', filter: 'DUO', master: '/m', outDir: '/o', pixelScale: 2, subsText: '' }), null); });

test('an LP folder gives the documented file set', async t => {
  const d = tmp(t), out = path.join(d, 'out'), x = deps();
  const r = await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: out }, x);
  assert.equal(r.exitCode, 0); assert.deepEqual(ls(out), EIGHT);
  assert.equal(fs.readFileSync(path.join(out, 'Rosette_LP_RGB.xisf'), 'utf8'), 'crop'); assert.equal(fs.readFileSync(path.join(out, 'Rosette_LP_RGB_full.xisf'), 'utf8'), 'full');
  assert.equal(read(path.join(out, 'Rosette_LP_rgb.json')).files.RGB, path.join(out, 'Rosette_LP_RGB.xisf'));
  assert.equal(read(path.join(out, 'Rosette_LP_hoo.json')).files.stars.rgbConfig, path.join(out, 'Rosette_LP_rgb.json'));
});
test('IRCUT uses the UVIRcut curves and has no Ha, OIII or HOO config', async t => {
  const d = tmp(t), out = path.join(d, 'out'), x = deps();
  await seestarStack({ lights: [lights(d, { IRCUT: [30, 30, 30, 30, 30] })], name: 'M33', outDir: out }, x);
  assert.deepEqual(ls(out), ['M33_IRCUT_RGB.xisf', 'M33_IRCUT_RGB_full.xisf', 'M33_IRCUT_report.md', 'M33_IRCUT_rgb.json', 'M33_IRCUT_wbpp.log']);
  assert.equal(read(path.join(out, 'M33_IRCUT_rgb.json')).spcc.red, 'Sony Color Sensor R-UVIRcut');
});
test('two filters are stacked apart', async t => {
  const d = tmp(t), x = deps();
  const r = await seestarStack({ lights: [lights(d, { LP: [30, 30, 30, 30, 30], IRCUT: [30, 30, 30, 30, 30, 30] })], name: 'M31', outDir: path.join(d, 'out') }, x);
  assert.deepEqual(x.calls.filter(c => c[0] === 'wbpp').map(c => c[1]), [6, 5]); assert.equal(r.groups.length, 2);
});
test('an unknown filter gets a master but no config, and the report says why', async t => {
  const d = tmp(t), out = path.join(d, 'out');
  await seestarStack({ lights: [lights(d, { DUO: [30, 30, 30, 30, 30] })], name: 'a', outDir: out }, deps());
  assert.deepEqual(ls(out), ['a_DUO_RGB.xisf', 'a_DUO_RGB_full.xisf', 'a_DUO_report.md', 'a_DUO_wbpp.log']);
  assert.match(fs.readFileSync(path.join(out, 'a_DUO_report.md'), 'utf8'), /no config.*DUO/i);
});

test('the report and config name count only the subs used, under their original names', async t => {
  const d = tmp(t), dir = lights(d), out = path.join(d, 'out'); fs.writeFileSync(path.join(dir, 'broken.fit'), 'x');
  await seestarStack({ lights: [dir], name: 'Rosette', outDir: out }, deps());
  const rep = fs.readFileSync(path.join(out, 'Rosette_LP_report.md'), 'utf8');
  assert.match(rep, /3 x 30 s \+ 1 x 60 s/); assert.match(rep, /Light LP 4\.fit.*weight below the minimum/); assert.match(rep, /broken\.fit.*header/);
  assert.match(read(path.join(out, 'Rosette_LP_rgb.json')).name, /3 x 30 s \+ 1 x 60 s/);
});

test('refuses both or neither input, a space or comma in the output path, and low disk space', async t => {
  const d = tmp(t), dir = lights(d), x = deps(), run = (o, y = x) => seestarStack({ name: 'a', outDir: path.join(d, 'out'), ...o }, y);
  await assert.rejects(run({}), /--lights or --master/); await assert.rejects(run({ lights: [dir], master: '/m' }), /--lights or --master/);
  await assert.rejects(run({ lights: [dir], outDir: path.join(d, 'my out') }), /space/); await assert.rejects(run({ lights: [dir], outDir: path.join(d, 'a,b') }), /comma/);
  await assert.rejects(run({ lights: [dir] }, deps({ freeGB: () => 10 })), /10 GB free.*needs 21 GB/);
  assert.deepEqual(x.calls, []); assert.equal(fs.existsSync(path.join(d, 'out')), false);
});
test('refuses existing outputs; --force replaces them', async t => {
  const d = tmp(t), dir = lights(d), out = path.join(d, 'out'), o = { lights: [dir], name: 'Rosette', outDir: out }; fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'Rosette_LP_RGB.xisf'), 'old');
  await assert.rejects(seestarStack(o, deps()), /Rosette_LP_RGB\.xisf exists.*--force/);
  await seestarStack({ ...o, force: true }, deps());
  assert.equal(fs.readFileSync(path.join(out, 'Rosette_LP_RGB.xisf'), 'utf8'), 'crop');
});
test('dry run launches nothing, writes nothing and shows the command', async t => {
  const d = tmp(t), x = deps(), lines = []; x.log = s => lines.push(s);
  const r = await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: path.join(d, 'out'), dryRun: true }, x);
  assert.equal(r.exitCode, 0); assert.deepEqual(x.calls, []); assert.equal(fs.existsSync(path.join(d, 'out')), false);
  assert.match(lines.join('\n'), /LP: 3 x 30 s \+ 2 x 60 s/); assert.match(lines.join('\n'), /WBPP\.js,automationMode=true/); assert.match(lines.join('\n'), /21 GB/);
});

test('a failed stack keeps the work folder, writes no master, keeps older ones, and exits 1', async t => {
  const d = tmp(t), out = path.join(d, 'out'); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'Rosette_LP_RGB.xisf'), 'old');
  const x = deps(); x.runWbpp = async ({ workDir }) => ({ ok: false, solved: false, reason: 'WBPP step failed: Autocrop', cropped: null, full: null, excluded: [], logFile: null, minutes: 1, workDir });
  const r = await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: out, force: true }, x);
  assert.equal(r.exitCode, 1); assert.match(r.groups[0].reason, /Autocrop/); assert.ok(fs.existsSync(path.join(out, '.seestar-work/LP')));
  assert.equal(fs.readFileSync(path.join(out, 'Rosette_LP_RGB.xisf'), 'utf8'), 'old');
});
test('a work folder left by a failed run stops the next one unless --force', async t => {
  const d = tmp(t), out = path.join(d, 'out'), o = { lights: [lights(d)], name: 'Rosette', outDir: out }; fs.mkdirSync(path.join(out, '.seestar-work/LP'), { recursive: true });
  await assert.rejects(seestarStack(o, deps()), /\.seestar-work\/LP.*--force/); assert.equal((await seestarStack({ ...o, force: true }, deps())).exitCode, 0);
});
test('an interrupted stack says where its large work folder is', async t => {
  const d = tmp(t), out = path.join(d, 'out'), x = deps(); x.runWbpp = async () => { throw new Error('interrupted (SIGINT)'); };
  await assert.rejects(seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: out }, x), e => /interrupted/.test(e.message) && e.message.includes(path.join(out, '.seestar-work/LP')));
});
test('--keep-work keeps the work folder', async t => {
  const d = tmp(t), out = path.join(d, 'out'); await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: out, keepWork: true }, deps());
  assert.ok(fs.existsSync(path.join(out, '.seestar-work/LP/out')));
});
test('--no-drizzle reaches WBPP', async t => {
  const d = tmp(t), x = deps(); await seestarStack({ lights: [lights(d)], name: 'a', outDir: path.join(d, 'out'), drizzle: false }, x);
  assert.deepEqual(x.calls[0], ['wbpp', 5, false]);
});

const unsolved = () => { const x = deps(), run = x.runWbpp; x.runWbpp = async o => ({ ...await run(o), solved: false }); return x; };
test('an unsolved master is solved through the watcher before the extraction', async t => {
  const d = tmp(t), x = unsolved(), r = await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: path.join(d, 'out') }, x);
  assert.equal(r.exitCode, 0); assert.deepEqual(x.calls.slice(1), [['solve', 'Rosette_LP_RGB.xisf'], ['solve', 'Rosette_LP_RGB_full.xisf'], ['dual', 'Rosette_LP']]);
});
test('when solving fails the masters are kept, the report says so, and the exit code is 3', async t => {
  const d = tmp(t), out = path.join(d, 'out'), x = unsolved(); x.solve = async () => ({ solved: false, reason: 'the watcher is not running' });
  const r = await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: out }, x);
  assert.equal(r.exitCode, 3); assert.deepEqual(ls(out), EIGHT); assert.match(fs.readFileSync(path.join(out, 'Rosette_LP_report.md'), 'utf8'), /no plate solution.*watcher is not running/i);
  assert.match(fs.readFileSync(path.join(out, 'Rosette_LP_report.md'), 'utf8'), /crop-solve.*seestar-stack --master.*--force/);   // Ha and OIII need it too, so the rest is redone from the solved master
});
test('a failed extraction keeps the colour master and its config, and exits 1', async t => {
  const d = tmp(t), out = path.join(d, 'out'), x = deps(); x.dualBand = async () => { throw new Error('dual-band: boom'); };
  const r = await seestarStack({ lights: [lights(d)], name: 'Rosette', outDir: out }, x);
  assert.equal(r.exitCode, 1); assert.ok(fs.existsSync(path.join(out, 'Rosette_LP_rgb.json'))); assert.equal(fs.existsSync(path.join(out, 'Rosette_LP_hoo.json')), false);
  assert.match(fs.readFileSync(path.join(out, 'Rosette_LP_report.md'), 'utf8'), /boom/);
});

test('--master leaves the file untouched and writes no RGB copy, full master or log', async t => {
  const d = tmp(t), out = path.join(d, 'out'), m = path.join(d, 'my master.xisf'); fs.writeFileSync(m, 'mine'); const before = fs.statSync(m).mtimeMs, x = deps();
  const r = await seestarStack({ master: m, name: 'Rosette', outDir: out }, x);
  assert.equal(r.exitCode, 0); assert.deepEqual(x.calls, [['dual', 'Rosette_LP']]);
  assert.deepEqual(ls(out), ['Rosette_LP_Ha.xisf', 'Rosette_LP_OIII.xisf', 'Rosette_LP_hoo.json', 'Rosette_LP_report.md', 'Rosette_LP_rgb.json']);
  assert.equal(read(path.join(out, 'Rosette_LP_rgb.json')).files.RGB, m); assert.equal(fs.readFileSync(m, 'utf8'), 'mine'); assert.equal(fs.statSync(m).mtimeMs, before);
});
test('--master without FILTER: the report says why, with no config and no extraction', async t => {
  const d = tmp(t), out = path.join(d, 'out'), m = path.join(d, 'm.xisf'); fs.writeFileSync(m, 'x'); const x = deps({ readMaster: () => ({ filter: null, pixelScale: 2.25, solved: true, colour: true }) });
  await seestarStack({ master: m, name: 'a', outDir: out }, x);
  assert.deepEqual(x.calls, []); assert.deepEqual(ls(out), ['a_UNKNOWN_report.md']); assert.match(fs.readFileSync(path.join(out, 'a_UNKNOWN_report.md'), 'utf8'), /no FILTER/);
});
test('--master must be a colour image', async t => {
  const d = tmp(t), m = path.join(d, 'm.xisf'); fs.writeFileSync(m, 'x');
  await assert.rejects(seestarStack({ master: m, name: 'a', outDir: path.join(d, 'out') }, deps({ readMaster: () => ({ filter: 'LP', pixelScale: 2, solved: true, colour: false }) })), /colour/);
  await assert.rejects(seestarStack({ master: path.join(d, 'no.xisf'), name: 'a', outDir: path.join(d, 'out') }, deps()), /not found/);
});
test('reads filter, scale and channels from a master', t => {
  const f = path.join(tmp(t), 'm.xisf'), kw = (n, v) => `<FITSKeyword name="${n}" value="${v}" comment=""/>`;
  writeXisf(f, 4, 4, 3, [0, 1, 2].map(() => new Float32Array(16)), kw('FILTER', "'LP      '") + kw('FOCALLEN', '266.1') + kw('XPIXSZ', '2.9'));
  assert.deepEqual(readMasterInfo(f), { filter: 'LP', pixelScale: 2.25, solved: false, colour: true });
});

test('finds the plate solution behind the long header of a large stack', t => {
  const f = path.join(tmp(t), 'm.xisf'), kw = (n, v) => `<FITSKeyword name="${n}" value="${v}" comment=""/>`;
  const history = kw('HISTORY', 'x'.repeat(100)).repeat(3000);   // WBPP lists every sub: 1.5 MB for the December Rosette
  writeXisf(f, 4, 4, 3, [0, 1, 2].map(() => new Float32Array(16)), kw('FILTER', "'LP'") + history + kw('FOCALLEN', '266.1') + kw('XPIXSZ', '2.9') + '<Property id="PCL:AstrometricSolution:ProjectionSystem" type="String">Gnomonic</Property>');
  assert.deepEqual(readMasterInfo(f), { filter: 'LP', pixelScale: 2.25, solved: true, colour: true });
});

function bridge(t) { const d = tmp(t), b = { cmdDir: path.join(d, 'commands'), resDir: path.join(d, 'results') }; fs.mkdirSync(b.cmdDir); fs.mkdirSync(b.resDir); return b; }
test('no watcher: says so and leaves no command behind to run later', async t => {
  const b = bridge(t), r = await solveInWatcher('/m.xisf', { ...b, pingMs: 300 });
  assert.equal(r.solved, false); assert.match(r.reason, /watcher is not running/); assert.deepEqual(ls(b.cmdDir), []);
});
test('with a watcher, the solved copy replaces the file only when it solved', async t => {
  const b = bridge(t), f = path.join(tmp(t), 'm.xisf'); fs.writeFileSync(f, 'old');
  const iv = setInterval(() => { for (const c of ls(b.cmdDir)) { const p = path.join(b.cmdDir, c), id = c.replace('.json', ''); fs.rmSync(p); fs.writeFileSync(path.join(b.resDir, c), JSON.stringify({ id, status: 'success', outputs: {} })); } }, 20); t.after(() => clearInterval(iv));
  const solver = solved => async (_ctx, o) => { fs.writeFileSync(o.output, 'new'); return { solved, error: 'no match' }; };
  assert.deepEqual(await solveInWatcher(f, { ...b, solver: solver(false) }), { solved: false, reason: 'no match' }); assert.equal(fs.readFileSync(f, 'utf8'), 'old');
  assert.equal((await solveInWatcher(f, { ...b, solver: solver(true) })).solved, true); assert.equal(fs.readFileSync(f, 'utf8'), 'new'); assert.equal(ls(path.dirname(f)).length, 1);
});

test('command options', () => {
  assert.deepEqual(seestarStackOptions({ lights: ['/a', '/b'], name: 'Veil East', outDir: '/o' }), { lights: ['/a', '/b'], master: null, name: 'Veil_East', outDir: '/o', drizzle: true, keepWork: false, dryRun: false, force: false });
  assert.deepEqual(seestarStackOptions({ master: '/m.xisf', name: 'a', outDir: '/o', noDrizzle: true, keepWork: true, dryRun: true, force: true }), { lights: [], master: '/m.xisf', name: 'a', outDir: '/o', drizzle: false, keepWork: true, dryRun: true, force: true });
  assert.throws(() => seestarStackOptions({ lights: '/a', outDir: '/o' }), /--name is required/);
});
