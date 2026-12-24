// A model as a USDZ file, for AR Quick Look on iPhone and iPad: true size, in metres, y up.
import { zipSync, strToU8 } from '../../vendor/fflate/browser.js';

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (hex) => [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(', ');

/** Vertices are shared where the surface is smooth and split where it folds, so walls stay sharp and hills soft. */
function shaded(positions, indices) {
  const seen = new Map(), P = [], N = [], I = new Uint32Array(indices.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2], vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const len = Math.hypot(nx, ny, nz) || 1, area = len; nx /= len; ny /= len; nz /= len;
    const bucket = (Math.round(nx * 2) + 2) * 25 + (Math.round(ny * 2) + 2) * 5 + Math.round(nz * 2) + 2;
    for (let k = 0; k < 3; k++) {
      const vi = indices[t + k], key = vi * 125 + bucket; let j = seen.get(key);
      if (j === undefined) { j = P.length / 3; seen.set(key, j); P.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]); N.push(0, 0, 0); }
      N[j * 3] += nx * area; N[j * 3 + 1] += ny * area; N[j * 3 + 2] += nz * area; I[t + k] = j;
    }
  }
  return { P, N, I };
}

/** Vertices that fall in the same small cell become one; triangles that collapse are dropped. */
function clustered(positions, indices, cell) {
  const map = new Map(), to = new Uint32Array(positions.length / 3), P = [], I = [];
  for (let v = 0; v < to.length; v++) {
    const x = Math.round(positions[v * 3] / cell), y = Math.round(positions[v * 3 + 1] / cell), z = Math.round(positions[v * 3 + 2] / cell), key = (x + 4096) * 67108864 + (y + 4096) * 8192 + (z + 4096);
    let j = map.get(key); if (j === undefined) { j = P.length / 3; map.set(key, j); P.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]); }
    to[v] = j;
  }
  for (let t = 0; t < indices.length; t += 3) { const a = to[indices[t]], b = to[indices[t + 1]], c = to[indices[t + 2]]; if (a !== b && b !== c && a !== c) I.push(a, b, c); }
  return { positions: Float32Array.from(P), indices: Uint32Array.from(I) };
}
/** A phone holds a model on the table more easily when it is light: detail finer than the eye sees at arm's length goes. */
export function lightened(parts, budget = 260000) {
  const count = (list) => list.reduce((a, l) => a + l.indices.length / 3, 0);
  let out = parts;
  for (let cell = 0.12; count(out) > budget && cell < 1.3; cell *= 1.45) out = parts.map((l) => ({ ...l, ...clustered(l.positions, l.indices, cell) })).filter((l) => l.indices.length);
  return out;
}

/** parts: [{ id, color, positions (mm, z up), indices }] */
export function toUsdz(parts, name = 'Plastico') {
  const out = ['#usda 1.0\n(\n    customLayerData = {\n        string creator = "Plastico"\n    }\n    defaultPrim = "Root"\n    metersPerUnit = 1\n    upAxis = "Y"\n)\n\ndef Xform "Root"\n{\n    def Scope "Materials"\n    {\n'];
  parts.forEach((l, i) => out.push(`        def Material "M${i}"\n        {\n            token outputs:surface.connect = </Root/Materials/M${i}/Surface.outputs:surface>\n\n            def Shader "Surface"\n            {\n                uniform token info:id = "UsdPreviewSurface"\n                color3f inputs:diffuseColor = (${rgb(l.color)})\n                float inputs:metallic = 0\n                float inputs:roughness = ${/^(water|sea|rivers)$/.test(l.id) ? 0.25 : 0.8}\n                token outputs:surface\n            }\n        }\n`));
  out.push('    }\n');
  const f = (v) => (Math.round(v * 10) / 10000).toString();      // mm to m, a tenth of a millimetre fine
  parts.forEach((l, i) => {
    const { P, N, I } = shaded(l.positions, l.indices), n = P.length / 3, pts = new Array(n), nor = new Array(n);
    for (let j = 0; j < n; j++) {
      pts[j] = `(${f(P[j * 3])}, ${f(P[j * 3 + 2])}, ${f(-P[j * 3 + 1])})`;
      const x = N[j * 3], y = N[j * 3 + 1], z = N[j * 3 + 2], len = Math.hypot(x, y, z) || 1;
      nor[j] = `(${(x / len).toFixed(3)}, ${(z / len).toFixed(3)}, ${(-y / len).toFixed(3)})`;
    }
    out.push(`\n    def Mesh "P${i}_${l.id}" (\n        prepend apiSchemas = ["MaterialBindingAPI"]\n    )\n    {\n        int[] faceVertexCounts = [${new Array(I.length / 3).fill(3).join(', ')}]\n        int[] faceVertexIndices = [${Array.prototype.join.call(I, ', ')}]\n        rel material:binding = </Root/Materials/M${i}>\n        normal3f[] normals = [${nor.join(', ')}] (\n            interpolation = "vertex"\n        )\n        point3f[] points = [${pts.join(', ')}]\n        uniform token subdivisionScheme = "none"\n    }\n`);
  });
  out.push('}\n');
  const file = strToU8(out.join('')), fname = name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) + '.usda';
  // inside a USDZ every file must begin at a multiple of 64 bytes
  const pad = (64 - ((34 + fname.length) & 63)) & 63;
  return zipSync({ [fname]: [file, { extra: { 0x1986: new Uint8Array(pad) } }] }, { level: 0 });
}
