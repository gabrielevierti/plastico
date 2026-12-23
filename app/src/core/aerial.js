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
