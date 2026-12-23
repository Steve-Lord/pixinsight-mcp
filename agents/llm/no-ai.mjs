// The switch for runs without AI (giga-run --no-ai). It lives in the environment, so programs the run starts have it too. The two
// places that start a model ask refuseAi() first: a forgotten path stops there and fails the run, even when its caller goes on.
const refused = [];

export const switchAiOff = () => { process.env.PIX_NO_AI = '1'; };
export const aiIsOff = () => process.env.PIX_NO_AI === '1';
/** What asked for a model although AI is off. */
export const refusedCalls = () => [...refused];

/** Throws when AI is switched off; `what` names who asked. */
export function refuseAi(what) {
  if (!aiIsOff()) return;
  refused.push(what); process.exitCode = 5; console.error(`  REFUSED: ${what} asked for a model in a run without AI`);
  throw new Error(`${what}: this run is without AI (--no-ai)`);
}

const NEEDS_AN_AGENT = { resumeAgent: '--resume-agent', baseRun: '--base-run', steerOut: '--steer-out', postPassOnly: '--post-pass-only', coreSpecialist: '--core-specialist' };

/** Throws when --no-ai was given together with something it cannot do. */
export function checkNoAi(opts, brief) {
  const clash = Object.keys(NEEDS_AN_AGENT).find(k => opts[k]); if (clash) throw new Error(`${NEEDS_AN_AGENT[clash]} needs an agent: it cannot be used with --no-ai`);
  const d = brief?.dataDescription || {}; if (!opts.prepOnly && d.starless && !d.narrowband) throw new Error('--no-ai cannot make a starless picture from colour data: there are no stretches to choose from');
}

/** Stands in for the critic while the stretches are made: `first` wins its comparisons (and ghs3, when it is one of ghs3's), the rest are ties. */
export const withoutAiCompare = first => async (a, b) => {
  const wins = id => id === first || (id === 'ghs3' && first.startsWith('ghs-'));
  return { winner: wins(a.id) ? a.id : wins(b.id) ? b.id : 'tie', confidence: 'low', reasons: ['without AI'], agreed: null };
};
