// The model pipeline: heights + OSM features -> closed solids, one per colour.
// All booleans are done by Manifold, so every output is a valid printable solid
// and no two parts share volume.

import { makeProjection, HeightGrid, simplifyLine, smoothLine, lineLength, orientedBox, quantile, signedArea, cleanRing } from './geo.js';
import { parseOsm, stitch, buildingInfo, nearestColor, hash } from './osm.js';
import { seaPolygons } from './coast.js';

export const DEFAULTS = {
  widthMm: 180,          // print size along the east-west side
  baseMm: 2,             // solid base under the lowest point
  zExag: 1.5,            // vertical exaggeration of the terrain
  buildingScale: 1,      // extra factor on building heights
  levelHeightM: 3,       // metres per storey when only levels are known
  minFeatureMm: 1,       // footprints thinner than this are not printed as they are
  minRoadMm: 0.8,
  waterDepthMm: 0.8,
  embedMm: 0.6,          // how deep flat layers sit into the terrain
  rimMm: 1,              // plain terrain left around the edge, so the sides are one clean wall
  roofShapes: true,      // pitched roofs where the map describes them
  guessRoofs: false,     // pitched roofs on ordinary houses when the map says nothing
  roofDetails: true,     // parapets and rooftop volumes on flat roofs, at close scales
  layers: {
    terrain: { on: true, colors: ['#d8d2c2'] },
    urban: { on: true, colors: ['#cbbfb0'], raise: 0.2 },
    green: { on: true, colors: ['#9dbf86', '#5f8f5a'], raise: 0.4 },
    water: { on: true, colors: ['#6fa8c9'], raise: 0 },
    rivers: { on: true, colors: ['#5b96bd'], raise: -0.4 },
    sea: { on: true, colors: ['#4d86ad'], raise: 0 },
    roads: { on: true, colors: ['#4a4c50'], raise: -0.2 },
    paths: { on: true, colors: ['#c9c5bb'], raise: 0 },
    markings: { on: true, colors: ['#f0efe9'] },
    rails: { on: true, colors: ['#c5c8cc', '#8a7b68'] },
    buildings: { on: true, colors: ['#e6d9b8', '#d9ab72', '#b9b6ae'] },
    roofs: { on: true, colors: ['#b5553a', '#8e9296'] },
    trees: { on: true, colors: ['#4f7f4a'] },
    vehicles: { on: false, colors: ['#d9d9d6', '#b33a2e', '#e5b83b'] },
  },
};

export const LAYER_ORDER = ['terrain', 'urban', 'green', 'water', 'rivers', 'sea', 'roads', 'paths', 'markings', 'rails', 'buildings', 'roofs', 'trees', 'vehicles'];
export const MAX_COLORS = { terrain: 4, urban: 1, green: 2, water: 1, rivers: 1, sea: 1, roads: 1, paths: 1, markings: 1, rails: 2, buildings: 4, roofs: 3, trees: 2, vehicles: 3 };

/** What gets drawn at a given scale (s = printed mm per metre on the ground). */
export function detailFor(s) {
  return {
    kerbs: s >= 0.2,        // pavements along streets
    trees: s >= 0.2,
    twoRails: s >= 0.3,     // each rail on its own (the gauge is widened a little when it must)
    markings: s >= 0.35,    // lane lines and zebra crossings
    roofDetails: s >= 0.3,  // parapets and rooftop volumes
    vehicles: s >= 0.45,
    roofSteps: s >= 0.08,
  };
}

function gridSolid(M, g, bottomZ = 0) {
  const { nx, ny } = g;
  const top = nx * ny;
  const per = [];
  for (let i = 0; i < nx; i++) per.push(i);
  for (let j = 1; j < ny; j++) per.push(j * nx + nx - 1);
  for (let i = nx - 2; i >= 0; i--) per.push((ny - 1) * nx + i);
  for (let j = ny - 2; j >= 1; j--) per.push(j * nx);
  const P = per.length;
  const verts = new Float32Array((top + P + 1) * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    verts[3 * k] = g.x0 + i * g.dx; verts[3 * k + 1] = g.y0 + j * g.dy; verts[3 * k + 2] = g.z[k];
  }
  for (let k = 0; k < P; k++) {
    const s = per[k], d = top + k;
    verts[3 * d] = verts[3 * s]; verts[3 * d + 1] = verts[3 * s + 1]; verts[3 * d + 2] = bottomZ;
  }
  const C = top + P;
  verts[3 * C] = g.x0 + (nx - 1) * g.dx / 2; verts[3 * C + 1] = g.y0 + (ny - 1) * g.dy / 2; verts[3 * C + 2] = bottomZ;
  const tris = new Uint32Array(((nx - 1) * (ny - 1) * 2 + P * 3) * 3);
  let t = 0;
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
    tris[t++] = a; tris[t++] = b; tris[t++] = c;
    tris[t++] = a; tris[t++] = c; tris[t++] = d;
  }
  for (let k = 0; k < P; k++) {
    const k1 = (k + 1) % P;
    const b0 = top + k, b1 = top + k1, t0 = per[k], t1 = per[k1];
    tris[t++] = b0; tris[t++] = b1; tris[t++] = t1;
    tris[t++] = b0; tris[t++] = t1; tris[t++] = t0;
    tris[t++] = C; tris[t++] = b1; tris[t++] = b0;
  }
  return new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: verts, triVerts: tris }));
}

const ROUND = 20;
const UNIT = Array.from({ length: ROUND }, (_, k) => [Math.cos(k * 2 * Math.PI / ROUND), Math.sin(k * 2 * Math.PI / ROUND)]);

/** A buffered line: a rectangle per segment and a disc at every vertex, so bends stay smooth. */
function strokePolys(line, half, out) {
  for (let i = 0; i < line.length; i++) {
    const p = line[i];
    out.push(UNIT.map((u) => [p[0] + u[0] * half, p[1] + u[1] * half]));
    if (i + 1 < line.length) {
      const q = line[i + 1];
      const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      const nx = -dy / l * half, ny = dx / l * half;
      out.push([[p[0] - nx, p[1] - ny], [q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny], [p[0] + nx, p[1] + ny]]);
    }
  }
}

/** The same line moved sideways by d (left of travel when d > 0). */
function offsetLine(line, d) {
  const out = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    out.push([line[i][0] - dy / l * d, line[i][1] + dx / l * d]);
  }
  return out;
}

/** Width in mm of a line feature at this scale, or 0 when it should be left out. */
function printWidth(widthM, rank, s, minMm) {
  const w = widthM * s;
  const drop = rank === 2 ? 0.08 : rank === 1 ? 0.18 : 0.3;
  if (w < drop) return 0;
  return Math.max(w, minMm);
}

