// ============================================================================
// SPCC profile — which filter / QE / white-reference curves SPCC uses.
//
// Curves are read BY NAME from PixInsight's own spectrum databases
// (library/filters.xspd, library/white-references.xspd), so any filter set PI
// ships (Canon Full Spectrum, Seestar-LP, ZWO, ...) works without copying data.
//
// Mono masters: equipment.json `spcc` (overridable by config.spcc).
// Colour (OSC / DSLR) master (files.RGB): config.spcc is REQUIRED, because the
// equipment.json profile describes mono R/G/B filters. DSLR/OSC curves in the
// PI database already include the sensor response, so QE defaults to
// "Ideal QE curve".
// ============================================================================
import fs from 'fs';
import path from 'path';

export const PI_LIBRARY_DIR = process.env.PIXINSIGHT_LIBRARY || '/Applications/PixInsight/library';

/** Where a run keeps the camera curves its preparation resolved, for the run's own run_spcc. */
export const spccCurvesFile = runDir => path.join(runDir, 'prep', 'spcc-curves.json');
/** The curves file a run's tools use: its own, else that of the run a warm start began from; null when neither has one. */
export function curvesOfRun(runDir, baseRun = null) {
  if (!runDir) return null;
  return [spccCurvesFile(runDir), ...(baseRun ? [spccCurvesFile(path.join(path.dirname(runDir), baseRun))] : [])].find(f => fs.existsSync(f)) || null;
}

const unescapeXml = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Map name -> comma-separated "wavelength,value,..." data for every <tag name=.. data=..> element. */
export function parseXspd(xml, tag) {
  const out = new Map();
  const re = new RegExp(`<${tag}\\b([^>]*)/?>`, 'g');
  let m;
  while ((m = re.exec(xml))) {
    const name = /\bname="([^"]*)"/.exec(m[1]);
    const data = /\bdata="([^"]*)"/.exec(m[1]);
    if (name && data) out.set(unescapeXml(name[1]), data[1]);
  }
  return out;
}

/** Resolve curve NAMES for SPCC. equip = equipment.json `spcc` block (may be {}). */
export function resolveSpccProfile(config, equip = {}) {
  const colour = !!config?.files?.RGB?.trim();
  const user = config?.spcc;
  if (colour && !user) {
    throw new Error('files.RGB (colour master) needs a config.spcc block naming its camera curves, '
      + 'e.g. "spcc": { "filterSet": "Canon Full Spectrum" } — equipment.json describes mono R/G/B filters.');
  }
  const s = colour ? { ...user } : { ...equip, ...(user || {}) };
  const set = s.filterSet || (colour ? '' : 'Astronomik Deep Sky');
  const ch = k => s[k === 'R' ? 'red' : k === 'G' ? 'green' : 'blue'] || (set ? `${set} ${k}` : '');
  const p = {
    filterSet: set || null,
    red: ch('R'), green: ch('G'), blue: ch('B'),
    qe: s.sensorQE || (colour ? 'Ideal QE curve' : 'Sony IMX411/455/461/533/571'),
    whiteRef: s.whiteReference || 'Average Spiral Galaxy',
  };
  for (const k of ['red', 'green', 'blue']) {
    if (!p[k]) throw new Error(`config.spcc needs "filterSet" or "${k}" (a filter name from PixInsight's filters.xspd)`);
  }
  return p;
}

function closest(names, want) {
  const w = want.toLowerCase().split(/\W+/).filter(Boolean);
  return [...names].map(n => [n, w.filter(t => n.toLowerCase().includes(t)).length])
    .filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n]) => n);
}

/** Load curve DATA for a resolved profile from PI's databases. Throws naming any missing curve. */
export function loadSpccCurves(profile, libDir = PI_LIBRARY_DIR) {
  const filters = parseXspd(fs.readFileSync(path.join(libDir, 'filters.xspd'), 'utf-8'), 'Filter');
  const whites = parseXspd(fs.readFileSync(path.join(libDir, 'white-references.xspd'), 'utf-8'), 'WhiteRef');
  const get = (db, name, what) => {
    const d = db.get(name);
    if (!d) throw new Error(`SPCC ${what} curve "${name}" not found in PixInsight database. Close matches: ${closest(db.keys(), name).join(' | ') || '(none)'}`);
    return d;
  };
  return {
    red: get(filters, profile.red, 'red filter'),
    green: get(filters, profile.green, 'green filter'),
    blue: get(filters, profile.blue, 'blue filter'),
    qe: get(filters, profile.qe, 'sensor QE'),
    whiteRef: get(whites, profile.whiteRef, 'white reference'),
  };
}
