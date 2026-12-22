// The only place where the same-image check touches the processing code. When a cleanup step moves or renames something,
// this file follows and the cases stay as they are. Load it after HOME points at the throwaway folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ADD_STARS = fileURLToPath(new URL('../add-rgb-stars.mjs', import.meta.url));

export async function loadStack() {
  const [bridge, tools, prep, finalists, classifier, tournament, stars, spcc, field, widefield, commands] = await Promise.all([
    import('../../agents/ops/bridge.mjs'), import('../../agents/llm/tools.mjs'), import('../../agents/llm/deterministic-prep.mjs'), import('../../agents/llm/finalists.mjs'),
    import('../../agents/classifier.mjs'), import('../../agents/llm/tournament.mjs'), import('../../agents/llm/rgb-stars-step.mjs'), import('../../agents/ops/spcc-profile.mjs'),
    import('../../agents/ops/finish-field.mjs'), import('../../agents/ops/widefield-run.mjs'), import('../astro-tools.mjs')]);
  const equipment = JSON.parse(fs.readFileSync(new URL('../../equipment.json', import.meta.url), 'utf8')).spcc || {};
  return {
    connect: () => bridge.createBridgeContext({ log: () => {} }),
    settings: (config) => { const b = classifier.generateBrief(config); tournament.applyDecisionMode(b, config, {}); return JSON.parse(JSON.stringify(b)); },
    prepare: prep.runDeterministicPrep,
    /** The camera's curves as preparation leaves them for run_spcc. */
    curves: (config) => { const names = spcc.resolveSpccProfile(config, equipment); return { ...spcc.loadSpccCurves(names), names }; },
    tool: (ctx, name, args, brief, store, agent = 'giga_orchestrator') => tools.TOOL_CATALOG[name].handler(ctx, store, brief, args, agent),
    gates: (ctx, store, brief, id) => tools.evaluateFinishGates(ctx, store, brief, id, 'giga_orchestrator', { mode: 'run', aesthetic: false, reference: false }),
    finalists: finalists.buildFinalists,
    /** A finishing step and a widefield mosaic as the commands run them, in the check's own PixInsight. */
    finish: (ctx, cmd, args) => field.finishStep(cmd, commands.finishOptions(cmd, args), { session: fn => fn(ctx) }),
    mosaic: (ctx, plan) => widefield.buildWidefield(plan, { session: fn => fn(ctx) }),
    /** Stretches, registers and blends the star layer that is open in PixInsight. */
    starLayer: ({ rgbConfig, starless, ref, out }) => new Promise((yes, no) => {
      const c = spawn(process.execPath, [ADD_STARS, '--skip-prep', '--rgb-config', rgbConfig, '--starless', starless, '--ref', ref, '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] }); let err = '';
      c.stderr.on('data', d => { err += d; }); c.on('error', no); c.on('close', code => (code === 0 ? yes() : no(new Error(`add-rgb-stars: ${(err.match(/Error: .*/) || [err.slice(-300)])[0]}`))));
    }),
    finalistStars: (config, brief) => { const p = stars.planRgbStars(config, brief); return p?.stars ? stars.makeFinalistStars(p, { log: () => {} }) : null; },
  };
}
