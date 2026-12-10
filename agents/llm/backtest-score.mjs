// Scoring and pair drawing for scripts/backtest-critic.mjs (pure).
// Pass bar (spec section 1, plus a floor so an all-"tie" critic cannot pass):
//   no known pair wrong, at least 6 of 8 right, no judge errors, swap consistency >= 0.80 in every set.

const RIGHT_FLOOR = 6;
const CONSISTENCY_BAR = 0.8;

export function scoreBacktest({ known = [], consistency = [] }) {
  let right = 0, ties = 0, wrong = 0, wrongConfident = 0, errors = 0;
  for (const k of known) {
    const v = k.verdict || {};
    if (v.error) errors++;
    if (v.winner === k.better) right++;
    else if (v.winner === k.worse) { wrong++; if (v.confidence === 'medium' || v.confidence === 'high') wrongConfident++; }
    else ties++;
  }
  const bySet = {};
  for (const c of consistency) {
    if (c.error) { errors++; continue; }   // a failed judge says nothing about position bias
    (bySet[c.set] ||= []).push(!!c.agreed);
  }
  const rate = Object.fromEntries(Object.entries(bySet).map(([s, a]) => [s, Math.round((a.filter(Boolean).length / a.length) * 1000) / 1000]));
  const pass = wrong === 0 && right >= Math.min(RIGHT_FLOOR, known.length) && errors === 0
    && Object.values(rate).every(r => r >= CONSISTENCY_BAR);
  return { right, ties, wrong, wrongConfident, errors, consistency: rate, pass };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Up to n distinct pairs, each from inside one run (same palette and framing), drawn with a seeded shuffle.
 * `same(x, y)` drops pairs of identical images.
 */
export function drawWithinRunPairs(runs, n, seed, { same = () => false } = {}) {
  const all = [];
  for (const items of Object.values(runs)) {
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      if (!same(items[i], items[j])) all.push([items[i], items[j]]);
    }
  }
  const rnd = mulberry32(seed);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return all.slice(0, n);
}

export function plannedCalls({ known, info, consistency, models }) {
  return (known + info + consistency) * 2 * models;
}
