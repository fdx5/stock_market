// National register served by the same public endpoint as walk mode.
// A rounded 0.02 degree cell + the departure square fits in 2.6 km in Korea.
// Tiles share requests. Never wait on this supplementary layer to draw roads.
export type RegisteredCrosswalk = {
  at: [number, number]; width: number; length: number; lanes: number; signals: boolean;
};
type Register = {lat:number; lon:number; rows:RegisteredCrosswalk[]; until:number; done:Promise<void>};
const cache = new Map<string, Register>();
const kx = (lat:number) => 111320*Math.cos(lat*Math.PI/180);

export function warmCrosswalks(lat:number, lon:number) {
  const la=Math.round(lat*50)/50, lo=Math.round(lon*50)/50;
  const id=la+','+lo, old=cache.get(id);
  if (old && old.until>performance.now()) {
    cache.delete(id);cache.set(id, old);
    return old;
  }
  const cell:Register={lat:la,lon:lo,rows:[],until:Infinity,done:Promise.resolve()};
  cache.set(id,cell);
  if(cache.size>10) cache.delete(cache.keys().next().value!);
  cell.done=(async()=>{
    try {
      const r=await fetch('/api/realestate/crosswalks?lat='+la.toFixed(4)+'&lon='+lo.toFixed(4)+'&r=2600',
        {signal:AbortSignal.timeout(4200)});
      if (!r.ok) return;
      const body=await r.json();
      if (body?.status!=='available' || !Array.isArray(body.items)) return;
      cell.rows=body.items.filter((row:RegisteredCrosswalk)=>Array.isArray(row?.at)
        && Number.isFinite(row.at[0]) && Number.isFinite(row.at[1]));
      cell.until=performance.now()+3600000;
    } catch { /* Preserve mapped crossings when offline or while the register loads. */ }
    finally { if(cell.until===Infinity) cell.until=performance.now()+30000; }
  })();
  return cell;
}

// Reproject from the register centre, not the tile's rounded OSM origin.
// Half-open ownership is identical to the geometry clipper's convention.
export function localCrosswalks(cell:Register, lat:number, lon:number, box:readonly number[]) {
  const sx=kx(lat), ratio=sx/kx(cell.lat), dx=(cell.lon-lon)*sx, dy=(cell.lat-lat)*110540;
  const out:RegisteredCrosswalk[]=[];
  for (const r of cell.rows) {
    const x=dx+r.at[0]*ratio, y=dy+r.at[1];
    if(x>=box[0] && y>=box[1] && x<box[2] && y<box[3]) out.push({...r,at:[x,y]});
  }
  return out;
}

type Road = {line:number[][];width:number;lanes?:number|null;kind?:number[]};
type Segment<R> = {road:R; k:number; ax:number; ay:number; ux:number; uy:number; len:number};
// Self-contained for the streamed road worker. A point alone doesn't give
// orientation. Discard ambiguous junctions, mismatched spans, and non-grade
// segments. The pedestrian signal flag does not imply vehicle stop lines.
export function crossingMatcher<R extends Road>(roads:R[], eligible:(road:R)=>boolean) {
  const grid=new Map<number,Segment<R>[]>();
  const key=(x:number,y:number)=>x*100000+y;
  for (const road of roads) {
    if(road.width<5 || !eligible(road)) continue;
    for(let k=1;k<road.line.length;k++) {
      if(road.kind && (road.kind[k]!==0 || road.kind[k-1]!==0)) continue;
      const [ax,ay]=road.line[k-1],[bx,by]=road.line[k];
      const len=Math.hypot(bx-ax,by-ay);
      if(!Number.isFinite(len)||len<.01||len>3000)continue;
      const seg={road,k,ax,ay,ux:(bx-ax)/len,uy:(by-ay)/len,len};
      const pad=Math.min(7,road.width*.5);
      for(let i=Math.floor((Math.min(ax,bx)-pad)/32);i<=Math.floor((Math.max(ax,bx)+pad)/32);i++)
        for(let j=Math.floor((Math.min(ay,by)-pad)/32);j<=Math.floor((Math.max(ay,by)+pad)/32);j++) {
          const id=key(i,j);
          let cell=grid.get(id);
          if (!cell) grid.set(id,cell=[]);
          cell.push(seg);
        }
    }
  }
  return (row:RegisteredCrosswalk)=>{
    const [x,y]=row.at;
    if(!Number.isFinite(row.width) || row.width<1.5 || row.width>12) return null;
    if(!Number.isFinite(row.length) || row.length<3 || row.length>65) return null;
    let best:(Segment<R>&{t:number;cx:number;cy:number;score:number})|null=null;
    let competing=Infinity;
    for (const s of grid.get(key(Math.floor(x/32),Math.floor(y/32)))??[]) {
      const r=s.road, diff=Math.abs(row.length-r.width);
      if(diff>Math.max(3.5,r.width*.48))continue;
      if(row.lanes>0 && r.lanes && Math.abs(row.lanes-r.lanes)>Math.max(1,r.lanes*.5))continue;
      const along=(x-s.ax)*s.ux+(y-s.ay)*s.uy;
      if(along<-.4 || along>s.len+.4)continue;
      const t=Math.min(1,Math.max(0,along/s.len));
      const cx=s.ax+t*s.len*s.ux,cy=s.ay+t*s.len*s.uy,d=Math.hypot(x-cx,y-cy);
      if(d>Math.min(7,r.width*.5))continue;
      const score=d+.29*diff;
      const skew=best && Math.abs(best.ux*s.uy-best.uy*s.ux)>.5;
      if(!best || score<best.score) {
        if(best && skew) competing=Math.min(competing,best.score);
        best={...s,t,cx,cy,score};
      } else if(skew) competing=Math.min(competing,score);
    }
    return best && competing-best.score>1.6 ? best : null;
  };
}
