// Tournament mode: the profile's values are LIMITS (spec section 3). The agent may go gentler, never stronger.
// Today, in gates mode, a tool input overrides the profile (resolveMaskedGalaxyParams), so a run could exceed the
// values the user tuned (agentic_ghs3d: LHE radius 80 / amount 0.36 against a profile of 128 / 0.2). Pure.
//   - masked_galaxy_finish: per LHE pass amount <= , radius >= , slope <= the profile's (and no more passes);
//     hdrmt_layers, colour_contrast_local/global and lane_warmth <= the profile's. Unset keys keep MASKED_AGENT_CAPS.
//   - multi_scale_enhance: optional profile.limits.lhe_amount / lhe_min_radius / hdrmt_layers.
//   - run_hdrmt: optional profile.limits.hdrmt_layers.
//   - adjust_levels: optional profile.limits.min_sky (no default: the user often wants a darker sky than GHS gives).

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function resolveLimits(brief) {
  const prof = brief?.processingProfile || {};
  const l = prof.limits || {};
  return {
    maskedGalaxy: prof.masked_galaxy || null,
    lhe_amount: num(l.lhe_amount),
    lhe_min_radius: num(l.lhe_min_radius),
    hdrmt_layers: num(l.hdrmt_layers),
    min_sky: num(l.min_sky),
  };
}

/** Limit resolved masked_galaxy params to the profile block. Returns { params, limited: ['what from->to', ...] }. */
export function limitMaskedGalaxyParams(params, profileBlock) {
  const prof = profileBlock || {}, out = { ...params, lhe: (params.lhe || []).map(x => x.slice()) }, limited = [];
  if (Array.isArray(prof.lhe) && prof.lhe.length) {
    if (out.lhe.length > prof.lhe.length) { limited.push(`lhe: ${out.lhe.length} passes -> ${prof.lhe.length}`); out.lhe = out.lhe.slice(0, prof.lhe.length); }
    out.lhe.forEach((x, i) => {
      const [pr, pa, ps] = prof.lhe[i] || [];
      if (num(pr) != null && x[0] < pr) { limited.push(`lhe[${i}] radius ${x[0]}->${pr}`); x[0] = pr; }
      if (num(pa) != null && x[1] > pa) { limited.push(`lhe[${i}] amount ${x[1]}->${pa}`); x[1] = pa; }
      if (num(ps) != null && x[2] > ps) { limited.push(`lhe[${i}] slope ${x[2]}->${ps}`); x[2] = ps; }
    });
  }
  for (const k of ['hdrmt_layers', 'colour_contrast_local', 'colour_contrast_global', 'lane_warmth']) {
    const lim = num(prof[k]);
    if (lim != null && num(out[k]) != null && out[k] > lim) { limited.push(`${k} ${out[k]}->${lim}`); out[k] = lim; }
  }
  return { params: out, limited };
}

// multi_scale_enhance defaults (agents/ops/compound-enhance.mjs), needed to judge a scale the input leaves unset.
const MSE_SCALES = [['fine', 24, 0.20], ['mid', 48, 0.30], ['large', 100, 0.30]];
const MSE_HDRMT_LAYERS = 5;

export function limitMultiScale(input, limits) {
  const out = { ...input }, limited = [];
  for (const [s, defR, defA] of MSE_SCALES) {
    const rk = `lhe_${s}_radius`, ak = `lhe_${s}_amount`;
    const r = num(out[rk]) ?? defR, a = num(out[ak]) ?? defA;
    if (limits.lhe_min_radius != null && r < limits.lhe_min_radius) {
      if (a !== 0) { limited.push(`${s} scale off (radius ${r} < ${limits.lhe_min_radius})`); out[ak] = 0; }
      continue;
    }
    if (limits.lhe_amount != null && a > limits.lhe_amount) { limited.push(`${ak} ${a}->${limits.lhe_amount}`); out[ak] = limits.lhe_amount; }
  }
  if (limits.hdrmt_layers != null && out.do_hdrmt !== false) {
    const L = num(out.hdrmt_layers) ?? MSE_HDRMT_LAYERS;
    if (L > limits.hdrmt_layers) { limited.push(`hdrmt_layers ${L}->${limits.hdrmt_layers}`); out.hdrmt_layers = limits.hdrmt_layers; }
  }
  return { input: out, limited };
}

export function limitHdrmt(input, limits) {
  if (limits.hdrmt_layers == null || !(num(input.layers) > limits.hdrmt_layers)) return { input, limited: [] };
  return { input: { ...input, layers: limits.hdrmt_layers }, limited: [`layers ${input.layers}->${limits.hdrmt_layers}`] };
}

/** Sky after HistogramTransformation: shadows/highlights clip, then the midtones transfer function. */
export function predictLevelsSky(sky, shadows = 0, midtones = 0.5, highlights = 1) {
  const x = Math.max(0, Math.min(1, (sky - shadows) / Math.max(1e-9, highlights - shadows)));
  const m = midtones;
  if (x === 0 || x === 1 || m === 0.5) return x;
  return ((m - 1) * x) / ((2 * m - 1) * x - m);
}

export function levelsSkyRefusal(sky, input, limits) {
  if (limits.min_sky == null || num(sky) == null) return null;
  const pred = predictLevelsSky(sky, input.shadows ?? 0, input.midtones ?? 0.5, input.highlights ?? 1);
  if (pred >= limits.min_sky) return null;
  return `adjust_levels REFUSED (profile limit min_sky ${limits.min_sky}): these levels would take the sky from ${sky.toFixed(4)} to ${pred.toFixed(4)}. Use a smaller shadows clip, or leave the sky as it is.`;
}
