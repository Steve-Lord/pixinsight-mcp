import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readEntries, joinEntries, mainObject, chooseNames, placeNames } from '../agents/ops/sky-names.mjs';

// real fields: the list entries inside each master (its own plate solution) and the brightness of the finished picture
const FIELDS = ['m33', 'rosette', 'm8', 'm31', 'm42', 'bubble', 'mosaic'], cache = {};
function field(name) {
  return cache[name] ||= (() => {
    const f = JSON.parse(fs.readFileSync(new URL(`./fixtures/sky-names/${name}.json`, import.meta.url), 'utf8')), g = Buffer.from(f.level.data, 'base64'), { cell, w, h } = f.level;
    const level = (x, y) => g[Math.min(h - 1, Math.max(0, Math.floor(y / cell))) * w + Math.min(w - 1, Math.max(0, Math.floor(x / cell)))] / 255;
    return { ...f, level, objects: joinEntries(readEntries(f), f.scale) };
  })();
}
const choose = (name, options = {}, runName = field(name).run) => { const f = field(name); return chooseNames(f.objects, { runName, width: f.width, height: f.height, scale: f.scale, level: f.level, options }); };
const measure = (text, size, bold) => text.length * size * (bold ? 0.6 : 0.55);
const place = name => { const f = field(name); return placeNames(choose(name), { width: f.width, height: f.height, measure, level: f.level }); };
const nos = list => list.map(o => o.no), byNo = (name, no) => field(name).objects.find(o => o.no === no);
const sky = (rows, header = 'id,alpha,delta,magnitude,diameter,axisRatio,posAngle,Type,Common name,PGC,Messier') => ({ width: 3000, height: 2000, scale: 2, lists: { 'NGC-IC': { header, rows } } });
const join = s => joinEntries(readEntries(s), s.scale);

test('readEntries: size in pixels, unknown brightness and size, a comma inside quotes', () => {
  const [a] = readEntries(field('m33')).filter(e => e.id === 'NGC604');
  assert.deepEqual([a.x, a.y, a.mag, a.type], [967.3, 1729, null, 'HII region']); assert.ok(Math.abs(a.d - 1.93 * 60 / 2.2439) < 0.01);
  assert.equal(readEntries(field('m33')).find(e => e.id === 'IC137').d, 0);
  const c = readEntries(field('rosette')).find(e => e.id === 'C49'); assert.equal(c.name, 'Rosette Nebula'); assert.ok(c.refs.includes('NGC2237'));
});

test('joinEntries: the main objects carry one number and one nickname', () => {
  const as = (f, no) => { const o = byNo(f, no); return o && `${o.no} ${o.name}`.trim(); };
  assert.equal(as('m33', 'M33'), 'M33 Triangulum Galaxy'); assert.equal(as('m31', 'M31'), 'M31 Andromeda Galaxy'); assert.equal(as('m42', 'M42'), 'M42 Orion Nebula');
  assert.equal(as('m8', 'M8'), 'M8 Lagoon Nebula'); assert.equal(as('bubble', 'NGC 7635'), 'NGC 7635 Bubble Nebula'); assert.equal(as('m31', 'M110'), 'M110');
  assert.ok(byNo('m33', 'M33').ids.includes('NGC598')); assert.equal(field('m33').objects.length, 15); assert.equal(field('m31').objects.length, 4);
});

test('joinEntries: the Rosette is one object under its Caldwell number, its parts A and B are not extra ones', () => {
  const o = field('rosette').objects; assert.deepEqual(o.map(x => [x.no, x.name]), [['NGC 2237', 'Rosette Nebula']]);
  for (const id of ['NGC2237', 'NGC2238', 'NGC2239', 'NGC2244', 'NGC2246']) assert.ok(o[0].ids.includes(id), id);
});

test('joinEntries: two numbers for the same nebula join, a cluster inside it does not', () => {
  const m8 = byNo('m8', 'M8'); assert.ok(m8.ids.includes('NGC6523') && m8.ids.includes('NGC6533')); assert.ok(byNo('m8', 'NGC 6530')); assert.ok(byNo('m8', 'NGC 6526'));
});

