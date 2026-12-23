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
