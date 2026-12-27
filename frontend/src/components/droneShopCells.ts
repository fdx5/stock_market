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

/** Source https://www.data.go.kr/data/15083033/fileData.do (SEMAS).
 * One quarterly grid for the flight. Keep at most four neighbouring cells.
 * Positions stay relative to the same survey origin as the visible walls. */
export class DroneShopCells{
  private keys?:Set<string>;
  private cache=new Map<string,Shop[]>();
  private closed=false;
  constructor(private center:{lat:number;lon:number},private kx:number){}
  async load(x:number,y:number,signal:AbortSignal){
    if(!this.keys){
      const list=await download('manifest.json',signal);
      if(this.closed||signal.aborted||!Array.isArray(list))return [];
      this.keys=new Set(list);
    }
    const lat=this.center.lat+y/110540,lon=this.center.lon+x/this.kx;
    const wanted=new Set<string>();
    for(const a of [-420,420])for(const b of [-420,420]){
      const key=Math.floor((lat+a/110540)*20)+'_'+Math.floor((lon+b/this.kx)*20);
      if(this.keys.has(key))wanted.add(key);
    }
    for(const key of this.cache.keys())if(!wanted.has(key))this.cache.delete(key);
    // At most four cells. Commit the window together, even on a failed
    // request or a cancelled flight with sibling downloads still pending.
    const added=await Promise.all([...wanted].filter(key=>!this.cache.has(key)).map(async key=>{
      const rows:Row[]=await download(key+'.json.gz',signal);
      if(this.closed||signal.aborted)return null;
      const [i,j]=key.split('_').map(Number);
      const data:Shop[]=[];
      for(const [dx,dy,parcel,type,name] of rows){
        if(!Number.isInteger(dx)||!Number.isInteger(dy)||dx<0||dy<0||dx>=50000||dy>=50000||
          typeof name!=='string'||!/^\d{19}$/.test(parcel))continue;
        data.push({name,parcel,floor:1,kind:CATEGORY[type]??'other',
          x:((j*50000+dx)/1e6-this.center.lon)*this.kx,y:((i*50000+dy)/1e6-this.center.lat)*110540});
      }
      return {key,data};
    }));
    if(this.closed||signal.aborted)return [];
    for(const cell of added)if(cell)this.cache.set(cell.key,cell.data);
    const near:Shop[]=[];
    for(const items of this.cache.values())for(const item of items)
      if(Math.abs(item.x-x)<420&&Math.abs(item.y-y)<420)near.push(item);
    return near;
  }
  dispose(){this.closed=true;this.cache.clear();this.keys=undefined;}
}
