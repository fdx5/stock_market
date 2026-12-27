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
    ctx.save();ctx.clip();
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
  ctx.save();ctx.clip();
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
