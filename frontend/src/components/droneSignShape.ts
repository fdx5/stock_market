import {profile,triangles} from './droneCornice';
import type {SignStyle} from './droneSignDesign';

// Local axes are along the wall, up and out. Skin 0 is opaque metal,
// 1 the letter face, 2 the dark back of raised letters, 3 the blade emblem.
type Vertex=[number,number,number,number,number,number,number,number,number];
type Shape={vertices:Vertex[];indices:number[]};
type Point=[number,number];
function shape():Shape{return {vertices:[],indices:[]};}
function outline(radius:number,steps:number):Point[]{
  if(!radius)return [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]];
  const out:Point[]=[];
  for(let side=0;side<4;side++){
    for(let i=0;i<=steps;i++){
      const a=(side-1+i/steps)*Math.PI*.5;
      const x=(side<2?1:-1)*(.5-radius),y=(side===1||side===2?1:-1)*(.5-radius*6);
      out.push([x+radius*Math.cos(a),y+radius*6*Math.sin(a)]);
    }
  }
  return out;
}
const rectangle=outline(0,0);
function plate(g:Shape,points:Point[],z:number,skin:number,depth=0){
  const start=g.vertices.length;
  for(const [x,y] of points)g.vertices.push([x,y,z,0,0,1,skin,x+.5,.5-y]);
  for(let k=2;k<points.length;k++)g.indices.push(start,start+k-1,start+k);
  if(depth<=0)return;
  for(let i=0;i<points.length;i++){
    const [x,y]=points[i],[a,b]=points[(i+1)%points.length];
    const j=g.vertices.length;
    for(const [u,v,w] of [[x,y,z-depth],[a,b,z-depth],[a,b,z],[x,y,z]]){
      g.vertices.push([u,v,w,b-y,x-a,0,0,0,0]);
    }
    g.indices.push(j,j+1,j+2,j,j+2,j+3);
  }
}
function build(style:SignStyle,round:boolean){
  const g=shape();
  if(style==='wood'){
    for(const [x,y,z,a,b,c,front] of profile)
      g.vertices.push([x,y*.89,z,a,b,c,front,x+.5,(.455-y)/.923]);
    g.indices.push(...triangles);
  }else if(style==='channel'||style==='rail'){
    if(style==='rail')plate(g,[[-.47,-.056],[.47,-.056],[.47,.056],[-.47,.056]],.059,0,.049);
    plate(g,rectangle,.074,2);plate(g,rectangle,.137,1);
  }else{
    const corners=style==='capsule'?outline(.081,5):style==='enamel'?outline(.026,2):rectangle;
    const depth=style==='frame'?.069:style==='stripe'?.21:.114;
    plate(g,corners,depth+.013,1,depth);
    if(style==='blade'){
      // The projecting emblem rotates around the vertical axis. Each
      // side faces the direction of travel, with the mark upright.
      const rim:Point[]=round?Array.from({length:16},(_,i)=>[.5*Math.cos(i*Math.PI/8),.5*Math.sin(i*Math.PI/8)]):rectangle;
      const blade=shape();plate(blade,rim,.055,3,.11);
      const back=shape();plate(back,rim,.055,3);
      for(const [part,side] of [[blade,1],[back,-1]] as const){
        const offset=g.vertices.length;
        for(const [x,y,z,a,b,c,skin,u,v] of part.vertices){
          g.vertices.push([-.439+side*z*.23,y*.83,.51-side*x*.77,side*c,b,-side*a,skin,u,v]);
        }
        for(const index of part.indices)g.indices.push(offset+index);
      }
    }
  }
  return g;
}
const forms=new Map<string,Shape>();
export function signShape(style:SignStyle,seed:number){
  const round=style==='blade'&&!!(seed&16);
  const key=style+Number(round);
  let mesh=forms.get(key);
  if(!mesh){mesh=build(style,round);forms.set(key,mesh);}
  return mesh;
}
