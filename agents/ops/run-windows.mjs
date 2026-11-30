// ============================================================================
// Close the PixInsight windows a run created, at the end of the run (2026-11-30).
// After the M45 rerun 76608838 ten working windows (masks, star layer, tone/prestar variants) stayed open; memory
// pressure has crashed PixInsight before. Only windows that were NOT open when the run started are closed, so the
// user's own images survive. ctx.safeClose detaches masks first (closing an active mask window crashed PI 1.9.5).
// ============================================================================

/** Ids to close: open now, not open at the start. Pure. */
export function windowsToClose(startIds, nowIds) {
  const keep = new Set(startIds || []);
  return (nowIds || []).filter(id => !keep.has(id));
}

/** Close the run's windows; masks last (a mask may still be applied to another window). Returns the closed ids. */
export async function closeRunWindows(ctx, startIds, log = () => {}) {
  const now = (await ctx.listImages()).map(i => i.id);
  const ids = windowsToClose(startIds, now);
  const ordered = [...ids.filter(id => !/mask/i.test(id)), ...ids.filter(id => /mask/i.test(id))];
  const closed = [];
  for (const id of ordered) {
    try { await ctx.safeClose(id, 200); closed.push(id); } catch (e) { log(`  could not close ${id}: ${e.message}`); }
  }
  return closed;
}
