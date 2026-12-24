// The small things that make a close-up model read as a real place: road
// markings laid out the way they are painted, windows cut into the walls, and
// pitched roofs with true sloping faces. No dependency on the browser.

const PRIORITY = { motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, motorway_link: 5, trunk_link: 5, primary_link: 5,
  secondary_link: 4, tertiary_link: 4, unclassified: 3, residential: 3, road: 3, busway: 3, living_street: 2, service: 1, track: 0 };
const LINED = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

const quad = (a, b, half) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
  if (l < 1e-6) return null;
  const px = -dy / l * half, py = dx / l * half;
  return [[a[0] - px, a[1] - py], [b[0] - px, b[1] - py], [b[0] + px, b[1] + py], [a[0] + px, a[1] + py]];
};
const disc = (c, r, n = 20) => Array.from({ length: n }, (_, k) => [c[0] + Math.cos(k / n * 2 * Math.PI) * r, c[1] + Math.sin(k / n * 2 * Math.PI) * r]);

/** A polyline with running distances, so points and pieces can be taken by arc length. */
function measure(line) {
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  return { line, at, length: at[at.length - 1] };
}
function pointAt(m, d) {
  d = Math.max(0, Math.min(m.length, d));
  let i = 1;
  while (i < m.at.length - 1 && m.at[i] < d) i++;
  const a = m.line[i - 1], b = m.line[i], l = m.at[i] - m.at[i - 1] || 1, t = (d - m.at[i - 1]) / l;
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
}
/** The stretch of a measured line between two distances, as points. */
function piece(m, d0, d1) {
  const out = [pointAt(m, d0).p];
  for (let i = 1; i < m.at.length - 1; i++) if (m.at[i] > d0 + 1e-6 && m.at[i] < d1 - 1e-6) out.push(m.line[i]);
  out.push(pointAt(m, d1).p);
  return out;
}
const shift = (pts, d) => pts.map((p, i) => {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [p[0] - dy / l * d, p[1] + dx / l * d];
});
function nearestOn(m, p) {
  let best = { d: Infinity, at: 0 };
  for (let i = 0; i + 1 < m.line.length; i++) {
    const a = m.line[i], b = m.line[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
    if (d < best.d) best = { d, at: m.at[i] + Math.sqrt(l2) * t };
  }
  return best;
}

/**
 * Road markings for right-hand traffic.
 *   roads     [{line, raw, w (printed width, mm), width (m), cls, lanes, oneway}], line already smoothed, raw as mapped
 *   crossings [{p}]
 *   s         printed mm per metre
 *   lw        printed width of a painted line, mm
 * Returns polygons: `lines` (centre, lane and edge lines), `blocks` (zebra stripes
 * and stop lines) and `clear` (junction areas and the surroundings of crossings,
 * where no line is painted).
 */
export function roadMarkings({ roads, crossings, s, lw, edges = true }) {
  const lines = [], blocks = [], clear = [];
  const push = (list, q) => { if (q) list.push(q); };
  const key = (p) => Math.round(p[0] * 25) + ':' + Math.round(p[1] * 25);
  const ms = roads.map((r) => measure(r.line));

  // --- where roads meet -------------------------------------------------------
  const nodes = new Map();
  roads.forEach((r, ri) => {
    const raw = r.raw || r.line;
    raw.forEach((p, i) => {
      const k = key(p);
      if (!nodes.has(k)) nodes.set(k, { p, ends: [], through: [] });
      const n = nodes.get(k), closed = key(raw[0]) === key(raw[raw.length - 1]);
      if ((i === 0 || i === raw.length - 1) && !closed) n.ends.push({ ri, first: i === 0 }); else if (!(closed && i === raw.length - 1)) n.through.push(ri);
    });
  });
  const junctions = [];
  for (const n of nodes.values()) {
    const arms = n.ends.length + n.through.length * 2;
    if (arms < 3) continue;
    const all = [...n.ends.map((e) => e.ri), ...n.through];
    const half = Math.max(...all.map((ri) => roads[ri].w)) / 2;
    n.r = half * 1.25 + lw;
    n.top = Math.max(...all.map((ri) => PRIORITY[roads[ri].cls] ?? 1));
    junctions.push(n);
    clear.push(disc(n.p, n.r));
  }

  // --- stop lines: where a road ends on one that carries on ---------------------
  const barT = Math.max(0.5 * s, lw * 1.25);
  for (const n of junctions) {
    for (const e of n.ends) {
      const r = roads[e.ri], m = ms[e.ri], pr = PRIORITY[r.cls] ?? 1;
      const others = [...n.ends.filter((x) => x !== e).map((x) => x.ri), ...n.through];
      const yields = n.through.length > 0 || others.some((ri) => (PRIORITY[roads[ri].cls] ?? 1) > pr);
      // a way that leaves the junction one-way has nobody waiting on it
      if (!yields || (r.oneway && e.first) || r.w < 6 * lw || r.cls === 'service' || m.length < n.r * 2 + barT * 3) continue;
      const d = n.r + barT * 0.5;
      const q = pointAt(m, e.first ? d : m.length - d);
      // towards the junction; the lane on the right of that direction waits
      const t = e.first ? [-q.u[0], -q.u[1]] : q.u, right = [t[1], -t[0]];
      const hw = r.w / 2 - Math.max(0.3 * s, 0.25);
      const from = r.oneway ? -hw : lw * 0.5, to = hw;
      if (to - from < barT * 1.5) continue;
      push(blocks, quad([q.p[0] + right[0] * from, q.p[1] + right[1] * from], [q.p[0] + right[0] * to, q.p[1] + right[1] * to], barT / 2));
    }
  }

  // --- zebra crossings -----------------------------------------------------------
  const onRoad = new Map();
  roads.forEach((r, ri) => (r.raw || r.line).forEach((p) => { const k = key(p); if (!onRoad.has(k) || roads[onRoad.get(k)].w < r.w) onRoad.set(k, ri); }));
  const sw = Math.max(0.5 * s, lw * 1.05);
  for (const c of crossings) {
    let ri = onRoad.get(key(c.p));
    if (ri === undefined) {
      // not a point of any road as mapped: take the road it lies on, if any
      let best = Infinity;
      roads.forEach((r, k) => { const d = nearestOn(ms[k], c.p).d; if (d < r.w / 2 && d < best) { best = d; ri = k; } });
      if (ri === undefined) continue;
    }
    const r = roads[ri], m = ms[ri], near = nearestOn(m, c.p);
    if (near.d > r.w) continue;
    const hw = r.w / 2 - Math.max(0.25 * s, 0.2);
    const n = Math.floor((2 * hw + sw) / (2 * sw));
    if (n < 4) continue;
    const q = pointAt(m, near.at), u = q.u, v = [-u[1], u[0]];
    const len = Math.max(3.2 * s, sw * 2.4) / 2;
    for (let k = 0; k < n; k++) {
      const off = (k - (n - 1) / 2) * 2 * sw;
      const cx = q.p[0] + v[0] * off, cy = q.p[1] + v[1] * off;
      push(blocks, quad([cx - u[0] * len, cy - u[1] * len], [cx + u[0] * len, cy + u[1] * len], sw / 2));
    }
    // no line runs up to the stripes
    const g = len + Math.max(1.2 * s, lw * 2);
    push(clear, quad([q.p[0] - u[0] * g, q.p[1] - u[1] * g], [q.p[0] + u[0] * g, q.p[1] + u[1] * g], r.w));
  }

  // --- lines along the road --------------------------------------------------------
  const dashL = Math.max(3 * s, lw * 3), gapL = Math.max(4.5 * s, lw * 3.5);
  const solid = (pts, w) => { for (let i = 0; i + 1 < pts.length; i++) { push(lines, quad(pts[i], pts[i + 1], w / 2)); if (i) lines.push(disc(pts[i], w / 2)); } };      // a round joint, or bends open up like a comb
  const dashed = (m, d0, d1, off) => {
    const n = Math.max(1, Math.round((d1 - d0 + gapL) / (dashL + gapL)));
    const pitch = (d1 - d0 + gapL) / n, on = pitch - gapL;
    if (on < lw * 1.5) return;
    for (let k = 0; k < n; k++) solid(shift(piece(m, d0 + k * pitch, d0 + k * pitch + on), off), lw);
  };
  roads.forEach((r, ri) => {
    const m = ms[ri];
    const lanes = r.lanes || (r.oneway ? 1 : 2);
    const lined = r.lined || LINED.has(r.cls) || (r.lanes >= 2 && (PRIORITY[r.cls] ?? 0) >= 3);
    if (!lined || r.cls === 'service' || r.w < lw * 6 || m.length < dashL * 2) return;      // a line is one pass of the nozzle: on a narrow street it would swallow the lanes
    const room = r.w - 2 * Math.max(0.3 * s, 0.25);
    const lane = room / Math.max(1, lanes);
    if (lane < lw * 2.6) return;                       // too narrow to tell a line from the road
    // bends: where the road turns hard, the centre line is unbroken
    const bendy = [];
    const reach = Math.max(12 * s, dashL * 2);
    for (let d = 0; d < m.length; d += dashL) {
      const a = pointAt(m, Math.max(0, d - reach)).u, b = pointAt(m, Math.min(m.length, d + reach)).u;
      bendy.push(a[0] * b[0] + a[1] * b[1] < 0.9);
    }
    const run = (off, alwaysSolid, alwaysDashed) => {
      let d = 0;
      while (d < m.length - 1e-6) {
        const k = Math.floor(d / dashL), bend = alwaysSolid || (!alwaysDashed && bendy[Math.min(k, bendy.length - 1)]);
        let e = d;
        while (e < m.length - 1e-6 && (alwaysSolid || (!alwaysDashed && bendy[Math.min(Math.floor(e / dashL), bendy.length - 1)])) === bend) e += dashL;
        e = Math.min(e, m.length);
        if (bend) solid(shift(piece(m, d, e), off), lw); else dashed(m, d, e, off);
        d = e;
      }
    };
    if (!r.oneway) {
      if (lanes >= 4) { run(lw * 0.85, true); run(-lw * 0.85, true); } else run(0, false, false);
      const side = Math.floor(lanes / 2);
      for (let k = 1; k < side; k++) { run(k * lane, false, true); run(-k * lane, false, true); }
    } else for (let k = 1; k < lanes; k++) run((k - lanes / 2) * lane, false, true);
    if (edges && r.w >= lw * 12 && LINED.has(r.cls)) {
      const off = r.w / 2 - Math.max(0.3 * s, 0.25) - lw / 2;
      solid(shift(m.line, off), lw); solid(shift(m.line, -off), lw);
    }
  });
  return { lines, blocks, clear };
}

// ---------------------------------------------------------------------------------
// Solids from loose boxes, in one mesh: thousands of windows cost one boolean.
const BOX_TRIS = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
/** boxes: [{c:[x,y], u:[ux,uy], hu, v0, v1, z0, z1}]: hu along u either side of c; v0..v1 along the left normal of u. */
export function boxesSolid(M, boxes) {
  if (!boxes.length) return null;
  const vp = new Float32Array(boxes.length * 24), tv = new Uint32Array(boxes.length * 36);
  boxes.forEach((b, n) => {
    const vx = -b.u[1], vy = b.u[0];
    for (let k = 0; k < 8; k++) {
      const a = k & 1 ? b.hu : -b.hu, d = k & 2 ? b.v1 : b.v0;
      vp[n * 24 + k * 3] = b.c[0] + b.u[0] * a + vx * d;
      vp[n * 24 + k * 3 + 1] = b.c[1] + b.u[1] * a + vy * d;
      vp[n * 24 + k * 3 + 2] = k & 4 ? b.z1 : b.z0;
    }
    BOX_TRIS.forEach((t, k) => { tv[n * 36 + k * 3] = n * 8 + t[0]; tv[n * 36 + k * 3 + 1] = n * 8 + t[1]; tv[n * 36 + k * 3 + 2] = n * 8 + t[2]; });
  });
  return new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: vp, triVerts: tv }));
}

