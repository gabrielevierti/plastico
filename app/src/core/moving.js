// What moves over a model, without the drawing: the sun, a transit feed, the net of streets. Runs anywhere.
const RAD = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, k) => a + (b - a) * k;

/** Where the sun stands: azimuth from north, clockwise, and height above the horizon, in degrees. */
export function sunAt(date, lat, lon) {
  const d = (date.getTime() - 946728000000) / 864e5, g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = ((18.697374558 + 24.06570982441908 * d) * 15 + lon) * RAD - ra, la = lat * RAD;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { az: (az / RAD + 360) % 360, el: el / RAD };
}

/** The few fields of a GTFS Realtime feed that place a vehicle. */
export function readVehicles(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), td = new TextDecoder();
  const each = (a, b, fn) => {
    let p = a;
    const varint = () => { let v = 0, sh = 0, c; do { c = bytes[p++]; if (sh < 49) v += (c & 127) * 2 ** sh; sh += 7; } while (c & 128 && p < b); return v; };
    while (p < b) {
      const tag = varint(), f = Math.floor(tag / 8), w = tag & 7;
      if (w === 0) fn(f, w, varint());
      else if (w === 2) { const n = varint(); fn(f, w, p, p + n); p += n; }
      else if (w === 5) { fn(f, w, p); p += 4; }
      else if (w === 1) { fn(f, w, p); p += 8; }
      else return;
    }
  };
  const str = (a, b) => td.decode(bytes.subarray(a, b)), out = [];
  each(0, bytes.length, (f, w, a, b) => {
    if (f !== 2 || w !== 2) return;
    const v = { id: '' };
    each(a, b, (f2, w2, a2, b2) => {
      if (f2 === 1 && w2 === 2) v.id = str(a2, b2);
      if (f2 !== 4 || w2 !== 2) return;
      each(a2, b2, (f3, w3, a3, b3) => {
        if (f3 === 1 && w3 === 2) each(a3, b3, (f4, w4, a4, b4) => { if (f4 === 5 && w4 === 2) v.route = str(a4, b4); });
        if (f3 === 2 && w3 === 2) each(a3, b3, (f4, w4, a4) => { if (w4 !== 5) return; const x = dv.getFloat32(a4, true); if (f4 === 1) v.lat = x; if (f4 === 2) v.lon = x; if (f4 === 3) v.bearing = x; if (f4 === 5) v.speed = x; });
        if (f3 === 5 && w3 === 0) v.time = a3;
        if (f3 === 8 && w3 === 2) each(a3, b3, (f4, w4, a4, b4) => { if (f4 === 2 && w4 === 2) v.label = str(a4, b4); if (f4 === 1 && w4 === 2 && !v.label) v.label = str(a4, b4); });
      });
    });
    if (Number.isFinite(v.lat) && Number.isFinite(v.lon)) out.push(v);
  });
  return out;
}

/** Open feeds with the position of every vehicle. Elsewhere trams and trains can only be simulated. */
export const TRANSIT = [
  { name: 'Roma Mobilità', box: [12.2, 41.65, 12.9, 42.1], url: 'https://romamobilita.it/sites/default/files/rome_rtgtfs_vehicle_positions_feed.pb' },
  { name: 'GTT Torino', box: [7.4, 44.9, 7.95, 45.25], url: 'https://percorsieorari.gtt.to.it/das_gtfsrt/vehicle_position.aspx' },
];

/** A line with its length known, to walk along. */
export function measured(l) {
  const at = [0]; for (let i = 1; i < l.length; i++) at.push(at[i - 1] + Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]));
  return { l, at, len: at[at.length - 1] };
}
export function alongLine(m, d) {
  d = clamp(d, 0, m.len); let i = 1; while (i < m.at.length - 1 && m.at[i] < d) i++;
  const a = m.l[i - 1], b = m.l[i], seg = m.at[i] - m.at[i - 1] || 1, k = (d - m.at[i - 1]) / seg;
  return { x: mix(a[0], b[0], k), y: mix(a[1], b[1], k), tx: (b[0] - a[0]) / seg, ty: (b[1] - a[1]) / seg };
}
const DRIVE = { motorway: [110, 45], trunk: [80, 50], primary: [45, 70], secondary: [40, 90], tertiary: [35, 120], unclassified: [30, 220], residential: [25, 260], living_street: [12, 400] };
const driveOf = (cls) => DRIVE[(cls || '').replace('_link', '')];

/** The streets as a net: which ways meet at the ends of which. Cars follow it, keeping to the right. */
export function roadNet(roads) {
  const ways = [], ends = new Map(), key = (p) => Math.round(p[0] * 4) + ':' + Math.round(p[1] * 4);
  for (const f of roads) { const dv = driveOf(f.cls); if (!dv || f.l.length < 2) continue; const m = measured(f.l); if (m.len < 0.5) continue; ways.push({ ...m, w: f.w, one: f.one, kmh: dv[0], gap: dv[1], name: f.name, cls: f.cls }); }
  ways.forEach((w, i) => { for (const [p, end] of [[w.l[0], 0], [w.l[w.l.length - 1], 1]]) { const k = key(p); if (!ends.has(k)) ends.set(k, []); ends.get(k).push([i, end]); } });
  /** Where a car that reaches the end of way i (travelling dir) may go on: [way, dir] or null. */
  const next = (i, dir, rnd) => {
    const w = ways[i], p = dir > 0 ? w.l[w.l.length - 1] : w.l[0];
    const open = (ends.get(key(p)) || []).filter(([j, end]) => j !== i && !(ways[j].one && end === 1));
    if (!open.length) return null;
    const [j, end] = open[Math.floor(rnd() * open.length)]; return [j, end === 0 ? 1 : -1];
  };
  return { ways, next };
}

