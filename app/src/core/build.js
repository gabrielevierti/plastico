// The model pipeline: heights + OSM features -> closed solids, one per colour.
// All booleans are done by Manifold, so every output is a valid printable solid
// and no two parts share volume.

import { makeProjection, HeightGrid, simplifyLine, orientedBox, median, signedArea, cleanRing } from './geo.js';
import { parseOsm, stitch, buildingInfo, nearestColor, hash } from './osm.js';
import { seaPolygons } from './coast.js';

export const DEFAULTS = {
  widthMm: 180,          // print size along the east-west side
  baseMm: 2,             // solid base under the lowest point
  zExag: 1.5,            // vertical exaggeration of the terrain
  buildingScale: 1,      // extra factor on building heights
  levelHeightM: 3,       // metres per storey when only levels are known
  minFeatureMm: 1,       // footprints thinner than this are not printed
  minRoadMm: 0.8,
  waterDepthMm: 0.8,
  embedMm: 0.6,          // how deep flat layers sit into the terrain
  roofShapes: true,      // pitched roofs where the data describes them
  guessRoofs: true,      // pitched roofs on ordinary houses when the data says nothing
  layers: {
    terrain: { on: true, colors: ['#d8d2c2'] },
    green: { on: true, colors: ['#9dbf86', '#5f8f5a'], raise: 0.2 },
    water: { on: true, colors: ['#6fa8c9'], raise: 0 },
    rivers: { on: true, colors: ['#5b96bd'], raise: -0.3 },
    sea: { on: true, colors: ['#4d86ad'], raise: 0 },
    roads: { on: true, colors: ['#4a4c50'], raise: 0 },
    paths: { on: true, colors: ['#c9c5bb'], raise: 0.2 },
    rails: { on: true, colors: ['#7b6a58'], raise: 0.2 },
    buildings: { on: true, colors: ['#e6d9b8', '#d9ab72', '#b9b6ae'] },
    roofs: { on: true, colors: ['#b5553a', '#8e9296'] },
    trees: { on: true, colors: ['#4f7f4a'] },
    vehicles: { on: false, colors: ['#d9d9d6', '#b33a2e', '#e5b83b'] },
  },
};

export const LAYER_ORDER = ['terrain', 'green', 'water', 'rivers', 'sea', 'roads', 'paths', 'rails', 'buildings', 'roofs', 'trees', 'vehicles'];
export const MAX_COLORS = { terrain: 4, green: 2, water: 1, rivers: 1, sea: 1, roads: 1, paths: 1, rails: 1, buildings: 4, roofs: 3, trees: 2, vehicles: 3 };

