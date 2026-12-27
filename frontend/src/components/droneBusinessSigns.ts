import {profile,triangles} from './droneCornice';
import {DroneShopCells,type Window as ShopWindow} from './droneShopCells';
import * as THREE from 'three';
import {outlineFascia,shopBoards,type Fascia,type Front,type Shop} from './droneFascia';
import type {BuildingAppearance} from './buildingAppearance';

type TileRef={
  box:readonly number[];towers:Float32Array|null;spanRings?:number[][][];appearances?:(BuildingAppearance|undefined)[];
  surveyHidden?:Set<string>;surveyFronts?:Map<number,Fascia>;
  styleGeo:Partial<Record<string,THREE.BufferGeometry>>;near?:unknown;zup:THREE.Group|null;
};
type Entry={wall:Fascia;name:string;kind:string};
const TONES=[[1,.68,.31],[1,.18,.055],[.075,1,.66],[.1,.54,1]];
type Light={centre:number[];face:number[];d2?:number};
type Batch=THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
type Page={box:readonly number[];sources:TileRef[];stamp:string;scale:number;score:number;
  jobs?:Generator<void,Batch[],void>;staging:Batch[];live:Batch[];pending:boolean;signature:string;stagedSignature?:string};
const dist=(b:readonly number[],x:number,y:number)=>Math.hypot(Math.max(b[0]-x,0,x-b[2]),Math.max(b[1]-y,0,y-b[3]));
const colours:Record<string,string>={food:'#783325',bank:'#174b74',pharmacy:'#166042',clinic:'#205770',cafe:'#413027',store:'#23453e',academy:'#483762'};

export function boardMaterial(tex:THREE.Texture){
  tex.colorSpace=THREE.SRGBColorSpace;
  const mat=new THREE.MeshStandardMaterial({map:tex,roughness:.36,metalness:.21,vertexColors:true});
  mat.userData.registeredBoard=true;
  return mat;
}

function paint(ctx:CanvasRenderingContext2D,name:string,kind:string){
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
}

// Keep each uploaded sheet small. This is a packing size, not a display limit.
// Every sheet has its own material and can be culled with its actual 3D bounds.
function* makeSheets(entries:Entry[],scale:number,staging:Batch[]):Generator<void,Batch[],void>{
  const perSheet=scale===1?12:48;
  for(let offset=0;offset<entries.length;){
    // Different walls of a shop share one painted cell. Bound both GPU
    // upload size and the number of vertices in each indexed batch.
    const cells=new Map<string,number>(),slots:number[]=[];
    for(let i=offset;i<entries.length&&slots.length<perSheet*4;i++){
      const {name,kind}=entries[i],key=kind+'\0'+name;
      if(!cells.has(key)){
        if(cells.size>=perSheet)break;
        cells.set(key,cells.size);
      }
      slots.push(cells.get(key)!);
    }
    const n=slots.length,cols=Math.min(cells.size,scale===1?2:4),rows=Math.ceil(cells.size/cols);
    const painted=new Set<number>();
    const canvas=document.createElement('canvas');
    const cw=512/scale+8,ch=80/scale+8;
    canvas.width=cols*cw;canvas.height=rows*ch;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#20252b';ctx.fillRect(0,0,canvas.width,canvas.height);
    const verts=n*profile.length;
    const pos=new Float32Array(verts*3),nor=new Float32Array(verts*3),uv=new Float32Array(verts*2);
    const color=new Float32Array(verts*3),idx=new Uint16Array(n*triangles.length);
    const lights:Light[]=[];
    for(let j=0;j<n;j++){
      const {wall:w,name,kind}=entries[offset+j];
      const slot=slots[j],u=slot%cols*cw+4,v=Math.floor(slot/cols)*ch+4;
      if(!painted.has(slot)){
        ctx.save();ctx.translate(u,v);ctx.scale(1/scale,1/scale);paint(ctx,name,kind);ctx.restore();
        painted.add(slot);
      }
      const width=Math.min(w.width,w.height*Math.max(5.8,Math.min(10.8,name.length*1.07+1.75)));
      const light=kind==='building'?0:kind==='food'||kind==='cafe'?1:kind==='store'||kind==='pharmacy'?2:3;
      lights.push({centre:[w.x,w.z,-w.y,width*.5],face:[w.nx,-w.ny,w.height*.5,light]});
      const base=j*profile.length;
      for(let k=0;k<profile.length;k++){
        const [x,y,z,a,b,c,front]=profile[k],i=base+k;
        const norm=1/Math.hypot(a/width,b/w.height,c);
        pos[3*i]=w.x-w.ny*x*width+w.nx*(z+.014);
        pos[3*i+1]=w.z+y*w.height;
        pos[3*i+2]=-w.y-w.nx*x*width-w.ny*(z+.014);
        nor[3*i]=(-w.ny*a/width+w.nx*c)*norm;
        nor[3*i+1]=b/w.height*norm;
        nor[3*i+2]=(-w.nx*a/width-w.ny*c)*norm;
        // Fold the metal returns onto a solid gutter texel.
        uv[2*i]=(u+(front?(x+.5)*512/scale:-2))/canvas.width;
        uv[2*i+1]=1-(v+(front?(.455-y)/.923*80/scale:-2))/canvas.height;
        const rgb=TONES[light];
        for(let ch=0;ch<3;ch++)color[3*i+ch]=front ? .75+.25*rgb[ch]:.5;
      }
      for(let k=0;k<triangles.length;k++)idx[j*triangles.length+k]=base+triangles[k];
      if((j&3)===3)yield;
    }
    const mat=boardMaterial(new THREE.CanvasTexture(canvas));
    mat.userData.sheet=[cols,rows,cw/(cw-8),ch/(ch-8)];
    mat.userData.boardLights=lights;
    const geo=new THREE.BufferGeometry();
    for(const [name,attr,size] of [['position',pos,3],['normal',nor,3],['color',color,3],['uv',uv,2]] as const)
      geo.setAttribute(name,new THREE.BufferAttribute(attr,size));
    geo.setIndex(new THREE.BufferAttribute(idx,1));geo.computeBoundingSphere();
    const mesh=new THREE.Mesh(geo,mat);
    mesh.name='commercial fascia sheet';mesh.receiveShadow=true;mesh.matrixAutoUpdate=false;
    mesh.userData.prepareOnly=true;staging.push(mesh);offset+=n;
    yield;
  }
  return staging;
}

