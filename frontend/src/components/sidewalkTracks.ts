import type {WalkPath} from './sceneWalkers';

export type Paving={
 position:Float32Array;index?:Uint16Array|Uint32Array|null;level?:Float32Array;zUp?:boolean;
};
type Point=[number,number,number];
type Span=[number,number,number,number]; // along, end, start height, end height
export const WALK_OFFSET=.46;
const rails=[-.78,-.39,0,.39,.78],EPS=.0001;
const key=(x:number,y:number)=>x*1048576+y;
const cell=(x:number)=>Math.floor(x/8);
const byStart=(a:Span,b:Span)=>a[0]-b[0]||b[1]-a[1];

export function unpackTracks(pack:Float32Array):WalkPath[]{
 const out:WalkPath[]=[];
 for(let i=0;i<pack.length;){
  const n=pack[i++],xs=new Float32Array(n),ys=new Float32Array(n),cum=new Float32Array(n);
  for(let j=0;j<n;j++){
   xs[j]=pack[i++];ys[j]=pack[i++];
   if(j)cum[j]=cum[j-1]+Math.hypot(xs[j]-xs[j-1],ys[j]-ys[j-1]);
  }
  if(n>1&&cum[n-1]>12)out.push({xs,ys,cum,closed:false,lateral:.21,lift:0});
 }
 return out;
}

