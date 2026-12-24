// Small geometry helpers shared by the browser and the tests. No DOM here.

const R = 6371008.8;
const D2R = Math.PI / 180;

/** Local metric projection around the centre of a bbox {w,s,e,n} (degrees). */
export function makeProjection(bbox) {
  const lon0 = (bbox.w + bbox.e) / 2;
  const lat0 = (bbox.s + bbox.n) / 2;
  const kx = Math.cos(lat0 * D2R) * R * D2R;
  const ky = R * D2R;
  return {
    lon0, lat0,
    widthM: (bbox.e - bbox.w) * kx,
    heightM: (bbox.n - bbox.s) * ky,
    toM: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky],
  };
}

export function signedArea(ring) {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Douglas-Peucker for an open polyline. */
export function simplifyLine(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], ay = pts[a][1];
    const dx = pts[b][0] - ax, dy = pts[b][1] - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bestD = t2;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      let d;
      if (len2 === 0) d = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const ex = px - t * dx, ey = py - t * dy;
        d = ex * ex + ey * ey;
      }
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Drop the repeated closing point and consecutive duplicates of a ring. */
export function cleanRing(ring, eps = 1e-6) {
  const out = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps) out.pop();
  }
  return out;
}

/**
 * Minimum-area oriented bounding box of a ring.
 * Returns centre c, unit long axis u, unit short axis v, half extents a >= b.
 */
export function orientedBox(ring) {
  let best = null;
  const n = ring.length;
  const step = Math.max(1, Math.floor(n / 48));
  for (let i = 0; i < n; i += step) {
    const p = ring[i], q = ring[(i + 1) % n];
    let ux = q[0] - p[0], uy = q[1] - p[1];
    const l = Math.hypot(ux, uy);
    if (l < 1e-9) continue;
    ux /= l; uy /= l;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const r of ring) {
      const pu = r[0] * ux + r[1] * uy, pv = -r[0] * uy + r[1] * ux;
      if (pu < minU) minU = pu; if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv; if (pv > maxV) maxV = pv;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, ux, uy, minU, maxU, minV, maxV };
  }
  if (!best) return null;
  const cu = (best.minU + best.maxU) / 2, cv = (best.minV + best.maxV) / 2;
  let a = (best.maxU - best.minU) / 2, b = (best.maxV - best.minV) / 2;
  let u = [best.ux, best.uy], v = [-best.uy, best.ux];
  const c = [cu * u[0] + cv * v[0], cu * u[1] + cv * v[1]];
  if (b > a) { [a, b] = [b, a]; [u, v] = [v, [-u[0], -u[1]]]; }
  return { c, u, v, a, b };
}

/** Regular grid of heights with bilinear sampling. Row 0 is the south edge. */
export class HeightGrid {
  constructor(nx, ny, x0, y0, dx, dy, z) {
    Object.assign(this, { nx, ny, x0, y0, dx, dy, z });
  }
  at(x, y) {
    let fx = (x - this.x0) / this.dx, fy = (y - this.y0) / this.dy;
    fx = Math.max(0, Math.min(this.nx - 1, fx));
    fy = Math.max(0, Math.min(this.ny - 1, fy));
    const i = Math.min(this.nx - 2, Math.floor(fx)), j = Math.min(this.ny - 2, Math.floor(fy));
    const tx = fx - i, ty = fy - j, z = this.z, k = j * this.nx + i;
    return (z[k] * (1 - tx) + z[k + 1] * tx) * (1 - ty) + (z[k + this.nx] * (1 - tx) + z[k + this.nx + 1] * tx) * ty;
  }
}

