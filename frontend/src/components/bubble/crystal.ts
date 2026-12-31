import * as THREE from "three";
import { cdn } from "../../staticCdn";
import { fetchGitAsset } from "../../gitAssets";
import { createVapor, SMOKE_RATE } from "./vapor";
import { DragSmoke } from "./dragSmoke";
import { SmokeFlow } from "./smokeFlow";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLASS_VERT, INTERIOR_FRAG, PANE_FRAG } from "./glassShaders";
import type { Drop } from "./droplets";

import { vaporField } from "./vaporField";

function turbulence() {
  const side = 64, bytes=vaporField(side);
  const tex = new THREE.Data3DTexture(bytes,side,side,side);
  tex.format=THREE.RGFormat;
  tex.minFilter=tex.magFilter=THREE.LinearFilter;
  tex.wrapS=tex.wrapT=tex.wrapR=THREE.RepeatWrapping;
  tex.needsUpdate=true;
  return tex;
}

export class Crystal {
  readonly half = new THREE.Vector3(1,1,1);
  readonly space = { value: null as THREE.Texture | null };
  readonly pan = { value: new THREE.Vector2() };
  readonly cover = { value: new THREE.Vector2() };
  private focus = { value: 0 };
  private clock = { value: 0 };
  readonly smokeTime = { value: 0 };
  readonly fog = turbulence();
  private pixels = new THREE.Vector2(1,1);
  readonly frame = { value: new THREE.FramebufferTexture(1,1) };
  private backdropReady = false;
  private vapor: ReturnType<typeof createVapor>;
  readonly dragSmoke: DragSmoke;
  private flow = new SmokeFlow();
  private front = new THREE.Scene();
  private inner: THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
  private outer: THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
  private centers=Array.from({length:20},()=>new THREE.Vector4());
  private trails=Array.from({length:20},()=>new THREE.Vector4());
  private currents=Array.from({length:20},()=>new THREE.Vector4());
  private colors=Array.from({length:20},()=>new THREE.Color());
  private lenses=new Map<string,THREE.BufferGeometry>();
  private controller=new AbortController();
  private look = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geometry=new THREE.BoxGeometry(2,2,2);
    const uniforms={
      uHalf:{value:this.half}, uSpace:this.space, uPan:this.pan, uCover:this.cover,
      uTime:this.clock, uSmokeTime:this.smokeTime, uFocus:this.focus, uFog:{value:this.fog}, uFrame:this.frame, uPixels:{value:this.pixels},
      uCenters:{value:this.centers}, uCurrents:{value:this.currents}, uColors:{value:this.colors},
      uTrails:{value:this.trails},
      uFlow:{value:this.flow.texture},
    };
    this.inner=new THREE.Mesh(geometry,new THREE.ShaderMaterial({
      uniforms,vertexShader:GLASS_VERT,fragmentShader:INTERIOR_FRAG,side:THREE.BackSide,depthWrite:false,
    }));
    this.outer=new THREE.Mesh(geometry,new THREE.ShaderMaterial({
      uniforms,vertexShader:GLASS_VERT,fragmentShader:PANE_FRAG,depthWrite:false,depthTest:false,
    }));
    this.inner.frustumCulled=this.outer.frustumCulled=false;
    this.inner.renderOrder=-90;
    this.vapor=createVapor(uniforms);
    this.dragSmoke=new DragSmoke(uniforms);
    scene.add(this.inner,this.vapor,this.dragSmoke.mesh);
    this.front.add(this.outer);
    void this.load("lenses-v2.glb").catch(()=>{}); // Keep procedural lenses offline.
    void this.load("crystal-v1.glb").catch(()=>{}); // Keep the analytic box.
    void this.highDensity().catch(()=>{}); // Retain the local volume on a failed fetch.
    void this.photo().catch(()=>{}); // Procedural clouds remain visible.
  }

  private async bytes(name:string) {
    const response=await fetchGitAsset(cdn("/3d/bubbles/"+name),{signal:this.controller.signal});
    if(!response.ok) throw Error("Missing glass asset");
    return response;
  }

  private async highDensity() {
    const data = await (await this.bytes("vapor-rg128-v1.bin")).arrayBuffer();
    const side=128;
    if(this.controller.signal.aborted || data.byteLength!==side**3*2) return;
    // Reallocate before changing dimensions. All passes retain the same texture reference.
    this.fog.dispose();
    this.fog.image={data:new Uint8Array(data),width:side,height:side,depth:side};
    this.fog.needsUpdate=true;
  }

  private async photo() {
    const blob=await (await this.bytes("nebulosa-v1.webp")).blob();
    const bitmap=await createImageBitmap(blob,{imageOrientation:"flipY"});
    if(this.controller.signal.aborted){bitmap.close();return;}
    const tex=new THREE.Texture(bitmap);
    tex.wrapS=tex.wrapT=THREE.MirroredRepeatWrapping;
    tex.needsUpdate=true;
    this.space.value=tex;
  }

  private async load(name:string) {
    const bytes=await (await this.bytes(name)).arrayBuffer();
    const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf=await loader.parseAsync(bytes,"");
    gltf.scene.traverse(obj=>{
      if(!(obj instanceof THREE.Mesh))return;
      for(const material of [obj.material].flat()) material.dispose();
      if(this.controller.signal.aborted) obj.geometry.dispose();
      else if(obj.name==="Crystal"){
        this.inner.geometry.dispose();
        this.inner.geometry=this.outer.geometry=obj.geometry;
      } else this.lenses.set(obj.name,obj.geometry);
    });
  }

  lens(index:number,lite:boolean,focus:boolean,fallback:THREE.BufferGeometry){
    const key=focus || (!lite && index<3) ? "LensMacro" : lite && index>=3 ? "LensTouch" : "Lens";
    return this.lenses.get(key) ?? fallback;
  }

  update(renderer:THREE.WebGLRenderer,time:number,camera:THREE.PerspectiveCamera,drops:(Drop & {glow:THREE.Color, tint:THREE.Color})[],inspect:boolean,dt:number){
    this.focus.value+=((inspect?1:0)-this.focus.value)*(1-Math.exp(-.12*dt));
    renderer.getDrawingBufferSize(this.pixels);
    this.backdropReady=false;
    const seconds = Math.max(0,time-this.clock.value);
    const smooth = 1-Math.exp(-3*seconds);
    if (drops.length) this.flow.advance(seconds,drops);
    this.clock.value=time;
    this.smokeTime.value=time*SMOKE_RATE;
    this.dragSmoke.update(time);
    const look=camera.getWorldDirection(this.look);
    this.pan.value.set(.19*look.x+.014*Math.sin(.13*time),.16*look.y+.009*Math.cos(.16*time));
    const ratio=camera.aspect/(1672/941);
    this.cover.value.set(Math.min(1,ratio),Math.min(1,1/ratio)).multiplyScalar(.96);
    for(let i=0;i<this.centers.length;i++){
      const o=drops[i];
      if(!o){this.centers[i].w=0;continue;}
      this.centers[i].set(o.p.x,o.p.y,o.p.z,o.r);
      const scale=1/Math.max(o.r,1,o.v.length()/2.5);
      const flow=this.currents[i];
      flow.x+=(o.v.x*scale-flow.x)*smooth;
      flow.y+=(o.v.y*scale-flow.y)*smooth;
      flow.z+=(o.v.z*scale-flow.z)*smooth;
      flow.w+=(o.wobble-flow.w)*smooth;
      // All pixels see the same displaced wake centre and reciprocal radius.
      const d = -.36*o.r;
      this.trails[i].set(o.p.x+d*flow.x,o.p.y+d*flow.y,o.p.z+d*flow.z,o.r>0 ? 1/o.r : 0);
      this.colors[i].copy(o.tint).lerp(o.glow,.15);
    }
  }

  clearSmoke() {
    this.dragSmoke.clear();
    this.flow.clear();
    for (const current of this.currents) current.set(0,0,0,0);
  }

  // Transparent lenses are depth sorted. Whichever draws first captures
  // the lit chamber, before any labels are present in the framebuffer.
  captureBackdrop = (renderer:THREE.WebGLRenderer) => {
    if (this.backdropReady) return;
    this.copyFrame(renderer);
    this.backdropReady=true;
  };

  private copyFrame(renderer:THREE.WebGLRenderer) {
    const image=this.frame.value.image;
    if(image.width!==this.pixels.x || image.height!==this.pixels.y){
      this.frame.value.dispose();
      this.frame.value=new THREE.FramebufferTexture(this.pixels.x,this.pixels.y);
      this.frame.value.minFilter=this.frame.value.magFilter=THREE.LinearFilter;
    }
    renderer.copyFramebufferToTexture(this.frame.value);
  }

  // All lenses have finished sampling. Reuse the same native-size texture
  // for the front bevel, which must also refract the moving drops.
  transmit(renderer:THREE.WebGLRenderer,camera:THREE.Camera) {
    this.copyFrame(renderer);
    renderer.autoClear=false;
    renderer.render(this.front,camera);
    renderer.autoClear=true;
  }

  dispose(){
    this.controller.abort();
    (this.space.value?.image as ImageBitmap | undefined)?.close();
    this.space.value?.dispose();
    this.fog.dispose();
    this.frame.value.dispose();
    this.inner.geometry.dispose();
    this.vapor.geometry.dispose();
    this.vapor.material.dispose();
    this.dragSmoke.dispose();
    this.flow.texture.dispose();
    this.inner.material.dispose();
    this.outer.material.dispose();
    for(const lens of this.lenses.values())lens.dispose();
  }
}
