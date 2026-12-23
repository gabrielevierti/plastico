// From a picture of an outline to a frame shape. The picture can be a line
// drawing (dark on light or light on dark), a filled silhouette, or a cut-out
// with a transparent background.

/** 1 where the picture has "ink": the lines or the silhouette. */
export function inkFromPixels(rgba, w, h) {
  const n = w * h, lum = new Uint8Array(n), ink = new Uint8Array(n);
  let clear = 0;
  for (let i = 0; i < n; i++) {
    const a = rgba[4 * i + 3];
    if (a < 128) clear++;
    lum[i] = Math.round(0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2]);
  }
  if (clear > n * 0.04) {                      // a cut-out: whatever is opaque is the drawing
    for (let i = 0; i < n; i++) ink[i] = rgba[4 * i + 3] >= 128 ? 1 : 0;
    return ink;
  }
  // Otsu's threshold between paper and ink
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) hist[lum[i]]++;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let best = 0, cut = 127, wB = 0, sB = 0;
  for (let v = 0; v < 256; v++) {
    wB += hist[v];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sB += v * hist[v];
    const d = sB / wB - (sum - sB) / wF, between = wB * wF * d * d;
    if (between > best) { best = between; cut = v; }
  }
  // the paper is whatever the border of the picture mostly is
  let dark = 0, count = 0;
  const border = (i) => { count++; if (lum[i] <= cut) dark++; };
  for (let x = 0; x < w; x++) { border(x); border((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { border(y * w); border(y * w + w - 1); }
  const paperDark = dark > count / 2;
  for (let i = 0; i < n; i++) ink[i] = (lum[i] <= cut) !== paperDark ? 1 : 0;
  return ink;
}

/** The ink plus everything it encloses. */
export function fillEnclosed(ink, w, h) {
  const n = w * h, wall = new Uint8Array(n);
  // thicken the lines by a pixel, so hairline gaps in a hand drawing do not leak
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (ink[i] || (x > 0 && ink[i - 1]) || (x < w - 1 && ink[i + 1]) || (y > 0 && ink[i - w]) || (y < h - 1 && ink[i + w])) wall[i] = 1;
  }
  const out = new Uint8Array(n), stack = [];
  const seed = (i) => { if (!wall[i] && !out[i]) { out[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < n - w) seed(i + w);
  }
  const mask = new Uint8Array(n);
  let inkN = 0, area = 0;
  for (let i = 0; i < n; i++) { mask[i] = out[i] ? 0 : 1; area += mask[i]; inkN += ink[i]; }
  return { mask, area, ink: inkN };
}

/** The outer boundary of the largest blob, as a ring of pixel-corner points. */
export function traceMask(mask, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
  const W = w + 1, key = (x, y) => y * W + x;
  const edges = new Map();           // from-corner -> list of to-corners, shape on the right hand
  const add = (x0, y0, x1, y1) => { const k = key(x0, y0); if (!edges.has(k)) edges.set(k, []); edges.get(k).push(key(x1, y1)); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    if (!at(x, y - 1)) add(x, y, x + 1, y);
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) add(x, y + 1, x, y);
  }
  let best = null, bestArea = 0;
  for (const [start, list] of edges) {
    while (list.length) {
      const ring = [];
      let from = start, to = list.pop(), dx = (to % W) - (from % W), dy = Math.floor(to / W) - Math.floor(from / W);
      ring.push([from % W, Math.floor(from / W)]);
      for (let guard = 0; to !== start && guard < 4e6; guard++) {
        ring.push([to % W, Math.floor(to / W)]);
        const next = edges.get(to);
        if (!next || !next.length) break;
        // where two blobs touch at a corner, turn right: it keeps them apart
        let pick = 0;
        if (next.length > 1) {
          const want = [[-dy, dx], [dx, dy], [dy, -dx]];
          outer: for (const [wx, wy] of want) for (let k = 0; k < next.length; k++) {
            if ((next[k] % W) - (to % W) === wx && Math.floor(next[k] / W) - Math.floor(to / W) === wy) { pick = k; break outer; }
          }
        }
        const nx = next.splice(pick, 1)[0];
        dx = (nx % W) - (to % W); dy = Math.floor(nx / W) - Math.floor(to / W);
        from = to; to = nx;
      }
      let a = 0;
      for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
      if (Math.abs(a) > bestArea) { bestArea = Math.abs(a); best = ring; }
    }
  }
  return best;
}

/** Fewer points, same line, for an open path. */
export function simplifyPath(pts, tol) { return pts.length < 3 ? pts.slice() : simplifyOpen(pts, tol); }
function simplifyOpen(pts, tol) {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0] - ax, by = pts[b][1] - ay, len = Math.hypot(bx, by) || 1;
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * by - (pts[i][1] - ay) * bx) / len;
      if (d > far) { far = d; at = i; }
    }
    if (far > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Fewer points, same outline, for a closed ring. */
export function simplifyRing(ring, tol, maxPoints = Infinity) {
  if (ring.length < 5) return ring.slice();
  let far = 0, at = 0;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > far) { far = d; at = i; } }
  for (let t = tol; ; t *= 1.4) {
    const a = simplifyOpen(ring.slice(0, at + 1), t), b = simplifyOpen(ring.slice(at).concat([ring[0]]), t);
    const out = a.slice(0, -1).concat(b.slice(0, -1));
    if (out.length <= maxPoints || t > tol * 60) return out;
  }
}

