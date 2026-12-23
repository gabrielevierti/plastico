// Reads what the map does not say from an aerial photo: the colour of every roof,
// whether it is tiled, and where the lawns and the trees really are.
// The photo is {nx, ny, rgb}: row 0 = south edge, covering the model's bbox exactly.
import { simplifyLine } from './geo.js';

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
/** Fired clay: redder than green, greener than blue, and not grey. */
export const isTile = (r, g, b) => r > 60 && r > g * 1.13 && g > b * 1.02 && r > b * 1.32;
/** Vegetation: green stands out, in light or in shade. */
export const greenness = (r, g, b) => (2 * g - r - b) / (r + g + b + 1);

function boxBlur(src, nx, ny, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const run = (a, b, n, st, lines, ls) => {
    for (let l = 0; l < lines; l++) {
      const o = l * ls; let sum = 0, cnt = 0;
      for (let i = 0; i <= Math.min(r, n - 1); i++) { sum += a[o + i * st]; cnt++; }
      for (let i = 0; i < n; i++) {
        b[o + i * st] = sum / cnt;
        if (i + r + 1 < n) { sum += a[o + (i + r + 1) * st]; cnt++; }
        if (i - r >= 0) { sum -= a[o + (i - r) * st]; cnt--; }
      }
    }
  };
  run(src, tmp, nx, 1, ny, nx); run(tmp, out, ny, nx, nx, 1);
  return out;
}

/** What a roof looks like: its median colour in the light, and how much of it is tiled. Null when too few pixels. */
export function roofLook(photo, ring, toPx, holes = []) {
  const px = ring.map(toPx), hs = holes.map((h) => h.map(toPx)), all = [px, ...hs];
  let y0 = Infinity, y1 = -Infinity;
  for (const p of px) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  y0 = Math.max(0, Math.ceil(y0)); y1 = Math.min(photo.ny - 1, Math.floor(y1));
  const pick = [], skip = Math.max(1, Math.floor((y1 - y0) / 80));
  for (let y = y0; y <= y1; y += skip) {
    const xs = [];
    for (const r of all) for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(photo.nx - 1, xs[k + 1]); x += skip) {
      const o = 3 * (y * photo.nx + x), r = photo.rgb[o], g = photo.rgb[o + 1], b = photo.rgb[o + 2];
      pick.push([luma(r, g, b), r, g, b]);
    }
  }
  if (pick.length < 6) return null;
  // shade and overhanging trees say nothing about the roof
  pick.sort((a, b) => a[0] - b[0]);
  const lit = pick.slice(Math.floor(pick.length * 0.3)).filter((p) => greenness(p[1], p[2], p[3]) < 0.07);
  if (lit.length < 4) return null;
  const mid = (i) => { const v = lit.map((p) => p[i]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const hex = '#' + [mid(1), mid(2), mid(3)].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  return { color: hex, tiled: lit.filter((p) => isTile(p[1], p[2], p[3])).length / lit.length };
}

/** Every outline of a mask, holes included (fill with the even-odd rule), in pixel corners. */
export function outlines(mask, nx, ny) {
  const W = nx + 1, next = new Map();
  const at = (x, y) => (x >= 0 && y >= 0 && x < nx && y < ny ? mask[y * nx + x] : 0);
  const add = (a, b) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!mask[y * nx + x]) continue;
    const k = y * W + x;
    if (!at(x, y - 1)) add(k, k + 1);
    if (!at(x + 1, y)) add(k + 1, k + 1 + W);
    if (!at(x, y + 1)) add(k + 1 + W, k + W);
    if (!at(x - 1, y)) add(k + W, k);
  }
  const rings = [];
  for (const [start, list] of next) while (list.length) {
    const ring = [start];
    let to = list.pop();
    while (to !== start) { ring.push(to); const n = next.get(to); if (!n || !n.length) break; to = n.pop(); }
    rings.push(ring.map((k) => [k % W, Math.floor(k / W)]));
  }
  return rings;
}

