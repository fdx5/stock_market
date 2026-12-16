import * as THREE from "three";
import { air, airGlsl, airUniforms } from "./air";
import { Pass } from "./gpu";
import { loadRailTexture } from "./land";

/** One shading model for everything built: moonlight, the sky panorama as reflection, and the air in front. */
export const surfaceGlsl = `
uniform sampler2D probe;
vec3 skyMirror(vec3 d, float rough){
  if(eye.y < -1.){
    float glow=pow(.5+.5*cos(d.x*14.+d.z*7.+eye.z*.043),6.);
    return fill*(.18+max(0.,d.y)*1.34+glow*.88)+keyLight*.08;
  }
  float lod = rough * 6.2;
  vec3 c = textureLod(probe, vec2(atan(d.x, -d.z) / 6.2831853 + .5, sqrt(clamp(asin(clamp(abs(d.y), 0., 1.)) / 1.5707963, 0., 1.))), lod).rgb;
  // Below the horizon lies the cyan sea.
  return mix(c, vec3(.010, .085, .105) * (keyLight + fill) + c * .22, smoothstep(.04 + rough * .3, -.10 - rough * .3, d.y));
}
vec3 surface(vec3 n, vec3 v, vec3 albedo, float rough, float metal, float sun){
  float nv = max(.001, dot(n, v)), nl = max(0., dot(n, moonDir)); vec3 h = normalize(v + moonDir); float nh = max(0., dot(n, h));
  vec3 f0 = mix(vec3(.04), albedo, metal); float a = max(rough * rough, .004), a2 = a * a;
  float d = a2 / (3.14159 * pow(nh * nh * (a2 - 1.) + 1., 2.)); float k = a * .5; float g = 1. / max((nl * (1. - k) + k) * (nv * (1. - k) + k), .02) * .25;
  vec3 f = f0 + (1. - f0) * pow(1. - max(0., dot(v, h)), 5.), fe = f0 + (max(vec3(1. - rough), f0) - f0) * pow(1. - nv, 5.);
  vec3 diffuse = albedo * (1. - metal) * (keyLight * nl * sun + skyLight(n) * 1.6);
  return diffuse + min(keyLight * nl * sun * d * g * f, vec3(8.)) + skyMirror(reflect(-v, n), rough) * fe * (1. - rough * .35);
}
`;
export const surfaceUniforms = () => ({ ...airUniforms, probe: air.probe });

