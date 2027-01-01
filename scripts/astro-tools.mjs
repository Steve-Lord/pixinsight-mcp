#!/usr/bin/env node
// ============================================================================
// Finishing / prep recipes that used to be one-off session scripts.
//
//   node scripts/astro-tools.mjs crop-solve  --in master.xisf --out framed.xisf --left 650 --top 120 [--right 0 --bottom 0] [--ra --dec --scale]
//   node scripts/astro-tools.mjs star-split  --in final.xisf --out-dir layers/ [--linear]
//   node scripts/astro-tools.mjs masked-lift --in final.xisf --out final_lift [--layers dir] [--mid 0.30 --sigma 12 --k0 2 --fr 0.5 --core-lo 0.45 --core-hi 0.75 --star-strength 1] [--mode channels|luminance] [--no-stars]
//   node scripts/astro-tools.mjs moon-stack  --raw a.ORF --raw b.ORF --out-dir moon/ [--name moon] [--size 2400] [--bxt-amount 0.7] [--lhe-radius 128 --lhe-amount 0.25] [--linear-nxt 0.6 --final-nxt 0.3] [--no-colour-align] [--cfa RGGB] [--no-finish]
//   node scripts/astro-tools.mjs moon-lucky  (--in a.dng --in b.dng ... | --dir D [--match '\.dng$']) --out-dir moon/ [--name moon] [--top 10] [--size 1800] [--bxt-amount 1] [--lhe-radius 128 --lhe-amount 0.25] [--no-finish]
//                                            [--drizzle 2 [--pixfrac 0.6] [--no-colour-align] [--raw-scale 1] [--luminance all|green [--lum-pixfrac P]]] [--linear-nxt 0.6 --final-nxt 0.3]
//   node scripts/astro-tools.mjs mosaic      --work dir/ [--raw lights/] [--name M] [--scale 2.5] [--sub-scale 2.247] [--no-match] [--plane] [--kappa 3] [--margin 12] [--min-coverage 6 | --crop x0,x1,y0,y1 | --no-crop] [--rebuild]
//   node scripts/astro-tools.mjs seestar-stack (--lights dir/ [--lights dir2/] | --master wbpp_master.xisf) --name Rosette --out-dir dir/ [--no-drizzle] [--keep-work] [--dry-run] [--force]
//   node scripts/astro-tools.mjs dual-band   --in colour_master.xisf --out-dir dir/ [--name M] [--leak-g 0.36 --leak-b 0.28] [--force]
//   node scripts/astro-tools.mjs widefield   --plan plan.json [--draft | --finish run_final.xisf [--with-stars]] [--force]
//   node scripts/astro-tools.mjs names      --in <picture.xisf> [--master <its master.xisf>] [--target M33] [--max 10] [--add "IC 135"] [--skip "NGC 1975"] [--force]
//   node scripts/astro-tools.mjs sky-fit     --in final.xisf --out out [--coverage mosaic_coverage.xisf] [--force]
//   node scripts/astro-tools.mjs star-colour (--in final.xisf | --starless a.xisf --stars b.xisf) --linear master.xisf --out out [--strength 1.5] [--clip L | --max-level 0.085] [--measured-green] [--reduce 1.5] [--force]
//   node scripts/astro-tools.mjs white-cores --in final.xisf --linear master.xisf --out out --from L --span S [--force]
//   node scripts/astro-tools.mjs green-cast  --in final.xisf --out out [--amount 0.8] [--sigma 16] [--force]
//   node scripts/astro-tools.mjs lift        (--in final.xisf | --starless a.xisf --stars b.xisf) --out out (--target 0.2 | --midtone 0.387) [--coverage mask.xisf] [--with-stars] [--force]
//   node scripts/astro-tools.mjs outline     --in final.xisf --coverage mosaic_coverage.xisf --out out [--force]
//
// seestar-stack: Seestar subs -> WBPP (starts its own PixInsight) -> colour master per filter, Ha + OIII for LP data, giga-run
// configs, report. --master starts from a master you stacked in WBPP yourself. Exit 3: masters written, but no plate solution.
// widefield: finished, plate-solved panel masters -> one solved mosaic in galactic coordinates + the config for a run. --draft: a
// quick picture of the layout per projection. --finish: the finishing steps on the picture that run leaves; --with-stars lifts the
// stars too, as in December 2026. Unchanged panels are used again. Exit 3: mosaic written, but no plate solution.
// names: a copy of a finished picture with the names of a few well-chosen objects (<picture>_names.jpg), a chart of its field and a
// map of where it lies (_chart.pdf, _where.pdf). Every run of giga-run makes them too. --master when the picture has no plate solution.
// sky-fit ... outline: one finishing step each, on any stretched picture; writes <out>.xisf and a 16-bit <out>.png, never over an
// input. star-colour and lift split the stars off first (kept in <out>_layers/) and lift leaves them as they are. white-cores
// without --from names the master's brightest levels. --measured-green: for Seestar and unmodified cameras.
// They use the open PixInsight if our watcher answers there, else one of their own, and only when a split or a blur is needed.
// dual-band: Ha and OIII from a Seestar LP colour master, <name>_Ha.xisf and <name>_OIII.xisf (starts its own PixInsight).
// moon-stack: a few camera raws (one to about five), all of them used -> debayer (VNG), then moon-lucky's steps: affine + local
// alignment with one Lanczos warp, red and blue put on green, BXT lunar at the stack's limb FWHM, tone, LHE. Cropped to the disc
// plus half its diameter on each side unless --size. --cfa only for a raw that does not name its own pattern.
// moon-lucky: many short RGB frames (e.g. DxO DNGs) -> rank by limb sharpness, align the best --top (affine + local tile
// field, one Lanczos warp each), mean, then BXT lunar at the stack's limb FWHM + tone + LHE. Crops are reused from <name>_work/.
// With --drizzle S the frames are camera raws (default --match: ORF/ORI/CR2/CR3/NEF/ARW/RAF/RW2/PEF) opened as their CFA
// mosaic and Bayer-drizzled onto a grid S times finer (registration as above; R and B aligned to G in each frame for the
// lens's lateral colour error unless --no-colour-align); NXT 0.6 after BXT and 0.3 at the end.
// --raw-scale R: raw pixels per sensor pixel, 2 for an 80 MP OM System Tripod High Res .ORF (use --drizzle 1 and a --size
// twice the normal one); limb windows, colour limit and LHE radius scale with it, and FWHM is reported in sensor px.
// --luminance all: a second drizzle drops every raw pixel (R and B scaled to G's level) into one luminance plane, which
// gives the stack its detail; colour comes from the Bayer drizzle (blurred ratios). green = the same with G sites only.
// --lum-pixfrac: that drizzle's own drop size (default --pixfrac).
// masked-lift with --in splits the image first (layers cached in <out>_layers/, reused next time);
// pass --starless/--stars instead to use existing layers. The PixInsight watcher must be running.
// mosaic (Seestar mosaic mode): <work>/debayered (from --raw), <work>/grids (plate solutions), <work>/master/<name>.xisf
// (Node build), then <name>_crop_wcs.xisf cropped to >= --min-coverage frames and re-solved. Finished steps are skipped.
// ============================================================================
import path from 'path';
import fs from 'fs';
import os from 'os';
import { createBridgeContext } from '../agents/ops/bridge.mjs';
import { cropSolve, starSplit, maskedLift } from '../agents/ops/finish-tools.mjs';
import { moonLucky, moonStack, listInputs } from '../agents/ops/moon-lucky.mjs';
import { dualBand, LEAK } from '../agents/ops/dual-band.mjs';
import { seestarStack } from '../agents/ops/seestar-stack.mjs';
import { buildWidefield, draftWidefield, finishWidefield } from '../agents/ops/widefield-run.mjs';
import { finishStep } from '../agents/ops/finish-field.mjs';
import { nameFinished } from '../agents/ops/star-chart.mjs';
import { isOurs } from '../agents/ops/sky-names-draw.mjs';
import { debayerSubs, solveSubs, buildMosaic, autoCropBox, cropAndSolveMosaic, readXisf } from '../agents/ops/mosaic.mjs';

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    let [k, v] = a.slice(2).split(/=(.*)/s);
    k = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (v === undefined) v = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    if (k in out) out[k] = [].concat(out[k], v); else out[k] = v;
  }
  return out;
}