/**
 * Lawns and trees. mPerPx is the size of a pixel on the ground.
 * Returns { lawns: rings (even-odd), canopy: rings, trees: [{p, r}] } in pixels.
 */
export function vegetation(photo, mPerPx, minArea = 40, tol = 0.5) {
  const { nx, ny, rgb } = photo, n = nx * ny, veg = new Float32Array(n), lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgb[3 * i], g = rgb[3 * i + 1], b = rgb[3 * i + 2];
    lum[i] = luma(r, g, b);
    veg[i] = greenness(r, g, b) > 0.045 && g >= r * 0.98 && g > b * 1.04 && lum[i] > 14 ? 1 : 0;
  }
  const soft = boxBlur(veg, nx, ny, Math.max(1, Math.round(1.6 / mPerPx)));
  const calm = boxBlur(lum, nx, ny, Math.max(1, Math.round(1.8 / mPerPx)));
  // trees are the darker part of the green: the cut comes from the photo itself (Otsu)
  const hist = new Float64Array(256); let tot = 0, sum = 0;
  for (let i = 0; i < n; i++) if (soft[i] > 0.5) { const v = Math.min(255, calm[i] | 0); hist[v]++; tot++; sum += v; }
  let best = -1, cut = 80, wb = 0, sb = 0;
  for (let v = 0; v < 256; v++) { wb += hist[v]; sb += v * hist[v]; const wf = tot - wb; if (!wb || !wf) continue; const d = sb / wb - (sum - sb) / wf, s = wb * wf * d * d; if (s > best) { best = s; cut = v; } }
  cut = Math.max(45, Math.min(95, cut));
  const green = new Uint8Array(n), wood = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (soft[i] > 0.5) { green[i] = 1; if (calm[i] <= cut) wood[i] = 1; }
  const minPx = minArea / (mPerPx * mPerPx);
  const tidy = (mask) => outlines(mask, nx, ny).filter((r) => {
    let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a) / 2 > minPx;
  }).map((r) => {
    // average the pixel staircase away, then thin
    const m = r.length, k = Math.max(2, Math.round(2 / mPerPx)), s = r.map((_, i) => { let x = 0, y = 0; for (let j = -k; j <= k; j++) { const q = r[(i + j + m * 4) % m]; x += q[0]; y += q[1]; } return [x / (2 * k + 1), y / (2 * k + 1)]; });
    return simplifyLine(s.concat([s[0]]), tol / mPerPx).slice(0, -1);
  }).filter((r) => r.length > 2);
  // one crown every few metres where the canopy is, bigger in the thick of it
  const deep = boxBlur(Float32Array.from(wood), nx, ny, Math.max(1, Math.round(3 / mPerPx)));
  const step = 6.2 / mPerPx, trees = [];
  for (let j = 0; j * step < ny; j++) for (let i = 0; i * step < nx; i++) {
    const h1 = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5) % 1, h2 = Math.abs(Math.sin(i * 269.5 + j * 183.3) * 43758.5) % 1;
    const x = (i + (j % 2) * 0.5 + 0.2 + 0.6 * h1) * step, y = (j + 0.2 + 0.6 * h2) * step;
    if (x >= nx || y >= ny) continue;
    const f = deep[(y | 0) * nx + (x | 0)];
    if (f > 0.45) trees.push({ p: [x, y], r: 2.4 + 2.1 * f * (0.6 + 0.4 * h2) });
  }
  return { lawns: tidy(green), canopy: tidy(wood), trees, cut };
}

