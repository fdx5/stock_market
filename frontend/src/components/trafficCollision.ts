export interface VehicleBody { x: number; y: number; z?:number; hx: number; hy: number; length: number; width: number }
interface TravelState { conn: object; road: number; forward: boolean; lane: number; s: number; u: number; inConn: boolean }
interface Pose { x: number; y: number; hx: number; hy: number }
/** Exact integer-sample collision for a proven straight lane section. Intersect
 * the same four SAT intervals, then confirm the candidate with the original
 * pose calculation. Turns, grade crossings and moving manual vehicles bypass it. */
export function straightVehicleHit(c:VehicleBody,o:VehicleBody,reach:number,poseAt:(d:number)=>Pose){
 const aa=c.hx*c.hx+c.hy*c.hy,bb=o.hx*o.hx+o.hy*o.hy;
 if(!Number.isFinite(aa+bb+reach)||aa===0||bb===0)return null;
 const dx=o.x-c.x,dy=o.y-c.y,dot=Math.abs(c.hx*o.hx+c.hy*o.hy),cross=Math.abs(c.hy*o.hx-c.hx*o.hy);
 const la=c.length/2,wa=c.width/2,lb=o.length/2,wb=o.width/2;
 let lo=0,hi=Math.floor(reach);
 const clip=(p:number,v:number,r:number)=>{
  // Conservative tolerance leaves every floating-point touching case to SAT.
  r+=1e-7;
  if(v===0)return Math.abs(p)<=r;
  const a=(p-r)/v,b=(p+r)/v;lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));return lo<=hi+1e-7;
 };
 if(!clip(dx*c.hx+dy*c.hy,aa,la*aa+lb*dot+wb*cross)||!clip(dx*c.hy-dy*c.hx,0,wa*aa+lb*cross+wb*dot)
  ||!clip(dx*o.hx+dy*o.hy,c.hx*o.hx+c.hy*o.hy,la*dot+wa*cross+lb*bb)
  ||!clip(dx*o.hy-dy*o.hx,c.hx*o.hy-c.hy*o.hx,la*cross+wa*dot+wb*bb))return Infinity;
 for(let d=Math.max(0,Math.ceil(lo-1e-7));d<=Math.min(Math.floor(reach),Math.floor(hi+1e-7));d++){
  const p=poseAt(d);
  if(vehicleOverlap(p.x,p.y,p.hx,p.hy,c.length,c.width,o))return d===0&&dx*c.hx+dy*c.hy<=0?Infinity:d;
 }
 return Infinity;
}
/** The same insertion-ordered map buckets, reused between simulation frames.
 * The number retained is bounded by the number of vehicles in this network. */
export class VehicleBuckets<K,T> extends Map<K,T[]> {
  private free:T[][]=[];
  constructor(private capacity:number){super();}
  override clear(){for(const list of this.values()){list.length=0;if(this.free.length<this.capacity)this.free.push(list);}super.clear();}
  push(key:K,value:T){let list=this.get(key);if(!list){list=this.free.pop()??[];this.set(key,list);}list.push(value);}
}
/** Exact stationary wheelbase heights. A road-surface revision invalidates the
 * result, so a newly loaded bridge/deck cannot leave cars at their old height. */
export class VehicleHeightCache<T extends TravelState & VehicleBody> {
  /** carry: a moving car's heights carried along its last measured grade for up to 1.5 m (see read) */
  constructor(private carry = false) {}
  private entries = new WeakMap<T, TravelState & VehicleBody & { revision: unknown; heights: [number,number]; base?: { x: number; y: number; hx: number; hy: number; h0: number; h1: number; slope: number } }>();
  read(c:T, revision:unknown, compute:(out:[number,number])=>void) {
    let e=this.entries.get(c);
    if(e && e.revision===revision && e.conn===c.conn && e.road===c.road && e.forward===c.forward && e.lane===c.lane && e.s===c.s && e.u===c.u && e.inConn===c.inConn && e.x===c.x && e.y===c.y && e.hx===c.hx && e.hy===c.hy && e.length===c.length) return e.heights;
    // A moving car on the same stretch: its two wheel heights carried along the grade measured last
    // (both rise by the slope times the distance along the heading) until it has gone 1.5 m, turned
    // or changed lane — measuring the ground under every moving car every frame was the largest
    // share of the street's CPU time. Exact on a steady grade; refreshed before a change of grade shows.
    if(this.carry && e && e.revision===revision && e.road===c.road && e.conn===c.conn && e.forward===c.forward && e.lane===c.lane && e.inConn===c.inConn && e.length===c.length && e.base){
      const dx=c.x-e.base.x,dy=c.y-e.base.y,turn=Math.abs(c.hx*e.base.hy-c.hy*e.base.hx);
      if(dx*dx+dy*dy<2.25&&turn<.04){const along=dx*e.base.hx+dy*e.base.hy,k=along*e.base.slope;e.heights[0]=e.base.h0+k;e.heights[1]=e.base.h1+k;e.s=c.s;e.u=c.u;e.x=c.x;e.y=c.y;e.hx=c.hx;e.hy=c.hy;return e.heights;}
    }
    if(!e){e={conn:c.conn,road:c.road,forward:c.forward,lane:c.lane,s:c.s,u:c.u,inConn:c.inConn,x:c.x,y:c.y,hx:c.hx,hy:c.hy,length:c.length,width:c.width,revision,heights:[0,0]};this.entries.set(c,e);}
    compute(e.heights);
    const base=e.base??={x:0,y:0,hx:0,hy:0,h0:0,h1:0,slope:0};
    base.x=c.x;base.y=c.y;base.hx=c.hx;base.hy=c.hy;
    base.h0=e.heights[0];base.h1=e.heights[1];
    base.slope=(base.h0-base.h1)/Math.max(.1,c.length*.7);
    e.conn=c.conn;e.road=c.road;e.forward=c.forward;e.lane=c.lane;e.s=c.s;e.u=c.u;e.inConn=c.inConn;e.x=c.x;e.y=c.y;e.hx=c.hx;e.hy=c.hy;e.length=c.length;e.revision=revision;
    return e.heights;
  }
}
export interface TrajectoryBounds { minX:number;minY:number;maxX:number;maxY:number;degenerate:boolean }
interface TrajectorySweep extends TrajectoryBounds { values: number[]; filled: number; length: number; width: number }

