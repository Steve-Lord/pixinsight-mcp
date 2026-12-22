// ============================================================================
// Starter giga-run configs for astro-tools seestar-stack. Same shape as the approved Rosette tournament configs
// (2026-12-17/18): one for the colour master, and for LP data one for Ha + OIII with the colour master's stars.
// ============================================================================
import path from 'path';

const sonnet = (effort, maxTurns) => ({ model: 'sonnet', effort, fallbackModel: 'haiku', maxTurns });
const models = () => ({ giga_orchestrator: sonnet('medium', 100), gradient_agent: sonnet('low', 25), core_specialist: sonnet('medium', 25), aesthetic_critic: { model: 'opus' } });

// Curve names in the SPCC filter database, by the FILTER value the Seestar writes.
const SPCC = {
  LP: { red: 'Seestar-LP-R', green: 'Seestar-LP-G', blue: 'Seestar-LP-B' },
  IRCUT: { red: 'Sony Color Sensor R-UVIRcut', green: 'Sony Color Sensor G-UVIRcut', blue: 'Sony Color Sensor B-UVIRcut' },
};

/** null when there are no colour-calibration curves for the filter. */
export function rgbConfig({ name, filter, master, outDir, pixelScale, subsText }) {
  if (!Object.hasOwn(SPCC, filter)) return null;
  return {
    version: 2, name: `${name} (Seestar, ${filter}, ${subsText}) - colour master - recipe tournament`,
    files: { RGB: master, outputDir: path.join(outDir, `agentic_${name}_${filter}_rgb`), targetName: name, pixelScale, autoCropBorder: true },
    spcc: { ...SPCC[filter] }, models: models(), decisionMode: 'tournament',
  };
}

export function hooConfig({ name, filter, outDir, pixelScale, subsText, ha, oiii, rgbConfigPath }) {
  return {
    version: 2, name: `${name} HOO (Seestar, ${filter}, ${subsText}) - Ha and leak-corrected OIII, starless, with RGB stars - recipe tournament`,
    files: { Ha: ha, O: oiii, palette: 'HOO', starless: true, narrowband: { palette: 'hoo', hooOWeight: 1.0 }, stars: { rgbConfig: rgbConfigPath, ref: ha },
      outputDir: path.join(outDir, `agentic_${name}_${filter}_hoo`), targetName: name, pixelScale },
    models: models(), decisionMode: 'tournament',
  };
}