/**
 * Window openings for one building, with the front door and, where asked, balconies.
 *   rings   footprint polygons (outer counter-clockwise, courtyards clockwise), mm
 *   z0, z1  the stretch of wall that can take windows (above the ground, below the eaves)
 *   opt     { storey, width, height, pitch, depth, margin, door?, balconies?: {phase, out, rail} }  sizes in mm
 *   exposed (points) => booleans: false where another building stands against the wall
 * Returns { cut: boxes to take out of the wall, add: boxes that stand proud of it }.
 */
export function windowBoxes(rings, z0, z1, opt, exposed) {
  const cut = [], add = [];
  let floors = Math.max(1, Math.round((z1 - z0) / opt.storey));
  while (floors > 1 && (z1 - z0) / floors < opt.height * 1.9) floors--;
  const sh = (z1 - z0) / floors;
  const wh = Math.min(opt.height, sh * 0.56);
  if (wh < opt.height * 0.6) return { cut, add };
  const cand = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      const n = Math.floor((l - 2 * opt.margin + opt.pitch - opt.width) / opt.pitch);
      if (n < 1) continue;
      const u = [dx / l, dy / l], start = (l - (n - 1) * opt.pitch) / 2;
      for (let k = 0; k < n; k++) {
        const t = start + k * opt.pitch;
        cand.push({ c: [a[0] + u[0] * t, a[1] + u[1] * t], u, k, n, l });
      }
    }
  }
  if (!cand.length) return { cut, add };
  // the interior is on the left of every edge, so "outside" is on the right
  const reach = opt.depth + 0.35 + (opt.balconies ? opt.balconies.out : 0);
  const free = exposed(cand.map((w) => [w.c[0] + w.u[1] * reach, w.c[1] - w.u[0] * reach]));
  // the front door: the middle of the longest wall in the open
  let door = null;
  if (opt.door) cand.forEach((w, i) => { if (free[i] && w.k === (w.n >> 1) && (!door || w.l > door.l)) door = w; });
  const bal = opt.balconies;
  cand.forEach((w, i) => {
    if (!free[i]) return;
    for (let f = 0; f < floors; f++) {
      const zf = z0 + f * sh, zb = zf + (sh - wh) * 0.52;
      if (w === door && f === 0) { cut.push({ c: w.c, u: w.u, hu: opt.width * 0.72, v0: -0.06, v1: opt.depth, z0: zf + 0.02, z1: zf + Math.max(sh * 0.78, wh) }); continue; }
      const balcony = bal && f >= 1 && w.n >= 2 && w.k % 2 === bal.phase && bal.rail < sh * 0.5;
      // behind a balcony the opening is a door: it starts at the floor
      cut.push({ c: w.c, u: w.u, hu: opt.width / 2, v0: -0.06, v1: opt.depth, z0: balcony ? zf + sh * 0.08 : zb, z1: zb + wh });
      if (balcony) add.push({ c: w.c, u: w.u, hu: Math.min(opt.width * 0.5 + (opt.pitch - opt.width) * 0.3, opt.pitch * 0.47), v0: -bal.out, v1: 0.03, z0: zf - sh * 0.04, z1: zf + bal.rail });
    }
  });
  return { cut, add };
}

