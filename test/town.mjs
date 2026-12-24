// A town on level land: no hills where there are only roofs, monuments left plain, nothing hanging in the air,
// tram tracks in their own strip, and no cars or lamp posts unless asked for.
import Module from '../app/vendor/manifold/manifold.js';
import { buildModel } from '../app/src/core/build.js';
import { groundUnderHouses, paintRings } from '../app/src/core/geo.js';
import { isMonument } from '../app/src/core/osm.js';
const M = await Module(); M.setup();
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) bad++; };

console.log('the ground under the houses');
{
  const n = 301, cell = 2, flat = new Float32Array(n * n), built = new Uint8Array(n * n);
  let seed = 3; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) flat[j * n + i] = 120 + i * cell * 0.004 + Math.round(rnd() * 2);            // level land that rises 2.4 m across, surveyed in whole metres
  paintRings(built, n, n, 0, 0, 600, 600, [[[240, 240], [360, 240], [360, 330], [240, 330]], [[60, 60], [110, 60], [110, 100], [60, 100]]]);
  ok(built[142 * n + 150] === 1 && built[20 * n + 20] === 0 && built[40 * n + 42] === 1, 'the footprints are marked on the grid of heights');
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i * cell, y = j * cell, d = Math.max(Math.abs(x - 300) - 60, Math.abs(y - 285) - 45); flat[j * n + i] += 45 * Math.max(0, Math.min(1, 1 - d / 30)); }      // a cathedral, as the survey sees it
  const before = flat[142 * n + 150], got = groundUnderHouses(flat, n, n, built, cell);
  let lo = Infinity, hi = -Infinity; for (const v of flat) { if (v < lo) lo = v; if (v > hi) hi = v; }
  ok(before > 160 && got >= 0 && hi - lo < 4.5, `a 45 m roof on level land is no hill: ${(hi - lo).toFixed(1)} m of relief left`);
  ok(Math.abs(flat[150 * n + 280] - flat[150 * n + 20] - 2.1) < 1.2, 'the true fall of the land is kept');
  const hill = new Float32Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) hill[j * n + i] = 200 + 90 * Math.exp(-((i - 150) ** 2 + (j - 150) ** 2) / 9000);
  const top = hill[150 * n + 150];
  ok(groundUnderHouses(hill, n, n, built, cell) === -1 && hill[150 * n + 150] === top, 'a town on a hill keeps its hill');
}

const c = [9.19, 45.464], ll = (x, y) => ({ lon: c[0] + x / (111320 * Math.cos(c[1] * Math.PI / 180)), lat: c[1] + y / 110540 });
const way = (id, tags, pts) => ({ type: 'way', id, tags, geometry: pts.concat(tags.highway || tags.railway ? [] : [pts[0]]).map((p) => ll(...p)) });
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const scene = (elements, bump) => {
  const a = ll(-200, -200), b = ll(200, 200), n = 101, data = new Float32Array(n * n).fill(120);
  if (bump) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i * 4 - 200, y = j * 4 - 200; data[j * n + i] += 40 * Math.exp(-(((x + 60) / 45) ** 2 + ((y - 40) / 45) ** 2)); }
  return { bbox: { w: a.lon, s: a.lat, e: b.lon, n: b.lat }, dem: { nx: n, ny: n, data }, elements };
};
const make = (elements, params, bump) => buildModel(M, { ...scene(elements, bump), params: { widthMm: 130, printer: 'resin', ...params } });
const span = (r, id) => { let lo = Infinity, hi = -Infinity; for (const l of r.layers) if (l.id === id) for (let i = 2; i < l.positions.length; i += 3) { lo = Math.min(lo, l.positions[i]); hi = Math.max(hi, l.positions[i]); } return [lo, hi]; };
const tris = (r, id) => r.layers.filter((l) => l.id === id).reduce((n, l) => n + l.indices.length / 3, 0);

