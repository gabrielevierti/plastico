// Works out a street from what is known about it: how wide it is, where people park and how,
// and which bay or lane every car seen in the aerial photo belongs to. No car is ever left at the
// raw position the photo gives: it stands in a painted bay, or it drives along a lane, or it is dropped.
// Everything here is in metres.

const NAMED = new Set(['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'living_street']);
const LANE = { residential: 3, unclassified: 3, living_street: 2.75, service: 2.25, tertiary: 3.1, secondary: 3.25, primary: 3.25 };
const WIDEST = { residential: 5, unclassified: 5, living_street: 4, service: 3, tertiary: 5.5, secondary: 7.5, primary: 8 };   // half a carriageway, parking apart

export function measureLine(line) {
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  return { line, at, length: at[at.length - 1] };
}
export function along(m, d) {
  let i = 1; while (i < m.at.length - 1 && m.at[i] < d) i++;
  const a = m.line[i - 1], b = m.line[i], l = m.at[i] - m.at[i - 1] || 1, t = (d - m.at[i - 1]) / l;
  const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u };
}
/** Nearest place on a line: t along it, d to the left of it (negative = right). */
export function project(m, p) {
  let best = { gap: Infinity };
  for (let i = 1; i < m.line.length; i++) {
    const a = m.line[i - 1], b = m.line[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l < 1e-6) continue;
    const t = Math.max(0, Math.min(l, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)), q = [a[0] + dx * t / l, a[1] + dy * t / l], gap = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (gap < best.gap) best = { gap, t: m.at[i - 1] + t, d: ((p[1] - q[1]) * dx - (p[0] - q[0]) * dy) / l, ang: Math.atan2(dy, dx) };
  }
  return best;
}
const median = (v) => { const s = v.slice().sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const overlap = (A, B) => ![A, B].some((Q) => Q.some((p, i) => {
  const n = Q[(i + 1) % Q.length], d = [n[1] - p[1], p[0] - n[0]], pr = (R) => R.map((q) => q[0] * d[0] + q[1] * d[1]), a = pr(A), b = pr(B);
  return Math.max(...a) <= Math.min(...b) + 0.05 || Math.max(...b) <= Math.min(...a) + 0.05;
}));
/** Turn of a car against the street, folded into -90..90 degrees. */
const turn = (a) => { let t = (a % Math.PI + Math.PI) % Math.PI; if (t > Math.PI / 2) t -= Math.PI; return t; };

/** What a row of each kind needs: how deep it is, how much street a place takes, how the car stands. */
export function row(kind, slant = 1) {
  if (kind === 'parallel') return { depth: 2.2, step: 5.9, ang: 0 };
  if (kind === 'diagonal') return { depth: 5.1, step: 3.3, ang: slant * Math.PI / 3.4 };
  return { depth: 5, step: 2.55, ang: Math.PI / 2 };
}

/**
 * roads: [{ id, line, width, cls, oneway, name, park: { left, right } }]   cars: [{ p, ang, color, score }]
 * trees: [{ p }]   crossings: [p]   solid(p) = true where a building stands   paved(road, m, side) = metres of asphalt, or null
 * Returns { widths: Map id -> metres, bays: [{ ring, c, ang, car, planter }], driving: [{ p, ang, color }] }.
 */
export function planStreets({ roads, cars = [], trees = [], crossings = [], solid = () => false, paved = () => null, leftHand = false }) {
  const ms = roads.map((r) => measureLine(r.line)), widths = new Map(), driving = [], bays = [];
  // every car goes to the street it is nearest to
  const sides = roads.map(() => [[], []]);
  for (const car of cars) {
    let best = null;
    roads.forEach((r, i) => { const q = project(ms[i], car.p), gap = q.gap - r.width / 2 + (r.cls === 'service' ? 1.5 : 0); if (gap < 8 && (!best || gap < best.gap)) best = { ...q, gap, i }; });
    if (best) sides[best.i][best.d >= 0 ? 0 : 1].push({ ...best, turn: turn(car.ang - best.ang), car });
  }
  // how people park: judged on each side of each stretch, with the rest of the same street as a second opinion
  const vote = (list) => {
    const v = { parallel: 0, diagonal: 0, perpendicular: 0, left: 0, right: 0 };
    for (const c of list) { const a = Math.abs(c.turn), k = a < 0.35 ? 'parallel' : a > 1.2 ? 'perpendicular' : 'diagonal'; v[k] += k === 'parallel' ? 0.8 : 1; if (k === 'diagonal') v[c.turn > 0 ? 'left' : 'right']++; }
    const kind = ['perpendicular', 'diagonal', 'parallel'].reduce((a, b) => (v[b] > v[a] ? b : a));
    return { kind, slant: v.left >= v.right ? 1 : -1, n: list.length };
  };
  const laneOf = (r) => { const w = LANE[r.cls] || 3.25; return r.oneway ? Math.max(1.9, w * 0.62) : w; };
  const edgeCars = (r, list) => {
    const lane = laneOf(r), across = list.filter((c) => Math.abs(c.turn) > 0.35), d = across.map((c) => Math.abs(c.d));
    // something crosswise in a lane is a misreading, unless it is a whole tidy row: then the map is a few metres off
    const mid = d.length >= 4 ? median(d) : 0, tidy = mid > 2.4 && median(d.map((v) => Math.abs(v - mid))) < 0.8;
    return list.filter((c) => (Math.abs(c.turn) > 0.35 ? Math.abs(c.d) > lane + 0.8 || (tidy && Math.abs(Math.abs(c.d) - mid) < 1.6) : Math.abs(c.d) > lane));
  };
  const byName = new Map();
  roads.forEach((r, i) => { if (r.name) for (const s of [0, 1]) { if (!byName.has(r.name)) byName.set(r.name, []); byName.get(r.name).push(...edgeCars(r, sides[i][s])); } });

  const plans = [];
  roads.forEach((r, i) => {
    const m = ms[i], lane = laneOf(r), known = NAMED.has(r.cls), plan = [null, null];
    if ((known || r.cls === 'service') && m.length > 8) for (const s of [0, 1]) {
      const tag = r.park && r.park[s ? 'right' : 'left'];
      if (tag === 'no') continue;
      const list = edgeCars(r, sides[i][s]), street = r.name ? byName.get(r.name) : [];
      if (!tag && (r.cls === 'service' ? list.length < 5 : !(list.length >= 2 || (list.length === 1 && street.length >= 4)))) continue;
      const v = vote(list.length >= 3 ? list : street.length >= 3 ? street : list), kind = tag || v.kind;
      plan[s] = { kind, slant: v.slant, list, tagged: !!tag, ...row(kind, v.slant) };
    }
    // the carriageway: the lanes must stay free whatever is parked beside them
    const cap = WIDEST[r.cls] || r.width / 2, half = [0, 1].map((s) => {
      const pl = plan[s];
      if (pl && pl.list.length >= 3) return median(pl.list.map((c) => Math.abs(c.d))) - pl.depth / 2;
      const a = known ? paved(r, m, s) : null;
      return a === null ? null : a - (pl ? pl.depth : 0);
    }).filter((v) => v !== null);
    let w = r.width / 2;
    if (!r.widthKnown || plan[0] || plan[1]) w = Math.max(half.length ? Math.min(cap, half.reduce((a, b) => a + b, 0) / half.length) : r.widthKnown ? r.width / 2 - (plan[0] ? plan[0].depth / 2 : 0) - (plan[1] ? plan[1].depth / 2 : 0) : w, known ? lane : r.cls === 'service' ? Math.max(lane, plan[0] || plan[1] ? 2.5 : 0) : 0, r.widthKnown || !known ? 0 : w);
    r.half = w; widths.set(r.id, w * 2); plans.push(plan);
  });

  const nearRoad = (p, skip, extra) => roads.some((r, i) => i !== skip && project(ms[i], p).gap < r.half + extra);
  // a street often goes on under another id: its own continuation is not a side road
  const ends = roads.map((r) => [r.line[0], r.line[r.line.length - 1]]), same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.3;
  const follows = (i, j) => roads[i].name && roads[i].name === roads[j].name && ends[i].some((a) => ends[j].some((b) => same(a, b)));
  const grid = new Map(), cell = 8, near = (c) => { const x = Math.floor(c[0] / cell), y = Math.floor(c[1] / cell), l = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) l.push(...(grid.get((x + a) + ':' + (y + b)) || [])); return l; };
  const keep = (bay) => { const k = Math.floor(bay.c[0] / cell) + ':' + Math.floor(bay.c[1] / cell); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(bay); bays.push(bay); };

  roads.forEach((r, i) => {
    const m = ms[i];
    for (const s of [0, 1]) {
      const pl = plans[i][s]; if (!pl) continue;
      const sg = s ? -1 : 1, n = Math.floor((m.length - 1) / pl.step), t0 = (m.length - n * pl.step) / 2, row = [];
      // from the first car to the last, a place more at each end; long empty stretches stay empty
      const on = new Uint8Array(Math.max(0, n)), ts = pl.list.map((c) => (c.t - t0) / pl.step).sort((a, b) => a - b), gap = 32 / pl.step;
      if (pl.tagged) on.fill(1); else ts.forEach((t, k) => { const a = Math.floor(t) - 1, b = k + 1 < ts.length && ts[k + 1] - t < gap ? Math.floor(ts[k + 1]) : Math.floor(t) + 1; for (let q = Math.max(0, a); q <= Math.min(n - 1, b); q++) on[q] = 1; });
      let since = 99;
      for (let k = 0; k < n; k++, since++) {
        if (!on[k]) continue;
        const a = along(m, t0 + k * pl.step), b = along(m, t0 + (k + 1) * pl.step), lean = pl.kind === 'diagonal' ? pl.depth / Math.tan(Math.abs(pl.ang)) * pl.slant * sg : 0;
        const pt = (q, off, slide) => [q.p[0] - q.u[1] * sg * off + q.u[0] * slide, q.p[1] + q.u[0] * sg * off + q.u[1] * slide], h = r.half;
        const ring = [pt(a, h, 0), pt(b, h, 0), pt(b, h + pl.depth, lean), pt(a, h + pl.depth, lean)], c = [0, 1].map((x) => ring.reduce((t, p) => t + p[x], 0) / 4);
        const probe = [...ring, c, ...ring.map((p) => [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2])];
        if (probe.some(solid)) continue;
        if (roads.some((o, j) => { if (j === i) return false; const kin = follows(i, j), q = Math.min(...ring.map((p) => project(ms[j], p).gap)); return q < o.half + (kin ? -0.1 : o.cls === 'service' ? 0.6 : 3); })) continue;
        if (crossings.some((q) => { const v = project(m, q); return v.gap < h + 1 && Math.abs(v.t - (t0 + (k + 0.5) * pl.step)) < 3.4 + pl.step / 2; })) continue;
        const bay = { ring, c, k, road: i, side: s, kind: pl.kind, ang: Math.atan2(a.u[1], a.u[0]) + (pl.kind === 'parallel' ? (sg > 0 !== leftHand ? Math.PI : 0) : pl.ang * (pl.kind === 'diagonal' ? 1 : sg)), car: null, planter: null };
        if (near(c).some((o) => o.road !== i && overlap(o.ring, ring))) continue;
        row.push(bay);
      }
      // the seen cars take the nearest free place
      const free = new Set(row);
      for (const q of pl.list.slice().sort((a, b) => (b.car.score || 0) - (a.car.score || 0))) {
        let best = null, gap = Math.max(4.2, pl.step * 1.1);
        for (const bay of free) { const d = Math.hypot(bay.c[0] - q.car.p[0], bay.c[1] - q.car.p[1]); if (d < gap) { gap = d; best = bay; } }
        if (best) { best.car = q.car; free.delete(best); q.done = true; }
      }
      // trees between the bays, as along any avenue: one place given up now and then
      const every = pl.kind === 'parallel' ? 2 : 4; since = every;
      row.forEach((bay, k) => {
        since++;
        if (!bay.car && since > every && k > 0 && k < row.length - 1 && row[k - 1].k === bay.k - 1 && row[k + 1].k === bay.k + 1) {
          const tree = trees.find((t) => Math.hypot(t.p[0] - bay.c[0], t.p[1] - bay.c[1]) < 2.8);
          if (tree) { bay.planter = tree; since = 0; }
        }
        keep(bay);
      });
    }
    // the others: on the move, in the middle of their lane and pointing along it
    const lanes = [];
    for (const s of [0, 1]) for (const q of sides[i][s]) {
      if (q.done || r.cls === 'service' || !NAMED.has(r.cls) || Math.abs(q.turn) > 0.35 || Math.abs(q.d) > r.half - 0.5 || q.t < 4 || q.t > m.length - 4) continue;
      const a = along(m, q.t), sg = r.oneway && r.half < 2.6 ? 0 : s ? -1 : 1, off = sg * r.half / 2;
      if (lanes.some((o) => o.sg === sg && Math.abs(o.t - q.t) < 8) || crossings.some((c) => Math.hypot(c[0] - a.p[0], c[1] - a.p[1]) < 5)) continue;
      if (nearRoad(a.p, i, 2)) { let side = false; roads.forEach((o, j) => { if (j !== i && !follows(i, j) && project(ms[j], a.p).gap < o.half + 2) side = true; }); if (side) continue; }
      lanes.push({ sg, t: q.t });
      driving.push({ p: [a.p[0] - a.u[1] * off, a.p[1] + a.u[0] * off], ang: Math.atan2(a.u[1], a.u[0]) + (!r.oneway && (sg > 0) !== leftHand ? Math.PI : 0), color: q.car.color });
    }
  });
  return { widths, bays, driving };
}

/** The places of a car park, in rows with an aisle in between. box as from orientedBox, in metres. */
export function lotBays(box) {
  const out = [], W = 2.6, D = 5.2, aisle = 6.2, ang = Math.atan2(box.u[1], box.u[0]); let r = 0;
  for (let v = -box.b + D / 2 + 0.3; v < box.b - D / 2; r++) {
    for (let u = -box.a + W; u < box.a - W / 2; u += W) out.push({ c: [box.c[0] + u * box.u[0] + v * box.v[0], box.c[1] + u * box.u[1] + v * box.v[1]], ang: ang + Math.PI / 2 + (r % 2 ? Math.PI : 0) });
    v += r % 2 === 0 ? D + aisle : D + 0.2;
  }
  return out;
}

/** Half the asphalt beside a street, read from the photo: grey, about as bright as the middle of the road. */
export function pavedWidth(photo, mPerPx, toPx, m, side, solid) {
  const { nx, ny, rgb } = photo, sg = side ? -1 : 1;
  const px = (p) => { const q = toPx(p), x = Math.round(q[0]), y = Math.round(q[1]); if (x < 0 || y < 0 || x >= nx || y >= ny) return null; const o = 3 * (y * nx + x), r = rgb[o], g = rgb[o + 1], b = rgb[o + 2]; return { l: 0.299 * r + 0.587 * g + 0.114 * b, leaf: (2 * g - r - b) / (r + g + b + 1) > 0.05 }; };
  const mid = [], got = [];
  for (let t = 2; t < m.length - 2; t += 2) for (const o of [-1, 0, 1]) { const a = along(m, t), v = px([a.p[0] - a.u[1] * o, a.p[1] + a.u[0] * o]); if (v && !v.leaf && v.l > 34) mid.push(v.l); }
  if (mid.length < 12) return null;
  const base = median(mid);
  for (let t = 6; t < m.length - 6; t += 2) {
    const a = along(m, t); let last = 0, off = 0, why = '';
    for (let d = 0.4; d < 14; d += 0.4) {
      const p = [a.p[0] - a.u[1] * sg * d, a.p[1] + a.u[0] * sg * d], v = px(p);
      if (!v || solid(p)) { why = 'wall'; break; }
      if (v.leaf) { why = 'leaf'; break; }
      if (v.l < 30) { why = 'dark'; break; }
      if (Math.abs(v.l - base) > base * 0.3) { off += 0.4; if (off > 2.4) { why = 'kerb'; break; } } else { last = d; off = 0; }      // a car or a line is stepped over
    }
    if (why === 'kerb' || why === 'leaf') got.push(last);
  }
  if (got.length < 8 || got.length < m.length / 2 * 0.15) return null;
  // a street has much the same width all along; yards, gravel and forecourts do not
  got.sort((a, b) => a - b); const q = (f) => got[Math.floor(f * (got.length - 1))];
  return q(0.75) - q(0.25) < 1.8 ? q(0.45) : null;
}
