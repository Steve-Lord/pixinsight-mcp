// ============================================================================
// RC-Astro (BlurXTerminator / NoiseXTerminator / StarXTerminator) guards.
//
// When an RC-Astro tool is unlicensed, PixInsight prints
// "*** Error: A license is required to use this software" and executeOn()
// returns FALSE without throwing, so a bare P.executeOn(...) carries on with
// the image untouched (2026-11-20: M42 prep ran with no BXT/NXT/SXT at all and
// its core metrics were measured on an image that still had stars).
//   - rcExec(): checked execute for PJSR snippets (throws on false).
//   - checkRcAstro(): preflight on a tiny synthetic image before any prep work.
// ============================================================================

const RC_HINT = 'Check the RC-Astro license: activate it in PixInsight (tick each product, Apply, "Activated on this computer"), then restart PixInsight.';
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** PJSR: execute process variable P on viewExpr; throw (naming the step) when PixInsight rejects it. */
export function rcExec(viewExpr, label) {
  return `if (!P.executeOn(${viewExpr})) throw new Error('${esc(label)} failed: executeOn returned false. ${esc(RC_HINT)}');`;
}

/**
 * PJSR: run BXT (correct only), NXT and SXT on a 256x256 synthetic star field, capture each tool's console
 * error line, close everything it opened, and return JSON {BXT:{ok,msg},NXT:{...},SXT:{...}}.
 */
export function rcPreflightPjsr() {
  return `(function(){
  var before = {}; var ws0 = ImageWindow.windows; for (var i = 0; i < ws0.length; i++) before[ws0[i].mainView.id] = true;
  var out = {};
  try {
  var W = new ImageWindow(256, 256, 3, 32, true, true, '__rc_preflight');
  var v = W.mainView; v.beginProcess();
  var img = v.image; img.fill(0.02);
  var stars = [[60,70],[180,40],[128,128],[40,200],[210,190],[100,230]];
  for (var s = 0; s < stars.length; s++) for (var dy = -6; dy <= 6; dy++) for (var dx = -6; dx <= 6; dx++) {
    var x = stars[s][0] + dx, y = stars[s][1] + dy, val = 0.02 + 0.6 * Math.exp(-(dx*dx + dy*dy) / 4.5);
    for (var c = 0; c < 3; c++) img.setSample(val + 0.002 * Math.random(), x, y, c);
  }
  v.endProcess();
  var tests = [
    ['BXT', function(){ var P = new BlurXTerminator; P.correct_only = true; return P.executeOn(v); }],
    ['NXT', function(){ var P = new NoiseXTerminator; P.denoise = 0.3; P.detail = 0.15; return P.executeOn(v); }],
    ['SXT', function(){ var P = new StarXTerminator; P.stars = true; P.unscreen = false; P.overlap = 0.2; return P.executeOn(v); }]];
  for (var t = 0; t < tests.length; t++) {
    var log = File.systemTempDirectory + '/rc-preflight-' + tests[t][0] + '.log', ok = false, msg = '';
    try { console.beginLog(log); } catch (e) {}
    try { ok = !!tests[t][1](); } catch (e) { msg = String(e); }
    try { console.endLog(); } catch (e) {}
    if (!ok && !msg) { try { var ls = File.readLines(log); for (var k = 0; k < ls.length; k++) if (/error|licen|trial/i.test(ls[k])) { msg = ls[k].replace(/\\x1b\\[[0-9;]*m/g, '').replace(/^\\[[^\\]]*\\]\\s*/, '').trim(); break; } } catch (e) {} }
    try { File.remove(log); } catch (e) {}
    out[tests[t][0]] = { ok: ok, msg: msg };
  }
  } finally {
    var ws = ImageWindow.windows; for (var j = 0; j < ws.length; j++) if (!before[ws[j].mainView.id]) ws[j].forceClose();
  }
  return JSON.stringify(out);
})();`;
}

/** Parse the preflight's console output. Anything unreadable counts as failed (never a silent pass). */
export function parseRcPreflight(text) {
  let j = null;
  try { j = JSON.parse(String(text || '').trim()); } catch { /* unreadable */ }
  const failed = [];
  for (const tool of ['BXT', 'NXT', 'SXT']) {
    const r = j?.[tool];
    if (!r?.ok) failed.push({ tool, msg: r ? (r.msg || 'executeOn returned false') : 'no result from the preflight' });
  }
  const message = failed.length
    ? `RC-Astro preflight failed: ${failed.map(f => `${f.tool}: ${f.msg}`).join('; ')}. ${RC_HINT}`
    : 'RC-Astro preflight: BXT, NXT and SXT OK';
  return { failed, message };
}

/** Run the preflight through the bridge; throws a clear error when any tool fails. */
export async function checkRcAstro(ctx, log = () => {}) {
  const r = await ctx.pjsr(rcPreflightPjsr());
  const out = r.status === 'error' ? '' : (r.outputs?.consoleOutput ?? '');
  const res = parseRcPreflight(out);
  if (r.status === 'error') res.message += ` (bridge error: ${r.error?.message || 'unknown'})`;
  if (res.failed.length) throw new Error(res.message);
  log(`[PREP] ${res.message}`);
  return res;
}
