import {DroneShopCells} from './droneShopCells';
import * as THREE from 'three';
import {outlineFascia,shopTitles,type Fascia,type Front,type Shop} from './droneFascia';
import type {BuildingAppearance} from './buildingAppearance';

type TileRef={
  box:readonly number[];towers:Float32Array|null;spanRings?:number[][][];appearances?:(BuildingAppearance|undefined)[];
  surveyHidden?:Set<string>;surveyFronts?:Map<number,Fascia>;
  styleGeo:Partial<Record<string,THREE.BufferGeometry>>;near?:unknown;zup:THREE.Group|null;
};
const CAP=18;
const colours:Record<string,string>={food:'#783325',bank:'#174b74',pharmacy:'#166042',clinic:'#205770',cafe:'#413027',store:'#23453e',academy:'#483762'};

export function boardMaterial(tex:THREE.Texture){
  tex.colorSpace=THREE.SRGBColorSpace;
  const mat=new THREE.MeshStandardMaterial({map:tex,roughness:.36,metalness:.21});
  mat.userData.registeredBoard=true;
  return mat;
}

function plaque(f:Front,name:string,kind:string){
  const w=f.wall;
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=80;
  const ctx=canvas.getContext('2d')!;
  const pigment=colours[kind]??'#202c36';
  const finish=ctx.createLinearGradient(0,0,0,80);
  finish.addColorStop(0,'#070e15');finish.addColorStop(.065,'#8c9396');finish.addColorStop(.08,pigment);
  finish.addColorStop(.86,pigment);finish.addColorStop(.95,'#0b111a');finish.addColorStop(1,'#60696d');
  ctx.fillStyle=finish;
  ctx.fillRect(0,0,512,80);
  ctx.strokeStyle='#8f8e82';ctx.lineWidth=2;ctx.strokeRect(3,3,506,74);
  for(const x of [10,502])for(const y of [11,69]){
    ctx.fillStyle='#15181b';ctx.fillRect(x-2,y-1,5,5);
    ctx.fillStyle='#949ca3';ctx.fillRect(x-2,y-2,4,3);
  }
  ctx.font='700 49px "Malgun Gothic",sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.shadowBlur=3;ctx.shadowOffsetY=3;ctx.shadowColor='#080c12';
  // Raised powder-coated lettering, with a neutral return below
  // the face. Only the bright face lights up in the native shader.
  ctx.fillStyle='#07090b';ctx.fillText(name,257,44,464);
  ctx.fillStyle='#897965';ctx.fillText(name,256,42.5,464);
  ctx.shadowColor='transparent';
  ctx.fillStyle=kind==='building'?'#ffeac0':'#fcfcf5';
  ctx.fillText(name,256,41,464);
  const mat=boardMaterial(new THREE.CanvasTexture(canvas));
  const width=Math.min(w.width,w.height*Math.max(4.1,Math.min(8.2,name.length*.84+1.42)));
  const geo=new THREE.BoxGeometry(width,w.height,.135);
  // Local wall irradiance uses the same world coordinates and size
  // as the actual panel. The hue is a design choice, not a field observation.
  const light=kind==='building'?0:kind==='food'||kind==='cafe'?1:kind==='store'||kind==='pharmacy'?2:3;
  mat.userData.boardLight={centre:[w.x,w.z,-w.y,width*.5],face:[w.nx,-w.ny,w.height*.5,light]};
  geo.clearGroups();
  // Only the front face has text. Fold all edges onto dark frame texels.
  const uv=geo.getAttribute('uv'),ns=geo.getAttribute('normal');
  for(let i=0;i<uv.count;i++)if(ns.getZ(i)<.99)uv.setXY(i,.022,.5);
  const mesh=new THREE.Mesh(geo,mat);
  mesh.name='registered commercial fascia';
  mesh.rotation.y=Math.atan2(w.nx,-w.ny);
  mesh.position.set(w.x+w.nx*.093,w.z,-w.y-w.ny*.093);
  mesh.receiveShadow=true;
  mesh.updateMatrix();mesh.matrixAutoUpdate=false;
  return mesh;
}

