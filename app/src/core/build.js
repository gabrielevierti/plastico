// The model pipeline: heights + OSM features -> closed solids, one per colour.
// All booleans are done by Manifold, so every output is a valid printable solid
// and no two parts share volume.

import { makeProjection, HeightGrid, simplifyLine, smoothLine, lineLength, orientedBox, quantile, signedArea, cleanRing, groundUnderHouses, paintRings } from './geo.js';
import { parseOsm, stitch, buildingInfo, nearestColor, hash, isMonument, isCastle } from './osm.js';
import { planStreets, lotBays, pavedWidth, measureLine, along } from './streets.js';
import { vegetation, roofLook, coarser, leanOf, findCars, placeTones, lift, mainColours } from './aerial.js';
import { seaPolygons } from './coast.js';
import { roadMarkings, windowBoxes, boxesSolid, hipRoof, streetFurniture, parkingBays, placeBoats, boatSolids } from './detail.js';

export const DEFAULTS = {
  widthMm: 180,          // print size along the east-west side
  baseMm: 2,             // solid base under the lowest point
  zExag: 1.5,            // vertical exaggeration of the terrain
  small: false,          // cars and moored boats
  buildingScale: 1,      // extra factor on building heights
  levelHeightM: 3,       // metres per storey when only levels are known
  minFeatureMm: 1,       // footprints thinner than this are not printed as they are
  minRoadMm: 0.8,
  waterDepthMm: 0.8,
  embedMm: 0.6,          // how deep flat layers sit into the terrain
  rimMm: 1,              // plain terrain left around the edge, so the sides are one clean wall
  printer: 'fdm',        // 'fdm' or 'resin': resin keeps details half the size of a 0.4 mm nozzle
  nozzle: 0.4,           // for 'fdm': 0.2, 0.4 or 0.6 mm; the smallest printable sizes follow it
  detail: 0,             // -2 .. 2: how early details appear (0 = what the scale suggests)
  roofShapes: true,      // pitched roofs where the map describes them
  guessRoofs: true,      // pitched roofs on small low houses when the map says nothing
  waves: false,          // lakes and sea printed with low waves instead of flat
  facade: 'floors',      // 'plain', 'floors' (a fine groove at every storey) or 'windows' (invented openings)
  photo: true,           // roofs, lawns, trees and cars from the aerial photo, when one is given
  mono: false,           // one colour for everything: steps between layers stay marked at every scale
  engrave: null,         // cut the road markings instead of inlaying them; null = when they share the road's colour
  traffic: false,        // invented cars, buses and trams on top of the ones the photo shows
  roofDetails: true,     // parapets and rooftop volumes on flat roofs, at close scales
  layers: {
    terrain: { on: true, colors: ['#ebdfc6'] },
    urban: { on: true, colors: ['#d6c3a6'], raise: 0.2 },
    green: { on: true, colors: ['#a9b987', '#86a169'], raise: 0.4 },
    water: { on: true, colors: ['#5a9ab2'], raise: 0 },
    rivers: { on: true, colors: ['#5a9ab2'], raise: -0.4 },
    sea: { on: true, colors: ['#5092ac'], raise: 0 },
    roads: { on: true, colors: ['#626c70'], raise: -0.2 },
    paths: { on: true, colors: ['#d9cbae'], raise: 0.1 },
    markings: { on: true, colors: ['#e9e6de'] },
    rails: { on: true, colors: ['#a9abab', '#9b9184'] },
    buildings: { on: true, colors: ['#efe0c0', '#e3c79a', '#d2ab7e'] },
    roofs: { on: true, colors: ['#ae6148', '#a3a9a8', '#ebe3d1', '#69747a'] },
    trees: { on: true, colors: ['#718e59', '#55764a', '#705a43'] },
    barriers: { on: true, colors: ['#74797a', '#cfc8ba', '#6f8258'] },
    ferries: { on: true, colors: ['#eef3f1'] },
    vehicles: { on: true, colors: ['#e6e5e1', '#8d9093', '#45484c', '#9c3b33', '#3c5a78'] },
    furniture: { on: true, colors: ['#5a5d60', '#9c4a3c'] },
    boats: { on: false, colors: ['#ecebe6', '#a88d70'] },
  },
};

export const LAYER_ORDER = ['terrain', 'urban', 'green', 'water', 'rivers', 'sea', 'roads', 'paths', 'markings', 'rails', 'buildings', 'roofs', 'trees', 'barriers', 'ferries', 'vehicles', 'furniture', 'boats'];
export const MAX_COLORS = { terrain: 4, urban: 1, green: 2, water: 1, rivers: 1, sea: 1, roads: 1, paths: 1, markings: 1, rails: 2, buildings: 6, roofs: 6, trees: 3, barriers: 3, ferries: 1, vehicles: 5, furniture: 2, boats: 2 };

export const DETAIL_FACTORS = [0.5, 0.7, 1, 1.45, 2.1];
/** How much finer than a 0.4 mm nozzle this printer draws (1 = 0.4 mm nozzle, 0.5 = resin or a 0.2 mm nozzle). */
export function fineness(printer = 'fdm', nozzle = 0.4) {
  return printer === 'resin' ? 0.5 : Math.max(0.5, Math.min(1.5, (nozzle || 0.4) / 0.4));
}
/**
 * What gets drawn at a given scale (s = printed mm per metre on the ground).
 * A finer printer shows the same things from a smaller scale; so does a higher detail level.
 */
export function detailFor(s, fine = 1, detail = 0) {
  if (fine === 'resin') fine = 0.5; else if (typeof fine !== 'number') fine = 1;
  const z = s / fine * DETAIL_FACTORS[Math.max(0, Math.min(4, Math.round(detail) + 2))];
  return {
    kerbs: z >= 0.2,        // pavements along streets
    trees: z >= 0.2,
    twoRails: z >= 0.3,     // each rail on its own (the gauge is widened a little when it must)
    markings: z >= 0.33,    // centre lines, stop lines and zebra crossings
    edgeLines: z >= 0.5,    // the lines along the edges of main roads
    roofDetails: z >= 0.3,  // parapets, rooftop volumes, chimneys
    windows: z >= 0.33,     // window openings
    facade: z >= 0.42,      // cornices, balconies, front doors
    furniture: z >= 0.8,    // lamp posts, bollards, signs, traffic lights, underground entrances: where a pole is not too far from its true size
    vehicles: z >= 0.45,
    barriers: z >= 0.4,     // fences, walls, hedges and gates
    boats: z >= 0.1,
    roofSteps: z >= 0.08,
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
    // the bank beside the road is a slope, not a wall: wide enough for the grid to draw it without teeth
    const flatR = half + cell * 0.6, R = flatR + Math.max(cell * 3.5, Math.min(2.4, half * 1.5));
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

const GREY = new Set(['industrial', 'warehouse', 'commercial', 'retail', 'supermarket', 'office', 'hangar', 'garage', 'garages', 'parking', 'church', 'chapel', 'cathedral', 'train_station', 'service']);
const PITCHED = new Set(['gabled', 'gambrel', 'half-hipped', 'saltbox', 'hipped', 'pyramidal', 'mansard']);

/**
 * @param M initialised manifold-3d module (after setup())
 * @param input { bbox:{w,s,e,n}, shape?:[[lon,lat],...], dem:{nx,ny,data}, elements:[...], params }
 *   dem.data is elevation in metres, row 0 = south edge, covering bbox exactly.
 * @param progress (key) => void
 */
/** A light drawing of the place, for the card people look at while the model is made. Coordinates over the width, centre 0. */
function sketchOf(feats, dem, W, H, s, P) {
  const q = (p) => [Math.round(p[0] / W * 1e4) / 1e4, Math.round(p[1] / W * 1e4) / 1e4], box = (r) => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const p of r) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); } return [a, b, c, d]; };
  const seen = (r) => { const b = box(r); return b[1] > -W / 2 && b[0] < W / 2 && b[3] > -H / 2 && b[2] < H / 2; };
  const size = (r) => { const b = box(r); return (b[1] - b[0]) * (b[3] - b[2]); };
  const rings = (list, n, tol) => list.map((f) => ({ r: f.rings.filter((x) => x.length > 2), k: f.kind || 0, a: size(f.rings[0]) })).filter((f) => f.r.length && seen(f.r[0])).sort((a, b) => b.a - a.a).slice(0, n).map((f) => ({ k: f.k, r: f.r.slice(0, 12).map((x) => simplifyLine(x.length > 700 ? x.filter((_, i) => i % Math.ceil(x.length / 700) === 0) : x, tol).map(q)) }));
  const roads = feats.roads.filter((f) => seen(f.line)).map((f) => ({ f, l: lineLength(f.line) * (1 + f.rank) })).sort((a, b) => b.l - a.l).slice(0, 320).map(({ f }) => ({ w: Math.max(0.004, f.width * s / W), l: simplifyLine(f.line, W / 350).map(q) }));
  const buildings = feats.buildings.filter((b) => seen(b.rings[0])).map((b) => ({ b, a: size(b.rings[0]) })).sort((x, y) => y.a - x.a).slice(0, 520).map(({ b, a }) => { const i = buildingInfo(b, P.levelHeightM, false, a / (s * s)); return { h: i.h * s / W, c: i.wall, r: simplifyLine(b.rings[0], W / 400).map(q) }; });
  const all = feats.trees.concat(feats.seenTrees || []), trees = all.filter((_, i) => i % Math.max(1, Math.ceil(all.length / 260)) === 0).map((t) => q(t.p)), n = 28, z = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z.push(dem(i / (n - 1), j / (n - 1)));
  const lo = Math.min(...z), named = (l) => { const f = l.filter((x) => x.name && seen(x.rings[0])).sort((x, y) => size(y.rings[0]) - size(x.rings[0]))[0]; return f ? f.name : ''; };
  return { ratio: H / W, drop: Math.round(Math.max(...z) - lo), n, z: z.map((v) => (v - lo) * s * P.zExag / W), water: rings(feats.lakes, 30, W / 500), rivers: feats.riverLines.slice(0, 60).map((f) => simplifyLine(f.line, W / 350).map(q)), green: rings(feats.green, 90, W / 300), roads, buildings, trees, sea: feats.coast.length > 0,
    ferries: feats.ferries.slice(0, 40).map((f) => simplifyLine(f.line, W / 300).map(q)), rails: feats.rails.filter((f) => seen(f.line)).slice(0, 80).map((f) => simplifyLine(f.line, W / 350).map(q)),
    name: { water: named(feats.lakes), green: named(feats.green) }, count: { buildings: feats.buildings.length, trees: all.length, roads: feats.roads.length, rails: feats.rails.length } };
}
/** The small things of a street and a park, for the living view to make in its own way: where they are, nothing more. */
const elevOf = (dem) => (u, v) => dem.data[Math.min(dem.ny - 1, Math.round(v * (dem.ny - 1))) * dem.nx + Math.min(dem.nx - 1, Math.round(u * (dem.nx - 1)))] || 0;

