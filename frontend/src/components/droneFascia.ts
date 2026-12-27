import type * as THREE from 'three';

export type Fascia={x:number;y:number;z:number;nx:number;ny:number;width:number;height:number};
export type Shop={name:string;kind:string;x:number;y:number;floor:number;parcel?:string};
export type Front={wall:Fascia;ring:number[][];title?:string;parcel?:string;measured:boolean};

function wall(x:number,y:number,nx:number,ny:number,length:number,base:number,storey:number):Fascia{
  return {x,y,nx,ny,width:Math.min(10,length-.65),height:Math.min(.82,storey*.185),z:base+.879*storey};
}

// Coordinates here, in survey workers and in the register are east/north/up.
export function outlineFascia(ring:number[][],base:number,storey:number){
  let area=0,longest=3.5,best:Fascia|undefined;
  for(let i=0;i<ring.length;i++){
    const [x,y]=ring[i],[a,b]=ring[(i+1)%ring.length];
    area+=x*b-y*a;
    const len=Math.hypot(a-x,b-y);
    if(len<=longest)continue;
    best=wall((x+a)/2,(y+b)/2,(b-y)/len,(x-a)/len,len,base,storey);
    longest=len;
  }
  if(!best||Math.abs(area)<1)return;
  if(area<0){best.nx*=-1;best.ny*=-1;}
  return best;
}

type Interval=[number,number];
function merge(intervals:Interval[]){
  const result:Interval[]=[];
  for(const span of intervals.sort((a,b)=>a[0]-b[0])){
    const tail=result[result.length-1];
    if(tail&&span[0]<=tail[1]+.002)tail[1]=Math.max(tail[1],span[1]);
    else result.push(span);
  }
  return result;
}

/** A roof-band cut turns even a simple vertical wall into a fan of
 * triangles. Cross-section the measured mesh along the lower, centre and
 * upper rail. All three runs must support the board on the same plane. */
export function measuredFascia(g:THREE.BufferGeometry,ground:number,storey:number){
  const p=g.getAttribute('position'),n=g.getAttribute('normal'),index=g.index;
  if(!p||!n)return;
  const levels=[.78,.879,.978].map(v=>ground+storey*v);
  const planes=new Map<string,{nx:number;ny:number;d:number;cuts:Interval[][]}>();
  for(let i=0;i+2<(index?.count??p.count);i+=3){
    const a=index?index.getX(i):i;
    if(Math.abs(n.getZ(a))>.004)continue;
    const ids=[a,index?index.getX(i+1):i+1,index?index.getX(i+2):i+2];
    const z=ids.map(k=>p.getZ(k));
    if(Math.min(...z)>levels[2]||Math.max(...z)<levels[0])continue;
    const angle=Math.round(Math.atan2(n.getY(a),n.getX(a))*2000);
    const nx=Math.cos(angle/2000),ny=Math.sin(angle/2000);
    const d=nx*p.getX(a)+ny*p.getY(a);
    const key=angle+','+Math.round(d*25);
    let plane=planes.get(key);
    if(!plane){plane={nx,ny,d,cuts:[[],[],[]]};planes.set(key,plane);}
    const u=ids.map(k=>-ny*p.getX(k)+nx*p.getY(k));
    for(let row=0;row<3;row++){
      const h=levels[row];
      let lo=Infinity,hi=-Infinity;
      for(let j=0;j<3;j++){
        const l=(j+1)%3;
        if((z[j]<=h)===(z[l]<=h))continue;
        const v=u[j]+(u[l]-u[j])*(h-z[j])/(z[l]-z[j]);
        lo=Math.min(lo,v);hi=Math.max(hi,v);
      }
      if(hi>lo)plane.cuts[row].push([lo,hi]);
    }
  }
  let best:Fascia|undefined,longest=3.5;
  for(const {nx,ny,d,cuts} of planes.values()){
    let spans=merge(cuts[0]);
    for(const row of cuts.slice(1)){
      const next:Interval[]=[],other=merge(row);
      for(const [l,h] of spans)for(const [a,b] of other){
        const low=Math.max(l,a),high=Math.min(h,b);
        if(high-low>longest)next.push([low,high]);
      }
      spans=next;
    }
    for(const [l,r] of spans)if(r-l>longest){
      longest=r-l;
      best=wall(nx*d-ny*(l+r)/2,ny*d+nx*(l+r)/2,nx,ny,longest,ground,storey);
    }
  }
  return best;
}

function contains(x:number,y:number,r:number[][]){
  let hit=false;
  for(let i=0,j=r.length-1;i<r.length;j=i++){
    const a=r[i],b=r[j];
    if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])hit=!hit;
  }
  return hit;
}

// A nearby pin is not sufficient. Ambiguous or missing storeys and
// multiple first-floor tenants never become a single tenant's sign.
export function shopTitles(fronts:Front[],shops:Shop[]){
  const hits=new Map<Front,Map<string,Shop>>();
  const buckets=new Map<string,Front[]>();
  for(const f of fronts){
    const xs=f.ring.map(p=>p[0]),ys=f.ring.map(p=>p[1]);
    for(let x=Math.floor(Math.min(...xs)/32);x<=Math.floor(Math.max(...xs)/32);x++)
      for(let y=Math.floor(Math.min(...ys)/32);y<=Math.floor(Math.max(...ys)/32);y++){
        const key=x+','+y;
        if(!buckets.has(key))buckets.set(key,[]);
        buckets.get(key)!.push(f);
      }
  }
  for(const shop of shops){
    if(shop.floor!==1||shop.name.length>26||/[\u0000-\u001f]/.test(shop.name))continue;
    const near=buckets.get(Math.floor(shop.x/32)+','+Math.floor(shop.y/32));
    const matches=near?.filter(f=>contains(shop.x,shop.y,f.ring));
    if(matches?.length!==1)continue;
    const f=matches[0];
    if(shop.parcel&&f.parcel&&f.parcel!==shop.parcel)continue;
    if(!hits.has(f))hits.set(f,new Map());
    hits.get(f)!.set(shop.name,shop);
  }
  const titles=new Map<Front,{name:string;kind:string}>();
  for(const f of fronts){
    const shops=hits.get(f);
    if(shops?.size===1&&!shops.has(''))titles.set(f,shops.values().next().value!);
    else if(f.title)titles.set(f,{name:f.title,kind:'building'});
  }
  return titles;
}