// Visible near the street only. Data lives for one view and at most one
// request is in flight. A surveyed handoff invalidates its old attachment.
export class DroneBusinessSigns{
  private boards=new Map<string,ReturnType<typeof plaque>>();
  private shops:Shop[]=[];
  private pending?:AbortController;
  private requestAt=-Infinity;
  private next=0;
  private seenX=Infinity;
  private seenY=Infinity;
  private closed=false;
  private kx:number;
  private cells:DroneShopCells;
  constructor(private center:{lat:number;lon:number},private root:THREE.Group,
    private add:(parent:THREE.Object3D,o:THREE.Object3D)=>void,
    private forget?: (m:Set<THREE.Material>)=>void){
    this.kx=111320*Math.cos(center.lat*Math.PI/180);
    this.cells=new DroneShopCells(center,this.kx);
  }
  private async refresh(x:number,y:number,now:number){
    const lat=this.center.lat+y/110540,lon=this.center.lon+x/this.kx;
    const stop=this.pending=new AbortController();
    const timer=setTimeout(()=>stop.abort(),18000);
    this.requestAt=now+5000;
    try{
      const cells=await this.cells.load(x,y,stop.signal).catch(()=>null);
      if(this.closed||stop.signal.aborted)return;
      if(cells!==null){
        this.shops=cells;this.seenX=x;this.seenY=y;this.next=0;
        return;
      }
      // The existing public register integration remains available if
      // the pinned compressed grid cannot be reached by this browser.
      this.requestAt=now+15000;
      const r=await fetch('/api/realestate/places?lat='+lat.toFixed(6)+'&lon='+lon.toFixed(6)+'&r=500',{signal:stop.signal});
      if(!r.ok)return;
      const data=await r.json();
      if(this.closed||stop.signal.aborted||!Array.isArray(data?.items))return;
      const items:Shop[]=[];
      for(const p of data.items.slice(0,3500)){
        if(p?.floor!==1||typeof p.name!=='string'||!Number.isFinite(p.lat)||!Number.isFinite(p.lon))continue;
        const px=(p.lon-this.center.lon)*this.kx,py=(p.lat-this.center.lat)*110540;
        if(Math.hypot(px-x,py-y)>710)continue;
        items.push({name:p.name.trim(),x:px,y:py,kind:String(p.kind),floor:p.floor,parcel:p.parcel});
      }
      this.shops=items;
      if(data.items.length){this.seenX=x;this.seenY=y;}
      else this.requestAt=now+60000;
      this.next=0;
    }catch{ /* public listing unavailable: keep verified register names */ }
    finally{clearTimeout(timer);this.pending=undefined;}
  }
  update(x:number,y:number,alt:number,now:number,tiles:Iterable<TileRef>,view:Iterable<TileRef>){
    if(this.closed||now<this.next)return;
    this.next=now+650;
    if(alt>115){this.retain(new Set());return;}
    // Start the first grid while the visible building meshes are arriving.
    if(!this.pending && now>=this.requestAt && Math.hypot(x-this.seenX,y-this.seenY)>=190)
      void this.refresh(x,y,now);
    const fronts:Front[]=[];
    const seen=new Set<string>();
    for(const group of [tiles,view])for(const t of group){
      const box=t.box;
      if(box[0]>x+210||box[2]<x-210||box[1]>y+210||box[3]<y-210)continue;
      const a=t.towers;
      if(!a||!t.zup?.parent||!t.appearances||!t.spanRings)continue;
      for(let k=0;k<a.length;k+=9){
        const i=a[k+7],p=t.appearances[i],r=t.spanRings[i];
        if(!p?.business||!r||r.length<3||a[k+2]<p.storey*.99)continue;
        if(Math.abs(a[k]-x)>210||Math.abs(a[k+1]-y)>210)continue;
        const hidden=t.surveyHidden?.has(a[k+6]+':'+a[k+4])??false;
        if(!hidden&&!t.near){
          const index=t.styleGeo[p.style]?.index?.array,j=a[k+4];
          if(!index||(!index[j]&&!index[j+1]&&!index[j+2]))continue;
        }
        const wall=hidden?t.surveyFronts?.get(i):outlineFascia(r,a[k+3],p.storey);
        if(!wall||Math.hypot(wall.x-x,wall.y-y)>165)continue;
        const key=Math.round(wall.x*2)+','+Math.round(wall.y*2);
        if(seen.has(key))continue;
        seen.add(key);
        fronts.push({ring:r,wall,measured:hidden,...p.business});
      }
    }
    const titles=shopTitles(fronts,this.shops);
    const distance=(f:Front)=>Math.hypot(f.wall.x-x,f.wall.y-y);
    const wanted=new Set<string>();
    let made=0;
    for(const f of fronts.filter(f=>titles.has(f)).sort((a,b)=>distance(a)-distance(b)).slice(0,CAP)){
      const {name,kind}=titles.get(f)!;
      const key=JSON.stringify([f.wall,name,kind]);
      wanted.add(key);
      if(this.boards.has(key))continue;
      if(made>=2){this.next=now+110;continue;}
      const mesh=plaque(f,name,kind);
      this.boards.set(key,mesh);
      this.add(this.root,mesh);
      made++;
    }
    this.retain(wanted);
  }
  private retain(wanted:Set<string>){
    const retired=new Set<THREE.Material>();
    for(const [key,m] of this.boards)if(!wanted.has(key)){
      m.userData.sceneDiscarded=true;
      m.material.userData.boardLight=null;
      m.removeFromParent();this.boards.delete(key);
      retired.add(m.material);m.geometry.dispose();m.material.map?.dispose();m.material.dispose();
    }
    if(retired.size)this.forget?.(retired);
  }
  dispose(){this.closed=true;this.pending?.abort();this.cells.dispose();this.shops=[];this.retain(new Set());}
}
