// Network side: place search, OpenStreetMap features (Overpass) and elevation tiles.

import { fetchTile } from './store.js';

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const LIMITS = { cityKm: 5, regionKm: 30, maxKm: 80, minKm: 0.06, streetKm: 1.6 };

/** How much detail an area of this size gets. */
export function tierFor(longKm) {
  if (longKm < LIMITS.minKm) return 'tooSmall';
  if (longKm <= LIMITS.cityKm) return 'city';
  if (longKm <= LIMITS.regionKm) return 'region';
  if (longKm <= LIMITS.maxKm) return 'wide';
  return 'tooBig';
}

export function overpassQuery(b, tier, street = false) {
  const box = `${b.s.toFixed(6)},${b.w.toFixed(6)},${b.n.toFixed(6)},${b.e.toFixed(6)}`;
  const q = [];
  if (tier === 'city') {
    q.push('wr["building"];', 'wr["building:part"];',
      'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|pedestrian|footway|path|cycleway|track|steps|road|busway|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"];',
      'way["waterway"~"^(river|stream|canal|drain|ditch)$"];',
      'way["railway"~"^(tram|light_rail|rail|narrow_gauge|subway|platform)$"];',
      'node["natural"="tree"];', 'way["natural"="tree_row"];', 'node["highway"="crossing"];', 'nwr["amenity"="fountain"];',
      'wr["amenity"="parking"];', 'wr["man_made"="pier"];');
    // small areas also get what stands on the pavement
    if (street) q.push('node["highway"~"^(street_lamp|traffic_signals|stop|give_way|bus_stop)$"];', 'node["barrier"="bollard"];', 'node["railway"="subway_entrance"];', 'node["traffic_sign"];');
  } else if (tier === 'region') {
    q.push('way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link)$"];',
      'way["waterway"~"^(river|stream|canal)$"];', 'way["railway"~"^(rail|narrow_gauge)$"];');
  } else {
    q.push('way["highway"~"^(motorway|trunk|primary)$"];', 'way["waterway"~"^(river|canal)$"];', 'way["railway"="rail"]["usage"="main"];');
  }
  if (tier !== 'city') q.push('wr["landuse"~"^(residential|commercial|industrial|retail)$"];');
  q.push('wr["natural"="water"];', 'wr["waterway"="riverbank"];', 'wr["landuse"~"^(reservoir|basin)$"];', 'way["natural"="coastline"];');
  if (tier !== 'wide') {
    q.push('wr["natural"~"^(wood|scrub|grassland|heath)$"];',
      'wr["landuse"~"^(forest|grass|meadow|recreation_ground|village_green|orchard|vineyard|cemetery|allotments)$"];',
      'wr["leisure"~"^(park|garden|pitch|golf_course)$"];');
  }
  return `[out:json][timeout:120][maxsize:1073741824][bbox:${box}];\n(\n  ${q.join('\n  ')}\n);\nout geom qt;`;
}

/** Asks one server. Returns the raw JSON text (parsed later, in the worker). */
async function askOverpass(url, body, signal) {
  const host = new URL(url).host;
  const res = await fetch(url, { method: 'POST', body, signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!res.ok) throw new Error(`${host}: HTTP ${res.status}`);
  const text = await res.text();
  const remark = text.slice(-600).match(/"remark"\s*:\s*"([^"]*)"/);
  if (remark && /error/i.test(remark[1])) throw new Error(`${host}: ${remark[1].slice(0, 120)}`);
  if (!/"elements"\s*:/.test(text.slice(0, 2000))) throw new Error(`${host}: unexpected answer`);
  return text;
}

/**
 * The map data, from the first server that answers. A second server is asked as
 * well when the first one is slow or fails, so a busy server costs seconds, not minutes.
 */
export function fetchOsm(bbox, tier, onTry = () => {}, { hedgeMs = 7000, timeoutMs = 150000, servers = OVERPASS, ask = askOverpass, street = false } = {}) {
  const body = 'data=' + encodeURIComponent(overpassQuery(bbox, tier, street));
  // begin with the server that answered last time
  servers = servers.slice();
  try { const i = servers.indexOf(localStorage.getItem('plastico.server')); if (i > 0) servers.unshift(...servers.splice(i, 1)); } catch { /* no storage */ }
  return new Promise((resolve, reject) => {
    const running = new Map();
    let next = 0, settled = false, lastError = null, hedge = 0;
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(hedge); for (const c of running.values()) c.abort(); fn(v); };
    const start = () => {
      if (settled || next >= servers.length) return;
      const url = servers[next++], host = new URL(url).host, ctl = new AbortController();
      running.set(url, ctl);
      onTry([...running.keys()].map((u) => new URL(u).host).join(' + '));
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      clearTimeout(hedge);
      hedge = setTimeout(start, hedgeMs);
      ask(url, body, ctl.signal).then((text) => { try { localStorage.setItem('plastico.server', url); } catch { /* no storage */ } finish(resolve, text); }, (err) => {
        lastError = err && err.name === 'AbortError' ? new Error(`${host}: timeout`) : err;
        running.delete(url);
        if (next < servers.length) start();
        else if (!running.size) finish(reject, lastError || new Error('Overpass unreachable'));
      }).finally(() => clearTimeout(timer));
    };
    start();
  });
}