test('joinEntries: neighbouring galaxies stay apart unless they are the same entry of the galaxy list', () => {
  const two = join(sky([['NGC1,1,1,10,2,,,Galaxy,,PGC1,', 500, 500], ['NGC2,1,1,10,2,,,Galaxy,,PGC2,', 503, 500]])); assert.equal(two.length, 2);
  const one = join(sky([['NGC6240,1,1,13.8,2.2,,,Galaxy,,PGC59186,', 500, 500], ['IC4625,1,1,13.8,2.2,,,Galaxy,,PGC59186,', 500, 500]])); assert.deepEqual(nos(one), ['NGC 6240']);
});

test('joinEntries: the halves of the Veil stay two objects; a nickname ends at the comma, a number is no nickname', () => {
  const m = field('mosaic').objects, veil = m.filter(o => /East Veil|West Veil/.test(o.name)); assert.deepEqual(veil.map(o => `${o.no} ${o.name}`).sort(), ['NGC 6960 West Veil Nebula', 'NGC 6992 East Veil Nebula']);
  assert.equal(m.find(o => o.no === 'NGC 7243').name, '');
  const h = 'id,alpha,delta,magnitude,diameter,axisRatio,posAngle,Type,Identifiers,SIMBAD,Common name';
  const s = { ...sky([]), lists: { Caldwell: { header: h, rows: [['C14,1,1,4,60,,,OpenCluster,"NGC 869, Double Cluster",NGC 869,"Double Cluster, h & chi Persei"', 9, 9], ['C9,1,1,7,50,,,HII,"Sh2-155, Cave Nebula",Sh2-155,Cave Nebula', 2900, 1900]] } } };
  assert.deepEqual(join(s).map(o => `${o.no}|${o.name}`), ['NGC 869|Double Cluster', 'Sh2-155|Cave Nebula']);
});

test('mainObject: found by the name of the run', () => {
  const main = (f, run) => mainObject(field(f).objects, run, field(f))?.no ?? null;
  assert.equal(main('m33', 'M33'), 'M33'); assert.equal(main('rosette', 'Rosette'), 'NGC 2237'); assert.equal(main('rosette', 'NGC2239'), 'NGC 2237'); assert.equal(main('m8', 'M8_Lagoon_Nebula'), 'M8');
  assert.equal(main('m31', 'M31_2'), 'M31'); assert.equal(main('m42', 'M42'), 'M42'); assert.equal(main('bubble', 'NGC7635'), 'NGC 7635'); assert.equal(main('mosaic', 'NGC6960_Veil'), 'NGC 6960'); assert.equal(main('mosaic', 'Crescent_Nebula'), 'NGC 6888');
});

test('mainObject: a mosaic has none, an unknown name falls back on what covers the middle', () => {
  const main = (f, run) => mainObject(field(f).objects, run, field(f))?.no ?? null;
  assert.equal(main('mosaic', 'MilkyWay_Sgr_Aql_Cyg_Mosaic'), null); assert.equal(main('mosaic', 'M33'), null, 'an object outside the picture'); assert.equal(main('m33', 'First_Light'), 'M33'); assert.equal(main('m33', undefined), 'M33');
  assert.equal(main('bubble', 'Test'), null, 'it lies beside the middle');
  const s = sky([['NGC1,1,1,10,5,,,Open cluster,,,', 1500, 1000]]); assert.equal(mainObject(join(s), 'Test', s), null, 'neither Messier nor nicknamed');
});

