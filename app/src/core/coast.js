// Builds sea polygons inside a rectangle from OSM coastline lines.
// OSM draws coastlines with land on the left and sea on the right.

import { signedArea } from './geo.js';

function clipSegment(p, q, r) {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const P = [-dx, dx, -dy, dy];
  const Q = [p[0] - r.xmin, r.xmax - p[0], p[1] - r.ymin, r.ymax - p[1]];
  for (let i = 0; i < 4; i++) {
    if (P[i] === 0) { if (Q[i] < 0) return null; continue; }
    const t = Q[i] / P[i];
    if (P[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
    else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [t0, t1];
}

/** Position on the rectangle border, clockwise from the north-west corner, in [0,4). */
function borderT(p, r) {
  const W = r.xmax - r.xmin, H = r.ymax - r.ymin, e = 1e-7 * Math.max(W, H);
  if (Math.abs(p[1] - r.ymax) <= e) return Math.min(0.999999, Math.max(0, (p[0] - r.xmin) / W));
  if (Math.abs(p[0] - r.xmax) <= e) return 1 + Math.min(0.999999, Math.max(0, (r.ymax - p[1]) / H));
  if (Math.abs(p[1] - r.ymin) <= e) return 2 + Math.min(0.999999, Math.max(0, (r.xmax - p[0]) / W));
  return 3 + Math.min(0.999999, Math.max(0, (p[1] - r.ymin) / H));
}

/**
 * @param chains coastline polylines (already stitched, direction preserved)
 * @param r {xmin,ymin,xmax,ymax}
 * @returns { sea: ring[], islands: ring[] } — both as plain rings
 */
export function seaPolygons(chains, r) {
  const pieces = [], closed = [];
  for (const chain of chains) {
    const isRing = chain.length > 3 &&
      chain[0][0] === chain[chain.length - 1][0] && chain[0][1] === chain[chain.length - 1][1];
    let cur = null, allInside = true;
    const local = [];
    for (let i = 0; i + 1 < chain.length; i++) {
      const p = chain[i], q = chain[i + 1];
      const c = clipSegment(p, q, r);
      if (!c) { allInside = false; if (cur) { local.push(cur); cur = null; } continue; }
      const [t0, t1] = c;
      const a = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0];
      const b = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
      if (t0 > 0 || t1 < 1) allInside = false;
      if (!cur) cur = [a];
      cur.push(b);
      if (t1 < 1) { local.push(cur); cur = null; }
    }
    if (cur) local.push(cur);
    if (isRing && allInside && local.length === 1) { closed.push(local[0].slice(0, -1)); continue; }
    // a ring cut by the border: its last and first pieces belong together
    if (isRing && local.length > 1) {
      const first = local[0], last = local[local.length - 1];
      const inside = (p) => p[0] > r.xmin && p[0] < r.xmax && p[1] > r.ymin && p[1] < r.ymax;
      if (inside(first[0]) && inside(last[last.length - 1])) {
        local[0] = last.concat(first.slice(1));
        local.pop();
      }
    }
    for (const l of local) if (l.length > 1) pieces.push(l);
  }

  // Only pieces that both enter and leave through the border can be walked.
  const eps = 1e-6 * Math.max(r.xmax - r.xmin, r.ymax - r.ymin);
  const onBorder = (p) => Math.abs(p[0] - r.xmin) <= eps || Math.abs(p[0] - r.xmax) <= eps ||
    Math.abs(p[1] - r.ymin) <= eps || Math.abs(p[1] - r.ymax) <= eps;
  const walk = pieces.filter((l) => onBorder(l[0]) && onBorder(l[l.length - 1]))
    .map((l) => ({ pts: l, t0: borderT(l[0], r), t1: borderT(l[l.length - 1], r), used: false }));

  const corners = [[r.xmin, r.ymax], [r.xmax, r.ymax], [r.xmax, r.ymin], [r.xmin, r.ymin]];
  const sea = [];
  for (const start of walk) {
    if (start.used) continue;
    const ring = [];
    let piece = start, guard = 0;
    for (;;) {
      piece.used = true;
      ring.push(...piece.pts);
      const from = piece.t1;
      let next = null, bestD = Infinity;
      for (const c of walk) {
        let d = c.t0 - from;
        if (d < 0) d += 4;
        if (d < bestD) { bestD = d; next = c; }
      }
      // corners passed while walking clockwise from `from` for a distance bestD
      for (let k = Math.floor(from) + 1; k < from + bestD; k++) ring.push(corners[k % 4]);
      if (next === start || next.used || ++guard > walk.length + 2) break;
      piece = next;
    }
    if (ring.length >= 3) sea.push(ring);
  }

  const islands = [];
  for (const ring of closed) {
    if (signedArea(ring) > 0) islands.push(ring);
    else sea.push(ring.slice().reverse());
  }
  // Islands only: everything around them is sea.
  if (!walk.length && islands.length && !sea.length) {
    sea.push([[r.xmin, r.ymin], [r.xmax, r.ymin], [r.xmax, r.ymax], [r.xmin, r.ymax]]);
  }
  return { sea, islands };
}
