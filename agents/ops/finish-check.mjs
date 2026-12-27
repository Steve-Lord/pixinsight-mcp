// The last look at a finished starless nebula before its stars go on: measured once more, brought back where the later steps moved it, and
// what is still off its goals is named.
import { measureFinish, offGoal } from './finish-measure.mjs';
import { TOLERANCE } from '../llm/finish-goals.mjs';
import { offOwn, settleGalaxy } from './galaxy-colour.mjs';
import { settleHydrogen } from './hydrogen-colour.mjs';
import { innerDetail, raiseDetail } from './larger-detail.mjs';
import { brightGoal, easeTop, settleTone } from './tone.mjs';
import { mixGases, settleTwoColours } from './two-colours.mjs';

/** The colour step for these goals: one mix of two gases, red and teal apart, the colours of a galaxy, or one strength and hue for hydrogen. */
export const settleGases = (img, goals) => goals.mix ? mixGases(img, goals.mix) : goals.red ? settleTwoColours(img, { sky: goals.sky, red: goals.red.strength, hue: goals.red.hue, teal: goals.teal.strength, tealHue: goals.teal.hue }) : goals.levels === 'galaxy' ? settleGalaxy(img, goals) : settleHydrogen(img, goals);

/** The inner disc of a galaxy keeps this much of the contrast it had after the stretch; what is missing comes back in so many rounds. */
const KEPT = 0.9, ROUNDS = 3;

/** `wanted`: levels as settleTone takes them. `inner`: innerDetail of the stretched picture, for galaxies. Returns { ch, before, after, done, off }: done = the steps that were needed again, off = offGoal of the result. */
export function checkFinish(img, goals, wanted, steps = { settleGases, settleTone }, { inner = null } = {}) {
  const before = measureFinish(img), levels = { sky: wanted.sky, bright: brightGoal(before?.bright, wanted), brightest: (wanted.noLift || wanted.peak) && before?.brightest != null ? Math.min(wanted.brightest, before.brightest) : wanted.brightest }, all = { ...goals, bright: undefined, ...levels }, tone = ['sky', 'dark', 'bright', 'brightest'], done = [];
  let ch = img.ch; const now = () => ({ W: img.W, H: img.H, ch });
  if (inner != null) for (let i = 0, is = innerDetail(now()); i < ROUNDS && is != null && is < KEPT * inner; i++) {   // lifted high, the inner disc comes out flat; first, since it moves the levels a little
    const r = raiseDetail(now(), { gain: Math.min(1.2, inner / is - 1), grain: goals.grain, inner: true }), next = innerDetail({ ...now(), ch: r.ch }); if (!(next > is * 1.02)) break; ch = r.ch; is = next; if (!done.includes('inner detail')) done.push('inner detail');
  }
  const offOf = (c, m = measureFinish({ ...now(), ch: c })) => [...offGoal(m, all), ...(goals.own ? offOwn({ ...now(), ch: c }, goals) : [])]; let off = done.length ? offOf(ch) : offOf(ch, before); const limit = { colour: TOLERANCE.colour, hue: TOLERANCE.hue }, far = list => list.reduce((s, o) => s + Math.abs(o.is - o.wanted) / (/hue/.test(o.what) ? limit.hue : tone.includes(o.what) ? TOLERANCE.level * o.wanted : limit.colour), 0);
  const again = (name, next) => { const to = offOf(next); if (far(to) >= far(off)) return; ch = next; off = to; done.push(name); };   // a repair that brings it no nearer is not kept
  if (off.some(o => !tone.includes(o.what) && o.what !== 'grain')) again('colour', (steps.settleGases || settleGases)(now(), goals).ch);
  if (off.some(o => tone.includes(o.what))) again('tone', (steps.settleTone || settleTone)(now(), { ...wanted, faint: null, middle: null }).ch);   // after the colour: it scales the three channels alike
  if (before?.brightest != null) { const eased = easeTop(ch, { peak: wanted.peak, W: img.W, H: img.H }); if (eased !== ch) { ch = eased; done.push('bright rims'); } }   // sharpening lifts rims too thin for the blocks
  return { ch, before, after: done.length ? measureFinish(now()) : before, done, off };
}
