// An invented seaside town, described the way OpenStreetMap would describe it.
// It feeds the automatic tests only: the app and the landing page never use it,
// so everything can be tried without any network.

import { hash } from '../app/src/core/osm.js';

/**
 * @param sizeM side of the square window, in metres
 * @param center window centre in town coordinates (metres)
 * @param tilt   grade of a mountainside under the whole town (0 = the gentle default)
 * @param n elevation samples per side
 * @param k stretches the whole town (used to test small scales)
 */
export function makeScene({ sizeM = 1500, center = [0, 40], n = 161, k = 1, tilt = 0 } = {}) {
  const lat0 = 44.1, lon0 = 9.7;
  const ky = 6371008.8 * Math.PI / 180, kx = ky * Math.cos(lat0 * Math.PI / 180);
  const ll = (x, y) => ({ lon: lon0 + x * k / kx, lat: lat0 + y * k / ky });
  const half = sizeM / 2, cx = center[0] * k, cy = center[1] * k;
  const bbox = { w: lon0 + (cx - half) / kx, e: lon0 + (cx + half) / kx, s: lat0 + (cy - half) / ky, n: lat0 + (cy + half) / ky };

  const coastY = (x) => -470 + 40 * Math.sin(x / 200) + 12 * Math.sin(x / 60);
  const riverX = (y) => -160 + 30 * Math.sin(y / 120);
  const LAKE = { x: -520, y: 250, rx: 82, ry: 56 };
  const inLake = (x, y, m = 0) => ((x - LAKE.x) / (LAKE.rx + m)) ** 2 + ((y - LAKE.y) / (LAKE.ry + m)) ** 2 < 1;
  const elevAt = (x, y) => {
    const d = y - coastY(x);
    if (d <= 0) return -2 + d * 0.04;
    const hill = 62 * Math.exp(-((x - 520) ** 2 + (y - 600) ** 2) / (2 * 210 ** 2));
    const valley = -2.2 * Math.exp(-((x - riverX(y)) ** 2) / (2 * 22 ** 2));
    const dip = -3 * Math.exp(-(((x - LAKE.x) / 90) ** 2 + ((y - LAKE.y) / 65) ** 2));
    // tilt: the whole town on a mountainside, with terraces of rougher ground, to test steep places
    const slope = tilt ? tilt * (d + 0.6 * (x + 700)) + tilt * 22 * Math.sin(x / 47) * Math.cos(y / 61) : 0;
    return Math.max(0.4, 1.2 + d * 0.012 + hill + valley + dip + slope);
  };
  const data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    data[j * n + i] = elevAt((cx - half + i * sizeM / (n - 1)) / k, (cy - half + j * sizeM / (n - 1)) / k) * k;
  }

  const elements = [];
  let id = 1000;
  const way = (pts, tags) => { elements.push({ type: 'way', id: id++, tags, geometry: pts.map((p) => ll(p[0], p[1])) }); };
  const closed = (pts, tags) => way(pts.concat([pts[0]]), tags);
  const node = (x, y, tags) => { const p = ll(x, y); elements.push({ type: 'node', id: id++, lat: p.lat, lon: p.lon, tags }); };
  const rectAt = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

  // ---- coast, island, lake, river ---------------------------------------------
  const c1 = [], c2 = [];
  for (let x = -1100; x <= 0; x += 20) c1.push([x, coastY(x)]);
  for (let x = 0; x <= 1100; x += 20) c2.push([x, coastY(x)]);
  way(c1, { natural: 'coastline' });
  way(c2, { natural: 'coastline' });
  const isl = [];
  for (let a = 0; a < 18; a++) isl.push([260 + Math.cos(a / 18 * 2 * Math.PI) * 55, -600 + Math.sin(a / 18 * 2 * Math.PI) * 30]);
  closed(isl, { natural: 'coastline' });

  const ring = (x, y, rx, ry, m, rev) => {
    const r = [];
    for (let a = 0; a < m; a++) { const t = (rev ? -a : a) / m * 2 * Math.PI; r.push(ll(x + Math.cos(t) * rx, y + Math.sin(t) * ry)); }
    r.push(r[0]);
    return r;
  };
  const outer = ring(LAKE.x, LAKE.y, LAKE.rx, LAKE.ry, 28);
  elements.push({
    type: 'relation', id: id++, tags: { type: 'multipolygon', natural: 'water', water: 'lake' },
    members: [
      { type: 'way', role: 'outer', geometry: outer.slice(0, 15) },
      { type: 'way', role: 'outer', geometry: outer.slice(14) },
      { type: 'way', role: 'inner', geometry: ring(LAKE.x + 10, LAKE.y, 16, 11, 10, true) },
    ],
  });
  const river = [];
  for (let y = 780; y >= coastY(riverX(-470)) - 15; y -= 22) river.push([riverX(y), y]);
  way(river, { waterway: 'river', width: '16' });
  way([[-800, 520], [-640, 430], [-560, 330], [-530, 300]], { waterway: 'stream' });

  // ---- streets ----------------------------------------------------------------
  const XS = [], YS = [];
  for (let i = 0; i <= 12; i++) XS.push(-630 + i * 100);
  for (let j = 0; j <= 9; j++) YS.push(-340 + j * 80);
  const AV = 4, ST = 7;                              // the avenue (row) and the cross street (column)
  const PARK = { i0: 8, i1: 10, j0: 5, j1: 7 };       // grid lines bounding the park
  const inPark = (x, y) => x > XS[PARK.i0] + 1 && x < XS[PARK.i1] - 1 && y > YS[PARK.j0] + 1 && y < YS[PARK.j1] - 1;
  const okRoad = (x, y) => elevAt(x, y) > 1 && y - coastY(x) > 30 && !inLake(x, y, 14) && !inPark(x, y);
  const runs = (pts, tags) => {
    let cur = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (okRoad((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) { if (!cur.length) cur.push(a); cur.push(b); }
      else { if (cur.length > 1) way(cur, tags); cur = []; }
    }
    if (cur.length > 1) way(cur, tags);
  };
  XS.forEach((x, i) => runs(YS.map((y) => [x, y]), i === ST ? { highway: 'secondary', lanes: '2' } : { highway: 'residential', oneway: i % 3 === 0 ? 'yes' : undefined }));
  YS.forEach((y, j) => {
    // an extra vertex a little after every junction: that is where people cross
    const pts = [[-820, y], ...XS.flatMap((x) => [[x, y], [x + 15, y]]), [820, y]].filter((p) => j === AV || Math.abs(p[0]) < 700);
    runs(pts, j === AV ? { highway: 'primary', lanes: '4' } : { highway: 'residential' });
    XS.forEach((x, i) => { if ((i + j) % 2 === 0 && okRoad(x + 15, y) && okRoad(x + 40, y)) node(x + 15, y, { highway: 'crossing' }); });
  });
  // what stands on the pavements: lamps along the avenue, lights and signs at its junctions, bollards, a bus stop, the underground
  const av = YS[AV];
  for (let x = -600; x <= 600; x += 32) if (okRoad(x, av)) { node(x, av + 11.5, { highway: 'street_lamp' }); node(x + 16, av - 11.5, { highway: 'street_lamp' }); }
  XS.forEach((x, i) => {
    if (!okRoad(x, av)) return;
    if (i % 2 === 0) { node(x + 7, av + 10.5, { highway: 'traffic_signals' }); node(x - 7, av - 10.5, { highway: 'traffic_signals' }); }
    else { node(x + 4.5, av + 13, { highway: 'stop' }); node(x - 4.5, av - 13, { highway: 'give_way' }); }
    for (let k = 0; k < 4; k++) node(x + 9 + k * 2.2, av + 16, { barrier: 'bollard' });
  });
  node(XS[ST] + 30, av + 11, { highway: 'bus_stop', name: 'Viale Demo' });
  node(XS[ST] + 62, av + 14, { railway: 'subway_entrance', name: 'Demo M1' });
  node(XS[ST] - 70, av - 14, { railway: 'subway_entrance', name: 'Demo M1' });
  // tram on the avenue, one track each way
  for (const off of [-1.7, 1.7]) way([[-820, YS[AV] + off], [820, YS[AV] + off]], { railway: 'tram' });
  // railway and station along the northern edge
  way([[-900, 408], [900, 408]], { railway: 'rail' });
  way([[-900, 413], [900, 413]], { railway: 'rail' });
  closed(rectAt(-360, 418, -240, 424), { railway: 'platform' });
  closed(rectAt(-340, 426, -260, 440), { building: 'train_station', height: '9', 'roof:shape': 'gabled', 'roof:colour': '#6f7378' });
  way([[0, 0], [40, 30]], { highway: 'primary', tunnel: 'yes' });
  // seafront promenade and a pier
  const prom = [];
  for (let x = -640; x <= 640; x += 40) prom.push([x, coastY(x) + 26]);
  way(prom, { highway: 'pedestrian' });
  closed(rectAt(-34, coastY(-30) - 70, -26, coastY(-30) + 26), { man_made: 'pier' });

  // ---- blocks -----------------------------------------------------------------
  const WALLS = ['#e6d9b8', '#dcb77a', 'pink', null, null, '#c9705a', null, 'white', null, 'brick'];
  const building = (pts, seed, extra = {}) => {
    const tags = { building: 'yes' };
    const h = hash(seed);
    if (h < 0.75) tags['building:levels'] = String(3 + Math.floor(hash(seed + 1) * 4));
    else tags.height = String(9 + Math.floor(hash(seed + 2) * 12));
    const w = WALLS[Math.floor(hash(seed + 3) * WALLS.length)];
    if (w === 'brick') tags['building:material'] = 'brick'; else if (w) tags['building:colour'] = w;
    if (hash(seed + 4) < 0.25) tags['roof:shape'] = hash(seed + 5) < 0.5 ? 'hipped' : 'gabled';
    if (hash(seed + 6) < 0.12) tags.building = 'apartments';
    closed(pts, { ...tags, ...extra });
  };
  const perimeter = (x0, y0, x1, y1, seed) => {
    const d = 12;                                    // building depth
    let s = seed * 100;
    for (const [ya, yb] of [[y0, y0 + d], [y1 - d, y1]]) {
      for (let x = x0; x < x1 - 1;) {
        const w = Math.min(x1 - x, 13 + Math.floor(hash(s++) * 14));
        const end = x1 - (x + w) < 8 ? x1 : x + w;
        if (hash(s++) > 0.08) building(rectAt(x, ya, end, yb), s++);
        x = end;
      }
    }
    for (const [xa, xb] of [[x0, x0 + d], [x1 - d, x1]]) {
      for (let y = y0 + d; y < y1 - d - 1;) {
        const w = Math.min(y1 - d - y, 12 + Math.floor(hash(s++) * 10));
        const end = y1 - d - (y + w) < 7 ? y1 - d : y + w;
        if (hash(s++) > 0.1) building(rectAt(xa, y, xb, end), s++);
        y = end;
      }
    }
    if (hash(s) < 0.4) node((x0 + x1) / 2, (y0 + y1) / 2, { natural: 'tree' });
  };

  for (let i = 0; i < 12; i++) for (let j = 0; j < 9; j++) {
    const ax = i === ST || i + 1 === ST ? 1.5 : 0, ay = j === AV || j + 1 === AV ? 4 : 0;
    const x0 = XS[i] + 8 + (i === ST ? ax : 0), x1 = XS[i + 1] - 8 - (i + 1 === ST ? ax : 0);
    const y0 = YS[j] + 8 + (j === AV ? ay : 0), y1 = YS[j + 1] - 8 - (j + 1 === AV ? ay : 0);
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    if ([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [mx, my]].some(([x, y]) => !okRoad(x, y) && !inPark(x, y))) continue;
    if (Math.abs(mx - riverX(my)) < 68) {
      // riverside: grass and a row of trees
      if (Math.abs(mx - riverX(my)) > 30) closed(rectAt(x0, y0, x1, y1), { landuse: 'grass' });
      continue;
    }
    if (i >= PARK.i0 && i < PARK.i1 && j >= PARK.j0 && j < PARK.j1) continue;
    const seed = i * 31 + j * 7;
    if (i === 6 && j === 4) {
      // piazza with a church
      closed(rectAt(x0, y0, x1, y1), { highway: 'pedestrian', area: 'yes' });
      closed(rectAt(mx - 9, my - 16, mx + 9, my + 12), { building: 'church', name: 'Chiesa di San Demo', height: '17', 'roof:shape': 'gabled', 'building:material': 'stone' });
      node(mx - 28, my - 14, { amenity: 'fountain' });
      closed(rectAt(mx - 9, my + 12, mx + 9, my + 26), { building: 'church', height: '24', 'roof:shape': 'dome', 'roof:height': '8', 'roof:material': 'copper' });
      closed(rectAt(mx + 11, my - 16, mx + 17, my - 10), { building: 'yes', height: '34', 'roof:shape': 'pyramidal', 'roof:height': '5', 'building:material': 'brick' });
      for (const [tx, ty] of [[x0 + 6, y0 + 6], [x1 - 6, y0 + 6], [x0 + 6, y1 - 6], [x1 - 6, y1 - 6]]) node(tx, ty, { natural: 'tree' });
    } else if (i === 10 && j === 3) {
      closed(rectAt(x0, y0, x1, y1 - 30), { amenity: 'parking' });
      closed(rectAt(x0, y1 - 26, x1, y1), { building: 'retail', height: '6' });
    } else if ((i === 11 && j === 7) || (i === 1 && j === 1)) {
      closed(rectAt(x0, y0, x1, my - 3), { building: 'industrial', height: '9' });
      closed(rectAt(x0, my + 3, x1 - 20, y1), { building: 'warehouse', height: '8', 'roof:shape': 'skillion' });
    } else if ((i === 4 && j === 5) || (i === 3 && j === 2) || (i === 9 && j === 2)) {
      // one palazzo around a courtyard
      const o = rectAt(x0, y0, x1, y1).map((p) => ll(p[0], p[1]));
      const inn = rectAt(x0 + 14, y0 + 14, x1 - 14, y1 - 14).reverse().map((p) => ll(p[0], p[1]));
      elements.push({ type: 'relation', id: id++, tags: { type: 'multipolygon', building: 'civic', 'building:levels': '5', 'building:colour': '#d8c9a8' },
        members: [{ type: 'way', role: 'outer', geometry: o.concat([o[0]]) }, { type: 'way', role: 'inner', geometry: inn.concat([inn[0]]) }] });
      node(mx, my, { natural: 'tree' });
    } else if (i === 2 && j === 6) {
      // an outline described by two parts of different height
      closed(rectAt(x0, y0, x1, y1), { building: 'yes', height: '40' });
      closed(rectAt(x0, y0, mx, y1), { 'building:part': 'yes', height: '12', 'building:colour': 'grey' });
      closed(rectAt(mx, y0, x1, y1), { 'building:part': 'yes', height: '30', 'roof:shape': 'pyramidal', 'roof:height': '6', 'building:material': 'glass' });
    } else if (hash(seed) < 0.16) {
      // villas in gardens
      closed(rectAt(x0, y0, x1, y1), { leisure: 'garden' });
      for (const [vx, vy] of [[x0 + 16, y0 + 14], [x1 - 16, y0 + 14], [x0 + 16, y1 - 14], [x1 - 16, y1 - 14]]) {
        closed(rectAt(vx - 8, vy - 6, vx + 8, vy + 6), { building: 'house', 'building:levels': '2', 'roof:shape': hash(vx + vy) < 0.5 ? 'hipped' : 'gabled' });
        node(vx + 13, vy, { natural: 'tree' });
      }
    } else perimeter(x0, y0, x1, y1, seed);
  }
  // a shed far too small to print at town scale
  closed(rectAt(-628, -338, -626, -336), { building: 'shed' });

  // ---- green ------------------------------------------------------------------
  const px0 = XS[PARK.i0] + 8, px1 = XS[PARK.i1] - 8, py0 = YS[PARK.j0] + 8, py1 = YS[PARK.j1] - 8;
  closed(rectAt(px0, py0, px1, py1), { leisure: 'park' });
  way([[px0, py0], [(px0 + px1) / 2, (py0 + py1) / 2], [px1, py1]], { highway: 'footway' });
  way([[px0, py1], [(px0 + px1) / 2, (py0 + py1) / 2], [px1, py0]], { highway: 'footway' });
  closed(rectAt(px0 + 20, py0 + 14, px0 + 64, py0 + 40), { leisure: 'pitch' });
  // an old wall, far too thin to print at town scale unless it is thickened
  closed(rectAt(px0 + 70, py1 - 24, px1 - 14, py1 - 21), { building: 'yes', historic: 'castle', name: 'Mura del castello', height: '9' });
  closed(ring(px1 - 40, py0 + 30, 9, 6, 14).slice(0, -1).map((p) => [(p.lon - lon0) * kx / k, (p.lat - lat0) * ky / k]), { amenity: 'fountain', name: 'Fontana del parco' });
  // the town as the map sees it from far away
  closed(rectAt(-640, -345, 640, 385), { landuse: 'residential' });
  for (let t = 0; t < 46; t++) {
    const x = px0 + 6 + hash(t * 3 + 1) * (px1 - px0 - 12), y = py0 + 6 + hash(t * 3 + 2) * (py1 - py0 - 12);
    node(x, y, { natural: 'tree', leaf_type: hash(t) < 0.2 ? 'needleleaved' : 'broadleaved' });
  }
  const wood = [];
  for (let a = 0; a < 20; a++) {
    const t = a / 20 * 2 * Math.PI, r = 1 + 0.18 * Math.sin(3 * t);
    wood.push([540 + Math.cos(t) * 230 * r, 640 + Math.sin(t) * 170 * r]);
  }
  closed(wood, { natural: 'wood' });
  // trees along the avenue
  for (const off of [-9, 9]) way([[-600, YS[AV] + off], [600, YS[AV] + off]], { natural: 'tree_row' });

  return { bbox, dem: { nx: n, ny: n, data }, elements, aerial: k === 1 ? paintAerial(bbox, sizeM, elements) : null };
}

