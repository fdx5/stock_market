import * as THREE from "three";

/**
 * Forested headland closing the bay on the left: a long dark ridge that runs down into the
 * sea, a ragged tree line against the sky, and a thin glowing cyan surf line along its foot.
 * Built in world space (it is far away, so it sits outside the scaled coast frame).
 */
export function buildHeadland(scene: THREE.Scene, waterY: number, clock: { value: number }) {
  const segX = 220, segZ = 90;
  const geometry = new THREE.PlaneGeometry(1, 1, segX, segZ);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position as THREE.BufferAttribute;

  const hash = (x: number, z: number) => {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x: number, z: number) => {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x: number, z: number) => {
    let sum = 0, amp = .5, f = 1;
    for (let i = 0; i < 5; i++) { sum += amp * noise(x * f, z * f); f *= 2.03; amp *= .5; }
    return sum;
  };

  // Footprint: the ridge runs from far left-back toward a point in the bay on the right.
  const x0 = -640, x1 = -70, z0 = -620, z1 = -150;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + .5, v = pos.getZ(i) + .5;
    const x = x0 + (x1 - x0) * u;
    const z = z0 + (z1 - z0) * v;
    // Ridge spine: a diagonal line; height falls off across it and toward the seaward tip.
    const along = u;                       // 0 = inland end, 1 = tip in the bay
    const spineZ = z0 + (z1 - z0) * (.30 + .42 * along);
    const across = Math.abs(z - spineZ) / (150 - 70 * along);
    const shoulder = Math.max(0, 1 - across * across);
    const ridge = 118 * Math.pow(1 - along, .55) * (.55 + .45 * fbm(x * .006, z * .006));
    let h = ridge * Math.pow(shoulder, .8);
    // Rounded tree canopy bumps along the surface, strongest near the skyline.
    h += (fbm(x * .09, z * .09) - .5) * 9 * Math.min(1, h / 12);
    // The margins dive steeply under the water: the foot meets the sea as a slope, never a
    // flat shelf lying on the surface.
    h -= 4 + 30 * Math.pow(1 - shoulder, 2) + 26 * Math.pow(along, 3);
    pos.setXYZ(i, x, waterY + h, z);
  }
  geometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    uniforms: { clock, waterY: { value: waterY } },
    vertexShader: `
      varying vec3 wp;
      varying vec3 nrm;
      void main(){
        wp = position;
        nrm = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float clock, waterY;
      varying vec3 wp;
      varying vec3 nrm;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y);
      }
      void main(){
        vec3 moon = normalize(vec3(.25, .42, -.87));
        float lit = max(dot(normalize(nrm), moon), 0.);
        float canopy = vnoise(wp.xz * .35) * .6 + vnoise(wp.xz * 1.3) * .4;
        // Near-black forest with a faint cool moon sheen on the slopes facing it
        vec3 col = vec3(.006, .012, .014) * (.6 + .8 * canopy) + vec3(.010, .020, .030) * lit;
        float above = wp.y - waterY;
        // Glowing surf line where the bay laps the foot of the headland
        float flick = .55 + .45 * vnoise(vec2(wp.x * .05 - clock * .4, wp.z * .05 + clock * .3));
        float line = exp(-pow(above / .9, 2.)) * flick;
        float spray = exp(-max(0., above) / 2.6) * smoothstep(-.4, .4, above) * vnoise(wp.xz * .18 + clock * .2) * .45;
        col += vec3(.06, .72, 1.15) * line * 1.6 + vec3(.05, .40, .65) * spray;
        // Distance haze toward the night sky
        float d = distance(cameraPosition, wp);
        col = mix(col, vec3(.020, .035, .060), smoothstep(250., 900., d) * .65);
        if (above < -.5) discard;
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return () => { scene.remove(mesh); geometry.dispose(); material.dispose(); };
}
