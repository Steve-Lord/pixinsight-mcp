// ============================================================================
// Ha and OIII from the linear colour master of a dual-band (Ha + OIII) filter, for the Seestar S50 Pro's LP filter.
//   Ha = R;  OIII = max(0, 0.7 (G - 0.36 R) + 0.3 (B - 0.28 R)), no rescaling.
// G and B record Ha at 0.36x and 0.28x of R (measured on the Rosette's Ha-only shell, 2026-12-09, and on raw
// photosites). G has the higher weight because its noise is half that of B. Reasoning: reference/narrowband-sho.md.
// The arithmetic runs in an unattended PixInsight, which carries the plate solution and header values over.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { runPixInsight } from './pi-launch.mjs';
import { readXisf } from './mosaic.mjs';
import { fitSky } from './finish-field.mjs';

export const LEAK = Object.freeze({ g: 0.36, b: 0.28 });

export const oiiiExpression = ({ g, b }) => `max(0, 0.7*($T[1] - ${g}*$T[0]) + 0.3*($T[2] - ${b}*$T[0]))`;

export function dualBandCode({ input, ha, oiii, leak, resultFile }) {
  const q = JSON.stringify;
  return `#engine v8
var RESULT = ${q(resultFile)};
function make( src, expression, id )
{
   var P = new PixelMath;
   P.expression = expression; P.useSingleExpression = true; P.rescale = false; P.truncate = true;
   P.createNewImage = true; P.showNewImage = false; P.newImageId = id;
   P.newImageColorSpace = PixelMath.Gray; P.newImageSampleFormat = PixelMath.f32;
   P.executeOn( src.mainView );
   var w = ImageWindow.windowById( id );
   if ( w.isNull ) throw new Error( "PixelMath made no " + id + " image" );
   w.keywords = src.keywords;
   if ( src.hasAstrometricSolution ) w.copyAstrometricSolution( src );
   return w;
}
var res;
try
{
   var ws = ImageWindow.open( ${q(input)} );
   if ( !ws.length ) throw new Error( "could not open the master" );
   for ( var i = 1; i < ws.length; i++ ) ws[i].forceClose();
   var src = ws[0];
   if ( src.mainView.image.numberOfChannels < 3 ) throw new Error( "needs a colour master; this one has a single channel" );
   var h = make( src, "$T[0]", "DB_Ha" ), o = make( src, ${q(oiiiExpression(leak))}, "DB_OIII" );
   var files = [ [ h, ${q(ha)} ], [ o, ${q(oiii)} ] ];
   for ( var k = 0; k < 2; k++ )
      if ( !files[k][0].saveAs( files[k][1], false, false, false, false ) ) throw new Error( "could not save " + files[k][1] );
   res = { ok: true, solved: h.hasAstrometricSolution && o.hasAstrometricSolution };
}
catch ( e ) { res = { ok: false, error: String( e.message || e ) }; }
File.writeTextFile( RESULT, JSON.stringify( res ) );
`;
}

const quantile = (sorted, p) => sorted[Math.floor(p * (sorted.length - 1))];
const sort = a => Float64Array.from(a).sort();

const curve = (u, v) => [1, u, v, u * u, u * v, v * v];
/**
 * The blocks [x, y, R, G, B] without their sky. The sky is a surface through the blocks that do not stand above it (fitSky, repeated), so
 * a slope from red to blue across the frame does not count as nebula. Where sky shows in fewer than six of the nine ninths of the
 * picture (a nebula that fills the frame, like the Rosette) it is one level, the 5th percentile. `noise`: of the red in the sky blocks.
 */
