import type * as THREE from 'three';

export type Fascia={x:number;y:number;z:number;nx:number;ny:number;width:number;height:number;run?:number;sides?:Fascia[]};
export type Shop={name:string;kind:string;x:number;y:number;floor:number;parcel?:string};
export type Front={wall:Fascia;ring:number[][];title?:string;parcel?:string;measured:boolean};

function wall(x:number,y:number,nx:number,ny:number,length:number,base:number,storey:number):Fascia{
  return {x,y,nx,ny,run:length-.65,width:Math.min(10,length-.65),height:Math.min(.96,storey*.21),z:base+.871*storey};
}

// A long blank side or rear wall is not necessarily the shop front.
// Keep the best supported span in each distinct direction for street views.
function elevations(spans:Fascia[]){
  const selected:Fascia[]=[];
  spans.sort((a,b)=>(b.run??b.width)-(a.run??a.width));
  for(const f of spans){
    if(selected.some(s=>f.nx*s.nx+f.ny*s.ny>.64))continue;
    selected.push(f);
    if(selected.length===4)break;
  }
  const first=selected.shift();
  if(first&&selected.length)first.sides=selected;
  return first;
}

// Coordinates here, in survey workers and in the register are east/north/up.
export function outlineFascia(ring:number[][],base:number,storey:number){
  let area=0;const candidates:Fascia[]=[];
  for(let i=0;i<ring.length;i++){
    const [x,y]=ring[i],[a,b]=ring[(i+1)%ring.length];
    area+=x*b-y*a;
    const len=Math.hypot(a-x,b-y);
    if(len<3.1)continue;
    candidates.push(wall((x+a)/2,(y+b)/2,(b-y)/len,(x-a)/len,len,base,storey));
  }
  if(Math.abs(area)<1)return;
  if(area<0)for(const f of candidates){f.nx*=-1;f.ny*=-1;}
  return elevations(candidates);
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
  const levels=[.765,.871,.977].map(v=>ground+storey*v);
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
  const candidates:Fascia[]=[],longest=3.6;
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
      candidates.push(wall(nx*d-ny*(l+r)/2,ny*d+nx*(l+r)/2,nx,ny,r-l,ground,storey));
    }
  }
  return elevations(candidates);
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
function matchShops(fronts:Front[],shops:Shop[]){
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
  return hits;
}

export function shopTitles(fronts:Front[],shops:Shop[]){
  const hits=matchShops(fronts,shops);
  const titles=new Map<Front,{name:string;kind:string}>();
  for(const f of fronts){
    const shops=hits.get(f);
    if(shops?.size===1&&!shops.has(''))titles.set(f,shops.values().next().value!);
    else if(f.title)titles.set(f,{name:f.title,kind:'building'});
  }
  return titles;
}

/** One listing per supported bay. Shop data is an address-level observation,
 * not a survey of a specific door. Never guess tenants across buildings. */
export function shopBoards(fronts:Front[],shops:Shop[],scale:number){
  const hits=matchShops(fronts,shops);
  const out:{wall:Fascia;name:string;kind:string}[]=[];
  for(const front of fronts){
    const matched=hits.get(front);
    const tenants=matched?[...matched.values()].filter(s=>s.name.trim().length>0):[];
    const labels=tenants.length?tenants:front.title?[{name:front.title,kind:'building'}]:[];
    if(!labels.length)continue;
    const sides=[front.wall,...front.wall.sides??[]];
    let cursor=0;
    for(const f of sides.slice(0,scale===1?4:scale===2?2:1)){
      const run=Math.min(f.run??f.width,32);
      const slots=Math.min(labels.length,Math.max(1,Math.floor(run/3.85)),scale===1?6:scale===2?3:1);
      const pitch=Math.min(run/slots,9);
      for(let i=0;i<slots;i++){
        const {name,kind}=labels[cursor++%labels.length];
        const shift=(i-(slots-1)/2)*pitch;
        const {x,y,nx,ny,z,height}=f;
        out.push({name,kind,wall:{x:x-shift*ny,y:y+shift*nx,nx,ny,z,height,width:pitch-.12}});
      }
    }
  }
  return out;
}
