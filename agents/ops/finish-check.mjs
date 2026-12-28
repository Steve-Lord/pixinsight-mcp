// The last look at a finished starless nebula before its stars go on: measured once more, brought back where the later steps moved it, and
// what is still off its goals is named.
import { measureFinish, offGoal } from './finish-measure.mjs';
import { TOLERANCE } from '../llm/finish-goals.mjs';
import { settleGalaxy } from './galaxy-colour.mjs';
import { settleHydrogen } from './hydrogen-colour.mjs';
import { brightGoal, easeTop, settleTone } from './tone.mjs';
import { mixGases, settleTwoColours } from './two-colours.mjs';

/** The colour step for these goals: one mix of two gases, red and teal apart, the colours of a galaxy, or one strength and hue for hydrogen. */
export const settleGases = (img, goals) => goals.mix ? mixGases(img, goals.mix) : goals.red ? settleTwoColours(img, { sky: goals.sky, red: goals.red.strength, hue: goals.red.hue, teal: goals.teal.strength, tealHue: goals.teal.hue }) : goals.galaxy ? settleGalaxy(img, goals) : settleHydrogen(img, goals);

/** `wanted`: levels as settleTone takes them. Returns { ch, before, after, done, off }: done = the steps that were needed again, off = offGoal of the result. */
export function checkFinish(img, goals, wanted, steps = { settleGases, settleTone }) {
  const before = measureFinish(img), levels = { sky: wanted.sky, bright: brightGoal(before?.bright, wanted), brightest: (wanted.noLift || wanted.open) && before?.brightest != null ? Math.min(wanted.brightest, before.brightest) : wanted.brightest }, all = { ...goals, bright: undefined, ...levels }, tone = ['sky', 'dark', 'bright', 'brightest'], done = [];
  let ch = img.ch, off = offGoal(before, all); const now = () => ({ W: img.W, H: img.H, ch }), limit = { colour: TOLERANCE.colour, hue: TOLERANCE.hue }, far = list => list.reduce((s, o) => s + Math.abs(o.is - o.wanted) / (/hue/.test(o.what) ? limit.hue : tone.includes(o.what) ? TOLERANCE.level * o.wanted : limit.colour), 0);
  const again = (name, next) => { const to = offGoal(measureFinish({ ...now(), ch: next }), all); if (far(to) >= far(off)) return; ch = next; off = to; done.push(name); };   // a repair that brings it no nearer is not kept
  if (off.some(o => !tone.includes(o.what) && o.what !== 'grain')) again('colour', (steps.settleGases || settleGases)(now(), goals).ch);
  if (off.some(o => tone.includes(o.what))) again('tone', (steps.settleTone || settleTone)(now(), { ...wanted, faint: null, middle: null }).ch);   // after the colour: it scales the three channels alike
  if (before?.brightest != null) { const eased = easeTop(ch); if (eased !== ch) { ch = eased; done.push('bright rims'); } }   // sharpening lifts rims too thin for the blocks
  return { ch, before, after: done.length ? measureFinish(now()) : before, done, off };
}
