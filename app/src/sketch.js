// The small table shown while a model is made. It draws the chosen place itself: first the map that was
// framed, then the land, the water, the streets, the houses and the trees, each when its turn comes.
const ORDER = ['net', 'parse', 'terrain', 'footprints', 'green', 'rivers', 'roads', 'water', 'buildings', 'trees', 'barriers', 'vehicles', 'furniture', 'boats', 'assemble', 'meshes'];
const NEED = { map: 'net', land: 'terrain', green: 'green', rivers: 'rivers', roads: 'roads', water: 'water', buildings: 'buildings', trees: 'trees', boats: 'vehicles' };
const shade = (hex, k) => { const c = [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)))); return `rgb(${c})`; };

export class SketchTable {
  constructor(canvas) { this.cv = canvas; this.g = canvas.getContext('2d'); this.reset(); }
  reset(map = null, ratio = 1) { this.map = map; this.ratio = ratio; this.data = null; this.on = {}; this.at = 'net'; this.on.map = performance.now(); this.wake(); }
  setData(d) { this.data = d; this.ratio = d.ratio; this.stage(this.at); }
  /** colours: { layer: [hex, ...] } */
  setColours(c) { this.col = c; }
  stage(key) {
    const i = ORDER.indexOf(key); if (i < 0) return;
    this.at = key; let wait = 0;
    for (const [part, need] of Object.entries(NEED)) if (!this.on[part] && ORDER.indexOf(need) <= i && (this.data || part === 'map')) { this.on[part] = performance.now() + wait; wait += 160; }
    this.wake();
  }
  wake() { if (!this.raf) this.raf = requestAnimationFrame(() => this.frame()); }
  frame() {
    this.raf = 0;
    if (!this.cv.isConnected || !this.cv.clientWidth) return;
    this.draw(performance.now());
    if (Object.values(this.on).some((t) => performance.now() - t < 1000) || (this.on.boats && !matchMedia('(prefers-reduced-motion: reduce)').matches)) this.wake();
  }
  grown(part, now) { const t = this.on[part]; if (!t) return 0; const v = Math.max(0, Math.min(1, (now - t) / 800)); return 1 - (1 - v) ** 3; }

