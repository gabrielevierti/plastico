// node test/run.mjs — checks the geometry pipeline and the exporters. No install needed.
import Module from '../app/vendor/manifold/manifold.js';
import { unzipSync, strFromU8 } from '../app/vendor/fflate/browser.js';
import { buildModel } from '../app/src/core/build.js';
import { seaPolygons } from '../app/src/core/coast.js';
import { signedArea } from '../app/src/core/geo.js';
import { parseColor, nearestColor } from '../app/src/core/osm.js';
import { write3mf, writeStlZip, filamentPlan } from '../app/src/core/export.js';
import { makeScene } from './scene.js';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { failed++; console.log('  FAIL ' + msg); } else console.log('  ok   ' + msg); };

let M = await Module();
M.setup();

console.log('coast');
{
  const r = { xmin: -10, ymin: -10, xmax: 10, ymax: 10 };
  let { sea } = seaPolygons([[[-20, 0], [20, 0]]], r);
  ok(sea.length === 1 && Math.abs(Math.abs(signedArea(sea[0])) - 200) < 1e-6 && sea[0].every((p) => p[1] <= 1e-9), 'sea lies south of an eastbound coast and is half the frame');
  ({ sea } = seaPolygons([[[20, 0], [-20, 0]]], r));
  ok(sea.length === 1 && sea[0].every((p) => p[1] >= -1e-9), 'a westbound coast puts the sea north');
  const res = seaPolygons([[[-2, -2], [2, -2], [2, 2], [-2, 2], [-2, -2]]], r);
  ok(res.sea.length === 1 && res.islands.length === 1 && Math.abs(signedArea(res.sea[0])) === 400, 'a lone island is surrounded by sea');
  ({ sea } = seaPolygons([[[5, 20], [5, 0], [-5, 0], [-5, 20]]], r));
  ok(sea.length === 1 && Math.abs(Math.abs(signedArea(sea[0])) - 100) < 1e-6, 'a bay entering from the north is 100');
  ({ sea } = seaPolygons([[[-5, 20], [-5, 0], [5, 0], [5, 20]]], r));
  ok(sea.length === 1 && Math.abs(Math.abs(signedArea(sea[0])) - 300) < 1e-6, 'a peninsula from the north leaves 300 of sea');
  ({ sea } = seaPolygons([[[-20, -5], [20, -5]].reverse(), [[-20, 5], [20, 5]]], r));
  ok(sea.length === 1 && Math.abs(Math.abs(signedArea(sea[0])) - 200) < 1e-6, 'a channel between two coasts is 200');
}

console.log('\ncolours');
ok(parseColor('#abc') === '#aabbcc' && parseColor('Red') === '#b5412f' && parseColor('nonsense') === null, 'colour tags are read');
ok(nearestColor(['#ffffff', '#b5553a', '#333333'], '#c9705a') === 1, 'a pinkish wall goes to the terracotta filament');
ok(filamentPlan([{ id: 'a', k: 0, color: '#AAAAAA' }, { id: 'b', k: 0, color: '#aaaaaa' }, { id: 'c', k: 0, color: '#000000' }]).slots.length === 2, 'parts with the same colour share a filament');