const USAGE = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//   node')).map(l => l.slice(5)).join('\n');
const need = (a, ...keys) => { for (const k of keys) if (a[k] == null || a[k] === true) throw new Error(`--${k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())} is required`); };
const abs = p => path.resolve(String(p).replace(/^~(?=\/)/, process.env.HOME));

export function moonLuckyOptions(a) {
  if (!a.in && !a.dir) throw new Error('moon-lucky needs --in or --dir (frames: --in a.dng --in b.dng ..., or --dir <folder> [--match <regex>])');
  need(a, 'outDir');
  const drizzle = a.drizzle != null ? +a.drizzle : null;
  if (drizzle !== null && !(drizzle >= 1 && drizzle <= 3)) throw new Error(`--drizzle must be a scale from 1 to 3 (got ${a.drizzle})`);
  const pixfrac = +(a.pixfrac ?? 0.6);
  if (!(pixfrac > 0 && pixfrac <= 1)) throw new Error(`--pixfrac must be in (0, 1] (got ${a.pixfrac})`);
  const inputs = a.in ? [].concat(a.in).map(abs) : listInputs(abs(a.dir), a.match || (drizzle ? '\\.(orf|ori|cr2|cr3|nef|arw|raf|rw2|pef)$' : '\\.dng$'));
  const top = Math.round(+(a.top ?? 10));
  const rawScale = +(a.rawScale ?? 1);
  if (a.rawScale != null && drizzle === null) throw new Error('--raw-scale needs --drizzle (it describes camera raws)');
  if (!(rawScale >= 1 && rawScale <= 4)) throw new Error(`--raw-scale must be raw pixels per sensor pixel, 1 to 4 (got ${a.rawScale})`);
  if (!(top >= 1)) throw new Error(`--top must be a whole number >= 1 (got ${a.top})`);
  const luminance = a.luminance != null ? String(a.luminance) : null;
  if (luminance !== null && drizzle === null) throw new Error('--luminance needs --drizzle (it drizzles the raw pixels)');
  if (luminance !== null && luminance !== 'all' && luminance !== 'green') throw new Error(`--luminance must be all or green (got ${a.luminance})`);
  const lumPixfrac = +(a.lumPixfrac ?? pixfrac);
  if (!(lumPixfrac > 0 && lumPixfrac <= 1)) throw new Error(`--lum-pixfrac must be in (0, 1] (got ${a.lumPixfrac})`);
  return { inputs, outDir: abs(a.outDir), name: a.name || 'moon', top, size: +(a.size ?? 1800), amount: +(a.bxtAmount ?? 1),
    lheRadius: +(a.lheRadius ?? 128), lheAmount: +(a.lheAmount ?? 0.25), finish: !a.noFinish,
    drizzle, pixfrac, rawScale, colourAlign: !a.noColourAlign, luminance, lumPixfrac,
    linearNxt: +(a.linearNxt ?? (drizzle ? 0.6 : 0)), finalNxt: +(a.finalNxt ?? (drizzle ? 0.3 : 0)) };
}

