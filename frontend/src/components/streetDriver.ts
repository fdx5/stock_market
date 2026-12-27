import {validateGrades,type GradeSampler} from './streetGrades';
import {roadLevel} from './roadLevels';
import type {Car,Conn,Network,streetMotion} from './streetMotion';
import {applyStreet,stride,type StreetInput,type StreetOutput,type TurnPlan} from './streetFrame';

/** Keep one pending simulation with a bounded backlog. The renderer always
 * sees a complete step, including its signal clock. The live terrain and
 * wheelbase sampler stay here, as do route choice and all player controls. */
export function streetDriver(network:Network,motion:ReturnType<typeof streetMotion>,
    route:(road:number,forward:boolean,lane:number,random?:()=>number)=>Conn,draw:(c:Car,heightOnly?:boolean)=>void,
    random:{peek:(i:number)=>number;commit:(n:number)=>void},
    deck?:{sample:GradeSampler;lift:number}) {
  const {cars,paths,signals,clusters,laneWidths,laneCounts}=network;
  const stats={steps:0,waits:0,lateRoutes:0,turns:0,grades:0,replays:0,verified:0,mismatches:0,mode:'local'};
  const preview=new Map<number,Conn>();
  const routes=new Map<number,Conn>();
  const pending:number[]=[];
  let worker:Worker|null=null, ready=false, started=false;
  let replaying=false;
  let clock=0, sent=0, busy=false, activeDt=0, localFrames=0;
  const mixed=paths.some(r=>roadLevel(r)!==roadLevel(paths[0]));
  const check=mixed?deck:undefined;
  let buffer:Float64Array=new Float64Array(cars.length*stride);
  function stop(){
    if(!worker)return;
    worker.terminate();worker=null;
    stats.mode='local';busy=false;
    routes.clear();pending.length=0;
  }
  function send(m:StreetInput,transfer:Transferable[]=[]){
    try{worker?.postMessage(m,transfer);}catch{stop();}
  }
  const overridden=()=>cars.some(c=>c.manual||c.pilot||c.stunned);
  function plan(id:number,road:number,forward:boolean,lane:number,offset:number):TurnPlan{
    let draws=0;
    const conn=route(road,forward,lane,()=>random.peek(offset+draws++));
    preview.set(id,conn);
    return {id,conn,offset,draws};
  }
  function dispatch(){
    if(!worker||busy||!pending.length)return;
    activeDt=pending.shift()!;
    busy=true;sent=performance.now();
    // Predict only exits reachable under the solver's acceleration cap.
    // If an earlier vehicle actually stops, later choices are re-requested
    // with the corrected random sequence offset, in simulation order.
    const plans:TurnPlan[]=[];
    let offset=0;
    preview.clear();
    for(const c of cars){
      if(!c.inConn || c.u+(c.speed+2.5*activeDt)*activeDt<c.conn.len)continue;
      const {link,lane}=c.conn;
      const p=plan(c.id,link.road,link.forward,lane,offset);
      plans.push(p);offset+=p.draws;
    }
    if(check)for(let i=0;i<cars.length;i++)buffer[i]=cars[i].z!;
    send({type:'step',dt:activeDt,time:clock+activeDt,buffer,plans},[buffer.buffer]);
  }
  function receive({data:m}:MessageEvent<StreetOutput>){
    if(!worker)return;
    if(m.type==='ready'){ready=true;return;}
    if(overridden()){stop();return;}
    if(m.type==='route'){
      stats.lateRoutes++;
      send({type:'route',plan:plan(m.id,m.road,m.forward,m.lane,m.offset)});
      return;
    }
    buffer=m.buffer;
    if(buffer.length!==cars.length*stride){stop();return;}
    const rejected=m.type==='frame'&&m.tests&&(!check||!validateGrades(m.tests,cars,check.sample,check.lift));
    if(m.type==='grade'||rejected){
      if(rejected)stats.mismatches++;
      // Never use a partial result. Replay this exact dt on the next
      // render tick, before any later step, with live bridge/wheel heights.
      // One step per tick bounds work even if the worker was late.
      pending.unshift(activeDt);
      started=false;busy=false;localFrames=1;replaying=true;
      preview.clear();stats.replays++;
      return;
    }
    stats.verified+=m.tests?.length??0;
    for(const id of m.used){
      const conn=preview.get(id);
      if(!conn){stop();return;}
      routes.set(id,conn);
    }
    random.commit(m.draws);
    stats.turns+=m.used.length;
    applyStreet(cars,buffer,routes);
    routes.clear();busy=false;stats.steps++;clock+=activeDt;
    // Catching up before the next draw? Preserve the completed step's
    // wheel heights for a possible local replay without touching render
    // buffers. In the common case the next render tick does this for us.
    if(mixed && pending.length)for(const c of cars)draw(c,true);
    dispatch();
  }
  // Ungraded workers must request a replay whenever elevation could
  // matter. A graded worker supplies each comparison for host validation.
  // A numeric z enables that branch in both sweep and path tests.
  if(typeof Worker!=='undefined' && typeof location!=='undefined' &&
      location.pathname.replace(/\/$/,'')==='/drone-explore' &&
      !/[?&]streetworker=0(?:&|$)/.test(location.search) && cars.length>=48 &&
      (!mixed||cars.every(c=>Number.isFinite(c.z)))){
    try{
      worker=new Worker(new URL('./streetWorker.ts',import.meta.url),{type:'module'});
      worker.onmessage=receive;
      worker.onerror=worker.onmessageerror=stop;
      sent=performance.now();stats.mode='warming';
      send({type:'init',network:{signals,clusters,laneCounts,laneWidths},
        roads:paths.map(r=>({layer:roadLevel(r),line:r.line,width:r.width,lanes:r.lanes,oneway:r.oneway,len:r.len,cum:r.cum}))});
    }catch{stop();}
  }
  function update(dt:number){
    if(worker&&(overridden()||((busy||!ready)&&performance.now()-sent>1500)))stop();
    if(worker&&ready&&localFrames>0){
      localFrames--;
      stats.mode='grade';
      if(pending.length){
        const queued=pending.shift()!;
        pending.push(dt);dt=queued;
      }
    }else if(worker&&ready){
      if(!started){send({type:'start',cars,verifyGrades:!!check});started=true;}
      if(worker){
        stats.mode='worker';
        if(busy)stats.waits++;
        if(pending.length<4)pending.push(dt);
        dispatch();
        if(worker){for(const c of cars)draw(c);return clock;}
      }
    }
    clock+=dt;
    const it=motion.step(dt,clock);
    let result=it.next();
    while(!result.done){
      const c=result.value;
      result=it.next(route(c.road,c.forward,c.lane));
    }
    // A busy crossing can require many consecutive grade tests. Stay
    // local until it clears, then resynchronise from a complete snapshot.
    if(worker && mixed && motion.needsGrade()){
      // A changed deck may invalidate a prediction. Retry after a
      // bounded cool-down, even if this junction is permanently busy.
      if(!check||replaying)localFrames=60;
      stats.grades++;
    }
    replaying=false;
    return clock;
  }
  return {update,stop,stats};
}
