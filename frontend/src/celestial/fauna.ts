import * as T from "three";
import { leg, wrap, type Species } from "./route";
import type { Uniforms } from "./land";

const { sin, cos, pow, PI } = Math;
type P = [number, number, number];
function animal(species: Species) {
  const vertices: number[] = [],
    indices: number[] = [],
    styles: number[] = [];
  function skin(n: number, m: number, style: number, at: (u: number, a: number) => P) {
    const start = styles.length;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j < m; j++) {
        vertices.push(...at(i / n, (2 * PI * j) / m));
        styles.push(style);
        const a = start + i * m + j,
          b = start + i * m + ((j + 1) % m);
        if (i < n) indices.push(a, b, a + m, b, b + m, a + m);
      }
  }
  function ellipsoid(center: P, r: P, style: number) {
    skin(7, 10, style, (u, a) => [
      center[0] - r[0] * cos(u * PI),
      center[1] + r[1] * sin(u * PI) * cos(a),
      center[2] + r[2] * sin(u * PI) * sin(a),
    ]);
  }
  if (species === "jelly") {
    skin(16, 28, 4, (u, a) => {
      const w = sin(u * 2.04) * (0.85 + 0.04 * cos(12 * a));
      return [w * cos(a), 0.18 + 0.76 * cos(u * 2.04) + 0.044 * sin(a * 12), w * sin(a)];
    });
    for (let j = 0; j < 13; j++) {
      const b = j * 2.4,
        r = 0.16 + 0.056 * j;
      skin(15, 5, j % 3 ? 1 : 2, (u, a) => [
        r * cos(b) + 0.15 * sin(b + 7 * u) + 0.04 * (1 - u) * cos(a),
        0.08 - (1.64 + 0.68 * sin(b)) * u,
        r * sin(b) + 0.03 * (1 - u) * sin(a),
      ]);
    }
  } else if (species === "dragon") {
    skin(54, 16, 0, (u, a) => {
      const r = 0.38 * pow(1 - u, 0.64);
      return [-3.8 + 8.5 * u, r * sin(a), r * cos(a)];
    });
    ellipsoid([-3.84, 0, 0], [0.61, 0.39, 0.44], 0);
    ellipsoid([-4.3, -0.1, 0], [0.51, 0.21, 0.32], 0);
    for (const side of [-1, 1]) {
      ellipsoid([-4.1, 0.12, 0.34 * side], [0.14, 0.088, 0.053], 2);
      skin(9, 6, 2, (u, a) => [
        -3.86 + u * 0.97,
        0.27 + u * u * 0.77 + 0.088 * cos(a) * (1 - u),
        side * (0.27 + 0.19 * u + 0.074 * sin(a) * (1 - u)),
      ]);
      skin(24, 5, 2, (u, a) => [
        -4.51 + u * 3,
        -0.1 + 0.23 * sin(u * 7) + 0.025 * cos(a),
        side * (0.22 + u * 0.98 + 0.022 * sin(a)),
      ]);
    }
    for (let j = 0; j < 23; j++) {
      const v = j / 23;
      skin(3, 5, 2, (u, a) => [
        -3.65 + v * 8 + u * 0.44 + 0.17 * cos(a) * (1 - u),
        (0.23 + 0.5 * u) * (1 - v),
        0.066 * sin(a) * (1 - u),
      ]);
    }
  } else {
    const bird = species === "tern",
      ray = species === "manta";
    const w = bird ? 0.19 : ray ? 0.44 : 0.3;
    skin(22, 16, bird ? 1 : 0, (u, a) => {
      const r = pow(sin(PI * u), 0.58) * (1.35 - 0.79 * u);
      return [-1 + 2 * u, r * (ray ? 0.18 : bird ? 0.21 : 0.39) * sin(a), w * r * cos(a)];
    });
    if (bird) {
      ellipsoid([-0.9, 0.138, 0], [0.24, 0.2, 0.18], 1);
      skin(6, 7, 2, (u, a) => [-1.06 - 0.45 * u, 0.107 + 0.069 * (1 - u) * cos(a), 0.078 * (1 - u) * sin(a)]);
    }
    for (const side of [-1, 1]) {
      const z = bird ? 0.154 : ray ? 0.414 : 0.218;
      ellipsoid([bird ? -0.97 : -0.65, bird ? 0.178 : 0.076, side * z], [0.055, 0.058, 0.047], 3);
      if (ray || bird) {
        skin(23, 10, bird ? 1 : 0, (u, a) => {
          const chord = (bird ? 0.47 : 0.82) * pow(1 - u, 0.62);
          return [
            -0.12 + (ray ? 0.56 : 0.38) * u + chord * cos(a),
            0.104 * (1 - u) * sin(a) + 0.19 * sin(u * PI),
            side * (0.09 + u * (ray ? 2.02 : 1.76)),
          ];
        });
        if (bird)
          for (let j = 0; j < 7; j++) {
            skin(6, 5, j < 3 ? 3 : 1, (u, a) => [
              0.04 + j * 0.069 + u * 0.48 + 0.078 * cos(a),
              0.044 * sin(a) + 0.15 * (1 - u),
              side * (1.32 - 0.084 * j + u * (0.64 - 0.046 * j)),
            ]);
          }
        if (ray)
          skin(12, 6, 1, (u, a) => [
            -0.71 - 0.56 * u,
            0.09 * u + 0.09 * (1 - u) * cos(a),
            side * (0.26 + 0.069 * (1 - u) * sin(a)),
          ]);
      } else {
        skin(9, 6, 2, (u, a) => [
          -0.33 + 0.54 * u + 0.18 * (1 - u) * cos(a),
          -0.08 - 0.26 * u + 0.05 * sin(a),
          side * (0.23 + 0.43 * u),
        ]);
      }
      if (!ray)
        skin(10, 6, 2, (u, a) => [
          0.68 + u * 0.71 + 0.16 * sin(u * PI) * cos(a),
          bird ? 0.025 * sin(a) : side * u * 0.46,
          bird ? side * 0.27 * u : 0.043 * sin(a),
        ]);
    }
    if (ray) skin(18, 6, 2, (u, a) => [0.61 + 2.13 * u, 0.075 * (1 - u) * cos(a), 0.075 * (1 - u) * sin(a)]);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute("pattern", new T.Float32BufferAttribute(styles, 1));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const vs = `
uniform float t;
attribute float pattern;
varying vec3 p,n;
varying float style,dist;
void main(){
 p=position;
 vec3 v=p;
 float seed=float(gl_InstanceID)*1.76;
 float a=t+seed;
 #ifdef MANTA
  v.y+=.47*pow(abs(p.z),1.22)*sin(2.3*t+seed-abs(p.z)*1.24)-.17*max(p.x,0.)*sin(a+p.x);
 #endif
 #ifdef TERN
  float angle=.64*sin(5.3*t+seed-.5*abs(p.z))+.17;
  v.y+=abs(p.z)*sin(angle);v.z*=cos(angle);
 #endif
 #ifdef DRAGON
  v.z+=.77*sin(1.1*p.x-2.*t+seed);
  v.y+=.36*cos(.83*p.x-1.6*t+seed);
 #endif
 #ifdef KOI
  v.z+=.31*max(0.,p.x+.31)*sin(4.8*t+seed-3.16*p.x);
 #endif
 #ifdef JELLY
  v.xz*=1.+.17*sin(a*2.+p.y);
  v.x+=max(-p.y,0.)*.25*sin(2.*a+3.*p.y);
 #endif
 vec4 mv=modelViewMatrix*instanceMatrix*vec4(v,1.);
 n=normalize(mat3(instanceMatrix)*normal);
 style=pattern;dist=-mv.z;
 gl_Position=projectionMatrix*mv;
}`;
const fs = `
varying vec3 p,n;
varying float style,dist;
uniform float t;
uniform vec3 dye,mist,sun,skinTone;
void main(){
 vec3 N=normalize(n);
 float key=.4+.6*abs(dot(N,normalize(vec3(-.55,.83,.52))));
 float edge=pow(1.-abs(dot(N,normalize(cameraPosition))),2.);
 vec3 color=skinTone*(.61+.45*sin(p.x*8.+p.z*3.))+sun*.16;
 if(style>.5)color=vec3(.88,.94,1.);
 if(style>1.5)color=vec3(1.,.69,.18)*1.31;
 if(style>2.5)color=vec3(.012,.019,.05);
 if(style>3.5)color=mix(skinTone,dye,.41)+.15+.24*cos(22.*atan(p.z,p.x));
 if(style<.5){
   vec2 uv=fract(vec2(p.x+p.z*.43,p.y+p.z)*7.);
   color+=smoothstep(.41,.47,length(uv-.5))*.24*sun;
 }
 color=color*key+edge*(.42+dye*.35);
 gl_FragColor=vec4(mix(color,mist,smoothstep(13.,55.,dist)),smoothstep(1.5,4.,dist)*(1.-smoothstep(31.,48.,dist)));
}`;
const species: Species[] = ["manta", "koi", "tern", "jelly", "dragon"];
const sizes = [1.15, 0.49, 0.69, 0.91, 1.18];
const count = [5, 27, 12, 8, 2];
const tints = [0x2cddff, 0xff5713, 0xffedde, 0xec76ff, 0x31f5a9];

export class Migration extends T.Group {
  private flocks: T.InstancedMesh[] = [];
  private m = new T.Object3D();
  constructor(uniforms: Uniforms) {
    super();
    species.forEach((type, i) => {
      const material = new T.ShaderMaterial({
        vertexShader: vs,
        fragmentShader: fs,
        defines: { [type.toUpperCase()]: 1 },
        side: T.DoubleSide,
        forceSinglePass: true,
        transparent: true,
        uniforms: { ...uniforms, skinTone: { value: new T.Color(tints[i]).convertLinearToSRGB() } },
      });
      const mesh = new T.InstancedMesh(animal(type), material, count[i] * 5);
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      this.flocks.push(mesh);
      this.add(mesh);
    });
  }
  update(time: number) {
    for (const mesh of this.flocks) mesh.count = 0;
    // Encounters overlap. Some overtake the whale, others meet it head-on
    // or cross its bow. Positions depend on the playhead so seeks are stable.
    const cell = Math.floor(time / 10),
      m = this.m;
    for (let i = cell - 2; i <= cell + 2; i++) {
      const cue = wrap(i, 120),
        at = cue * 10,
        age = time - i * 10 - 3;
      const type = leg(at).fauna[Math.floor((at % 100) / 20)];
      const k = species.indexOf(type),
        mesh = this.flocks[k],
        side = cue % 2 ? 1 : -1;
      const jelly = k === 3,
        pass = cue % 3 === 1;
      const drift = jelly ? 5.2 : pass ? 6.3 : 2.4;
      const x = age * drift - 2.7;
      if (Math.abs(x) > 47 || Math.abs(age) >= 17) continue;
      for (let j = 0; j < count[k]; j++) {
        const a = cue * 5.3 + j * 17.37,
          rank = Math.ceil(j / 2),
          wing = j % 2 ? 1 : -1;
        const size = sizes[k] * (1 + 0.24 * sin(a));
        const dz = k === 2 ? wing * rank * 0.96 : sin(a * 3.1) * 2.35;
        const y =
          (jelly ? 0.62 * age : 0) + side * (k === 2 ? 3.65 : 2.3) + sin(a * 0.4) * 1.15 + 0.53 * sin(time * 1.16 + a);
        const z = -4.35 + dz + age * sin(cue * 2.3) * 1.36 + 1.55 * cos(a + time * 0.42);
        m.position.set(x + (k === 2 ? rank * 0.95 : 4 * cos(a)), y, z);
        m.rotation.set(
          0.3 * sin(0.97 * time + a),
          (pass ? PI : 0) + 0.25 * sin(a + time * 0.54) + 0.18 * sin(cue),
          0.14 * cos(a + time),
        );
        m.scale.setScalar(size * (1 - T.MathUtils.smoothstep(Math.abs(age), 14, 17)));
        m.updateMatrix();
        mesh.setMatrixAt(mesh.count++, m.matrix);
      }
    }
    for (const mesh of this.flocks) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
