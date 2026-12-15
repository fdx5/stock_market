import * as THREE from "three";
import { floorScale } from "./roomDimensions";

/** The Sky Rail boarding gate in the lounge's east wall, between the gallery bench and the salon console:
 * an arch of bronze and light, and behind it a glass tube running out over the sea to the waiting car.
 * The tube is drawn by intersecting each view ray with it, so it has real depth from every side. */
const wallX = 9.90 * floorScale, gateZ = -1.385, half = 1.0, spring = 1.72;
export const railGatePoint = new THREE.Vector3(wallX, 1.4, gateZ);

function arch(r: number, inset = 0) {
  const s = new THREE.Shape(); s.moveTo(-r, inset); s.lineTo(-r, spring); s.absarc(0, spring, r, Math.PI, 0, true); s.lineTo(r, inset); s.closePath();
  return s;
}
function hoop(r: number, thick: number) {
  const points = [new THREE.Vector3(-r, 0, 0), new THREE.Vector3(-r, spring * .5, 0), ...Array.from({ length: 25 }, (_, i) => new THREE.Vector3(-r * Math.cos(i / 24 * Math.PI), spring + r * Math.sin(i / 24 * Math.PI), 0)), new THREE.Vector3(r, spring * .5, 0), new THREE.Vector3(r, 0, 0)];
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, "centripetal"), 96, thick, 10);
}