test('chooseNames: the main object first, then the well-known, bright and large ones, ten at most', () => {
  const m33 = choose('m33'); assert.equal(m33.main.no, 'M33'); assert.equal(m33.chosen[0].no, 'M33'); assert.equal(m33.chosen.length, 10);
  for (const n of ['NGC 604', 'NGC 595', 'NGC 592', 'NGC 588']) assert.ok(nos(m33.chosen).indexOf(n) > 0 && nos(m33.chosen).indexOf(n) < 5, n);
  assert.ok(!nos(m33.chosen).includes('IC 137'), 'no known size'); assert.deepEqual(nos(choose('rosette').chosen), ['NGC 2237']);
  assert.deepEqual(nos(choose('m31').chosen).sort(), ['M110', 'M31', 'M32', 'NGC 206'], 'NGC 206 has no known size but lies inside M31');
  assert.ok(!nos(choose('m8').chosen).includes('NGC 6506')); assert.deepEqual(nos(choose('bubble').chosen), ['NGC 7635', 'M52']);
});

test('chooseNames: a mosaic gets 25, none in its empty border', () => {
  const f = field('mosaic'), { main, chosen, unknown } = choose('mosaic'); assert.equal(main, null); assert.equal(chosen.length, 25); assert.deepEqual(unknown, []);
  for (const n of ['M8', 'M16', 'M17', 'M20', 'M27', 'M57']) assert.ok(nos(chosen).includes(n), n);
  for (const o of chosen) assert.ok(f.level(o.x, o.y) > 0, `${o.no} lies in the border`);
});

test('chooseNames: in a wide field a large nebula with a nickname counts as much as a Messier object', () => {
  const { chosen } = choose('mosaic'), has = n => nos(chosen).includes(n);
  for (const n of ['NGC 7000', 'IC 5070', 'NGC 6960', 'NGC 6992', 'NGC 6888']) assert.ok(has(n), `${n} is missing`);
  for (const n of ['M8', 'M11', 'M16', 'M17', 'M20', 'M22', 'M24', 'M25', 'M27', 'M39', 'M57']) assert.ok(has(n), `${n} lost its place`);
  for (const n of ['IC 4703', 'NGC 6818', 'NGC 6826', 'NGC 6741']) assert.ok(!has(n), `${n} is only a speck here`);
});

test('chooseNames: the order for wide fields starts above 10 degrees', () => {
  const o = (no, x, more) => ({ no, name: '', ids: [no.replace(' ', '')], type: 'Globular cluster', mag: 8, d: 6, x, y: 500, messier: no[0] === 'M', ...more });
  const all = [o('M69', 200), o('NGC 7000', 800, { name: 'North America Nebula', type: 'HII region', mag: 4, d: 100 })];
  const first = scale => chooseNames(all, { runName: 'Test', width: 1000, height: 1000, scale, level: () => 0.5, options: { max: 1 } }).chosen[0].no;
  assert.equal(first(30), 'M69', '8 degrees'); assert.equal(first(40), 'NGC 7000', '11 degrees');
});

test('chooseNames: max, skip and add from the settings', () => {
  assert.equal(choose('m33', { max: 6 }).chosen.length, 6); assert.ok(!nos(choose('m33', { skip: ['ngc604'] }).chosen).includes('NGC 604'));
  for (const add of [['IC 137'], ['IC137'], 'IC 137']) { const r = choose('m33', { add }); assert.ok(nos(r.chosen).includes('IC 137')); assert.equal(r.chosen.length, 10); }
  const over = choose('m33', { max: 1, add: ['IC 137', 'IC 139'] }); assert.deepEqual(nos(over.chosen).sort(), ['IC 137', 'IC 139', 'M33'], 'added ones always get in');
  const none = choose('m33', { add: ['M99'] }); assert.deepEqual(none.unknown, ['M99']); assert.equal(none.chosen.length, 10);
  const own = choose('m33', { skip: ['M33'] }); assert.equal(own.main, null); assert.ok(!nos(own.chosen).includes('M33'));
});