/** The bays painted on a car park: one line between every two places. Same grid the parked cars use. */
export function parkingBays(box, s, lw) {
  const out = [], bayW = 2.6 * s, bayD = 5.2 * s, aisle = 6.2 * s;
  if (bayW < lw * 3.2) return out;
  let row = 0;
  for (let v = -box.b + bayD / 2 + 0.3 * s; v < box.b - bayD / 2; row++) {
    for (let u = -box.a + bayW * 0.5; u < box.a; u += bayW) {
      const at = (w) => [box.c[0] + u * box.u[0] + w * box.v[0], box.c[1] + u * box.u[1] + w * box.v[1]];
      const q = quad(at(v - bayD / 2), at(v + bayD / 2), lw / 2);
      if (q) out.push(q);
    }
    v += row % 2 === 0 ? bayD + aisle : bayD + 0.2 * s;
  }
  return out;
}

/**
 * Invented boats: moored side by side along the piers, a few out on the water.
 *   piers   [{line, half}] lines boats tie up to, half = half the width of the deck
 *   waters  [{level, bounds, inside(points) => booleans}] flat waters only
 * Returns [{p, ang, len, kind, level, h}].
 */
export function placeBoats({ piers, waters, s, minLen, hash }) {
  const out = [];
  const clear = (p, r) => out.every((b) => Math.hypot(b.p[0] - p[0], b.p[1] - p[1]) > r + b.len * 0.5);
  const hullPts = (p, a, l) => {
    const c = Math.cos(a), n = Math.sin(a), w = l * 0.24;
    return [[0.5, 0], [-0.5, 1], [-0.5, -1], [0, 1], [0, -1], [0, 0]].map(([x, y]) => [p[0] + c * x * l - n * y * w, p[1] + n * x * l + c * y * w]);
  };
  waters.forEach((w, wi) => {
    const len = Math.max(7 * s, minLen), beam = len * 0.4;
    piers.forEach((pier, pi) => {
      const m = measure(pier.line);
      if (m.length < beam * 2) return;
      for (const side of [1, -1]) for (let d = beam, k = 0; d < m.length - beam * 0.4 && out.length < 400; d += beam * 1.45, k++) {
        const h = hash(pi * 977 + k * 31 + (side > 0 ? 5 : 11) + wi * 7);
        if (h > 0.6) continue;
        const q = pointAt(m, d), nx = -q.u[1] * side, ny = q.u[0] * side, off = pier.half + len * 0.55 + Math.max(0.6 * s, 0.3);
        const p = [q.p[0] + nx * off, q.p[1] + ny * off], ang = Math.atan2(ny, nx);
        if (!w.inside(hullPts(p, ang, len * 1.1)).every(Boolean) || !clear(p, beam * 0.8)) continue;
        out.push({ p, ang, len, kind: h < 0.22 ? 'sail' : 'motor', level: w.level, h });
      }
    });
    const b = w.bounds, step = Math.max(70 * s, 14), cols = Math.ceil((b.max[0] - b.min[0]) / step), rows = Math.ceil((b.max[1] - b.min[1]) / step);
    if (cols * rows > 40000) return;
    let ferry = false;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols && out.length < 500; i++) {
      const h = hash(i * 733 + j * 1931 + wi * 17);
      if (h > 0.3) continue;
      const big = !ferry && h < 0.12, l = big ? Math.max(32 * s, minLen * 1.8) : Math.max((h < 0.18 ? 10 : 7) * s, minLen);
      const p = [b.min[0] + (i + 0.2 + 0.6 * hash(i * 91 + j * 17)) * step, b.min[1] + (j + 0.2 + 0.6 * hash(i * 53 + j * 71)) * step], ang = hash(i * 7 + j * 13) * 6.283;
      if (!w.inside(hullPts(p, ang, l * 1.8)).every(Boolean) || !clear(p, l)) continue;
      if (big) ferry = true;
      out.push({ p, ang, len: l, kind: big ? 'ferry' : h < 0.18 ? 'sail' : 'motor', level: w.level, h });
    }
  });
  return out;
}

