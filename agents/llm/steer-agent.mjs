// Agent route for a steer (spec docs/superpowers/specs/2026-12-11-steering-design.md "Agent steers"): a short
// giga-run warm start from the candidate's image, with the user's words as the touch-up request, at most 30 turns,
// no start-up cleanup (it must never push the user's runs out), and its finish written to the steer folder instead
// of the finalists and the <target>_giga export.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GIGA = path.join(__dirname, 'giga-run.mjs');
export const AGENT_STEER_MAX_TURNS = 45;   // 30 ran out on IC1805 steer E (four asks plus a gate repair)

export function steerIntent(from, words) {
  return `USER STEER from ${from.label} (${from.how || 'image from this run'}): "${words}".
Start from this image. Fix each problem the words point at, in the part of the frame they name: the words may describe problems rather than give orders.
For each one, preview that area before and after (save_and_show_preview, region corner_tl|tr|bl|br, center or {x,y,w,h}) and make a change the user will see there. Leave the rest of the image as it is.
If a problem cannot be fixed with your tools, say so in the finish notes; do not make a token change instead. Then save_variant and finish.
The user judges the result by eye: finish gates and side-by-side checks are advice here, not goals.`;
}

/** Warm-start rules for a steer (giga-run --steer-out), in place of the conservative touch-up rules (2026-12-15). */
export const STEER_RULES = `RULES (steer):
- Work only where the request points; leave what it does not ask about as it is.
- Stars and object are processed apart. \`rgb\` is the starting image WITH its stars; \`starless\` and \`stars\` are its starless and star layers.
  Every stretch, lift, curve, contrast or colour change to the nebula, galaxy or sky goes on \`starless\`, never on \`rgb\`
  (object stretches on a starred image are refused: they brighten and swell the stars).
- Then put the stars back: check_star_layer_integrity(view_id="stars"), then star_protected_blend(target_id="starless", stars_id="stars").
  Smaller or fainter stars: strength below 1 and reduction 1.3-2.0. Stars the request does not mention: strength 1, reduction 1.
  The blended \`starless\` view is the result: save_variant and finish on it.
- Make each change visible where it was asked for: compare a before and after preview of that area.
- A low-coverage zone (a darker, noisier or tinted band or wedge from fewer subs): level_coverage on \`starless\`, after every curve; do not crop it away,
  and never mask the zone for its own curves or colour (a mask edge across the sky shows as a line). crop_edges (at most 6 % per side) is for a thin
  single-night strip only. Sky changes go on the whole sky alike.
- A colour cast over the whole sky (teal, green, blue, warm): run_background_neutralization on \`starless\` (it references the empty sky).
- Order on \`starless\`: curves, levels and colour first; then level_coverage (whenever the frame has low-coverage edges); then run_background_neutralization; then star_protected_blend.
  A curve after the sky passes brings the edge tint back.
- A change placed in one part of the frame: region_mask (corner, side, rect, or one side of a straight line), apply_mask, then curves or levels, remove_mask.
- Do NOT re-stretch from linear, re-combine channels or rebuild the image.
- Anything you could not fix goes in the finish notes, in plain words.`;

/** The steer rules; a starless deliverable (narrowband with RGB stars, 2026-12-17) works on `starless` only: the RGB
 *  stars go on at export, and the star tools refuse a blend on such a run. */
export function steerRules({ starlessDeliverable = false } = {}) {
  if (!starlessDeliverable) return STEER_RULES;
  const stars = STEER_RULES.slice(STEER_RULES.indexOf('- Then put the stars back:'), STEER_RULES.indexOf('- Make each change visible'));
  return STEER_RULES
    .replace(stars, '- Starless deliverable: work on `starless` only and never blend stars; the RGB stars are added after the finish.\n  save_variant and finish on `starless`.\n')
    .replace('then run_background_neutralization; then star_protected_blend.', 'then run_background_neutralization.');
}

/** The run's RGB star registration (finalists.json starsReg) for a steer of a starless deliverable, or null. */
export function steerStarsReuse({ outputDir, targetName, baseRunId, exists = fs.existsSync }) {
  if (!outputDir) return null;
  const f = path.join(outputDir, `${targetName}_${String(baseRunId || '').split('_').pop()}_finalists.json`);
  if (!fs.existsSync(f)) return null;
  try {
    const reg = JSON.parse(fs.readFileSync(f, 'utf8')).starsReg;
    return reg && exists(reg) ? reg : null;
  } catch { return null; }
}

export function agentSteerArgs({ configPath, runId, from, words, outDir, maxTurns = AGENT_STEER_MAX_TURNS }) {
  return [GIGA, '--config', configPath, '--base-run', runId, '--base-image', from.xisf, '--intent', steerIntent(from, words),
    '--max-turns', String(maxTurns), '--steer-out', outDir, '--keep-runs', '1000',
    ...(from.starless && from.stars ? ['--base-starless', from.starless, '--base-stars', from.stars] : [])];
}

/** The run's config: set.configPath when known, else the config under ~/AstroWork whose files.outputDir is the run's. */
export function findRunConfig(set, { roots = [path.join(os.homedir(), 'AstroWork')] } = {}) {
  if (set.configPath) return set.configPath;
  for (const root of roots) {
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(root, d.name)); } catch { continue; }
    for (const d of [root, ...dirs]) {
      let files = [];
      try { files = fs.readdirSync(d).filter(f => f.endsWith('.json')); } catch { continue; }
      for (const f of files.sort()) {
        try { if (path.resolve(JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')).files?.outputDir || '') === path.resolve(set.outputDir)) return path.join(d, f); } catch { /* not a config */ }
      }
    }
  }
  return null;
}

function runNode(args) {
  return new Promise((resolve) => {
    let tail = '';
    const keep = (d) => { tail = (tail + d.toString()).slice(-4000); };
    const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 45 * 60 * 1000 });
    p.stdout.on('data', keep); p.stderr.on('data', keep);
    p.on('close', (code) => resolve({ code, tail }));
    p.on('error', (e) => resolve({ code: -1, tail: e.message }));
  });
}

/** @returns {{ xisf, summary }} the agent's finish in outDir; throws with the run's last lines when it fails. */
export async function agentSteer({ set, from, words, outDir }, { run = runNode, roots } = {}) {
  const configPath = findRunConfig(set, roots ? { roots } : undefined);
  if (!configPath) throw new Error(`no config found for ${set.runId} (no config under ~/AstroWork has outputDir ${set.outputDir})`);
  fs.mkdirSync(outDir, { recursive: true });
  const r = await run(agentSteerArgs({ configPath, runId: set.runId, from: from[0], words, outDir }));
  const xisf = path.join(outDir, 'image.xisf');
  if (r.code !== 0 || !fs.existsSync(xisf)) {
    const last = String(r.tail || '').trim().split('\n').slice(-3).join(' | ');
    throw new Error(`agent steer failed (exit ${r.code}): ${last || 'no output'}`);
  }
  let summary = 'agent steer';
  try { summary = JSON.parse(fs.readFileSync(path.join(outDir, 'steer-result.json'), 'utf8')).summary || summary; } catch { /* default */ }
  if (/RECOVERED best-effort/i.test(summary)) summary = 'agent steer (best effort: its finish did not pass the gates)';
  return { xisf, summary };
}
