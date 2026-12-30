import {
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  ShaderMaterial,
  type Material,
  type Scene,
  type Vector3,
} from "three";
import type { OpticalSurface } from "./opticalSurface";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

// Each Blender part covers 60 degrees. The three bezels share one geometry.
// Light is evaluated in view space so glints travel along the milled edges.
const vertexShader = `
varying vec3 vColor,vN,vEye;
varying vec2 vDial;
void main(){
  vColor=color.rgb;
  vDial=position.xy;
  vec4 pos=modelViewMatrix*instanceMatrix*vec4(position,1.);
  vEye=-pos.xyz;
  vN=normalMatrix*mat3(instanceMatrix)*normal;
  gl_Position=projectionMatrix*pos;
}`;
const fragmentShader = `
varying vec3 vColor,vN,vEye;
uniform float uTime, uBezel, uOpacity;
uniform vec3 uTint;
uniform sampler2D uSurface;
uniform float uSurfaceMix;
varying vec2 vDial;
void main(){
  vec3 n=normalize(vN)*(gl_FrontFacing ? 1. : -1.);
  vec3 eye=normalize(vEye);
  vec3 r=reflect(-eye,n);
  float fres=pow(1.-clamp(dot(n,eye),0.,1.),3.);
  vec2 cut=vec2(atan(vDial.y,vDial.x)/6.2831853,length(vDial)*.63);
  vec3 machining=texture2D(uSurface,cut).rgb;
  float grain=(machining.b-.47)*uSurfaceMix;
  float latitude=r.y+.29*r.x+grain*.26;
  float panel=.7*exp(-abs(latitude-.30)*11.)+.5*exp(-abs(latitude+.37)*26.);
  float strip=exp(-abs(r.x+.44)*42.)+exp(-abs(r.x-.54)*36.);
  float edge=.08+fres+.8*panel+.45*strip;
  float pulse=.65+.35*cos(8.*eye.x+eye.y*4.+uTime*.72);
  vec3 metal=mix(vColor,vColor*(uTint+.19),uBezel*.76);
  vec3 c=metal*(edge+.15*max(0.,dot(n,normalize(vec3(-.45,.7,.8)))));
  c*=1.+.62*grain;
  c+=vec3(.05,.19,.42)*max(.0,cos(eye.x*10.+eye.y*12.-uTime*.19))*.42;
  c+=vec3(.27,.54,.96)*fres*.24;
  if(vColor.g>.95 || vColor.r>.95) {
    vec3 lamp=vColor.r>.95 ? vec3(1.,.49,.12) : mix(vec3(.035,.6,1.),vec3(.85,.99,1.),vColor.r);
    c=mix(lamp,uTint,.52*uBezel)*(.9+1.4*pulse);
  }
  gl_FragColor=vec4(c*(.42+uBezel*.54),uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

type Assembly = InstancedMesh<BufferGeometry, ShaderMaterial>;

function build(part: BufferGeometry, bezel: boolean, tint: number, surface: OpticalSurface) {
  const finish = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    vertexColors: true,
    side: DoubleSide,
    transparent: true,
    forceSinglePass: true,
    depthWrite: false,
    uniforms: {
      uSurface: surface.sampler,
      uSurfaceMix: surface.amount,
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uBezel: { value: bezel ? 1 : 0 },
      uTint: { value: new Color(tint) },
    },
  });
  const piece = new InstancedMesh(part, finish, 6);
  const placement = new Matrix4();
  for (let i = 0; i < 6; i++) piece.setMatrixAt(i, placement.makeRotationZ((i * Math.PI) / 3));
  piece.renderOrder = bezel ? 2 : -4;
  return piece;
}

export class AssemblyHall {
  private controller = new AbortController();
  private mount = new Group();
  private parts: Assembly[] = [];
  private bezels: Assembly[] = [];
  private arrival = 0;
  private driftX = 0;
  private driftY = 0;

  constructor(
    scene: Scene,
    private surface: OpticalSurface,
    private touch: boolean,
    private onLens: (geo: BufferGeometry) => void,
  ) {
    scene.add(this.mount);
    void this.load(scene).catch(() => {
      if (!this.controller.signal.aborted) console.warn("[bubbles] Hall unavailable, using luminous bands.");
    });
  }

  private async load(scene: Scene) {
    const { signal } = this.controller;
    const response = await fetch("/3d/bubbles/orrery-v1.glb", { signal });
    if (!response.ok) throw Error("Missing orbital assembly");
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await response.arrayBuffer(), "");
    const geometries = new Map<string, BufferGeometry>();
    const materials = new Set<Material>();
    gltf.scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        geometries.set(obj.name, obj.geometry);
        for (const mat of [obj.material].flat()) materials.add(mat);
      }
    });
    for (const mat of materials) mat.dispose();
    const gallery = geometries.get("Gallery"),
      reticle = geometries.get("Reticle"),
      bezel = geometries.get("Bezel");
    if (signal.aborted || !gallery || !reticle || !bezel) {
      for (const geo of geometries.values()) geo.dispose();
      return;
    }
    const lens = geometries.get(this.touch ? "LensTouch" : "Lens");
    if (lens) this.onLens(lens);
    geometries.get(this.touch ? "Lens" : "LensTouch")?.dispose();
    this.parts = [build(gallery, false, 0xffffff, this.surface), build(reticle, false, 0xffffff, this.surface)];
    this.mount.add(...this.parts);
    this.bezels = [0xffb660, 0x50ccff, 0xa192ff, 0x73f6ee].map((t) => build(bezel, true, t, this.surface));
    scene.add(...this.bezels);
  }

  update(time: number, half: Vector3, bands: Mesh[], inspect: boolean, x: number, y: number) {
    if (!this.parts.length) return;
    if (!this.arrival) this.arrival = performance.now();
    const fade = Math.min(1, (performance.now() - this.arrival) / 720);
    this.driftX += (x - this.driftX) * 0.045;
    this.driftY += (y - this.driftY) * 0.045;
    this.mount.position.set(-this.driftX * half.x * 0.065, -this.driftY * half.y * 0.08, -790);
    this.mount.rotation.set(-0.43 + this.driftY * 0.05, 0.19 + this.driftX * 0.08, 0.2 + 0.03 * Math.sin(time * 0.1), "ZXY");
    this.mount.scale.set(half.x * 1.69, half.y * 1.58, half.y * 1.4);
    for (const [i, part] of this.parts.entries()) {
      part.rotation.z = time * (i === 0 ? 0.008 : -0.036);
      part.material.uniforms.uTime.value = time;
      part.material.uniforms.uOpacity.value = fade * (inspect ? 0.22 : 0.52);
    }
    this.bezels.forEach((part, i) => {
      const band = bands[i];
      part.visible = band.visible;
      if (!band.visible) return;
      part.renderOrder = band.renderOrder;
      part.position.copy(band.position);
      part.scale.copy(band.scale);
      part.quaternion.copy(band.quaternion);
      part.rotateZ(time * (i % 2 ? 0.087 : -0.063));
      const uniforms = part.material.uniforms;
      uniforms.uTime.value = time;
      uniforms.uOpacity.value = fade * (inspect ? 0.93 : 0.79) * (band.material as ShaderMaterial).uniforms.uStrength.value;
    });
  }

  dispose() {
    this.controller.abort();
    this.mount.removeFromParent();
    const geometries = new Set<BufferGeometry>();
    for (const item of [...this.parts, ...this.bezels]) {
      item.removeFromParent();
      geometries.add(item.geometry);
      item.material.dispose();
      item.dispose();
    }
    for (const geo of geometries) geo.dispose();
  }
}
