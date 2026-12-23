// node test/place.mjs - a real place: the centre of Helsinki, from an OpenStreetMap extract.
import Module from '../app/vendor/manifold/manifold.js';
import { buildModel } from '../app/src/core/build.js';
import { scene } from '../tools/place.mjs';
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const M = await Module(); M.setup();
/** every edge is used once in each direction: the solid is closed */
const closed = (l) => {
  const seen = new Map(), n = l.positions.length / 3;
  for (let t = 0; t < l.indices.length; t += 3) for (let k = 0; k < 3; k++) { const a = l.indices[t + k], b = l.indices[t + (k + 1) % 3]; seen.set(a * n + b, (seen.get(a * n + b) || 0) + 1); }
  for (const [e, c] of seen) { const a = Math.floor(e / n), b = e % n; if (seen.get(b * n + a) !== c) return false; }
  return true;
};
for (const [name, at, size, least] of [['quarter, 600 m', [24.9445, 60.1705], 600, 120], ['street corner, 200 m', [24.9465, 60.1680], 200, 8], ['whole centre, 900 m', [24.9445, 60.1705], 900, 220]]) {
  const r = buildModel(M, { ...scene(at, size), params: { widthMm: 180 } }), i = r.info;
  ok(i.buildings >= least && i.trees > 5, `${name}: ${i.buildings} buildings, ${i.trees} trees, 1:${Math.round(i.scale)}`);
  ok(r.layers.every(closed), `${name}: all ${r.layers.length} parts are closed solids`);
  ok(i.vehicles === 0 && !r.layers.some((l) => ['vehicles', 'boats', 'furniture'].includes(l.id)), `${name}: nothing invented`);
}
process.exit(bad ? 1 : 0);
