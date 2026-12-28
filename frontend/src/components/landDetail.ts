/** Self-contained functions serialized into the land-use worker. */
type Ring=[number,number][];
export function localTileFootprints(rings:Ring[],origin:[number,number],half:number){
  // The survey includes an extra 100 m for adjacent street constraints.
  // Retain complete boundary-crossing polygons, including the contact penumbra.
  const result:Ring[]=[],r=half+6;
  for(const ring of rings){
    if(ring.length<3)continue;
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(const [x,y] of ring){
      x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
    }
    if(!(x0<=origin[0]+r&&x1>=origin[0]-r&&y0<=origin[1]+r&&y1>=origin[1]-r))continue;
    result.push(ring.map(([x,y])=>[x-origin[0],y-origin[1]]));
  }
  return result;
}

/** Exposed alluvium by the channel, damp turf above it and drier grass
 * higher on the bank. Texture variation uses metres in the same frame as
 * the survey so moving to the next tile does not restart the pattern. */
export function bankColour(d:Uint8ClampedArray,k:number,rise:number,x:number,y:number){
  if(!Number.isFinite(rise)||d[k+3]!==255||d[k+1]<=d[k]||d[k+1]<=d[k+2])return;
  // Non-periodic, two-scale value noise. Adjacent parcels and tiles
  // sample the same continuous field in projected metres.
  function hash(a:number,b:number){
    let h=Math.imul(a,374761393)+Math.imul(b,668265263);
    h=Math.imul(h^(h>>>13),1274126177);
    return (h^(h>>>16))/2147483648;
  }
  function noise(a:number,b:number){
    const i=Math.floor(a),j=Math.floor(b);
    const u=a-i,v=b-j,f=u*u*(3-2*u),g=v*v*(3-2*v);
    const p=hash(i,j),q=hash(i,j+1);
    return (1-g)*(p+(hash(i+1,j)-p)*f)+g*(q+(hash(i+1,j+1)-q)*f);
  }
  const patches=noise(.087*x+.041*y,.073*y-.035*x);
  const clumps=noise(.59*x-.21*y+patches,.48*y+.28*x);
  const z=rise+.24*patches+.09*clumps;
  const sediment=Math.max(0,Math.min(1,(1.24-z)*1.8));
  const dry=Math.max(0,Math.min(1,(z-1.5)*.5));
  const v=11*patches+6*clumps;
  d[k]=84+dry*33+sediment*41+v;
  d[k+1]=109+dry*19+sediment*3+v;
  d[k+2]=67+dry*10+sediment*21+v*.7;
}

/** Finish a cadastral school parcel while its complete path (holes
 * included) is current. No invented sports markings or collision shapes. */
export function schoolSurface(ctx:OffscreenCanvasRenderingContext2D,ring:number[][],half:number,size:number,lawn:string){
  if(ring.length<3||half<=0)return;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const [x,y] of ring){
    x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
  }
  const span=Math.min(x1-x0,y1-y0);
  if(!(span>2&&x0<half&&y0<half&&x1>-half&&y1>-half))return;
  const m=size/(2*half),cx=(half+(x0+x1)*.5)*m,cy=(half-(y0+y1)*.5)*m;
  const reach=Math.min(1,span/94);
  ctx.save();ctx.clip('evenodd');ctx.lineJoin='round';
  ctx.strokeStyle=lawn;
  for(const [w,alpha] of [[17,.15],[12,.25],[8,.38],[5,.53],[2.6,.82]]){
    ctx.globalAlpha=alpha;ctx.lineWidth=2*w*reach*m;ctx.stroke();
  }
  const dust=ctx.createRadialGradient(cx,cy,0,cx,cy,span*.48*m);
  dust.addColorStop(0,'rgba(224,202,159,.59)');dust.addColorStop(.68,'rgba(211,181,137,.24)');
  dust.addColorStop(1,'rgba(220,192,151,0)');
  ctx.globalAlpha=1;ctx.fillStyle=dust;ctx.fillRect(0,0,size,size);
  // Compacted soil has broad worn patches, not a regular repeating grid.
  let seed=1+Math.round(span*10)%65536;
  const random=()=>{seed=seed*16807%2147483647;return seed/2147483647;};
  const count=Math.min(1200,Math.floor((x1-x0)*(y1-y0)/12));
  for(let i=0;i<count;i++){
    const px=(half+x0+random()*(x1-x0))*m,py=(half-y0-random()*(y1-y0))*m;
    const a=.5+random()*1.85,b=.28+random()*.84,angle=random()*Math.PI;
    if(px<-a*m||px>size+a*m||py<-a*m||py>size+a*m)continue;
    ctx.fillStyle=i%3?'#836b51':'#efd3a4';ctx.globalAlpha=.075;
    ctx.beginPath();ctx.ellipse(px,py,a*m,b*m,angle,0,2*Math.PI);ctx.fill();
  }
  ctx.restore();
}

/** Provisional colour only. Use the already admitted footprint extents
 * and DEM slopes, without inferring roads or water from missing features.
 * The final parcel material ignores this attribute. Skirts sample the
 * same plan coordinates as the edge they extend. */
export function reliefColours(pos:Float32Array,normals:Float32Array,rings:number[][][],cell:number,row:number){
  const cover=new Uint8Array(row*row),colours=new Float32Array(pos.length);
  const ox=pos[0],oy=pos[1];
  for(const ring of rings){
    if(ring.length<3)continue;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(const p of ring){
      x0=Math.min(x0,p[0]);x1=Math.max(x1,p[0]);y0=Math.min(y0,p[1]);y1=Math.max(y1,p[1]);
    }
    const i0=Math.max(0,Math.round((x0-ox)/cell)),i1=Math.min(row-1,Math.round((x1-ox)/cell));
    const j0=Math.max(0,Math.round((y0-oy)/cell)),j1=Math.min(row-1,Math.round((y1-oy)/cell));
    if(i0>i1||j0>j1)continue;
    for(let j=j0;j<=j1;j++)cover.fill(1,j*row+i0,j*row+i1+1);
  }
  for(let k=0;k<pos.length;k+=3){
    const x=pos[k],y=pos[k+1],i=Math.round((x-ox)/cell),j=Math.round((y-oy)/cell);
    const neighbours=(i?cover[j*row+i-1]:0)+(i+1<row?cover[j*row+i+1]:0)
      +(j?cover[(j-1)*row+i]:0)+(j+1<row?cover[(j+1)*row+i]:0);
    const built=Math.min(1,cover[j*row+i]*.86+neighbours*.17);
    const slope=Math.min(1,Math.max(0,(1-normals[k+2])*16));
    const tone=1+.096*Math.sin(x*.14+y*.23)+.067*Math.sin(x*.29-y*.11);
    colours[k]=tone*(.142-.086*slope+(.078+.086*slope)*built);
    colours[k+1]=tone*(.17-.054*slope+(.035+.054*slope)*built);
    colours[k+2]=tone*(.064-.015*slope+(.116+.015*slope)*built);
  }
  return colours;
}