const circle = (scene, frac = 0.5) => {
  const b = scene.bbox, cx = (b.w + b.e) / 2, cy = (b.s + b.n) / 2, pts = [];
  for (let a = 0; a < 72; a++) pts.push([cx + Math.cos(a / 72 * 2 * Math.PI) * (b.e - b.w) * frac, cy + Math.sin(a / 72 * 2 * Math.PI) * (b.n - b.s) * frac]);
  return pts;
};
const V = { traffic: true, layers: { vehicles: { on: true } } };
const cases = [
  { name: 'town, 1.5 km', scene: {}, params: { layers: { boats: { on: true } } }, expect: ['terrain', 'green', 'water', 'rivers', 'sea', 'roads', 'paths', 'rails', 'buildings', 'roofs'], lake: true, files: true, wall: true, boats: true },
  { name: 'town with waves on the water', scene: {}, params: { waves: true, layers: { boats: { on: true } } }, expect: ['water', 'sea', 'boats'], boats: true },
  { name: 'neighbourhood, 380 m, with vehicles', scene: { sizeM: 380, center: [120, 40], n: 121 }, params: { ...V, facade: 'windows' }, expect: ['terrain', 'green', 'roads', 'paths', 'markings', 'rails', 'buildings', 'roofs', 'trees', 'vehicles'], rim: true, windows: true },
  { name: 'street corner, 190 m', scene: { sizeM: 190, center: [40, 0], n: 81 }, params: { traffic: true, layers: { ...V.layers, furniture: { on: true } }, facade: 'windows' }, expect: ['roads', 'paths', 'markings', 'rails', 'buildings', 'roofs', 'trees', 'vehicles', 'furniture'], twoRails: true, furniture: true },
  { name: 'round frame, flat base, no sea', scene: { sizeM: 900, center: [-100, 0] }, params: { layers: { terrain: { on: false }, sea: { on: false } } }, shape: circle, expect: ['terrain', 'roads', 'buildings'], round: true },
  { name: 'hillside with three terrain colours', scene: { sizeM: 900, center: [380, 420] }, params: { layers: { terrain: { colors: ['#d8d2c2', '#b9a98a', '#8c7a5e'] } } }, expect: ['terrain', 'green', 'trees'], bands: 3 },
  { name: 'stretched town, 12 km, no buildings', scene: { sizeM: 12000, n: 241, k: 8, center: [0, 40] }, params: { widthMm: 200, layers: { buildings: { on: false } } }, expect: ['terrain', 'roads', 'sea', 'urban'] },
  { name: 'one filament, close up: markings are engraved', scene: { sizeM: 190, center: [40, 0], n: 81 }, params: { layers: Object.fromEntries(['terrain', 'urban', 'green', 'water', 'rivers', 'sea', 'roads', 'paths', 'markings', 'rails', 'buildings', 'roofs', 'trees', 'vehicles', 'furniture', 'boats'].map((id) => [id, { colors: ['#e8e4da'] }])) }, expect: ['terrain', 'roads', 'buildings'], mono: true, engraved: true },
  { name: 'resin, 600 m: details from half the size', scene: { sizeM: 600, center: [120, 40] }, params: { printer: 'resin', facade: 'windows' }, expect: ['terrain', 'roads', 'markings', 'buildings'], windows: true },
  { name: 'filament, 600 m: too small for windows', scene: { sizeM: 600, center: [120, 40] }, params: {}, expect: ['terrain', 'roads', 'buildings'], noWindows: true },
  { name: 'filament, 600 m, detail turned up: windows appear, lines wider than a lane would allow do not', scene: { sizeM: 600, center: [120, 40] }, params: { detail: 2, facade: 'windows' }, expect: ['terrain', 'roads', 'buildings'], windows: true },
  { name: 'neighbourhood, detail turned down: plain blocks', scene: { sizeM: 380, center: [120, 40], n: 121 }, params: { detail: -2 }, expect: ['terrain', 'roads', 'buildings'], noWindows: true },
  { name: 'one filament', scene: { sizeM: 600, center: [120, 40] }, params: { layers: Object.fromEntries(['terrain', 'urban', 'green', 'water', 'rivers', 'sea', 'roads', 'paths', 'markings', 'rails', 'buildings', 'roofs', 'trees', 'vehicles', 'furniture', 'boats'].map((id) => [id, { colors: ['#e8e4da'] }])) }, expect: ['terrain', 'roads', 'buildings'], mono: true },
];

