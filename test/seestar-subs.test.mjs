import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFitsHeader, readSubs, groupSubs, needGB, linkSubs } from '../agents/ops/seestar-subs.mjs';

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'subs-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// A header-only FITS file, as the Seestar writes it (80-character cards in 2880-byte blocks).
function sub(dir, name, over = {}) {
  const h = { SIMPLE: true, BITPIX: 16, NAXIS: 2, NAXIS1: 2160, NAXIS2: 3840, CREATOR: 'ZWO Seestar S50 Pro', EXPTIME: 30, FILTER: 'LP',
    RA: 98.31666, DEC: 4.968889, 'DATE-OBS': `2026-12-08T05:00:00.${name}`, ...over };
  const cards = Object.entries(h).filter(([, v]) => v !== undefined).map(([k, v]) =>
    `${k.padEnd(8)}= ${typeof v === 'string' ? `'${v.padEnd(8)}'` : String(v === true ? 'T' : v).padStart(20)} / note`.padEnd(80));
  const s = [...cards, 'END'.padEnd(80)].join('');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, name);
  fs.writeFileSync(f, s.padEnd(Math.ceil(s.length / 2880) * 2880));
  return f;
}
const many = (dir, n, prefix, over) => Array.from({ length: n }, (_, i) => sub(dir, `${prefix}${i}.fit`, over));

test('reads text and number cards without their comments', t => {
  const h = readFitsHeader(sub(tmp(t), 'a.fit'));
  assert.equal(h.FILTER, 'LP'); assert.equal(h.EXPTIME, 30); assert.equal(h.CREATOR, 'ZWO Seestar S50 Pro');
});

test('groups by filter and counts exposures', t => {
  const d = tmp(t); many(d, 3, 'a'); many(d, 2, 'b', { EXPTIME: 60 }); many(d, 3, 'c', { FILTER: 'IRCUT' });
  const g = groupSubs(readSubs([d]).subs);
  assert.deepEqual(g.map(x => [x.filter, x.subs.length]), [['IRCUT', 3], ['LP', 5]]);
  assert.deepEqual(g[1].exposures, [{ seconds: 30, count: 3 }, { seconds: 60, count: 2 }]);
});

test('the same sub in two folders counts once', t => {
  const d = tmp(t); sub(path.join(d, 'one'), 'a.fit'); sub(path.join(d, 'two'), 'a.fit');
  const r = readSubs([path.join(d, 'one'), path.join(d, 'two')]);
  assert.equal(r.subs.length, 1);
  assert.deepEqual(r.skipped.map(s => [path.basename(path.dirname(s.file)), s.reason]), [['two', 'duplicate']]);
});

test('subs that share a name but not a time are different subs', t => {
  const d = tmp(t); sub(path.join(d, 'one'), 'a.fit'); sub(path.join(d, 'two'), 'a.fit', { 'DATE-OBS': '2026-12-09T05:00:00' });
  assert.equal(readSubs([path.join(d, 'one'), path.join(d, 'two')]).subs.length, 2);
});

test('an unreadable sub is skipped and named', t => {
  const d = tmp(t); many(d, 3, 'a'); fs.writeFileSync(path.join(d, 'broken.fit'), 'x'.repeat(100));
  const r = readSubs([d]);
  assert.equal(r.subs.length, 3);
  assert.equal(path.basename(r.skipped[0].file), 'broken.fit'); assert.match(r.skipped[0].reason, /header/);
});

test('ignores files that are not .fit or .fits', t => {
  const d = tmp(t); sub(d, 'a.fit'); sub(d, 'b.FITS'); fs.writeFileSync(path.join(d, 'a.jpg'), 'x'); fs.writeFileSync(path.join(d, '._a.fit'), 'x');
  const r = readSubs([d]);
  assert.deepEqual(r.subs.map(s => path.basename(s.file)), ['a.fit', 'b.FITS']); assert.deepEqual(r.skipped, []);
});

test("the Seestar app's own stacked image is not a sub", t => {
  const d = tmp(t); many(d, 3, 'a'); sub(d, 'Stacked_210_M 31_30.0s.fit', { NAXIS: 3, NAXIS3: 3 });
  const r = readSubs([d]);
  assert.equal(r.subs.length, 3); assert.match(r.skipped[0].file, /Stacked_210/); assert.match(r.skipped[0].reason, /not a raw sub/);
});

test('a folder without subs is an error', t => { assert.throws(() => readSubs([tmp(t)]), /no \.fit/i); });

test('refuses mixed image sizes', t => {
  const d = tmp(t); many(d, 3, 'a'); sub(d, 'z.fit', { NAXIS1: 1080, NAXIS2: 1920 });
  assert.throws(() => groupSubs(readSubs([d]).subs), /image size/);
});
test('refuses fewer than 3 subs', t => { const d = tmp(t); many(d, 2, 'a'); assert.throws(() => groupSubs(readSubs([d]).subs), /at least 3/); });
test('refuses other cameras', t => { const d = tmp(t); many(d, 3, 'a', { CREATOR: 'Other' }); assert.throws(() => groupSubs(readSubs([d]).subs), /Seestar/); });

test('a missing filter groups as UNKNOWN', t => {
  const d = tmp(t); many(d, 3, 'a', { FILTER: undefined });
  assert.equal(groupSubs(readSubs([d]).subs)[0].filter, 'UNKNOWN');
});

test('needGB', () => { assert.equal(needGB(760), 172); });

test('links have no spaces or commas and point at the subs', t => {
  const d = tmp(t), src = sub(d, 'Light_NGC 2244, a_30.0s.fit'), out = path.join(d, 'links');
  const m = linkSubs(readSubs([d]).subs, out), [name] = fs.readdirSync(out);
  assert.match(name, /^[\w.-]+$/); assert.equal(fs.realpathSync(path.join(out, name)), fs.realpathSync(src)); assert.equal(m.get(name), src);
});
