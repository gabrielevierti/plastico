// What may go wrong at the printer, and what to change. No dependency on the browser.
import { fineness, detailFor } from './build.js';

/** Common beds, in mm. The first of each kind is the default. */
export const BEDS = {
  fdm: [['256 × 256 (P1, X1, A1)', 256, 256], ['180 × 180 (A1 mini)', 180, 180], ['220 × 220', 220, 220], ['350 × 320 (H2D)', 350, 320]],
  resin: [['153 × 87', 153, 87], ['143 × 89', 143, 89], ['218 × 123', 218, 123], ['298 × 164', 298, 164]],
};
export function fitsBed(w, d, bed) { return (w <= bed[1] + 0.01 && d <= bed[2] + 0.01) || (d <= bed[1] + 0.01 && w <= bed[2] + 0.01); }
/** The largest width at which a w x d model fits the bed, either way round. */
export function widestFit(w, d, bed) { return Math.floor(w * Math.max(Math.min(bed[1] / w, bed[2] / d), Math.min(bed[2] / w, bed[1] / d))); }

/**
 * @param c {widthMm, depthMm, topMm, mmPerM, printer, nozzle, detail, bed, city, info}  info may be missing before the first model
 * @returns [{level:'warn'|'tip'|'ok', key, vars, fix?:{width?|nozzle?|printer?|detail?}}]
 */
export function printAdvice(c) {
  const out = [], s = c.mmPerM, resin = c.printer === 'resin', fine = fineness(c.printer, c.nozzle);
  if (!fitsBed(c.widthMm, c.depthMm, c.bed)) out.push({ level: 'warn', key: 'bed', vars: { w: widestFit(c.widthMm, c.depthMm, c.bed) }, fix: { width: widestFit(c.widthMm, c.depthMm, c.bed) } });
  if (c.city) {
    const small = c.info ? c.info.tooSmall : 0;
    if (small) {
      const fix = !resin && c.nozzle > 0.2 ? { nozzle: 0.2 } : null;
      out.push({ level: small > c.info.buildings * 0.15 ? 'warn' : 'tip', key: fix ? 'smallNozzle' : 'small', vars: { n: small }, fix });
    }
    const lod = detailFor(s, fine, c.detail);
    if (!resin && c.nozzle >= 0.4 && (lod.markings || lod.furniture)) out.push({ level: 'tip', key: 'thinLines', vars: { mm: (0.42 * fine).toFixed(2) }, fix: { nozzle: 0.2 } });
    if (!resin && c.detail > 0 && s / fine < 0.33) out.push({ level: 'warn', key: 'forced', vars: {}, fix: { detail: 0 } });
    if (lod.furniture && c.info && c.info.furniture) out.push({ level: 'tip', key: 'fragile', vars: { mm: Math.max(0.25 * s, 0.8 * fine).toFixed(1) } });
  }
  if (resin && c.topMm > 25) out.push({ level: 'tip', key: 'hollow', vars: {} });
  if (!out.some((a) => a.level === 'warn')) out.unshift({ level: 'ok', key: resin ? 'okResin' : 'okFdm', vars: { n: c.nozzle } });
  return out;
}
