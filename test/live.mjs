// The living view: where the sun is, what a transit feed says, how cars find their way, the AR file.
import { sunAt, readVehicles, roadNet, measured, alongLine } from '../app/src/core/moving.js';
import { toUsdz } from '../app/src/core/usdz.js';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) bad++; };

console.log('\nthe sun');
const noon = sunAt(new Date('2026-06-21T11:30:00Z'), 45.46, 9.19), dawn = sunAt(new Date('2026-03-20T11:10:00Z'), 0, -78.5), night = sunAt(new Date('2026-12-24T23:00:00Z'), 45.46, 9.19);
ok(Math.abs(noon.el - 68) < 1 && Math.abs(noon.az - 180) < 6, `Milan, midsummer noon: ${noon.el.toFixed(1)}° high, due south (${noon.az.toFixed(0)}°)`);
ok(Math.abs(dawn.az - 90) < 1 && Math.abs(dawn.el) < 4, `Quito, equinox sunrise: due east (${dawn.az.toFixed(1)}°), on the horizon`);
ok(night.el < -50, `Milan, a winter midnight: far below the horizon (${night.el.toFixed(0)}°)`);

console.log('\na transit feed');
const enc = { v: (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); o.push(n ? b | 128 : b); } while (n); return o; }, s: (f, str) => { const b = [...new TextEncoder().encode(str)]; return [f * 8 + 2, ...enc.v(b.length), ...b]; }, m: (f, body) => [f * 8 + 2, ...enc.v(body.length), ...body], f: (f, x) => [f * 8 + 5, ...new Uint8Array(new Float32Array([x]).buffer)] };
const vehicle = (id, route, lat, lon, label) => enc.m(2, [...enc.s(1, id), ...enc.m(4, [...enc.m(1, [...enc.s(1, 'trip'), ...enc.s(5, route)]), ...enc.m(2, [...enc.f(1, lat), ...enc.f(2, lon), ...enc.f(3, 90)]), 5 * 8, ...enc.v(1797880824), ...enc.m(8, [...enc.s(1, id), ...enc.s(2, label)])])]);
const feed = Uint8Array.from([...enc.m(1, [...enc.s(1, '2.0')]), ...vehicle('a', '64', 41.9, 12.49, '3301'), ...vehicle('b', '8', 41.88, 12.47, '9104')]);
const got = readVehicles(feed);
ok(got.length === 2 && got[0].route === '64' && got[1].label === '9104', 'two vehicles, with line and number');
ok(Math.abs(got[0].lat - 41.9) < 1e-4 && Math.abs(got[1].lon - 12.47) < 1e-4 && got[0].bearing === 90 && got[0].time === 1797880824, 'positions, bearing and time are read');
ok(readVehicles(new Uint8Array([1, 2, 3, 255, 255])).length === 0, 'a broken feed gives nothing, without failing');

console.log('\ncars on the streets');
const net = roadNet([{ l: [[0, 0], [10, 0]], w: 1, cls: 'primary' }, { l: [[10, 0], [10, 10]], w: 1, cls: 'residential' }, { l: [[20, 0], [10, 0]], w: 1, cls: 'secondary', one: true }, { l: [[0, 5], [5, 5]], w: 1, cls: 'footway' }]);
ok(net.ways.length === 3, 'footways carry no cars');
const to = net.next(0, 1, () => 0.99), wrong = new Set(Array.from({ length: 40 }, (_, i) => net.next(0, 1, () => i / 40)[0]));
ok(to && to[0] === 1 && to[1] === 1, 'at the end of a street a car goes on into the next');
ok(!wrong.has(2), 'and never enters a one-way street against its direction');
ok(net.next(1, 1, () => 0.5) === null, 'a dead end sends it nowhere');
const m = measured([[0, 0], [3, 0], [3, 4]]), a = alongLine(m, 5);
ok(m.len === 7 && a.x === 3 && a.y === 2 && a.ty === 1, 'a point is found along a line, with its direction');

console.log('\nthe file for AR');
const cube = { id: 'buildings', color: '#ae6148', positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10]), indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) };
const z = toUsdz([cube], 'Prova'), dv = new DataView(z.buffer), nameLen = dv.getUint16(26, true), extra = dv.getUint16(28, true), text = new TextDecoder().decode(z.subarray(30 + nameLen + extra, 30 + nameLen + extra + 4000));
ok((30 + nameLen + extra) % 64 === 0 && dv.getUint16(8, true) === 0, 'stored without compression, starting at a multiple of 64 bytes');
ok(text.startsWith('#usda 1.0') && text.includes('metersPerUnit = 1') && text.includes('upAxis = "Y"'), 'in metres, y up');
ok((text.match(/\(0\.01, /g) || []).length > 0 && !text.includes('(10, '), 'millimetres became metres');
ok(text.split('point3f[] points = [')[1].split(']')[0].split('), (').length === 24, 'a box keeps its sharp edges: 24 corners, not 8');
if (bad) process.exit(1);