/** One boat at the origin, bow towards +x: [hull, what stands on the deck]. thin = the thinnest wall that prints. */
export function boatSolids(M, kind, len, thin) {
  const b = len * (kind === 'ferry' ? 0.12 : 0.19), h = Math.max(len * (kind === 'ferry' ? 0.07 : 0.13), 0.35), k = -0.5;
  const at = (x, y, z) => [x * len, y * b, z];
  const hull = M.Manifold.hull([at(-0.5, -0.8, k), at(-0.5, 0.8, k), at(0.2, 0.75, k), at(0.2, -0.75, k), at(0.4, 0, k),
    at(-0.5, -1, h), at(-0.5, 1, h), at(0.12, 1, h), at(0.12, -1, h), at(0.36, 0.45, h), at(0.36, -0.45, h), at(0.5, 0, h)]);
  const block = (x0, x1, w, z0, z1) => M.Manifold.cube([(x1 - x0) * len, w * 2 * b, z1 - z0], true).translate((x0 + x1) / 2 * len, 0, (z0 + z1) / 2);
  if (kind === 'ferry') return [hull.add(block(-0.42, 0.2, 0.78, h - 0.1, h + Math.max(len * 0.07, 0.5))), block(-0.3, 0.1, 0.6, h + Math.max(len * 0.07, 0.5), h + Math.max(len * 0.13, 1))];
  if (kind === 'sail') {
    const t = Math.max(thin, len * 0.03), H = len * 1.05;
    // the sail doubles as the mast: a thin triangle prints, a bare pole does not
    const sail = M.Manifold.hull([[-0.34 * len, -t / 2, h], [-0.34 * len, t / 2, h], [0.16 * len, -t / 2, h], [0.16 * len, t / 2, h], [0.1 * len, -t / 2, h + H], [0.1 * len, t / 2, h + H], [0.1 * len - t, -t / 2, h + H], [0.1 * len - t, t / 2, h + H]]);
    return [hull.add(sail), null];
  }
  return [hull, block(-0.22, 0.12, 0.6, h, h + Math.max(len * 0.13, 0.4))];
}