  draw(now) {
    const { cv, g, data: d } = this, dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const r = Math.max(0.3, Math.min(3, this.ratio || 1)), S = Math.min(W * 0.96 / ((1 + r) * 0.8), H * 0.80 / ((1 + r) * 0.42)), cx = W / 2, cy = H * 0.56, thick = S * 0.055;
    const col = (id, k = 0) => { const c = (this.col && this.col[id]) || ['#d9d2c2']; return c[Math.min(k, c.length - 1)]; };
    const land = this.grown('land', now), zk = 1.3 * land;
    const z = (u, v) => { if (!d || !zk) return 0; const x = Math.max(0, Math.min(1, u + 0.5)) * (d.n - 1), y = Math.max(0, Math.min(1, v / r + 0.5)) * (d.n - 1), i = Math.min(d.n - 2, x | 0), j = Math.min(d.n - 2, y | 0), a = x - i, b = y - j, q = d.z; return ((q[j * d.n + i] * (1 - a) + q[j * d.n + i + 1] * a) * (1 - b) + (q[(j + 1) * d.n + i] * (1 - a) + q[(j + 1) * d.n + i + 1] * a) * b) * zk; };
    const P = (u, v, h = 0) => [cx + (u + v) * S * 0.8, cy + (u - v) * S * 0.42 - (z(u, v) + h) * S * 0.9];
    const path = (pts, h) => { pts.forEach((p, i) => { const q = P(p[0], p[1], h); if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); }); };
    const poly = (pts, fill, h = 0) => { g.beginPath(); path(pts, h); g.closePath(); g.fillStyle = fill; g.fill(); };
    // the shadow, the two visible sides, the top
    g.fillStyle = 'rgba(23,53,45,.10)'; g.beginPath(); g.ellipse(cx, cy + S * 0.21 * (1 + r) + thick * 1.1, S * 0.4 * (1 + r), S * 0.07 * (1 + r), 0, 0, 7); g.fill();
    const n = 28, edge = (f) => Array.from({ length: n + 1 }, (_, i) => f(i / n - 0.5)), south = edge((t) => [t, -r / 2]), east = edge((t) => [0.5, t * r]);
    for (const [line, k] of [[south, 0.86], [east, 0.7]]) {
      g.beginPath(); path(line, 0); for (const p of line.slice().reverse()) { const flat = [cx + (p[0] + p[1]) * S * 0.8, cy + (p[0] - p[1]) * S * 0.42 + thick]; g.lineTo(flat[0], flat[1]); }
      g.closePath(); g.fillStyle = shade(col('terrain'), k); g.fill();
    }
    const rim = [...south, ...east, ...edge((t) => [-t, r / 2]), ...edge((t) => [-0.5, -t * r])];
    poly(rim, col('terrain'));
    g.save(); g.beginPath(); path(rim, 0); g.closePath(); g.clip();
    if (this.map && land < 1) {
      g.save(); g.globalAlpha = this.grown('map', now) * (1 - land);
      const a = P(-0.5, r / 2), b = P(0.5, r / 2), c = P(-0.5, -r / 2), w = this.map.width, h = this.map.height;
      g.transform((b[0] - a[0]) / w, (b[1] - a[1]) / w, (c[0] - a[0]) / h, (c[1] - a[1]) / h, a[0], a[1]); g.drawImage(this.map, 0, 0); g.restore();
    }
    if (d && land) {
      // light and shade on the relief
      g.globalAlpha = land; const m = d.n - 1;
      for (let j = m - 1; j >= 0; j--) for (let i = 0; i < m; i++) { const a = d.z[j * d.n + i], s = ((d.z[j * d.n + i + 1] - a) - (d.z[(j + 1) * d.n + i] - a)) * m * 0.9, u = i / m - 0.5, v = (j / m - 0.5) * r, e = 1 / m; if (Math.abs(s) < 0.02) continue; poly([[u, v], [u + e, v], [u + e, v + e * r], [u, v + e * r]], s > 0 ? `rgba(20,30,20,${Math.min(0.28, s * 0.3)})` : `rgba(255,255,245,${Math.min(0.35, -s * 0.35)})`); }
      const fade = (part, fn) => { const t = this.grown(part, now); if (t) { g.globalAlpha = Math.min(1, t * 1.4); fn(t); g.globalAlpha = 1; } };
      const area = (f, fill) => { g.beginPath(); for (const ring of f.r) { path(ring, 0); g.closePath(); } g.fillStyle = fill; g.fill('evenodd'); };
      const line = (pts, w, c) => { g.beginPath(); path(pts, 0); g.lineWidth = w; g.strokeStyle = c; g.lineJoin = g.lineCap = 'round'; g.stroke(); };
      fade('green', () => { for (const f of d.green) area(f, col('green', f.k)); });
      fade('rivers', () => { for (const f of d.rivers) line(f, 1.6, col('rivers')); });
      fade('water', () => { for (const f of d.water) area(f, col('water')); g.setLineDash([4, 4]); for (const f of d.ferries) line(f, 1, 'rgba(255,255,255,.75)'); g.setLineDash([]); });
      fade('roads', () => { for (const f of d.roads) line(f.l, Math.max(0.8, f.w * S * 0.7), col('roads')); for (const f of d.rails) line(f, 1, col('rails')); });
    }
    g.restore();
    if (!d) return;
    // houses and trees, from the back to the front
    const up = this.grown('buildings', now), grow = this.grown('trees', now), things = [];
    if (up) for (const b of d.buildings) { const c = b.r.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map((v) => v / b.r.length); if (Math.abs(c[0]) < 0.49 && Math.abs(c[1]) < r * 0.49) things.push([c[0] - c[1], b, c]); }
    if (grow) for (const t of d.trees) if (Math.abs(t[0]) < 0.49 && Math.abs(t[1]) < r * 0.49) things.push([t[0] - t[1], null, t]);
    things.sort((a, b) => a[0] - b[0]);
    const tall = 1.25;
    things.forEach(([, b, c], i) => {
      if (!b) { const p = P(c[0], c[1]), q = Math.max(1.4, S * 0.0085) * grow; g.fillStyle = col('trees', i % 3 ? 0 : 1); g.beginPath(); g.arc(p[0], p[1] - q, q, 0, 7); g.fill(); return; }
      const t = Math.max(0, Math.min(1, up * 1.6 - (c[0] - c[1] + 1) * 0.3)), h = b.h * tall * t; if (!t) return;
      const wall = col('buildings', i % 3), base = b.r.map((p) => P(p[0], p[1])), top = base.map((p) => [p[0], p[1] - h * S * 0.9]);
      for (let k = 0; k < base.length; k++) { const m = (k + 1) % base.length, dx = base[m][0] - base[k][0]; g.fillStyle = shade(wall, dx * (base[m][1] - base[k][1]) > 0 ? 0.92 : 0.74); g.beginPath(); g.moveTo(...base[k]); g.lineTo(...base[m]); g.lineTo(...top[m]); g.lineTo(...top[k]); g.closePath(); g.fill(); }
      g.beginPath(); top.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fillStyle = col('roofs', i % 5 === 0 ? 2 : i % 3 === 0 ? 1 : 0); g.fill();
    });
    // a boat on every route
    if (this.on.boats && d.ferries.length) d.ferries.slice(0, 5).forEach((f, k) => {
      const t = ((now / 9000 + k * 0.37) % 1) * (f.length - 1), i = Math.min(f.length - 2, t | 0), a = t - i, u = f[i][0] + (f[i + 1][0] - f[i][0]) * a, v = f[i][1] + (f[i + 1][1] - f[i][1]) * a;
      if (Math.abs(u) > 0.48 || Math.abs(v) > r * 0.48) return;
      const p = P(u, v); g.fillStyle = '#fff'; g.beginPath(); g.ellipse(p[0], p[1] - 1, 4.5, 2, 0, 0, 7); g.fill(); g.fillStyle = '#ae6148'; g.fillRect(p[0] - 1.5, p[1] - 5, 3, 3);
    });
  }
}