console.log('a cathedral on a square');
{
  const church = (kind) => [way(1, { building: kind, 'building:levels': '8', name: 'Duomo' }, box(-120, 0, 120, 80)), way(5, { highway: 'residential' }, [[-190, -60], [190, -60]])];
  const dome = make(church('cathedral'), {}, true), flats = make(church('apartments'), {}, true);
  const [g0, g1] = span(dome, 'terrain');
  ok(dome.info.levelled && g0 === 0 && g1 - 2 < 0.6, `the square stays level under it (${(g1 - 2).toFixed(2)} mm of relief above the 2 mm base), though the survey shows a 40 m hill`);
  ok(tris(dome, 'buildings') < tris(flats, 'buildings') * 0.7, `its walls are left plain: ${tris(dome, 'buildings')} triangles, ${tris(flats, 'buildings')} with storey lines`);
  ok(isMonument({ building: 'yes', historic: 'castle' }) && isMonument({ building: 'yes', amenity: 'place_of_worship' }) && !isMonument({ building: 'apartments' }) && !isMonument({ building: 'yes' }), 'castles and churches are known as such, houses are not');
  const win = make(church('cathedral'), { facade: 'windows' }), winFlats = make(church('apartments'), { facade: 'windows' });
  ok(!(win.info.windows > 0) && winFlats.info.windows > 10, `and get no drawn windows (${win.info.windows || 0}, a block of flats ${winFlats.info.windows})`);
}

console.log('a tower in parts');
{
  // the map gives the shaft up to 20 m and the lantern from 32 m: the piece between was never drawn
  const els = [way(1, { building: 'castle', name: 'Torre' }, box(-20, -20, 40, 40)), way(2, { 'building:part': 'yes', height: '20' }, box(-20, -20, 40, 40)), way(3, { 'building:part': 'yes', min_height: '32', height: '44' }, box(-8, -8, 16, 16)),
    way(4, { 'building:part': 'yes', min_height: '10', height: '14' }, box(60, 60, 20, 20))];
  const r = make(els);
  const parts = M.Manifold.union(r.layers.filter((l) => l.id === 'buildings' || l.id === 'roofs').map((l) => new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: l.positions, triVerts: l.indices })))).decompose();
  ok(r.info.propped === 2, `the lantern is carried down to the shaft and the lone piece down to the ground (${r.info.propped} propped)`);
  ok(parts.length === 2, `nothing hangs in the air: ${parts.length} solids for two buildings`);
}

console.log('a tramway through a park');
{
  const els = [way(1, { leisure: 'park' }, box(-180, -180, 360, 360)), way(2, { railway: 'tram' }, [[-190, 0], [190, 0]])];
  const r = make(els), road = r.layers.filter((l) => l.id === 'roads');
  let w = 0; for (const l of road) { let lo = Infinity, hi = -Infinity; for (let i = 1; i < l.positions.length; i += 3) { lo = Math.min(lo, l.positions[i]); hi = Math.max(hi, l.positions[i]); } w = Math.max(w, hi - lo); }
  ok(road.length > 0 && w > 0.6 && w < 2.2, `the tracks lie in a paved strip ${w.toFixed(2)} mm wide, not on the grass`);
  ok(r.layers.some((l) => l.id === 'rails'), 'and the rails are still there');
}

console.log('no small things');
{
  const els = [way(1, { building: 'apartments', 'building:levels': '5' }, box(-60, 20, 50, 30)), way(2, { highway: 'residential', 'parking:both': 'parallel' }, [[-190, 0], [190, 0]]), { type: 'node', id: 9, ...ll(0, 6), tags: { highway: 'street_lamp' } }];
  const r = make(els, { traffic: true, layers: { vehicles: { on: true }, furniture: { on: true } } });
  ok(!r.layers.some((l) => ['vehicles', 'furniture', 'boats'].includes(l.id)), 'cars, lamp posts and boats are not part of the model');
}
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