/**
 * Street furniture: lamp posts, bollards, traffic lights, signs, bus stops and
 * underground entrances with their stairs. Things turn to face the nearest street.
 *   items  [{kind, p}]   ground(p) terrain height   free(points) => booleans
 * Returns { solids: [dark things, signs in colour], pits: holes for the stairs, count }.
 */
export function streetFurniture(M, { items, roads, s, fine, ground, baseMm, free }) {
  const solids = [[], []], pits = [], lamps = [];
  const pw = Math.max(0.25 * s, 0.8 * fine);            // the thinnest pole that prints
  const plate = Math.max(0.06 * s, 0.45 * fine);
  const ok = free(items.map((i) => i.p));
  const facing = (p) => {
    let best = Infinity, u = [1, 0], side = 1;
    for (const r of roads) for (let i = 0; i + 1 < r.line.length; i++) {
      const a = r.line[i], b = r.line[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const qx = a[0] + dx * t, qy = a[1] + dy * t, d = Math.hypot(qx - p[0], qy - p[1]);
      if (d < best) { best = d; const l = Math.sqrt(l2); u = [dx / l, dy / l]; side = (qx - p[0]) * -u[1] + (qy - p[1]) * u[0] >= 0 ? 1 : -1; }
    }
    return { u, side };            // side: +1 when the street is on the left of u
  };
  // a box centred at c + a*u + b*v (v = left of u), half sizes hu and hv
  const box = (c, u, a, b, hu, hv, z0, z1) => M.Manifold.cube([hu * 2, hv * 2, z1 - z0], true)
    .rotate(0, 0, Math.atan2(u[1], u[0]) * 180 / Math.PI).translate(c[0] + u[0] * a - u[1] * b, c[1] + u[1] * a + u[0] * b, (z0 + z1) / 2);
  let count = 0;
  items.forEach((it, i) => {
    if (!ok[i] || count >= 1500) return;
    const g = ground(it.p), foot = g - 0.5, { u, side } = facing(it.p);
    const pole = (h, w = pw) => solids[0].push(box(it.p, u, 0, 0, w / 2, w / 2, foot, g + h));
    switch (it.kind) {
      case 'lamp': {
        const h = Math.min(16, Math.max(8 * s, pw * 4));
        pole(h);
        solids[0].push(box(it.p, u, 0, side * pw * 1.1, pw * 0.55, pw * 1.6, g + h - pw * 0.7, g + h));       // the arm, out over the street
        lamps.push({ x: it.p[0], y: it.p[1], hx: it.p[0] - u[1] * side * pw * 2.2, hy: it.p[1] + u[0] * side * pw * 2.2, top: g + h });
        break;
      }
      case 'bollard': pole(Math.max(0.9 * s, pw * 1.1)); break;
      case 'signal': {
        const h = Math.max(3.4 * s, pw * 3.5);
        pole(h - pw * 2);
        solids[0].push(box(it.p, u, 0, 0, pw * 0.7, pw * 0.7, g + h - pw * 2.2, g + h));
        break;
      }
      case 'sign': case 'stop': {
        const h = Math.max((it.kind === 'stop' ? 2.8 : 2.4) * s, pw * 3.2), half = Math.max((it.kind === 'stop' ? 0.6 : 0.4) * s, pw * 1.1);
        pole(h - half * 0.5);
        solids[it.kind === 'stop' ? 0 : 1].push(box(it.p, u, 0, 0, plate / 2, half, g + h - half * 2, g + h));     // the plate faces along the street
        break;
      }
      case 'metro': {
        const len = Math.max(7 * s, pw * 6), wid = Math.max(2.6 * s, pw * 2.4), wall = Math.max(0.15 * s, 0.45 * fine), rail = Math.max(1.0 * s, 0.5);
        const depth = Math.min(Math.max(2.6 * s, 1.2), g - Math.max(0.8, baseMm * 0.4));
        if (depth >= 0.5) {
          pits.push(box(it.p, u, 0, 0, len / 2, wid / 2, g - depth, g + 40));
          const n = Math.max(3, Math.min(9, Math.round(depth / 0.28)));
          for (let k = 0; k < n - 1; k++) solids[0].push(box(it.p, u, -len / 2 + (k + 0.5) * len / n, 0, len / (2 * n), wid / 2, g - depth, g - (k + 1) * depth / n));
        }
        // a low wall on three sides; the open end is where you walk in
        for (const sd of [1, -1]) solids[0].push(box(it.p, u, 0, sd * (wid / 2 + wall / 2), len / 2 + wall, wall / 2, foot, g + rail));
        solids[0].push(box(it.p, u, len / 2 + wall / 2, 0, wall / 2, wid / 2, foot, g + rail));
        // the sign on its post, by the top of the stairs
        const h = Math.max(4 * s, pw * 4.5), cube = Math.max(1.1 * s, pw * 1.7);
        solids[0].push(box(it.p, u, -len / 2 - pw, wid / 2 + pw, pw / 2, pw / 2, foot, g + h - cube));
        solids[1].push(box(it.p, u, -len / 2 - pw, wid / 2 + pw, cube / 2, cube / 2, g + h - cube, g + h));
        break;
      }
      default: return;
    }
    count++;
  });
  return { solids, pits, count, lamps };
}

// ---------------------------------------------------------------------------------
function distToRings(p, rings) {
  let best = Infinity;
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
    if (d < best) best = d;
  }
  return best;
}

