// The picker page's viewer: the caption over the image must not move the image (2026-12-15, user: flicking A and D
// made the image jump sideways; the floated caption took width from the centred image, so its length set the position).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../editor/finalists.html', import.meta.url), 'utf8');
const rule = (sel) => { const m = html.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[1] : null; };

test('the viewer caption is an overlay, not in the flow beside the image', () => {
  const tag = rule('.viewwrap .tag');
  assert.ok(tag, 'caption rule .viewwrap .tag exists');
  assert.match(tag, /position:\s*absolute/);
  assert.doesNotMatch(tag, /float/);
  assert.match(rule('.viewwrap') || '', /position:\s*relative/);
});

test('the caption sits outside the scrolling viewer, so the image box holds only the image', () => {
  const m = html.match(/<div class="viewwrap">([\s\S]*?)<\/div>\s*<\/div>/);
  assert.ok(m, 'viewer wrapped in .viewwrap');
  assert.match(m[1], /<span class="tag" id="viewerTag"><\/span>\s*<div class="viewer" id="viewer"><img id="viewerImg" alt="">\s*$/);
  assert.match(rule('.viewer img') || '', /display:\s*block/);
  assert.match(rule('.viewer img') || '', /margin:\s*0 auto/);
});

const script = html.match(/<script>([\s\S]*?)<\/script>/)[1], part = name => { const i = script.indexOf(`function ${name}(`); assert.ok(i >= 0, name); let d = 0, j = script.indexOf('{', i); for (const s = j; ; j++) { if (script[j] === '{') d++; if (script[j] === '}' && --d === 0) return script.slice(i, j + 1); } };

test('a run without AI is called that; a run with AI names the critic', () => {
  const say = new Function('view', `${part('runLine')}; return runLine();`), v = { target: 'M33', classification: 'galaxy', criticPick: 'B' };
  assert.equal(say(v), 'M33 (galaxy) · critic picked B'); assert.equal(say({ ...v, criticPick: null, noAi: true }), 'M33 (galaxy) · made without AI'); assert.equal(say({ ...v, criticPick: null, noAi: true, userPick: 'C' }), 'M33 (galaxy) · made without AI · you picked C');
  assert.match(html, /id="aiNote"[^>]*hidden>[^<]*Steering in words uses AI/); assert.match(script, /\$\('aiNote'\)\.hidden = !view\.noAi/);
});

test('the pair to flick between comes from the pictures that exist', () => {
  const pair = (labels, criticPick = null) => new Function('view', 'all', `${part('flickPair')}; return flickPair();`)({ criticPick }, () => labels.map(label => ({ label, kind: label.startsWith('R-') ? 'recipe' : 'finalist' })));
  assert.deepEqual(pair(['R-seti', 'A', 'B', 'C'], 'C'), ['A', 'C']); assert.deepEqual(pair(['R-seti', 'A', 'B', 'C'], 'A'), ['A', 'B']); assert.deepEqual(pair(['A', 'B', 'C', 'D', 'E']), ['A', 'B']);
  assert.deepEqual(pair(['R-seti', 'B', 'D']), ['B', 'D']); assert.deepEqual(pair(['R-seti', 'A']), ['A', 'R-seti']); assert.deepEqual(pair(['A']), ['A', 'A']);
});

test('the Names switch: only for the whole picture, and only where a labelled copy exists', () => {
  const shown = (kind, names, kinds) => new Function('kind', 'names', `${part('shownKind')}; return shownKind(${JSON.stringify({ kinds })});`)(kind, names), all = ['full', 'core', 'edge', 'names'];
  assert.equal(shown('full', true, all), 'names'); assert.equal(shown('full', false, all), 'full'); assert.equal(shown('core', true, all), 'core'); assert.equal(shown('full', true, ['full', 'core']), 'full'); assert.equal(shown('edge', false, ['full']), 'full');
  assert.match(html, /<button type="button" id="names" aria-pressed="false" disabled/); assert.match(script, /\$\('names'\)\.disabled = !all\(\)\.some\(/); assert.doesNotMatch(html, /data-kind="names"/);
});

test('names on and off show the picture at the same size, though the labelled file is larger', () => {
  assert.match(rule('.viewer img.fit.labelled') || '', /max-width:\s*min\(100%, 1500px\);\s*max-height:\s*1500px/); assert.match(script, /k === 'names' \? 'fit labelled'/);
  assert.match(fs.readFileSync(new URL('../agents/llm/finalists.mjs', import.meta.url), 'utf8'), /jpg\.full, 1500\)/);
});
