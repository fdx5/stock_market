import * as THREE from "three";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";
import {randomStream, sheet, station, type DepthKit} from "./depthKit";

const tau=Math.PI*2;
function humpback(){
  // A section through the rostrum, throat, torso and peduncle.
  const spine=new THREE.CatmullRomCurve3([
    [-.47,.022,.019],[-.40,.037,.033],[-.26,.063,.048],[-.12,.091,.069],
    [.075,.122,.096],[.22,.114,.091],[.36,.087,.076],[.47,.038,.041],[.5,.005,.008]
  ].map(([x,y,z])=>new THREE.Vector3(x,y,z)));
  const body=sheet(88,48,(u,v)=>{
    const p=spine.getPoint(u),a=tau*v;
    const bump=Math.max(0,p.x-.28)*.016*Math.sin(188*p.x+5*a);
    return [p.x,(p.y+bump)*Math.sin(a)+.016*Math.sin(u*4),p.z*Math.cos(a)];
  });
  const parts=[body];
  for(const side of [-1,1]){
    // Swept, scalloped pectorals and the paired lobes of the fluke.
    parts.push(sheet(40,16,(u,v)=>{
      const a=tau*v, r=Math.sin(u*Math.PI)**.51;
      return [.214-.183*u+.052*r*Math.sin(a)+.003*Math.cos(u*51),
        -.025-.07*u-.063*Math.sin(u*2.85)+.012*r*Math.cos(a),side*(.066+.254*u)];
    }));
    parts.push(sheet(34,12,(u,v)=>{
      const a=tau*v, r=(1-u**1.6)**.7;
      return [-.47-.092*u*u+.071*r*Math.sin(a)-.013*Math.sin(u*3.2),
        .009*r*Math.cos(a)+.021*u*u,side*.177*u];
    }));
    const eye=new THREE.SphereGeometry(.009,16,12);
    eye.translate(.283,-.009,side*.084);
    parts.push(eye);
  }
  parts.push(sheet(16,8,(u,v)=>[-.203+u*.147-.048*v,.064+.085*v*Math.sin(Math.PI*u),.005*Math.cos(tau*v)]));
  parts.forEach((part,i)=>{
    const uv=part.getAttribute("uv");
    if(i)for(let j=0;j<uv.count;j++)uv.setX(j,uv.getX(j)+(i===3||i===6?4:2));
  });
  const shape=mergeGeometries(parts);
  for(const g of parts)g.dispose();
  return shape;
}