/** The sloping band between two nested outlines: level at za along `outer`, at zb along `inner`. */
function slope(M, band, inner, za, zb) {
  const polys = band.toPolygons();
  if (!polys.length) return null;
  const innerRings = inner.toPolygons();
  const pts = polys.flat();
  let tris;
  try { tris = M.triangulate(polys); } catch { return null; }
  const up = pts.map((p) => distToRings(p, innerRings) < 2e-3);
  if (!up.some(Boolean)) return null;
  const n = pts.length, topOf = new Int32Array(n);
  const vp = [];
  for (const p of pts) vp.push(p[0], p[1], za);
  let extra = 0;
  for (let i = 0; i < n; i++) { if (up[i]) { topOf[i] = n + extra++; vp.push(pts[i][0], pts[i][1], zb); } else topOf[i] = i; }
  const tv = [], edges = new Map();
  for (const [a, b, c] of tris) {
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(p + '>' + q, 1);
    if (!up[a] && !up[b] && !up[c]) continue;            // flat on the base: no volume above it
    tv.push(topOf[a], topOf[b], topOf[c], c, b, a);
  }
  for (const k of edges.keys()) {
    const [p, q] = k.split('>').map(Number);
    if (edges.has(q + '>' + p)) continue;                 // an inside edge
    if (up[q]) tv.push(p, q, topOf[q]);
    if (up[p]) tv.push(p, topOf[q], topOf[p]);
  }
  try {
    const m = new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: new Float32Array(vp), triVerts: new Uint32Array(tv) }));
    return m.status() === 'NoError' || m.status().value === 0 ? m : null;
  } catch { return null; }
}

