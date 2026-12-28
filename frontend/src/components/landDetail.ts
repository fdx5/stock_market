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
  const patches=Math.sin(x*.23+y*.12+Math.sin(y*.45)*.9)*Math.cos(y*.29-x*.11);
  const clumps=Math.sin(x*1.64+y*.3)*Math.cos(y*2.33+x*.6);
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
