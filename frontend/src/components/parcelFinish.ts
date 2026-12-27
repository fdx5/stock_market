/** Cadastral roads and forests may enclose entire blocks. Preserve their
 * inner rings in every raster, regardless of winding or paint order.
 * Call fill/clip with evenodd afterwards. Also used in a classic worker. */
export function parcelPath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  outer: number[][], holes: number[][][] | undefined,
  X: (x:number)=>number, Y: (y:number)=>number,
) {
  ctx.beginPath();
  const trace = (ring: number[][]) => {
    if (ring.length<3) return;
    ctx.moveTo(X(ring[0][0]),Y(ring[0][1]));
    for (let i=1;i<ring.length;i++) ctx.lineTo(X(ring[i][0]),Y(ring[i][1]));
    ctx.closePath();
  };
  trace(outer);
  if (holes) for (const hole of holes) trace(hole);
}

/** Draw a finish in the parcel path already on the land-use canvas.
 * Boundaries and uses are surveyed. The internal patterns are illustrative,
 * never roads, collision shapes or parking availability. Self-contained for
 * the classic worker, with the same metre axes as the departure scene. */
export function parcelFinish(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  kind: string, ring: readonly (readonly number[])[], half: number, size: number,
) {
  const woods=kind==='임', crop=kind==='전'||kind==='답'||kind==='과';
  const parking=kind==='차', yard=kind==='장'||kind==='창'||kind==='주';
  if ((!woods&&!crop&&!parking&&!yard&&kind!=='대') || ring.length<3 || half<=0) return;
  let longest=0,dx=0,dy=0,twice=0;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const a=ring[j],b=ring[i],u=b[0]-a[0],v=b[1]-a[1];
    const d=u*u+v*v;
    if(d>longest){longest=d;dx=u;dy=v;}
    twice+=a[0]*b[1]-b[0]*a[1];
    x0=Math.min(x0,b[0]);x1=Math.max(x1,b[0]);
    y0=Math.min(y0,b[1]);y1=Math.max(y1,b[1]);
  }
  const area=Math.abs(twice)*.5, scale=size/(2*half);
  if(!(area>12 && longest>2) || x1 < -half || y1 < -half || x0 > half || y0 > half)return;
  // Leave the centre of a landscaped complex unpaved.
  if(kind==='대') {
    if(area<48)return;
    ctx.save();ctx.clip('evenodd');
    ctx.strokeStyle='rgba(51,44,37,.28)';ctx.lineWidth=Math.min(1.6,Math.sqrt(area)*.07)*scale;
    ctx.lineJoin='round';ctx.stroke();
    ctx.restore();return;
  }
  if(dx<0 || dx===0 && dy<0){dx=-dx;dy=-dy;}
  const len=Math.sqrt(longest),ux=dx/len,uy=dy/len;
  const cx=(x0+x1)/2,cy=(y0+y1)/2;
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const p of ring) {
    const a=(p[0]-cx)*ux+(p[1]-cy)*uy,b=(p[0]-cx)*uy-(p[1]-cy)*ux;
    left=Math.min(a,left);right=Math.max(a,right);
    top=Math.min(b,top);bottom=Math.max(b,bottom);
  }
  // Limit work to the visible canvas, including the radius of the largest patch.
  const extent=half*(Math.abs(ux)+Math.abs(uy))+16;
  const ox=-cx*ux-cy*uy,oy=-cx*uy+cy*ux;
  const firstX=Math.max(left,ox-extent),lastX=Math.min(right,ox+extent);
  const firstY=Math.max(top,oy-extent),lastY=Math.min(bottom,oy+extent);
  if(firstX>=lastX||firstY>=lastY)return;
  ctx.save();ctx.clip('evenodd');
  ctx.translate((half+cx)*scale,(half-cy)*scale);
  ctx.rotate(-Math.atan2(dy,dx));ctx.scale(scale,scale);
  if(woods) {
    // Hash by cell on the original parcel rather than tile or draw order.
    const step=14,seed=Math.round(len)*71+Math.round(Math.sqrt(area));
    ctx.globalAlpha=.25;
    let remaining=3000;
    const startX=Math.floor((firstX-left)/step),startY=Math.floor((firstY-top)/step);
    for(let j=startY;j<=(lastY-top)/step && remaining>0;j++){
      for(let i=startX;i<=(lastX-left)/step && remaining>0;i++,remaining--){
        let n=Math.imul(i,73856093)^Math.imul(j,19349663)^seed;
        n=Math.imul(n^(n>>>16),0x45d9f3b);n^=n>>>16;
        const x=left+(i+(n&255)/255)*step,y=top+(j+((n>>>8)&255)/255)*step;
        ctx.fillStyle=(n&3)===0?'#99734b':(n&3)===1?'#233929':(n&3)===2?'#8a8b50':'#435239';
        ctx.beginPath();ctx.ellipse(x,y,3+((n>>>17)&7),1.4+((n>>>21)&3),((n>>>25)&31)*.1,0,Math.PI*2);ctx.fill();
      }
    }
  } else if(crop) {
    // Keep continuous raised field margins on the real boundary. Tone is
    // keyed to the shape, not the canvas origin or the order of API pages.
    const shape=(Math.round(len*5)*137 ^ Math.round(Math.sqrt(area)*17)*227)>>>0;
    const wash=['#574638','#8a7147','#b8a572','#796143','#544a32','#c8ac74','#51472b','#938145'];
    ctx.fillStyle=wash[shape&7];
    ctx.globalAlpha=.16+((shape>>>5)&3)*.035;
    ctx.fillRect(firstX,firstY,lastX-firstX,lastY-firstY);
    ctx.lineJoin='round';
    ctx.globalAlpha=.71;
    ctx.lineWidth=kind==='답'?2.6:1.7;
    ctx.strokeStyle='#51422d';ctx.stroke();
    ctx.globalAlpha=.84;
    ctx.lineWidth=kind==='답'?1.55:.98;
    ctx.strokeStyle=(shape&16)?'#867d4b':'#6e6e39';ctx.stroke();
    // Stubble and uneven moisture in strips at the scale of machinery.
    // Clip every pass to the parcel, including the return on the headland.
    const stride=kind==='답'?4.6:kind==='전'?3.3:4.8;
    for(let i=Math.floor((firstY-top)/stride),k=0;top+i*stride<=lastY&&k<480;i++,k++) {
      const y=top+i*stride;
      let n=Math.imul(i+shape,0x45d9f3b); n^=n>>>16;
      ctx.fillStyle=n&1?'#402f1e':'#bba56a';
      ctx.globalAlpha=.036+((n>>>2)&15)*.005;
      ctx.fillRect(firstX,y,lastX-firstX,stride*.88);
      if(kind==='답'&&(n&7)<4) {
        ctx.fillStyle='#493621';ctx.globalAlpha=.21;
        ctx.fillRect(firstX,y+.54,lastX-firstX,.26);
        ctx.fillRect(firstX,y+2.26,lastX-firstX,.26);
      }
    }
    // Long-axis furrows, paddy bunds or orchard rows.
    const spacing=kind==='전'?1.65:kind==='답'?12:4.8;
    ctx.strokeStyle=kind==='답'?'#645336':'#514331';
    ctx.lineWidth=kind==='전'?.43:.62;ctx.globalAlpha=.39;
    ctx.beginPath();
    for(let i=Math.floor((firstY-top)/spacing),k=0;top+i*spacing<=lastY&&k<1500;i++,k++){
      const y=top+i*spacing;
      ctx.moveTo(firstX,y);ctx.lineTo(lastX,y);
    }
    ctx.stroke();ctx.globalAlpha=.53;
    if(kind==='과'){
      ctx.fillStyle='#334c29';let count=0;
      for(let i=Math.floor((firstY-top)/spacing);top+i*spacing<=lastY && count<2400;i++)
        for(let j=Math.floor((firstX-left)/spacing);left+j*spacing<=lastX && count<2400;j++,count++){
          ctx.beginPath();ctx.arc(left+j*spacing,top+i*spacing,1.65,0,Math.PI*2);ctx.fill();
        }
    }
  } else if(parking && bottom-top>=11 && right-left>=8) {
    const pitch=2.55, run=16.5;
    ctx.strokeStyle='#d5d0bb';ctx.lineWidth=.13;ctx.lineCap='butt';ctx.globalAlpha=.8;
    ctx.beginPath();
    let remaining=1800;
    for(let row=Math.max(0,Math.floor((firstY-top)/run));top+row*run<lastY && remaining>0;row++){
      for(const offset of [0,11]){
        const y=top+.65+row*run+offset;
        if(y+5>bottom-.4)continue;
        const x=left+.65+Math.max(0,Math.floor((firstX-left)/pitch))*pitch;
        const limit=Math.min(lastX,right-.55);
        for(let u=x;u<=limit&&remaining>0;u+=pitch,remaining--){
          ctx.moveTo(u,y);ctx.lineTo(u,y+5);
          if(u+pitch<=limit){const b=offset?y+5:y;ctx.moveTo(u,b);ctx.lineTo(u+pitch,b);}
        }
      }
    }
    ctx.stroke();
  } else if(yard){
    ctx.strokeStyle='rgba(53,44,37,.42)';ctx.lineWidth=.11;
    ctx.beginPath();
    for(let i=Math.floor((firstY-top)/5);top+i*5<=lastY;i++){
      const y=top+i*5;ctx.moveTo(firstX,y);ctx.lineTo(lastX,y);
    }
    for(let i=Math.floor((firstX-left)/7);left+i*7<=lastX;i++){
      const x=left+i*7;ctx.moveTo(x,firstY);ctx.lineTo(x,lastY);
    }
    ctx.stroke();
  }
  ctx.restore();
}


