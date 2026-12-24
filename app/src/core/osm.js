// Turns an Overpass "out geom" answer into projected features, grouped by layer.

import { cleanRing } from './geo.js';

// Carriageway width in metres, a rank used to decide what survives at small
// scales (2 = always wanted, 0 = first to go), and whether it has pavements.
/** What the map says about parking on one side of a street: 'parallel', 'diagonal', 'perpendicular', 'no', or null when it says nothing. */
function parkingTag(t, side) {
  const get = (k) => t[`parking:${side}${k}`] || t[`parking:both${k}`], old = t[`parking:lane:${side}`] || t['parking:lane:both'];
  const v = get('') || old;
  if (!v) return null;
  if (/^(no|separate|none|no_parking|no_stopping|fire_lane)$/.test(v)) return 'no';
  const o = get(':orientation') || old;
  return /^(parallel|diagonal|perpendicular)$/.test(o) ? o : null;
}
export const ROADS = {
  motorway: [14, 2, 0], trunk: [12, 2, 0], primary: [10, 2, 1],
  motorway_link: [7, 1, 0], trunk_link: [7, 1, 0], primary_link: [7, 1, 0],
  secondary: [9, 1, 1], tertiary: [8, 1, 1], secondary_link: [6, 1, 0], tertiary_link: [6, 1, 0],
  unclassified: [6, 0, 1], residential: [6, 0, 1], living_street: [5, 0, 0], road: [6, 0, 0],
  service: [3.5, 0, 0], busway: [6, 0, 0], track: [3, 0, 0],
};
// Ways for people on foot or by bike: they go to the pavement layer.
export const FOOT = { pedestrian: 5, footway: 2, path: 1.8, cycleway: 2, steps: 2 };
export const WATERWAYS = { river: [12, 2], canal: [8, 1], stream: [2.5, 0], drain: [1.5, 0], ditch: [1.5, 0] };
export const RAILS = { tram: 'tram', light_rail: 'tram', rail: 'rail', narrow_gauge: 'rail', subway: 'rail' };

const GRASS = {
  leisure: new Set(['park', 'garden', 'pitch', 'golf_course']),
  landuse: new Set(['grass', 'meadow', 'recreation_ground', 'village_green', 'cemetery', 'allotments']),
  natural: new Set(['grassland']),
};
const WOOD = {
  landuse: new Set(['forest', 'orchard', 'vineyard']),
  natural: new Set(['wood', 'scrub', 'heath']),
};
const RIVER_WATER = new Set(['river', 'canal', 'stream', 'ditch', 'drain']);

