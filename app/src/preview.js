// 3D preview. It shows exactly the meshes that get exported, on a cutting mat,
// with a sun you can move, real shadows and light surface patterns.

import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';
import { ContactShading } from './shading.js';

const WATER = new Set(['water', 'rivers', 'sea']);
const BACKDROPS = {
  light: { base: '#e3e7df', fine: 'rgba(23,53,45,0.045)', bold: 'rgba(23,53,45,0.085)', fog: '#e9ece6' },      // a drawing table
  mat: { base: '#33483f', fine: 'rgba(255,255,255,0.05)', bold: 'rgba(226,214,160,0.2)', fog: '#2b3d36' },      // a cutting mat
};

function canvasTexture(size, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function matTexture(MAT) {
  return canvasTexture(1024, (g, n) => {
    g.fillStyle = MAT.base; g.fillRect(0, 0, n, n);
    const cell = n / 5;                               // one tile is 50 mm, one cell 10 mm
    g.lineWidth = 2; g.strokeStyle = MAT.fine; g.beginPath();
    for (let i = 1; i < 5; i++) { g.moveTo(i * cell, 0); g.lineTo(i * cell, n); g.moveTo(0, i * cell); g.lineTo(n, i * cell); }
    g.stroke();
    g.lineWidth = 4; g.strokeStyle = MAT.bold; g.strokeRect(0, 0, n, n);
  });
}

// Patterns are grey tiles that multiply the colour: mid grey changes nothing. They are
// kept faint on purpose: enough to tell grass from asphalt, never enough to look like noise.
const rnd = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const soft = (g, n, r, count, lo, hi, size) => {
  g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < count; i++) {
    const v = lo + r() * (hi - lo), x = r() * n, y = r() * n, rad = size * (0.6 + r());
    // drawn nine times so the tile repeats without a seam
    for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, `rgba(${v},${v},${v},0.5)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = gr; g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
};
const PATTERNS = {
  grass: (g, n) => soft(g, n, rnd(11), 70, 104, 150, n / 9),
  asphalt: (g, n) => soft(g, n, rnd(3), 260, 112, 142, n / 40),
  tiles: (g, n) => { g.fillStyle = '#828282'; g.fillRect(0, 0, n, n); g.fillStyle = 'rgba(100,100,100,0.5)'; for (let i = 0; i < 6; i++) g.fillRect(0, i * n / 6, n, n / 40); },
};
// which pattern a layer wears, how large one tile is in metres, and how strongly it shows
const WEAR = { terrain: ['asphalt', 16, 0.1], paths: ['asphalt', 9, 0.12], green: ['grass', 26, 0.2], roads: ['asphalt', 7, 0.16], roofs: ['tiles', 2.4, 0.05] };
// layers whose curves are shaded smooth; the others keep their facets
const SMOOTH = new Set(['terrain', 'urban', 'green', 'roads', 'paths', 'markings', 'rails', 'water', 'rivers', 'sea', 'trees', 'vehicles', 'boats']);

/** Normals that are smooth across gentle bends and sharp across real edges. Returns un-indexed arrays. */
function creased(pos, idx, creaseDeg = 38) {
  const nt = idx.length / 3, nv = pos.length / 3, lim = Math.cos(creaseDeg * Math.PI / 180);
  const fn = new Float32Array(nt * 3), fu = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    fn[3 * t] = x; fn[3 * t + 1] = y; fn[3 * t + 2] = z;
    fu[3 * t] = x / l; fu[3 * t + 1] = y / l; fu[3 * t + 2] = z / l;
  }
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < idx.length; i++) start[idx[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = Uint32Array.from(start.subarray(0, nv)), faces = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) faces[fill[idx[i]]++] = (i / 3) | 0;
  const P = new Float32Array(idx.length * 3), N = new Float32Array(idx.length * 3);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i], t = (i / 3) | 0;
    let x = 0, y = 0, z = 0;
    for (let k = start[v]; k < start[v + 1]; k++) {
      const g = faces[k];
      if (fu[3 * t] * fu[3 * g] + fu[3 * t + 1] * fu[3 * g + 1] + fu[3 * t + 2] * fu[3 * g + 2] >= lim) { x += fn[3 * g]; y += fn[3 * g + 1]; z += fn[3 * g + 2]; }
    }
    const l = Math.hypot(x, y, z) || 1;
    N[3 * i] = x / l; N[3 * i + 1] = y / l; N[3 * i + 2] = z / l;
    P[3 * i] = pos[3 * v]; P[3 * i + 1] = pos[3 * v + 1]; P[3 * i + 2] = pos[3 * v + 2];
  }
  return { P, N };
}

export class Preview {
  /** @param opts { interactive, autoRotate, onHover } */
  constructor(container, opts = {}) {
    this.el = container;
    this.opts = opts;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;                  // the sun's shadow is redrawn only when sun or model change
    r.toneMapping = THREE.NeutralToneMapping;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKDROPS.mat.fog);
    this.scene.fog = new THREE.Fog(BACKDROPS.mat.fog, 1000, 2600);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;

    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 8000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.enabled = opts.interactive !== false;
    this.controls.addEventListener('change', () => this.turn());

    this.sun = new THREE.DirectionalLight(0xfff4e6, 2.3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.radius = 4;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xdfe9f2, 0xa9a598, 1.0));

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, map: matTexture(BACKDROPS.mat) }));
    this.ground.material.map.anisotropy = r.capabilities.getMaxAnisotropy();
    this.ground.receiveShadow = true;
    this.ground.position.z = -0.02;
    this.scene.add(this.ground);

    this.patterns = {};
    for (const [k, draw] of Object.entries(PATTERNS)) {
      this.patterns[k] = canvasTexture(128, draw);
      this.patterns[k].colorSpace = THREE.NoColorSpace;
      this.patterns[k].anisotropy = 4;
    }
    this.textured = opts.textures !== false;
    this.clock = { value: 0 };
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.size = 200; this.top = 10; this.mmPerM = 0.1;
    this.light = { az: 285, el: 38 };
    this.explodeBy = 0;
    this.setBackdrop(opts.backdrop || 'mat');
    try { this.shading = new ContactShading(r, this.scene, this.camera); } catch { this.shading = null; }
    this.updateLight();
    this.fit();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    if (opts.autoRotate) this.spin(opts.autoRotate);
    if (opts.onHover) this.watchPointer(opts.onHover);
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    if (this.shading) { const k = this.renderer.getPixelRatio(); this.shading.setSize(Math.round(w * k), Math.round(h * k)); }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render(sameView = false) { if (this.shading) this.shading.render(sameView); else this.renderer.render(this.scene, this.camera); }

  /** The view is moving: one picture per screen refresh at most, a lighter one, and a full one when it stops. */
  turn() {
    if (this.quiet) return;
    clearTimeout(this.settling);
    this.settling = setTimeout(() => this.settle(), 160);
    if (this.queued) return;
    this.queued = requestAnimationFrame((now) => { this.queued = 0; this.renderMoving(now); });
  }

  renderMoving(now) {
    if (!this.shading) { this.render(); return; }
    // how fine the moving picture is follows what this computer manages: slow frames lower it, for good
    const LEVELS = [1, 0.5], gap = now - (this.lastTurn || 0);
    this.lastTurn = now;
    if (this.level === undefined) this.level = 0;
    if (this.turning && gap < 400) {
      this.pace = this.pace === undefined ? gap : this.pace * 0.8 + gap * 0.2;
      if (++this.paced > 14 && this.pace > 30 && this.level < LEVELS.length - 1) { this.level++; this.turning = false; }
    }
    if (!this.turning) { this.turning = true; this.pace = undefined; this.paced = 0; this.shading.setQuality(LEVELS[this.level], 0.5); }
    this.render();
  }

  settle() {
    clearTimeout(this.settling);
    if (this.queued) { cancelAnimationFrame(this.queued); this.queued = 0; }
    this.turning = false;
    if (this.shading) this.shading.setQuality(1, 1);
    this.render();
  }

  /** Lets the water drift, a few frames a second, only while it is on screen and someone may be looking. */
  flow() {
    if (this.flowing || !this.opts.moving) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.flowing = true;
    let last = 0;
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (now - last < 45 || this.turning || document.hidden || !this.wet || !this.textured || !this.el.clientWidth || this.el.classList.contains('covered')) return;
      this.clock.value += Math.min(0.1, (now - last) / 1000);
      last = now;
      this.render(true);
    };
    requestAnimationFrame(tick);
  }

  spin(degPerSecond) {
    let last = performance.now();
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tick = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!still && !this.paused && this.el.isConnected) {
        const t = this.controls.target, p = this.camera.position.clone().sub(t);
        p.applyAxisAngle(new THREE.Vector3(0, 0, 1), degPerSecond * dt * Math.PI / 180);
        this.camera.position.copy(t).add(p);
        this.camera.lookAt(t);
        this.renderMoving(now);
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Gives everything back: a page can only hold a few of these. */
  dispose() {
    cancelAnimationFrame(this.raf); clearTimeout(this.settling); this.opts.moving = false; this.gone = true;
    this.clear(); this.controls.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }

  /** Tells the caller what is under the pointer: the layer and the point, in model millimetres. */
  watchPointer(onHover) {
    const ray = new THREE.Raycaster(), v = new THREE.Vector2();
    let queued = null, down = false, wait = 0;
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', () => { down = true; onHover(null); });
    window.addEventListener('pointerup', () => { down = false; });
    dom.addEventListener('pointerleave', () => onHover(null));
    dom.addEventListener('pointermove', (e) => {
      if (down) return;
      queued = e;
      clearTimeout(wait);                              // searching a million triangles: only once the pointer rests
      wait = setTimeout(() => {
        if (!queued || down || this.turning) return;
        const ev = queued; queued = null;
        const b = dom.getBoundingClientRect();
        v.set((ev.clientX - b.left) / b.width * 2 - 1, -((ev.clientY - b.top) / b.height) * 2 + 1);
        ray.setFromCamera(v, this.camera);
        const hit = ray.intersectObjects(this.group.children, false)[0];
        onHover(hit ? { id: hit.object.userData.id, x: hit.point.x, y: hit.point.y, clientX: ev.clientX, clientY: ev.clientY } : null);
      }, 70);
    });
  }

  clear() {
    for (const m of [...this.group.children]) { m.geometry.dispose(); for (const mat of [].concat(m.material)) mat.dispose(); this.group.remove(m); }
  }

  material(l) {
    const wet = WATER.has(l.id);
    const mat = new THREE.MeshStandardMaterial({
      color: l.color, flatShading: !SMOOTH.has(l.id), metalness: 0,
      roughness: wet ? 0.16 : l.id === 'roads' ? 0.95 : 0.82, envMapIntensity: wet ? 1.25 : 0.8,
    });
    if (wet) {
      // Water as model makers cast it: clear and light along the shore, deep and dark further out,
      // a glossy skin with fine ripples. The distance from the shore comes from a small map.
      const u = { wLen: { value: 1 / Math.max(1.5, Math.min(6, 9 * this.mmPerM)) }, wAmp: { value: this.textured ? 1 : 0 }, wTime: this.clock,
        wShore: { value: this.shore || null }, wBox: { value: new THREE.Vector4(...(this.shoreBox || [0, 0, 1, 1])) }, wHas: { value: this.shore && l.id !== 'rivers' ? 1 : 0 } };
      mat.roughness = 0.13; mat.envMapIntensity = 0.75;
      mat.userData.water = u;
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
            varying vec3 vWp; uniform float wLen, wAmp, wTime, wHas; uniform sampler2D wShore; uniform vec4 wBox;
            float wH(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
            vec2 wN(vec2 p) {                                  // slope of a smooth noise
              vec2 i = floor(p), f = fract(p), w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), d = 30.0 * f * f * (f * (f - 2.0) + 1.0);
              float a = wH(i), b = wH(i + vec2(1, 0)), c = wH(i + vec2(0, 1)), e = wH(i + vec2(1, 1));
              return d * (vec2(b - a, c - a) + (a - b - c + e) * w.yx);
            }`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            {
              vec3 flatN = normalize(cross(dFdx(vWp), dFdy(vWp)));
              if (abs(flatN.z) > 0.5) {
                float deep = wHas > 0.5 ? texture2D(wShore, (vWp.xy - wBox.xy) / wBox.zw).r : 0.3;
                vec3 base = diffuseColor.rgb, near = mix(base, vec3(0.42, 0.62, 0.58), 0.40), far = base * vec3(0.36, 0.52, 0.62);
                diffuseColor.rgb = mix(mix(near, base, smoothstep(0.0, 0.16, deep)), far, smoothstep(0.10, 0.9, deep));
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.95, 0.93), 0.5 * wHas * (1.0 - smoothstep(0.0, 0.035, deep)));
                vec2 q = vWp.xy * wLen; float px = length(fwidth(q));
                mat2 r1 = mat2(0.8, 0.6, -0.6, 0.8), r2 = mat2(0.28, 0.96, -0.96, 0.28);
                vec2 g = wN(q + vec2(0.11, 0.07) * wTime) * (1.0 - smoothstep(0.2, 0.7, px)) * 0.030
                  + (wN(r1 * q * 2.3 - vec2(0.13, 0.10) * wTime) * r1) * (1.0 - smoothstep(0.1, 0.35, px)) * 0.022
                  + (wN(r2 * q * 5.1 + vec2(0.09, -0.15) * wTime) * r2) * (1.0 - smoothstep(0.05, 0.16, px)) * 0.012;
                normal = normalize((viewMatrix * vec4(normalize(vec3(-g * wAmp, 1.0)), 0.0)).xyz);
                float graze = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.86, 0.90), 0.6 * graze);
              }
            }`);
      };
      return mat;
    }
    const wear = WEAR[l.id];
    if (!wear) return mat;
    const tile = wear[1] * this.mmPerM;                 // mm per tile
    const strength = tile < 0.5 ? 0 : wear[2];          // too fine to see: skip, rather than shimmer
    const u = { pTex: { value: this.patterns[wear[0]] }, pTile: { value: 1 / Math.max(tile, 0.0001) }, pMix: { value: this.textured ? strength : 0 } };
    mat.userData.pattern = { u, strength };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nuniform sampler2D pTex;\nuniform float pTile;\nuniform float pMix;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec3 wn = normalize(cross(dFdx(vWp), dFdy(vWp)));
            vec3 pat = texture2D(pTex, vWp.xy * pTile).rgb * 2.0;
            diffuseColor.rgb *= mix(vec3(1.0), pat, pMix * smoothstep(0.35, 0.6, abs(wn.z)));
          }`);
    };
    return mat;
  }

  /** How far every bit of open water lies from its shore, 0 .. 1, as a small texture over the model. */
  mapShore(parts, info) {
    if (this.shore) { this.shore.dispose(); this.shore = null; }
    const list = parts.filter((l) => l.id === 'water' || l.id === 'sea');
    if (!list.length) return;
    const W = info.widthMm, H = info.heightMm, n = 384, nx = W >= H ? n : Math.max(16, Math.round(n * W / H)), ny = W >= H ? Math.max(16, Math.round(n * H / W)) : n;
    const c = document.createElement('canvas'); c.width = nx; c.height = ny;
    const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = g.strokeStyle = '#fff'; g.lineWidth = 1;
    const X = (x) => (x / W + 0.5) * nx, Y = (y) => (y / H + 0.5) * ny;
    for (const l of list) {
      const p = l.positions, t = l.indices; g.beginPath();
      for (let i = 0; i < t.length; i += 3) {
        const a = 3 * t[i], b = 3 * t[i + 1], d = 3 * t[i + 2];
        if ((p[b] - p[a]) * (p[d + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[d] - p[a]) < 1e-6) continue;      // tops only
        g.moveTo(X(p[a]), Y(p[a + 1])); g.lineTo(X(p[b]), Y(p[b + 1])); g.lineTo(X(p[d]), Y(p[d + 1])); g.closePath();
      }
      g.fill(); g.stroke();
    }
    const px = g.getImageData(0, 0, nx, ny).data, far = 1e6, D = new Float32Array(nx * ny), rim = Math.ceil(1.6 / W * nx);
    // the edge of the model is no shore: water goes on beyond it
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) D[j * nx + i] = px[4 * (j * nx + i) + 3] > 127 || i < rim || j < rim || i >= nx - rim || j >= ny - rim ? far : 0;
    const relax = (k, q, w) => { if (D[q] + w < D[k]) D[k] = D[q] + w; }, R2 = Math.SQRT2;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (i) relax(k, k - 1, 1); if (j) { relax(k, k - nx, 1); if (i) relax(k, k - nx - 1, R2); if (i < nx - 1) relax(k, k - nx + 1, R2); } }
    for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; if (i < nx - 1) relax(k, k + 1, 1); if (j < ny - 1) { relax(k, k + nx, 1); if (i) relax(k, k + nx - 1, R2); if (i < nx - 1) relax(k, k + nx + 1, R2); } }
    let most = 1; for (const v of D) if (v < far && v > most) most = v;
    for (let round = 0; round < 3; round++) {                       // the ridge between two shores is an artefact: melt it
      const B = D.slice(); for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) { const k = j * nx + i; if (D[k] > 6) D[k] = (B[k] * 2 + B[k - 2] + B[k + 2] + B[k - 2 * nx] + B[k + 2 * nx]) / 6; }
    }
    const reach = Math.max(6, Math.min(most, 0.3 * n)), F = new Uint16Array(nx * ny * 4), half = THREE.DataUtils.toHalfFloat, one = half(1);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let sum = 0, cnt = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < nx && y < ny) { sum += Math.min(D[y * nx + x], reach); cnt++; } }
      const o = 4 * (j * nx + i); F[o] = half(sum / cnt / reach); F[o + 3] = one;
    }
    this.shore = new THREE.DataTexture(F, nx, ny, THREE.RGBAFormat, THREE.HalfFloatType);
    this.shore.minFilter = this.shore.magFilter = THREE.LinearFilter; this.shore.needsUpdate = true;
    this.shoreBox = [-W / 2, -H / 2, W, H];
  }

  /** The colour of a window opening: the wall, darker and bluer, or just the wall when patterns are off. */
  glassColor(wall) {
    const c = new THREE.Color(wall);
    return this.textured ? c.multiplyScalar(0.42).lerp(new THREE.Color('#2c3a46'), 0.45) : c;
  }

  /** parts: [{key, id, color, positions, indices}] */
  setLayers(parts, info, keepView = false) {
    this.clear();
    this.mmPerM = info.mmPerM || 1000 / (info.scale || 5000);
    this.mapShore(parts, info);
    parts.forEach((l, order) => {
      const g = new THREE.BufferGeometry();
      if (SMOOTH.has(l.id)) {
        const { P, N } = creased(l.positions, l.indices, l.id === 'trees' ? 75 : 38);
        g.setAttribute('position', new THREE.BufferAttribute(P, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      } else {
        g.setAttribute('position', new THREE.BufferAttribute(l.positions, 3));
        g.setIndex(new THREE.BufferAttribute(l.indices, 1));
      }
      let material = this.material(l);
      if (l.glassFrom !== undefined && l.glassFrom < l.indices.length) {
        // the faces of the window openings come last in the list: they get their own material
        g.addGroup(0, l.glassFrom, 0);
        g.addGroup(l.glassFrom, l.indices.length - l.glassFrom, 1);
        const glass = new THREE.MeshStandardMaterial({ color: this.glassColor(l.color), flatShading: true, metalness: 0, roughness: 0.22, envMapIntensity: 1.3 });
        glass.userData.glassOf = l.color;
        material = [material, glass];
      }
      const mesh = new THREE.Mesh(g, material);
      mesh.name = l.key || l.id;
      mesh.userData = { id: l.id, order };
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
    });
    if (this.shading) this.shading.radius = Math.max(3, Math.min(10, 16 * this.mmPerM));
    this.wet = parts.some((l) => WATER.has(l.id));
    this.flow();
    const first = !this.hasModel;
    this.hasModel = true;
    this.size = Math.max(info.widthMm, info.heightMm);
    this.top = info.topMm;
    this.ground.scale.setScalar(this.size * 14);
    this.ground.material.map.repeat.setScalar(this.size * 14 / 50);
    this.updateLight();
    this.explode(this.explodeBy);
    if (first || !keepView) this.fit(); else this.render();
  }

  /** New colours for all the parts at once, and what is switched off disappears straight away. */
  dress(parts, off = () => false) {
    for (const l of parts) {
      const m = this.group.getObjectByName(l.key); if (!m) continue;
      const mats = [].concat(m.material); mats[0].color.set(l.color); m.visible = !off(l.id);
      if (mats[1]) { mats[1].userData.glassOf = l.color; mats[1].color.copy(this.glassColor(l.color)); }
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.render();
  }

  setColor(key, color) {
    const m = this.group.getObjectByName(key);
    if (!m) return;
    const mats = [].concat(m.material);
    mats[0].color.set(color);
    if (mats[1]) { mats[1].userData.glassOf = color; mats[1].color.copy(this.glassColor(color)); }
    this.render();
  }

  setTextures(on) {
    this.textured = on;
    for (const m of this.group.children) for (const mat of [].concat(m.material)) {
      const p = mat.userData.pattern;
      if (p) p.u.pMix.value = on ? p.strength : 0;
      if (mat.userData.water) mat.userData.water.wAmp.value = on ? 1 : 0;
      if (mat.userData.glassOf) mat.color.copy(this.glassColor(mat.userData.glassOf));
    }
    this.render();
  }

  /** What the model stands on: 'light' or 'mat'. */
  setBackdrop(name) {
    const look = BACKDROPS[name] || BACKDROPS.mat, old = this.ground.material.map, map = matTexture(look);
    map.repeat.copy(old.repeat); map.anisotropy = old.anisotropy; old.dispose();
    this.ground.material.map = map;
    this.scene.background.set(look.fog); this.scene.fog.color.set(look.fog);
    if (this.shading) this.render();
  }

  setLight(az, el) { this.light = { az, el }; this.updateLight(); }
  setShadows(on) { this.sun.castShadow = on; this.renderer.shadowMap.needsUpdate = true; this.render(); }

  updateLight() {
    const { az, el } = this.light;
    const a = (90 - az) * Math.PI / 180, e = el * Math.PI / 180;      // azimuth from north, clockwise
    const dir = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e));
    const d = this.size * 2.2;
    this.sun.position.copy(dir).multiplyScalar(d);
    this.sun.target.position.set(0, 0, 0);
    const c = this.sun.shadow.camera, r = this.size * 0.74;
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = d * 0.2; c.far = d * 2;
    c.updateProjectionMatrix();
    this.sun.shadow.normalBias = this.size / 450;
    this.renderer.shadowMap.needsUpdate = true;
    this.scene.fog.near = this.size * 5; this.scene.fog.far = this.size * 13;
    this.render();
  }

  /** Lift the parts apart, in printing order (0 = assembled). */
  explode(amount) {
    this.explodeBy = amount;
    for (const m of this.group.children) m.position.z = m.userData.order * amount;
    this.group.position.z = -(this.group.children.length - 1) * amount * 0.42;
    this.renderer.shadowMap.needsUpdate = true;
    this.render();
  }

  fit(az = -32, el = 36, dist = 2.35) {
    // a tall model (a mountainside) needs more room than its footprint suggests
    const span = Math.max(this.size, this.top * 1.7), mid = Math.min(this.top * 0.3, this.size * 0.25);
    const d = span * dist, a = (az - 90) * Math.PI / 180, e = el * Math.PI / 180;
    this.controls.target.set(0, 0, mid);
    this.camera.position.set(Math.cos(a) * Math.cos(e) * d, Math.sin(a) * Math.cos(e) * d, Math.sin(e) * d + mid);
    this.camera.near = this.size / 100; this.camera.far = this.size * 80;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = this.size * 0.12; this.controls.maxDistance = this.size * 6;
    this.jump();
  }

  zoom(f) {
    const t = this.controls.target;
    this.camera.position.sub(t).multiplyScalar(f).add(t);
    this.jump();
  }

  /** The camera was placed, not dragged: straight to the full picture. */
  jump() {
    this.quiet = true;
    this.controls.update();
    this.quiet = false;
    this.settle();
  }
}
