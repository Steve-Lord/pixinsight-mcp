// The sky around a galaxy: how patchy it is, how much of the galaxy's outer light a correction leaves, and which result is kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGradientAgentPrompt } from '../agents/llm/prompts/gradient-agent.mjs';
import { TOOL_CATALOG } from '../agents/llm/tools.mjs';
import { skyBlocksFrom, blockSize, compareGalaxySky, levelGalaxySky, galaxySkyText } from '../agents/ops/galaxy-sky.mjs';

// blocks of a frame: sky 0.054, a tilted galaxy whose light falls off outwards, patches in the sky, a moat a too fine model digs
const w = 64, h = 110;
function frame({ patches = 0, keep = 1, moat = 0, body = 5, sky = 0.054 } = {}) {
  const m = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const r = Math.hypot((x - 34) / 0.6, y - 52) / body, light = 0.004 * Math.exp(-r);
    m.push(sky + (light < 0.0008 ? light * keep : light) + patches * Math.sin(x / 5) * Math.cos(y / 7) - moat * Math.exp(-(((r - 3.2) / 1.2) ** 2)) + 2e-7 * ((x * 7 + y * 13) % 11));
  }
  return { w, h, m };
}

test('blocks are medians of the three channels, so stars do not count', () => {
  const W = 64, H = 32, get = (c, x0, y0, x1, y1) => { const a = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a.push(x < 32 && (x + y) % 9 === 0 ? 1 : 0.01 * (c + 1) + (x >= 32 ? 0.03 : 0)); return a; };
  const b = skyBlocksFrom(get, W, H, 3, 32); assert.deepEqual([b.w, b.h], [2, 1]); assert.ok(Math.abs(b.m[0] - 0.02) < 1e-9 && Math.abs(b.m[1] - 0.05) < 1e-9, b.m.join());
  assert.equal(blockSize(2062, 3690), 32); assert.equal(blockSize(400, 300), 16);
});

test('a more even sky with the outer light kept is better', () => {
  const c = compareGalaxySky(frame({ patches: 2.5e-5 }), frame({ patches: 5e-6, keep: 0.9 }));
  assert.equal(c.judged, true); assert.ok(c.patches[1] < 0.5 * c.patches[0], c.patches.join()); assert.ok(c.kept.length >= 2 && Math.min(...c.kept) > 0.8, c.kept.join()); assert.equal(c.better, true);
});

test('a model that eats the outer light is refused, however even the sky gets', () => {
  const c = compareGalaxySky(frame({ patches: 2.5e-5 }), frame({ patches: 5e-6, moat: 4e-4 }));
  assert.equal(c.better, false); assert.match(c.reason, /outer light/); assert.match(galaxySkyText(c), /outer light/);
});

test('a bright star elsewhere in the frame does not draw the guard away from the galaxy', () => {
  const withStar = f => ({ ...f, m: f.m.map((v, i) => v + 0.006 * Math.exp(-Math.hypot(i % w - 8, Math.floor(i / w) - 98) / 1.6)) });
  const c = compareGalaxySky(withStar(frame({ patches: 2.5e-5 })), withStar(frame({ patches: 5e-6, moat: 4e-4 }))); assert.equal(c.better, false); assert.match(c.reason, /outer light/);
});

test('no gain in evenness: the plain correction stays', () => {
  const c = compareGalaxySky(frame({ patches: 1e-5 }), frame({ patches: 2e-5 })); assert.equal(c.better, false); assert.match(c.reason, /not more even/);
});

test('a frame without enough sky beside the galaxy is not judged, so nothing is replaced', () => {
  const c = compareGalaxySky(frame({ body: 60 }), frame({ body: 60 })); assert.equal(c.judged, false); assert.equal(c.better, false); assert.match(c.reason, /too little sky/);
});

// the step itself: views are names of frames
function bench(results) {
  const did = [], views = { T: 'raw' }, deps = {
    plain: async (_c, v) => { did.push('plain'); views[v] = 'plain'; }, runBge: async (_c, v) => { did.push(`graxpert on ${views[v]}`); if (results.fails) throw new Error('no model'); views[v] = 'gx'; },
    clone: async (_c, a, b) => { views[b] = views[a]; }, restore: async (_c, v, b) => { views[v] = views[b]; }, close: async (_c, v) => { delete views[v]; }, blocks: async (_c, v) => results[views[v]] };
  return { did, views, go: () => levelGalaxySky({}, 'T', deps, t => did.push(t)) };
}

test('GraXpert starts from the untouched image and is kept when it is better', async () => {
  const b = bench({ plain: frame({ patches: 2.5e-5 }), gx: frame({ patches: 5e-6, keep: 0.9 }) }), r = await b.go();
  assert.equal(r.applied, true); assert.deepEqual(b.views, { T: 'gx' }); assert.ok(b.did.includes('graxpert on raw')); assert.match(b.did.at(-1), /GraXpert kept/);
});

