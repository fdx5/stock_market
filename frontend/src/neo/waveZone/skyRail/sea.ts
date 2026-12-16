import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { bakeFoam, passVertex } from "./gpu";
import { Patches, patchGlsl, type Land } from "./land";
import { landLightGlsl } from "./terrain";

/** A wind sea computed every frame: three directional spectra through an inverse FFT on the GPU
 * (height, choppy displacement, slopes and the folding that makes foam). */
const tiles = [463, 109, 27];
function buildWaves(renderer: THREE.WebGLRenderer, mobile: boolean) {
  const n = mobile ? 128 : 256, bands = mobile ? 2 : 3, stages = Math.log2(n);
  const size = mobile ? [tiles[0] * .55, tiles[1] * .42] : tiles;
  const target = (w: number, h: number, count: number, options: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(w, h, {
    count, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...options,
  });
  const seed = target(n * bands, n, 1);
  let a = target(n * bands, n, 2), b = target(n * bands, n, 2);
  const maps = Array.from({ length: bands }, () => target(n, n, 2, {
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    generateMipmaps: true, anisotropy: mobile ? 2 : 8,
  }));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  const scene = new THREE.Scene(), camera = new THREE.Camera(), mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false; scene.add(mesh);
  const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: passVertex, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    fragmentShader: `precision highp float; precision highp int; precision highp sampler2D;
      const int N = ${n}; const float L[3] = float[3](${[size[0], size[1], size[2] ?? 1].map(v => v.toFixed(2)).join(",")});
      vec2 waveK(ivec2 p, int band){ ivec2 m = ivec2(p.x < N/2 ? p.x : p.x - N, p.y < N/2 ? p.y : p.y - N); return 6.2831853 * vec2(m) / L[band]; }
      vec2 mul(vec2 a, vec2 b){ return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
      ${fragmentShader}`,
  });
  const draw = (material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => { mesh.material = material; renderer.setRenderTarget(to); renderer.render(scene, camera); };

  // JONSWAP-like spectrum from the open strait, split between the tiles by wavelength.
  const start = make(`layout(location=0) out vec4 o;
    uint mixh(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; v ^= v >> 16u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; return v.x ^ v.z; }
    vec2 gauss(ivec2 p, int s){ float a = (float(mixh(uvec3(p, s))) + 1.) / 4294967808., b = float(mixh(uvec3(p, s + 7))) / 4294967296.; return sqrt(-2. * log(a)) * vec2(cos(6.2831853*b), sin(6.2831853*b)); }
    float amp(vec2 k, int band){
      float l = length(k); if (l < 1e-5) return 0.;
      float lo = band == 0 ? 0. : 6.2831853 / L[band] * 5., hi = band == ${bands - 1} ? 1e9 : 6.2831853 / L[band + 1] * 5.;
      if (l < lo || l >= hi) return 0.;
      const float g = 9.81, U = 8.5; float wp = .88 * g / U * 1.25, w = sqrt(g * l);
      float s = w <= wp ? .07 : .09, gam = pow(2.4, exp(-(w-wp)*(w-wp)/(2.*s*s*wp*wp)));
      float S = .0090 * g * g / pow(w, 5.) * exp(-1.25 * pow(wp/w, 4.)) * gam;
      float c = dot(k / l, normalize(vec2(.34, .94))); float spread = .24 + .76 * pow(max(0., c), w < 1.6 * wp ? 6. : 2.6);
      if (c < 0.) spread = .10;
      float dk = 6.2831853 / L[band];
      return sqrt(2. * S * spread * .32 * (.5 * sqrt(g / l)) / l) * dk * exp(-l*l*.0016);
    }
    void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int band = q.x / N; ivec2 p = ivec2(q.x - band*N, q.y), r = (N - p) % N;
      vec2 k = waveK(p, band), kr = waveK(r, band);
      o = vec4(gauss(p, band*31) * amp(k, band), gauss(r, band*31) * amp(kr, band) * vec2(1., -1.)) * .7071; }`, {});
  draw(start, seed); start.dispose();

  const time = { value: 0 };
  const evolve = make(`layout(location=0) out vec4 A; layout(location=1) out vec4 B; uniform sampler2D seed; uniform float time;
    vec2 I(vec2 v){ return vec2(-v.y, v.x); }
    void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int band = q.x / N; vec2 k = waveK(ivec2(q.x - band*N, q.y), band); float l = max(length(k), 1e-5);
      vec4 s = texelFetch(seed, q, 0); float w = sqrt(9.81 * l) * time; vec2 e = vec2(cos(w), sin(w));
      vec2 h = mul(s.xy, e) + mul(s.zw, vec2(e.x, -e.y)), ih = I(h);
      vec2 dx = ih * k.x / l, dz = ih * k.y / l, sx = ih * k.x, sz = ih * k.y, xx = -h * k.x*k.x / l, zz = -h * k.y*k.y / l, xz = -h * k.x*k.y / l;
      A = vec4(dx + I(dz), h + I(xz)); B = vec4(sx + I(sz), xx + I(zz)); }`, { seed: { value: seed.texture }, time });
  const u = { inA: { value: null as THREE.Texture | null }, inB: { value: null as THREE.Texture | null }, span: { value: 2 }, vertical: { value: 0 } };
  const butterfly = make(`layout(location=0) out vec4 A; layout(location=1) out vec4 B; uniform sampler2D inA, inB; uniform int span, vertical;
    void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int band = q.x / N; int x = vertical == 1 ? q.y : q.x - band*N;
      int e = (x / span) * (span / 2) + x % (span / 2), o = e + N / 2; float t = 6.2831853 * float(x % span) / float(span); vec2 w = vec2(cos(t), sin(t));
      ivec2 pe = vertical == 1 ? ivec2(q.x, e) : ivec2(e + band*N, q.y), po = vertical == 1 ? ivec2(q.x, o) : ivec2(o + band*N, q.y);
      vec4 a0 = texelFetch(inA, pe, 0), a1 = texelFetch(inA, po, 0), b0 = texelFetch(inB, pe, 0), b1 = texelFetch(inB, po, 0);
      A = a0 + vec4(mul(w, a1.xy), mul(w, a1.zw)); B = b0 + vec4(mul(w, b1.xy), mul(w, b1.zw)); }`, u);
  const finish = make(`layout(location=0) out vec4 A; layout(location=1) out vec4 B; uniform sampler2D inA, inB; uniform int band;
    void main(){ ivec2 q = ivec2(gl_FragCoord.xy) + ivec2(band*N, 0); vec4 a = texelFetch(inA, q, 0), b = texelFetch(inB, q, 0);
      const float chop = 1.25; float xx = b.z * chop, zz = b.w * chop, xz = a.w * chop; float J = (1. + xx) * (1. + zz) - xz * xz;
      A = vec4(a.x * chop, a.z, a.y * chop, J); vec2 s = b.xy / vec2(max(.35, 1. + xx), max(.35, 1. + zz)); B = vec4(s, dot(s, s), clamp(1.05 - J, 0., 2.)); }`,
    { inA: { value: null }, inB: { value: null }, band: { value: 0 } });
  let turn = 0;
  return {
    size, bands, maps,
    update(t: number) {
      // Phones compute the sea every other frame.
      if (mobile && turn++ & 1) return;
      const saved = renderer.getRenderTarget();
      time.value = t;
      draw(evolve, a);
      for (let v = 0; v < 2; v++) for (let s = 1; s <= stages; s++) {
        u.inA.value = a.textures[0]; u.inB.value = a.textures[1]; u.span.value = 2 ** s; u.vertical.value = v;
        draw(butterfly, b); [a, b] = [b, a];
      }
      finish.uniforms.inA.value = a.textures[0]; finish.uniforms.inB.value = a.textures[1];
      for (let i = 0; i < bands; i++) { finish.uniforms.band.value = i; draw(finish, maps[i]); }
      renderer.setRenderTarget(saved);
    },
    dispose() { for (const t of [seed, a, b, ...maps]) t.dispose(); evolve.dispose(); butterfly.dispose(); finish.dispose(); geometry.dispose(); },
  };
}

