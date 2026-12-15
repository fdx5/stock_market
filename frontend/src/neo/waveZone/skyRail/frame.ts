import * as THREE from "three";
import { air } from "./air";
import type { buildClouds } from "./clouds";
import { Pass } from "./gpu";

/** The frame: world -> cloud (reduced) -> composite + cabin -> bloom -> tone. All of it in linear HDR. */
export function buildFrame(renderer: THREE.WebGLRenderer, mobile: boolean, lite: number) {
  const samples = lite ? 0 : mobile ? 2 : 4;
  const hdr = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
  const depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const world = new THREE.WebGLRenderTarget(4, 4, { ...hdr, samples, depthTexture });
  const main = new THREE.WebGLRenderTarget(4, 4, { ...hdr, samples });
  const levels = Array.from({ length: mobile ? 5 : 6 }, () => new THREE.WebGLRenderTarget(4, 4, { ...hdr, depthBuffer: false }));
  const ups = levels.slice(0, -1).map(() => new THREE.WebGLRenderTarget(4, 4, { ...hdr, depthBuffer: false }));

  const composite = new Pass(`precision highp float; uniform sampler2D world, cloud, cloudDepth; uniform highp sampler2D depth; uniform vec2 cloudSize, nearFar, size; uniform float smear;
    in vec2 uvp; out vec4 o;
    float lin(float z){ return nearFar.x * nearFar.y / (nearFar.y - z * (nearFar.y - nearFar.x)); }
    void main(){
      vec3 c = texture(world, uvp).rgb; float z = min(lin(texture(depth, uvp).r), 2e4);
      // Joint upsampling: cloud texels seen past a mountain's edge do not leak onto the mountain.
      vec2 q = uvp * cloudSize - .5, b = floor(q), f = q - b; vec4 sum = vec4(0.); float w = 0.;
      for (int i = 0; i < 4; i++){
        vec2 k = vec2(i & 1, i >> 1), t = (b + k + .5) / cloudSize; float g = (k.x > .5 ? f.x : 1. - f.x) * (k.y > .5 ? f.y : 1. - f.y) + 1e-3;
        g /= .02 + abs(texture(cloudDepth, t).g - z) / z; sum += texture(cloud, t) * g; w += g;
      }
      sum /= w;
      o = vec4(min(c * sum.a + sum.rgb, vec3(60.)), 1.);
    }`, {
    world: { value: world.texture }, cloud: { value: null }, cloudDepth: { value: null }, depth: { value: depthTexture },
    cloudSize: { value: new THREE.Vector2() }, nearFar: { value: new THREE.Vector2() }, size: { value: new THREE.Vector2() }, smear: { value: 0 },
  });
  const down = new Pass(`precision highp float; uniform sampler2D map; uniform vec2 px; uniform float first; in vec2 uvp; out vec4 o;
    vec3 s(vec2 d){ vec3 c = min(texture(map, uvp + d * px).rgb, vec3(24.)); if (first > .5){ float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.55, 1.7, l); } return c; }
    void main(){ vec3 a = s(vec2(0.)) * .125 + (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * .125;
      a += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,-2)) + s(vec2(0,2))) * .0625 + (s(vec2(-2,-2)) + s(vec2(2,-2)) + s(vec2(-2,2)) + s(vec2(2,2))) * .03125; o = vec4(a, 1.); }`,
    { map: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
  const up = new Pass(`precision highp float; uniform sampler2D map, base; uniform vec2 px; in vec2 uvp; out vec4 o;
    vec3 s(float x, float y){ return texture(map, uvp + vec2(x, y) * px).rgb; }
    void main(){ vec3 a = (s(-1.,-1.) + s(1.,-1.) + s(-1.,1.) + s(1.,1.) + 2. * (s(-1.,0.) + s(1.,0.) + s(0.,-1.) + s(0.,1.)) + 4. * s(0.,0.)) / 16.; o = vec4(texture(base, uvp).rgb + a * .86, 1.); }`,
    { map: { value: null }, base: { value: null }, px: { value: new THREE.Vector2() } });
  const tone = new Pass(`precision highp float; uniform sampler2D map, bloom; uniform float exposure, flash, fade, seed, warp; uniform vec2 size; in vec2 uvp; out vec4 o;
    vec3 fit(vec3 v){ vec3 a = v * (v + .0245786) - .000090537, b = v * (.983729 * v + .4329510) + .238081; return a / b; }
    void main(){
      vec2 q = uvp - .5;
      float r2 = dot(q, q);
      // Cinema-grade peripheral speed-rush radial blur + subtle optical dispersion at 180-300 km/h (center stays razor sharp!)
      vec3 base = texture(map, uvp).rgb;
      if (warp > .01 && r2 > .05){
        float edge = smoothstep(.05, .36, r2) * warp;
        vec2 dir = q * (.016 * edge);
        vec3 blur = base * .40 + texture(map, uvp - dir * .55).rgb * .28 + texture(map, uvp - dir * 1.15).rgb * .20 + texture(map, uvp - dir * 1.85).rgb * .12;
        vec2 ca = q * (.0042 * edge);
        blur.r = mix(blur.r, texture(map, uvp + ca).r, .45);
        blur.b = mix(blur.b, texture(map, uvp - ca).b, .45);
        base = mix(base, blur, edge * .78);
      }
      // Subtle horizontal anamorphic lens glint on intense HDR highlights (portals, city beacons, moon)
      vec3 b0 = texture(bloom, uvp).rgb;
      vec3 anam = (texture(bloom, uvp + vec2(.018, 0.)).rgb + texture(bloom, uvp - vec2(.018, 0.)).rgb) * .22;
      vec3 c = base + b0 * .145 + anam * .055;
      c *= 1. - r2 * (.38 + .14 * warp);
      c = mix(c, vec3(1.9, 1.75, 2.4), flash);
      c *= exposure / .58;
      c = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777) * c; c = fit(c);
      c = clamp(mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * c, 0., 1.);
      // Subtle cinematic S-curve micro-contrast for rich photorealistic depth
      c = mix(c, c * c * (3. - 2. * c), .12);
      c = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + seed * 5.588, vec2(.06711056, .00583715))));
      o = vec4(c * fade + (n - .5) / 190., 1.);
    }`, { map: { value: main.texture }, bloom: { value: ups[0].texture }, exposure: { value: 1 }, flash: air.flash, fade: { value: 1 }, seed: { value: 0 }, warp: { value: 0 }, size: { value: new THREE.Vector2() } });

  return {
    world, main, depthTexture, tone: tone.uniforms,
    resize(w: number, h: number) {
      world.setSize(w, h); main.setSize(w, h);
      levels.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
      ups.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
      tone.uniforms.size.value.set(w, h); composite.uniforms.size.value.set(w, h);
    },
    /** Puts world and clouds into the main target, leaving its depth clear for the cabin. */
    composite(camera: THREE.PerspectiveCamera, clouds: ReturnType<typeof buildClouds>) {
      const u = composite.uniforms, t = clouds.textures;
      u.cloud.value = t[0]; u.cloudDepth.value = t[1]; u.cloudSize.value.copy(clouds.size); u.nearFar.value.set(camera.near, camera.far);
      renderer.setRenderTarget(main); renderer.clear(true, true, false);
      composite.render(renderer, main);
    },
    present() {
      let source = main.texture, w = main.width, h = main.height;
      levels.forEach((t, i) => {
        down.uniforms.map.value = source; down.uniforms.px.value.set(1 / w, 1 / h); down.uniforms.first.value = i ? 0 : 1;
        down.render(renderer, t); source = t.texture; w = t.width; h = t.height;
      });
      for (let i = ups.length - 1; i >= 0; i--) {
        const small = i === ups.length - 1 ? levels[i + 1] : ups[i + 1];
        up.uniforms.map.value = small.texture; up.uniforms.base.value = levels[i].texture; up.uniforms.px.value.set(1 / small.width, 1 / small.height);
        up.render(renderer, ups[i]);
      }
      tone.uniforms.seed.value = (tone.uniforms.seed.value + 1) % 64;
      tone.render(renderer, null);
    },
    dispose() { for (const t of [world, main, ...levels, ...ups]) t.dispose(); depthTexture.dispose(); for (const p of [composite, down, up, tone]) p.dispose(); },
  };
}