export function moonStackOptions(a) {
  need(a, 'raw', 'outDir');
  return { raws: [].concat(a.raw).map(abs), outDir: abs(a.outDir), name: a.name || 'moon', size: a.size != null ? +a.size : null, pattern: a.cfa ? String(a.cfa) : null,
    amount: +(a.bxtAmount ?? 0.7), lheRadius: +(a.lheRadius ?? 128), lheAmount: +(a.lheAmount ?? 0.25), linearNxt: +(a.linearNxt ?? 0.6), finalNxt: +(a.finalNxt ?? 0.3),
    colourAlign: !a.noColourAlign, finish: !a.noFinish };
}

const cleanName = s => String(s).replace(/[^\w-]+/g, '_');

export function seestarStackOptions(a) {
  need(a, 'name', 'outDir');
  if (a.lights === true || a.master === true) throw new Error('--lights and --master need a path');
  return { lights: [].concat(a.lights ?? []).map(abs), master: a.master ? abs(a.master) : null, name: cleanName(a.name), outDir: abs(a.outDir),
    drizzle: !a.noDrizzle, keepWork: !!a.keepWork, dryRun: !!a.dryRun, force: !!a.force };
}

export function dualBandOptions(a) {
  need(a, 'in', 'outDir');
  const factor = (v, dflt, flag) => { const n = v == null ? dflt : Number(v); if (!(n >= 0 && n < 1)) throw new Error(`${flag} must be from 0 to 1 (got ${v})`); return n; };
  const input = abs(a.in), outDir = abs(a.outDir), name = cleanName(a.name || path.basename(input).replace(/\.xisf$/i, ''));
  const leak = { g: factor(a.leakG, LEAK.g, '--leak-g'), b: factor(a.leakB, LEAK.b, '--leak-b') };
  const old = ['Ha', 'OIII'].map(k => path.join(outDir, `${name}_${k}.xisf`)).find(f => fs.existsSync(f));
  if (old && !a.force) throw new Error(`${old} exists; pass --force to replace it`);
  return { input, outDir, name, leak };
}

