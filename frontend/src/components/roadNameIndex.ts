type NamedRoad={name:string;line:number[][]};
type Span={name:string;x:number;y:number;dx:number;dy:number;length:number};
const cell=(x:number)=>Math.floor(x/64);
const radius=26;

/** Location hint from named surface links. Never carry a name across open
 * space. At junctions prefer a continuous name and the axis of travel. */
export class RoadNameIndex {
  private bins=new Map<string,Set<Span>>();
  private previous='';
  add(roads:NamedRoad[],box?:readonly number[]){
    const owned=new Map<string,Span[]>();
    for(const road of roads){
      const name=road.name.trim();
      if(!name||/^(?:[-_]+|0|미상|미정|무명|도로명없음|없음|null|undefined)$/i.test(name))continue;
      for(let i=1;i<road.line.length;i++){
        const [x,y]=road.line[i-1], [u,v]=road.line[i];
        const length=Math.hypot(u-x,v-y);
        if(!(length>.01&&length<50000))continue;
        const span={name,x,y,dx:(u-x)/length,dy:(v-y)/length,length};
        const x0=cell(Math.max(Math.min(x,u),box?box[0]-radius:-Infinity)-radius);
        const x1=cell(Math.min(Math.max(x,u),box?box[2]+radius:Infinity)+radius);
        const y0=cell(Math.max(Math.min(y,v),box?box[1]-radius:-Infinity)-radius);
        const y1=cell(Math.min(Math.max(y,v),box?box[3]+radius:Infinity)+radius);
        for(let a=x0;a<=x1;a++)for(let b=y0;b<=y1;b++){
          const key=a+','+b;
          let bin=this.bins.get(key);
          if(!bin)this.bins.set(key,bin=new Set());
          bin.add(span);
          let list=owned.get(key);
          if(!list)owned.set(key,list=[]);
          list.push(span);
        }
      }
    }
    return ()=>{
      for(const [key,spans] of owned){
        const bin=this.bins.get(key);
        if(!bin)continue;
        for(const span of spans)bin.delete(span);
        if(!bin.size)this.bins.delete(key);
      }
      owned.clear();
    };
  }
  at(x:number,y:number,hx:number,hy:number){
    let best=Infinity,name='';
    const bin=this.bins.get(cell(x)+','+cell(y));
    if(bin)for(const s of bin){
      const a=x-s.x,b=y-s.y,t=Math.max(0,Math.min(s.length,a*s.dx+b*s.dy));
      const d=Math.hypot(a-t*s.dx,b-t*s.dy);
      if(d>radius)continue;
      const score=d+6*(1-Math.abs(hx*s.dx+hy*s.dy))-(this.previous===s.name?3:0);
      if(score<best){best=score;name=s.name;}
    }
    this.previous=name;
    return name;
  }
}
