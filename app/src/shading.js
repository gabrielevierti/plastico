// Contact shading: corners, courtyards and the foot of walls darken, as in a
// photographed model. The scene is drawn once into a buffer with its depth; a
// second pass looks around every pixel, a third blurs, tone-maps and shows it.
import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const COMMON = `
  varying vec2 vUv; uniform sampler2D tDepth; uniform mat4 invProj; uniform vec2 dpx;
  // depth belongs to the centre of its pixel: anywhere else a flat floor comes out in steps, and the steps in stripes
  vec3 at(vec2 uv) { uv = (floor(uv / dpx) + 0.5) * dpx; vec4 p = invProj * vec4(vec3(uv, texture2D(tDepth, uv).x) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }`;

export class ContactShading {
  constructor(renderer, scene, camera) {
    Object.assign(this, { renderer, scene, camera, radius: 6, strength: 1 });
    this.main = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.main.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.ao = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const depth = { tDepth: { value: this.main.depthTexture }, invProj: { value: camera.projectionMatrixInverse }, dpx: { value: new THREE.Vector2(1, 1) } };
    this.dpx = depth.dpx.value;
    this.look = new THREE.ShaderMaterial({
      uniforms: { ...depth, proj: { value: camera.projectionMatrix }, radius: { value: 6 }, px: { value: new THREE.Vector2() } }, vertexShader: VERT, depthTest: false, depthWrite: false,
      fragmentShader: COMMON + `
        uniform mat4 proj; uniform float radius; uniform vec2 px;
        void main() {
          // this pass is coarser than the depth: its own centres fall between two pixels, where rounding goes either way
          // and draws lines across the picture. So it first picks one pixel, then steps from it by whole pixels.
          vec2 me = (floor(vUv / dpx + 0.25) + 0.5) * dpx;
          if (texture2D(tDepth, me).x > 0.99999) { gl_FragColor = vec4(1.0); return; }
          vec3 p = at(me);
          vec3 r = at(me + vec2(px.x, 0.0)) - p, l = p - at(me - vec2(px.x, 0.0)), u = at(me + vec2(0.0, px.y)) - p, d = p - at(me - vec2(0.0, px.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          float reach = clamp(radius * proj[1][1] / -p.z * 0.5, 0.0, 0.16), sum = 0.0;
          vec2 g = floor(mod(gl_FragCoord.xy, 4.0)); float turn = mod(g.x * 5.0 + g.y * 11.0 + mod(g.x * g.y, 4.0) * 2.0, 16.0) / 16.0 * 6.2832;
          if (reach < px.y * 1.5) { gl_FragColor = vec4(1.0); return; }
          for (int i = 0; i < 20; i++) {
            float f = (float(i) + 0.5) / 20.0, a = float(i) * 2.39996 + turn;
            vec2 o = vec2(cos(a) * proj[0][0] / proj[1][1], sin(a)) * reach * f;
            vec3 v = at(me + o) - p; float len = length(v);
            sum += max(0.0, dot(v, n) / (len + 1e-4) - 0.14) * smoothstep(1.0, 0.3, len / radius);
          }
          gl_FragColor = vec4(vec3(clamp(1.0 - sum / 20.0 * 2.1, 0.0, 1.0)), 1.0);
        }`,
    });
    this.show = new THREE.ShaderMaterial({
      uniforms: { ...depth, tScene: { value: this.main.texture }, tAo: { value: this.ao.texture }, px: { value: new THREE.Vector2() }, strength: { value: 1 } }, vertexShader: VERT, depthTest: false, depthWrite: false,
      fragmentShader: COMMON + `
        uniform sampler2D tScene, tAo; uniform vec2 px; uniform float strength;
        void main() {
          float z = at(vUv).z, s = 0.0, w = 0.0;
          for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
            vec2 q = vUv + (vec2(i, j) - 1.5) * px; float k = exp(-abs(at(q).z - z) / max(0.4, -z * 0.004));
            s += texture2D(tAo, q).r * k; w += k;
          }
          gl_FragColor = vec4(texture2D(tScene, vUv).rgb * mix(vec3(1.0), mix(vec3(0.20, 0.21, 0.24), vec3(1.0), s / w), strength), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.look);
    this.quad.frustumCulled = false;
    this.stage = new THREE.Scene(); this.stage.add(this.quad);
    this.eye = new THREE.Camera();
  }
  /** Size on screen, in device pixels. */
  setSize(w, h) { this.w = w; this.h = h; this.setQuality(1, 1); }
  /** `scene` and `ao`: how fine the picture and its contact shading are, 1 = every pixel. */
  setQuality(scene, ao) {
    const w = Math.max(1, Math.round(this.w * scene)), h = Math.max(1, Math.round(this.h * scene));
    const aw = Math.max(1, Math.round(w * ao)), ah = Math.max(1, Math.round(h * ao));
    this.main.setSize(w, h); this.ao.setSize(aw, ah);
    this.dpx.set(1 / w, 1 / h); this.look.uniforms.px.value.set(1 / w, 1 / h); this.show.uniforms.px.value.set(1 / aw, 1 / ah);
  }
  /** `sameView`: neither camera nor model moved since the last picture, so its contact shading still holds. */
  render(sameView = false) {
    const r = this.renderer;
    r.setRenderTarget(this.main); r.render(this.scene, this.camera);
    this.look.uniforms.radius.value = this.radius; this.show.uniforms.strength.value = this.strength;
    if (!sameView) { this.quad.material = this.look; r.setRenderTarget(this.ao); r.render(this.stage, this.eye); }
    this.quad.material = this.show; r.setRenderTarget(null); r.render(this.stage, this.eye);
  }
}
