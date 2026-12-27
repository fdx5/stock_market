import type {GradePredictor} from './streetGrades';
import type {VehicleBody} from './trafficCollision';
import {trafficPathSampler} from './trafficPathSample';
import {vehicleOverlap, VehicleTrajectoryCache, VehiclePathHitCache, VehicleBuckets, collisionFreeTravel, missesTrajectory, straightVehicleHit} from './trafficCollision';
import {junctionOccupied} from './trafficJunction';
import {sameRoadLevel} from './roadLevels';
import type {RealEstateRoad} from '../api/client';

export interface Link { road: number; forward: boolean; s0: number }
export type Turn = "straight" | "left" | "right" | "uturn";
/** The drive from the end of one road onto the next: a cubic curve from the stop
 * line in this lane to the entry of the chosen lane, sampled by arc length. */
export interface Conn {
  key: string; fromKey: string; toKey: string; link: Link; turn: Turn; lane: number;
  /** the intersection it crosses (-1 none), and whether it gives way there (a side street into an unsignalled one) */
  cluster: number; giveWay: boolean;
  /** Where it leaves this road and joins the next (travel coordinates), its length. */
  endS: number; startS: number; len: number;
  /** Signalled node, its approach key; T-junction mouth (yield to the through road). */
  node: number; approach: string; tJoin: boolean;
  xs: Float32Array; ys: Float32Array; cum: Float32Array;
}
export interface Car {
  wheelDistance?:number;
  road: number; forward: boolean; lane: number; s: number; type: number; slot: number;
  /** World position and heading last placed (footprint frame), its height, width, id. */
  x: number; y: number; z?: number; hx: number; hy: number; width: number; id: number;
  /** Current and cruising speed (m/s); length (m). */
  speed: number; cruise: number; length: number;
  /** The planned drive onto the next road (a turn, straight on, or a U-turn where the
   * surveyed roads end), whether it is on it now and how far along. */
  conn: Conn; inConn: boolean; u: number;
  /** Cleared to cross the stop line (the light and the exit allowed it). */
  go: boolean;
  /** Just out of an intersection: its rear still inside that box. */
  arrive: { node: number; startS: number; approach: string } | null;
  /** What holds it, for inspection. */
  why?: string;
  /** the vehicle whose body it last stopped short of (any road), for finding rings of waiting */
  bodyBy?: Car | null;
  /** struck by the driven vehicle: stands (s left), its hazard lights going */
  stunned?: number;
  /** Driven by hand (driveSim): its pose is its own, the others give way to it; `steer` its front
   * wheels' angle; `hide` while seen from its driver's seat. */
  manual?: boolean; steer?: number; hide?: boolean;
  /** the driver's step, run in the traffic's own step before it is placed */
  pilot?: (dt: number) => void;
}


export type Signal = {phase:Map<string,number>;phases:number;offset:number} | null;
export type MotionRoad = RealEstateRoad & {cum:number[];len:number;sample:ReturnType<typeof trafficPathSampler>};
export type Network = {
  paths: MotionRoad[];
  laneCounts:number[];
  laneWidths:number[];
  clusters:{x:number;y:number;r:number}[];
  signals:Signal[];
  cars:Car[];
};
export type Light = 'green'|'yellow'|'red';
export const green=9, yellow=3, period=green+yellow+2;
export function signalAt(signals:Signal[],clock:number,ci:number,key:string): Light {
  const sg=signals[ci];
  if(!sg)return 'green';
  const t=(clock+sg.offset)%(period*sg.phases), i=Math.floor(t/period), w=t-i*period;
  if(sg.phase.get(key)!==i)return 'red';
  return w<green?'green':w<green+yellow?'yellow':'red';
}

/** One simulation for the page and worker. Yield only at a route decision:
 * the page owns the seeded route generator and the surveyed junction graph. */