/** A smaller copy of the photo, by averaging, so that a pixel is at least `m` metres. */
export function coarser(photo, mPerPx, m) {
  const k = Math.floor(m / mPerPx + 0.01);
  if (k < 2) return photo;
  const nx = Math.floor(photo.nx / k), ny = Math.floor(photo.ny / k), rgb = new Uint8Array(nx * ny * 3), sx = photo.nx / nx, sy = photo.ny / ny;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let b = 0; b < k; b++) for (let a = 0; a < k; a++) sum += photo.rgb[3 * (Math.min(photo.ny - 1, Math.floor(j * sy) + b) * photo.nx + Math.min(photo.nx - 1, Math.floor(i * sx) + a)) + c];
    rgb[3 * (j * nx + i) + c] = sum / (k * k);
  }
  return { nx, ny, rgb };
}

/**
 * The photo is taken slightly from the side, so tall roofs sit away from their footprint.
 * Finds that shift, in pixels per metre of height: the one that makes the inside of the
 * shifted footprints most even. buildings: [{ring (px), h (m)}].
 */
export function leanOf(photo, buildings, mPerPx) {
  const tall = buildings.filter((b) => b.h >= 7 && b.ring.length > 2).sort((a, b) => b.h - a.h).slice(0, 70).map((b) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of b.ring) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const pts = [], rim = [], e = 3 / mPerPx, wx = x1 - x0 + 2 * e, wy = y1 - y0 + 2 * e;
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      const x = x0 - e + (i + 0.5) / 16 * wx, y = y0 - e + (j + 0.5) / 16 * wy; let on = false;
      for (let q = 0, w = b.ring.length - 1; q < b.ring.length; w = q++) { const A = b.ring[q], B = b.ring[w]; if ((A[1] > y) !== (B[1] > y) && x < (B[0] - A[0]) * (y - A[1]) / (B[1] - A[1]) + A[0]) on = !on; }
      (on ? pts : rim).push([x, y]);
    }
    return { h: b.h, pts, rim, inside: x0 >= 0 && y0 >= 0 && x1 < photo.nx && y1 < photo.ny };
  }).filter((b) => b.inside && b.pts.length > 20);
  if (tall.length < 2) return [0, 0];
  const score = (vx, vy) => {
    let sum = 0;
    for (const b of tall) {
      const c = [[], [], []];
      for (const p of b.pts) {
        const x = Math.round(p[0] + vx * b.h), y = Math.round(p[1] + vy * b.h);
        if (x < 0 || y < 0 || x >= photo.nx || y >= photo.ny) continue;
        const o = 3 * (y * photo.nx + x); for (let k = 0; k < 3; k++) c[k].push(photo.rgb[o + k]);
      }
      if (c[0].length < b.pts.length * 0.7) continue;
      const mid = c.map((v) => v.slice().sort((a, q) => a - q)[v.length >> 1]);
      let near = 0; for (let i = 0; i < c[0].length; i++) if (Math.abs(c[0][i] - mid[0]) + Math.abs(c[1][i] - mid[1]) + Math.abs(c[2][i] - mid[2]) < 75) near++;
      // the roof ends where the footprint ends: what lies just outside should look different
      let out = 0; for (const p of b.rim) { const o = 3 * (Math.min(photo.ny - 1, Math.max(0, Math.round(p[1] + vy * b.h))) * photo.nx + Math.min(photo.nx - 1, Math.max(0, Math.round(p[0] + vx * b.h)))); if (Math.abs(photo.rgb[o] - mid[0]) + Math.abs(photo.rgb[o + 1] - mid[1]) + Math.abs(photo.rgb[o + 2] - mid[2]) < 75) out++; }
      // an even patch of lawn or of deep shade is not a roof
      sum += (near / c[0].length - 0.6 * out / Math.max(1, b.rim.length)) * (greenness(...mid) > 0.045 || luma(...mid) < 45 ? 0.3 : 1);
    }
    return sum / tall.length - 0.05 * Math.hypot(vx, vy) * mPerPx;
  };
  let best = [0, 0], top = score(0, 0) + 0.02;
  const seek = (cx, cy, reach, step) => { for (let a = -reach; a <= reach + 1e-9; a += step) for (let b = -reach; b <= reach + 1e-9; b += step) { const q = score((cx + a) / mPerPx, (cy + b) / mPerPx); if (q > top) { top = q; best = [cx + a, cy + b]; } } };
  seek(0, 0, 0.6, 0.1); seek(best[0], best[1], 0.075, 0.025);
  return [best[0] / mPerPx, best[1] / mPerPx];
}