/** Exact pair results for stationary road traffic. Every input to the path/body
 * test is checked; moving cars and height-dependent crossings bypass this cache. */
export class VehiclePathHitCache<T extends TravelState & VehicleBody>{
 private entries=new WeakMap<T,TravelState & VehicleBody & {pairs:WeakMap<VehicleBody,VehicleBody & {reach:number;result:number}>}>();
 readonly stats={hits:0,misses:0};
 read(c:T,o:VehicleBody,reach:number,compute:()=>number){
  let entry=this.entries.get(c);
  if(!entry||entry.conn!==c.conn||entry.road!==c.road||entry.forward!==c.forward||entry.lane!==c.lane||entry.s!==c.s||entry.u!==c.u||entry.inConn!==c.inConn||entry.x!==c.x||entry.y!==c.y||entry.hx!==c.hx||entry.hy!==c.hy||entry.length!==c.length||entry.width!==c.width){
   entry={conn:c.conn,road:c.road,forward:c.forward,lane:c.lane,s:c.s,u:c.u,inConn:c.inConn,x:c.x,y:c.y,hx:c.hx,hy:c.hy,length:c.length,width:c.width,pairs:new WeakMap()};this.entries.set(c,entry);
  }
  const pair=entry.pairs.get(o);
  if(pair&&pair.reach===reach&&pair.x===o.x&&pair.y===o.y&&pair.z===o.z&&pair.hx===o.hx&&pair.hy===o.hy&&pair.length===o.length&&pair.width===o.width){this.stats.hits++;return pair.result;}
  this.stats.misses++;const result=compute();entry.pairs.set(o,{x:o.x,y:o.y,z:o.z,hx:o.hx,hy:o.hy,length:o.length,width:o.width,reach,result});return result;
 }
}
/** Clamp a movement along its actual lane/turn curve before any other body.
 * Short sweep samples prevent a thin vehicle being crossed between frames;
 * binary refinement stops at the last safe pose instead of allowing penetration. */