export function median(values) {
  if (!values.length) return NaN;
  const s = Float64Array.from(values).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Value below which the given share of the numbers falls (0..1). */
export function quantile(values, q) {
  if (!values.length) return NaN;
  const s = Float64Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

/** Corner cutting: turns the kinks of a mapped line into curves, ends stay put. */
export function smoothLine(line, rounds = 2) {
  let pts = line;
  for (let r = 0; r < rounds && pts.length > 2; r++) {
    const out = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (i > 0) out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      if (i + 2 < pts.length) out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

export function lineLength(line) {
  let l = 0;
  for (let i = 0; i + 1 < line.length; i++) l += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  return l;
}

export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * The survey behind the terrain tiles saw roofs, not ground: on level land every large building comes out as a
 * hillock, and a cathedral as a hill. Where houses stand, the ground is taken from the open land around them, and
 * the fine ripple of the survey (heights in whole metres) is evened out. Only where the land is nearly level:
 * a town on a hill keeps its hill, which is far larger than any roof.
 *   elev: heights in metres, nx by ny, changed in place   built: 1 where a building stands
 *   cellM: metres per cell   limit: the most relief of the open land (2nd to 98th percentile) that still counts as level
 * Returns the relief found, in metres, or -1 if nothing was changed.
 */
export function groundUnderHouses(elev, nx, ny, built, cellM, limit = 26) {
  const n = nx * ny;
  // a roof is seen well beyond its walls: the survey has thirty-metre cells and its radar looks sideways, so that
  // in a street between houses it never reaches the ground. Only land a good way from any house is believed.
  const R = Math.max(1, Math.round(90 / cellM)), near = new Uint8Array(n), row = new Int32Array(Math.max(nx, ny) + 1);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass ? Uint8Array.from(near) : built, len = pass ? ny : nx, lines = pass ? nx : ny, step = pass ? nx : 1, jump = pass ? 1 : nx;
    for (let l = 0; l < lines; l++) {
      row[0] = 0; for (let i = 0; i < len; i++) row[i + 1] = row[i] + (src[l * jump + i * step] ? 1 : 0);
      for (let i = 0; i < len; i++) near[l * jump + i * step] = row[Math.min(len, i + R + 1)] - row[Math.max(0, i - R)] > 0 ? 1 : 0;
    }
  }
  // how much the open land rises and falls: that, not the roofs, says whether this is level country
  let open = 0; for (let i = 0; i < n; i++) if (!near[i]) open++;
  const few = open < n * 0.02, seen = few ? Float32Array.from(elev).sort() : Float32Array.from(elev).filter((_, i) => !near[i]).sort();
  const range = few ? (seen[Math.floor(n * 0.5)] - seen[Math.floor(n * 0.02)]) * 2 : seen[Math.floor(seen.length * 0.98)] - seen[Math.floor(seen.length * 0.02)];
  if (!(range <= limit)) return -1;
  if (open === n) { blur(elev, nx, ny, Math.round(45 / cellM)); return range; }
  if (few) { elev.fill(seen[Math.floor(n * 0.1)]); return range; }      // houses everywhere: the lowest tenth of what the survey saw is the nearest thing to the ground
  // push: ever coarser pictures of the open land...
  const levels = [{ nx, ny, v: Float32Array.from(elev, (e, i) => (near[i] ? 0 : e)), w: Float32Array.from(near, (b) => (b ? 0 : 1)) }];
  while (levels[levels.length - 1].nx > 2 || levels[levels.length - 1].ny > 2) {
    const a = levels[levels.length - 1], bx = Math.ceil(a.nx / 2), by = Math.ceil(a.ny / 2), v = new Float32Array(bx * by), w = new Float32Array(bx * by);
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) { const k = (j >> 1) * bx + (i >> 1), q = a.w[j * a.nx + i]; v[k] += a.v[j * a.nx + i] * q; w[k] += q; }
    for (let k = 0; k < v.length; k++) if (w[k] > 0) { v[k] /= w[k]; w[k] = 1; }
    levels.push({ nx: bx, ny: by, v, w });
  }
  // ...pull: each gap is filled from the coarser picture
  for (let l = levels.length - 2; l >= 0; l--) {
    const a = levels[l], b = levels[l + 1];
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) {
      const k = j * a.nx + i; if (a.w[k] > 0) continue;
      const fx = Math.max(0, Math.min(b.nx - 1, (i - 0.5) / 2)), fy = Math.max(0, Math.min(b.ny - 1, (j - 0.5) / 2)), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(b.nx - 1, x0 + 1), y1 = Math.min(b.ny - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
      a.v[k] = (b.v[y0 * b.nx + x0] * (1 - tx) + b.v[y0 * b.nx + x1] * tx) * (1 - ty) + (b.v[y1 * b.nx + x0] * (1 - tx) + b.v[y1 * b.nx + x1] * tx) * ty; a.w[k] = 1;
    }
  }
  elev.set(levels[0].v);
  blur(elev, nx, ny, Math.round(45 / cellM));
  return range;
}
function blur(d, nx, ny, r) {
  if (!(r >= 1)) return;
  const tmp = new Float32Array(Math.max(nx, ny));
  for (let pass = 0; pass < 4; pass++) {
    const along = pass % 2 === 0, len = along ? nx : ny, lines = along ? ny : nx, step = along ? 1 : nx, jump = along ? nx : 1;
    for (let l = 0; l < lines; l++) {
      for (let i = 0; i < len; i++) tmp[i] = d[l * jump + i * step];
      let sum = 0, cnt = 0; for (let i = 0; i <= Math.min(r, len - 1); i++) { sum += tmp[i]; cnt++; }
      for (let i = 0; i < len; i++) { d[l * jump + i * step] = sum / cnt; const add = i + r + 1, sub = i - r; if (add < len) { sum += tmp[add]; cnt++; } if (sub >= 0) { sum -= tmp[sub]; cnt--; } }
    }
  }
}
/** Marks on a grid of nx by ny cells over [x0, x0 + w] by [y0, y0 + h] every cell whose centre lies inside one of the rings. */
export function paintRings(mask, nx, ny, x0, y0, w, h, rings) {
  const fx = (nx - 1) / w, fy = (ny - 1) / h;
  for (const ring of rings) {
    let lo = Infinity, hi = -Infinity; for (const p of ring) { const y = (p[1] - y0) * fy; if (y < lo) lo = y; if (y > hi) hi = y; }
    for (let j = Math.max(0, Math.ceil(lo)); j <= Math.min(ny - 1, Math.floor(hi)); j++) {
      const xs = [];
      for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length], ya = (a[1] - y0) * fy, yb = (b[1] - y0) * fy; if ((ya <= j) !== (yb <= j)) xs.push(((a[0] - x0) + (j - ya) / (yb - ya) * (b[0] - a[0])) * fx); }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.ceil(xs[k])); i <= Math.min(nx - 1, Math.floor(xs[k + 1])); i++) mask[j * nx + i] = 1;
    }
  }
}