// Intersect the entire segment, including both walking directions and
// shoulder clearance, with the pavement AFTER building and asphalt cuts.
// Checking just the road vertices could jump across a narrow side street.
export function sidewalkTracks(paths:WalkPath[],parts:Paving[]):WalkPath[]{
 const grid=new Map<number,number[]>(),out:WalkPath[]=[];
 if(!paths.length||!parts.length)return out;
 // Index only cells touched by the candidate routes. Store one integer
 // per triangle reference instead of cloning every draped vertex.
 for(const path of paths)for(let j=1;j<path.xs.length;j++){
  const x=path.xs[j-1],y=path.ys[j-1],X=path.xs[j],Y=path.ys[j];
  for(let i=cell(Math.min(x,X)-.8);i<=cell(Math.max(x,X)+.8);i++)
   for(let k=cell(Math.min(y,Y)-.8);k<=cell(Math.max(y,Y)+.8);k++){
    const id=key(i,k);if(!grid.has(id))grid.set(id,[]);
   }
 }
 for(let m=0;m<parts.length;m++){
  const {position:p,index,level,zUp}=parts[m];
  const n=index?.length??p.length/3,y=zUp?1:2,sign=zUp?1:-1;
  for(let i=0;i<n;i+=3){
   const first=index?.[i]??i;
   if(level?.[first])continue;
   const a=first*3,b=(index?.[i+1]??i+1)*3,c=(index?.[i+2]??i+2)*3;
   const area=(p[b]-p[a])*(p[c+y]-p[a+y])-(p[c]-p[a])*(p[b+y]-p[a+y]);
   if(!Number.isFinite(area)||Math.abs(area)<1e-7)continue;
   const x1=cell(Math.max(p[a],p[b],p[c])),y1=cell(Math.max(sign*p[a+y],sign*p[b+y],sign*p[c+y]));
   const y0=cell(Math.min(sign*p[a+y],sign*p[b+y],sign*p[c+y]));
   for(let x=cell(Math.min(p[a],p[b],p[c]));x<=x1;x++)
    for(let row=y0;row<=y1;row++)grid.get(key(x,row))?.push(i*parts.length+m);
  }
 }
 const candidates=new Set<number>();
 for(const path of paths){
  let points:Point[]=[],length=0;
  const flush=()=>{
   if(length>=8&&points.length>1){
    const xs=new Float32Array(points.length),ys=xs.slice(),heights=xs.slice(),cum=xs.slice();
    points.forEach(([x,y,z],i)=>{
     xs[i]=x;ys[i]=y;heights[i]=z;
     if(i)cum[i]=cum[i-1]+Math.hypot(x-xs[i-1],y-ys[i-1]);
    });
    out.push({xs,ys,cum,heights,lateral:.21,lift:0,closed:false,demand:path.demand});
   }
   points=[];length=0;
  };
  for(let j=1;j<path.xs.length;j++){
   const x=path.xs[j-1],y=path.ys[j-1],X=path.xs[j],Y=path.ys[j];
   const len=Math.hypot(X-x,Y-y);
   if(len<EPS)continue;
   const ux=(X-x)/len,uy=(Y-y)/len;
   candidates.clear();
   for(let gx=cell(Math.min(x,X)-.8);gx<=cell(Math.max(x,X)+.8);gx++)
    for(let gy=cell(Math.min(y,Y)-.8);gy<=cell(Math.max(y,Y)+.8);gy++){
     const bucket=grid.get(key(gx,gy));
     if(bucket)for(const tri of bucket)candidates.add(tri);
    }
   const rows=rails.map(()=>[] as Span[]);
   for(const id of candidates){
    const m=id%parts.length,i=(id-m)/parts.length;
    const {position:p,index,zUp}=parts[m];
    const project=(j:number):Point=>{
     const k=(index?.[j]??j)*3;
     const a=p[k]-x,b=(zUp?p[k+1]:-p[k+2])-y;
     return [a*ux+b*uy,b*ux-a*uy,p[k+(zUp?2:1)]];
    };
    const a=project(i),b=project(i+1),c=project(i+2);
    if(Math.min(a[0],b[0],c[0])>len||Math.max(a[0],b[0],c[0])<0)continue;
    const min=Math.min(a[1],b[1],c[1]),max=Math.max(a[1],b[1],c[1]);
    for(let r=0;r<rails.length;r++){
     const side=rails[r];if(side<min-EPS||side>max+EPS)continue;
     let lo=Infinity,hi=-Infinity,z0=0,z1=0;
     const edge=(u:Point,v:Point)=>{
      const d=v[1]-u[1];if(Math.abs(d)<1e-9)return;
      const t=(side-u[1])/d;if(t< -1e-6||t>1.000001)return;
      const s=u[0]+(v[0]-u[0])*t,z=u[2]+(v[2]-u[2])*t;
      if(s<lo){lo=s;z0=z}if(s>hi){hi=s;z1=z}
     };
     edge(a,b);edge(b,c);edge(c,a);
     if(hi>lo+1e-7&&hi>0&&lo<len)rows[r].push([lo,hi,z0,z1]);
    }
   }
   // Keep centre triangle boundaries for interpolating real paving heights.
   let spans:Span[]=[[0,len,0,0]];
   for(const r of [0,4,1,3,2]){
    const next:Span[]=[];
    let k=0,prev=-Infinity;
    for(const [a,b,z,h] of rows[r].sort(byStart)){
     const l=Math.max(a,prev);if(b<=l)continue;prev=b;
     while(k<spans.length&&spans[k][1]<=l)k++;
     for(let m=k;m<spans.length&&spans[m][0]<b;m++){
      const lo=Math.max(l,spans[m][0]),hi=Math.min(b,spans[m][1]);
      if(hi-lo<1e-7)continue;
      const tail=next[next.length-1];
      if(r!==2&&tail&&tail[1]+EPS>=lo)tail[1]=hi;
      else next.push([lo,hi,z+(h-z)*(lo-a)/(b-a),z+(h-z)*(hi-a)/(b-a)]);
     }
    }
    spans=next;if(!spans.length)break;
   }
   for(const [a,b,z,h] of spans){
    const last=points[points.length-1],ax=x+a*ux,ay=y+a*uy;
    if(last&&(Math.hypot(ax-last[0],ay-last[1])>EPS||Math.abs(z-last[2])>.23))flush();
    if(!points.length)points.push([ax,ay,z]);
    points.push([x+b*ux,y+b*uy,h]);length+=b-a;
   }
   if(!spans.length||spans[spans.length-1][1]<len-EPS)flush();
  }
  flush();
 }
 return out;
}