import {gradeLog,tooManyGrades} from './streetGrades';
import {streetMotion,type Car,type Conn,type Network} from './streetMotion';
import {trafficPathSampler} from './trafficPathSample';
import {encodeStreet,type StreetInput,type StreetOutput,type TurnPlan} from './streetFrame';

// One departure network per worker. Never fetch a vehicle kit, terrain or
// live data here. Bridges/grade separation remain with the terrain sampler.
const scope=self as unknown as {
  postMessage:(m:StreetOutput,b?:Transferable[])=>void;
  onmessage:(e:MessageEvent<StreetInput>)=>void;
};
let network:Network, motion:ReturnType<typeof streetMotion>;
let iterator:Generator<Car,void,Conn>, buffer:Float64Array;
const turns=new Map<string,Conn>();
const needsGrade=Symbol('live grade');
let log:ReturnType<typeof gradeLog>|undefined;

let plans:TurnPlan[]=[], used:number[]=[], draws=0;
function take(plan:TurnPlan) {
  used.push(plan.id);draws+=plan.draws;
  // Collision checks use reference equality for a shared connector.
  let conn=turns.get(plan.conn.key);
  if(!conn){conn=plan.conn;turns.set(conn.key,conn);}
  return conn;
}
function resume(result:IteratorResult<Car,void>){
  while(!result.done){
    const {id,road,forward,lane}=result.value;
    const plan=plans.find(p=>p.id===id&&p.offset===draws);
    if(!plan){
      scope.postMessage({type:'route',id,road,forward,lane,offset:draws});
      return;
    }
    result=iterator.next(take(plan));
  }
  encodeStreet(network.cars,buffer);
  scope.postMessage({type:'frame',buffer,used,draws,tests:log?.tests.length?log.tests:undefined},[buffer.buffer]);
}

// No worker result can be applied if a height could change a collision.
// Abort the entire tentative step, including any turns. The host still
// owns the last complete simulation state and the unconsumed random stream.
function advance(turn?:Conn) {
  try {
    resume(turn ? iterator.next(turn) : iterator.next());
  } catch (err) {
    if(err!==needsGrade && err!==tooManyGrades)throw err;
    scope.postMessage({type:'grade',buffer},[buffer.buffer]);
  }
}
scope.onmessage=({data:m})=>{
  switch(m.type){
    case 'init':
      network={...m.network,cars:[],paths:m.roads.map(r=>({...r,
        sample:trafficPathSampler(r.line.map(p=>p[0]),r.line.map(p=>p[1]),r.cum)}))};
      scope.postMessage({type:'ready'});
      break;
    case 'start':
      turns.clear();
      network.cars=m.cars;
      for(const c of network.cars)turns.set(c.conn.key,c.conn);
      log=m.verifyGrades?gradeLog(m.cars.length):undefined;
      motion=streetMotion(network,()=>{throw needsGrade;},log?.placed,log?.predict);
      break;
    case 'step':
      buffer=m.buffer;plans=m.plans;used=[];draws=0;
      if(log){
        log.reset();
        // Reuse the front of the returned state buffer for hints only.
        for(let i=0;i<network.cars.length;i++)network.cars[i].z=buffer[i];
      }
      iterator=motion.step(m.dt,m.time);
      advance();
      break;
    case 'route': {
      advance(take(m.plan));
      break;
    }
  }
};
