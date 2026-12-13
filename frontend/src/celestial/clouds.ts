import * as T from "three";
import type { Uniforms } from "./land";

// A periodic, octave-blended noise field, shared by mist, shafts and the
// rolling cloud bank. One upload per context instead of evaluating noise in
// every fragment of every layer.
export function atmosphere() {
  const n = 512,
    base = new Float32Array(n * n);
  let seed = 382;
  for (let f = 4; f <= 256; f *= 2) {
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
  const geo = new T.PlaneGeometry(190, 190, 156, 156).rotateX(-Math.PI / 2);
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
       pt.xz+=mod(vec2(road,-channel.y),190./156.);
       uvw=vec2(pt.x-road,pt.z+channel.y)/60.;
       float height=textureLod(clouds,uvw,3.).r;
       float ridges=smoothstep(4.,23.,abs(pt.z+channel.y));
       height+=.33*(textureLod(clouds,uvw*3.,4.).r-.5);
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
       // Wind shears the small billows while the large banks keep their
       // world position. Sample the sunward slope for self-shadowing.
       vec2 warp=vec2(f,texture2D(clouds,uvw.yx+.31).r)-.5;
       vec2 billows=uv*3.+warp*.56;
       float mid=texture2D(clouds,billows).r;
       float fine=texture2D(clouds,uvw*11.+warp*1.72+.012*t).r;
       float lace=texture2D(clouds,billows*12.+mid*.8).r;
       float cloud=.41*f+.31*mid+.20*fine+.08*lace;
       // Resolve sunlit curls on the edges of the banks, even in close passes.
       vec2 wind=vec2(-.034,.018);
       float scud=texture2D(clouds,billows*5.+vec2(mid,fine)*.84).r;
       float detail=scud-texture2D(clouds,billows*5.+vec2(mid,fine)*.84+wind).r;
       cloud+=.13*(scud-.5);
       float crest=smoothstep(.36,.77,cloud);
       float shade=mid-texture2D(clouds,billows+vec2(-.023,.014)).r;
       float lining=smoothstep(.0,.24,shade+.26*(fine-.48));
       vec3 col=mix(.16*mist+.028,.66*mist+.23*sun,crest);
       col+=(.19+.48*crest)*lining*sun+pow(crest,5.)*(sun+.1)*.54;
       float silver=exp(-abs(cloud-.535)*16.)*smoothstep(.012,.27,detail+shade);
       col+=.08*dye*(.37+fine)+(.44*sun+.29)*silver+.31*detail*crest;
       float alpha=smoothstep(.31,.65,cloud)*smoothstep(1.,9.,dist)*(1.-smoothstep(34.,80.,dist));
       // Clear a soft sight line through foreground clouds on low passes.
       float gap=length(cross(normalize(D),cameraPosition));
       float front=dot(pt,normalize(cameraPosition));
       alpha*=mix(1.,.1+.9*smoothstep(3.7,8.,gap),smoothstep(-1.,2.,front));
       gl_FragColor=vec4(col,.93*alpha);
     }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -3;
  return mesh;
}