const boxes = r => r.labels.map(l => l.box), apart = (a, b) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];
const near = ([x0, y0, x1, y1], x, y) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
for (const name of FIELDS) {
  test(`placeNames ${name}: every name has a place of its own inside the picture`, () => {
    const f = field(name), S = Math.min(f.width, f.height), { chosen, main } = choose(name), r = place(name);
    assert.ok(chosen.length > 0); assert.deepEqual(r.left, []); assert.deepEqual(nos(r.labels).sort(), nos(chosen).sort());
    const b = boxes(r); for (let i = 0; i < b.length; i++) for (let j = 0; j < i; j++) assert.ok(apart(b[i], b[j]), `${r.labels[i].no} and ${r.labels[j].no} overlap`);
    for (const l of r.labels) {
      assert.ok(l.box[0] > 0 && l.box[1] > 0 && l.box[2] < f.width && l.box[3] < f.height, `${l.no} leaves the picture`);
      for (const o of r.labels) if (o.ring) assert.ok(near(l.box, o.ring.x, o.ring.y) >= o.ring.r, `${l.no} lies on the ring of ${o.no}`);
      const o = chosen.find(c => c.no === l.no); assert.equal(!!l.ring, o.d < 0.044 * S, `${l.no}: ring for small objects only`);
      if (!l.ring && !l.main) assert.ok(l.line, `${l.no}: a line instead of a ring`);
      if (l.ring && !l.line) assert.ok(near(l.box, o.x, o.y) < l.ring.r + 0.03 * S, `${l.no} is far away and has no line`);
      if (l.line) assert.ok(near(l.box, l.line[0], l.line[1]) < 0.01 * S && Math.hypot(l.line[2] - o.x, l.line[3] - o.y) <= Math.max(o.d / 2, 0.012 * S), `${l.no}: the line goes from the name to the object`);
      const inBox = l.lines.every(t => t.x >= l.box[0] - 0.1 && t.x + measure(t.text, t.size, t.bold) <= l.box[2] + 0.1 && t.y >= l.box[1] - 0.1 && t.y + t.size <= l.box[3] + 0.1); assert.ok(inBox, `${l.no}: text outside its box`);
      assert.deepEqual(l.lines.map(t => t.text), [o.no, o.name].filter(Boolean)); assert.equal(l.main, o === main);
    }
    if (main && main.d >= 0.2 * S) assert.ok(near(r.labels[0].box, main.x, main.y) >= 0.1 * S, 'the main name keeps off the core');
    assert.deepEqual(place(name), r, 'the same places every time');
  });
}

test('placeNames: the main name is larger and bold; without a main object all have the same size', () => {
  const m = place('m33').labels; assert.ok(m[0].main && m[0].lines[0].bold && m[0].lines[0].size > 1.5 * m[1].lines[0].size); assert.ok(m.slice(1).every(l => !l.lines[0].bold));
  assert.equal(new Set(place('mosaic').labels.map(l => l.lines[0].size)).size, 1);
});

test('placeNames: no name in the empty border of a mosaic, and no line through another name', () => {
  const f = field('mosaic'), r = place('mosaic'); assert.equal(r.labels.length, 25);
  for (const l of r.labels) for (const [x, y] of [[l.box[0], l.box[1]], [l.box[2], l.box[1]], [l.box[0], l.box[3]], [l.box[2], l.box[3]]]) assert.ok(f.level(x, y) > 0, l.no);
  for (const l of r.labels) if (l.line) for (const o of r.labels) if (o !== l) for (let k = 0; k <= 50; k++) { const x = l.line[0] + (l.line[2] - l.line[0]) * k / 50, y = l.line[1] + (l.line[3] - l.line[1]) * k / 50; assert.ok(near(o.box, x, y) > 0, `${l.no}'s line crosses ${o.no}`); }
});

test('placeNames: a name without any room is reported, the others stay', () => {
  const o = (no, x) => ({ no, name: '', ids: [no], d: 0, x, y: 50, mag: null }), r = placeNames({ main: null, chosen: [o('NGC 1', 60), o('NGC 2', 62)] }, { width: 120, height: 100, measure: t => (t === 'NGC 2' ? 500 : 10), level: () => 0.2 });
  assert.deepEqual([nos(r.labels), r.left], [['NGC 1'], ['NGC 2']]);
});
