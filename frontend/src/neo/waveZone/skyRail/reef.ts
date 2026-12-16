import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { ocean, trench, caveMouth, diveIn, randomStream, sheet, station, type DepthKit } from "./depthKit";
import { ledge } from "./grotto";

const tau = 2*Math.PI;

// A single feathered staghorn colony. Merge the branches once, then vary
// local currents and pigment independently for each colony.
function staghorn(mobile:boolean){
  const rnd=randomStream(88191), parts:THREE.BufferGeometry[]=[];
  function grow(p:THREE.Vector3, axis:THREE.Vector3, length:number, r:number, level:number) {
    const tip=p.clone().addScaledVector(axis,length);
    const rod=new THREE.CylinderGeometry(r*.59,r,length+r,5,1,false);
    rod.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),axis));
    rod.translate((p.x+tip.x)/2,(p.y+tip.y)/2,(p.z+tip.z)/2);
    const uv=rod.getAttribute("uv");
    for(let i=0;i<uv.count;i++)uv.setY(i,level===0?uv.getY(i):0);
    parts.push(rod);
    if(!level)return;
    const az=rnd()*tau;
    for(let j=0;j<2+(level===2?1:0);j++) {
      const a=az+j*2.48;
      const dir=axis.clone().multiplyScalar(.72).add(new THREE.Vector3(Math.cos(a)*.69,.14,Math.sin(a)*.69)).normalize();
      grow(tip,dir,length*(.62+.34*rnd()),r*.67,level-1);
    }
  }
  for(let j=0;j<5;j++)grow(new THREE.Vector3(),new THREE.Vector3(.77*Math.cos(j*2.4),.58+rnd()*.8,.55*Math.sin(j*2.4)).normalize(),.32,.049,mobile?2:3);
  const result=mergeGeometries(parts);
  parts.forEach(g=>g.dispose());
  return result;
}

export function reef(kit:DepthKit) {
  const rnd=randomStream(4217);
  const coral=kit.batch("staghorn gardens",staghorn(kit.mobile),`
    vec3 p=position;
    p.x+=p.y*p.y*.034*sin(clock*1.3+anchor.x*.19+p.z);
    place(p,normal);`,`
    void main(){
      float nl=.58+.42*dot(normalize(wn),normalize(vec3(.36,.84,.19)));
      float tissue=texture(noiseMap,vec2(wp.x+wp.z*.71,wp.y)*.54).b;
      vec3 bud=mix(tint,vec3(.89,.69,.48),tex.y*.45)*(.56+.63*tissue);
      float polyp=pow(.5+.5*cos(tex.x*31.),4.);
      o=vec4(bud*(nl*.81+.19+tex.y*.6+polyp*.11)*(.78+caustic(wp)*.82),1.);
    }`);
  const leaf=sheet(6,kit.mobile?16:29,(u,v)=>{
    const w=Math.pow(Math.sin(v*Math.PI),.5)*(.84+.16*Math.sin(v*23));
    return [(u-.5)*w,v,w*(Math.abs(u-.5)*.21+.18*Math.cos(v*15))];
  });
  const kelp=kit.batch("ribbon kelp",leaf,`
    float phi=anchor.x*.12+anchor.z*.086+clock*1.26-uv.y*4.6;
    vec3 p=position;
    p.xz=rot(uv.y*3.4+extent.w*4.)*p.xz;
    place(p,normal);
    wp.xz+=uv.y*extent.y*(vec2(.078,-.044)+vec2(.093,.087)*sin(phi)+.036*cos(phi*2.1+extent.w*12.));
    wp.y-=uv.y*extent.y*.027*abs(sin(phi));`,`
    void main(){
      vec3 n=normalize(cross(dFdx(wp),dFdy(wp)));
      float side=abs(tex.x-.5);
      float vein=.5+.5*sin(tex.y*132.-side*10.+texture(noiseMap,wp.xy*.12).g*12.);
      float gloss=pow(1.-abs(dot(n,normalize(eye-wp))),2.);
      float rib=exp(-side*54.)+.54*smoothstep(.42,.50,side);
      vec3 c=tint*(.22+.63*tex.y+.18*vein+rib*.4)*(.32+.62*abs(n.y)+.61*caustic(wp));
      o=vec4(c+gloss*tint*.42,1.);
    }`);
  const dish=sheet(22,6,(u,v)=>{
    const a=u*tau, r=v*(.94+.084*Math.sin(a*5)+.047*Math.sin(a*9));
    return [r*Math.cos(a),.42*v+.13*Math.cos(a*4)*v*v,r*Math.sin(a)];
  });
  const plate=kit.batch("table coral",dish,`place(position,normal);`,`
    void main(){
      float ribs=.5+.5*sin(tex.x*314.16+sin(tex.y*16.)*2.);
      float grain=texture(noiseMap,wp.xz*.46).b;
      float rim=smoothstep(.84,.99,tex.y);
      o=vec4(tint*(.08+tex.y*.45+grain*.36+ribs*.11+rim*.86)*(.72+caustic(wp)),1.);
    }`);
  const colours=[[1.13,.08,.16],[1,.32,.038],[.88,.065,.38],[.36,.091,.81],[.96,.53,.13],[.021,.71,.59]];
  for(let i=diveIn+20;i<caveMouth-13;i+=kit.mobile?3.4:2.25){
    if(ocean(i)+trench(i)>.26)continue;
    const forest=i>15407 && i<15579;
    const sign=Math.sin(i*.088)+.83*(rnd()-.5)>0?1:-1;
    const side=sign*(11.1+rnd()*8.1), f=station(i), bottom=ledge(i,side);
    const height=4.7+rnd()*7.3;
    const color=colours[Math.floor((.5+.5*Math.sin(.013*i+sign*3))*4+rnd()*1.94)];
    const bed=f.at(side,bottom-.86);
    if(!forest && rnd()<.89)coral.put(i,bed,f.angle+.9*rnd(),height*.69,height,height*.43,color,rnd());
    const blades=forest ? (kit.mobile?8:13) : (kit.mobile?5:9);
    for(let k=0;k<blades;k++){
      const x=side+(rnd()-.5)*2, q=f.at(x,ledge(i,x)-1.3);
      q.z+=2*rnd()-1;
      const jade=rnd();
      kelp.put(i,q,rnd()*tau,.34+rnd()*.85,forest ? 5+23*rnd()**1.6 : (3+rnd()*10)*(.7+.39*Math.cos(i*.023)),.68,[.029+.19*jade,.29+.37*jade,.27-.17*jade],rnd());
    }
    if(!forest && rnd()<.76) for(let k=0;k<7;k++){
      const r=(.9+rnd()*2.5)*(1-k*.072);
      plate.put(i,f.at(side+sign*1.6,bottom+k*.84-.48),rnd()*tau,r,1+rnd(),r*.85,color,rnd());
    }
  }
  for(const b of [plate,kelp,coral])b.finish();
}
