// node tools/bake-hero.mjs — builds the model shown on the landing page from real map data (centre of Helsinki).
import { writeFileSync } from 'node:fs';
import Module from '../app/vendor/manifold/manifold.js';
import { buildModel } from '../app/src/core/build.js';
import { scene } from './place.mjs';

const M = await Module();
M.setup();
const [lon, lat, size] = (process.argv[2] || '24.9445,60.1705,600').split(',').map(Number);
const res = buildModel(M, { ...scene([lon, lat], size), params: { widthMm: 180 } });
const chunks = [], parts = [];
let offset = 0;
const push = (arr) => {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  const pad = (4 - (bytes.length % 4)) % 4;
  chunks.push(bytes, new Uint8Array(pad));
  const at = offset;
  offset += bytes.length + pad;
  return at;
};
for (const l of res.layers) {
  const small = l.positions.length / 3 < 65536;
  const idx = small ? Uint16Array.from(l.indices) : l.indices;
  parts.push({ id: l.id, k: l.k, key: l.key, color: l.color, glassFrom: l.glassFrom, nv: l.positions.length / 3, nt: l.indices.length / 3, small, pos: push(l.positions), idx: push(idx) });
}
const bin = new Uint8Array(offset);
let o = 0;
for (const c of chunks) { bin.set(c, o); o += c.length; }
const i = res.info;
writeFileSync(new URL('../landing/hero.bin', import.meta.url), bin);
writeFileSync(new URL('../landing/hero.json', import.meta.url), JSON.stringify({ info: { widthMm: i.widthMm, heightMm: i.heightMm, topMm: i.topMm, scale: Math.round(i.scale), buildings: i.buildings, windows: i.windows, mmPerM: i.mmPerM, trees: i.trees, vehicles: i.vehicles }, parts }));
console.log(`hero: ${parts.length} parts, ${res.layers.reduce((a, l) => a + l.indices.length / 3, 0)} triangles, ${(bin.length / 1024).toFixed(0)} kB, 1:${Math.round(i.scale)}`);