/** A merged mesh painter: boxes, tubes and lathes written straight into one buffer with a colour and finish each. */
/** `skin`: a photographed layer of the facade sheets (see facade.py), repeated every `size` metres; `color` then tints it. */
export type Finish = { color: [number, number, number]; rough: number; metal: number; glow?: number; skin?: number; size?: number };
export class Builder {
  position: number[] = []; normal: number[] = []; paint: number[] = []; finish: number[] = []; skin: number[] = []; index: number[] = [];
  private v = new THREE.Vector3(); private n = new THREE.Vector3(); private nm = new THREE.Matrix3();
  add(geometry: THREE.BufferGeometry, finish: Finish, matrix?: THREE.Matrix4) {
    const p = geometry.attributes.position, n = geometry.attributes.normal, start = this.position.length / 3;
    if (matrix) this.nm.getNormalMatrix(matrix);
    for (let i = 0; i < p.count; i++) {
      this.v.fromBufferAttribute(p, i); this.n.fromBufferAttribute(n, i);
      if (matrix) { this.v.applyMatrix4(matrix); this.n.applyMatrix3(this.nm).normalize(); }
      this.position.push(this.v.x, this.v.y, this.v.z); this.normal.push(this.n.x, this.n.y, this.n.z);
      this.paint.push(...finish.color); this.finish.push(finish.rough, finish.metal, finish.glow ?? 0); this.skin.push(finish.skin ?? -1, finish.size ?? 1);
    }
    const flip = matrix ? matrix.determinant() < 0 : false;
    const ix = geometry.index ? Array.from(geometry.index.array) : Array.from({ length: p.count }, (_, i) => i);
    for (let i = 0; i < ix.length; i += 3) this.index.push(start + ix[i], start + ix[i + (flip ? 2 : 1)], start + ix[i + (flip ? 1 : 2)]);
    geometry.dispose();
    return this;
  }
  box(finish: Finish, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    return this.add(new THREE.BoxGeometry(w, h, d), finish, new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z));
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("paint", new THREE.Float32BufferAttribute(this.paint, 3));
    g.setAttribute("finish", new THREE.Float32BufferAttribute(this.finish, 3));
    if (this.skin.some(v => v >= 0)) g.setAttribute("skin", new THREE.Float32BufferAttribute(this.skin, 2));
    g.setIndex(this.index);
    return g;
  }
}
/** The shader for Builder meshes standing in the world; `place` may bend or move `p` and `n` (world space). */
export type Skins = { color: THREE.Texture; detail: THREE.Texture; dispose(): void };
/** The facade sheets as two texture arrays, mipmapped on the GPU. */
export async function loadSkins(renderer: THREE.WebGLRenderer, mobile: boolean, manager: THREE.LoadingManager, signal: AbortSignal): Promise<Skins> {
  const size = mobile ? 1024 : 2048, loader = new THREE.TextureLoader(manager);
  const pack = async (kind: string) => {
    const sheet = await loadRailTexture(loader, `facade-${kind}-${size}.webp`, signal); sheet.flipY = false; sheet.generateMipmaps = false; sheet.minFilter = THREE.LinearFilter;
    const target = new THREE.WebGLArrayRenderTarget(size, size, 5, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: mobile ? 4 : 12 });
    const pass = new Pass(`precision highp float; uniform sampler2D sheet; uniform float layer; in vec2 uvp; out vec4 o; void main(){ o = textureLod(sheet, vec2(uvp.x, (layer + clamp(uvp.y, .0002, .9998)) / 5.), 0.); }`, { sheet: { value: sheet }, layer: { value: 0 } });
    for (let i = 0; i < 5; i++) { pass.uniforms.layer.value = i; pass.render(renderer, target, i); }
    pass.dispose(); sheet.dispose(); renderer.setRenderTarget(null);
    return target;
  };
  const [color, detail] = await Promise.all([pack("color"), pack("detail")]);
  return { color: color.texture, detail: detail.texture, dispose() { color.dispose(); detail.dispose(); } };
}
/** Triplanar scans: stone courses stay level on every wall, and the slabs lie flat on the floors. */
const skinGlsl = `
uniform mediump sampler2DArray skinColor, skinDetail;
void skinned(vec2 sk, vec3 wp, inout vec3 n, inout vec3 albedo, inout float rough){
  vec3 g = n, w = pow(abs(g), vec3(8.)); w /= w.x + w.y + w.z; float L = sk.x;
  // A slow drift of tone and a small bend of the grid keep the repeat from showing across a facade.
  vec4 tone = texture(noiseMap, wp.xz * .011 + wp.y * .007); vec3 p = wp / sk.y + (tone.rgb - .5) * .06;
  vec3 col = vec3(0.), tn = vec3(0.); float r = 0.;
  if (w.x > .01){ vec2 u = vec2(p.z * sign(g.x), -p.y); vec3 c = texture(skinColor, vec3(u, L)).rgb, d = texture(skinDetail, vec3(u, L)).rgb; col += c * w.x; r += d.b * w.x; vec2 m = d.rg * 2. - 1.; tn += vec3(0., -m.y, m.x * sign(g.x)) * w.x; }
  if (w.y > .01){ vec2 u = p.xz; vec3 c = texture(skinColor, vec3(u, L)).rgb, d = texture(skinDetail, vec3(u, L)).rgb; col += c * w.y; r += d.b * w.y; vec2 m = d.rg * 2. - 1.; tn += vec3(m.x, 0., m.y) * w.y; }
  if (w.z > .01){ vec2 u = vec2(-p.x * sign(g.z), -p.y); vec3 c = texture(skinColor, vec3(u, L)).rgb, d = texture(skinDetail, vec3(u, L)).rgb; col += c * w.z; r += d.b * w.z; vec2 m = d.rg * 2. - 1.; tn += vec3(-m.x * sign(g.z), -m.y, 0.) * w.z; }
  albedo *= pow(col, vec3(2.2)) * (.90 + .2 * tone.b); rough = clamp(mix(r, rough, .25), .04, 1.); n = normalize(g + tn * .9);
}`;
export function builtMaterial(options: { attributes?: string; place?: string; light?: string; uniforms?: Record<string, THREE.IUniform>; skins?: Skins } = {}) {
  const skins = options.skins;
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: { ...surfaceUniforms(), ...options.uniforms, ...skins && { skinColor: { value: skins.color }, skinDetail: { value: skins.detail } } },
    defines: skins ? { SKINS: 1 } : {},
    vertexShader: `${airGlsl} in vec3 paint, finish; ${options.attributes ?? ""} out vec3 wp, wn, pa, fi;
      #ifdef SKINS
      in vec2 skin; out vec2 sk;
      #endif
      void main(){ vec3 p = position, n = normal; pa = paint; fi = finish;
        #ifdef SKINS
        sk = skin;
        #endif
 ${options.place ?? ""}
        vec4 w = modelMatrix * vec4(p, 1.); wp = w.xyz; wn = mat3(modelMatrix) * n; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} ${options.attributes?.replace(/\b(in|out) [^;]+;/g, "") ?? ""}
      in vec3 wp, wn, pa, fi; out vec4 o;
      #ifdef SKINS
      in vec2 sk; ${skinGlsl}
      #endif
      void main(){ vec3 n = normalize(wn), v = normalize(eye - wp); if (dot(n, v) < 0. && !gl_FrontFacing) n = -n;
        vec3 albedo = pa; float rough = fi.x; float skinnedHere = 0.;
        #ifdef SKINS
        if (sk.x > -.5){ skinned(sk, wp, n, albedo, rough); skinnedHere = 1.; }
        #endif
        vec3 c = surface(n, v, albedo, rough, fi.y, 1.) + pa * fi.z; ${options.light ?? ""}
        o = vec4(throughAir(c, wp), 1.); }`,
  });
}
