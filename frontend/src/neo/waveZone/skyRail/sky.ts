import * as THREE from "three";
import { cdn } from "../../../staticCdn";
import { air, airGlsl, airUniforms, auroraGlsl, loungeSkyGlsl } from "./air";
import { Pass } from "./gpu";

const probeWidth = 512, probeHeight = 128;
/** The sky itself, and a small panorama of it (gradient, glow and aurora) that water and clouds read. */
export function buildSky(scene: THREE.Scene, mobile: boolean, manager: THREE.LoadingManager) {
  const loader = new THREE.TextureLoader(manager);
  const milky = loader.load(cdn(mobile ? "/img/sky/milkyway-2k.webp" : "/img/sky/milkyway-4k.webp"));
  milky.colorSpace = THREE.SRGBColorSpace; milky.wrapS = THREE.RepeatWrapping; milky.anisotropy = 4;
  const coast = loader.load(cdn("/3d/wave-zone/fjord.webp"));
  coast.colorSpace = THREE.SRGBColorSpace; coast.anisotropy = 8;
  const lunar = loader.load(cdn("/3d/moon.webp"));
  lunar.colorSpace = THREE.SRGBColorSpace; lunar.anisotropy = 4;
  const invProjection = { value: new THREE.Matrix4() }, camWorld = { value: new THREE.Matrix4() }, jitter = { value: 0 };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthWrite: false, depthFunc: THREE.LessEqualDepth,
    uniforms: { ...airUniforms, milky: { value: milky }, lunar: { value: lunar }, coast: { value: coast }, invProjection, camWorld, jitter },
    vertexShader: `uniform mat4 invProjection, camWorld; out vec3 ray;
      void main(){ vec4 p = invProjection * vec4(position.xy, 1., 1.); ray = mat3(camWorld) * (p.xyz / p.w); gl_Position = vec4(position.xy, 1., 1.); }`,
    fragmentShader: `precision highp float;
      ${airGlsl}${auroraGlsl}${loungeSkyGlsl}
      uniform sampler2D milky, lunar, coast; uniform float jitter;
      in vec3 ray; out vec4 o;
      float h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      vec3 starField(vec3 d, float scale, float keep){
        vec3 a = abs(d); vec2 uv; float face;
        if (a.x > a.y && a.x > a.z) { uv = d.yz / a.x; face = d.x > 0. ? 1. : 2.; } else if (a.y > a.z) { uv = d.xz / a.y; face = d.y > 0. ? 3. : 4.; } else { uv = d.xy / a.z; face = d.z > 0. ? 5. : 6.; }
        uv = (uv * .5 + .5) * scale; vec2 i = floor(uv), f = uv - i;
        float px = max(fwidth(uv.x), fwidth(uv.y)); if (px > .5) return vec3(0.);
        float s = h13(vec3(i, face)); if (s < keep) return vec3(0.);
        vec2 c = .2 + .6 * vec2(h13(vec3(i, face + 11.)), h13(vec3(i, face + 23.)));
        float r = length(f - c), m = h13(vec3(i, face + 37.)); float w = max(px * .85, .035);
        float tw = .72 + .28 * sin(clock * (1.3 + 3.1 * m) + m * 90.);
        return mix(vec3(1., .78, .58), vec3(.62, .78, 1.), m) * exp(-r * r / (w * w)) * (.25 + 2.6 * pow(m, 5.)) * tw;
      }
      vec3 turnY(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(c*v.x + s*v.z, v.y, -s*v.x + c*v.z); }
      vec3 turnX(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x, c*v.y - s*v.z, s*v.y + c*v.z); }
      // A world lit from one side, with air at its rim; coverage in w.
      vec4 planet(vec3 d, vec3 at, float size, vec3 light, vec3 c1, vec3 c2, float bands){
        float b = dot(d, at); if (b < 0.) return vec4(0.);
        vec3 east = normalize(cross(at, vec3(.25, 1., .1))), north = cross(east, at); vec2 q = vec2(dot(d, east), dot(d, north)) / size; float r2 = dot(q, q);
        vec3 l = normalize(vec3(dot(light, east), dot(light, north), -dot(light, at)));
        if (r2 > 1.) return vec4(mix(c1, vec3(.6, .7, 1.), .6) * exp(-(sqrt(r2) - 1.) * 9.) * .30 * max(0., .4 + dot(normalize(q), l.xy)), 0.);
        vec3 n = vec3(q, sqrt(1. - r2));
        float turb = texture(noiseMap, vec2(q.x * .12 + clock * .0006, q.y * .5)).r - .5;
        float band = texture(noiseMap, vec2(.07 * q.x + clock * .0004, (q.y + turb * .12) * bands)).g;
        vec3 c = mix(c1, c2, smoothstep(.34, .66, band)) * (.72 + .5 * texture(noiseMap, n.xy * .35).b);
        float nl = smoothstep(-.08, .85, dot(n, l));
        return vec4(c * nl + vec3(.45, .62, 1.) * pow(1. - n.z, 3.) * (nl + .06) * .9, smoothstep(1., .985, r2));
      }
      void main(){
        vec3 d = normalize(ray); float alt = d.y;
        vec3 col = airColor(d);
        float clearSky = smoothstep(-.02, .16, alt);
        // Milky Way, tilted to rise over the strait.
        vec3 g = turnX(turnY(d, -.62), 1.06);
        vec2 uv = vec2(atan(g.x, -g.z) / 6.2831853 + .5, asin(clamp(g.y, -1., 1.)) / 3.14159265 + .5);
        vec3 mw = textureGrad(milky, uv, vec2(dFdx(g.x), dFdx(g.y)) * .16, vec2(dFdy(g.x), dFdy(g.y)) * .16).rgb;
        float own = 1. - plate;
        col += mw * mw * vec3(1.25, 1.12, 1.45) * 1.5 * stars * clearSky * (1. + cosmic * .9) * own;
        col += (starField(d, 190., .972) + starField(d, ${mobile ? "90., .965" : "430., .962"}) * .5) * stars * clearSky * mix(.95, .28, plate);
        if (plate > .001) col = mix(col, nightPlate(coast, d, 0.) + keyLight * .03 * pow(max(0., dot(d, moonDir)), 5.), plate);
        if (cosmic > .001){
          // The other sky: a ringed giant, two small moons and a slow nebula.
          float neb = texture(noiseMap, uv * vec2(1.4, .9) + .1).r * .6 + texture(noiseMap, uv * vec2(4.3, 2.9) + clock * .0007).g * .4;
          float neb2 = texture(noiseMap, uv * vec2(2.1, 1.3) + .6).g;
          vec3 c2 = col + clearSky * (vec3(.95, .16, .52) * pow(smoothstep(.40, .80, neb), 2.) + vec3(.10, .42, .95) * pow(smoothstep(.45, .8, neb2), 2.)) * .62;
          vec3 at = normalize(vec3(-.30, .30, -.92)), L = normalize(vec3(.85, .42, .28)), pole = normalize(vec3(.30, .90, .34));
          vec4 p = planet(d, at, .235, L, vec3(.92, .54, .44), vec3(.42, .22, .52), 1.1);
          float den = dot(d, pole), tt = dot(at, pole) / (abs(den) < 1e-4 ? 1e-4 : den); vec3 rp = (d * tt - at) / .235; float rr = length(rp);
          float ring = tt > 0. ? smoothstep(1.28, 1.34, rr) * smoothstep(2.35, 2.2, rr) : 0.;
          ring *= (.35 + .65 * smoothstep(.3, .6, texture(noiseMap, vec2(rr * .55, .5)).g)) * (1. - .85 * smoothstep(.04, .0, abs(rr - 1.86)));
          bool front = tt < dot(d, at);
          float shadow = smoothstep(.85, 1.1, length(rp - L * dot(rp, L))) + step(0., dot(rp, L));
          vec3 rc = mix(vec3(.95, .74, .62), vec3(.55, .55, .95), smoothstep(1.3, 2.3, rr)) * .75 * clamp(shadow, .08, 1.);
          if (!front) c2 = mix(c2, rc, ring * .8);
          c2 = mix(c2, p.rgb, p.a) + p.rgb * (1. - p.a);
          if (front) c2 = mix(c2, rc, ring * .8);
          vec4 m1 = planet(d, normalize(vec3(.62, .46, -.55)), .042, L, vec3(.55, .75, .95), vec3(.30, .42, .70), .6), m2 = planet(d, normalize(vec3(.86, .22, .30)), .085, L, vec3(.40, .80, .82), vec3(.20, .42, .62), .9);
          c2 = mix(c2, m1.rgb, m1.a) + m1.rgb * (1. - m1.a); c2 = mix(c2, m2.rgb, m2.a) + m2.rgb * (1. - m2.a);
          col = mix(col, c2, cosmic * smoothstep(-.01, .05, alt));
        }
        float n0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + jitter);
        col += auroraAt(d, ${mobile ? 14 : 30}, n0) * (1.25 - .55 * plate) + ribbon(d, clock) * aurora * plate * 1.45;
        // Transcendent futuristic celestial orbital halo arc arching majestically across the upper sky!
        if (alt > .02){
          vec3 ringN = normalize(vec3(.26, .66, -.70));
          float planeD = abs(dot(d, ringN));
          float arcFade = smoothstep(.02, .22, alt) * (1. - .35 * cosmic);
          float mainArc = exp(-planeD * planeD * 42000.) * .42 + exp(-planeD * planeD * 3200.) * .085;
          float twinArc = exp(-pow(planeD - .014, 2.) * 65000.) * .26;
          float ang = atan(d.x, -d.z);
          float pulse = .55 + .45 * sin(ang * 24. - clock * .45);
          float nodes = pow(.5 + .5 * sin(ang * 48. + clock * .25), 14.) * exp(-planeD * planeD * 18000.) * .95;
          vec3 arcC = mix(vec3(.22, .86, 1.), vec3(1., .74, .46), dusk * .55 + .25 * sin(ang * 3.));
          col += arcC * (mainArc * (.7 + .5 * pulse) + twinArc + nodes) * arcFade * .52;
        }
        // The moon of the lounge window + photorealistic atmospheric lunar corona & subtle scattering halo.
        float sep = length(d - moonDir);
        col += keyLight * (exp(-sep * 32.) * .48 + exp(-sep * 8.5) * .095 + exp(-sep * 3.2) * .026) * (1. - cosmic * .45);
        // Subtle atmospheric moon-ring diffraction corona through high ice crystals
        float corona = exp(-pow((sep - .095) * 28., 2.)) * .055 * (1. - cosmic);
        col += mix(vec3(.55, .75, 1.), vec3(1., .76, .58), smoothstep(.07, .12, sep)) * corona;
        if (sep < .034){
          vec3 e = normalize(cross(moonDir, vec3(0., 1., 0.))), n = cross(e, moonDir); vec2 q = vec2(dot(d, e), dot(d, n)) / .0285;
          float r = length(q); vec4 disc = texture(lunar, clamp(q * .485 + .5, 0., 1.));
          col = mix(col, vec3(1.28, 1.35, 1.46) * (.32 + disc.r * 2.05) * (.70 + .30 * sqrt(max(0., 1. - r * r * .82))), smoothstep(1., .965, r));
        }
        // High ice cloud catching the last colour.
        if (alt > .03){
          vec2 q = d.xz / (alt + .10); vec2 wr = texture(noiseMap, q * .045 + clock * .0005).rg - .5;
          float ci = texture(noiseMap, q * vec2(.06, .17) + wr * .22 + vec2(clock * .0009, 0.)).r * .7 + texture(noiseMap, q * vec2(.21, .55) + wr * .5).b * .36;
          ci = smoothstep(.56, .86, ci) * smoothstep(.03, .22, alt) * (1. - .55 * smoothstep(.35, .8, alt));
          col = mix(col, horizon * .9 + glow * .42 * exp(-alt * 3.2) + keyLight * (.05 + .5 * exp(-sep * 5.)), ci * .46 * (1. - plate));
        }
        // A meteor now and then.
        float cyc = floor(clock / 13.), age = fract(clock / 13.) * 13. - 4.;
        if (age > 0. && age < 1.3){
          float s = fract(cyc * .618 + .31); vec3 a = normalize(vec3(sin(s * 6.28), .55 + .3 * fract(cyc * .37), cos(s * 6.28))), dir = normalize(cross(a, vec3(.3, .5, -.8)));
          vec3 rel = d - a; float along = dot(rel, dir) - age * .42, off = length(rel - dir * dot(rel, dir) - a * dot(rel, a));
          col += vec3(1.6, 1.9, 2.4) * exp(-off / max(.0011, fwidth(alt) * .7)) * smoothstep(-.22, 0., along) * step(along, 0.) * sin(age / 1.3 * 3.1416) * step(0., dot(d, a));
        }
        o = vec4(col, 1.);
      }`,
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.name = "Sky Rail sky";
  scene.add(mesh);

  const target = new THREE.WebGLRenderTarget(probeWidth, probeHeight, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping,
  });
  air.probe.value = target.texture;
  const pass = new Pass(`precision highp float; ${airGlsl}${auroraGlsl}${loungeSkyGlsl} uniform sampler2D coast; in vec2 uvp; out vec4 o;
    void main(){ float a = (uvp.x - .5) * 6.2831853, e = uvp.y * uvp.y * 1.5707963; vec3 d = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
      vec3 c = airColor(d); if (plate > .001) c = mix(c, nightPlate(coast, d, 2.5), plate); c += auroraAt(d, 16, .5) * (1. - .72 * plate) + ribbon(d, clock) * aurora * plate * 1.15;
      c += cosmic * vec3(.42, .22, .40) * .35 * smoothstep(.45, .7, texture(noiseMap, uvp * vec2(2., .7)).r);
      c += cosmic * vec3(.85, .55, .50) * .6 * smoothstep(.26, .20, length(d - normalize(vec3(-.30, .30, -.92))));
      o = vec4(c, 1.); }`, { ...airUniforms, coast: { value: coast } });
  let frame = 0;
  return {
    update(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      invProjection.value.copy(camera.projectionMatrixInverse); camWorld.value.copy(camera.matrixWorld);
      jitter.value = (frame++ % 16) * .618034 % 1;
      if (frame < 4 || (frame & 1)) pass.render(renderer, target);
    },
    dispose() { target.dispose(); pass.dispose(); milky.dispose(); coast.dispose(); lunar.dispose(); air.probe.value = null; },
  };
}
