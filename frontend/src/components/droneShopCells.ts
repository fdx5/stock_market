import {cdn} from '../staticCdn';
import type {Shop} from './droneFascia';

const ROOT='/3d/drone/shops-20260930/';
const CATEGORY:Record<string,string>={c:'cafe',p:'pharmacy',f:'food',s:'store',o:'other'};
type Row=[number,number,string,string,string];

async function download(name:string,signal:AbortSignal){
  const r=await fetch(cdn(ROOT+name),{signal,credentials:'omit'});
  if(!r.ok)throw Error('Shop grid '+r.status);
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(bytes.length>3000000)throw Error('Unexpected shop grid');
  // Some CDNs return a decoded body with Content-Encoding: gzip.
  if(bytes[0]===31 && bytes[1]===139){
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export type Window={x:number;y:number;radius:number};
type Cell={rows:Shop[];bins:Map<number,Shop[]>};
const bin=(x:number,y:number)=>x*100000+y;
const STEP=160;

/** All intersecting .05 degree cells along the same three corridors as
 * DroneWorld. The flight origin and the data grid need not be aligned. */
export function gridKeys(center:{lat:number;lon:number},kx:number,windows:Window[]){
  const keys=new Set<string>();
  for(const {x,y,radius:r} of windows){
    const left=Math.floor((center.lon+(x-r)/kx)*20),right=Math.floor((center.lon+(x+r)/kx)*20);
    const bottom=Math.floor((center.lat+(y-r)/110540)*20),top=Math.floor((center.lat+(y+r)/110540)*20);
    for(let i=bottom;i<=top;i++)for(let j=left;j<=right;j++)keys.add(i+'_'+j);
  }
  return keys;
}

/** Source https://www.data.go.kr/data/15083033/fileData.do (SEMAS).
 * Index each downloaded cell once. Match each tile against local bins, never
 * scan all the city's business records from a rendering tick. */
export class DroneShopCells{
  private keys?:Set<string>;
  private cache=new Map<string,Cell>();
  private closed=false;
  revision=0;
  constructor(private center:{lat:number;lon:number},private kx:number){}
  get count(){let n=0;for(const c of this.cache.values())n+=c.rows.length;return n;}
  query(x0:number,y0:number,x1:number,y1:number){
    const items:Shop[]=[];
    for(const c of this.cache.values()){
      for(let i=Math.floor(x0/STEP);i<=Math.floor(x1/STEP);i++)
        for(let j=Math.floor(y0/STEP);j<=Math.floor(y1/STEP);j++){
          const group=c.bins.get(bin(i,j));
          if(group)for(const p of group)if(p.x>=x0&&p.x<=x1&&p.y>=y0&&p.y<=y1)items.push(p);
        }
    }
    return items;
  }
  async load(x:number,y:number,signal:AbortSignal,windows:Window[]=[{x,y,radius:420}]){
    if(!this.keys){
      const list=await download('manifest.json',signal);
      if(this.closed||signal.aborted)return [];
      if(!Array.isArray(list))throw Error('Invalid shop list');
      this.keys=new Set(list);
    }
    const wanted=gridKeys(this.center,this.kx,windows);
    const missing=[...wanted].filter(k=>this.keys!.has(k)&&!this.cache.has(k));
    const results=await Promise.allSettled(missing.map(async key=>{
      const rows:Row[]=await download(key+'.json.gz',signal);
      const [i,j]=key.split('_').map(Number);
      const cell:Cell={rows:[],bins:new Map()};
      for(let n=0;n<rows.length;n++){
        if(n && n%1200===0)await new Promise<void>(resolve=>setTimeout(resolve,0));
        if(this.closed||signal.aborted)return;
        const [dx,dy,parcel,type,name]=rows[n];
        if(!Number.isInteger(dx)||!Number.isInteger(dy)||dx<0||dy<0||dx>=50000||dy>=50000||
          typeof name!=='string'||!/^\d{19}$/.test(parcel))continue;
        const p:Shop={name,parcel,floor:1,kind:CATEGORY[type]??'other',
          x:((j*50000+dx)/1e6-this.center.lon)*this.kx,y:((i*50000+dy)/1e6-this.center.lat)*110540};
        const id=bin(Math.floor(p.x/STEP),Math.floor(p.y/STEP));
        let group=cell.bins.get(id);
        if(!group)cell.bins.set(id,group=[]);
        group.push(p);cell.rows.push(p);
      }
      if(!this.closed&&!signal.aborted){this.cache.set(key,cell);this.revision++;}
    }));
    if(this.closed||signal.aborted)return [];
    for(const key of this.cache.keys())if(!wanted.has(key)){this.cache.delete(key);this.revision++;}
    if(results.some(r=>r.status==='rejected'))throw Error('Incomplete shop coverage');
    return this.query(x-420,y-420,x+420,y+420);
  }
  dispose(){this.closed=true;this.cache.clear();this.keys=undefined;}
}
