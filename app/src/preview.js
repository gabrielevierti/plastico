// 3D preview. It shows exactly the meshes that get exported, on a cutting mat,
// with a sun you can move and real shadows.

import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

const WATER = new Set(['water', 'rivers', 'sea']);
const GROUND = {
  mat: { base: '#1d5345', fine: 'rgba(255,255,255,0.09)', bold: 'rgba(240,205,70,0.5)', fog: '#153d33' },
  sky: { base: '#b9b4a8', fine: 'rgba(0,0,0,0.035)', bold: 'rgba(0,0,0,0.07)', fog: '#c9d6e2' },
  studio: { base: '#e9e9e4', fine: 'rgba(0,0,0,0.03)', bold: 'rgba(0,0,0,0.07)', fog: '#f1f1ed' },
};

function gridTexture(style) {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = style.base;
  g.fillRect(0, 0, 1024, 1024);
  const cell = 1024 / 5;                               // one tile is 50 mm, one cell 10 mm
  g.lineWidth = 2;
  g.strokeStyle = style.fine;
  g.beginPath();
  for (let i = 1; i < 5; i++) { g.moveTo(i * cell, 0); g.lineTo(i * cell, 1024); g.moveTo(0, i * cell); g.lineTo(1024, i * cell); }
  g.stroke();
  g.lineWidth = 4;
  g.strokeStyle = style.bold;
  g.strokeRect(0, 0, 1024, 1024);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Preview {
  /** @param opts { background, interactive, autoRotate } */
  constructor(container, opts = {}) {
    this.el = container;
    this.opts = opts;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.3;

    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 8000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.enableDamping = false;
    this.controls.enabled = opts.interactive !== false;
    this.controls.addEventListener('change', () => this.render());
    if (opts.zoom === false) this.controls.enableZoom = false;

    this.sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.radius = 2.5;
    this.sun.shadow.normalBias = 0.25;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xdfe9f2, 0x6b6a5c, 0.2));

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }));
    this.ground.receiveShadow = true;
    this.ground.position.z = -0.02;
    this.scene.add(this.ground);

    // A plain sky dome: blue overhead, pale at the horizon, a soft glow around the sun.
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { sunDir: { value: new THREE.Vector3(0, 0, 1) } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vDir; uniform vec3 sunDir;
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.z, 0.0, 1.0);
          vec3 col = mix(vec3(0.80, 0.87, 0.93), vec3(0.24, 0.47, 0.78), pow(h, 0.55));
          float s = max(dot(d, normalize(sunDir)), 0.0);
          col += vec3(1.0, 0.86, 0.62) * (pow(s, 24.0) * 0.35 + pow(s, 900.0) * 3.0);
          col = mix(vec3(0.79, 0.84, 0.88), col, smoothstep(-0.02, 0.06, d.z));
          gl_FragColor = vec4(col, 1.0);
        }`,
    }));
    this.sky.scale.setScalar(5000);
    this.sky.visible = false;
    this.scene.add(this.sky);

    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.size = 200; this.top = 10;
    this.light = { az: 285, el: 38 };
    this.shadows = true;
    this.explodeBy = 0;
    this.setBackground(opts.background || 'mat');
    this.fit();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    if (opts.autoRotate) this.spin(opts.autoRotate);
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

  clear() {
    for (const m of [...this.group.children]) { m.geometry.dispose(); m.material.dispose(); this.group.remove(m); }
  }

  /** parts: [{key, id, color, positions, indices}] */
  setLayers(parts, info, keepView = false) {
    this.clear();
    parts.forEach((l, order) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(l.positions, 3));
      g.setIndex(new THREE.BufferAttribute(l.indices, 1));
      const wet = WATER.has(l.id);
      const mat = new THREE.MeshStandardMaterial({
        color: l.color, flatShading: true, metalness: 0,
        roughness: wet ? 0.12 : l.id === 'roads' ? 0.95 : 0.78, envMapIntensity: wet ? 1.6 : 0.8,
      });
      const mesh = new THREE.Mesh(g, mat);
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

  setBackground(kind) {
    const style = GROUND[kind] || GROUND.mat;
    this.background = GROUND[kind] ? kind : 'mat';
    if (this.ground.material.map) this.ground.material.map.dispose();
    this.ground.material.map = gridTexture(style);
    this.ground.material.map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.ground.material.map.repeat.setScalar(this.size * 14 / 50);
    this.ground.material.needsUpdate = true;
    this.sky.visible = this.background === 'sky';
    this.scene.background = this.sky.visible ? null : new THREE.Color(style.fog);
    this.scene.fog = new THREE.Fog(style.fog, this.size * 5, this.size * 13);
    this.updateLight();
  }

  setLight(az, el) { this.light = { az, el }; this.updateLight(); }
  setShadows(on) { this.shadows = on; this.sun.castShadow = on; this.render(); }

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
    this.sun.shadow.normalBias = this.size / 700;
    this.sky.material.uniforms.sunDir.value.copy(dir);
    this.sky.scale.setScalar(this.size * 30);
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
    const d = this.size * dist, a = (az - 90) * Math.PI / 180, e = el * Math.PI / 180;
    this.controls.target.set(0, 0, this.top * 0.25);
    this.camera.position.set(Math.cos(a) * Math.cos(e) * d, Math.sin(a) * Math.cos(e) * d, Math.sin(e) * d + this.top * 0.25);
    this.camera.near = this.size / 100; this.camera.far = this.size * 80;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = this.size * 0.15; this.controls.maxDistance = this.size * 6;
    this.controls.update();
    this.render();
  }

  zoom(f) {
    const t = this.controls.target;
    this.camera.position.sub(t).multiplyScalar(f).add(t);
    this.controls.update();
    this.render();
  }

  snapshot() { this.render(); return this.renderer.domElement.toDataURL('image/png'); }
}
