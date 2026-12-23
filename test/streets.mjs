// node test/streets.mjs - parking and lanes: whatever the photo reading gets wrong, no car may block a street.
import { planStreets, measureLine, project } from '../app/src/core/streets.js';
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const corners = (c) => [[2.3, 0.95], [2.3, -0.95], [-2.3, -0.95], [-2.3, 0.95]].map(([x, y]) => [c.p[0] + Math.cos(c.ang) * x - Math.sin(c.ang) * y, c.p[1] + Math.sin(c.ang) * x + Math.cos(c.ang) * y]);
const street = (o = {}) => ({ id: 1, name: 'Via di prova', cls: 'residential', width: 6, oneway: false, park: {}, line: [[0, 0], [90, 4], [180, 0]], ...o });
const side = { id: 2, name: 'Traversa', cls: 'residential', width: 6, oneway: false, park: {}, line: [[90, 4], [92, -60]] };
const turned = (c) => { const a = Math.abs((c.ang % Math.PI + Math.PI) % Math.PI); return Math.min(a, Math.PI - a); };

// a comb of parked cars on the left, a line on the right, two on the move, and noise: crosswise, askew, in the middle
const cars = [];
for (let k = 0; k < 26; k++) if (k % 5) cars.push({ p: [12 + k * 6 + rnd(), 9.5 + rnd() * 1.4], ang: Math.PI / 2 + (rnd() - 0.5) * 0.5, color: '#ffffff', score: 0.6 });
for (let k = 0; k < 20; k++) if (k % 4) cars.push({ p: [10 + k * 8 + rnd(), -3.2 - rnd() * 1.2], ang: (rnd() - 0.5) * 0.3, color: '#202020', score: 0.6 });
cars.push({ p: [40, 0], ang: 0.05, color: '#aa0000', score: 0.5 }, { p: [140, 3.4], ang: 0.02, color: '#0000aa', score: 0.5 });
for (let k = 0; k < 14; k++) cars.push({ p: [8 + k * 12, 1 + rnd() * 2], ang: 0.6 + rnd() * 1.8, color: '#00ff00', score: 0.4 });
const roads = [street(), side], plan = planStreets({ roads, cars, crossings: [[60, 2.6]], trees: [{ p: [100, 10] }] });
const m = measureLine(roads[0].line), m2 = measureLine(side.line), half = plan.widths.get(1) / 2, parked = plan.bays.filter((b) => b.car).map((b) => ({ ...b, p: b.c }));
ok(half >= 3 && half <= 5, `both lanes keep their room: ${(half * 2).toFixed(1)} m`);
ok(parked.length >= 24, `most parked cars find a bay: ${parked.length} of 35`);
ok(parked.every((c) => corners(c).every((p) => project(m, p).gap > half - 0.15)), 'no parked car reaches into a lane');
ok(parked.every((c) => corners(c).every((p) => project(m2, p).gap > plan.widths.get(2) / 2 + 1)), 'the side street stays open');
const up = plan.bays.filter((b) => b.road === 0 && b.side === 0), down = plan.bays.filter((b) => b.road === 0 && b.side === 1);
ok(up.every((b) => b.kind === 'perpendicular') && down.every((b) => b.kind === 'parallel'), 'a comb on one side, a line on the other');
ok(plan.driving.length >= 2 && plan.driving.every((c) => turned(c) < 0.1 && corners(c).every((p) => project(m, p).gap < half)), `cars on the move point along their lane: ${plan.driving.length}`);
ok(![...parked, ...plan.driving].some((c) => c.car && c.car.color === '#00ff00' && project(m, c.p).gap < half) && !plan.driving.some((c) => c.color === '#00ff00' && turned(c) > 0.1), 'crosswise readings in the lanes are thrown away');
ok(plan.bays.every((b) => Math.abs(project(m, b.c).t - 60) > 3.4 || project(m, b.c).gap > 12), 'the zebra crossing is kept clear');
const off = planStreets({ roads: [street()], cars: cars.slice(0, 20).map((c) => ({ ...c, p: [c.p[0], c.p[1] - 3.2] })) });
ok(off.bays.filter((b) => b.car).length >= 15 && off.bays.every((b) => project(m, b.c).gap > 4), 'a row is still a row when map and photo are three metres apart');
const tagged = planStreets({ roads: [street({ park: { left: 'diagonal', right: 'no' } })] });
ok(tagged.bays.length > 40 && tagged.bays.every((b) => b.kind === 'diagonal' && b.side === 0), 'parking described on the map is drawn without a photo');
ok(planStreets({ roads: [street()] }).bays.length === 0, 'nothing known, nothing invented');
process.exit(bad ? 1 : 0);
