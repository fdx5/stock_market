import type {GradeTest} from './streetGrades';
import type {Car, Conn, Network} from './streetMotion';

export type RoadInput = {layer:number;line:[number,number][];width:number;lanes:number;oneway?:boolean;len:number;cum:number[]};
export type TurnPlan={id:number;conn:Conn;offset:number;draws:number};
export type StreetInput =
  | {type:'init'; network:Omit<Network,'paths'|'cars'>; roads:RoadInput[]}
  | {type:'start'; cars:Car[]; verifyGrades?:boolean}
  | {type:'step'; dt:number; time:number; buffer:Float64Array; plans:TurnPlan[]}
  | {type:'route'; plan:TurnPlan};
export type StreetOutput =
  | {type:'ready'}
  | {type:'grade'; buffer:Float64Array}
  | {type:'route'; id:number; road:number; forward:boolean; lane:number; offset:number}
  | {type:'frame'; buffer:Float64Array; used:number[]; draws:number; tests?:GradeTest[]};

const causes=['','box','merge','red','yellow','giveway','tjoin','exit','driver','body','collision'];
export const stride=13;

// Only the changing state crosses per frame. IDs are the stable spawn
// indices. Junction curves themselves are exchanged only on a turn.
export function encodeStreet(cars:Car[],a:Float64Array) {
  for(let i=0;i<cars.length;i++){
    const c=cars[i], p=i*stride;
    a[p]=c.s; a[p+1]=c.u; a[p+2]=c.speed; a[p+3]=c.wheelDistance??0;
    a[p+4]=c.x; a[p+5]=c.y; a[p+6]=c.hx; a[p+7]=c.hy;
    a[p+8]=Number(c.go); a[p+9]=Number(c.inConn); a[p+10]=Number(!!c.arrive);
    a[p+11]=c.bodyBy?.id??-1; a[p+12]=causes.indexOf(c.why??'');
  }
}

export function applyStreet(cars:Car[],a:Float64Array,routes:Map<number,Conn>){
  for(let i=0;i<cars.length;i++){
    const c=cars[i], p=i*stride;
    const next=routes.get(i);
    if(next){
      const old=c.conn;
      c.road=old.link.road; c.forward=old.link.forward; c.lane=old.lane;
      c.arrive=old.cluster>=0?{node:old.cluster,startS:old.startS,approach:old.approach}:null;
      c.conn=next;
    }
    c.s=a[p]; c.u=a[p+1]; c.speed=a[p+2]; c.wheelDistance=a[p+3];
    c.x=a[p+4]; c.y=a[p+5]; c.hx=a[p+6]; c.hy=a[p+7];
    c.go=!!a[p+8]; c.inConn=!!a[p+9];
    if(!a[p+10])c.arrive=null;
    c.bodyBy=cars[a[p+11]]??null; c.why=causes[a[p+12]];
  }
}
