import { outlineFromPixels, simplifyRing } from '../app/src/stencil.js';
const W = 200, H = 160;
const img = (fn, alpha) => { const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = fn(x, y); const i = 4 * (y * W + x); if (alpha) { d[i] = d[i + 1] = d[i + 2] = 30; d[i + 3] = v ? 255 : 0; } else { d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } } return d; };
const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const ringD = (x, y) => Math.hypot(x - 100, y - 80);
// a circle drawn with a 3 px dark line on white: the shape is the whole disc
let r = outlineFromPixels(img((x, y) => (Math.abs(ringD(x, y) - 60) < 1.5 ? 20 : 245)), W, H);
ok(r.ring && Math.abs(area(r.ring) - Math.PI / 4) < 0.03, `line circle, dark on light: disc area ${r.ring && area(r.ring).toFixed(3)} (pi/4 = 0.785), ${r.ring && r.ring.length} points`);
r = outlineFromPixels(img((x, y) => (Math.abs(ringD(x, y) - 60) < 1.5 ? 240 : 15)), W, H);
ok(r.ring && Math.abs(area(r.ring) - Math.PI / 4) < 0.03, 'line circle, light on dark');
r = outlineFromPixels(img((x, y) => (ringD(x, y) < 60 ? 10 : 250)), W, H);
ok(r.ring && Math.abs(area(r.ring) - Math.PI / 4) < 0.03, 'filled silhouette');
r = outlineFromPixels(img((x, y) => (x > 40 && x < 160 && y > 50 && y < 110), true), W, H);
ok(r.ring && Math.abs(r.aspect - 2) < 0.1 && r.ring.length <= 16 && r.ring.length >= 4, `transparent cut-out of a 2:1 rectangle: aspect ${r.aspect && r.aspect.toFixed(2)}, ${r.ring && r.ring.length} points`);
r = outlineFromPixels(img((x, y) => (Math.abs(y - 80) < 1.5 && x > 30 && x < 170 ? 20 : 245)), W, H);
ok(r.error === 'open', 'a single stroke is reported as not closed: ' + (r.error || 'no error'));
r = outlineFromPixels(img(() => 245), W, H);
ok(r.error === 'empty', 'a blank picture is reported as empty');
// a star keeps its points
const star = (x, y) => { const a = Math.atan2(y - 80, x - 100), d = ringD(x, y); return d < 40 + 25 * Math.cos(5 * a) ? 10 : 250; };
r = outlineFromPixels(img(star), W, H);
ok(r.ring && r.ring.length >= 15 && r.ring.length <= 140, `five-lobed shape: ${r.ring && r.ring.length} points`);
ok(simplifyRing(Array.from({ length: 400 }, (_, k) => [Math.cos(k / 400 * 6.2832) * 100, Math.sin(k / 400 * 6.2832) * 100]), 1, 24).length <= 24, 'simplifyRing respects the point limit');
process.exit(bad ? 1 : 0);
