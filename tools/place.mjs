// The real place used by the landing page and the tests: the centre of Helsinki, from an OpenStreetMap extract
// (© OpenStreetMap contributors, ODbL). There is no elevation data in the extract, so the ground is level.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export const helsinki = () => JSON.parse(gunzipSync(readFileSync(new URL('../test/data/helsinki.json.gz', import.meta.url))).toString());

export function box([lon, lat], widthM, heightM = widthM) {
  const dy = heightM / 2 / 111320, dx = widthM / 2 / (111320 * Math.cos(lat * Math.PI / 180));
  return { w: lon - dx, e: lon + dx, s: lat - dy, n: lat + dy };
}
export const scene = (center, widthM, heightM) => ({ bbox: box(center, widthM, heightM), dem: { nx: 41, ny: 41, data: new Float32Array(41 * 41).fill(5) }, elements: helsinki().elements });