const mercX = (lon, z) => (lon + 180) / 360 * 256 * 2 ** z;
const mercY = (lat, z) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 256 * 2 ** z;

async function loadTile(z, x, y) {
  const n = 2 ** z;
  const url = TERRAIN.replace('{z}', z).replace('{x}', ((x % n) + n) % n).replace('{y}', y);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchTile(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      return ctx.getImageData(0, 0, 256, 256).data;
    } catch (err) {
      if (attempt >= 2) throw new Error(`elevation tile ${z}/${x}/${y}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}

/**
 * Elevation grid covering bbox exactly, row 0 = south edge.
 * @param nLong number of samples along the longer side
 */
export async function fetchDem(bbox, widthM, heightM, nLong = 321, onProgress = () => {}) {
  const long = Math.max(widthM, heightM);
  const nx = Math.max(2, Math.round((nLong - 1) * widthM / long) + 1);
  const ny = Math.max(2, Math.round((nLong - 1) * heightM / long) + 1);
  const lat = (bbox.s + bbox.n) / 2;
  const spacing = long / (nLong - 1);
  let z = Math.ceil(Math.log2(156543.034 * Math.cos(lat * Math.PI / 180) / spacing));
  z = Math.max(4, Math.min(14, z));
  let tx0, tx1, ty0, ty1;
  for (;; z--) {
    tx0 = Math.floor((mercX(bbox.w, z) - 1) / 256); tx1 = Math.floor((mercX(bbox.e, z) + 1) / 256);
    ty0 = Math.floor((mercY(bbox.n, z) - 1) / 256); ty1 = Math.floor((mercY(bbox.s, z) + 1) / 256);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 42 || z <= 4) break;
  }
  const tw = tx1 - tx0 + 1, th = ty1 - ty0 + 1, MW = tw * 256, MH = th * 256;
  const mosaic = new Float32Array(MW * MH);
  let done = 0;
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
  const worker = async () => {
    for (;;) {
      const job = jobs.pop();
      if (!job) return;
      const [tx, ty] = job;
      const px = await loadTile(z, tx, ty);
      const ox = (tx - tx0) * 256, oy = (ty - ty0) * 256;
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const i = (y * 256 + x) * 4;
        mosaic[(oy + y) * MW + ox + x] = px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768;
      }
      onProgress(++done, tw * th);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));

  const data = new Float32Array(nx * ny);
  const sample = (gx, gy) => {
    const fx = Math.max(0, Math.min(MW - 1.001, gx - tx0 * 256 - 0.5));
    const fy = Math.max(0, Math.min(MH - 1.001, gy - ty0 * 256 - 0.5));
    const i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, k = j * MW + i;
    return (mosaic[k] * (1 - a) + mosaic[k + 1] * a) * (1 - b) + (mosaic[k + MW] * (1 - a) + mosaic[k + MW + 1] * a) * b;
  };
  for (let j = 0; j < ny; j++) {
    const gy = mercY(bbox.s + (bbox.n - bbox.s) * j / (ny - 1), z);
    for (let i = 0; i < nx; i++) {
      data[j * nx + i] = sample(mercX(bbox.w + (bbox.e - bbox.w) * i / (nx - 1), z), gy);
    }
  }
  // Close up, the grid is far finer than the survey behind the tiles (about 30 m, heights
  // in whole metres): slopes would come out as terraces. Blur over the survey's own grain.
  const tilePx = 156543.034 * Math.cos(lat * Math.PI / 180) / 2 ** z;
  if (spacing < 12) smooth(data, nx, ny, Math.min(26, 11 / spacing));
  else if (spacing < tilePx * 2 || z >= 12) smooth(data, nx, ny, 1);
  return { nx, ny, data, zoom: z, tiles: tw * th };
}

/** A soft blur of radius r cells (three box passes, close to a Gaussian). */
export function smooth(d, nx, ny, r = 1) {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(d.length);
  const pass = (src, dst, n, stride, lines, lineStride) => {
    for (let l = 0; l < lines; l++) {
      const o = l * lineStride;
      let sum = 0, cnt = 0;
      for (let i = 0; i <= Math.min(r, n - 1); i++) { sum += src[o + i * stride]; cnt++; }
      for (let i = 0; i < n; i++) {
        dst[o + i * stride] = sum / cnt;
        const add = i + r + 1, sub = i - r;
        if (add < n) { sum += src[o + add * stride]; cnt++; }
        if (sub >= 0) { sum -= src[o + sub * stride]; cnt--; }
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(d, tmp, nx, 1, ny, nx);      // along x
    pass(tmp, d, ny, nx, nx, 1);      // along y
  }
}

export async function searchPlace(q, lang) {
  const url = 'https://photon.komoot.io/api/?limit=6&q=' + encodeURIComponent(q) + (lang === 'en' ? '&lang=en' : '');
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  return (json.features || []).map((f) => {
    const p = f.properties || {};
    const parts = [p.name, p.city !== p.name ? p.city : null, p.state, p.country].filter(Boolean);
    return { label: parts.join(', '), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], extent: p.extent };
  });
}
