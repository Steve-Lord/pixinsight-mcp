import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { skyObjectsPjsr, saveSkyObjects, followCrop, skyFor, measurePjsr, makePlan, drawPjsr, drawNames, markOurs, isOurs, exportNames } from '../agents/ops/sky-names-draw.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'names-')), M33 = new URL('./fixtures/sky-names/m33.json', import.meta.url);
const answer = o => ({ status: 'success', outputs: { consoleOutput: JSON.stringify(o) } });
const parses = code => new Function(code);   // a typing error in a script would only show in PixInsight
/** Stand-in for PixInsight: answers the questions about a picture from the M33 fixture; drawing writes a tiny JPEG. */
function stand(over = {}) {
  const f = JSON.parse(fs.readFileSync(M33, 'utf8')), g = [...Buffer.from(f.level.data, 'base64')], calls = [], wide = {}; for (let i = 32; i < 127; i++) wide[String.fromCharCode(i)] = 0.55;
  return { calls, pjsr: async (code) => {
    calls.push(code); parses(code); if (over.fail?.test(code)) return { status: 'error', error: { message: 'out of memory' } };
    if (/save\(/.test(code)) { fs.writeFileSync(JSON.parse(/var out = ("[^"]*")/.exec(code)[1]), Buffer.from([0xff, 0xd8, 0xff, 0xd9])); return answer({ ok: true }); }
    return answer({ width: f.width, height: f.height, cell: f.level.cell, w: f.level.w, h: f.level.h, level: g, regular: wide, bold: wide, ...over.picture });
  } };
}
const skyFile = (d) => { const f = path.join(d, 'sky-objects.json'), { level, run, ...sky } = JSON.parse(fs.readFileSync(M33, 'utf8')); fs.writeFileSync(f, JSON.stringify(sky)); return f; };

test('saveSkyObjects: asks for the lists while the picture has its coordinates; a missing solution is an answer, not an error', async () => {
  const code = skyObjectsPjsr({ view: 'M33' }, '/a/b "c"/sky.json'); parses(code);
  for (const l of ['NGC-IC', 'Messier', 'Caldwell']) assert.ok(code.includes(l)); assert.ok(code.includes(JSON.stringify('/a/b "c"/sky.json')));
  assert.deepEqual(await saveSkyObjects({ pjsr: async () => answer({ objects: 16 }) }, { view: 'M33' }, '/t/s.json'), { file: '/t/s.json', objects: 16 });
  assert.deepEqual(await saveSkyObjects({ pjsr: async () => answer({ reason: 'no plate solution' }) }, { view: 'M33' }, '/t/s.json'), { reason: 'no plate solution' });
  assert.deepEqual(await saveSkyObjects({ pjsr: async () => ({ status: 'error', error: { message: 'boom' } }) }, { view: 'M33' }, '/t/s.json'), { reason: 'boom' });
});

test('skyObjectsPjsr: a file is opened and closed again, also after an error; a view stays open', () => {
  const file = skyObjectsPjsr({ path: '/m.xisf' }, '/s.json'); parses(file); assert.match(file, /ImageWindow\.open\("\/m\.xisf"\)/); assert.match(file, /finally[^}]*forceClose/);
  const view = skyObjectsPjsr({ view: 'M33' }, '/s.json'); assert.doesNotMatch(view, /forceClose/);
});

test('followCrop: every object moves along, those cut off go, the size is the new one', async () => {
  const d = dir(), f = skyFile(d), at = (id) => JSON.parse(fs.readFileSync(f, 'utf8')).lists['NGC-IC'].rows.find(([l]) => l.startsWith(`${id},`))?.slice(1), ctx = { pjsr: async () => answer({ width: 1500, height: 3000 }) };
  assert.deepEqual(at('NGC604'), [967.3, 1729]); await followCrop(ctx, 'M33', f, { x0: 40, y0: 100 }); assert.deepEqual(at('NGC604'), [927.3, 1629]); assert.equal(at('NGC588'), undefined, 'at 1585 before, outside now');
  assert.ok(skyFor(f, { width: 1500, height: 3000 }).lists); await followCrop(ctx, 'M33', f, null); assert.deepEqual(at('NGC604'), [927.3, 1629], 'no crop, no change');
});

test('skyFor: a picture of another size gets no names', () => {
  const f = skyFile(dir()); assert.match(skyFor(f, { width: 2000, height: 3690 }).reason, /2000x3690.*2062x3690/); assert.match(skyFor('/nowhere.json', { width: 1, height: 1 }).reason, /no object list/);
});

test('makePlan: names and places from the picture itself', async () => {
  const p = await makePlan(stand(), { xisf: '/p.xisf', file: skyFile(dir()), runName: 'M33', options: { max: 4 } });
  assert.deepEqual(p.labels.map(l => l.no), ['M33', 'NGC 604', 'NGC 592', 'NGC 595']); assert.deepEqual([p.main.no, p.main.name, p.left, p.unknown, p.width, p.height], ['M33', 'Triangulum Galaxy', [], [], 2062, 3690]);
});

test('makePlan: a cropped picture, an empty field, an error in PixInsight: a reason', async () => {
  const at = { xisf: '/p.xisf', file: skyFile(dir()), runName: 'M33' };
  assert.match((await makePlan(stand({ picture: { width: 1900 } }), at)).reason, /1900x3690/); assert.match((await makePlan(stand({ fail: /./ }), at)).reason, /out of memory/);
  const d = dir(), f = path.join(d, 's.json'); fs.writeFileSync(f, JSON.stringify({ width: 2062, height: 3690, scale: 2, lists: {} })); assert.match((await makePlan(stand(), { ...at, file: f })).reason, /nothing from the object lists/);
});

test('drawNames: writes a JPEG marked as ours, and refuses a picture of another size', async () => {
  const d = dir(), ctx = stand(), plan = await makePlan(ctx, { xisf: '/p.xisf', file: skyFile(d), runName: 'M33' }), jpg = path.join(d, 'p_names.jpg');
  assert.equal(await drawNames(ctx, { xisf: '/p.xisf', plan, jpg }), jpg); assert.ok(isOurs(jpg)); const code = ctx.calls.at(-1); assert.ok(code.includes('NGC 604') && code.includes('Triangulum Galaxy')); assert.match(code, /finally[^}]*forceClose/);
  assert.match(drawPjsr('/p.xisf', plan, jpg), /W !== 2062/); await assert.rejects(drawNames(stand({ fail: /./ }), { xisf: '/p.xisf', plan, jpg }), /out of memory/);
});

test('scripts: quotes in a path or a name stay inside their string', () => {
  const plan = { width: 10, height: 10, labels: [{ main: false, lines: [{ text: "Barnard's \"Galaxy\"", size: 9, bold: false, x: 1, y: 1 }], ring: { x: 5, y: 5, r: 2 }, line: [1, 1, 3, 3] }] };
  parses(drawPjsr("/it's/\"p\".xisf", plan, "/it's/o.jpg")); parses(measurePjsr("/it's/p.xisf"));
});

test('markOurs: a mark in a JPEG and a PDF that leaves the file readable', () => {
  const d = dir(), j = path.join(d, 'a.jpg'), p = path.join(d, 'a.pdf'); fs.writeFileSync(j, Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xd9])); fs.writeFileSync(p, '%PDF-1.4\n%%EOF\n');
  assert.ok(!isOurs(j) && !isOurs(p) && !isOurs(path.join(d, 'none.jpg'))); markOurs(j); markOurs(p); assert.ok(isOurs(j) && isOurs(p));
  const b = fs.readFileSync(j); assert.deepEqual([...b.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xfe]); assert.deepEqual([...b.subarray(4 + b.readUInt16BE(4)).subarray(0, 2)], [0xff, 0xdb], 'the next segment follows the comment'); assert.ok(fs.readFileSync(p, 'utf8').startsWith('%PDF-1.4\n%%EOF\n%'));
  const n = b.length; markOurs(j); assert.equal(fs.readFileSync(j).length, n, 'once is enough');
});

