import * as THREE from "three";
import { firmament } from "./firmament";
import { loadRailTexture } from "./land";
import { air, airGlsl, airUniforms, auroraGlsl, loungeSkyGlsl } from "./air";
import { Pass } from "./gpu";

const probeWidth = 512, probeHeight = 128;
/** The sky itself, and a small panorama of it (gradient, glow and aurora) that water and clouds read. */
export async function buildSky(scene: THREE.Scene, mobile: boolean, manager: THREE.LoadingManager, signal: AbortSignal) {
  const loader = new THREE.TextureLoader(manager);
  const size = mobile ? 1024 : 2048;
  const [shoal, nacre, milky, coast, lunar] = await Promise.all([
    loadRailTexture(loader, `shoal-${size}.webp`, signal),
    loadRailTexture(loader, `nacre-${size}.webp`, signal),
    loadRailTexture(loader, mobile ? "/img/sky/milkyway-2k.webp" : "/img/sky/milkyway-4k.webp", signal),
    loadRailTexture(loader, "/3d/wave-zone/fjord.webp", signal),
    loadRailTexture(loader, "/3d/moon.webp", signal),
  ]);
  shoal.wrapS = nacre.wrapS = THREE.RepeatWrapping;
  const atlas = { shoal: { value: shoal }, nacre: { value: nacre } };
  milky.colorSpace = coast.colorSpace = lunar.colorSpace = THREE.SRGBColorSpace;
  milky.wrapS = THREE.RepeatWrapping;
  milky.anisotropy = lunar.anisotropy = 4; coast.anisotropy = mobile ? 4 : 8;
  // On touch devices the reflection pass also supplies the integrated
  // aurora. Keep the stars, moon, dust and fine ribbons at native resolution.
  const target = new THREE.WebGLRenderTarget(mobile ? 768 : probeWidth, mobile ? 192 : probeHeight, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping,
  });
  air.probe.value = target.texture;
  const invProjection = { value: new THREE.Matrix4() }, camWorld = { value: new THREE.Matrix4() };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthWrite: false, depthFunc: THREE.LessEqualDepth,
    uniforms: { ...airUniforms, ...atlas, panorama: air.probe, milky: { value: milky }, lunar: { value: lunar }, coast: { value: coast }, invProjection, camWorld },
    vertexShader: `uniform mat4 invProjection, camWorld; out vec3 ray;
      void main(){ vec4 p = invProjection * vec4(position.xy, 1., 1.); ray = mat3(camWorld) * (p.xyz / p.w); gl_Position = vec4(position.xy, 1., 1.); }`,
    fragmentShader: `precision highp float;
      ${airGlsl}${auroraGlsl}${loungeSkyGlsl}${firmament}
      uniform sampler2D milky, lunar, coast, panorama;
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
        if (plate < 1.) col += (starField(d, 190., .972) + starField(d, ${mobile ? "90., .965" : "430., .962"}) * .5) * stars * clearSky * mix(.95, .28, plate);
        if (plate > .001) col = mix(col, nightPlate(coast, d, 0.) + keyLight * .03 * pow(max(0., dot(d, moonDir)), 5.), plate);
        if (cosmic > .001){
          vec3 c2 = col * vec3(.47,.54,.74);
          vec3 L = normalize(vec3(-.55,.64,-.38));
          vec4 m1 = planet(d, normalize(vec3(.72, .38, -.63)), .042, L, vec3(.55, .75, .95), vec3(.30, .42, .70), .6), m2 = planet(d, normalize(vec3(.46, .24, .88)), .085, L, vec3(.40, .80, .82), vec3(.20, .42, .62), .9);
          c2 = mix(c2, m1.rgb, m1.a) + m1.rgb * (1. - m1.a); c2 = mix(c2, m2.rgb, m2.a) + m2.rgb * (1. - m2.a);
          col = mix(col, c2, cosmic * smoothstep(-.01, .05, alt));
        }
        // A fixed spatial dither keeps the integration noise from
        // sparkling between frames on the slowly moving curtains.
        float n0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        ${mobile ? `
        if (alt > .015){
          vec2 tc = vec2(atan(d.x,-d.z)/6.2831853+.5, sqrt(asin(clamp(alt,0.,1.))/1.5707963));
          vec4 horizonSample = textureLod(panorama,tc,0.);
          col += horizonSample.a * mix(auroraLow,auroraHigh,.38) * (1.25 - .55 * plate);
        }` : `col += auroraAt(d,30,n0) * (1.25 - .55 * plate);`}
        col += polarRibbon(noiseMap, d, clock) * aurora * plate * 1.16;
        col += stardust(d);
        // Transcendent futuristic celestial orbital halo arc arching majestically across the upper sky!
        if (alt > .02){
          vec3 ringN = normalize(vec3(.26, .66, -.70));
          float planeD = abs(dot(d, ringN));
          float arcFade = smoothstep(.02, .22, alt) * (1. - .35 * cosmic);
          float mainArc = exp(-planeD * planeD * 42000.) * .42 + exp(-planeD * planeD * 3200.) * .085;
          float twinArc = exp(-pow(abs(planeD - .014), 2.) * 65000.) * .26;
          float ang = atan(d.x, -d.z);
          float pulse = .55 + .45 * sin(ang * 24. - clock * .45);
          float nodes = pow(.5 + .5 * sin(ang * 48. + clock * .25), 14.) * exp(-planeD * planeD * 18000.) * .95;
          vec3 arcC = mix(vec3(.22, .86, 1.), vec3(1., .74, .46), dusk * .55 + .25 * sin(ang * 3.));
          col += arcC * (mainArc * (.7 + .5 * pulse) + twinArc + nodes) * arcFade * .52;
        }
        col = evening(col,d);
        // The moon of the lounge window + photorealistic atmospheric lunar corona & subtle scattering halo.
        float sep = length(d - moonDir);
        col += keyLight * (exp(-sep * 32.) * .48 + exp(-sep * 8.5) * .095 + exp(-sep * 3.2) * .026) * (1. - cosmic * .45);
        // Subtle atmospheric moon-ring diffraction corona through high ice crystals
        float corona = exp(-pow(abs(sep - .095) * 28., 2.)) * .055 * (1. - cosmic);
        col += mix(vec3(.55, .75, 1.), vec3(1., .76, .58), smoothstep(.07, .12, sep)) * corona;
        if (sep < .034){
          vec3 e = normalize(cross(moonDir, vec3(0., 1., 0.))), n = cross(e, moonDir); vec2 q = vec2(dot(d, e), dot(d, n)) / .0285;
          float r = length(q); vec4 disc = texture(lunar, clamp(q * .485 + .5, 0., 1.));
          col = mix(col, vec3(1.28, 1.35, 1.46) * (.32 + disc.r * 2.05) * (.70 + .30 * sqrt(max(0., 1. - r * r * .82))), smoothstep(1., .965, r));
        }
        // High ice cloud catching the last colour.
        if (plate < 1. && alt > .03){
          vec2 q = d.xz / (alt + .10); vec2 wr = texture(noiseMap, q * .045 + clock * .0005).rg - .5;
          float ci = texture(noiseMap, q * vec2(.06, .17) + wr * .22 + vec2(clock * .0009, 0.)).r * .7 + texture(noiseMap, q * vec2(.21, .55) + wr * .5).b * .36;
          ci = smoothstep(.56, .86, ci) * smoothstep(.03, .22, alt) * (1. - .55 * smoothstep(.35, .8, alt));
          col = mix(col, horizon * .9 + glow * .42 * exp(-alt * 3.2) + keyLight * (.05 + .5 * exp(-sep * 5.)), ci * .46 * (1. - plate));
        }
        // Fine wind-sheared bands above the skyline pick up the last
        // copper light while the zenith slips into deep indigo.
        if (blueHour > 0.) {
          float edge = exp(-abs(alt-.018)*8.);
          col *= mix(vec3(1.), vec3(.18,.31,.61)+edge*vec3(.33,.16,.11), blueHour);
          if (alt>0. && alt<.62) {
            vec2 p = d.xz / (alt+.095) + eye.xz*.00018;
            vec2 bend = textureLod(noiseMap,p*.053+clock*.00085,0.).rg;
            float filaments = textureLod(noiseMap,p*vec2(.054,.57)+bend*.63,0.).b;
            float veil = smoothstep(.38,.82,filaments)*smoothstep(.24,.72,bend.x);
            vec3 tint=mix(vec3(1.,.29,.08),vec3(.56,.15,.88),smoothstep(.01,.30,alt));
            col+=tint*(edge*.14+veil*.12)*blueHour*(1.-smoothstep(.24,.62,alt));
          }
          if (festival.w>0.) {
            vec3 diff=normalize(festival.xyz-eye)-d;
            col+=festivalHue*festival.w*.26*exp(-dot(diff,diff)*26.);
          }
        }
        // A meteor now and then.
        float cyc = floor(clock / 13.), age = fract(clock / 13.) * 13. - 4.;
        if (age > 0. && age < 1.3){
          float s = fract(cyc * .618 + .31); vec3 a = normalize(vec3(sin(s * 6.28), .55 + .3 * fract(cyc * .37), cos(s * 6.28))), dir = normalize(cross(a, vec3(.3, .5, -.8)));
          vec3 rel = d - a; float along = dot(rel, dir) - age * .42, off = length(rel - dir * dot(rel, dir) - a * dot(rel, a));
          col += vec3(1.6, 1.9, 2.4) * exp(-off / max(.0011, fwidth(alt) * .7)) * smoothstep(-.22, 0., along) * step(along, 0.) * sin(age / 1.3 * 3.1416) * step(0., dot(d, a));
        }
        o = vec4(giant(col, d), 1.);
      }`,
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.name = "Sky Rail sky";
  scene.add(mesh);

  const pass = new Pass(`precision highp float; ${airGlsl}${auroraGlsl}${loungeSkyGlsl}${firmament} uniform sampler2D coast; in vec2 uvp; out vec4 o;
    void main(){ float a = (uvp.x - .5) * 6.2831853, e = uvp.y * uvp.y * 1.5707963; vec3 d = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
      vec3 c = airColor(d); if (plate > .001) c = mix(c, nightPlate(coast, d, 2.5), plate); vec3 curtainLight = auroraAt(d, 20, .5); c += curtainLight * (1. - .72 * plate) + polarRibbon(noiseMap, d, clock) * aurora * plate * 1.16;
      c = giant(evening(c + stardust(d),d), d);
      o = vec4(c, max(curtainLight.r, max(curtainLight.g, curtainLight.b))); }`, { ...airUniforms, ...atlas, coast: { value: coast } });
  let frame = 0;
  return {
    update(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      invProjection.value.copy(camera.projectionMatrixInverse); camWorld.value.copy(camera.matrixWorld);
      frame++;
      if (frame < 4 || (frame & 1)) pass.render(renderer, target);
    },
    dispose() { target.dispose(); pass.dispose(); shoal.dispose(); nacre.dispose(); milky.dispose(); coast.dispose(); lunar.dispose(); if (air.probe.value === target.texture) air.probe.value = null; },
  };
}