function withoutSky(blocks, W, H) {
  const at = b => curve(2 * b[0] / W - 1, 2 * b[1] / H - 1), cells = bs => new Set(bs.map(b => `${Math.floor(3 * b[0] / W)},${Math.floor(3 * b[1] / H)}`)).size, mad = v => 1.4826 * quantile(sort(v.map(Math.abs)), 0.5);
  const level = () => { const sky = [2, 3, 4].map(c => quantile(sort(blocks.map(b => b[c])), 0.05)); return { R: blocks.map(b => sky.map((s, c) => b[2 + c] - s)), noise: 0 }; };
  let sky = blocks, rest = null;
  for (let i = 0; i < 12; i++) {
    if (sky.length < 30 || cells(sky) < 6) return level();
    const { coef } = fitSky(sky, W, H, { part: 1 }); rest = b => coef.map((a, c) => b[2 + c] - at(b).reduce((s, f, k) => s + a[k] * f, 0));
    const sum = b => rest(b).reduce((s, v) => s + v, 0), mid = quantile(sort(sky.map(sum)), 0.5), s = mad(sky.map(b => sum(b) - mid)), next = blocks.filter(b => sum(b) < 1.5 * s && sum(b) > -3.5 * s);
    if (next.length === sky.length) break; sky = next;
  }
  return sky.length < 0.25 * blocks.length || cells(sky) < 6 ? level() : { R: blocks.map(rest), noise: mad(sky.map(b => rest(b)[0])) };
}

/** Lowest G/R and B/R in the bright nebula: the 10th percentile over the brightest 20 % of R blocks that stand clear of the noise (sky removed). */
export function measureLeak({ W, H, data }) {
  const n = W * H, B = 32, blocks = [];
  for (let y = 0; y + B <= H; y += B) for (let x = 0; x + B <= W; x += B) blocks.push([x + B / 2, y + B / 2, ...[0, 1, 2].map(c => {
    const v = [];
    for (let j = 0; j < B; j += 2) for (let i = 0; i < B; i += 2) v.push(data[c * n + (y + j) * W + x + i]);
    return quantile(sort(v), 0.5);
  })]);
  if (!blocks.length) return null;
  const { R: rest, noise } = withoutSky(blocks, W, H), cut = Math.max(quantile(sort(rest.map(r => r[0])), 0.8), 15 * noise), bright = rest.filter(r => r[0] >= cut);
  if (!(cut > 0) || bright.length < 8) return null;
  const low = c => quantile(sort(bright.map(r => r[c] / r[0])), 0.1);
  return { g: low(1), b: low(2) };
}

export function leakWarning(measured, used) {
  const f = v => v.toFixed(2);
  if (!measured) return `Leak check: not measured. The Rosette's factors were used (green ${f(used.g)}, blue ${f(used.b)}).`;
  if (Math.abs(measured.g - used.g) <= 0.25 * used.g && Math.abs(measured.b - used.b) <= 0.25 * used.b) return null;
  return `Leak check: this master reads green ${f(measured.g)}, blue ${f(measured.b)}, but green ${f(used.g)}, blue ${f(used.b)} were used. `
    + 'Noise or strong OIII can cause this, or the leak differs here. Compare the OIII with the colour master before relying on it.';
}

export async function dualBand({ input, outDir, name, leak = LEAK, workDir, launch = runPixInsight, readImage = readXisf }) {
  if (!fs.existsSync(input)) throw new Error(`file not found: ${input}`);
  fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(workDir, { recursive: true });
  const ha = path.join(outDir, `${name}_Ha.xisf`), oiii = path.join(outDir, `${name}_OIII.xisf`);
  const script = path.join(workDir, 'dual-band.js'), resultFile = path.join(workDir, 'dual-band-result.json');
  fs.rmSync(resultFile, { force: true });
  fs.writeFileSync(script, dualBandCode({ input, ha, oiii, leak, resultFile }));
  const run = await launch({ script, cwd: workDir, limitMin: 5 });
  if (!fs.existsSync(resultFile)) throw new Error(`dual-band: PixInsight left no result${run.timedOut ? ' in 5 min' : ''}; see ${run.log}`);
  const res = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  if (!res.ok) throw new Error(`dual-band: ${res.error}`);
  let measured = null;
  try { measured = measureLeak(readImage(input)); } catch { /* compressed or not 32-bit: the check is skipped, not the extraction */ }
  return { ha, oiii, leak, measured, warning: leakWarning(measured, leak), solved: res.solved };
}
