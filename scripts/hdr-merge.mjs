#!/usr/bin/env node
// Merge a short-exposure linear colour master into a long one (see agents/ops/hdr-merge.mjs).
// Usage: node scripts/hdr-merge.mjs --long <300s.xisf> --short <30s.xisf> [--out <hdr.xisf>] [--ramp-lo 0.7] [--ramp-hi 0.9]
// Both masters must be registered to the same reference and cropped identically (same geometry).
import { createBridgeContext } from '../agents/ops/bridge.mjs';
import { ensureHdrMaster } from '../agents/ops/hdr-merge.mjs';

const a = process.argv.slice(2), get = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
const long = get('--long'), short = get('--short');
if (!long || !short) { console.error('Usage: node scripts/hdr-merge.mjs --long <long.xisf> --short <short.xisf> [--out <out.xisf>] [--ramp-lo x] [--ramp-hi x]'); process.exit(1); }
const hdr = {};
if (get('--out')) hdr.out = get('--out');
if (get('--ramp-lo')) hdr.rampLo = +get('--ramp-lo');
if (get('--ramp-hi')) hdr.rampHi = +get('--ramp-hi');
try {
  const r = await ensureHdrMaster(createBridgeContext({ log: () => {} }), { RGB: long, RGBShort: short, hdr });
  console.log(`  -> ${r.path}`);
  process.exit(0);
} catch (e) { console.error(`hdr-merge: ${e.message}`); process.exit(1); }
