// The only place where the same-image check touches the processing code. When a cleanup step moves or renames something,
// this file follows and the cases stay as they are. Load it after HOME points at the throwaway folder.
export async function loadStack() {
  const [bridge, tools, prep, finalists, classifier, tournament, stars] = await Promise.all([
    import('../../agents/ops/bridge.mjs'), import('../../agents/llm/tools.mjs'), import('../../agents/llm/deterministic-prep.mjs'), import('../../agents/llm/finalists.mjs'),
    import('../../agents/classifier.mjs'), import('../../agents/llm/tournament.mjs'), import('../../agents/llm/rgb-stars-step.mjs')]);
  return {
    connect: () => bridge.createBridgeContext({ log: () => {} }),
    settings: (config) => { const b = classifier.generateBrief(config); tournament.applyDecisionMode(b, config, {}); return JSON.parse(JSON.stringify(b)); },
    prepare: prep.runDeterministicPrep,
    tool: (ctx, name, args, brief, store, agent = 'giga_orchestrator') => tools.TOOL_CATALOG[name].handler(ctx, store, brief, args, agent),
    gates: (ctx, store, brief, id) => tools.evaluateFinishGates(ctx, store, brief, id, 'giga_orchestrator', { mode: 'run', aesthetic: false, reference: false }),
    finalists: finalists.buildFinalists,
    finalistStars: (config, brief) => { const p = stars.planRgbStars(config, brief); return p?.stars ? stars.makeFinalistStars(p, { log: () => {} }) : null; },
  };
}