/** An invented aerial photo of the invented town: gardens with trees in the blocks, tiled and flat roofs. */
function paintAerial(bbox, sizeM, elements) {
  const nx = Math.min(1200, Math.max(200, Math.round(sizeM / 0.8))), ny = nx, rgb = new Uint8Array(nx * ny * 3), m = nx / sizeM;
  const h = (a, b) => Math.abs(Math.sin(a * 127.1 + b * 311.7) * 43758.5453) % 1;
  const px = (p) => [(p.lon - bbox.w) / (bbox.e - bbox.w) * nx, (p.lat - bbox.s) / (bbox.n - bbox.s) * ny];
  const put = (i, c, k = 1) => { for (let q = 0; q < 3; q++) rgb[3 * i + q] = Math.max(0, Math.min(255, c[q] * k)); };
  const wave = (x, y) => Math.sin(x * 0.045 + 1.3) * Math.cos(y * 0.052 - 0.4) + 0.5 * Math.sin(x * 0.11 + y * 0.07);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = i / m + bbox.w * 1000 % 50, y = j / m, v = wave(x, y), n = 0.92 + 0.16 * h(i, j);
    put(j * nx + i, v > 0.35 ? [52, 70, 44] : v > -0.15 ? [98, 118, 72] : [168, 162, 150], n);
  }
  const fill = (ring, c, id) => {
    const p = ring.map(px); let y0 = Infinity, y1 = -Infinity; for (const q of p) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(ny - 1, y1); y++) {
      const xs = []; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(nx - 1, xs[k + 1]); x++) put(y * nx + x, c, 0.93 + 0.14 * h(x, y + id));
    }
  };
  for (const e of elements) if (e.geometry && e.tags && e.tags.building) {
    const t = h(e.id, 3), big = parseFloat(e.tags.height || e.tags['building:levels'] * 3 || 9);
    fill(e.geometry, /gabled|hipped|pyramidal/.test(e.tags['roof:shape'] || '') || (t < 0.62 && big < 24) ? [176, 104, 76] : t < 0.8 ? [186, 184, 178] : t < 0.92 ? [226, 224, 218] : [112, 114, 118], e.id);
  }
  return { nx, ny, rgb };
}