const dashed = k => '--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const onlyKnown = (cmd, a, keys) => { for (const k of Object.keys(a)) if (k !== '_' && !keys.includes(k)) throw new Error(`${dashed(k)} is not an option of ${cmd}`); };

export function widefieldOptions(a) {
  onlyKnown('widefield', a, ['plan', 'draft', 'finish', 'withStars', 'force']); need(a, 'plan');
  if (a.finish === true) throw new Error('--finish needs the picture the run left (.xisf)'); if (a.draft && a.finish) throw new Error('give either --draft or --finish, not both'); if (a.withStars && !a.finish) throw new Error('--with-stars belongs to --finish');
  return { mode: a.draft ? 'draft' : a.finish ? 'finish' : 'build', plan: abs(a.plan), picture: a.finish ? abs(a.finish) : null, withStars: !!a.withStars, force: !!a.force };
}

export function namesOptions(a) {
  onlyKnown('names', a, ['in', 'master', 'target', 'max', 'add', 'skip', 'force']); need(a, 'in');
  for (const k of ['master', 'target', 'max', 'add', 'skip']) if ([].concat(a[k] ?? []).includes(true)) throw new Error(`--${k} needs a value`);
  const input = abs(a.in), master = a.master ? abs(a.master) : null, base = input.replace(/\.[a-z]+$/i, ''), max = a.max == null ? null : Number(a.max), gone = [input, master].find(f => f && !fs.existsSync(f)); if (gone) throw new Error(`file not found: ${gone}`);
  if (max !== null && !(Number.isInteger(max) && max >= 1)) throw new Error(`--max must be a whole number, 1 or more (got ${a.max})`);
  const theirs = ['_names.jpg', '_chart.pdf', '_where.pdf'].map(e => base + e).find(f => fs.existsSync(f) && !isOurs(f)); if (theirs && !a.force) throw new Error(`${theirs} was not made by this command; pass --force to replace it`);
  return { input, master, target: a.target ? String(a.target) : path.basename(base).replace(/_([0-9a-f]{8}|giga|finalist)(_.*)?$/i, ''), base, force: !!a.force, options: { ...(max ? { max } : {}), ...(a.add ? { add: [].concat(a.add) } : {}), ...(a.skip ? { skip: [].concat(a.skip) } : {}) } };
}

