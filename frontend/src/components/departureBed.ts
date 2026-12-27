import type {WaterField} from './waterCore';

/** Lower only wet or near-shore samples. Preserve already submerged beds,
 * including the vertical seam and terrain lowered by an earlier road pass. */
export function lowerDepartureBed(p:Float32Array, f:Pick<WaterField,'wet'|'level'|'shore'>,
  offset:number, start=0, end=p.length/3) {
  let changed=false;
  for(let i=start*3;i<end*3;i+=3) {
    const x=p[i],y=p[i+1],wet=f.wet(x,y);
    if(!wet && !f.wet(x+4,y) && !f.wet(x-4,y) && !f.wet(x,y+4) && !f.wet(x,y-4))continue;
    const h=p[i+2]+offset,level=f.level(x,y);
    const w=wet?1:Math.max(0,Math.min(1,(level+.4-h)/.4));
    if(!w)continue;
    const bed=level-Math.min(3,.35+.15*f.shore(x,y));
    if(!(h>bed))continue;
    p[i+2]=h+w*(bed-h)-offset;
    changed=true;
  }
  return changed;
}