/** What gets drawn at a given scale (s = printed mm per metre on the ground). */
export function detailFor(s) {
  return {
    kerbs: s >= 0.2,        // pavements along streets
    trees: s >= 0.2,
    twoRails: s >= 0.8,     // each rail on its own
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

const ROUND = 14;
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

  let frame = M.CrossSection.square([W, H], true);
  let shaped = false;
  if (input.shape && input.shape.length >= 3) {
    const ring = cleanRing(input.shape.map((p) => toXY(p[0], p[1])));
    const xs = M.CrossSection.evenOdd([ring]).intersect(frame);
    if (!xs.isEmpty() && xs.area() < W * H * 0.999) { frame = xs; shaped = true; }
  }
  // Simplified once, before any boolean, so that every layer is cut from the same surface.
  let T0 = gridSolid(M, grid);
  if (shaped) T0 = T0.intersect(prism(frame, -1, zSky));
  T0 = T0.simplify(0.01);

  // Booleans are lazy and keep their whole history. Baking a result into a plain
  // mesh before it is reused many times keeps time and memory flat.
  const bake = (m) => {
    if (m.isEmpty()) return m;
    const solid = new M.Manifold(m.getMesh64());
    m.delete();
    return solid;
  };
  const xsOf = (rings) => M.CrossSection.evenOdd(rings);
  const unionAreas = (list) => {
    const polys = [];
    for (const f of list) for (const p of xsOf(f.rings).toPolygons()) polys.push(p);
    return polys.length ? M.CrossSection.nonZero(polys) : null;
  };
  const strokes = (lines, minMm, widthOf) => {
    const polys = [];
    for (const f of lines) {
      const w = widthOf ? widthOf(f) : printWidth(f.width, f.rank, s, minMm);
      if (!w) continue;
      const line = simplifyLine(f.line, 0.02);
      if (line.length > 1) strokePolys(line, w / 2, polys);
    }
    return polys.length ? M.CrossSection.nonZero(polys) : null;
  };
  const join = (a, b) => (a && b ? a.add(b) : a || b);
  const clip = (xs) => (xs ? xs.intersect(frame) : null);
  const empty = (xs) => !xs || xs.isEmpty() || xs.area() < 0.05;
  const minus = (xs, ...others) => {
    if (!xs) return null;
    for (const o of others) if (o && !o.isEmpty()) xs = xs.subtract(o);
    return xs;
  };
  const inside = (xs, pts) => (xs && pts.length ? xs.windingNumber(pts).map((w) => w !== 0) : pts.map(() => false));

  // ---- 2D footprints, highest priority first ---------------------------------
  progress('footprints');
  let bXS = null;                                  // buildings, after the size filter
  const buildings = [];
  if (on('buildings')) {
    // An outline that contains parts is described by its parts.
    const parts = feats.parts;
    let outlines = feats.buildings;
    if (parts.length) {
      const partsXS = unionAreas(parts);
      const centres = parts.map((p) => centroid(p.rings[0]));
      outlines = outlines.filter((b) => {
        const xs = xsOf(b.rings);
        const bb = xs.bounds();
        const hit = centres.some((c) => c[0] > bb.min[0] && c[0] < bb.max[0] && c[1] > bb.min[1] && c[1] < bb.max[1]);
        if (!hit) return true;
        const a = xs.area();
        return a > 0 && xs.intersect(partsXS).area() / a < 0.5;
      });
    }
    for (const b of outlines.concat(parts)) buildings.push(b);
    const all = unionAreas(buildings);
    if (all) {
      const r = P.minFeatureMm / 2;
      bXS = clip(all.offset(-r, 'Miter').offset(r, 'Miter').intersect(all));
      if (empty(bXS)) { bXS = null; warnings.push('buildingsTooSmall'); }
    }
  }

  let railXS = null;
  if (on('rails') && feats.rails.length) {
    const polys = [];
    for (const f of feats.rails) {
      const line = simplifyLine(f.line, 0.02);
      if (line.length < 2) continue;
      if (lod.twoRails) {
        const w = Math.max(0.45, 0.16 * s);
        strokePolys(offsetLine(line, 0.7175 * s), w / 2, polys);
        strokePolys(offsetLine(line, -0.7175 * s), w / 2, polys);
      } else {
        const bed = (f.kind === 'tram' ? 1.8 : 3) * s;
        if (bed < (f.kind === 'tram' ? 0.3 : 0.12)) continue;
        strokePolys(line, Math.max(bed, 0.6) / 2, polys);
      }
    }
    if (polys.length) railXS = minus(clip(M.CrossSection.nonZero(polys)), bXS);
  }

  let roadXS = null;
  if (on('roads')) {
    const areas = feats.roadAreas.concat(lod.vehicles || s >= 0.12 ? feats.parkings : []);
    roadXS = minus(clip(join(strokes(feats.roads, P.minRoadMm), unionAreas(areas))), bXS, railXS);
  }

  let pathXS = null;
  if (on('paths')) {
    let kerbs = null;
    if (lod.kerbs) {
      const kerbRoads = strokes(feats.roads.filter((f) => f.kerb), P.minRoadMm);
      if (kerbRoads) kerbs = kerbRoads.offset(Math.max(2.2 * s, 0.45), 'Round');
    }
    const foot = strokes(feats.footLines, 0.6, (f) => {
      const w = f.width * s;
      return w < (f.rank ? 0.2 : 0.3) ? 0 : Math.max(w, 0.6);
    });
    pathXS = minus(clip(join(join(kerbs, foot), unionAreas(feats.footAreas))), bXS, railXS, roadXS);
  }

  let seaXS = null;
  if (on('sea') && hasCoast) {
    const chains = stitch(feats.coast, true);
    const lines = chains.rings.concat(chains.open).map((g) => g.map((p) => toXY(p.lon, p.lat)));
    const { sea, islands } = seaPolygons(lines, rect);
    if (sea.length) {
      seaXS = M.CrossSection.nonZero(sea.map((r) => (signedArea(r) < 0 ? r.slice().reverse() : r)));
      if (islands.length) seaXS = seaXS.subtract(M.CrossSection.nonZero(islands));
      seaXS = minus(clip(seaXS), bXS, railXS, roadXS, pathXS);
    }
  }

  const lakes = [];
  let lakeXS = null;
  if (on('water')) {
    for (const f of feats.lakes) {
      const xs = minus(clip(xsOf(f.rings)), bXS, railXS, roadXS, pathXS, seaXS);
      if (empty(xs)) continue;
      const shore = [];
      for (const ring of f.rings) for (const p of ring) {
        if (p[0] >= rect.xmin && p[0] <= rect.xmax && p[1] >= rect.ymin && p[1] <= rect.ymax) shore.push(grid.at(p[0], p[1]));
      }
      if (!shore.length) { const b = xs.bounds(); shore.push(grid.at((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2)); }
      const level = Math.max(median(shore) + L.water.raise, P.waterDepthMm + 0.6);
      lakes.push({ xs, level });
      lakeXS = join(lakeXS, xs);
    }
  }

  let riverXS = null;
  if (on('rivers')) {
    riverXS = minus(clip(join(strokes(feats.riverLines, P.minRoadMm), unionAreas(feats.riverAreas))), bXS, railXS, roadXS, pathXS, seaXS, lakeXS);
  }

  const greenXS = [];
  if (on('green')) {
    const n = L.green.colors.length;
    let taken = null;
    // woods first: where a park and a wood overlap, the wood wins
    for (const kind of [1, 0]) {
      const k = Math.min(kind, n - 1);
      let xs = minus(clip(unionAreas(feats.green.filter((f) => f.kind === kind))), bXS, railXS, roadXS, pathXS, seaXS, lakeXS, riverXS, taken);
      if (empty(xs)) continue;
      greenXS[k] = join(greenXS[k], xs);
      taken = join(taken, xs);
    }
  }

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
    solids[key] = column.intersect(T(raise)).subtract(below);
    cuts.push(column.subtract(below));
  };
  /** Flat water bodies, each at its own level. */
  const flat = (key, bodies) => {
    if (!bodies.length) return;
    const d = P.waterDepthMm;
    const deep = M.Manifold.union(bodies.map((b) => prism(b.xs, 0, b.level - d))).subtract(T0);
    const skin = M.Manifold.union(bodies.map((b) => prism(b.xs, b.level - d, b.level)));
    solids[key] = deep.add(skin);
    cuts.push(M.Manifold.union(bodies.map((b) => prism(b.xs, b.level - d, zSky))));
  };

  progress('green');
  greenXS.forEach((xs, k) => drape('green#' + k, xs, L.green.raise));
  progress('rivers');
  drape('rivers#0', riverXS, L.rivers.raise);
  progress('roads');
  drape('roads#0', roadXS, L.roads.raise);
  drape('paths#0', pathXS, L.paths.raise);
  drape('rails#0', railXS, L.roads.raise + L.rails.raise);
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
    for (const b of buildings) {
      const xs = xsOf(b.rings);
      if (xs.isEmpty()) continue;
      const ring = b.rings[0];
      const bb = xs.bounds();
      if (bb.max[0] < rect.xmin || bb.min[0] > rect.xmax || bb.max[1] < rect.ymin || bb.min[1] > rect.ymax) continue;
      let gMin = Infinity, gSum = 0;
      for (const p of ring) { const g = grid.at(p[0], p[1]); gSum += g; if (g < gMin) gMin = g; }
      const ground = gSum / ring.length;
      const info = buildingInfo(b, P.levelHeightM, P.guessRoofs && P.roofShapes);
      const top = ground + info.h * hScale;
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
          let rh = info.roof != null ? info.roof * hScale : Math.min(4.2 * hScale, box.b * 0.62);
          rh = Math.min(rh, span * (info.guessed ? 0.45 : 0.8));
          if (rh >= 0.3) {
            const simple = xs.area() / (4 * box.a * box.b) > 0.85;
            if (simple && !info.guessed) {
              const shape = roofSolid(M, info.shape, box, top - rh, top, info.across);
              if (shape) {
                const roof = shape.intersect(prism(xs, top - rh, top));
                if (!roof.isEmpty()) { roofList.push(roof); wallTop = top - rh; shapedRoof = true; }
              }
            } else if (PITCHED.has(info.shape)) {
              // Any outline, courtyards included: one inset slab per print layer.
              const n = Math.max(2, Math.min(many ? 5 : 8, Math.round(rh / 0.2)));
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
        // a flat roof still gets its own colour: two print layers
        roofList.push(prism(xs, top - 0.4, top));
        wallTop = top - 0.4;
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
  const blocked = [bXS, railXS, roadXS, seaXS, lakeXS, riverXS].reduce((a, b) => join(a, b), null);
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
    const inFrame = inside(frame, pts.map((t) => t.p));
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
    const mask = prism(frame, 0, zSky);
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
    for (const r of feats.rails) {
      if (r.kind !== 'tram') continue;
      walk(r.line, 420 * s, (60 + 200 * hash(r.id)) * s, (p, ang, n, l) => {
        if (l >= 30 * s) spots.push({ p, ang, h: hash(r.id + n), kind: 'tram' });
      });
    }
    const pp = spots.map((v) => v.p);
    const inRoad = inside(join(roadXS, railXS), pp), inB = inside(bXS, pp), inF = inside(frame.offset(-3 * s, 'Miter'), pp);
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
    const mask = prism(frame, 0, zSky);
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
      if (/^(green|roads|paths|rails|water|rivers|sea)#/.test(key)) solids[key] = bake(solids[key].subtract(props));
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
