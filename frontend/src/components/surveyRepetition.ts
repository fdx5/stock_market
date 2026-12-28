import type * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

/** A compact architectural observation in the measured model's local
 * metres. No atlas coordinates, image samples or per-pixel masks survive. */
export type WallRepeat={
  x:number;y:number;tx:number;ty:number;bottom:number;top:number;
  span:number;count:number;phase:number;
};
type Rectangle=Omit<WallRepeat,'count'|'phase'>&{
  u:number;v:number;ux:number;vx:number;uz:number;vz:number;mask:number;
};

/** Test for a repetitive row of dark openings. A strong harmonic in
 * one strip alone can be a signboard, tree, or shadow. Require support
 * for the same frequency and phase independently above and below. */
export function repeatOf(a:Float32Array,b:Float32Array,width:number){
  const n=a.length;
  if(n<16||b.length!==n||width<6)return;
  const centre=(p:Float32Array)=>{
    let sum=0,energy=0;
    for(let i=0;i<n;i++)sum+=p[i];
    for(let i=0;i<n;i++)energy+=(p[i]-sum/n)**2;
    return {avg:sum/n,energy};
  };
  const lower=centre(a),upper=centre(b);
  if(Math.min(lower.energy,upper.energy)<n*5.5**2)return;
  let quality=0,second=0,phase=0,count=0;
  const end=Math.min(24,Math.floor(n/3.2),Math.floor(width/1.44));
  for(let k=Math.max(3,Math.ceil(width/4.6));k<=end;k++){
    let ax=0,ay=0,bx=0,by=0;
    // Step a complex sinusoid across the rectified row. Two trig
    // evaluations per candidate frequency, independent of pixel count.
    const theta=Math.PI*k/n,c=Math.cos(theta),s=Math.sin(theta),dx=1-2*s*s,dy=2*s*c;
    let x=c,y=s;
    for(let i=0;i<n;i++){
      const l=a[i]-lower.avg,h=b[i]-upper.avg;
      ax+=x*l;ay+=y*l;bx+=x*h;by+=y*h;
      const next=x*dx-y*dy;y=x*dy+y*dx;x=next;
    }
    const m=ax*ax+ay*ay,t=bx*bx+by*by;
    if(ax<=0||bx<=0||ax*bx+ay*by<.89*Math.sqrt(m*t))continue;
    const score=2/n*Math.min(m/lower.energy,t/upper.energy);
    if(score<=quality){second=Math.max(second,score);continue;}
    second=quality;quality=score;count=k;
    phase=Math.atan2(ay+by,ax+bx)/(2*Math.PI);
  }
  if(quality<.32||quality<second*1.5||Math.abs(phase)>.149)return;
  return {count,phase};
}

/** Rectify only intact vertical rectangles with a consistent, single
 * affine atlas transform on both halves. Work is bounded to the four
 * largest eligible faces, regardless of the survey's tessellation. */