const LAYERS = ['in', 'starless', 'stars'];
export const STEPS = {   // files it needs, files it may take, numbers with their defaults, switches
  'sky-fit': { files: ['in'], may: ['coverage'] },
  'star-colour': { files: ['linear'], may: LAYERS, numbers: { strength: 1.5, clip: null, maxLevel: 0.085, reduce: 1 }, flags: ['measuredGreen'] },
  'white-cores': { files: ['in', 'linear'], numbers: { from: null, span: null } },
  'green-cast': { files: ['in'], numbers: { amount: 0.8, sigma: 16 } },
  lift: { may: [...LAYERS, 'coverage'], numbers: { target: null, midtone: null }, flags: ['withStars'] },
  outline: { files: ['in', 'coverage'] },
};
export function finishOptions(cmd, a) {
  const { files = [], may = [], numbers = {}, flags = [] } = STEPS[cmd], all = [...files, ...may]; onlyKnown(cmd, a, [...all, ...Object.keys(numbers), ...flags, 'out', 'force']); need(a, ...files, 'out', ...may.filter(k => a[k] != null));
  if (may.includes('stars')) { if (!a.starless !== !a.stars) throw new Error('--starless and --stars belong together'); if (!a.in === !a.starless) throw new Error('give --in, or --starless and --stars'); }
  const o = { out: `${abs(a.out).replace(/\.(xisf|png)$/i, '')}.xisf`, force: !!a.force }; for (const k of all) if (a[k] != null) o[k === 'in' ? 'input' : k] = abs(a[k]);
  for (const [k, dflt] of Object.entries(numbers)) { const n = a[k] == null ? dflt : Number(a[k] === true ? NaN : a[k]); if (Number.isNaN(n) || (n !== null && n < 0)) throw new Error(`${dashed(k)} must be a number, 0 or more (got ${a[k]})`); o[k] = n; }
  for (const k of flags) o[k] = !!a[k];
  if (cmd === 'lift') { if (o.target == null && o.midtone == null) throw new Error('lift needs --target or --midtone'); if (o.target != null && o.midtone != null) throw new Error('give --target or --midtone, not both'); }
  const inputs = all.map(k => o[k === 'in' ? 'input' : k]).filter(Boolean), gone = inputs.find(f => !fs.existsSync(f)); if (gone) throw new Error(`file not found: ${gone}`);
  if (inputs.includes(o.out)) throw new Error(`--out ${o.out} is an input of this step: choose another name`); const old = [o.out, o.out.replace(/\.xisf$/, '.png')].find(f => fs.existsSync(f)); if (old && !o.force) throw new Error(`${old} exists; pass --force to replace it`);
  return o;
}

