// The only place where the same-image check touches the processing code. When a cleanup step moves or renames something,
// this file follows and the cases stay as they are. Load it after HOME points at the throwaway folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const at = rel => fileURLToPath(new URL(rel, import.meta.url)), ADD_STARS = at('../add-rgb-stars.mjs'), GIGA = at('../../agents/llm/giga-run.mjs'), STAND_IN = at('./stand-in.mjs');

export async function loadStack() {
  const [bridge, tools, prep, finalists, pictureB, classifier, tournament, stars, spcc, field, widefield, commands, names] = await Promise.all([
    import('../../agents/ops/bridge.mjs'), import('../../agents/llm/tools.mjs'), import('../../agents/llm/deterministic-prep.mjs'), import('../../agents/llm/finalists.mjs'), import('../../agents/llm/picture-b.mjs'),
    import('../../agents/classifier.mjs'), import('../../agents/llm/tournament.mjs'), import('../../agents/llm/rgb-stars-step.mjs'), import('../../agents/ops/spcc-profile.mjs'),
    import('../../agents/ops/finish-field.mjs'), import('../../agents/ops/widefield-run.mjs'), import('../astro-tools.mjs'), import('../../agents/ops/sky-names-draw.mjs')]);
  const equipment = JSON.parse(fs.readFileSync(new URL('../../equipment.json', import.meta.url), 'utf8')).spcc || {};
  return {
    connect: () => bridge.createBridgeContext({ log: () => {} }),
    settings: (config) => { const b = classifier.generateBrief(config); tournament.applyDecisionMode(b, config, {}); return JSON.parse(JSON.stringify(b)); },
    prepare: prep.runDeterministicPrep,
    /** The camera's curves as preparation leaves them for run_spcc, and where. */
    curvesFile: spcc.spccCurvesFile,
    curves: (config) => { const names = spcc.resolveSpccProfile(config, equipment); return { ...spcc.loadSpccCurves(names), names }; },
    tool: (ctx, name, args, brief, store, agent = 'giga_orchestrator') => tools.TOOL_CATALOG[name].handler(ctx, store, brief, args, agent),
    gates: (ctx, store, brief, id) => tools.evaluateFinishGates(ctx, store, brief, id, 'giga_orchestrator', { mode: 'run', aesthetic: false, reference: false }),
    finalists: finalists.buildFinalists,
    pictureB: pictureB.makePictureB,
    /** A finishing step and a widefield mosaic as the commands run them, in the check's own PixInsight. */
    finish: (ctx, cmd, args) => field.finishStep(cmd, commands.finishOptions(cmd, args), { session: fn => fn(ctx) }),
    mosaic: (ctx, plan) => widefield.buildWidefield(plan, { session: fn => fn(ctx) }),
    /** The names of the objects in a finished picture: chosen, placed and drawn on a copy. */
    names: async (ctx, { master, picture, runName, options, dir }) => {
      const file = path.join(dir, 'sky-objects.json'), sky = await names.saveSkyObjects(ctx, { path: master }, file); if (sky.reason) throw new Error(sky.reason);
      const plan = await names.makePlan(ctx, { xisf: picture, file, runName, options }); if (plan.reason) throw new Error(plan.reason);
      return { objects: sky.objects, field: JSON.parse(fs.readFileSync(file, 'utf8')).field, plan, jpg: await names.drawNames(ctx, { xisf: picture, plan, jpg: path.join(dir, 'names.jpg') }) };
    },
    /** Stretches, registers and blends the star layer that is open in PixInsight. */
    starLayer: ({ rgbConfig, starless, ref, out }) => new Promise((yes, no) => {
      const c = spawn(process.execPath, [ADD_STARS, '--skip-prep', '--rgb-config', rgbConfig, '--starless', starless, '--ref', ref, '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] }); let err = '';
      c.stderr.on('data', d => { err += d; }); c.on('error', no); c.on('close', code => (code === 0 ? yes() : no(new Error(`add-rgb-stars: ${(err.match(/Error: .*/) || [err.slice(-300)])[0]}`))));
    }),
    /** A whole run, start to export, with the stand-in as the only `claude` it can find. `home`: its own settings folder. */
    rehearse: ({ config, home, script, notes, ms, flags = [] }) => new Promise((yes, no) => {
      const bin = path.join(home, 'bin'), claude = path.join(bin, 'claude'), tmp = path.join(home, 'T'); for (const d of [bin, tmp]) fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(claude, `#!/bin/sh\nexec '${process.execPath}' '${STAND_IN}' "$@"\n`, { mode: 0o755 });
      const env = { ...process.env, HOME: home, TMPDIR: tmp, PATH: `${bin}:${process.env.PATH}`, PIX_CLAUDE_BIN: claude, PIX_STANDIN: script, PIX_STANDIN_NOTES: notes };
      const c = spawn(process.execPath, [GIGA, '--config', config, ...flags], { env, timeout: 8 * ms, stdio: ['ignore', 'pipe', 'pipe'] }); let log = '';
      for (const s of [c.stdout, c.stderr]) s.on('data', d => { log += d; }); c.on('error', no); c.on('close', (code, signal) => yes({ code: code ?? signal, log }));
    }),
    finalistStars: (config, brief) => { const p = stars.planRgbStars(config, brief); return p?.stars ? stars.makeFinalistStars(p, { log: () => {} }) : null; },
  };
}