function roofSolid(M, shape, box, z0, z1, across) {
  let { c, u, v, a, b } = box;
  if (across) { [u, v] = [v, [-u[0], -u[1]]]; [a, b] = [b, a]; }
  const pt = (su, sv, z) => [c[0] + su * u[0] + sv * v[0], c[1] + su * u[1] + sv * v[1], z];
  const base = [pt(-a, -b, z0), pt(a, -b, z0), pt(a, b, z0), pt(-a, b, z0)];
  switch (shape) {
    case 'gabled': case 'gambrel': case 'half-hipped': case 'saltbox':
      return M.Manifold.hull([...base, pt(-a, 0, z1), pt(a, 0, z1)]);
    case 'hipped': {
      const r = Math.max(0, a - b);
      return r < a * 0.05 ? M.Manifold.hull([...base, pt(0, 0, z1)])
        : M.Manifold.hull([...base, pt(-r, 0, z1), pt(r, 0, z1)]);
    }
    case 'pyramidal': case 'cone':
      return M.Manifold.hull([...base, pt(0, 0, z1)]);
    case 'skillion':
      return M.Manifold.hull([...base, pt(-a, b, z1), pt(a, b, z1)]);
    case 'mansard': {
      const k = 0.55;
      return M.Manifold.hull([...base, pt(-a + b * k, -b * (1 - k), z1), pt(a - b * k, -b * (1 - k), z1),
        pt(a - b * k, b * (1 - k), z1), pt(-a + b * k, b * (1 - k), z1)]);
    }
    case 'dome': case 'onion': case 'round': {
      const ang = Math.atan2(u[1], u[0]) * 180 / Math.PI;
      return M.Manifold.sphere(1, 24).scale([a * 1.42, b * 1.42, z1 - z0]).rotate(0, 0, ang).translate(c[0], c[1], z0);
    }
    default: return null;
  }
}
/**
 * Cuts roads and tracks level into the hillside, the way they are really built:
 * across its width a road takes the height of its centre line, and along its
 * length the centre line is evened out. Changes g.z in place.
 */
function benchLines(g, lines) {
  const { nx, ny, dx, dy } = g;
  const z0 = Float32Array.from(g.z);
  const ref = new HeightGrid(nx, ny, g.x0, g.y0, dx, dy, z0);
  const wMax = new Float32Array(nx * ny), wSum = new Float32Array(nx * ny), zSum = new Float32Array(nx * ny);
  const cell = Math.min(dx, dy);
  for (const { line, half } of lines) {
    const pts = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(l / (cell * 0.5)));
      for (let k = 0; k < n; k++) pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    pts.push(line[line.length - 1]);
    const raw = pts.map((p) => ref.at(p[0], p[1]));
    const win = Math.max(2, Math.round(6 * half / (cell * 0.5)));
    const flatR = half + cell * 0.35, R = half + cell * 1.6;
    const span = Math.ceil(R / cell);
    for (let i = 0; i < pts.length; i++) {
      let sum = 0, cnt = 0;
      for (let k = Math.max(0, i - win); k <= Math.min(pts.length - 1, i + win); k++) { sum += raw[k]; cnt++; }
      const zc = sum / cnt;
      const ci = Math.round((pts[i][0] - g.x0) / dx), cj = Math.round((pts[i][1] - g.y0) / dy);
      for (let j = cj - span; j <= cj + span; j++) {
        if (j < 0 || j >= ny) continue;
        for (let ii = ci - span; ii <= ci + span; ii++) {
          if (ii < 0 || ii >= nx) continue;
          const d = Math.hypot(g.x0 + ii * dx - pts[i][0], g.y0 + j * dy - pts[i][1]);
          if (d >= R) continue;
          const t = d <= flatR ? 1 : 1 - (d - flatR) / (R - flatR);
          const w = t * t * (3 - 2 * t), k = j * nx + ii;
          if (w > wMax[k]) wMax[k] = w;
          wSum[k] += w * w; zSum[k] += w * w * zc;
        }
      }
    }
  }
  for (let k = 0; k < z0.length; k++) if (wSum[k] > 0) g.z[k] = z0[k] + (zSum[k] / wSum[k] - z0[k]) * wMax[k];
}

const PITCHED = new Set(['gabled', 'gambrel', 'half-hipped', 'saltbox', 'hipped', 'pyramidal', 'mansard']);

/**
 * @param M initialised manifold-3d module (after setup())
 * @param input { bbox:{w,s,e,n}, shape?:[[lon,lat],...], dem:{nx,ny,data}, elements:[...], params }
 *   dem.data is elevation in metres, row 0 = south edge, covering bbox exactly.
 * @param progress (key) => void
 */