/**
 * Cars, where the photo shows them. `where` is a mask (0 = do not look), `along(x, y)` the direction of
 * the nearest street in radians. Each candidate is a car-sized box that stands out from the paving
 * around it on all sides. Returns [{p, ang, color, score}] in pixels. Needs pixels of 0.4 m or less.
 */
export function findCars(photo, mPerPx, where, along) {
  const { nx, ny, rgb } = photo, n = nx * ny, m = 1 / mPerPx;
  if (mPerPx > 0.42) return [];
  const lum = new Float32Array(n), ca = new Float32Array(n), cb = new Float32Array(n);
  for (let i = 0; i < n; i++) { const r = rgb[3 * i], g = rgb[3 * i + 1], b = rgb[3 * i + 2]; lum[i] = luma(r, g, b); ca[i] = r - g; cb[i] = b - g; }
  // the paving, looked at every 4 m: the usual tone among the street pixels around
  const cell = Math.max(4, Math.round(4 * m)), gx = Math.ceil(nx / cell), gy = Math.ceil(ny / cell), base = new Float32Array(gx * gy * 3).fill(NaN);
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const L = [], A = [], B = [], R = Math.round(6 * m), st = Math.max(1, Math.round(0.5 * m));
    for (let y = Math.max(0, j * cell + (cell >> 1) - R); y < Math.min(ny, j * cell + (cell >> 1) + R); y += st) for (let x = Math.max(0, i * cell + (cell >> 1) - R); x < Math.min(nx, i * cell + (cell >> 1) + R); x += st) {
      const q = y * nx + x; if (where[q] && greenness(rgb[3 * q], rgb[3 * q + 1], rgb[3 * q + 2]) < 0.06) { L.push(lum[q]); A.push(ca[q]); B.push(cb[q]); }
    }
    if (L.length < 30) continue;
    const mid = (v) => v.sort((a, b) => a - b)[v.length >> 1], o = 3 * (j * gx + i);
    base[o] = mid(L); base[o + 1] = mid(A); base[o + 2] = mid(B);
  }
  const dev = new Float32Array(n);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const o = 3 * (Math.floor(y / cell) * gx + Math.floor(x / cell)), q = y * nx + x;
    if (!(base[o] >= 0) || (greenness(rgb[3 * q], rgb[3 * q + 1], rgb[3 * q + 2]) > 0.07 && rgb[3 * q + 1] > rgb[3 * q])) continue;      // leaves and grass are no cars
    const d = lum[q] - base[o], tone = d > 0 ? d / 60 : -d / Math.max(18, base[o] * 0.55);
    dev[q] = Math.min(1, Math.max(tone, (Math.abs(ca[q] - base[o + 1]) + Math.abs(cb[q] - base[o + 2])) / 55));
  }
  const at = (x, y) => { const i = Math.round(x), j = Math.round(y); return i < 0 || j < 0 || i >= nx || j >= ny ? 0 : dev[j * nx + i]; };
  const inBox = [], sides = [[], [], [], []];
  for (let a = -4; a <= 4; a++) for (let b = -1.5; b <= 1.5; b++) inBox.push([a / 4 * 1.95 * m, b / 1.5 * 0.68 * m]);
  for (let a = -4; a <= 4; a++) { sides[0].push([a / 4 * 1.8 * m, 1.3 * m]); sides[1].push([a / 4 * 1.8 * m, -1.3 * m]); }
  for (let b = -1; b <= 1; b++) { sides[2].push([2.75 * m, b * 0.55 * m]); sides[3].push([-2.75 * m, b * 0.55 * m]); }
  const mean = (list, x, y, c, s) => { let t = 0; for (const [u, v] of list) t += at(x + c * u - s * v, y + s * u + c * v); return t / list.length; };
  const found = [], step = Math.max(1, Math.round(0.35 * m));
  for (let y = step; y < ny; y += step) for (let x = step; x < nx; x += step) {
    if (!where[y * nx + x]) continue;
    const dir = along(x, y); let top = null;
    for (const t of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4, 0.14, -0.14]) {
      const c = Math.cos(dir + t), s = Math.sin(dir + t), body = mean(inBox, x, y, c, s);
      if (body < 0.42) continue;
      const e = sides.map((l) => mean(l, x, y, c, s)).sort((a, b) => b - a);
      // one side may touch its neighbour or a kerb; the others must be paving
      const score = body - 0.25 * e[0] - 0.3 * e[1] - 0.25 * e[2] - 0.1 * e[3] - (Math.abs(t) > 0.5 && Math.abs(t) < 1 ? 0.04 : 0);
      if (e[1] < 0.55 && score > 0.3 && (!top || score > top.score)) top = { p: [x, y], ang: dir + t, score };
    }
    if (!top) continue;
    // a car stands on paving: enough of what lies within a few metres must be just that, not shade or leaves
    let clear = 0, dim = 0;
    for (let k = 0; k < 24; k++) { const r = (2.2 + 1.5 * (k % 3) / 2) * m, i = Math.round(x + r * Math.cos(k * 0.2618)), j = Math.round(y + r * Math.sin(k * 0.2618)); if (i < 0 || j < 0 || i >= nx || j >= ny) continue; const q = j * nx + i, leaf = greenness(rgb[3 * q], rgb[3 * q + 1], rgb[3 * q + 2]) > 0.05; if (leaf || lum[q] < 26) dim++; else if (dev[q] < 0.35) clear++; }
    if (clear < 5 || dim > 13) continue;
    found.push(top);
  }
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    const clash = kept.some((k) => { const dx = f.p[0] - k.p[0], dy = f.p[1] - k.p[1], c = Math.cos(k.ang), s = Math.sin(k.ang), same = Math.abs(Math.cos(f.ang - k.ang)) > 0.8; return Math.abs(c * dx + s * dy) < (same ? 4.3 : 3.2) * m && Math.abs(c * dy - s * dx) < (same ? 2.0 : 3.2) * m; });
    if (!clash) kept.push(f);
  }
  for (const f of kept) {
    const c = Math.cos(f.ang), s = Math.sin(f.ang), px = [];
    for (const [u, v] of inBox) { const q = Math.min(ny - 1, Math.max(0, Math.round(f.p[1] + s * u + c * v))) * nx + Math.min(nx - 1, Math.max(0, Math.round(f.p[0] + c * u - s * v))); px.push([lum[q], rgb[3 * q], rgb[3 * q + 1], rgb[3 * q + 2]]); }
    // the paint is the brighter part; glass and shade are the darker one
    px.sort((a, b) => a[0] - b[0]); const p = px[Math.floor(px.length * 0.7)];
    f.color = '#' + p.slice(1).map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  return kept;
}

