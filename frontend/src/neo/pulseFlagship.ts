import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const navy = 0x163248, graphite = 0x081523, pearl = 0xb5cfde, brass = 0xe19d55;
const ice = 0x78edff, amber = 0xffbf72;

/** Hull-space refit. Each skin, window bank and rib is baked into one of
 * two vertex-colour batches. The underlying vessel still carries the cargo. */
export function fitFlagship(ship: THREE.Group) {
  const solids: THREE.BufferGeometry[] = [], lights: THREE.BufferGeometry[] = [];
  const lamps: number[] = [], colours: number[] = [], sizes: number[] = [];
  const light = (x: number, y: number, z: number, hue: number, size: number) => {
    lamps.push(x, y, z);
    colours.push(...new THREE.Color(hue).toArray());
    sizes.push(size);
  };
  function add(g: THREE.BufferGeometry, hue: number, lit: boolean) {
    const geom = g.index ? g.toNonIndexed() : g;
    geom.deleteAttribute("uv");
    const tint = new THREE.Color(hue);
    const rgb = new Float32Array(geom.getAttribute("position").count * 3);
    for (let k = 0; k < rgb.length; k += 3) tint.toArray(rgb, k);
    geom.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
    (lit ? lights : solids).push(geom);
  }
  function bar(x: number, y: number, z: number, length: number, height: number, width: number, hue: number, lit = false, rake = 0) {
    add(new THREE.BoxGeometry(length, height, width).rotateZ(rake).translate(x, y, z), hue, lit);
  }
  // Chamfered, cantilevered pilothouse. Stepped brows extend past the
  // panoramic glazing on each wing, with narrow amber cabin lights below.
  function shelf(x: number, y: number, length: number, beam: number, thickness: number, hue: number, lit = false) {
    const shape = new THREE.Shape(), a = length / 2, b = beam / 2, d = .27;
    shape.moveTo(-a, b - d);
    for (const [u, v] of [[-a + d,b],[a - d,b],[a,b - d],[a,d - b],[a - d,-b],[d - a,-b],[-a,d - b]]) shape.lineTo(u,v);
    shape.closePath();
    const deck = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: !lit, bevelSize: .016, bevelThickness: .012, bevelSegments: 1 });
    add(deck.rotateX(-Math.PI / 2).translate(x, y, 0), hue, lit);
  }
  shelf(-9.98, 3.23, 2.22, 5.64, .11, navy);
  shelf(-9.98, 3.32, 2.18, 5.62, .028, ice, true);
  shelf(-9.98, 3.36, 2.06, 5.49, .51, graphite);
  shelf(-9.98, 3.87, 2.46, 5.81, .105, pearl);
  shelf(-9.98, 3.99, 2.34, 5.75, .046, graphite);
  shelf(-9.98, 4.04, 2.35, 5.74, .025, ice, true);
  shelf(-9.98, 4.066, 2.32, 5.71, .045, navy);
  shelf(-9.98, 4.117, 1.47, 3.82, .099, graphite);
  for (const side of [-1, 1]) {
    const dome = new THREE.SphereGeometry(.19, 14, 10).translate(-10.2, 4.39, side * 1.42);
    add(dome, pearl, false);
    bar(-10.15, 4.19, side * 2.27, .76, .16, .47, pearl);
    for (let j = 0; j < 6; j++) bar(-10.45 + j * .115, 4.28, side * 2.27, .06, .012, .37, graphite);
  }
  for (let j = -9; j <= 9; j++) {
    bar(-8.94, 3.62, j * .255, .034, .31, .224, j % 6 === 0 ? 0xffefca : 0xffad5a, true);
    bar(-8.91, 3.51, j * .255, .06, .027, .23, navy);
  }
  for (const sign of [-1, 1]) {
    for (let j = 0; j < 6; j++) bar(-10.58 + j * .24, 3.61, sign * 2.754, .205, .28, .025, j === 4 ? amber : 0xffd5a0, true);
    for (let k = 0; k < 4; k++) {
      const h = 1.6 + k * .458;
      bar(-10.14, h, sign * 1.78, 1.81, .335, .11, navy);
      bar(-10.14, h + .18, sign * 1.8, 1.85, .054, .14, pearl);
      for (let j = 0; j < 7; j++) bar(-10.86 + j * .24, h, sign * 1.84, .17, .145, .02, (k + j * 3) % 5 < 3 ? 0xffc785 : 0x275171, true);
    }
    bar(-10.69, 2.35, sign * 2.02, .29, 2.19, .09, pearl, false, .39);
    bar(-10.56, 2.35, sign * 2.08, .038, 2.16, .02, ice, true, .39);
    bar(-11.39, 3.34, sign * .79, .58, 2.55, .42, navy, false, .29);
    bar(-11.12, 3.34, sign * 1.01, .055, 2.56, .024, amber, true, .29);
    light(-9.21, 3.96, sign * 2.85, sign === 1 ? 0x69ffdf : 0xff5134, 1.05);
    light(-9.01, 3.63, sign * 1.31, amber, 1.45);
    // Hull-following sheer. Build the high swept stem as continuous ruled
    // surfaces, following the rake of the Blender hull at each station.
    function point(t: number, f: number) {
      const u = .77 + t * .23;
      const r = THREE.MathUtils.smoothstep(u, .86, 1);
      const w = 2.4 * Math.pow(Math.max(0, Math.cos((u - .72) / .28 * Math.PI / 2)), .75);
      const y = .38 * THREE.MathUtils.smoothstep(u, .8, 1);
      const rise = .32 + .72 * Math.sin(t * 1.27) + .35 * t ** 6;
      return new THREE.Vector3(24 * u - 12 + 1.05 * r + .21 * f * t, y - .06 + f * rise, sign * (w * (1 + .057 * f) + .018 * (1 - t)));
    }
    function skin(lo: number, hi: number, hue: number, lit = false, cap = false) {
      const buffer: number[] = [];
      for (let j = 0; j < 48; j++) {
        const a = j / 48, b = (j + 1) / 48;
        const v0 = point(a, lo), v1 = point(b, lo), v2 = point(b, hi), v3 = point(a, hi);
        if (cap) v2.z = v3.z = 0;
        for (const v of [v0,v1,v2,v0,v2,v3]) buffer.push(v.x,v.y,v.z);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(buffer, 3));
      g.computeVertexNormals();
      add(g, hue, lit);
    }
    skin(0,.33,navy);
    skin(.33,.37,ice,true);
    skin(.37,.73,graphite);
    skin(.73,.94,navy);
    skin(.94,.97,amber,true);
    skin(.97,1,pearl);
    skin(1,1,navy,false,true);
    for (let j = 1; j < 12; j++) {
      const pt = point(j / 13, .55);
      bar(pt.x, pt.y, pt.z, .095, .053, .11, amber, true);
      if (j % 3 === 0) light(pt.x, pt.y, pt.z, amber, .58);
    }
    for (let j = 0; j < 22; j++) {
      const x = -9.96 + j * .78;
      bar(x, .058, sign * 2.405, .125, .04, .08, amber, true);
      light(x, .077, sign * 2.46, amber, .63);
    }
    for (let j = 0; j < 5; j++) bar(4.72 - j * .23, -.52, sign * 2.417, .108, .53, .025, j === 0 ? ice : brass, j === 0, -.41);
  }
  light(-10.02, 5.02, 0, 0xffedcd, 1.15);
  light(11.4, 2.29, 0, ice, 1.23);
  light(-12.45, 1.25, 0, amber, .94);
  const steel = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .4, roughness: .32, side: THREE.DoubleSide });
  const windows = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
  for (const [batch, mat] of [[solids,steel],[lights,windows]] as const) {
    const mesh = new THREE.Mesh(mergeGeometries(batch, false), mat);
    mesh.castShadow = mesh.receiveShadow = mat === steel;
    ship.add(mesh);
  }

  // Depth-tested light haloes: no full-screen bloom pass or extra render target.
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(lamps, 3));
  g.setAttribute("tint", new THREE.Float32BufferAttribute(colours, 3));
  g.setAttribute("diameter", new THREE.Float32BufferAttribute(sizes, 1));
  const uniforms = { pixels: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `
      attribute vec3 tint;
      attribute float diameter;
      uniform float pixels;
      varying vec3 v_light;
      void main(){
        vec4 pos=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*pos;
        float px=pixels*diameter*projectionMatrix[1][1]/max(.1,-pos.z);
        gl_PointSize=clamp(px,2.,155.);
        v_light=tint*smoothstep(2.,14.,px);
      }`,
    fragmentShader: `
      varying vec3 v_light;
      void main(){
        vec2 p=gl_PointCoord*2.-1.;
        float r=length(p);
        float halo=.68*exp(-r*6.)+.85*exp(-r*r*190.);
        float flare=.28*exp(-abs(p.y)*47.-abs(p.x)*3.);
        gl_FragColor=vec4(v_light*(halo+flare)*smoothstep(0.,.3,1.-r),1.);
      }`,
  });
  const glow = new THREE.Points(g, material);
  glow.renderOrder = 5;
  glow.raycast = () => {};
  return { glow, pixels: uniforms.pixels };
}
