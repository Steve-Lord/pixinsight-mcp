// ============================================================================
// Runs PixInsight's own WeightedBatchPreprocessing (WBPP) on a folder of Seestar subs without its window, and judges
// the result. Validated with WBPP 3.2.2 on 2026-12-22 (20 Rosette subs, 30 s + 60 s).
//   - Drizzle and fast integration are per-group settings with no command-line name, so a "pipeline builder" script
//     sets them and then queues WBPP's standard pipeline. WBPP's "fast" drizzle (overlaps from a look-up table) is off:
//     it differs by only 1-2 % of the noise, but the exact way takes just 5-8 s more (Rosette, 425 subs, 2026-12-23).
//   - The verdict comes from WBPP's log and the masters it wrote. Its exit code is 0 even when steps failed.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { PI_BIN, piArgs, runPixInsight } from './pi-launch.mjs';

const WBPP_SCRIPT = process.env.WBPP_SCRIPT || '/Applications/PixInsight/src/scripts/BatchPreprocessing/WBPP.js';
const MARK = 'seestar-stack settings:';

export function wbppParams({ subsDir, outDir, builder }) {
  return {
    automationMode: true,
    outputDirectory: outDir,
    lightExposureTolerancePost: 60,   // seconds: one master from 10 to 60 s subs
    autoIntegrationMode: false,       // WBPP turns fast integration (no local normalisation or drizzle) on at 200 subs
    usePipelineBuilderScript: true,
    pipelineBuilderScriptFile: builder,
    dir: subsDir,
  };
}

/** Runs inside WBPP. The marker line proves it ran: when it fails, WBPP carries on with its own defaults. */
export function builderScript({ drizzle }) {
  return `var __groups = engine.groupsManager.groupsForMode( BPP.GroupingMode.POST ).filter( g => g.imageType == ImageType.Light );
for ( let g of __groups )
{
   g.enableFastIntegration( false, true );
   g.${drizzle ? 'enableDrizzle();\n   g.setDrizzleFast( false )' : 'disableDrizzle()'};
   console.noteln( "${MARK} files=" + g.fileItems.length + " drizzle=" + g.isDrizzleEnabled() );
}
engine.pipelineManager.buildPipelineForLight();
`;
}

/** Only there to end a hung run: about 4x the 42.5 minutes that 760 subs took on 2026-12-22 (M5 Pro). */
export const limitMinutes = n => Math.round(15 + 0.2 * n);

export function readWbppLog(text) {
  const lines = text.split('\n').map(l => l.replace(/^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] /, ''));
  const grab = re => lines.flatMap(l => { const m = l.match(re); return m ? [m[1]] : []; });
  const at = lines.findIndex(l => /^\*\* \d+ frame\(s\) excluded from the execution:/.test(l));
  const n = at < 0 ? 0 : parseInt(lines[at].slice(3), 10);
  return {
    finished: lines.some(l => /^\d+ operation\(s\) completed, /.test(l)) && !lines.some(l => l.includes('The execution was interrupted before its completion')),
    configured: lines.some(l => l.startsWith(MARK)),
    notStarted: grab(/^\*\*\* Error: The automation run has not been started(?:: )?(.*)$/)[0] ?? null,
    crop: grab(/^Autocrop: the applied crop region is (.*)$/)[0] ?? null,
    failed: grab(/^\*\*\* Failed: (.*)$/), canceled: grab(/^\*\* Canceled: (.*)$/),
    excluded: lines.slice(at + 1, at + 1 + n).map(l => { const i = l.indexOf(' -- '); return i < 0 ? { file: l, reason: '' } : { file: l.slice(0, i), reason: l.slice(i + 4) }; }),
  };
}

export function wbppVerdict({ log, masterDir, drizzle }) {
  const r = readWbppLog(log), base = { ok: false, solved: false, reason: null, cropped: null, full: null, excluded: r.excluded, crop: r.crop };
  const fail = reason => ({ ...base, reason });
  if (r.notStarted !== null) return fail(`WBPP did not start: ${r.notStarted}`);
  if (!r.finished) return fail('WBPP did not finish');
  if (!r.configured) return fail('WBPP did not apply the stacking settings (drizzle, fast integration)');
  const unsolved = r.failed.filter(f => f.startsWith('Astrometric solution')), bad = r.failed.filter(f => !unsolved.includes(f)).concat(r.canceled);
  if (bad.length) return fail(`WBPP step failed: ${bad.join('; ')}`);
  const tail = drizzle ? '_drizzle_1x.xisf' : '_RGB.xisf';
  const names = (fs.existsSync(masterDir) ? fs.readdirSync(masterDir) : []).filter(f => f.startsWith('masterLight') && f.endsWith(tail));
  if (!names.length) return fail(`WBPP wrote no ${drizzle ? 'drizzled ' : ''}master`);
  if (names.length > 1) return fail(`WBPP wrote ${names.length} masters instead of one: ${names.join(', ')}`);
  const full = path.join(masterDir, names[0]), crop = full.replace(/\.xisf$/, '_autocrop.xisf');
  return { ...base, ok: true, solved: !unsolved.length, full, cropped: fs.existsSync(crop) ? crop : full };
}

const filesIn = workDir => ({ outDir: path.join(workDir, 'out'), builder: path.join(workDir, 'wbpp-settings.js') });

/** The command runWbpp starts, for --dry-run. */
export const wbppCommand = ({ subsDir, workDir }) => [PI_BIN, ...piArgs(WBPP_SCRIPT, wbppParams({ subsDir, ...filesIn(workDir) }))].map(a => (/[^\w@%+=:,./-]/.test(a) ? `'${a}'` : a)).join(' ');

export async function runWbpp({ subsDir, workDir, n, drizzle, launch = runPixInsight }) {
  const { outDir, builder } = filesIn(workDir);
  fs.writeFileSync(builder, builderScript({ drizzle }));
  const run = await launch({ script: WBPP_SCRIPT, params: wbppParams({ subsDir, outDir, builder }), cwd: workDir, limitMin: limitMinutes(n) });
  const logDir = path.join(outDir, 'logs'), name = fs.existsSync(logDir) ? fs.readdirSync(logDir).filter(f => f.endsWith('.log')).sort().at(-1) : null;
  const logFile = name ? path.join(logDir, name) : null, fail = reason => ({ ok: false, solved: false, reason, cropped: null, full: null, excluded: [], logFile, minutes: run.minutes });
  if (run.timedOut) return fail(`stopped after the ${limitMinutes(n)} min time limit`);
  if (!logFile) return fail(`WBPP left no log; see ${run.log}`);
  return { ...wbppVerdict({ log: fs.readFileSync(logFile, 'utf8'), masterDir: path.join(outDir, 'master'), drizzle }), logFile, minutes: run.minutes };
}
