// The living view of a saved model: the light of this hour, the weather of this moment, and what moves over the
// place right now. Every moving thing says where it comes from: live data, a timetable or route, or a simulation.
import * as THREE from 'three';
import { makeProjection } from './core/geo.js';
import { sunAt, readVehicles, TRANSIT, measured, alongLine, roadNet } from './core/moving.js';
export { sunAt };

const RAD = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function merged(list) {
  const P = [], N = [], I = []; let base = 0;
  for (const g of list) { const p = g.attributes.position.array, n = g.attributes.normal.array, ix = g.index.array; for (const v of p) P.push(v); for (const v of n) N.push(v); for (const v of ix) I.push(v + base); base += p.length / 3; g.dispose(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setIndex(I); return g;
}
const box = (x, y, z, cx = 0, cy = 0, cz = 0) => new THREE.BoxGeometry(x, y, z).translate(cx, cy, cz);
// all shapes: one unit long, nose towards +y, standing on z = 0
const carShape = () => merged([box(0.42, 1, 0.2, 0, 0, 0.14), box(0.38, 0.52, 0.14, 0, -0.04, 0.3)]);
const busShape = () => merged([box(0.21, 1, 0.24, 0, 0, 0.15)]);
const indexed = (g) => { g.setIndex([...Array(g.attributes.position.count).keys()]); return g; };
const boatShape = () => { const s = new THREE.Shape(); s.moveTo(0, 0.5); s.quadraticCurveTo(0.13, 0.25, 0.11, -0.5); s.lineTo(-0.11, -0.5); s.quadraticCurveTo(-0.13, 0.25, 0, 0.5); const g = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: false }); return merged([indexed(g), box(0.14, 0.42, 0.07, 0, -0.1, 0.105)]); };
const planeShape = () => {
  const body = new THREE.CylinderGeometry(0.05, 0.05, 0.86, 10), nose = new THREE.ConeGeometry(0.05, 0.14, 10).translate(0, 0.5, 0), tail = new THREE.ConeGeometry(0.05, 0.2, 10).rotateX(Math.PI).translate(0, -0.5, 0);
  const wing = (side) => { const s = new THREE.Shape(); s.moveTo(0, 0.12); s.lineTo(side * 0.5, -0.1); s.lineTo(side * 0.5, -0.17); s.lineTo(0, -0.08); const g = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false }); return indexed(g).translate(0, 0, -0.02); };
  const stab = (side) => { const s = new THREE.Shape(); s.moveTo(0, -0.4); s.lineTo(side * 0.18, -0.5); s.lineTo(side * 0.18, -0.54); s.lineTo(0, -0.5); return indexed(new THREE.ExtrudeGeometry(s, { depth: 0.01, bevelEnabled: false })); };
  const fin = (() => { const s = new THREE.Shape(); s.moveTo(-0.3, 0); s.lineTo(-0.52, 0.16); s.lineTo(-0.56, 0.16); s.lineTo(-0.5, 0); return indexed(new THREE.ExtrudeGeometry(s, { depth: 0.01, bevelEnabled: false })).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(0.005, 0, 0.03); })();
  return merged([body, nose, tail, wing(1), wing(-1), stab(1), stab(-1), fin]).translate(0, 0, 0.06);
};
const CAR_COLOURS = ['#e9e9e6', '#e9e9e6', '#bfc3c6', '#8d9296', '#2b2e31', '#2b2e31', '#3c556e', '#8c2f2a', '#d8d4c4'];

