// 3D preview. It shows exactly the meshes that get exported, on a cutting mat,
// with a sun you can move, real shadows and light surface patterns.

import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

const WATER = new Set(['water', 'rivers', 'sea']);
const MAT = { base: '#1d5345', fine: 'rgba(255,255,255,0.09)', bold: 'rgba(240,205,70,0.5)', fog: '#153d33' };

function canvasTexture(size, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function matTexture() {
  return canvasTexture(1024, (g, n) => {
    g.fillStyle = MAT.base; g.fillRect(0, 0, n, n);
    const cell = n / 5;                               // one tile is 50 mm, one cell 10 mm
    g.lineWidth = 2; g.strokeStyle = MAT.fine; g.beginPath();
    for (let i = 1; i < 5; i++) { g.moveTo(i * cell, 0); g.lineTo(i * cell, n); g.moveTo(0, i * cell); g.lineTo(n, i * cell); }
    g.stroke();
    g.lineWidth = 4; g.strokeStyle = MAT.bold; g.strokeRect(0, 0, n, n);
  });
}

// Patterns are grey tiles that multiply the colour: mid grey changes nothing.
const rnd = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const PATTERNS = {
  grain: (g, n) => { g.fillStyle = '#808080'; g.fillRect(0, 0, n, n); const r = rnd(7); for (let i = 0; i < 2600; i++) { const v = 112 + r() * 34; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * n, r() * n, 2, 2); } },
  asphalt: (g, n) => { g.fillStyle = '#7e7e7e'; g.fillRect(0, 0, n, n); const r = rnd(3); for (let i = 0; i < 5200; i++) { const v = 96 + r() * 70; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * n, r() * n, 1.5, 1.5); } },
  grass: (g, n) => { g.fillStyle = '#808080'; g.fillRect(0, 0, n, n); const r = rnd(11); for (let i = 0; i < 900; i++) { const v = 100 + r() * 62; g.fillStyle = `rgba(${v},${v},${v},0.55)`; g.beginPath(); g.arc(r() * n, r() * n, 2 + r() * 5, 0, 6.3); g.fill(); } },
  paving: (g, n) => { g.fillStyle = '#868686'; g.fillRect(0, 0, n, n); g.strokeStyle = 'rgba(90,90,90,0.55)'; g.lineWidth = 2; const c = n / 4; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * c, 0); g.lineTo(i * c, n); g.moveTo(0, i * c); g.lineTo(n, i * c); g.stroke(); } },
  tiles: (g, n) => { g.fillStyle = '#848484'; g.fillRect(0, 0, n, n); g.strokeStyle = 'rgba(96,96,96,0.5)'; g.lineWidth = 3; for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(0, i * n / 8); g.lineTo(n, i * n / 8); g.stroke(); } const r = rnd(5); for (let i = 0; i < 500; i++) { const v = 110 + r() * 40; g.fillStyle = `rgba(${v},${v},${v},0.5)`; g.fillRect(r() * n, r() * n, 6, 3); } },
  ripples: (g, n) => { g.fillStyle = '#808080'; g.fillRect(0, 0, n, n); g.lineWidth = 3; for (let i = 0; i < 6; i++) { g.strokeStyle = i % 2 ? 'rgba(150,150,150,0.5)' : 'rgba(108,108,108,0.45)'; g.beginPath(); for (let x = 0; x <= n; x += 8) { const y = (i + 0.5) * n / 6 + Math.sin(x / n * Math.PI * 4 + i) * 7; if (x) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); } },
  // one window per tile: a storey high, a bay wide
  windows: (g, n) => { g.fillStyle = '#868686'; g.fillRect(0, 0, n, n); g.fillStyle = '#4e545c'; g.fillRect(n * 0.3, n * 0.24, n * 0.4, n * 0.5); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(n * 0.3, n * 0.24, n * 0.4, n * 0.06); g.fillStyle = 'rgba(70,70,70,0.4)'; g.fillRect(0, n * 0.96, n, n * 0.04); },
};
// which pattern a layer wears, on which faces, and how large one tile is in metres
const WEAR = {
  terrain: ['grain', 'top', 6], urban: ['paving', 'top', 12], green: ['grass', 'top', 9], roads: ['asphalt', 'top', 5], paths: ['paving', 'top', 4],
  roofs: ['tiles', 'top', 4], water: ['ripples', 'top', 14], rivers: ['ripples', 'top', 10], sea: ['ripples', 'top', 30], buildings: ['windows', 'side', 3],
};

