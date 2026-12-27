// The yardstick for colours, the same for raw data (agents/llm/stretch-plan.mjs) and for finished pictures (finish-measure.mjs). Imports nothing.
const ramp = (v, lo, hi) => { const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

/** By which part of itself red is above the next strongest channel; 0 where it does not lead. */
export const redExcess = (r, g, b) => (r > 0 ? Math.max(0, r - Math.max(g, b)) / r : 0);
/** How far red leads at a place, 0 to 1: glowing hydrogen has all of it, pink with blue light in it little, dust and blue nebulae none. */
export const redLead = (r, g, b) => ramp(redExcess(r, g, b), 0.05, 0.25);
/** Hue in degrees, -180 to 180, 0 = red. */
export const hueOf = (r, g, b) => { const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); if (!(d > 0)) return 0; const h = 60 * (hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d); return h > 180 ? h - 360 : h; };