const surfGlsl = `
// Swell that stands up and breaks where the bottom rises. Full size in the lounge's open bay, small in the fjords.
float openSea(vec2 p){ vec2 q = (p - vec2(10., -70.)) / vec2(430., 210.); return .30 + .70 * exp(-dot(q, q)); }
// x height, y slope along the shore distance, z phase in turns, w how hard it breaks here
vec4 breaker(vec2 p, float shore, float open){
  // Multi-octave organic coastline wobble eliminates any regular parallel striping!
  float w1 = textureLod(noiseMap, p * .0024 + .17, 0.).r - .5;
  float w2 = textureLod(noiseMap, p * .0095 + vec2(.41, .19), 0.).g - .5;
  float w3 = textureLod(noiseMap, p * .027 - .11, 0.).b - .5;
  float wob = w1 * 48. + w2 * 16. + w3 * 5.;
  float ph = (shore + wob) * .132 + clock * .52;
  float c = .5 + .5 * cos(ph), peak = c * c * c * c;
  float env = smoothstep(115., 48., shore) * smoothstep(1., 18., shore) * open * (.50 + .95 * textureLod(noiseMap, p * .0048 + .31, 0.).g);
  return vec4(peak * env * 2.5, env * 2.5 * 4. * c * c * c * (-.5 * sin(ph)) * .132, ph / 6.2831853, env);
}`;

