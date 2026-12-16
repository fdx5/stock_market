import { visibleInstances } from "./visibleInstances";
import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { frameAt, gateIn, gateOut, routeLength } from "./route";
import { Builder, builtMaterial, surfaceGlsl, surfaceUniforms, type Finish } from "./surface";

/** A levitated crystal vacuum flight corridor: NO clunky metal rails or sleeper plates.
 * Consists of a continuous ultra-clear aerodynamic glass vacuum-tube envelope, non-uniform
 * sculptural obsidian-titanium & champagne-gold accelerator portals, and velocity-reactive
 * plasma guidance filaments. */
const obsidian: Finish = { color: [.055, .064, .082], rough: .22, metal: .86 };
const champagne: Finish = { color: [1.45, 1.05, .66], rough: .24, metal: .92 };
const plasmaCyan: Finish = { color: [.16, .88, 1.0], rough: .5, metal: 0, glow: 1.8 };
export const tubeRadius = 6.8;

export function buildTrack(scene: THREE.Scene, mobile: boolean) {
  const train = { value: 0 }, length = { value: routeLength }, speed = { value: 0 };
  const m = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3();
  const parts: THREE.Mesh[] = [];
  const addMesh = (g: THREE.BufferGeometry, mat: THREE.Material, name: string, order = 0) => {
    const mesh = new THREE.Mesh(g, mat);
    mesh.layers.enable(2); mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order; scene.add(mesh); parts.push(mesh);
    return mesh;
  };

  // =========================================================================
  // 1. CONTINUOUS TRANSPARENT CRYSTAL VACUUM-TUBE ENVELOPE (Chunked & Frustum-Culled)
  // =========================================================================
  const tubeSteps = Math.round(routeLength / (mobile ? 18 : 12)), ds = routeLength / tubeSteps;
  const ringSegs = mobile ? 36 : 64, chunks = 36, chunkSteps = Math.ceil(tubeSteps / chunks);
  const tubeMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { ...surfaceUniforms(), train, length_: length, speed, gates: { value: new THREE.Vector2(gateIn, gateOut) } },
    vertexShader: `in vec2 uv2; out vec3 wp, wn; out vec2 tv;
      void main(){ wp = position; wn = normal; tv = uv2; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl}
      uniform float train, length_, speed; uniform vec2 gates;
      in vec3 wp, wn; in vec2 tv; out vec4 o;
      void main(){
        float s = tv.x;
        // Fade cleanly out inside the Aether Terminal canopy (first/last 34m)
        float outTerm = smoothstep(26., 42., min(s, length_ - s));
        if (outTerm < .01) discard;
        vec3 n = normalize(wn), v = normalize(eye - wp);
        float nv = abs(dot(n, v));
        // Crystal-clear straight ahead, razor-sharp sapphire glass Fresnel along curved tube walls
        float fr = pow(1. - nv, 3.6);
        float d = length(wp - eye);
        float nearFade = smoothstep(5., 16., d) * (1. - airDepth(d, eye.y, wp.y));
        float lead = mod(s - train + length_ * .5, length_) - length_ * .5;
        float pass = exp(-abs(lead) / 95.);
        float hi = smoothstep(18., 139., speed);
        float other = smoothstep(gates.x - 40., gates.x, s) * smoothstep(gates.y + 40., gates.y, s);
        // Subtle vacuum-glass expansion hint every 28m (whisper-clean velocity cue without drawing harsh lines across the window!)
        float seamPos = abs(fract(s / 28.) - .5) * 2.;
        float seam = smoothstep(.975, .999, seamPos) * (.10 + .32 * fr) * smoothstep(160., 22., d);
        // Fixed ceramic studs, surveyed every 25 m, with a longer
        // amber pair every 100 m. Only on the lower tube shoulders.
        float angle = tv.y;
        float mark = abs(mod(s+12.5,25.)-12.5);
        float major = 1.-smoothstep(2.,4.,abs(mod(s+50.,100.)-50.));
        float shoulder = abs(sin(angle)+.51);
        float aa = min(1.4, fwidth(s)*.5);
        float studs = (1.-smoothstep(.35+major*.45,.58+aa+major*.45,mark))
                    * (1.-smoothstep(.018,.041,shoulder)) * (1.-smoothstep(60.,170.,d));
        float slip = .36*hi*fr*(1.-smoothstep(18.,160.,d))
                   * smoothstep(.55,.88,texture(noiseMap,vec2(angle*3.5,s*.0065)).b);
        float bottom = 1.-smoothstep(-.98,-.64,sin(angle));
        float cushion = bottom * (.03+.12*pass+.16*hi)*(.5+.5*cos(s*.14));
        vec3 refl = skyMirror(reflect(-v, dot(n, v) < 0. ? -n : n), .05);
        vec3 energyTint = mix(vec3(.14, .82, 1.), vec3(1., .64, .34), dusk * (1. - cosmic) * .55);
        energyTint = mix(energyTint, mix(vec3(.88, .32, 1.), vec3(.22, .86, 1.), .5 + .5 * sin(s * .01 + angle)), other);
        vec3 c = refl * fr * .35 + energyTint * (seam * .35 + slip * .55 + cushion * .24) + keyLight * pow(max(0., dot(reflect(-v, n), moonDir)), 400.) * 1.4 * fr;
        c += mix(vec3(.18,.79,1.),vec3(1.,.57,.18),major)*studs*(.65+.9*major);
        if (eye.y < -1.) {
          float span = 1.-smoothstep(14900.,15000.,s)*(1.-smoothstep(15410.,15500.,s));
          span *= 1.-smoothstep(16292.,16402.,s)*(1.-smoothstep(16750.,16872.,s));
          float rib = (1. - smoothstep(.06,.115+aa,abs(mod(s+20.,40.)-20.)))*span;
          float trace = 1. - smoothstep(.002,.009+fwidth(angle),abs(sin(angle)+.67));
          float sheen = pow(abs(cos(angle*3.+s*.008)),24.);
          c += energyTint*(.037*sheen+.18*rib+.21*trace)*(.82+.44*fr);
          c += vec3(.23,.29,.4)*rib*sheen;
          nearFade *= 1.-smoothstep(31.,98.,d);
          c *= 1.-.68*fr;
        }
        float a = (fr * .14 + seam * .09 + slip * .10 + cushion * .05) * outTerm * nearFade;
        o = vec4(c * outTerm * nearFade, clamp(a, 0., .30));
      }`,
  });

  for (let from = 0; from < tubeSteps; from += chunkSteps) {
    const to = Math.min(tubeSteps, from + chunkSteps);
    const pos: number[] = [], nor: number[] = [], uv2: number[] = [], idx: number[] = [];
    for (let i = from; i <= to; i++) {
      const s = i * ds;
      frameAt(s, m); m.extractBasis(x, y, z); p.setFromMatrixPosition(m);
      for (let k = 0; k <= ringSegs; k++) {
        const a = (k / ringSegs) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        q.copy(p).addScaledVector(x, ca * tubeRadius).addScaledVector(y, .55 + sa * tubeRadius);
        pos.push(q.x, q.y, q.z);
        q.set(0, 0, 0).addScaledVector(x, ca).addScaledVector(y, sa);
        nor.push(q.x, q.y, q.z);
        uv2.push(s, a);
      }
      if (i > from) {
        const row = ringSegs + 1, cur = (i - from) * row, prev = cur - row;
        for (let k = 0; k < ringSegs; k++) idx.push(prev + k, cur + k, prev + k + 1, prev + k + 1, cur + k, cur + k + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv2", new THREE.Float32BufferAttribute(uv2, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    addMesh(g, tubeMaterial, "Sky Rail vacuum tube", 5).frustumCulled = true;
  }

  // =========================================================================
  // 2. NON-UNIFORM SCULPTURAL AEROSPACE ACCELERATOR PORTALS (Instanced)
  // =========================================================================
  const selectors: ReturnType<typeof visibleInstances>[] = [];
  const instanced = (shape: THREE.BufferGeometry, positions: number[]) => {
    const g = new THREE.InstancedBufferGeometry(), n = positions.length;
    g.setIndex(shape.index);
    for (const k of Object.keys(shape.attributes)) g.setAttribute(k, shape.attributes[k]);
    const a = new Float32Array(n * 3), b = new Float32Array(n * 3), c = new Float32Array(n * 3), d = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const s = positions[i];
      frameAt(s, m); m.extractBasis(x, y, z); p.setFromMatrixPosition(m);
      a.set([x.x, x.y, x.z], i * 3); b.set([y.x, y.y, y.z], i * 3); c.set([z.x, z.y, z.z], i * 3); d.set([p.x, p.y, p.z, s], i * 4);
    }
    selectors.push(visibleInstances(g, [
      ["at",d,4], ["ax",a,3], ["ay",b,3], ["az",c,3],
    ],tubeRadius+1));
    return g;
  };
  const along = "in vec3 ax, ay, az; in vec4 at; uniform float train, length_, speed;";
  const nearTrain = "float lead = mod(at.w - train + length_ * .5, length_) - length_ * .5; float pass = exp(-abs(lead) / 68.); float ahead = smoothstep(140., 8., lead) * smoothstep(-28., 4., lead); float hi = smoothstep(18., 139., speed);";
  const uniforms = { train, length_: length, speed };

  // Minimal airy portal rhythm (spaced widely so scenery stays wide open!)
  const primaryPos: number[] = [], haloPos: number[] = [];
  for (let s = 72; s < routeLength - 72; ) {
    const rhythm = Math.sin(s * .0027) * .5 + .5;
    const gap = 148 + rhythm * 72;
    if (!(s>14900 && s<15496) && !(s>16300 && s<16866)) primaryPos.push(s);
    const at=s+gap*.5;
    if (at < routeLength-72 && !(at>14900 && at<15496) && !(at>16300 && at<16866)) haloPos.push(at);
    s += gap;
  }

  // Ultra-minimal top & bottom crown arcs only — left/right horizon sightlines are 100% OPEN!
  const portal = new Builder();
  for (const baseAng of [Math.PI * .5, -Math.PI * .5]) {
    const arc = 1.05, turn = new THREE.Matrix4().makeRotationZ(baseAng - arc * .5);
    const shroud = new THREE.TorusGeometry(tubeRadius + .10, .052, 6, mobile ? 10 : 16, arc);
    shroud.scale(1, 1, 1.8);
    portal.add(shroud, obsidian, turn);
    portal.add(new THREE.TorusGeometry(tubeRadius + .02, .020, 5, mobile ? 10 : 16, arc * .90), champagne, turn.clone().multiply(new THREE.Matrix4().makeRotationZ(arc * .05)));
    portal.add(new THREE.TorusGeometry(tubeRadius - .05, .020, 4, mobile ? 10 : 16, arc * .82), plasmaCyan, turn.clone().multiply(new THREE.Matrix4().makeRotationZ(arc * .09)));
  }
  addMesh(instanced(portal.build(), primaryPos), builtMaterial({
    attributes: along, uniforms,
    place: `${nearTrain}
      p.y += .55;
      if (fi.z > 0.) {
        pa = mix(pa, mix(vec3(.96, .34, .88), vec3(.28, .64, 1.), .5 + .5 * sin(at.w * .011)), cosmic);
        pa = mix(pa, vec3(1., .68, .32), dusk * (1. - cosmic) * .60);
        fi.z *= .38 + 1.5 * pass + 2.0 * ahead * (.4 + .8 * hi) + .7 * cosmic;
      }
      p = ax * p.x + ay * p.y + az * p.z + at.xyz; n = ax * n.x + ay * n.y + az * n.z;`,
  }), "Sky Rail vacuum portals");

  // Whisper-thin delicate lower/upper crystalline guide arcs (open sides — never cuts across the view!)
  const halo = new Builder();
  for (const baseAng of [Math.PI * .5, -Math.PI * .5]) {
    const arc = .72, turn = new THREE.Matrix4().makeRotationZ(baseAng - arc * .5);
    halo.add(new THREE.TorusGeometry(tubeRadius, .016, 4, mobile ? 8 : 12, arc), plasmaCyan, turn);
  }
  addMesh(instanced(halo.build(), haloPos), builtMaterial({
    attributes: along, uniforms,
    place: `${nearTrain}
      p.y += .55;
      if (fi.z > 0.) {
        pa = mix(pa, mix(vec3(.30, .82, 1.), vec3(1., .42, .85), .5 + .5 * cos(at.w * .014)), cosmic);
        fi.z *= .24 + 1.2 * pass + 1.1 * ahead * hi + .5 * cosmic;
      }
      p = ax * p.x + ay * p.y + az * p.z + at.xyz; n = ax * n.x + ay * n.y + az * n.z;`,
  }), "Sky Rail guide halos");

  // =========================================================================
  // 3. TWO ULTRA-FAINT LOWER UNDER-FLOOR PLASMA GUIDES (Zero Lines Across Window Sightline!)
  // =========================================================================
  const strands: [number, number, number][] = [
    [-Math.PI * .5 - .34, 0, .011], [-Math.PI * .5 + .34, 1, .011],
  ];
  const pos: number[] = [], dir: number[] = [], info: number[] = [], idx: number[] = [];
  const fn = Math.round(routeLength / (mobile ? 12 : 7)), dl = routeLength / fn;
  for (const [baseAngle, strand, wide] of strands) {
    const base = pos.length / 3;
    const placeAt = (s: number, out: THREE.Vector3) => {
      frameAt(s, m); m.extractBasis(x, y, z); out.setFromMatrixPosition(m);
      // Gentle slow architectural helix along the vacuum tube wall (upper/side guidance threads)
      const twist = strand === 4 ? 0 : Math.sin(s * .0024 + strand * 1.4) * .22;
      const a = baseAngle + twist;
      return out.addScaledVector(x, Math.cos(a) * (tubeRadius - .08)).addScaledVector(y, .55 + Math.sin(a) * (tubeRadius - .08));
    };
    for (let i = 0; i <= fn; i++) {
      placeAt(i * dl, p); placeAt(i * dl + 1, q); q.sub(p).normalize();
      for (const side of [-1, 1]) { pos.push(p.x, p.y, p.z); dir.push(q.x, q.y, q.z); info.push(side, i * dl, strand, wide); }
      if (i) { const k = base + i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("dir", new THREE.Float32BufferAttribute(dir, 3));
  g.setAttribute("info", new THREE.Float32BufferAttribute(info, 4));
  g.setIndex(idx);
  const pixel = { value: .001 };
  addMesh(g, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    uniforms: { ...airUniforms, ...uniforms, pixel, gates: { value: new THREE.Vector2(gateIn, gateOut) } },
    vertexShader: `${airGlsl} in vec3 dir; in vec4 info; uniform float pixel; out vec4 inf; out float thin, far;
      void main(){ vec3 w = position, v = eye - w; float d = length(v); vec3 side = normalize(cross(dir, v) + 1e-6); float need = info.w * 2.8, got = max(need, d * pixel * 1.35);
        thin = need / got; inf = info; far = airDepth(d, eye.y, w.y); gl_Position = projectionMatrix * viewMatrix * vec4(w + side * info.x * got, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl} uniform float train, length_, speed; uniform vec2 gates; in vec4 inf; in float thin, far; out vec4 o;
      void main(){
        float s = inf.y;
        float outTerm = smoothstep(22., 38., min(s, length_ - s));
        float lead = mod(s - train + length_ * .5, length_) - length_ * .5, pass = exp(-abs(lead) / 110.);
        float hi = smoothstep(18., 139., speed);
        float other = smoothstep(gates.x - 35., gates.x, s) * smoothstep(gates.y + 35., gates.y, s);
        float core = exp(-inf.x * inf.x * 16.) + .22 * exp(-inf.x * inf.x * 2.6) * smoothstep(1., .6, abs(inf.x));
        // Light pools are attached to the track. Multiplying elapsed
        // time by current speed made them jump backwards under braking.
        float run = pow(.5+.5*cos(s*.12566371),14.) + .38*pow(.5+.5*cos(s*.25132741),22.);
        vec3 baseC = inf.z < 1.5 ? mix(vec3(.14, .82, 1.), vec3(1., .66, .34), dusk * .62) : mix(vec3(.20, .86, 1.), vec3(.58, .48, 1.), .5 + .5 * sin(s * .005 + inf.z * 1.7));
        vec3 c = mix(baseC, .55 + .45 * cos(6.2831 * (s * .0020 + inf.z * .25) + vec3(0., 2.1, 4.2)), other);
        float power = (.16 + (1.45 + 1.8 * hi) * run + (.65 + 1.1 * hi) * pass) * (1. + 3.2 * other) * outTerm;
        o = vec4(c * core * power * thin * (1. - far), 0.);
      }`,
  }), "Sky Rail flux streams", 6);

  return {
    update(s: number, v: number, camera: THREE.PerspectiveCamera, height: number, frustum: THREE.Frustum) {
      for (const select of selectors) select(frustum);
      train.value = s;
      speed.value = v;
      pixel.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, height);
    },
    dispose() { for (const mesh of parts) { scene.remove(mesh); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); } },
  };
}