export function parseLength(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(',', '.');
  const m = s.match(/^(-?\d+(\.\d+)?)\s*(m|ft|')?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[3] && m[3].toLowerCase() !== 'm' ? n * 0.3048 : n;
}

// ---- colours ----------------------------------------------------------------

const NAMED = {
  white: '#f2f0ea', black: '#2b2b2b', grey: '#8f8f8f', gray: '#8f8f8f', silver: '#b9bcc0', lightgrey: '#c9c9c6',
  lightgray: '#c9c9c6', darkgrey: '#5e5f61', darkgray: '#5e5f61', red: '#b5412f', darkred: '#7d2a20', maroon: '#6e2a24',
  brown: '#8a5a3a', sienna: '#a0563a', tan: '#cdb089', beige: '#e3d7bd', ivory: '#efe9d6', cream: '#ece2c6',
  yellow: '#e0c060', gold: '#c9a23c', orange: '#d1803f', pink: '#dba59a', salmon: '#d98a72', peru: '#c08552',
  green: '#6c9a5d', darkgreen: '#3f6b45', olive: '#8a8a4a', blue: '#4f78a8', lightblue: '#9cc0dc', navy: '#2f3e63',
  teal: '#3f8580', purple: '#77588a', wheat: '#e2cfa3', khaki: '#cfc38c', sandybrown: '#d9a066', firebrick: '#a13a2a',
};
const WALL_MATERIAL = {
  brick: '#a5553f', stone: '#b8b0a0', sandstone: '#cdb991', limestone: '#d8d0bd', concrete: '#b5b5b0', glass: '#9fc0d0',
  wood: '#9a7350', timber_framing: '#cbb59a', plaster: '#e6dcc6', cement_block: '#b0aea8', metal: '#9aa0a6',
  steel: '#9aa0a6', marble: '#e4e1da', mirror: '#a8c4d2', slate: '#6a7078',
};
const ROOF_MATERIAL = {
  roof_tiles: '#b5553a', tile: '#b5553a', tiles: '#b5553a', slate: '#5a5f66', metal: '#8d9499', metal_sheet: '#8d9499',
  concrete: '#a9a9a4', copper: '#6fa58d', grass: '#7fa06a', tar_paper: '#4a4a4a', asphalt: '#4a4a4a', bitumen: '#4a4a4a',
  gravel: '#a8a49a', glass: '#9fc0d0', thatch: '#b59a5d', stone: '#9c968a', wood: '#8a6a4a', eternit: '#8f9291',
  zinc: '#9aa3a8', asbestos: '#8f9291',
};

export function parseColor(v) {
  if (!v) return null;
  const s = String(v).trim().toLowerCase().replace(/[\s_-]/g, '');
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  return NAMED[s] || null;
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** Index of the palette colour closest to `ideal`. */
export function nearestColor(palette, ideal) {
  const t = hexToRgb(ideal);
  let best = 0, bd = Infinity;
  palette.forEach((c, i) => {
    const r = hexToRgb(c);
    // weighted distance, a little closer to how eyes compare colours
    const d = 2 * (r[0] - t[0]) ** 2 + 4 * (r[1] - t[1]) ** 2 + 3 * (r[2] - t[2]) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/** Small deterministic hash for "random but always the same" choices. */
export function hash(n) {
  let x = (n | 0) + 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

const key = (p) => p.lat.toFixed(7) + ',' + p.lon.toFixed(7);

/** Join way pieces end to end. Returns closed rings and leftover open chains. */
export function stitch(pieces, keepDirection = false) {
  const rings = [], open = [];
  const byStart = new Map(), byEnd = new Map();
  const used = new Set();
  const add = (m, k, i) => { if (!m.has(k)) m.set(k, []); m.get(k).push(i); };
  pieces.forEach((g, i) => { add(byStart, key(g[0]), i); add(byEnd, key(g[g.length - 1]), i); });
  const take = (m, k) => (m.get(k) || []).find((i) => !used.has(i));
  for (let i = 0; i < pieces.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    let chain = pieces[i].slice();
    for (;;) {
      if (chain.length > 2 && key(chain[0]) === key(chain[chain.length - 1])) break;
      const end = key(chain[chain.length - 1]);
      let j = take(byStart, end);
      if (j !== undefined) { used.add(j); chain = chain.concat(pieces[j].slice(1)); continue; }
      if (!keepDirection) {
        j = take(byEnd, end);
        if (j !== undefined) { used.add(j); chain = chain.concat(pieces[j].slice().reverse().slice(1)); continue; }
      }
      const start = key(chain[0]);
      j = take(byEnd, start);
      if (j !== undefined) { used.add(j); chain = pieces[j].slice(0, -1).concat(chain); continue; }
      if (!keepDirection) {
        j = take(byStart, start);
        if (j !== undefined) { used.add(j); chain = pieces[j].slice().reverse().slice(0, -1).concat(chain); continue; }
      }
      break;
    }
    if (chain.length > 3 && key(chain[0]) === key(chain[chain.length - 1])) rings.push(chain);
    else open.push(chain);
  }
  return { rings, open };
}

/**
 * @param elements Overpass elements (nodes, ways and relations with geometry)
 * @param toXY (lon, lat) => [x, y] in model units
 */
export function parseOsm(elements, toXY) {
  const out = {
    buildings: [], parts: [], roads: [], roadAreas: [], footLines: [], footAreas: [], rails: [],
    lakes: [], riverAreas: [], riverLines: [], green: [], coast: [], trees: [], treeRows: [], parkings: [],
    crossings: [], fountains: [], urban: [], furniture: [], piers: [], barriers: [], gates: [], ferries: [], benches: [], stops: [],
  };
  const proj = (g) => g.map((p) => toXY(p.lon, p.lat));
  const ringsOf = (el) => {
    if (el.type === 'way') {
      const g = el.geometry;
      if (!g || g.length < 4 || key(g[0]) !== key(g[g.length - 1])) return [];
      return [g];
    }
    if (el.type === 'relation') {
      const pieces = (el.members || [])
        .filter((m) => m.type === 'way' && m.geometry && m.geometry.length > 1 && m.role !== 'part')
        .map((m) => m.geometry.filter(Boolean));
      return stitch(pieces).rings;
    }
    return [];
  };
  const area = (el) => ringsOf(el).map((r) => cleanRing(proj(r))).filter((r) => r.length >= 3);
  const isTunnel = (t) => (t.tunnel && t.tunnel !== 'no') || t.covered === 'yes' || Number(t.layer) < 0;

  for (const el of elements) {
    const t = el.tags;
    if (!t) continue;
    if (el.type === 'node') {
      if (el.lat == null) continue;
      if (t.natural === 'tree') out.trees.push({ p: toXY(el.lon, el.lat), id: el.id, conifer: t.leaf_type === 'needleleaved' });
      else if (t.highway === 'crossing') {
        out.crossings.push({ p: toXY(el.lon, el.lat), id: el.id });
      }
      if (/^(gate|lift_gate|swing_gate|sliding_gate|kissing_gate)$/.test(t.barrier || '')) out.gates.push({ p: toXY(el.lon, el.lat), id: el.id, wide: t.barrier !== 'kissing_gate' && t.foot !== 'designated' && t.motor_vehicle !== 'no' });
      const kind = t.highway === 'street_lamp' ? 'lamp' : t.barrier === 'bollard' ? 'bollard' : t.highway === 'traffic_signals' ? 'signal'
        : t.highway === 'stop' || t.highway === 'give_way' || t.traffic_sign ? 'sign' : t.highway === 'bus_stop' || (t.public_transport === 'platform' && t.bus === 'yes') ? 'stop'
          : t.railway === 'subway_entrance' ? 'metro' : null;
      if (t.amenity === 'bench') out.benches.push({ p: toXY(el.lon, el.lat), dir: parseFloat(t.direction) });
      if (/^(station|halt|tram_stop|stop)$/.test(t.railway || '') || t.public_transport === 'stop_position') out.stops.push({ p: toXY(el.lon, el.lat), name: t.name || '', tram: t.railway === 'tram_stop' || t.tram === 'yes' });
      if (kind) out.furniture.push({ kind, p: toXY(el.lon, el.lat), id: el.id, name: t.name });
      else if (t.amenity === 'fountain') out.fountains.push({ p: toXY(el.lon, el.lat), id: el.id, name: t.name });
      continue;
    }
    if (t.barrier && el.type === 'way' && el.geometry && !isTunnel(t)) {
      const kind = /^(fence|guard_rail|handrail)$/.test(t.barrier) ? 0 : /^(wall|retaining_wall|city_wall)$/.test(t.barrier) ? 1 : t.barrier === 'hedge' ? 2 : -1;
      if (kind >= 0) out.barriers.push({ line: proj(el.geometry), kind, id: el.id });
    }
    if (t.route === 'ferry' && el.geometry && el.type === 'way') { out.ferries.push({ line: proj(el.geometry), id: el.id, name: t.name }); continue; }
    if (t.natural === 'coastline' && el.type === 'way' && el.geometry) { out.coast.push(el.geometry); continue; }
    if (t.natural === 'tree_row' && el.type === 'way' && el.geometry) { out.treeRows.push({ line: proj(el.geometry), id: el.id }); continue; }
    if (t['building:part'] && t['building:part'] !== 'no') {
      const rings = area(el);
      if (rings.length) out.parts.push({ rings, tags: t, id: el.id });
      continue;
    }
    if (t.building && t.building !== 'no') {
      if (t.location === 'underground') continue;
      const rings = area(el);
      if (rings.length) out.buildings.push({ rings, tags: t, id: el.id });
      continue;
    }
    if (t.railway && el.type === 'way' && el.geometry) {
      if (t.railway === 'platform') {
        const rings = area(el);
        if (rings.length) out.footAreas.push({ rings });
        else out.footLines.push({ line: proj(el.geometry), width: 3, rank: 0 });
        continue;
      }
      const kind = RAILS[t.railway];
      if (kind && !isTunnel(t)) {
        out.rails.push({ line: proj(el.geometry), kind, id: el.id });
      }
      continue;
    }
    if (t.highway && el.type === 'way' && el.geometry) {
      if (isTunnel(t)) continue;
      if (FOOT[t.highway]) {
        if (t.area === 'yes') {
          const rings = area(el);
          if (rings.length) { out.footAreas.push({ rings }); continue; }
        }
        let w = parseLength(t.width);
        if (!(w > 0.5 && w < 40)) w = FOOT[t.highway];
        out.footLines.push({ line: proj(el.geometry), width: w, rank: t.highway === 'pedestrian' ? 1 : 0 });
        continue;
      }
      const cls = ROADS[t.highway];
      if (!cls) continue;
      if (t.area === 'yes') {
        const rings = area(el);
        if (rings.length) out.roadAreas.push({ rings });
        continue;
      }
      let w = parseLength(t.width);
      const widthKnown = w > 1 && w < 60;
      if (!widthKnown) {
        const lanes = parseInt(t.lanes, 10);
        w = lanes > 0 && lanes < 12 && cls[0] > 4 ? Math.max(cls[0], lanes * 3.3) : cls[0];
      }
      const kerb = cls[2] === 1 && t.sidewalk !== 'no' && t.sidewalk !== 'none' && t.sidewalk !== 'separate';
      out.roads.push({ line: proj(el.geometry), width: w, rank: cls[1], kerb, id: el.id, cls: t.highway, lanes: parseInt(t.lanes, 10) || 0,
        oneway: t.oneway === 'yes' || t.junction === 'roundabout', name: t.name || '', lit: t.lit === 'no' ? 0 : t.lit ? 1 : -1, widthKnown, park: { left: parkingTag(t, 'left'), right: parkingTag(t, 'right') } });
      continue;
    }
    if (t.waterway && WATERWAYS[t.waterway] && el.type === 'way' && el.geometry) {
      if (isTunnel(t)) continue;
      const cls = WATERWAYS[t.waterway];
      let w = parseLength(t.width);
      if (!(w > 0.5 && w < 2000)) w = cls[0];
      out.riverLines.push({ line: proj(el.geometry), width: w, rank: cls[1] });
      continue;
    }
    if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin') {
      const rings = area(el);
      if (!rings.length) continue;
      if (t.waterway === 'riverbank' || RIVER_WATER.has(t.water)) out.riverAreas.push({ rings });
      else out.lakes.push({ rings, name: t.name });
      continue;
    }
    if (t.amenity === 'fountain') {
      const rings = area(el);
      if (rings.length) out.lakes.push({ rings, basin: true, name: t.name });
      continue;
    }
    if (t.landuse === 'residential' || t.landuse === 'commercial' || t.landuse === 'industrial' || t.landuse === 'retail') {
      const rings = area(el);
      if (rings.length) out.urban.push({ rings });
      continue;
    }
    if (t.amenity === 'parking') {
      if (t.parking && t.parking !== 'surface' && t.parking !== 'street_side' && t.parking !== 'lane') continue;
      const rings = area(el);
      if (rings.length) out.parkings.push({ rings, id: el.id });
      continue;
    }
    if (t.man_made === 'pier') {
      const rings = area(el);
      if (rings.length) { out.footAreas.push({ rings }); for (const r of rings) out.piers.push({ line: r.concat([r[0]]), width: 0 }); }
      else if (el.geometry) { const line = proj(el.geometry), width = parseLength(t.width) || 3; out.footLines.push({ line, width, rank: 1 }); out.piers.push({ line, width }); }
      continue;
    }
    const grass = GRASS.leisure.has(t.leisure) || GRASS.landuse.has(t.landuse) || GRASS.natural.has(t.natural);
    const wood = WOOD.landuse.has(t.landuse) || WOOD.natural.has(t.natural);
    if (grass || wood) {
      const rings = area(el);
      if (rings.length) out.green.push({ rings, kind: wood ? 1 : 0, trees: t.natural === 'wood' || t.landuse === 'forest', id: el.id, name: t.name });
    }
  }
  const ends = new Map(), endKey = (p) => p[0].toFixed(3) + ':' + p[1].toFixed(3);
  for (const r of out.roads) for (const p of [r.line[0], r.line[r.line.length - 1]]) { const k = endKey(p); if (!ends.has(k)) ends.set(k, []); ends.get(k).push(r); }
  for (const r of out.roads) {
    const near = [r.line[0], r.line[r.line.length - 1]].map((p) => ends.get(endKey(p)).filter((q) => q !== r && q.cls === r.cls && q.oneway === r.oneway));
    if (!near[0].length || !near[1].length) continue;
    r.even = Math.min(Math.max(...near[0].map((q) => q.width)), Math.max(...near[1].map((q) => q.width)));
  }
  for (const r of out.roads) if (r.even > r.width) r.width = r.even;
  return out;
}

// ---- buildings --------------------------------------------------------------

const DEFAULT_HEIGHT = {
  house: 7, detached: 7, semidetached_house: 7, terrace: 7, bungalow: 4, farm: 7, cabin: 4,
  garage: 3, garages: 3, shed: 3, hut: 3, roof: 4, carport: 3, kiosk: 3, greenhouse: 3, service: 3,
  apartments: 15, residential: 12, dormitory: 12, commercial: 12, office: 18, retail: 6, supermarket: 6,
  industrial: 9, warehouse: 9, hangar: 10, barn: 7, farm_auxiliary: 5, stable: 5,
  church: 16, cathedral: 28, chapel: 8, mosque: 14, temple: 12, synagogue: 12,
  school: 10, university: 14, college: 12, kindergarten: 5, hospital: 18, hotel: 18,
  civic: 12, public: 12, government: 14, train_station: 12, transportation: 8, stadium: 20, grandstand: 12,
};
// Types that usually carry a flat roof when nothing says otherwise.
const FLAT_TYPES = new Set(['industrial', 'warehouse', 'commercial', 'retail', 'supermarket', 'office', 'hangar', 'garage',
  'garages', 'carport', 'roof', 'kiosk', 'service', 'hospital', 'parking', 'stadium', 'grandstand', 'train_station',
  'transportation', 'greenhouse', 'shed', 'school', 'university', 'college', 'construction', 'container']);
const HOUSE_TYPES = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'farm', 'cabin', 'villa', 'chapel', 'church']);
const GREY_TYPES = new Set(['industrial', 'warehouse', 'commercial', 'retail', 'supermarket', 'office', 'hangar', 'garage',
  'garages', 'parking', 'train_station', 'transportation', 'service', 'stadium', 'grandstand']);
const STONE_TYPES = new Set(['church', 'cathedral', 'chapel', 'civic', 'public', 'government', 'castle', 'monastery', 'temple', 'mosque', 'synagogue']);
// Plaster tones of an ordinary street, picked per building so neighbours differ.
// Unknown walls stay close to neutral, like the card of an architect's model: three quiet plasters.
const PLASTER = ['#efe0c0', '#e3c79a', '#efe0c0', '#d2ab7e', '#e3c79a'];

// What nobody would mistake for a block of flats: its walls are left as they are, without storey lines or windows.
const PLAIN_TYPES = new Set(['church', 'cathedral', 'chapel', 'basilica', 'castle', 'monastery', 'temple', 'mosque', 'synagogue', 'shrine', 'religious', 'tower', 'bell_tower', 'campanile',
  'ruins', 'city_gate', 'gatehouse', 'triumphal_arch', 'monument', 'palace', 'fort', 'fortress', 'bunker', 'bridge', 'stadium', 'grandstand', 'train_station', 'hangar', 'silo', 'water_tower', 'lighthouse', 'windmill', 'obelisk']);
export const isMonument = (t) => PLAIN_TYPES.has(t.building) || PLAIN_TYPES.has(t['building:part']) || !!t.historic || !!t.heritage || t.amenity === 'place_of_worship' || t.tourism === 'attraction' || t.man_made === 'tower';

const CASTLE_TYPES = new Set(['castle', 'fort', 'fortress', 'city_gate', 'gatehouse', 'bastion']);
/** A castle, a fort, a town gate: what has battlements along its walls. */
export const isCastle = (t) => CASTLE_TYPES.has(t.building) || CASTLE_TYPES.has(t['building:part']) || /^(castle|fort|city_gate|citywalls|fortification)$/.test(t.historic || '') || !!t.castle_type || t['tower:type'] === 'defensive';

/** Heights in metres, roof description and the colours this building would like. */
export function buildingInfo(b, levelHeight = 3, guessRoofs = true, areaM2 = 0, look = null) {
  const tags = b.tags;
  const type = tags.building && tags.building !== 'yes' ? tags.building : (tags['building:part'] && tags['building:part'] !== 'yes' ? tags['building:part'] : 'yes');
  let h = parseLength(tags.height) ?? parseLength(tags['building:height']);
  const levels = parseFloat(tags['building:levels']);
  const roofLevels = parseFloat(tags['roof:levels']);
  if (!(h > 0)) {
    if (levels > 0) h = levels * levelHeight + (roofLevels > 0 ? roofLevels * levelHeight : 0);
    else if (type === 'yes' && areaM2 > 0 && areaM2 < 70) h = 3;       // an unnamed speck is a cabin or a vent, not a house
    else h = DEFAULT_HEIGHT[type] ?? 9;
  }
  let min = parseLength(tags.min_height);
  if (!(min > 0)) {
    const ml = parseFloat(tags['building:min_level']);
    min = ml > 0 ? ml * levelHeight : 0;
  }
  if (min >= h) min = 0;
  let shape = tags['roof:shape'] || null;
  let guessed = false;
  if (!shape) {
    // Only ordinary houses get a guessed roof; anything bigger stays flat unless the map says otherwise.
    // The photo decides when there is one: tiles mean a pitched roof. Without it, only what the map calls a house.
    const tiled = look ? look.tiled > 0.34 : guessRoofs && HOUSE_TYPES.has(type) && h <= 13;
    if (tiled && min === 0 && h > 3.5) { shape = 'hipped'; guessed = true; }
    else shape = 'flat';
  }
  let roof = parseLength(tags['roof:height']);
  if (!(roof > 0)) roof = roofLevels > 0 ? roofLevels * levelHeight : null;

  const seed = hash(b.id || Math.round(h * 977));
  const wall = parseColor(tags['building:colour']) || parseColor(tags['building:color']) ||
    WALL_MATERIAL[tags['building:material']] || WALL_MATERIAL[tags['building:facade:material']] ||
    (GREY_TYPES.has(type) ? '#cbc6bc' : STONE_TYPES.has(type) ? '#d9d1c2' : PLASTER[Math.floor(seed * PLASTER.length)]);
  const pitched = shape !== 'flat';
  // flat roofs: gravel on most, dark felt on some
  const roofColor = parseColor(tags['roof:colour']) || parseColor(tags['roof:color']) || ROOF_MATERIAL[tags['roof:material']] || (look ? (pitched && look.tiled > 0.34 ? '#ae6148' : look.color) : null) ||
    (pitched ? (shape === 'dome' || shape === 'onion' ? '#7fa596' : '#ae6148') : '#a5a49f');
  return { h, min, known: levels > 0 || parseLength(tags.height) > 0, shape, guessed, roof, across: tags['roof:orientation'] === 'across', wall, roofColor, type, seed,
    name: tags.name || tags['name:it'] || tags.official_name || null };
}