export function buildSea(scene: THREE.Scene, renderer: THREE.WebGLRenderer, land: Land, probe: { value: THREE.Texture | null }, mobile: boolean, plunge: THREE.Vector3) {
  const waves = buildWaves(renderer, mobile), three = waves.bands > 2;
  const flat = [-4, 5];
  const patches = new Patches(32, mobile ? 2 : 1.25, mobile ? 10 : 11, mobile ? 1.7 : 2.4, (x, z, size) => land.bounds(x, z, size)[0] > 14 ? null : flat);
  const froth = bakeFoam(renderer, mobile ? 512 : 1024);
  const uniforms: Record<string, THREE.IUniform> = {
    ...airUniforms, lightNear: { value: land.lightNear }, lightFar: { value: land.lightFar },
    cover5: { value: land.cover }, ridge: { value: land.ridge }, probe, foam: { value: froth.texture }, seabed: {value:land.heightNear}, pool: { value: new THREE.Vector3(plunge.x, plunge.z, 60) },
  };
  waves.maps.forEach((m, i) => { uniforms["disp" + i] = { value: m.textures[0] }; uniforms["slope" + i] = { value: m.textures[1] }; });
  const S = waves.size.map(v => (1 / v).toFixed(7));
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms,
    vertexShader: `precision highp float; precision highp int;
      uniform sampler2D disp0, disp1, cover5;
      ${airGlsl}${patchGlsl}${surfGlsl}
      out vec3 wp; out vec2 rest; out float calm;
      void main(){
        vec2 p = patchPoint(eye.y); rest = p;
        float d = length(vec3(p.x, 0., p.y) - eye);
        vec2 c = (p - vec2(0., -1280.)) / 5120. + .5;
        float shore = (textureLod(cover5, clamp(c, 0., 1.), 0.).g - .5) * 240.;
        bool inside = max(abs(c.x - .5), abs(c.y - .5)) < .49;
        // Sheltered water lies flatter; the swell also dies on the rocks.
        calm = inside ? mix(.30, 1., smoothstep(0., 112., shore)) : 1.;
        vec3 q = textureLod(disp0, p * ${S[0]}, 0.).xyz * (1. - smoothstep(900., 2600., d)) + textureLod(disp1, p * ${S[1]}, 0.).xyz * (1. - smoothstep(220., 620., d));
        wp = vec3(p.x, 0., p.y) + q * calm;
        if (inside && shore < 130. && d < 1400.) wp.y += breaker(p, shore, openSea(p)).x;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float;
      ${airGlsl}${landLightGlsl}${surfGlsl}
      uniform highp sampler2D seabed; uniform vec3 pool; uniform sampler2D slope0, slope1${three ? ", slope2" : ""}, ridge, probe, foam;
      in vec3 wp; in vec2 rest; in float calm; out vec4 o;
      vec3 skyProbe(vec3 d, float lod){ d.y = abs(d.y); return textureLod(probe, vec2(atan(d.x, -d.z) / 6.2831853 + .5, sqrt(clamp(asin(clamp(d.y, 0., 1.)) / 1.5707963, 0., 1.))), lod).rgb; }
      float ground(vec2 p){ return texture(ridge, (p - vec2(0., -1280.)) / 25600. + .5).r; }
      void main(){
        vec3 V = eye - wp; float dist = length(V); V /= dist;
        vec4 s0 = texture(slope0, rest * ${S[0]}), s1 = texture(slope1, rest * ${S[1]}), s2 = ${three ? `texture(slope2, rest * ${S[2]})` : "vec4(0.)"};
        // A slow broad pattern of gusts breaks up the repeats.
        vec4 wide = texture(noiseMap, rest * .00062 + clock * .0004), gust = texture(noiseMap, rest * .0043 - clock * vec2(.0021, .0013));
        float wind = .66 + .62 * smoothstep(.30, .70, wide.r * .6 + gust.g * .4);
        // Fine capillary micro-ripples sharpen the liquid-glass reflection up close!
        vec2 capA = texture(noiseMap, rest * .16 + clock * vec2(.024, -.018)).rg - .5;
        vec2 capB = texture(noiseMap, rest * .37 - clock * vec2(.019, .028)).rg - .5;
        float capFade = smoothstep(520., 40., dist);
        vec2 slope = (s0.xy + s1.xy * 1.08 + s2.xy * 1.05) * calm * wind + (capA * .055 + capB * .038) * capFade * calm;
        // What the mip levels averaged away comes back as roughness.
        float lost = max(0., s0.z + s1.z + s2.z - dot(s0.xy, s0.xy) - dot(s1.xy, s1.xy) - dot(s2.xy, s2.xy)) * calm * calm * wind * wind;
        float rough2 = clamp(.0006 + lost * .85, .0006, .085);
        vec2 c = (rest - vec2(0., -1280.)) / 5120. + .5;
        float inside = step(max(abs(c.x - .5), abs(c.y - .5)), .495);
        vec3 cov = texture(cover5, clamp(c, 0., 1.)).rgb;
        float shore = mix(120., (cov.g - .5) * 240., inside), open = openSea(rest);
        vec4 brk = vec4(0.);
        if (shore < 130. && inside > .5){
          brk = breaker(rest, shore, open);
          vec2 g = vec2(texture(cover5, c + vec2(.0022, 0.)).g - texture(cover5, c - vec2(.0022, 0.)).g, texture(cover5, c + vec2(0., .0022)).g - texture(cover5, c - vec2(0., .0022)).g);
          slope += brk.y * g / max(length(g), 1e-4);
        }
        vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
        n = normalize(mix(n, vec3(0., 1., 0.), smoothstep(1400., 9000., dist) * .55));
        float nv = max(.02, dot(n, V));
        float f = .02 + .98 * pow(1. - nv, 5.) * mix(1., .62, smoothstep(0., .05, rough2));
        vec3 r = reflect(-V, n); r.y = abs(r.y) + .004; r = normalize(r);
        vec3 sky = skyProbe(r, clamp(log2(1. + rough2 * 900.) * .72, 0., 5.));
        // The mountains stand in the water: march the mirrored ray over the coarse ridge map.
        {
          float t = 30. + dist * .012, hit = 0.; vec3 hp = vec3(0.); float blur = .012 + sqrt(rough2) * .34;
          for (int i = 0; i < ${mobile ? 9 : 18}; i++){
            vec3 p = wp + r * t; float g = ground(p.xz) - p.y; float k = smoothstep(-blur * t, blur * t + 4., g);
            if (k > hit) { hit = k; hp = p; }
            if (hit > .98 || p.y > 1500.) break;
            t *= ${mobile ? "1.72" : "1.36"};
          }
          if (hit > .01){
            vec2 lq = (hp.xz - vec2(0., -1280.)) / 25600. + .5; vec3 L = texture(lightFar, lq).rgb;
            float snow = smoothstep(150., 420., hp.y + (texture(noiseMap, hp.xz * .003).r - .5) * 260.);
            vec3 c = mix(vec3(.050, .062, .080), vec3(.62, .70, .84), snow) * (keyLight * L.r * .42 + skyLight(vec3(0., .5, 0.)) * L.g * 1.6);
            sky = mix(sky, mix(c, airColor(r), airDepth(length(hp - wp), 0., hp.y)), hit * .94);
          }
        }
        // Body colour: deep abyssal sapphire-indigo troughs contrasting with luminous emerald-cyan wave crests!
        float shelf = exp(-max(shore, 0.) / 38.);
        vec3 sun = keyLight + fill * 2.1;
        vec3 body = mix(vec3(.0014, .020, .053), vec3(.0035, .139, .170), smoothstep(-.9, 1.05, wp.y + (gust.b - .5) * .8)) * sun + vec3(.002, .068, .086) * shelf * sun;
        float crest = clamp(wp.y * .58 + .26, 0., 1.55) * calm;
        float thin = pow(max(0., dot(V, -normalize(vec3(moonDir.x, -.1, moonDir.z)))), 2.8) * .72 + .28;
        body += vec3(.012, .360, .385) * crest * thin * keyLight * .66 * (1. + shelf);
        // Wind lanes over submerged shelves, at fixed world wavelengths.
        // Their fine structure resolves only close to the water.
        if (dist < 680.) {
          vec2 lane = mat2(.8,-.6,.6,.8)*rest;
          float strand = textureLod(noiseMap,lane*vec2(.0018,.017)+gust.rg*.085,0.).g;
          float comb = smoothstep(.51,.84,strand) * (.35+.65*gust.b);
          vec3 shallows = mix(vec3(.003,.082,.17),vec3(.016,.44,.39),shelf);
          body = mix(body,body*.68+shallows*comb*sun,(1.-smoothstep(80.,680.,dist))*.74);
          body += vec3(.07,.24,.30)*comb*crest*crest*(1.-smoothstep(42.,260.,dist));
        }
        // Only the shallows transmit light from the bottom. Refract the
        // mottled bed through moving wave normals and split its caustic lines.
        if (inside>.5 && shore<88. && dist<520.) {
          vec2 cell=c*2048.-.5;
          ivec2 i=ivec2(floor(cell)); vec2 u=fract(cell);
          float d0=mix(texelFetch(seabed,i,0).r,texelFetch(seabed,i+ivec2(1,0),0).r,u.x);
          float d1=mix(texelFetch(seabed,i+ivec2(0,1),0).r,texelFetch(seabed,i+ivec2(1),0).r,u.x);
          float bedDepth=max(0.,wp.y-mix(d0,d1,u.y));
          float clarity=exp(-bedDepth*.107)*(1.-smoothstep(11.,68.,shore))*(1.-smoothstep(265.,520.,dist));
          vec2 refracted=rest+slope*min(12.,bedDepth)*.53;
          vec3 bed=texture(noiseMap,refracted*.019).rgb;
          float k=texture(noiseMap,refracted*.014+capA*.035+clock*.0017).a;
          float k2=texture(noiseMap,refracted*.023+capB*.024-clock*.0011).a;
          float lace=pow(max(0.,1.-abs(k-k2)*3.7),5.);
          vec3 eddy=mix(vec3(.012,.085,.13),vec3(.033,.36,.31),bed.r*.6+bed.b*.4);
          body=mix(body,eddy*sun,clarity*.46);
          body+=clarity*vec3(.020,.14,.11)*(lace*.72+.62*bed.b)*sun;
        }
        // Living light in the water: plankton stirred where the sea moves.
        vec2 bp = rest * .012 + (vec2(gust.r, gust.g) - .5) * .9;
        float veins = texture(noiseMap, bp + clock * vec2(.004, -.003)).b, veil = texture(noiseMap, rest * .0016 + vec2(.2, clock * .0016)).g;
        float alive = smoothstep(.50, .78, veins * .62 + veil * .52) * smoothstep(.38, .62, veil);
        vec3 plankton = mix(vec3(.018,.20,.57),vec3(.006,.54,.42),veil);
        body += plankton * alive * tide * (.10 + .88 * crest * crest) * (.24 + shelf * 1.25) * inside;
        // Narrow wind lanes scatter a little sky colour beneath the
        // specular highlight, especially on the thin backs of waves.
        float silk = (.045 + .10 * crest) * smoothstep(.28,.75,gust.b);
        vec3 col = mix(body, sky, f + (1.-f)*silk);
        // Match the sun in evening() with a broken path across wave facets.
        vec3 sunDelta = r - normalize(vec3(-.78,.135,.63));
        float lane = dot(sunDelta.xz,sunDelta.xz)*97. + sunDelta.y*sunDelta.y*10.;
        col += vec3(1.4,.55,.16)*exp(-lane)*(.16+.84*f)*dusk*(1.-cosmic)*(1.-blueHour);
        // Moon road + crisp diamond wave-facet sparkles!
        float m2 = rough2 * 2.0 + .0012 + .0038 * smoothstep(300., 4000., dist); vec3 h = normalize(V + moonDir); float nh = max(.05, dot(n, h));
        float t2 = (1. - nh * nh) / (nh * nh * m2); float D = exp(-t2) / (3.14159 * m2 * nh * nh * nh * nh);
        float sh = ${mobile ? "1." : "mix(1., bakedLight(wp.xz, inside).r, inside)"};
        // Broaden glints as the normal footprint grows, conserving energy.
        float sharpness = 680. / (1. + rough2 * 44.);
        float glitter = pow(nh, sharpness) * (.014 * sharpness) * (1. - smoothstep(200., 2200., dist));
        col += keyLight * (min(D * (.02 + .98 * pow(1. - max(0., dot(V, h)), 5.)) / (4. * nv), 16.) * .38 + glitter) * sh * cloudShade(wp);
        // Warm architectural water reflections cast onto the bay by the Grand Mansion, Aether Terminal & Metropolis skyline!
        {
          vec2 dMansion = (rest - vec2(4., -28.)) / vec2(65., 85.);
          float mGlow = exp(-dot(dMansion, dMansion)) * (.55 + .45 * sin(rest.y * .45 + slope.y * 8. + clock * 1.8));
          col += vec3(1., .62, .28) * mGlow * .22 * f;
          if (festival.w > 0.) {
            vec3 dl = festival.xyz - wp;
            vec3 delta = (normalize(dl) - r) * vec3(8., 3.2, 8.);
            col += festivalHue * festival.w * f * 1.8 * exp(-dot(delta,delta)) / (1.+dot(dl,dl)*.000001);
          }
          vec2 dCity = (rest - vec2(812., -1785.)) / 880.;
          float cGlow = exp(-dot(dCity, dCity)) * (.55 + .45 * sin(length(rest - vec2(812., -1785.)) * .18 - clock * 1.4 + slope.x * 7.));
          col += mix(vec3(1., .52, .22), vec3(.14, .78, 1.), .42) * cGlow * .16 * f * (1. - cosmic);
        }
        // Foam tears open as it ages: the pattern is cut at a level that rises with the amount of water beaten white.
        vec2 fp = rest * .030 + slope * .05 + (gust.rg - .5) * .10, fq = mat2(.80, .60, -.60, .80) * rest * .071 - slope * .04;
        vec4 f0 = texture(foam, fp + clock * vec2(.0016, .0022)), f1 = texture(foam, fq - clock * vec2(.0024, .0012));
        float lace = f0.r * .62 + f1.r * .50, thick = f0.g * .55 + f1.g * .45;
        float fold = smoothstep(.36 - .16 * open, 1.05, (s0.w * .9 + s1.w * .75) * calm * wind);
        float raft = smoothstep(.40, .72, f0.b * .5 + wide.g * .6) * (.12 + .52 * open) * smoothstep(900., 250., dist);
        float turn = fract(brk.z);                                   // 0 as a crest passes, then ageing until the next
        float broke = brk.w * smoothstep(74. * open + 16., 26. * open + 2., shore);
        float beaten = broke * (exp(-turn * 2.5) * .95 + smoothstep(.90, 1., turn) * .9);
        float runDist = (shore - 1. - 3.2 * open * sin(clock * .50 + gust.r * 9.)) / (1.6 + 2.6 * open);
        float run = exp(-runDist*runDist) * step(shore, 40.);
        // The same impact point drives the curtain, the plume and advected surface foam.
        vec2 delta = rest - pool.xy;
        float pd = length(delta + (gust.rg-.5)*9.)/pool.z;
        float boil = exp(-pd*pd*2.6)+.35*(1.-smoothstep(.7,2.1,pd));
        if (pd<1.9) {
          float wave = .5+.5*cos(pd*29.-clock*3.9+thick*5.);
          boil += .23*wave*wave*(1.-smoothstep(.36,1.9,pd));
        }
        float amount = clamp(max(max(fold * .92, raft), max(beaten, max(run * .9, boil))), 0., 1.) * inside + fold * (1. - inside) * .6;
        float white = smoothstep(1.06 - amount, 1.50 - amount, lace) * .80 + smoothstep(1.22 - amount, 1.62 - amount, thick + .18) * 1.0;
        white = clamp(white, 0., 1.) * smoothstep(0., .06, amount);
        float puff = .62 + .62 * thick + .25 * (f1.a - .5);
        vec3 foamC = vec3(.58, .87, .95) * puff * (keyLight * (.22 + .62 * max(0., dot(n, moonDir))) * sh + skyLight(n) * 1.5);
        col = mix(col, foamC, white * .90);
        // Beaten water glows cyan from inside, under and around the foam.
        col += vec3(.006, .40, .50) * (amount * .22 + brk.x * .13) * (1. - white * .7) * (.45 + .55 * sh) * inside + vec3(.01, .42, .50) * tide * (run * .22 + white * .05) * inside;
        col += vec3(1.4, .60, .17) * cov.b * .10 * inside;
        o = vec4(throughAir(col, wp), 1.);
      }`,
  });
  const mesh = new THREE.Mesh(patches.geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.name = "Sky Rail sea";
  scene.add(mesh);
  return {
    update: waves.update,
    select: (eye: THREE.Vector3, f: THREE.Frustum) => patches.select(eye, f),
    get patches() { return patches.count; },
    dispose() { scene.remove(mesh); material.dispose(); waves.dispose(); patches.dispose(); froth.dispose(); },
  };
}
