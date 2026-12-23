// node test/aerial.mjs - reading an aerial photo, on a small painted one.
import { vegetation, roofLook, isTile, findCars, leanOf, coarser, mainColours, placeTones } from '../app/src/core/aerial.js';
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
// a street 14 m wide at 0.25 m per pixel, seven cars, one zebra crossing masked out
{
  const w = 400, h = 200, px = new Uint8Array(w * h * 3), where = new Uint8Array(w * h), put = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set(c, 3 * (y * w + x)); };
  put(0, 0, w, h, [70, 96, 52]); put(0, 70, w, 126, [118, 116, 112]); for (let y = 66; y < 130; y++) for (let x = 0; x < w; x++) where[y * w + x] = 1;
  const at = [[40, 78], [62, 78], [120, 78], [200, 112], [260, 112], [320, 78], [350, 112]], paint = [[225, 225, 222], [40, 42, 46], [170, 40, 36], [232, 232, 230], [44, 60, 110], [30, 30, 32], [228, 228, 225]];
  at.forEach(([x, y], i) => put(x - 9, y - 4, x + 9, y + 4, paint[i]));
  const cars = findCars({ nx: w, ny: h, rgb: px }, 0.25, where, () => 0);
  ok(cars.length === 7 && at.every(([x, y]) => cars.some((c) => Math.hypot(c.p[0] - x, c.p[1] - y) < 4)), `every parked car is found, and nothing else: ${cars.length}`);
  const red = cars.find((c) => Math.hypot(c.p[0] - 120, c.p[1] - 78) < 4); ok(red && red.color === '#aa2824', 'a red car stays red');
}
// roofs photographed from the side: 0.3 m of shift per metre of height
{
  const w = 400, h = 400, px = new Uint8Array(w * h * 3).fill(120), put = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set(c, 3 * (y * w + x)); };
  const houses = [[60, 60, 24], [220, 70, 30], [80, 240, 18], [240, 250, 27]].map(([x, y, tall]) => { put(x, y, x + 50, y + 60, [90, 80, 70]); const d = Math.round(tall * 0.3 * 2); put(x - d, y + d, x + 50 - d, y + 60 + d, [180, 104, 76]); return { ring: [[x, y], [x + 50, y], [x + 50, y + 60], [x, y + 60]], h: tall }; });
  const [lx, ly] = leanOf({ nx: w, ny: h, rgb: px }, houses, 0.5);
  ok(Math.abs(lx * 0.5 + 0.3) < 0.08 && Math.abs(ly * 0.5 - 0.3) < 0.08, `the lean of the photo is found: ${(lx * 0.5).toFixed(2)}, ${(ly * 0.5).toFixed(2)}`);
}
ok(mainColours([[180, 100, 75], [178, 104, 78], [230, 228, 220], [228, 230, 222], [70, 72, 76]].map((rgb) => ({ rgb, w: 1 })), 6).length === 3, 'five roofs of three kinds give three colours');
{ const tones = placeTones(photo, [{ color: '#b0684c', area: 200 }], [], []); ok(/^#/.test(tones.green[0]) && tones.roofs.length === 1 && !tones.water, 'colours come from the photo only for what it shows'); }
ok(coarser(photo, 0.25, 0.5).nx === 100, 'a finer photo is averaged down for the greenery');
process.exit(bad ? 1 : 0);
