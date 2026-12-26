// Same-image check: the small images the tool cases work on, cut once from the saved runs. Once made they are inputs like
// the masters: kept, fingerprinted, never made again (a new one would need new references).
import fs from 'node:fs';
import path from 'node:path';

const SIZE = 1200;
export const PIECE_AT = [480, 1300];   // left, top: the Rosette's west rim, with sky, shell and stars
const G = 'rosette-rgb/run/giga_orchestrator', H = 'rosette-hoo/run', at = (d, n) => `${d}/variant_0${n}/image.xisf`;
export const WHOLE = { FULL_LIN: 'rosette-rgb/master_RGB.xisf', FULL_NEB: at(G, 8), FULL_FIN: at(G, 9), FULL_HOO: at(`${H}/giga_orchestrator`, 7) };
const PIECES = { NEB: at(G, 8), NEB2: at(G, 5), STR: at(G, 7), PAL: at(`${H}/giga_orchestrator`, 3), HA: `${H}/prep/FILTER_Ha.xisf`, OX: `${H}/prep/FILTER_O.xisf`, STH: `${H}/prep/stars_linear_H.xisf` };
/** A leaning filament of `height` on `sky`, a fine pattern instead of noise, and what in `from` stands far above its level (stars). */
const filament = (sky, height, from) => `${sky}+${height}*exp(0-((x()-0.45*w()-0.3*(y()-0.5*h()))/(0.04*w()))^2)+0.00008*sin(12.9898*x()+78.233*y())*sin(39.425*x()-11.135*y())+max(0,${from}-1.1*med(${from}))`;
const MONO = { mR: '$T[0]', mG: '$T[1]', mB: '$T[2]', mL: '($T[0]+$T[1]+$T[2])/3', mH: 'max(0,$T[0]-0.5*$T[1])+0.002', mO: 'max(0,0.6*$T[1]+0.6*$T[2]-0.3*$T[0])+0.002', mS: '0.4*$T[0]+0.1*$T[1]',
  mVH: filament('0.043+0.0004*x()/w()-0.0002*y()/h()', 0.0016, '$T[0]'), mVO: filament('0.03-0.0002*x()/w()+0.0003*y()/h()', 0.0009, '$T[1]') };

const PANELS = { PA: [[0, 900], ['$T[0]', '$T[1]', '$T[2]']], PB: [[400, 1500], ['0.9*$T[0]+0.0004', '$T[1]+0.0002', '1.2*$T[2]']], PC: [[800, 2300], ['1.1*$T[0]+0.0003', '1.1*$T[1]+0.0003', '1.1*$T[2]+0.0003']] };   // PC shares sky with PB only

const math = (id, expression, newId = null) => `var P=new PixelMath; P.expression='${expression}'; P.useSingleExpression=true; ${newId ? `P.createNewImage=true; P.newImageId='${newId}'; P.newImageColorSpace=PixelMath.prototype.Gray; ` : ''}P.executeOn(ImageWindow.windowById('${id}').mainView); 'ok';`;
const crop = ([x, y] = PIECE_AT) => `var w=ImageWindow.windowById('A'), i=w.mainView.image, P=new Crop; P.noGUIMessages=true; try { if (w.hasAstrometricSolution) w.clearAstrometricSolution(); } catch (_e) {} P.mode=Crop.prototype.AbsolutePixels; P.leftMargin=-${x}; P.topMargin=-${y}; P.rightMargin=-(i.width-${x + SIZE}); P.bottomMargin=-(i.height-${y + SIZE}); P.executeOn(w.mainView); 'ok';`;

/** Makes what is missing in `inputs`/fixtures; returns the names made. */
export async function makeFixtures({ io, stack, ctx, inputs }) {
  const dir = path.join(inputs, 'fixtures'), file = n => path.join(dir, `${n}.xisf`), made = []; fs.mkdirSync(dir, { recursive: true });
  const want = async (n, from, work, view = 'A') => { if (fs.existsSync(file(n))) return; await io.closeAll(); await io.open(from, 'A'); await work(); await io.save(view, `${file(n)}.part.xisf`); fs.renameSync(`${file(n)}.part.xisf`, file(n)); made.push(n); };
  for (const [n, f] of Object.entries(WHOLE)) if (!fs.existsSync(file(n))) { fs.copyFileSync(path.join(inputs, f), file(n), fs.constants.COPYFILE_FICLONE); made.push(n); }
  const solve = async () => { const o = await stack.tool(ctx, 'run_plate_solve', { view_id: 'A', center_ra: 97.98, center_dec: 4.94, pixel_scale: 2.37 }, {}, null); if (await io.js(`String(ImageWindow.windowById('A').hasAstrometricSolution)`) !== 'true') throw new Error(`the piece could not be plate-solved: ${o?.text ?? o}`); };
  await want('LIN', path.join(inputs, 'rosette-rgb/master_RGB.xisf'), async () => { await io.js(crop()); await solve(); });
  for (const [n, [at, e]] of Object.entries(PANELS)) await want(n, path.join(inputs, 'rosette-rgb/master_RGB.xisf'), async () => { await io.js(crop(at)); await io.js(`var P=new PixelMath; P.expression='${e[0]}'; P.expression1='${e[1]}'; P.expression2='${e[2]}'; P.useSingleExpression=false; P.executeOn(ImageWindow.windowById('A').mainView); 'ok';`); await solve(); });
  for (const [n, f] of Object.entries(PIECES)) await want(n, path.join(inputs, f), () => io.js(crop()));
  await want('LIN2', path.join(inputs, 'rosette-rgb/master_RGB.xisf'), () => io.js(crop([PIECE_AT[0] + 11, PIECE_AT[1] - 7])));
  await want('LLO', file('LIN'), () => io.js(math('A', 'max(0,$T-med($T)+0.012)')));
  await want('LSL', file('LIN'), () => io.js(`var P=new StarXTerminator; P.stars=false; P.executeOn(ImageWindow.windowById('A').mainView); 'ok';`));
  await want('LUM', file('NEB2'), () => io.js(math('A', '0.3*$T[0]+0.6*$T[1]+0.1*$T[2]', 'LUM')), 'LUM');
  await want('MSK', file('LUM'), () => io.js(math('A', 'min(1,max(0,($T-0.1)*3))')));
  for (const [n, e] of Object.entries(MONO)) await want(n, file('LIN'), () => io.js(`${math('A', e, n).replace(/'ok';$/, '')} ImageWindow.windowById('${n}').copyAstrometricSolution(ImageWindow.windowById('A')); 'ok';`), n);
  await io.closeAll(); return made;
}