export class Preview {
  /** @param opts { interactive, autoRotate, onHover } */
  constructor(container, opts = {}) {
    this.el = container;
    this.opts = opts;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(MAT.fog);
    this.scene.fog = new THREE.Fog(MAT.fog, 1000, 2600);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.3;

    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 8000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.enabled = opts.interactive !== false;
    this.controls.addEventListener('change', () => this.render());

    this.sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xdfe9f2, 0x6b6a5c, 0.2));

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, map: matTexture() }));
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
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.size = 200; this.top = 10; this.mmPerM = 0.1;
    this.light = { az: 285, el: 38 };
    this.explodeBy = 0;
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
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() { this.renderer.render(this.scene, this.camera); }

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
        this.render();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Tells the caller what is under the pointer: the layer and the point, in model millimetres. */
  watchPointer(onHover) {
    const ray = new THREE.Raycaster(), v = new THREE.Vector2();
    let queued = null, down = false;
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', () => { down = true; onHover(null); });
    window.addEventListener('pointerup', () => { down = false; });
    dom.addEventListener('pointerleave', () => onHover(null));
    dom.addEventListener('pointermove', (e) => {
      if (down) return;
      queued = e;
      requestAnimationFrame(() => {
        if (!queued) return;
        const ev = queued; queued = null;
        const b = dom.getBoundingClientRect();
        v.set((ev.clientX - b.left) / b.width * 2 - 1, -((ev.clientY - b.top) / b.height) * 2 + 1);
        ray.setFromCamera(v, this.camera);
        const hit = ray.intersectObjects(this.group.children, false)[0];
        onHover(hit ? { id: hit.object.userData.id, x: hit.point.x, y: hit.point.y, clientX: ev.clientX, clientY: ev.clientY } : null);
      });
    });
  }

  clear() {
    for (const m of [...this.group.children]) { m.geometry.dispose(); m.material.dispose(); this.group.remove(m); }
  }

  material(l) {
    const wet = WATER.has(l.id);
    const mat = new THREE.MeshStandardMaterial({
      color: l.color, flatShading: true, metalness: 0,
      roughness: wet ? 0.14 : l.id === 'roads' ? 0.95 : 0.8, envMapIntensity: wet ? 1.6 : 0.8,
    });
    const wear = WEAR[l.id];
    if (!wear) return mat;
    const tile = wear[2] * this.mmPerM;                 // mm per tile
    // too fine to see: skip, rather than shimmer
    const strength = tile < 0.35 ? 0 : wear[0] === 'windows' ? Math.min(0.62, (tile - 0.35) * 0.9) : Math.min(0.55, 0.25 + tile * 0.12);
    const u = { pTex: { value: this.patterns[wear[0]] }, pTile: { value: 1 / Math.max(tile, 0.0001) }, pMix: { value: this.textured ? strength : 0 }, pSide: { value: wear[1] === 'side' ? 1 : 0 } };
    mat.userData.pattern = { u, strength };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nuniform sampler2D pTex;\nuniform float pTile;\nuniform float pMix;\nuniform float pSide;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec3 wn = normalize(cross(dFdx(vWp), dFdy(vWp)));
            float up = step(0.6, abs(wn.z));
            vec2 tuv = mix(vec2(abs(wn.x) > abs(wn.y) ? vWp.y : vWp.x, vWp.z), vWp.xy, up) * pTile;
            float use = mix(up, 1.0 - up, pSide);
            vec3 pat = texture2D(pTex, tuv).rgb * 2.0;
            diffuseColor.rgb *= mix(vec3(1.0), pat, pMix * use);
          }`);
    };
    return mat;
  }

  /** parts: [{key, id, color, positions, indices}] */
  setLayers(parts, info, keepView = false) {
    this.clear();
    this.mmPerM = info.mmPerM || 1000 / (info.scale || 5000);
    parts.forEach((l, order) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(l.positions, 3));
      g.setIndex(new THREE.BufferAttribute(l.indices, 1));
      const mesh = new THREE.Mesh(g, this.material(l));
      mesh.name = l.key || l.id;
      mesh.userData = { id: l.id, order };
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
    });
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

  setColor(key, color) {
    const m = this.group.getObjectByName(key);
    if (m) { m.material.color.set(color); this.render(); }
  }

  setTextures(on) {
    this.textured = on;
    for (const m of this.group.children) { const p = m.material.userData.pattern; if (p) p.u.pMix.value = on ? p.strength : 0; }
    this.render();
  }

  setLight(az, el) { this.light = { az, el }; this.updateLight(); }
  setShadows(on) { this.sun.castShadow = on; this.render(); }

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
    this.scene.fog.near = this.size * 5; this.scene.fog.far = this.size * 13;
    this.render();
  }

  /** Lift the parts apart, in printing order (0 = assembled). */
  explode(amount) {
    this.explodeBy = amount;
    for (const m of this.group.children) m.position.z = m.userData.order * amount;
    this.group.position.z = -(this.group.children.length - 1) * amount * 0.42;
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
    this.controls.update();
    this.render();
  }

  zoom(f) {
    const t = this.controls.target;
    this.camera.position.sub(t).multiplyScalar(f).add(t);
    this.controls.update();
    this.render();
  }
}