export function buildModel(M, input, progress = () => {}) {
  const P = JSON.parse(JSON.stringify(DEFAULTS));
  mergeParams(P, input.params || {});
  const warnings = [];
  const proj = makeProjection(input.bbox);
  const s = P.widthMm / proj.widthM;              // mm per metre
  const W = P.widthMm, H = proj.heightM * s;
  const toXY = (lon, lat) => { const m = proj.toM(lon, lat); return [m[0] * s, m[1] * s]; };
  const L = P.layers;
  const on = (id) => L[id] && L[id].on;
  const lod = detailFor(s);
  const pick = (id, ideal) => nearestColor(L[id].colors, ideal);

  // ---- terrain ---------------------------------------------------------------
  progress('terrain');
  const { nx, ny } = input.dem;
  const elev = Float32Array.from(input.dem.data);
  const feats = parseOsm(input.elements || [], toXY);
  const hasCoast = feats.coast.length > 0;
  let eMin = Infinity, eMax = -Infinity;
  for (let i = 0; i < elev.length; i++) {
    if (!Number.isFinite(elev[i])) elev[i] = 0;
    if (hasCoast && elev[i] < 0) elev[i] = 0;      // no bathymetry under the sea
    if (elev[i] < eMin) eMin = elev[i];
    if (elev[i] > eMax) eMax = elev[i];
  }
  const relief = on('terrain') ? P.zExag : 0;
  const z = new Float32Array(elev.length);
  for (let i = 0; i < elev.length; i++) z[i] = P.baseMm + (elev[i] - eMin) * s * relief;
  const grid = new HeightGrid(nx, ny, -W / 2, -H / 2, W / (nx - 1), H / (ny - 1), z);
  const zTop = P.baseMm + (eMax - eMin) * s * relief;
  const zSky = zTop + 400;
  const rect = { xmin: -W / 2, ymin: -H / 2, xmax: W / 2, ymax: H / 2 };
  const prism = (xs, z0, z1) => xs.extrude(z1 - z0).translate(0, 0, z0);

  // Lines are smoothed once, here, and used everywhere after.
  const minRoad = s < 0.05 ? Math.min(P.minRoadMm, 0.6) : P.minRoadMm;
  const prep = (f, w) => {
    if (!w) return null;
    let line = simplifyLine(f.line, 0.02);
    if (line.length > 2) line = simplifyLine(smoothLine(line, 2), 0.012);
    // at small scales a stub between two tunnels is only a blot
    if (line.length < 2 || (s < 0.05 && lineLength(line) < 4 * w)) return null;
    return { ...f, line, w };
  };
  const roads = on('roads') || on('paths') ? feats.roads.map((f) => prep(f, printWidth(f.width, f.rank, s, minRoad))).filter(Boolean) : [];
  const rails = on('rails') ? feats.rails.map((f) => prep(f, Math.max((f.kind === 'tram' ? 1.8 : 3.2) * s, 0.01))).filter(Boolean) : [];
  if (relief > 0 && zTop - P.baseMm > 1.5) {
    benchLines(grid, roads.map((r) => ({ line: r.line, half: r.w / 2 }))
      .concat(rails.filter((r) => r.kind === 'rail').map((r) => ({ line: r.line, half: Math.max(r.w, 0.8) / 2 }))));
  }

  let frame = M.CrossSection.square([W, H], true);
  let shaped = false;
  if (input.shape && input.shape.length >= 3) {
    const ring = cleanRing(input.shape.map((p) => toXY(p[0], p[1])));
    const xs = M.CrossSection.evenOdd([ring]).intersect(frame);
    if (!xs.isEmpty() && xs.area() < W * H * 0.999) { frame = xs; shaped = true; }
  }
  // Everything but the terrain stops a little before the edge. The sides of the
  // model are then one plain wall, and no two solids meet exactly on it.
  let inner = frame.offset(-P.rimMm, shaped ? 'Round' : 'Miter');
  if (inner.isEmpty()) inner = frame;
  // Booleans are lazy and keep their whole history. Baking a result into a plain
  // mesh before it is reused many times keeps time and memory flat.
  const bake = (m) => {
    if (m.isEmpty()) return m;
    const solid = new M.Manifold(m.getMesh64());
    m.delete();
    return solid;
  };
  // Simplified once, before any boolean, so that every layer is cut from the same surface.
  let T0 = gridSolid(M, grid);
  if (shaped) T0 = T0.intersect(prism(frame, -1, zSky));
  T0 = bake(T0.simplify(0.01));

  const xsOf = (rings) => M.CrossSection.evenOdd(rings);
  const unionAreas = (list) => {
    const polys = [];
    for (const f of list) for (const p of xsOf(f.rings).toPolygons()) polys.push(p);
    return polys.length ? M.CrossSection.nonZero(polys) : null;
  };
  const strokeAll = (lines, widthOf) => {
    const polys = [];
    for (const f of lines) { const w = widthOf(f); if (w) strokePolys(f.line, w / 2, polys); }
    return polys.length ? M.CrossSection.nonZero(polys) : null;
  };
  const join = (a, b) => (a && b ? a.add(b) : a || b);
  const clip = (xs) => (xs ? xs.intersect(inner) : null);
  const empty = (xs) => !xs || xs.isEmpty() || xs.area() < 0.05;
  const minus = (xs, ...others) => {
    if (!xs) return null;
    for (const o of others) if (o && !o.isEmpty()) xs = xs.subtract(o);
    return xs;
  };
  /** Drops slivers no nozzle can lay down, keeps corners sharp. */
  const tidy = (xs, r = 0.18) => (xs ? xs.offset(-r, 'Miter').offset(r, 'Miter') : null);
  const inside = (xs, pts) => (xs && pts.length ? xs.windingNumber(pts).map((w) => w !== 0) : pts.map(() => false));

  // ---- 2D footprints, highest priority first ---------------------------------
  progress('footprints');
  let bXS = null;                                  // everything buildings stand on
  const buildings = [];
  const names = [];
  if (on('buildings')) {
    const parts = feats.parts;
    let outlines = feats.buildings;
    if (parts.length) {
      // An outline with parts is drawn by its parts. Where the parts leave a gap
      // (mappers often do) the outline still fills it, so no wall goes missing.
      const centres = parts.map((p) => centroid(p.rings[0]));
      const kept = [];
      for (const b of outlines) {
        const xs = xsOf(b.rings);
        const bb = xs.bounds();
        const mine = parts.filter((p, i) => centres[i][0] > bb.min[0] && centres[i][0] < bb.max[0] && centres[i][1] > bb.min[1] && centres[i][1] < bb.max[1]);
        if (!mine.length) { kept.push(b); continue; }
        const covered = unionAreas(mine);
        const a = xs.area();
        if (!(a > 0) || xs.intersect(covered).area() / a < 0.3) { kept.push(b); continue; }
        if (b.tags.name) names.push({ name: b.tags.name, ring: b.rings[0], kind: 'building' });
        const rest = tidy(xs.subtract(covered), 0.1);
        if (rest && !rest.isEmpty() && rest.area() > 0.4) {
          const hs = mine.map((p) => buildingInfo(p, P.levelHeightM, false).h).sort((x, y) => x - y);
          const own = buildingInfo(b, P.levelHeightM, false).h;
          const tags = { ...b.tags, height: String(Math.min(own, hs[hs.length >> 1])) };
          delete tags['building:levels']; delete tags['roof:shape']; delete tags.name;
          for (const piece of rest.decompose()) kept.push({ rings: piece.toPolygons(), tags, id: b.id });
        }
      }
      outlines = kept;
    }
    // Walls and wings too thin to print are thickened when they are long enough
    // to matter (a castle wall), and dropped when they are specks (a shed).
    const r = P.minFeatureMm / 2, solid = [], thin = [];
    for (const b of outlines.concat(parts)) {
      const xs = xsOf(b.rings);
      const a = xs.area();
      if (!(a > 0.02)) continue;
      if (b.tags.name) names.push({ name: b.tags.name, ring: b.rings[0], kind: 'building' });
      b.xs = xs;
      const core = xs.offset(-r, 'Miter').offset(r, 'Miter');
      if (!core.isEmpty() && core.area() > a * 0.6) { solid.push(b); buildings.push(b); continue; }
      const bb = xs.bounds();
      if (a >= 0.5 && Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]) >= 2.5) {
        b.xs = xs.offset(0.28, 'Miter');
        thin.push(b); buildings.push(b);
      }
    }
    const polys = [];
    for (const b of solid) for (const p of b.xs.toPolygons()) polys.push(p);
    let all = polys.length ? M.CrossSection.nonZero(polys) : null;
    if (all) all = all.offset(-r, 'Miter').offset(r, 'Miter').intersect(all);
    for (const b of thin) all = join(all, b.xs);
    bXS = clip(all);
    if (empty(bXS)) { bXS = null; if (feats.buildings.length) warnings.push('buildingsTooSmall'); }
  }

  // tracks: two rails where they fit, otherwise one line; railways also get their ballast
  let railXS = null, bedXS = null, tramRailXS = null;
  if (rails.length) {
    const gauge = Math.max(1.435 * s, 1.0), rw = Math.max(0.12 * s, 0.42);
    const pair = (list) => {
      const polys = [];
      for (const f of list) { strokePolys(offsetLine(f.line, gauge / 2), rw / 2, polys); strokePolys(offsetLine(f.line, -gauge / 2), rw / 2, polys); }
      return polys.length ? M.CrossSection.nonZero(polys) : null;
    };
    const trams = rails.filter((f) => f.kind === 'tram'), trains = rails.filter((f) => f.kind === 'rail');
    if (lod.twoRails) {
      tramRailXS = minus(clip(pair(trams)), bXS);
      railXS = minus(clip(pair(trains)), bXS);
      bedXS = minus(clip(strokeAll(trains, () => gauge + rw + Math.max(1.2 * s, 0.7))), bXS, railXS);
    } else {
      tramRailXS = minus(clip(strokeAll(trams, (f) => (f.w >= 0.2 ? 0.5 : 0))), bXS);
      bedXS = minus(clip(strokeAll(trains, (f) => (f.w >= 0.1 ? Math.max(f.w, 0.6) : 0))), bXS);
    }
  }
  const tracksXS = join(join(railXS, bedXS), tramRailXS);

  let roadXS = null;
  if (on('roads')) {
    const areas = feats.roadAreas.concat(s >= 0.12 ? feats.parkings : []);
    roadXS = join(strokeAll(roads, (f) => f.w), unionAreas(areas));
    if (roadXS) {
      // close the notches where two streets meet: junctions get rounded kerbs
      const fill = Math.min(0.5, Math.max(0.15, 1.2 * s));
      roadXS = minus(clip(roadXS.offset(fill, 'Round').offset(-fill, 'Round')), bXS, tracksXS);
    }
  }

  // lane lines and zebra crossings, flush with the asphalt
  let markXS = null;
  if (on('markings') && lod.markings && roadXS) {
    const polys = [], lw = Math.max(0.15 * s, 0.42);
    const dashL = Math.max(3 * s, 1.3), gapL = Math.max(4.5 * s, 1.3);
    const dash = (a, b, half) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l < 1e-6) return;
      const px = -dy / l * half, py = dx / l * half;
      polys.push([[a[0] - px, a[1] - py], [b[0] - px, b[1] - py], [b[0] + px, b[1] + py], [a[0] + px, a[1] + py]]);
    };
    const at = new Map();
    const nk = (p) => Math.round(p[0] * 20) + ':' + Math.round(p[1] * 20);
    for (const r of feats.roads) r.line.forEach((p, i) => { if (!at.has(nk(p))) at.set(nk(p), { r, i }); });
    for (const r of roads) {
      if (r.oneway || r.width < 5.5 || !['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'trunk'].includes(r.cls)) continue;
      // dashed centre line
      let carry = gapL, draw = false;
      for (let i = 0; i + 1 < r.line.length; i++) {
        const a = r.line[i], b = r.line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) continue;
        for (let pos = 0; pos < l - 1e-9;) {
          const step = Math.min(carry, l - pos);
          if (draw) dash([a[0] + (b[0] - a[0]) * pos / l, a[1] + (b[1] - a[1]) * pos / l], [a[0] + (b[0] - a[0]) * (pos + step) / l, a[1] + (b[1] - a[1]) * (pos + step) / l], lw / 2);
          pos += step; carry -= step;
          if (carry <= 1e-9) { draw = !draw; carry = draw ? dashL : gapL; }
        }
      }
    }
    for (const c of feats.crossings) {
      const hit = at.get(nk(c.p));
      if (!hit) continue;
      const { r, i } = hit;
      const a = r.line[Math.max(0, i - 1)], b = r.line[Math.min(r.line.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      const ux = dx / l, uy = dy / l, wmm = Math.max(r.width * s, minRoad);
      const sw = Math.max(0.5 * s, 0.45), len = Math.max(3 * s, 1.6) / 2;
      const n = Math.max(2, Math.floor((wmm - sw) / (2 * sw)));
      for (let k = 0; k < n; k++) {
        const off = (k - (n - 1) / 2) * 2 * sw;
        const cx = c.p[0] - uy * off, cy = c.p[1] + ux * off;
        dash([cx - ux * len, cy - uy * len], [cx + ux * len, cy + uy * len], sw / 2);
      }
    }
    if (polys.length) {
      markXS = M.CrossSection.nonZero(polys).intersect(roadXS.offset(-0.3, 'Miter'));
      if (empty(markXS)) markXS = null; else roadXS = roadXS.subtract(markXS);
    }
  }

  let pathXS = null;
  if (on('paths')) {
    let kerbs = null;
    if (lod.kerbs) {
      const kerbRoads = strokeAll(roads.filter((f) => f.kerb), (f) => f.w);
      if (kerbRoads) kerbs = kerbRoads.offset(Math.max(2.2 * s, 0.5), 'Round');
    }
    const footLines = feats.footLines.map((f) => {
      const w = f.width * s;
      return prep(f, w < (f.rank ? 0.2 : 0.3) ? 0 : Math.max(w, 0.6));
    }).filter(Boolean);
    const foot = strokeAll(footLines, (f) => f.w);
    // a rim around every fountain basin
    const basins = unionAreas(feats.lakes.filter((f) => f.basin));
    const rims = basins && s >= 0.2 ? basins.offset(Math.max(0.6 * s, 0.5), 'Round') : null;
    pathXS = tidy(minus(clip(join(join(join(kerbs, foot), unionAreas(feats.footAreas)), rims)), bXS, tracksXS, roadXS, markXS));
  }

  let seaXS = null;
  if (on('sea') && hasCoast) {
    const chains = stitch(feats.coast, true);
    const lines = chains.rings.concat(chains.open).map((g) => g.map((p) => toXY(p.lon, p.lat)));
    const { sea, islands } = seaPolygons(lines, rect);
    if (sea.length) {
      seaXS = M.CrossSection.nonZero(sea.map((r) => (signedArea(r) < 0 ? r.slice().reverse() : r)));
      if (islands.length) seaXS = seaXS.subtract(M.CrossSection.nonZero(islands));
      seaXS = minus(clip(seaXS), bXS, tracksXS, roadXS, markXS, pathXS);
    }
  }

  const lakes = [];
  let lakeXS = null;
  if (on('water')) {
    const lakeFeats = feats.lakes.slice();
    // a fountain mapped as a point becomes a small round basin
    if (s >= 0.2) for (const f of feats.fountains) {
      const rr = 2.6 * s, ring = [];
      for (let k = 0; k < 16; k++) ring.push([f.p[0] + Math.cos(k / 16 * 2 * Math.PI) * rr, f.p[1] + Math.sin(k / 16 * 2 * Math.PI) * rr]);
      lakeFeats.push({ rings: [ring], basin: true, name: f.name });
    }
    for (const f of lakeFeats) {
      if (f.name) names.push({ name: f.name, ring: f.rings[0], kind: 'water' });
      const xs = minus(clip(xsOf(f.rings)), bXS, tracksXS, roadXS, markXS, f.basin ? null : pathXS, seaXS);
      if (empty(xs)) continue;
      const shore = [];
      for (const ring of f.rings) for (const p of ring) {
        if (p[0] >= rect.xmin && p[0] <= rect.xmax && p[1] >= rect.ymin && p[1] <= rect.ymax) shore.push(grid.at(p[0], p[1]));
      }
      if (!shore.length) { const b = xs.bounds(); shore.push(grid.at((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2)); }
      // The surface sits at the low end of its shore: water never stands above the bank.
      const level = Math.max(quantile(shore, 0.1) + L.water.raise, P.waterDepthMm + 0.6);
      lakes.push({ xs, level });
      lakeXS = join(lakeXS, xs);
    }
    if (pathXS && lakeXS) pathXS = pathXS.subtract(lakeXS);
  }

  let riverXS = null;
  if (on('rivers')) {
    const lines = feats.riverLines.map((f) => prep(f, printWidth(f.width, f.rank, s, minRoad))).filter(Boolean);
    riverXS = minus(clip(join(strokeAll(lines, (f) => f.w), unionAreas(feats.riverAreas))), bXS, tracksXS, roadXS, markXS, pathXS, seaXS, lakeXS);
  }

  const taken = [bXS, tracksXS, roadXS, markXS, pathXS, seaXS, lakeXS, riverXS];
  const greenXS = [];
  let greenAll = null;
  if (on('green')) {
    const n = L.green.colors.length;
    // woods first: where a park and a wood overlap, the wood wins
    for (const kind of [1, 0]) {
      const k = Math.min(kind, n - 1);
      for (const f of feats.green) if (f.kind === kind && f.name) names.push({ name: f.name, ring: f.rings[0], kind: 'green' });
      const xs = tidy(minus(clip(unionAreas(feats.green.filter((f) => f.kind === kind))), ...taken, greenAll));
      if (empty(xs)) continue;
      greenXS[k] = join(greenXS[k], xs);
      greenAll = join(greenAll, xs);
    }
  }
  // Without buildings, built-up land is shown as a patch: that is how a town reads from far away.
  let urbanXS = null;
  if (on('urban') && !bXS && feats.urban.length) urbanXS = tidy(minus(clip(unionAreas(feats.urban)), ...taken, greenAll), 0.25);

  // ---- 3D --------------------------------------------------------------------
  const solids = {};
  const cuts = [];
  const shifted = new Map();
  const T = (dz) => {
    const k = Math.round(dz * 1000);
    if (!shifted.has(k)) shifted.set(k, T0.translate(0, 0, k / 1000));
    return shifted.get(k);
  };
  /** A layer that follows the terrain: from `embed` below the surface to `raise` above it. */
  const drape = (key, xs, raise) => {
    if (empty(xs)) return;
    const embed = P.embedMm + Math.max(0, -raise);
    const column = prism(xs, 0, zSky);
    const below = T(-embed);
    const slab = bake(column.intersect(T(raise)).subtract(below));
    solids[key] = solids[key] ? solids[key].add(slab) : slab;
    cuts.push(column.subtract(below));
  };
  /** Flat water bodies, each at its own level. */
  const flat = (key, bodies) => {
    if (!bodies.length) return;
    const d = P.waterDepthMm;
    const deep = M.Manifold.union(bodies.map((b) => prism(b.xs, 0, b.level - d))).subtract(T0);
    const skin = M.Manifold.union(bodies.map((b) => prism(b.xs, b.level - d, b.level)));
    solids[key] = bake(deep.add(skin));
    cuts.push(M.Manifold.union(bodies.map((b) => prism(b.xs, b.level - d, zSky))));
  };

  progress('green');
  greenXS.forEach((xs, k) => drape('green#' + k, xs, L.green.raise));
  drape('urban#0', urbanXS, L.urban.raise);
  progress('rivers');
  drape('rivers#0', riverXS, L.rivers.raise);
  progress('roads');
  drape('roads#0', roadXS, L.roads.raise);
  drape('markings#0', markXS, L.roads.raise);
  drape('paths#0', pathXS, L.paths.raise);
  const ballast = L.rails.colors.length > 1 ? 'rails#1' : 'rails#0';
  drape(ballast, bedXS, 0.2);
  drape('rails#0', railXS, 0.4);
  drape('rails#0', tramRailXS, L.roads.raise + 0.2);
  progress('water');
  flat('water#0', lakes);
  if (!empty(seaXS)) {
    const seaLevel = Math.max(P.baseMm + (0 - eMin) * s * relief + L.sea.raise, P.waterDepthMm + 0.6);
    flat('sea#0', [{ xs: seaXS, level: seaLevel }]);
  }

  // ---- buildings ---------------------------------------------------------------
  const stats = { buildings: 0, roofs: 0, trees: 0, vehicles: 0 };
  let buildingsAll = null;
  if (bXS) {
    progress('buildings');
    const walls = L.buildings.colors.map(() => []);
    const roofsOn = on('roofs');
    const tops = roofsOn ? L.roofs.colors.map(() => []) : null;
    const clear = [];
    const hScale = s * P.buildingScale;
    const many = buildings.length > 3000;
    const details = P.roofDetails && lod.roofDetails && roofsOn;
    for (const b of buildings) {
      const xs = b.xs;
      const ring = b.rings[0];
      const bb = xs.bounds();
      if (bb.max[0] < rect.xmin || bb.min[0] > rect.xmax || bb.max[1] < rect.ymin || bb.min[1] > rect.ymax) continue;
      let gMin = Infinity, gMax = -Infinity, gSum = 0;
      for (const p of ring) { const g = grid.at(p[0], p[1]); gSum += g; if (g < gMin) gMin = g; if (g > gMax) gMax = g; }
      const ground = gSum / ring.length;
      const info = buildingInfo(b, P.levelHeightM, P.guessRoofs && P.roofShapes);
      // On a slope a building must still stand clear of the ground on its uphill side.
      const top = Math.max(ground + info.h * hScale, gMax + 0.55 * info.h * hScale);
      if (top - ground < 0.3) continue;
      const bottom = info.min > 0 ? ground + info.min * hScale : Math.max(0.2, gMin - P.embedMm);
      const wallList = walls[pick('buildings', info.wall)];
      const roofList = roofsOn ? tops[pick('roofs', info.roofColor)] : wallList;
      let wallTop = top;
      let shapedRoof = false;

      if (P.roofShapes && info.shape !== 'flat' && lod.roofSteps) {
        const box = orientedBox(ring);
        if (box && box.b * 2 >= P.minFeatureMm) {
          const span = top - bottom;
          let rh = info.roof != null ? info.roof * hScale : Math.min(3.6 * hScale, box.b * 0.6);
          rh = Math.min(rh, span * (info.guessed ? 0.4 : 0.8));
          if (rh >= 0.3) {
            const simple = xs.area() / (4 * box.a * box.b) > 0.85;
            if (simple) {
              const shape = roofSolid(M, info.shape, box, top - rh, top, info.across);
              if (shape) {
                const roof = shape.intersect(prism(xs, top - rh, top));
                if (!roof.isEmpty()) { roofList.push(roof); wallTop = top - rh; shapedRoof = true; }
              }
            } else if (PITCHED.has(info.shape)) {
              // Any outline, courtyards included: thin inset slabs, at most one print layer each.
              const n = Math.max(2, Math.min(many ? 5 : 12, Math.round(rh / 0.1)));
              const run = rh / 0.62;               // about 32 degrees
              let made = 0;
              for (let k = 0; k < n; k++) {
                const lvl = xs.offset(-(k + 0.5) * run / n, 'Miter', 2);
                if (lvl.isEmpty() || lvl.area() < 0.03) break;
                roofList.push(prism(lvl, top - rh + k * rh / n, top - rh + (k + 1) * rh / n));
                made++;
              }
              if (made) { wallTop = top - rh; shapedRoof = true; }
            }
          }
        }
      }
      if (!shapedRoof && roofsOn && top - bottom > 1.2) {
        // A flat roof: its own colour, a parapet around it, and on larger roofs
        // the boxes that really sit up there (stairs, lifts, plant).
        const deck = details ? xs.offset(-0.5, 'Miter') : null;
        if (deck && !deck.isEmpty() && deck.area() > xs.area() * 0.35) {
          roofList.push(prism(deck, top - 0.6, top - 0.2));
          wallList.push(prism(xs.subtract(deck), top - 0.6, top));
          wallTop = top - 0.6;
          const db = deck.bounds(), areaM2 = xs.area() / (s * s);
          const want = areaM2 > 1500 ? 3 : areaM2 > 500 ? 2 : areaM2 > 180 ? 1 : 0;
          if (want) {
            const cand = [];
            for (let k = 0; k < 14; k++) cand.push([db.min[0] + (0.15 + 0.7 * hash(b.id * 13 + k * 7)) * (db.max[0] - db.min[0]), db.min[1] + (0.15 + 0.7 * hash(b.id * 29 + k * 11)) * (db.max[1] - db.min[1])]);
            const safe = deck.offset(-Math.max(2.2 * s, 0.7), 'Miter');
            const ok = safe.isEmpty() ? [] : inside(safe, cand);
            const box = orientedBox(ring);
            const ang = box ? Math.atan2(box.u[1], box.u[0]) * 180 / Math.PI : 0;
            let put = 0;
            cand.forEach((c, k) => {
              if (!ok[k] || put >= want) return;
              const bw = Math.max((2.6 + 2 * hash(b.id + k)) * s, 0.9), bd = Math.max(2.4 * s, 0.9), bh = Math.max(2.6 * hScale, 0.6);
              roofList.push(M.Manifold.cube([bw, bd, bh + 0.2], true).rotate(0, 0, ang).translate(c[0], c[1], top - 0.3 + bh / 2));
              put++;
            });
          }
        } else {
          roofList.push(prism(xs, top - 0.4, top));
          wallTop = top - 0.4;
        }
      }
      if (wallTop - bottom > 0.01) wallList.push(prism(xs, bottom, wallTop));
      // Ground inside the footprint goes too, or a slope would poke through the roof.
      if (!(info.min > 0)) clear.push(prism(xs, bottom, zSky));
      if (shapedRoof) stats.roofs++;
      stats.buildings++;
    }
    const mask = prism(bXS, 0, zSky);
    const groups = walls.map((list, k) => ['buildings#' + k, list]);
    if (tops) tops.forEach((list, k) => groups.push(['roofs#' + k, list]));
    for (const [key, list] of groups) {
      if (!list.length) continue;
      let m = M.Manifold.union(list).intersect(mask);
      if (buildingsAll) m = m.subtract(buildingsAll);   // overlapping outlines in the data
      m = bake(m);
      if (m.isEmpty()) continue;
      solids[key] = m;
      buildingsAll = buildingsAll ? bake(buildingsAll.add(m)) : m;
    }
    if (buildingsAll) {
      cuts.push(buildingsAll);
      if (clear.length) cuts.push(M.Manifold.union(clear).intersect(mask));
    }
  }

  // ---- trees and vehicles ------------------------------------------------------
  const blocked = [bXS, tracksXS, roadXS, markXS, seaXS, lakeXS, riverXS].reduce((a, b) => join(a, b), null);
  let props = null;
  if (on('trees') && lod.trees) {
    progress('trees');
    const pts = [];
    for (const t of feats.trees) pts.push({ p: t.p, seed: hash(t.id), conifer: t.conifer });
    const gap = 8 * s;
    for (const row of feats.treeRows) {
      let carry = gap / 2, n = 0;
      for (let i = 0; i + 1 < row.line.length; i++) {
        const a = row.line[i], b = row.line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (; carry < l; carry += gap) pts.push({ p: [a[0] + (b[0] - a[0]) * carry / l, a[1] + (b[1] - a[1]) * carry / l], seed: hash(row.id * 31 + n++) });
        carry -= l;
      }
    }
    // woods are filled with trees, a little irregularly
    const woods = feats.green.filter((f) => f.trees);
    if (woods.length && greenXS.length) {
      const woodXS = clip(unionAreas(woods));
      if (!empty(woodXS)) {
        const b = woodXS.bounds(), step = Math.max(9 * s, 1.6), cand = [];
        const cols = Math.ceil((b.max[0] - b.min[0]) / step), rows = Math.ceil((b.max[1] - b.min[1]) / step);
        const thin = Math.max(1, Math.ceil(Math.sqrt(cols * rows / 6000)));
        for (let j = 0; j < rows; j += thin) for (let i = 0; i < cols; i += thin) {
          const h1 = hash(i * 7349 + j * 9151), h2 = hash(i * 1217 + j * 3571 + 11);
          cand.push({ p: [b.min[0] + (i + 0.15 + 0.7 * h1) * step, b.min[1] + (j + 0.15 + 0.7 * h2) * step], seed: h1, wood: true });
        }
        const ok = inside(woodXS, cand.map((c) => c.p));
        cand.forEach((c, i) => { if (ok[i]) pts.push(c); });
      }
    }
    const free = blocked ? inside(blocked, pts.map((t) => t.p)) : pts.map(() => false);
    const inFrame = inside(inner, pts.map((t) => t.p));
    let keep = pts.filter((t, i) => !free[i] && inFrame[i]);
    if (keep.length > 5000) keep = keep.sort((a, b) => a.seed - b.seed).slice(0, 5000);
    const groups = L.trees.colors.map(() => []);
    const ball = M.Manifold.sphere(1, 8), cone = M.Manifold.cylinder(1, 1, 0.08, 8);
    for (const t of keep) {
      const r = Math.max((2.3 + 1.9 * t.seed) * s, 0.55);
      const g = grid.at(t.p[0], t.p[1]);
      const k = L.trees.colors.length > 1 && (t.conifer || t.wood) ? 1 : 0;
      groups[k].push(t.conifer
        ? cone.scale([r * 0.8, r * 0.8, r * 3]).translate(t.p[0], t.p[1], g - 0.3)
        : ball.scale([r, r, r * 1.15]).translate(t.p[0], t.p[1], g + r * 0.72));
    }
    const mask = prism(inner, 0, zSky);
    groups.forEach((list, k) => {
      if (!list.length) return;
      let m = M.Manifold.union(list).intersect(mask);
      if (buildingsAll) m = m.subtract(buildingsAll);
      if (props) m = m.subtract(props);
      m = bake(m);
      if (m.isEmpty()) return;
      solids['trees#' + k] = m;
      props = props ? bake(props.add(m)) : m;
      stats.trees += list.length;
    });
  }

  if (on('vehicles') && lod.vehicles && roadXS) {
    const railsForTrams = rails;
    progress('vehicles');
    const vs = s * 1.1;                              // a touch larger than life, to survive the nozzle
    const car = M.Manifold.cube([4.3, 1.8, 0.9], true).translate(0, 0, 0.45)
      .add(M.Manifold.hull([[-1.5, -0.8, 0.9], [1.1, -0.8, 0.9], [1.1, 0.8, 0.9], [-1.5, 0.8, 0.9],
        [-1.1, -0.72, 1.5], [0.5, -0.72, 1.5], [0.5, 0.72, 1.5], [-1.1, 0.72, 1.5]]));
    const tram = M.Manifold.hull([[-13, -1.2, 0], [13, -1.2, 0], [13, 1.2, 0], [-13, 1.2, 0],
      [-12.4, -1.2, 3.2], [12.4, -1.2, 3.2], [12.4, 1.2, 3.2], [-12.4, 1.2, 3.2]]);
    const CAR_COLORS = ['#d9d9d6', '#2f3237', '#b33a2e', '#f0efe9', '#3d5f8f', '#8b8f94'];
    const spots = [];
    // nodes shared by several ways are junctions: nobody parks there
    const nodeUse = new Map();
    const nk = (p) => Math.round(p[0] * 50) + ':' + Math.round(p[1] * 50);
    for (const r of feats.roads) for (const p of new Set(r.line.map(nk))) nodeUse.set(p, (nodeUse.get(p) || 0) + 1);
    const junctions = [];
    for (const r of feats.roads) for (const p of r.line) if (nodeUse.get(nk(p)) > 1) junctions.push(p);
    const jr = 9 * s;
    const nearJunction = (p) => junctions.some((j) => Math.abs(j[0] - p[0]) < jr && Math.abs(j[1] - p[1]) < jr);
    const walk = (line, gapMm, startMm, fn) => {
      let carry = startMm, n = 0;
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i], b = line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) continue;
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        for (; carry < l; carry += gapMm) fn([a[0] + (b[0] - a[0]) * carry / l, a[1] + (b[1] - a[1]) * carry / l], ang, n++, l);
        carry -= l;
      }
    };
    for (const r of feats.roads) {
      if (!['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'living_street'].includes(r.cls)) continue;
      const side = (r.width / 2 - 1.15) * s;
      if (r.width >= 5.5) {
        for (const sgn of [1, -1]) {
          walk(offsetLine(r.line, sgn * side), 6.2 * s, 5 * s, (p, ang, n) => {
            const h = hash(r.id * 131 + n * 17 + (sgn > 0 ? 1 : 7));
            if (h < 0.34 && !nearJunction(p)) spots.push({ p, ang: ang + (sgn > 0 ? Math.PI : 0), h, kind: 'car' });
          });
        }
      }
      if (r.width >= 6) {
        for (const sgn of r.oneway ? [0.5] : [1, -1]) {
          walk(offsetLine(r.line, -sgn * Math.min(r.width / 4, 1.7) * s), 38 * s, (10 + 25 * hash(r.id)) * s, (p, ang, n) => {
            const h = hash(r.id * 977 + n * 29 + (sgn > 0 ? 3 : 5));
            if (h < 0.4 && !nearJunction(p)) spots.push({ p, ang: ang + (sgn < 0 ? Math.PI : 0), h, kind: 'car' });
          });
        }
      }
    }
    for (const lot of feats.parkings) {
      const box = orientedBox(lot.rings[0]);
      if (!box) continue;
      const bayW = 2.6 * s, bayD = 5.2 * s, aisle = 6.2 * s;
      const ang = Math.atan2(box.u[1], box.u[0]);
      let row = 0;
      for (let v = -box.b + bayD / 2 + 0.3 * s; v < box.b - bayD / 2; row++) {
        for (let u = -box.a + bayW; u < box.a - bayW / 2; u += bayW) {
          const h = hash(lot.id * 53 + row * 911 + Math.round(u * 100));
          if (h < 0.58) spots.push({ p: [box.c[0] + u * box.u[0] + v * box.v[0], box.c[1] + u * box.u[1] + v * box.v[1]], ang: ang + Math.PI / 2 + (row % 2 ? Math.PI : 0), h, kind: 'car', lot: true });
        }
        v += row % 2 === 0 ? bayD + aisle : bayD + 0.2 * s;
      }
    }
    for (const r of railsForTrams) {
      if (r.kind !== 'tram') continue;
      walk(r.line, 420 * s, (60 + 200 * hash(r.id)) * s, (p, ang, n, l) => {
        if (l >= 30 * s) spots.push({ p, ang, h: hash(r.id + n), kind: 'tram' });
      });
    }
    const pp = spots.map((v) => v.p);
    const inRoad = inside(join(join(roadXS, markXS), tracksXS), pp), inB = inside(bXS, pp), inF = inside(inner.offset(-3 * s, 'Miter'), pp);
    let keep = spots.filter((v, i) => inRoad[i] && !inB[i] && inF[i]);
    if (keep.length > 1500) keep = keep.sort((a, b) => a.h - b.h).slice(0, 1500);
    const groups = L.vehicles.colors.map(() => []);
    for (const v of keep) {
      const g = grid.at(v.p[0], v.p[1]) + L.roads.raise - 0.15;
      const body = (v.kind === 'tram' ? tram : car).scale(vs).rotate(0, 0, v.ang * 180 / Math.PI).translate(v.p[0], v.p[1], g);
      const ideal = v.kind === 'tram' ? '#e5b83b' : CAR_COLORS[Math.floor(v.h * 97) % CAR_COLORS.length];
      groups[pick('vehicles', ideal)].push(body);
    }
    let all = null;
    const mask = prism(inner, 0, zSky);
    groups.forEach((list, k) => {
      if (!list.length) return;
      let m = M.Manifold.union(list).intersect(mask);
      if (buildingsAll) m = m.subtract(buildingsAll);
      if (all) m = m.subtract(all);
      m = bake(m);
      if (m.isEmpty()) return;
      solids['vehicles#' + k] = m;
      all = all ? bake(all.add(m)) : m;
      stats.vehicles += list.length;
    });
    if (all) {
      for (const key of Object.keys(solids)) if (key.startsWith('trees#')) solids[key] = bake(solids[key].subtract(all));
      props = props ? bake(props.add(all)) : all;
    }
  }

  progress('assemble');
  if (props) {
    // trees and cars stand in the ground: take their volume out of whatever is under them
    for (const key of Object.keys(solids)) {
      if (/^(green|urban|roads|paths|markings|rails|water|rivers|sea)#/.test(key)) solids[key] = bake(solids[key].subtract(props));
    }
    cuts.push(props);
  }
  const terrain = cuts.length ? bake(T0.subtract(M.Manifold.union(cuts))) : T0;
  const bands = relief > 0 && zTop - P.baseMm > 1.2 ? L.terrain.colors.length : 1;
  if (bands > 1) {
    for (let k = 0; k < bands; k++) {
      let m = terrain;
      if (k > 0) m = m.trimByPlane([0, 0, 1], P.baseMm + (zTop - P.baseMm) * k / bands);
      if (k < bands - 1) m = m.trimByPlane([0, 0, -1], -(P.baseMm + (zTop - P.baseMm) * (k + 1) / bands));
      solids['terrain#' + k] = m;
    }
  } else solids['terrain#0'] = terrain;

  // Drop crumbs no printer can make, and any terrain that lost contact with what is below it.
  for (const key of Object.keys(solids)) {
    const m = solids[key];
    if (!m || m.isEmpty()) { delete solids[key]; continue; }
    const parts = m.decompose();
    const keep = parts.filter((p) => p.volume() >= 0.05 && (key !== 'terrain#0' || p.boundingBox().min[2] < 0.01));
    if (keep.length !== parts.length) {
      if (keep.length) solids[key] = M.Manifold.union(keep); else delete solids[key];
    }
  }

  // ---- output ----------------------------------------------------------------
  progress('meshes');
  const layers = [];
  for (const id of LAYER_ORDER) {
    for (let k = 0; k < MAX_COLORS[id]; k++) {
      const m = solids[id + '#' + k];
      if (!m) continue;
      const mesh = m.getMesh();
      const numProp = mesh.numProp;
      let positions = mesh.vertProperties;
      if (numProp !== 3) {
        positions = new Float32Array(mesh.numVert * 3);
        for (let i = 0; i < mesh.numVert; i++) for (let c = 0; c < 3; c++) positions[3 * i + c] = mesh.vertProperties[numProp * i + c];
      }
      layers.push({
        id, k, key: id + '#' + k, color: L[id].colors[Math.min(k, L[id].colors.length - 1)],
        positions: new Float32Array(positions), indices: new Uint32Array(mesh.triVerts),
        volume: m.volume(), genus: m.genus(),
      });
    }
  }
  return {
    layers, warnings,
    info: {
      widthMm: W, heightMm: H, topMm: Math.max(...layers.map((l) => maxZ(l.positions))),
      scale: 1000 / s, mmPerM: s, widthM: proj.widthM, heightM: proj.heightM,
      elevMin: eMin, elevMax: eMax, shaped, lod, ...stats,
      names: names.filter((n) => n.ring && n.ring.length > 2).map((n) => ({ name: n.name, kind: n.kind, ring: simplifyLine(n.ring, 0.1).map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]) })),
      counts: Object.fromEntries(Object.entries(feats).map(([k, v]) => [k, v.length])),
    },
    solids, // kept for tests; not transferable
  };
}

function maxZ(p) { let m = -Infinity; for (let i = 2; i < p.length; i += 3) if (p[i] > m) m = p[i]; return m; }
function centroid(ring) { let x = 0, y = 0; for (const p of ring) { x += p[0]; y += p[1]; } return [x / ring.length, y / ring.length]; }
function mergeParams(dst, src) {
  for (const k of Object.keys(src)) {
    if (Array.isArray(src[k])) dst[k] = src[k].slice();
    else if (src[k] && typeof src[k] === 'object' && dst[k] && typeof dst[k] === 'object') mergeParams(dst[k], src[k]);
    else if (src[k] !== undefined) dst[k] = src[k];
  }
}
