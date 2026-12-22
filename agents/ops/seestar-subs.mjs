// ============================================================================
// Reads Seestar subs (raw CFA FITS) for astro-tools seestar-stack: headers, grouping by filter, and a folder of
// links with clean names for WBPP. The subs themselves are never changed.
// Spec: docs/superpowers/specs/2026-12-22-seestar-stack-design.md
// ============================================================================
import fs from 'fs';
import path from 'path';

/** The primary FITS header as { KEY: string | number | boolean }. Throws when there is no complete header. */
export function readFitsHeader(file) {
  const fd = fs.openSync(file, 'r'), out = {};
  try {
    const buf = Buffer.alloc(2880);
    for (let pos = 0; ; pos += 2880) {
      const n = fs.readSync(fd, buf, 0, 2880, pos);
      if (n < 2880) throw new Error('no complete FITS header');
      for (let i = 0; i < n; i += 80) {
        const card = buf.toString('latin1', i, i + 80), key = card.slice(0, 8).trim();
        if (key === 'END') return out;
        if (card[8] !== '=') continue;
        const v = card.slice(10).trim();
        if (v.startsWith("'")) { const end = v.indexOf("'", 1); out[key] = v.slice(1, end < 0 ? undefined : end).trim(); }
        else { const s = v.split('/')[0].trim(); out[key] = s === 'T' ? true : s === 'F' ? false : s !== '' && Number.isFinite(Number(s)) ? Number(s) : s; }
      }
    }
  } finally { fs.closeSync(fd); }
}

/** Every .fit / .fits in the folders (not in their subfolders); unreadable files and repeats are listed in `skipped`. */
export function readSubs(folders) {
  const subs = [], skipped = [], seen = new Set();
  for (const dir of folders) {
    const names = fs.readdirSync(dir).filter(f => /\.fits?$/i.test(f) && !f.startsWith('.')).sort();
    if (!names.length) throw new Error(`no .fit files in ${dir}`);
    for (const name of names) {
      const file = path.join(dir, name);
      let h;
      try { h = readFitsHeader(file); } catch (e) { skipped.push({ file, reason: `unreadable header (${e.message})` }); continue; }
      if (h.NAXIS !== 2) { skipped.push({ file, reason: 'not a raw sub (the Seestar app\'s own stack?)' }); continue; }
      const id = `${name}|${h['DATE-OBS']}`;
      if (seen.has(id)) { skipped.push({ file, reason: 'duplicate' }); continue; }
      seen.add(id);
      subs.push({ file, filter: h.FILTER || 'UNKNOWN', exposure: h.EXPTIME ?? h.EXPOSURE ?? null, width: h.NAXIS1, height: h.NAXIS2,
        ra: h.RA ?? null, dec: h.DEC ?? null, creator: String(h.CREATOR ?? ''), date: h['DATE-OBS'] ?? null });
    }
  }
  return { subs, skipped };
}

/** One group per filter. Throws when a group cannot be stacked. */
export function groupSubs(subs) {
  const by = new Map();
  for (const s of subs) by.set(s.filter, [...(by.get(s.filter) || []), s]);
  return [...by.keys()].sort().map(filter => {
    const list = by.get(filter);
    const other = list.find(s => !s.creator.startsWith('ZWO Seestar'));
    if (other) throw new Error(`${path.basename(other.file)} is not a Seestar sub (CREATOR "${other.creator}")`);
    const sizes = [...new Set(list.map(s => `${s.width}x${s.height}`))];
    if (sizes.length > 1) throw new Error(`${filter} subs have more than one image size: ${sizes.join(', ')}`);
    if (list.length < 3) throw new Error(`${filter} has ${list.length} sub(s); stacking needs at least 3`);
    const counts = new Map();
    for (const s of list) counts.set(s.exposure, (counts.get(s.exposure) || 0) + 1);
    return { filter, subs: list, exposures: [...counts].sort((a, b) => a[0] - b[0]).map(([seconds, count]) => ({ seconds, count })) };
  });
}

/** Free space a stack of n subs needs: WBPP writes about 185 MB of working files per sub. */
export const needGB = n => n * 0.2 + 20;

/** Symlinks with names WBPP's comma-separated arguments and StarAlignment accept; returns link name -> original file. */
export function linkSubs(subs, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const map = new Map();
  subs.forEach((s, i) => {
    const name = `${String(i + 1).padStart(4, '0')}_${path.basename(s.file).replace(/[^\w.-]+/g, '_')}`;
    fs.symlinkSync(path.resolve(s.file), path.join(dir, name));
    map.set(name, s.file);
  });
  return map;
}
