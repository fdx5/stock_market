/** Self-contained factory: the same geometry rules can run in the scene and its
 * classic JSONP worker without duplicating road normals, clipping or lifts. */
export function surfaceGeometryRules(){
  // (the neighbours on each side that are another place: a line repeating a point — the survey's
  // centre lines often do — had a zero direction on one side there, its miter three times the
  // width or none at all, and its paint tapered to a point or flared between those vertices)
  const miters=(pts:number[][],road?:{width:number;deckJoins?:number[][]},withTaper=false)=>{
    const axes=pts.map((p,i)=>{
    let j=i-1;while(j>=0&&Math.abs(pts[j][0]-p[0])+Math.abs(pts[j][1]-p[1])<1e-3)j--;
    let m=i+1;while(m<pts.length&&Math.abs(pts[m][0]-p[0])+Math.abs(pts[m][1]-p[1])<1e-3)m++;
    if(j<0&&m>=pts.length)return [0,1];
    const a=j>=0?pts[j]:null,b=m<pts.length?pts[m]:null;
    let ax=a?p[0]-a[0]:0,ay=a?p[1]-a[1]:0,bx=b?b[0]-p[0]:0,by=b?b[1]-p[1]:0;
    if(!a){ax=bx;ay=by;}if(!b){bx=ax;by=ay;}
    const al=Math.hypot(ax,ay)||1,bl=Math.hypot(bx,by)||1;
    let nx=-ay/al-by/bl,ny=ax/al+bx/bl,l=Math.hypot(nx,ny);if(l<1e-5){nx=-by/bl;ny=bx/bl;l=1;}
    nx/=l;ny/=l;const scale=Math.min(3,1/Math.max(1/3,nx*(-by/bl)+ny*(bx/bl)));
    return [nx*scale,ny*scale];
    });
    if(!road?.deckJoins?.length||pts.length<2||!(road.width>0))return axes;
    const factors=new Float64Array(pts.length).fill(1);
    for(const [x,y,nx,ny,width] of road.deckJoins){
      const start=Math.hypot(pts[0][0]-x,pts[0][1]-y)<.06;
      const k=start?0:pts.length-1;
      if(Math.hypot(pts[k][0]-x,pts[k][1]-y)>=.06)continue;
      const dir=start?1:-1;
      const dx=pts[k+dir][0]-x,dy=pts[k+dir][1]-y;
      const sign=(dx*ny-dy*nx)*dir<0?-1:1;
      axes[k]=[nx*sign,ny*sign];
      if(width<=road.width)continue;
      // Keep the surveyed centreline fixed. Broaden the narrower approach
      // gradually, with zero width derivative at the join and far end.
      const length=Math.max(12,8*(width-road.width));
      let d=0;
      for(let i=k;i>=0&&i<pts.length&&d<length;i+=dir){
        const t=1-d/length;
        factors[i]=Math.max(factors[i],1+(width/road.width-1)*t*t*(3-2*t));
        const next=pts[i+dir];
        if(next)d+=Math.hypot(next[0]-pts[i][0],next[1]-pts[i][1]);
      }
    }
    // Carry the widening through tile cuts for structural offsets only.
    // Asphalt and paint keep their original two-component normals.
    return axes.map(([x,y],i)=>withTaper
      ? [x*factors[i],y*factors[i],factors[i]]
      : [x*factors[i],y*factors[i]]);
  };
  // The road width widens, but the formwork and drip lip do not.
  // Undo only the taper in the overhang, preserving the bend's miter.
  const deckOffset=(half:number,overhang:number,scale=1)=>half+overhang/scale;
  // Normalised offsets on the same widening strip as the asphalt. The
  // existing lanes keep their order from the left. An extra lane opens
  // from the right shoulder only when the next survey confirms it.
  const taperPaint=(road:{line:number[][];width:number;deckJoins?:number[][]},lanes:number,total:number)=>{
    if(!road.deckJoins?.length||!road.line.length||!(lanes>0))return;
    const w=road.width,h=w*.5;
    const runs:{at:number;span:number;ratio:number;add:boolean}[]=[];
    for(const [x,y,,,width,count] of road.deckJoins){
      if(!(width>w))continue;
      const first=road.line[0],last=road.line[road.line.length-1];
      const at=Math.hypot(first[0]-x,first[1]-y)<.06?0:total;
      if(at&&Math.hypot(last[0]-x,last[1]-y)>=.06)continue;
      runs.push({at,span:Math.max(12,8*(width-w)),ratio:width/w,add:count===lanes+1});
    }
    if(!runs.length)return;
    const extra=runs.some(r=>r.add);
    const offset=(s:number,off:number)=>{
      let scale=1,open=0;
      for(const r of runs){
        const t=Math.max(0,1-Math.abs(s-r.at)/r.span);
        const a=t*t*(3-2*t);
        scale=Math.max(scale,1+(r.ratio-1)*a);
        if(r.add)open=Math.max(open,a);
      }
      // 30 cm of clear pavement beyond the continuous shoulder line.
      if(Math.abs(Math.abs(off)-h+.3)<.001)return Math.sign(off)*(h-.3/scale);
      if(off===-h)return open<.16?null:-h+w*open/(lanes+1);
      return off+(h-off)*open/(lanes+1);
    };
    // Keep UV.x physical for shoulder dust and grates. The fractional
    // quarter of a negative, untagged layout carries the lane opening.
    // Rounding still gives the same material and integer lane count.
    const asphalt=(s:number)=>-lanes-.25*(offset(s,0)??0)*(lanes+1)/h;
    return {extra,offset,asphalt};
  };
  const along=(pts:number[][],x:number,y:number)=>{let best=Infinity,d=0,s=0,total=0,px=x,py=y;
    for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(!len)continue;const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(len*len))),distance=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);if(distance<best){best=distance;d=s+t*len;px=a[0]+t*dx;py=a[1]+t*dy;}s+=len;}total=s;return {distance:best,along:d,total,x:px,y:py};
  };
  type Support={h:number;d:number};
  const supports=new WeakMap<object,WeakMap<(x:number,y:number)=>number,WeakMap<number[][],Support[]>>>();
  const profileHeight=(pts:number[][],x:number,y:number,ground:(x:number,y:number)=>number,water?:(x:number,y:number)=>number|null,canSample?:(x:number,y:number)=>boolean,revision?:object)=>{
    const a=pts[0],b=pts[pts.length-1],p=along(pts,x,y);
    // Official structure links can end inside water. Sample dry bank support along
    // each source endpoint's outward tangent, without changing the road's XY or
    // inventing a fixed clearance. The same full-link anchors work across tiles.
    const bank=(end:number[],inside:number[])=>{
      const initial=ground(end[0],end[1]);
      const level=water?.(end[0],end[1]);
      if(level==null)return {h:initial,d:0};
      const dx=end[0]-inside[0],dy=end[1]-inside[1],len=Math.hypot(dx,dy);
      if(!len)return {h:initial,d:0};
      for(let d=4;d<=300;d+=4){const bx=end[0]+dx*d/len,by=end[1]+dy*d/len;
        if(canSample&&!canSample(bx,by))break;
        const h=ground(bx,by);
        if(!Number.isFinite(h))break;
        if(water!(bx,by)===null&&h>level)return {h,d};
      }
      return {h:initial,d:0};
    };
    let profiles:WeakMap<number[][],Support[]>|undefined;
    if(revision){let grounds=supports.get(revision);if(!grounds){grounds=new WeakMap();supports.set(revision,grounds);}profiles=grounds.get(ground);if(!profiles){profiles=new WeakMap();grounds.set(ground,profiles);}}
    let pair=profiles?.get(pts);
    if(!pair){pair=[bank(a,pts[1]),bank(b,pts[pts.length-2])];profiles?.set(pts,pair);}
    const [left,right]=pair;
    return left.h+(right.h-left.h)*(p.along+left.d)/(p.total+left.d+right.d||1);
  };
  /** A chained bridge's deck (bridgeChains.ts): its stations `s` (m along `line`) and heights. */
  const profileAt=(line:number[][],st:number[],z:number[],x:number,y:number)=>{
    const d=along(line,x,y).along;let lo=0,hi=st.length-1;
    if(d<=st[0])return z[0];if(d>=st[hi])return z[hi];
    while(hi-lo>1){const m=(lo+hi)>>1;if(st[m]<=d)lo=m;else hi=m;}
    return z[lo]+(z[hi]-z[lo])*(d-st[lo])/((st[hi]-st[lo])||1);
  };
  const clipSegment=(a:number[],b:number[],box:number[])=>{
    const dx=b[0]-a[0],dy=b[1]-a[1];let lo=0,hi=1;
    for(const[p,q]of [[-dx,a[0]-box[0]],[dx,box[2]-a[0]],[-dy,a[1]-box[1]],[dy,box[3]-a[1]]]){if(Math.abs(p)<1e-8){if(q<0)return null;}else if(p<0)lo=Math.max(lo,q/p);else hi=Math.min(hi,q/p);}
    return hi-lo>1e-8?{lo,hi,a:[a[0]+dx*lo,a[1]+dy*lo],b:[a[0]+dx*hi,a[1]+dy*hi]}:null;
  };
  /** A parallel source strip wholly replaced by a confirmed continuous deck.
   * Reject transverse roads, separate carriageways and every point past a bank. */
  const deckCoversLine=(line:number[][],deck:number[][],half:number)=>{
    if(line.length<2||deck.length<2)return false;
    for(let k=1;k<line.length;k++){
      const a=line[k-1],b=line[k],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);if(!length)continue;
      const count=Math.max(1,Math.ceil(length/8));
      for(let n=0;n<=count;n++){
        const x=a[0]+dx*n/count,y=a[1]+dy*n/count;let distance=Infinity,tx=0,ty=0,station=0,segment=0;
        for(let i=1;i<deck.length;i++){
          const p=deck[i-1],q=deck[i],ex=q[0]-p[0],ey=q[1]-p[1],l=Math.hypot(ex,ey);if(!l)continue;
          const raw=((x-p[0])*ex+(y-p[1])*ey)/(l*l),t=Math.max(0,Math.min(1,raw)),d=Math.hypot(x-p[0]-ex*t,y-p[1]-ey*t);
          if(d<distance){distance=d;tx=ex/l;ty=ey/l;station=raw;segment=i;}
        }
        if(distance>half+.2||Math.abs(tx*dx+ty*dy)/length<.9||segment===1&&station<-.001||segment===deck.length-1&&station>1.001)return false;
      }
    }return true;
  };
  // NGII continuous topographic map, A0020000. RDQ006 says only "paved".
  // Neither a narrow width, a missing lane count nor RDD009 implies dirt.
  type Survey = {pvqt?:string;rddv?:string};
  const registered=(width:number,lanes:number,s:Survey)=>
    width>=3.5||lanes>=1||(width>=1 && (s.rddv==='RDD009'||s.pvqt==='RDQ005'||s.pvqt==='RDQ006'));
  const loose=(s:Survey)=>s.pvqt==='RDQ005';
  const alley=(width:number,lanes:number)=>lanes<=1 && width>0 && width<5.6;
  // UV.x is the normalized lateral coordinate. UV.y is constant on each
  // triangle, including clipped ones. Keep the original signed lane layout
  // in the low five bits and use decimetres for narrow/special surfaces.
  const streetLayout=(s:Survey,width:number,lanes:number,oneway?:boolean)=>{
    const material=loose(s)?2:s.pvqt==='RDQ003'?3:s.pvqt==='RDQ004'?4:alley(width,lanes)?1:0;
    const count=width>=2.4?Math.max(1,Math.min(31,Math.round(lanes))):0;
    const tag=material?640*(material-1)+Math.max(1,Math.min(600,Math.round(width*10))):0;
    return (oneway||count===1?-1:1)*(count+32*tag);
  };
  // Positive offsets face the start. Keep the extra lane of an odd count
  // on the forward side, with each direction confined to its carriageway.
  const laneLayout=(w:number,lanes:number,oneway=false)=>{
    const split=!oneway&&lanes>=2;
    const fwd=split?Math.ceil(lanes/2):Math.max(1,lanes);
    const rev=split?lanes-fwd:0;
    return {fwd,rev,forwardWidth:(split?w/2:w)/fwd,reverseWidth:rev?w/2/rev:0};
  };
  // Local east, north, up. Sample the same a-c diagonal as the slab mesh.
  // Centreline height alone leaves daylight on banking or longitudinal grades.
  const pierShell=(x:number,y:number,foot:number,nominal:number,half:number,
      nx:number,ny:number,slabs:number[][][],
      quad:(a:number[],b:number[],c:number[],d:number[])=>void)=>{
    const length=Math.hypot(nx,ny);
    if(length<1e-6){nx=0;ny=1;}else{nx/=length;ny/=length;}
    const height=(px:number,py:number)=>{
      for(const slab of slabs)for(let t=1;t<=2;t++){
        const a=slab[0],b=slab[t],c=slab[t+1];
        const u=b[0]-a[0],v=b[1]-a[1],s=c[0]-a[0],r=c[1]-a[1],det=u*r-v*s;
        if(Math.abs(det)<1e-8)continue;
        const j=((px-a[0])*r-(py-a[1])*s)/det;
        const k=(u*(py-a[1])-v*(px-a[0]))/det;
        if(j>=-1e-5&&k>=-1e-5&&j+k<=1.00001)return a[2]+j*(b[2]-a[2])+k*(c[2]-a[2]);
      }
      return nominal;
    };
    // Clip corners and keep the shoulder inside the existing 1.4 m road exclusion.
    // A small overlap buries the seam at changes of grade.
    const ring=(r:number,chamfer:number)=> {
      const l=r-chamfer;
      return [[-l,-r],[l,-r],[r,-l],[r,l],[l,r],[-l,r],[-r,l],[-r,-l]]
        .map(([u,v])=>[x+u*ny+v*nx,y-u*nx+v*ny]);
    };
    const cap=ring(half+.1,.17).map(([a,b])=>[a,b,height(a,b)+.06]);
    const shoulder=Math.min(...cap.map(p=>p[2]))-.52;
    const stem=ring(half,.07).map(([a,b])=>[a,b,shoulder]);
    const bottom=stem.map(([a,b])=>[a,b,foot]);
    for(let i=0;i<8;i++){
      const j=(i+1)%8;
      quad(bottom[i],bottom[j],stem[j],stem[i]);
      quad(stem[i],stem[j],cap[j],cap[i]);
    }
  };
  // Cross section in metres, measured from the outer slab edge.
  // Keep the toe inside the existing 300 mm allowance at tapered ramps.
  const parapetProfile=[[0,0],[0,.95],[-.036,1],[-.185,1],[-.219,.958],[-.243,.345],[-.3,.162],[-.3,0]];
  const parapet=(point:(end:number,height:number,offset:number)=>number[],
    emit:(a:number[],b:number[],c:number[],d:number[])=>void,capA:boolean,capB:boolean)=>{
    const row=(k:number)=>parapetProfile.map(([x,z])=>point(k,z,x));
    const a=row(0),b=row(1);
    for(let j=1;j<a.length;j++)emit(a[j-1],b[j-1],b[j],a[j]);
    // Close the exposed section at a ramp opening. Never extend a wall
    // across the opening or put coplanar caps on shared interior stations.
    for(const end of [0,1]){
      if(!(end?capB:capA))continue;
      const r=end?b:a;
      for(const [i,j,k,l] of [[0,1,4,5],[1,2,3,4],[0,5,6,7]]){
        if(end)emit(r[i],r[l],r[k],r[j]);else emit(r[i],r[j],r[k],r[l]);
      }
    }
  };
  // Raised hand grip on a pedestrian edge only. The same endpoint
  // sampler serves both world axes and the worker's east/north/up frame.
  // Post positions use the parent road station, never the tile boundary.
  const handrail=(point:(end:number,height:number,offset:number)=>number[],
    emit:(a:number[],b:number[],c:number[],d:number[])=>void,
    from:number,to:number,capA:boolean,capB:boolean)=>{
    let span=Math.abs(to-from);
    if(!Number.isFinite(span))return;
    if(span<.001||span>24){
      const p=point(0,1,-.11),q=point(1,1,-.11);
      span=Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2]);
      if(!Number.isFinite(span)||span<.001)return;
      to=from+span;
    }
    const cross=(end:number)=>[
      point(end,1.235,-.143),point(end,1.235,-.077),point(end,1.25,-.061),
      point(end,1.298,-.061),point(end,1.317,-.080),point(end,1.317,-.14),
      point(end,1.298,-.159),point(end,1.25,-.159)];
    const a=cross(0),b=cross(1);
    for(let i=0;i<8;i++){
      const j=(i+1)%8;
      emit(a[i],b[i],b[j],a[j]);
    }
    for(const end of [0,1]){
      if(!(end?capB:capA))continue;
      const p=end?b:a;
      for(const [i,j,k,l] of [[0,1,2,7],[7,2,3,6],[6,3,4,5]]){
        if(end)emit(p[i],p[l],p[k],p[j]);else emit(p[i],p[j],p[k],p[l]);
      }
    }
    const lo=Math.min(from,to),hi=Math.max(from,to);
    // Bound pathological projections at folded or duplicated link vertices.
    if(span>24)return;
    for(let s=Math.ceil((lo-1)/2)*2+1;s<hi;s+=2){
      const t=(s-from)/(to-from);
      const section=(z:number,r:number)=>{
        const sample=(u:number,v:number)=>{
          const p=point(0,z,v-.11),q=point(1,z,v-.11);
          return p.map((c,i)=>c+(q[i]-c)*Math.max(0,Math.min(1,t+u/span)));
        };
        return [sample(-r,-r),sample(r,-r),sample(r,r),sample(-r,r)];
      };
      const bottom=section(1,.061),flange=section(1.032,.061),stem=section(1.032,.031),head=section(1.235,.031);
      for(let i=0;i<4;i++){
        const j=(i+1)%4;
        emit(bottom[i],bottom[j],flange[j],flange[i]);
        emit(flange[i],flange[j],stem[j],stem[i]);
        emit(stem[i],stem[j],head[j],head[i]);
      }
    }
  };
  return {handrail,parapet,parapetProfile,pierShell,deckOffset,taperPaint,laneLayout,registered,loose,alley,streetLayout,miters,along,profileHeight,profileAt,clipSegment,deckCoversLine,surfaceLift:.08,paintLift:.16,step:3};
}
export const surfaceGeometry=surfaceGeometryRules();