function collect(tiles:TileRef[]){
  const fronts:Front[]=[];
  const seen=new Set<string>();
  for(const t of tiles){
    const a=t.towers;
    if(!a||!t.appearances||!t.spanRings)continue;
    for(let k=0;k<a.length;k+=9){
      const i=a[k+7],p=t.appearances[i],r=t.spanRings[i];
      if(!p?.business||!r||r.length<3||a[k+2]<p.storey*.99)continue;
      const hidden=t.surveyHidden?.has(a[k+6]+':'+a[k+4])??false;
      if(!hidden&&!t.near){
        const index=t.styleGeo[p.style]?.index?.array,j=a[k+4];
        if(!index||(!index[j]&&!index[j+1]&&!index[j+2]))continue;
      }
      const wall=hidden?t.surveyFronts?.get(i):outlineFascia(r,a[k+3],p.storey);
      if(!wall)continue;
      const key=Math.round(wall.x*2)+','+Math.round(wall.y*2);
      if(seen.has(key))continue;
      seen.add(key);
      fronts.push({ring:r,wall,measured:hidden,...p.business});
    }
  }
  return fronts;
}

// Match every resident building tile. Time-slice CPU work, then swap a
// complete sheet set only when its replacement's native buffers are ready.
export class DroneBusinessSigns{
  private pages=new Map<string,Page>();
  private queue:Page[]=[];
  private staging=new Set<Page>();
  private fallbackVersion=0;
  private radius=0;
  private requestX=0;
  private requestY=0;
  private shops:Shop[]=[];
  private pending?:AbortController;
  private requestAt=-Infinity;
  private seenX=Infinity;
  private seenY=Infinity;
  private closed=false;
  private kx:number;
  private cells:DroneShopCells;
  constructor(private center:{lat:number;lon:number},private root:THREE.Group,
    private add:(parent:THREE.Object3D,o:THREE.Object3D)=>void,
    private ready:(o:THREE.Object3D)=>boolean,
    private forget?: (m:Set<THREE.Material>)=>void){
    this.kx=111320*Math.cos(center.lat*Math.PI/180);
    this.cells=new DroneShopCells(center,this.kx);
  }
  private async refresh(x:number,y:number,now:number,windows:ShopWindow[]){
    const lat=this.center.lat+y/110540,lon=this.center.lon+x/this.kx;
    const stop=this.pending=new AbortController();
    const timer=setTimeout(()=>stop.abort(),18000);
    this.requestAt=now+900;this.requestX=x;this.requestY=y;
    try{
      const cells=await this.cells.load(x,y,stop.signal,windows).catch(()=>null);
      if(this.closed||stop.signal.aborted)return;
      if(cells!==null){
        if(this.shops.length){this.shops=[];this.fallbackVersion++;}
        this.seenX=x;this.seenY=y;this.radius=windows[0].radius;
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
      this.shops=items;this.fallbackVersion++;
      // A partial fetch is never a completed viewport. Retry missing cells
      // while stationary too, retaining successful siblings.
    }catch{ /* public listing unavailable: keep verified register names */ }
    finally{clearTimeout(timer);this.pending=undefined;}
  }
  update(x:number,y:number,now:number,tiles:Iterable<TileRef>,view:Iterable<TileRef>,
      reach:number,ax:number,ay:number,lx:number,ly:number,look?:[number,number]){
    if(this.closed)return;
    const radius=reach+550;
    if(this.pending&&Math.hypot(x-this.requestX,y-this.requestY)>reach){
      this.pending.abort();this.requestAt=now;
    }
    if(!this.pending&&now>=this.requestAt&&
       (Math.hypot(x-this.seenX,y-this.seenY)>135||radius>this.radius+90||this.cells.count===0)){
      void this.refresh(x,y,now,[{x,y,radius},{x:ax,y:ay,radius},{x:lx,y:ly,radius}]);
    }
    const groups=new Map<string,TileRef[]>();
    for(const source of [tiles,view])for(const t of source){
      if(!t.towers||!t.zup?.parent||!t.appearances||!t.spanRings)continue;
      const b=t.box;
      const d=Math.min(dist(b,x,y),dist(b,ax,ay),dist(b,lx,ly));
      if(d>Math.min(930,reach+245))continue;
      const key=b[0]+':'+b[1];
      let refs=groups.get(key);
      if(!refs)groups.set(key,refs=[]);
      refs.push(t);
    }
    for(const [key,p] of this.pages)if(!groups.has(key)){
      this.cancel(p);this.release(p.live);this.pages.delete(key);
    }
    this.queue.length=0;
    for(const [key,refs] of groups){
      const box=refs[0].box;
      let p=this.pages.get(key);
      if(!p){
        p={box,sources:[],stamp:'',scale:0,score:0,staging:[],live:[],pending:false,signature:''};
        this.pages.set(key,p);
      }
      const d=dist(box,x,y);
      const behind=look&&((box[0]+box[2])*.5-x)*look[0]+((box[1]+box[3])*.5-y)*look[1]<0;
      p.score=Math.min(d+(behind&&d>100?reach*.47:0),dist(box,ax,ay)+320,dist(box,lx,ly)+235);
      const scale=d<(p.scale===1?128:86)?1:d<(p.scale===2?540:470)?2:4;
      const stamp=this.cells.revision+':'+this.fallbackVersion+':'+scale+':'+refs.map(t=>
        (t.surveyHidden?.size??0)+','+(t.surveyFronts?.size??0)+','+(t.towers?.length??0)).join('/');
      if(stamp!==p.stamp||refs.length!==p.sources.length||refs.some((t,i)=>t!==p!.sources[i])){
        this.cancel(p);p.stamp=stamp;p.sources=refs;p.scale=scale;p.pending=true;
      }
      if(p.pending)this.queue.push(p);
    }
    this.queue.sort((a,b)=>b.score-a.score);
  }
  private prepare(page:Page){
    const fronts=collect(page.sources);
    let [x0,y0,x1,y1]=page.box;
    for(const f of fronts)for(const [x,y] of f.ring){
      x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
    }
    const shops=this.cells.query(x0,y0,x1,y1);
    if(this.shops.length)shops.push(...this.shops.filter(s=>s.x>=x0&&s.x<=x1&&s.y>=y0&&s.y<=y1));
    const entries:Entry[]=shopBoards(fronts,shops,page.scale);
    const signature=page.scale+JSON.stringify(entries);
    if(signature===page.signature){page.pending=false;return;}
    page.stagedSignature=signature;
    page.jobs=makeSheets(entries,page.scale,page.staging);
  }
  tick(){
    if(this.closed)return;
    for(const p of this.staging){
      if(!p.staging.every(m=>m.parent&&this.ready(m)))continue;
      this.release(p.live);
      for(const m of p.staging){
        m.userData.prepareOnly=false;
        m.material.userData.panelBox=p.box;
        m.material.userData.activePanel=true;
        m.visible=true;
      }
      p.live=p.staging;p.staging=[];p.signature=p.stagedSignature!;
      this.staging.delete(p);
    }
    const stop=performance.now()+1.1;
    while(this.queue.length){
      const p=this.queue[this.queue.length-1];
      if(!p.jobs)this.prepare(p);
      if(p.jobs){
        const size=p.staging.length;
        const done=p.jobs.next().done;
        if(p.staging.length>size)this.add(this.root,p.staging[size]);
        if(done){p.pending=false;p.jobs=undefined;this.staging.add(p);}
      }
      if(!p.pending)this.queue.pop();
      if(performance.now()>=stop)break;
    }
  }
  stats(){
    let boards=0,sheets=0,bytes=0;
    for(const p of this.pages.values())for(const b of p.live){
      boards+=b.material.userData.boardLights.length;sheets++;
      const img=b.material.map!.image as {width:number;height:number};bytes+=img.width*img.height*4;
    }
    return {records:this.cells.count,tiles:this.pages.size,queued:this.queue.length,waiting:this.staging.size,boards,sheets,bytes};
  }
  private cancel(p:Page){
    this.staging.delete(p);p.jobs=undefined;this.release(p.staging);p.staging=[];
  }
  private release(meshes:Batch[]){
    if(!meshes.length)return;
    const retired=new Set<THREE.Material>();
    for(const m of meshes){
      m.userData.sceneDiscarded=true;
      m.material.userData.activePanel=false;
      m.removeFromParent();retired.add(m.material);
      m.geometry.dispose();m.material.map?.dispose();m.material.dispose();
    }
    this.forget?.(retired);
  }
  dispose(){
    this.closed=true;this.pending?.abort();this.cells.dispose();this.shops=[];
    for(const p of this.pages.values()){this.cancel(p);this.release(p.live);}
    this.queue.length=0;this.pages.clear();
  }
}
