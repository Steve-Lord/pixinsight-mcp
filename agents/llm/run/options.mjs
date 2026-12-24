// The options of a run on the command line. `unknown` lists what nothing understands (also an option without its value).

export function parseRunOptions(args) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config' && args[i + 1]) opts.configPath = args[++i];
    else if (args[i] === '--intent' && args[i + 1]) opts.intent = args[++i];
    else if (args[i] === '--base-run' && args[i + 1]) opts.baseRun = args[++i];   // B1 warm-start
    else if (args[i] === '--keep-runs' && args[i + 1]) opts.keepRuns = parseInt(args[++i], 10);   // WI-24
    else if (args[i] === '--base-image' && args[i + 1]) opts.baseImage = args[++i];   // steer: warm-start from this image of --base-run
    else if (args[i] === '--max-turns' && args[i + 1]) opts.maxTurns = parseInt(args[++i], 10);   // steer: turn cap
    else if (args[i] === '--base-starless' && args[i + 1]) opts.baseStarless = args[++i];   // steer: the base image's starless layer
    else if (args[i] === '--base-stars' && args[i + 1]) opts.baseStars = args[++i];   // steer: the base image's star layer
    else if (args[i] === '--steer-out' && args[i + 1]) opts.steerOut = args[++i];   // steer: write the finish here; no finalists, no export
    else if (args[i] === '--steer-from' && args[i + 1]) opts.steerFrom = args[++i];   // steer: what the user calls the base image, e.g. "A (agent finish)"
    else if (args[i] === '--core-specialist') opts.coreSpecialist = true;   // C-tier phase 1
    else if (args[i] === '--post-pass-only' && args[i + 1]) { opts.postPassOnly = args[++i]; opts.coreSpecialist = true; }   // WI-27: run ONLY the core-specialist post-pass on an existing run
    else if (args[i] === '--decision-mode' && args[i + 1]) opts.decisionMode = args[++i];   // gates|tournament, instead of the config's decisionMode
    else if (args[i] === '--no-ai') opts.noAi = true;   // fixed finishing steps instead of agents; the user chooses
    else if (args[i] === '--dry-run') opts.dryRun = true;
    else if (args[i] === '--keep-windows') opts.keepWindows = true;
    else if (args[i] === '--prep-only') opts.prepOnly = true;   // run prep (align/gradient/solve/SPCC/stretch), report, exit before the agents
    else if (args[i] === '--resume-agent' && args[i + 1]) opts.resumeAgent = args[++i];   // WI-07b
    else if (args[i] === '--approve') {   // WI-01: copy the final XISF to ~/.pixinsight-mcp/approved/<class>/ + register it
      opts.approve = true;
      if (args[i + 1] && !args[i + 1].startsWith('--')) opts.approveRunId = args[++i];
    }
    else if (/^--(model|effort)-./.test(args[i]) && args[i + 1]) i++;   // agent-models.mjs reads these
    else (opts.unknown ||= []).push(args[i]);
  }
  return opts;
}
