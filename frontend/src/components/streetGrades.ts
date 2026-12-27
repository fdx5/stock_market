import type { Car } from './streetMotion';

// A prediction can only save work. It never authorises a crossing. The
// host evaluates every comparison against the same live deck sampler as
// local motion before applying any pose, route, clock or random draw.
export type RoadSample = [from:number,to:number,u:number,length:number,x:number,y:number];
export type GradeTest = {
  separate:boolean;
  sample:RoadSample;
  other:number;
  wheels?:[RoadSample,RoadSample];
};
export type GradePredictor = (c:Car,d:number,x:number,y:number,o:Car)=>boolean;
export type GradeSampler = (...p:RoadSample)=>number;

function at(c:Car,d:number,x:number,y:number):RoadSample {
  const cn=c.conn;
  return [c.road,cn.link.road,c.inConn?c.u+d:c.s+d-cn.endS,cn.len,x,y];
}

export const tooManyGrades = Symbol('grade limit');
export function gradeLog(size:number) {
  const moved=new Uint8Array(size);
  const tests:GradeTest[]=[];
  const predict:GradePredictor=(c,d,x,y,o)=>{
    if (tests.length>=64) throw tooManyGrades;
    const separate=Math.abs(c.z!-o.z!)>3.5;
    const t:GradeTest={separate,sample:at(c,d,x,y),other:o.id};
    // Simulations place cars sequentially. A car that has moved already
    // must be compared at its new front and rear wheel positions.
    if(moved[o.id]){
      const r=o.length*.35;
      t.wheels=[at(o,r,o.x+o.hx*r,o.y+o.hy*r),at(o,-r,o.x-o.hx*r,o.y-o.hy*r)];
    }
    tests.push(t);
    return separate;
  };
  return {
    tests,predict,
    placed:(c:Car)=>{moved[c.id]=1;},
    reset:()=>{moved.fill(0);tests.length=0;},
  };
}

export function validateGrades(tests:GradeTest[],cars:Car[],sample:GradeSampler,lift:number) {
  for(const t of tests){
    const z=t.wheels?(sample(...t.wheels[0])+sample(...t.wheels[1]))/2+lift:cars[t.other]?.z;
    const h=sample(...t.sample);
    if(z===undefined||!Number.isFinite(z)||!Number.isFinite(h)||(Math.abs(h-z)>3.5)!==t.separate)return false;
  }
  return true;
}