export function surveyRepeats(g:THREE.BufferGeometry,px:Uint8ClampedArray,S:number){
  const pos=g.getAttribute('position'),uv=g.getAttribute('uv'),ix=g.index;
  if(!pos||!uv||!ix||ix.count>2400||px.length!==S*S*4)return;
  const halves=new Map<string,Rectangle>();
  for(let i=0;i<ix.count;i+=3){
    for(let j=0;j<3;j++){
      const a=ix.getX(i+j),b=ix.getX(i+(j+1)%3),c=ix.getX(i+(j+2)%3);
      const x=pos.getX(a),y=pos.getY(a),h=pos.getZ(a);
      if(Math.abs(pos.getZ(b)-h)>.012)continue;
      const dx=pos.getX(b)-x,dy=pos.getY(b)-y,span=Math.hypot(dx,dy),dz=pos.getZ(c)-h;
      if(span<6||span>70||Math.abs(dz)<5.2)continue;
      const fromA=Math.hypot(pos.getX(c)-x,pos.getY(c)-y)<.012;
      if(!fromA&&Math.hypot(pos.getX(c)-pos.getX(b),pos.getY(c)-pos.getY(b))>=.012)continue;
      const up=dz>0,l=up?a:b,r=up?b:a,base=fromA?a:b;
      const ux=uv.getX(r)-uv.getX(l),vx=uv.getY(r)-uv.getY(l);
      const uz=(uv.getX(c)-uv.getX(base))*Math.sign(dz),vz=(uv.getY(c)-uv.getY(base))*Math.sign(dz);
      const u=uv.getX(l)-(up?0:uz),v=uv.getY(l)-(up?0:vz);
      const w=Math.hypot(ux,vx),height=Math.hypot(uz,vz);
      if(!(w*S>=16&&height*S>=10&&Math.abs(ux*vz-uz*vx)>.85*w*height))continue;
      const left=pos.getX(l),front=pos.getY(l);
      const bottom=Math.min(h,h+dz),top=Math.max(h,h+dz);
      const key=[left,front,pos.getX(r),pos.getY(r),bottom,top].map(v=>Math.round(v*100)).join(',');
      const half=halves.get(key);
      const mask=(up?1:2)|(base===l?4:8);
      if(!half){
        halves.set(key,{x:left,y:front,tx:(pos.getX(r)-left)/span,ty:(pos.getY(r)-front)/span,
          bottom,top,span,u,v,ux,vx,uz,vz,mask});
      }else if((half.mask|mask)===15&&
        Math.max(Math.abs(u-half.u),Math.abs(v-half.v),Math.abs(ux-half.ux),Math.abs(vx-half.vx),
          Math.abs(uz-half.uz),Math.abs(vz-half.vz))*S<.8)half.mask=15;
      break;
    }
  }
  const area=(p:Rectangle)=>p.span*(p.top-p.bottom);
  const result:WallRepeat[]=[];
  for(const face of [...halves.values()].filter(f=>f.mask===15).sort((a,b)=>area(b)-area(a)).slice(0,4)){
    const {x,y,tx,ty,bottom,top,span,u,v,ux,vx,uz,vz}=face;
    const width=Math.min(80,Math.floor(Math.hypot(ux,vx)*S));
    const a=new Float32Array(width),b=new Float32Array(width);
    let rejected=0;
    for(let j=0;j<12;j++){
      const t=.22+.675*(j+.5)/12;
      for(let i=0;i<width;i++){
        const s=(i+.5)/width;
        const col=Math.floor((u+s*ux+t*uz)*S),row=Math.floor((v+s*vx+t*vz)*S);
        if(!(col>=0&&col<S&&row>=0&&row<S)){rejected++;continue;}
        const off=(row*S+col)*4,R=px[off],G=px[off+1],B=px[off+2];
        if(px[off+3]<250||G>R+16&&G>B+7)rejected++;
        (j<6?a:b)[i]+=Math.max(30,Math.min(224,.3*R+.6*G+.1*B))/6;
      }
    }
    if(rejected>width*.48)continue;
    const repeat=repeatOf(a,b,span);
    if(repeat)result.push({x,y,tx,ty,bottom,top,span,...repeat});
  }
  return result.length?result:undefined;
}

/** If the atlas is inconclusive, avoid bisecting windows at corners.
 * Fit an integer module count only to a complete planar rectangle. This
 * is a geometric estimate, never an observation of the actual windows.
 * The source mesh is already cut at the roof line, so a side can have
 * many triangles even on a small two-storey building. */