for (const cfg of cases) {
  console.log('\n' + cfg.name);
  M = await Module();   // a fresh instance per case keeps memory flat
  M.setup();
  const scene = makeScene(cfg.scene);
  const t0 = performance.now();
  const res = buildModel(M, { ...scene, shape: cfg.shape ? cfg.shape(scene) : undefined, params: { small: true, ...cfg.params, mono: !!cfg.mono } });
  const dt = performance.now() - t0;
  const i = res.info;
  console.log(`  ${dt.toFixed(0)} ms, 1:${i.scale.toFixed(0)}, ${i.widthMm.toFixed(0)} x ${i.heightMm.toFixed(0)} x ${i.topMm.toFixed(1)} mm, ` +
    `${i.buildings} buildings (${i.roofs} shaped roofs), ${i.trees} trees, ${i.vehicles} vehicles, ` +
    `${res.layers.reduce((a, l) => a + l.indices.length / 3, 0)} triangles`);
  console.log('  ' + res.layers.map((l) => `${l.key}:${l.volume.toFixed(0)}`).join('  '));
  const ids = new Set(res.layers.map((l) => l.id));
  ok(cfg.expect.every((id) => ids.has(id)), 'expected layers are present: ' + cfg.expect.join(' '));
  ok(res.layers.every((l) => l.volume > 0), 'every part has positive volume');
  const keys = Object.keys(res.solids);
  let worst = 0, pair = '';
  for (let a = 0; a < keys.length; a++) for (let b = a + 1; b < keys.length; b++) {
    const v = res.solids[keys[a]].intersect(res.solids[keys[b]]).volume();
    if (v > worst) { worst = v; pair = keys[a] + '/' + keys[b]; }
  }
  ok(worst < 0.05, `no two parts share volume (worst ${worst.toFixed(4)} mm3 ${pair})`);
  let inside = true;
  for (const l of res.layers) for (let p = 0; p < l.positions.length; p += 3) {
    if (Math.abs(l.positions[p]) > i.widthMm / 2 + 0.02 || Math.abs(l.positions[p + 1]) > i.heightMm / 2 + 0.02 || l.positions[p + 2] < -1e-3) { inside = false; break; }
  }
  ok(inside, 'everything stays inside the frame and above the bed');
  const sum = res.layers.reduce((a, l) => a + l.volume, 0);
  const uni = M.Manifold.union(keys.map((k) => res.solids[k]));
  ok(Math.abs(uni.volume() - sum) / sum < 1e-5, `sum of the parts equals their union (${sum.toFixed(0)} mm3)`);
  const pieces = uni.decompose().filter((p) => p.volume() > 1e-3);
  ok(pieces.length === 1, `the assembled model is one connected piece (${pieces.length})`);
  let closed = true;
  for (const l of res.layers) {
    const e = new Map();
    for (let t = 0; t < l.indices.length; t += 3) for (let c = 0; c < 3; c++) {
      const a = l.indices[t + c], b = l.indices[t + (c + 1) % 3];
      const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
      e.set(key, (e.get(key) || 0) + (a < b ? 1 : -1) + 1000);
    }
    for (const v of e.values()) if (v !== 2000) { closed = false; break; }
  }
  ok(closed, 'every mesh is watertight');
  if (cfg.round) {
    const t = res.layers.find((l) => l.id === 'terrain');
    let far = 0;
    for (let p = 0; p < t.positions.length; p += 3) far = Math.max(far, Math.hypot(t.positions[p], t.positions[p + 1]));
    ok(Math.abs(far - i.widthMm / 2) < 0.1, `the base is round (radius ${far.toFixed(2)} mm)`);
  }
  if (cfg.windows) {
    const glass = res.layers.filter((l) => l.id === 'buildings').reduce((a, l) => a + (l.indices.length - l.glassFrom) / 3, 0);
    ok(i.windows > 50 && glass >= i.windows * 6, `windows are cut into the walls: ${i.windows} openings, ${glass} faces marked as glass`);
    // an opening must be open to the outside: no bubble sealed inside a wall
    const sealed = keys.filter((k) => k.startsWith('buildings#')).reduce((a, k) => a + res.solids[k].decompose().filter((c) => c.volume() < 0).length, 0);
    ok(sealed === 0, 'no opening is sealed inside a wall');
  }
  if (cfg.furniture) {
    ok(i.furniture > 20 && ids.has('furniture'), `street furniture stands on the pavements: ${i.furniture} pieces`);
    const f = res.layers.filter((l) => l.id === 'furniture');
    ok(f.length === 2, 'poles in one colour, signs in another');
  }
  {
    // no slice of a building left standing alone at the edge of the model
    let thin = 0;
    for (const k of keys.filter((x) => x.startsWith('buildings#'))) for (const c of res.solids[k].decompose()) {
      const b = c.boundingBox(), edge = Math.max(Math.abs(b.min[0]), Math.abs(b.max[0])) > i.widthMm / 2 - 1.1 || Math.max(Math.abs(b.min[1]), Math.abs(b.max[1])) > i.heightMm / 2 - 1.1;
      if (edge && !cfg.shape && Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]) < 1.15) thin++;
    }
    ok(thin === 0, 'no slice of a building is left standing at the edge' + (thin ? ` (${thin})` : ''));
  }
  if (cfg.noWindows) ok(i.windows === 0 && !ids.has('markings'), 'no windows and no markings below their scale');
  if (cfg.engraved) ok(!ids.has('markings') && i.lod.markings, 'markings are not a part of their own: they are cut into the road');
  if (cfg.rim) {
    let far = 0;
    for (const l of res.layers) if (l.id !== 'terrain') for (let p = 0; p < l.positions.length; p += 3) far = Math.max(far, Math.abs(l.positions[p]), Math.abs(l.positions[p + 1]));
    ok(far <= i.widthMm / 2 - 0.99, `only terrain reaches the edge: the sides are one plain wall (others stop at ${far.toFixed(2)} mm of ${i.widthMm / 2})`);
  }
  if (cfg.wall) {
    const n = i.names.find((x) => x.name === 'Mura del castello');
    const hit = n && keys.filter((k) => k.startsWith('buildings#')).some((k) => res.solids[k].intersect(M.Manifold.cube([1, 0.5, 400], true).translate(n.ring[0][0] + 3, (n.ring[0][1] + n.ring[2][1]) / 2, 0)).volume() > 0.05);
    ok(!!hit, 'a wall thinner than 1 mm is thickened and kept, not dropped');
    ok(i.names.some((x) => x.name === 'Chiesa di San Demo'), 'named buildings are listed for the hover labels');
  }
  if (cfg.boats) {
    ok(i.boats > 3 && ids.has('boats'), `boats float on the lake and the sea: ${i.boats}`);
  }
  if (scene.aerial && i.lod.trees && !cfg.mono) ok(i.looked > i.buildings * 0.8 && i.trees > 100, `the photo is read: ${i.looked} roofs, ${i.trees} trees`);
  if (cfg.mono) ok(filamentPlan(res.layers).slots.length === 1, 'with one colour everywhere the model needs a single filament');
  if (cfg.bands) ok(res.layers.filter((l) => l.id === 'terrain').length === cfg.bands, `terrain is split into ${cfg.bands} elevation colours`);
  if (cfg.twoRails) ok(i.lod.twoRails && res.solids['rails#0'].decompose().length >= 4, 'each rail is drawn on its own');
  if (cfg.lake) {
    const lake = res.layers.find((l) => l.id === 'water');
    let zmax = -Infinity, flat = true, upArea = 0;
    const lp = lake.positions, li = lake.indices;
    for (let p = 2; p < lp.length; p += 3) zmax = Math.max(zmax, lp[p]);
    for (let t = 0; t < li.length; t += 3) {
      const [a, b, c] = [li[t] * 3, li[t + 1] * 3, li[t + 2] * 3];
      const nz = (lp[b] - lp[a]) * (lp[c + 1] - lp[a + 1]) - (lp[b + 1] - lp[a + 1]) * (lp[c] - lp[a]);
      if (nz > 1e-6) { upArea += nz / 2; if (Math.abs(lp[a + 2] - lp[b + 2]) > 1e-4 || Math.abs(lp[a + 2] - lp[c + 2]) > 1e-4) flat = false; }
    }
    ok(flat && upArea > 50, `lake and fountain surfaces are perfectly level (${upArea.toFixed(0)} mm2)`);
    ok(i.buildings > 200 && i.roofs > 100, 'buildings and shaped roofs were built');
    ok(res.layers.filter((l) => l.id === 'buildings').length >= 2 && res.layers.filter((l) => l.id === 'roofs').length >= 2, 'walls and roofs come in several colours');
  }
  if (cfg.files) {
    for (const flavor of ['bambu', 'standard']) {
      const { bytes, slots } = write3mf(res.layers, { title: 'test' }, { flavor, filamentColors: flavor === 'bambu' });
      const files = unzipSync(bytes);
      const names = Object.keys(files);
      const xml = strFromU8(files['3D/3dmodel.model']);
      const objs = (xml.match(/<object /g) || []).length, comps = (xml.match(/<component /g) || []).length;
      const tri = (xml.match(/<triangle /g) || []).length;
      ok(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/model_settings.config'].every((n) => names.includes(n)) &&
        objs === res.layers.length + 1 && comps === res.layers.length && tri === res.layers.reduce((a, l) => a + l.indices.length / 3, 0),
        `${flavor} 3MF: ${comps} parts in one object, ${tri} triangles, ${slots.length} filaments, ${(bytes.length / 1024).toFixed(0)} kB`);
      const cfgXml = strFromU8(files['Metadata/model_settings.config']);
      const ext = [...cfgXml.matchAll(/<part id="(\d+)"[\s\S]*?key="extruder" value="(\d+)"/g)];
      ok(ext.length === res.layers.length && Math.max(...ext.map((m) => +m[2])) === slots.length, 'every part carries a filament number');
      if (flavor === 'bambu') {
        ok(/name="Application">BambuStudio-/.test(xml) && /BambuStudio:3mfVersion/.test(xml), 'the file is marked for Bambu Studio');
        const ps = JSON.parse(strFromU8(files['Metadata/project_settings.config']));
        ok(ps.filament_colour.length === slots.length && ps.filament_colour.every((c) => /^#[0-9A-F]{6}$/.test(c)), 'filament colours are listed, one per slot');
        if (process.argv.includes('--write')) (await import('node:fs')).writeFileSync('/tmp/plastico-test.3mf', bytes);
      } else ok(!/BambuStudio/.test(xml) && /<basematerials/.test(xml), 'the plain file carries standard colours only');
    }
    const stl = unzipSync(writeStlZip(res.layers));
    const stlNames = Object.keys(stl).filter((n) => n.endsWith('.stl'));
    const first = stl[stlNames[0]];
    ok(stlNames.length === res.layers.length && 'colours.txt' in stl &&
      new DataView(first.buffer, first.byteOffset).getUint32(80, true) * 50 + 84 === first.length, 'STL zip: one consistent file per part, plus the colour list');
  }
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
