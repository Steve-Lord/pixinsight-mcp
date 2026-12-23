// Which images come from the luminance, and whether it was used at all.


// ---- WI-13: L-usage provenance (Gate 10) + shared luminance-injection helper ----
const L_TOOLS = new Set(['lrgb_combine', 'inject_luminance', 'inject_l_ifn']);

/** True for FILTER_L or any view cloned (transitively) from it (brief._lRoots, recorded by mcp-agent-tools). */
export function isLDerived(id, brief) {
  if (!id) return false;
  if (id === 'FILTER_L') return true;
  return Array.isArray(brief?._lRoots) && brief._lRoots.indexOf(id) >= 0;
}

/** Record an L-usage event. No-op unless brief._lUsage is an array (set by the MCP process). */
export function recordLUsage(brief, tool, viewId) {
  if (!brief || !Array.isArray(brief._lUsage)) return;
  const rec = brief._provenance?.get ? brief._provenance.get(viewId) : null;
  brief._lUsage.push({ tool, viewId: viewId || null, seq: rec?.seq ?? null });
}

/** True when a PixelMath call references an L-derived view in expression/symbols. */
export function pixelmathReferencesL(input, brief) {
  const text = `${input?.expression || ''} ${input?.symbols || ''}`;
  if (/\bFILTER_L\b/.test(text)) return true;
  for (const id of (brief?._lRoots || [])) {
    if (id && new RegExp('\\b' + String(id).replace(/[^A-Za-z0-9_]/g, '\\$&') + '\\b').test(text)) return true;
  }
  return false;
}

/**
 * Gate 10 predicate. Provenance first (brief._lUsage); trace.jsonl only when _lUsage is undefined.
 * @param {string|null} traceText raw trace.jsonl content (only used for the fallback)
 */
export function evaluateLUsage(brief, traceText) {
  if (Array.isArray(brief?._lUsage)) return brief._lUsage.length > 0;
  if (!traceText) return false;
  for (const line of traceText.split('\n')) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || !e.tool) continue;
    if (L_TOOLS.has(e.tool)) return true;
    if (e.tool === 'run_pixelmath' && /FILTER_L/.test(String(e.args?.expression || ''))) return true;
  }
  return false;
}