test('refused or failed: the plain correction is what remains, and no window is left', async () => {
  for (const [results, why] of [[{ plain: frame({ patches: 2.5e-5 }), gx: frame({ patches: 5e-6, moat: 4e-4 }) }, /outer light/], [{ plain: frame({ patches: 2.5e-5 }), fails: true }, /no model/]]) {
    const b = bench(results), r = await b.go(); assert.equal(r.applied, false); assert.deepEqual(b.views, { T: 'plain' }); assert.match(r.reason, why); assert.match(b.did.at(-1), /plain correction/);
  }
});

const brief = classification => ({ target: { name: 'X', classification }, dataDescription: { workflow: 'RGB' } });

test('the gradient agent of a galaxy is told to try GraXpert on the sky, nobody else', () => {
  const p = buildGradientAgentPrompt(brief('galaxy_spiral'), { graxpert: true }); assert.match(p, /PATCHY SKY/); assert.match(p, /GALAXY SKY: BETTER/);
  for (const [c, graxpert] of [['emission_nebula', true], ['galaxy_spiral', false]]) assert.doesNotMatch(buildGradientAgentPrompt(brief(c), { graxpert }), /PATCHY SKY/);
});

test('its safety check names the sky of a galaxy, with the same rule', async () => {
  const shot = { raw: frame({ patches: 2.5e-5 }), good: frame({ patches: 5e-6, keep: 0.9 }), moat: frame({ patches: 5e-6, moat: 4e-4 }) };
  const ctx = { pjsr: async code => { const v = code.match(/windowById\('(\w+)'\)/)[1]; return { status: 'ok', outputs: { consoleOutput: JSON.stringify(/skyBlocksFrom/.test(code) ? shot[v] : [1, 1, 1]) } }; } };
  const ask = async (view_id, cls) => (await TOOL_CATALOG.measure_faint_signal.handler(ctx, null, brief(cls), { view_id, reference_view_id: 'raw' }, 'gradient_agent')).text;
  assert.match(await ask('good', 'galaxy_spiral'), /GALAXY SKY: BETTER.*patches/); assert.match(await ask('moat', 'galaxy_spiral'), /GALAXY SKY: NOT BETTER.*outer light/); assert.doesNotMatch(await ask('good', 'emission_nebula'), /GALAXY SKY/);
});

// Colour (M31, 2026-12-27): GraXpert kept its light and took the blue out of its outer disc, which the rule on brightness alone called better.
const mono = f => f.m, colour = (f, gains = [1, 1, 1], blue = () => 1) => { const sky = 0.054; return { ...f, c: gains.map((g, k) => f.m.map((v, i) => sky + g * (v - sky) * (k === 2 ? blue(v - sky) : 1))) }; };
const plain = () => colour(frame({ patches: 2.5e-5, body: 9 })), gx = (gains, blue) => colour(frame({ patches: 5e-6, keep: 0.95, body: 9 }), gains, blue), outer = by => light => (light < 0.0012 ? by : 1);

test('blocks keep the channels apart as well', () => {
  const get = (c, x0, y0, x1, y1) => Array.from({ length: (x1 - x0) * (y1 - y0) }, () => 0.01 * (c + 1)), b = skyBlocksFrom(get, 64, 32, 3, 32); assert.deepEqual(b.c.map(a => +a[0].toFixed(3)), [0.01, 0.02, 0.03]); assert.equal(skyBlocksFrom(get, 64, 32, 1, 32).c, null);
});

test('a model that takes the blue out of the outer disc is refused, however even the sky gets', () => {
  const c = compareGalaxySky(plain(), gx([1, 1, 1], outer(0.8))); assert.equal(c.better, false, galaxySkyText(c)); assert.ok(c.colour > 0.15 && c.colour < 0.25, String(c.colour)); assert.match(c.reason, /colour/); assert.match(galaxySkyText(c), /colour/);
});

test('a small change of colour is no reason, and neither is one that all of the galaxy shares: calibration comes later', () => {
  const small = compareGalaxySky(plain(), gx([1, 1, 1], outer(0.95))); assert.equal(small.better, true, galaxySkyText(small)); assert.ok(small.colour < 0.08);
  const shared = compareGalaxySky(plain(), gx([1, 0.9, 0.7])); assert.equal(shared.better, true, galaxySkyText(shared)); assert.ok(shared.colour < 0.05, String(shared.colour));
});

test('where the light hardly stands above the patches, its colour does not count', () => {
  const c = compareGalaxySky(plain(), gx([1, 1, 1], light => (light < 1e-4 ? 0.2 : 1))); assert.equal(c.better, true, galaxySkyText(c));
});

test('a luminance has no colour to judge: brightness decides as before', () => {
  const a = frame({ patches: 2.5e-5 }), b = frame({ patches: 5e-6, keep: 0.9 }); const c = compareGalaxySky({ ...a, c: null }, { ...b, c: null }); assert.equal(c.colour, null); assert.equal(c.better, true); assert.equal(mono(a).length, w * h);
});