/** Scatter short tufts beside confirmed at-grade earth roads, in the
 * existing meadow mesh. Accept only dry vegetated points outside the
 * road, footprint and crop masks. Limits include rejected candidates. */
export function vergeTufts(roads:readonly {pvqt?:string;width:number;line:[number,number][]}[],
  free:(x:number,y:number)=>boolean, half:number, seed:number) {
  let state=seed|0;
  const next=()=>((state=(Math.imul(state,1664525)+1013904223)|0)>>>0)/4294967296;
  const out:[number,number][]=[];
  let attempts=0;
  for (const road of roads) {
    if (road.pvqt!=='RDQ005'||!(road.width>.2)) continue;
    for (let i=1;i<road.line.length;i++) {
      const [x,y]=road.line[i-1],[u,v]=road.line[i];
      const length=Math.hypot(u-x,v-y);
      if(length<.8 || !Number.isFinite(length))continue;
      const dx=(u-x)/length,dy=(v-y)/length;
      for(let s=next()*3;s<length;s+=1.2+next()*4.8) {
        if(++attempts>4500||out.length>=2800)return out;
        const across=(next()<.5?-1:1)*(road.width*.5+.68+next()*.9);
        const px=x+s*dx-dy*across,py=y+s*dy+dx*across;
        if(Math.abs(px)>=half-1||Math.abs(py)>=half-1||!free(px,py))continue;
        out.push([px,py]);
        for(let k=0;k<3 && out.length<2800;k++) {
          const along=next()*1.3-.65,apart=(next()-.5)*.47;
          const tx=px+dx*along-dy*apart,ty=py+dy*along+dx*apart;
          if(free(tx,ty))out.push([tx,ty]);
        }
      }
    }
  }
  return out;
}