export function streetMotion(network:Network, heightAhead:(c:Car,d:number,x:number,y:number)=>number,
    draw?:(c:Car)=>void,predict?:GradePredictor) {
  const {paths,cars,signals,clusters,laneCounts,laneWidths}=network;
  const lanesOf=(i:number)=>laneCounts[i],laneWidth=(i:number)=>laneWidths[i];
  let clock=0, sampledGrade=false;
  const grade=(c:Car,d:number,x:number,y:number)=>{
    sampledGrade=true;
    return heightAhead(c,d,x,y);
  };
  const lightAt=(ci:number,key:string)=>signalAt(signals,clock,ci,key);
  function position(c:Car){
    if (c.inConn) {
      connAt(c.conn,c.u);c.x=pose.x;c.y=pose.y;c.hx=pose.hx;c.hy=pose.hy;
    } else {
      laneAt(c.road,c.forward,c.s,c.lane);
      c.x=pose.x;c.y=pose.y;c.hx=pose.hx;c.hy=pose.hy;
    }

  }
  function place(c:Car){
    if(!c.manual)position(c);
    draw?.(c);
  }
  const inCorridor = (a: Car, b: Car, reach: number) => {
    const dx = b.x - a.x, dy = b.y - a.y, along = dx * a.hx + dy * a.hy;
    if (along <= 0 || along > reach) return -1;
    return Math.abs(dx * a.hy - dy * a.hx) < (a.width + b.width) / 2 + 0.5 ? along : -1;
  };

  /** Per frame: road cars by lane (sorted by s), cars on each connector (by u),
   * connector cars heading into each lane, and who occupies each intersection box. */
  /** Room (m, from its front) to the nearest other vehicle's body in this one's path: the other's
   * corners in this one's frame, across its width with a little margin, ahead within `reach`. When
   * the two stand in each other's paths (crossing, or already touching) the lower id goes first. */
  const bodies = new VehicleBuckets<number,Car>(cars.length), NEAR = 24;
  const nearKey = (x: number, y: number) => Math.floor(x / NEAR) * 4096 + Math.floor(y / NEAR);
  /** Where a vehicle's middle will be `d` metres on along its own way — its lane, its connector
   * through the junction, the lane that joins — and its heading there (into `pose`). */
  const pose = { x: 0, y: 0, hx: 1, hy: 0 };
  const turnSamplers=new WeakMap<Conn,ReturnType<typeof trafficPathSampler>>();
  const connAt = (cn: Conn, u: number) => {
    let sampler=turnSamplers.get(cn);if(!sampler){sampler=trafficPathSampler(cn.xs,cn.ys,cn.cum,true);turnSamplers.set(cn,sampler);}sampler.turn(u,pose);
  };
  const centrePose={x:0,y:0,ux:1,uy:0};
  const laneAt = (road: number, forward: boolean, sv: number, lane: number) => {
    const p=paths[road],pt=p.sample.road(forward?sv:p.len-sv,centrePose),hx=forward?pt.ux:-pt.ux,hy=forward?pt.uy:-pt.uy;
    const off=(Math.min(lane,lanesOf(road)-1)+.5)*laneWidth(road)-(p.oneway?p.width/2:0);
    pose.x=pt.x+hy*off;pose.y=pt.y-hx*off;pose.hx=hx;pose.hy=hy;
  };
  const poseAhead = (c: Car, d: number) => {
    const cn = c.conn;
    let u: number;
    if (c.inConn) u = c.u + d;
    else { const sv = c.s + d; if (sv <= cn.endS) { laneAt(c.road, c.forward, sv, c.lane); return; } u = sv - cn.endS; }
    if (u <= cn.len) connAt(cn, u); else laneAt(cn.link.road, cn.link.forward, cn.startS + u - cn.len, cn.lane);
  };
  /** Two vehicles' footprints (rectangles about their middles) overlap? (separating axes) */
  const overlap = vehicleOverlap;
  // Each candidate car checks the same one-metre trajectory against many other
  // bodies. Cache those exact double-precision poses until its travel state changes.
  const trajectories = new VehicleTrajectoryCache<Car>();
  const stoppedPathHits = new VehiclePathHitCache<Car>();
  const linearBody={x:0,y:0,hx:1,hy:0,length:0,width:0};
  const linearPose=(d:number)=>{poseAhead(linearCar,d);return pose;};let linearCar:Car;
  // This envelope covers the continuous lane/connector trajectory, including
  // eased headings. Both metre look-ahead and sub-metre actual travel can reject
  // only bodies outside it before running their unchanged precise SAT tests.
  const continuousBounds=(c:Car,reach:number,length:number,width:number)=>{
    if(c.manual)return undefined;
    if(!c.inConn&&c.s+reach<=c.conn.endS){
      const p=paths[c.road],a=c.forward?c.s:p.len-c.s,b=c.forward?c.s+reach:p.len-c.s-reach;
      const offset=((Math.min(c.lane,lanesOf(c.road)-1)+.5)*laneWidth(c.road)-(p.oneway?p.width/2:0))*(c.forward?1:-1);
      return trajectories.bounds(c,reach,length,width,()=>p.sample.bounds(a,b,offset,length,width));
    }
    if(c.inConn&&c.u+reach<=Math.min(c.conn.len,c.conn.cum[c.conn.cum.length-1])){
      let sampler=turnSamplers.get(c.conn);if(!sampler){sampler=trafficPathSampler(c.conn.xs,c.conn.ys,c.conn.cum,true);turnSamplers.set(c.conn,sampler);}
      return trajectories.bounds(c,reach,length,width,()=>sampler!.bounds(c.u,c.u+reach,0,length,width));
    }
    return undefined;
  };
  /** How far (m) this vehicle can go along its own way before its body meets the other's as it
   * stands (Infinity: not within `reach`); followed along the lane and through the turn it will
   * really take, not straight on from its heading (a turn swept straight on across the waiting
   * cars of the road beside, and stopped in the junction for them). */
  const pathHits = (c: Car, o: Car, reach: number) => {
    const dx = o.x - c.x, dy = o.y - c.y, radius = reach + (c.length + o.length) / 2 + 1;
    if (dx * dx + dy * dy > radius * radius) return Infinity;
    if(c.speed===0&&o.speed===0&&sameRoadLevel(paths[c.road],paths[o.road])&&sameRoadLevel(paths[c.road],paths[c.conn.link.road]))return stoppedPathHits.read(c,o,reach,()=>computePathHits(c,o,reach));
    return computePathHits(c,o,reach);
  };
  const computePathHits = (c: Car, o: Car, reach: number) => {
    const envelope=continuousBounds(c,reach,c.length,c.width+.3);
    if(envelope&&missesTrajectory(envelope,o))return Infinity;
    if(!c.inConn&&!c.manual&&c.s+reach<=c.conn.endS&&sameRoadLevel(paths[c.road],paths[o.road])&&sameRoadLevel(paths[c.road],paths[c.conn.link.road])){
      const p=paths[c.road],a=c.forward?c.s:p.len-c.s,b=c.forward?c.s+reach:p.len-c.s-reach;
      if(p.sample.straight(a,b)){
        linearBody.x=c.x;linearBody.y=c.y;linearBody.hx=c.hx;linearBody.hy=c.hy;linearBody.length=c.length;linearBody.width=c.width+.3;linearCar=c;
        const hit=straightVehicleHit(linearBody,o,reach,linearPose);if(hit!==null)return hit;
      }
    }
    const sweep = trajectories.sweep(c, reach, pose, poseAhead, c.length, c.width + .3);
    if (missesTrajectory(sweep, o)) return Infinity;
    const samples = sweep.values;
    const multi=o.z!==undefined&&(!sameRoadLevel(paths[c.road],paths[o.road])||
      !sameRoadLevel(paths[c.road],paths[c.conn.link.road]));
    for (let d = 0; d <= reach; d += 1) {
      const k = d * 4;
      pose.x = samples[k]; pose.y = samples[k + 1]; pose.hx = samples[k + 2]; pose.hy = samples[k + 3];
      if (overlap(pose.x, pose.y, pose.hx, pose.hy, c.length, c.width + 0.3, o)) {
        // A road/deck height cannot affect a pair separated in XY.
        if(multi && (predict?predict(c,d,pose.x,pose.y,o):Math.abs(grade(c,d,pose.x,pose.y)-o.z!)>3.5))continue;
        // touching already: only what is ahead of it holds it (one beside or behind pulls clear)
        if (d === 0 && (o.x - c.x) * c.hx + (o.y - c.y) * c.hy <= 0) return Infinity;
        return d;
      }
    }
    return Infinity;
  };
  /** Room (m) to the nearest other vehicle's body on this one's way, and which one. Those in
   * its own lane or on its own connector are left to the car following; two in each other's way
   * (crossing) — the lower id goes first. */
  const noCars: Car[] = [];
  // Consumed synchronously by one car before the next lookup; no per-car result allocation.
  const bodyResult = { room: Infinity, by: null as Car | null };
  const bodyAhead = (c: Car, reach: number) => {
    let room = Infinity, by: Car | null = null;
    const r = Math.ceil((reach + c.length) / NEAR), gx = Math.floor(c.x / NEAR), gy = Math.floor(c.y / NEAR);
    for (let i = gx - r; i <= gx + r; i++) for (let j = gy - r; j <= gy + r; j++) {
      for (const o of bodies.get(i * 4096 + j) ?? noCars) {
        if (o === c || o.manual) continue;
        if (!c.inConn && !o.inConn && o.road === c.road && o.forward === c.forward && o.lane === c.lane) continue;
        if (c.inConn && o.inConn && o.conn === c.conn) continue;
        const d = pathHits(c, o, reach);
        if (d === Infinity || d - 0.5 >= room) continue;
        if (c.id < o.id && pathHits(o, c, Math.max(8, o.speed * 1.6 + o.length)) < Infinity) continue;
        room = Math.max(0, d - 0.5); by = o;
      }
    }
    bodyResult.room = room; bodyResult.by = by;
    return bodyResult;
  };

  const lanes = new VehicleBuckets<string,Car>(cars.length), onConn = new VehicleBuckets<string,Car>(cars.length), intoLane = new VehicleBuckets<string,Car>(cars.length);
  const boxes = new VehicleBuckets<number,Car>(cars.length);
  // T joins need only their target road, in either direction. Keep a
  // frame-local index from the same snapshot used to populate the lanes.
  const byRoad:Car[][]=[],occupied:Car[][]=[];
  const swept={x:0,y:0,hx:0,hy:0,length:0,width:0};
  let sweepCar:Car;
  const samplePose=(d:number)=>{
    poseAhead(sweepCar,d);
    swept.x=pose.x;swept.y=pose.y;swept.hx=pose.hx;swept.hy=pose.hy;
    return swept;
  };
  const predictedPass=predict?(d:number,o:VehicleBody)=>predict(sweepCar,d,swept.x,swept.y,o as Car):undefined;
  const sampleHeight=(d:number)=>grade(sweepCar,d,swept.x,swept.y);
  const push = <K,>(m: VehicleBuckets<K,Car>, k: K, c: Car) => m.push(k,c);
  const connCars: Car[] = [], driven: Car[] = [];
  const compareS=(a:Car,b:Car)=>a.s-b.s, compareU=(a:Car,b:Car)=>a.u-b.u;
  const giveWayNearby:Car[]=[],travelNearby:Car[]=[];
  const gap = (c:Car,o:Car,d:number) => d-(o.length+c.length)/2;
  const firstOnTarget = (cn:Conn) => {for(const o of lanes.get(cn.toKey)??noCars)if(o.s>=cn.startS-o.length)return o;return null;};

  /** Space free on a target lane past where a connector joins it. */
  const exitSpace = (cn: Conn, self: Car) => {
    let space = Infinity;
    for (const o of lanes.get(cn.toKey) ?? noCars) if (o.s >= cn.startS - o.length) { space = o.s - o.length / 2 - cn.startS; break; }
    for (const o of intoLane.get(cn.toKey) ?? noCars) if (o !== self) space -= o.length + 2;
    return space;
  };
  /** May this vehicle cross its stop line now? */
  const admit = (c: Car, toStop: number) => {
    const cn = c.conn;
    if(cn.cluster>=0){
      const phase=(key:string)=>key;
      if(junctionOccupied(boxes.get(cn.cluster)??noCars,c,cn.approach,o=>o.inConn||o.go?o.conn.approach:o.arrive?.approach,phase)){c.why='box';return false;}
    }
    // Different turns merging onto one lane reserve it before entering the box.
    // Let a queue on the same connector follow; crossing turns wait outside.
    if((intoLane.get(cn.toKey)??noCars).some(o=>o!==c&&o.conn!==cn&&(o.inConn||o.go))){c.why='merge';return false;}
    if (cn.node >= 0) {
      const light = lightAt(cn.node, cn.approach), inBox = boxes.get(cn.node) ?? noCars;
      if (light === "red") {
        // 적신호 우회전: stop first, then only into an empty box.
        if (!(cn.turn === "right" && c.speed < 0.6 && toStop < 1.5 && inBox.every(o => o === c))) { c.why = "red"; return false; }
      } else if (light === "yellow" && toStop > (c.speed * c.speed) / 10 + 1) { c.why = "yellow"; return false; }
      // One direction in the box at a time (stragglers from the last phase clear first).
      const ph = (k: string | undefined) => (k === undefined ? -1 : signals[cn.node]!.phase.get(k));
      if (inBox.some(o => o !== c && ph(o.inConn ? o.conn.approach : o.arrive?.approach) !== ph(cn.approach))) { c.why = "box"; return false; }
    } else if (cn.giveWay) {
      // An unsignalled junction from a side street: in only when nothing is crossing it and
      // nothing on the main road is coming up to it.
      const cl = clusters[cn.cluster], reach = cl.r + 26;
      const g = Math.ceil(reach / NEAR), gx = Math.floor(cl.x / NEAR), gy = Math.floor(cl.y / NEAR);
      const near=giveWayNearby;near.length=0;near.push(...driven);
      for (let i = gx - g; i <= gx + g; i++) for (let j = gy - g; j <= gy + g; j++) near.push(...(bodies.get(i * 4096 + j) ?? noCars));
      for (const o of near) {
        if (o === c) continue;
        if (o.inConn && o.conn.cluster === cn.cluster) { c.why = "giveway"; return false; }
        if (!o.inConn && o.conn.giveWay && o.conn.cluster === cn.cluster) continue;   // (waiting on a side street too)
        const dx = cl.x - o.x, dy = cl.y - o.y, dd = Math.hypot(dx, dy);
        if (dd < reach && Math.abs(o.speed) > 0.5 && (dx * o.hx + dy * o.hy) > 0) { c.why = "giveway"; return false; }
      }
    } else if (cn.tJoin) {
      // A side road joins mid-block: wait for a gap in the through traffic, both ways.
      const p = paths[cn.link.road], j = cn.link.forward ? cn.link.s0 : p.len - cn.link.s0;
      for (const o of byRoad[cn.link.road]??noCars) {
        const pos = o.forward ? o.s : p.len - o.s, toward = o.forward ? j - pos : pos - j;
        if (toward > -8 && toward < 22) { c.why = "tjoin"; return false; }
      }
    }
    // 꼬리물기 금지: enter only with room to leave the box on the other side.
    if (exitSpace(cn, c) > c.length + 3) return true;
    c.why = "exit";
    return false;
  };

  /** Car following on each lane and through each junction; stopping at stop lines for
   * red, for a full exit and for crossing traffic. No vehicle closes to less than half a
   * metre of the one ahead, and paths through an intersection never cross (one
   * approach at a time), so nothing overlaps and nothing locks up. */
  function* step(dt:number,time:number):Generator<Car,void,Conn> {
    clock=time;
    for(const queue of occupied)queue.length=0;
    sampledGrade=false;
    occupied.length=0;
    lanes.clear(); onConn.clear(); intoLane.clear(); boxes.clear(); connCars.length = 0; driven.length = 0; bodies.clear();
    for (const c of cars) {
      if (!c.manual) bodies.push(nearKey(c.x,c.y),c);
      if (c.manual) driven.push(c);
      else if (c.inConn) {
        push(onConn, c.conn.key, c); push(intoLane, c.conn.toKey, c); connCars.push(c);
        if (c.conn.cluster >= 0) push(boxes, c.conn.cluster, c);
      } else {
        push(lanes, c.conn.fromKey, c);
        const queue=byRoad[c.road]??=[];
        if(!queue.length)occupied.push(queue);
        queue.push(c);
        if(c.go)push(intoLane,c.conn.toKey,c);
        // In a box: cleared across its stop line, or rear not yet out of the last one.
        if (c.conn.cluster >= 0 && c.go) { c.arrive = null; push(boxes, c.conn.cluster, c); }
        // (Half a metre of slack: one stopped in a queue right at the edge must not hold
        // the box for every other direction.)
        else if (c.arrive && c.s - c.length / 2 < c.arrive.startS - 0.5) push(boxes, c.arrive.node, c);
        else c.arrive = null;
      }
    }
    for(const l of lanes.values()) if(l.length>1)l.sort(compareS);
    for(const l of onConn.values()) if(l.length>1)l.sort(compareU);
    let from=0;
    while(from<cars.length){
      const index=advance(dt,from);
      if(index===cars.length)break;
      const c=cars[index];
      c.conn=yield c; c.go=false;
      place(c);from=index+1;
    }
  }
  // Keep the hot collision loop out of a resumable generator frame. Only
  // a car leaving a junction needs to suspend the simulation.
  function advance(dt:number,from:number){
    for (let index=from;index<cars.length;index++) {
      const c=cars[index];
      if (c.manual) { const x=c.x,y=c.y;c.pilot?.(dt);c.wheelDistance=(c.wheelDistance??0)+(c.pilot?(c.x-x)*c.hx+(c.y-y)*c.hy:c.speed*dt);place(c); continue; }
      if (c.stunned && c.stunned > 0) { c.stunned -= dt; c.speed = 0; c.why = "struck"; place(c); continue; }
      const cn = c.conn;
      let room = Infinity;
      c.why = "";
      // A vehicle driven by hand, ahead in this one's path (on the lane or across a junction):
      // stopped for, as for any other.
      for (const o of driven) {
        const al = inCorridor(c, o, Math.max(12, c.speed * 1.8 + c.length));
        if (al >= 0) { room = Math.min(room, al - (o.length + c.length) / 2); c.why = "driver"; }
      }
      if (c.inConn) {
        const list = onConn.get(cn.key)!, ahead = list[list.indexOf(c) + 1];
        if (ahead) room = gap(c,ahead,ahead.u-c.u);
        else { const f = firstOnTarget(cn); if (f) room = gap(c,f,cn.len-c.u+f.s-cn.startS); }
        // Two connectors into one lane (from side-by-side lanes): the one nearer the merge goes
        // first, the other falls in behind it, as if on one lane already.
        const mine = cn.len - c.u;
        for (const o of intoLane.get(cn.toKey) ?? noCars) {
          if (o === c || o.conn === cn || !o.inConn) continue;
          const theirs = o.conn.len - o.u;
          if (theirs < mine || (theirs === mine && o.id < c.id)) room = Math.min(room,gap(c,o,mine-theirs));
        }
      } else {
        const list = lanes.get(cn.fromKey)!, ahead = list[list.indexOf(c) + 1];
        if (ahead) room = gap(c,ahead,ahead.s-c.s);
        else {
          const inC = onConn.get(cn.key);
          if (inC?.length) room = gap(c,inC[0],cn.endS-c.s+inC[0].u);
          else { const f = firstOnTarget(cn); if (f) room = gap(c,f,cn.endS-c.s+cn.len+f.s-cn.startS); }
        }
        // Until cleared, the stop line holds (a vehicle already past it on a short road
        // simply waits there). Cleared once its front reaches the line with the way open.
        const toStop = cn.endS - 0.5 - (c.s + c.length / 2);
        if (!c.go) {
          if (toStop < 60 && !admit(c, Math.max(0, toStop))) room = Math.min(room, Math.max(0, toStop));
          else if (toStop < 1.5) {
            c.go = true;
            if(cn.cluster>=0)push(boxes,cn.cluster,c);
            push(intoLane,cn.toKey,c);
          }
        }
        // Give way to anything already turning across this lane.
        // (Not those merging into this very lane behind it: they follow this vehicle.)
        const reach = Math.max(9, c.speed * 1.6 + c.length), own = cn.fromKey;
        for (const o of connCars) {
          if (o.conn.toKey === own) continue;
          const al = inCorridor(c, o, reach);
          if (al >= 0) room = Math.min(room,gap(c,o,al));
        }
      }
      // Whatever else stands in its way, on any road or connector (two surveyed roads that run
      // over each other, lanes that meet where no junction joins them): never into another body.
      const hit = bodyAhead(c, Math.max(8, c.speed * 1.6 + c.length));
      c.bodyBy = hit.by;
      if (hit.by) {
        // A ring of vehicles each waiting on the next (none could ever move): the lowest id in it
        // goes. (A queue behind a red light is no ring: it ends at the light.)
        let o: Car | null | undefined = hit.by, n = 0, lowest = c.id, ring = false;
        while (o && n++ < 8) { if (o === c) { ring = true; break; } lowest = Math.min(lowest, o.id); o = o.bodyBy; }
        if (!(ring && lowest === c.id)) { room = Math.min(room, hit.room); if (!c.why) c.why = "body"; }
      }
      const want = c.cruise * Math.min(1, Math.max(0, (room - 2) / 16)) * (c.inConn && cn.turn !== "straight" ? 0.6 : 1);
      c.speed = Math.max(0, c.speed + Math.max(-8 * dt, Math.min(2.5 * dt, want - c.speed)));
      const proposed=Math.min(c.speed*dt,Math.max(0,room-.5));
      // Respect actual current bodies even when priority/deadlock rules give
      // this car permission to go. Use nearby buckets, not an all-car sweep.
      let adv=0;
      // Zero travel already returns zero from collisionFreeTravel. Avoid building
      // candidate arrays and road-height checks for every stopped car each frame.
      if(proposed>0){
        const nearby=travelNearby;nearby.length=0;
        const envelope=continuousBounds(c,proposed,c.length+.06,c.width+.06);
        for (const o of driven) if (!envelope || !missesTrajectory(envelope,o)) nearby.push(o);
        const gx=Math.floor(c.x/NEAR),gy=Math.floor(c.y/NEAR);
        const radius=Math.ceil((c.length+proposed+20)/NEAR);
        for(let i=gx-radius;i<=gx+radius;i++)for(let j=gy-radius;j<=gy+radius;j++){
          const bucket=bodies.get(i*4096+j);
          if(bucket)for(const o of bucket)if(o!==c&&(!envelope||!missesTrajectory(envelope,o)))nearby.push(o);
        }
        adv=proposed;
        if(nearby.length){
          let heightAware=!sameRoadLevel(paths[c.road],paths[c.conn.link.road]);
          for(let i=0;!heightAware&&i<nearby.length;i++)
            heightAware=!sameRoadLevel(paths[c.road],paths[nearby[i].road]);
          sweepCar=c;swept.length=c.length;swept.width=c.width;
          adv=collisionFreeTravel(proposed,samplePose,nearby,c,heightAware?sampleHeight:undefined,heightAware?predictedPass:undefined);
        }
      }
      if(adv+1e-6<proposed){c.speed=Math.min(c.speed,adv/Math.max(dt,.001));c.why='collision';}
      c.wheelDistance=(c.wheelDistance??0)+adv;
      if (c.inConn) {
        c.u += adv;
        if (c.u >= cn.len) {
          const over = c.u - cn.len;
          c.road = cn.link.road; c.forward = cn.link.forward; c.lane = cn.lane; c.s = cn.startS + over;
          c.inConn = false; c.u = 0;
          c.arrive = cn.cluster >= 0 ? { node: cn.cluster, startS: cn.startS, approach: cn.approach } : null;
          return index;
        }
      } else {
        c.s += adv;
        if (c.s >= cn.endS && c.go) { c.inConn = true; c.u = c.s - cn.endS; }
      }
      place(c);
    }
    return cars.length;
  }

  return {position,step,stats:stoppedPathHits.stats, needsGrade:()=>sampledGrade};
}
