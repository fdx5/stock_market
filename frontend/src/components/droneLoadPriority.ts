/** Bounded priority for the visible corridor and the predicted travel position.
 * Very close buildings stay first; looking backward while flying forward still
 * prepares both corridors. Never changes detail, tile capacity or resolution. */
export function droneLoadPriority(px:number,py:number,x:number,y:number,aheadX:number,aheadY:number,look?:[number,number]){
  const dx=px-x,dy=py-y,d=Math.hypot(dx,dy);
  if(d<150)return d-1000;
  const cosine=look?(dx*look[0]+dy*look[1])/Math.max(1,d):1;
  const visible=cosine>.35;
  return Math.min(d,Math.hypot(px-aheadX,py-aheadY)+140)*(visible?.65:1.2);
}

/** Dense low-rise tiles must not consume the entire detailed-model queue while
 * visible apartment bodies remain boxes. Keep the immediate neighbourhood
 * first, then detail visible 5+ storey structures by distance. Lower buildings
 * retain their full models and follow in the same bounded workers. */
export function droneDetailPriority(px:number,py:number,floors:number,x:number,y:number,aheadX:number,aheadY:number,look?:[number,number]){
  const dx=px-x,dy=py-y,d=Math.sqrt(dx*dx+dy*dy);
  if(d<150)return d-10000;
  const cosine=look?(dx*look[0]+dy*look[1])/Math.max(1,d):1;
  if(floors>=5&&cosine>.6)return d-5000;
  const ax=px-aheadX,ay=py-aheadY;
  return Math.min(d,Math.sqrt(ax*ax+ay*ay)+140)*(cosine>.35?.65:1.2);
}

/** Time to cross the tile, allowing a narrow margin for turns and seams.
 * A sideways or reverse flight must stream its path even outside the view. */
export function droneTilePriority(box:readonly [number,number,number,number],x:number,y:number,look?:[number,number],vx=0,vy=0){
  const d=Math.hypot(Math.max(box[0]-x,0,x-box[2]),Math.max(box[1]-y,0,y-box[3]));
  if(d<40)return d;
  const speed=Math.hypot(vx,vy);
  if(speed>1){
    const margin=32;
    let enter=0,exit=13+200/speed;
    for(let axis=0;axis<2;axis++){
      const v=axis?vy:vx,p=axis?y:x,lo=box[axis]-margin-p,hi=box[axis+2]+margin-p;
      if(Math.abs(v)<1e-6){
        if(lo>0||hi<0){exit=-1;break;}
      }else{
        enter=Math.max(enter,(v>0?lo:hi)/v);
        exit=Math.min(exit,(v>0?hi:lo)/v);
      }
    }
    if(enter<=exit)return 40+enter*speed*.23;
  }
  if(!look)return d;
  const dx=(box[0]+box[2])/2-x,dy=(box[1]+box[3])/2-y;
  const cosine=(dx*look[0]+dy*look[1])/Math.max(1,Math.hypot(dx,dy));
  return d*(cosine>.34?.7:cosine>-.34?1.6:3);
}
