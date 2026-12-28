export type UndergroundRoad={id:number;name:string;street:string;box:boolean;one:boolean;lanes:number;width:number;limit:number;line:number[][];total:number|null};
export type TunnelPoint={x:number;y:number;z:number;rx:number;rz:number};
export const clampTunnel=(x:number,a:number,b:number)=>Math.min(b,Math.max(a,x));
/** Distances are measured on the mapped bore. Public project totals include
 * the approaches. Never interpret a vehicle height restriction as a ceiling. */
export function tunnelRoute(r:UndergroundRoad){
 const [lon,lat]=r.line[0],kx=111320*Math.cos(lat*Math.PI/180);
 const pts:{x:number;z:number;s:number}[]=[];
 let length=0;
 for(const [a,b] of r.line){
  const x=(a-lon)*kx,z=(lat-b)*110990,last=pts[pts.length-1];
  if(!Number.isFinite(x+z))continue;
  if(last){const d=Math.hypot(x-last.x,z-last.z);if(d<.05)continue;length+=d}
  pts.push({x,z,s:length});
 }
 if(pts.length<2)throw Error('유효한 중심선이 없습니다.');
 const lanes=clampTunnel(Math.round(r.lanes||(r.width?r.width/3.5:2)),1,10);
 const surveyedWidth=r.width>=lanes*2.5&&r.width<=lanes*5+4;
 const laneWidth=surveyedWidth?clampTunnel((r.width-1.1)/lanes,2.45,3.6):3.35;
 const roadWidth=laneWidth*lanes;
 const half=surveyedWidth?Math.max(r.width/2,roadWidth/2+.18):roadWidth/2+.85;
 const clear=Math.max(4.75,r.limit>=2&&r.limit<7?r.limit+.35:5.05);
 const height=clear+(r.box?.52:1.53);
 const ramp=r.total?Math.max(0,(r.total-length)*.5):r.box?Math.min(127,Math.max(32,length*.42)):32;
 const drop=r.box?Math.min(6.4,ramp*.044):.4;
 const raw=(s:number)=>{
  let a=0,b=pts.length-1;
  while(b-a>1){const mid=(a+b)>>1;if(pts[mid].s<s)a=mid;else b=mid}
  const u=pts[a],v=pts[b],f=(s-u.s)/(v.s-u.s);
  return {x:u.x+(v.x-u.x)*f,z:u.z+(v.z-u.z)*f};
 };
 const depth=(s:number)=>{const k=clampTunnel(1+Math.min(s,length-s)/Math.max(1,ramp),0,1);return k*k*(3-2*k)};
 const at=(s:number,offset=0,h=0):TunnelPoint=>{
  const center=raw(s),a=raw(s-3),b=raw(s+3);
  const n=Math.hypot(b.x-a.x,b.z-a.z)||1;
  const rx=(a.z-b.z)/n,rz=(b.x-a.x)/n;
  return {x:center.x+rx*offset,z:center.z+rz*offset,y:h-drop*depth(s),rx,rz};
 };
 const spring=r.box?height:clear-.45;
 const crown=(offset:number)=>spring+(height-spring)*Math.sqrt(Math.max(0,1-(offset/half)**2));
 return {length,ramp,total:length+2*ramp,half,roadWidth,lanes,laneWidth,clear,height,spring,crown,at,depth,surveyedWidth};
}
export type TunnelRoute=ReturnType<typeof tunnelRoute>;
