// Shapes apart from colours, steps that follow the scale, ferry routes, printers.
import Module from '../app/vendor/manifold/manifold.js';
import { buildModel } from '../app/src/core/build.js';
import { FDM, RESIN, CUSTOM, printerBy } from '../app/src/core/printers.js';
import { gather, write3mf } from '../app/src/core/export.js';
import { unzipSync, strFromU8 } from '../app/vendor/fflate/browser.js';
const M = await Module(); M.setup();
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) bad++; };

// a plain shore, a street along it, two boats: drawn at two sizes
const place = (km) => {
  const c = [9, 45], ll = (x, y) => ({ lon: c[0] + x * km * 1000 / (111320 * Math.cos(c[1] * Math.PI / 180)), lat: c[1] + y * km * 1000 / 110540 }), a = ll(-0.5, -0.5), b = ll(0.5, 0.5);
  const way = (id, tags, pts) => ({ type: 'way', id, tags, geometry: pts.map((p) => ll(...p)) });
  return { bbox: { w: a.lon, s: a.lat, e: b.lon, n: b.lat }, dem: { nx: 21, ny: 21, data: new Float32Array(441).fill(200) }, elements: [
    way(1, { natural: 'water', name: 'Lago' }, [[-0.6, -0.6], [0.6, -0.6], [0.6, 0], [-0.6, 0], [-0.6, -0.6]]), way(2, { highway: 'primary' }, [[-0.6, 0.1], [0.6, 0.1]]),
    way(3, { route: 'ferry' }, [[-0.6, -0.3], [0.6, -0.3]]), way(4, { route: 'ferry' }, [[-0.6, -0.302], [0.6, -0.302]])] };
};
const make = (km, params) => buildModel(M, { ...place(km), params: { widthMm: 88, printer: 'resin', ...params } });
const top = (r, id) => { let z = -1; for (const l of r.layers) if (l.id === id) for (let i = 2; i < l.positions.length; i += 3) z = Math.max(z, l.positions[i]); return z; };
const near = make(0.5), far = make(3.5);
const bank = (r) => top(r, 'terrain') - Math.max(top(r, 'water'), top(r, 'sea')), step = (r) => Math.abs(top(r, 'roads') - top(r, 'terrain'));
ok(bank(far) > 0 && bank(far) < 0.25, `1:40,000: the shore is ${bank(far).toFixed(2)} mm above the water`);
ok(bank(far) < bank(near), `and lower than at 1:5,700 (${bank(near).toFixed(2)} mm)`);
ok(step(far) < 0.12, `1:40,000: streets lie ${step(far).toFixed(2)} mm from the ground, not in a trench`);
ok(far.layers.some((l) => l.id === 'ferries'), 'the ferry route is there');
ok(top(far, 'ferries') <= Math.max(top(far, 'water'), top(far, 'sea')) + 0.21, 'and lies in the water');
const quads = (r) => r.info.ferries; ok(quads(far) > 20 && quads(far) < 70, `two routes side by side are drawn once (${quads(far)} dashes)`);
ok(!make(3.5, { layers: { ferries: { on: false } } }).layers.some((l) => l.id === 'ferries'), 'and can be switched off');

const lv = near.info.live;
ok(lv && lv.n === 129 && lv.z.length === 129 * 129 && lv.roads.length >= 1 && lv.roads[0].cls === 'primary' && lv.ferries.length >= 1, 'the living view gets the ground, the streets and the ferry routes');
ok(Math.abs(lv.z[64 * 129 + 64] - top(near, 'terrain')) < 0.5, 'and its ground is the ground of the model');

// printers
const all = [...FDM, ...RESIN];
ok(new Set(all.map((p) => p.id)).size === all.length && all.every((p) => p.bed.length === 3 && p.bed.every((v) => v > 50)), `${FDM.length} filament and ${RESIN.length} resin printers, each with its build volume`);
ok(FDM.every((p) => p.nozzles['0.4'] && Object.values(p.nozzles).every((n) => n.length === 3 && n.every(Boolean))), 'every filament printer has machine, process and filament presets');
ok(printerBy('fdm', CUSTOM, { w: 300, d: 200, h: 100 }).bed.join() === '300,200,100', 'a printer of one\'s own takes the given measures');
const box = (id, k, color, x) => { const m = M.Manifold.cube([1, 1, 1]).translate(x, 0, 0).getMesh(); return { id, k, key: id + k, color, name: id, positions: Float32Array.from(m.vertProperties), indices: Uint32Array.from(m.triVerts) }; };
const parts = gather([box('roofs', 0, '#aa0000', 0), box('roofs', 1, '#AA0000', 2), box('roofs', 2, '#00aa00', 4), box('roads', 0, '#aa0000', 6)]);
ok(parts.length === 3 && parts[0].indices.length === 72 && Math.max(...parts[0].indices) < parts[0].positions.length / 3, 'parts of one layer with one colour are saved as one');
const kobra = FDM.find((p) => p.brand !== 'Bambu Lab'), n = kobra.nozzles['0.4'];
const zip = unzipSync(write3mf(parts, { title: 't' }, { flavor: 'bambu', filamentColors: true, profile: { bed: kobra.bed, nozzle: '0.4', printer: n[0], process: n[1], filament: n[2] } }).bytes);
ok(JSON.parse(strFromU8(zip['Metadata/project_settings.config'])).printer_settings_id === n[0], `the project names the chosen machine (${n[0]})`);
const own = unzipSync(write3mf(parts, { title: 't' }, { flavor: 'bambu', filamentColors: false, profile: { bed: [200, 200, 200], nozzle: '0.4' } }).bytes);
ok(!own['Metadata/project_settings.config'], 'and names none for a printer of one\'s own');
if (bad) process.exit(1);
