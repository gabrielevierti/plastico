// node test/detail.mjs — road markings, window openings and sloping roofs, on shapes small enough to reason about.
import Module from '../app/vendor/manifold/manifold.js';
import { roadMarkings, windowBoxes, boxesSolid, hipRoof, streetFurniture } from '../app/src/core/detail.js';

const M = await Module();
M.setup();
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const centre = (q) => [q.reduce((a, p) => a + p[0], 0) / q.length, q.reduce((a, p) => a + p[1], 0) / q.length];
const area = (q) => Math.abs(q.reduce((a, p, i) => { const n = q[(i + 1) % q.length]; return a + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;

// --- a T-junction: a main road running east-west, a side street coming up from the south -------------
const s = 0.6, lw = 0.42;
const main = { line: [[-60, 0], [0, 0], [60, 0]], w: 9 * s, width: 9, cls: 'secondary', lanes: 2, oneway: false };
const side = { line: [[0, -50], [0, 0]], w: 6 * s, width: 6, cls: 'residential', lanes: 0, oneway: false };
let mk = roadMarkings({ roads: [main, side], crossings: [{ p: [-30, 0] }], s, lw, edges: true });
const R = main.w / 2 * 1.25 + lw;
const stops = mk.blocks.filter((q) => Math.abs(centre(q)[0]) < 5 && centre(q)[1] < -1);
ok(stops.length === 1, `one stop line, on the street that ends (${stops.length})`);
if (stops.length) {
  const c = centre(stops[0]);
  ok(c[0] > 0.2 && c[0] < side.w / 2, `it is on the right of the driver coming up to the junction (x = ${c[0].toFixed(2)})`);
  ok(-c[1] > R && -c[1] < R + 2, `and just before the junction (${(-c[1]).toFixed(2)} mm from its centre, junction radius ${R.toFixed(2)})`);
}
const zebra = mk.blocks.filter((q) => Math.abs(centre(q)[0] + 30) < 2);
ok(zebra.length >= 4, `the crossing has ${zebra.length} stripes`);
ok(zebra.every((q) => { const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]); return Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys); }), 'stripes lie along the road, as painted');
ok(zebra.every((q) => Math.abs(centre(q)[1]) <= main.w / 2), 'stripes stay on the carriageway');
const lines = M.CrossSection.nonZero(mk.lines).subtract(M.CrossSection.nonZero(mk.clear));
const inJunction = lines.intersect(M.CrossSection.circle(R * 0.95, 32));
ok(inJunction.isEmpty() || inJunction.area() < 0.01, 'no line is painted across the junction');
const nearZebra = lines.intersect(M.CrossSection.square([3 * s, 20], true).translate([-30, 0]));
ok(nearZebra.isEmpty() || nearZebra.area() < 0.01, 'no line runs through the crossing');
const b = lines.bounds();
ok(b.min[1] > -main.w / 2 && b.max[1] < main.w / 2 && lines.area() > 20, 'centre and edge lines run along the main road only: the side street is too minor for a centre line');
ok(lines.decompose().length > 6, 'the centre line on the straight is broken into dashes');
// a hairpin: the centre line is unbroken through the bend
const bend = { line: Array.from({ length: 40 }, (_, k) => { const a = Math.PI * k / 39; return [15 * Math.cos(a), 15 * Math.sin(a)]; }), w: 9 * s, width: 9, cls: 'secondary', lanes: 2, oneway: false };
mk = roadMarkings({ roads: [bend], crossings: [], s, lw, edges: false });
ok(M.CrossSection.nonZero(mk.lines).decompose().length === 1, 'through a tight bend the centre line is unbroken');
// a one-way street: nothing down the middle
mk = roadMarkings({ roads: [{ ...main, oneway: true, lanes: 1 }], crossings: [], s, lw, edges: false });
ok(mk.lines.length === 0, 'a single one-way lane has no centre line');

// --- windows ----------------------------------------------------------------------------------------
const square = [[0, 0], [20, 0], [20, 10], [0, 10]];
const boxes = windowBoxes([square], 0, 9, { storey: 3, width: 1, height: 1.4, depth: 0.3, pitch: 2.6, margin: 0.9 }, (pts) => pts.map((p) => p[1] > 0)).cut;   // the south wall has a neighbour
ok(boxes.length > 0 && boxes.length % 3 === 0, `${boxes.length} openings in three rows`);
ok(boxes.every((w) => !(Math.abs(w.c[1]) < 1e-9)), 'none on the wall that has a neighbour');
const wall = M.Manifold.extrude(M.CrossSection.evenOdd([square]), 9);
const cutter = boxesSolid(M, boxes);
ok(cutter.status() === 'NoError' && Math.abs(cutter.volume() - boxes.length * 1 * 1.4 * 0.36) < 1e-3, 'all openings make one valid solid of the right volume');
const cut = wall.subtract(cutter);
ok(Math.abs(wall.volume() - cut.volume() - boxes.length * 1 * 1.4 * 0.3) < 1e-3, 'each opening removes exactly its recess from the wall');
ok(cut.decompose().length === 1 && cut.genus() === 0, 'the wall is still one solid, with no hole through it');