export function buildRailGate(scene: THREE.Scene, anisotropy: number) {
  const group = new THREE.Group(); group.name = "Sky Rail gate"; group.position.set(wallX, 0, gateZ); group.rotation.y = -Math.PI / 2; scene.add(group);   // local +z looks into the room
  const clock = { value: 0 }, near = { value: 0 };
  const bronze = new THREE.MeshStandardMaterial({ color: "#8a6242", metalness: .92, roughness: .30 }), pearl = new THREE.MeshStandardMaterial({ color: "#e9e3d8", metalness: .18, roughness: .34 });
  const put = (m: THREE.Material, g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => { const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); group.add(mesh); return mesh; };
  // Surround: a pearl arch standing proud of the walnut, edged in bronze.
  const surround = new THREE.Shape(), R = half + .13, r = half - .01;
  surround.moveTo(-R, 0); surround.lineTo(-R, spring); surround.absarc(0, spring, R, Math.PI, 0, true); surround.lineTo(R, 0); surround.lineTo(r, 0); surround.lineTo(r, spring); surround.absarc(0, spring, r, 0, Math.PI, false); surround.lineTo(-r, 0); surround.closePath();
  put(pearl, new THREE.ExtrudeGeometry(surround, { depth: .16, bevelEnabled: true, bevelThickness: .02, bevelSize: .02, bevelSegments: 3, curveSegments: 48 }), 0, 0, .02);
  put(bronze, hoop(half + .145, .022), 0, 0, .19);
  put(bronze, new THREE.BoxGeometry(half * 2 + .28, .035, .62), 0, .018, .32);
  const light = new THREE.ShaderMaterial({ uniforms: { clock, near }, vertexShader: "varying float u; void main(){ u = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: "varying float u; uniform float clock, near; void main(){ float run = pow(.5 + .5 * cos((abs(u - .5) * 2. - fract(clock * .22) * 1.4) * 9.), 8.); gl_FragColor = vec4(mix(vec3(.10, .74, .95), vec3(.75, .96, 1.), run) * (1.15 + run * .9 + near * .7), 1.); }" });
  put(light, hoop(half - .035, .016), 0, 0, .13);
  for (const x of [-.62, .62]) put(light, new THREE.BoxGeometry(.018, .006, .5), x, .040, .34);

  const tunnel = put(new THREE.ShaderMaterial({
    uniforms: { clock, near, eyeLocal: { value: new THREE.Vector3() } },
    vertexShader: "varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `varying vec3 p; uniform vec3 eyeLocal; uniform float clock, near;
      float h(vec2 q){ q = fract(q * vec2(123.34, 456.21)); q += dot(q, q + 45.32); return fract(q.x * q.y); }
      vec3 outside(vec3 d){   // the night beyond the glass: sea, far ridges, aurora, stars
        float a = atan(d.x, -d.z), y = d.y / max(length(d.xz), .001); float ridge = .05 + .035 * sin(a * 5.) + .022 * sin(a * 13. + 1.) + .010 * sin(a * 31.);
        vec3 sky = mix(vec3(.16, .10, .20), vec3(.010, .030, .085), smoothstep(-.02, .55, y)); float s = h(floor(vec2(a, y) * 130.)); sky += vec3(.8, .9, 1.) * smoothstep(.988, 1., s) * .8 * step(ridge, y);
        float fold = a * 2. + .3 * sin(a * 6. + clock * .07); sky += vec3(.02, .42, .30) * exp(-pow((y - .42 - .08 * sin(fold * 3.)) * 6., 2.)) * (.5 + .5 * sin(fold * 24. + clock * .3) * .5);
        vec3 land = mix(vec3(.020, .032, .050), vec3(.20, .25, .34), smoothstep(ridge - .035, ridge, y) * step(.4, h(floor(vec2(a * 90., y * 160.)))));
        vec3 sea = mix(vec3(.006, .16, .20), vec3(.02, .30, .36), .5 + .5 * sin(y * 160. / (.15 + abs(y)) + sin(a * 40.) + clock)); return y < -.005 ? sea : y < ridge ? land : sky; }
      void main(){
        vec3 o = eyeLocal, d = normalize(p - eyeLocal); if (d.z > -.001) discard; vec3 e = p;   // the tube runs along -z
        const float R = 1.24, CY = 1.24, L = 15.; vec2 c = e.xy - vec2(0., CY); float A = dot(d.xy, d.xy), B = dot(c, d.xy), C = dot(c, c) - R * R;
        float t = A < 1e-6 ? 1e3 : (-B + sqrt(max(0., B * B - A * C))) / A, floorT = d.y < 0. ? (.012 - e.y) / d.y : 1e3, end = L / -d.z;
        vec3 col; float hit = min(min(t, floorT), end); vec3 q = e + d * hit; float depth = -q.z;
        if (hit == end){   // the car waits: its round door, lit from inside
          vec2 k = q.xy - vec2(0., 1.22); float r = length(k); col = vec3(.035, .04, .05); col += vec3(1., .70, .42) * smoothstep(.80, .74, r) * (.75 + .25 * smoothstep(.02, .05, abs(k.x))); col += vec3(.2, .85, 1.) * 2.2 * exp(-pow((r - .88) * 22., 2.)); col += vec3(1., .66, .38) * .25 * exp(-max(0., r - .8) * 3.);
        } else if (hit == floorT){
          vec3 base = vec3(.060, .050, .044) * (.8 + .4 * h(floor(vec2(q.x * 30., q.z * 1.6)))); float edge = abs(abs(q.x) - .80); col = base + vec3(1., .62, .34) * (.9 * exp(-edge * 60.) + .10 * exp(-edge * 7.)); col += vec3(.2, .85, 1.) * .9 * exp(-abs(q.x) * 90.) * smoothstep(.55, .95, sin(q.z * 2.4 + clock * 3.));
          vec3 rr = vec3(d.x, -d.y, d.z); col += outside(normalize(vec3(rr.x, rr.y, rr.z))) * .12; float rib = abs(fract(depth / 1.5) - .5) * 1.5; col += vec3(1., .66, .4) * .10 * exp(-rib * 9.);
        } else {
          float rib = abs(fract(depth / 1.5) - .5) * 1.5; col = outside(d) * .92; vec3 n = normalize(vec3(-(q.xy - vec2(0., CY)), 0.)); float f = pow(1. - abs(dot(n, d)), 4.); col = mix(col, vec3(.10, .13, .18), f * .6);
          float frame = smoothstep(.085, .070, rib); col = mix(col, vec3(.20, .13, .08) * (.5 + .8 * max(0., n.y * -.3 + .6)), frame); col += vec3(1., .68, .42) * 1.7 * smoothstep(.016, .008, rib); col += vec3(1., .62, .36) * .10 * exp(-rib * 6.);
        }
        col = mix(col, vec3(.10, .08, .11), 1. - exp(-depth * .020)); col *= .92 + .25 * near; gl_FragColor = vec4(col, 1.); }`,
  }), new THREE.ShapeGeometry(arch(half), 40), 0, 0, .012);
  (tunnel.material as THREE.ShaderMaterial).toneMapped = false;

  const sign = document.createElement("canvas"); sign.width = 1024; sign.height = 200; const ctx = sign.getContext("2d")!;
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#dffaff"; ctx.font = "700 92px Pretendard, 'Noto Sans KR', sans-serif"; ctx.letterSpacing = "18px"; ctx.fillText("SKY RAIL", 520, 70); ctx.letterSpacing = "4px"; ctx.fillStyle = "#ffcf9b"; ctx.font = "600 44px Pretendard, 'Noto Sans KR', sans-serif"; ctx.fillText("5 MIN · 300 KM/H · 진공 튜브 터미널", 516, 158);
  const label = new THREE.CanvasTexture(sign); label.colorSpace = THREE.SRGBColorSpace; label.anisotropy = anisotropy;
  put(new THREE.MeshBasicMaterial({ map: label, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(1.5, 1.5, 1.5) }), new THREE.PlaneGeometry(1.62, .316), 0, 3.22, .10);
  const lamp = new THREE.PointLight(0x9fe2ff, 5, 5.5, 2); lamp.position.set(0, 1.7, .9); group.add(lamp);

  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), target = put(new THREE.MeshBasicMaterial({ visible: false }), new THREE.PlaneGeometry(2.5, 3.5), 0, 1.75, .2);
  return {
    group,
    update(elapsed: number, camera: THREE.Camera) {
      clock.value = elapsed; const d = Math.hypot(camera.position.x - wallX, camera.position.z - gateZ); near.value += ((d < 3.4 ? 1 : 0) - near.value) * .08;
      group.worldToLocal(((tunnel.material as THREE.ShaderMaterial).uniforms.eyeLocal.value as THREE.Vector3).copy(camera.position)); return d < 3.1;
    },
    hit(camera: THREE.Camera, x: number, y: number) { ray.setFromCamera(pointer.set(x, y), camera); const h = ray.intersectObject(target, false)[0]; return !!h && h.distance < 24; },
    dispose() { label.dispose(); },
  };
}
