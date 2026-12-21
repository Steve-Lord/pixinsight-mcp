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