async function main() {
  const a = parseArgs(process.argv.slice(2)), cmd = a._[0];
  if (!cmd || a.help) { console.log(USAGE); return 0; }
  const ctx = createBridgeContext({ log: m => process.stderr.write(m + '\n') });
  const log = m => process.stderr.write(`[${cmd}] ${m}\n`);
  let res;
  switch (cmd) {
    case 'crop-solve':
      need(a, 'in', 'out');
      res = await cropSolve(ctx, { input: abs(a.in), output: abs(a.out), left: a.left ?? 0, top: a.top ?? 0, right: a.right ?? 0, bottom: a.bottom ?? 0, ra: a.ra, dec: a.dec, scale: a.scale });
      break;
    case 'star-split':
      need(a, 'in', 'outDir');
      res = await starSplit(ctx, { input: abs(a.in), outDir: abs(a.outDir), linear: !!a.linear });
      break;
    case 'masked-lift': {
      need(a, 'out');
      const out = abs(a.out);
      let starless = a.starless && abs(a.starless), stars = a.stars && abs(a.stars);
      if (!starless) {
        need(a, 'in');
        const dir = a.layers ? abs(a.layers) : out.replace(/\.(xisf|png)$/i, '') + '_layers';
        starless = path.join(dir, 'starless.xisf'); stars = path.join(dir, 'stars.xisf');
        const inT = fs.statSync(abs(a.in)).mtimeMs;
        if (!(fs.existsSync(starless) && fs.existsSync(stars) && fs.statSync(starless).mtimeMs > inT)) {
          log(`splitting ${a.in} into ${dir}`);
          await starSplit(ctx, { input: abs(a.in), outDir: dir, linear: false });
        } else log(`reusing layers in ${dir}`);
      }
      if (a.noStars) stars = null;
      res = await maskedLift(ctx, { starless, stars, output: out, mid: a.mid, sigma: a.sigma, k0: a.k0, fr: a.fr, coreLo: a.coreLo, coreHi: a.coreHi, starStrength: a.starStrength, mode: a.mode });
      break;
    }
    case 'moon-stack':
      res = await moonStack(ctx, { ...moonStackOptions(a), log });
      break;
    case 'moon-lucky':
      res = await moonLucky(ctx, { ...moonLuckyOptions(a), log });
      break;
    case 'seestar-stack':
      res = await seestarStack(seestarStackOptions(a), { log });
      break;
    case 'dual-band': {
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dual-band-'));
      res = await dualBand({ ...dualBandOptions(a), workDir });
      fs.rmSync(workDir, { recursive: true, force: true });
      if (res.warning) log(res.warning);
      break;
    }
    case 'widefield': {
      const o = widefieldOptions(a), t0 = Date.now();
      res = o.mode === 'draft' ? await draftWidefield(o.plan, { log }) : o.mode === 'finish' ? await finishWidefield(o.plan, o.picture, { withStars: o.withStars, force: o.force, log }) : await buildWidefield(o.plan, { force: o.force, log });
      delete res.made; log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s${res.next ? `; next: ${res.next}` : ''}`);
      break;
    }
    case 'names':
      res = await nameFinished(namesOptions(a), { log });
      break;
    case 'sky-fit': case 'star-colour': case 'white-cores': case 'green-cast': case 'lift': case 'outline':
      res = await finishStep(cmd, finishOptions(cmd, a), { log }); if (res.warning) log(res.warning);
      break;
    case 'mosaic': {
      need(a, 'work');
      const work = abs(a.work), name = a.name || path.basename(work), deb = path.join(work, 'debayered'), grids = path.join(work, 'grids');
      const base = path.join(work, 'master', name);
      if (a.raw) await debayerSubs(ctx, { rawDir: abs(a.raw), outDir: deb, cfa: a.cfa || 'Auto', log });
      if (!fs.existsSync(deb)) throw new Error(`no ${deb}: pass --raw <lights dir> to debayer the subs first`);
      const sol = await solveSubs(ctx, { subsDir: deb, gridsDir: grids, scale: a.subScale != null ? +a.subScale : null, log });
      if (sol.failed.length) log(`${sol.failed.length} sub(s) did not solve and are left out: ${sol.failed.join(' ')}`);
      let count, W, H;
      if (a.rebuild || !fs.existsSync(base + '.xisf')) {
        const t0 = Date.now();
        const m = buildMosaic({ gridsDir: grids, subsDir: deb, out: base, scale: +(a.scale ?? 2.5), kappa: +(a.kappa ?? 3), margin: +(a.margin ?? 12), match: !a.noMatch, plane: !!a.plane, log });
        log(`built ${m.W}x${m.H} from ${m.frames} subs in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${m.xisf}`);
        ({ count, W, H } = m);
      } else log(`reusing ${base}.xisf (pass --rebuild to rebuild)`);
      res = { mosaic: base + '.xisf', preview: base + '_stf.png', solved: sol.solved, unsolved: sol.failed };
      if (!a.noCrop) {
        let box;
        if (a.crop) { const [x0, x1, y0, y1] = String(a.crop).split(',').map(Number); box = { x0, x1, y0, y1 }; }
        else {
          if (!count) { const meta = JSON.parse(fs.readFileSync(base + '.json', 'utf8')), cov = readXisf(base + '_coverage.xisf'); W = cov.W; H = cov.H; count = new Uint16Array(W * H); for (let o = 0; o < count.length; o++) count[o] = Math.round(cov.data[o] * meta.maxCount); }
          box = autoCropBox(count, W, H, +(a.minCoverage ?? 6));
          if (!box) throw new Error(`no region with >= ${a.minCoverage ?? 6} frames; lower --min-coverage`);
        }
        res.crop = await cropAndSolveMosaic(ctx, { base, box, out: base + '_crop_wcs.xisf', log });
        res.cropped = base + '_crop_wcs.xisf';
      }
      break;
    }
    default:
      console.error(`unknown command ${cmd}\n${USAGE}`); return 2;
  }
  console.log(JSON.stringify(res, null, 2));
  if (cmd === 'seestar-stack') return res.exitCode;
  if (cmd === 'crop-solve' && !res.solved) return 3;
  if (cmd === 'widefield' && res.solved === false) return 3;
  if (cmd === 'mosaic' && res.crop && !res.crop.solved) return 3;
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(c => process.exit(c), e => { console.error('ERROR: ' + e.message); process.exit(1); });
}
