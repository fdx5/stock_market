import {regionalCover,type RegionalCover} from './regionalCover';
import * as THREE from 'three';
import {loadSrtm,type Terrain} from './sceneTerrain';
import {frameSlice} from './frameSlice';

// A single low-frequency backdrop outside the loaded city. All relief uses
// real heights, without vertical exaggeration or collision-grid changes.
const HALF=10080;
export async function reliefMesh(grid:NonNullable<Terrain['grid']>,offset:number,cover?:RegionalCover|null){
  const {h,n,R}=grid,cell=2*R/(n-1);
  const geo=new THREE.BufferGeometry();
  const pos=new Float32Array(n*n*3),normal=new Float32Array(pos.length);
  const index=new (n*n>65536?Uint32Array:Uint16Array)((n-1)*(n-1)*6);
  const color=new Float32Array(pos.length);
  let cursor=0,started=performance.now(),min=Infinity,max=-Infinity;
  for(let j=0;j<n;j++){
    const y=n-1-j;
    for(let i=0;i<n;i++){
      const v=j*n+i,k=v*3,s=y*n+i,alt=h[s]+offset;
      pos[k]=i*cell-R;pos[k+1]=alt;pos[k+2]=j*cell-R;
      const sample=cover?.(pos[k],-pos[k+2]);
      // Reserve zero for missing coverage. Height and slope remain from SRTM.
      if(sample){color[k]=sample[0];color[k+1]=sample[1];color[k+2]=.1+.9*sample[2];}
      min=Math.min(alt,min);max=Math.max(alt,max);
      const a=Math.max(0,i-1),b=Math.min(n-1,i+1),c=Math.max(0,y-1),d=Math.min(n-1,y+1);
      const nx=(h[y*n+a]-h[y*n+b])/((b-a)*cell);
      const nz=(h[d*n+i]-h[c*n+i])/((d-c)*cell);
      const len=1/Math.sqrt(1+nx*nx+nz*nz);
      normal[k]=nx*len;normal[k+1]=len;normal[k+2]=nz*len;
      if(i===n-1||j===n-1)continue;
      index[cursor++]=v;index[cursor++]=v+n;index[cursor++]=v+1;
      index[cursor++]=v+1;index[cursor++]=v+n;index[cursor++]=v+n+1;
    }
    if(performance.now()-started>1.4){await frameSlice();started=performance.now();}
  }
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('normal',new THREE.BufferAttribute(normal,3));
  geo.setAttribute('color',new THREE.BufferAttribute(color,3));
  geo.setIndex(new THREE.BufferAttribute(index,1));
  geo.boundingBox=new THREE.Box3(new THREE.Vector3(-R,min,-R),new THREE.Vector3(R,max,R));
  geo.boundingSphere=geo.boundingBox.getBoundingSphere(new THREE.Sphere());
  return geo;
}

export class DroneHorizon {
  private material=new THREE.MeshStandardMaterial({color:'#405849',roughness:1,vertexColors:true});
  private mesh?:THREE.Mesh;
  private next=0;
  private stopped=false;
  private busy=false;
  private stop=new AbortController();
  constructor(private scene:THREE.Scene,private centre:{lat:number;lon:number},private elevation:number|null,private key?:string|null){
    this.material.userData.terrainHorizon=true;
  }
  update(x:number,y:number,native:boolean,now:number){
    const mesh=this.mesh;
    if(mesh)mesh.visible=native&&Math.max(Math.abs(x-mesh.position.x),Math.abs(y+mesh.position.z))<HALF-8100;
    if(this.stopped||!native||this.busy||now<this.next)return;
    if(mesh&&Math.max(Math.abs(x-mesh.position.x),Math.abs(y+mesh.position.z))<1400)return;
    this.busy=true;
    this.build(x,y).catch(()=>{this.next=performance.now()+30000;}).finally(()=>{this.busy=false;});
  }
  private async build(x:number,y:number){
    const lat=this.centre.lat+y/110540;
    const lon=this.centre.lon+x/(111320*Math.cos(this.centre.lat*Math.PI/180));
    const signal=AbortSignal.any([this.stop.signal,AbortSignal.timeout(5500)]);
    const [terrain,cover]=await Promise.all([
      loadSrtm({lat,lon},HALF,true),
      regionalCover(this.key??'',lat,lon,HALF,signal).catch(()=>null)
    ]);
    if(this.stopped)return;
    if(!terrain.grid||terrain.elevation===null){this.next=performance.now()+30000;return;}
    await frameSlice();
    if(this.stopped)return;
    const g=await reliefMesh(terrain.grid,terrain.elevation-(this.elevation??terrain.elevation),cover);
    if(this.stopped){g.dispose();return;}
    if(!this.mesh){
      this.mesh=new THREE.Mesh(g,this.material);
      this.mesh.name='drone regional relief';
      this.mesh.userData.source=terrain.source;
      this.scene.add(this.mesh);
    }else{this.mesh.geometry.dispose();this.mesh.geometry=g;}
    this.mesh.position.set(x,0,-y);
    this.next=performance.now()+4000;
  }
  dispose(forget?: (materials:Set<THREE.Material>)=>void){
    this.stopped=true;this.stop.abort();this.mesh?.removeFromParent();this.mesh?.geometry.dispose();
    forget?.(new Set([this.material]));this.material.dispose();
  }
}
