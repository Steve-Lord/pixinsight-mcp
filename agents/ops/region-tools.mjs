// Steer edge tools (spec docs/superpowers/specs/2026-12-15-steer-edges-design.md): feathered region masks for a
// corner, a side, a rectangle or one side of a straight line, and the DynamicCrop box for an edge trim. Pure.

const BIG = 1e7;   // a rectangle edge on the frame boundary never fades
const ramp = (d, f) => Math.min(1, Math.max(0, d / f + 0.5));

/**
 * @param {{W:number,H:number,region:string,size?:number,rect?:{x,y,w,h},line?:{x0,y0,x1,y1,keep:{x,y}},feather?:number}} o
 * region: corner_tl|corner_tr|corner_bl|corner_br|top|bottom|left|right (size = fraction of the frame, default 0.3),
 * rect (pixels) or line (the side holding `keep` is 1). The boundary is 0.5, feathered over `feather` px.
 */
export function regionMaskSpec({ W, H, region, size = 0.3, rect = null, line = null, feather = null }) {
  if (!(W > 0 && H > 0)) throw new Error('region mask: no frame size');
  const f = Math.max(1, feather ?? Math.round(0.03 * Math.min(W, H)));
  if (region === 'line') {
    const { x0, y0, x1, y1, keep } = line || {};
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (!(len > 0)) throw new Error('region mask line: give two different points');
    let a = -(y1 - y0) / len, b = (x1 - x0) / len, c = -(a * x0 + b * y0);
    const k = a * keep?.x + b * keep?.y + c;
    if (!Number.isFinite(k) || Math.abs(k) < 1e-9) throw new Error('region mask line: the keep point must be off the line, on the side to mask');
    if (k < 0) { a = -a; b = -b; c = -c; }
    return { kind: 'line', a, b, c, f };
  }
  const s = Math.min(1, Math.max(0.02, size));
  let x0 = -BIG, x1 = BIG, y0 = -BIG, y1 = BIG;
  if (region === 'rect') {
    if (!rect || !(rect.w > 0) || !(rect.h > 0)) throw new Error('region mask rect: give {x, y, w, h} in pixels');
    x0 = rect.x; x1 = rect.x + rect.w; y0 = rect.y; y1 = rect.y + rect.h;
  } else {
    const m = /^corner_(t|b)(l|r)$/.exec(region);
    const v = m ? m[1] : { top: 't', bottom: 'b' }[region], h = m ? m[2] : { left: 'l', right: 'r' }[region];
    if (!v && !h) throw new Error(`region mask: unknown region ${region}`);
    if (v === 't') y1 = s * H; if (v === 'b') y0 = H - s * H;
    if (h === 'l') x1 = s * W; if (h === 'r') x0 = W - s * W;
  }
  return { kind: 'rect', x0, x1, y0, y1, f };
}

export function regionMaskValue(spec, x, y) {
  if (spec.kind === 'line') return ramp(spec.a * x + spec.b * y + spec.c, spec.f);
  const { x0, x1, y0, y1, f } = spec;
  return ramp(x - x0, f) * ramp(x1 - x, f) * ramp(y - y0, f) * ramp(y1 - y, f);
}

const num = (v) => Number(v.toPrecision(12)).toString();
const pmRamp = (d, f) => `min(1,max(0,(${d})/${num(f)}+0.5))`;

/** PixelMath for the spec (x(), y() in pixels): the same values as regionMaskValue. */
export function regionMaskPixelMath(spec) {
  if (spec.kind === 'line') return pmRamp(`${num(spec.a)}*x()+${num(spec.b)}*y()+${num(spec.c)}`, spec.f);
  const t = [];
  if (spec.x0 > -BIG) t.push(pmRamp(`x()-${num(spec.x0)}`, spec.f));
  if (spec.x1 < BIG) t.push(pmRamp(`${num(spec.x1)}-x()`, spec.f));
  if (spec.y0 > -BIG) t.push(pmRamp(`y()-${num(spec.y0)}`, spec.f));
  if (spec.y1 < BIG) t.push(pmRamp(`${num(spec.y1)}-y()`, spec.f));
  return t.length ? t.join('*') : '1';
}

/** DynamicCrop box for pixel trims off each side; each side at most 25 % of its dimension. */
export const CROP_EDGES_MAX = 0.06;
export function cropEdgesBox(W, H, { left = 0, top = 0, right = 0, bottom = 0 } = {}) {
  const t = { left, top, right, bottom };
  for (const [k, v] of Object.entries(t)) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`crop_edges: ${k} must not be negative`);
    t[k] = Math.round(v);
  }
  if (t.left + t.right + t.top + t.bottom === 0) throw new Error('crop_edges: nothing to trim');
  for (const [k, v] of Object.entries(t)) {
    const dim = k === 'left' || k === 'right' ? W : H;
    // thin strips only (2026-12-15: three steer crops took IC1805 G to 78 % of the frame); level a low-coverage zone instead
    if (v > CROP_EDGES_MAX * dim) throw new Error(`crop_edges: ${k} ${v} px is over 6 % of the frame (${dim} px); level a deeper low-coverage zone (region_mask + per-channel curves) instead of cropping it`);
  }
  const w = W - t.left - t.right, h = H - t.top - t.bottom;
  return { ...t, w, h, cx: (t.left + w / 2) / W, cy: (t.top + h / 2) / H, fw: w / W, fh: h / H };
}