export function collisionFreeTravel(distance:number,poseAt:(d:number)=>VehicleBody,others:readonly VehicleBody[],self:VehicleBody,heightAt?:(d:number)=>number, separated?:(d:number,o:VehicleBody)=>boolean){
  if(distance<=0)return 0;
  const free=(d:number)=>{
    const p=poseAt(d);
    let z=p.z;
    for(let i=0;i<others.length;i++){
      const o=others[i];
      if(o===self||!vehicleOverlap(p.x,p.y,p.hx,p.hy,p.length+.06,p.width+.06,o))continue;
      // Sample the current DEM/deck once, only if bodies touch in XY.
      if(o.z!==undefined){
        if(separated){
          if(separated(d,o))continue;
          return false;
        }
        if(z===undefined&&heightAt)z=heightAt(d);
        if(z!==undefined&&Math.abs(z-o.z)>3.5)continue;
      }
      return false;
    }
    return true;
  };
  let safe=0;
  for(let d=Math.min(.25,distance);;d=Math.min(distance,d+.25)){
    if(!free(d)){
      let lo=safe,hi=d;
      for(let i=0;i<8;i++){const mid=(lo+hi)/2;if(free(mid))lo=mid;else hi=mid;}
      return lo;
    }
    safe=d;if(d>=distance)return distance;
  }
}
/** Exact trajectory samples reused across candidate bodies; no time-step reduction. */
export class VehicleTrajectoryCache<T extends TravelState> {
  private entries = new WeakMap<T, TravelState & { values: number[]; sweep?: TrajectorySweep; bound?:{reach:number;length:number;width:number;box:TrajectoryBounds} }>();
  /** Validate once for a whole synchronous sweep, rather than at each metre. */
  samples(c: T): number[] {
    return this.entry(c).values;
  }
  private entry(c: T) {
    let cached = this.entries.get(c);
    if (!cached) {
      cached = { conn: c.conn, road: c.road, forward: c.forward, lane: c.lane, s: c.s, u: c.u, inConn: c.inConn, values: [] };
      this.entries.set(c, cached);
    } else if (cached.conn !== c.conn || cached.road !== c.road || cached.forward !== c.forward || cached.lane !== c.lane || cached.s !== c.s || cached.u !== c.u || cached.inConn !== c.inConn) {
      cached.conn = c.conn; cached.road = c.road; cached.forward = c.forward; cached.lane = c.lane;
      cached.s = c.s; cached.u = c.u; cached.inConn = c.inConn; cached.values.length = 0;
      cached.sweep = undefined;
      cached.bound = undefined;
    }
    return cached;
  }
  bounds(c:T,reach:number,length:number,width:number,compute:()=>TrajectoryBounds){
    const entry=this.entry(c),b=entry.bound;
    if(b&&b.reach>=reach&&b.length===length&&b.width===width)return b.box;
    const box=compute();entry.bound={reach,length,width,box};return box;
  }
  /** Bounds enclose every exact metre sample, including rotated bodies on curves.
   * Rejection only skips bodies that cannot meet any of those samples. */
  sweep(c: T, reach: number, pose: Pose, compute: (c: T, d: number) => void, length: number, width: number): TrajectorySweep {
    const entry = this.entry(c);
    let sweep = entry.sweep;
    if (!sweep || sweep.length !== length || sweep.width !== width) {
      sweep = entry.sweep = { values: entry.values, filled: 0, length, width, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, degenerate: false };
    }
    for (let d = sweep.filled; d <= reach; d++) {
      this.read(c, d, pose, compute, entry.values);
      const rx = (Math.abs(pose.hx) * length + Math.abs(pose.hy) * width) / 2;
      const ry = (Math.abs(pose.hy) * length + Math.abs(pose.hx) * width) / 2;
      if ((pose.hx === 0 && pose.hy === 0) || !Number.isFinite(rx + ry + pose.x + pose.y)) sweep.degenerate = true;
      sweep.minX = Math.min(sweep.minX, pose.x - rx); sweep.maxX = Math.max(sweep.maxX, pose.x + rx);
      sweep.minY = Math.min(sweep.minY, pose.y - ry); sweep.maxY = Math.max(sweep.maxY, pose.y + ry);
      sweep.filled = d + 1;
    }
    return sweep;
  }
  read(c: T, d: number, pose: Pose, compute: (c: T, d: number) => void, values = this.samples(c)) {
    const at = d * 4;
    if (values[at] === undefined) {
      compute(c, d);
      values[at] = pose.x; values[at + 1] = pose.y; values[at + 2] = pose.hx; values[at + 3] = pose.hy;
    } else {
      pose.x = values[at]; pose.y = values[at + 1]; pose.hx = values[at + 2]; pose.hy = values[at + 3];
    }
  }
}
/** The same four separating axes, reusing their symmetric dot products. */
export function vehicleOverlap(ax: number, ay: number, ahx: number, ahy: number, al: number, aw: number, b: VehicleBody): boolean {
  const dx = b.x - ax, dy = b.y - ay;
  const dot = Math.abs(ahx * b.hx + ahy * b.hy), cross = Math.abs(ahy * b.hx - ahx * b.hy);
  const aa = ahx * ahx + ahy * ahy, bb = b.hx * b.hx + b.hy * b.hy;
  const la = al / 2, wa = aw / 2, lb = b.length / 2, wb = b.width / 2;
  // Do not assume unit headings: the original tests also accept scaled axes.
  if (Math.abs(dx * ahx + dy * ahy) > la * aa + (lb * dot + wb * cross)) return false;
  if (Math.abs(dx * ahy - dy * ahx) > wa * aa + (lb * cross + wb * dot)) return false;
  if (Math.abs(dx * b.hx + dy * b.hy) > (la * dot + wa * cross) + lb * bb) return false;
  if (Math.abs(dx * b.hy - dy * b.hx) > (la * cross + wa * dot) + wb * bb) return false;
  return true;
}
export function missesTrajectory(sweep: TrajectoryBounds, body: VehicleBody) {
  if (sweep.degenerate || (body.hx === 0 && body.hy === 0)) return false;
  const rx = (Math.abs(body.hx) * body.length + Math.abs(body.hy) * body.width) / 2;
  const ry = (Math.abs(body.hy) * body.length + Math.abs(body.hx) * body.width) / 2;
  if (!Number.isFinite(rx + ry + body.x + body.y)) return false;
  // A conservative margin leaves near-touch floating-point cases to the SAT test.
  const epsilon = 1e-6;
  return body.x + rx < sweep.minX - epsilon || body.x - rx > sweep.maxX + epsilon
    || body.y + ry < sweep.minY - epsilon || body.y - ry > sweep.maxY + epsilon;
}