export function fitSurveyOpenings(walls:THREE.BufferGeometry,p:BuildingAppearance){
  const pos=walls.getAttribute('position'),uv=walls.getAttribute('uv'),n=walls.getAttribute('normal');
  if(walls.index||!pos||!uv||!n||pos.count>1800||p.floors<2||p.style==='apt'||
    p.finish>=4||p.layout===4||!(p.bay>1))return 0;
  type Side={i:number;a:number;b:number;lo:number;hi:number;area:number};
  type Plane={nx:number;ny:number;d:number;sides:Side[]};
  const planes=new Map<number,Plane>();
  for(let i=0;i+2<pos.count;i+=3){
    if(Math.abs(n.getZ(i))>.004)continue;
    const nx=n.getX(i),ny=n.getY(i),x=pos.getX(i),y=pos.getY(i);
    const d=x*nx+y*ny;
    // Use the same tangent on both sides of every triangle seam.
    const key=(Math.round(Math.atan2(ny,nx)*1000)*1e7)+Math.round(d*40);
    let plane=planes.get(key);
    if(!plane){plane={nx,ny,d,sides:[]};planes.set(key,plane);}
    const {nx:u,ny:v}=plane;
    const a=u*y-v*x,b=u*pos.getY(i+1)-v*pos.getX(i+1),c=u*pos.getY(i+2)-v*pos.getX(i+2);
    const A=pos.getZ(i),B=pos.getZ(i+1),C=pos.getZ(i+2);
    if(!Number.isFinite(a+b+c+A+B+C+d))continue;
    plane.sides.push({i,a:Math.min(a,b,c),b:Math.max(a,b,c),lo:Math.min(A,B,C),hi:Math.max(A,B,C),
      area:Math.abs((b-a)*(C-A)-(c-a)*(B-A))*.5});
  }
  let changed=0;
  for(const {nx,ny,d,sides} of planes.values()){
    if(sides.length<2)continue;
    sides.sort((a,b)=>a.a-b.a);
    for(let i=0,end=0;i<sides.length;i=end){
      const start=sides[i].a;
      let right=start,lo=Infinity,hi=-Infinity,area=0;
      for(;end<sides.length&&sides[end].a<=right+.006;end++){
        const s=sides[end];
        right=Math.max(right,s.b);lo=Math.min(lo,s.lo);hi=Math.max(hi,s.hi);area+=s.area;
      }
      const width=right-start,cells=Math.round(width/p.bay),pitch=width/cells;
      if(end-i<2||width<5||width>48||hi-lo<4.1||cells<2||
         pitch<Math.max(p.style==='villa'?1.91:1.45,p.bay*.88)||pitch>p.bay*1.12||
         Math.abs(area-width*(hi-lo))>.004*width*(hi-lo))continue;
      const offset=(value:number)=>Math.abs(value/p.bay-Math.round(value/p.bay));
      let clipped=false,valid=true;
      for(let row=i;row<end&&valid;row++){
        const k=sides[row].i;
        if(walls.userData.observedWidths?.has(k)){valid=false;break;}
        for(let j=k;j<k+3;j++){
          const x=pos.getX(j),y=pos.getY(j),u=nx*y-ny*x;
          if(Math.abs(nx*x+ny*y-d)>.017){valid=false;break;}
          if((u-start<.01||right-u<.01)&&offset(uv.getX(j))>.145)clipped=true;
        }
      }
      if(!valid||!clipped)continue;
      const widths:Map<number,number>=walls.userData.observedWidths??=new Map();
      for(let row=i;row<end;row++){
        const k=sides[row].i;
        widths.set(k,pitch);changed++;
        for(let j=k;j<k+3;j++){
          const run=nx*pos.getY(j)-ny*pos.getX(j)-start;
          uv.setX(j,run*(p.bay/pitch));
        }
      }
    }
  }
  return changed;
}

/** Apply only to the observed face. The geometry has already been shifted
 * into scene space; bring both the survey and wall into the same frame.
 * Sill cuts and door placement consume this same corrected horizontal UV. */
export function alignObservedBays(walls:THREE.BufferGeometry|null,p:BuildingAppearance,
  repeats:WallRepeat[]|undefined,z0:number,ox:number,oy:number){
  if(!walls||walls.index||p.style==='apt'||p.finish>=4||p.layout===4)return 0;
  if(!repeats?.length)return fitSurveyOpenings(walls,p);
  const pos=walls.getAttribute('position'),uv=walls.getAttribute('uv'),norm=walls.getAttribute('normal');
  if(!pos||!uv||!norm)return 0;
  let changed=0;
  for(const f of repeats){
    const pitch=f.span/f.count;
    if(pitch<Math.max(p.style==='villa'?1.91:1.5,.7*p.bay)||pitch>1.5*p.bay)continue;
    const along=(k:number)=>(pos.getX(k)-ox-f.x)*f.tx+(pos.getY(k)-oy-f.y)*f.ty;
    const inside=(k:number)=>{
      const lateral=(pos.getX(k)-ox-f.x)*f.ty-(pos.getY(k)-oy-f.y)*f.tx;
      const h=pos.getZ(k)-z0;
      return Math.abs(lateral)<.028&&h>=f.bottom-.034&&h<=f.top+.034&&along(k)>=-.03&&along(k)<=f.span+.03;
    };
    for(let i=0;i+2<pos.count;i+=3){
      if(norm.getX(i)*f.ty-norm.getY(i)*f.tx<.999||!inside(i)||!inside(i+1)||!inside(i+2))continue;
      const pitches:Map<number,number>=walls.userData.observedWidths??=new Map();
      pitches.set(i,pitch);changed++;
      for(let j=i;j<i+3;j++)uv.setX(j,(along(j)/pitch-f.phase)*p.bay);
    }
  }
  return changed;
}