/** A part of the roof that closes before the next level: one last, lower slope up to its ridge. */
function ridge(M, part, za, dz, inset, out) {
  const N = 6;
  let cur = part;
  for (let j = 0; j < N; j++) {
    const inner = part.offset(-inset * (j + 1) / N, 'Miter', 2);
    if (inner.isEmpty() || inner.area() < 0.003) return;
    const z = Math.fround(za + dz * j / N);
    const band = slope(M, cur.subtract(inner), inner, z, z + dz / N);
    if (band) out.push(band);
    out.push(inner.extrude(dz / N).translate(0, 0, z));
    cur = inner;
  }
}

/**
 * A hipped roof over any outline, courtyards included, with true sloping faces:
 * the outline shrinks level by level, and every level is joined to the next by
 * a sloping band. Rises `rise` over a horizontal `run`. Returns solids to unite.
 */
export function hipRoof(M, xs, z0, rise, run, steps) {
  const pieces = [];
  let cur = xs;
  for (let k = 0; k < steps; k++) {
    // heights in single precision, as the sloping bands store them: otherwise hair-thin gaps open between levels
    const za = Math.fround(z0 + rise * k / steps), zb = Math.fround(z0 + rise * (k + 1) / steps);
    const next = xs.offset(-run * (k + 1) / steps, 'Miter', 2);
    const more = !next.isEmpty() && next.area() >= 0.004;
    const d = run / steps;
    if (more) {
      // what lies within one step of the next level slopes up to it...
      const reach = next.offset(d * 1.002, 'Miter', 2);
      const up = slope(M, cur.intersect(reach).subtract(next), next, za, zb);
      if (up) pieces.push(up);
      // ...and a wing too narrow to reach it closes here, at its own ridge
      for (const part of cur.subtract(reach).decompose()) if (part.area() > 0.003) ridge(M, part, za, zb - za, d, pieces);
    } else for (const part of cur.decompose()) ridge(M, part, za, zb - za, d, pieces);
    if (!more) break;
    pieces.push(next.extrude(zb - za).translate(0, 0, za));
    cur = next;
  }
  return pieces;
}