test('exportNames: copies what the picture has, removes an older labelled copy, leaves files of the user alone', () => {
  const d = dir(), base = path.join(d, 'M33_giga'), put = (n, ours) => { const f = path.join(d, n); fs.writeFileSync(f, /pdf$/.test(n) ? `%PDF ${n}\n%%EOF\n` : Buffer.from([0xff, 0xd8, 0xff, 0xd9])); if (ours) markOurs(f); return f; };
  const names = put('A_names.jpg', true), chart = put('r_chart.pdf', true); exportNames(base, { names, charts: { chart, where: null } });
  assert.ok(isOurs(`${base}_names.jpg`) && isOurs(`${base}_chart.pdf`)); assert.ok(!fs.existsSync(`${base}_where.pdf`));
  exportNames(base, { names: null, charts: null }); assert.ok(!fs.existsSync(`${base}_names.jpg`), 'it would show another version'); assert.ok(fs.existsSync(`${base}_chart.pdf`), 'the field is the same');
  put('M33_giga_names.jpg', false); const r = exportNames(base, { names, charts: null }); assert.ok(!isOurs(`${base}_names.jpg`)); assert.deepEqual(r.kept, [`${base}_names.jpg`]);
  exportNames(base, { names: path.join(d, 'gone.jpg') });
});

test('the drawing uses the names PixInsight has on V8', () => {   // a stand-in cannot tell: VectorGraphics and ImageOp_Mul stopped the first real try
  const code = drawPjsr('/a.xisf', { width: 1, height: 1, labels: [] }, '/o.jpg'); assert.match(code, /new Graphics\(/); assert.match(code, /ImageOp\.Mul/); assert.doesNotMatch(code, /VectorGraphics|ImageOp_|UndoFlag_/);
});
