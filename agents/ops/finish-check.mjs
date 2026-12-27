// The last look at a finished starless nebula before its stars go on: measured once more, brought back where the later steps moved it, and
// what is still off its goals is named.
import { measureFinish, offGoal } from './finish-measure.mjs';
import { settleHydrogen } from './hydrogen-colour.mjs';
import { settleTone } from './tone.mjs';
import { settleTwoColours } from './two-colours.mjs';

/** The colour step for these goals: one strength and hue for hydrogen, or red and teal apart. */
export const settleGases = (img, goals) => goals.red ? settleTwoColours(img, { sky: goals.sky, red: goals.red.strength, hue: goals.red.hue, teal: goals.teal.strength, tealHue: goals.teal.hue }) : settleHydrogen(img, goals);

/** `wanted`: levels as settleTone takes them. Returns { ch, before, after, done, off }: done = the steps that were needed again, off = offGoal of the result. */
export function checkFinish(img, goals, wanted) {
  const before = measureFinish(img), levels = { sky: wanted.sky, bright: wanted.bright, brightest: wanted.noLift && before?.brightest != null ? Math.min(wanted.brightest, before.brightest) : wanted.brightest }, all = { ...goals, bright: undefined, ...levels }, tone = ['sky', 'dark', 'bright', 'brightest'], done = [];
  let ch = img.ch, off = offGoal(before, all); const now = () => ({ W: img.W, H: img.H, ch }), look = () => { off = offGoal(measureFinish(now()), all); };
  if (off.some(o => !tone.includes(o.what) && o.what !== 'grain')) { ch = settleGases(now(), goals).ch; done.push('colour'); look(); }
  if (off.some(o => tone.includes(o.what))) { ch = settleTone(now(), wanted).ch; done.push('tone'); look(); }   // after the colour: it scales the three channels alike
  return { ch, before, after: done.length ? measureFinish(now()) : before, done, off };
}
