import * as T from "three";
import type { Uniforms } from "./land";

// A periodic, octave-blended noise field, shared by mist, shafts and the
// rolling cloud bank. One upload per context instead of evaluating noise in
// every fragment of every layer.
export function atmosphere() {
  const n = 256,
    base = new Float32Array(n * n);
  let seed = 382;
  for (let f = 4; f <= 128; f *= 2) {
    const lattice = new Float32Array(f * f);
    for (let i = 0; i < lattice.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      lattice[i] = seed / 4294967296;
    }
    const value = (x: number, y: number) => lattice[(y % f) * f + (x % f)];
    const ease = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const a = (x * f) / n,
          b = (y * f) / n,
          i = Math.floor(a),
          j = Math.floor(b);
        const u = ease(a - i),
          v = ease(b - j);
        base[y * n + x] +=
          (((1 - v) * ((1 - u) * value(i, j) + u * value(i + 1, j)) +
            v * ((1 - u) * value(i, j + 1) + u * value(i + 1, j + 1))) *
            2) /
          f;
      }
  }
  const pixels = Uint8Array.from(base, (x) => Math.round(x * 255));
  const tex = new T.DataTexture(pixels, n, n, T.RedFormat);
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function cloudDeck(uniforms: Uniforms) {
  const geo = new T.PlaneGeometry(190, 190, 96, 96).rotateX(-Math.PI / 2);
  const mat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    vertexShader: `
     uniform sampler2D clouds;
     uniform float road,t;
     uniform vec2 channel;
     varying vec2 uvw;
     varying vec3 pt;
     void main(){
       pt=position;
       uvw=vec2(pt.x-road,pt.z+channel.y)/60.;
       float height=texture2D(clouds,uvw).r;
       float ridges=smoothstep(4.,23.,abs(pt.z));
       pt.y=-11.-channel.x+6.*(height-.5)+ridges*(3.+height*7.);
       gl_Position=projectionMatrix*viewMatrix*vec4(pt,1.);
     }`,
    fragmentShader: `
     uniform sampler2D clouds;
     uniform float t,road;
     uniform vec3 mist,sun,dye;
     varying vec2 uvw;
     varying vec3 pt;
     void main(){
       vec3 D=cameraPosition-pt;
       float dist=length(D);
       vec2 uv=uvw+vec2(.003*t,.008*t);
       float f=texture2D(clouds,uvw).r;
       float cloud=.52*f+.29*texture2D(clouds,uv*3.).r+.19*texture2D(clouds,uvw*9.+.015*t).r;
       float crest=smoothstep(.42,.79,cloud);
       float edge=abs(dot(normalize(D),normalize(cross(dFdx(pt),dFdy(pt)))));
       float sunbeam=.5+.5*sin(uvw.x*13.+uvw.y*4.+t*.46);
       vec3 col=mix(.24*mist+.034,.68*mist+.24*sun,crest);
       col+=pow(crest,4.)*sun*(.29+.55*sunbeam);
       col+=.16*dye*(1.-edge);
       float alpha=smoothstep(.22,.63,cloud)*smoothstep(1.,9.,dist)*(1.-smoothstep(34.,80.,dist));
       // Clear a soft sight line through foreground clouds on low passes.
       float gap=length(cross(normalize(D),cameraPosition));
       float front=dot(pt,normalize(cameraPosition));
       alpha*=mix(1.,.1+.9*smoothstep(3.7,8.,gap),smoothstep(-1.,2.,front));
       gl_FragColor=vec4(col,.89*alpha);
     }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -3;
  return mesh;
}