// with a door and balconies
const dressed = windowBoxes([square], 0, 9, { storey: 3, width: 1, height: 1.4, depth: 0.3, pitch: 2.6, margin: 0.9, door: true, balconies: { phase: 0, out: 0.5, rail: 0.9 } }, (pts) => pts.map(() => true));
const doors = dressed.cut.filter((w) => w.z0 < 0.1);
ok(doors.length === 1 && Math.abs(doors[0].c[0] - 10) < 1.4, 'one front door, in the middle of a long wall');
ok(dressed.add.length > 4 && dressed.add.every((w) => w.z0 > 2.5 && w.v0 < -0.4 && w.v1 > 0), `${dressed.add.length} balconies, none on the ground floor, all standing out from the wall`);
const dressedWall = wall.add(boxesSolid(M, dressed.add)).subtract(boxesSolid(M, dressed.cut));
ok(dressedWall.decompose().length === 1 && dressedWall.volume() > 0, 'door, windows and balconies leave one solid');

// --- street furniture -----------------------------------------------------------------------------------
const street = [{ line: [[-40, 0], [40, 0]], w: 6 }];
const things = streetFurniture(M, { items: [{ kind: 'lamp', p: [0, 5] }, { kind: 'bollard', p: [5, 4] }, { kind: 'signal', p: [10, 4] }, { kind: 'sign', p: [15, 4] }, { kind: 'stop', p: [20, 4] }, { kind: 'metro', p: [-20, 8] }, { kind: 'lamp', p: [0, 60] }],
  roads: street, s: 0.6, fine: 1, ground: () => 5, baseMm: 2, free: (pts) => pts.map((p) => p[1] < 50) });
ok(things.count === 6, 'six things placed, the one in a forbidden spot left out');
const dark = M.Manifold.union(things.solids[0]), red = M.Manifold.union(things.solids[1]);
ok(dark.status() === 'NoError' && dark.volume() > 0 && red.volume() > 0, 'poles in one colour, signs in another');
const lampTop = M.Manifold.union(things.solids[0]).intersect(M.Manifold.cube([4, 6, 40], true).translate(0, 4, 20)).boundingBox();
ok(lampTop.max[2] > 5 + 4 && lampTop.min[1] < 4.2, `the lamp stands ${(lampTop.max[2] - 5).toFixed(1)} mm tall and its arm reaches towards the street`);
ok(things.pits.length === 1, 'the underground entrance has a pit for its stairs');
const pit = things.pits[0].boundingBox(), stairs = dark.intersect(things.pits[0]);
ok(pit.min[2] < 5 - 1 && pit.min[2] >= 0.8, `the pit goes ${(5 - pit.min[2]).toFixed(2)} mm down and leaves the base whole`);
ok(stairs.volume() > 0 && stairs.boundingBox().max[2] < 5 + 1e-6 && stairs.decompose().length === 1, 'steps fill part of the pit, from the pavement down');
ok(dark.subtract(M.Manifold.cube([200, 200, 0.79], true).translate(0, 0, 0.395)).volume() > dark.volume() - 1e-9, 'nothing goes through the base');

// --- roofs ---------------------------------------------------------------------------------------------
const flatTop = (m, z0) => { const me = m.getMesh(), p = me.vertProperties, n = me.numProp; let up = 0, lvl = 0; for (let t = 0; t < me.triVerts.length; t += 3) { const [a, b2, c] = [me.triVerts[t] * n, me.triVerts[t + 1] * n, me.triVerts[t + 2] * n]; const ux = p[b2] - p[a], uy = p[b2 + 1] - p[a + 1], uz = p[b2 + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]; const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz); if (nz <= 0 || p[a + 2] < z0 + 1e-6) continue; up += nz / 2; if (nz / l > 0.999) lvl += nz / 2; } return lvl / up; };
// a square: the hipped roof is a pyramid, volume = base * height / 3
const sq = M.CrossSection.square([10, 10], true);
let roof = M.Manifold.union(hipRoof(M, sq, 5, 4, 5, 5));
ok(Math.abs(roof.volume() - 100 * 4 / 3) < 100 * 4 / 3 * 0.03, `a square gives a pyramid: volume ${roof.volume().toFixed(1)} (exact ${(400 / 3).toFixed(1)})`);
ok(flatTop(roof, 5) < 0.03, `its faces slope: ${(flatTop(roof, 5) * 100).toFixed(1)}% of the top is level`);
// an L with a courtyard in one wing
const L = M.CrossSection.evenOdd([[[0, 0], [24, 0], [24, 10], [10, 10], [10, 22], [0, 22]], [[3, 13], [7, 13], [7, 19], [3, 19]]]);
const pieces = hipRoof(M, L, 0, 3, 5, 5);
roof = M.Manifold.union(pieces);
const stepped = M.Manifold.union(Array.from({ length: 5 }, (_, k) => M.Manifold.extrude(L.offset(-(k + 1), 'Miter', 2), 0.6).translate(0, 0, k * 0.6)).filter((m) => !m.isEmpty()));
ok(roof.status() === 'NoError' && roof.decompose().length === 1, 'an L-shaped building with a courtyard gets one roof');
ok(roof.volume() > stepped.volume() * 1.1 && roof.subtract(M.Manifold.extrude(L, 3)).volume() < 1e-6, 'it fills the steps and stays over its own walls');
ok(flatTop(roof, 0) < 0.1, `mostly sloping faces: ${(flatTop(roof, 0) * 100).toFixed(1)}% of the top is level`);
ok(roof.boundingBox().max[2] > 2.4, `the ridge is reached (${roof.boundingBox().max[2].toFixed(2)} of 3)`);
console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
