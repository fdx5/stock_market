import * as THREE from "three";

/** Full-screen passes, with one triangle and one camera shared by all of them. */
const triangle = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return g;
})();
export const passVertex = "out vec2 uvp; void main(){ uvp = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }";
export class Pass {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, options: Partial<THREE.ShaderMaterialParameters> = {}) {
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: passVertex, fragmentShader, uniforms,
      depthTest: false, depthWrite: false, toneMapped: false, ...options,
    });
    this.mesh = new THREE.Mesh(triangle, material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  get uniforms() { return this.mesh.material.uniforms; }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, layer = 0) {
    renderer.setRenderTarget(target, layer);
    renderer.render(this.scene, this.camera);
  }
  compile(renderer: THREE.WebGLRenderer) { renderer.compile(this.scene, this.camera); }
  dispose() { this.mesh.material.dispose(); }
}

const periodic = `
float hash(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
vec3 hash3(vec3 p){ return vec3(hash(p), hash(p + 17.7), hash(p + 41.3)); }
float gradn(vec3 p, float per){
  vec3 i = floor(p), f = p - i, u = f*f*f*(f*(f*6.-15.)+10.);
  float r[8];
  for (int k = 0; k < 8; k++){
    vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    vec3 g = normalize(hash3(mod(i + o, per)) * 2. - 1. + 1e-4);
    r[k] = dot(g, f - o);
  }
  return mix(mix(mix(r[0], r[1], u.x), mix(r[2], r[3], u.x), u.y), mix(mix(r[4], r[5], u.x), mix(r[6], r[7], u.x), u.y), u.z);
}
float fbmn(vec3 p, float per, int oct){ float t = 0., a = .5; for (int i = 0; i < oct; i++){ t += a * gradn(p, per); p *= 2.; per *= 2.; a *= .5; } return t; }
float cells(vec3 p, float per){
  vec3 i = floor(p), f = p - i; float m = 1.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++){
    vec3 o = vec3(x, y, z), c = o + hash3(mod(i + o, per)) - f; m = min(m, dot(c, c));
  }
  return 1. - sqrt(m);
}`;

/** 2-D noise atlas (R wide fbm, G wide fbm, B fine fbm, A cells), tileable, mip-mapped. */
export function bakeNoise2D(renderer: THREE.WebGLRenderer, size = 512) {
  const target = new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4,
  });
  const pass = new Pass(`precision highp float; in vec2 uvp; out vec4 o; ${periodic}
    void main(){ vec3 p = vec3(uvp, 0.);
      float a = fbmn(vec3(uvp * 5., .5), 5., 6), b = fbmn(vec3(uvp * 5., 7.5), 5., 6), c = fbmn(vec3(uvp * 22., 3.5), 22., 5);
      float w = cells(vec3(uvp * 16., 1.5), 16.) * .62 + cells(vec3(uvp * 34., 1.5), 34.) * .38;
      o = vec4(.5 + a * 1.15, .5 + b * 1.15, .5 + c * 1.2, w); }`, {});
  pass.render(renderer, target);
  pass.dispose();
  renderer.setRenderTarget(null);
  return target;
}

/** Cloud shape: R perlin-worley billows, G fine erosion. */
export function bakeNoise3D(renderer: THREE.WebGLRenderer, size: number) {
  const target = new THREE.WebGL3DRenderTarget(size, size, size, { depthBuffer: false });
  const t = target.texture;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  const slice = { value: 0 };
  const pass = new Pass(`precision highp float; in vec2 uvp; uniform float slice; out vec4 o; ${periodic}
    void main(){ vec3 p = vec3(uvp, slice);
      float pn = .5 + fbmn(p * 4., 4., 5) * 1.15;
      float w0 = cells(p * 4., 4.) * .62 + cells(p * 8., 8.) * .26 + cells(p * 16., 16.) * .12;
      float shape = clamp((pn - (w0 - 1.)) / (2. - w0), 0., 1.);
      shape = clamp(mix(shape, w0, .42) * 1.22 - .12, 0., 1.);
      float w1 = cells(p * 10., 10.) * .6 + cells(p * 20., 20.) * .4;
      o = vec4(shape, w1, 0., 1.); }`, { slice });
  for (let i = 0; i < size; i++) { slice.value = (i + .5) / size; pass.render(renderer, target, i); }
  pass.dispose();
  renderer.setRenderTarget(null);
  return target;
}

/** Sea foam: R thin torn lace, G thick fresh foam with bubble holes, B broad drifting rafts, A fine bubbles. Tileable. */
export function bakeFoam(renderer: THREE.WebGLRenderer, size: number) {
  const target = new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8,
  });
  const pass = new Pass(`precision highp float; in vec2 uvp; out vec4 o; ${periodic}
    vec2 two(vec2 p, vec2 per, float k){ vec2 i = floor(p), f = p - i; float a = 9., b = 9.;
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++){ vec2 g = vec2(x, y); vec3 h = hash3(vec3(mod(i + g, per), k)); float d = length(g + h.xy - f); if (d < a) { b = a; a = d; } else b = min(b, d); }
      return vec2(a, b); }
    float web(vec2 uv, float per, float k, float warp){
      vec2 w = vec2(fbmn(vec3(uv * 7., k), 7., 6), fbmn(vec3(uv * 7., k + 5.), 7., 6)); uv += w * warp;
      float thick = .06 + .42 * smoothstep(-.25, .35, fbmn(vec3(uv * 11., k + 9.), 11., 4));
      vec2 c = two(uv * per, vec2(per), k); return 1. - smoothstep(thick * .25, thick, c.y - c.x); }
    void main(){
      float mass = .5 + 1.2 * fbmn(vec3(uvp * 4., 2.5), 4., 6), mass2 = .5 + 1.2 * fbmn(vec3(uvp * 9., 12.5), 9., 5);
      float a = web(uvp, 13., 1., .17), b = web(uvp, 31., 2., .10), c = web(uvp, 71., 3., .05);
      float lace = max(a * .80, b * .86 * smoothstep(.25, .62, mass2)) * .62 + c * .42 * smoothstep(.30, .66, mass2) + .16 * mass;
      lace *= .30 + 1.05 * smoothstep(.28, .70, mass * .6 + mass2 * .4);
      float holes = two((uvp + fbmn(vec3(uvp * 8., 9.), 8., 4) * .02) * 60., vec2(60.), 4.).x, dense = clamp(.30 + .75 * mass + .35 * (mass2 - .5) - .5 * smoothstep(.55, .15, holes) * .8 + c * .18, 0., 1.);
      o = vec4(clamp(lace, 0., 1.), dense, clamp(b * .55 + mass2 * .5 - .05, 0., 1.), 1. - holes); }`, {});
  pass.render(renderer, target);
  pass.dispose();
  renderer.setRenderTarget(null);
  return target;
}
