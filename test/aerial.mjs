// node test/aerial.mjs - reading an aerial photo, on a small painted one.
import { vegetation, roofLook, isTile } from '../app/src/core/aerial.js';
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const nx = 200, ny = 200, rgb = new Uint8Array(nx * ny * 3);
const box = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgb.set(c, 3 * (y * nx + x)); };
box(0, 0, 200, 200, [165, 160, 150]); box(10, 10, 60, 60, [98, 118, 72]); box(70, 10, 120, 60, [48, 64, 42]);
box(20, 100, 60, 140, [176, 104, 76]); box(20, 100, 60, 110, [40, 38, 42]); box(80, 100, 120, 140, [226, 224, 218]); box(150, 150, 154, 154, [98, 118, 72]);
const photo = { nx, ny, rgb }, v = vegetation(photo, 1), id = (p) => p, sq = (x, y) => [[x, y], [x + 40, y], [x + 40, y + 40], [x, y + 40]];
const area = (r) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
ok(v.lawns.length === 2 && v.lawns.every((r) => Math.abs(area(r) - 2500) < 250), 'two green areas, about the right size; a speck is ignored');
ok(v.trees.length > 30 && v.trees.every((t) => t.p[0] > 66 && t.p[0] < 124 && t.p[1] < 64), `trees only in the dark green: ${v.trees.length}`);
const red = roofLook(photo, sq(20, 100), id), pale = roofLook(photo, sq(80, 100), id);
ok(red.tiled > 0.9 && red.color === '#b0684c', 'a tiled roof is recognised, with a quarter of it in shade');
ok(pale.tiled === 0 && pale.color === '#e2e0da', 'a pale flat roof keeps its colour');
ok(!isTile(165, 160, 150) && !isTile(90, 88, 90), 'paving and asphalt are not tiles');
process.exit(bad ? 1 : 0);