export class Live {
  /** model: { layers, info }; opts: { fetch(url, binary), ais, onStatus(status), onPick(card|null), random } */
  constructor(preview, model, opts = {}) {
    this.pv = preview; this.info = model.info; this.data = model.info.live || null; this.opts = opts;
    const bb = this.bbox = (this.data && this.data.bbox) || opts.bbox, s = this.s = model.info.mmPerM;
    this.W = model.info.widthMm; this.H = model.info.heightMm; this.size = Math.max(this.W, this.H);
    const proj = makeProjection(bb); this.lat = proj.lat0; this.lon = proj.lon0;
    this.toXY = (lon, lat) => { const m = proj.toM(lon, lat); return [m[0] * s, m[1] * s]; };
    this.rnd = opts.random || Math.random;
    this.net = opts.fetch || (async (url, binary) => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return binary ? new Uint8Array(await r.arrayBuffer()) : r.json(); });
    this.group = new THREE.Group(); preview.scene.add(this.group);
    this.when = null; this.weather = null; this.timers = []; this.status = { sources: [] }; this.steps = [];
    this.hemi = preview.scene.children.find((c) => c.isHemisphereLight);
    this.day = { bg: preview.scene.background.clone(), sun: preview.sun.color.clone(), sunI: preview.sun.intensity, hemi: this.hemi.intensity, sky: this.hemi.color.clone(), env: preview.scene.environmentIntensity, light: { ...preview.light } };
    this.on = Object.assign({ planes: true, traffic: true, transit: true, boats: true, weather: true }, opts.on);
  }

  inside(x, y, pad = 0) { return Math.abs(x) < this.W / 2 - pad && Math.abs(y) < this.H / 2 - pad; }
  /** Height of the ground, in model millimetres. */
  ground(x, y) {
    const d = this.data; if (!d) return this.info.topMm || 0;
    const fx = clamp((x + this.W / 2) / this.W, 0, 1) * (d.n - 1), fy = clamp((y + this.H / 2) / this.H, 0, 1) * (d.n - 1), i = Math.min(d.n - 2, fx | 0), j = Math.min(d.n - 2, fy | 0), a = fx - i, b = fy - j, z = d.z, k = j * d.n + i;
    return (z[k] * (1 - a) + z[k + 1] * a) * (1 - b) + (z[k + d.n] * (1 - a) + z[k + d.n + 1] * a) * b;
  }

  start() {
    const pv = this.pv; pv.quiet = true; this.quality = 1;
    if (pv.shading) pv.shading.setQuality(1, 0.5);
    this.applyLight();
    this.every(60, () => { if (!this.when) this.applyLight(); });
    if (this.data) { if (this.on.traffic) this.addTraffic(); this.addRail(); if (this.on.boats) this.addBoats(); }
    if (this.on.planes) this.every(6, () => this.pollPlanes(), true);
    if (this.on.weather) this.every(600, () => this.pollWeather(), true);
    if (this.on.transit) { const b = this.bbox; this.feed = TRANSIT.find((f) => b.e > f.box[0] && b.w < f.box[2] && b.n > f.box[1] && b.s < f.box[3]); if (this.feed) this.every(15, () => this.pollTransit(), true); }
    if (this.on.boats && this.opts.ais) this.openAis();
    this.pick = this.picker(); this.report();
    let last = performance.now(), slow = 0, frames = 0;
    const tick = (now) => {
      this.raf = requestAnimationFrame(tick);
      const gap = now - last; if (gap < 30 || document.hidden || !pv.el.clientWidth) return;
      last = now; const dt = Math.min(0.2, gap / 1000);
      for (const f of this.steps) f(dt, now);
      pv.clock.value += dt * 0.6;
      pv.render();
      // a phone that cannot keep up gets a lighter picture rather than a jerky one
      if (++frames > 20) { slow = slow * 0.9 + (gap > 45 ? 1 : 0); if (slow > 6 && this.quality > 0.5 && pv.shading) { this.quality -= 0.25; pv.shading.setQuality(this.quality, 0.5); slow = 0; } }
    };
    this.raf = requestAnimationFrame(tick);
  }
  every(seconds, fn, now) { if (now) Promise.resolve().then(fn); this.timers.push(setInterval(fn, seconds * 1000)); }

  stop() {
    cancelAnimationFrame(this.raf); for (const t of this.timers) clearInterval(t); this.timers = []; this.steps = [];
    if (this.ws) { try { this.ws.close(); } catch { /* already closed */ } }
    if (this.unpick) this.unpick();
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach((m) => m.dispose()); });
    this.pv.scene.remove(this.group);
    if (this.pv.gone) return;
    const pv = this.pv, d = this.day; pv.quiet = false;
    pv.scene.background.copy(d.bg); pv.scene.fog.color.copy(d.bg); pv.sun.color.copy(d.sun); pv.sun.intensity = d.sunI; this.hemi.intensity = d.hemi; this.hemi.color.copy(d.sky); pv.scene.environmentIntensity = d.env; pv.ground.material.color.setScalar(1);
    this.glow(0); pv.setLight(d.light.az, d.light.el);
  }

  // ---- light and weather -------------------------------------------------------
  setTime(date) { this.when = date; this.applyLight(); }
  now() { return this.when || new Date(); }
  glow(k) {
    for (const m of this.pv.group.children) { const g = Array.isArray(m.material) && m.material[1]; if (g) { g.emissive.set('#ffc56e'); g.emissiveIntensity = k * 1.1; } }
  }
  applyLight() {
    const pv = this.pv, d = this.day, sun = sunAt(this.now(), this.lat, this.lon), w = this.weather, cloud = w ? w.cloud / 100 : 0;
    const k = smooth(-7, 5, sun.el), low = smooth(0, 22, sun.el);
    this.sun = sun; this.dayness = k;
    if (sun.el > -1.5) {
      pv.sun.color.set('#ff9d5c').lerp(d.sun, low); pv.sun.intensity = Math.max(0.08, d.sunI * (1 - 0.7 * cloud) * smooth(-1.5, 9, sun.el));
      pv.light = { az: sun.az, el: Math.max(sun.el, 4) };
    } else { pv.sun.color.set('#a9bff0'); pv.sun.intensity = 0.85 * (1 - 0.5 * cloud); pv.light = { az: (sun.az + 180) % 360, el: 42 }; }
    const night = new THREE.Color('#131c2e'), dusk = new THREE.Color('#e7b48f'), bg = night.clone().lerp(d.bg, k);
    bg.lerp(dusk, 0.35 * (1 - Math.abs(k * 2 - 1)) * (1 - cloud)); if (cloud > 0.5) bg.lerp(new THREE.Color('#aab0b3'), (cloud - 0.5) * 0.5 * k);
    pv.scene.background.copy(bg); pv.scene.fog.color.copy(bg);
    this.hemi.intensity = mix(0.55, d.hemi * (1 + 0.45 * cloud), k); this.hemi.color.set('#5a6c9c').lerp(d.sky, k);
    pv.scene.environmentIntensity = mix(0.14, d.env, k); pv.ground.material.color.setScalar(mix(0.3, 1, k));
    this.glow(1 - smooth(-6, 2, sun.el));
    if (this.carLights) this.carLights.visible = k < 0.5;
    pv.updateLight(); this.report();
  }
  async pollWeather() {
    try {
      const j = await this.net(`https://api.open-meteo.com/v1/forecast?latitude=${this.lat.toFixed(3)}&longitude=${this.lon.toFixed(3)}&current=temperature_2m,precipitation,rain,snowfall,cloud_cover,wind_speed_10m,wind_direction_10m,weather_code`);
      const c = j.current; this.weather = { temp: c.temperature_2m, rain: c.rain || 0, snow: c.snowfall || 0, cloud: c.cloud_cover || 0, wind: c.wind_speed_10m || 0, windFrom: c.wind_direction_10m || 0, code: c.weather_code, fog: c.weather_code === 45 || c.weather_code === 48 };
      if (!this.weather.rain && !this.weather.snow && c.precipitation > 0) this.weather[c.temperature_2m < 1 ? 'snow' : 'rain'] = c.precipitation;
    } catch { this.weather = null; }
    this.fall(); this.applyLight();
  }
  /** Rain or snow over the model, as much as is falling now. */
  fall() {
    if (this.drops) { this.group.remove(this.drops); this.drops.geometry.dispose(); this.drops.material.dispose(); this.drops = null; this.steps = this.steps.filter((f) => f !== this.dropStep); }
    const w = this.weather; if (!w || (!w.rain && !w.snow)) return;
    const snow = w.snow > 0, n = Math.round(clamp((snow ? w.snow * 900 : w.rain * 500) + 250, 250, 2200)), R = this.size * 0.75, top = (this.info.topMm || 10) + this.size * 0.55;
    const pos = new Float32Array(n * (snow ? 3 : 6)), seed = Float32Array.from({ length: n * 3 }, () => this.rnd());
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const wa = (270 - w.windFrom) * RAD, lean = clamp(w.wind / 60, 0, 0.6), wx = Math.cos(wa) * lean, wy = Math.sin(wa) * lean, len = this.size * (snow ? 0 : 0.022), speed = this.size * (snow ? 0.12 : 0.9);
    this.drops = snow ? new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: this.size * 0.006, transparent: true, opacity: 0.85, depthWrite: false }))
      : new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#d5dde6', transparent: true, opacity: 0.34, depthWrite: false }));
    this.drops.frustumCulled = false; this.group.add(this.drops);
    let t = 0;
    this.dropStep = (dt) => {
      t += dt;
      for (let i = 0; i < n; i++) {
        const fall = (seed[i * 3 + 2] * top + t * speed * (0.8 + 0.4 * seed[i * 3])) % top, z = top - fall, sway = snow ? Math.sin(t * 0.8 + i) * this.size * 0.01 : 0;
        const x = (seed[i * 3] * 2 - 1) * R + wx * fall + sway, y = (seed[i * 3 + 1] * 2 - 1) * R + wy * fall;
        if (snow) pos.set([x, y, z], i * 3); else pos.set([x, y, z, x + wx * len, y + wy * len, z - len], i * 6);
      }
      g.attributes.position.needsUpdate = true;
    };
    this.steps.push(this.dropStep);
  }

  // ---- cars: simulated, on the real streets ---------------------------------------
  addTraffic() {
    const s = this.s; if (s < 0.05) return;
    const net = roadNet(this.data.roads), ways = net.ways; if (!ways.length) return;
    const total = ways.reduce((a, w) => a + w.len / s / w.gap, 0), n = Math.round(clamp(total, 0, 320)); if (!n) return;
    const len = Math.max(4.4 * s, 0.5), mesh = new THREE.InstancedMesh(carShape(), new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 }), n);
    const lights = this.carLights = new THREE.InstancedMesh(new THREE.BoxGeometry(0.36, 0.05, 0.07).translate(0, 0.5, 0.16), new THREE.MeshBasicMaterial({ color: '#fff3c4' }), n);
    mesh.frustumCulled = lights.frustumCulled = false; mesh.userData.kind = 'car'; this.group.add(mesh, lights);
    const pickWay = () => { let r = this.rnd() * total; for (let i = 0; i < ways.length; i++) { r -= ways[i].len / s / ways[i].gap; if (r <= 0) return i; } return ways.length - 1; };
    const cars = Array.from({ length: n }, (_, i) => { const w = pickWay(); mesh.setColorAt(i, new THREE.Color(CAR_COLOURS[Math.floor(this.rnd() * CAR_COLOURS.length)])); return { w, d: this.rnd() * ways[w].len, dir: ways[w].one || this.rnd() < 0.5 ? 1 : -1 }; });
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), S = new THREE.Vector3(len, len, len), P = new THREE.Vector3(), none = new THREE.Matrix4().makeScale(0, 0, 0);
    const rise = this.data.rise.roads + 0.02;
    this.cars = { mesh, cars, ways };
    this.steps.push((dt) => {
      cars.forEach((c, i) => {
        let w = ways[c.w]; c.d += c.dir * w.kmh / 3.6 * s * dt;
        if (c.d > w.len || c.d < 0) {
          const to = net.next(c.w, c.dir, this.rnd);
          if (to) { c.w = to[0]; c.dir = to[1]; w = ways[c.w]; c.d = c.dir > 0 ? 0 : w.len; } else { c.w = pickWay(); w = ways[c.w]; c.dir = w.one || this.rnd() < 0.5 ? 1 : -1; c.d = c.dir > 0 ? 0 : w.len; }
        }
        const a = alongLine(w, c.d), off = w.one ? 0 : Math.min(w.w * 0.23, 1.7 * s) * c.dir, x = a.x + a.ty * off, y = a.y - a.tx * off;
        if (!this.inside(x, y, len * 0.6)) { mesh.setMatrixAt(i, none); lights.setMatrixAt(i, none); return; }
        Q.setFromAxisAngle(Z, Math.atan2(a.ty * c.dir, a.tx * c.dir) - Math.PI / 2); P.set(x, y, this.ground(x, y) + rise);
        M.compose(P, Q, S); mesh.setMatrixAt(i, M); lights.setMatrixAt(i, M);
      });
      mesh.instanceMatrix.needsUpdate = true; lights.instanceMatrix.needsUpdate = true;
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    lights.visible = false; this.status.cars = n;
  }

  // ---- trams and trains: simulated on the real tracks, unless a city says where its vehicles are ---------
  addRail() {
    const s = this.s, lines = this.data.rails.map((f) => ({ ...measured(f.l), kind: f.kind })).filter((m) => m.len / s > (m.kind === 'tram' ? 250 : 700));
    const want = lines.filter((m) => (m.kind === 'tram' ? this.on.transit && !this.feedLive : this.on.transit));
    if (!want.length || s < 0.03) return;
    const units = [];
    for (const m of want) { const tram = m.kind === 'tram', every = (tram ? 1400 : 5000) * s, n = clamp(Math.round(m.len / every), 1, 4); for (let k = 0; k < n && units.length < 36; k++) units.push({ m, tram, d: this.rnd() * m.len, dir: this.rnd() < 0.5 ? 1 : -1, cars: tram ? 3 : 5, seg: (tram ? 9 : 25) * s, kmh: tram ? 19 : 70 }); }
    const count = units.reduce((a, u) => a + u.cars, 0), mesh = new THREE.InstancedMesh(busShape(), new THREE.MeshStandardMaterial({ roughness: 0.5 }), count);
    mesh.frustumCulled = false; mesh.userData.kind = 'rail'; this.group.add(mesh); this.railMesh = mesh; this.railUnits = units;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), S = new THREE.Vector3(), P = new THREE.Vector3(), none = new THREE.Matrix4().makeScale(0, 0, 0), rise = this.data.rise.rails + 0.05;
    let i0 = 0; for (const u of units) { u.first = i0; for (let k = 0; k < u.cars; k++) mesh.setColorAt(i0 + k, new THREE.Color(u.tram ? '#e8e2d0' : '#c9ced2')); i0 += u.cars; }
    this.steps.push((dt) => {
      for (const u of units) {
        if (u.off) { for (let k = 0; k < u.cars; k++) mesh.setMatrixAt(u.first + k, none); continue; }
        u.d += u.dir * u.kmh / 3.6 * s * dt; const long = u.seg * u.cars;
        if (u.d > u.m.len + long) { u.dir = -1; } else if (u.d < -long) { u.dir = 1; }
        for (let k = 0; k < u.cars; k++) {
          const d = u.d - u.dir * (k + 0.5) * u.seg * 1.04; if (d < 0 || d > u.m.len) { mesh.setMatrixAt(u.first + k, none); continue; }
          const a = alongLine(u.m, d); if (!this.inside(a.x, a.y, u.seg * 0.5)) { mesh.setMatrixAt(u.first + k, none); continue; }
          Q.setFromAxisAngle(Z, Math.atan2(a.ty, a.tx) - Math.PI / 2); P.set(a.x, a.y, this.ground(a.x, a.y) + rise); S.set(u.seg * (u.tram ? 1.25 : 1.1), u.seg, u.seg * (u.tram ? 1.4 : 0.62));
          M.compose(P, Q, S); mesh.setMatrixAt(u.first + k, M);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
    mesh.instanceColor.needsUpdate = true;
    this.status.trams = units.filter((u) => u.tram).length; this.status.trains = units.length - this.status.trams;
  }

  // ---- boats: along the ferry routes, until real positions are connected --------------------
  waterAt(x, y) {
    if (!this.waters) { this.waters = this.pv.group.children.filter((m) => /^(water|sea)/.test(m.name)); this.ray = new THREE.Raycaster(); }
    this.ray.set(new THREE.Vector3(x, y, 5000), new THREE.Vector3(0, 0, -1));
    const hit = this.ray.intersectObjects(this.waters, false)[0]; return hit ? hit.point.z : null;
  }
  addBoats() {
    const s = this.s, routes = this.data.ferries.map((f) => ({ ...measured(f.l), name: f.name })).filter((m) => m.len > 4).sort((a, b) => b.len - a.len).slice(0, 10);
    this.boatGeo = boatShape(); this.boatMat = new THREE.MeshStandardMaterial({ color: '#f4f1e8', roughness: 0.5 });
    this.simBoats = [];
    for (const m of routes) {
      const n = 48, zs = Array.from({ length: n + 1 }, (_, i) => { const a = alongLine(m, m.len * i / n); return this.inside(a.x, a.y, 1) ? this.waterAt(a.x, a.y) : null; });
      if (zs.filter((z) => z !== null).length < 6) continue;
      const mesh = new THREE.Mesh(this.boatGeo, this.boatMat), len = Math.max(32 * s, this.size * 0.012); mesh.scale.setScalar(len);
      mesh.userData = { kind: 'boat', card: () => ({ title: m.name || null, key: 'boatSim', source: 'route' }) };
      this.group.add(mesh); this.simBoats.push({ m, zs, mesh, d: this.rnd() * m.len, dir: this.rnd() < 0.5 ? 1 : -1 });
    }
    this.steps.push((dt, now) => {
      for (const b of this.simBoats) {
        b.mesh.visible = !this.aisLive; if (this.aisLive) continue;
        b.d += b.dir * 22 / 3.6 * s * dt; if (b.d > b.m.len) b.dir = -1; else if (b.d < 0) b.dir = 1;
        const a = alongLine(b.m, b.d), z = b.zs[Math.round(clamp(b.d / b.m.len, 0, 1) * (b.zs.length - 1))];
        if (z === null) { b.mesh.visible = false; continue; }
        b.mesh.position.set(a.x, a.y, z + Math.sin(now / 900 + b.m.len) * 0.01); b.mesh.rotation.z = Math.atan2(a.ty * b.dir, a.tx * b.dir) - Math.PI / 2;
      }
    });
    this.status.boats = this.simBoats.length;
  }
  /** Real ships, through one's own relay of AISStream (see tools/ais-relay). */
  openAis() {
    const ships = this.ships = new Map(), b = this.bbox, s = this.s;
    try {
      const ws = this.ws = new WebSocket(this.opts.ais);
      ws.onopen = () => ws.send(JSON.stringify({ bbox: [[b.s, b.w], [b.n, b.e]] }));
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (!m.mmsi || !Number.isFinite(m.lat)) return;
        this.aisLive = true;
        let sh = ships.get(m.mmsi);
        if (!sh) { const mesh = new THREE.Mesh(this.boatGeo || (this.boatGeo = boatShape()), this.boatMat || (this.boatMat = new THREE.MeshStandardMaterial({ color: '#f4f1e8' }))); mesh.scale.setScalar(Math.max(40 * s, this.size * 0.012)); this.group.add(mesh); sh = { mesh }; ships.set(m.mmsi, sh); mesh.userData = { kind: 'boat', card: () => ({ title: sh.name || 'MMSI ' + m.mmsi, key: 'boatLive', vars: { kn: (sh.sog || 0).toFixed(1) }, source: 'live', by: 'AISStream' }) }; }
        const [x, y] = this.toXY(m.lon, m.lat); Object.assign(sh, { x, y, name: m.name || sh.name, sog: m.sog || 0, cog: m.cog || 0, seen: Date.now() });
        this.status.boats = ships.size; this.status.boatsLive = true; this.report();
      };
      ws.onclose = ws.onerror = () => { this.aisLive = false; };
    } catch { /* no relay: the routes stay */ }
    this.steps.push((dt) => {
      for (const [id, sh] of ships) {
        if (Date.now() - sh.seen > 9e5) { this.group.remove(sh.mesh); ships.delete(id); continue; }
        const v = sh.sog * 0.5144 * s * dt, a = sh.cog * RAD; sh.x += Math.sin(a) * v; sh.y += Math.cos(a) * v;
        const z = this.inside(sh.x, sh.y) ? this.waterAt(sh.x, sh.y) : null; sh.mesh.visible = z !== null; if (z === null) continue;
        sh.mesh.position.set(sh.x, sh.y, z); sh.mesh.rotation.z = -a;
      }
    });
  }

  // ---- aircraft: real, from adsb.lol -------------------------------------------------
  async pollPlanes() {
    const s = this.s, half = Math.hypot(this.info.widthM, this.info.heightM) / 2, nm = clamp(Math.ceil(Math.max(half * 1.3, 18000) / 1852), 5, 60);
    let list;
    try { list = (await this.net(`https://api.adsb.lol/v2/point/${this.lat.toFixed(4)}/${this.lon.toFixed(4)}/${nm}`)).ac || []; } catch { this.status.planes = null; this.report(); return; }
    if (!this.planes) {
      this.planes = new Map(); this.planeGeo = planeShape(); this.planeMat = new THREE.MeshStandardMaterial({ color: '#f6f6f3', roughness: 0.35, metalness: 0.15 });
      this.steps.push((dt) => { for (const p of this.planes.values()) this.flyPlane(p, dt); });
    }
    const seen = new Set(), far = list.filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lon)).map((a) => { const [x, y] = this.toXY(a.lon, a.lat); return { a, x, y, over: this.inside(x, y), dist: Math.hypot(x, y) / s }; }).sort((p, q) => p.dist - q.dist);
    let around = 0;
    for (const { a, x, y, over, dist } of far) {
      if (!over && ++around > 8) continue;
      seen.add(a.hex);
      let p = this.planes.get(a.hex);
      if (!p) {
        const mesh = new THREE.Mesh(this.planeGeo, this.planeMat); this.group.add(mesh); p = { mesh, x, y }; this.planes.set(a.hex, p);
        mesh.userData = { kind: 'plane', card: () => ({ title: (p.a.flight || '').trim() || p.a.r || p.a.hex.toUpperCase(), key: p.ground ? 'planeGround' : 'planeAir', vars: { type: p.a.t || '', reg: p.a.r || '', m: Math.round(p.alt), kmh: Math.round((p.a.gs || 0) * 1.852), km: (p.dist / 1000).toFixed(p.dist < 10000 ? 1 : 0) }, far: !p.over, source: 'live', by: 'adsb.lol' }) };
      }
      const ground = a.alt_baro === 'ground', alt = ground ? 0 : (Number(a.alt_baro) || Number(a.alt_geom) || 0) * 0.3048;
      Object.assign(p, { a, tx: x, ty: y, over, dist, ground, alt, track: Number.isFinite(a.track) ? a.track : (Number.isFinite(a.true_heading) ? a.true_heading : p.track || 0), gs: a.gs || 0 });
    }
    for (const [hex, p] of this.planes) if (!seen.has(hex)) { this.group.remove(p.mesh); this.planes.delete(hex); }
    this.status.planes = [...this.planes.values()].filter((p) => p.over).length; this.status.planesNear = this.planes.size - this.status.planes; this.report();
  }
  flyPlane(p, dt) {
    const s = this.s, a = p.track * RAD, v = p.gs * 0.5144 * s * dt;
    p.tx += Math.sin(a) * v; p.ty += Math.cos(a) * v;                       // carried on along its track between two reports
    p.x += (p.tx - p.x) * Math.min(1, dt * 2); p.y += (p.ty - p.y) * Math.min(1, dt * 2);
    const over = this.inside(p.x, p.y), top = this.info.topMm || 10; let x = p.x, y = p.y, len;
    if (over) len = Math.max(38 * s, this.size * 0.028);
    else { const k = Math.min(this.W * 0.62 / Math.abs(x || 1e-6), this.H * 0.62 / Math.abs(y || 1e-6)); x *= k; y *= k; len = this.size * 0.02; }   // beyond the edge: only its direction is true
    const z = p.ground && over ? this.ground(x, y) + 0.05 : top + this.size * (0.07 + 0.4 * Math.pow(clamp(p.alt / 11000, 0, 1), 0.7));
    p.mesh.position.set(x, y, z); p.mesh.rotation.z = -a; p.mesh.scale.setScalar(len);
  }

  // ---- buses and trams where the city publishes them ------------------------------------
  async pollTransit() {
    let list; try { list = readVehicles(await this.net(this.feed.url, true)); } catch { this.status.transit = null; this.report(); return; }
    if (!this.buses) {
      this.buses = new Map(); this.busGeo = busShape(); this.busMat = new THREE.MeshStandardMaterial({ color: '#b5402f', roughness: 0.5 });
      this.steps.push((dt) => { for (const b of this.buses.values()) { b.x += (b.tx - b.x) * Math.min(1, dt * 0.35); b.y += (b.ty - b.y) * Math.min(1, dt * 0.35); const mv = Math.hypot(b.tx - b.x, b.ty - b.y); if (mv > 0.05) b.rot = Math.atan2(b.ty - b.y, b.tx - b.x) - Math.PI / 2; b.mesh.position.set(b.x, b.y, this.ground(b.x, b.y) + this.data.rise.roads + 0.03); b.mesh.rotation.z = b.rot; } });
    }
    const seen = new Set(), len = Math.max(12 * this.s, this.size * 0.008);
    for (const v of list) {
      const [x, y] = this.toXY(v.lon, v.lat); if (!this.inside(x, y, len)) continue;
      const id = v.label || v.id; seen.add(id); let b = this.buses.get(id);
      if (!b) { const mesh = new THREE.Mesh(this.busGeo, this.busMat); mesh.scale.setScalar(len); this.group.add(mesh); b = { mesh, x, y, rot: Number.isFinite(v.bearing) ? -v.bearing * RAD : 0 }; this.buses.set(id, b); mesh.userData = { kind: 'bus', card: () => ({ title: b.v.route ? null : (b.v.label || ''), key: 'busLive', vars: { line: b.v.route || '?', id: b.v.label || b.v.id }, source: 'live', by: this.feed.name }) }; }
      b.tx = x; b.ty = y; b.v = v;
    }
    for (const [id, b] of this.buses) if (!seen.has(id)) { this.group.remove(b.mesh); this.buses.delete(id); }
    if (!this.feedLive && this.railMesh) { this.feedLive = true; this.railUnits.forEach((u) => { if (u.tram) u.off = true; }); this.status.trams = 0; }
    this.feedLive = true; this.status.transit = this.buses.size; this.status.feed = this.feed.name; this.report();
  }

  // ---- touch -----------------------------------------------------------------------
  picker() {
    const dom = this.pv.renderer.domElement, ray = new THREE.Raycaster(), v = new THREE.Vector2(); let down = null;
    const onDown = (e) => { down = [e.clientX, e.clientY]; };
    const onUp = (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return; down = null;
      const b = dom.getBoundingClientRect(); v.set((e.clientX - b.left) / b.width * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(v, this.pv.camera);
      // small things far away are hard to hit: the nearest to the finger within reach wins
      let best = null, reach = 30;
      const test = (pos, card) => { const q = pos.clone().project(this.pv.camera); if (q.z > 1) return; const d = Math.hypot((q.x - v.x) * b.width / 2, (q.y - v.y) * b.height / 2); if (d < reach) { reach = d; best = card; } };
      const P = new THREE.Vector3(), M = new THREE.Matrix4();
      for (const o of this.group.children) {
        if (o.userData.card && o.visible) test(o.position, o.userData.card);
        else if (o.isInstancedMesh && o.userData.kind) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); if (M.elements[0] === 0 && M.elements[1] === 0) continue; P.setFromMatrixPosition(M); const k = o.userData.kind, u = k === 'rail' ? this.railUnits.find((r) => i >= r.first && i < r.first + r.cars) : null; test(P, () => ({ title: null, key: k === 'car' ? 'carSim' : u && u.tram ? 'tramSim' : 'trainSim', source: 'sim' })); }
      }
      if (this.opts.onPick) this.opts.onPick(best ? best() : null);
    };
    dom.addEventListener('pointerdown', onDown); dom.addEventListener('pointerup', onUp);
    this.unpick = () => { dom.removeEventListener('pointerdown', onDown); dom.removeEventListener('pointerup', onUp); };
  }

  report() { if (this.opts.onStatus) this.opts.onStatus({ ...this.status, sun: this.sun, dayness: this.dayness, weather: this.weather, time: this.now(), live: !this.when }); }
}