/** Feather fine sediment just outside mapped earth roads on the existing
 * colour raster. The line itself, lane width and walk/collision surfaces
 * never move. This function also runs inside the isolated far-map worker. */
export function dustVerge(ctx:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,
  roads:readonly {line:[number,number][];width:number;pvqt?:string;structure?:string;layer?:number}[],
  half:number,size:number) {
  const scale=size/(2*half);
  if(!(scale>0))return;
  ctx.save();
  ctx.globalCompositeOperation='source-atop';
  ctx.lineJoin=ctx.lineCap='round';
  let remaining=24576;
  const jitter=(x:number,y:number)=>{
    let h=Math.imul(Math.floor(x*5),0x45d9f3b)^Math.imul(Math.floor(y*5),0x1b873593);
    h=Math.imul(h^(h>>>16),0x7feb352d);
    return ((h^(h>>>15))>>>0)/4294967296;
  };
  for(const road of roads) {
    if(road.pvqt!=='RDQ005'||!(road.width>.2&&road.width<32)||road.layer||
       /^(bridge|elevated|underpass|tunnel)$/.test(road.structure??''))continue;
    for(let i=1;i<road.line.length&&remaining>0;i++){
      const [x,y]=road.line[i-1],[u,v]=road.line[i];
      const length=Math.hypot(u-x,v-y);
      if(!(length>.35&&length<=4*half))continue;
      const dx=(u-x)/length,dy=(v-y)/length;
      const steps=Math.ceil(length/1.22);
      for(const side of [-1,1]){
        if(steps>remaining)break;
        remaining-=steps;
        const across=side*(road.width*.5-.08);
        const bx=x-dy*across,by=y+dx*across;
        ctx.beginPath();
        for(let j=0;j<=steps;j++){
          const t=j*length/steps,px=bx+t*dx,py=by+t*dy;
          const spread=(jitter(px,py)-.39)*.44*side;
          const a=(px-dy*spread+half)*scale,b=(half-py-dx*spread)*scale;
          if(j)ctx.lineTo(a,b);else ctx.moveTo(a,b);
        }
        ctx.lineWidth=1.13*scale;ctx.strokeStyle='rgba(132,113,83,.29)';ctx.stroke();
        ctx.lineWidth=.63*scale;ctx.strokeStyle='rgba(134,109,78,.47)';ctx.stroke();
        ctx.lineWidth=.27*scale;ctx.strokeStyle='rgba(109,94,65,.49)';ctx.stroke();
      }
    }
  }
  ctx.restore();
}


/** Retain the rasterizer's subpixel shoreline coverage in the land-use
 * texture. Only the original wet cells may seed an edge. A dry terrace,
 * a hole or an unconnected sliver cannot become a new channel. */
export function stampWaterCoverage(d:Uint8ClampedArray,coverage:Uint8Array,wet:Uint8Array,width:number) {
  for(let i=0;i<coverage.length;i++) {
    const c=coverage[i];
    if(!c)continue;
    if(!wet[i]){
      if(c>=128)continue;
      const x=i%width;
      if(!(x>0&&wet[i-1] || x+1<width&&wet[i+1] || i>=width&&wet[i-width] ||
           i+width<wet.length&&wet[i+width]))continue;
    }
    const j=i*4;
    if(c===255){
      d[j]=31;d[j+1]=61;d[j+2]=73;d[j+3]=128;
    }else{
      // The ground shader blends RGB at the boundary. Keep its dry
      // colour here, with alpha carrying the fraction of water alone.
      d[j+3]=255-Math.round(c*127/255);
    }
  }
}