export function pelagic(kit:DepthKit){
  const whale=kit.batch("migrating humpbacks",humpback(),`
    vec3 p=position;
    float beat=clock*.96+extent.w*5.;
    float tail=1.-smoothstep(-.54,.04,p.x);
    p.y+=.104*tail*sin(beat+p.x*5.)+.038*p.x*sin(beat-.4);
    p.y+=.09*abs(p.z)*sin(beat*1.25);
    p.yz=rot(.2*sin(beat*.38))*p.yz;
    place(p,normal);
    wp.xz+=rot(anchor.w)*vec2(17.*sin(clock*.122+extent.w),0.);
    wp.y+=1.8*sin(beat*.65);`,`
    void main(){
      vec3 n=normalize(cross(dFdx(wp),dFdy(wp))), v=normalize(eye-wp);
      vec2 skin=texture(noiseMap,tex*vec2(.88,1.8)).gb;
      vec2 freckles=texture(noiseMap,tex*vec2(3.2,5.5)).gb;
      float y=sin(tex.y*6.283185);
      float white=1.-smoothstep(-.68,-.27,y+(skin.x-.5)*.73);
      float pleat=pow(.5+.5*cos(tex.y*225.+sin(tex.x*7.)*2.4),4.);
      float jaw=1.-smoothstep(.01,.042,abs(y+.069+.16*sin(tex.x*9.)));
      float flecks=smoothstep(.59,.87,freckles.g);
      float scars=pow(.5+.5*cos(tex.x*113.+skin.x*8.-tex.y*45.),16.);
      vec3 back=vec3(.012,.044,.079)*(.33+skin.y*1.61)+vec3(.054,.089,.11)*(flecks+.32*scars);
      vec3 throat=vec3(.61,.71,.68)*(.69+.36*freckles.x);
      float mask=smoothstep(.39,.62,tex.x);
      throat*=1.-pleat*mask*.46;
      vec3 c=mix(back,throat,white);
      c+=smoothstep(.74,.88,freckles.y)*.26;
      c*=1.-jaw*.92*smoothstep(.68,.74,tex.x);
      float barnacles=step(.78,tex.x)*smoothstep(.72,.92,skin.x+freckles.y*.18);
      vec3 mottling=texture(noiseMap,vec2(tex.x*3.,tex.y*.9)+seed).rgb;
      c*=.61+.53*mottling.r+.21*mottling.b;
      c+=vec3(.046,.074,.085)*pow(sat(.72*scars+.35*mottling.g),6.);
      c+=vec3(.37,.49,.38)*barnacles;
      if(tex.x>1.)c=mix(back,throat,.23+.74*smoothstep(.35,.76,skin.x));
      if(tex.x>3.)c=vec3(.001,.009,.016)+vec3(.38,.49,.57)*shine(n,wp);
      float rim=pow(sat(1.-abs(dot(v,n))),3.);
      float sun=.23+.77*max(0.,dot(n,normalize(vec3(.5,.92,.21))));
      c=c*(sun+.31*caustic(wp))+vec3(.12,.53,.65)*(rim*.43+shine(n,wp)*.31);
      o=vec4(c,1.);
    }`);
  for(const [s,x,y,len,angle,phase] of [
    [15144,-6,21,53,.14,.21],[15166,18,15,26,.2,.52],
    [15239,-44,-21,41,1.27,.64],[15343,22,22,48,3.38,.88],
  ]){
    const f=station(s);
    whale.put(s,f.at(x,y),f.angle+angle,len,len,len,[1,1,1],phase);
  }
  whale.finish();

  const rnd=randomStream(52379);
  const body=sheet(7,5,(u,v)=>{
    const r=u<.15 ? .19 : .125*Math.sin((u-.14)*3.652);
    return [u-.5,r*Math.sin(v*tau),.48*r*Math.cos(v*tau)];
  });
  const bait=kit.batch("silver vortex",body,`
    float angle=anchor.w+clock*.26;
    float radius=extent.z+1.31*sin(clock*.82+anchor.w);
    vec3 p=position;
    p.z+=.095*sin(8.2*clock+extent.w*123.)*(.5-position.x);
    place(p,normal);
    wp.xz=anchor.xz+rot(angle)*(vec2(radius,0.)+vec2(-p.z,p.x)*extent.x);
    wp.y+=2.*sin(angle*2.+anchor.y*.14);
    wn.xz=rot(angle+1.57)*normal.xz;wn.y=normal.y;`,`
    void main(){
      vec3 n=normalize(wn);
      float flash=pow(abs(dot(n,normalize(normalize(eye-wp)+vec3(.43,.95,.28)))),9.);
      o=vec4(tint*(.3+abs(n.y)*.64)+vec3(1.91,2.1,2.4)*flash,1.);
    }`);
  for(const [s,x,z] of [[15053,-39,1],[15297,42,-3]]){
    const f=station(s);
    for(let i=0;i<(kit.mobile?1050:2350);i++){
      const h=rnd()-.5,l=.43+rnd()*.86;
      const angle=h*9.4+rnd()*3.52;
      const rad=10+Math.cos(h*8)*3.5+5*rnd();
      bait.put(s,f.at(x,z+h*55+(rnd()-.5)*5),angle,l,l,rad,[.33,.81,.95],rnd());
    }
  }
  bait.finish();
}