/** A photo is darker than a printed model on a table: open the shadows, keep the hue. */
export const lift = (rgb, g = 0.74) => '#' + rgb.map((v) => Math.round(255 * Math.min(1, 1.02 * (v / 255) ** g)).toString(16).padStart(2, '0')).join('');
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const midRgb = (list) => [0, 1, 2].map((c) => { const v = list.map((p) => p[c]).sort((a, b) => a - b); return v[v.length >> 1]; });

/** The few colours that best stand for many: [{ rgb, w }] -> at most k colours, the commonest first. */
export function mainColours(items, k) {
  if (!items.length) return [];
  const far = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const cs = [items.reduce((a, b) => (b.w > a.w ? b : a)).rgb.slice()];
  while (cs.length < k) { let best = null, top = 700; for (const it of items) { const d = Math.min(...cs.map((c) => far(c, it.rgb))) * Math.min(1, it.w); if (d > top) { top = d; best = it; } } if (!best) break; cs.push(best.rgb.slice()); }
  let size = [];
  for (let n = 0; n < 12; n++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    for (const it of items) { let j = 0; cs.forEach((c, i) => { if (far(c, it.rgb) < far(cs[j], it.rgb)) j = i; }); for (let c = 0; c < 3; c++) sum[j][c] += it.rgb[c] * it.w; sum[j][3] += it.w; }
    sum.forEach((t, i) => { if (t[3]) for (let c = 0; c < 3; c++) cs[i][c] = t[c] / t[3]; }); size = sum.map((t) => t[3]);
  }
  return cs.map((c, i) => ({ c, n: size[i] })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map((x) => x.c);
}

const blend = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
/** The colours of the place itself. roofs: [{ color, area }]; onRoad and onWater: pixels known to lie there. */
export function placeTones(photo, roofs, onRoad, onWater) {
  const { nx, ny, rgb } = photo, st = Math.max(1, Math.floor(Math.sqrt(nx * ny / 60000))), leaf = [], bare = [], at = (x, y) => { const o = 3 * (y * nx + x); return [rgb[o], rgb[o + 1], rgb[o + 2]]; };
  for (let y = 0; y < ny; y += st) for (let x = 0; x < nx; x += st) {
    const c = at(x, y), l = luma(...c), g = greenness(...c);
    if (g > 0.05 && c[1] > c[2] && l > 18) leaf.push([...c, l]); else if (g < 0.03 && l > 95 && l < 205 && c[0] >= c[2]) bare.push(c);
  }
  const pick = (pts, lo) => { const v = pts.filter((p) => p[0] >= 0 && p[1] >= 0 && p[0] < nx && p[1] < ny).map((p) => at(Math.floor(p[0]), Math.floor(p[1]))).filter((c) => luma(...c) > lo); return v.length > 20 ? midRgb(v) : null; };
  const out = {};
  if (leaf.length > 80) {
    leaf.sort((a, b) => a[3] - b[3]); const part = (a, b) => midRgb(leaf.slice(Math.floor(leaf.length * a), Math.max(1, Math.floor(leaf.length * b))));
    const leafy = (c) => { const g = c[1]; return [Math.max(g * 0.8, Math.min(g * 0.97, c[0])), g, Math.min(g * 0.7, c[2])]; };      // haze and shade turn leaves blue: on the table they would look like slate
    out.green = [lift(leafy(part(0.72, 1)), 0.7), lift(leafy(part(0.4, 0.65)), 0.7)]; out.trees = [lift(leafy(part(0.25, 0.55)), 0.66), lift(leafy(part(0.05, 0.3)), 0.68), '#5b4a3a'];
  }
  if (bare.length > 80) out.terrain = [lift(blend(midRgb(bare), [168, 158, 140], 0.45), 0.6)];
  const road = pick(onRoad, 40), water = pick(onWater, 4);
  if (road) { const l = luma(...road); out.roads = [lift(blend(road, [l, l, l * 0.98], 0.75), 0.86)]; }      // asphalt is grey, whatever the light does to it
  if (water) { const c = lift(blend(water, [30, 62, 78], 0.45), 0.66); /* the glare of the sky, taken off */ out.water = [c]; out.sea = [c]; out.rivers = [c]; }
  const r = mainColours(roofs.map((q) => ({ rgb: hexRgb(q.color), w: Math.max(0.2, q.area / 150) })), 6); if (r.length) out.roofs = r.map((c) => lift(c.map(Math.round), 0.84));
  return out;
}
