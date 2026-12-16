import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { caveMouth, diveIn, randomStream, sheet, station, type DepthKit } from "./depthKit";

const tau = Math.PI*2;
function fishShape() {
  // X points towards the nose, with the caudal peduncle at x=-.34.
  const body=sheet(14,10,(u,v)=>{
    const a=v*tau, r=Math.pow(Math.max(0,Math.sin(Math.PI*u)),.65)*(.64+.52*u);
    return [u*.83-.35,.205*r*Math.sin(a),.102*r*Math.cos(a)];
  });
  const tail=sheet(4,8,(u,v)=>{
    const fork=Math.abs(2*v-1);
    return [-.277-u*(.176+.12*fork),(.064+.36*u)*(v-.5),.012*Math.sin(v*Math.PI)];
  });
  const dorsal=sheet(6,3,(u,v)=>[u*.49-.24-.125*v,.09+Math.sin(u*Math.PI)*(.08+.136*v),0]);
  const parts=[body,tail,dorsal];
  for(const side of [-1,1]){
    parts.push(sheet(5,3,(u,v)=>[.16-.26*u,-.026-.13*u*v,side*(.072+u*(.08+.054*Math.sin(v*Math.PI)))]));
  }
  // The fragment shader uses the second UV band for transparent-looking rays in the fins.
  for(const g of parts.slice(1)){
    const uv=g.getAttribute("uv");
    for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)+2);
  }
  const g=mergeGeometries(parts);
  parts.forEach(p=>p.dispose());
  return g;
}
export function shoals(kit:DepthKit) {
  const rnd=randomStream(62791);
  const fish=kit.batch("butterflyfish",fishShape(),`
    vec3 p=position;
    float phase=clock*(4.3+extent.w*1.2)+extent.w*31.;
    float bend=1.-smoothstep(-.56,.21,p.x);
    p.z+=.145*sin(phase+3.6*p.x)*bend;
    vec3 n=normal;
    n.xz=rot(.38*cos(phase+p.x*3.6)*bend)*n.xz;
    place(p,n);
    float circuit=clock*.33+dye.w*.073+extent.w*.87;
    float depth=2.3+extent.w*1.73;
    // Aim along the tangent of the swimming ellipse on both turns.
    float turn=atan(-.96*sin(circuit),depth*cos(circuit));
    wp.xz=anchor.xz+rot(turn)*(wp.xz-anchor.xz)+rot(anchor.w)*vec2(depth*sin(circuit),.96*cos(circuit));
    wp.y+=.43*sin(circuit*2.+anchor.w)+.16*sin(phase*.48);
    wn.xz=rot(turn)*wn.xz;`,`
    void main(){
      vec3 n=normalize(wn),v=normalize(eye-wp);
      float rim=pow(1.-abs(dot(v,n)),2.);
      float light=.32+.48*abs(n.y*.92+n.z*.24+n.x*.28);
      float deep=smoothstep(52.,164.,-wp.y);
      light*=1.-deep*.59;
      vec3 col;
      if(tex.y>1.){
        float fan=.5+.5*cos(tex.y*107.);
        col=tint*(.34+.41*fan+.44*tex.x);
      }else{
        float u=tex.x, y=sin(tex.y*6.28318);
        float stripe=abs(sin((u+y*.033+y*y*.06)*12.6));
        float spots=texture(noiseMap,vec2(u*.65,y*.21)+seed).b;
        float bands=1.-smoothstep(.28,.51,stripe);
        if(tint.g>.62)bands=smoothstep(.69,.8,spots);
        if(tint.b>1.)bands=smoothstep(.66,.83,cos(y*8.+u*1.8));
        vec3 mark=mix(vec3(.014,.02,.045),vec3(.98,.89,.67),step(.54,seed));
        col=mix(tint,mark,bands*(1.-smoothstep(.67,.78,u))*.91);
        col=mix(col,vec3(.85,.92,.96),.68*smoothstep(.34,.94,-y));
        float scales=.5+.5*sin(u*142.+cos(y*51.)*1.89);
        vec3 gloss=texture(noiseMap,tex*vec2(.68,.54)+seed).rgb;
        col*=.72+.41*gloss.g+.13*gloss.r;
        col*=.81+.19*scales;
        float eyeD=length(vec2((u-.81)*4.6,y-.12));
        col=mix(col,vec3(1.,.8,.28),1.-smoothstep(.18,.24,eyeD));
        col=mix(col,vec3(.003,.006,.018),1.-smoothstep(.11,.16,eyeD));
        col+=vec3(.94)*exp(-pow(abs(eyeD-.055)*62.,2.))*step(.12,y);
      }
      col*=mix(vec3(1.),vec3(.41,.86,1.),deep);
      o=vec4(col*light+vec3(.4,.75,1.)*(rim*.18+.61*shine(n,wp)+.11*caustic(wp)),1.);
    }`);
  const colours=[[1.52,.42,.015],[.045,.34,1.24],[1.6,.82,.035],[.92,.075,.21],[.01,.93,.91],[.52,.76,.87]];
  for(let s=diveIn+74;s<caveMouth;s+=16+rnd()*18){
    if(s>14965 && s<15427 || s>15714 && s<15959)continue;
    const sign=rnd()<.5?1:-1, overhead=rnd()<.31;
    const hue=colours[Math.floor(rnd()*colours.length)];
    const total=(kit.mobile?20:38)+Math.floor(rnd()*21);
    const h=overhead?13+rnd()*5:-5+15*rnd();
    const length=.65+rnd()*1.42;
    for(let i=0;i<total;i++){
      const t=s+(rnd()-.5)*19, f=station(t);
      const x=overhead?(rnd()-.5)*19:sign*(12.6+rnd()*11+3*Math.cos(t*.18));
      const up=h+(rnd()-.5)*6.4+2.51*Math.sin(t*.22);
      const l=length*(.48+.78*rnd());
      fish.put(s,f.at(x,up),f.angle+sign*.45+(rnd()-.5)*.24,l,l*(.6+rnd()*.54),l,hue,rnd());
    }
  }
  fish.finish();

  // Cephalic lobes, swept pectoral fins and a flexible whip tail share
  // one locomotion phase. Wing tips lag the shoulders.
  const wings=sheet(52,24,(u,v)=>{
    const z=2*u-1, a=Math.abs(z), bell=Math.exp(-a*a*23);
    const leading=.81-.68*a-.14*a*a+.14*bell;
    const width=(1-a**1.74)*(.84+.62*bell);
    return [leading-v*width, .27*bell*Math.sin(v*Math.PI)+.11*Math.sin(v*Math.PI)-.16*a, z*1.68];
  });
  const tail=sheet(6,16,(u,v)=>[-.38-v*1.98,.04*Math.sin(u*tau)*(1-v)-.086,.04*Math.cos(u*tau)*(1-v)]);
  const parts=[wings,tail];
  for(const sign of [-1,1]){
    parts.push(sheet(10,7,(u,v)=>[.57+.6*v,.1*Math.sin(tau*u)*(.94-.61*v)+.084*v*v,sign*(.21+.09*Math.cos(tau*u)*(1-v*.65)+.1*v)]));
  }
  const rayGeo=mergeGeometries(parts);
  parts.forEach(p=>p.dispose());
  const manta=kit.batch("spotted mantas",rayGeo,`
    vec3 p=position;
    float flap=clock*1.46+extent.w*8.;
    float span=abs(p.z)*.595;
    p.y+=.61*sin(flap-span*1.76+p.x*.51)*span*span;
    p.z*=1.-.081*cos(flap-span*1.76)*span;
    p.z+=.12*sin(flap+p.x*1.89)*smoothstep(.45,2.3,-p.x);
    place(p,normal);
    wp.y+=.73*sin(flap*.51);
    wp.xz+=rot(anchor.w)*vec2(6.*sin(clock*.24+extent.w*12.),0.);`,`
    void main(){
      vec3 n=normalize(cross(dFdx(wp),dFdy(wp)));
      vec3 v=normalize(eye-wp);
      float rim=1.-abs(dot(n,v));
      float x=abs(tex.x-.5)*2.;
      vec3 cells=texture(noiseMap,vec2(tex.x*2.,tex.y*.68)+seed).rgb;
      float dots=smoothstep(.71,.79,cells.b);
      float lines=pow(.5+.5*sin(tex.y*86.+sin(x*9.)*2.),10.);
      vec3 belly=mix(vec3(.46,.73,.72),vec3(.027,.14,.27),smoothstep(.05,.49,x));
      float gills=step(.15,tex.y)*step(tex.y,.52)*smoothstep(.03,.07,x)*(1.-smoothstep(.09,.14,x))*lines;
      vec3 skin=mix(vec3(.009,.038,.109),belly,step(wp.y,eye.y)*.16+step(eye.y,wp.y)*.76);
      skin*=.88+.21*lines;
      skin*=1.-gills*.85;
      skin+=tint*(dots*1.25+.42*rim*rim+.38*smoothstep(.83,1.,x));
      o=vec4(skin*(.74+.48*caustic(wp)),1.);
    }`);
  for(const s of [14991,15365]){
    for(let i=0;i<4;i++){
      const f=station(s+17*i),size=i===0 ? 5.7 : 2.6+rnd()*2.2;
      manta.put(s,f.at((i%2?1:-1)*(i?17:4),16.8+rnd()*5),f.angle+.39,size,size,size,[.15,.94,1.33],rnd());
    }
  }
  manta.finish();
}
