// node test/advice.mjs - the printing advice shown next to the size settings.
import { printAdvice, BEDS, widestFit, fitsBed } from '../app/src/core/advice.js';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const base = { widthMm: 180, depthMm: 180, topMm: 20, mmPerM: 0.5, printer: 'fdm', nozzle: 0.4, detail: 0, bed: BEDS.fdm[0], city: true, info: { buildings: 100, tooSmall: 0, furniture: 0 } };
const keys = (c) => printAdvice({ ...base, ...c }).map((a) => a.key);
ok(keys({}).includes('okFdm') && !keys({}).includes('bed'), 'a 180 mm model on a 256 mm bed is fine');
const r = printAdvice({ ...base, printer: 'resin', bed: BEDS.resin[0] }).find((a) => a.key === 'bed');
ok(r && r.level === 'warn' && r.fix.width === 87, 'on a small resin bed it is not: 87 mm at most');
ok(fitsBed(87, 87, BEDS.resin[0]) && !fitsBed(88, 88, BEDS.resin[0]), 'and 87 mm does fit');
ok(widestFit(100, 200, BEDS.resin[0]) === 76, 'a tall model is turned to use the long side of the bed');
ok(keys({ info: { ...base.info, tooSmall: 40 } }).includes('smallNozzle'), 'small buildings left out: a finer nozzle is suggested');
ok(keys({ nozzle: 0.2, info: { ...base.info, tooSmall: 40 } }).includes('small'), 'with the finest nozzle already in: a larger print');
ok(keys({}).includes('thinLines') && !keys({ nozzle: 0.2 }).includes('thinLines'), 'single-line details are pointed out for 0.4 mm only');
ok(keys({ mmPerM: 0.2, detail: 2 }).includes('forced') && !keys({ mmPerM: 0.2 }).includes('forced'), 'detail pushed past the scale is flagged');
ok(keys({ printer: 'resin', topMm: 60, bed: BEDS.resin[3] }).includes('hollow'), 'a tall resin print should be hollowed');
process.exit(bad ? 1 : 0);
