/** Final paved triangles in survey coordinates (east, north, up).
 * Used only during tile assembly. Roots get a clearance disk, including
 * turning wedges, the far end of a segment and roads from other links. */
export function pavedRoots(surface:{position:ArrayLike<number>;index:ArrayLike<number>}|null|undefined,margin=.45){
  if(!surface)return ()=>false;
  const {position:p,index}=surface,grid=new Map<number,number[]>();
  const key=(i:number,j:number)=>i*1048576+j,cell=12;
  for(let n=0;n<index.length;n+=3){
    const a=index[n]*3,b=index[n+1]*3,c=index[n+2]*3;
    const x0=Math.floor((Math.min(p[a],p[b],p[c])-margin)/cell),x1=Math.floor((Math.max(p[a],p[b],p[c])+margin)/cell);
    const y0=Math.floor((Math.min(p[a+1],p[b+1],p[c+1])-margin)/cell),y1=Math.floor((Math.max(p[a+1],p[b+1],p[c+1])+margin)/cell);
    if(!Number.isFinite(x0+x1+y0+y1)||x1-x0>100||y1-y0>100)continue;
    for(let i=x0;i<=x1;i++)for(let j=y0;j<=y1;j++){
      const k=key(i,j),bucket=grid.get(k);
      if(bucket)bucket.push(n);else grid.set(k,[n]);
    }
  }
  const edge=(x:number,y:number,dx:number,dy:number)=>{
    const t=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
    return (x+dx*t)**2+(y+dy*t)**2<=margin*margin;
  };
  return (x:number,y:number)=>{
    const bucket=grid.get(key(Math.floor(x/cell),Math.floor(y/cell)));
    if(!bucket)return false;
    for(const n of bucket){
      const a=index[n]*3,b=index[n+1]*3,c=index[n+2]*3;
      const ax=p[a]-x,ay=p[a+1]-y,bx=p[b]-x,by=p[b+1]-y,cx=p[c]-x,cy=p[c+1]-y;
      if(Math.min(ax,bx,cx)>margin||Math.max(ax,bx,cx)<-margin||Math.min(ay,by,cy)>margin||Math.max(ay,by,cy)<-margin)continue;
      const l=ax*by-ay*bx,m=bx*cy-by*cx,r=cx*ay-cy*ax;
      if(Math.abs(l+m+r)>1e-9&&(Math.min(l,m,r)>=0||Math.max(l,m,r)<=0))return true;
      if(edge(ax,ay,bx-ax,by-ay)||edge(bx,by,cx-bx,cy-by)||edge(cx,cy,ax-cx,ay-cy))return true;
    }
    return false;
  };
}

/** The shared view emits a non-indexed, Y-up bridge deck. */
export function deckFootprint(vertices:{count:number;getX:(i:number)=>number;getZ:(i:number)=>number}){
  const position=new Float32Array(vertices.count*3),index=new Uint32Array(vertices.count);
  for(let i=0;i<vertices.count;i++){
    position[i*3]=vertices.getX(i);
    position[i*3+1]=-vertices.getZ(i);
    index[i]=i;
  }
  return {position,index};
}
