import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { parseXspd, resolveSpccProfile, loadSpccCurves, PI_LIBRARY_DIR } from '../agents/ops/spcc-profile.mjs';

const XML = `<xspd>
   <Filter name="Canon Full Spectrum R" channel="R" data="500,0.1,600,0.9"/>
   <Filter name="Canon Full Spectrum G" channel="G" data="500,0.8"/>
   <Filter name="Canon Full Spectrum B" channel="B" data="450,0.7"/>
   <Filter name="Ideal QE curve" channel="Q" default="Q" data="1,1,2500,1"/>
   <WhiteRef name="Average Spiral Galaxy" default="W" data="200.5,0.07"/>
</xspd>`;

test('parseXspd maps names to data strings per element tag', () => {
  const f = parseXspd(XML, 'Filter');
  assert.equal(f.get('Canon Full Spectrum R'), '500,0.1,600,0.9');
  assert.equal(f.get('Ideal QE curve'), '1,1,2500,1');
  assert.equal(parseXspd(XML, 'WhiteRef').get('Average Spiral Galaxy'), '200.5,0.07');
});

test('mono masters keep the equipment.json profile', () => {
  const p = resolveSpccProfile({ files: { R: 'r', G: 'g', B: 'b' } }, { filterSet: 'Astronomik Deep Sky', sensorQE: 'Sony IMX411/455/461/533/571' });
  assert.deepEqual([p.red, p.green, p.blue, p.qe, p.whiteRef],
    ['Astronomik Deep Sky R', 'Astronomik Deep Sky G', 'Astronomik Deep Sky B', 'Sony IMX411/455/461/533/571', 'Average Spiral Galaxy']);
});

test('a colour master without config.spcc is refused (mono filter curves would be wrong)', () => {
  assert.throws(() => resolveSpccProfile({ files: { RGB: '/m/rgb.xisf' } }, { filterSet: 'Astronomik Deep Sky' }), /config\.spcc/);
});

test('colour master: config.spcc wins and QE defaults to the ideal curve', () => {
  const p = resolveSpccProfile({ files: { RGB: '/m/rgb.xisf' }, spcc: { filterSet: 'Canon Full Spectrum' } },
    { filterSet: 'Astronomik Deep Sky', sensorQE: 'Sony IMX411/455/461/533/571' });
  assert.deepEqual([p.red, p.green, p.blue, p.qe], ['Canon Full Spectrum R', 'Canon Full Spectrum G', 'Canon Full Spectrum B', 'Ideal QE curve']);
});

test('explicit per-channel names override the filterSet pattern', () => {
  const p = resolveSpccProfile({ files: { RGB: 'x' }, spcc: { red: 'Seestar-LP-R', green: 'Seestar-LP-G', blue: 'Seestar-LP-B' } }, {});
  assert.deepEqual([p.red, p.green, p.blue, p.qe], ['Seestar-LP-R', 'Seestar-LP-G', 'Seestar-LP-B', 'Ideal QE curve']);
});

test('loadSpccCurves returns curve data and names a missing curve', () => {
  const dir = fs.mkdtempSync('/tmp/spcc-test-');
  fs.writeFileSync(`${dir}/filters.xspd`, XML);
  fs.writeFileSync(`${dir}/white-references.xspd`, XML);
  const c = loadSpccCurves(resolveSpccProfile({ files: { RGB: 'x' }, spcc: { filterSet: 'Canon Full Spectrum' } }, {}), dir);
  assert.equal(c.red, '500,0.1,600,0.9');
  assert.equal(c.qe, '1,1,2500,1');
  assert.equal(c.whiteRef, '200.5,0.07');
  assert.throws(() => loadSpccCurves(resolveSpccProfile({ files: { RGB: 'x' }, spcc: { filterSet: 'Canon Ful Spectrum' } }, {}), dir),
    /Canon Ful Spectrum R.*Canon Full Spectrum R/s);
});

test('the installed PixInsight database has the Canon full-spectrum curves', { skip: !fs.existsSync(`${PI_LIBRARY_DIR}/filters.xspd`) }, () => {
  const c = loadSpccCurves(resolveSpccProfile({ files: { RGB: 'x' }, spcc: { filterSet: 'Canon Full Spectrum' } }, {}));
  for (const k of ['red', 'green', 'blue', 'qe', 'whiteRef']) assert.ok(c[k].split(',').length >= 4, k);
});
