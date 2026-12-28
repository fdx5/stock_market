import type * as THREE from 'three';

/** Keep a surveyed panel on one texture axis. A warped quad is often
 * supplied as two triangles with slightly different normals. Projecting
 * metres separately per triangle shifts windows and rooftop panels by
 * entire bays at the shared diagonal. Work in the original model frame,
 * before the tile translation. Never weld positions or bridge a gap. */
export function alignSurveyWallFrames(g: THREE.BufferGeometry | null) {
  if (!g || g.index) return;
  const p=g.getAttribute('position'), n=g.getAttribute('normal'), uv=g.getAttribute('uv');
  if (!p || !n || !uv || p.count<6 || p.count%3) return;
  const size=p.count/3;
  const groups=Int32Array.from({length:size},(_,i)=>i);
  const root=(i:number)=>{
    while(groups[i]!==i) {groups[i]=groups[groups[i]];i=groups[i];}
    return i;
  };
  const dot=(i:number,j:number)=>n.getX(3*i)*n.getX(3*j)+n.getY(3*i)*n.getY(3*j)+n.getZ(3*i)*n.getZ(3*j);
  const edges=new Map<string,number[]>();
  const point=(i:number)=>p.getX(i)+','+p.getY(i)+','+p.getZ(i);
  let joined=false;
  for(let i=0;i<size;i++){
    const a=3*i;
    if(Math.abs(n.getZ(a))>.68) continue;
    const v=[point(a),point(a+1),point(a+2)];
    for(let j=0;j<3;j++){
      const x=v[j],y=v[(j+1)%3];
      if(x===y)continue;
      const key=x<y?x+';'+y:y+';'+x;
      let adjacent=edges.get(key);
      if(!adjacent)edges.set(key,adjacent=[]);
      // Include coincident reverse-wound wall parts in the search,
      // but never turn opposite sides into a single lighting surface.
      for(const other of adjacent){
        if(dot(i,other)<.995)continue;
        const r=root(i),s=root(other);
        if(r!==s){groups[r]=s;joined=true;}
      }
      adjacent.push(i);
    }
  }
  if(!joined)return;
  const clusters=new Map<number,number[]>();
  for(let i=0;i<size;i++){
    const r=root(i);
    if(i===r)continue;
    let list=clusters.get(r);
    if(!list)clusters.set(r,list=[r]);
    list.push(i);
  }
  for(const ids of clusters.values()){
    // Preserve curved buildings. Do not let a series of small turns
    // flatten the whole silhouette or join distinct plane directions.
    if(ids.some(i=>dot(ids[0],i)<.995) || ids.every(i=>dot(ids[0],i)>.99999995))continue;
    let x=0,y=0,z=0;
    for(const i of ids){
      const a=i*3,b=a+1,c=a+2;
      const u=p.getX(b)-p.getX(a),v=p.getY(b)-p.getY(a),w=p.getZ(b)-p.getZ(a);
      const r=p.getX(c)-p.getX(a),s=p.getY(c)-p.getY(a),t=p.getZ(c)-p.getZ(a);
      x+=v*t-w*s;y+=w*r-u*t;z+=u*s-v*r;
    }
    const run=Math.hypot(x,y),length=Math.hypot(x,y,z);
    if(run<.001||Math.abs(z)>.68*length)continue;
    const nx=x/length,ny=y/length,nz=z/length;
    if(ids.some(i=>n.getX(i*3)*nx+n.getY(i*3)*ny+n.getZ(i*3)*nz<.995))continue;
    for(const i of ids)for(let j=i*3;j<i*3+3;j++){
      uv.setX(j,(p.getY(j)*x-p.getX(j)*y)/run);
      n.setXYZ(j,nx,ny,nz);
    }
  }
}