export function buildModel(M, input, progress = () => {}) {
  const P = JSON.parse(JSON.stringify(DEFAULTS));
  mergeParams(P, input.params || {});
  const warnings = [];
  const proj = makeProjection(input.bbox);
  const s = P.widthMm / proj.widthM;              // mm per metre
  const W = P.widthMm, H = proj.heightM * s;
  const toXY = (lon, lat) => { const m = proj.toM(lon, lat); return [m[0] * s, m[1] * s]; };
  const L = P.layers;
  const sorts = {};     // roofs, walls: the kinds found, each with the colour it would like
  const on = (id) => L[id] && L[id].on;
  const fine = fineness(P.printer, P.nozzle), resin = fine < 0.75;
  P.minFeatureMm *= fine < 1 ? Math.max(0.4, fine * 0.8) : fine;
  P.minRoadMm *= fine;
  const lod = detailFor(s, fine, P.detail);
  if (!P.small) lod.vehicles = lod.boats = false;      // cars and moored boats are too small for a model of a town: only when asked for by name
  let levelled = false;
  const pick = (id, ideal) => nearestColor(L[id].colors, ideal);
  // The steps between layers are set for a street seen close. Further away the same step would be a trench or a cliff:
  // it shrinks with the scale, down to what a layer of the print can still show.
  const near = P.mono ? 1 : Math.min(1, s / 0.3), least = resin ? 0.05 : 0.08;
  const stepOf = (v) => (v === 0 ? 0 : Math.sign(v) * Math.min(Math.abs(v), Math.max(Math.abs(v) * near, least)));
  for (const q of Object.values(L)) if (q.raise !== undefined) q.raise = stepOf(q.raise);

  // ---- terrain ---------------------------------------------------------------
  progress('terrain');
  const { nx, ny } = input.dem;
  const elev = Float32Array.from(input.dem.data);
  const feats = parseOsm(input.elements || [], toXY);
  // the aerial photo: lawns and trees join what the map knows; roofs are looked up one by one below
  const photo = P.photo && input.aerial && input.aerial.rgb ? input.aerial : null;
  const toPx = photo ? (p) => [(p[0] + W / 2) / W * photo.nx, (p[1] + H / 2) / H * photo.ny] : null;
  if (photo) {
    const soft = coarser(photo, proj.widthM / photo.nx, 0.5);      // leaves need no finer pixels
    const back2 = (p) => [p[0] / soft.nx * W - W / 2, p[1] / soft.ny * H - H / 2];
    const seen = vegetation(soft, proj.widthM / soft.nx, Math.max(40, 6 * fine / (s * s)), Math.max(0.5, 0.2 / s));
    if (seen.lawns.length) feats.green.push({ rings: seen.lawns.map((r) => r.map(back2)), kind: 0, trees: false, id: 1, photo: true });
    if (!lod.trees && seen.canopy.length) feats.green.push({ rings: seen.canopy.map((r) => r.map(back2)), kind: 1, trees: false, id: 2, photo: true });
    feats.seenTrees = seen.trees.map((t) => ({ p: back2(t.p), r: t.r }));
  }
  if (input.sketch) progress('sketch', sketchOf(feats, elevOf(input.dem), W, H, s, P));
  {
    // on level land the survey's hills are roofs: the ground under the houses comes from the open land around them
    const dn = input.dem.nx, dm = input.dem.ny, built = new Uint8Array(dn * dm);
    for (const b of feats.buildings.concat(feats.parts)) paintRings(built, dn, dm, -W / 2, -H / 2, W, H, [b.rings[0]]);
    levelled = groundUnderHouses(elev, dn, dm, built, W / (dn - 1) / s) >= 0;
  }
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
  const snap = (z) => Math.round(z * 4096) / 4096;

  // ---- the streets as they are used: lanes, rows of parked cars, bays -----------
  const mpp = photo ? proj.widthM / photo.nx : 1;
  const ringArea = (r) => Math.abs(r.reduce((t, p, i) => { const q = r[(i + 1) % r.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  // the photo sees tall roofs a few metres away from their footprint: find out which way, and how much
  const lean = photo ? leanOf(photo, feats.buildings.map((b) => ({ ring: b.rings[0].map(toPx), h: buildingInfo(b, P.levelHeightM, false, ringArea(b.rings[0]) / (s * s)).h })), mpp) : [0, 0];
  const looks = new Map();
  const lookOf = (b) => {
    if (!photo) return null;
    if (!looks.has(b.id)) { const h = buildingInfo(b, P.levelHeightM, false, ringArea(b.rings[0]) / (s * s)).h; looks.set(b.id, roofLook(photo, b.rings[0], (p) => { const q = toPx(p); return [q[0] + lean[0] * h, q[1] + lean[1] * h]; }, b.rings.slice(1))); }
    return looks.get(b.id);
  };
  let tones = null;
  if (photo) {
    const onRoad = feats.roads.filter((q) => q.rank > 0 || q.kerb).flatMap((q) => q.line.slice(1).flatMap((p, i) => [0.2, 0.5, 0.8].map((t) => toPx([q.line[i][0] + (p[0] - q.line[i][0]) * t, q.line[i][1] + (p[1] - q.line[i][1]) * t]))));
    const onWater = [], wet = feats.lakes.filter((f) => !f.basin);
    if (wet.length) for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++) {
      const p = [(i + 0.5) / 40 * W - W / 2, (j + 0.5) / 40 * H - H / 2]; let odd = false;
      for (const f of wet) for (const ring of f.rings) for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) if ((ring[a][1] > p[1]) !== (ring[b][1] > p[1]) && p[0] < (ring[b][0] - ring[a][0]) * (p[1] - ring[a][1]) / (ring[b][1] - ring[a][1]) + ring[a][0]) odd = !odd;
      if (odd) onWater.push(toPx(p));
    }
    tones = placeTones(photo, [], onRoad, onWater);
  }
  let seenCars = [], streets = null;
  const parked = [];
  if (photo && mpp <= 0.42) {
      const { nx: pw, ny: ph } = photo, where = new Uint8Array(pw * ph), way = new Float32Array(pw * ph), near = new Float32Array(pw * ph).fill(1e9), k = photo.nx / W;
      for (const r of feats.roads) {
        const reach = (r.width / 2 + 8) * s * k, pl = r.line.map(toPx);
        for (let i = 0; i + 1 < pl.length; i++) {
          const a = pl[i], b = pl[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, ang = Math.atan2(dy, dx);
          for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1]) - reach)); y <= Math.min(ph - 1, Math.max(a[1], b[1]) + reach); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0]) - reach)); x <= Math.min(pw - 1, Math.max(a[0], b[0]) + reach); x++) {
            const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)), d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) - r.width / 2 * s * k, q = y * pw + x;
            if (d < 8 * s * k && d < near[q]) { near[q] = d; way[q] = ang; where[q] = 1; }
          }
        }
      }
      const fillRing = (ring, fn) => {
        let y0 = Infinity, y1 = -Infinity; for (const p of ring) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
        for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(ph - 1, y1); y++) {
          const xs = []; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
          xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i])); x <= Math.min(pw - 1, xs[i + 1]); x++) fn(y * pw + x);
        }
      };
      for (const lot of feats.parkings) { const box = orientedBox(lot.rings[0]); if (box) fillRing(lot.rings[0].map(toPx), (q) => { where[q] = 1; way[q] = Math.atan2(box.u[1], box.u[0]); }); }
      for (const b of feats.buildings) {                 // neither on roofs nor on the walls the photo sees
        const h = buildingInfo(b, P.levelHeightM, false).h;
        for (const t of [0, 0.33, 0.66, 1]) fillRing(b.rings[0].map((p) => { const q = toPx(p); return [q[0] + lean[0] * h * t, q[1] + lean[1] * h * t]; }), (q) => { where[q] = 0; });
      }
      for (const c of feats.crossings) {                  // zebra stripes are car-sized too
        const [cx, cy] = toPx(c.p), R = 11 / mpp, ci = Math.round(cy) * pw + Math.round(cx);
        if (cx < 0 || cy < 0 || cx >= pw || cy >= ph) continue;
        const ca = Math.cos(way[ci]), sa = Math.sin(way[ci]);
        for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(ph - 1, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(pw - 1, cx + R); x++) if (Math.abs((x - cx) * ca + (y - cy) * sa) < 3.6 / mpp) where[y * pw + x] = 0;
      }
      seenCars = findCars(photo, mpp, where, (x, y) => way[y * pw + x]).map((c) => ({ p: [c.p[0] * mpp - proj.widthM / 2, c.p[1] * mpp - proj.heightM / 2], ang: c.ang, color: c.color, score: c.score }));
    }
  if (on('roads') && lod.vehicles && feats.roads.length < 1500 && (seenCars.length || photo || feats.roads.some((r) => r.park && (r.park.left || r.park.right)))) {
    const M1 = (p) => [p[0] / s, p[1] / s], Q = (p) => [p[0] * s, p[1] * s];
    const walls = feats.buildings.map((b) => { const r = b.rings[0].map(M1), xs = r.map((p) => p[0]), ys = r.map((p) => p[1]); return { r, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; });
    const inRing = (r, p) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
    const solid = (p) => walls.some((w) => p[0] >= w.x0 && p[0] <= w.x1 && p[1] >= w.y0 && p[1] <= w.y1 && inRing(w.r, p));
    // cars in a car park take one of its places
    for (const lot of feats.parkings) {
      const box = orientedBox(lot.rings[0].map(M1)); if (!box) continue;
      const ring = lot.rings[0].map(M1), free = lotBays(box);
      seenCars = seenCars.filter((c) => {
        if (!inRing(ring, c.p)) return true;
        let best = -1, gap = 3.2; free.forEach((q, i) => { const d = Math.hypot(q.c[0] - c.p[0], q.c[1] - c.p[1]); if (d < gap) { gap = d; best = i; } });
        if (best >= 0) { const q = free.splice(best, 1)[0]; if (inRing(ring, q.c)) parked.push({ p: Q(q.c), ang: q.ang, h: 0, kind: 'car', seen: true, color: c.color }); }
        return false;
      });
    }
    const mid = (input.bbox.s + input.bbox.n) / 2, east = (input.bbox.w + input.bbox.e) / 2, within = (a, b, c, d) => east > a && east < c && mid > b && mid < d;
    const leftHand = within(-11, 49.8, 1.9, 61) || within(129, 30, 146, 46) || within(110, -48, 180, -9) || within(68, 6, 92.5, 30) || within(16, -35, 41, -8) || within(95, -9, 119, 20.5) || within(32.2, 34.5, 34.7, 35.8) || within(14.1, 35.7, 14.6, 36.1);
    streets = planStreets({
      roads: feats.roads.map((r, i) => ({ ...r, id: i, line: r.line.map(M1) })), cars: seenCars, leftHand, solid, crossings: feats.crossings.map((c) => M1(c.p)),
      trees: feats.trees.concat(feats.seenTrees || []).map((t) => ({ p: M1(t.p) })),
      paved: photo && mpp <= 0.42 ? (r, m, side) => pavedWidth(photo, mpp, (p) => toPx(Q(p)), m, side, solid) : () => null,
    });
    feats.roads.forEach((r, i) => { r.width = streets.widths.get(i); });
    for (const b of streets.bays) {
      feats.roads[b.road].lined = true;
      b.ring = b.ring.map(Q); b.c = Q(b.c);
      if (b.planter) { feats.green.push({ rings: [b.ring], kind: 0, trees: false, id: 3 }); feats.trees.push({ p: b.c, id: b.k * 7 + b.road, size: 2.3 }); }
      else if (b.car) parked.push({ p: b.c, ang: b.ang, h: 0, kind: 'car', seen: true, color: b.car.color });
      else if (P.traffic && hash(b.k * 131 + b.road * 17) < 0.6) parked.push({ p: b.c, ang: b.ang, h: hash(b.k * 17 + b.road), kind: 'car', seen: true });
    }
    for (const r of feats.roads) if (photo && !r.oneway && r.width >= 6 && r.kerb) r.lined = true;      // two lanes: a line between them
    for (const c of streets.driving) parked.push({ p: Q(c.p), ang: c.ang, h: 0, kind: 'car', seen: true, color: c.color });
    streets.bays = streets.bays.filter((b) => !b.planter);
  }

  // Lines are smoothed once, here, and used everywhere after.
  const minRoad = s < 0.05 ? Math.min(P.minRoadMm, 0.6) : P.minRoadMm;
  const prep = (f, w) => {
    if (!w) return null;
    let line = simplifyLine(f.line, 0.02);
    if (line.length > 2) line = simplifyLine(smoothLine(line, 2), 0.012);
    // at small scales a stub between two tunnels is only a blot
    if (line.length < 2 || (s < 0.05 && lineLength(line) < 4 * w)) return null;
    return { ...f, raw: f.line, line, w };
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
  const xsOf = (rings) => M.CrossSection.evenOdd(rings);
  // ---- still water ------------------------------------------------------------
  // Every lake is given its level here, and the ground under it is evened out just above
  // that level. Piers and embankments that follow the ground then lie low over the water,
  // however roughly the elevation data draws the shore.
  const deck = Math.max(resin ? 0.08 : 0.12, Math.min(1, 0.9 * s));
  for (const f of feats.lakes) {
    const shore = [];
    for (const ring of f.rings) for (const p of ring) {
      if (p[0] >= rect.xmin && p[0] <= rect.xmax && p[1] >= rect.ymin && p[1] <= rect.ymax) shore.push(grid.at(p[0], p[1]));
    }
    if (!shore.length) { const p = f.rings[0][0]; shore.push(grid.at(Math.max(rect.xmin, Math.min(rect.xmax, p[0])), Math.max(rect.ymin, Math.min(rect.ymax, p[1])))); }
    // The surface sits at the low end of its shore: water never stands above the bank.
    f.level = Math.max(quantile(shore, 0.1) + L.water.raise, P.waterDepthMm + 0.6);
  }
  const seaLevel = Math.max(P.baseMm + (0 - eMin) * s * relief + L.sea.raise, P.waterDepthMm + 0.6);
  let seaRaw = null;
  if (on('sea') && hasCoast) {
    const chains = stitch(feats.coast, true);
    const lines = chains.rings.concat(chains.open).map((g) => g.map((p) => toXY(p.lon, p.lat)));
    const { sea, islands } = seaPolygons(lines, rect);
    if (sea.length) {
      seaRaw = M.CrossSection.nonZero(sea.map((r) => (signedArea(r) < 0 ? r.slice().reverse() : r)));
      if (islands.length) seaRaw = seaRaw.subtract(M.CrossSection.nonZero(islands));
    }
  }
  {
    const beds = on('water') ? feats.lakes.filter((f) => !f.basin).map((f) => ({ xs: xsOf(f.rings), level: f.level })) : [];
    if (seaRaw) beds.push({ xs: seaRaw, level: seaLevel });
    for (const { xs, level } of beds) {
      if (xs.isEmpty() || xs.area() < 6) continue;
      const bb = xs.bounds(), R = Math.max(2, Math.min(10, Math.round(14 * s / Math.min(grid.dx, grid.dy))));
      const i0 = Math.max(0, Math.floor((bb.min[0] - grid.x0) / grid.dx) - R), i1 = Math.min(nx - 1, Math.ceil((bb.max[0] - grid.x0) / grid.dx) + R);
      const j0 = Math.max(0, Math.floor((bb.min[1] - grid.y0) / grid.dy) - R), j1 = Math.min(ny - 1, Math.ceil((bb.max[1] - grid.y0) / grid.dy) + R);
      if (i1 <= i0 || j1 <= j0) continue;
      const w = i1 - i0 + 1, h = j1 - j0 + 1, pts = [];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) pts.push([grid.x0 + i * grid.dx, grid.y0 + j * grid.dy]);
      const wet = xs.windingNumber(pts).map((v) => v !== 0);
      // distance from the water, in cells (two sweeps are close enough)
      const d = Float32Array.from(wet, (v) => (v ? 0 : 1e6));
      const relax = (k, q, c) => { if (d[q] + c < d[k]) d[k] = d[q] + c; };
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; if (i) relax(k, k - 1, 1); if (j) { relax(k, k - w, 1); if (i) relax(k, k - w - 1, 1.414); if (i < w - 1) relax(k, k - w + 1, 1.414); } }
      for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) { const k = j * w + i; if (i < w - 1) relax(k, k + 1, 1); if (j < h - 1) { relax(k, k + w, 1); if (i) relax(k, k + w - 1, 1.414); if (i < w - 1) relax(k, k + w + 1, 1.414); } }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const t = Math.max(0, d[j * w + i] - 1.6) / (R + 1);      // the first cells of the bank are level too, or the shore turns out like a saw
        if (t >= 1) continue;
        const g = (j + j0) * nx + i + i0, m = t * t * (3 - 2 * t);
        grid.z[g] = level + deck + (grid.z[g] - level - deck) * m;
      }
    }
  }
  // Simplified once, before any boolean, so that every layer is cut from the same surface.
  let T0 = gridSolid(M, grid);
  if (shaped) T0 = T0.intersect(prism(frame, -1, zSky));
  T0 = bake(T0.simplify(0.01));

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
  const tidy = (xs, r = 0.18 * fine) => (xs ? xs.offset(-r, 'Miter').offset(r, 'Miter') : null);
  const inside = (xs, pts) => (xs && pts.length ? xs.windingNumber(pts).map((w) => w !== 0) : pts.map(() => false));

  // ---- 2D footprints, highest priority first ---------------------------------
  progress('footprints');
  let bXS = null;                                  // everything buildings stand on
  const buildings = [];
  let tooSmall = 0;                                // footprints no printer of this kind can make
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
        if (isMonument(b.tags)) for (const p of mine) p.plain = true;
        if (isCastle(b.tags)) for (const p of mine) p.castle = true;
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
    const r = P.minFeatureMm / 2, solid = [], thin = [], tiny = [];
    const every = outlines.concat(parts);
    // A building the edge of the model cuts through keeps the part inside, unless that part is
    // only a slice: a lone strip of wall standing at the edge is worse than no building.
    const corners = [], owner = [];
    every.forEach((b, i) => { for (const ring of b.rings) for (const p of ring) { corners.push(p); owner.push(i); } });
    const outside = new Set();
    inside(inner, corners).forEach((v, k) => { if (!v) outside.add(owner[k]); });
    for (let bi = 0; bi < every.length; bi++) {
      const b = every[bi];
      let xs = xsOf(b.rings);
      let a = xs.area();
      if (!(a > 0.02)) continue;
      if (outside.has(bi)) {
        const cut = xs.intersect(inner), ac = cut.area();
        if (!(ac > 0.02)) continue;
        if (ac < a * 0.999) {
          const deep = Math.max(1.2, 3 * s);
          if (ac < a * 0.4 || cut.offset(-deep / 2, 'Miter').isEmpty()) continue;
          const rings = cut.toPolygons().sort((p, q) => Math.abs(signedArea(q)) - Math.abs(signedArea(p)));
          b.rings = rings; b.cut = true;
          xs = cut; a = ac;
        }
      }
      if (b.tags.name) names.push({ name: b.tags.name, ring: b.rings[0], kind: 'building' });
      b.xs = xs;
      const core = xs.offset(-r, 'Miter').offset(r, 'Miter');
      if (!core.isEmpty() && core.area() > a * 0.6) { solid.push(b); buildings.push(b); continue; }
      const bb = xs.bounds();
      if (a >= 0.5 && Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]) >= 2.5) {
        b.xs = xs.offset(0.28, 'Miter');
        thin.push(b); buildings.push(b);
      } else if (s < 0.14 && a > 0) tiny.push(b); else tooSmall++;
    }
    const polys = [];
    for (const b of solid) for (const p of b.xs.toPolygons()) polys.push(p);
    let all = polys.length ? M.CrossSection.nonZero(polys) : null;
    if (all) all = all.offset(-r, 'Miter').offset(r, 'Miter').intersect(all);
    for (const b of thin) all = join(all, b.xs);
    if (tiny.length) {
      // houses too small to print one by one stand together as blocks, as on any small-scale model
      const c = 0.32 * fine, ps = []; for (const b of tiny) for (const p of b.xs.toPolygons()) ps.push(p);
      let mass = M.CrossSection.nonZero(ps).offset(c, 'Miter').offset(-c * 0.75, 'Miter');
      if (all) mass = mass.subtract(all.offset(0.15 * fine, 'Miter'));
      mass = clip(mass.offset(-r * 0.7, 'Miter').offset(r * 0.7, 'Miter'));
      const mids = tiny.map((b) => centroid(b.rings[0])), used = new Set();
      if (!empty(mass)) for (const piece of mass.decompose()) {
        if (piece.area() < 1.1 * fine * fine) continue;
        const rings = piece.toPolygons().sort((p, q) => Math.abs(signedArea(q)) - Math.abs(signedArea(p))), hold = inside(piece.offset(c, 'Miter'), mids);
        let h = 0, w = 0, top = null; tiny.forEach((b, i) => { if (!hold[i] || used.has(i)) return; used.add(i); const a = b.xs.area(), v = buildingInfo(b, P.levelHeightM, false, a / (s * s)).h; h += v * a; w += a; if (!top || a > top.xs.area()) top = b; });
        if (!w) continue;
        const b = { rings, xs: piece, id: top.id, block: true, tags: { building: 'yes', height: String(Math.max(h / w, 0.42 * Math.sqrt(fine) / (s * P.buildingScale))), 'roof:shape': 'flat' } };
        buildings.push(b); all = join(all, piece);
      }
      tooSmall += tiny.length - used.size;
    }
    bXS = clip(all);
    if (empty(bXS)) { bXS = null; if (feats.buildings.length) warnings.push('buildingsTooSmall'); }
  }

  // tracks: two rails where they fit, otherwise one line; railways also get their ballast
  let railXS = null, bedXS = null, tramRailXS = null;
  if (rails.length) {
    const gauge = Math.max(1.435 * s, 1.0 * fine), rw = Math.max(0.12 * s, 0.42 * fine);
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
  const tramBed = tramRailXS && !empty(tramRailXS) ? strokeAll(rails.filter((f) => f.kind === 'tram'), () => (lod.twoRails ? Math.max(1.435 * s, 1.0 * fine) + Math.max(1.5 * s, 0.9 * fine) : 1.1)) : null;

  let roadXS = null, bayXS = null;
  if (on('roads')) {
    const areas = feats.roadAreas.concat(s >= 0.12 ? feats.parkings : []);
    bayXS = streets && streets.bays.length ? M.CrossSection.union(streets.bays.map((b) => M.CrossSection.evenOdd([b.ring]))).offset(0.04, 'Miter') : null;
    roadXS = join(join(strokeAll(roads, (f) => f.w), unionAreas(areas)), bayXS);
    // a tramway off the street lies in its own paved strip, not on the grass
    if (tramBed) roadXS = join(roadXS, tramBed);
    if (roadXS) {
      // scraps of ground caught between two carriageways are asphalt, not islands
      const small = Math.max(50 * s * s, 2.5), rings = roadXS.toPolygons(), area = (q) => q.reduce((t, p, i) => { const n = q[(i + 1) % q.length]; return t + p[0] * n[1] - n[0] * p[1]; }, 0) / 2;
      const kept = rings.filter((q) => { const a = area(q); return a > 0 || -a > small; });
      if (kept.length < rings.length) roadXS = M.CrossSection.evenOdd(kept);
    }
    if (roadXS) {
      // close the notches where two streets meet: junctions get rounded kerbs
      const fill = Math.min(0.5, Math.max(0.15, 1.2 * s));
      roadXS = minus(clip(roadXS.offset(fill, 'Round').offset(-fill, 'Round')), bXS, tracksXS);
    }
  }

  // centre lines, lane lines, stop lines and zebra crossings, flush with the asphalt
  let markXS = null;
  const roadFull = roadXS;
  if (on('markings') && lod.markings && roadXS) {
    const lw = Math.max(0.15 * s, 0.42 * fine);
    const marks = roadMarkings({ roads, crossings: feats.crossings, s, lw, edges: lod.edgeLines });
    let xs = marks.lines.length ? M.CrossSection.nonZero(marks.lines) : null;
    if (xs && marks.clear.length) xs = xs.subtract(M.CrossSection.nonZero(marks.clear));
    if (xs && roads.length < 600) {
      // where two streets run into each other the lines of both would cross: leave plain asphalt
      let seen = null, twice = null;
      const joints = new Map(), jk = (p) => Math.round(p[0] * 25) + ':' + Math.round(p[1] * 25);
      for (const q of roads) for (const p of [q.raw[0], q.raw[q.raw.length - 1]]) { const k = jk(p); if (!joints.has(k)) joints.set(k, { p, n: 0, w: 0 }); const o = joints.get(k); o.n++; o.w = Math.max(o.w, q.w); }
      for (const q of roads) { const one = strokeAll([q], (f) => f.w * 0.96); if (!one) continue; if (seen) twice = join(twice, seen.intersect(one)); seen = join(seen, one); }
      // one street mapped in two pieces overlaps itself at the joint: that is no crossing
      const ends = [...joints.values()].filter((o) => o.n === 2).map((o) => M.CrossSection.circle(o.w * 0.75, 20).translate(o.p[0], o.p[1]));
      if (twice && ends.length) twice = twice.subtract(M.CrossSection.union(ends));
      if (twice && !twice.isEmpty()) xs = xs.subtract(twice.offset(lw * 0.5, 'Round'));
    }
    for (const lot of s >= 0.12 ? feats.parkings : []) { const box = orientedBox(lot.rings[0]); if (box) marks.blocks.push(...parkingBays(box, s, lw)); }
    // the bays along the street: a line on either side of every place
    if (streets) {
      const bays = new Set(streets.bays.map((b) => b.road + ':' + b.k + ':' + b.kind + ':' + (b.side || 0))), stroke = (a, b) => { const q = []; strokePolys([a, b], lw / 2, q); marks.blocks.push(...q); };
      for (const b of streets.bays) {
        const [p, q, r, t] = b.ring; if (Math.hypot(q[0] - p[0], q[1] - p[1]) < lw * 3.2 || Math.hypot(t[0] - p[0], t[1] - p[1]) < lw * 3.4) continue;
        stroke(p, t); if (!bays.has(b.road + ':' + (b.k + 1) + ':' + b.kind + ':' + (b.side || 0))) stroke(q, r);
        if (b.kind === 'parallel') stroke(p, q);
      }
    }
    if (marks.blocks.length) xs = join(xs, M.CrossSection.nonZero(marks.blocks));
    if (xs) {
      markXS = xs.intersect(roadXS.offset(-Math.max(0.2 * fine, 0.12), 'Miter'));
      // a dash cut short by a kerb or a junction is a crumb: drop what is smaller than a proper dash
      const keep = markXS.decompose().filter((c) => c.area() >= lw * lw * 3);
      markXS = keep.length ? M.CrossSection.nonZero(keep.flatMap((c) => c.toPolygons())) : null;
      if (empty(markXS)) markXS = null;
    }
  }
  // With the same colour as the road (one filament, or a model to paint) the markings are engraved instead.
  const engrave = !!markXS && (P.engrave ?? L.markings.colors[0].toLowerCase() === L.roads.colors[0].toLowerCase());
  if (markXS && !engrave) roadXS = roadXS.subtract(markXS);

  let pathXS = null;
  if (on('paths')) {
    let kerbs = null;
    if (lod.kerbs) {
      const kerbRoads = strokeAll(roads.filter((f) => f.kerb), (f) => f.w);
      if (kerbRoads) {
        kerbs = join(kerbRoads, bayXS).offset(Math.max(2.2 * s, 0.5), 'Round');
        // in a street of houses the pavement runs from the kerb to the walls: no strip of bare ground is left between them
        if (bXS && !empty(bXS)) {
          const reach = Math.max(7 * s, 1.1), fronts = kerbRoads.offset(reach, 'Round').intersect(bXS.offset(reach, 'Miter', 2)), lawns = unionAreas(feats.green.filter((f) => !f.photo));
          kerbs = join(kerbs, lawns ? fronts.subtract(lawns) : fronts);
        }
      }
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

  // fences, walls and hedges run between everything else; a gate is a gap with a lower leaf between two posts
  const barrierXS = [null, null, null]; let gateXS = null, barrierAll = null;
  if (on('barriers') && lod.barriers && feats.barriers.length) {
    const wide = [Math.max(0.08 * s, 0.45 * fine), Math.max(0.25 * s, 0.6 * fine), Math.max(0.9 * s, 0.9 * fine)];
    const dot = (p, r) => M.CrossSection.square([2 * r, 2 * r], true).translate(p[0], p[1]);
    const gaps = [], posts = [];
    for (const g of feats.gates) {
      const r = Math.max((g.wide ? 1.9 : 0.8) * s, 0.9 * fine);
      gaps.push(M.CrossSection.circle(r, 16).translate(g.p[0], g.p[1]));
    }
    const holes = gaps.length ? M.CrossSection.union(gaps) : null;
    for (const kind of [1, 0, 2]) {
      const list = feats.barriers.filter((f) => f.kind === kind);
      if (!list.length) continue;
      let xs = strokeAll(list.map((f) => ({ line: simplifyLine(f.line, 0.02) })), () => wide[kind]);
      if (kind === 0) for (const f of list) {                    // posts, every couple of metres
        const gap = Math.max(2.5 * s, 2.2 * fine); let carry = 0;
        for (let i = 0; i + 1 < f.line.length && posts.length < 4000; i++) {
          const a = f.line[i], b = f.line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (; carry < l; carry += gap) posts.push(dot([a[0] + (b[0] - a[0]) * carry / l, a[1] + (b[1] - a[1]) * carry / l], wide[0] * 0.8));
          carry -= l;
        }
      }
      if (kind === 0 && posts.length) xs = join(xs, M.CrossSection.union(posts));
      xs = minus(clip(xs), bXS, tracksXS, roadXS, markXS, barrierAll);
      if (empty(xs)) continue;
      if (holes) {
        const leaf = kind < 2 ? xs.intersect(holes) : null;
        if (!empty(leaf)) gateXS = join(gateXS, leaf);
        xs = xs.subtract(holes);
      }
      barrierXS[kind] = xs; barrierAll = join(join(barrierAll, xs), gateXS);
    }
    if (pathXS && barrierAll) pathXS = pathXS.subtract(barrierAll);
  }

  let seaXS = null;
  if (seaRaw) seaXS = minus(clip(seaRaw), bXS, tracksXS, roadXS, markXS, pathXS);

  const lakes = [];
  let lakeXS = null;
  if (on('water')) {
    const lakeFeats = feats.lakes.slice();
    // a fountain mapped as a point becomes a small round basin
    if (s >= 0.2) for (const f of feats.fountains) {
      const rr = 2.6 * s, ring = [];
      for (let k = 0; k < 16; k++) ring.push([f.p[0] + Math.cos(k / 16 * 2 * Math.PI) * rr, f.p[1] + Math.sin(k / 16 * 2 * Math.PI) * rr]);
      lakeFeats.push({ rings: [ring], basin: true, name: f.name, level: Math.max(grid.at(f.p[0], f.p[1]) + L.water.raise, P.waterDepthMm + 0.6) });
    }
    for (const f of lakeFeats) {
      if (f.name) names.push({ name: f.name, ring: f.rings[0], kind: 'water' });
      const xs = minus(clip(xsOf(f.rings)), bXS, tracksXS, roadXS, markXS, f.basin ? null : pathXS, seaXS);
      if (empty(xs)) continue;
      const level = f.level;
      lakes.push({ xs, level, still: !!f.basin });
      lakeXS = join(lakeXS, xs);
    }
    if (pathXS && lakeXS) pathXS = pathXS.subtract(lakeXS);
  }

  let riverXS = null;
  if (on('rivers')) {
    const lines = feats.riverLines.map((f) => prep(f, printWidth(f.width, f.rank, s, minRoad))).filter(Boolean);
    riverXS = minus(clip(join(strokeAll(lines, (f) => f.w), unionAreas(feats.riverAreas))), bXS, tracksXS, roadXS, markXS, pathXS, seaXS, lakeXS);
  }

  // far away, lawns and woods are drawn as calm patches: no holes, no crumbs
  const calm = (xs) => {
    if (!xs || s >= 0.14) return xs;
    const c = 0.22 * fine, least2 = 2.2 * fine; xs = xs.offset(c, 'Round').offset(-2 * c, 'Round').offset(c, 'Round').simplify(0.03);
    const keep2 = xs.toPolygons().filter((q) => Math.abs(signedArea(q)) > least2);
    return keep2.length ? M.CrossSection.evenOdd(keep2) : null;
  };
  const taken = [bXS, tracksXS, roadXS, markXS, pathXS, barrierAll, seaXS, lakeXS, riverXS];
  const greenXS = [];
  let greenAll = null;
  if (on('green')) {
    const n = L.green.colors.length;
    // woods first: where a park and a wood overlap, the wood wins
    for (const kind of [1, 0]) {
      const k = Math.min(kind, n - 1);
      for (const f of feats.green) if (f.kind === kind && f.name) names.push({ name: f.name, ring: f.rings[0], kind: 'green' });
      const xs = tidy(minus(clip(calm(unionAreas(feats.green.filter((f) => f.kind === kind)))), ...taken, greenAll), (s < 0.14 ? 0.24 : 0.18) * fine);
      if (empty(xs)) continue;
      greenXS[k] = join(greenXS[k], xs);
      greenAll = join(greenAll, xs);
    }
  }
  // Without buildings, built-up land is shown as a patch: that is how a town reads from far away.
  let urbanXS = null;
  if (on('urban') && !bXS && feats.urban.length) urbanXS = tidy(minus(clip(unionAreas(feats.urban)), ...taken, greenAll), 0.25);

  // ---- 3D --------------------------------------------------------------------
  const solids = {}, stats0 = {};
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
  /** A block whose top is a low swell, never higher than 50 mm: crests touch the still-water level. */
  let swellBlock = null;
  const swell = () => {
    if (swellBlock) return swellBlock;
    const n = Math.min(320, Math.ceil(W / 0.65)), m = Math.min(320, Math.ceil(H / 0.65)), z = new Float32Array(n * m);
    const amp = Math.min(0.2, P.waterDepthMm / 3);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const x = -W / 2 + i * W / (n - 1), y = -H / 2 + j * H / (m - 1);
      const v = Math.sin(x * 1.1 + y * 0.5 + 0.8 * Math.sin(y * 0.23)) * 0.6 + Math.sin(x * 0.45 - y * 1.25 + 0.9 * Math.sin(x * 0.19)) * 0.4;
      z[j * n + i] = 50 - amp * (1 - v);
    }
    swellBlock = gridSolid(M, new HeightGrid(n, m, -W / 2, -H / 2, W / (n - 1), H / (m - 1), z));
    return swellBlock;
  };
  /** Flat water bodies, each at its own level. */
  const flat = (key, bodies) => {
    if (!bodies.length) return;
    const d = P.waterDepthMm;
    const deep = M.Manifold.union(bodies.map((b) => prism(b.xs, 0, b.level - d))).subtract(T0);
    const skin = M.Manifold.union(bodies.map((b) => (P.waves && !b.still && b.xs.area() > 25
      ? prism(b.xs, b.level - d, b.level + 1).intersect(swell().translate(0, 0, b.level - 50)) : prism(b.xs, b.level - d, b.level))));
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
  if (engrave) {
    if (solids['roads#0']) solids['roads#0'] = bake(solids['roads#0'].subtract(prism(markXS, 0, zSky).subtract(T(L.roads.raise - (resin ? 0.15 : 0.25)))));
  } else drape('markings#0', markXS, L.roads.raise);
  drape('paths#0', pathXS, L.paths.raise);
  barrierXS.forEach((xs, kind) => drape('barriers#' + Math.min(kind, L.barriers.colors.length - 1), xs, Math.max([1.6, 1.8, 1.4][kind] * s, 0.8 * fine)));
  drape('barriers#0', gateXS, Math.max(1.2 * s, 0.6 * fine));
  const ballast = L.rails.colors.length > 1 ? 'rails#1' : 'rails#0';
  drape(ballast, bedXS, stepOf(0.2));
  drape('rails#0', railXS, stepOf(0.4));
  drape('rails#0', tramRailXS, L.roads.raise + stepOf(0.2));
  progress('water');
  flat('water#0', lakes);
  if (!empty(seaXS)) {
    flat('sea#0', [{ xs: seaXS, level: seaLevel }]);
  }
  // the ferry routes: dashes laid into the water. Where many boats share a way, one line stands for all
  if (on('ferries') && feats.ferries.length) {
    const lw = Math.max(0.36 * fine, 0.22), dash = Math.max(lw * 3.4, 14 * s), apart2 = lw * 4.5, cells = new Map(), count = { n: 0 }, ck = (x, y) => Math.floor(x / apart2) + ':' + Math.floor(y / apart2), quads = [];
    const free = (p, own) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of cells.get(ck(p[0] + a * apart2, p[1] + b * apart2)) || []) if (q[2] !== own && Math.hypot(q[0] - p[0], q[1] - p[1]) < apart2) return false; return true; };
    feats.ferries.slice().sort((a, b) => lineLength(b.line) - lineLength(a.line)).forEach((f, own) => {
      const m = measureLine(simplifyLine(f.line, 0.05)); if (m.length < dash * 3) return;
      for (let d = dash * 0.5; d + dash < m.length && quads.length < 2500; d += dash * 2) {
        const a = along(m, d), b = along(m, d + dash), c = along(m, d + dash / 2);
        if (Math.abs(c.p[0]) > W / 2 || Math.abs(c.p[1]) > H / 2 || ![a, b, c].every((q) => free(q.p, own))) continue;
        for (const q of [a, b, c]) { const k = ck(q.p[0], q.p[1]); if (!cells.has(k)) cells.set(k, []); cells.get(k).push([q.p[0], q.p[1], own]); }
        const poly = []; strokePolys([a.p, c.p, b.p], lw / 2, poly); quads.push(...poly); count.n++;
      }
    });
    const lanes = quads.length ? M.CrossSection.nonZero(quads) : null, made = [];
    for (const [key, xs, level] of [['water#0', null, 0], ['sea#0', seaXS, seaLevel]]) {
      if (!lanes || !solids[key]) continue;
      for (const body of key === 'sea#0' ? [{ xs, level }] : lakes.filter((q) => !q.still)) {
        const bits = lanes.intersect(body.xs.offset(-lw * 1.5, 'Miter')); if (empty(bits)) continue;
        const inlay = prism(bits, body.level - Math.min(0.5, P.waterDepthMm * 0.6), body.level + (P.mono ? 0.2 : 0));
        solids[key] = bake(solids[key].subtract(prism(bits, body.level - Math.min(0.5, P.waterDepthMm * 0.6), body.level + 1))); made.push(inlay);
      }
    }
    if (made.length) { solids['ferries#0'] = bake(M.Manifold.union(made)); stats0.ferries = count.n; }
  }

  // ---- buildings ---------------------------------------------------------------
  const stats = { ...stats0, levelled, buildings: 0, roofs: 0, trees: 0, vehicles: 0, windows: 0, furniture: 0, boats: 0, looked: 0 };
  const glassIds = new Set();
  let proudAll = null;               // balconies and cornices: on a slope they can reach into a bank beside the wall
  let buildingsAll = null;
  if (bXS) {
    progress('buildings');
    // What the buildings are like comes first, their colours later: walls and roofs are sorted into a few kinds,
    // and a palette is laid over the kinds. Changing colours then never means making the model again.
    for (const b of buildings) {
      const area = b.xs.area() / (s * s), look = lookOf(b), i = b.info = buildingInfo(b, P.levelHeightM, P.guessRoofs && P.roofShapes, area, look);
      b.areaM2 = area; if (look) stats.looked++;
      const tagged = b.tags['roof:colour'] || b.tags['roof:color'];
      i.tone = look && !tagged ? lift(rgbOf(look.color), 0.84) : i.roofColor; i.clay = i.shape !== 'flat' && !tagged && (!look || look.tiled > 0.34);
    }
    // No part hangs in the air: one that starts above the ground with nothing under it reaches down to what does stand there.
    const upper = buildings.filter((b) => b.info.min > 0).sort((p, q) => p.info.min - q.info.min);
    for (const b of upper) {
      const c = centroid(b.rings[0]); let rest = 0;
      for (const o of buildings) { if (o === b || !(o.info.min < b.info.min - 0.2)) continue; const bb = o.xs.bounds(); if (c[0] < bb.min[0] || c[0] > bb.max[0] || c[1] < bb.min[1] || c[1] > bb.max[1] || !inside(o.xs, [c])[0]) continue; rest = Math.max(rest, Math.min(o.info.h, b.info.min)); }
      if (rest < b.info.min - 0.6) { b.info.min = rest > 0.5 ? rest : 0; stats.propped = (stats.propped || 0) + 1; }
    }
    const sorted = (list, of, k) => mainColours(list.map((b) => ({ rgb: rgbOf(of(b.info)), w: Math.max(0.2, b.areaM2 / 150) })), k).map((c) => hexOf(c));
    if (P.mono) sorts.buildings = [{ ideal: L.buildings.colors[0] }];
    else sorts.buildings = sorted(buildings, (i) => i.wall, 6).map((ideal) => ({ ideal }));
    if (P.mono) sorts.roofs = [{ ideal: L.roofs.colors[0] }];
    else sorts.roofs = [...sorted(buildings.filter((b) => b.info.clay), (i) => i.tone, 3).map((tone) => ({ tone, ideal: '#ae6148', clay: true })), ...sorted(buildings.filter((b) => !b.info.clay), (i) => i.tone, 5).map((tone) => ({ tone, ideal: tone }))];
    if (!sorts.roofs.length) sorts.roofs.push({ ideal: '#a3a9a8' });
    L.buildings.colors = sorts.buildings.map((q) => q.ideal);
    const roofKind = (i) => { const own = sorts.roofs.map((q, k) => k).filter((k) => !!sorts.roofs[k].clay === i.clay); return (own.length ? own[nearestColor(own.map((k) => sorts.roofs[k].tone || sorts.roofs[k].ideal), i.tone)] : 0); };
    const walls = L.buildings.colors.map(() => []);
    const roofsOn = on('roofs');
    if (roofsOn) L.roofs.colors = sorts.roofs.map((q) => q.ideal);
    const tops = roofsOn ? L.roofs.colors.map(() => []) : null;
    const clear = [];
    const hScale = s * P.buildingScale;
    const many = buildings.length > 3000;
    const details = P.roofDetails && lod.roofDetails && roofsOn;
    const openings = L.buildings.colors.map(() => []);
    const floorCuts = L.buildings.colors.map(() => []);
    const relief = L.buildings.colors.map(() => []);      // what stands proud of the walls: cornices, balconies
    const grooves = P.facade === 'floors' && lod.roofDetails;
    let nOpen = 0;
    const windowsOn = P.facade === 'windows' && lod.windows;
    const minWin = resin ? 0.28 : 0.5 * Math.min(1, fine);
    stats.lean = lean.map((v) => v * (photo ? proj.widthM / photo.nx : 0));
    for (const b of buildings) {
      const xs = b.xs;
      const ring = b.rings[0];
      const bb = xs.bounds();
      if (bb.max[0] < rect.xmin || bb.min[0] > rect.xmax || bb.max[1] < rect.ymin || bb.min[1] > rect.ymax) continue;
      let gMin = Infinity, gMax = -Infinity, gSum = 0;
      for (const p of ring) { const g = grid.at(p[0], p[1]); gSum += g; if (g < gMin) gMin = g; if (g > gMax) gMax = g; }
      const ground = gSum / ring.length;
      const areaHere = xs.area() / (s * s);
      const info = b.info;
      // On a slope a building must still stand clear of the ground on its uphill side.
      // Heights on a fine grid that both precisions hold exactly: two neighbours then stand either at the very same height or
      // clearly apart. A hair's difference would be closed by the union of their walls, and one of the roofs left loose.
      const top = snap(Math.max(ground + info.h * hScale, gMax + 0.55 * info.h * hScale));
      if (top - ground < 0.3) continue;
      // a part that starts above the ground stands on another: it reaches a little into it, below the lip of its flat roof,
      // or it would hover over the sunken deck
      const bottom = info.min > 0 ? snap(ground + info.min * hScale - 0.62) : Math.max(0.2, gMin - P.embedMm);
      const wallK = pick('buildings', info.wall);
      const wallList = walls[wallK];
      const roofList = roofsOn ? tops[roofKind(info)] : wallList;
      let wallTop = top;
      let shapedRoof = false;

      if (P.roofShapes && info.shape !== 'flat' && lod.roofSteps) {
        const box = orientedBox(ring);
        if (box && box.b * 2 >= P.minFeatureMm) {
          const span = top - bottom;
          // half the width of the thickest wing: the ridge stands there, at the slope of a tiled roof (about 21 degrees)
          let inr = box.b;
          if (xs.area() / (4 * box.a * box.b) <= 0.85) { let lo = 0, hi = box.b; for (let q = 0; q < 9; q++) { const m = (lo + hi) / 2; if (xs.offset(-m, 'Miter', 2).isEmpty()) hi = m; else lo = m; } inr = hi; }
          let rh = info.roof != null ? info.roof * hScale : Math.min(5 * hScale, inr * 0.39 * P.buildingScale);
          rh = Math.min(rh, span * (info.guessed ? 0.4 : 0.8));
          if (rh >= 0.2) {
            const simple = xs.area() / (4 * box.a * box.b) > 0.85;
            if (simple) {
              const eaves = snap(top - rh), shape = roofSolid(M, info.shape, box, eaves, top, info.across);
              if (shape) {
                const roof = shape.intersect(prism(xs, eaves, top));
                if (!roof.isEmpty()) { roofList.push(roof); wallTop = eaves; shapedRoof = true; }
              }
            } else if (PITCHED.has(info.shape)) {
              // Any outline, courtyards included: the outline shrinks as it rises, with sloping faces between the levels.
              // an irregular outline gets a slope along its eaves and a level top: a full hip would be a tangle of ridges and valleys
              const run = Math.min(inr, Math.max(0.42 * inr, 2.2 * s, 0.6 * fine)); rh = Math.max(0.2, rh * run / inr);
              const eaves = snap(top - rh), pieces = hipRoof(M, xs, eaves, top - eaves, run, 1);
              if (pieces.length) { roofList.push(...pieces); wallTop = eaves; shapedRoof = true; }
            }
          }
        }
      }
      if (!shapedRoof && roofsOn && top - bottom > 1.2) {
        // A flat roof: its own colour, a parapet around it, and on larger roofs
        // the boxes that really sit up there (stairs, lifts, plant).
        const deck = details ? xs.offset(-0.5, 'Miter') : null;
        if (deck && !deck.isEmpty() && deck.area() > xs.area() * 0.35) {
          const lip = snap(top - 0.6);
          roofList.push(prism(deck, lip, snap(top - 0.2)));
          wallList.push(prism(xs.subtract(deck), lip, top));
          wallTop = lip;
          const db = deck.bounds(), areaM2 = xs.area() / (s * s);
          const want = P.small && areaM2 > 250 && info.h >= 12 ? 1 : 0;        // a lift head on a tall flat roof is a guess at where it stands: only when asked for by name
          if (want) {
            const cand = [];
            for (let k = 0; k < 22; k++) cand.push([db.min[0] + (0.15 + 0.7 * hash(b.id * 13 + k * 7)) * (db.max[0] - db.min[0]), db.min[1] + (0.15 + 0.7 * hash(b.id * 29 + k * 11)) * (db.max[1] - db.min[1])]);
            const safe = deck.offset(-Math.max(2.2 * s, 0.7), 'Miter');
            const ok = safe.isEmpty() ? [] : inside(safe, cand);
            const box = orientedBox(ring);
            const ang = box ? Math.atan2(box.u[1], box.u[0]) * 180 / Math.PI : 0;
            let put = 0;
            cand.forEach((c, k) => {
              if (!ok[k] || put >= want) return;
              // the first is the stair or lift head; the others are the smaller things a roof collects
              const big = put === 0, q = hash(b.id * 5 + k * 3);
              const bw = big ? Math.max((2.6 + 2 * hash(b.id + k)) * s, 0.9 * fine) : Math.max((1 + 2.4 * q) * s, 0.7 * fine);
              const bd = big ? Math.max(2.4 * s, 0.9 * fine) : Math.max((0.9 + 1.2 * (1 - q)) * s, 0.7 * fine);
              const bh = big ? Math.max(2.6 * hScale, 0.6) : Math.max((0.7 + 1.1 * q) * hScale, 0.4);
              roofList.push(M.Manifold.cube([bw, bd, bh + 0.2], true).rotate(0, 0, ang).translate(c[0], c[1], top - 0.3 + bh / 2));
              put++;
            });
          }
        } else {
          const cap = Math.min(0.4, Math.max(resin ? 0.1 : 0.16, (top - bottom) * 0.12));      // the colour of the roof, not a hat
          wallTop = snap(top - cap);
          roofList.push(prism(xs, wallTop, top));
        }
      }
      if ((b.castle || isCastle(b.tags)) && !shapedRoof && details && top - bottom > 1.2) {
        // battlements: what tells a castle from a block of flats. Merlons along every wall top, as wide as they can be printed.
        const mw = Math.max(1.5 * s, 0.9 * fine), gap = Math.max(1.0 * s, 0.75 * fine), mh = Math.max(1.5 * hScale, 0.7 * fine), mt = Math.max(0.8 * s, 0.6 * fine), teeth = [];
        for (const ring of xs.toPolygons()) {
          const n = ring.length; let len = 0; for (let i = 0; i < n; i++) { const a = ring[i], c = ring[(i + 1) % n]; len += Math.hypot(c[0] - a[0], c[1] - a[1]); }
          const count = Math.floor(len / (mw + gap)); if (count < 4) continue;
          const pitch = len / count; let next = pitch / 2, acc = 0;
          for (let i = 0; i < n && teeth.length < 4000; i++) {
            const a = ring[i], c = ring[(i + 1) % n], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (!(l > 0)) continue;
            const ux = (c[0] - a[0]) / l, uy = (c[1] - a[1]) / l;
            while (next <= acc + l) { const d = next - acc; teeth.push(M.Manifold.cube([pitch * mw / (mw + gap), mt * 2.6, mh + 0.05], true).rotate(0, 0, Math.atan2(uy, ux) * 180 / Math.PI).translate(a[0] + ux * d, a[1] + uy * d, top + mh / 2 - 0.025)); next += pitch; }
            acc += l;
          }
        }
        if (teeth.length) {
          const rim = xs.subtract(xs.offset(-mt, 'Miter', 2)), made = M.Manifold.union(teeth).intersect(prism(rim, top - 0.05, top + mh));
          if (!made.isEmpty()) { wallList.push(made); stats.merlons = (stats.merlons || 0) + teeth.length; }
        }
      }
      if (wallTop - bottom > 0.01) wallList.push(prism(xs, bottom, wallTop));
      // Windows: in rows by storey, counted from the ground on the uphill side, only where the wall is in the open.
      // a fine groove at every storey: it gives a wall its scale without making anything up
      const plain = b.plain || isMonument(b.tags);
      if (grooves && !plain && info.h >= 5 && areaHere > 70 && !(info.min > 0)) {
        const levels = Math.max(2, Math.round(parseFloat(b.tags['building:levels']) || info.h / 3.2)), z0 = Math.max(gMin, bottom), sh = (wallTop - ground) / levels;
        const gh = Math.min(0.3 * fine, sh * 0.22), gd = 0.22 * fine;
        if (sh >= 0.75 * fine && Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]) > 2) {
          const skin = xs.offset(0.05, 'Miter', 2).subtract(xs.offset(-gd, 'Miter', 2));
          for (let k = 1; k < levels; k++) { const zf = ground + k * sh; if (zf > gMax + 0.4 && zf < wallTop - gh * 2) floorCuts[wallK].push(prism(skin, zf - gh / 2, zf + gh / 2)); }
        }
      }
      if (windowsOn && !plain && nOpen < 26000 && areaHere > 70) {
        const z0 = info.min > 0 ? bottom : Math.max(gMax, bottom) + 0.05, z1 = wallTop - (shapedRoof ? 0.05 : 0.1);
        const ww = Math.max(1.15 * s, minWin), wd = Math.max(resin ? 0.16 : 0.26, Math.min(0.5, 0.3 * s));
        if (z1 - z0 >= minWin * 2 && Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]) > wd * 5) {
          const made = windowBoxes(xs.toPolygons(), z0, z1, {
            storey: 3.1 * hScale, width: ww, height: Math.max(1.6 * hScale, minWin * 1.15), depth: wd,
            pitch: Math.max((3.6 + 0.8 * info.seed) * s, ww * 2.4), margin: Math.max(0.9 * s, wd * 2.2, 0.35),
          }, (pts) => { const free = inside(bXS, pts), within = inside(inner, pts); return pts.map((_, k) => !free[k] && within[k]); });
          for (const w of made.cut) openings[wallK].push(w);
          if (made.add.length) relief[wallK].push(boxesSolid(M, made.add));
          nOpen += made.cut.length;
        }
      }
      // Ground inside the footprint goes too, or a slope would poke through the roof.
      if (!(info.min > 0)) clear.push(prism(xs, bottom, zSky));
      if (shapedRoof) stats.roofs++;
      stats.buildings++;
    }
    const mask = prism(bXS, 0, zSky), edgeMask = prism(inner, 0, zSky);
    // every opening in one solid; its faces keep their mark, so the preview can show them as glass
    const cutters = openings.map((list) => {
      if (!list.length) return null;
      const c = boxesSolid(M, list).asOriginal();
      glassIds.add(c.originalID());
      return c;
    });
    if (nOpen >= 26000) warnings.push('windowsCapped');
    stats.windows = nOpen;
    const groups = walls.map((list, k) => ['buildings#' + k, list]);
    if (tops) tops.forEach((list, k) => groups.push(['roofs#' + k, list]));
    for (const [key, list] of groups) {
      if (!list.length) continue;
      let m = M.Manifold.union(list).intersect(mask);
      const proud = key.startsWith('buildings#') ? relief[Number(key.split('#')[1])] : null;
      if (proud && proud.length) {
        const out = bake(M.Manifold.union(proud).intersect(edgeMask));
        m = m.add(out);
        proudAll = proudAll ? proudAll.add(out) : out;
      }
      if (buildingsAll) m = m.subtract(buildingsAll);   // overlapping outlines in the data
      m = bake(m);
      if (m.isEmpty()) continue;
      // the ground is cut by the plain walls: the window openings are no business of the terrain
      const plain = m;
      const cutter = key.startsWith('buildings#') ? cutters[Number(key.split('#')[1])] : null;
      const lines = key.startsWith('buildings#') ? floorCuts[Number(key.split('#')[1])] : [];
      solids[key] = cutter ? plain.subtract(cutter) : lines.length ? bake(plain.subtract(M.Manifold.union(lines))) : plain;
      buildingsAll = buildingsAll ? bake(buildingsAll.add(plain)) : plain;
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
    for (const t of feats.trees) pts.push({ p: t.p, seed: hash(t.id), conifer: t.conifer, size: t.size });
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
    // where the photo shows trees, they stand there; mapped ones next to them are the same trees
    if (feats.seenTrees && feats.seenTrees.length) {
      const cell = 5 * s, grid2 = new Set(), k2 = (p, a, b) => (Math.floor(p[0] / cell) + a) + ':' + (Math.floor(p[1] / cell) + b);
      for (let i = pts.length - 1; i >= 0; i--) if (pts[i].wood) pts.splice(i, 1);
      for (const t of pts) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) grid2.add(k2(t.p, a, b));
      feats.seenTrees.forEach((t, i) => { if (!grid2.has(k2(t.p, 0, 0))) pts.push({ p: t.p, seed: hash(i * 17 + 3), size: t.r }); });
    }
    const free = blocked ? inside(blocked, pts.map((t) => t.p)) : pts.map(() => false);
    const inFrame = inside(inner, pts.map((t) => t.p));
    let keep = pts.filter((t, i) => !free[i] && inFrame[i]);
    const most = 3000;
    if (keep.length > most) keep = keep.sort((a, b) => hash(a.seed * 9973) - hash(b.seed * 9973)).slice(0, most);
    // the model to look at grows its own trees, each a little different: here they are only counted and handed over
    const groups = L.trees.colors.map(() => []);
    const close = s / fine >= 0.35, segs = keep.length > 1500 ? (close ? 8 : 12) : keep.length > 350 ? 16 : 28;
    // crowns: broad, a little uneven, never the same way twice; a trunk only where it can be seen and printed
    const crowns = [1, 2, 3, 4].map((q) => bake(M.Manifold.sphere(1, segs).warp((v) => {
      const n = 1 + 0.10 * Math.sin(v[0] * 3.1 + q * 1.7) * Math.cos(v[1] * 2.7 - q) + 0.07 * Math.sin(v[2] * 4.3 + v[0] * 2 + q * 2.3) + 0.05 * Math.sin(v[1] * 6.1 + v[2] * 3 + q);
      v[0] *= n; v[1] *= n; v[2] *= n * (v[2] < 0 ? 0.62 : 0.86);
    })));
    const cone = M.Manifold.cylinder(1, 1, 0.06, segs), trunk = M.Manifold.cylinder(1, 1, 0.8, 8);
    const woodK = L.trees.colors.length > 2 && close ? 2 : -1;
    for (const t of keep) {
      const r = Math.max((t.size || 2.3 + 1.9 * t.seed) * s, 0.55 * fine), g = grid.at(t.p[0], t.p[1]);
      const k = L.trees.colors.length > 1 && (t.conifer || t.wood || t.seed > 0.72) ? 1 : 0;
      const lift = close ? r * 0.55 : 0, tilt = close ? 0 : Math.min(1.2, Math.hypot(grid.at(t.p[0] + r, t.p[1]) - grid.at(t.p[0] - r, t.p[1]), grid.at(t.p[0], t.p[1] + r) - grid.at(t.p[0], t.p[1] - r)) / (2 * r)), zc = g + lift + r * (close ? 0.45 : 0.48 + 0.26 * tilt);      // on a steep bank half the crown would sink into the hill
      if (close) groups[woodK < 0 ? k : woodK].push(trunk.scale([Math.max(0.17 * r, 0.4 * fine), Math.max(0.17 * r, 0.4 * fine), lift + r * 0.3 + 0.4]).translate(t.p[0], t.p[1], g - 0.4));
      groups[k].push(t.conifer ? cone.scale([r * 0.75, r * 0.75, r * 2.6]).translate(t.p[0], t.p[1], g + lift - 0.3)
        : crowns[Math.floor(t.seed * 997) % 4].scale([r, r, r]).rotate(0, 0, t.seed * 360).translate(t.p[0], t.p[1], zc));
    }
    const mask = prism(inner, 0, zSky);
    stats.trees = keep.length;
    groups.forEach((list, k) => {
      if (!list.length) return;
      let m = M.Manifold.union(list).intersect(mask);
      if (buildingsAll) m = m.subtract(buildingsAll);
      if (props) m = m.subtract(props);
      m = bake(m);
      if (m.isEmpty()) return;
      solids['trees#' + k] = m;
      props = props ? bake(props.add(m)) : m;
    });
  }

  if (on('vehicles') && lod.vehicles && roadXS) {
    const railsForTrams = rails;
    progress('vehicles');
    const vs = s * 1.1;                              // a touch larger than life, to survive the nozzle
    // a car in profile: bonnet, raked screens, tail; the sides lean in above the waist
    const slab = (pts, w0, w1, z0, z1) => M.Manifold.hull(pts.flatMap(([x, z]) => { const w = w0 + (w1 - w0) * (z - z0) / (z1 - z0); return [[x, -w, z], [x, w, z]]; }));
    const car = slab([[-2.1, 0.25], [2.1, 0.25], [2.2, 0.5], [2.05, 0.72], [0.9, 0.86], [-1.9, 0.92], [-2.2, 0.6]], 0.86, 0.9, 0.25, 0.92)
      .add(slab([[-1.75, 0.85], [0.95, 0.85], [0.2, 1.42], [-1.15, 1.45]], 0.86, 0.64, 0.85, 1.45))
      .add(M.Manifold.cube([3.6, 1.6, 0.4], true).translate(0, 0, 0.12));
    const tram = M.Manifold.hull([[-13, -1.2, 0], [13, -1.2, 0], [13, 1.2, 0], [-13, 1.2, 0],
      [-12.4, -1.2, 3.2], [12.4, -1.2, 3.2], [12.4, 1.2, 3.2], [-12.4, 1.2, 3.2]]);
    const bus = M.Manifold.hull([[-6, -1.25, 0], [6, -1.25, 0], [6, 1.25, 0], [-6, 1.25, 0], [-5.9, -1.2, 3], [5.8, -1.2, 3], [5.8, 1.2, 3], [-5.9, 1.2, 3]])
      .add(M.Manifold.cube([3, 1.5, 0.5], true).translate(-2, 0, 3.1));
    const CAR_COLORS = ['#e6e5e1', '#e6e5e1', '#8d9093', '#8d9093', '#45484c', '#45484c'];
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
    spots.push(...parked);
    if (P.traffic) for (const r of feats.roads) {
      if (!['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'living_street'].includes(r.cls)) continue;
      const roomy = !streets && r.width >= (r.oneway ? 5.5 : 8.5);      // nobody parks where the lanes need the space
      const side = (r.width / 2 - 1.15) * s;
      if (roomy) {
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
    // buses: in the driving lane of the main roads, now and then
    if (P.traffic) for (const r of feats.roads) {
      if (!['tertiary', 'secondary', 'primary'].includes(r.cls) || r.width < 7) continue;
      for (const sgn of r.oneway ? [1] : [1, -1]) {
        walk(offsetLine(r.line, -sgn * r.width / 4 * s), 260 * s, (40 + 180 * hash(r.id * 3 + sgn)) * s, (p, ang, n, l) => {
          if (l >= 14 * s && !nearJunction(p)) spots.push({ p, ang: ang + (sgn < 0 ? Math.PI : 0), h: hash(r.id * 7 + n), kind: 'bus' });
        });
      }
    }
    if (P.traffic) for (const lot of feats.parkings) {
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
    if (P.traffic) for (const r of railsForTrams) {
      if (r.kind !== 'tram') continue;
      walk(r.line, 420 * s, (60 + 200 * hash(r.id)) * s, (p, ang, n, l) => {
        if (l >= 30 * s) spots.push({ p, ang, h: hash(r.id + n), kind: 'tram' });
      });
    }
    const pp = spots.map((v) => v.p);
    const inRoad = inside(join(join(roadXS, markXS), tracksXS), pp), inB = inside(bXS, pp), inF = inside(inner.offset(-3 * s, 'Miter'), pp);
    const inPath = inside(pathXS, pp), inGreen = inside(greenAll, pp);
    spots.forEach((v, i) => { v.lift = inRoad[i] ? L.roads.raise : inPath[i] ? L.paths.raise : inGreen[i] ? L.green.raise : 0; });
    let keep = spots.filter((v, i) => (inRoad[i] || v.seen) && !inB[i] && inF[i]);
    // nobody drives through a bus: smaller things near a big one give way
    const big = keep.filter((v) => v.kind !== 'car');
    keep = keep.filter((v) => (v.kind === 'car' ? big.every((q) => Math.hypot(q.p[0] - v.p[0], q.p[1] - v.p[1]) > (q.kind === 'tram' ? 16 : 9.5) * s)
      : v.kind === 'tram' || big.every((q) => q === v || (q.kind === 'bus' && q.h >= v.h) || Math.hypot(q.p[0] - v.p[0], q.p[1] - v.p[1]) > 20 * s)));
    // no two vehicles touch: each one is kept only if its rectangle is clear of those already placed
    const dims = { car: [2.5, 1.15], bus: [6.6, 1.6], tram: [13.8, 1.6] }, room = new Map(), cell = 16 * s, placed = [];
    const corners = (v) => { const [a, b] = dims[v.kind], c = Math.cos(v.ang), n = Math.sin(v.ang); return [[a, b], [a, -b], [-a, -b], [-a, b]].map(([x, y]) => [v.p[0] + (c * x - n * y) * vs, v.p[1] + (n * x + c * y) * vs]); };
    const apart = (A, B) => [A, B].some((Q) => [0, 1].some((i) => { const d = [Q[i + 1][0] - Q[i][0], Q[i + 1][1] - Q[i][1]], pr = (R) => R.map((p) => p[0] * d[0] + p[1] * d[1]), a = pr(A), b = pr(B); return Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a); }));
    const order = { tram: 0, bus: 1, car: 2 }, rank = (v) => (v.seen ? -1 : order[v.kind]);
    for (const v of keep.slice().sort((a, b) => rank(a) - rank(b))) {
      const q = corners(v), cx = Math.floor(v.p[0] / cell), cy = Math.floor(v.p[1] / cell);
      let ok = true;
      for (let a = -1; a <= 1 && ok; a++) for (let b = -1; b <= 1 && ok; b++) for (const o of room.get((cx + a) + ':' + (cy + b)) || []) if (!apart(q, o)) { ok = false; break; }
      if (!ok) continue;
      const k = cx + ':' + cy; if (!room.has(k)) room.set(k, []); room.get(k).push(q); placed.push(v);
    }
    keep = placed;
    if (keep.length > 1500) keep = keep.sort((a, b) => a.h - b.h).slice(0, 1500);
    const groups = L.vehicles.colors.map(() => []);
    for (const v of keep) {
      const g = grid.at(v.p[0], v.p[1]) + v.lift - 0.15;
      const body = (v.kind === 'tram' ? tram : v.kind === 'bus' ? bus : car).scale(vs).rotate(0, 0, v.ang * 180 / Math.PI).translate(v.p[0], v.p[1], g);
      const ideal = v.color ? v.color : v.kind === 'tram' ? '#e6e5e1' : v.kind === 'bus' ? '#8d9093' : CAR_COLORS[Math.floor(v.h * 9973) % CAR_COLORS.length];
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

  // ---- street furniture ---------------------------------------------------------
  let pits = null, lampsMade = [];
  if (on('furniture') && lod.furniture && feats.furniture.length) {
    progress('furniture');
    const made = streetFurniture(M, {
      items: feats.furniture, roads, s, fine, ground: (p) => grid.at(p[0], p[1]), baseMm: P.baseMm,
      free: (pts) => { const inB = inside(bXS, pts), inW = inside(join(join(seaXS, lakeXS), riverXS), pts), ok = inside(inner.offset(-0.8, 'Miter'), pts); return pts.map((_, k) => ok[k] && !inB[k] && !inW[k]); },
    });
    const mask = prism(inner, 0, zSky);
    let before = null;
    made.solids.forEach((list, k) => {
      if (!list.length) return;
      let m = M.Manifold.union(list).intersect(mask);
      if (buildingsAll) m = m.subtract(buildingsAll);
      if (props) m = m.subtract(props);
      if (before) m = m.subtract(before);
      m = bake(m);
      if (m.isEmpty()) return;
      before = before ? bake(before.add(m)) : m;
      const key = 'furniture#' + Math.min(k, L.furniture.colors.length - 1);
      solids[key] = solids[key] ? bake(solids[key].add(m)) : m;
    });
    if (made.pits.length) pits = M.Manifold.union(made.pits).intersect(mask);
    for (const key of Object.keys(solids)) if (key.startsWith('furniture#')) props = props ? bake(props.add(solids[key])) : solids[key];
    stats.furniture = made.count; lampsMade = made.lamps;
  }

  // ---- boats (invented) ---------------------------------------------------------
  if (on('boats') && lod.boats) {
    const still = lakes.filter((b) => !b.still && b.xs.area() > 40).map((b) => ({ xs: b.xs, level: b.level }));
    if (!empty(seaXS)) still.push({ xs: seaXS, level: seaLevel });
    const waters = still.map((b) => { const safe = b.xs.offset(-0.12, 'Round'); return { level: b.level, bounds: b.xs.bounds(), inside: (pts) => inside(safe, pts) }; });
    if (waters.length) {
      progress('boats');
      const thin = 0.6 * fine;
      const placed = placeBoats({ piers: feats.piers.map((p) => ({ line: p.line, half: p.width ? Math.max(p.width * s, 0.6) / 2 : 0 })), waters, s, minLen: 2.6 * fine, hash });
      const lists = [[], []], kinds = new Map();
      for (const b of placed) {
        const key = b.kind + b.len.toFixed(2);
        if (!kinds.has(key)) kinds.set(key, boatSolids(M, b.kind, b.len, thin));
        kinds.get(key).forEach((m, k) => { if (m) lists[Math.min(k, L.boats.colors.length - 1)].push(m.rotate(0, 0, b.ang * 180 / Math.PI).translate(b.p[0], b.p[1], b.level - (P.waves ? 0.15 : 0))); });
      }
      let hulls = null;
      lists.forEach((list, k) => {
        if (!list.length) return;
        let m = M.Manifold.union(list);
        if (hulls) m = m.subtract(hulls);
        if (props) m = m.subtract(props);
        m = bake(m);
        if (m.isEmpty()) return;
        solids['boats#' + k] = m;
        hulls = hulls ? bake(hulls.add(m)) : m;
      });
      if (hulls) props = props ? bake(props.add(hulls)) : hulls;
      stats.boats = placed.length;
    }
  }

  progress('assemble');
  if (proudAll) props = props ? bake(props.add(proudAll)) : bake(proudAll);
  if (pits) {
    // stairs go down: the hole is taken out of whatever lies there, and the steps stay
    const steps = Object.keys(solids).filter((k) => k.startsWith('furniture#')).map((k) => solids[k]);
    const hole = steps.length ? pits.subtract(M.Manifold.union(steps)) : pits;
    for (const key of Object.keys(solids)) if (!key.startsWith('furniture#') && !key.startsWith('buildings#') && !key.startsWith('roofs#')) solids[key] = bake(solids[key].subtract(hole));
    cuts.push(hole);
  }
  if (props) {
    // trees and cars stand in the ground: take their volume out of whatever is under them
    for (const key of Object.keys(solids)) {
      if (/^(green|urban|roads|paths|markings|barriers|ferries|rails|water|rivers|sea)#/.test(key)) solids[key] = bake(solids[key].subtract(props));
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
      // faces left by the window openings go last, so they can be drawn as glass
      let indices = new Uint32Array(mesh.triVerts), glassFrom = indices.length;
      if (id === 'buildings' && glassIds.size && mesh.runOriginalID) {
        const wall = [], glass = [];
        for (let r = 0; r < mesh.runOriginalID.length; r++) {
          const into = glassIds.has(mesh.runOriginalID[r]) ? glass : wall;
          for (let t = mesh.runIndex[r]; t < mesh.runIndex[r + 1]; t++) into.push(mesh.triVerts[t]);
        }
        if (glass.length) { indices = Uint32Array.from(wall.concat(glass)); glassFrom = wall.length; }
      }
      layers.push({
        id, k, key: id + '#' + k, color: L[id].colors[Math.min(k, L[id].colors.length - 1)],
        ideal: sorts[id] ? sorts[id][k].ideal : id === 'vehicles' ? L[id].colors[k] : null, tone: sorts[id] ? sorts[id][k].tone || null : null,
        positions: new Float32Array(positions), indices, glassFrom,
        volume: m.volume(), genus: m.genus(),
      });
    }
  }
  return {
    layers, warnings,
    info: {
      widthMm: W, heightMm: H, topMm: Math.max(...layers.map((l) => maxZ(l.positions))),
      scale: 1000 / s, mmPerM: s, widthM: proj.widthM, heightM: proj.heightM,
      elevMin: eMin, elevMax: eMax, shaped, lod, ...stats, fine, tooSmall, tones,
      finest: { line: markXS ? Math.max(0.15 * s, 0.42 * fine) : 0, window: stats.windows ? Math.max(1.15 * s, resin ? 0.28 : 0.5 * Math.min(1, fine)) : 0, pole: stats.furniture ? Math.max(0.25 * s, 0.8 * fine) : 0, rail: tracksXS && lod.twoRails ? Math.max(0.12 * s, 0.42 * fine) : 0 },
      names: names.filter((n) => n.ring && n.ring.length > 2).map((n) => ({ name: n.name, kind: n.kind, ring: simplifyLine(n.ring, 0.1).map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]) })),
      counts: Object.fromEntries(Object.entries(feats).map(([k, v]) => [k, v.length])),
    },
    solids, // kept for tests; not transferable
  };
}

function maxZ(p) { let m = -Infinity; for (let i = 2; i < p.length; i += 3) if (p[i] > m) m = p[i]; return m; }
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hexOf = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
function centroid(ring) { let x = 0, y = 0; for (const p of ring) { x += p[0]; y += p[1]; } return [x / ring.length, y / ring.length]; }
function mergeParams(dst, src) {
  for (const k of Object.keys(src)) {
    if (Array.isArray(src[k])) dst[k] = src[k].slice();
    else if (src[k] && typeof src[k] === 'object' && dst[k] && typeof dst[k] === 'object') mergeParams(dst[k], src[k]);
    else if (src[k] !== undefined) dst[k] = src[k];
  }
}