/** Softens the gentle bends of a traced curve and leaves real corners sharp. */
export function roundCorners(ring, maxTurnDeg = 48) {
  const out = [], n = ring.length, lim = Math.cos(maxTurnDeg * Math.PI / 180);
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n], b = ring[i], c = ring[(i + 1) % n];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const cos = (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
    if (cos > lim && cos < 0.9995) out.push([b[0] - ux * 0.25, b[1] - uy * 0.25], [b[0] + vx * 0.25, b[1] + vy * 0.25]);
    else out.push(b);
  }
  return out;
}

/**
 * The whole way: pixels in, outline out. The ring is centred on the origin and
 * its longer side measures 1; y grows downwards, as on screen.
 */
export function outlineFromPixels(rgba, w, h, maxPoints = 140) {
  const ink = inkFromPixels(rgba, w, h);
  const { mask, area, ink: inkN } = fillEnclosed(ink, w, h);
  if (area < w * h * 0.004) return { error: 'empty' };
  if (area > w * h * 0.985) return { error: 'full' };
  const ring = traceMask(mask, w, h);
  if (!ring || ring.length < 4) return { error: 'empty' };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  a = Math.abs(a) / 2;
  // only strokes, with nothing inside them: the outline is not closed.
  // (area over half the boundary length is the mean width of the shape)
  if (a / (ring.length / 2) < Math.max(7, Math.max(w, h) * 0.022) && inkN < w * h * 0.12) return { error: 'open' };
  const side = Math.max(x1 - x0, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // the trace runs along pixel edges: average the staircase away before thinning it
  const soft = ring.map((_, i) => {
    let x = 0, y = 0;
    for (let k = -2; k <= 2; k++) { const q = ring[(i + k + ring.length) % ring.length]; x += q[0]; y += q[1]; }
    return [x / 5, y / 5];
  });
  const slim = simplifyRing(soft, Math.max(0.7, side / 520), maxPoints);
  return { ring: roundCorners(slim, 48).map((p) => [(p[0] - cx) / side, (p[1] - cy) / side]), aspect: (x1 - x0) / (y1 - y0), coverage: a / (w * h) };
}

/** Reads an image file in the browser and returns its outline. */
export async function outlineFromFile(file, size = 420) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('image')); img.src = url; });
    const iw = img.naturalWidth || 300, ih = img.naturalHeight || 300, k = size / Math.max(iw, ih);
    // a margin of paper all round, so a shape that touches the edge of the picture still closes
    const pad = 6, w = Math.max(8, Math.round(iw * k)) + pad * 2, h = Math.max(8, Math.round(ih * k)) + pad * 2;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, pad, pad, w - pad * 2, h - pad * 2);
    const px = g.getImageData(0, 0, w, h).data;
    // fill the margin with the picture's own border colour (or leave it clear for a cut-out)
    const edge = [0, 0, 0, 0];
    let cnt = 0;
    for (let x = pad; x < w - pad; x += 3) for (const y of [pad, h - pad - 1]) { const i = 4 * (y * w + x); for (let q = 0; q < 4; q++) edge[q] += px[i + q]; cnt++; }
    for (let q = 0; q < 4; q++) edge[q] = Math.round(edge[q] / Math.max(1, cnt));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x >= pad && x < w - pad && y >= pad && y < h - pad) continue;
      const i = 4 * (y * w + x);
      px[i] = edge[0]; px[i + 1] = edge[1]; px[i + 2] = edge[2]; px[i + 3] = edge[3];
    }
    return outlineFromPixels(px, w, h);
  } finally { URL.revokeObjectURL(url); }
}
